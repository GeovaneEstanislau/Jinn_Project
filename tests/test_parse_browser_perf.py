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
            "dns_ms=20 tcp_ms=30 tls_ms=40 ttfb_ms=50 recv_ms=60 "
            "parse_ms=5 layout_ms=7 paint_ms=8 total_ms=220 bytes=1234\n"
            "[BROWSER-PERF] url=https://example.com status=200 cache=cold "
            "dns_ms=40 tcp_ms=50 tls_ms=60 ttfb_ms=70 recv_ms=80 "
            "parse_ms=9 layout_ms=11 paint_ms=12 total_ms=332 bytes=2234\n"
            "[BROWSER-MEM] session_bytes=100 dom_bytes=200 layout_bytes=300 css_bytes=400 "
            "window_buf_bytes=500 frames_used=10 frames_total=100\n"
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
            self.assertEqual(cold["dns_ms"]["minimum"], 20)
            self.assertEqual(cold["dns_ms"]["median"], 30)
            self.assertEqual(cold["dns_ms"]["maximum"], 40)
            self.assertEqual(data["truncation"][0]["kind"], "href")
            self.assertIn("https://example.com", md_path.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
