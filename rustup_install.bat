@echo off
"%USERPROFILE%\.cargo\bin\rustup.exe" toolchain install nightly --profile default > rustup_install.log 2>&1
echo INSTALL_EXIT=%ERRORLEVEL% >> rustup_install.log
"%USERPROFILE%\.cargo\bin\rustup.exe" component add rust-src llvm-tools-preview --toolchain nightly >> rustup_install.log 2>&1
echo COMP_EXIT=%ERRORLEVEL% >> rustup_install.log
"%USERPROFILE%\.cargo\bin\rustup.exe" default nightly >> rustup_install.log 2>&1
echo DEFAULT_EXIT=%ERRORLEVEL% >> rustup_install.log
