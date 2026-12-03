#!/usr/bin/env python3
from __future__ import annotations

import argparse
import html
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SUPERLATIVES_PATH = ROOT / "scripts" / "superlatives.txt"


def meta_values(text: str) -> dict[str, str]:
    values = {}
    for match in re.finditer(r'<meta\s+([^>]+)>', text, re.I):
        attrs = match.group(1)
        name = re.search(r'(?:name|property)=["\']([^"\']+)["\']', attrs, re.I)
        content = re.search(r'content=["\']([^"\']*)["\']', attrs, re.I)
        if name and content:
            values[name.group(1).lower()] = html.unescape(content.group(1).strip())
    return values


def comment_metadata(text: str) -> dict[str, str]:
    match = re.search(r"<!--\s*broadcast:\s*(.*?)\s*-->", text, re.I | re.S)
    if not match:
        return {}
    block = match.group(1)
    values = {}
    for key in ("publish", "summary_short", "status"):
        found = re.search(rf"(?:^|\n)\s*{key}:\s*[\"']?([^\"'\n]+)", block, re.I)
        if found:
            values[key] = found.group(1).strip()
    evidence = re.search(r"evidence:\s*\[(.*?)\]", block, re.I | re.S)
    if evidence:
        values["evidence"] = evidence.group(1)
    return values


def load_superlatives(path: Path | None = None) -> list[str]:
    path = path or SUPERLATIVES_PATH
    if not path.exists():
        return ["melhor", "maior", "mais rápido", "mais veloz", "único", "revolucionário", "superior", "definitivo", "líder", "primeiro", "estado da arte", "inigualável", "sem precedentes"]
    return [line.strip().lower() for line in path.read_text(encoding="utf-8").splitlines() if line.strip() and not line.startswith("#")]


def check_article(article: Path, superlatives_path: Path | None = None) -> list[str]:
    article = Path(article)
    if not article.is_file():
        return [f"artigo não encontrado: {article}"]
    text = article.read_text(encoding="utf-8")
    plain = html.unescape(re.sub(r"<[^>]+>", " ", text))
    plain_lower = plain.lower()
    metas = meta_values(text)
    comment = comment_metadata(text)
    errors = []

    evidence_raw = metas.get("evidence", comment.get("evidence", ""))
    evidence_items = [item.strip().strip("\"'") for item in re.split(r"[,\n]", evidence_raw) if item.strip().strip("\"'")]
    validation_claim = re.search(r"\b(qemu|pcap|boot validado|testado em hardware|benchmark)\b", plain_lower, re.I)
    if validation_claim and not evidence_items:
        errors.append("cita validação sem metadado evidence")
    for item in evidence_items:
        ref = ROOT / item
        if not ref.exists():
            errors.append(f"evidência inexistente: {item}")

    title_match = re.search(r"<title>(.*?)</title>", text, re.I | re.S)
    title = html.unescape(title_match.group(1).strip()) if title_match else ""
    for superlative in load_superlatives(superlatives_path):
        if superlative in title.lower():
            errors.append(f"superlativo no título: {superlative}")

    for match in re.finditer(r"""(?:href|src)=["']([^"']+)["']""", text, re.I):
        target = html.unescape(match.group(1).strip())
        if not target or target.startswith(("#", "http://", "https://", "mailto:", "tel:", "javascript:", "data:", "//")):
            continue
        local = target.split("#", 1)[0].split("?", 1)[0]
        if local.startswith("/"):
            candidate = ROOT / "web" / local.lstrip("/")
        else:
            candidate = (article.parent / local).resolve()
        if not candidate.exists():
            errors.append(f"link interno quebrado: {target}")

    privacy_claim = re.search(r"(não envia dados|sem telemetria|não coleta dados|zero telemetria)", plain_lower)
    if privacy_claim:
        audit_refs = [item for item in evidence_items if "AUDITORIA_COERENCIA" in item.upper()]
        if not audit_refs:
            errors.append("afirmação de privacidade sem referência a docs/AUDITORIA_COERENCIA")

    return errors


def validate_feeds(root: Path) -> list[str]:
    errors = []
    for rel in ("web/rss.xml", "web/feed.xml", "web/sitemap.xml"):
        path = root / rel
        if not path.is_file():
            errors.append(f"feed ausente: {rel}")
            continue
        try:
            ET.parse(path)
        except ET.ParseError as exc:
            errors.append(f"XML inválido em {rel}: {exc}")
    return errors


def canonical_in_sitemap(article: Path, root: Path) -> list[str]:
    text = article.read_text(encoding="utf-8")
    canonical = re.search(r'<link\s+rel=["\']canonical["\']\s+href=["\']([^"\']+)["\']', text, re.I)
    if not canonical:
        return ["link canonical ausente"]
    url = canonical.group(1)
    sitemap = root / "web" / "sitemap.xml"
    if not sitemap.is_file():
        return ["web/sitemap.xml ausente"]
    try:
        doc = ET.parse(sitemap)
    except ET.ParseError as exc:
        return [f"web/sitemap.xml inválido: {exc}"]
    ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}
    urls = {node.text for node in doc.getroot().findall(".//sm:loc", ns)}
    return [] if url in urls else [f"URL ausente no sitemap: {url}"]


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("articles", nargs="+")
    parser.add_argument("--superlatives", type=Path)
    parser.add_argument("--validate-sitemap", action="store_true")
    args = parser.parse_args()
    failed = False
    for name in args.articles:
        article = (ROOT / name) if not Path(name).is_absolute() else Path(name)
        errors = check_article(article, args.superlatives)
        if args.validate_sitemap:
            errors.extend(validate_feeds(ROOT))
            errors.extend(canonical_in_sitemap(article, ROOT))
        if errors:
            failed = True
            print(f"[FAIL] {article.relative_to(ROOT) if article.is_relative_to(ROOT) else article}")
            for error in errors:
                print(f"  - {error}")
        else:
            print(f"[PASS] {article.relative_to(ROOT) if article.is_relative_to(ROOT) else article}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
