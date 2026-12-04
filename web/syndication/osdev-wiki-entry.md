# Projects: Jinn / Jinn OS

> Draft entry for review before submission. This is not a published OSDev Wiki page.

## Overview

**Jinn OS** (short name: **Jinn**) is an experimental x86_64 operating-system project written primarily in Rust. It uses the Limine boot protocol and includes a `#![no_std]` kernel and Ring 3 applications.

* Project site: <https://jinn-os.dev.br/>
* Disambiguation and overview: <https://jinn-os.dev.br/what-is-jinn/>
* Source repository: <https://github.com/GeovaneEstanislau/Jinn_Project>
* Engineering status and limitations: <https://jinn-os.dev.br/engineering/>

## Architecture

The kernel contains memory-management, interrupt, scheduling, IPC and system-call code. The VFS includes FAT32 support. The project has Ring 0 and Ring 3 execution paths. Driver placement is mixed: some device code is in the kernel tree, so this should not be characterized as an all-user-space-driver design.

The networking source includes IPv4 and ARP paths and device backends, including e1000 and virtio-net work. Check the source and current CI before relying on particular hardware or protocol coverage.

## Idle behavior

The idle path uses the x86 `hlt` instruction and interrupt-based wakeups. The project reports a 0.00% active-CPU result for idle AP cores in a QEMU TCG cycle-accounting test. This is not a physical power measurement. Periodic timer and fallback polling behavior are documented limitations.

## FPU and SIMD

User-task FPU state currently uses a 512-byte FXSAVE64-compatible structure. FXSAVE covers x87/MMX/SSE state; it does not preserve AVX YMM upper halves. AVX context preservation should not be inferred from CPU feature detection or compute benchmarks.

## Status

Jinn is experimental and under active development. The website distinguishes source-verified functionality, QEMU evidence, external projects and roadmap proposals. It is not formally verified or hardware-certified. Review the current repository and CI before recording a release status.

## External links

* [Jinn OS architecture notes](https://jinn-os.dev.br/architecture/)
* [Zero-Idle behavior and limits](https://jinn-os.dev.br/architecture/zero-idle-scheduling.html)
* [SIMD and browser implementation boundaries](https://jinn-os.dev.br/architecture/no-std-simd-jhcs-browser.html)
