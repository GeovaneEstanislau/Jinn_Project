import contextlib
import io
import json
import sys
import tempfile
import unittest
import subprocess
import xml.etree.ElementTree as ET
from datetime import datetime
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from check_claims import check_article
from syndicate_broadcast import (
    PLATFORM_LIMITS,
    build_devto_payload,
    bluesky_link_facets,
    dispatch_devto,
    detect_added_articles,
    extract_article_metadata,
    extract_canonical_url,
    format_discord_embed,
    format_microblog,
    format_release_notes,
    format_telegram_message,
    format_broadcast_texts,
    is_announced,
    mark_announced,
    syndication_idempotency_key,
    validate_canonical_url,
    validate_syndication_payload,
)


class BroadcastTextTests(unittest.TestCase):
    def setUp(self):
        self.url = "https://jinn-os.dev.br/artigos/teste.html"
        self.title = "Jinn: texto técnico com ação"
        self.summary = "Resumo factual para publicação automática."
        self.texts = format_broadcast_texts(self.title, self.summary, self.url)

    def test_platform_limits_and_url_preserved(self):
        for name, limit in PLATFORM_LIMITS.items():
            text = self.texts[name]
            self.assertLessEqual(len(text.encode("utf-8")), limit)
            self.assertIn(self.url, text)

    def test_bluesky_facets_with_accented_title(self):
        text = self.texts["bluesky"]
        facets = bluesky_link_facets(text, self.url)
        self.assertEqual(len(facets), 1)
        prefix = text[:len(text) - len(self.url)]
        self.assertEqual(facets[0]["index"]["byteStart"], len(prefix.encode("utf-8")))
        self.assertEqual(facets[0]["index"]["byteEnd"], len(text.encode("utf-8")))

    def test_empty_measurable_gain_is_omitted_from_platform_texts(self):
        microblog = format_microblog(
            self.title, "v1", self.summary, "", ["compute-simd"], ["performance-lab"], self.url
        )
        telegram = format_telegram_message(
            self.title, "v1", self.summary, "", ["compute-simd"], self.url
        )
        discord = format_discord_embed(
            self.title, "v1", self.summary, "", ["compute-simd"], self.url, "abc123"
        )
        release_notes = format_release_notes(
            self.title, "v1", self.summary, "", ["compute-simd"], ["performance-lab"],
            self.url, "abc123"
        )

        self.assertNotIn("Metricas:", microblog)
        self.assertNotIn("Ganho Mensurável", telegram)
        self.assertFalse(any("Ganho Técnico Mensurável" == field["name"] for field in discord["embeds"][0]["fields"]))
        self.assertNotIn("Ganho Mensurável", release_notes)
        self.assertNotIn("- \n", release_notes)

    def test_declared_measurable_gain_is_included(self):
        gain = "0,00% de CPU em repouso"
        microblog = format_microblog(
            self.title, "v1", self.summary, gain, ["compute-simd"], ["performance-lab"], self.url
        )
        telegram = format_telegram_message(
            self.title, "v1", self.summary, gain, ["compute-simd"], self.url
        )
        discord = format_discord_embed(
            self.title, "v1", self.summary, gain, ["compute-simd"], self.url, "abc123"
        )

        self.assertIn(f"Metricas: {gain}", microblog)
        self.assertIn(f"Ganho Mensurável:</b> {gain}", telegram)
        self.assertTrue(any(field["name"] == "Ganho Técnico Mensurável" and field["value"] == gain
                            for field in discord["embeds"][0]["fields"]))


class DevtoTests(unittest.TestCase):
    def test_payload_canonical_markdown_tags_and_dry_run(self):
        url = "https://jinn-os.dev.br/artigos/teste.html"
        article_html = (
            "<html><body><article><h2>Resumo técnico</h2>"
            "<p>Texto <strong>importante</strong> com "
            '<a href="https://example.com">referência</a>.</p>'
            "<script>não incluir</script><ul><li><p>primeiro item</p></li></ul>"
            "</article></body></html>"
        )
        payload = build_devto_payload(
            "Artigo Jinn", "Resumo breve", url, article_html,
            ["Rust", "Operating Systems", "Bare Metal", "Systems", "extra"],
        )

        self.assertEqual(payload["canonical_url"], url)
        self.assertTrue(payload["published"])
        self.assertEqual(payload["tags"], ["rust", "operatingsystems", "baremetal", "systems"])
        self.assertIn("## Resumo técnico", payload["body_markdown"])
        self.assertIn("**importante**", payload["body_markdown"])
        self.assertIn("[referência](https://example.com)", payload["body_markdown"])
        self.assertIn("- primeiro item", payload["body_markdown"])
        self.assertIn(f"Artigo original: [Jinn Engineering Observatory]({url})", payload["body_markdown"])
        self.assertNotIn("não incluir", payload["body_markdown"])

        output = io.StringIO()
        with mock.patch("syndicate_broadcast.http_json_request") as request, contextlib.redirect_stdout(output):
            dispatch_devto("dummy-key", payload, dry_run=True)
        request.assert_not_called()
        self.assertIn(url, output.getvalue())
        self.assertIn("body_markdown_chars=", output.getvalue())

    def test_dispatch_uses_devto_api_headers_and_nested_article_payload(self):
        url = "https://jinn-os.dev.br/artigos/teste.html"
        payload = build_devto_payload("Artigo", "Resumo", url, "<article><p>Texto</p></article>")
        with mock.patch("syndicate_broadcast.http_json_request", return_value=(True, "201")) as request:
            self.assertTrue(dispatch_devto("dummy-key", payload))

        api_request = request.call_args.args[0]
        self.assertEqual(api_request.full_url, "https://dev.to/api/articles")
        headers = {key.lower(): value for key, value in api_request.headers.items()}
        self.assertEqual(headers["api-key"], "dummy-key")
        self.assertEqual(headers["content-type"], "application/json")
        self.assertIn("user-agent", headers)
        self.assertEqual(json.loads(api_request.data.decode("utf-8")), {"article": payload})

    def test_missing_devto_key_skips_without_request(self):
        payload = build_devto_payload(
            "Artigo", "Resumo", "https://jinn-os.dev.br/artigos/teste.html",
            "<article><p>Texto</p></article>",
        )
        output = io.StringIO()
        with mock.patch("syndicate_broadcast.http_json_request") as request, contextlib.redirect_stdout(output):
            self.assertFalse(dispatch_devto("", payload))
        request.assert_not_called()
        self.assertIn("[SKIP] DEVTO_API_KEY não configurada.", output.getvalue())


class ClaimGateTests(unittest.TestCase):
    def make_article(self, body: str, extra: str = "") -> Path:
        temp = tempfile.NamedTemporaryFile("w", suffix=".html", delete=False, encoding="utf-8")
        temp.write(f"""<!doctype html><html><head>
<title>Artigo técnico</title>
<link rel=\"canonical\" href=\"https://jinn-os.dev.br/artigos/teste.html\">
<meta name=\"summary_short\" content=\"Resumo curto\">
<meta name=\"publish\" content=\"true\">
{extra}
</head><body><article>{body}</article></body></html>""")
        temp.close()
        path = Path(temp.name)
        self.addCleanup(path.unlink)
        return path

    def test_passes_without_validation_claim(self):
        article = self.make_article("Implementação em Ring 3.")
        self.assertEqual(check_article(article), [])

    def test_article_metadata_extracts_optional_measurable_gain(self):
        article = self.make_article(
            "Implementação em Ring 3.",
            '<meta name="measurable_gain" content="0.00% CPU idle">',
        )
        self.assertEqual(extract_article_metadata(article)["gain"], "0.00% CPU idle")

        article_without_gain = self.make_article("Implementação em Ring 3.")
        self.assertEqual(extract_article_metadata(article_without_gain)["gain"], "")

    def test_canonical_url_cli_prints_article_url(self):
        article = self.make_article("Implementação em Ring 3.")
        script = ROOT / "scripts" / "syndicate_broadcast.py"
        result = subprocess.run(
            [sys.executable, str(script), "--print-canonical", str(article)],
            check=True,
            capture_output=True,
            text=True,
        )
        canonical_url = "https://jinn-os.dev.br/artigos/teste.html"
        self.assertEqual(result.stdout.strip(), canonical_url)
        self.assertEqual(extract_canonical_url(article), canonical_url)

    def test_rejects_validation_claim_without_evidence(self):
        article = self.make_article("Validado em QEMU.")
        self.assertTrue(any("evidence" in error for error in check_article(article)))

    def test_rejects_missing_internal_link(self):
        article = self.make_article('<a href="/arquivo-inexistente.html">arquivo</a>')
        self.assertTrue(any("link interno quebrado" in error for error in check_article(article)))

    def test_rejects_privacy_claim_without_audit_reference(self):
        article = self.make_article("Este sistema não envia dados.")
        self.assertTrue(any("privacidade" in error for error in check_article(article)))


class AddedArticleDetectionTests(unittest.TestCase):
    def test_zero_before_returns_added_article_when_publish_true(self):
        with tempfile.TemporaryDirectory() as td:
            repo = Path(td)
            subprocess.run(["git", "init", "-b", "main"], cwd=repo, check=True, stdout=subprocess.DEVNULL)
            subprocess.run(["git", "config", "user.email", "test@example.com"], cwd=repo, check=True)
            subprocess.run(["git", "config", "user.name", "Test"], cwd=repo, check=True)
            (repo / "base.txt").write_text("base", encoding="utf-8")
            subprocess.run(["git", "add", "."], cwd=repo, check=True)
            subprocess.run(["git", "commit", "-m", "base"], cwd=repo, check=True, stdout=subprocess.DEVNULL)
            articles = repo / "web" / "artigos"
            articles.mkdir(parents=True)
            article = articles / "novo.html"
            article.write_text(
                '<html><head><title>Novo</title><meta name="publish" content="true">'
                '<link rel="canonical" href="https://jinn-os.dev.br/artigos/novo.html">'
                '<meta name="summary_short" content="Resumo"></head><body></body></html>',
                encoding="utf-8",
            )
            subprocess.run(["git", "add", "."], cwd=repo, check=True)
            subprocess.run(["git", "commit", "-m", "article"], cwd=repo, check=True, stdout=subprocess.DEVNULL)
            sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=repo, text=True).strip()
            found = detect_added_articles("0" * 40, sha, repo, articles)
            self.assertEqual(found, [article])


class SyndicationValidationTests(unittest.TestCase):
    def test_google_news_sitemap_structure_and_dates(self):
        sitemap = ROOT / "web" / "sitemap.xml"
        root = ET.parse(sitemap).getroot()
        ns = {
            "sm": "http://www.sitemaps.org/schemas/sitemap/0.9",
            "news": "http://www.google.com/schemas/sitemap-news/0.9",
        }
        entries = root.findall(".//sm:url/news:news", ns)
        self.assertGreater(len(entries), 0)
        for entry in entries:
            date_text = entry.findtext("news:publication_date", namespaces=ns)
            title = entry.findtext("news:title", namespaces=ns)
            language = entry.findtext("news:publication/news:language", namespaces=ns)
            publication = entry.find("news:publication", ns)
            name = publication.findtext("news:name", namespaces=ns) if publication is not None else None
            self.assertIsNotNone(date_text)
            self.assertIsNotNone(title)
            self.assertEqual(language, "pt-BR")
            self.assertTrue(name)
            datetime.strptime(date_text, "%Y-%m-%d")

    def test_canonical_url_validation(self):
        self.assertTrue(validate_canonical_url("https://jinn-os.dev.br/artigos/teste.html"))
        self.assertFalse(validate_canonical_url("http://jinn-os.dev.br/artigos/teste.html"))
        self.assertFalse(validate_canonical_url("https://example.com/artigos/teste.html"))

    def test_payload_validation_rejects_external_url(self):
        errors = validate_syndication_payload("Título", "Resumo", "https://example.com/artigo")
        self.assertTrue(any("URL canônica" in error for error in errors))

    def test_idempotency_state_is_platform_and_url_specific(self):
        with tempfile.TemporaryDirectory() as td:
            state = Path(td) / "announced.json"
            url = "https://jinn-os.dev.br/artigos/teste.html"
            mark_announced(state, url, "bluesky")
            self.assertTrue(is_announced(state, url, "bluesky"))
            self.assertFalse(is_announced(state, url, "mastodon"))
            key = syndication_idempotency_key(url, "bluesky")
            self.assertEqual(len(key), 64)


if __name__ == "__main__":
    unittest.main()
