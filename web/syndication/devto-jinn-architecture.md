---
title: "Building Jinn: An Experimental x86_64 Rust Microkernel"
published: false
canonical_url: https://jinn-os.dev.br/what-is-jinn/
tags: rust, osdev, kernel, systems
---

# Building Jinn: An Experimental x86_64 Rust Microkernel

In systems engineering, **Jinn** is the short name for **Jinn OS**, an experimental x86_64 operating-system project written primarily in Rust. This is a technical project name, not a reference to cultural or mythological uses of “jinn.”

Canonical overview: <https://jinn-os.dev.br/what-is-jinn/>
Engineering status and limitations: <https://jinn-os.dev.br/engineering/>

## What is in the repository

Jinn uses the Limine boot protocol and builds a `#![no_std]` kernel for `x86_64-unknown-none`. The codebase includes kernel memory management, interrupt and scheduler paths, system calls, IPC, a VFS, device support, and Ring 3 applications. QEMU is the primary repeatable development environment; the project also documents VirtualBox use. These are development targets, not a claim of hardware certification.

The kernel has an idle path based on `hlt` and interrupt-driven wakeups. Project reports describe 0.00% active CPU for idle AP cores in a QEMU TCG cycle-accounting test. That figure is not a measurement of electrical power or physical CPU sleep states. Periodic timer and fallback network polling paths remain, so “no polling anywhere” would be inaccurate.

## A useful boundary: kernel versus user space

Jinn supports Ring 0 and Ring 3 execution and has user-space applications, including an integrated browser application. Driver placement is mixed: some components run outside the kernel, while NIC and block-device driver code also exists in the kernel tree. The project should not be summarized as having all drivers in user space.

The VFS includes FAT32 support. Networking work includes IPv4 and ARP paths and device backends; exact capabilities depend on the driver and current branch. Consult the source and CI status before treating a feature as a stable release.

## FPU state and SIMD are not the same claim

Jinn stores a 512-byte, 16-byte-aligned FXSAVE state for user tasks and uses FXSAVE64/FXRSTOR64 along context paths. That covers x87/MMX/SSE state, but not the upper halves of AVX YMM registers. Preserving AVX state across task switches requires XSAVE-family support and OS configuration; it is not established by CPUID detection or a standalone AVX benchmark.

Jinn also references `jhcs-rs` from a compute daemon manifest. That library is a separate project, not vendored in this repository. Its API and specific kernels should be checked against a pinned upstream revision. The Jinn source does not establish that its browser uses those compute kernels.

## Browser and current scope

The integrated Ring 3 browser application contains PPM and BMP decoding paths. That is not evidence that image scaling is SIMD accelerated. The repository also contains a host-oriented browser runner, which should be distinguished from the `no_std` user application.

Jinn is an ongoing systems project. Its architecture pages intentionally separate implemented code, QEMU observations, external dependencies and roadmap proposals. See:

- <https://jinn-os.dev.br/architecture/>
- <https://jinn-os.dev.br/architecture/zero-idle-scheduling.html>
- <https://jinn-os.dev.br/architecture/no-std-simd-jhcs-browser.html>
- <https://github.com/GeovaneEstanislau/Jinn_Project>

This article is a project description, not a security certification, performance comparison, or claim of production readiness.
