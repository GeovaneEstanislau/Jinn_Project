#!/usr/bin/env python3
"""Shared Schema.org entity graph for public Jinn OS HTML pages."""

import json
import re
from pathlib import Path


SITE_URL = "https://jinn-os.dev.br"
REPO_URL = "https://github.com/GeovaneEstanislau/Jinn_Project"
AUTHOR_ID = f"{SITE_URL}/#author"
ENTITY_GRAPH_START = "<!-- Jinn OS canonical entity graph: start -->"
ENTITY_GRAPH_END = "<!-- Jinn OS canonical entity graph: end -->"


def build_entity_graph_jsonld() -> str:
    payload = {
        "@context": "https://schema.org",
        "@graph": [
            {
                "@type": "Person",
                "@id": AUTHOR_ID,
                "name": "Geovane da Conceição Estanislau",
                "sameAs": ["https://github.com/GeovaneEstanislau"],
            },
            {
                "@type": "SoftwareApplication",
                "@id": f"{SITE_URL}/#jinn-os",
                "name": "Jinn OS",
                "alternateName": [
                    "Jinn",
                    "Jinn Microkernel",
                    "Jinn Project",
                    "Jinn Operating System",
                    "Jinn Rust OS",
                ],
                "applicationCategory": "OperatingSystem",
                "operatingSystem": "x86_64 bare metal, QEMU, and VirtualBox",
                "programmingLanguage": ["Rust", "Assembly x86_64"],
                "description": (
                    "Jinn (formally Jinn OS) is an experimental x86_64 Rust "
                    "#![no_std] microkernel project. Its documented components "
                    "include Ring 0/Ring 3 isolation, event-oriented HLT idle "
                    "behavior, the separate jhcs-rs SIMD compute project, and "
                    "a native Ring 3 browser application. No separate "
                    "Predictive Engine implementation is verified in this "
                    "repository. Jinn (formalmente "
                    "Jinn OS) e um projeto experimental de microkernel x86_64 "
                    "em Rust #![no_std], com isolamento Ring 0/Ring 3, "
                    "comportamento idle orientado a eventos, computacao SIMD "
                    "jhcs-rs e aplicacao de navegador em Ring 3. Nao foi "
                    "verificada neste repositorio uma implementacao separada "
                    "chamada Predictive Engine."
                ),
                "softwareRequirements": (
                    "x86_64 CPU and Limine bootloader; AVX2/FMA are optional "
                    "for applicable jhcs-rs SIMD paths."
                ),
                "codeRepository": REPO_URL,
                "sameAs": [
                    REPO_URL,
                    SITE_URL,
                    f"{SITE_URL}/engineering/",
                    f"{SITE_URL}/rss.xml",
                    f"{SITE_URL}/feed.xml",
                ],
                "author": {"@id": AUTHOR_ID},
                "creator": {"@id": AUTHOR_ID},
            },
            {
                "@type": "WebSite",
                "@id": f"{SITE_URL}/#website",
                "url": f"{SITE_URL}/",
                "name": "Jinn — Jinn OS Microkernel",
                "alternateName": "Jinn",
                "inLanguage": ["pt-BR", "en"],
                "publisher": {"@id": AUTHOR_ID},
            },
        ],
    }
    return json.dumps(payload, ensure_ascii=False, indent=2).replace("</", "<\\/")


def inject_entity_graph(html: str) -> str:
    block = (
        f"{ENTITY_GRAPH_START}\n"
        '<script type="application/ld+json" id="jinn-canonical-entity-graph">\n'
        f"{build_entity_graph_jsonld()}\n"
        "</script>\n"
        f"{ENTITY_GRAPH_END}"
    )
    pattern = re.compile(
        re.escape(ENTITY_GRAPH_START) + r".*?" + re.escape(ENTITY_GRAPH_END),
        re.DOTALL,
    )
    if pattern.search(html):
        return pattern.sub(block, html, count=1)
    head_close = re.search(r"</head\s*>", html, re.IGNORECASE)
    if not head_close:
        raise ValueError("HTML page has no closing </head> tag for entity graph")
    return html[:head_close.start()] + block + "\n" + html[head_close.start():]


def inject_entity_graph_pages(web_dir: Path) -> int:
    """Inject the shared graph into routable HTML and the article template."""
    updated = 0
    for html_path in sorted(web_dir.rglob("*.html")):
        with html_path.open("r", encoding="utf-8", newline="") as source:
            original = source.read()
        newline = "\r\n" if "\r\n" in original else "\n"
        content = original.replace("\r\n", "\n")
        rendered = inject_entity_graph(content)
        if rendered != content:
            with html_path.open("w", encoding="utf-8", newline=newline) as output:
                output.write(rendered)
            updated += 1
    return updated
