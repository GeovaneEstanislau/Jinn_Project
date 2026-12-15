@echo off
"%USERPROFILE%\.cargo\bin\rustup.exe" toolchain uninstall nightly > rustup_fix.log 2>&1
"%USERPROFILE%\.cargo\bin\rustup.exe" toolchain install nightly --profile default >> rustup_fix.log 2>&1
"%USERPROFILE%\.cargo\bin\rustup.exe" component add rust-src llvm-tools-preview --toolchain nightly >> rustup_fix.log 2>&1
echo EXIT=%ERRORLEVEL% >> rustup_fix.log
