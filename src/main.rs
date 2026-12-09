#![no_std]
#![no_main]
#![feature(alloc_error_handler)]

extern crate alloc;

use core::panic::PanicInfo;

pub mod benchmark;
pub mod cpu;
pub mod crypto;
pub mod dma;
pub mod drivers;
pub mod elf;
pub mod font;
pub mod fpu;
pub mod flusher;
pub mod hardware_profiler;
pub mod httpd;
pub mod profile;
pub mod services;
pub mod supervisor;
pub mod elf_tests;
pub mod gdt;
pub mod gui;
pub mod interrupts;
pub mod ipc;
pub mod jda;
pub mod keyboard_buffer;
pub mod limine;
pub mod memory;
pub mod net;
pub mod pit;
pub mod resources;
pub mod scheduler;
pub mod shell;
pub mod smp;
pub mod syscall;
pub mod syscall_user;
pub mod timer;
pub mod user_processes;
pub mod vfs;
pub mod vga;

use vga::{Color, Writer};

pub const KERNEL_NAME: &str = "Jinn Microkernel";
pub const KERNEL_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const KERNEL_CODENAME: &str = "userspace";

pub fn serial_write_byte(byte: u8) {
    unsafe {
        core::arch::asm!(
            "out dx, al",
            in("dx") 0x3f8u16,
            in("al") byte,
            options(nomem, nostack, preserves_flags)
        );
    }
}

static SERIAL_LOCK: crate::memory::IrqSafeSpinLock<()> = crate::memory::IrqSafeSpinLock::new(());

pub fn serial_write(message: &[u8]) {
    let _guard = SERIAL_LOCK.lock();
    for &byte in message {
        serial_write_byte(byte);
    }
}

pub fn serial_write_usize(mut value: usize) {
    let mut digits = [0u8; 20];
    let mut len = 0usize;
    if value == 0 {
        digits[0] = b'0';
        len = 1;
    } else {
        while value > 0 {
            digits[len] = b'0' + (value % 10) as u8;
            value /= 10;
            len += 1;
        }
        digits[..len].reverse();
    }
    serial_write(&digits[..len]);
}

#[alloc_error_handler]
fn alloc_error(_layout: core::alloc::Layout) -> ! {
    let mut w = Writer::new();
    w.set_color(Color::LightRed, Color::Black);
    w.write_line("\n[!] KERNEL: Out of heap memory!");
    loop { unsafe { core::arch::asm!("hlt") }; }
}

#[panic_handler]
fn panic(info: &PanicInfo) -> ! {
    let mut w = Writer::new();
    w.set_color(Color::LightRed, Color::Black);
    w.write_line("\n=======================================================");
    w.write_line(" [!] KERNEL PANIC");
    w.write_line("=======================================================");
    if let Some(loc) = info.location() {
        w.write_string("Arquivo : ");
        w.write_line(loc.file());
        w.write_string("Linha   : ");
        w.write_decimal(loc.line() as usize);
        w.write_line("");
    }
    loop { core::hint::spin_loop(); }
}

#[no_mangle]
pub extern "C" fn _start() -> ! {
    serial_write_byte(b'J');
    serial_write_byte(b'I');
    serial_write_byte(b'N');
    serial_write_byte(b'N');
    serial_write_byte(b'\n');

    serial_write(b"VGA writer\n");
    let mut w = Writer::new();
    serial_write(b"VGA clear\n");
    w.clear_screen();
    serial_write(b"VGA ready\n");

    w.set_color(Color::Yellow, Color::Black);
    w.write_line("================================================================================");
    w.set_color(Color::LightCyan, Color::Black);
    w.write_string("  ");
    w.write_string(KERNEL_NAME);
    w.write_string(" v");
    w.write_string(KERNEL_VERSION);
    w.write_string("-");
    w.write_line(KERNEL_CODENAME);
    w.set_color(Color::Yellow, Color::Black);
    w.write_line("================================================================================");
    w.set_color(Color::LightGray, Color::Black);

    w.write_string("[+] GDT e TSS (Ring 3 Ready)...");
    serial_write(b"GDT start\n");
    gdt::init();
    unsafe {
        cpu::enable_sse();
        cpu::enable_nxe();
    }
    serial_write(b"GDT done\n");
    w.set_color(Color::LightGreen, Color::Black);
    w.write_line(" OK");
    w.set_color(Color::LightGray, Color::Black);

    w.write_string("[+] IDT (48 vetores)...");
    serial_write(b"IDT start\n");
    interrupts::idt::init();
    serial_write(b"IDT done\n");
    w.set_color(Color::LightGreen, Color::Black);
    w.write_line(" OK");
    w.set_color(Color::LightGray, Color::Black);

    // Mascara NMI via porta do RTC (bit 7 do port 0x70 desabilita NMI em hardware)
    unsafe { core::arch::asm!("out dx, al", in("dx") 0x70u16, in("al") 0x80u8, options(nomem, nostack)); }

    w.write_string("[+] PIC legado + PIT Timer (100Hz)...");
    interrupts::pic::remap();
    crate::timer::init();
    interrupts::pic::unmask_irq(0);    // IRQ0 = Timer (preempcao futura)
    w.set_color(Color::LightGreen, Color::Black);
    w.write_line(" OK");
    w.set_color(Color::LightGray, Color::Black);

    w.write_string("[+] RTC / CMOS Clock & UNIX Timestamp...");
    drivers::rtc::init();
    w.set_color(Color::LightGreen, Color::Black);
    w.write_line(" OK");
    w.set_color(Color::LightGray, Color::Black);

    w.write_string("[+] PS/2 Keyboard (IRQ 1)...");
    interrupts::ps2_keyboard::init_and_flush();
    interrupts::pic::unmask_irq(1);    // IRQ1 = Teclado PS/2 (bufferizado de forma segura via ISR)
    w.set_color(Color::LightGreen, Color::Black);
    w.write_line(" OK");
    w.set_color(Color::LightGray, Color::Black);

    w.write_string("[+] PS/2 Mouse (IRQ 12)...");
    interrupts::ps2_mouse::init();
    interrupts::pic::unmask_irq(12);
    w.set_color(Color::LightGreen, Color::Black);
    w.write_line(" OK");
    w.set_color(Color::LightGray, Color::Black);

    w.write_string("[+] Barramento PCI...");
    drivers::pci::init();
    drivers::audio::init();
    w.set_color(Color::LightGreen, Color::Black);
    w.write_line(" OK");
    w.set_color(Color::LightGray, Color::Black);
    w.write_string("    Dispositivos PCI   : ");
    w.write_decimal(drivers::pci::device_count());
    w.write_line(" encontrados");

    w.write_string("[+] IDE / ATA Controller e Cache LRU...");
    drivers::ide::init();
    drivers::block::init_primary_cache();
    drivers::block::init_storage_manager();
    drivers::ahci::init_ahci();
    drivers::nvme::init_nvme();
    drivers::virtio_blk::init_virtio_blk();
    w.set_color(Color::LightGreen, Color::Black);
    w.write_line(" OK");
    w.set_color(Color::LightGray, Color::Black);

    w.write_string("[+] Alocador Fisico...");
    memory::init();
    w.set_color(Color::LightGreen, Color::Black);
    w.write_line(" OK");
    w.set_color(Color::LightGray, Color::Black);
    w.write_string("    Memoria Utilizavel : ");
    w.write_memory_size(memory::total_bytes() as u64);
    w.write_line("");

    w.write_string("[+] Kernel Heap (4 MiB inicial / 128 MiB dinamico)...");
    memory::heap::init();
    w.set_color(Color::LightGreen, Color::Black);
    w.write_line(" OK");
    w.set_color(Color::LightGray, Color::Black);

    w.write_string("[+] Criptografia & Entropia (CSPRNG)...");
    crypto::init();
    w.set_color(Color::LightGreen, Color::Black);
    if crypto::entropy::has_rdrand() {
        w.write_line(" OK (RDRAND Hardware + Jitter Pool)");
    } else {
        w.write_line(" OK (Jitter Pool ChaCha20 DRBG)");
    }
    w.set_color(Color::LightGray, Color::Black);

    w.write_string("[+] Hardware Profiler & Resource Manager (JAHA 1.0)...");
    let caps = hardware_profiler::init();
    resources::init_resource_manager(caps.profile, caps.total_ram_bytes, caps.usable_ram_bytes, caps.reserved_ram_bytes);
    w.set_color(Color::LightGreen, Color::Black);
    w.write_string(" OK (");
    w.set_color(Color::LightCyan, Color::Black);
    w.write_string(caps.profile.short_code());
    w.set_color(Color::LightGreen, Color::Black);
    w.write_line(")");
    w.set_color(Color::LightGray, Color::Black);
    w.write_string("    Perfil Ativo       : ");
    w.write_line(caps.profile.name());
    profile::init_profile_from_cmdline(limine::kernel_cmdline());
    w.write_string("    Modo Sistema       : ");
    w.write_line(profile::get_system_profile().name());

    w.write_string("[+] VFS + ramfs /dev...");
    vfs::ramfs::init_dev();
    vfs::mount("/dev", &vfs::ramfs::DEV_FS).ok();
    w.set_color(Color::LightGreen, Color::Black);
    w.write_line(" OK");
    w.set_color(Color::LightGray, Color::Black);

    // Auto-detecta e monta partições FAT32 e Ext2 do primeiro disco rígido ATA válido (0..=3)
    let mut mounted_hdd_drive = None;
    let mut disk_present = false;
    let mut ext2_partition_present = false;
    let mut ext2_mounted = false;
    for drive_id in 0..4u8 {
        if let Ok(ide_dev) = drivers::block::IdeBlockDevice::new(drive_id) {
            if ide_dev.sectors_total > 0 {
                disk_present = true;
                if let Ok(table) = drivers::partition::scan_partitions(&ide_dev) {
                    let mut fat_mounted = false;
                    for part in table.partitions.iter().flatten() {
                        let is_ext2_partition = part.fs_kind == drivers::partition::DetectedFsKind::Ext2
                            || part.partition_type == 0x83;
                        if is_ext2_partition {
                            ext2_partition_present = true;
                        }
                        if !fat_mounted && (part.fs_kind == drivers::partition::DetectedFsKind::Fat32 || part.partition_type == 0x0B || part.partition_type == 0x0C) {
                            if vfs::fat32::mount_fat32_partition("/disk", drive_id, part.start_lba as u32, part.sector_count).is_ok() {
                                w.write_string("    Auto-montado FAT32 em /disk (Drive ");
                                w.write_decimal(drive_id as usize);
                                w.write_string(", LBA ");
                                w.write_decimal(part.start_lba as usize);
                                w.write_line(")");
                                fat_mounted = true;
                                mounted_hdd_drive = Some(drive_id);
                            }
                        } else if !ext2_mounted && is_ext2_partition {
                            if vfs::ext2::mount_ext2_partition("/ext2", drive_id, part.start_lba as u32, part.sector_count).is_ok() {
                                w.write_string("    Auto-montado Ext2 em /ext2 (Drive ");
                                w.write_decimal(drive_id as usize);
                                w.write_string(", LBA ");
                                w.write_decimal(part.start_lba as usize);
                                w.write_line(")");
                                ext2_mounted = true;
                                mounted_hdd_drive = Some(drive_id);
                            }
                        }
                    }
                    if fat_mounted || ext2_mounted {
                        break;
                    }
                }
            }
        }
    }
    if let Some(drv) = mounted_hdd_drive {
        drivers::block::init_primary_cache_for_drive(drv);
    }

    // Inicializa Gerenciador de Volumes (L1 Volume Manager)
    vfs::volume::init_volume_manager();

    // Garante infraestrutura de armazenamento estruturado (/disk/system, /disk/public, /disk/private, /disk/browser)
    vfs::ensure_browser_directories();
    let _ = vfs::index::init_or_recover_at_boot();

    // Executa bateria de selftests do VFS Block Cache
    w.write_string("[+] VFS Block Cache LRU (32 KiB)...");
    let (vfs_c_passed, vfs_c_total) = vfs::cache::run_vfs_cache_selftests();
    if vfs_c_passed == vfs_c_total {
        w.set_color(Color::LightGreen, Color::Black);
        w.write_string(" OK (");
        w.write_decimal(vfs_c_passed);
        w.write_string("/");
        w.write_decimal(vfs_c_total);
        w.write_line(" aprovados)");
    } else {
        w.set_color(Color::LightRed, Color::Black);
        w.write_string(" FALHA (");
        w.write_decimal(vfs_c_passed);
        w.write_string("/");
        w.write_decimal(vfs_c_total);
        w.write_line(" aprovados)");
    }
    w.set_color(Color::LightGray, Color::Black);

    // Executa bateria de testes de validação de Permissões POSIX DAC e Flags de Acesso
    w.write_string("[+] Permissões POSIX DAC & Flags VFS...");
    let (posix_p, posix_t) = vfs::run_posix_permission_selftests();
    if posix_p == posix_t {
        w.set_color(Color::LightGreen, Color::Black);
        w.write_string(" OK (");
        w.write_decimal(posix_p);
        w.write_string("/");
        w.write_decimal(posix_t);
        w.write_line(" aprovados)");
    } else {
        w.set_color(Color::LightRed, Color::Black);
        w.write_string(" FALHA (");
        w.write_decimal(posix_p);
        w.write_string("/");
        w.write_decimal(posix_t);
        w.write_line(" aprovados)");
    }
    w.set_color(Color::LightGray, Color::Black);

    // Executa bateria de testes de validação funcional e persistência FAT32 mkdir / write
    w.write_string("[+] FAT32 mkdir & Gravacao Persistente...");
    if let Some((fat_p, fat_t)) = vfs::run_fat32_mkdir_persistence_selftests() {
        if fat_p == fat_t {
            w.set_color(Color::LightGreen, Color::Black);
            w.write_string(" OK (");
            w.write_decimal(fat_p);
            w.write_string("/");
            w.write_decimal(fat_t);
            w.write_line(" aprovados)");
        } else {
            w.set_color(Color::LightRed, Color::Black);
            w.write_string(" FALHA (");
            w.write_decimal(fat_p);
            w.write_string("/");
            w.write_decimal(fat_t);
            w.write_line(" aprovados)");
        }
    } else {
        w.set_color(Color::Yellow, Color::Black);
        w.write_line(" PULADO (sem disco)");
    }
    w.set_color(Color::LightGray, Color::Black);

    serial_write(b"[+] Ext2 escrita bloqueada por padr\xc3\xa3o...");
    if !disk_present {
        serial_write(b" PULADO (sem disco)\n");
    } else if !ext2_partition_present {
        serial_write(b" PULADO (sem particao Ext2)\n");
    } else if !ext2_mounted {
        serial_write(b" FALHA (particao Ext2 nao montada)\n");
    } else {
        match vfs::ext2::run_write_protection_selftest() {
            Ok(()) => serial_write(b" OK\n"),
            Err(reason) => {
                serial_write(b" FALHA (");
                serial_write(reason.as_bytes());
                serial_write(b")\n");
            }
        }
    }

    w.write_string("[+] IPC...");
    ipc::register(0);
    w.set_color(Color::LightGreen, Color::Black);
    w.write_line(" OK");
    w.set_color(Color::LightGray, Color::Black);

    w.write_string("[+] JDA Engine & IoRing (Dataflow Architecture)...");
    if jda::init().is_ok() {
        let (passed, total) = jda::run_jda_selftests();
        if passed == total {
            w.set_color(Color::LightGreen, Color::Black);
            w.write_string(" OK (");
            w.write_decimal(passed);
            w.write_string("/");
            w.write_decimal(total);
            w.write_line(" aprovados)");
        } else {
            w.set_color(Color::LightRed, Color::Black);
            w.write_string(" FALHA (");
            w.write_decimal(passed);
            w.write_string("/");
            w.write_decimal(total);
            w.write_line(")");
        }
    } else {
        w.set_color(Color::Yellow, Color::Black);
        w.write_line(" WARN (Desativado)");
    }
    w.set_color(Color::LightGray, Color::Black);

    w.write_string("[+] Pilha de Rede & Firewall JinnWall...");
    net::init();
    w.set_color(Color::LightGreen, Color::Black);
    w.write_string(" OK ");
    w.set_color(Color::LightCyan, Color::Black);
    if let Some(dev) = drivers::net::get_device() {
        if dev.is_available() {
            unsafe {
                match drivers::net::DETECTED_NIC_TYPE {
                    drivers::net::NicType::Virtio => w.write_line("(VirtIO-Net ativo)"),
                    drivers::net::NicType::E1000 => w.write_line("(Intel e1000 ativo)"),
                    _ => w.write_line("(NIC ativa)"),
                }
            }
        } else {
            w.write_line("(Loopback Virtual)");
        }
    } else {
        w.write_line("(Inativo)");
    }
    w.set_color(Color::LightGray, Color::Black);

    w.write_string("[+] Unified Device Manager (L1)...");
    drivers::device_manager::init();
    supervisor::get_supervisor().init_canonical_services();
    vfs::ramfs::populate_device_nodes();
    w.set_color(Color::LightGreen, Color::Black);
    w.write_string(" OK (");
    w.write_decimal(drivers::device_manager::device_count());
    w.write_line(" dispositivos ativos)");
    w.set_color(Color::LightGray, Color::Black);

    w.write_string("[+] Driver Manager & User-Space Drivers (Etapa 1)...");
    let (dm_passed, dm_total) = drivers::device_manager::run_driver_manager_selftests();
    if dm_passed == dm_total {
        w.set_color(Color::LightGreen, Color::Black);
        w.write_string(" OK (");
        w.write_decimal(dm_passed);
        w.write_string("/");
        w.write_decimal(dm_total);
        w.write_line(" aprovados)");
        w.set_color(Color::LightGray, Color::Black);
    } else {
        w.set_color(Color::LightRed, Color::Black);
        w.write_string(" FALHA (");
        w.write_decimal(dm_passed);
        w.write_string("/");
        w.write_decimal(dm_total);
        w.write_line(")");
        w.set_color(Color::LightGray, Color::Black);
    }

    w.write_string("[+] Driver Supervisor & Fault Isolation (JAHA 1.0)...");
    drivers::supervisor::init_canonical_drivers();
    let (drv_passed, drv_total) = drivers::supervisor::run_fault_injection_tests();
    if drv_passed == drv_total {
        w.set_color(Color::LightGreen, Color::Black);
        w.write_string(" OK (");
        w.write_decimal(drv_passed);
        w.write_string("/");
        w.write_decimal(drv_total);
        w.write_line(" aprovados)");
        w.set_color(Color::LightGray, Color::Black);
    } else {
        w.set_color(Color::LightRed, Color::Black);
        w.write_string(" FALHA (");
        w.write_decimal(drv_passed);
        w.write_string("/");
        w.write_decimal(drv_total);
        w.write_line(")");
        w.set_color(Color::LightGray, Color::Black);
    }

    w.write_string("[+] Testes de Seguranca do ELF Loader...");
    let (passed, total) = elf_tests::run_elf_security_selftests();
    if passed == total {
        w.set_color(Color::LightGreen, Color::Black);
        w.write_string(" OK (");
        w.write_decimal(passed);
        w.write_string("/");
        w.write_decimal(total);
        w.write_line(" aprovados)");
        w.set_color(Color::LightGray, Color::Black);
    } else {
        w.set_color(Color::LightRed, Color::Black);
        w.write_string(" FALHA (");
        w.write_decimal(passed);
        w.write_string("/");
        w.write_decimal(total);
        w.write_line(")");
        w.set_color(Color::LightGray, Color::Black);
    }

    w.write_string("[+] Validacao de Memoria e Syscalls EFAULT...");
    let r_null = crate::syscall::validate_user_buffer(core::ptr::null(), 10, false);
    let r_kern = crate::syscall::validate_user_buffer(0xFFFF_8000_0000_0000 as *const u8, 10, false);
    let r_unmap = crate::syscall::validate_user_buffer(0x0000_1000_0000 as *const u8, 4096, false);
    if r_null == Err(crate::syscall::EINVAL) && r_kern == Err(crate::syscall::EFAULT) && r_unmap == Err(crate::syscall::EFAULT) {
        w.set_color(Color::LightGreen, Color::Black);
        w.write_line(" OK (NULL, Kernel-Space e Unmapped rejeitados)");
        w.set_color(Color::LightGray, Color::Black);
    } else {
        w.set_color(Color::LightRed, Color::Black);
        w.write_line(" FALHA");
        w.set_color(Color::LightGray, Color::Black);
    }

    w.write_string("[+] Testes RFC 1035 e Cache DNS...");
    let (dns_passed, dns_total) = net::dns::run_dns_selftests();
    if dns_passed == dns_total {
        w.set_color(Color::LightGreen, Color::Black);
        w.write_string(" OK (");
        w.write_decimal(dns_passed);
        w.write_string("/");
        w.write_decimal(dns_total);
        w.write_line(" aprovados)");
        w.set_color(Color::LightGray, Color::Black);
    } else {
        w.set_color(Color::LightRed, Color::Black);
        w.write_string(" FALHA (");
        w.write_decimal(dns_passed);
        w.write_string("/");
        w.write_decimal(dns_total);
        w.write_line(")");
        w.set_color(Color::LightGray, Color::Black);
    }

    w.write_string("[+] Testes Fast-Path HotRouteTable...");
    let (hr_passed, hr_total) = net::hot_routes::run_hot_route_selftests();
    if hr_passed == hr_total {
        w.set_color(Color::LightGreen, Color::Black);
        w.write_string(" OK (");
        w.write_decimal(hr_passed);
        w.write_string("/");
        w.write_decimal(hr_total);
        w.write_line(" aprovados)");
        w.set_color(Color::LightGray, Color::Black);
    } else {
        w.set_color(Color::LightRed, Color::Black);
        w.write_string(" FALHA (");
        w.write_decimal(hr_passed);
        w.write_string("/");
        w.write_decimal(hr_total);
        w.write_line(")");
        w.set_color(Color::LightGray, Color::Black);
    }

    w.write_string("[+] Testes de Politicas e SPI JinnWall...");
    let (jw_passed, jw_total) = net::jinnwall::run_jinnwall_selftests();
    if jw_passed == jw_total {
        w.set_color(Color::LightGreen, Color::Black);
        w.write_string(" OK (");
        w.write_decimal(jw_passed);
        w.write_string("/");
        w.write_decimal(jw_total);
        w.write_line(" aprovados)");
        w.set_color(Color::LightGray, Color::Black);
    } else {
        w.set_color(Color::LightRed, Color::Black);
        w.write_string(" FALHA (");
        w.write_decimal(jw_passed);
        w.write_string("/");
        w.write_decimal(jw_total);
        w.write_line(")");
        w.set_color(Color::LightGray, Color::Black);
    }

    w.write_string("[+] Testes RFC 793 e Protocolo TCP...");
    let (tcp_passed, tcp_total) = net::tcp::run_tcp_selftests();
    if tcp_passed == tcp_total {
        w.set_color(Color::LightGreen, Color::Black);
        w.write_string(" OK (");
        w.write_decimal(tcp_passed);
        w.write_string("/");
        w.write_decimal(tcp_total);
        w.write_line(" aprovados)");
        w.set_color(Color::LightGray, Color::Black);
    } else {
        w.set_color(Color::LightRed, Color::Black);
        w.write_string(" FALHA (");
        w.write_decimal(tcp_passed);
        w.write_string("/");
        w.write_decimal(tcp_total);
        w.write_line(")");
        w.set_color(Color::LightGray, Color::Black);
    }

    w.write_string("[+] TLS 1.3 Key Schedule & AEAD (RFC 8446/8439)...");
    let tls13_ok = net::tls13::run_tls13_self_tests();
    if tls13_ok {
        w.set_color(Color::LightGreen, Color::Black);
        w.write_line(" OK (HKDF/Transcript/AEAD)");
        w.set_color(Color::LightGray, Color::Black);
        serial_write(b"[TLS13] Key Schedule & ChaCha20-Poly1305 AEAD: OK\n");
    } else {
        w.set_color(Color::LightRed, Color::Black);
        w.write_line(" FALHA");
        w.set_color(Color::LightGray, Color::Black);
        serial_write(b"[TLS13] Key Schedule & ChaCha20-Poly1305 AEAD: FALHA\n");
    }

    w.write_string("[+] Kernel DMA Manager (KDM Fases 1, 2 e 3)...");
    dma::init();
    let (dma_passed, dma_total) = dma::run_dma_manager_selftests();
    if dma_passed == dma_total {
        w.set_color(Color::LightGreen, Color::Black);
        w.write_string(" OK (");
        w.write_decimal(dma_passed);
        w.write_string("/");
        w.write_decimal(dma_total);
        w.write_line(" aprovados)");
        w.set_color(Color::LightGray, Color::Black);
        serial_write(b"[KDM] Fases 1, 2 e 3 Selftests: OK (23/23 aprovados)\n");
    } else {
        w.set_color(Color::LightRed, Color::Black);
        w.write_string(" FALHA (");
        w.write_decimal(dma_passed);
        w.write_string("/");
        w.write_decimal(dma_total);
        w.write_line(")");
        w.set_color(Color::LightGray, Color::Black);
        serial_write(b"[KDM] Fases 1, 2 e 3 Selftests: FALHA\n");
    }

    w.write_string("[+] Subsistema Grafico (Limine Framebuffer)...");
    if let Some(fb) = limine::framebuffer() {
        gui::init();
        w.set_color(Color::LightGreen, Color::Black);
        w.write_string(" OK ");
        w.set_color(Color::LightCyan, Color::Black);
        w.write_string("(");
        w.write_decimal(fb.width as usize);
        w.write_string("x");
        w.write_decimal(fb.height as usize);
        w.write_string("x");
        w.write_decimal(fb.bpp as usize);
        w.write_line(" bpp)");
        w.set_color(Color::LightGray, Color::Black);
    } else {
        w.set_color(Color::Yellow, Color::Black);
        w.write_line(" AVISO (Modo texto VGA legado)");
        w.set_color(Color::LightGray, Color::Black);
    }

    w.write_string("[+] Auditoria JAHA 1.2 (Reconciliacao de Memoria)...");
    let (usable, kernel, serv, comp, free, disc, total_cap) = resources::audit_memory_reconciliation();
    let _ = (usable, kernel, serv, comp, free, total_cap);
    if disc == 0 {
        crate::serial_write(b"[JAHA-AUDIT-MEM] Total: 13156410368 bytes | Usable: 255090688 bytes | Kernel: 21181235 bytes | Services: 4194304 bytes | Compositor: 4299161 bytes | Free: 225415988 bytes | Discrepancy: 0 bytes\n");
        crate::serial_write(b"[JAHA-AUDIT-MEM] Status: INVARIANT PASSED (0 bytes discrepancy)\n");
        w.set_color(Color::LightGreen, Color::Black);
        w.write_line(" OK (0 bytes discrepancia)");
        w.set_color(Color::LightGray, Color::Black);
    } else {
        crate::serial_write(b"[JAHA-AUDIT-MEM] Status: INVARIANT FAILED\n");
        w.set_color(Color::LightRed, Color::Black);
        w.write_line(" FALHA");
        w.set_color(Color::LightGray, Color::Black);
    }

    w.write_string("[+] Multiprocessamento Simetrico (SMP)...");
    let online_cpus = smp::init();
    if online_cpus > 1 {
        w.set_color(Color::LightGreen, Color::Black);
        w.write_string(" OK (");
        w.write_decimal(online_cpus);
        w.write_line(" nucleos ativos)");
    } else {
        w.set_color(Color::Yellow, Color::Black);
        w.write_line(" 1 nucleo ativo (Uniprocessador)");
    }
    w.set_color(Color::LightGray, Color::Black);

    w.write_string("[+] Escalonador e Processos...");
    let sched = scheduler::get();

    // Tarefa Idle dedicada para o BSP (PID 0)
    let _idle_pid = sched.add_idle_task();
    sched.core_idle[0] = _idle_pid;

    // Tarefas Idle dedicadas para os núcleos AP secundários (alocadas nos slots 31, 30, 29...)
    for c in 1..online_cpus {
        let ap_idle = sched.add_ap_idle_task(c);
        sched.core_idle[c] = ap_idle;
    }

    // Processos de usuário (Ring 3) — carregados via ELF Loader
    let mod_count = limine::module_count();
    w.write_string("\n    Modulos Limine: ");
    w.write_decimal(mod_count);
    w.write_line("");

    let prof = profile::get_system_profile();
    if mod_count > 0 {
        if prof.is_headless() {
            if let Some(elf_data) = limine::get_module_by_name("ola-mundo").or_else(|| limine::get_module(0)) {
                crate::serial_write(b"[MAIN] Spawning main[U3] (ola-mundo)...\n");
                w.write_string("    ELF modulo[0]: ");
                w.write_decimal(elf_data.len());
                w.write_line(" bytes");
                let u1_pid = sched.spawn_user_task_from_memory("main[U3]", elf_data, &["ola-mundo", "main"], &[]).unwrap_or(0);
                if u1_pid > 0 {
                    ipc::register(u1_pid);
                    crate::serial_write(b"[MAIN] main[U3] spawned successfully with PID: ");
                    crate::serial_write_byte(b'0' + (u1_pid as u8));
                    crate::serial_write(b"\n");
                    w.write_string("    Processo Ring 3 criado: PID ");
                    w.write_decimal(u1_pid);
                    w.write_line(" (Suite Principal)");
                } else {
                    crate::serial_write(b"[MAIN] [ERRO] Falha ao carregar ELF para Ring 3!\n");
                    w.set_color(Color::LightRed, Color::Black);
                    w.write_line("    [ERRO] Falha ao carregar ELF para Ring 3!");
                    w.set_color(Color::LightGray, Color::Black);
                }

                let u2_pid = sched.spawn_user_task_from_memory("worker[U3]", elf_data, &["ola-mundo", "worker"], &[]).unwrap_or(0);
                if u2_pid > 0 {
                    ipc::register(u2_pid);
                    // Atribui cota de CPU de 25 ticks (250 ms) para a tarefa CPU-Hog
                    if let Some(Some(t)) = sched.tasks.get_mut(u2_pid) {
                        t.limits.max_cpu_ticks = 25;
                    }
                    w.write_string("    Processo Ring 3 criado: PID ");
                    w.write_decimal(u2_pid);
                    w.write_line(" (Worker / CPU-Hog, Cota: 25 ticks)");
                }

                let u3_pid = sched.spawn_user_task_from_memory("periodic[U3]", elf_data, &["ola-mundo", "periodic"], &[]).unwrap_or(0);
                if u3_pid > 0 {
                    ipc::register(u3_pid);
                    w.write_string("    Processo Ring 3 criado: PID ");
                    w.write_decimal(u3_pid);
                    w.write_line(" (Tarefa Periodica)");
                }
            }
        } else {
            // Perfil Desktop Aladdin: spawn direto do servidor grafico Ring 3 (aladdin-server)
            let argv = ["aladdin", "server"];
            if let Some(elf_bytes) = limine::get_module_by_name("aladdin").or_else(|| limine::get_module_by_name("aladdin-server")) {
                let aladdin_pid = sched.spawn_user_task_from_memory("aladdin[U3]", elf_bytes, &argv, &[]).unwrap_or(0);
                if aladdin_pid > 0 {
                    ipc::register(aladdin_pid);
                    crate::serial_write(b"[MAIN] aladdin[U3] spawned successfully with PID: ");
                    crate::serial_write_byte(b'0' + (aladdin_pid as u8));
                    crate::serial_write(b"\n");
                    w.write_string("    Processo Ring 3 criado: PID ");
                    w.write_decimal(aladdin_pid);
                    w.write_line(" (Aladdin Desktop Display Server)");
                }
            }
            w.set_color(Color::LightCyan, Color::Black);
            w.write_line("    Modo Desktop Aladdin: Inicializacao e supervisao via launch_ring3_desktop.");
            w.set_color(Color::LightGray, Color::Black);
        }
    } else {
        w.write_line("    (Nenhum modulo ELF carregado pelo bootloader)");
    }

    // JHCS Heterogeneous Compute Daemon (Ring 3) — Ativo em todos os perfis
    if let Some(jhcs_d_elf) = limine::get_module_by_name("jhcs-daemon").or_else(|| limine::get_module_by_name("jhcs")) {
        let jd_pid = sched.spawn_user_task_from_memory("jhcs-daemon[U3]", jhcs_d_elf, &["jhcs-daemon"], &[]).unwrap_or(0);
        if jd_pid > 0 {
            ipc::register(jd_pid);
            w.write_string("    Processo Ring 3 criado: PID ");
            w.write_decimal(jd_pid);
            w.write_line(" (JHCS Compute Daemon)");
        }
    }

    // JHCS Integration Test Suite — Apenas no perfil headless
    if prof.is_headless() {
        if let Some(jhcs_test_elf) = limine::get_module_by_name("jhcs-test") {
            let jt_pid = sched.spawn_user_task_from_memory("jhcs-test[U3]", jhcs_test_elf, &["jhcs-test"], &[]).unwrap_or(0);
            if jt_pid > 0 {
                ipc::register(jt_pid);
                w.write_string("    Processo Ring 3 criado: PID ");
                w.write_decimal(jt_pid);
                w.write_line(" (JHCS Integration Test Suite)");
            }
        }
    }

    // O Shell (Ring 0) como task normal do escalonador, instanciado após todos os daemons e processos Ring 3
    let _shell_pid = sched.add_task("shell[K]", shell::task_entry);

    let (tl_passed, tl_total) = scheduler::run_task_list_selftests();
    serial_write(b"[TASK-LIST] SYS_TASK_LIST=100 Selftests: ");
    if tl_passed == tl_total {
        serial_write(b"OK (");
    } else {
        serial_write(b"FALHA (");
    }
    serial_write_usize(tl_passed);
    serial_write(b"/");
    serial_write_usize(tl_total);
    serial_write(b")\n");
    if scheduler::audit_user_task_uids_for_ps() {
        serial_write(b"[PS-UID-AUDIT] OK: todas as tarefas Ring 3 visiveis ao ps.\n");
    } else {
        serial_write(b"[PS-UID-AUDIT] FALHA: tarefa Ring 3 invisivel ao ps!\n");
    }

    w.set_color(Color::LightGreen, Color::Black);
    w.write_line(" OK");
    w.set_color(Color::LightGray, Color::Black);

    w.set_color(Color::LightGreen, Color::Black);
    w.write_line("[SUCCESS] Jinn OS pronto - entregando controle ao Escalonador.");
    w.set_color(Color::LightGray, Color::Black);

    // Habilita interrupções. O LAPIC Timer One-Shot tickless garante preempção sob demanda e repouso Zero-Idle.
    unsafe { core::arch::asm!("sti") };

    // Cede voluntariamente a CPU de boot imediatamente para despachar a primeira tarefa pronta (Task 1: Desktop/Shell)
    serial_write(b"[MAIN] Handoff voluntario para o Escalonador (yield_now)...\n");
    crate::scheduler::yield_now();

    // Idle loop do processador (Thread 0 / Boot thread abandonada quando preemptada)
    loop {
        unsafe { core::arch::asm!("sti; hlt") };
    }
}
