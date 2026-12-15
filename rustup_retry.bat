@echo off
set RUSTUP_DIST_SERVER=https://static.rust-lang.org
"%USERPROFILE%\.cargo\bin\rustup.exe" toolchain install nightly --profile default > rustup_retry.log 2>&1
echo INSTALL_EXIT=%ERRORLEVEL% >> rustup_retry.log
