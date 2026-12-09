#!/usr/bin/env python3
"""Run one Jinn OS QEMU boot scenario and verify real serial markers."""

import argparse
import json
import os
import re
import socket
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path


READY_MARKER = "[SUCCESS] Jinn OS pronto - entregando controle ao Escalonador."
FAT32_OK = "OK (5/5 aprovados)"
FAT32_SKIP = "PULADO (sem disco)"
EXT2_WRITE_OK = "[+] Ext2 escrita bloqueada por padrão... OK"
EXT2_WRITE_SKIP = "[+] Ext2 escrita bloqueada por padrão... PULADO (sem disco)"
GUI_READY_MARKER = "[aladdin-server] [OK] Servidor grafico em execucao!"
PS_COMMAND_MARKER = "[aladdin-server] execute_command: 'ps'"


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


def wait_for_serial_marker(
    serial_path: Path,
    marker: str,
    process: subprocess.Popen,
    timeout: int,
) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if marker in serial_path.read_text(encoding="utf-8", errors="replace"):
            return True
        if process.poll() is not None:
            return False
        time.sleep(0.25)
    return False


def send_ps_command(monitor_path: Path) -> bool:
    deadline = time.monotonic() + 10
    while not monitor_path.exists() and time.monotonic() < deadline:
        time.sleep(0.1)
    if not monitor_path.exists():
        print(f"QEMU monitor unavailable for ps interaction: {monitor_path}")
        return False

    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as monitor:
            monitor.settimeout(3)
            monitor.connect(str(monitor_path))
            monitor.recv(4096)
            for key in ("p", "s", "ret"):
                monitor.sendall(f"sendkey {key}\n".encode())
                time.sleep(0.1)
    except OSError as error:
        print(f"Could not send ps command through QEMU monitor: {error}")
        return False
    return True


def evaluate_boot_log(scenario: str, result: str, text: str) -> dict:
    failure_lines = [line for line in text.splitlines() if "FALHA" in line]
    fatal_lines = [
        line
        for line in text.splitlines()
        if re.search(r"\bpanic\b|\bunhandled exception\b|\btriple fault\b", line, re.I)
    ]
    fat32_status = "not observed"
    if FAT32_SKIP in text:
        fat32_status = FAT32_SKIP
    elif FAT32_OK in text:
        fat32_status = FAT32_OK

    ext2_status = "not observed"
    if EXT2_WRITE_SKIP in text:
        ext2_status = EXT2_WRITE_SKIP
    elif EXT2_WRITE_OK in text:
        ext2_status = EXT2_WRITE_OK

    boot_complete = READY_MARKER in text
    if result != "booted" or failure_lines or fatal_lines or not boot_complete:
        outcome = "FAIL"
    elif scenario == "A" and fat32_status != FAT32_SKIP:
        outcome = "FAIL"
    elif scenario == "A" and ext2_status != EXT2_WRITE_SKIP:
        outcome = "FAIL"
    elif scenario in {"B", "C", "D"} and fat32_status != FAT32_OK:
        outcome = "FAIL"
    elif scenario in {"B", "C", "D"} and ext2_status != EXT2_WRITE_OK:
        outcome = "FAIL"
    else:
        outcome = "PASS"

    return {
        "result": outcome,
        "boot_complete": boot_complete,
        "fat32_status": fat32_status,
        "ext2_status": ext2_status,
        "failure_lines": failure_lines,
        "fatal_lines": fatal_lines,
    }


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
    parser.add_argument("--test-ps", action="store_true")
    args = parser.parse_args()
    if args.test_ps and args.scenario != "B":
        parser.error("--test-ps is supported only for scenario B")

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
    result = "timeout"
    qemu_exit_code = None
    ps_status = "not requested"
    boot_elapsed = None
    process = None
    with stderr_log.open("wb") as stderr:
        process = subprocess.Popen(qemu, stdout=subprocess.DEVNULL, stderr=stderr)
        try:
            while time.monotonic() - started < args.timeout:
                status = process.poll()
                if status is not None:
                    qemu_exit_code = status
                    result = "qemu_exit"
                    break

                text = serial.read_text(encoding="utf-8", errors="replace")
                if READY_MARKER in text:
                    result = "booted"
                    boot_elapsed = time.monotonic() - started
                    if args.test_ps:
                        if not wait_for_serial_marker(serial, GUI_READY_MARKER, process, 30):
                            ps_status = "GUI ready marker not observed"
                        elif not send_ps_command(monitor):
                            ps_status = "monitor input failed"
                        elif not wait_for_serial_marker(serial, PS_COMMAND_MARKER, process, 10):
                            ps_status = "ps command not observed"
                        else:
                            ps_status = "ps command observed"
                            time.sleep(args.idle_seconds)
                    break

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
    stderr_text = stderr_log.read_text(encoding="utf-8", errors="replace")
    text = f"{text}\n{stderr_text}"
    evaluation = evaluate_boot_log(args.scenario, result, text)
    outcome = evaluation["result"]
    if args.test_ps and ps_status != "ps command observed":
        outcome = "FAIL"

    evidence = {
        "scenario": args.scenario,
        "memory": args.memory,
        "disk_attached": args.disk is not None,
        "result": outcome,
        "commit_sha": args.commit,
        "run_url": args.run_url,
        "date": datetime.now(timezone.utc).isoformat(),
        "boot_elapsed_seconds": round(boot_elapsed, 3) if boot_elapsed is not None else None,
        "scenario_elapsed_seconds": round(elapsed, 3),
        "qemu_exit_code": qemu_exit_code,
        "boot_complete": evaluation["boot_complete"],
        "fat32_status": evaluation["fat32_status"],
        "ext2_status": evaluation["ext2_status"],
        "ps_status": ps_status,
        "failure_lines": evaluation["failure_lines"],
        "fatal_lines": evaluation["fatal_lines"],
    }
    Path(f"boot-validation-{args.scenario}.json").write_text(
        json.dumps(evidence, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        boot_time = f"{boot_elapsed:.3f} s" if boot_elapsed is not None else "não observado"
        test_lines = [
            line
            for line in text.splitlines()
            if line.startswith("[+]") or line.startswith("[TASK-LIST]")
            or line.startswith("[PS-UID-AUDIT]")
        ]
        ok_count = sum("OK" in line for line in test_lines)
        fail_count = sum("FALHA" in line for line in test_lines)
        skip_count = sum("PULADO" in line for line in test_lines)
        with open(summary, "a", encoding="utf-8") as handle:
            handle.write(
                f"### Scenario {args.scenario}\n\n"
                f"| Campo | Valor |\n|---|---|\n"
                f"| Resultado | {outcome} |\n"
                f"| Memoria | {args.memory} |\n"
                f"| Tempo até boot | {boot_time} |\n"
                f"| Autotestes OK | {ok_count} |\n"
                f"| Autotestes FALHA | {fail_count} |\n"
                f"| Autotestes PULADO | {skip_count} |\n"
                f"| FAT32 | {evaluation['fat32_status']} |\n"
                f"| Ext2 | {evaluation['ext2_status']} |\n"
                f"| ps interativo | {ps_status} |\n"
                f"| QEMU exit code | {qemu_exit_code if qemu_exit_code is not None else 'em execução até encerramento'} |\n"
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
            f"(ready in {boot_elapsed:.3f}s, FAT32={evaluation['fat32_status']}, "
            f"Ext2={evaluation['ext2_status']}, ps={ps_status})"
        )
        return 0

    print(
        f"Scenario {args.scenario}: FAIL "
        f"(ready={evaluation['boot_complete']}, "
        f"FAT32={evaluation['fat32_status']}, Ext2={evaluation['ext2_status']}, "
        f"ps={ps_status}, qemu_exit_code={qemu_exit_code}, "
        f"failure_lines={evaluation['failure_lines']}, "
        f"fatal_lines={evaluation['fatal_lines']})"
    )
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
