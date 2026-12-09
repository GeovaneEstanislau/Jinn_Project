import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from ci_qemu_boot import (
    EXT2_WRITE_OK,
    EXT2_WRITE_SKIP,
    FAT32_OK,
    FAT32_SKIP,
    READY_MARKER,
    evaluate_boot_log,
)


class QemuBootLogTests(unittest.TestCase):
    def test_scenario_a_requires_no_disk_skips(self):
        log = "\n".join((READY_MARKER, FAT32_SKIP, EXT2_WRITE_SKIP))
        result = evaluate_boot_log("A", "booted", log)
        self.assertEqual(result["result"], "PASS")

    def test_scenarios_with_disk_require_ext2_write_protection(self):
        log = "\n".join((READY_MARKER, FAT32_OK, EXT2_WRITE_OK))
        for scenario in ("B", "C", "D"):
            with self.subTest(scenario=scenario):
                result = evaluate_boot_log(scenario, "booted", log)
                self.assertEqual(result["result"], "PASS")

    def test_scenario_with_disk_fails_if_ext2_marker_is_missing(self):
        log = "\n".join((READY_MARKER, FAT32_OK))
        result = evaluate_boot_log("B", "booted", log)
        self.assertEqual(result["result"], "FAIL")

    def test_any_selftest_failure_fails_the_scenario(self):
        log = "\n".join((READY_MARKER, FAT32_OK, EXT2_WRITE_OK, "[TASK-LIST] FALHA (12/13)"))
        result = evaluate_boot_log("B", "booted", log)
        self.assertEqual(result["result"], "FAIL")

    def test_panic_unhandled_exception_and_triple_fault_fail(self):
        for fatal_line in ("kernel panic", "Unhandled exception: #GP", "Triple fault"):
            with self.subTest(fatal_line=fatal_line):
                log = "\n".join((READY_MARKER, FAT32_OK, EXT2_WRITE_OK, fatal_line))
                result = evaluate_boot_log("B", "booted", log)
                self.assertEqual(result["result"], "FAIL")
                self.assertEqual(result["fatal_lines"], [fatal_line])

    def test_premature_qemu_exit_fails_even_with_boot_marker(self):
        log = "\n".join((READY_MARKER, FAT32_OK, EXT2_WRITE_OK))
        result = evaluate_boot_log("B", "qemu_exit", log)
        self.assertEqual(result["result"], "FAIL")


if __name__ == "__main__":
    unittest.main()
