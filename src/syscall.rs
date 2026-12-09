/// Jinn OS — System Call Interface
///
/// Dispatches `int 0x80` interrupts from userspace (or kernel tasks calling
/// `syscall::invoke`) into well-defined kernel services.
///
/// Calling convention (follows Linux i386 for familiarity):
///   RAX = syscall number
///   RDI = arg0,  RSI = arg1,  RDX = arg2
///   Return value in RAX (negative = error, following errno conventions).
///
/// Syscall table:
///   0  — exit(code: i32)          Terminate current task
///   1  — write(fd, buf, len)      Write bytes to a file descriptor
///   2  — read(fd, buf, len)       Read bytes from a file descriptor
///   3  — yield()                  Voluntarily yield CPU quantum
///   4  — getpid()                 Return current task PID
///   5  — ipc_send(pid, tag, ptr, len)  Send IPC message
///   6  — ipc_recv(buf, len)       Receive IPC message into buffer
///   7  — alloc_page()             Allocate a physical frame (returns phys addr)
///   8  — free_page(phys)          Free a physical frame
///   9  — spawn(fn_ptr, name_ptr)  Spawn a new kernel task
///   10 — waitpid(pid)             Wait for child process to terminate
///   11 — sleep(ms)                Sleep task for duration
///   12 — jda_shm_alloc(ro)        Allocate shared JDA buffer
///   13 — jda_shm_release(handle)  Release shared JDA buffer
///   14 — jda_submit(job, handle, len) Submit JDA job
///   15 — open(path, len, flags)   Open file and return per-task FD (3..=7)
///   16 — close(fd)                Close file descriptor
///   17 — stat(path, len, stat_ptr) Query file or directory metadata
///   18 — fstat(fd, stat_ptr)      Query open file or socket descriptor metadata
///   19 — lseek(fd, offset, whence) Reposition file read/write offset
///   20 — window_create(title, len, dim) Create Aladdin desktop window
///   21 — window_update(id, buf, len)   Update Aladdin window client buffer
///   22 — window_close(id)              Close Aladdin desktop window
///   23 — sync()                        Flush filesystem caches and sync storage
///   24 — window_poll_event(id, ptr, f) Poll Aladdin window client input events
///   25 — res_stat(pid, stat_ptr, len)  Query process resource limits & telemetry
///   26 — jda_shm_share(handle, pid, ro) Share JDA memory with another task
///   27 — jda_ring_submit(sqe, count)   Submit io_uring SQEs
///   28 — jda_ring_poll(cqe, max)       Poll io_uring CQEs
///   29 — jda_shm_get_vaddr(handle)     Get virtual address of shared buffer
///   30 — socket(domain, type, proto)   Create network socket endpoint
///   31 — connect(fd, addr, len)        Connect to remote network peer
///   32 — bind(fd, addr, len)           Bind socket to local port
///   33 — listen(fd, backlog)           Set TCP socket to passive listen
///   34 — accept(fd, addr, len)         Accept incoming TCP connection
///   35 — send(fd, buf, len, flags)     Send data over socket
///   36 — recv(fd, buf, len, flags)     Receive data from socket
///   37 — jinnwall_ctrl(cmd, arg0, arg1) Firewall JinnWall control & telemetry
///   38 — execve(path, argv, envp)      Replace current process image with ELF
///   39 — spawn_process(path, argv, envp) Spawn independent child process from ELF
///   40 — dns_resolve(name, len, out_ip) Resolve DNS hostname to IPv4
///   41 — statvfs(path, len, out_stat)  Query mounted filesystem statistics
///   42 — disk_info(disk_idx, out_info) Query storage block device information
///   43 — mount(prefix, len, disk_and_part) Mount partition to VFS prefix
///   44 — unmount(prefix, len)          Unmount VFS mount point
///   45 — device_info(idx, out_desc)    Query unified device manager descriptor
///   46 — device_count()                Return count of registered devices
///   47 — partition_info(disk, part, out) Query partition information
///   48 — volume_info(vol_idx, out)     Query volume manager volume information
///   49 — volume_count()                Return count of cataloged volumes
///   50 — unlink(path, len)             Unlink and delete a file from VFS
///   51 — mkdir(path, len)              Create a directory in VFS
///   52 — rename(args_ptr)              Atomic rename/move file in VFS
///   53 — task_set_state(pid, state, data) Set task state
///   54 — driver_register(dev_id, flags) Register current task as Ring 3 driver
///   55 — driver_event_poll(dev_id, buf, max) Poll raw hardware events from queue
///   56 — driver_send_input(kind, code, x, y) Submit normalized input event to kernel
///   57 — driver_unregister(dev_id)    Unregister task as Ring 3 driver
///   58 — driver_restart(dev_id)       Restart Ring 3 driver with new generation
///   59 — driver_telemetry(dev_id, out) Query Ring 3 driver telemetry
///   60..=68 — dma_*                   Kernel DMA Manager (KDM) syscalls
///   97..=99 — net_hot_route_*         HotRouteTable Fast-Path control
///   100 — task_list(out, cap, off, total) List visible tasks (UID-filtered, max 64)
///   102/104/107/108 — getuid/getgid/geteuid/getegid POSIX identity queries

use crate::ipc::{self, Message};
use crate::memory;
use crate::scheduler;

// ── Error Codes ───────────────────────────────────────────────────────────────
pub const EPERM:        isize = -1;   // Operation not permitted
pub const ENOENT:       isize = -2;   // No such file or directory
pub const ESRCH:        isize = -3;   // No such process
pub const EIO:          isize = -5;   // I/O error
pub const E2BIG:        isize = -7;   // Argument list too long
pub const ENOEXEC:      isize = -8;   // Exec format error
pub const EBADF:        isize = -9;   // Bad file descriptor
pub const ECHILD:       isize = -10;  // No child processes
pub const EAGAIN:       isize = -11;  // Resource temporarily unavailable / Would block
pub const ENOMEM:       isize = -12;  // Out of memory
pub const EACCES:       isize = -13;  // Permission denied
pub const EFAULT:       isize = -14;  // Bad address
pub const EBUSY:        isize = -16;  // Device or resource busy
pub const EEXIST:       isize = -17;  // File exists
pub const ENODEV:       isize = -19;  // No such device
pub const ENOTDIR:      isize = -20;  // Not a directory
pub const EISDIR:       isize = -21;  // Is a directory
pub const EINVAL:       isize = -22;  // Invalid argument
pub const EMFILE:       isize = -24;  // Too many open files
pub const EFBIG:        isize = -27;  // File too large
pub const ENOSPC:       isize = -28;  // No space left on device
pub const ESPIPE:       isize = -29;  // Illegal seek
pub const EROFS:        isize = -30;  // Read-only file system
pub const EDEADLK:      isize = -35;  // Resource deadlock avoided
pub const ENOSYS:       isize = -38;  // Function not implemented
pub const EADDRINUSE:   isize = -98;  // Address already in use
pub const ENETDOWN:     isize = -100; // Network interface is down
pub const ENETUNREACH:  isize = -101; // Network is unreachable
pub const ECONNRESET:   isize = -104; // Connection reset by peer
pub const ENOBUFS:      isize = -105; // No buffer space available
pub const ETIMEDOUT:    isize = -110; // Connection timed out
pub const ECONNREFUSED: isize = -111; // Connection refused
pub const EHOSTUNREACH: isize = -113; // No route to host
pub const EDQUOT:       isize = -122; // Quota exceeded

// ── Whence Flags (lseek) ─────────────────────────────────────────────────────
pub const SEEK_SET: usize = 0;
pub const SEEK_CUR: usize = 1;
pub const SEEK_END: usize = 2;

// ── VFS File Metadata (stat/fstat) ───────────────────────────────────────────
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FileStat {
    pub size: u64,          // Tamanho do arquivo em bytes
    pub inode: u64,         // Número do inode ou identificador único
    pub node_type: u32,     // 0 = File, 1 = Directory, 2 = CharDevice, 3 = BlockDevice, 4 = Symlink, 5 = Socket
    pub mode: u32,          // Modo POSIX (ex: 0o100644, 0o040755)
    pub blksize: u32,       // Tamanho de bloco ideal (512)
    pub blocks: u32,        // Blocos de 512B alocados
    pub atime: u64,         // Timestamp de acesso
    pub mtime: u64,         // Timestamp de modificação
    pub ctime: u64,         // Timestamp de criação
}

// ── Metadados do Sistema de Arquivos e Armazenamento (Syscalls 41..44) ────────
#[repr(C)]
#[derive(Debug, Clone, Copy, Default)]
pub struct FsStatUser {
    pub total_bytes: u64,
    pub free_bytes: u64,
    pub block_size: u64,
    pub total_inodes: u64,
    pub free_inodes: u64,
    pub is_read_only: u32,
    pub fs_type: [u8; 16],
}

#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct DiskInfoUser {
    pub disk_id: u32,
    pub kind: u32,
    pub total_sectors: u64,
    pub sector_size: u32,
    pub is_read_only: u32,
    pub is_boot_drive: u32,
    pub partition_count: u32,
    pub model: [u8; 40],
    pub serial: [u8; 20],
}

impl Default for DiskInfoUser {
    fn default() -> Self {
        Self {
            disk_id: 0,
            kind: 0,
            total_sectors: 0,
            sector_size: 512,
            is_read_only: 0,
            is_boot_drive: 0,
            partition_count: 0,
            model: [0; 40],
            serial: [0; 20],
        }
    }
}

#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct PartitionInfoUser {
    pub disk_id: u32,
    pub partition_index: u32,
    pub start_lba: u64,
    pub sector_count: u64,
    pub fs_kind: u32,
    pub is_bootable: u32,
    pub is_mounted: u32,
    pub name: [u8; 32],
}

impl Default for PartitionInfoUser {
    fn default() -> Self {
        Self {
            disk_id: 0,
            partition_index: 0,
            start_lba: 0,
            sector_count: 0,
            fs_kind: 0,
            is_bootable: 0,
            is_mounted: 0,
            name: [0; 32],
        }
    }
}

#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct VolumeInfoUser {
    pub volume_id: u32,
    pub device_id: u32,
    pub partition_index: u32,
    pub fs_kind: u32,
    pub is_mounted: u32,
    pub is_root: u32,
    pub is_boot: u32,
    pub total_mb: u64,
    pub used_mb: u64,
    pub free_mb: u64,
    pub label: [u8; 32],
    pub mount_point: [u8; 32],
}

impl Default for VolumeInfoUser {
    fn default() -> Self {
        Self {
            volume_id: 0,
            device_id: 0,
            partition_index: 0,
            fs_kind: 0,
            is_mounted: 0,
            is_root: 0,
            is_boot: 0,
            total_mb: 0,
            used_mb: 0,
            free_mb: 0,
            label: [0; 32],
            mount_point: [0; 32],
        }
    }
}

#[repr(C)]
#[derive(Debug, Clone, Copy)]
pub struct RenameArgs {
    pub old_ptr: *const u8,
    pub old_len: usize,
    pub new_ptr: *const u8,
    pub new_len: usize,
}

// ── JinnWall Firewall Telemetry (jinnwall_ctrl) ──────────────────────────────
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct JinnWallStats {
    pub inspected: u64,      // Total de pacotes avaliados
    pub accepted: u64,       // Total de pacotes aceitos
    pub dropped: u64,        // Total de pacotes descartados
    pub active_conns: u32,   // Conexões ativas no conntrack
    pub profile: u32,        // 0 = PublicSecure, 1 = Development
}

// ── Clock & Time (clock_gettime) ─────────────────────────────────────────────
#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Timespec {
    pub tv_sec: u64,
    pub tv_nsec: u32,
}

pub const USER_SPACE_MIN: usize = 0x0000_0000_0001_0000; // 64 KiB NULL guard
pub const USER_SPACE_MAX: usize = 0x0000_8000_0000_0000; // Limite canônico de usuário

/// Verifica se a tarefa atual executa em modo de usuário (Ring 3).
fn is_current_task_user() -> bool {
    if scheduler::current_task_index() < 0
        && crate::smp::get_current_pid(crate::smp::current_cpu_id()).is_none()
    {
        return false;
    }
    let pid = scheduler::current_pid();
    if let Some(Some(task)) = scheduler::get().tasks.get(pid) {
        task.ring == scheduler::Ring::User
    } else {
        false
    }
}

/// Valida se um buffer fornecido por Ring 3 está contido no espaço de usuário permitido
/// e se todas as páginas virtuais que o compõem estão devidamente mapeadas no PML4 ativo
/// com o bit USER ativo (e WRITABLE, se `write_access` for verdadeiro).
pub fn validate_user_buffer(ptr: *const u8, len: usize, write_access: bool) -> Result<(), isize> {
    if ptr.is_null() || len == 0 {
        return Err(EINVAL);
    }
    let addr = ptr as usize;
    let end = addr.checked_add(len).ok_or(EFAULT)?;
    if addr < USER_SPACE_MIN || end > USER_SPACE_MAX {
        return Err(EFAULT);
    }

    // Consulta as tabelas de páginas ativas da tarefa para verificar a presença de cada página
    let pml4_phys = crate::memory::paging::current_cr3();
    let pml4 = crate::memory::paging::phys_to_virt(pml4_phys) as *mut crate::memory::paging::PageTable;

    let start_page = (addr as u64) & !0xFFF;
    let end_page = ((end as u64).saturating_add(0xFFF)) & !0xFFF;
    let mut page = start_page;

    while page < end_page {
        unsafe {
            match crate::memory::paging::lookup_page(pml4, page) {
                Some((_phys, flags)) => {
                    if (flags & crate::memory::paging::USER) == 0 {
                        return Err(EFAULT);
                    }
                    if write_access && (flags & crate::memory::paging::WRITABLE) == 0 {
                        return Err(EFAULT);
                    }
                }
                None => return Err(EFAULT),
            }
        }
        page = page.saturating_add(4096);
    }

    Ok(())
}

/// Copia com segurança dados de um buffer de espaço de usuário (Ring 3) para um slice de kernel.
/// Valida limites canônicos, mapeamento no PML4 ativo e permissão de leitura.
pub fn copy_from_user(dst: &mut [u8], src: *const u8, len: usize) -> Result<(), isize> {
    if src.is_null() || len == 0 || dst.len() < len {
        return Err(EINVAL);
    }
    if is_current_task_user() {
        validate_user_buffer(src, len, false)?;
    }
    unsafe {
        core::ptr::copy_nonoverlapping(src, dst.as_mut_ptr(), len);
    }
    Ok(())
}

/// Copia com segurança dados de um slice de kernel para um buffer de espaço de usuário (Ring 3).
/// Valida limites canônicos, mapeamento no PML4 ativo e permissão de escrita.
pub fn copy_to_user(dst: *mut u8, src: &[u8], len: usize) -> Result<(), isize> {
    if dst.is_null() || len == 0 || src.len() < len {
        return Err(EINVAL);
    }
    if is_current_task_user() {
        validate_user_buffer(dst as *const u8, len, true)?;
    }
    unsafe {
        core::ptr::copy_nonoverlapping(src.as_ptr(), dst, len);
    }
    Ok(())
}

/// Obtém com segurança uma string de caminho a partir do espaço de usuário, suportando:
/// 1. Chamadas no padrão Jinn com fat pointer / slice `(path_ptr, path_len)`
/// 2. Chamadas no padrão POSIX com string C null-terminated `(path_ptr, mode/flags)`
pub fn get_user_path<'a>(
    path_ptr: *const u8,
    path_len: usize,
    buf: &'a mut [u8; crate::vfs::MAX_PATH_LEN],
) -> Result<&'a str, isize> {
    if path_ptr.is_null() {
        return Err(EINVAL);
    }
    let effective_len = if path_len > 0 && path_len <= crate::vfs::MAX_PATH_LEN {
        path_len
    } else {
        // Se path_len for 0 ou maior que MAX_PATH_LEN (ex: quando arg1 é mode em sys_mkdir/sys_creat POSIX),
        // calcula o comprimento buscando o terminador nulo '\0' até MAX_PATH_LEN
        let mut len = 0usize;
        while len < crate::vfs::MAX_PATH_LEN {
            let mut byte = 0u8;
            copy_from_user(core::slice::from_mut(&mut byte), unsafe { path_ptr.add(len) }, 1)?;
            if byte == 0 {
                break;
            }
            len += 1;
        }
        if len == 0 || len >= crate::vfs::MAX_PATH_LEN {
            return Err(EINVAL);
        }
        len
    };

    copy_from_user(&mut buf[..effective_len], path_ptr, effective_len)?;
    let slice = match buf[..effective_len].iter().position(|&b| b == 0) {
        Some(pos) => &buf[..pos],
        None => &buf[..effective_len],
    };
    if slice.is_empty() {
        return Err(EINVAL);
    }
    core::str::from_utf8(slice).map_err(|_| EINVAL)
}

// ── Dispatcher ────────────────────────────────────────────────────────────────

/// Chamado diretamente por `isr128_stub` com o ponteiro do frame completo de registradores.
/// Permite alternar de tarefa atomicamente em `sys_exit` (0) e `sys_yield` (3),
/// garantindo que processos encerrados jamais retornem para o espaço de usuário.
#[no_mangle]
pub extern "C" fn syscall_dispatch_framed(frame: *mut usize) -> usize {
    let nr   = unsafe { *frame.add(14) }; // saved RAX
    let arg0 = unsafe { *frame.add(8) };  // saved RDI
    let arg1 = unsafe { *frame.add(9) };  // saved RSI
    let arg2 = unsafe { *frame.add(12) }; // saved RDX
    let arg3 = unsafe {
        let r10 = *frame.add(5); // saved R10 (padrão x86-64 Linux/Syscall ABI)
        if r10 != 0 { r10 } else { *frame.add(13) } // fallback para saved RCX
    };

    match nr {
        0 => {
            // sys_exit: encerra a tarefa, libera todos os recursos e faz preempção imediata
            let pid = scheduler::current_pid();
            scheduler::get().exit_task(pid, arg0 as i32);
            scheduler::set_yielded();
            let new_rsp = scheduler::get().preempt(frame as usize);
            if new_rsp == frame as usize || new_rsp == 0 {
                let cpu_id = crate::smp::current_cpu_id();
                return scheduler::switch_to_idle_fallback(cpu_id, pid);
            }
            new_rsp
        }
        3 => {
            // sys_yield: cede a CPU voluntariamente de forma imediata
            scheduler::set_yielded();
            scheduler::get().preempt(frame as usize)
        }
        11 => {
            // sys_sleep: coloca a tarefa em dormência e cede a CPU de forma previsível
            let ret = sys_sleep(arg0);
            unsafe { *frame.add(14) = ret as usize; }
            scheduler::set_yielded();
            scheduler::get().preempt(frame as usize)
        }
        22 => {
            if arg1 != 0 {
                let ret = sys_window_poll_event(arg0, arg1 as *mut crate::gui::ClientWindowEvent, arg2);
                if ret == 0 && (arg2 & 2) != 0 {
                    let pid = scheduler::current_pid();
                    scheduler::get().block_task(pid);
                    unsafe { *frame.add(14) = 0; }
                    scheduler::set_yielded();
                    return scheduler::get().preempt(frame as usize);
                }
                unsafe { *frame.add(14) = ret as usize; }
                0
            } else {
                let ret = sys_window_close(arg0);
                unsafe { *frame.add(14) = ret as usize; }
                0
            }
        }
        24 => {
            let ret = sys_window_poll_event(arg0, arg1 as *mut crate::gui::ClientWindowEvent, arg2);
            if ret == 0 && (arg2 & 2) != 0 {
                let pid = scheduler::current_pid();
                scheduler::get().block_task(pid);
                unsafe { *frame.add(14) = 0; }
                scheduler::set_yielded();
                return scheduler::get().preempt(frame as usize);
            }
            unsafe { *frame.add(14) = ret as usize; }
            0
        }
        38 => {
            // sys_execve: substitui a imagem do processo atual no mesmo PID
            let ret = sys_execve_framed(arg0, arg1, arg2, frame);
            if ret != 0 {
                // Se falhou, retorna o código de erro em RAX para o processo chamador
                unsafe { *frame.add(14) = ret as usize; }
            }
            0
        }
        39 => {
            // sys_spawn: cria um novo processo filho a partir de um ELF no VFS
            let ret = sys_spawn_process(arg0, arg1, arg2);
            unsafe { *frame.add(14) = ret as usize; }
            0
        }
        _ => {
            let ret = syscall_dispatch(nr, arg0, arg1, arg2, arg3);
            unsafe { *frame.add(14) = ret as usize; } // atualiza o RAX salvo com o código de retorno
            0 // 0 indica para o stub continuar na mesma tarefa
        }
    }
}

use core::sync::atomic::{AtomicU64, Ordering};

pub static SYSCALL_COUNT: AtomicU64 = AtomicU64::new(0);

/// Called from `irq_dispatch` when vector == 0x80.
/// All arguments are passed through registers by the caller.
///
/// # Safety
/// Arguments are raw register values; the function validates them internally.
#[no_mangle]
pub extern "C" fn syscall_dispatch(
    nr:   usize,  // RAX
    arg0: usize,  // RDI
    arg1: usize,  // RSI
    arg2: usize,  // RDX
    arg3: usize,  // R10 / RCX
) -> isize {
    SYSCALL_COUNT.fetch_add(1, Ordering::Relaxed);
    match nr {
        0  => sys_exit(arg0 as i32),
        1  => sys_write(arg0, arg1 as *const u8, arg2),
        2  => sys_read(arg0, arg1 as *mut u8, arg2),
        3  => sys_yield(),
        4  => sys_getpid(),
        5  => sys_ipc_send(arg0 as u32, arg1 as u32, arg2 as *const u8),
        6  => sys_ipc_recv(arg0 as *mut u8, arg1, arg2 != 0),
        7  => sys_alloc_page(),
        8  => sys_free_page(arg0 as u64),
        9  => sys_spawn(arg0, arg1 as *const u8, arg2),
        10 => sys_waitpid(arg0),
        11 => sys_sleep(arg0),
        12 => sys_jda_shm_alloc(arg0 != 0),
        13 => sys_jda_shm_release(arg0),
        14 => sys_jda_submit(arg0, arg1, arg2),
        15 => sys_open(arg0 as *const u8, arg1, arg2 as u32),
        16 => sys_close(arg0),
        17 => sys_stat(arg0 as *const u8, arg1, arg2 as *mut FileStat),
        18 => sys_fstat(arg0, arg1 as *mut FileStat),
        19 => sys_lseek(arg0, arg1 as i64, arg2),
        20 => sys_window_create(arg0 as *const u8, arg1, arg2, arg3),
        21 => sys_window_update(arg0, arg1 as *const u32, arg2), // sys_window_blit (win_id, buffer, size_bytes)
        22 => {
            // Suporta convenção de poll_event (arg1 != 0) e convenção de close (arg1 == 0)
            if arg1 != 0 {
                sys_window_poll_event(arg0, arg1 as *mut crate::gui::ClientWindowEvent, arg2)
            } else {
                sys_window_close(arg0)
            }
        }
        23 => sys_sync(),
        24 => sys_window_poll_event(arg0, arg1 as *mut crate::gui::ClientWindowEvent, arg2),
        25 => sys_res_stat(arg0, arg1 as *mut crate::resources::ProcessResourceStat, arg2),
        26 => sys_jda_shm_share(arg0, arg1, arg2 != 0),
        27 => sys_jda_ring_submit(arg0 as *const crate::jda::ring::JdaSqe, arg1),
        28 => sys_jda_ring_poll(arg0 as *mut crate::jda::ring::JdaCqe, arg1),
        29 => sys_jda_shm_get_vaddr(arg0),
        30 => sys_socket(arg0 as u32, arg1 as u32, arg2 as u32),
        31 => sys_connect(arg0, arg1 as *const u8, arg2),
        32 => sys_bind(arg0, arg1 as *const u8, arg2),
        33 => sys_listen(arg0, arg1),
        34 => sys_accept(arg0, arg1 as *mut u8, arg2),
        35 => sys_send(arg0, arg1 as *const u8, arg2, 0),
        36 => sys_recv(arg0, arg1 as *mut u8, arg2, 0),
        37 => sys_jinnwall_ctrl(arg0, arg1, arg2),
        38 => sys_execve(arg0, arg1, arg2),
        39 => sys_spawn_process(arg0, arg1, arg2),
        40 => sys_dns_resolve(arg0 as *const u8, arg1, arg2 as *mut u8),
        41 => sys_statvfs(arg0 as *const u8, arg1, arg2 as *mut FsStatUser),
        42 => sys_disk_info(arg0, arg1 as *mut DiskInfoUser),
        43 => sys_mount(arg0 as *const u8, arg1, (arg2 >> 16) & 0xFFFF, arg2 & 0xFFFF),
        44 => sys_unmount(arg0 as *const u8, arg1),
        45 => sys_device_info(arg0, arg1 as *mut crate::drivers::device_manager::DeviceDescriptor),
        46 => sys_device_count(),
        47 => sys_partition_info(arg0, arg1, arg2 as *mut PartitionInfoUser),
        48 => sys_volume_info(arg0, arg1 as *mut VolumeInfoUser),
        49 => sys_volume_count(),
        50 => sys_unlink(arg0 as *const u8, arg1),
        51 => sys_mkdir(arg0 as *const u8, arg1),
        52 => sys_rename(arg0 as *const RenameArgs),
        53 => sys_task_set_state(arg0, arg1 as u32, arg2 as u64),
        54 => sys_driver_register(arg0 as u32, arg1 as u32),
        55 => sys_driver_event_poll(arg0 as u32, arg1 as *mut crate::drivers::device_manager::HardwareEvent, arg2, arg3 as u64),
        56 => sys_driver_send_input(arg0 as u16, arg1 as u16, arg2 as i32, arg3 as i32),
        57 => sys_driver_unregister(arg0 as u32),
        58 => sys_driver_restart(arg0 as u32),
        59 => sys_driver_telemetry(arg0 as u32, arg1 as *mut crate::drivers::device_manager::DriverTelemetryStats),
        60 => sys_dma_pool_create(arg0 as u32, arg1),
        61 => sys_dma_pool_destroy(arg0 as u32),
        62 => sys_dma_buffer_alloc(arg0 as u32, arg1, arg2 as u32),
        63 => sys_dma_buffer_release(arg0 as u64),
        64 => sys_dma_buffer_map(arg0 as u64, arg1 as u64),
        65 => sys_dma_buffer_unmap(arg0 as u64),
        66 => sys_dma_transfer_prepare(arg0 as u64, arg1 as *const u8, arg2, arg3),
        67 => sys_dma_transfer_complete(arg0 as u64, arg1 as *mut u8, arg2, arg3),
        68 => sys_dma_device_reset_status(arg0 as u64, arg1 as u32),
        69 => sys_getrandom(arg0 as *mut u8, arg1, arg2 as u32),
        70 => sys_clock_gettime(arg0 as u32, arg1 as *mut Timespec),
        71 => sys_creat(arg0 as *const u8, arg1, arg2 as u32),
        72 => sys_graphics_register(arg0 as u32),
        73 => sys_graphics_get_fb_info(arg0 as *mut crate::gui::GraphicsFbInfo),
        74 => sys_graphics_present(arg0 as *const crate::gui::PresentRect, arg1 as *const u32, arg2),
        75 => sys_graphics_poll_input(arg0 as *mut crate::gui::InputHardwareEvent),
        76 => sys_graphics_unregister(),
        77 => sys_graphics_read_client_surface(arg0, arg1 as *mut u32, arg2),
        78 => sys_graphics_dispatch_client_event(arg0, arg1 as *const crate::gui::ClientWindowEvent),
        79 => sys_graphics_list_client_windows(arg0 as *mut crate::gui::ClientWindowInfoUser, arg1),
        80 => sys_poweroff(),
        81 => sys_graphics_set_power(arg0 as u32),
        82 => sys_hardware_probe(arg0 as *mut crate::benchmark::HardwareReportUser),
        83 => sys_net_resolve(arg0 as *const u8, arg1, arg2 as *mut u8),
        84 => sys_net_http_get(arg0 as *const u8, arg1, arg2 as *const u8, arg3),
        85 => sys_creat(arg0 as *const u8, arg1, arg2 as u32),
        86 => sys_net_set_dns(arg0 as *const u8, arg1 as *const u8),
        87 => sys_net_get_dns(arg0 as *mut u8, arg1 as *mut u8),
        88 => sys_get_system_stats(arg0 as *mut SystemStatsUser),
        89 => sys_register_shared_rings(arg0, arg1),
        90 => sys_ring_doorbell(arg0 as u32),
        91 => sys_readdir(arg0 as *const u8, arg1, arg2 as *mut DirEntryUser, arg3),
        92 => sys_get_percpu_stats(arg0 as *mut PerCpuStatsUser),
        93 => sys_net_dns_cache_list(arg0 as *mut crate::net::dns::DnsEntryUser, arg1),
        94 => sys_net_dns_host_add(arg0 as *const u8, arg1, arg2 as *const u8, arg3),
        95 => sys_net_dns_cache_flush(),
        96 => sys_net_dns_config(arg0 as u32, arg1 as *mut u8, arg2 as *mut u8, arg3 as *mut u8),
        97 => sys_net_hot_route_list(arg0 as *mut crate::net::hot_routes::HotRouteEntryUser, arg1),
        98 => sys_net_hot_route_pin(arg0 as *const u8, arg1, arg2 as *const u8),
        99 => sys_net_hot_route_flush(),
        100 => sys_task_list(
            arg0 as *mut crate::scheduler::TaskInfoUser,
            arg1,
            arg2,
            arg3 as *mut usize,
        ),
        102 => sys_getuid(),
        103 => sys_vfs_index_list(
            arg0 as *mut crate::vfs::index::VfsIndexEntry,
            arg1,
            arg2,
            arg3 as *mut usize,
        ),
        104 => sys_getgid(),
        105 => sys_vfs_session_op(arg0, arg1 as *mut u8, arg2),
        107 => sys_geteuid(),
        108 => sys_getegid(),
        _  => ENOSYS,
    }
}

// ── Syscall Implementations ───────────────────────────────────────────────────

/// `exit(code)` — Mark the current task as Zombie and reschedule.
fn sys_exit(code: i32) -> isize {
    let pid = scheduler::current_pid();
    scheduler::get().exit_task(pid, code);
    ipc::unregister(pid);
    sys_yield();
    0
}

/// `write(fd, buf, len)` — Write `len` bytes from `buf` to file descriptor `fd`.
/// fd 1 = stdout (VGA), fd 2 = stderr (VGA red), fd 3..7 = VFS files.
fn sys_write(fd: usize, buf: *const u8, len: usize) -> isize {
    if buf.is_null() || len == 0 { return EINVAL; }
    if len > 65536 { return EINVAL; }

    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(buf, len, false) {
            return e;
        }
    }

    match fd {
        1 | 2 => {
            let slice = unsafe { core::slice::from_raw_parts(buf, len) };
            crate::serial_write(slice);
            // Se o servidor gráfico (Aladdin) estiver ativo, não sobrescreve o framebuffer com texto VGA
            if crate::gui::GRAPHICS_SERVER_PID.load(core::sync::atomic::Ordering::Relaxed) == 0 {
                let mut w = crate::vga::Writer::new();
                if fd == 2 {
                    w.set_color(crate::vga::Color::LightRed, crate::vga::Color::Black);
                }
                for &byte in slice {
                    w.write_byte(byte);
                }
            }
            len as isize
        }
        _ if fd >= 3 && fd < scheduler::MAX_TASK_FDS => {
            let pid = scheduler::current_pid();
            let sched = scheduler::get();
            if let Some(Some(task)) = sched.tasks.get_mut(pid) {
                if let Some(desc) = &mut task.fds[fd] {
                    match desc {
                        scheduler::TaskDescriptor::File(fd_entry) => {
                            let accmode = fd_entry.flags & crate::vfs::O_ACCMODE;
                            if accmode == crate::vfs::O_RDONLY {
                                return EBADF;
                            }
                            if let Ok(p_str) = core::str::from_utf8(&fd_entry.path[..fd_entry.path_len]) {
                                // O_APPEND: reposiciona compulsoriamente no fim do arquivo antes de cada escrita
                                if (fd_entry.flags & crate::vfs::O_APPEND) != 0 {
                                    if let Ok(st) = crate::vfs::stat(p_str) {
                                        fd_entry.offset = st.size;
                                    }
                                }
                                let slice = unsafe { core::slice::from_raw_parts(buf, len) };
                                match crate::vfs::write(p_str, fd_entry.vfs_handle, fd_entry.offset, slice) {
                                    Ok(n) => {
                                        fd_entry.offset += n as u64;
                                        n as isize
                                    }
                                    Err(e) => vfs_error_to_errno(e),
                                }
                            } else {
                                EBADF
                            }
                        }
                        scheduler::TaskDescriptor::Socket(sock_idx) => {
                            let sock_id = *sock_idx;
                            let slice = unsafe { core::slice::from_raw_parts(buf, len) };
                            match crate::net::socket::send_socket(pid, sock_id, slice) {
                                Ok(n) => n as isize,
                                Err(e) => e,
                            }
                        }
                    }
                } else {
                    EBADF
                }
            } else {
                EBADF
            }
        }
        _ => EINVAL,
    }
}

/// `read(fd, buf, len)` — Read up to `len` bytes into `buf`.
/// fd 0 = stdin (keyboard buffer), fd 3..7 = VFS files ou sockets de rede.
fn sys_read(fd: usize, buf: *mut u8, len: usize) -> isize {
    if buf.is_null() || len == 0 { return EINVAL; }

    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(buf as *const u8, len, true) {
            return e;
        }
    }

    match fd {
        0 => {
            let mut count = 0usize;
            let slice = unsafe { core::slice::from_raw_parts_mut(buf, len) };
            for slot in slice.iter_mut() {
                match crate::keyboard_buffer::pop() {
                    Some(ch) => { *slot = ch; count += 1; }
                    None     => break,
                }
            }
            count as isize
        }
        _ if fd >= 3 && fd < scheduler::MAX_TASK_FDS => {
            let pid = scheduler::current_pid();
            let sched = scheduler::get();
            if let Some(Some(task)) = sched.tasks.get_mut(pid) {
                if let Some(desc) = &mut task.fds[fd] {
                    match desc {
                        scheduler::TaskDescriptor::File(fd_entry) => {
                            let accmode = fd_entry.flags & crate::vfs::O_ACCMODE;
                            if accmode == crate::vfs::O_WRONLY {
                                return EBADF;
                            }
                            if let Ok(p_str) = core::str::from_utf8(&fd_entry.path[..fd_entry.path_len]) {
                                let slice = unsafe { core::slice::from_raw_parts_mut(buf, len) };
                                match crate::vfs::read(p_str, fd_entry.vfs_handle, fd_entry.offset, slice) {
                                    Ok(n) => {
                                        fd_entry.offset += n as u64;
                                        n as isize
                                    }
                                    Err(e) => vfs_error_to_errno(e),
                                }
                            } else {
                                EBADF
                            }
                        }
                        scheduler::TaskDescriptor::Socket(sock_idx) => {
                            let sock_id = *sock_idx;
                            let slice = unsafe { core::slice::from_raw_parts_mut(buf, len) };
                            match crate::net::socket::recv_socket(pid, sock_id, slice) {
                                Ok(n) => n as isize,
                                Err(e) => e,
                            }
                        }
                    }
                } else {
                    EBADF
                }
            } else {
                EBADF
            }
        }
        _ => EINVAL,
    }
}

/// `open(path_ptr, path_len, flags)` — Open a file from VFS and assign a task FD.
fn sys_open(path_ptr: *const u8, path_len: usize, flags: u32) -> isize {
    let _io_guard = crate::vfs::InteractiveIoGuard::enter();
    let mut path_buf = [0u8; crate::vfs::MAX_PATH_LEN];
    let path_str = match get_user_path(path_ptr, path_len, &mut path_buf) {
        Ok(s) => s,
        Err(e) => return e,
    };
    let stored_len = path_str.len();

    let (caller_uid, caller_gid) = scheduler::current_uid_gid();

    // Validação POSIX: se o nó existir, valida O_CREAT | O_EXCL e permissões DAC
    match crate::vfs::stat(path_str) {
        Ok(stat) => {
            if (flags & (crate::vfs::O_CREAT | crate::vfs::O_EXCL)) == (crate::vfs::O_CREAT | crate::vfs::O_EXCL) {
                return EEXIST;
            }
            if let Err(e) = crate::vfs::check_permission(&stat, flags, caller_uid, caller_gid, false) {
                return vfs_error_to_errno(e);
            }
        }
        Err(crate::vfs::VfsError::NotFound) => {
            if (flags & crate::vfs::O_CREAT) == 0 {
                return ENOENT;
            }
        }
        Err(e) => return vfs_error_to_errno(e),
    }

    let vfs_handle = match crate::vfs::open(path_str, flags) {
        Ok(h) => h,
        Err(e) => return vfs_error_to_errno(e),
    };

    let initial_offset = if (flags & crate::vfs::O_APPEND) != 0 {
        if let Ok(st) = crate::vfs::stat(path_str) {
            st.size
        } else {
            0
        }
    } else {
        0
    };

    let pid = scheduler::current_pid();
    let sched = scheduler::get();
    if let Some(Some(task)) = sched.tasks.get_mut(pid) {
        // Verifica limite de descritores de arquivos por processo
        if let Err(e) = task.resources.check_and_open_fd(&task.limits) {
            let _ = crate::vfs::close(path_str, vfs_handle);
            return e;
        }

        for fd in 3..scheduler::MAX_TASK_FDS {
            if task.fds[fd].is_none() {
                task.fds[fd] = Some(scheduler::TaskDescriptor::File(scheduler::TaskFileDescriptor {
                    vfs_handle,
                    path: path_buf,
                    path_len: stored_len,
                    offset: initial_offset,
                    flags,
                }));
                return fd as isize;
            }
        }
        task.resources.close_fd();
        let _ = crate::vfs::close(path_str, vfs_handle);
        EMFILE
    } else {
        let _ = crate::vfs::close(path_str, vfs_handle);
        EPERM
    }
}

/// `creat(path_ptr, path_len, mode)` — Cria ou trunca um arquivo no VFS (Syscall 71 e alias POSIX 85).
/// Equivalente a `open(path, O_CREAT | O_WRONLY | O_TRUNC, mode)`.
fn sys_creat(path_ptr: *const u8, path_len: usize, _mode: u32) -> isize {
    sys_open(
        path_ptr,
        path_len,
        crate::vfs::O_CREAT | crate::vfs::O_WRONLY | crate::vfs::O_TRUNC,
    )
}

/// `close(fd)` — Close a previously opened file or socket descriptor from the unified table.
fn sys_close(fd: usize) -> isize {
    if fd < 3 || fd >= scheduler::MAX_TASK_FDS {
        return EBADF;
    }

    let pid = scheduler::current_pid();
    let sched = scheduler::get();
    if let Some(Some(task)) = sched.tasks.get_mut(pid) {
        if let Some(desc) = task.fds[fd].take() {
            match desc {
                scheduler::TaskDescriptor::File(entry) => {
                    task.resources.close_fd();
                    if let Ok(p_str) = core::str::from_utf8(&entry.path[..entry.path_len]) {
                        let _ = crate::vfs::close(p_str, entry.vfs_handle);
                    }
                    0
                }
                scheduler::TaskDescriptor::Socket(sock_idx) => {
                    match crate::net::socket::close_socket(pid, sock_idx) {
                        Ok(()) => 0,
                        Err(e) => e,
                    }
                }
            }
        } else {
            EBADF // Previne double-close e descritor não alocado
        }
    } else {
        EBADF
    }
}

const _: () = {
    assert!(core::mem::size_of::<FileStat>() == 56);
    assert!(core::mem::align_of::<FileStat>() == 8);
    assert!(core::mem::size_of::<JinnWallStats>() == 32);
    assert!(core::mem::align_of::<JinnWallStats>() == 8);
};

/// Converte metadados internos do VFS (`vfs::Stat`) para a estrutura normativa `FileStat`.
///
/// # Semântica de Timestamps:
/// `atime`, `mtime` e `ctime` registram **ticks monotônicos do PIT (100 Hz = 10 ms por tick)**
/// contados a partir da inicialização do microkernel. Não representam segundos de calendário Unix Epoch
/// devido à ausência de driver de RTC na arquitetura atual.
fn map_vfs_stat_to_filestat(stat: &crate::vfs::Stat) -> FileStat {
    let node_type = match stat.node_type {
        crate::vfs::NodeType::File => 0u32,
        crate::vfs::NodeType::Directory => 1u32,
        crate::vfs::NodeType::CharDevice => 2u32,
        crate::vfs::NodeType::BlockDevice => 3u32,
        crate::vfs::NodeType::Symlink => 4u32,
    };
    let mode = if stat.mode != 0 {
        stat.mode
    } else {
        match stat.node_type {
            crate::vfs::NodeType::File => 0o100644u32,
            crate::vfs::NodeType::Directory => 0o040755u32,
            crate::vfs::NodeType::CharDevice => 0o020666u32,
            crate::vfs::NodeType::BlockDevice => 0o060660u32,
            crate::vfs::NodeType::Symlink => 0o120777u32,
        }
    };
    FileStat {
        size: stat.size,
        inode: stat.inode,
        node_type,
        mode,
        blksize: 512,
        blocks: ((stat.size.saturating_add(511)) / 512) as u32,
        atime: crate::timer::ticks(),
        mtime: crate::timer::ticks(),
        ctime: crate::timer::ticks(),
    }
}

/// `stat(path_ptr, path_len, stat_ptr)` — Consulta metadados de arquivo ou diretório pelo caminho.
fn sys_stat(path_ptr: *const u8, path_len: usize, stat_ptr: *mut FileStat) -> isize {
    let _io_guard = crate::vfs::InteractiveIoGuard::enter();
    if stat_ptr.is_null() {
        return EINVAL;
    }
    let mut path_buf = [0u8; crate::vfs::MAX_PATH_LEN];
    let path_str = match get_user_path(path_ptr, path_len, &mut path_buf) {
        Ok(s) => s,
        Err(e) => return e,
    };

    match crate::vfs::stat(path_str) {
        Ok(vfs_stat) => {
            let fstat = map_vfs_stat_to_filestat(&vfs_stat);
            let fstat_bytes = unsafe {
                core::slice::from_raw_parts(&fstat as *const FileStat as *const u8, core::mem::size_of::<FileStat>())
            };
            if let Err(e) = copy_to_user(stat_ptr as *mut u8, fstat_bytes, core::mem::size_of::<FileStat>()) {
                return e;
            }
            0
        }
        Err(e) => vfs_error_to_errno(e),
    }
}

/// `fstat(fd, stat_ptr)` — Consulta metadados de descritor aberto (arquivo, dispositivo ou socket).
fn sys_fstat(fd: usize, stat_ptr: *mut FileStat) -> isize {
    if stat_ptr.is_null() {
        return EINVAL;
    }
    if fd >= scheduler::MAX_TASK_FDS {
        return EBADF;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(stat_ptr as *const u8, core::mem::size_of::<FileStat>(), true) {
            return e;
        }
    }

    // Suporte aos descritores padrão do sistema (0 = stdin, 1 = stdout, 2 = stderr)
    // Tratados como dispositivos de caractere (S_IFCHR)
    if fd < 3 {
        let fstat = FileStat {
            size: 0,
            inode: fd as u64,
            node_type: 2, // CharDevice
            mode: 0o020666,
            blksize: 512,
            blocks: 0,
            atime: crate::timer::ticks(),
            mtime: crate::timer::ticks(),
            ctime: crate::timer::ticks(),
        };
        unsafe {
            core::ptr::write_unaligned(stat_ptr, fstat);
        }
        return 0;
    }

    let pid = scheduler::current_pid();
    let sched = scheduler::get();
    let task = match sched.tasks.get(pid).and_then(|t| t.as_ref()) {
        Some(t) => t,
        None => return EPERM,
    };

    let desc = match task.fds[fd] {
        Some(ref d) => d,
        None => return EBADF,
    };

    match desc {
        scheduler::TaskDescriptor::File(entry) => {
            let raw_str = match core::str::from_utf8(&entry.path[..entry.path_len]) {
                Ok(s) => s,
                Err(_) => return EBADF,
            };
            let path_str = raw_str.trim_end_matches('\0');
            match crate::vfs::stat(path_str) {
                Ok(vfs_stat) => {
                    let fstat = map_vfs_stat_to_filestat(&vfs_stat);
                    unsafe {
                        core::ptr::write_unaligned(stat_ptr, fstat);
                    }
                    0
                }
                Err(_) => ENOENT,
            }
        }
        scheduler::TaskDescriptor::Socket(sock_idx) => {
            let fstat = FileStat {
                size: 0,
                inode: *sock_idx as u64,
                node_type: 5, // Socket
                mode: 0o140666,
                blksize: 512,
                blocks: 0,
                atime: crate::timer::ticks(),
                mtime: crate::timer::ticks(),
                ctime: crate::timer::ticks(),
            };
            unsafe {
                core::ptr::write_unaligned(stat_ptr, fstat);
            }
            0
        }
    }
}

/// `lseek(fd, offset, whence)` — Reposiciona o deslocamento de leitura/escrita do descritor de arquivo.
fn sys_lseek(fd: usize, offset: i64, whence: usize) -> isize {
    // Console streams (0 = stdin, 1 = stdout, 2 = stderr) são dispositivos de caractere não posicionáveis
    if fd < 3 {
        return ESPIPE;
    }
    if fd >= scheduler::MAX_TASK_FDS {
        return EBADF;
    }

    let pid = scheduler::current_pid();
    let sched = scheduler::get();
    let task = match sched.tasks.get_mut(pid).and_then(|t| t.as_mut()) {
        Some(t) => t,
        None => return EPERM,
    };

    let desc = match task.fds[fd].as_mut() {
        Some(d) => d,
        None => return EBADF,
    };

    let entry = match desc {
        scheduler::TaskDescriptor::File(ref mut e) => e,
        scheduler::TaskDescriptor::Socket(_) => return ESPIPE,
    };

    let new_offset: i64 = match whence {
        SEEK_SET => offset,
        SEEK_CUR => {
            let curr = match i64::try_from(entry.offset) {
                Ok(c) => c,
                Err(_) => return EINVAL,
            };
            match curr.checked_add(offset) {
                Some(val) => val,
                None => return EINVAL,
            }
        }
        SEEK_END => {
            let raw_str = match core::str::from_utf8(&entry.path[..entry.path_len]) {
                Ok(s) => s,
                Err(_) => return EBADF,
            };
            let path_str = raw_str.trim_end_matches('\0');
            let file_size = match crate::vfs::stat(path_str) {
                Ok(s) => match i64::try_from(s.size) {
                    Ok(sz) => sz,
                    Err(_) => return EINVAL,
                },
                Err(_) => return ENOENT,
            };
            match file_size.checked_add(offset) {
                Some(val) => val,
                None => return EINVAL,
            }
        }
        _ => return EINVAL,
    };

    if new_offset < 0 {
        return EINVAL;
    }

    entry.offset = new_offset as u64;
    new_offset as isize
}

/// `yield()` — Voluntarily give up the CPU.
fn sys_yield() -> isize {
    unsafe { core::arch::asm!("int 32", options(nomem, nostack)); }
    0
}

/// `getpid()` — Return the PID of the calling task.
fn sys_getpid() -> isize {
    scheduler::current_pid() as isize
}

/// `getuid()` — Return the real user ID of the calling process (Syscall 102).
fn sys_getuid() -> isize {
    scheduler::current_uid_gid().0 as isize
}

/// `getgid()` — Return the real group ID of the calling process (Syscall 104).
fn sys_getgid() -> isize {
    scheduler::current_uid_gid().1 as isize
}

/// `geteuid()` — Return the effective user ID of the calling process (Syscall 107).
fn sys_geteuid() -> isize {
    scheduler::current_uid_gid().0 as isize
}

/// `getegid()` — Return the effective group ID of the calling process (Syscall 108).
fn sys_getegid() -> isize {
    scheduler::current_uid_gid().1 as isize
}

/// `ipc_send(to_pid, tag, payload_ptr)` — Send an IPC message.
fn sys_ipc_send(to_pid: u32, tag: u32, payload: *const u8) -> isize {
    let from = scheduler::current_pid() as u32;
    let data = if payload.is_null() {
        &[][..]
    } else {
        if is_current_task_user() {
            if let Err(e) = validate_user_buffer(payload, 64, false) {
                return e;
            }
        }
        unsafe { core::slice::from_raw_parts(payload, 64) }
    };
    let msg = Message::new(from, to_pid, tag, data);
    match ipc::send(msg) {
        Ok(())   => 0,
        Err(_)   => ENOBUFS,
    }
}

/// `ipc_recv(buf, len, blocking)` — Receive a pending IPC message. Returns bytes written.
fn sys_ipc_recv(buf: *mut u8, len: usize, blocking: bool) -> isize {
    if buf.is_null() || len == 0 {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(buf, len, true) {
            return e;
        }
    }
    let pid = scheduler::current_pid();
    loop {
        match ipc::recv(pid) {
            Some(msg) => {
                let copy_len = len.min(core::mem::size_of::<Message>());
                let msg_bytes = unsafe {
                    core::slice::from_raw_parts(&msg as *const Message as *const u8, copy_len)
                };
                if let Err(e) = copy_to_user(buf, msg_bytes, copy_len) {
                    return e;
                }
                return copy_len as isize;
            }
            None => {
                if !blocking {
                    return 0;
                }
                // Modo bloqueante cooperativo: bloqueia a tarefa até receber mensagem de outro processo
                let sched = scheduler::get();
                sched.block_task(pid);
                scheduler::yield_now();
            }
        }
    }
}

/// `alloc_page()` — Allocate one physical 4 KiB frame for the process.
/// In Ring 3, maps the frame into the task's user space (heap base: USER_HEAP_BASE)
/// and enforces `max_frames` limit and dynamic page metadata registration.
fn sys_alloc_page() -> isize {
    let pid = scheduler::current_pid();
    let sched = scheduler::get();
    if let Some(Some(task)) = sched.tasks.get_mut(pid) {
        // 1. Quota de frames verificada ANTES de comprometer o recurso
        if let Err(e) = task.resources.check_and_alloc_frames(1, &task.limits) {
            return e;
        }

        // 2. Procura um slot livre no vetor de páginas dinâmicas da tarefa
        let mut slot_idx = None;
        for (i, p) in task.dynamic_pages.iter().enumerate() {
            if *p == 0 {
                slot_idx = Some(i);
                break;
            }
        }
        let slot_idx = match slot_idx {
            Some(i) => i,
            None => {
                task.resources.free_frames(1);
                return ENOMEM;
            }
        };

        match memory::alloc_frame() {
            Some(phys) => {
                if task.ring == scheduler::Ring::User {
                    let pml4 = crate::memory::paging::phys_to_virt(task.pml4_phys) as *mut crate::memory::paging::PageTable;
                    // Procura endereço virtual livre estritamente na faixa USER_HEAP_BASE..USER_HEAP_MAX
                    let mut vaddr = scheduler::USER_HEAP_BASE;
                    let mut found = false;
                    while vaddr < scheduler::USER_HEAP_MAX {
                        if unsafe { crate::memory::paging::lookup_page(pml4, vaddr) }.is_none() {
                            found = true;
                            break;
                        }
                        vaddr += 4096;
                    }

                    if !found {
                        // Rollback integral se a faixa de heap virtual estiver esgotada
                        memory::free_frame(phys);
                        task.resources.free_frames(1);
                        return ENOMEM;
                    }

                    unsafe {
                        crate::memory::paging::map_page(pml4, vaddr, phys, crate::memory::paging::USER_RW);
                        let virt_ptr = crate::memory::paging::phys_to_virt(phys) as *mut u8;
                        core::ptr::write_bytes(virt_ptr, 0, 4096);
                    }

                    // Registra a propriedade da página dinâmica na tarefa
                    task.dynamic_pages[slot_idx] = vaddr;
                    crate::memory::ALLOCATED_DYNAMIC_PAGES.fetch_add(1, core::sync::atomic::Ordering::Relaxed);
                    vaddr as isize
                } else {
                    phys as isize
                }
            }
            None => {
                task.resources.free_frames(1);
                ENOMEM
            }
        }
    } else {
        ENOMEM
    }
}

/// `free_page(addr)` — Free a previously allocated page or frame.
/// Em Ring 3, exige validação de propriedade e alinhamento, rejeitando páginas
/// pertencentes à pilha, ELF, kernel ou já liberadas (proteção contra double-free).
fn sys_free_page(addr: u64) -> isize {
    // 1. Alinhamento obrigatório de 4 KiB
    if (addr & 0xFFF) != 0 {
        return EINVAL;
    }

    let pid = scheduler::current_pid();
    let sched = scheduler::get();
    if let Some(Some(task)) = sched.tasks.get_mut(pid) {
        if task.ring == scheduler::Ring::User {
            // 2. Rejeição estrita de faixa: deve pertencer exclusivamente à região do heap dinâmico
            if addr < scheduler::USER_HEAP_BASE || addr >= scheduler::USER_HEAP_MAX {
                return EFAULT; // Rejeita pilha, ELF, kernel e endereços arbitrários
            }

            // 3. Validação de PROPRIEDADE: verifica se o endereço está registrado no vetor de páginas dinâmicas
            let mut found_slot = None;
            for (i, &p) in task.dynamic_pages.iter().enumerate() {
                if p == addr {
                    found_slot = Some(i);
                    break;
                }
            }

            let slot_idx = match found_slot {
                Some(i) => i,
                None => return EFAULT, // Página não alocada ou já liberada (proteção contra double-free)
            };

            let pml4 = crate::memory::paging::phys_to_virt(task.pml4_phys) as *mut crate::memory::paging::PageTable;
            if let Some((phys, _)) = unsafe { crate::memory::paging::lookup_page(pml4, addr) } {
                unsafe { crate::memory::paging::unmap_page(pml4, addr); }
                memory::free_frame(phys);
                task.dynamic_pages[slot_idx] = 0; // Remove do registro de páginas dinâmicas
                task.resources.free_frames(1);    // Atualiza contabilidade
                crate::memory::FREED_DYNAMIC_PAGES.fetch_add(1, core::sync::atomic::Ordering::Relaxed);
                0
            } else {
                task.dynamic_pages[slot_idx] = 0;
                EFAULT
            }
        } else {
            task.resources.free_frames(1);
            memory::free_frame(addr);
            crate::memory::FREED_DYNAMIC_PAGES.fetch_add(1, core::sync::atomic::Ordering::Relaxed);
            0
        }
    } else {
        EINVAL
    }
}

/// `spawn(fn_ptr, name_ptr, ring_flag)` — Spawn a new task.
/// ring_flag: 0 = Ring 0 (kernel task only for now).
/// Ring 3 spawn via syscall é desabilitado até termos um mecanismo
/// para passar dados ELF do espaço de usuário (ex: via filesystem).
fn sys_spawn(fn_ptr: usize, _name_ptr: *const u8, ring_flag: usize) -> isize {
    if ring_flag == 3 {
        // Redirecionamento resiliente: chamadores que passam caminho para ELF em fn_ptr
        return sys_spawn_process(fn_ptr, 0, 0);
    }
    let entry: fn() = unsafe { core::mem::transmute(fn_ptr) };
    let sched = scheduler::get();
    let pid = sched.add_task("spawned-k0", entry);
    ipc::register(pid);
    pid as isize
}

/// `waitpid(pid)` — Wait for a task to become Zombie, collect it and return exit code.
///
/// Se o alvo já terminou, retorna imediatamente.
/// Caso contrário, bloqueia via `WaitingOn(pid)` e cede a CPU.
/// O escalonador desbloqueará esta tarefa quando o alvo chamar `exit`.
fn sys_waitpid(pid: usize) -> isize {
    let my_pid = scheduler::current_pid();
    loop {
        let sched = scheduler::get();
        if let Some(code) = sched.collect_zombie(pid) {
            return code as isize;
        }
        if pid >= crate::scheduler::MAX_TASKS || sched.tasks[pid].is_none() {
            return EINVAL;
        }
        let _ = sched.wait_on(my_pid, pid);
        scheduler::set_yielded();
        unsafe { core::arch::asm!("int 32", options(nomem, nostack)); }
    }
}

/// `sleep(ms)` — Coloca a tarefa atual em estado de dormência por pelo menos `ms` milissegundos.
/// A tarefa consome rigorosamente 0 ciclos de CPU enquanto dorme.
fn sys_sleep(ms: usize) -> isize {
    // 100 Hz timer = 10 ms por tick (`syscall_dispatch_framed` realiza `preempt` ao retornar)
    let ticks = (ms as u64 + 9) / 10;
    let wake_tick = crate::timer::ticks().saturating_add(ticks);
    let pid = scheduler::current_pid();
    scheduler::get().sleep_task(pid, wake_tick);
    0
}

/// `sys_task_set_state(target_pid, state, expected_token)` — Syscall 53
/// Permite o controle explícito do estado de agendamento de tarefas (ex: hibernação e retomada de abas pelo navegador):
/// - state 1: `TaskState::Ready` (retoma a tarefa na fila do escalonador)
/// - state 3: `TaskState::Blocked` (suspende a tarefa no escalonador com estritamente 0 ticks de CPU)
///
/// Regras de Segurança e Hierarquia (Jinn Browser 0.8.2):
/// 1. Proteção absoluta do PID 0 (Idle): Rejeita imediatamente com EPERM qualquer tentativa de alterar o estado do PID 0.
/// 2. Validação estrita de hierarquia:
///    - Processos privilegiados (caller_pid <= 1) têm permissão irrestrita (exceto sobre PID 0).
///    - Processo pai tem controle total sobre seus processos filhos (target_task.parent_pid == Some(caller_pid)).
///    - O próprio processo (caller_pid == target_pid) pode gerenciar a si mesmo com restrição anti-deadlock.
///    - Qualquer outra relação entre processos não privilegiados é rejeitada com EPERM.
/// 3. Prevenção de Auto-Deadlock: Um processo não privilegiado é estritamente impedido de bloquear a si próprio (state 3)
///    sem um supervisor externo, retornando EDEADLK (-35).
/// 4. Proteção contra Race Condition e Reuso de PID (Token de Geração): Se `expected_token != 0`, valida contra
///    `target_task.generation`. Se divergente, retorna ESRCH.
/// 5. Rejeição de Tarefas Mortas/Encerradas: Se a tarefa estiver em Zombie ou Completed, rejeita com ESRCH.
fn sys_task_set_state(target_pid: usize, new_state: u32, expected_token: u64) -> isize {
    // 1. Proteção absoluta da Idle Task (PID 0)
    if target_pid == 0 {
        return EPERM;
    }

    let caller_pid = scheduler::current_pid();
    let sched = scheduler::get();

    if target_pid >= sched.tasks.len() {
        return EINVAL;
    }

    if let Some(Some(target_task)) = sched.tasks.get_mut(target_pid) {
        // 2. Validação de token de geração contra reaproveitamento de slot
        if expected_token != 0 && target_task.generation != expected_token {
            return ESRCH;
        }

        // 3. Rejeição de tarefas encerradas ou zumbis
        if target_task.state == scheduler::TaskState::Zombie || target_task.state == scheduler::TaskState::Completed {
            return ESRCH;
        }

        // 4. Validação estrita de hierarquia
        let is_self = caller_pid == target_pid;
        let is_parent = target_task.parent_pid == Some(caller_pid);
        let is_privileged = caller_pid <= 1;

        if !is_privileged && !is_parent && !is_self {
            return EPERM;
        }

        // 5. Prevenção de auto-deadlock permanente
        if is_self && !is_privileged && new_state == 3 {
            return EDEADLK;
        }

        match new_state {
            1 => {
                if target_task.state == scheduler::TaskState::Blocked {
                    target_task.state = scheduler::TaskState::Ready;
                }
                0
            }
            3 => {
                if target_task.state == scheduler::TaskState::Ready || target_task.state == scheduler::TaskState::Running {
                    target_task.state = scheduler::TaskState::Blocked;
                }
                0
            }
            _ => EINVAL,
        }
    } else {
        ESRCH
    }
}

/// `sys_driver_register(device_id, flags)` — Syscall 54
/// Registra a tarefa chamadora como o driver de espaço de usuário responsável pelo dispositivo especificado.
/// Rejeita explicitamente DRIVER_CAP_DMA com EPERM se não houver IOMMU física.
fn sys_driver_register(device_id: u32, flags: u32) -> isize {
    let pid = scheduler::current_pid();
    match crate::drivers::device_manager::DRIVER_SERVICES.lock().register(device_id, pid, flags) {
        Ok(gen) => gen as isize,
        Err(err) => err,
    }
}

/// `sys_driver_event_poll(device_id, out_ptr, max_events, expected_gen)` — Syscall 55
/// Coleta eventos brutos de hardware da fila circular delimitada mantida pelo kernel.
/// Valida integralmente os ponteiros de buffer de Ring 3 contra falhas de acesso (EFAULT).
/// Se `expected_gen > 0`, valida atomicamente se a geração do driver coincide, prevenindo race conditions.
fn sys_driver_event_poll(
    device_id: u32,
    out_ptr: *mut crate::drivers::device_manager::HardwareEvent,
    max_events: usize,
    expected_gen: u64,
) -> isize {
    if out_ptr.is_null() || max_events == 0 {
        return EINVAL;
    }
    if max_events > 64 {
        return E2BIG;
    }

    if is_current_task_user() {
        let total_bytes = match max_events.checked_mul(core::mem::size_of::<crate::drivers::device_manager::HardwareEvent>()) {
            Some(b) => b,
            None => return EFAULT,
        };
        if let Err(e) = validate_user_buffer(out_ptr as *const u8, total_bytes, true) {
            return e;
        }
    }

    let pid = scheduler::current_pid();
    let mut temp_events = [crate::drivers::device_manager::HardwareEvent::empty(); 64];
    let slice_len = max_events.min(64);

    match crate::drivers::device_manager::DRIVER_SERVICES.lock().poll_events(device_id, pid, expected_gen, &mut temp_events[..slice_len]) {
        Ok(polled_count) => {
            unsafe {
                let dest_slice = core::slice::from_raw_parts_mut(out_ptr, polled_count);
                dest_slice.copy_from_slice(&temp_events[..polled_count]);
            }
            polled_count as isize
        }
        Err(err) => err,
    }
}

/// `sys_driver_send_input(kind, code, x, y)` — Syscall 56
/// Envia evento de entrada interpretado e normalizado de volta ao subsistema de console/desktop do kernel.
fn sys_driver_send_input(kind: u16, code: u16, x: i32, y: i32) -> isize {
    let pid = scheduler::current_pid();
    match crate::drivers::device_manager::DRIVER_SERVICES.lock().dispatch_normalized_input(pid, 0, kind, code, x, y) {
        Ok(()) => 0,
        Err(err) => err,
    }
}

/// `sys_driver_unregister(device_id)` — Syscall 57
/// Revoga a autorização do driver e restaura o processamento nativo em Ring 0 imediatamente.
fn sys_driver_unregister(device_id: u32) -> isize {
    let pid = scheduler::current_pid();
    match crate::drivers::device_manager::DRIVER_SERVICES.lock().unregister(device_id, pid) {
        Ok(()) => 0,
        Err(err) => err,
    }
}

/// `sys_driver_restart(device_id)` — Syscall 58
/// Reinicia o serviço de driver, emitindo um novo generation token e limpando a fila.
fn sys_driver_restart(device_id: u32) -> isize {
    let pid = scheduler::current_pid();
    match crate::drivers::device_manager::DRIVER_SERVICES.lock().restart(device_id, pid) {
        Ok(gen) => gen as isize,
        Err(err) => err,
    }
}

/// `sys_driver_telemetry(device_id, out_ptr)` — Syscall 59
/// Retorna métricas de telemetria e rastreamento de origem de eventos (Ring 3 vs Ring 0 Fallback).
fn sys_driver_telemetry(
    device_id: u32,
    out_ptr: *mut crate::drivers::device_manager::DriverTelemetryStats,
) -> isize {
    if out_ptr.is_null() {
        return EINVAL;
    }
    if is_current_task_user() {
        let size = core::mem::size_of::<crate::drivers::device_manager::DriverTelemetryStats>();
        if let Err(e) = validate_user_buffer(out_ptr as *const u8, size, true) {
            return e;
        }
    }
    let stats = crate::drivers::device_manager::get_telemetry(device_id);
    unsafe {
        core::ptr::write(out_ptr, stats);
    }
    0
}

// ── Kernel DMA Manager (KDM) Syscalls (60..=68) ──────────────────────────────

/// `sys_dma_pool_create(device_id, pages)` — Syscall 60
/// Cria um pool de DMA restrito a 32 bits (< 4 GiB) com cota estrita por processo.
/// Exige a capacidade `DRIVER_CAP_DMA`.
fn sys_dma_pool_create(device_id: u32, pages: usize) -> isize {
    if !crate::scheduler::current_has_cap(crate::drivers::device_manager::DRIVER_CAP_DMA) {
        return EPERM;
    }
    let pid = scheduler::current_pid();
    match crate::dma::DMA_POOL_MANAGER.lock().create_pool(pid as u64, device_id, pages) {
        Ok(pool_id) => pool_id as isize,
        Err(err) => err.to_errno(),
    }
}

/// `sys_dma_pool_destroy(pool_id)` — Syscall 61
/// Destrói o pool de DMA. Se houver vazamento de buffers, retém páginas em quarentena permanente.
/// Exige a capacidade `DRIVER_CAP_DMA`.
fn sys_dma_pool_destroy(pool_id: u32) -> isize {
    if !crate::scheduler::current_has_cap(crate::drivers::device_manager::DRIVER_CAP_DMA) {
        return EPERM;
    }
    let pid = scheduler::current_pid();
    let mut qreg = crate::dma::QUARANTINE_REGISTRY.lock();
    match crate::dma::DMA_POOL_MANAGER.lock().destroy_pool(pool_id, pid as u64, &mut qreg) {
        Ok(()) => {
            crate::dma::DMA_BUFFER_REGISTRY.lock().cleanup_pool_buffers(pool_id, pid as u64);
            0
        }
        Err(err) => err.to_errno(),
    }
}

/// `sys_dma_buffer_alloc(pool_id, pages, direction)` — Syscall 62
/// Aloca um buffer DMA dentro do pool especificado e retorna um handle opaco de 64 bits.
/// Exige a capacidade `DRIVER_CAP_DMA`.
fn sys_dma_buffer_alloc(pool_id: u32, pages: usize, direction: u32) -> isize {
    if !crate::scheduler::current_has_cap(crate::drivers::device_manager::DRIVER_CAP_DMA) {
        return EPERM;
    }
    let dir = match direction {
        0 => crate::dma::DmaDirection::Bidirectional,
        1 => crate::dma::DmaDirection::DeviceReadsMemory,
        2 => crate::dma::DmaDirection::DeviceWritesMemory,
        _ => return EINVAL,
    };
    let pid = scheduler::current_pid();
    let mut pool_mgr = crate::dma::DMA_POOL_MANAGER.lock();
    match crate::dma::DMA_BUFFER_REGISTRY.lock().alloc_buffer(&mut pool_mgr, pid as u64, pool_id, pages, dir) {
        Ok(handle) => handle as isize,
        Err(err) => err.to_errno(),
    }
}

/// `sys_dma_buffer_release(handle)` — Syscall 63
/// Libera voluntariamente um buffer DMA, devolvendo as páginas ao pool.
/// Exige a capacidade `DRIVER_CAP_DMA`.
fn sys_dma_buffer_release(handle: u64) -> isize {
    if !crate::scheduler::current_has_cap(crate::drivers::device_manager::DRIVER_CAP_DMA) {
        return EPERM;
    }
    let pid = scheduler::current_pid();
    let mut pool_mgr = crate::dma::DMA_POOL_MANAGER.lock();
    match crate::dma::DMA_BUFFER_REGISTRY.lock().release_buffer(&mut pool_mgr, handle, pid as u64) {
        Ok(()) => 0,
        Err(err) => err.to_errno(),
    }
}

/// `sys_dma_buffer_map(handle, user_vaddr_hint)` — Syscall 64
/// Mapeia as páginas físicas do buffer DMA no espaço de endereçamento do processo chamador (Ring 3).
/// Exige a capacidade `DRIVER_CAP_DMA`.
fn sys_dma_buffer_map(handle: u64, user_vaddr_hint: u64) -> isize {
    if !crate::scheduler::current_has_cap(crate::drivers::device_manager::DRIVER_CAP_DMA) {
        return EPERM;
    }
    let pid = scheduler::current_pid();
    let mut reg = crate::dma::DMA_BUFFER_REGISTRY.lock();
    let entry = match reg.get_entry_mut(handle, pid as u64) {
        Ok(e) => e,
        Err(err) => return err.to_errno(),
    };

    if entry.buffer.state != crate::dma::DmaBufferState::Allocated && entry.buffer.state != crate::dma::DmaBufferState::Mapped {
        return EINVAL;
    }

    let (slot_id, _) = crate::dma::DmaToken::decode_handle(handle);
    let vaddr = if user_vaddr_hint != 0 {
        if user_vaddr_hint < crate::scheduler::USER_DMA_BASE
            || user_vaddr_hint.checked_add((entry.page_count as u64) * 4096).unwrap_or(u64::MAX) > crate::scheduler::USER_DMA_MAX
            || (user_vaddr_hint & 0xFFF) != 0
        {
            return EINVAL;
        }
        user_vaddr_hint
    } else {
        crate::scheduler::USER_DMA_BASE + ((slot_id as u64) * 0x0010_0000)
    };

    let sched = scheduler::get();
    if let Some(Some(ref task)) = sched.tasks.get(pid) {
        if task.ring == scheduler::Ring::User {
            let pml4 = crate::memory::paging::phys_to_virt(task.pml4_phys) as *mut crate::memory::paging::PageTable;
            for i in 0..entry.page_count {
                let p = entry.buffer.phys_addr + (i as u64 * 4096);
                let v = vaddr + (i as u64 * 4096);
                unsafe {
                    crate::memory::paging::map_page(pml4, v, p, crate::memory::paging::USER_RW);
                }
            }
        }
    }

    entry.user_vaddr = vaddr;
    entry.buffer.user_vaddr = vaddr;
    if entry.buffer.state == crate::dma::DmaBufferState::Allocated {
        let _ = entry.buffer.state.transition_to(crate::dma::DmaBufferState::Mapped);
    }
    vaddr as isize
}

/// `sys_dma_buffer_unmap(handle)` — Syscall 65
/// Remove os mapeamentos virtuais do buffer DMA no processo chamador.
/// Exige a capacidade `DRIVER_CAP_DMA`.
fn sys_dma_buffer_unmap(handle: u64) -> isize {
    if !crate::scheduler::current_has_cap(crate::drivers::device_manager::DRIVER_CAP_DMA) {
        return EPERM;
    }
    let pid = scheduler::current_pid();
    let mut reg = crate::dma::DMA_BUFFER_REGISTRY.lock();
    let entry = match reg.get_entry_mut(handle, pid as u64) {
        Ok(e) => e,
        Err(err) => return err.to_errno(),
    };

    if entry.user_vaddr == 0 {
        return 0;
    }

    let sched = scheduler::get();
    if let Some(Some(ref task)) = sched.tasks.get(pid) {
        if task.ring == scheduler::Ring::User {
            let pml4 = crate::memory::paging::phys_to_virt(task.pml4_phys) as *mut crate::memory::paging::PageTable;
            for i in 0..entry.page_count {
                let v = entry.user_vaddr + (i as u64 * 4096);
                unsafe {
                    crate::memory::paging::unmap_page(pml4, v);
                }
            }
        }
    }

    entry.user_vaddr = 0;
    entry.buffer.user_vaddr = 0;
    if entry.buffer.state == crate::dma::DmaBufferState::Mapped {
        let _ = entry.buffer.state.transition_to(crate::dma::DmaBufferState::Allocated);
    }
    0
}

/// `sys_dma_transfer_prepare(handle, user_buf_ptr, offset, len)` — Syscall 66
/// Prepara uma transferência DMA via Bounce Buffers (Backend B) com validação de limites e anti-TOCTOU.
/// Exige a capacidade `DRIVER_CAP_DMA`.
fn sys_dma_transfer_prepare(
    handle: u64,
    user_buf_ptr: *const u8,
    offset: usize,
    len: usize,
) -> isize {
    if !crate::scheduler::current_has_cap(crate::drivers::device_manager::DRIVER_CAP_DMA) {
        return EPERM;
    }
    let pid = scheduler::current_pid();
    let mut reg = crate::dma::DMA_BUFFER_REGISTRY.lock();
    let entry = match reg.get_entry_mut(handle, pid as u64) {
        Ok(e) => e,
        Err(err) => return err.to_errno(),
    };

    let desc = crate::dma::DmaDescriptor::new(offset, len);
    if let Err(err) = desc.validate_bounds(entry.buffer.capacity) {
        return err.to_errno();
    }

    match entry.buffer.direction {
        crate::dma::DmaDirection::DeviceReadsMemory | crate::dma::DmaDirection::Bidirectional => {
            if is_current_task_user() {
                if let Err(e) = validate_user_buffer(user_buf_ptr, len, false) {
                    return e;
                }
            }
            match crate::dma::BounceBufferMediator::prepare_tx(&mut entry.buffer, user_buf_ptr, &desc) {
                Ok(hw_paddr) => hw_paddr as isize,
                Err(err) => err.to_errno(),
            }
        }
        crate::dma::DmaDirection::DeviceWritesMemory => {
            match crate::dma::BounceBufferMediator::prepare_rx(&mut entry.buffer, &desc) {
                Ok(hw_paddr) => hw_paddr as isize,
                Err(err) => err.to_errno(),
            }
        }
    }
}

/// `sys_dma_transfer_complete(handle, user_buf_ptr, offset, len)` — Syscall 67
/// Conclui a transferência DMA, sincronizando os dados recebidos para o espaço do usuário (Ring 3).
/// Exige a capacidade `DRIVER_CAP_DMA`.
fn sys_dma_transfer_complete(
    handle: u64,
    user_buf_ptr: *mut u8,
    offset: usize,
    len: usize,
) -> isize {
    if !crate::scheduler::current_has_cap(crate::drivers::device_manager::DRIVER_CAP_DMA) {
        return EPERM;
    }
    let pid = scheduler::current_pid();
    let mut reg = crate::dma::DMA_BUFFER_REGISTRY.lock();
    let entry = match reg.get_entry_mut(handle, pid as u64) {
        Ok(e) => e,
        Err(err) => return err.to_errno(),
    };

    let desc = crate::dma::DmaDescriptor::new(offset, len);
    if let Err(err) = desc.validate_bounds(entry.buffer.capacity) {
        return err.to_errno();
    }

    match entry.buffer.direction {
        crate::dma::DmaDirection::DeviceWritesMemory | crate::dma::DmaDirection::Bidirectional => {
            if is_current_task_user() {
                if let Err(e) = validate_user_buffer(user_buf_ptr as *const u8, len, true) {
                    return e;
                }
            }
            match crate::dma::BounceBufferMediator::complete_rx(&mut entry.buffer, user_buf_ptr, &desc) {
                Ok(bytes) => bytes as isize,
                Err(err) => err.to_errno(),
            }
        }
        crate::dma::DmaDirection::DeviceReadsMemory => {
            if let Err(err) = entry.buffer.complete_transfer() {
                return err.to_errno();
            }
            if let Err(err) = entry.buffer.state.transition_to(crate::dma::DmaBufferState::Mapped) {
                return err.to_errno();
            }
            len as isize
        }
    }
}

/// `sys_dma_device_reset_status(handle, reset_confirmed)` — Syscall 68
/// Verifica confirmação de reset de hardware. Se não confirmado, dispara quarentena permanente.
/// Exige a capacidade `DRIVER_CAP_DMA`.
fn sys_dma_device_reset_status(handle: u64, reset_confirmed: u32) -> isize {
    if !crate::scheduler::current_has_cap(crate::drivers::device_manager::DRIVER_CAP_DMA) {
        return EPERM;
    }
    let pid = scheduler::current_pid();
    let mut reg = crate::dma::DMA_BUFFER_REGISTRY.lock();
    let entry = match reg.get_entry_mut(handle, pid as u64) {
        Ok(e) => e,
        Err(err) => return err.to_errno(),
    };

    if reset_confirmed != 0 {
        if let Err(err) = entry.buffer.revoke_and_release() {
            return err.to_errno();
        }
        let pool_id = entry.pool_id;
        let offset = entry.page_offset;
        let count = entry.page_count;
        entry.is_active = false;
        entry.buffer.generation = entry.buffer.generation.wrapping_add(1).max(1);

        let _ = crate::dma::DMA_POOL_MANAGER.lock().free_to_pool(pool_id, pid as u64, offset, count);
        0
    } else {
        let mut qreg = crate::dma::QUARANTINE_REGISTRY.lock();
        if let Err(err) = entry.buffer.revoke_and_quarantine(&mut qreg, "Unconfirmed hardware reset status") {
            return err.to_errno();
        }
        EBUSY
    }
}

/// `sys_getrandom(buf, len, flags)` — Syscall 69
/// Preenche um buffer de usuário com bytes pseudoaleatórios criptograficamente seguros (CSPRNG).
fn sys_getrandom(buf: *mut u8, len: usize, flags: u32) -> isize {
    if buf.is_null() || len == 0 {
        return EINVAL;
    }
    if len > 65536 {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(buf as *const u8, len, true) {
            return e;
        }
    }
    let slice = unsafe { core::slice::from_raw_parts_mut(buf, len) };
    match crate::crypto::entropy::fill_random_bytes(slice, flags) {
        Ok(n) => n as isize,
        Err(errno) => errno,
    }
}

/// `sys_clock_gettime(clock_id, out_ts)` — Syscall 70
/// Retorna o tempo decorrido desde o Epoch UNIX (1970-01-01 00:00:00 UTC) obtido via RTC CMOS
/// ou tempo monotônico contínuo desde o boot.
fn sys_clock_gettime(clock_id: u32, out_ts: *mut Timespec) -> isize {
    if out_ts.is_null() {
        return EINVAL;
    }
    let (sec, nsec) = match clock_id {
        crate::drivers::rtc::CLOCK_REALTIME => crate::drivers::rtc::current_unix_time(),
        crate::drivers::rtc::CLOCK_MONOTONIC => crate::drivers::rtc::monotonic_time(),
        _ => return EINVAL,
    };
    let ts = Timespec {
        tv_sec: sec,
        tv_nsec: nsec,
    };
    let ts_bytes = unsafe {
        core::slice::from_raw_parts(&ts as *const Timespec as *const u8, core::mem::size_of::<Timespec>())
    };
    if let Err(e) = copy_to_user(out_ts as *mut u8, ts_bytes, core::mem::size_of::<Timespec>()) {
        return e;
    }
    0
}

/// Retorna o identificador do buffer (handle >= 0), ou código de erro negativo.
fn sys_jda_shm_alloc(is_read_only: bool) -> isize {
    let pid = scheduler::current_pid();
    let sched = scheduler::get();
    if let Some(Some(task)) = sched.tasks.get_mut(pid) {
        if let Err(e) = task.resources.check_and_alloc_jda(&task.limits) {
            return e;
        }
    }
    let mut pool = crate::jda::shmem::SHARED_BUFFER_POOL.lock();
    match pool.allocate(pid, is_read_only) {
        Ok(handle) => handle as isize,
        Err(_) => {
            if let Some(Some(task)) = scheduler::get().tasks.get_mut(pid) {
                task.resources.release_jda();
            }
            ENOMEM
        }
    }
}

/// `sys_jda_shm_release(handle)` — Libera a referência do buffer físico compartilhado no JDA.
fn sys_jda_shm_release(handle: usize) -> isize {
    let pid = scheduler::current_pid();
    let mut pool = crate::jda::shmem::SHARED_BUFFER_POOL.lock();
    match pool.release(pid, handle) {
        Ok(()) => {
            if let Some(Some(task)) = scheduler::get().tasks.get_mut(pid) {
                task.resources.release_jda();
            }
            0
        }
        Err(_) => EPERM,
    }
}

/// `sys_jda_submit(job_type, handle, len)` — Submete um job de processamento de fluxo de dados (JDA).
/// Processa o buffer físico Zero-Copy identificado por `handle` sem duplicar memória.
/// Retorna o resultado numérico do processamento (ex: checksum ou soma acumulada) ou erro negativo.
fn sys_jda_submit(job_type: usize, handle: usize, len: usize) -> isize {
    let pid = scheduler::current_pid();
    let pool = crate::jda::shmem::SHARED_BUFFER_POOL.lock();
    let phys = match pool.get_phys_addr(pid, handle) {
        Some(p) => p,
        None => return EPERM,
    };
    let data_len = len.min(4096);
    let virt = crate::memory::paging::phys_to_virt(phys) as *mut u8;

    let res = match job_type {
        // Job 1: Checksum Fletcher32
        1 => {
            let slice = unsafe { core::slice::from_raw_parts(virt as *const u8, data_len) };
            let mut c0 = 0u32;
            let mut c1 = 0u32;
            for &b in slice {
                c0 = (c0 + b as u32) % 255;
                c1 = (c1 + c0) % 255;
            }
            ((c1 << 8) | c0) as isize
        }
        // Job 2: Acumulador de bytes (Soma)
        2 => {
            let slice = unsafe { core::slice::from_raw_parts(virt as *const u8, data_len) };
            let mut sum: u32 = 0;
            for &b in slice {
                sum = sum.wrapping_add(b as u32);
            }
            sum as isize
        }
        // Job 3: Transformação XOR in-place com chave 0x5A
        3 => {
            let slice = unsafe { core::slice::from_raw_parts_mut(virt, data_len) };
            for b in slice.iter_mut() {
                *b ^= 0x5A;
            }
            data_len as isize
        }
        _ => return ENOSYS,
    };

    crate::jda::telemetry::record_data_transfer(data_len, true);
    crate::jda::telemetry::record_operation_completed(100);

    res
}

/// `sys_jda_shm_share(handle, target_pid, make_owner_ro)` — Compartilha um buffer físico com outro processo.
/// Mapeia a página no PML4 de `target_pid` com privilégio USER_RO. Se `make_owner_ro` for true,
/// rebaixa também a página do proprietário para somente-leitura (USER_RO) para garantir imutabilidade.
/// Retorna o endereço virtual no processo alvo (>= 0), ou código de erro negativo.
fn sys_jda_shm_share(handle: usize, target_pid: usize, make_owner_ro: bool) -> isize {
    let pid = scheduler::current_pid();
    let mut pool = crate::jda::shmem::SHARED_BUFFER_POOL.lock();
    match pool.share(pid, handle, target_pid, make_owner_ro) {
        Ok(vaddr) => vaddr as isize,
        Err(_) => EPERM,
    }
}

/// `sys_jda_shm_get_vaddr(handle)` — Obtém o endereço virtual do buffer mapeado no PML4 do processo.
/// Permite acesso direto de leitura/escrita com zero-copy a partir do espaço de usuário Ring 3.
fn sys_jda_shm_get_vaddr(handle: usize) -> isize {
    let pid = scheduler::current_pid();
    let pool = crate::jda::shmem::SHARED_BUFFER_POOL.lock();
    match pool.get_user_vaddr(pid, handle) {
        Some(vaddr) => vaddr as isize,
        None => EPERM,
    }
}

/// `sys_jda_ring_submit(sqe_ptr, count)` — Submete um lote de operações (SQEs) ao anel assíncrono io_uring do JDA.
/// Despacha I/O de disco e computação de forma assíncrona desacoplada da CPU sequencial.
fn sys_jda_ring_submit(sqe_ptr: *const crate::jda::ring::JdaSqe, count: usize) -> isize {
    let pid = scheduler::current_pid();
    if count == 0 || count > crate::jda::ring::JDA_RING_SIZE {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(sqe_ptr as *const u8, count * core::mem::size_of::<crate::jda::ring::JdaSqe>(), false) {
            return e;
        }
    }
    let slice = unsafe { core::slice::from_raw_parts(sqe_ptr, count) };
    let mut ring = crate::jda::ring::JDA_RING.lock();
    let mut submitted = 0;
    for &sqe in slice {
        if ring.submit(sqe).is_ok() {
            submitted += 1;
        } else {
            break;
        }
    }
    // Despacha operações pendentes no anel
    ring.dispatch_pending(pid);
    submitted as isize
}

/// `sys_jda_ring_poll(cqe_ptr, max_count)` — Coleta entradas concluídas (CQEs) do anel assíncrono do JDA.
/// Retorna o número de conclusões lidas com sucesso (>= 0), ou código de erro negativo.
fn sys_jda_ring_poll(cqe_ptr: *mut crate::jda::ring::JdaCqe, max_count: usize) -> isize {
    if max_count == 0 || max_count > crate::jda::ring::JDA_RING_SIZE {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(cqe_ptr as *const u8, max_count * core::mem::size_of::<crate::jda::ring::JdaCqe>(), true) {
            return e;
        }
    }
    let slice = unsafe { core::slice::from_raw_parts_mut(cqe_ptr, max_count) };
    let mut ring = crate::jda::ring::JDA_RING.lock();
    let mut polled = 0;
    for cqe in slice.iter_mut() {
        if let Some(c) = ring.poll_completion() {
            *cqe = c;
            polled += 1;
        } else {
            break;
        }
    }
    polled as isize
}

// ── Aladdin Graphics Syscalls ─────────────────────────────────────────────────

/// `sys_window_create(title_ptr, title_len, width_or_packed, height_opt)` — Cria uma janela no Aladdin Desktop.
/// Suporta tanto passagem direta de 4 argumentos `(title, len, width, height)` quanto
/// o empacotamento legado `packed_dim: (width << 16) | (height & 0xFFFF)`.
/// Retorna o ID da janela (>= 0) em caso de sucesso, ou código de erro negativo.
fn sys_window_create(title_ptr: *const u8, title_len: usize, width_or_packed: usize, height_opt: usize) -> isize {
    let pid = scheduler::current_pid();
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(title_ptr, title_len, false) {
            crate::serial_write(b"[sys_window_create] Falha validate_user_buffer\n");
            return e;
        }
    }
    if title_ptr.is_null() || title_len == 0 || title_len > 48 {
        crate::serial_write(b"[sys_window_create] Titulo invalido ou > 48 bytes\n");
        return EINVAL;
    }
    let title_slice = unsafe { core::slice::from_raw_parts(title_ptr, title_len) };
    let title_str = match core::str::from_utf8(title_slice) {
        Ok(s) => s,
        Err(_) => {
            crate::serial_write(b"[sys_window_create] Titulo nao UTF-8\n");
            return EINVAL;
        }
    };
    let (width, height) = if width_or_packed > 1024 || height_opt == 0 {
        ((width_or_packed >> 16) & 0xFFFF, width_or_packed & 0xFFFF)
    } else {
        (width_or_packed, height_opt)
    };
    if width == 0 || height == 0 || width > 1024 || height > 768 {
        crate::serial_write(b"[sys_window_create] Dimensoes invalidas\n");
        return EINVAL;
    }

    match crate::gui::window_create(pid, title_str, width, height) {
        Ok(id) => {
            crate::serial_write(b"[sys_window_create] Janela criada com sucesso no compositor: win_id=");
            let mut buf = [b'0'; 4];
            buf[0] = b'0' + ((id / 10) % 10) as u8;
            buf[1] = b'0' + (id % 10) as u8;
            buf[2] = b'\n';
            crate::serial_write(&buf[..3]);
            id as isize
        }
        Err(err) => {
            crate::serial_write(b"[sys_window_create] crate::gui::window_create falhou com erro\n");
            err
        }
    }
}

/// `sys_window_update(win_id, buffer_ptr, buffer_len_bytes)` — Apresenta pixels na janela.
fn sys_window_update(win_id: usize, buffer_ptr: *const u32, buffer_len_bytes: usize) -> isize {
    let pid = scheduler::current_pid();
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(buffer_ptr as *const u8, buffer_len_bytes, false) {
            return e;
        }
    }
    if buffer_ptr.is_null() || buffer_len_bytes == 0 || (buffer_len_bytes % 4) != 0 {
        return EINVAL;
    }
    let pixel_count = buffer_len_bytes / 4;
    let pixel_slice = unsafe { core::slice::from_raw_parts(buffer_ptr, pixel_count) };

    match crate::gui::window_update(pid, win_id, pixel_slice) {
        Ok(()) => 0,
        Err(err) => err,
    }
}

/// `sys_window_close(win_id)` — Fecha a janela pertencente ao processo.
fn sys_window_close(win_id: usize) -> isize {
    let pid = scheduler::current_pid();
    match crate::gui::window_close(pid, win_id) {
        Ok(()) => 0,
        Err(err) => err,
    }
}

/// `sys_window_poll_event(win_id, event_ptr, flags)` — Coleta o próximo evento de entrada da janela.
/// Retorna:
///   1 se um evento foi copiado para `event_ptr`
///   0 se não há eventos pendentes (fila vazia, chamada bloqueante ou padrão)
///   -EAGAIN (-11) se não há eventos e foi solicitada operação não bloqueante (flags & 1 != 0) ou canal em inicialização
///   < 0 em caso de erro (-EINVAL, -EFAULT, -EBADF, -EPERM, -ENOSYS)
fn sys_window_poll_event(win_id: usize, event_ptr: *mut crate::gui::ClientWindowEvent, flags: usize) -> isize {
    let pid = scheduler::current_pid();
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(event_ptr as *const u8, core::mem::size_of::<crate::gui::ClientWindowEvent>(), true) {
            return e;
        }
    }
    if event_ptr.is_null() {
        return EINVAL;
    }

    // Se canal ainda não inicializado (win_id == 0), cede ciclos ao compositor e retorna EAGAIN
    if win_id == 0 {
        crate::scheduler::yield_now();
        return EAGAIN;
    }

    loop {
        match crate::gui::window_poll_event(pid, win_id) {
            Ok(Some(ev)) => {
                unsafe {
                    core::ptr::write_unaligned(event_ptr, ev);
                }
                return 1;
            }
            Ok(None) => {
                if (flags & 1) != 0 {
                    return EAGAIN;
                }
                if (flags & 2) == 0 {
                    return 0;
                }
                // Bloqueio atômico contra preempção local e lost-wakeup (POLL_EVENT_BLOCKING)
                let rflags: u64;
                unsafe {
                    core::arch::asm!("pushfq; pop {}; cli", out(reg) rflags, options(nomem));
                }
                crate::scheduler::get().block_task(pid);
                match crate::gui::window_poll_event(pid, win_id) {
                    Ok(Some(ev)) => {
                        crate::scheduler::get().unblock_task(pid);
                        if (rflags & (1 << 9)) != 0 {
                            unsafe { core::arch::asm!("sti", options(nomem, nostack)); }
                        }
                        unsafe {
                            core::ptr::write_unaligned(event_ptr, ev);
                        }
                        return 1;
                    }
                    Ok(None) => {
                        crate::scheduler::yield_now();
                        if (rflags & (1 << 9)) != 0 {
                            unsafe { core::arch::asm!("sti", options(nomem, nostack)); }
                        }
                    }
                    Err(err) => {
                        crate::scheduler::get().unblock_task(pid);
                        if (rflags & (1 << 9)) != 0 {
                            unsafe { core::arch::asm!("sti", options(nomem, nostack)); }
                        }
                        return err;
                    }
                }
            }
            Err(err) => {
                if err != EBADF {
                    return err;
                }
                return EBADF;
            }
        }
    }
}

// ── Graphics Display Server Syscalls (72..79) ────────────────────────────────

fn sys_graphics_register(flags: u32) -> isize {
    let pid = scheduler::current_pid();
    match crate::gui::register_graphics_server(pid, flags) {
        Ok(()) => 0,
        Err(e) => e,
    }
}

fn sys_graphics_get_fb_info(out_info: *mut crate::gui::GraphicsFbInfo) -> isize {
    if out_info.is_null() {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(out_info as *const u8, core::mem::size_of::<crate::gui::GraphicsFbInfo>(), true) {
            return e;
        }
    }
    match crate::gui::get_fb_info() {
        Ok(info) => {
            unsafe {
                core::ptr::write_unaligned(out_info, info);
            }
            0
        }
        Err(e) => e,
    }
}

fn sys_graphics_present(rect_ptr: *const crate::gui::PresentRect, buffer_ptr: *const u32, buffer_len_bytes: usize) -> isize {
    let pid = scheduler::current_pid();
    if rect_ptr.is_null() || buffer_ptr.is_null() || buffer_len_bytes == 0 || (buffer_len_bytes % 4) != 0 {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(rect_ptr as *const u8, core::mem::size_of::<crate::gui::PresentRect>(), false) {
            return e;
        }
        if let Err(e) = validate_user_buffer(buffer_ptr as *const u8, buffer_len_bytes, false) {
            return e;
        }
    }
    let rect = unsafe { core::ptr::read_unaligned(rect_ptr) };
    let pixel_count = buffer_len_bytes / 4;
    let pixel_slice = unsafe { core::slice::from_raw_parts(buffer_ptr, pixel_count) };

    match crate::gui::present_rect(pid, &rect, pixel_slice) {
        Ok(()) => 0,
        Err(e) => e,
    }
}

fn sys_graphics_poll_input(out_event: *mut crate::gui::InputHardwareEvent) -> isize {
    let pid = scheduler::current_pid();
    if out_event.is_null() {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(out_event as *const u8, core::mem::size_of::<crate::gui::InputHardwareEvent>(), true) {
            return e;
        }
    }
    match crate::gui::poll_hardware_input(pid) {
        Ok(Some(ev)) => {
            unsafe {
                core::ptr::write_unaligned(out_event, ev);
            }
            1
        }
        Ok(None) => 0,
        Err(e) => e,
    }
}

fn sys_graphics_unregister() -> isize {
    let pid = scheduler::current_pid();
    match crate::gui::unregister_graphics_server(pid) {
        Ok(()) => 0,
        Err(e) => e,
    }
}

fn sys_graphics_read_client_surface(win_id: usize, dst_buf_ptr: *mut u32, max_bytes: usize) -> isize {
    let pid = scheduler::current_pid();
    if dst_buf_ptr.is_null() || max_bytes == 0 || (max_bytes % 4) != 0 {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(dst_buf_ptr as *const u8, max_bytes, true) {
            return e;
        }
    }
    let pixel_count = max_bytes / 4;
    let dst_slice = unsafe { core::slice::from_raw_parts_mut(dst_buf_ptr, pixel_count) };
    match crate::gui::graphics_read_client_surface(pid, win_id, dst_slice) {
        Ok(bytes) => bytes as isize,
        Err(e) => e,
    }
}

fn sys_graphics_dispatch_client_event(win_id: usize, event_ptr: *const crate::gui::ClientWindowEvent) -> isize {
    let pid = scheduler::current_pid();
    if event_ptr.is_null() {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(event_ptr as *const u8, core::mem::size_of::<crate::gui::ClientWindowEvent>(), false) {
            return e;
        }
    }
    let ev = unsafe { core::ptr::read_unaligned(event_ptr) };
    match crate::gui::graphics_dispatch_client_event(pid, win_id, &ev) {
        Ok(()) => 0,
        Err(e) => e,
    }
}

fn sys_graphics_list_client_windows(out_ptr: *mut crate::gui::ClientWindowInfoUser, max_count: usize) -> isize {
    let pid = scheduler::current_pid();
    if out_ptr.is_null() || max_count == 0 {
        return EINVAL;
    }
    let bytes = max_count * core::mem::size_of::<crate::gui::ClientWindowInfoUser>();
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(out_ptr as *const u8, bytes, true) {
            return e;
        }
    }
    let out_slice = unsafe { core::slice::from_raw_parts_mut(out_ptr, max_count) };
    match crate::gui::graphics_list_client_windows(pid, out_slice) {
        Ok(count) => count as isize,
        Err(e) => e,
    }
}

fn sys_poweroff() -> isize {
    crate::serial_write(b"[SYSCALL] sys_poweroff() invocado por PID ");
    let pid = scheduler::current_pid();
    let mut p_buf = [0u8; 16];
    let mut p_val = pid as u64;
    let mut p_i = 0;
    if p_val == 0 {
        crate::serial_write(b"0");
    } else {
        while p_val > 0 {
            p_buf[p_i] = b'0' + (p_val % 10) as u8;
            p_val /= 10;
            p_i += 1;
        }
        p_buf[..p_i].reverse();
        crate::serial_write(&p_buf[..p_i]);
    }
    crate::serial_write(b"\n");
    crate::net::dns::save_dns_cache_to_vfs();
    crate::net::hot_routes::save_if_dirty();
    crate::benchmark::sys_poweroff_machine();
}

fn sys_graphics_set_power(power_on: u32) -> isize {
    crate::gui::set_display_power(power_on != 0);
    0
}

fn sys_hardware_probe(out_ptr: *mut crate::benchmark::HardwareReportUser) -> isize {
    if out_ptr.is_null() {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(out_ptr as *const u8, core::mem::size_of::<crate::benchmark::HardwareReportUser>(), true) {
            return e;
        }
    }
    let report = crate::benchmark::run_hardware_benchmark_suite();
    let user_rep = crate::benchmark::HardwareReportUser {
        cpu_alu_mops: report.cpu_bench.alu_mops,
        branch_mispredict_cycles: report.cpu_bench.branch_mispredict_penalty_cycles,
        smp_cores: report.cpu_bench.smp_cores_active as u32,
        smp_speedup_x100: report.cpu_bench.smp_speedup_factor_x100 as u32,
        ctx_switch_cycles: report.cpu_bench.ctx_switch_cycles,
        fpu_scalar_mflops: report.fpu_bench.scalar_mflops,
        fpu_sse2_mflops: report.fpu_bench.sse2_mflops,
        fpu_avx2_mflops: report.fpu_bench.avx2_mflops,
        simd_speedup_x100: report.fpu_bench.simd_speedup_x100 as u32,
        gpu_kind: match report.gpu_info.kind {
            crate::benchmark::GpuKind::ZeroGpu => 0,
            crate::benchmark::GpuKind::IntegratedGpu => 1,
            crate::benchmark::GpuKind::DiscreteGpu => 2,
        },
        fb_fill_rate_mibs: report.gpu_info.fb_fill_rate_mibs,
        ipc_roundtrip_ns: report.ecosystem_bench.ipc_roundtrip_ns,
        score_raw_parallelism: report.score_raw_parallelism,
        score_zero_gpu_efficiency: report.score_zero_gpu_efficiency,
        score_ui_responsiveness: report.score_ui_responsiveness,
        zero_idle_cpu_percent: report.ecosystem_bench.zero_idle_cpu_percent as u32,
        rank_tier: if report.score_zero_gpu_efficiency >= 800 { 1 } else if report.score_raw_parallelism >= 800 { 2 } else { 3 },
    };
    unsafe {
        core::ptr::write_unaligned(out_ptr, user_rep);
    }
    0
}

/// `sys_sync()` — Sincroniza cache DNS e todos os sistemas de arquivos montados com a mídia não volátil.
fn sys_sync() -> isize {
    crate::net::dns::save_dns_cache_to_vfs();
    crate::net::hot_routes::save_if_dirty();
    match crate::vfs::sync_all() {
        Ok(()) => 0,
        Err(_) => EIO,
    }
}

/// `sys_res_stat(target_pid, stat_buf_ptr, buf_len)` — Consulta as métricas de recursos de um processo.
/// Se target_pid == 0, consulta a própria tarefa corrente.
fn sys_res_stat(target_pid: usize, stat_buf_ptr: *mut crate::resources::ProcessResourceStat, buf_len: usize) -> isize {
    let stat_size = core::mem::size_of::<crate::resources::ProcessResourceStat>();
    if stat_buf_ptr.is_null() || buf_len < stat_size {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(stat_buf_ptr as *const u8, stat_size, true) {
            return e;
        }
    }

    let pid = if target_pid == 0 {
        scheduler::current_pid()
    } else {
        target_pid
    };

    let sched = scheduler::get();
    if let Some(Some(task)) = sched.tasks.get(pid) {
        let state_val = match task.state {
            scheduler::TaskState::Ready => 1,
            scheduler::TaskState::Running => 2,
            scheduler::TaskState::Blocked => 3,
            scheduler::TaskState::Sleeping(_) => 4,
            scheduler::TaskState::WaitingOn(_) => 5,
            scheduler::TaskState::Zombie => 6,
            scheduler::TaskState::Completed => 7,
        };

        let stat = crate::resources::ProcessResourceStat {
            pid: task.id as u32,
            state: state_val,
            allocated_frames: task.resources.allocated_frames as u32,
            peak_allocated_frames: task.resources.peak_allocated_frames as u32,
            open_fds: task.resources.open_fds as u32,
            open_windows: task.resources.open_windows as u32,
            open_jda_buffers: task.resources.open_jda_buffers as u32,
            open_sockets: task.resources.open_sockets as u32,
            cpu_ticks: task.cpu_ticks,
            ctx_switches: task.ctx_switches,
            limit_violations: task.resources.limit_violations,
            last_violation_code: task.resources.last_violation_code,
            max_frames: task.limits.max_frames as u32,
            max_fds: task.limits.max_fds as u32,
            max_windows: task.limits.max_windows as u32,
            max_sockets: task.limits.max_sockets as u32,
            max_cpu_ticks: task.limits.max_cpu_ticks,
            irq_preemptions: task.irq_preemptions,
            voluntary_yields: task.voluntary_yields,
        };

        unsafe {
            stat_buf_ptr.write_volatile(stat);
        }
        0
    } else {
        -3 // ESRCH (No such process)
    }
}

// ── Syscalls de Rede e Sockets (Camadas 3 e 4) ────────────────────────────────

/// `sys_socket(domain, type, protocol)` — Cria um endpoint de comunicação de rede e associa a um descritor unificado.
fn sys_socket(domain: u32, sock_type: u32, protocol: u32) -> isize {
    let pid = scheduler::current_pid();
    let sock_idx = match crate::net::socket::create_socket(pid, domain, sock_type, protocol) {
        Ok(idx) => idx,
        Err(e) => return e,
    };

    let sched = scheduler::get();
    if let Some(Some(task)) = sched.tasks.get_mut(pid) {
        for fd in 3..scheduler::MAX_TASK_FDS {
            if task.fds[fd].is_none() {
                task.fds[fd] = Some(scheduler::TaskDescriptor::Socket(sock_idx));
                return fd as isize;
            }
        }
        let _ = crate::net::socket::close_socket(pid, sock_idx);
        EMFILE
    } else {
        let _ = crate::net::socket::close_socket(pid, sock_idx);
        EPERM
    }
}

/// `sys_connect(fd, addr_ptr, addrlen)` — Conecta a um IP e porta remotos usando descritor unificado.
fn sys_connect(fd: usize, addr_ptr: *const u8, addrlen: usize) -> isize {
    if fd < 3 || fd >= scheduler::MAX_TASK_FDS {
        return EBADF;
    }
    let pid = scheduler::current_pid();
    let sock_idx = {
        let sched = scheduler::get();
        if let Some(Some(task)) = sched.tasks.get(pid) {
            match task.fds[fd] {
                Some(scheduler::TaskDescriptor::Socket(idx)) => idx,
                _ => return EBADF,
            }
        } else {
            return EPERM;
        }
    };

    let sock_addr_size = core::mem::size_of::<crate::net::socket::SockAddrIn>();
    if addr_ptr.is_null() || addrlen < sock_addr_size {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(addr_ptr, sock_addr_size, false) {
            return e;
        }
    }
    let addr = unsafe { &*(addr_ptr as *const crate::net::socket::SockAddrIn) };
    let remote_port = u16::from_be(addr.sin_port);
    match crate::net::socket::connect_socket(pid, sock_idx, addr.sin_addr, remote_port) {
        Ok(()) => 0,
        Err(e) => e,
    }
}

/// `sys_bind(fd, addr_ptr, addrlen)` — Associa socket a uma porta local.
fn sys_bind(fd: usize, addr_ptr: *const u8, addrlen: usize) -> isize {
    if fd < 3 || fd >= scheduler::MAX_TASK_FDS {
        return EBADF;
    }
    let pid = scheduler::current_pid();
    let sock_idx = {
        let sched = scheduler::get();
        if let Some(Some(task)) = sched.tasks.get(pid) {
            match task.fds[fd] {
                Some(scheduler::TaskDescriptor::Socket(idx)) => idx,
                _ => return EBADF,
            }
        } else {
            return EPERM;
        }
    };

    let sock_addr_size = core::mem::size_of::<crate::net::socket::SockAddrIn>();
    if addr_ptr.is_null() || addrlen < sock_addr_size {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(addr_ptr, sock_addr_size, false) {
            return e;
        }
    }
    let addr = unsafe { &*(addr_ptr as *const crate::net::socket::SockAddrIn) };
    let local_port = u16::from_be(addr.sin_port);
    match crate::net::socket::bind_socket(pid, sock_idx, local_port) {
        Ok(()) => 0,
        Err(e) => e,
    }
}

/// `sys_listen(sockfd, backlog)` — Habilita escuta de conexões passivas (TCP).
fn sys_listen(fd: usize, backlog: usize) -> isize {
    if fd < 3 || fd >= scheduler::MAX_TASK_FDS {
        return EBADF;
    }
    let pid = scheduler::current_pid();
    let sock_idx = {
        let sched = scheduler::get();
        if let Some(Some(task)) = sched.tasks.get(pid) {
            match task.fds[fd] {
                Some(scheduler::TaskDescriptor::Socket(idx)) => idx,
                _ => return EBADF,
            }
        } else {
            return EPERM;
        }
    };

    match crate::net::socket::listen_socket(pid, sock_idx, backlog) {
        Ok(()) => 0,
        Err(e) => e,
    }
}

/// `sys_accept(sockfd, addr_ptr, addrlen)` — Aceita conexão de entrada TCP estabelecida.
fn sys_accept(fd: usize, addr_ptr: *mut u8, addrlen: usize) -> isize {
    if fd < 3 || fd >= scheduler::MAX_TASK_FDS {
        return EBADF;
    }
    let pid = scheduler::current_pid();
    let listening_sock_idx = {
        let sched = scheduler::get();
        if let Some(Some(task)) = sched.tasks.get(pid) {
            match task.fds[fd] {
                Some(scheduler::TaskDescriptor::Socket(idx)) => idx,
                _ => return EBADF,
            }
        } else {
            return EPERM;
        }
    };

    let sock_addr_size = core::mem::size_of::<crate::net::socket::SockAddrIn>();
    if !addr_ptr.is_null() {
        if addrlen < sock_addr_size {
            return EINVAL;
        }
        if is_current_task_user() {
            if let Err(e) = validate_user_buffer(addr_ptr as *const u8, sock_addr_size, true) {
                return e;
            }
        }
    }

    let sched = scheduler::get();
    let task = match sched.tasks.get_mut(pid).and_then(|t| t.as_mut()) {
        Some(t) => t,
        None => return EPERM,
    };

    // Encontra um FD livre para o socket filho aceito
    let mut free_fd = None;
    for cand in 3..scheduler::MAX_TASK_FDS {
        if task.fds[cand].is_none() {
            free_fd = Some(cand);
            break;
        }
    }
    let new_fd = match free_fd {
        Some(f) => f,
        None => return EMFILE,
    };

    if let Err(e) = task.resources.check_and_open_socket(&task.limits) {
        return e;
    }

    let child_sock_idx = match crate::net::socket::accept_socket(pid, listening_sock_idx) {
        Ok(idx) => idx,
        Err(e) => {
            task.resources.close_socket();
            return e;
        }
    };

    // Preenche informações do cliente conectado se o ponteiro foi fornecido
    if !addr_ptr.is_null() && addrlen >= sock_addr_size {
        if let Some((remote_ip, remote_port)) = crate::net::socket::get_socket_peer(child_sock_idx) {
            let peer_addr = addr_ptr as *mut crate::net::socket::SockAddrIn;
            unsafe {
                (*peer_addr).sin_family = crate::net::socket::AF_INET as u16;
                (*peer_addr).sin_port = remote_port.to_be();
                (*peer_addr).sin_addr = remote_ip;
                (*peer_addr).sin_zero = [0u8; 8];
            }
        }
    }

    task.fds[new_fd] = Some(scheduler::TaskDescriptor::Socket(child_sock_idx));
    new_fd as isize
}

/// `sys_send(fd, buf_ptr, len, flags)` — Envia dados pelo socket usando descritor unificado.
fn sys_send(fd: usize, buf_ptr: *const u8, len: usize, _flags: usize) -> isize {
    if fd < 3 || fd >= scheduler::MAX_TASK_FDS {
        return EBADF;
    }
    let pid = scheduler::current_pid();
    let sock_idx = {
        let sched = scheduler::get();
        if let Some(Some(task)) = sched.tasks.get(pid) {
            match task.fds[fd] {
                Some(scheduler::TaskDescriptor::Socket(idx)) => idx,
                _ => return EBADF,
            }
        } else {
            return EPERM;
        }
    };

    if buf_ptr.is_null() || len == 0 {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(buf_ptr, len, false) {
            return e;
        }
    }
    let data = unsafe { core::slice::from_raw_parts(buf_ptr, len) };
    match crate::net::socket::send_socket(pid, sock_idx, data) {
        Ok(sent) => sent as isize,
        Err(e) => e,
    }
}

/// `sys_recv(fd, buf_ptr, len, flags)` — Recebe dados do socket usando descritor unificado.
fn sys_recv(fd: usize, buf_ptr: *mut u8, len: usize, _flags: usize) -> isize {
    if fd < 3 || fd >= scheduler::MAX_TASK_FDS {
        return EBADF;
    }
    let pid = scheduler::current_pid();
    let sock_idx = {
        let sched = scheduler::get();
        if let Some(Some(task)) = sched.tasks.get(pid) {
            match task.fds[fd] {
                Some(scheduler::TaskDescriptor::Socket(idx)) => idx,
                _ => return EBADF,
            }
        } else {
            return EPERM;
        }
    };

    if buf_ptr.is_null() || len == 0 {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(buf_ptr as *const u8, len, true) {
            return e;
        }
    }
    let dest = unsafe { core::slice::from_raw_parts_mut(buf_ptr, len) };
    match crate::net::socket::recv_socket(pid, sock_idx, dest) {
        Ok(read_bytes) => read_bytes as isize,
        Err(e) => e,
    }
}

/// `sys_jinnwall_ctrl(cmd, arg0, arg1)` — Controle e telemetria do firewall JinnWall SPI.
/// cmd = 0: Consulta perfil ativo (0 = PublicSecure, 1 = Development)
/// cmd = 1: Define perfil ativo (arg0: 0 = PublicSecure, 1 = Development)
/// cmd = 2: Coleta estatísticas do firewall (arg0: *mut JinnWallStats)
fn sys_jinnwall_ctrl(cmd: usize, arg0: usize, _arg1: usize) -> isize {
    match cmd {
        0 => {
            let prof = unsafe { crate::net::jinnwall::JINNWALL.profile() };
            match prof {
                crate::net::jinnwall::FirewallProfile::PublicSecure => 0,
                crate::net::jinnwall::FirewallProfile::Development => 1,
            }
        }
        1 => {
            let prof = match arg0 {
                0 => crate::net::jinnwall::FirewallProfile::PublicSecure,
                1 => crate::net::jinnwall::FirewallProfile::Development,
                _ => return EINVAL,
            };
            unsafe {
                crate::net::jinnwall::JINNWALL.set_profile(prof);
            }
            0
        }
        2 => {
            let ptr = arg0 as *mut JinnWallStats;
            if ptr.is_null() {
                return EINVAL;
            }
            if is_current_task_user() {
                if let Err(e) = validate_user_buffer(ptr as *const u8, core::mem::size_of::<JinnWallStats>(), true) {
                    return e;
                }
            }
            let (inspected, accepted, dropped, active_conns, profile) = unsafe {
                let jw = &crate::net::jinnwall::JINNWALL;
                let p = match jw.profile() {
                    crate::net::jinnwall::FirewallProfile::PublicSecure => 0u32,
                    crate::net::jinnwall::FirewallProfile::Development => 1u32,
                };
                (jw.inspected(), jw.accepted(), jw.drops(), jw.active_connections() as u32, p)
            };
            let stats = JinnWallStats {
                inspected,
                accepted,
                dropped,
                active_conns,
                profile,
            };
            unsafe {
                core::ptr::write_unaligned(ptr, stats);
            }
            0
        }
        _ => EINVAL,
    }
}

/// `sys_dns_resolve(name_ptr, name_len, out_ip_ptr)` — Resolve nome de domínio para endereço IPv4 (4 bytes) (Syscall 40).
fn sys_dns_resolve(name_ptr: *const u8, name_len: usize, out_ip_ptr: *mut u8) -> isize {
    if name_ptr.is_null() || name_len == 0 || name_len > crate::net::dns::MAX_DOMAIN_LEN {
        return EINVAL;
    }
    if out_ip_ptr.is_null() {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(name_ptr, name_len, false) {
            return e;
        }
        if let Err(e) = validate_user_buffer(out_ip_ptr, 4, true) {
            return e;
        }
    }

    let name_bytes = unsafe { core::slice::from_raw_parts(name_ptr, name_len) };
    let name_str = match core::str::from_utf8(name_bytes) {
        Ok(s) => s,
        Err(_) => return EINVAL,
    };

    match crate::net::dns::resolve(name_str) {
        Ok(ip) => {
            unsafe {
                core::ptr::copy_nonoverlapping(ip.as_ptr(), out_ip_ptr, 4);
            }
            0
        }
        Err(crate::net::dns::DnsResolveError::NxDomain) => -2, // ENOENT (Host nao encontrado / NXDOMAIN)
        Err(crate::net::dns::DnsResolveError::Timeout) => -110, // ETIMEDOUT (Servidor DNS upstream nao respondeu)
        Err(crate::net::dns::DnsResolveError::ArpFailed) => -113, // EHOSTUNREACH (Falha de resolucao ARP L2)
        Err(crate::net::dns::DnsResolveError::InterfaceDown) => -100, // ENETDOWN (Interface de rede inoperante)
        Err(crate::net::dns::DnsResolveError::ServerFailure) => -5, // EIO (Erro reportado pelo servidor DNS / SERVFAIL)
        Err(crate::net::dns::DnsResolveError::InvalidName) => EINVAL, // -22
    }
}

/// `sys_net_resolve(name_ptr, name_len, out_ip_ptr)` — Resolve nome de domínio para endereço IPv4 (Syscall 83 e alias de Syscall 40).
fn sys_net_resolve(name_ptr: *const u8, name_len: usize, out_ip_ptr: *mut u8) -> isize {
    sys_dns_resolve(name_ptr, name_len, out_ip_ptr)
}

/// `sys_net_http_get(url_ptr, url_len, out_path_ptr, out_path_len)` — Baixa conteúdo via HTTP/1.1 diretamente para arquivo no VFS (Syscall 84).
fn sys_net_http_get(url_ptr: *const u8, url_len: usize, out_path_ptr: *const u8, out_path_len: usize) -> isize {
    if url_ptr.is_null() || url_len == 0 || url_len > 512 {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(url_ptr, url_len, false) {
            return e;
        }
        if !out_path_ptr.is_null() && out_path_len > 0 {
            if let Err(e) = validate_user_buffer(out_path_ptr, out_path_len, false) {
                return e;
            }
        }
    }

    let url_bytes = unsafe { core::slice::from_raw_parts(url_ptr, url_len) };
    let url_str = match core::str::from_utf8(url_bytes) {
        Ok(s) => s.trim(),
        Err(_) => return EINVAL,
    };

    let without_proto = if let Some(stripped) = url_str.strip_prefix("http://") {
        stripped
    } else {
        url_str
    };

    let (host_part, path_part) = match without_proto.find('/') {
        Some(idx) => (&without_proto[..idx], &without_proto[idx..]),
        None => (without_proto, "/"),
    };

    let (host, port) = match host_part.find(':') {
        Some(idx) => {
            let h = &host_part[..idx];
            let p_str = &host_part[idx + 1..];
            let mut port_num = 0u16;
            for &b in p_str.as_bytes() {
                if b.is_ascii_digit() {
                    port_num = port_num.saturating_mul(10).saturating_add((b - b'0') as u16);
                } else {
                    break;
                }
            }
            (h, if port_num == 0 { 80 } else { port_num })
        }
        None => (host_part, 80u16),
    };

    if host.is_empty() {
        return EINVAL;
    }

    // 1. Resolução DNS
    let ip = match crate::net::dns::resolve(host) {
        Ok(addr) => addr,
        Err(_) => return -110, // ETIMEDOUT
    };

    let pid = scheduler::current_pid();
    let sock_idx = match crate::net::socket::create_socket(pid, 2, 1, 0) {
        Ok(idx) => idx,
        Err(e) => return e,
    };

    // 2. Conecta ao host remoto
    if let Err(e) = crate::net::socket::connect_socket(pid, sock_idx, ip, port) {
        let _ = crate::net::socket::close_socket(pid, sock_idx);
        return e;
    }

    // 3. Monta e transmite a requisição HTTP GET
    let mut req_buf = [0u8; 1024];
    let req_header = b"GET ";
    let req_mid1 = b" HTTP/1.1\r\nHost: ";
    let req_end = b"\r\nUser-Agent: JinnOS-HttpDownloader/1.1\r\nConnection: close\r\n\r\n";

    let mut req_len = 0usize;
    let parts: [&[u8]; 5] = [req_header, path_part.as_bytes(), req_mid1, host.as_bytes(), req_end];
    for p in &parts {
        if req_len + p.len() <= req_buf.len() {
            req_buf[req_len..req_len + p.len()].copy_from_slice(p);
            req_len += p.len();
        }
    }

    if let Err(e) = crate::net::socket::send_socket(pid, sock_idx, &req_buf[..req_len]) {
        let _ = crate::net::socket::close_socket(pid, sock_idx);
        return e;
    }

    // 4. Recebe resposta HTTP
    let mut rx_buf = [0u8; 4096];
    let mut total_received = 0usize;
    let mut body_start = None;
    let mut accum = alloc::vec::Vec::new();

    let start_ticks = crate::timer::ticks();
    while crate::timer::ticks().saturating_sub(start_ticks) < 1500 {
        crate::net::poll_if_needed();
        match crate::net::socket::recv_socket(pid, sock_idx, &mut rx_buf) {
            Ok(n) if n > 0 => {
                accum.extend_from_slice(&rx_buf[..n]);
                total_received += n;
                if body_start.is_none() {
                    if let Some(pos) = accum.windows(4).position(|w| w == b"\r\n\r\n") {
                        body_start = Some(pos + 4);
                    }
                }
            }
            _ => {}
        }
        if total_received > 0 && body_start.is_some() {
            break;
        }
        crate::net::wait_for_rx_or_tick(10);
    }

    let _ = crate::net::socket::close_socket(pid, sock_idx);

    let body_bytes = match body_start {
        Some(start) if start <= accum.len() => &accum[start..],
        _ => &accum[..],
    };

    // 5. Se fornecido caminho de saída no VFS, grava no arquivo
    if !out_path_ptr.is_null() && out_path_len > 0 {
        let mut path_buf = [0u8; crate::vfs::MAX_PATH_LEN];
        let path_str = match get_user_path(out_path_ptr, out_path_len, &mut path_buf) {
            Ok(s) => s,
            Err(e) => return e,
        };

        let handle = match crate::vfs::open(path_str, crate::vfs::O_CREAT | crate::vfs::O_WRONLY | crate::vfs::O_TRUNC) {
            Ok(h) => h,
            Err(e) => return vfs_error_to_errno(e),
        };

        let written = match crate::vfs::write(path_str, handle, 0, body_bytes) {
            Ok(w) => w,
            Err(e) => {
                let _ = crate::vfs::close(path_str, handle);
                return vfs_error_to_errno(e);
            }
        };

        let _ = crate::vfs::close(path_str, handle);
        let _ = sys_sync();
        return written as isize;
    }

    body_bytes.len() as isize
}

/// `sys_net_set_dns(primary_ptr, secondary_ptr)` — Define servidores DNS primário e secundário (Syscall 86).
fn sys_net_set_dns(primary_ptr: *const u8, secondary_ptr: *const u8) -> isize {
    if primary_ptr.is_null() && secondary_ptr.is_null() {
        return EINVAL;
    }
    if is_current_task_user() {
        if !primary_ptr.is_null() {
            if let Err(e) = validate_user_buffer(primary_ptr, 4, false) {
                return e;
            }
        }
        if !secondary_ptr.is_null() {
            if let Err(e) = validate_user_buffer(secondary_ptr, 4, false) {
                return e;
            }
        }
    }
    let mut p_opt = None;
    let mut s_opt = None;
    unsafe {
        if !primary_ptr.is_null() {
            let mut p = [0u8; 4];
            core::ptr::copy_nonoverlapping(primary_ptr, p.as_mut_ptr(), 4);
            p_opt = Some(p);
        }
        if !secondary_ptr.is_null() {
            let mut s = [0u8; 4];
            core::ptr::copy_nonoverlapping(secondary_ptr, s.as_mut_ptr(), 4);
            s_opt = Some(s);
        }
    }
    crate::net::dns::set_dns_servers(p_opt, s_opt, None);
    0
}

/// `sys_net_get_dns(primary_out, secondary_out)` — Lê servidores DNS primário e secundário atuais (Syscall 87).
fn sys_net_get_dns(primary_out: *mut u8, secondary_out: *mut u8) -> isize {
    if primary_out.is_null() && secondary_out.is_null() {
        return EINVAL;
    }
    if is_current_task_user() {
        if !primary_out.is_null() {
            if let Err(e) = validate_user_buffer(primary_out, 4, true) {
                return e;
            }
        }
        if !secondary_out.is_null() {
            if let Err(e) = validate_user_buffer(secondary_out, 4, true) {
                return e;
            }
        }
    }
    let (p, s, _) = crate::net::dns::get_dns_servers();
    unsafe {
        if !primary_out.is_null() {
            core::ptr::copy_nonoverlapping(p.as_ptr(), primary_out, 4);
        }
        if !secondary_out.is_null() {
            core::ptr::copy_nonoverlapping(s.as_ptr(), secondary_out, 4);
        }
    }
    0
}

/// `sys_net_dns_cache_list(out_ptr, max_entries)` — Copia entradas ativas da Tabela Local DNS para Ring 3 (Syscall 93).
fn sys_net_dns_cache_list(out_ptr: *mut crate::net::dns::DnsEntryUser, max_entries: usize) -> isize {
    if out_ptr.is_null() || max_entries == 0 || max_entries > 256 {
        return EINVAL;
    }
    let byte_len = match max_entries.checked_mul(core::mem::size_of::<crate::net::dns::DnsEntryUser>()) {
        Some(b) if b > 0 => b,
        _ => return EINVAL,
    };
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(out_ptr as *const u8, byte_len, true) {
            return e;
        }
    }
    let cap = max_entries.min(crate::net::dns::DNS_HOSTS_CAPACITY + crate::net::dns::DNS_CACHE_CAPACITY);
    let mut kbuf = alloc::vec![crate::net::dns::DnsEntryUser::default(); cap];
    let copied = crate::net::dns::snapshot_active_entries(&mut kbuf[..cap]);
    unsafe {
        if copied > 0 {
            core::ptr::copy_nonoverlapping(kbuf.as_ptr(), out_ptr, copied);
        }
    }
    copied as isize
}

/// `sys_net_dns_host_add(host_ptr, host_len, ip_ptr, flags)` — Adiciona/atualiza (`flags=0`) ou remove (`flags=1`) host em `/disk/hosts` (Syscall 94).
fn sys_net_dns_host_add(host_ptr: *const u8, host_len: usize, ip_ptr: *const u8, flags: usize) -> isize {
    if host_ptr.is_null() || host_len == 0 || host_len > crate::net::dns::MAX_NAME_LEN {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(host_ptr, host_len, false) {
            return e;
        }
    }
    let host_bytes = unsafe { core::slice::from_raw_parts(host_ptr, host_len) };
    let host_str = match core::str::from_utf8(host_bytes) {
        Ok(s) => s.trim(),
        Err(_) => return EINVAL,
    };
    if !crate::net::dns::is_valid_hostname(host_str) {
        return EINVAL;
    }

    if (flags & 1) != 0 || ip_ptr.is_null() {
        return if crate::net::dns::remove_static_host(host_str) { 0 } else { -2 }; // -ENOENT
    }

    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(ip_ptr, 4, false) {
            return e;
        }
    }
    let mut ip = [0u8; 4];
    unsafe {
        core::ptr::copy_nonoverlapping(ip_ptr, ip.as_mut_ptr(), 4);
    }
    if ip == [0, 0, 0, 0] {
        return EINVAL;
    }
    if crate::net::dns::add_static_host(host_str, ip) {
        0
    } else {
        ENOSPC
    }
}

/// `sys_net_dns_cache_flush()` — Limpa entradas dinâmicas do cache DNS mantendo `/disk/hosts` intacto (Syscall 95).
fn sys_net_dns_cache_flush() -> isize {
    crate::net::dns::flush_dynamic_cache() as isize
}

/// `sys_net_dns_config(set_flag, primary_ptr, secondary_ptr, fallback_ptr)` — Lê (`set=0`) ou define (`set=1`) os 3 servidores DNS (Syscall 96).
fn sys_net_dns_config(set_flag: u32, primary_ptr: *mut u8, secondary_ptr: *mut u8, fallback_ptr: *mut u8) -> isize {
    if primary_ptr.is_null() && secondary_ptr.is_null() && fallback_ptr.is_null() {
        return EINVAL;
    }
    let is_write = set_flag == 0;
    if is_current_task_user() {
        for ptr in [primary_ptr, secondary_ptr, fallback_ptr] {
            if !ptr.is_null() {
                if let Err(e) = validate_user_buffer(ptr as *const u8, 4, is_write) {
                    return e;
                }
            }
        }
    }
    if set_flag != 0 {
        let mut p_opt = None;
        let mut s_opt = None;
        let mut f_opt = None;
        unsafe {
            if !primary_ptr.is_null() {
                let mut ip = [0u8; 4];
                core::ptr::copy_nonoverlapping(primary_ptr as *const u8, ip.as_mut_ptr(), 4);
                p_opt = Some(ip);
            }
            if !secondary_ptr.is_null() {
                let mut ip = [0u8; 4];
                core::ptr::copy_nonoverlapping(secondary_ptr as *const u8, ip.as_mut_ptr(), 4);
                s_opt = Some(ip);
            }
            if !fallback_ptr.is_null() {
                let mut ip = [0u8; 4];
                core::ptr::copy_nonoverlapping(fallback_ptr as *const u8, ip.as_mut_ptr(), 4);
                f_opt = Some(ip);
            }
        }
        crate::net::dns::set_dns_servers(p_opt, s_opt, f_opt);
        0
    } else {
        let (p, s, f) = crate::net::dns::get_dns_servers();
        unsafe {
            if !primary_ptr.is_null() {
                core::ptr::copy_nonoverlapping(p.as_ptr(), primary_ptr, 4);
            }
            if !secondary_ptr.is_null() {
                core::ptr::copy_nonoverlapping(s.as_ptr(), secondary_ptr, 4);
            }
            if !fallback_ptr.is_null() {
                core::ptr::copy_nonoverlapping(f.as_ptr(), fallback_ptr, 4);
            }
        }
        0
    }
}

/// `sys_net_hot_route_list(out_ptr, max_entries)` — Lista as Top-N rotas mais acessadas em Ring 0 (Syscall 97).
fn sys_net_hot_route_list(
    out_ptr: *mut crate::net::hot_routes::HotRouteEntryUser,
    max_entries: usize,
) -> isize {
    if out_ptr.is_null() || max_entries == 0 || max_entries > crate::net::hot_routes::MAX_HOT_ROUTES {
        return EINVAL;
    }
    let byte_len = match max_entries.checked_mul(core::mem::size_of::<crate::net::hot_routes::HotRouteEntryUser>()) {
        Some(b) if b > 0 => b,
        _ => return EINVAL,
    };
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(out_ptr as *const u8, byte_len, true) {
            return e;
        }
    }
    let cap = max_entries.min(crate::net::hot_routes::MAX_HOT_ROUTES);
    let mut kbuf = alloc::vec![crate::net::hot_routes::HotRouteEntryUser::empty(); cap];
    let copied = crate::net::hot_routes::snapshot_top_routes(&mut kbuf[..cap]);
    unsafe {
        if copied > 0 {
            core::ptr::copy_nonoverlapping(kbuf.as_ptr(), out_ptr, copied);
        }
    }
    copied as isize
}

/// `sys_net_hot_route_pin(host_ptr, host_len, ip_ptr_opt)` — Fixa (PIN) um domínio na `HotRouteTable` (Syscall 98).
fn sys_net_hot_route_pin(host_ptr: *const u8, host_len: usize, ip_ptr_opt: *const u8) -> isize {
    if host_ptr.is_null() || host_len == 0 || host_len > crate::net::hot_routes::MAX_HOST_LEN {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(host_ptr, host_len, false) {
            return e;
        }
        if !ip_ptr_opt.is_null() {
            if let Err(e) = validate_user_buffer(ip_ptr_opt, 4, false) {
                return e;
            }
        }
    }
    let host_bytes = unsafe { core::slice::from_raw_parts(host_ptr, host_len) };
    let host_str = match core::str::from_utf8(host_bytes) {
        Ok(s) => s,
        Err(_) => return EINVAL,
    };
    let ip_opt = if ip_ptr_opt.is_null() {
        None
    } else {
        let mut ip = [0u8; 4];
        unsafe { core::ptr::copy_nonoverlapping(ip_ptr_opt, ip.as_mut_ptr(), 4); }
        Some(ip)
    };
    if crate::net::hot_routes::pin_hot_route(host_str, ip_opt) {
        0
    } else {
        EINVAL
    }
}

/// `sys_net_hot_route_flush()` — Limpa rotas dinâmicas preservando entradas `PINNED_SEED` (Syscall 99).
/// Lista tarefas visíveis por `SYS_TASK_LIST` (Syscall 100).
///
/// UID diferente de zero vê somente tarefas do próprio UID; UID zero vê todas.
/// `offset` é aplicado depois do filtro. `capacity` é limitado a 64; zero
/// consulta apenas a contagem e permite `out_ptr == NULL`. `total_out_ptr` é
/// sempre obrigatório. Para chamadores Ring 3, os dois buffers de saída são
/// validados antes de qualquer escrita. Retorna registros escritos ou errno
/// negativo (`-EFAULT`, `-EINVAL`).
fn sys_task_list(
    out_ptr: *mut crate::scheduler::TaskInfoUser,
    capacity: usize,
    offset: usize,
    total_out_ptr: *mut usize,
) -> isize {
    if capacity > crate::scheduler::TASK_LIST_MAX_CAPACITY {
        return EINVAL;
    }
    if total_out_ptr.is_null() {
        return EFAULT;
    }
    if capacity > 0 && out_ptr.is_null() {
        return EFAULT;
    }

    let total_bytes = if capacity > 0 {
        match capacity.checked_mul(core::mem::size_of::<crate::scheduler::TaskInfoUser>()) {
            Some(b) => b,
            None => return EINVAL,
        }
    } else {
        0
    };

    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(
            total_out_ptr as *const u8,
            core::mem::size_of::<usize>(),
            true,
        ) {
            return e;
        }
        if capacity > 0 {
            if let Err(e) = validate_user_buffer(out_ptr as *const u8, total_bytes, true) {
                return e;
            }
        }
    }

    let caller_uid = crate::scheduler::current_uid_gid().0;
    let mut kbuf = alloc::vec![crate::scheduler::TaskInfoUser::zeroed(); capacity];
    let (written, total_filtered) =
        crate::scheduler::snapshot_task_list(caller_uid, offset, &mut kbuf[..capacity]);

    if written > 0 {
        let copy_bytes = match written.checked_mul(core::mem::size_of::<crate::scheduler::TaskInfoUser>()) {
            Some(b) => b,
            None => return EINVAL,
        };
        // SAFETY: `kbuf` é buffer local válido de kernel com `written <= capacity`;
        // `out_ptr` foi validado previamente antes de qualquer escrita.
        let src_bytes = unsafe {
            core::slice::from_raw_parts(kbuf.as_ptr() as *const u8, copy_bytes)
        };
        if let Err(e) = copy_to_user(out_ptr as *mut u8, src_bytes, copy_bytes) {
            return e;
        }
    }

    let total_bytes_val = total_filtered.to_ne_bytes();
    if let Err(e) = copy_to_user(
        total_out_ptr as *mut u8,
        &total_bytes_val,
        core::mem::size_of::<usize>(),
    ) {
        return e;
    }

    written as isize
}

#[inline(never)]
pub fn sys_task_list_for_test(
    out_ptr: *mut crate::scheduler::TaskInfoUser,
    capacity: usize,
    offset: usize,
    total_out_ptr: *mut usize,
) -> isize {
    sys_task_list(out_ptr, capacity, offset, total_out_ptr)
}

fn sys_net_hot_route_flush() -> isize {
    crate::net::hot_routes::flush_dynamic_routes() as isize
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Default)]
pub struct PerCpuCoreStat {
    pub cpu_id: u32,
    pub online: u32,
    pub total_cycles: u64,
    pub hlt_cycles: u64,
    pub task_cycles: u64,
    pub irq_cycles: u64,
    pub idle_transitions: u64,
    pub wakeups: u64,
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Default)]
pub struct SystemStatsUser {
    pub uptime_secs: u64,
    pub task_count: u64,
    pub sched_ticks: u64,
    pub used_ram_mb: u64,
    pub total_ram_mb: u64,
    pub current_tick: u64,
    pub net_ip: [u8; 4],
    pub net_adapter: [u8; 32],
    pub net_state_desc: [u8; 32],
    pub jinnwall_active_conns: u64,
    pub jinnwall_drops: u64,
    pub jinnwall_inspected: u64,
    pub jinnwall_accepted: u64,
    pub jinnwall_profile: u32,
    pub physical_frames_used: u64,
    pub physical_frames_total: u64,
    pub dynamic_pages_allocated: u64,
    pub dynamic_pages_freed: u64,
    pub vfs_open_fds: u64,
    pub vfs_mounted_volumes: u64,
    pub net_tx_packets: u64,
    pub net_rx_packets: u64,
    pub cpu_active_cycles: u64,
    pub cpu_idle_cycles: u64,
    pub syscalls_total: u64,
    pub memory_active_bytes: u64,
    pub memory_idle_bytes: u64,
    pub ring_events_processed: u64,
    pub ring_cmds_flushed: u64,
    pub cpu_count: u64,
    pub per_cpu: [PerCpuCoreStat; 8],
}

/// `sys_get_system_stats(out_ptr)` — Retorna telemetria e estatísticas do kernel para Ring 3 (Syscall 88).
fn sys_get_system_stats(out_ptr: *mut SystemStatsUser) -> isize {
    if out_ptr.is_null() {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(out_ptr as *const u8, core::mem::size_of::<SystemStatsUser>(), true) {
            return e;
        }
    }
    let stats = <crate::gui::JinnSystem as aladdin::contracts::system::SystemHost>::stats(&crate::gui::JinnSystem);
    let mut u = SystemStatsUser::default();
    u.uptime_secs = stats.uptime_secs as u64;
    u.task_count = stats.task_count as u64;
    u.sched_ticks = stats.sched_ticks;
    u.used_ram_mb = stats.used_ram_mb as u64;
    u.total_ram_mb = stats.total_ram_mb as u64;
    u.current_tick = stats.current_tick;
    u.net_ip = stats.net_ip;

    let ad_bytes = stats.net_adapter.as_bytes();
    let ad_len = ad_bytes.len().min(31);
    u.net_adapter[..ad_len].copy_from_slice(&ad_bytes[..ad_len]);

    let st_bytes = stats.net_state_desc.as_bytes();
    let st_len = st_bytes.len().min(31);
    u.net_state_desc[..st_len].copy_from_slice(&st_bytes[..st_len]);

    u.jinnwall_active_conns = stats.jinnwall_active_conns as u64;
    u.jinnwall_drops = stats.jinnwall_drops;
    u.jinnwall_inspected = stats.jinnwall_inspected;
    u.jinnwall_accepted = stats.jinnwall_accepted;
    u.jinnwall_profile = match stats.jinnwall_profile {
        aladdin::contracts::system::JinnWallProfile::PublicSecure => 0,
        aladdin::contracts::system::JinnWallProfile::Development => 1,
    };
    u.physical_frames_used = stats.physical_frames_used as u64;
    u.physical_frames_total = stats.physical_frames_total as u64;
    u.dynamic_pages_allocated = stats.dynamic_pages_allocated as u64;
    u.dynamic_pages_freed = stats.dynamic_pages_freed as u64;
    u.vfs_open_fds = stats.vfs_open_fds as u64;
    u.vfs_mounted_volumes = stats.vfs_mounted_volumes as u64;
    u.net_tx_packets = stats.net_tx_packets;
    u.net_rx_packets = stats.net_rx_packets;

    let (cpu_active, cpu_idle) = crate::scheduler::cpu_cycle_stats();
    u.cpu_active_cycles = cpu_active;
    u.cpu_idle_cycles = cpu_idle;
    u.syscalls_total = SYSCALL_COUNT.load(Ordering::Relaxed);
    let mem_used = crate::memory::used_bytes() as u64;
    let mem_total = crate::memory::total_bytes() as u64;
    u.memory_active_bytes = mem_used;
    u.memory_idle_bytes = mem_total.saturating_sub(mem_used);
    u.ring_events_processed = stats.ring_events_processed;
    u.ring_cmds_flushed = stats.ring_cmds_flushed;

    let n = crate::smp::online_cpus().clamp(1, crate::smp::MAX_CPUS);
    u.cpu_count = n as u64;
    for i in 0..8 {
        let s = crate::smp::snapshot_percpu_core(i);
        u.per_cpu[i] = PerCpuCoreStat {
            cpu_id: s.cpu_id,
            online: if s.online { 1 } else { 0 },
            total_cycles: s.total_cycles,
            hlt_cycles: s.hlt_cycles,
            task_cycles: s.task_cycles,
            irq_cycles: s.irq_cycles,
            idle_transitions: s.idle_transitions,
            wakeups: s.wakeups,
        };
    }

    unsafe {
        core::ptr::copy_nonoverlapping(&u as *const SystemStatsUser, out_ptr, 1);
    }
    0
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Default)]
pub struct PerCpuStatsUser {
    pub cpu_count: u64,
    pub net_irq_count: u64,
    pub net_irq_verified: u64,
    pub cores: [PerCpuCoreStat; 8],
    pub lapic_timer_irqs: u64,
    pub oneshot_arms: u64,
    pub pit_irq0_count: u64,
    pub tickless_active: u64,
}

/// `sys_get_percpu_stats(out_ptr)` — Retorna contadores reais por CPU (total, hlt, task, irq, transições, wakeups) (Syscall 92).
fn sys_get_percpu_stats(out_ptr: *mut PerCpuStatsUser) -> isize {
    if out_ptr.is_null() {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(out_ptr as *const u8, core::mem::size_of::<PerCpuStatsUser>(), true) {
            return e;
        }
    }
    let mut out = PerCpuStatsUser::default();
    let n = crate::smp::online_cpus().clamp(1, crate::smp::MAX_CPUS);
    out.cpu_count = n as u64;
    let (net_irqs, net_verified) = crate::drivers::net::net_irq_stats();
    out.net_irq_count = net_irqs;
    out.net_irq_verified = if net_verified { 1 } else { 0 };
    let (lapic_irqs, oneshot_arms) = crate::interrupts::apic::timer_irq_totals();
    out.lapic_timer_irqs = lapic_irqs;
    out.oneshot_arms = oneshot_arms;
    out.pit_irq0_count = crate::timer::pit_irq0_count();
    out.tickless_active = if crate::timer::is_tickless_active() { 1 } else { 0 };
    for i in 0..8 {
        let s = crate::smp::snapshot_percpu_core(i);
        out.cores[i] = PerCpuCoreStat {
            cpu_id: s.cpu_id,
            online: if s.online { 1 } else { 0 },
            total_cycles: s.total_cycles,
            hlt_cycles: s.hlt_cycles,
            task_cycles: s.task_cycles,
            irq_cycles: s.irq_cycles,
            idle_transitions: s.idle_transitions,
            wakeups: s.wakeups,
        };
    }
    unsafe {
        core::ptr::copy_nonoverlapping(&out as *const PerCpuStatsUser, out_ptr, 1);
    }
    0
}

/// `sys_register_shared_rings` — Registra os anéis de comunicação compartilhada SPSC (Syscall 89).
fn sys_register_shared_rings(rings_vaddr: usize, backbuffer_vaddr: usize) -> isize {
    let pid = scheduler::current_pid();
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(rings_vaddr as *const u8, 4096, true) {
            return e;
        }
    }
    match crate::gui::register_shared_rings(pid, rings_vaddr, backbuffer_vaddr) {
        Ok(()) => 0,
        Err(e) => e,
    }
}

/// `sys_ring_doorbell` — Aciona a campainha dos anéis compartilhados (Doorbell - Syscall 90).
fn sys_ring_doorbell(flags: u32) -> isize {
    let pid = scheduler::current_pid();
    match crate::gui::ring_doorbell(pid, flags) {
        Ok(flushed) => flushed,
        Err(e) => e,
    }
}

// ── Syscalls de Execução Segura de Processos (Syscalls 38 e 39) ───────────────

/// Lê e valida uma string terminada em null (`\0`) a partir do espaço de usuário.
fn parse_user_string(ptr: *const u8, max_len: usize) -> Result<alloc::string::String, isize> {
    if ptr.is_null() {
        return Err(EINVAL);
    }
    let is_user = is_current_task_user();
    let mut bytes = alloc::vec::Vec::new();
    let mut curr = ptr;
    for _ in 0..max_len {
        if is_user {
            validate_user_buffer(curr, 1, false)?;
        }
        let b = unsafe { *curr };
        if b == 0 {
            let s = alloc::string::String::from_utf8(bytes).map_err(|_| EINVAL)?;
            return Ok(s);
        }
        bytes.push(b);
        curr = unsafe { curr.add(1) };
    }
    Err(EINVAL)
}

/// Lê e valida um array de ponteiros para strings terminadas em null a partir do espaço de usuário.
fn parse_user_str_array(
    arr_ptr: *const *const u8,
    max_items: usize,
    max_str_len: usize,
) -> Result<alloc::vec::Vec<alloc::string::String>, isize> {
    if arr_ptr.is_null() {
        return Ok(alloc::vec::Vec::new());
    }
    let is_user = is_current_task_user();
    let mut result = alloc::vec::Vec::new();
    let mut curr_entry = arr_ptr;
    for _ in 0..max_items {
        if is_user {
            validate_user_buffer(curr_entry as *const u8, core::mem::size_of::<*const u8>(), false)?;
        }
        let str_ptr = unsafe { *curr_entry };
        if str_ptr.is_null() {
            return Ok(result);
        }
        let s = parse_user_string(str_ptr, max_str_len)?;
        result.push(s);
        curr_entry = unsafe { curr_entry.add(1) };
    }
    Err(E2BIG)
}

/// `sys_execve_framed` — Substitui a imagem do processo atual com frame de interrupção atualizado (Syscall 38).
fn sys_execve_framed(path_ptr: usize, argv_ptr: usize, envp_ptr: usize, frame: *mut usize) -> isize {
    let pid = scheduler::current_pid();
    let path = match parse_user_string(path_ptr as *const u8, 256) {
        Ok(s) => s,
        Err(e) => return e,
    };
    if path.is_empty() {
        return EINVAL;
    }

    let argv_strings = match parse_user_str_array(argv_ptr as *const *const u8, 32, 256) {
        Ok(v) => v,
        Err(e) => return e,
    };
    let envp_strings = match parse_user_str_array(envp_ptr as *const *const u8, 32, 256) {
        Ok(v) => v,
        Err(e) => return e,
    };

    let mut argv_slices: alloc::vec::Vec<&str> = argv_strings.iter().map(|s| s.as_str()).collect();
    if argv_slices.is_empty() {
        argv_slices.push(&path);
    }
    let envp_slices: alloc::vec::Vec<&str> = envp_strings.iter().map(|s| s.as_str()).collect();

    let res = scheduler::get().replace_task_image_from_vfs(pid, &path, &argv_slices, &envp_slices);
    match res {
        Ok((entry_rip, user_rsp, argc, argv_table, envp_table)) => {
            unsafe {
                // Atualiza o frame de interrupção na pilha de kernel para saltar diretamente no novo executável
                *frame.add(17) = entry_rip as usize; // RIP
                *frame.add(18) = crate::gdt::USER_CODE_SEL as usize; // CS
                *frame.add(19) = 0x202; // RFLAGS
                *frame.add(20) = user_rsp - 8; // RSP % 16 == 8 para entrada de função rustc ABI (_start)
                *frame.add(21) = crate::gdt::USER_DATA_SEL as usize; // SS

                // Registradores iniciais da System V ABI para _start:
                *frame.add(8) = argc; // RDI = argc
                *frame.add(9) = argv_table; // RSI = argv
                *frame.add(12) = envp_table; // RDX = envp
                *frame.add(14) = 0; // RAX = 0

                // Zera os registradores restantes
                *frame.add(13) = 0; // RCX
                *frame.add(11) = 0; // RBX
                *frame.add(10) = 0; // RBP
                *frame.add(7) = 0;  // R8
                *frame.add(6) = 0;  // R9
                *frame.add(5) = 0;  // R10
                *frame.add(4) = 0;  // R11
                *frame.add(3) = 0;  // R12
                *frame.add(2) = 0;  // R13
                *frame.add(1) = 0;  // R14
                *frame.add(0) = 0;  // R15
            }
            0
        }
        Err(e) => e,
    }
}

/// Invocação direta de `sys_execve` sem contexto de frame (retorna ENOSYS pois execve requer frame).
fn sys_execve(_path_ptr: usize, _argv_ptr: usize, _envp_ptr: usize) -> isize {
    ENOSYS
}

/// `sys_spawn_process` — Cria um novo processo filho no VFS (Syscall 39).
fn sys_spawn_process(path_ptr: usize, argv_ptr: usize, envp_ptr: usize) -> isize {
    let path = match parse_user_string(path_ptr as *const u8, 256) {
        Ok(s) => s,
        Err(e) => return e,
    };
    if path.is_empty() {
        return EINVAL;
    }

    let argv_strings = match parse_user_str_array(argv_ptr as *const *const u8, 32, 256) {
        Ok(v) => v,
        Err(e) => return e,
    };
    let envp_strings = match parse_user_str_array(envp_ptr as *const *const u8, 32, 256) {
        Ok(v) => v,
        Err(e) => return e,
    };

    let mut argv_slices: alloc::vec::Vec<&str> = argv_strings.iter().map(|s| s.as_str()).collect();
    if argv_slices.is_empty() {
        argv_slices.push(&path);
    }
    let envp_slices: alloc::vec::Vec<&str> = envp_strings.iter().map(|s| s.as_str()).collect();

    match scheduler::get().spawn_user_task_from_vfs(&path, &argv_slices, &envp_slices) {
        Ok(pid) => {
            ipc::register(pid);
            if path.contains("browser") || path.contains("BROWSER") {
                crate::gui::register_browser_pid(pid);
            }
            pid as isize
        }
        Err(e) => {
            crate::serial_write(b"[sys_spawn_process] spawn_user_task_from_vfs falhou com erro: ");
            let mut buf = [0u8; 16];
            let mut val = e.unsigned_abs() as u64;
            let mut i = 0;
            if val == 0 {
                crate::serial_write(b"0");
            } else {
                if e < 0 { crate::serial_write(b"-"); }
                while val > 0 {
                    buf[i] = b'0' + (val % 10) as u8;
                    val /= 10;
                    i += 1;
                }
                buf[..i].reverse();
                crate::serial_write(&buf[..i]);
            }
            crate::serial_write(b"\n");

            // 1. Tenta variantes de caixa se o arquivo primário não foi encontrado
            let alt_path = if path.contains("BROWSER") {
                alloc::string::String::from("/disk/browser.elf")
            } else if path.contains("browser") {
                alloc::string::String::from("/disk/BROWSER.ELF")
            } else if path.contains("OLA") {
                alloc::string::String::from("/disk/ola.elf")
            } else if path.contains("ola") {
                alloc::string::String::from("/disk/OLA.ELF")
            } else {
                alloc::string::String::new()
            };
            if !alt_path.is_empty() && alt_path != path {
                if let Ok(pid) = scheduler::get().spawn_user_task_from_vfs(&alt_path, &argv_slices, &envp_slices) {
                    crate::serial_write(b"[sys_spawn_process] Sucesso com alt_path!\n");
                    ipc::register(pid);
                    if path.contains("browser") || path.contains("BROWSER") {
                        crate::gui::register_browser_pid(pid);
                    }
                    return pid as isize;
                }
            }

            // 2. Fallback resiliente: se o disco não estiver montado ou o arquivo estiver ausente,
            // carrega o binário correspondente a partir dos módulos Limine em memória (garante execução por ISO)
            let mod_name = if path.contains("jhcs-test") || path.contains("JHCS-TEST") {
                Some("jhcs-test")
            } else if path.contains("jhcs-daemon") || path.contains("jhcs") || path.contains("JHCS") {
                Some("jhcs-daemon")
            } else if path.contains("browser") || path.contains("BROWSER") {
                Some("browser")
            } else if path.contains("aladdin") || path.contains("ALADDIN") {
                Some("aladdin")
            } else if path.contains("ola-mundo") || path.contains("ola") {
                Some("ola-mundo")
            } else if path.contains("contador") {
                Some("contador")
            } else if path.contains("ola-grafico") || path.contains("graf") {
                Some("ola-grafico")
            } else {
                None
            };

            if let Some(m_name) = mod_name {
                crate::serial_write(b"[sys_spawn_process] Tentando modulo Limine: ");
                crate::serial_write(m_name.as_bytes());
                crate::serial_write(b"\n");
                let mod_opt = crate::limine::get_module_by_name(m_name)
                    .or_else(|| if m_name == "browser" { crate::limine::get_module(1) } else { None });
                if let Some(elf_bytes) = mod_opt {
                    crate::serial_write(b"[sys_spawn_process] Modulo Limine encontrado, validando...\n");
                    if crate::elf::validate_elf(elf_bytes).is_ok() {
                        let proc_name = if m_name == "browser" { "browser[U3]" } else { m_name };
                        match scheduler::get().spawn_user_task_from_memory(
                            proc_name,
                            elf_bytes,
                            &argv_slices,
                            &envp_slices,
                        ) {
                            Ok(pid) => {
                                crate::serial_write(b"[sys_spawn_process] Sucesso ao spawnar modulo Limine! PID=\n");
                                ipc::register(pid);
                                if path.contains("browser") || path.contains("BROWSER") {
                                    crate::gui::register_browser_pid(pid);
                                }
                                return pid as isize;
                            }
                            Err(_spawn_err) => {
                                crate::serial_write(b"[sys_spawn_process] spawn_user_task_from_memory falhou com errno: \n");
                            }
                        }
                    } else {
                        crate::serial_write(b"[sys_spawn_process] validate_elf falhou no modulo Limine!\n");
                    }
                } else {
                    crate::serial_write(b"[sys_spawn_process] Modulo Limine NAO encontrado!\n");
                }
            }

            e
        }
    }
}

// ── Syscalls de Armazenamento e Sistema de Arquivos (Syscalls 41..44) ─────────

fn vfs_error_to_errno(err: crate::vfs::VfsError) -> isize {
    match err {
        crate::vfs::VfsError::NotFound => ENOENT,
        crate::vfs::VfsError::PermissionDenied => EACCES,
        crate::vfs::VfsError::NotPermitted => EPERM,
        crate::vfs::VfsError::NotADirectory => ENOTDIR,
        crate::vfs::VfsError::IsADirectory => EISDIR,
        crate::vfs::VfsError::AlreadyExists => EEXIST,
        crate::vfs::VfsError::InvalidPath => EINVAL,
        crate::vfs::VfsError::NoSpace => ENOSPC,
        crate::vfs::VfsError::ReadOnlyFilesystem => EROFS,
        crate::vfs::VfsError::TooManyOpenFiles => EMFILE,
        crate::vfs::VfsError::FileTooLarge => EFBIG,
        crate::vfs::VfsError::BadDescriptor => EBADF,
        crate::vfs::VfsError::NotSupported => ENOSYS,
        crate::vfs::VfsError::IoError => EIO,
        crate::vfs::VfsError::Busy => EBUSY,
    }
}

/// `sys_statvfs` — Obtém métricas de capacidade e utilização do sistema de arquivos (Syscall 41).
fn sys_statvfs(path_ptr: *const u8, path_len: usize, out_stat: *mut FsStatUser) -> isize {
    if path_ptr.is_null() || path_len == 0 || path_len > crate::vfs::MAX_PATH_LEN || out_stat.is_null() {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(path_ptr, path_len, false) {
            return e;
        }
        if let Err(e) = validate_user_buffer(out_stat as *const u8, core::mem::size_of::<FsStatUser>(), true) {
            return e;
        }
    }
    let mut path_buf = [0u8; crate::vfs::MAX_PATH_LEN];
    unsafe {
        core::ptr::copy_nonoverlapping(path_ptr, path_buf.as_mut_ptr(), path_len);
    }
    let raw_str = match core::str::from_utf8(&path_buf[..path_len]) {
        Ok(s) => s,
        Err(_) => return EINVAL,
    };
    let path_str = raw_str.trim_end_matches('\0');
    if path_str.is_empty() || !path_str.starts_with('/') {
        return ENOENT;
    }

    match crate::vfs::statvfs(path_str) {
        Ok(st) => {
            let mut user_stat = FsStatUser {
                total_bytes: st.total_bytes,
                free_bytes: st.free_bytes,
                block_size: st.block_size as u64,
                total_inodes: st.total_inodes,
                free_inodes: st.free_inodes,
                is_read_only: if st.is_read_only { 1 } else { 0 },
                fs_type: [0u8; 16],
            };
            let type_bytes = st.fs_type.as_bytes();
            let copy_len = type_bytes.len().min(15);
            user_stat.fs_type[..copy_len].copy_from_slice(&type_bytes[..copy_len]);
            unsafe {
                core::ptr::write_unaligned(out_stat, user_stat);
            }
            0
        }
        Err(e) => vfs_error_to_errno(e),
    }
}

/// `sys_disk_info` — Obtém metadados de geometria e integridade de disco físico (Syscall 42).
fn sys_disk_info(disk_idx: usize, out_info: *mut DiskInfoUser) -> isize {
    if out_info.is_null() {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(out_info as *const u8, core::mem::size_of::<DiskInfoUser>(), true) {
            return e;
        }
    }
    let mgr = crate::drivers::block::STORAGE_MANAGER.lock();
    match mgr.get_disk(disk_idx) {
        Some(dev) => {
            let mut info = DiskInfoUser {
                disk_id: dev.id as u32,
                kind: match dev.kind {
                    crate::drivers::block::StorageKind::Unknown => 0,
                    crate::drivers::block::StorageKind::AtaDisk => 1,
                    crate::drivers::block::StorageKind::AtapiCdrom => 2,
                    crate::drivers::block::StorageKind::VirtioBlk => 3,
                    crate::drivers::block::StorageKind::RamDisk => 4,
                    crate::drivers::block::StorageKind::Removable => 5,
                },
                total_sectors: dev.total_sectors,
                sector_size: dev.sector_size as u32,
                is_read_only: if dev.is_read_only { 1 } else { 0 },
                is_boot_drive: if mgr.boot_disk_idx == Some(disk_idx) { 1 } else { 0 },
                partition_count: 0,
                model: [0; 40],
                serial: [0; 20],
            };
            info.model.copy_from_slice(&dev.model);
            info.serial.copy_from_slice(&dev.serial);
            unsafe {
                core::ptr::write_unaligned(out_info, info);
            }
            0
        }
        None => ENOENT,
    }
}

/// `sys_mount` — Monta dinamicamente uma partição física com auto-detecção em um ponto de montagem VFS (Syscall 43).
fn sys_mount(prefix_ptr: *const u8, prefix_len: usize, disk_idx: usize, part_idx: usize) -> isize {
    if prefix_ptr.is_null() || prefix_len == 0 || prefix_len > 64 {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(prefix_ptr, prefix_len, false) {
            return e;
        }
    }
    let mut prefix_buf = [0u8; 64];
    unsafe {
        core::ptr::copy_nonoverlapping(prefix_ptr, prefix_buf.as_mut_ptr(), prefix_len);
    }
    let raw_prefix = match core::str::from_utf8(&prefix_buf[..prefix_len]) {
        Ok(s) => s,
        Err(_) => return EINVAL,
    };
    let prefix = raw_prefix.trim_end_matches('\0');
    if prefix.is_empty() || !prefix.starts_with('/') {
        return EINVAL;
    }

    if disk_idx >= 2 {
        return EINVAL;
    }

    let ide_dev = match crate::drivers::block::IdeBlockDevice::new(disk_idx as u8) {
        Ok(d) => d,
        Err(_) => return EIO,
    };

    let parts = match crate::drivers::partition::scan_partitions(&ide_dev) {
        Ok(tbl) => tbl,
        Err(_) => return EIO,
    };

    let target_part = parts.partitions.iter().flatten().find(|p| p.index == part_idx).copied();
    let part = match target_part {
        Some(p) => p,
        None => return ENOENT,
    };

    let res = match part.fs_kind {
        crate::drivers::partition::DetectedFsKind::Fat32 => {
            crate::vfs::fat32::mount_fat32_partition(prefix, disk_idx as u8, part.start_lba as u32, part.sector_count)
        }
        crate::drivers::partition::DetectedFsKind::Ext2 => {
            crate::vfs::ext2::mount_ext2_partition(prefix, disk_idx as u8, part.start_lba as u32, part.sector_count)
        }
        _ => return ENOSYS,
    };

    if res.is_ok() {
        // Atualiza ou registra o volume montado no VolumeManager
        let mut vm = crate::vfs::volume::VOLUME_MANAGER.lock();
        let p_bytes = prefix.as_bytes();
        let copy_len = p_bytes.len().min(31);
        let mut found = false;
        for i in 0..vm.count {
            if let Some(vol) = vm.volumes[i].as_mut() {
                if vol.device_id == disk_idx && vol.partition_index == part_idx {
                    vol.mount_point = [0; 32];
                    vol.mount_point[..copy_len].copy_from_slice(&p_bytes[..copy_len]);
                    vol.mount_point_len = copy_len;
                    vol.is_mounted = true;
                    found = true;
                    break;
                }
            }
        }
        if !found && vm.count < crate::vfs::volume::MAX_VOLUMES {
            let mut new_vol = crate::vfs::volume::Volume::empty();
            new_vol.id = vm.count;
            new_vol.device_id = disk_idx;
            new_vol.partition_index = part_idx;
            new_vol.start_lba = part.start_lba;
            new_vol.sector_count = part.sector_count;
            new_vol.mount_point[..copy_len].copy_from_slice(&p_bytes[..copy_len]);
            new_vol.mount_point_len = copy_len;
            new_vol.fs_kind = part.fs_kind;
            new_vol.is_mounted = true;
            new_vol.is_root = false;
            new_vol.is_boot = false;
            new_vol.total_mb = part.size_mb() as usize;
            let _ = vm.register_volume(new_vol);
        }
        0
    } else {
        EIO
    }
}

/// `sys_unmount` — Desmonta um ponto de montagem ativo no VFS (Syscall 44).
fn sys_unmount(prefix_ptr: *const u8, prefix_len: usize) -> isize {
    if prefix_ptr.is_null() || prefix_len == 0 || prefix_len > 64 {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(prefix_ptr, prefix_len, false) {
            return e;
        }
    }
    let mut prefix_buf = [0u8; 64];
    unsafe {
        core::ptr::copy_nonoverlapping(prefix_ptr, prefix_buf.as_mut_ptr(), prefix_len);
    }
    let raw_prefix = match core::str::from_utf8(&prefix_buf[..prefix_len]) {
        Ok(s) => s,
        Err(_) => return EINVAL,
    };
    let prefix = raw_prefix.trim_end_matches('\0');
    if prefix.is_empty() || !prefix.starts_with('/') {
        return EINVAL;
    }

    // Proteção de segurança: raiz ativa do sistema e nós virtuais nunca podem ser desmontados
    let is_root_mount = {
        let vm = crate::vfs::volume::VOLUME_MANAGER.lock();
        if let Some(root_vol) = vm.root_volume() {
            root_vol.mount_point_str() == prefix
        } else {
            false
        }
    };
    if prefix == "/" || prefix == "/disk" || prefix == "/dev" || is_root_mount {
        return EPERM;
    }

    match crate::vfs::unmount(prefix) {
        Ok(()) => {
            // Sincroniza o status no VolumeManager se houver volume correspondente
            let mut vm = crate::vfs::volume::VOLUME_MANAGER.lock();
            for i in 0..vm.count {
                if let Some(vol) = vm.volumes[i].as_mut() {
                    if vol.mount_point_str() == prefix {
                        vol.is_mounted = false;
                    }
                }
            }
            0
        }
        Err(e) => vfs_error_to_errno(e),
    }
}

/// `sys_device_info` — Obtém metadados do dispositivo gerenciado pelo índice (Syscall 45).
fn sys_device_info(index: usize, out_desc: *mut crate::drivers::device_manager::DeviceDescriptor) -> isize {
    if out_desc.is_null() {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(out_desc as *const u8, core::mem::size_of::<crate::drivers::device_manager::DeviceDescriptor>(), true) {
            return e;
        }
    }
    match crate::drivers::device_manager::get_device(index) {
        Some(dev) => {
            unsafe {
                core::ptr::write_unaligned(out_desc, dev);
            }
            0
        }
        None => ENOENT,
    }
}

/// `sys_device_count` — Retorna o número de dispositivos gerenciados ativos (Syscall 46).
fn sys_device_count() -> isize {
    crate::drivers::device_manager::device_count() as isize
}

/// `sys_partition_info` — Obtém metadados de uma partição física (Syscall 47).
fn sys_partition_info(disk_idx: usize, part_idx: usize, out_info: *mut PartitionInfoUser) -> isize {
    if out_info.is_null() {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(out_info as *const u8, core::mem::size_of::<PartitionInfoUser>(), true) {
            return e;
        }
    }
    if disk_idx >= 2 {
        return EINVAL;
    }
    let ide_dev = match crate::drivers::block::IdeBlockDevice::new(disk_idx as u8) {
        Ok(d) => d,
        Err(_) => return EIO,
    };
    let tbl = match crate::drivers::partition::scan_partitions(&ide_dev) {
        Ok(t) => t,
        Err(_) => return EIO,
    };
    let part = match tbl.partitions.iter().flatten().find(|p| p.index == part_idx) {
        Some(p) => p,
        None => return ENOENT,
    };

    let mut uinfo = PartitionInfoUser::default();
    uinfo.disk_id = disk_idx as u32;
    uinfo.partition_index = part.index as u32;
    uinfo.start_lba = part.start_lba;
    uinfo.sector_count = part.sector_count;
    uinfo.fs_kind = match part.fs_kind {
        crate::drivers::partition::DetectedFsKind::Fat32 => 1,
        crate::drivers::partition::DetectedFsKind::Ext2 => 2,
        crate::drivers::partition::DetectedFsKind::Iso9660 => 3,
        _ => 0,
    };
    uinfo.is_bootable = if part.is_bootable { 1 } else { 0 };
    let copy_len = part.name_len.min(32);
    uinfo.name[..copy_len].copy_from_slice(&part.name[..copy_len]);

    let vm = crate::vfs::volume::VOLUME_MANAGER.lock();
    for i in 0..vm.count {
        if let Some(vol) = vm.volumes[i].as_ref() {
            if vol.device_id == disk_idx && vol.partition_index == part_idx && vol.is_mounted {
                uinfo.is_mounted = 1;
                break;
            }
        }
    }

    unsafe {
        core::ptr::write_unaligned(out_info, uinfo);
    }
    0
}

/// `sys_volume_info` — Obtém metadados de um volume gerenciado (Syscall 48).
fn sys_volume_info(vol_idx: usize, out_info: *mut VolumeInfoUser) -> isize {
    if out_info.is_null() {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(out_info as *const u8, core::mem::size_of::<VolumeInfoUser>(), true) {
            return e;
        }
    }
    let vm = crate::vfs::volume::VOLUME_MANAGER.lock();
    let vol = match vm.get_volume(vol_idx) {
        Some(v) => v,
        None => return ENOENT,
    };

    let mut uinfo = VolumeInfoUser::default();
    uinfo.volume_id = vol.id as u32;
    uinfo.device_id = vol.device_id as u32;
    uinfo.partition_index = vol.partition_index as u32;
    uinfo.fs_kind = match vol.fs_kind {
        crate::drivers::partition::DetectedFsKind::Fat32 => 1,
        crate::drivers::partition::DetectedFsKind::Ext2 => 2,
        crate::drivers::partition::DetectedFsKind::Iso9660 => 3,
        _ => 0,
    };
    uinfo.is_mounted = if vol.is_mounted { 1 } else { 0 };
    uinfo.is_root = if vol.is_root { 1 } else { 0 };
    uinfo.is_boot = if vol.is_boot { 1 } else { 0 };
    uinfo.total_mb = vol.total_mb as u64;
    uinfo.used_mb = vol.used_mb as u64;
    uinfo.free_mb = vol.free_mb as u64;
    if vol.is_mounted {
        let pfx = vol.mount_point_str();
        if let Ok(st) = crate::vfs::statvfs(pfx) {
            uinfo.total_mb = st.total_bytes / (1024 * 1024);
            uinfo.free_mb = st.free_bytes / (1024 * 1024);
            uinfo.used_mb = uinfo.total_mb.saturating_sub(uinfo.free_mb);
        }
    }
    uinfo.label.copy_from_slice(&vol.label);
    uinfo.mount_point.copy_from_slice(&vol.mount_point);

    unsafe {
        core::ptr::write_unaligned(out_info, uinfo);
    }
    0
}

/// `sys_volume_count` — Retorna a quantidade total de volumes catalogados (Syscall 49).
fn sys_volume_count() -> isize {
    let vm = crate::vfs::volume::VOLUME_MANAGER.lock();
    vm.volume_count() as isize
}

/// `sys_unlink` — Remove um arquivo ou link do VFS (Syscall 50).
fn sys_unlink(path_ptr: *const u8, path_len: usize) -> isize {
    let mut path_buf = [0u8; crate::vfs::MAX_PATH_LEN];
    let path = match get_user_path(path_ptr, path_len, &mut path_buf) {
        Ok(s) => s,
        Err(e) => return e,
    };
    if path == "/" || path == "/disk" || path == "/ext2" || path == "/dev" {
        return EPERM;
    }
    match crate::vfs::remove(path) {
        Ok(()) => 0,
        Err(e) => vfs_error_to_errno(e),
    }
}

/// `sys_mkdir` — Cria um novo diretório no VFS (Syscall 51 e alias POSIX 83).
fn sys_mkdir(path_ptr: *const u8, path_len: usize) -> isize {
    let mut path_buf = [0u8; crate::vfs::MAX_PATH_LEN];
    let path = match get_user_path(path_ptr, path_len, &mut path_buf) {
        Ok(s) => s,
        Err(e) => return e,
    };
    match crate::vfs::mkdir(path) {
        Ok(()) => 0,
        Err(e) => vfs_error_to_errno(e),
    }
}

/// `sys_rename` — Move ou renomeia um arquivo no VFS (Syscall 52).
fn sys_rename(args_ptr: *const RenameArgs) -> isize {
    if args_ptr.is_null() {
        return EINVAL;
    }
    let mut args_raw = [0u8; core::mem::size_of::<RenameArgs>()];
    if let Err(e) = copy_from_user(&mut args_raw, args_ptr as *const u8, core::mem::size_of::<RenameArgs>()) {
        return e;
    }
    let args: RenameArgs = unsafe { core::ptr::read_unaligned(args_raw.as_ptr() as *const RenameArgs) };
    if args.old_ptr.is_null() || args.old_len == 0 || args.old_len > 128 ||
       args.new_ptr.is_null() || args.new_len == 0 || args.new_len > 128 {
        return EINVAL;
    }
    let mut old_buf = [0u8; 128];
    let mut new_buf = [0u8; 128];
    if let Err(e) = copy_from_user(&mut old_buf[..args.old_len], args.old_ptr, args.old_len) {
        return e;
    }
    if let Err(e) = copy_from_user(&mut new_buf[..args.new_len], args.new_ptr, args.new_len) {
        return e;
    }
    let old_path = match core::str::from_utf8(&old_buf[..args.old_len]) {
        Ok(s) => s.trim_end_matches('\0'),
        Err(_) => return EINVAL,
    };
    let new_path = match core::str::from_utf8(&new_buf[..args.new_len]) {
        Ok(s) => s.trim_end_matches('\0'),
        Err(_) => return EINVAL,
    };
    match crate::vfs::rename(old_path, new_path) {
        Ok(()) => 0,
        Err(e) => vfs_error_to_errno(e),
    }
}

/// Representação de uma entrada de diretório retornada para Ring 3 (Syscall 91).
#[repr(C)]
#[derive(Clone, Copy)]
pub struct DirEntryUser {
    pub name: [u8; 64],
    pub name_len: u32,
    pub is_dir: u32,
    pub is_elf: u32,
    pub is_txt: u32,
    pub size: u64,
}

/// `sys_readdir` — Lista as entradas de um diretório no VFS (Syscall 91).
fn sys_readdir(
    path_ptr: *const u8,
    path_len: usize,
    out_ptr: *mut DirEntryUser,
    max_entries: usize,
) -> isize {
    if out_ptr.is_null() || max_entries == 0 {
        return EINVAL;
    }
    if is_current_task_user() {
        if let Err(e) = validate_user_buffer(out_ptr as *const u8, core::mem::size_of::<DirEntryUser>(), true) {
            return e;
        }
    }

    let mut path_buf = [0u8; crate::vfs::MAX_PATH_LEN];
    let path = match get_user_path(path_ptr, path_len, &mut path_buf) {
        Ok(s) => s,
        Err(e) => return e,
    };

    let mut count = 0usize;
    let mut entries_buf = [DirEntryUser {
        name: [0u8; 64],
        name_len: 0,
        is_dir: 0,
        is_elf: 0,
        is_txt: 0,
        size: 0,
    }; 64];

    let limit = max_entries.min(64);
    let clean_path = path.trim();

    if clean_path == "/" || clean_path.is_empty() {
        crate::vfs::list_mounts(|prefix, _fs_name| {
            if count < limit {
                let pfx_clean = prefix.trim_start_matches('/');
                if !pfx_clean.is_empty() {
                    let len = pfx_clean.len().min(63);
                    entries_buf[count].name[..len].copy_from_slice(&pfx_clean.as_bytes()[..len]);
                    entries_buf[count].name_len = len as u32;
                    entries_buf[count].is_dir = 1;
                    count += 1;
                }
            }
        });
    } else {
        let res = crate::vfs::readdir(clean_path, |name, node_type| {
            if count < limit && name != "." && name != ".." {
                let n_bytes = name.as_bytes();
                let len = n_bytes.len().min(63);
                entries_buf[count].name[..len].copy_from_slice(&n_bytes[..len]);
                entries_buf[count].name_len = len as u32;
                entries_buf[count].is_dir = if node_type == crate::vfs::NodeType::Directory { 1 } else { 0 };

                let lower_name = name.to_ascii_lowercase();
                let is_elf = lower_name.ends_with(".elf");
                let is_txt = lower_name.ends_with(".txt")
                    || lower_name.ends_with(".cfg")
                    || lower_name.ends_with(".htm")
                    || lower_name.ends_with(".html")
                    || lower_name.ends_with(".log")
                    || lower_name.ends_with(".json")
                    || lower_name.ends_with(".jpk")
                    || lower_name.ends_with(".db");

                entries_buf[count].is_elf = if is_elf { 1 } else { 0 };
                entries_buf[count].is_txt = if is_txt { 1 } else { 0 };

                count += 1;
            }
        });

        if let Err(e) = res {
            return vfs_error_to_errno(e);
        }
    }

    if count > 0 {
        let bytes_to_copy = count * core::mem::size_of::<DirEntryUser>();
        if let Err(e) = copy_to_user(out_ptr as *mut u8, unsafe {
            core::slice::from_raw_parts(entries_buf.as_ptr() as *const u8, bytes_to_copy)
        }, bytes_to_copy) {
            return e;
        }
    }

    count as isize
}

// ── VFS Index & Session Atomic Ops (Syscalls 103 / 105) ───────────────────────

static SESSION_IO_SCRATCH: crate::memory::IrqSafeSpinLock<[u8; 16384]> =
    crate::memory::IrqSafeSpinLock::new([0u8; 16384]);

/// Syscall 103: `sys_vfs_index_list(out_ptr, offset, max_entries, total_out_ptr)`
/// Retorna entradas indexadas de `/disk/public/` (`/disk/system/vfs_index.db`).
fn sys_vfs_index_list(
    out_ptr: *mut crate::vfs::index::VfsIndexEntry,
    offset: usize,
    max_entries: usize,
    total_out_ptr: *mut usize,
) -> isize {
    if !total_out_ptr.is_null() && is_current_task_user() {
        if let Err(e) = validate_user_buffer(total_out_ptr as *const u8, core::mem::size_of::<usize>(), true) {
            return e;
        }
    }
    let cap = max_entries.min(64);
    if cap > 0 {
        if out_ptr.is_null() {
            return EINVAL;
        }
        let byte_len = match cap.checked_mul(core::mem::size_of::<crate::vfs::index::VfsIndexEntry>()) {
            Some(n) => n,
            None => return EINVAL,
        };
        if is_current_task_user() {
            if let Err(e) = validate_user_buffer(out_ptr as *const u8, byte_len, true) {
                return e;
            }
        }
    }

    let mut local = [crate::vfs::index::VfsIndexEntry::empty(); 64];
    let (copied, total) = crate::vfs::index::snapshot_entries(offset, &mut local[..cap]);
    if copied > 0 {
        let byte_len = copied * core::mem::size_of::<crate::vfs::index::VfsIndexEntry>();
        // SAFETY: VfsIndexEntry é #[repr(C, align(64))] com 64 bytes sem padding não inicializado.
        let src = unsafe {
            core::slice::from_raw_parts(local.as_ptr() as *const u8, byte_len)
        };
        if let Err(e) = copy_to_user(out_ptr as *mut u8, src, byte_len) {
            return e;
        }
    }
    if !total_out_ptr.is_null() {
        if let Err(e) = copy_to_user(total_out_ptr as *mut u8, &total.to_ne_bytes(), core::mem::size_of::<usize>()) {
            return e;
        }
    }
    copied as isize
}

/// Syscall 105: `sys_vfs_session_op(op, buf_ptr, buf_len)`
/// `op == 0`: carrega `/disk/system/last_session.db` (com recuperação `.bak` via CRC32).
/// `op == 1`: persiste atomicamente `/disk/system/last_session.db` (com CRC32 + `.bak`).
fn sys_vfs_session_op(op: usize, buf_ptr: *mut u8, buf_len: usize) -> isize {
    const SESSION_PATH: &str = "/disk/system/last_session.db";
    if buf_ptr.is_null() || buf_len == 0 || buf_len > 16384 {
        return EINVAL;
    }
    let _io_guard = crate::vfs::InteractiveIoGuard::enter();
    match op {
        0 => {
            if is_current_task_user() {
                if let Err(e) = validate_user_buffer(buf_ptr as *const u8, buf_len, true) {
                    return e;
                }
            }
            let mut scratch = SESSION_IO_SCRATCH.lock();
            match crate::vfs::atomic::atomic_read_with_recovery(SESSION_PATH, &mut *scratch) {
                Ok(n) => {
                    let copy_n = n.min(buf_len);
                    let res = copy_to_user(buf_ptr, &scratch[..copy_n], copy_n);
                    drop(scratch);
                    match res {
                        Ok(()) => copy_n as isize,
                        Err(e) => e,
                    }
                }
                Err(e) => vfs_error_to_errno(e),
            }
        }
        1 => {
            let mut scratch = SESSION_IO_SCRATCH.lock();
            if let Err(e) = copy_from_user(&mut scratch[..buf_len], buf_ptr as *const u8, buf_len) {
                return e;
            }
            let res = crate::vfs::atomic::atomic_write_with_crc32(SESSION_PATH, &scratch[..buf_len]);
            drop(scratch);
            match res {
                Ok(()) => 0,
                Err(e) => vfs_error_to_errno(e),
            }
        }
        _ => EINVAL,
    }
}

// ── Kernel-internal invoke ────────────────────────────────────────────────────

/// Invoke a syscall directly from kernel code (no `int 0x80`).
#[inline]
pub fn invoke(nr: usize, arg0: usize, arg1: usize, arg2: usize) -> isize {
    syscall_dispatch(nr, arg0, arg1, arg2, 0)
}

/// Invoke a syscall with 4 arguments directly from kernel code (no `int 0x80`).
#[inline]
pub fn invoke4(nr: usize, arg0: usize, arg1: usize, arg2: usize, arg3: usize) -> isize {
    syscall_dispatch(nr, arg0, arg1, arg2, arg3)
}
