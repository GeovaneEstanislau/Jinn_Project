import json
import re
import sys
import tempfile
import unittest
from pathlib import Path


WEB_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(WEB_DIR))

import build_feed
import entity_graph


class EntityGraphTests(unittest.TestCase):
    def test_injection_is_idempotent_and_valid_json(self):
        source = "<html><head><title>Test</title></head><body></body></html>"

        once = entity_graph.inject_entity_graph(source)
        twice = entity_graph.inject_entity_graph(once)
        match = re.search(
            r'<script type="application/ld\+json" id="jinn-canonical-entity-graph">\s*(.*?)\s*</script>',
            twice,
            re.DOTALL,
        )

        self.assertEqual(once, twice)
        self.assertIsNotNone(match)
        graph = json.loads(match.group(1))
        nodes = {node["@type"]: node for node in graph["@graph"]}
        types = set(nodes)
        self.assertEqual(types, {"Person", "SoftwareApplication", "WebSite"})
        app = nodes["SoftwareApplication"]
        self.assertIn("Jinn", app["alternateName"])
        self.assertIn("Jinn OS", app["name"])
        self.assertIn("https://jinn-os.dev.br", app["sameAs"])
        self.assertIn("https://jinn-os.dev.br/engineering/", app["sameAs"])
        self.assertIn("https://jinn-os.dev.br/rss.xml", app["sameAs"])
        self.assertIn("https://jinn-os.dev.br/feed.xml", app["sameAs"])
        self.assertEqual(nodes["WebSite"]["inLanguage"], ["pt-BR", "en"])

    def test_page_injection_preserves_crlf(self):
        source = "<html>\r\n<head></head>\r\n<body></body>\r\n</html>\r\n"
        with tempfile.TemporaryDirectory() as temp_dir:
            page = Path(temp_dir) / "index.html"
            page.write_bytes(source.encode("utf-8"))

            entity_graph.inject_entity_graph_pages(Path(temp_dir))

            result = page.read_bytes().decode("utf-8")
        self.assertIn("\r\n", result)
        self.assertNotIn("\n", result.replace("\r\n", ""))
        self.assertIn(entity_graph.ENTITY_GRAPH_START, result)


class StaticFeedPageTests(unittest.TestCase):
    def test_configured_pages_exist_and_have_unique_canonicals(self):
        pages = build_feed.get_static_feed_pages()
        urls = [page["url"] for page in pages]
        required_categories = {"JINN", "JINN OS", "MICROKERNEL", "RUST", "OSDEV", "SIMD"}

        self.assertEqual(len(pages), len(build_feed.STATIC_FEED_PAGES))
        self.assertEqual(len(urls), len(set(urls)))
        self.assertIn("https://jinn-os.dev.br/what-is-jinn/", urls)
        self.assertIn("https://jinn-os.dev.br/architecture/", urls)
        self.assertIn("https://jinn-os.dev.br/glossary/", urls)
        self.assertTrue(all(not page["include_news"] for page in pages))
        self.assertTrue(
            all(required_categories.issubset(set(page["all_tags"])) for page in pages)
        )


if __name__ == "__main__":
    unittest.main()
