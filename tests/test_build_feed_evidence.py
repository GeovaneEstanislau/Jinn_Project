import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "web"))

from build_feed import extract_measurable_gain, extract_validation_methods


class BuildFeedEvidenceTests(unittest.TestCase):
    def test_generic_evidence_requires_explicit_validation_metadata(self):
        self.assertEqual(extract_measurable_gain("Sem métricas.", "Texto sem números."), "")

    def test_qemu_validation_is_named_precisely(self):
        methods = extract_validation_methods('<meta name="validation" content="qemu">')
        self.assertEqual(methods, ["QEMU"])
        self.assertEqual(
            extract_measurable_gain("Sem métricas.", "Texto sem números.", methods),
            "Evidência empírica reproduzível via QEMU e código-fonte auditável",
        )

    def test_qemu_and_pcap_validation_are_both_named(self):
        methods = extract_validation_methods('<meta name="validation" content="QEMU/PCAP">')
        self.assertEqual(methods, ["QEMU", "PCAP"])
        self.assertEqual(
            extract_measurable_gain("Sem métricas.", "Texto sem números.", methods),
            "Evidência empírica reproduzível via QEMU/PCAP e código-fonte auditável",
        )


if __name__ == "__main__":
    unittest.main()
