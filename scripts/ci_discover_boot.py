#!/usr/bin/env python3
"""Capture a QEMU boot log without asserting unverified serial markers."""

import argparse
import os
import socket
import subprocess
import time
from pathlib import Path


def take_screenshot(monitor_path: Path, screenshot_path: Path) -> None:
    deadline = time.monotonic() + 10
    while not monitor_path.exists() and time.monotonic() < deadline:
        time.sleep(0.1)
    if not monitor_path.exists():
        raise RuntimeError(f"QEMU monitor socket was not created: {monitor_path}")

    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as monitor:
        monitor.settimeout(3)
        monitor.connect(str(monitor_path))
        monitor.recv(4096)
        monitor.sendall(f"screendump {screenshot_path}\n".encode())
        time.sleep(0.5)
        monitor.sendall(b"quit\n")


def kvm_accessible() -> bool:
    device = Path("/dev/kvm")
    if not device.exists():
        print("Accelerator: TCG (/dev/kvm not present)")
        return False
    try:
        descriptor = os.open(device, os.O_RDWR | os.O_NONBLOCK)
    except OSError as error:
        print(f"Accelerator: TCG (/dev/kvm unavailable: {error})")
        return False
    os.close(descriptor)
    print("Accelerator: KVM")
    return True


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--iso", type=Path, default=Path("jinn.iso"))
    parser.add_argument("--disk", type=Path, default=Path("disk.img"))
    parser.add_argument("--serial", type=Path, default=Path("serial-discovery.log"))
    parser.add_argument("--monitor", type=Path, default=Path("qemu-monitor.sock"))
    parser.add_argument("--screenshot", type=Path, default=Path("discovery.ppm"))
    parser.add_argument("--timeout", type=int, default=240)
    parser.add_argument("--idle-seconds", type=int, default=25)
    args = parser.parse_args()

    for path in (args.iso, args.disk):
        if not path.is_file():
            raise FileNotFoundError(f"Required QEMU input is missing: {path}")
    for path in (args.serial, args.monitor, args.screenshot):
        path.parent.mkdir(parents=True, exist_ok=True)
    if args.monitor.exists():
        raise FileExistsError(f"Refusing to overwrite monitor socket path: {args.monitor}")
    args.serial.write_bytes(b"")

    qemu = [
        "qemu-system-x86_64",
        "-boot", "order=d",
        "-cdrom", str(args.iso.resolve()),
        "-drive", f"file={args.disk.resolve()},format=raw,index=0,media=disk",
        "-m", "512M",
        "-display", "none",
        "-serial", f"file:{args.serial.resolve()}",
        "-monitor", f"unix:{args.monitor.resolve()},server=on,wait=off",
        "-no-reboot",
        "-vga", "std",
    ]
    qemu.extend(["-enable-kvm"] if kvm_accessible() else ["-accel", "tcg"])

    started = time.monotonic()
    last_size = 0
    last_change = started
    reason = "timeout"
    process = None
    with open("qemu-discovery.stderr.log", "wb") as stderr:
        process = subprocess.Popen(qemu, stdout=subprocess.DEVNULL, stderr=stderr)
        try:
            while time.monotonic() - started < args.timeout:
                status = process.poll()
                if status is not None:
                    stderr.flush()
                    details = Path("qemu-discovery.stderr.log").read_text(encoding="utf-8")
                    raise RuntimeError(
                        f"QEMU exited before discovery ended (exit code {status}).\n"
                        f"QEMU stderr:\n{details}"
                    )

                size = args.serial.stat().st_size
                now = time.monotonic()
                if size != last_size:
                    last_size = size
                    last_change = now
                elif size > 0 and now - last_change >= args.idle_seconds:
                    reason = "serial output idle"
                    break
                time.sleep(1)
        finally:
            if process.poll() is None:
                try:
                    take_screenshot(args.monitor, args.screenshot.resolve())
                finally:
                    try:
                        process.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        process.terminate()
                        process.wait(timeout=5)

    elapsed = time.monotonic() - started
    print(f"Discovery ended after {elapsed:.1f}s: {reason}")
    print(f"Full serial log: {args.serial}")
    print(f"Screenshot (PPM): {args.screenshot}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
