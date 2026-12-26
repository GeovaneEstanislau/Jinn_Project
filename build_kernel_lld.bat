@echo off
set RUSTUP_TOOLCHAIN=nightly-x86_64-pc-windows-msvc
set RUSTFLAGS=-C linker-flavor=ld.lld
"%USERPROFILE%\.cargo\bin\cargo.exe" build --release --target x86_64-unknown-none -Zbuild-std=core,alloc > build_kernel.log 2>&1
echo EXIT=%ERRORLEVEL% >> build_kernel.log
