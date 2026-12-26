import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "parse_browser_perf.py"


class ParseBrowserPerfTests(unittest.TestCase):
    def test_synthetic_log_summary_and_outputs(self):
        log = (
            "[BROWSER-PERF] url=https://example.com status=200 cache=cold "
            "dns_us=20000 tcp_us=30000 tls_us=40000 ttfb_us=50000 recv_us=60000 "
            "parse_us=5000 layout_us=7000 paint_us=8000 total_us=220000 bytes=1234\n"
            "[BROWSER-PERF] url=https://example.com status=200 cache=cold "
            "dns_us=40000 tcp_us=50000 tls_us=60000 ttfb_us=70000 recv_us=80000 "
            "parse_us=9000 layout_us=11000 paint_us=12000 total_us=332000 bytes=2234 source=interaction\n"
            "[BROWSER-MEM] session_bytes=100 dom_bytes=200 layout_bytes=300 css_bytes=400 "
            "window_buf_bytes=500 tab_pool_bytes=800 open_tabs=2 active_tab=1 "
            "frames_used=10 frames_total=100\n"
            "[BROWSER-TRUNC] kind=href limit=128 url=https://example.com\n"
        )
        with tempfile.TemporaryDirectory() as tmp:
            log_path = Path(tmp) / "serial.log"
            json_path = Path(tmp) / "perf.json"
            md_path = Path(tmp) / "perf.md"
            log_path.write_text(log, encoding="utf-8")
            subprocess.run(
                [sys.executable, str(SCRIPT), str(log_path), "--json-out", str(json_path), "--md-out", str(md_path)],
                check=True,
                cwd=ROOT,
            )
            data = json.loads(json_path.read_text(encoding="utf-8"))
            cold = data["summary"]["https://example.com"]["cold"]
            self.assertEqual(cold["dns_us"]["minimum"], 20000)
            self.assertEqual(cold["dns_us"]["median"], 30000)
            self.assertEqual(cold["dns_us"]["maximum"], 40000)
            self.assertEqual(data["truncation"][0]["kind"], "href")
            self.assertEqual(data["memory"][0]["tab_pool"], 800)
            self.assertEqual(data["memory"][0]["open_tabs"], 2)
            self.assertEqual(data["memory"][0]["active_tab"], 1)
            self.assertIn("https://example.com", md_path.read_text(encoding="utf-8"))

    def test_legacy_millisecond_metrics_are_normalized_to_microseconds(self):
        log = (
            "[BROWSER-PERF] url=http://example.com status=200 cache=none "
            "dns_ms=1 tcp_ms=2 tls_ms=3 ttfb_ms=4 recv_ms=5 "
            "parse_ms=6 layout_ms=7 paint_ms=8 total_ms=36 bytes=99 source=interaction\n"
        )
        from importlib.util import module_from_spec, spec_from_file_location

        spec = spec_from_file_location("parse_browser_perf", SCRIPT)
        module = module_from_spec(spec)
        spec.loader.exec_module(module)
        perf, _, _ = module.parse_log(log)
        self.assertEqual(perf[0]["dns_us"], 1000)
        self.assertEqual(perf[0]["paint_us"], 8000)
        self.assertEqual(perf[0]["total_us"], 36000)
        self.assertEqual(perf[0]["source"], "interaction")


if __name__ == "__main__":
    unittest.main()
