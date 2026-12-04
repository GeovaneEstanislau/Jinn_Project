# Launch copy drafts

These are drafts only; do not post without review of current branch and CI status.

## Hacker News — Show HN

**Title:** Show HN: Jinn OS — an experimental x86_64 Rust microkernel

**Text:** I’m building Jinn OS, an experimental x86_64 operating-system project in Rust with a `#![no_std]` kernel, Limine boot, Ring 3 applications, IPC, a FAT32 VFS and early IPv4/ARP networking. The repository has QEMU development workflows and an engineering page that separates measured behavior from roadmap claims. I’d appreciate feedback on the architecture and test approach.

Project overview: https://jinn-os.dev.br/what-is-jinn/
Engineering details: https://jinn-os.dev.br/engineering/
Source: https://github.com/GeovaneEstanislau/Jinn_Project

## r/osdev

**Title:** Jinn OS: experimental x86_64 microkernel in Rust — looking for architecture feedback

**Text:** I’m working on Jinn OS, a Limine-booted x86_64 kernel in Rust `#![no_std]`. The codebase has Ring 0/Ring 3 paths, scheduling and IPC experiments, FAT32 VFS support, and early network drivers/protocol code. Some drivers are still in kernel space; this is not a claim of a pure user-space-driver architecture. The site includes implementation notes and current limitations. Feedback on the design and test evidence is welcome.

Overview: https://jinn-os.dev.br/what-is-jinn/
Architecture: https://jinn-os.dev.br/architecture/
Repository: https://github.com/GeovaneEstanislau/Jinn_Project

## r/rust

**Title:** Jinn OS: an experimental `#![no_std]` x86_64 Rust operating-system project

**Text:** I’m building Jinn OS in Rust for `x86_64-unknown-none`, booting through Limine and testing in QEMU. The project includes a kernel, Ring 3 applications and browser work. I’ve documented a key SIMD limitation: current FXSAVE64 context state covers SSE but not AVX YMM upper halves. I’d welcome feedback on the Rust and kernel architecture.

Overview: https://jinn-os.dev.br/what-is-jinn/
SIMD implementation notes: https://jinn-os.dev.br/architecture/no-std-simd-jhcs-browser.html
Repository: https://github.com/GeovaneEstanislau/Jinn_Project
