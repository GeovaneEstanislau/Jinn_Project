@echo off
"%USERPROFILE%\.cargo\bin\cargo.exe" build --release --target x86_64-unknown-none -Zbuild-std=core,alloc > build_kernel.log 2>&1
echo EXIT=%ERRORLEVEL% >> build_kernel.log
