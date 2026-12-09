// SAFETY: Este arquivo contém blocos `unsafe` necessários para manipulação
// de ponteiros de pilha e registradores de hardware.
#![allow(dead_code)]

/// Jinn OS — Escalonador Preemptivo de Tarefas
///
/// Implementa um escalonador preemptivo com as seguintes características:
///
/// - **Round-Robin por Prioridade:** RealTime > Normal > Idle
/// - **Quantum Dinâmico:** RealTime = 4 ticks, Normal = 2 ticks, Idle = 1 tick
/// - **Contabilização de CPU:** Cada tarefa rastreia seus ticks consumidos
///   e o número de trocas de contexto (context switches).
/// - **Direct Thread Switch:** Transferência direta de contexto entre tarefas
///   para chamadas IPC síncronas (Fast-Path), sem passar pela fila de prontos.
/// - **Liberação completa de memória:** Quando uma tarefa Ring 3 termina, seu
///   PML4 e todas as páginas de usuário são liberadas automaticamente.
/// - **Tarefa Idle dedicada:** Uma tarefa com prioridade `Idle` que executa
///   `hlt` quando nenhuma outra tarefa está pronta, economizando energia.

use core::sync::atomic::{AtomicBool, AtomicI32, AtomicU64, Ordering};
use crate::vga::Writer;
use crate::gdt;
use crate::memory::{paging, IrqSafeSpinLock};

/// Trava global para acesso concorrente thread-safe / SMP ao escalonador (IrqSafe para prevenir deadlocks com ISR timer).
pub static SCHED_LOCK: IrqSafeSpinLock<()> = IrqSafeSpinLock::new(());

/// Contador global de ticks do escalonador (incrementado a cada preempção).
static SCHED_TICKS: AtomicU64 = AtomicU64::new(0);

/// Contador global de trocas de contexto efetivas.
static CONTEXT_SWITCHES: AtomicU64 = AtomicU64::new(0);

/// Latência e ciclos de CPU gastos no algoritmo de seleção do escalonador (RDTSC).
pub static LAST_SCHED_CYCLES: AtomicU64 = AtomicU64::new(0);
pub static MAX_SCHED_CYCLES: AtomicU64 = AtomicU64::new(0);
pub static TOTAL_SCHED_CYCLES: AtomicU64 = AtomicU64::new(0);
pub static SCHED_SAMPLE_COUNT: AtomicU64 = AtomicU64::new(0);

/// Contadores por CPU alinhados a 64 bytes residem em `crate::smp::PerCpuAccounting`.

/// Rastreia núcleos estacionados em `HLT` sem trabalho `Ready` e se seu timer LAPIC foi mascarado em hardware.
static AP_PARKED: [core::sync::atomic::AtomicBool; crate::gdt::MAX_CPUS] = [const { core::sync::atomic::AtomicBool::new(false) }; crate::gdt::MAX_CPUS];
static AP_TIMER_HW_MASKED: [core::sync::atomic::AtomicBool; crate::gdt::MAX_CPUS] = [const { core::sync::atomic::AtomicBool::new(false) }; crate::gdt::MAX_CPUS];
/// Próximo deadline (em ticks de 10 ms) armado no BSP em modo One-Shot (`u64::MAX` = mascarado).
static BSP_ARMED_DEADLINE_TICK: AtomicU64 = AtomicU64::new(u64::MAX);

/// Acorda um núcleo estacionado via Reschedule IPI (vetor 49) caso haja tarefas prontas para execução paralela.
pub fn wake_one_parked_ap() {
    let online = crate::smp::online_cpus().min(crate::gdt::MAX_CPUS);
    let cur_cpu = crate::smp::current_cpu_id();
    for cpu in 1..online {
        if AP_PARKED[cpu].swap(false, Ordering::AcqRel) {
            if let Some(lapic_id) = crate::smp::cpu_lapic_id(cpu) {
                crate::interrupts::apic::send_ipi(lapic_id, crate::interrupts::apic::RESCHEDULE_IPI_VECTOR);
            }
            return;
        }
    }
    if cur_cpu != 0 && AP_PARKED[0].swap(false, Ordering::AcqRel) {
        if let Some(bsp_lapic) = crate::smp::cpu_lapic_id(0) {
            crate::interrupts::apic::send_ipi(bsp_lapic, crate::interrupts::apic::RESCHEDULE_IPI_VECTOR);
        }
    }
}

/// Calcula o próximo deadline de `TaskState::Sleeping` pendente e programa o LAPIC One-Shot do núcleo (ou mascara se ocioso sem pendências).
fn arm_cpu_deadline_locked(sched: &Scheduler, cpu_id: usize, is_idle: bool, slice_ticks: u64) {
    crate::smp::set_cpu_on_idle(cpu_id, is_idle);
    if cpu_id >= crate::gdt::MAX_CPUS {
        return;
    }

    let mut earliest_sleep: Option<u64> = None;
    for slot in sched.tasks.iter().flatten() {
        if let TaskState::Sleeping(wake_tick) = slot.state {
            earliest_sleep = Some(match earliest_sleep {
                Some(prev) => prev.min(wake_tick),
                None => wake_tick,
            });
        }
    }

    if cpu_id == 0 {
        AP_PARKED[0].store(is_idle, Ordering::Release);
        let now = crate::timer::ticks();
        let mut target: Option<u64> = if !is_idle {
            Some(now.saturating_add(slice_ticks.max(1)))
        } else {
            None
        };
        if let Some(st) = earliest_sleep {
            target = Some(match target {
                Some(cur) => cur.min(st),
                None => st,
            });
        }
        if let Some(nt) = crate::net::next_net_deadline_tick() {
            target = Some(match target {
                Some(cur) => cur.min(nt),
                None => nt,
            });
        }
        if let Some(t) = target {
            BSP_ARMED_DEADLINE_TICK.store(t, Ordering::Release);
            let delta_ticks = t.saturating_sub(now);
            let delay_us = if delta_ticks == 0 {
                1_000
            } else {
                delta_ticks.saturating_mul(10_000).min(60_000_000)
            };
            crate::interrupts::apic::arm_lapic_oneshot_deadline(
                crate::interrupts::apic::LAPIC_TIMER_VECTOR,
                Some(delay_us),
            );
        } else {
            BSP_ARMED_DEADLINE_TICK.store(u64::MAX, Ordering::Release);
            crate::interrupts::apic::arm_lapic_oneshot_deadline(
                crate::interrupts::apic::LAPIC_TIMER_VECTOR,
                None,
            );
        }
        return;
    }

    if is_idle {
        AP_PARKED[cpu_id].store(true, Ordering::Release);
        if !AP_TIMER_HW_MASKED[cpu_id].swap(true, Ordering::AcqRel) {
            crate::interrupts::apic::mask_timer();
        }
        if let Some(st) = earliest_sleep {
            if st < BSP_ARMED_DEADLINE_TICK.load(Ordering::Acquire) {
                if let Some(bsp_lapic) = crate::smp::cpu_lapic_id(0) {
                    crate::interrupts::apic::send_ipi(bsp_lapic, crate::interrupts::apic::RESCHEDULE_IPI_VECTOR);
                }
            }
        }
    } else {
        AP_PARKED[cpu_id].store(false, Ordering::Release);
        AP_TIMER_HW_MASKED[cpu_id].store(false, Ordering::Release);
        let delay_us = slice_ticks.max(1).saturating_mul(10_000).min(60_000_000);
        crate::interrupts::apic::arm_lapic_oneshot_deadline(
            crate::interrupts::apic::LAPIC_TIMER_VECTOR,
            Some(delay_us),
        );
    }
}

#[inline]
pub fn check_ap_idle_before_hlt(cpu_id: usize) -> bool {
    let sched = get();
    sched.prepare_core_idle_or_wake(cpu_id)
}

/// Tarefa de saída aguardando troca efetiva de RSP/CR3 em `stubs.s` antes de liberar pilha/PML4.
static OUTGOING_PID_PER_CPU: [AtomicI32; crate::gdt::MAX_CPUS] = [const { AtomicI32::new(-1) }; crate::gdt::MAX_CPUS];

/// Conclui a liberação da tarefa anterior somente APÓS `mov rsp, rax` ter abandonado sua pilha e CR3.
#[no_mangle]
pub extern "C" fn finish_context_switch() {
    let cpu_id = crate::smp::current_cpu_id();
    if cpu_id >= crate::gdt::MAX_CPUS {
        return;
    }
    let out_raw = OUTGOING_PID_PER_CPU[cpu_id].swap(-1, Ordering::AcqRel);
    if out_raw < 0 {
        return;
    }
    let out_pid = out_raw as usize;
    let mut pml4_to_free = 0u64;
    let mut woke_waiter = false;
    let mut wake_ready = false;
    {
        let _guard = SCHED_LOCK.lock();
        let sched = unsafe { &mut *core::ptr::addr_of_mut!(SCHEDULER) };
        let mut is_zombie = false;
        if let Some(Some(task)) = sched.tasks.get_mut(out_pid) {
            if task.running_on_cpu == Some(cpu_id) {
                task.running_on_cpu = None;
            }
            if task.deferred_pml4_free {
                pml4_to_free = task.pml4_phys;
                task.deferred_pml4_free = false;
            }
            is_zombie = task.state == TaskState::Zombie || task.state == TaskState::Completed;
            wake_ready = task.state == TaskState::Ready && task.priority != TaskPriority::Idle;
        }
        if is_zombie || pml4_to_free != 0 {
            for slot in sched.tasks.iter_mut() {
                if let Some(t) = slot {
                    if t.state == TaskState::WaitingOn(out_pid) {
                        t.state = TaskState::Ready;
                        woke_waiter = true;
                    }
                }
            }
        }
    }
    if pml4_to_free != 0 {
        unsafe { paging::free_user_pml4(pml4_to_free); }
    }
    if woke_waiter || wake_ready {
        wake_one_parked_ap();
    }
}

/// Fallback sincronizado sob `SCHED_LOCK` para trocar para a thread Idle caso `preempt` não encontre substituta.
pub fn switch_to_idle_fallback(cpu_id: usize, outgoing_pid: usize) -> usize {
    let _guard = SCHED_LOCK.lock();
    let sched = unsafe { &mut *core::ptr::addr_of_mut!(SCHEDULER) };
    let idle_id = if cpu_id < crate::gdt::MAX_CPUS { sched.core_idle[cpu_id] } else { 0 };
    let (idle_rsp, idle_pml4) = if let Some(Some(idle)) = sched.tasks.get_mut(idle_id) {
        idle.state = TaskState::Running;
        idle.running_on_cpu = Some(cpu_id);
        (idle.saved_rsp, idle.pml4_phys)
    } else {
        return 0;
    };
    sched.set_core_current(cpu_id, Some(idle_id));
    crate::smp::set_current_pid(cpu_id, Some(idle_id));
    if outgoing_pid != idle_id && cpu_id < crate::gdt::MAX_CPUS {
        OUTGOING_PID_PER_CPU[cpu_id].store(outgoing_pid as i32, Ordering::Release);
    }
    unsafe { paging::load_cr3(idle_pml4); }
    arm_cpu_deadline_locked(sched, cpu_id, true, 0);
    idle_rsp
}

#[inline(always)]
pub fn read_tsc() -> u64 {
    #[cfg(target_arch = "x86_64")]
    unsafe {
        core::arch::x86_64::_rdtsc()
    }
    #[cfg(not(target_arch = "x86_64"))]
    {
        0
    }
}

pub fn last_sched_cycles() -> u64 {
    LAST_SCHED_CYCLES.load(Ordering::Relaxed)
}

pub fn max_sched_cycles() -> u64 {
    MAX_SCHED_CYCLES.load(Ordering::Relaxed)
}

pub fn avg_sched_cycles() -> u64 {
    let count = SCHED_SAMPLE_COUNT.load(Ordering::Relaxed);
    if count > 0 {
        TOTAL_SCHED_CYCLES.load(Ordering::Relaxed) / count
    } else {
        0
    }
}

/// Retorna a tupla (ciclos_ativos, ciclos_em_hlt) para a telemetria do JAHA 1.2
/// somando contadores reais contabilizados por núcleo em `smp::aggregated_cycle_stats`.
pub fn cpu_cycle_stats() -> (u64, u64) {
    crate::smp::aggregated_cycle_stats()
}

// ── Constantes ────────────────────────────────────────────────────────────────

/// Número máximo de tarefas simultâneas no sistema (ampliado para 64 no Jinn Browser 0.8.2).
pub const MAX_TASKS: usize = 64;

/// Número máximo de descritores de arquivos e sockets por tarefa.
pub const MAX_TASK_FDS: usize = 32;

/// Número máximo de páginas dinâmicas que uma tarefa pode alocar via sys_alloc_page.
/// Quantidade máxima de páginas dinâmicas rastreadas por processo de usuário (16 MiB no perfil Standard).
pub const MAX_DYNAMIC_PAGES: usize = 4096;

/// Faixa de endereçamento virtual reservada para o heap de usuário.
pub const USER_HEAP_BASE: u64 = 0x0000_1000_0000;
pub const USER_HEAP_MAX:  u64 = 0x0000_2000_0000;

/// Faixa de endereçamento virtual reservada para buffers compartilhados do JDA (Zero-Copy Paging).
pub const USER_JDA_BASE: u64 = 0x0000_3000_0000;
pub const USER_JDA_MAX:  u64 = 0x0000_4000_0000;

/// Faixa de endereçamento virtual reservada para mapeamentos de buffers do Kernel DMA Manager (KDM).
pub const USER_DMA_BASE: u64 = 0x0000_5000_0000;
pub const USER_DMA_MAX:  u64 = 0x0000_6000_0000;

/// Descritor de arquivo aberto por uma tarefa no VFS.
#[derive(Debug, Clone, Copy)]
pub struct TaskFileDescriptor {
    pub vfs_handle: u64,
    pub path: [u8; crate::vfs::MAX_PATH_LEN],
    pub path_len: usize,
    pub offset: u64,
    pub flags: u32,
}

/// Descritor unificado por processo (Arquivo VFS ou Socket de Rede).
#[derive(Debug, Clone, Copy)]
pub enum TaskDescriptor {
    File(TaskFileDescriptor),
    Socket(usize), // índice na SOCKET_TABLE global
}

/// Tamanho da pilha de kernel de cada tarefa (32 KiB — ring 0).
pub const KSTACK_SIZE: usize = 32768;

/// Tamanho da pilha de usuário de cada tarefa (512 KiB — ring 3).
pub const USTACK_SIZE: usize = 524288;

/// Endereço virtual base das pilhas de usuário.
/// Cada tarefa recebe: USER_STACK_BASE - (id * USTACK_SIZE).
const USER_STACK_BASE: u64 = 0x0000_7FFF_F000_0000;

/// Quantum (em ticks) atribuído a cada nível de prioridade.
/// Tarefas RealTime recebem mais tempo contínuo de CPU.
const QUANTUM_REALTIME: u64 = 4;
const QUANTUM_NORMAL:   u64 = 2;
const QUANTUM_IDLE:     u64 = 1;

// ── Estado global ─────────────────────────────────────────────────────────────

static CURRENT_TASK:       AtomicI32 = AtomicI32::new(-1);
pub(crate) static YIELDED: [AtomicBool; crate::gdt::MAX_CPUS] = [const { AtomicBool::new(false) }; crate::gdt::MAX_CPUS];
static TIMER_PREEMPTIONS:   AtomicU64 = AtomicU64::new(0);
static VOLUNTARY_YIELDS:    AtomicU64 = AtomicU64::new(0);

/// Retorna o PID (índice) da tarefa atualmente em execução no núcleo chamador.
pub fn current_pid() -> usize {
    let cpu_id = crate::smp::current_cpu_id();
    if let Some(pid) = crate::smp::get_current_pid(cpu_id) {
        pid
    } else {
        let idx = CURRENT_TASK.load(Ordering::SeqCst);
        if idx < 0 { 0 } else { idx as usize }
    }
}

/// Verifica se o processo atual possui a capacidade de driver informada.
/// Tarefa 0 (kernel / threads de sistema) possui todas as capacidades implicitamente.
pub fn current_has_cap(cap: u32) -> bool {
    let pid = current_pid();
    if pid == 0 {
        return true;
    }
    let _guard = SCHED_LOCK.lock();
    let sched = unsafe { &*core::ptr::addr_of!(SCHEDULER) };
    if let Some(Some(ref task)) = sched.tasks.get(pid) {
        (task.driver_caps & cap) != 0
    } else {
        false
    }
}

/// Verifica se a tarefa corrente em Ring 3 possui uma flag de restrição (deny-cap).
/// Tarefas Ring 0 (`pid == 0` ou `Ring::Kernel`) nunca sofrem negação por deny-cap.
pub fn current_has_deny_cap(cap: u32) -> bool {
    let pid = current_pid();
    if pid == 0 {
        return false;
    }
    let _guard = SCHED_LOCK.lock();
    // SAFETY: SCHED_LOCK garante acesso exclusivo/sincronizado ao array estático SCHEDULER.
    let sched = unsafe { &*core::ptr::addr_of!(SCHEDULER) };
    if let Some(Some(ref task)) = sched.tasks.get(pid) {
        if task.ring == Ring::Kernel {
            return false;
        }
        (task.driver_caps & cap) != 0
    } else {
        false
    }
}

/// Retorna a tupla (UID, GID) POSIX da tarefa atualmente em execução.
/// Tarefa 0 (kernel / sistema) retorna rigorosamente (0, 0) [root].
pub fn current_uid_gid() -> (u32, u32) {
    let pid = current_pid();
    if pid == 0 {
        return (0, 0);
    }
    let _guard = SCHED_LOCK.lock();
    let sched = unsafe { &*core::ptr::addr_of!(SCHEDULER) };
    if let Some(Some(ref task)) = sched.tasks.get(pid) {
        (task.uid, task.gid)
    } else {
        (0, 0)
    }
}

/// Concede uma capacidade de driver ao processo especificado por PID.
pub fn grant_driver_cap(pid: usize, cap: u32) {
    if pid >= MAX_TASKS {
        return;
    }
    let _guard = SCHED_LOCK.lock();
    let sched = unsafe { &mut *core::ptr::addr_of_mut!(SCHEDULER) };
    if let Some(Some(ref mut task)) = sched.tasks.get_mut(pid) {
        task.driver_caps |= cap;
    }
}

/// Revoga uma capacidade de driver do processo especificado por PID.
pub fn revoke_driver_cap(pid: usize, cap: u32) {
    if pid >= MAX_TASKS {
        return;
    }
    let _guard = SCHED_LOCK.lock();
    let sched = unsafe { &mut *core::ptr::addr_of_mut!(SCHEDULER) };
    if let Some(Some(ref mut task)) = sched.tasks.get_mut(pid) {
        task.driver_caps &= !cap;
    }
}


/// Marca que a tarefa atual solicitou yield voluntário de CPU.
pub fn set_yielded() {
    let cpu_id = crate::smp::current_cpu_id();
    if cpu_id < crate::gdt::MAX_CPUS {
        YIELDED[cpu_id].store(true, Ordering::SeqCst);
    }
}

/// Cede voluntariamente o quantum de CPU restante para a próxima tarefa pronta.
pub fn yield_now() {
    let cpu_id = crate::smp::current_cpu_id();
    if cpu_id < crate::gdt::MAX_CPUS {
        YIELDED[cpu_id].store(true, Ordering::SeqCst);
    }
    // Dispara o vetor dedicado de reescalonamento (49) sem tocar nos contadores IRQ0 do PIC legado.
    unsafe { core::arch::asm!("int 49"); }
}

#[allow(dead_code)]
pub fn current_task_index() -> i32 {
    CURRENT_TASK.load(Ordering::SeqCst)
}

/// Retorna o número total de preempções realizadas pelo escalonador.
pub fn sched_ticks() -> u64 {
    SCHED_TICKS.load(Ordering::Relaxed)
}

/// Retorna o total de preempções forçadas por interrupção de hardware (timer IRQ0).
pub fn timer_preemptions() -> u64 {
    TIMER_PREEMPTIONS.load(Ordering::Relaxed)
}

/// Retorna o total de trocas provocadas por yield voluntário (sys_yield).
pub fn voluntary_yields() -> u64 {
    VOLUNTARY_YIELDS.load(Ordering::Relaxed)
}

/// Retorna o número total de trocas de contexto efetivas.
pub fn context_switches() -> u64 {
    CONTEXT_SWITCHES.load(Ordering::Relaxed)
}

// ── Tipos de dados ────────────────────────────────────────────────────────────

/// Nível de privilégio de execução da tarefa.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ring {
    /// Kernel: executa em Ring 0 com acesso total ao hardware.
    Kernel = 0,
    /// Usuário: executa em Ring 3, sem acesso direto ao hardware.
    User   = 3,
}

/// Estado atual de uma tarefa no escalonador.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TaskState {
    /// Pronta para executar, esperando sua vez.
    Ready,
    /// Atualmente executando na CPU.
    Running,
    /// Bloqueada esperando I/O ou IPC.
    Blocked,
    /// Dormindo até determinado tick do timer (custo zero CPU).
    Sleeping(u64),
    /// Bloqueada esperando outra tarefa terminar (waitpid).
    WaitingOn(usize),
    /// Finalizada mas não coletada (código de saída disponível).
    Zombie,
    /// Finalizada e coletada. O slot pode ser reutilizado.
    Completed,
}

/// Prioridade de escalonamento.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum TaskPriority {
    /// Só executa quando nenhuma outra tarefa está pronta.
    Idle     = 0,
    /// Prioridade padrão para processos de usuário.
    Normal   = 1,
    /// Prioridade elevada — nunca é preterida por tarefas Normal.
    RealTime = 2,
}

/// Representa uma tarefa (processo) no sistema.
#[repr(align(64))]
pub struct Task {
    /// Identificador único (igual ao índice no array do escalonador).
    pub id: usize,
    /// Nome descritivo para debug.
    pub name: &'static str,
    /// Estado atual no ciclo de vida.
    pub state: TaskState,
    /// Prioridade de escalonamento.
    pub priority: TaskPriority,
    /// Nível de privilégio de execução.
    pub ring: Ring,
    /// RSP salvo durante a última preempção (aponta para o frame de contexto).
    pub saved_rsp: usize,
    /// Endereço físico da pilha de kernel desta tarefa (para o TSS.RSP0).
    pub kstack_top: usize,
    /// Address of the task's top-level page table (PML4).
    pub pml4_phys: u64,
    /// Código de saída (válido quando state == Zombie).
    pub exit_code: i32,
    /// Estado arquitetural da FPU/SIMD salvo para esta tarefa (512 bytes alinhados a 16).
    pub fpu_state: crate::fpu::FpuState,
    /// Rastreamento preguiçoso de FPU/SIMD (reduz latência de troca de contexto para tarefas de I/O puro).
    pub fpu_used: bool,

    // ── Contabilização de CPU ─────────────────────────────────────────────
    /// Número de ticks de timer consumidos por esta tarefa.
    pub cpu_ticks: u64,
    /// Número de vezes que esta tarefa foi despachada (context switches).
    pub ctx_switches: u64,
    /// Trocas de contexto provocadas por preempção forçada de hardware (IRQ0).
    pub irq_preemptions: u64,
    /// Trocas de contexto provocadas por cessão voluntária (sys_yield).
    pub voluntary_yields: u64,
    /// Quantum restante antes da próxima preempção forçada.
    pub quantum_remaining: u64,

    // ── Descritores Unificados do Processo ────────────────────────────────
    /// Descritores unificados abertos pela tarefa (VFS ou Sockets de Rede).
    pub fds: [Option<TaskDescriptor>; MAX_TASK_FDS],

    // ── Páginas Dinâmicas de Usuário (Heap) ───────────────────────────────
    /// Registro explícito de páginas virtuais alocadas via sys_alloc_page (0 se livre).
    pub dynamic_pages: [u64; MAX_DYNAMIC_PAGES],

    // ── Idempotência no Ciclo de Vida ─────────────────────────────────────
    /// Flag atômica que assegura que a rotina de limpeza execute rigorosamente uma única vez.
    pub cleanup_done: bool,
    pub deferred_pml4_free: bool,

    // ── Gerenciamento e Limites de Recursos ────────────────────────────────
    /// Contabilidade em tempo real dos recursos alocados.
    pub resources: crate::resources::ProcessResources,
    /// Limites configuráveis de consumo para esta tarefa.
    pub limits: crate::resources::ResourceLimits,

    // ── Rastreamento SMP ──────────────────────────────────────────────────
    /// Núcleo de CPU em que a tarefa está alocada ou executando no momento.
    pub running_on_cpu: Option<usize>,

    // ── Hierarquia e Segurança de Processos ────────────────────────────────
    /// PID do processo pai (None se for processo raiz/kernel/init).
    pub parent_pid: Option<usize>,
    /// Token de geração do PID para proteção contra reaproveitamento de slot.
    pub generation: u64,
    /// Máscara de bits de capacidades concedidas a este processo (ex: DRIVER_CAP_DMA).
    pub driver_caps: u32,
    /// UID (User ID) POSIX do processo.
    pub uid: u32,
    /// GID (Group ID) POSIX do processo.
    pub gid: u32,
}

// ── Estrutura do escalonador ──────────────────────────────────────────────────

/// Pilhas de kernel alocadas estaticamente (Ring 0).
/// Ring 3 usa páginas alocadas dinamicamente.
static mut KSTACKS: [[u8; KSTACK_SIZE]; MAX_TASKS] = [[0u8; KSTACK_SIZE]; MAX_TASKS];

pub struct Scheduler {
    pub tasks: [Option<Task>; MAX_TASKS],
    next_id: usize,
    current: Option<usize>,
    pub core_current: [Option<usize>; crate::gdt::MAX_CPUS],
    pub core_idle: [usize; crate::gdt::MAX_CPUS],
    pub slot_generation: [u64; MAX_TASKS],
}

// ── Instância global ──────────────────────────────────────────────────────────

pub static mut SCHEDULER: Scheduler = Scheduler::new();

/// Acesso à instância global do escalonador.
///
/// # Safety
/// Deve ser chamado somente quando as interrupções estão desabilitadas
/// ou quando se sabe que não há reentrada.
pub fn get() -> &'static mut Scheduler {
    unsafe { &mut *core::ptr::addr_of_mut!(SCHEDULER) }
}

// ── Implementação do escalonador ──────────────────────────────────────────────

impl Scheduler {
    pub const fn new() -> Self {
        const NONE_TASK: Option<Task> = None;
        const NONE_CORE: Option<usize> = None;
        Scheduler {
            tasks:   [NONE_TASK; MAX_TASKS],
            next_id: 0,
            current: None,
            core_current: [NONE_CORE; crate::gdt::MAX_CPUS],
            core_idle: [0; crate::gdt::MAX_CPUS],
            slot_generation: [1; MAX_TASKS],
        }
    }

    /// Atualiza a tarefa corrente no núcleo especificado e sincroniza CURRENT_TASK no BSP.
    pub fn set_core_current(&mut self, cpu_id: usize, pid: Option<usize>) {
        if cpu_id < crate::gdt::MAX_CPUS {
            self.core_current[cpu_id] = pid;
            if cpu_id == 0 {
                self.current = pid;
                CURRENT_TASK.store(pid.map(|p| p as i32).unwrap_or(-1), Ordering::SeqCst);
            }
        }
    }


    // ── Criação de tarefas ────────────────────────────────────────────────────

    /// Encontra um slot de tarefa disponível ou recicla uma tarefa finalizada (Zombie/Completed).
    pub fn find_or_recycle_slot(&mut self) -> Option<usize> {
        let max_alloc = MAX_TASKS - crate::gdt::MAX_CPUS;
        let start = if self.next_id >= 1 && self.next_id < max_alloc {
            self.next_id
        } else {
            1
        };
        // 1. Procura primeiro por slots desocupados (None) em round-robin
        for offset in 0..(max_alloc - 1) {
            let idx = 1 + (start - 1 + offset) % (max_alloc - 1);
            if self.tasks[idx].is_none() {
                return Some(idx);
            }
        }
        // 2. Se todos os slots estiverem preenchidos, recicla tarefas encerradas
        for offset in 0..(max_alloc - 1) {
            let idx = 1 + (start - 1 + offset) % (max_alloc - 1);
            if let Some(t) = &self.tasks[idx] {
                if (t.state == TaskState::Zombie || t.state == TaskState::Completed) && t.running_on_cpu.is_none() {
                    self.tasks[idx] = None;
                    self.slot_generation[idx] = self.slot_generation[idx].wrapping_add(1);
                    return Some(idx);
                }
            }
        }
        None
    }

    /// Cria uma tarefa de **kernel (Ring 0)**.
    ///
    /// A tarefa executa com todos os privilégios do kernel.
    /// A pilha é alocada estaticamente em BSS.
    pub fn add_task(&mut self, name: &'static str, entry: fn()) -> usize {
        self.add_task_inner(name, entry, Ring::Kernel, TaskPriority::Normal)
    }

    /// Cria uma tarefa de **usuário (Ring 3)** a partir de um executável ELF na memória.
    pub fn add_user_task(&mut self, name: &'static str, elf_data: &[u8]) -> usize {
        if let Some(id) = self.find_or_recycle_slot() {
            // 1. Espaço de endereçamento isolado
            let pml4_phys = paging::clone_kernel_pml4();

            // 2. Carregar o ELF no PML4 do processo
            let (entry_virt, elf_frames) = match crate::elf::load_elf(elf_data, pml4_phys) {
                Ok(res) => res,
                Err(_) => {
                    unsafe { paging::free_user_pml4(pml4_phys); }
                    return 0;
                }
            };

            return self.setup_and_register_user_task(id, name, entry_virt, pml4_phys, elf_frames);
        }
        0
    }

    /// Cria uma tarefa de **usuário (Ring 3)** carregando o executável ELF a partir do VFS.
    pub fn add_user_task_from_vfs(&mut self, name: &'static str, path: &str) -> usize {
        if let Some(id) = self.find_or_recycle_slot() {
            // 1. Espaço de endereçamento isolado
            let pml4_phys = paging::clone_kernel_pml4();

            // 2. Carregar o ELF do VFS no PML4 do processo
            let (entry_virt, elf_frames) = match crate::elf::load_elf_from_vfs(path, pml4_phys) {
                Ok(res) => res,
                Err(_) => {
                    unsafe { paging::free_user_pml4(pml4_phys); }
                    return 0;
                }
            };

            return self.setup_and_register_user_task(id, name, entry_virt, pml4_phys, elf_frames);
        }
        0
    }

    /// Cria uma tarefa de usuário Ring 3 a partir do VFS passando argumentos (`argv`) e variáveis (`envp`).
    pub fn spawn_user_task_from_vfs(
        &mut self,
        path: &str,
        argv: &[&str],
        envp: &[&str],
    ) -> Result<usize, isize> {
        // 1. Espaço de endereçamento isolado
        let pml4_phys = paging::clone_kernel_pml4();

        // 2. Carregar o ELF do VFS (SEM SEGURAR SCHED_LOCK)
        let (entry_virt, elf_frames) = match crate::elf::load_elf_from_vfs(path, pml4_phys) {
            Ok(res) => res,
            Err(e) => {
                unsafe { paging::free_user_pml4(pml4_phys); }
                return Err(e.to_errno());
            }
        };

        // 3. Montar a pilha de usuário com argv e envp (SEM SEGURAR SCHED_LOCK)
        let (user_rsp, argc, argv_ptr, envp_ptr, stack_frames) =
            match crate::elf::setup_user_stack_with_args(pml4_phys, 0, argv, envp) {
                Ok(res) => res,
                Err(e) => {
                    unsafe { paging::free_user_pml4(pml4_phys); }
                    return Err(e.to_errno());
                }
            };

        let flags: u64;
        unsafe {
            core::arch::asm!("pushfq; pop {}", out(reg) flags, options(nomem, nostack));
            core::arch::asm!("cli", options(nomem, nostack));
        }

        let _guard = SCHED_LOCK.lock();
        if let Some(id) = self.find_or_recycle_slot() {
            // 4. Configurar pilha de kernel
            let kstack_base = unsafe { KSTACKS[id].as_ptr() as usize };
            let kstack_top = (kstack_base + KSTACK_SIZE) & !15;

            let cs_sel = gdt::USER_CODE_SEL as u64;
            let ss_sel = gdt::USER_DATA_SEL as u64;

            let mut sp = kstack_top;
            let rflags: u64 = 0x202; // IF=1

            sp -= 8; unsafe { (sp as *mut u64).write_volatile(ss_sel); }
            let abi_rsp = (user_rsp - 8) as u64; // RSP % 16 == 8 para entrada de função rustc ABI (_start)
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(abi_rsp); }
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(rflags); }
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(cs_sel); }
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(entry_virt); }

            // Dummy vector + error code (consumidos pelo stub)
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(0); }
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(0); }

            // GPRs: rax, rcx, rdx, rbx, rbp, rsi, rdi, r8..r15
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(0); }
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(0); }
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(envp_ptr as u64); }
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(0); }
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(0); }
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(argv_ptr as u64); }
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(argc as u64); }
            for _ in 0..8 {
                sp -= 8;
                unsafe { (sp as *mut u64).write_volatile(0); }
            }

            let mut res = crate::resources::ProcessResources::new();
            let profile = crate::hardware_profiler::get_profile();
            let limits = crate::resources::ResourceLimits::user_for_profile(profile);
            let _ = res.check_and_alloc_frames(stack_frames + elf_frames, &limits);

            let task_name = if path.contains("browser") || path.contains("BROWSER") {
                "browser[U3]"
            } else if path.contains("ola") || path.contains("OLA") {
                "ola[U3]"
            } else {
                "spawned-user[U3]"
            };

            let caller_pid = current_pid();
            let parent_pid = if caller_pid != id { Some(caller_pid) } else { None };
            let gen = self.slot_generation[id];

            let initial_caps = if path.contains("browser") || path.contains("BROWSER") {
                crate::drivers::device_manager::CAP_DENY_PRIVATE_VFS
            } else {
                0
            };

            self.tasks[id] = Some(Task {
                id,
                name: task_name,
                state: TaskState::Ready,
                priority: TaskPriority::Normal,
                ring: Ring::User,
                saved_rsp: sp,
                kstack_top,
                pml4_phys,
                exit_code: 0,
                fpu_state: crate::fpu::FpuState::new_user_default(),
                fpu_used: true,
                cpu_ticks: 0,
                ctx_switches: 0,
                irq_preemptions: 0,
                voluntary_yields: 0,
                quantum_remaining: QUANTUM_NORMAL,
                fds: [None; MAX_TASK_FDS],
                dynamic_pages: [0; MAX_DYNAMIC_PAGES],
                cleanup_done: false,
                deferred_pml4_free: false,
                resources: res,
                limits,
                running_on_cpu: None,
                parent_pid,
                generation: gen,
                driver_caps: initial_caps,
                uid: 1000,
                gid: 1000,
            });
            let max_alloc = MAX_TASKS - crate::gdt::MAX_CPUS;
            self.next_id = (id + 1) % max_alloc;
            if self.next_id == 0 { self.next_id = 1; }
            crate::ipc::register(id);
            drop(_guard);
            wake_one_parked_ap();
            if (flags & 0x200) != 0 {
                unsafe { core::arch::asm!("sti", options(nomem, nostack)); }
            }
            return Ok(id);
        }

        drop(_guard);
        if (flags & 0x200) != 0 {
            unsafe { core::arch::asm!("sti", options(nomem, nostack)); }
        }
        unsafe { paging::free_user_pml4(pml4_phys); }
        Err(-24) // EMFILE (limite de tarefas atingido)
    }

    /// Cria uma tarefa de usuário Ring 3 a partir de uma imagem ELF na memória,
    /// passando argumentos (`argv`) e variáveis (`envp`).
    pub fn spawn_user_task_from_memory(
        &mut self,
        name: &'static str,
        elf_data: &[u8],
        argv: &[&str],
        envp: &[&str],
    ) -> Result<usize, isize> {
        // 1. Espaço de endereçamento isolado
        let pml4_phys = paging::clone_kernel_pml4();

        // 2. Carregar o ELF da memória no PML4 do processo
        let (entry_virt, elf_frames) = match crate::elf::load_elf(elf_data, pml4_phys) {
            Ok(res) => res,
            Err(e) => {
                unsafe { paging::free_user_pml4(pml4_phys); }
                return Err(e.to_errno());
            }
        };

        // 3. Montar a pilha de usuário com argv e envp
        let (user_rsp, argc, argv_ptr, envp_ptr, stack_frames) =
            match crate::elf::setup_user_stack_with_args(pml4_phys, 0, argv, envp) {
                Ok(res) => res,
                Err(e) => {
                    unsafe { paging::free_user_pml4(pml4_phys); }
                    return Err(e.to_errno());
                }
            };

        let flags: u64;
        unsafe {
            core::arch::asm!("pushfq; pop {}", out(reg) flags, options(nomem, nostack));
            core::arch::asm!("cli", options(nomem, nostack));
        }

        let _guard = SCHED_LOCK.lock();
        if let Some(id) = self.find_or_recycle_slot() {
            // 4. Configurar pilha de kernel
            let kstack_base = unsafe { KSTACKS[id].as_ptr() as usize };
            let kstack_top = (kstack_base + KSTACK_SIZE) & !15;

            let cs_sel = gdt::USER_CODE_SEL as u64;
            let ss_sel = gdt::USER_DATA_SEL as u64;

            let mut sp = kstack_top;
            let rflags: u64 = 0x202; // IF=1

            sp -= 8; unsafe { (sp as *mut u64).write_volatile(ss_sel); }
            let abi_rsp = (user_rsp - 8) as u64; // RSP % 16 == 8 para entrada de função rustc ABI (_start)
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(abi_rsp); }
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(rflags); }
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(cs_sel); }
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(entry_virt); }

            // Dummy vector + error code (consumidos pelo stub)
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(0); }
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(0); }

            // GPRs: rax, rcx, rdx, rbx, rbp, rsi, rdi, r8..r15
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(0); }
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(0); }
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(envp_ptr as u64); }
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(0); }
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(0); }
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(argv_ptr as u64); }
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(argc as u64); }
            for _ in 0..8 {
                sp -= 8;
                unsafe { (sp as *mut u64).write_volatile(0); }
            }

            let mut res = crate::resources::ProcessResources::new();
            let profile = crate::hardware_profiler::get_profile();
            let limits = crate::resources::ResourceLimits::user_for_profile(profile);
            let _ = res.check_and_alloc_frames(stack_frames + elf_frames, &limits);

            let caller_pid = current_pid();
            let parent_pid = if caller_pid != id { Some(caller_pid) } else { None };
            let gen = self.slot_generation[id];

            let initial_caps = if name.contains("browser") || name.contains("BROWSER") {
                crate::drivers::device_manager::CAP_DENY_PRIVATE_VFS
            } else {
                0
            };

            self.tasks[id] = Some(Task {
                id,
                name,
                state: TaskState::Ready,
                priority: TaskPriority::Normal,
                ring: Ring::User,
                saved_rsp: sp,
                kstack_top,
                pml4_phys,
                exit_code: 0,
                fpu_state: crate::fpu::FpuState::new_user_default(),
                fpu_used: true,
                cpu_ticks: 0,
                ctx_switches: 0,
                irq_preemptions: 0,
                voluntary_yields: 0,
                quantum_remaining: QUANTUM_NORMAL,
                fds: [None; MAX_TASK_FDS],
                dynamic_pages: [0; MAX_DYNAMIC_PAGES],
                cleanup_done: false,
                deferred_pml4_free: false,
                resources: res,
                limits,
                running_on_cpu: None,
                parent_pid,
                generation: gen,
                driver_caps: initial_caps,
                uid: 1000,
                gid: 1000,
            });
            let max_alloc = MAX_TASKS - crate::gdt::MAX_CPUS;
            self.next_id = (id + 1) % max_alloc;
            if self.next_id == 0 { self.next_id = 1; }
            crate::ipc::register(id);
            drop(_guard);
            wake_one_parked_ap();
            if (flags & 0x200) != 0 {
                unsafe { core::arch::asm!("sti", options(nomem, nostack)); }
            }
            return Ok(id);
        }

        drop(_guard);
        if (flags & 0x200) != 0 {
            unsafe { core::arch::asm!("sti", options(nomem, nostack)); }
        }
        unsafe { paging::free_user_pml4(pml4_phys); }
        Err(-24) // EMFILE (limite de tarefas atingido)
    }

    /// Substitui a imagem do processo atual (`execve`) a partir de um executável ELF no VFS.
    ///
    /// Se a validação, carregamento ou alocação falhar, nenhuma alteração é feita
    /// no processo chamador, retornando `Err(errno)`.
    ///
    /// Se for bem-sucedido, comuta o PML4 em CR3, atualiza os recursos e retorna
    /// `(entry_rip, user_rsp, argc, argv_ptr, envp_ptr)`.
    pub fn replace_task_image_from_vfs(
        &mut self,
        pid: usize,
        path: &str,
        argv: &[&str],
        envp: &[&str],
    ) -> Result<(u64, usize, usize, usize, usize), isize> {
        let _guard = SCHED_LOCK.lock();

        // 1. Cria o novo espaço de endereçamento limpo
        let pml4_new = paging::clone_kernel_pml4();

        // 2. Carrega o ELF no novo PML4
        let (entry_virt, elf_frames) = match crate::elf::load_elf_from_vfs(path, pml4_new) {
            Ok(res) => res,
            Err(e) => {
                unsafe { paging::free_user_pml4(pml4_new); }
                return Err(e.to_errno());
            }
        };

        // 3. Monta a nova pilha com os argumentos e variáveis de ambiente
        let (user_rsp, argc, argv_ptr, envp_ptr, stack_frames) =
            match crate::elf::setup_user_stack_with_args(pml4_new, pid, argv, envp) {
                Ok(res) => res,
                Err(e) => {
                    unsafe { paging::free_user_pml4(pml4_new); }
                    return Err(e.to_errno());
                }
            };

        // ─────────────────────────────────────────────────────────────────
        // PONTO DE COMMIT (Não há mais falhas a partir deste ponto)
        // ─────────────────────────────────────────────────────────────────
        let task = match self.tasks.get_mut(pid).and_then(|t| t.as_mut()) {
            Some(t) => t,
            None => {
                unsafe { paging::free_user_pml4(pml4_new); }
                return Err(-3); // ESRCH
            }
        };

        let pml4_old = task.pml4_phys;

        // Limpa janelas GUI criadas pela imagem antiga
        crate::gui::close_windows_for_pid(pid);

        // Libera buffers Zero-Copy criados pela imagem antiga
        crate::jda::shmem::SHARED_BUFFER_POOL.lock().release_all_for_pid(pid);

        // Contabiliza páginas dinâmicas liberadas da imagem antiga
        let dynamic_count = task.dynamic_pages.iter().filter(|&&p| p != 0).count();
        if dynamic_count > 0 {
            crate::memory::FREED_DYNAMIC_PAGES.fetch_add(dynamic_count as u64, core::sync::atomic::Ordering::Relaxed);
        }

        // Zera o registro de páginas dinâmicas antigas
        task.dynamic_pages = [0; MAX_DYNAMIC_PAGES];

        // Atualiza a tabela de páginas ativa e recursos
        task.pml4_phys = pml4_new;
        task.resources.allocated_frames = elf_frames + stack_frames;
        task.resources.open_windows = 0;
        task.resources.open_jda_buffers = 0;

        // Reinicializa o estado FPU para o novo executável e carrega registradores zerados
        task.fpu_state = crate::fpu::FpuState::new_user_default();
        unsafe {
            crate::fpu::fxrstor64(&task.fpu_state);
        }

        // Comuta CR3 para o novo espaço de usuário
        unsafe {
            paging::load_cr3(pml4_new);
            // Libera a memória do espaço de endereçamento antigo
            paging::free_user_pml4(pml4_old);
        }

        Ok((entry_virt, user_rsp, argc, argv_ptr, envp_ptr))
    }

    /// Monta o contexto inicial da pilha e registra a tarefa de usuário.
    fn setup_and_register_user_task(
        &mut self,
        id: usize,
        name: &'static str,
        entry_virt: u64,
        pml4_phys: u64,
        elf_frames: usize,
    ) -> usize {
        // Pilha de kernel (Ring 0)
        let kstack_base = unsafe { KSTACKS[id].as_ptr() as usize };
        let kstack_top  = (kstack_base + KSTACK_SIZE) & !15;

        // Pilha de usuário (Ring 3) mapeada no PML4 isolado
        let user_rsp = self.setup_user_stack(id, pml4_phys);
        let cs_sel = gdt::USER_CODE_SEL as u64;
        let ss_sel = gdt::USER_DATA_SEL as u64;

        // Frame iretq na pilha de kernel
        let mut sp = kstack_top;
        let rflags: u64 = 0x202; // IF=1

        sp -= 8; unsafe { (sp as *mut u64).write_volatile(ss_sel); }
        let abi_rsp = (user_rsp - 8) as u64; // RSP % 16 == 8 para entrada de função rustc ABI (_start)
        sp -= 8; unsafe { (sp as *mut u64).write_volatile(abi_rsp); }
        sp -= 8; unsafe { (sp as *mut u64).write_volatile(rflags); }
        sp -= 8; unsafe { (sp as *mut u64).write_volatile(cs_sel); }
        sp -= 8; unsafe { (sp as *mut u64).write_volatile(entry_virt); }

        // Dummy vector + error code (consumidos pelo irq_common)
        sp -= 8; unsafe { (sp as *mut u64).write_volatile(0); }
        sp -= 8; unsafe { (sp as *mut u64).write_volatile(0); }

        // Registradores GPR (15 regs: r15 a rax) zerados
        for _ in 0..15 {
            sp -= 8;
            unsafe { (sp as *mut u64).write_volatile(0); }
        }

        let mut res = crate::resources::ProcessResources::new();
        let profile = crate::hardware_profiler::get_profile();
        let limits = crate::resources::ResourceLimits::user_for_profile(profile);
        // Frames alocados para a pilha de usuário (256 KiB = 64 frames) + frames do ELF
        let _ = res.check_and_alloc_frames((USTACK_SIZE / 4096) + elf_frames, &limits);

        let caller_pid = current_pid();
        let parent_pid = if caller_pid != id { Some(caller_pid) } else { None };
        let gen = self.slot_generation[id];

        self.tasks[id] = Some(Task {
            id,
            name,
            state:     TaskState::Ready,
            priority:  TaskPriority::Normal,
            ring:      Ring::User,
            saved_rsp: sp,
            kstack_top,
            pml4_phys,
            exit_code: 0,
            fpu_used:  true,
            fpu_state: crate::fpu::FpuState::new_user_default(),
            cpu_ticks: 0,
            ctx_switches: 0,
            irq_preemptions: 0,
            voluntary_yields: 0,
            quantum_remaining: QUANTUM_NORMAL,
            fds: [None; MAX_TASK_FDS],
            dynamic_pages: [0; MAX_DYNAMIC_PAGES],
            cleanup_done: false,
            deferred_pml4_free: false,
            resources: res,
            limits,
            running_on_cpu: None,
            parent_pid,
            generation: gen,
            driver_caps: 0,
            uid: 1000,
            gid: 1000,
        });
        let max_alloc = MAX_TASKS - crate::gdt::MAX_CPUS;
        self.next_id = (id + 1) % max_alloc;
        if self.next_id == 0 { self.next_id = 1; }
        wake_one_parked_ap();
        id
    }

    /// Cria uma tarefa com prioridade específica.
    pub fn add_task_with_priority(
        &mut self,
        name:     &'static str,
        entry:    fn(),
        ring:     Ring,
        priority: TaskPriority,
    ) -> usize {
        self.add_task_inner(name, entry, ring, priority)
    }

    /// Cria a tarefa Idle dedicada para um núcleo específico (Ring 0, prioridade Idle).
    pub fn add_idle_task_for_cpu(&mut self, cpu_id: usize) -> usize {
        let name = match cpu_id {
            0 => "idle[K-0]",
            1 => "idle[K-1]",
            2 => "idle[K-2]",
            3 => "idle[K-3]",
            4 => "idle[K-4]",
            5 => "idle[K-5]",
            6 => "idle[K-6]",
            7 => "idle[K-7]",
            _ => "idle[K]",
        };
        let id = self.add_task_inner(name, idle_task_entry, Ring::Kernel, TaskPriority::Idle);
        if cpu_id < crate::gdt::MAX_CPUS {
            self.core_idle[cpu_id] = id;
        }
        id
    }

    /// Cria a tarefa Idle dedicada do BSP (Ring 0, prioridade Idle).
    ///
    /// Só executa quando nenhuma outra tarefa está pronta.
    /// Economiza energia executando `hlt` em loop.
    pub fn add_idle_task(&mut self) -> usize {
        self.add_idle_task_for_cpu(0)
    }

    /// Cria uma tarefa Idle dedicada para um núcleo AP secundário, alocando
    /// em slots altos (MAX_TASKS - cpu_id) para não colidir com os PIDs principais 0..4.
    pub fn add_ap_idle_task(&mut self, cpu_id: usize) -> usize {
        let name = match cpu_id {
            1 => "idle[K-1]",
            2 => "idle[K-2]",
            3 => "idle[K-3]",
            4 => "idle[K-4]",
            5 => "idle[K-5]",
            6 => "idle[K-6]",
            7 => "idle[K-7]",
            _ => "idle[K]",
        };
        let slot = MAX_TASKS - cpu_id;
        let pml4_phys = paging::current_cr3();

        let kstack_base = unsafe { KSTACKS[slot].as_ptr() as usize };
        let kstack_top  = (kstack_base + KSTACK_SIZE) & !15;

        let cs = crate::gdt::KERNEL_CODE_SEL as u64;
        let ss = crate::gdt::KERNEL_DATA_SEL as u64;
        
        let mut sp = kstack_top;
        let rflags: u64 = 0x202;

        sp -= 8; unsafe { (sp as *mut u64).write_volatile(ss); }
        let abi_rsp = kstack_top - 8; sp -= 8; unsafe { (sp as *mut u64).write_volatile(abi_rsp as u64); }
        sp -= 8; unsafe { (sp as *mut u64).write_volatile(rflags); }
        sp -= 8; unsafe { (sp as *mut u64).write_volatile(cs); }
        sp -= 8; unsafe { (sp as *mut u64).write_volatile(idle_task_entry as u64); }

        sp -= 8; unsafe { (sp as *mut u64).write_volatile(0); }
        sp -= 8; unsafe { (sp as *mut u64).write_volatile(0); }

        for _ in 0..15 {
            sp -= 8;
            unsafe { (sp as *mut u64).write_volatile(0); }
        }

        let res = crate::resources::ProcessResources::new();
        let limits = crate::resources::ResourceLimits::kernel_default();
        let gen = self.slot_generation[slot];

        let _guard = SCHED_LOCK.lock();
        self.tasks[slot] = Some(Task {
            id: slot,
            name,
            state: TaskState::Ready,
            priority: TaskPriority::Idle,
            ring: Ring::Kernel,
            saved_rsp: sp,
            kstack_top,
            pml4_phys,
            exit_code: 0,
            fpu_state: crate::fpu::FpuState::new_user_default(),
            fpu_used: false,
            cpu_ticks: 0,
            ctx_switches: 0,
            irq_preemptions: 0,
            voluntary_yields: 0,
            quantum_remaining: QUANTUM_IDLE,
            fds: [None; MAX_TASK_FDS],
            dynamic_pages: [0; MAX_DYNAMIC_PAGES],
            cleanup_done: false,
            deferred_pml4_free: false,
            resources: res,
            limits,
            running_on_cpu: None,
            parent_pid: None,
            generation: gen,
            driver_caps: 0,
            uid: 0,
            gid: 0,
        });

        if cpu_id < crate::gdt::MAX_CPUS {
            self.core_idle[cpu_id] = slot;
        }
        slot
    }

    fn add_task_inner(
        &mut self,
        name:     &'static str,
        entry:    fn(),
        ring:     Ring,
        priority: TaskPriority,
    ) -> usize {
        let _guard = SCHED_LOCK.lock();
        if let Some(id) = self.find_or_recycle_slot() {
            let pml4_phys = paging::current_cr3();

            let kstack_base = unsafe { KSTACKS[id].as_ptr() as usize };
            let kstack_top  = (kstack_base + KSTACK_SIZE) & !15;

            let cs = crate::gdt::KERNEL_CODE_SEL as u64;
            let ss = crate::gdt::KERNEL_DATA_SEL as u64;
            
            let mut sp = kstack_top;
            let rflags: u64 = 0x202;

            sp -= 8; unsafe { (sp as *mut u64).write_volatile(ss); }
            let abi_rsp = kstack_top - 8; sp -= 8; unsafe { (sp as *mut u64).write_volatile(abi_rsp as u64); }
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(rflags); }
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(cs); }
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(entry as u64);}

            // Dummy vector and error code
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(0); }
            sp -= 8; unsafe { (sp as *mut u64).write_volatile(0); }

            for _ in 0..15 {
                sp -= 8;
                unsafe { (sp as *mut u64).write_volatile(0); }
            }

            let quantum = match priority {
                TaskPriority::RealTime => QUANTUM_REALTIME,
                TaskPriority::Normal   => QUANTUM_NORMAL,
                TaskPriority::Idle     => QUANTUM_IDLE,
            };

            let res = crate::resources::ProcessResources::new();
            let limits = crate::resources::ResourceLimits::kernel_default();

            let caller_pid = current_pid();
            let parent_pid = if caller_pid != id { Some(caller_pid) } else { None };
            let gen = self.slot_generation[id];

            self.tasks[id] = Some(Task {
                id,
                name,
                state:     TaskState::Ready,
                priority,
                ring,
                saved_rsp: sp,
                kstack_top,
                pml4_phys,
                exit_code: 0,
                fpu_state: crate::fpu::FpuState::new_user_default(),
                fpu_used: true,
                cpu_ticks: 0,
                ctx_switches: 0,
                irq_preemptions: 0,
                voluntary_yields: 0,
                quantum_remaining: quantum,
                fds: [None; MAX_TASK_FDS],
                dynamic_pages: [0; MAX_DYNAMIC_PAGES],
                cleanup_done: false,
                deferred_pml4_free: false,
                resources: res,
                limits,
                running_on_cpu: None,
                parent_pid,
                generation: gen,
                driver_caps: 0,
                uid: 0,
                gid: 0,
            });
            let max_alloc = MAX_TASKS - crate::gdt::MAX_CPUS;
            self.next_id = (id + 1) % max_alloc;
            if self.next_id == 0 { self.next_id = 1; }
            return id;
        }

        0
    }

    /// Aloca e mapeia uma pilha de usuário no espaço de endereços do processo.
    ///
    /// Retorna o endereço virtual do **topo** da pilha (RSP inicial).
    fn setup_user_stack(&self, task_id: usize, pml4_phys: u64) -> usize {
        let stack_top_virt  = USER_STACK_BASE - (task_id as u64 * USTACK_SIZE as u64);
        let stack_base_virt = stack_top_virt - USTACK_SIZE as u64;

        let pml4 = paging::phys_to_virt(pml4_phys) as *mut paging::PageTable;

        // Mapeia cada página da pilha com flags de usuário (PRESENT | WRITABLE | USER)
        let pages = USTACK_SIZE / 4096;
        for i in 0..pages {
            let virt = stack_base_virt + (i as u64 * 4096);
            // Aloca um frame físico para cada página da pilha
            let phys = crate::memory::alloc_frame()
                .expect("Escalonador: sem frames para pilha de usuário");

            // SAFETY: pml4 é o CR3 da tarefa (novo ou atual), phys é um frame válido.
            unsafe {
                paging::map_page(
                    pml4,
                    virt,
                    phys,
                    paging::USER_RW, // PRESENT | WRITABLE | USER
                );
            }
        }

        // Topo da pilha = endereço mais alto - 16 (alinhamento ABI)
        (stack_top_virt as usize) - 16
    }

    // ── Gerenciamento de ciclo de vida ────────────────────────────────────────

    /// Marca uma tarefa como Zombie (aguardando coleta). Chamado por `sys_exit`.
    pub fn exit_task(&mut self, pid: usize, code: i32) {
        let _guard = SCHED_LOCK.lock();
        self.exit_task_locked(pid, code);
    }

    /// Versão interna de exit_task para ser chamada com SCHED_LOCK já adquirido.
    pub fn exit_task_locked(&mut self, pid: usize, code: i32) {
        let mut defer_switch = false;
        let mut pml4_now = 0u64;
        if let Some(Some(task)) = self.tasks.get_mut(pid) {
            // Evita execução duplicada e double-free no PML4 se a tarefa já estiver finalizada
            if task.cleanup_done || task.state == TaskState::Zombie || task.state == TaskState::Completed {
                return;
            }
            task.cleanup_done = true;
            task.state        = TaskState::Zombie;
            task.exit_code    = code;
            defer_switch      = task.running_on_cpu.is_some();

            if !defer_switch {
                for c in 0..crate::gdt::MAX_CPUS {
                    if self.core_current[c] == Some(pid) {
                        self.core_current[c] = None;
                    }
                }
                if self.current == Some(pid) {
                    self.current = None;
                }
            }
            // Sanitiza estado FPU para evitar vazamento de memória residual pós-morte
            task.fpu_state = crate::fpu::FpuState::new_user_default();

            // Fecha todos os descritores unificados (VFS ou Sockets)
            for fd_opt in task.fds.iter_mut() {
                if let Some(desc) = fd_opt.take() {
                    match desc {
                        TaskDescriptor::File(fd) => {
                            if let Ok(p_str) = core::str::from_utf8(&fd.path[..fd.path_len]) {
                                let _ = crate::vfs::close(p_str, fd.vfs_handle);
                            }
                        }
                        TaskDescriptor::Socket(sock_idx) => {
                            let _ = crate::net::socket::close_socket(pid, sock_idx);
                        }
                    }
                }
            }

            // Fecha todas as janelas do Aladdin Desktop criadas pela tarefa
            crate::gui::close_windows_for_pid(pid);

            // Libera todos os buffers Zero-Copy alocados no JDA pelo processo
            crate::jda::shmem::SHARED_BUFFER_POOL.lock().release_all_for_pid(pid);

            // Fecha todos os sockets de rede pertencentes ao processo
            crate::net::socket::close_all_for_pid(pid);

            // Desregistra a caixa de mensagens IPC da tarefa
            crate::ipc::unregister(pid);

            // Notifica encerramento e limpa autorizações de drivers em Ring 3 para este PID
            crate::drivers::device_manager::notify_driver_pid_exit(pid);

            // Notifica encerramento do Graphics Display Server em Ring 3 (restaura console e libera PID)
            crate::gui::notify_graphics_server_exit(pid);

            // Libera o PML4 somente após a troca efetiva de CR3 se a tarefa ainda está em um núcleo
            if task.ring == Ring::User {
                let dynamic_count = task.dynamic_pages.iter().filter(|&&p| p != 0).count();
                if dynamic_count > 0 {
                    crate::memory::FREED_DYNAMIC_PAGES.fetch_add(dynamic_count as u64, core::sync::atomic::Ordering::Relaxed);
                }
                if defer_switch {
                    task.deferred_pml4_free = true;
                } else {
                    pml4_now = task.pml4_phys;
                }
                task.resources.allocated_frames = 0;
            }

            // Zera contadores de recursos ativos e registro de páginas dinâmicas
            task.dynamic_pages = [0; MAX_DYNAMIC_PAGES];
            task.resources.open_fds = 0;
            task.resources.open_windows = 0;
            task.resources.open_jda_buffers = 0;
            task.resources.open_sockets = 0;
        }
        if pml4_now != 0 {
            unsafe { paging::free_user_pml4(pml4_now); }
        }

        // Desbloqueia imediatamente apenas se a tarefa já não estava ativa em nenhum núcleo;
        // caso contrário, `finish_context_switch` acorda após sair da pilha/PML4.
        if !defer_switch {
            let mut woke_waiter = false;
            for slot in self.tasks.iter_mut() {
                if let Some(task) = slot {
                    if task.state == TaskState::WaitingOn(pid) {
                        task.state = TaskState::Ready;
                        woke_waiter = true;
                    }
                }
            }
            if woke_waiter {
                wake_one_parked_ap();
            }
        }
    }

    /// Bloqueia uma tarefa (esperando I/O ou IPC).
    pub fn block_task(&mut self, pid: usize) {
        let _guard = SCHED_LOCK.lock();
        if let Some(Some(task)) = self.tasks.get_mut(pid) {
            if task.state == TaskState::Running || task.state == TaskState::Ready {
                task.state = TaskState::Blocked;
            }
        }
    }

    /// Desbloqueia uma tarefa previamente bloqueada.
    pub fn unblock_task(&mut self, pid: usize) {
        let woke = {
            let _guard = SCHED_LOCK.lock();
            if let Some(Some(task)) = self.tasks.get_mut(pid) {
                if task.state == TaskState::Blocked {
                    task.state = TaskState::Ready;
                    task.running_on_cpu.is_none()
                } else {
                    false
                }
            } else {
                false
            }
        };
        if woke {
            wake_one_parked_ap();
        }
    }

    /// Acorda uma tarefa se ela estiver em estado Blocked ou Sleeping.
    pub fn wake_task_locked(&mut self, pid: usize) {
        if let Some(Some(task)) = self.tasks.get_mut(pid) {
            if matches!(task.state, TaskState::Blocked | TaskState::Sleeping(_)) {
                task.state = TaskState::Ready;
                if task.running_on_cpu.is_none() {
                    wake_one_parked_ap();
                }
            }
        }
    }

    /// Coloca uma tarefa em estado Sleeping até o tick especificado.
    pub fn sleep_task(&mut self, pid: usize, wake_tick: u64) {
        let _guard = SCHED_LOCK.lock();
        if let Some(Some(task)) = self.tasks.get_mut(pid) {
            task.state = TaskState::Sleeping(wake_tick);
        }
    }

    /// Bloqueia a tarefa atual até que `target_pid` termine (Zombie).
    ///
    /// Se o alvo já é Zombie, retorna imediatamente sem bloquear.
    /// Caso contrário, coloca a tarefa corrente em `WaitingOn(target_pid)`.
    pub fn wait_on(&mut self, waiter_pid: usize, target_pid: usize) -> bool {
        let _guard = SCHED_LOCK.lock();
        // Verifica se o alvo já terminou e concluiu limpeza de pilha/CR3
        if let Some(Some(target)) = self.tasks.get(target_pid) {
            if target.state == TaskState::Zombie && target.running_on_cpu.is_none() && !target.deferred_pml4_free {
                return true;
            }
        }

        // Verifica se o alvo sequer existe
        if target_pid >= MAX_TASKS {
            return false;
        }
        if self.tasks[target_pid].is_none() {
            return false;
        }

        // Bloqueia a tarefa que espera (mantém running_on_cpu até switch efetivo)
        if let Some(Some(task)) = self.tasks.get_mut(waiter_pid) {
            task.state = TaskState::WaitingOn(target_pid);
        }
        false
    }

    // ── Direct Thread Switch (para IPC Fast-Path) ─────────────────────────────

    /// Transferência direta de contexto entre duas tarefas, sem passar pela
    /// fila de prontos do escalonador.
    ///
    /// Usado pelo IPC Core quando o receptor já está `BlockedOnReceive`:
    /// - O emissor é bloqueado (WaitReply).
    /// - O receptor é acordado com Direct Switch.
    /// - O quantum do emissor é cedido ao receptor.
    ///
    /// Retorna o RSP salvo do receptor (para que o stub de IRQ restaure).
    /// Retorna `None` se o receptor não existir ou não estiver bloqueado.
    pub fn direct_switch(
        &mut self,
        sender_pid: usize,
        receiver_pid: usize,
        sender_rsp: usize,
    ) -> Option<usize> {
        let _guard = SCHED_LOCK.lock();
        // Salva o estado do emissor
        if let Some(Some(sender)) = self.tasks.get_mut(sender_pid) {
            sender.saved_rsp = sender_rsp;
            sender.state = TaskState::Blocked; // Bloqueado esperando reply
            if sender.ring == Ring::User {
                unsafe { crate::fpu::fxsave64(&mut sender.fpu_state); }
            }
        } else {
            return None;
        }

        // Verifica se o receptor está bloqueado (esperando mensagem)
        let receiver_rsp;
        let receiver_ring;
        let receiver_kstack;
        let receiver_pml4;
        {
            let receiver = self.tasks.get_mut(receiver_pid)?;
            let task = receiver.as_mut()?;
            if task.state != TaskState::Blocked {
                return None;
            }
            task.state = TaskState::Running;
            task.ctx_switches += 1;
            receiver_rsp = task.saved_rsp;
            receiver_ring = task.ring;
            receiver_kstack = task.kstack_top;
            receiver_pml4 = task.pml4_phys;
        }

        // Atualiza estado global
        self.current = Some(receiver_pid);
        CURRENT_TASK.store(receiver_pid as i32, Ordering::SeqCst);
        CONTEXT_SWITCHES.fetch_add(1, Ordering::Relaxed);

        // Atualiza TSS.RSP0 se o receptor é Ring 3
        if receiver_ring == Ring::User {
            gdt::set_kernel_stack(receiver_kstack as u64);
        }

        // Troca CR3 se necessário
        let current_cr3 = paging::current_cr3();
        if current_cr3 != receiver_pml4 {
            unsafe { paging::load_cr3(receiver_pml4); }
        }

        // Se o receptor executa em Ring 3, restaura seu estado FPU
        if receiver_ring == Ring::User {
            if let Some(Some(receiver)) = self.tasks.get(receiver_pid) {
                unsafe { crate::fpu::fxrstor64(&receiver.fpu_state); }
            }
        }

        Some(receiver_rsp)
    }

    // ── Escalonamento ─────────────────────────────────────────────────────────

    /// Seleciona a próxima tarefa pronta com maior prioridade (Round-Robin por nível).
    pub fn run_next(&mut self) -> Option<usize> {
        let start_tsc = read_tsc();
        let mut result = None;

        // Prioridade RealTime > Normal > Idle
        'outer: for priority in [TaskPriority::RealTime, TaskPriority::Normal, TaskPriority::Idle] {
            let start = self.current.unwrap_or(usize::MAX);
            for delta in 1..=MAX_TASKS {
                let idx = if start == usize::MAX {
                    delta - 1
                } else {
                    (start + delta) % MAX_TASKS
                };
                if let Some(task) = &mut self.tasks[idx] {
                    if task.state == TaskState::Ready && task.priority == priority {
                        self.current = Some(idx);
                        task.state   = TaskState::Running;
                        CURRENT_TASK.store(idx as i32, Ordering::SeqCst);
                        let cpu_id = crate::smp::current_cpu_id();
                        if cpu_id < crate::gdt::MAX_CPUS {
                            YIELDED[cpu_id].store(false, Ordering::SeqCst);
                        }
                        result = Some(idx);
                        break 'outer;
                    }
                }
            }
        }

        let elapsed_tsc = read_tsc().saturating_sub(start_tsc);
        LAST_SCHED_CYCLES.store(elapsed_tsc, Ordering::Relaxed);
        let mut cur_max = MAX_SCHED_CYCLES.load(Ordering::Relaxed);
        while elapsed_tsc > cur_max {
            match MAX_SCHED_CYCLES.compare_exchange_weak(cur_max, elapsed_tsc, Ordering::Relaxed, Ordering::Relaxed) {
                Ok(_) => break,
                Err(actual) => cur_max = actual,
            }
        }
        TOTAL_SCHED_CYCLES.fetch_add(elapsed_tsc, Ordering::Relaxed);
        SCHED_SAMPLE_COUNT.fetch_add(1, Ordering::Relaxed);

        result
    }

    /// Chamado para fazer preempção/reescalonamento no núcleo especificado.
    pub fn preempt_core(&mut self, cpu_id: usize, curr_frame_ptr: usize) -> usize {
        self.preempt_core_with_source(cpu_id, curr_frame_ptr, false)
    }

    /// Preempção por núcleo diferenciando interrupção de timer LAPIC vs IPI/yield.
    pub fn preempt_core_with_source(
        &mut self,
        cpu_id: usize,
        curr_frame_ptr: usize,
        from_timer_irq: bool,
    ) -> usize {
        let _guard = SCHED_LOCK.lock();

        // Incrementa contadores de preempção global e por núcleo
        SCHED_TICKS.fetch_add(1, Ordering::Relaxed);
        crate::smp::record_tick(cpu_id);

        // Acorda tarefas cujo tempo de sleep expirou
        let mut woke_sleepers = 0usize;
        if cpu_id == 0 || from_timer_irq {
            let current_ticks = crate::timer::ticks();
            for slot in self.tasks.iter_mut() {
                if let Some(task) = slot {
                    if let TaskState::Sleeping(wake_tick) = task.state {
                        if current_ticks >= wake_tick {
                            task.state = TaskState::Ready;
                            if task.running_on_cpu.is_none() {
                                woke_sleepers += 1;
                            }
                        }
                    }
                }
            }
        }

        // Identifica tarefa idle dedicada deste núcleo
        let core_idle_id = if cpu_id < crate::gdt::MAX_CPUS && self.tasks.get(self.core_idle[cpu_id]).and_then(|t| t.as_ref()).is_some() {
            self.core_idle[cpu_id]
        } else {
            0
        };

        // Localiza a tarefa atual que executava neste núcleo
        let cur_id_opt = self.core_current[cpu_id].or(if cpu_id == 0 { self.current } else { None });
        if woke_sleepers > 1 || (woke_sleepers == 1 && cur_id_opt != Some(core_idle_id)) {
            wake_one_parked_ap();
        }
        let mut force_switch = false;
        let is_yield = if cpu_id < crate::gdt::MAX_CPUS {
            YIELDED[cpu_id].swap(false, Ordering::SeqCst)
        } else {
            false
        };
        let mut quota_violation = false;

        let has_ready_other = self.tasks.iter().flatten().any(|t| {
            Some(t.id) != cur_id_opt
                && t.id != core_idle_id
                && t.state == TaskState::Ready
                && t.priority != TaskPriority::Idle
                && t.running_on_cpu.is_none()
        });

        if let Some(cur) = cur_id_opt {
            if let Some(task) = &mut self.tasks[cur] {
                if from_timer_irq {
                    task.cpu_ticks = task.cpu_ticks.saturating_add(1);
                    if task.quantum_remaining > 0 {
                        task.quantum_remaining -= 1;
                    }
                } else if cur != core_idle_id && has_ready_other && is_yield {
                    force_switch = true;
                }

                // Verificação de cota de CPU: se excedeu max_cpu_ticks (>0), encerra a tarefa
                if task.limits.max_cpu_ticks > 0 && task.cpu_ticks >= task.limits.max_cpu_ticks {
                    quota_violation = true;
                    force_switch = true;
                } else if task.state != TaskState::Running || is_yield || (from_timer_irq && task.quantum_remaining == 0) {
                    force_switch = true;
                } else if cur == core_idle_id && has_ready_other {
                    force_switch = true;
                }
            } else {
                force_switch = true;
            }
        } else {
            force_switch = true;
        }

        // Se a tarefa atual está morta (Zombie, Completed ou None), ela NUNCA pode continuar executando!
        let is_current_dead = match cur_id_opt {
            Some(cur) => match &self.tasks[cur] {
                Some(t) => t.state == TaskState::Zombie || t.state == TaskState::Completed,
                None => true,
            },
            None => true,
        };
        if is_current_dead {
            force_switch = true;
        }

        if !force_switch {
            let staying_idle = cur_id_opt == Some(core_idle_id);
            arm_cpu_deadline_locked(self, cpu_id, staying_idle, 1);
            return curr_frame_ptr;
        }

        // Salva RSP e estado FPU da tarefa atual e atualiza estatísticas de troca
        if let Some(cur) = cur_id_opt {
            if let Some(task) = &mut self.tasks[cur] {
                // Salva estado FPU se a tarefa de saída for Ring 3
                if task.ring == Ring::User && task.fpu_used {
                    unsafe { crate::fpu::fxsave64(&mut task.fpu_state); }
                }
            }

            if quota_violation {
                if let Some(task) = &mut self.tasks[cur] {
                    task.saved_rsp = curr_frame_ptr;
                    task.resources.limit_violations = task.resources.limit_violations.saturating_add(1);
                    task.resources.last_violation_code = -122; // -EDQUOT (cota excedida)
                    task.irq_preemptions += 1;
                }
                crate::serial_write(b"[QUOTA] Processo PID ");
                let pid_byte = b'0' + (cur as u8 % 10);
                crate::serial_write(&[pid_byte]);
                crate::serial_write(b" esgotou sua cota de CPU. Encerrado por limite excedido (-EDQUOT)!\n");
                self.exit_task_locked(cur, -122);
            } else if let Some(task) = &mut self.tasks[cur] {
                task.saved_rsp = curr_frame_ptr;
                if is_yield {
                    task.voluntary_yields += 1;
                    VOLUNTARY_YIELDS.fetch_add(1, Ordering::Relaxed);
                } else if task.state != TaskState::Zombie {
                    task.irq_preemptions += 1;
                    TIMER_PREEMPTIONS.fetch_add(1, Ordering::Relaxed);
                }
                if task.state == TaskState::Running {
                    task.state = TaskState::Ready;
                }
            }
        }



        let start_tsc = read_tsc();

        // Escalonamento por prioridade (Round-Robin dentro de cada nível, SMP-aware)
        for priority in [TaskPriority::RealTime, TaskPriority::Normal, TaskPriority::Idle] {
            let start = cur_id_opt.unwrap_or(usize::MAX);
            for delta in 1..=MAX_TASKS {
                let idx = if start == usize::MAX {
                    delta - 1
                } else {
                    (start + delta) % MAX_TASKS
                };

                if let Some(task) = &mut self.tasks[idx] {
                    // Tarefa Idle deve pertencer ao núcleo correto
                    if priority == TaskPriority::Idle && task.id != core_idle_id {
                        continue;
                    }

                    let available_on_core = task.running_on_cpu.is_none()
                        || (Some(idx) == cur_id_opt && task.running_on_cpu == Some(cpu_id));
                    if task.state == TaskState::Ready && task.priority == priority && available_on_core {
                        self.core_current[cpu_id] = Some(idx);
                        if cpu_id == 0 {
                            self.current = Some(idx);
                            CURRENT_TASK.store(idx as i32, Ordering::SeqCst);
                        }
                        crate::smp::set_current_pid(cpu_id, Some(idx));
                        crate::smp::record_ctx_switch(cpu_id);

                        task.state = TaskState::Running;
                        task.running_on_cpu = Some(cpu_id);
                        task.ctx_switches += 1;
                        CONTEXT_SWITCHES.fetch_add(1, Ordering::Relaxed);

                        // Recarrega o quantum para o novo ciclo
                        task.quantum_remaining = match task.priority {
                            TaskPriority::RealTime => QUANTUM_REALTIME,
                            TaskPriority::Normal   => QUANTUM_NORMAL,
                            TaskPriority::Idle     => QUANTUM_IDLE,
                        };

                        // 1. Atualiza TSS.RSP0 para a pilha de kernel desta tarefa no núcleo
                        if task.ring == Ring::User {
                            crate::gdt::set_kernel_stack_for_cpu(cpu_id, task.kstack_top as u64);
                        }

                        // 2. Troca o espaço de endereçamento virtual se for diferente (ou se outgoing morreu)
                        let current_cr3 = paging::current_cr3();
                        if current_cr3 != task.pml4_phys || task.ring == Ring::User || is_current_dead {
                            unsafe { paging::load_cr3(task.pml4_phys); }
                        }

                        // 3. Se a tarefa for Ring 3, restaura seu estado FPU/SIMD isolado
                        if task.ring == Ring::User && task.fpu_used {
                            unsafe { crate::fpu::fxrstor64(&task.fpu_state); }
                        }

                        let elapsed_tsc = read_tsc().saturating_sub(start_tsc);
                        LAST_SCHED_CYCLES.store(elapsed_tsc, Ordering::Relaxed);
                        let mut cur_max = MAX_SCHED_CYCLES.load(Ordering::Relaxed);
                        while elapsed_tsc > cur_max {
                            match MAX_SCHED_CYCLES.compare_exchange_weak(cur_max, elapsed_tsc, Ordering::Relaxed, Ordering::Relaxed) {
                                Ok(_) => break,
                                Err(actual) => cur_max = actual,
                            }
                        }
                        TOTAL_SCHED_CYCLES.fetch_add(elapsed_tsc, Ordering::Relaxed);
                        SCHED_SAMPLE_COUNT.fetch_add(1, Ordering::Relaxed);

                        let saved_rsp = task.saved_rsp;
                        let picked_idle = idx == core_idle_id || priority == TaskPriority::Idle;
                        if let Some(out_pid) = cur_id_opt {
                            if out_pid != idx && cpu_id < crate::gdt::MAX_CPUS {
                                OUTGOING_PID_PER_CPU[cpu_id].store(out_pid as i32, Ordering::Release);
                            }
                        }
                        if !picked_idle {
                            let extra_ready = self.tasks.iter().flatten().any(|t| {
                                t.state == TaskState::Ready
                                    && t.priority != TaskPriority::Idle
                                    && t.running_on_cpu.is_none()
                            });
                            if extra_ready {
                                wake_one_parked_ap();
                            }
                        }
                        arm_cpu_deadline_locked(self, cpu_id, picked_idle, 1);
                        return saved_rsp;
                    }
                }
            }
        }

        // Fallback absoluto para o Idle task do núcleo
        if let Some(idle) = &mut self.tasks[core_idle_id] {
            idle.state = TaskState::Running;
            idle.running_on_cpu = Some(cpu_id);
            let idle_pml4 = idle.pml4_phys;
            let idle_rsp = idle.saved_rsp;
            self.core_current[cpu_id] = Some(core_idle_id);
            if cpu_id == 0 {
                self.current = Some(core_idle_id);
                CURRENT_TASK.store(core_idle_id as i32, Ordering::SeqCst);
            }
            crate::smp::set_current_pid(cpu_id, Some(core_idle_id));
            let current_cr3 = paging::current_cr3();
            if current_cr3 != idle_pml4 || is_current_dead {
                unsafe { paging::load_cr3(idle_pml4); }
            }
            if let Some(out_pid) = cur_id_opt {
                if out_pid != core_idle_id && cpu_id < crate::gdt::MAX_CPUS {
                    OUTGOING_PID_PER_CPU[cpu_id].store(out_pid as i32, Ordering::Release);
                }
            }
            arm_cpu_deadline_locked(self, cpu_id, true, 0);
            return idle_rsp;
        }

        // Se o fallback do núcleo falhou, procura por qualquer Idle task disponível
        for idx in 0..crate::gdt::MAX_CPUS {
            let cand_id = self.core_idle[idx];
            if let Some(idle) = &mut self.tasks[cand_id] {
                idle.state = TaskState::Running;
                idle.running_on_cpu = Some(cpu_id);
                let idle_pml4 = idle.pml4_phys;
                let idle_rsp = idle.saved_rsp;
                self.core_current[cpu_id] = Some(cand_id);
                if cpu_id == 0 {
                    self.current = Some(cand_id);
                    CURRENT_TASK.store(cand_id as i32, Ordering::SeqCst);
                }
                crate::smp::set_current_pid(cpu_id, Some(cand_id));
                let current_cr3 = paging::current_cr3();
                if current_cr3 != idle_pml4 || is_current_dead {
                    unsafe { paging::load_cr3(idle_pml4); }
                }
                if let Some(out_pid) = cur_id_opt {
                    if out_pid != cand_id && cpu_id < crate::gdt::MAX_CPUS {
                        OUTGOING_PID_PER_CPU[cpu_id].store(out_pid as i32, Ordering::Release);
                    }
                }
                arm_cpu_deadline_locked(self, cpu_id, true, 0);
                return idle_rsp;
            }
        }

        // Se a tarefa atual estiver morta (Zombie, Completed ou None), ela NUNCA pode retornar
        // para o frame de usuário pois o PML4 já foi liberado. Força chaveamento para a tarefa Idle do BSP.
        if is_current_dead {
            let core_idle_id = if cpu_id < crate::gdt::MAX_CPUS { self.core_idle[cpu_id] } else { 0 };
            if let Some(idle) = &mut self.tasks[core_idle_id] {
                idle.state = TaskState::Running;
                idle.running_on_cpu = Some(cpu_id);
                let idle_pml4 = idle.pml4_phys;
                let idle_rsp = idle.saved_rsp;
                self.core_current[cpu_id] = Some(core_idle_id);
                if cpu_id == 0 {
                    self.current = Some(core_idle_id);
                    CURRENT_TASK.store(core_idle_id as i32, Ordering::SeqCst);
                }
                crate::smp::set_current_pid(cpu_id, Some(core_idle_id));
                unsafe { paging::load_cr3(idle_pml4); }
                if let Some(out_pid) = cur_id_opt {
                    if out_pid != core_idle_id && cpu_id < crate::gdt::MAX_CPUS {
                        OUTGOING_PID_PER_CPU[cpu_id].store(out_pid as i32, Ordering::Release);
                    }
                }
                arm_cpu_deadline_locked(self, cpu_id, true, 0);
                return idle_rsp;
            }
        }

        arm_cpu_deadline_locked(self, cpu_id, cur_id_opt == Some(core_idle_id), 1);
        curr_frame_ptr
    }

    /// Verifica sob `SCHED_LOCK` (com `IF=0`) se há tarefa Ready ou sleeper expirado; caso contrário arma/mascara o One-Shot antes de `HLT`.
    pub fn prepare_core_idle_or_wake(&mut self, cpu_id: usize) -> bool {
        let _guard = SCHED_LOCK.lock();
        if cpu_id == 0 {
            let now = crate::timer::ticks();
            for slot in self.tasks.iter_mut() {
                if let Some(t) = slot {
                    if let TaskState::Sleeping(wake_tick) = t.state {
                        if now >= wake_tick {
                            t.state = TaskState::Ready;
                        }
                    }
                }
            }
        }
        let has_ready = self.tasks.iter().flatten().any(|t| {
            t.state == TaskState::Ready
                && t.priority != TaskPriority::Idle
                && t.running_on_cpu.is_none()
        });
        if has_ready {
            return true;
        }
        arm_cpu_deadline_locked(self, cpu_id, true, 0);
        false
    }

    /// Preempção na CPU atual (chama preempt_core com o ID do núcleo chamador).
    pub fn preempt(&mut self, curr_frame_ptr: usize) -> usize {
        let cpu_id = crate::smp::current_cpu_id();
        self.preempt_core(cpu_id, curr_frame_ptr)
    }


    // ── Coleta de Zombies ─────────────────────────────────────────────────────

    /// Verifica se a tarefa `pid` está no estado `Zombie` (terminou mas não
    /// foi coletada).
    pub fn zombie_of(&self, pid: usize) -> bool {
        matches!(
            self.tasks.get(pid).and_then(|t| t.as_ref()).map(|t| t.state),
            Some(TaskState::Zombie)
        )
    }

    /// Coleta uma tarefa `Zombie`: lê seu exit code, libera o slot e retorna
    /// `Some(exit_code)`. Retorna `None` se o PID não existir ou não for Zombie.
    pub fn collect_zombie(&mut self, pid: usize) -> Option<i32> {
        let _guard = SCHED_LOCK.lock();
        let slot = self.tasks.get_mut(pid)?;
        let task  = slot.as_ref()?;
        if task.state != TaskState::Zombie || task.running_on_cpu.is_some() || task.deferred_pml4_free {
            return None;
        }
        let code = task.exit_code;
        // Libera o slot — pode ser reutilizado
        *slot = None;
        // Ajusta next_id para reaproveitar slots
        if pid < self.next_id {
            self.next_id = pid;
        }
        Some(code)
    }

    /// Retorna o número de tarefas ativas (não-None, exceto Completed).
    pub fn task_count(&self) -> usize {
        self.tasks.iter()
            .filter(|t| t.is_some())
            .count()
    }

    // ── Consultas ─────────────────────────────────────────────────────────────

    /// Retorna o estado de uma tarefa pelo PID.
    pub fn task_state(&self, pid: usize) -> Option<TaskState> {
        self.tasks.get(pid)?.as_ref().map(|t| t.state)
    }

    /// Retorna o nome da tarefa pelo PID.
    pub fn task_name(&self, pid: usize) -> Option<&'static str> {
        self.tasks.get(pid)?.as_ref().map(|t| t.name)
    }

    /// Retorna os ticks de CPU consumidos por uma tarefa.
    pub fn task_cpu_ticks(&self, pid: usize) -> Option<u64> {
        self.tasks.get(pid)?.as_ref().map(|t| t.cpu_ticks)
    }

    // ── Debug ─────────────────────────────────────────────────────────────────

    /// Imprime o status de todas as tarefas na tela.
    pub fn print_status(&self, writer: &mut Writer) {
        writer.write_line("=== Tarefas do Escalonador ===");
        for task in self.tasks.iter().flatten() {
            writer.write_string("  [");
            writer.write_decimal(task.id);
            writer.write_string("] ");
            writer.write_string(task.name);
            writer.write_string("  Ring:");
            writer.write_string(match task.ring {
                Ring::Kernel => "0",
                Ring::User   => "3",
            });
            writer.write_string("  Prio:");
            writer.write_string(match task.priority {
                TaskPriority::Idle     => "Idle",
                TaskPriority::Normal   => "Normal",
                TaskPriority::RealTime => "RealTime",
            });
            writer.write_string("  Estado:");
            writer.write_string(match task.state {
                TaskState::Ready        => "Pronto",
                TaskState::Running      => "Executando",
                TaskState::Blocked      => "Bloqueado",
                TaskState::Sleeping(_)  => "Dormindo",
                TaskState::WaitingOn(_) => "Esperando",
                TaskState::Zombie       => "Zombie",
                TaskState::Completed    => "Concluido",
            });
            writer.write_string("  CPU:");
            writer.write_decimal(task.cpu_ticks as usize);
            writer.write_string("t");
            writer.write_line("");
        }
        writer.write_line("==============================");
    }
}

// ── Tarefa Idle ───────────────────────────────────────────────────────────────

/// Ponto de entrada da tarefa Idle.
///
/// Executa `hlt` em loop para economizar energia quando nenhuma outra
/// tarefa está pronta. A instrução `hlt` suspende a CPU até a próxima
/// interrupção (que será o APIC Timer), momento em que o escalonador
/// poderá despachar outra tarefa que tenha se tornado Ready.
pub const TASK_LIST_MAX_CAPACITY: usize = 64;

/// Registro de tarefa exposto via `SYS_TASK_LIST` (Syscall 100).
/// Layout fixo `#[repr(C)]` de 48 bytes sem padding implícito.
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TaskInfoUser {
    pub pid: u32,
    pub state: u8,
    pub name_len: u8,
    pub _pad0: [u8; 2],
    pub uid: u32,
    pub _pad1: u32,
    pub name: [u8; 32],
}

const _: () = assert!(core::mem::size_of::<TaskInfoUser>() == 48);

impl TaskInfoUser {
    pub const fn zeroed() -> Self {
        Self {
            pid: 0,
            state: 0,
            name_len: 0,
            _pad0: [0; 2],
            uid: 0,
            _pad1: 0,
            name: [0; 32],
        }
    }
}

pub const fn task_state_code(state: TaskState) -> u8 {
    match state {
        TaskState::Ready => 0,
        TaskState::Running => 1,
        TaskState::Blocked => 2,
        TaskState::Sleeping(_) => 3,
        TaskState::WaitingOn(_) => 4,
        TaskState::Zombie => 5,
        TaskState::Completed => 6,
    }
}

fn filter_task_list_entries<I>(
    entries: I,
    caller_uid: u32,
    offset: usize,
    out_buf: &mut [TaskInfoUser],
) -> (usize, usize)
where
    I: Iterator<Item = TaskInfoUser>,
{
    let mut written = 0usize;
    let mut total_filtered = 0usize;

    for entry in entries {
        if caller_uid != 0 && entry.uid != caller_uid {
            continue;
        }
        let filtered_idx = total_filtered;
        total_filtered += 1;
        if filtered_idx >= offset && written < out_buf.len() {
            out_buf[written] = entry;
            written += 1;
        }
    }

    (written, total_filtered)
}

/// Coleta snapshot de tarefas visíveis para `caller_uid` em ordem crescente de PID.
/// Inclui tarefas `Zombie` e `Completed` enquanto ocuparem slot.
/// Solta `SCHED_LOCK` antes de retornar `(written, total_filtered)`.
pub fn snapshot_task_list(
    caller_uid: u32,
    offset: usize,
    out_buf: &mut [TaskInfoUser],
) -> (usize, usize) {
    let _guard = SCHED_LOCK.lock();
    // SAFETY: `SCHED_LOCK` está adquirido exclusivamente nesta seção crítica;
    // nenhuma cópia para espaço de usuário ocorre enquanto o lock está retido.
    let sched = unsafe { &*core::ptr::addr_of!(SCHEDULER) };
    let entries = sched.tasks.iter().filter_map(|slot| {
        let task = slot.as_ref()?;
        let mut entry = TaskInfoUser::zeroed();
        entry.pid = task.id as u32;
        entry.state = task_state_code(task.state);
        entry.uid = task.uid;
        let raw_name = task.name.as_bytes();
        let copy_len = raw_name.len().min(32);
        entry.name[..copy_len].copy_from_slice(&raw_name[..copy_len]);
        entry.name_len = copy_len as u8;
        Some(entry)
    });
    let result = filter_task_list_entries(entries, caller_uid, offset, out_buf);
    drop(_guard);

    result
}

/// Filtra e pagina uma fatia arbitrária de entradas (helper testável com múltiplos UIDs).
pub fn filter_task_list_slice(
    entries: &[TaskInfoUser],
    caller_uid: u32,
    offset: usize,
    out_buf: &mut [TaskInfoUser],
) -> (usize, usize) {
    filter_task_list_entries(entries.iter().copied(), caller_uid, offset, out_buf)
}

/// Registra via serial o UID de cada tarefa ativa e verifica se todas as tarefas
/// de usuário (UID != 0) aparecem no `snapshot_task_list` do seu próprio UID.
#[inline(never)]
pub fn audit_user_task_uids_for_ps() -> bool {
    let mut kbuf = alloc::vec![TaskInfoUser::zeroed(); 16];
    let (total_all, _) = snapshot_task_list(0, 0, &mut kbuf);
    let mut all_visible = true;
    for entry in &kbuf[..total_all] {
        let name = core::str::from_utf8(&entry.name[..entry.name_len as usize]).unwrap_or("?");
        crate::serial_write(b"[PS-UID-AUDIT] pid=");
        let mut num_buf = [0u8; 20];
        let mut n = entry.pid as usize;
        let mut i = 0;
        if n == 0 {
            num_buf[0] = b'0';
            i = 1;
        } else {
            while n > 0 {
                num_buf[i] = b'0' + (n % 10) as u8;
                n /= 10;
                i += 1;
            }
            num_buf[..i].reverse();
        }
        crate::serial_write(&num_buf[..i]);
        crate::serial_write(b" uid=");
        let mut u = entry.uid as usize;
        let mut ui = 0;
        if u == 0 {
            num_buf[0] = b'0';
            ui = 1;
        } else {
            while u > 0 {
                num_buf[ui] = b'0' + (u % 10) as u8;
                u /= 10;
                ui += 1;
            }
            num_buf[..ui].reverse();
        }
        crate::serial_write(&num_buf[..ui]);
        crate::serial_write(b" name=");
        crate::serial_write(name.as_bytes());
        crate::serial_write(b"\n");

        if entry.uid != 0 {
            let mut ubuf = alloc::vec![TaskInfoUser::zeroed(); 16];
            let (uw, _) = snapshot_task_list(entry.uid, 0, &mut ubuf);
            if !ubuf[..uw].iter().any(|x| x.pid == entry.pid) {
                all_visible = false;
            }
        }
    }
    all_visible
}

fn write_task_list_test_value(value: isize) {
    if value < 0 {
        crate::serial_write(b"-");
        crate::serial_write_usize(0usize.wrapping_sub(value as usize));
    } else {
        crate::serial_write_usize(value as usize);
    }
}

fn record_task_list_selftest_case(
    passed: &mut usize,
    total: &mut usize,
    name: &[u8],
    condition: bool,
    expected: &[isize],
    actual: &[isize],
) {
    *total += 1;
    if condition {
        *passed += 1;
        return;
    }

    crate::serial_write(b"[TASK-LIST] FALHA case=");
    crate::serial_write(name);
    crate::serial_write(b" expected=[");
    for (index, value) in expected.iter().enumerate() {
        if index > 0 {
            crate::serial_write(b",");
        }
        write_task_list_test_value(*value);
    }
    crate::serial_write(b"] got=[");
    for (index, value) in actual.iter().enumerate() {
        if index > 0 {
            crate::serial_write(b",");
        }
        write_task_list_test_value(*value);
    }
    crate::serial_write(b"]\n");
}

#[inline(never)]
pub fn run_task_list_selftests() -> (usize, usize) {
    let mut passed = 0usize;
    let mut total = 0usize;

    let z = TaskInfoUser::zeroed();
    let layout_actual = [
        core::mem::size_of::<TaskInfoUser>() as isize,
        z._pad0[0] as isize,
        z._pad0[1] as isize,
        z._pad1 as isize,
    ];
    record_task_list_selftest_case(
        &mut passed,
        &mut total,
        b"layout/zeroed",
        layout_actual == [48, 0, 0, 0],
        &[48, 0, 0, 0],
        &layout_actual,
    );

    let mut out = [TaskInfoUser::zeroed(); 4];
    let mut tot = 0usize;
    let r_over = crate::syscall::sys_task_list_for_test(out.as_mut_ptr(), TASK_LIST_MAX_CAPACITY + 1, 0, &mut tot);
    record_task_list_selftest_case(
        &mut passed,
        &mut total,
        b"capacity/over-limit",
        r_over == -22,
        &[-22],
        &[r_over],
    );

    out[0].pid = 77;
    out[0].uid = 88;
    let r_null_tot =
        crate::syscall::sys_task_list_for_test(out.as_mut_ptr(), 4, 0, core::ptr::null_mut());
    record_task_list_selftest_case(
        &mut passed,
        &mut total,
        b"null-total/no-partial-write",
        r_null_tot == -14 && out[0].pid == 77 && out[0].uid == 88,
        &[-14, 77, 88],
        &[r_null_tot, out[0].pid as isize, out[0].uid as isize],
    );

    let mut tot_guard = 0xDEAD_BEEFusize;
    let r_null_out =
        crate::syscall::sys_task_list_for_test(core::ptr::null_mut(), 4, 0, &mut tot_guard);
    record_task_list_selftest_case(
        &mut passed,
        &mut total,
        b"null-out/no-partial-write",
        r_null_out == -14 && tot_guard == 0xDEAD_BEEF,
        &[-14, 0xDEAD_BEEF],
        &[r_null_out, tot_guard as isize],
    );

    let mut cnt = 0usize;
    let r_zero = crate::syscall::sys_task_list_for_test(core::ptr::null_mut(), 0, 0, &mut cnt);
    record_task_list_selftest_case(
        &mut passed,
        &mut total,
        b"capacity-zero/count-only",
        r_zero == 0 && cnt >= 1,
        &[0, 1],
        &[r_zero, cnt as isize],
    );

    let mut e0 = TaskInfoUser::zeroed(); e0.pid = 0; e0.uid = 0;
    let mut e1 = TaskInfoUser::zeroed(); e1.pid = 1; e1.uid = 1000;
    let mut e2 = TaskInfoUser::zeroed(); e2.pid = 2; e2.uid = 2000;
    let mut e3 = TaskInfoUser::zeroed(); e3.pid = 3; e3.uid = 1000;
    let sample = [e0, e1, e2, e3];

    let mut page_1000 = [TaskInfoUser::zeroed(); 4];
    let (written_1000, total_1000) = filter_task_list_slice(&sample, 1000, 0, &mut page_1000);
    let actual_1000 = [
        written_1000 as isize,
        total_1000 as isize,
        page_1000[0].pid as isize,
        page_1000[0].uid as isize,
        page_1000[1].pid as isize,
        page_1000[1].uid as isize,
    ];
    record_task_list_selftest_case(
        &mut passed,
        &mut total,
        b"uid-1000/filter",
        actual_1000 == [2, 2, 1, 1000, 3, 1000],
        &[2, 2, 1, 1000, 3, 1000],
        &actual_1000,
    );

    let mut page_2000 = [TaskInfoUser::zeroed(); 2];
    let (written_2000, total_2000) = filter_task_list_slice(&sample, 2000, 0, &mut page_2000);
    let actual_2000 = [
        written_2000 as isize,
        total_2000 as isize,
        page_2000[0].pid as isize,
        page_2000[0].uid as isize,
    ];
    record_task_list_selftest_case(
        &mut passed,
        &mut total,
        b"uid-2000/isolation",
        actual_2000 == [1, 1, 2, 2000],
        &[1, 1, 2, 2000],
        &actual_2000,
    );

    let mut page_root = [TaskInfoUser::zeroed(); 4];
    let (written_root, total_root) = filter_task_list_slice(&sample, 0, 0, &mut page_root);
    let actual_root = [
        written_root as isize,
        total_root as isize,
        page_root[0].pid as isize,
        page_root[1].pid as isize,
        page_root[2].pid as isize,
        page_root[3].pid as isize,
    ];
    record_task_list_selftest_case(
        &mut passed,
        &mut total,
        b"uid-root/all",
        actual_root == [4, 4, 0, 1, 2, 3],
        &[4, 4, 0, 1, 2, 3],
        &actual_root,
    );

    let mut page_short = [TaskInfoUser::zeroed(); 1];
    let (written_short, total_short) =
        filter_task_list_slice(&sample, 1000, 0, &mut page_short);
    let actual_short = [
        written_short as isize,
        total_short as isize,
        page_short[0].pid as isize,
        page_short[0].uid as isize,
    ];
    record_task_list_selftest_case(
        &mut passed,
        &mut total,
        b"capacity-short/filtered-total",
        actual_short == [1, 2, 1, 1000],
        &[1, 2, 1, 1000],
        &actual_short,
    );

    let mut page_offset = [TaskInfoUser::zeroed(); 2];
    let (written_offset, total_offset) =
        filter_task_list_slice(&sample, 1000, 1, &mut page_offset);
    let actual_offset = [
        written_offset as isize,
        total_offset as isize,
        page_offset[0].pid as isize,
        page_offset[0].uid as isize,
    ];
    record_task_list_selftest_case(
        &mut passed,
        &mut total,
        b"offset/filtered-list",
        actual_offset == [1, 2, 3, 1000],
        &[1, 2, 3, 1000],
        &actual_offset,
    );

    let mut page_past_end = [TaskInfoUser::zeroed(); 1];
    page_past_end[0].pid = 77;
    let (written_past_end, total_past_end) =
        filter_task_list_slice(&sample, 1000, 3, &mut page_past_end);
    let actual_past_end = [
        written_past_end as isize,
        total_past_end as isize,
        page_past_end[0].pid as isize,
    ];
    record_task_list_selftest_case(
        &mut passed,
        &mut total,
        b"offset/past-filtered-end",
        actual_past_end == [0, 2, 77],
        &[0, 2, 77],
        &actual_past_end,
    );

    let kernel_out = crate::syscall::validate_user_buffer(
        out.as_ptr() as *const u8,
        core::mem::size_of::<TaskInfoUser>(),
        true,
    )
    .err()
    .unwrap_or(0);
    let kernel_total = crate::syscall::validate_user_buffer(
        &tot_guard as *const usize as *const u8,
        core::mem::size_of::<usize>(),
        true,
    )
    .err()
    .unwrap_or(0);
    let actual_kernel_pointer = [
        kernel_out,
        kernel_total,
        out[0].pid as isize,
        tot_guard as isize,
    ];
    record_task_list_selftest_case(
        &mut passed,
        &mut total,
        b"pointer/kernel-space/no-partial-write",
        kernel_out == -14
            && kernel_total == -14
            && out[0].pid == 77
            && tot_guard == 0xDEAD_BEEF,
        &[-14, -14, 77, 0xDEAD_BEEF],
        &actual_kernel_pointer,
    );

    let unmapped = (crate::syscall::USER_SPACE_MAX - 0x1000) as *const u8;
    let unmapped_out = crate::syscall::validate_user_buffer(
        unmapped,
        core::mem::size_of::<TaskInfoUser>(),
        true,
    )
    .err()
    .unwrap_or(0);
    let unmapped_total = crate::syscall::validate_user_buffer(
        unmapped,
        core::mem::size_of::<usize>(),
        true,
    )
    .err()
    .unwrap_or(0);
    let actual_unmapped_pointer = [
        unmapped_out,
        unmapped_total,
        out[0].pid as isize,
        tot_guard as isize,
    ];
    record_task_list_selftest_case(
        &mut passed,
        &mut total,
        b"pointer/unmapped-user/no-partial-write",
        unmapped_out == -14
            && unmapped_total == -14
            && out[0].pid == 77
            && tot_guard == 0xDEAD_BEEF,
        &[-14, -14, 77, 0xDEAD_BEEF],
        &actual_unmapped_pointer,
    );

    (passed, total)
}

/// Acorda uma tarefa externamente se ela estiver em estado Blocked ou Sleeping.
pub fn wake_task(pid: usize) {
    if pid >= MAX_TASKS { return; }
    let _guard = SCHED_LOCK.lock();
    let sched = unsafe { &mut *core::ptr::addr_of_mut!(SCHEDULER) };
    sched.wake_task_locked(pid);
}

fn idle_task_entry() {
    loop {
        let cpu_id = crate::smp::current_cpu_id();
        crate::smp::set_cpu_on_idle(cpu_id, true);
        if cpu_id == 0 {
            // Em segundo plano exclusivamente no BSP, descarrega caches dirty e processa rede sob demanda
            crate::drivers::block::periodic_flush_check();
            crate::net::poll_if_needed();
        }
        unsafe { core::arch::asm!("cli", options(nomem, nostack)); }
        let has_ready = {
            let sched = get();
            sched.prepare_core_idle_or_wake(cpu_id)
        };
        if has_ready {
            unsafe { core::arch::asm!("sti", options(nomem, nostack)); }
            yield_now();
            continue;
        }
        if cpu_id == 0 && crate::net::has_pending_work() {
            unsafe { core::arch::asm!("sti", options(nomem, nostack)); }
            continue;
        }
        crate::smp::account_enter_hlt(cpu_id);
        unsafe { core::arch::asm!("sti; hlt", options(nomem, nostack)); }
    }
}

// ── Funções auxiliares ────────────────────────────────────────────────────────

/// Lê os registradores CS e SS atuais do processador.
fn read_cs_ss() -> (u16, u16) {
    let mut cs: u16;
    let mut ss: u16;
    unsafe {
        core::arch::asm!("mov {:x}, cs", out(reg) cs, options(nomem, nostack));
        core::arch::asm!("mov {:x}, ss", out(reg) ss, options(nomem, nostack));
    }
    (cs, ss)
}
