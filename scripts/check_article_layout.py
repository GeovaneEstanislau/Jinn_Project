#!/usr/bin/env python3
"""Validate Jinn Observatory article layout, visual identity, CSS, and metadata."""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ARTICLES_DIR = ROOT / "web" / "artigos"


def check_article_layout(article: Path) -> list[str]:
    if not article.is_file():
        return [f"arquivo nao encontrado: {article}"]

    text = article.read_text(encoding="utf-8", errors="replace")
    errors: list[str] = []

    # 1. Cabeçalho Observatory
    if not re.search(r"<header\b[^>]*>", text, re.I) or "Observatory" not in text:
        errors.append("cabecalho Observatory ausente (<header> com 'Observatory')")

    # 2. CSS / Tema escuro / Largura máxima de leitura
    if "cdn.tailwindcss.com" not in text:
        errors.append("Tailwind CSS ausente (cdn.tailwindcss.com)")
    if "bg-slate-950" not in text:
        errors.append("tema escuro ausente (bg-slate-950)")
    if "max-w-4xl" not in text:
        errors.append("largura maxima de leitura ausente (max-w-4xl)")

    # 3. Etiquetas visuais e meta article:tag
    if not re.search(r"rounded-full", text):
        errors.append("etiquetas visuais (pills rounded-full) ausentes")
    if not re.search(r'<meta\s+name=["\']article:tag["\']\s+content=["\'][^"\']+["\']', text, re.I):
        errors.append("metadado <meta name=\"article:tag\"> ausente")

    # 4. Metadados essenciais
    required_metas = [
        (r"<title>.*?</title>", "<title>"),
        (r'<meta\s+name=["\']description["\']\s+content=["\'][^"\']+["\']', '<meta name="description">'),
        (r'<link\s+rel=["\']canonical["\']\s+href=["\']https://jinn-os\.dev\.br/artigos/[^"\']+["\']', '<link rel="canonical">'),
        (r'<meta\s+name=["\']article:published_time["\']\s+content=["\'][^"\']+["\']', '<meta name="article:published_time">'),
        (r'<meta\s+property=["\']og:title["\']\s+content=["\'][^"\']+["\']', '<meta property="og:title">'),
    ]
    for pattern, label in required_metas:
        if not re.search(pattern, text, re.I | re.S):
            errors.append(f"metadado obrigatorio ausente: {label}")

    # 5. Rodapé padrão
    if "/feed.xml" not in text:
        errors.append("link para /feed.xml ausente no cabeçalho/rodapé")

    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description="Valida layout e metadados de artigos HTML.")
    parser.add_argument("articles", nargs="*", help="Caminhos dos artigos a validar.")
    parser.add_argument("--all", action="store_true", help="Valida todos os artigos em web/artigos/*.html.")
    args = parser.parse_args()

    targets: list[Path] = []
    if args.all or not args.articles:
        targets = sorted(p for p in ARTICLES_DIR.glob("*.html") if p.name != "index.html")
    else:
        for item in args.articles:
            p = Path(item)
            if not p.is_absolute():
                p = ROOT / p
            targets.append(p)

    failed = 0
    for article in targets:
        errs = check_article_layout(article)
        rel = article.relative_to(ROOT) if article.is_relative_to(ROOT) else article
        if errs:
            failed += 1
            print(f"[FAIL] {rel}")
            for err in errs:
                print(f"  - {err}")
        else:
            print(f"[PASS] {rel}")

    print(f"\nResumo: {len(targets) - failed}/{len(targets)} artigos aprovados, {failed} reprovado(s).")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
