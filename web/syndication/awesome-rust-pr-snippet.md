## Proposed entry

* [Jinn OS](https://github.com/GeovaneEstanislau/Jinn_Project) — Experimental x86_64 operating-system project in Rust with a `#![no_std]` kernel and Ring 3 applications. ([Project overview](https://jinn-os.dev.br/what-is-jinn/))

## Suggested category

Operating systems / OS development

## Submission notes

- Draft only; submit after checking the target list's contribution rules and current CI.
- Describe the project as experimental, not production-ready or formally verified.
- Do not claim AVX state preservation: current FXSAVE64 context state does not preserve AVX YMM upper halves.
- Do not attribute the separate `jhcs-rs` project's internals or APIs to this repository without a pinned source reference.
