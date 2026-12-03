#!/usr/bin/env python3
"""Run one Jinn OS QEMU boot scenario and verify real serial markers."""

import argparse
import json
import os
import socket
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path


READY_MARKER = "[SUCCESS] Jinn OS pronto - entregando controle ao Escalonador."
FAT32_OK = "OK (5/5 aprovados)"
FAT32_SKIP = "PULADO (sem disco)"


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


def take_screenshot(monitor_path: Path, screenshot_path: Path) -> None:
    deadline = time.monotonic() + 10
    while not monitor_path.exists() and time.monotonic() < deadline:
        time.sleep(0.1)
    if not monitor_path.exists():
        print(f"Monitor socket unavailable: {monitor_path}")
        return
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as monitor:
            monitor.settimeout(3)
            monitor.connect(str(monitor_path))
            monitor.recv(4096)
            monitor.sendall(f"screendump {screenshot_path}\n".encode())
            time.sleep(0.5)
    except OSError as error:
        print(f"Screenshot unavailable: {error}")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--scenario", required=True)
    parser.add_argument("--memory", required=True)
    parser.add_argument("--iso", type=Path, required=True)
    parser.add_argument("--disk", type=Path)
    parser.add_argument("--timeout", type=int, default=240)
    parser.add_argument("--idle-seconds", type=int, default=25)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--run-url", required=True)
    args = parser.parse_args()

    serial = Path(f"serial-{args.scenario}.log")
    monitor = Path(f"qemu-{args.scenario}.sock")
    screenshot = Path(f"screenshot-{args.scenario}.ppm")
    stderr_log = Path(f"qemu-{args.scenario}.stderr.log")
    serial.write_bytes(b"")
    monitor.unlink(missing_ok=True)
    if args.disk is not None and not args.disk.is_file():
        raise FileNotFoundError(f"Required disk image is missing: {args.disk}")
    if not args.iso.is_file():
        raise FileNotFoundError(f"Required ISO is missing: {args.iso}")

    qemu = [
        "qemu-system-x86_64",
        "-boot", "order=d",
        "-cdrom", str(args.iso.resolve()),
        "-m", args.memory,
        "-display", "none",
        "-serial", f"file:{serial.resolve()}",
        "-monitor", f"unix:{monitor.resolve()},server=on,wait=off",
        "-no-reboot",
        "-vga", "std",
    ]
    if args.disk is not None:
        qemu.extend([
            "-drive",
            f"file={args.disk.resolve()},format=raw,index=0,media=disk",
        ])
    qemu.extend(["-enable-kvm"] if kvm_accessible() else ["-accel", "tcg"])

    started = time.monotonic()
    last_size = 0
    last_change = started
    result = "timeout"
    process = None
    with stderr_log.open("wb") as stderr:
        process = subprocess.Popen(qemu, stdout=subprocess.DEVNULL, stderr=stderr)
        try:
            while time.monotonic() - started < args.timeout:
                status = process.poll()
                if status is not None:
                    stderr.flush()
                    details = stderr_log.read_text(encoding="utf-8", errors="replace")
                    raise RuntimeError(
                        f"QEMU exited unexpectedly (exit code {status}).\n"
                        f"QEMU stderr:\n{details}"
                    )

                text = serial.read_text(encoding="utf-8", errors="replace")
                if READY_MARKER in text:
                    result = "booted"
                    break

                size = serial.stat().st_size
                now = time.monotonic()
                if size != last_size:
                    last_size = size
                    last_change = now
                time.sleep(0.25)
        finally:
            if process.poll() is None:
                take_screenshot(monitor, screenshot.resolve())
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    process.terminate()
                    process.wait(timeout=5)

    elapsed = time.monotonic() - started
    text = serial.read_text(encoding="utf-8", errors="replace")
    failure_lines = [line for line in text.splitlines() if "FALHA" in line]

    fat32_status = "not observed"
    if FAT32_OK in text:
        fat32_status = FAT32_OK
    elif FAT32_SKIP in text:
        fat32_status = FAT32_SKIP

    boot_complete = READY_MARKER in text
    if result == "timeout":
        outcome = "FAIL"
    elif failure_lines:
        outcome = "FAIL"
    elif not boot_complete:
        outcome = "FAIL"
    elif args.scenario == "A" and fat32_status != FAT32_SKIP:
        outcome = "FAIL"
    elif args.scenario in {"B", "C", "D"} and fat32_status != FAT32_OK:
        outcome = "FAIL"
    else:
        outcome = "PASS"

    evidence = {
        "scenario": args.scenario,
        "memory": args.memory,
        "disk_attached": args.disk is not None,
        "result": outcome,
        "commit_sha": args.commit,
        "run_url": args.run_url,
        "date": datetime.now(timezone.utc).isoformat(),
        "elapsed_seconds": round(elapsed, 3),
        "boot_complete": boot_complete,
        "fat32_status": fat32_status,
        "failure_lines": failure_lines,
    }
    Path(f"boot-validation-{args.scenario}.json").write_text(
        json.dumps(evidence, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as handle:
            handle.write(
                f"### Scenario {args.scenario}\n\n"
                f"| Campo | Valor |\n|---|---|\n"
                f"| Resultado | {outcome} |\n"
                f"| Memoria | {args.memory} |\n"
                f"| Tempo até boot | {elapsed:.3f} s |\n"
                f"| FAT32 | {fat32_status} |\n"
                f"| Disco anexado | {'sim' if args.disk is not None else 'não'} |\n\n"
            )
            plus_lines = [line for line in text.splitlines() if "[+]" in line]
            memory_lines = [
                line for line in text.splitlines()
                if "[MEM]" in line or "[JAHA-AUDIT-MEM]" in line
            ]
            handle.write("**Linhas [+] observadas**\n\n")
            if plus_lines:
                for line in plus_lines:
                    handle.write(f"- `{line}`\n")
            else:
                handle.write("- nenhuma linha `[+]` observada\n")
            handle.write("\n**Linhas de memória**\n\n")
            if memory_lines:
                for line in memory_lines:
                    handle.write(f"- `{line}`\n")
            else:
                handle.write("- memória: não medida\n")
            handle.write("\n")

    if outcome == "PASS":
        print(
            f"Scenario {args.scenario}: PASS "
            f"(ready in {elapsed:.3f}s, FAT32={fat32_status})"
        )
        return 0

    print(
        f"Scenario {args.scenario}: FAIL "
        f"(ready={boot_complete}, FAT32={fat32_status}, "
        f"failure_lines={failure_lines})"
    )
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
