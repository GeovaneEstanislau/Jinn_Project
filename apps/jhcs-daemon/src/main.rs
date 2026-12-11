//! Jinn Heterogeneous Compute Service (JHCS) — Ring 3 Daemon
//!
//! Provides cooperative heterogeneous compute services (CPU Scalar & SIMD SSE2)
//! to user-space processes (Aladdin Desktop, audio subsystem, client applications)
//! over Jinn OS IPC and Zero-Copy Shared Memory (JDA Shmem).
//!
//! Operates under strict Zero-Idle policy: consumes 0% CPU cycles when no
//! computation requests are queued.

#![no_std]
#![no_main]

use core::alloc::{GlobalAlloc, Layout};
use core::fmt::{self, Write as FmtWrite};

use aladdin_sdk::console::{print, print_num, println};
use aladdin_sdk::ipc::{ipc_recv_blocking, ipc_send, shm_get_vaddr, Message};
use aladdin_sdk::process::{exit, getpid};
use aladdin_sdk::time::sleep;

use jhcs_backend_simd::ops::{box_blur_rgba_simd, DispatchBackend, DispatchMetrics};
use jhcs_broker::StaticComputeBroker;

// ── Scratch estático em espaço de usuário (.bss) ──────────────────────────────
#[repr(C, align(64))]
struct StaticScratchBuffer {
    buf_a: [f32; 1024],
    buf_b: [f32; 1024],
    buf_c: [f32; 1024],
}

static mut STATIC_SCRATCH: StaticScratchBuffer = StaticScratchBuffer {
    buf_a: [1.0f32; 1024],
    buf_b: [2.0f32; 1024],
    buf_c: [0.0f32; 1024],
};

struct NoHeapAllocator;

// SAFETY: alloc always fails, so this allocator never creates a pointer requiring deallocation.
unsafe impl GlobalAlloc for NoHeapAllocator {
    unsafe fn alloc(&self, _layout: Layout) -> *mut u8 {
        core::ptr::null_mut()
    }

    unsafe fn dealloc(&self, _ptr: *mut u8, _layout: Layout) {}
}

#[global_allocator]
static NO_HEAP_ALLOCATOR: NoHeapAllocator = NoHeapAllocator;

// ── Protocolo IPC JHCS ────────────────────────────────────────────────────────

pub const TAG_JHCS_REQ: u32 = 0x4A484353; // 'JHCS'
pub const TAG_JHCS_RESP: u32 = 0x4A484352; // 'JHCR'

pub const REQ_OP_MATMUL: u32 = 1;
pub const REQ_OP_VECTOR_ADD: u32 = 2;
pub const REQ_OP_REDUCE_SUM: u32 = 3;
pub const REQ_OP_PING_TELEMETRY: u32 = 4;
pub const REQ_OP_BLUR_ACRYLIC: u32 = 5;
pub const REQ_OP_BLEND_BATCH: u32 = 6;
pub const REQ_OP_SHUTDOWN: u32 = 0xFF;

#[repr(C)]
#[derive(Clone, Copy)]
pub struct JhcsIpcRequest {
    pub magic: u32,            // 0x4A484353
    pub op: u32,               // REQ_OP_*
    pub shm_handle: u32,       // Handle JDA Shmem ou 0 para inline
    pub m: u32,                // Dimensão M / comprimento do vetor
    pub k: u32,                // Dimensão K
    pub n: u32,                // Dimensão N
    pub flags: u32,            // Flags de política (ex: prefer SIMD)
    pub inline_data: [f32; 9], // Parâmetros/dados curtos inline (36 bytes)
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct JhcsIpcResponse {
    pub magic: u32,              // 0x4A484352
    pub status: i32,             // 0 = Sucesso, negativo = Erro
    pub backend: u32,            // 1 = CpuScalar, 2 = CpuSimd, 3 = Gpu
    pub _align_pad: u32,         // Alinhamento para u64
    pub exec_cycles: u64,        // Duração aproximada em ciclos
    pub result_val: f32,         // Resultado escalar / checksum
    pub processed_elements: u32, // Quantidade de elementos computados
    pub _pad: [u8; 32],          // Totaliza exatamente 64 bytes
}

const _: () = assert!(core::mem::size_of::<JhcsIpcRequest>() == 64);
const _: () = assert!(core::mem::size_of::<JhcsIpcResponse>() == 64);

// ── Ponto de Entrada do Daemon ────────────────────────────────────────────────

#[no_mangle]
pub extern "C" fn _start() -> ! {
    println("[jhcs-daemon] ==================================================");
    println("[jhcs-daemon] Jinn Heterogeneous Compute Service (JHCS) Daemon");
    print("[jhcs-daemon] PID do Daemon Ring 3: ");
    print_num(getpid());
    println("");

    let broker = StaticComputeBroker::new();
    println("[jhcs-daemon] StaticComputeBroker sem heap inicializado.");
    println("[jhcs-daemon] Despacho runtime CPUID/XCR0 com fallback SSE2/scalar.");
    run_kernel_telemetry_selftests(&broker);
    println("[jhcs-daemon] Modo Zero-Idle Ativado: Aguardando requisicoes IPC...");

    let mut msg = Message::zero();
    let mut tasks_served: u64 = 0;

    // 2. Loop de Eventos IPC com Política Zero-Idle Estrita (bloqueio cooperativo)
    loop {
        match ipc_recv_blocking(&mut msg) {
            Ok(true) => {
                if msg.tag == TAG_JHCS_REQ {
                    tasks_served = tasks_served.wrapping_add(1);
                    handle_ipc_request(&broker, &msg, tasks_served);
                }
            }
            Ok(false) => {
                // Se retornou false (desbloqueio sem mensagem), cede quantum
                sleep(10);
            }
            Err(e) => {
                print("[jhcs-daemon] Erro na recepcao de IPC: ");
                print_num((-e) as u64);
                println("");
                sleep(20);
            }
        }
    }
}

fn run_kernel_telemetry_selftests(broker: &StaticComputeBroker) {
    let reduction_input = [1.0_f32; 64];
    let (sum, reduction_metrics) = broker.reduce_sum_f32(&reduction_input);
    print_dispatch_metrics(
        "reduce_sum_f32",
        reduction_metrics,
        if sum == 64.0 { "ok" } else { "error" },
    );

    let conv_input = [1.0_f32; 12 * 12];
    let conv_kernel = [1.0_f32; 3 * 3];
    let mut conv_output = [0.0_f32; 10 * 10];
    let conv_metrics = broker.conv2d_f32(&conv_input, 12, 12, &conv_kernel, 3, 3, &mut conv_output);
    print_dispatch_metrics(
        "conv2d_f32",
        conv_metrics,
        if conv_output.iter().all(|value| *value == 9.0) {
            "ok"
        } else {
            "error"
        },
    );

    let destination = [0_u8; 128];
    let source = [0_u8; 128];
    let mut output = [0_u8; 128];
    match broker.rgba_blend_over_u8(&destination, &source, &mut output) {
        Ok(metrics) => print_dispatch_metrics(
            "rgba_blend_over_u8",
            metrics,
            if output == destination { "ok" } else { "error" },
        ),
        Err(_) => {
            println("[JHCS-JINN] backend=scalar kernel=rgba_blend_over_u8 items=32 status=error")
        }
    }
}

struct StackLogLine {
    bytes: [u8; 160],
    len: usize,
}

impl FmtWrite for StackLogLine {
    fn write_str(&mut self, value: &str) -> fmt::Result {
        let end = self.len.checked_add(value.len()).ok_or(fmt::Error)?;
        if end > self.bytes.len() {
            return Err(fmt::Error);
        }
        self.bytes[self.len..end].copy_from_slice(value.as_bytes());
        self.len = end;
        Ok(())
    }
}

fn print_dispatch_metrics(kernel: &str, metrics: DispatchMetrics, status: &str) {
    let mut line = StackLogLine {
        bytes: [0; 160],
        len: 0,
    };
    let result = if let Some(cycles) = metrics.elapsed_cycles {
        core::write!(
            &mut line,
            "[JHCS-JINN] backend={} kernel={} items={} elapsed_cycles={} status={}\n",
            metrics.backend.as_str(),
            kernel,
            metrics.items,
            cycles,
            status
        )
    } else {
        core::write!(
            &mut line,
            "[JHCS-JINN] backend={} kernel={} items={} elapsed_cycles=unavailable status={}\n",
            metrics.backend.as_str(),
            kernel,
            metrics.items,
            status
        )
    };
    if result.is_err() {
        println("[JHCS-JINN] status=log_format_error");
        return;
    }

    match core::str::from_utf8(&line.bytes[..line.len]) {
        Ok(message) => print(message),
        Err(_) => println("[JHCS-JINN] status=log_encoding_error"),
    }
}

fn backend_code(backend: DispatchBackend) -> u32 {
    if backend == DispatchBackend::Scalar {
        1
    } else {
        2
    }
}

fn handle_ipc_request(broker: &StaticComputeBroker, msg: &Message, req_idx: u64) {
    if core::mem::size_of::<JhcsIpcRequest>() > msg.payload.len() {
        return;
    }

    let req = unsafe { core::ptr::read_unaligned(msg.payload.as_ptr() as *const JhcsIpcRequest) };
    if req.magic != TAG_JHCS_REQ {
        return;
    }

    let start_tsc = unsafe { core::arch::x86_64::_rdtsc() };

    let mut resp = JhcsIpcResponse {
        magic: TAG_JHCS_RESP,
        status: 0,
        backend: 2, // Simd
        _align_pad: 0,
        exec_cycles: 0,
        result_val: 0.0,
        processed_elements: 0,
        _pad: [0u8; 32],
    };

    match req.op {
        REQ_OP_PING_TELEMETRY => {
            resp.status = 0;
            resp.backend = backend_code(broker.preferred_backend());
            resp.result_val = req_idx as f32;
            resp.processed_elements = 0;
            print("[jhcs-daemon] [TELEMETRY] Ping atendido para PID ");
            print_num(msg.pid_from as u64);
            println("");
        }

        REQ_OP_MATMUL => {
            let m = req.m as usize;
            let k = req.k as usize;
            let n = req.n as usize;

            if req.shm_handle != 0 {
                // Operação Zero-Copy com Shmem
                if let Ok(vaddr) = shm_get_vaddr(req.shm_handle as usize) {
                    let total_a = m * k;
                    let total_b = k * n;
                    let total_c = m * n;

                    let ptr_a = vaddr as *const f32;
                    let ptr_b = unsafe { ptr_a.add(total_a) };
                    let ptr_c = unsafe { (vaddr as *mut f32).add(total_a + total_b) };

                    let a = unsafe { core::slice::from_raw_parts(ptr_a, total_a) };
                    let b = unsafe { core::slice::from_raw_parts(ptr_b, total_b) };
                    let c = unsafe { core::slice::from_raw_parts_mut(ptr_c, total_c) };

                    match broker.matmul_f32(a, b, c, m, k, n) {
                        Ok(metrics) => {
                            resp.backend = backend_code(metrics.backend);
                            print_dispatch_metrics("matmul_f32", metrics, "ok");
                            resp.result_val = if !c.is_empty() {
                                c[0] + c[c.len() - 1]
                            } else {
                                0.0
                            };
                        }
                        Err(_) => {
                            resp.status = -22;
                            resp.result_val = 0.0;
                        }
                    }
                    resp.processed_elements = total_c as u32;
                } else {
                    resp.status = -1; // EFAULT
                }
            } else {
                // Operação com buffer local Ring 3 (Static Scratch Buffer .bss, zero heap allocations)
                let m = m.max(2).min(16);
                let k = k.max(2).min(16);
                let n = n.max(2).min(16);
                let total_a = (m * k).min(1024);
                let total_b = (k * n).min(1024);
                let total_c = (m * n).min(1024);

                let scratch = unsafe { &mut *core::ptr::addr_of_mut!(STATIC_SCRATCH) };
                for val in scratch.buf_a[..total_a].iter_mut() {
                    *val = 1.0f32;
                }
                for val in scratch.buf_b[..total_b].iter_mut() {
                    *val = 2.0f32;
                }
                for val in scratch.buf_c[..total_c].iter_mut() {
                    *val = 0.0f32;
                }

                match broker.matmul_f32(
                    &scratch.buf_a[..total_a],
                    &scratch.buf_b[..total_b],
                    &mut scratch.buf_c[..total_c],
                    m,
                    k,
                    n,
                ) {
                    Ok(metrics) => {
                        resp.backend = backend_code(metrics.backend);
                        print_dispatch_metrics("matmul_f32", metrics, "ok");
                        resp.result_val = scratch.buf_c[0];
                    }
                    Err(_) => {
                        resp.status = -22;
                        resp.result_val = 0.0;
                    }
                }
                resp.processed_elements = total_c as u32;
            }

            print("[jhcs-daemon] [MATMUL] Executado ");
            print_num(m as u64);
            print("x");
            print_num(n as u64);
            print(" elementos=");
            print_num(resp.processed_elements as u64);
            print(" backend=");
            print_num(resp.backend as u64);
            println("");
        }

        REQ_OP_VECTOR_ADD => {
            let len = (req.m as usize).max(4).min(1024);
            let scratch = unsafe { &mut *core::ptr::addr_of_mut!(STATIC_SCRATCH) };
            for val in scratch.buf_a[..len].iter_mut() {
                *val = req.inline_data[0];
            }
            for val in scratch.buf_b[..len].iter_mut() {
                *val = req.inline_data[1];
            }
            for val in scratch.buf_c[..len].iter_mut() {
                *val = 0.0f32;
            }

            match broker.vector_add_f32(
                &scratch.buf_a[..len],
                &scratch.buf_b[..len],
                &mut scratch.buf_c[..len],
            ) {
                Ok(metrics) => {
                    resp.backend = backend_code(metrics.backend);
                    print_dispatch_metrics("vector_add_f32", metrics, "ok");
                }
                Err(_) => resp.status = -22,
            }
            resp.processed_elements = len as u32;
            resp.result_val = scratch.buf_c[0];

            print("[jhcs-daemon] [VECTOR_ADD] Executado len=");
            print_num(len as u64);
            print(" c[0]=");
            print_num(resp.result_val as u64);
            println("");
        }

        REQ_OP_REDUCE_SUM => {
            let len = (req.m as usize).min(9);
            let slice = &req.inline_data[..len];

            let (sum, metrics) = broker.reduce_sum_f32(slice);
            resp.backend = backend_code(metrics.backend);
            print_dispatch_metrics("reduce_sum_f32", metrics, "ok");
            resp.processed_elements = len as u32;
            resp.result_val = sum;

            print("[jhcs-daemon] [REDUCE_SUM] Soma=");
            print_num(sum as u64);
            println("");
        }

        REQ_OP_BLUR_ACRYLIC => {
            let w = req.m as usize;
            let h = req.k as usize;
            let radius = (req.n as usize).max(1).min(32);
            let total_px = w * h;

            if req.shm_handle != 0 && total_px > 0 {
                if let Ok(vaddr) = shm_get_vaddr(req.shm_handle as usize) {
                    let ptr_src = vaddr as *const u32;
                    let ptr_dst = unsafe { (vaddr as *mut u32).add(total_px) };
                    let ptr_scratch = unsafe { (vaddr as *mut u32).add(total_px * 2) };

                    let src = unsafe { core::slice::from_raw_parts(ptr_src, total_px) };
                    let dst = unsafe { core::slice::from_raw_parts_mut(ptr_dst, total_px) };
                    let scratch = unsafe { core::slice::from_raw_parts_mut(ptr_scratch, total_px) };

                    box_blur_rgba_simd(src, dst, scratch, w, h, radius);

                    resp.backend = backend_code(DispatchBackend::Scalar);
                    resp.processed_elements = total_px as u32;
                    resp.result_val = if !dst.is_empty() { dst[0] as f32 } else { 0.0 };
                    print_dispatch_metrics(
                        "box_blur_rgba",
                        DispatchMetrics {
                            backend: DispatchBackend::Scalar,
                            items: total_px,
                            elapsed_cycles: None,
                        },
                        "ok",
                    );

                    print("[jhcs-daemon] [BLUR_ACRYLIC] Zero-Copy Shmem ");
                    print_num(w as u64);
                    print("x");
                    print_num(h as u64);
                    print(" r=");
                    print_num(radius as u64);
                    println("");
                } else {
                    resp.status = -1; // EFAULT
                }
            } else {
                resp.status = -22; // EINVAL
            }
        }

        REQ_OP_BLEND_BATCH => {
            let len = req.m as usize;
            if req.shm_handle != 0 && len > 0 {
                if let Ok(vaddr) = shm_get_vaddr(req.shm_handle as usize) {
                    let ptr_dst = vaddr as *mut u32;
                    let ptr_src = unsafe { (vaddr as *const u32).add(len) };

                    let dst = unsafe { core::slice::from_raw_parts_mut(ptr_dst, len) };
                    let src = unsafe { core::slice::from_raw_parts(ptr_src, len) };

                    let metrics = broker.alpha_blend_rgba_batch(dst, src, len);
                    resp.backend = backend_code(metrics.backend);
                    print_dispatch_metrics("alpha_blend_rgba_batch", metrics, "ok");
                    resp.processed_elements = len as u32;
                    resp.result_val = if !dst.is_empty() { dst[0] as f32 } else { 0.0 };
                } else {
                    resp.status = -1; // EFAULT
                }
            } else {
                resp.status = -22; // EINVAL
            }
        }

        REQ_OP_SHUTDOWN => {
            println("[jhcs-daemon] [SHUTDOWN] Requisicao de encerramento recebida.");
            exit(0);
        }

        _ => {
            resp.status = -22; // EINVAL
        }
    }

    let end_tsc = unsafe { core::arch::x86_64::_rdtsc() };
    resp.exec_cycles = end_tsc.saturating_sub(start_tsc);

    let payload_bytes = unsafe {
        core::slice::from_raw_parts(
            &resp as *const JhcsIpcResponse as *const u8,
            core::mem::size_of::<JhcsIpcResponse>(),
        )
    };

    let mut send_buf = [0u8; 64];
    send_buf.copy_from_slice(payload_bytes);

    let _ = ipc_send(msg.pid_from, TAG_JHCS_RESP, &send_buf);
}

#[panic_handler]
fn panic(info: &core::panic::PanicInfo) -> ! {
    print("[jhcs-daemon] [PANIC] ");
    if let Some(loc) = info.location() {
        print(loc.file());
        print(":");
        print_num(loc.line() as u64);
    }
    println("");
    exit(101);
}
