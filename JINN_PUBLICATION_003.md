# JINN_PUBLICATION_003.md

## 1. Current Branch & Status
- **Branch:** `wip/responsible-alpha-distribution`
- **Synced with Remote:** Up to date with `origin/wip/responsible-alpha-distribution`.
- **Latest Commits:**
  - `700293d` — `docs(web): publish three validated Jinn technical articles`
  - `5a03cd1` — `feat(web): update Jinn portal and engineering pages`

## 2. Kernel Isolation & Uncommitted Changes
- **Modified files (kept isolated / blocked from commit):**
  - `jinn.iso`
  - `src/drivers/block.rs`
  - `src/drivers/ide.rs`
  - `src/syscall.rs`
  - `src/vfs/fat32.rs`
  - `web/artigos/jinn-continuity-architecture-investigation.html`
- **Reason:** Kernel changes are kept isolated to maintain stability of the distribution branch (`wip/responsible-alpha-distribution`) focused on web assets, documentation, and portal updates.

## 3. Build & Compilation Status
- **GNU Target Build:** `cargo +nightly-x86_64-pc-windows-gnu check "-Zbuild-std=core,alloc" --target x86_64-unknown-none` currently fails at linking the build script of `compiler_builtins` (`ld: cannot find -lmingwex / -lkernel32 / crtend.o`).

## 4. Next Steps / Action Items
1. Review modified kernel/VFS files and decide whether to commit them separately in dedicated feature branches or consolidate.
2. Prepare Pull Request from `wip/responsible-alpha-distribution` to `main` to trigger the GitHub Actions deploy workflow (`deploy-pages.yml`) for `https://jinn-os.dev.br`.
