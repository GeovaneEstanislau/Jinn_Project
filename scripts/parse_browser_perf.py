import argparse
import json
import re
import statistics
from collections import defaultdict
from pathlib import Path


PERF_RE = re.compile(
    r"\[BROWSER-PERF\]\s+url=(?P<url>\S+)\s+status=(?P<status>\d+)\s+"
    r"cache=(?P<cache>cold|warm|unknown|none)\s+"
    r"(?:dns_us=(?P<dns_us>\d+)|dns_ms=(?P<dns_ms>\d+))\s+"
    r"(?:tcp_us=(?P<tcp_us>\d+)|tcp_ms=(?P<tcp_ms>\d+))\s+"
    r"(?:tls_us=(?P<tls_us>\d+)|tls_ms=(?P<tls_ms>\d+))\s+"
    r"(?:ttfb_us=(?P<ttfb_us>\d+)|ttfb_ms=(?P<ttfb_ms>\d+))\s+"
    r"(?:recv_us=(?P<recv_us>\d+)|recv_ms=(?P<recv_ms>\d+))\s+"
    r"(?:parse_us=(?P<parse_us>\d+)|parse_ms=(?P<parse_ms>\d+))\s+"
    r"(?:layout_us=(?P<layout_us>\d+)|layout_ms=(?P<layout_ms>\d+))\s+"
    r"(?:paint_us=(?P<paint_us>\d+)|paint_ms=(?P<paint_ms>\d+))\s+"
    r"(?:total_us=(?P<total_us>\d+)|total_ms=(?P<total_ms>\d+))\s+bytes=(?P<bytes>\d+)"
    r"(?:\s+source=(?P<source>\S+))?"
)
MEM_RE = re.compile(
    r"\[BROWSER-MEM\]\s+session_bytes=(?P<session>\d+)\s+dom_bytes=(?P<dom>\d+)\s+"
    r"layout_bytes=(?P<layout>\d+)\s+css_bytes=(?P<css>\d+)\s+"
    r"window_buf_bytes=(?P<window>\d+)"
    r"(?:\s+tab_pool_bytes=(?P<tab_pool>\d+)\s+open_tabs=(?P<open_tabs>\d+)\s+active_tab=(?P<active_tab>\d+))?"
    r"\s+frames_used=(?P<frames_used>\d+)\s+frames_total=(?P<frames_total>\d+)"
)
TRUNC_RE = re.compile(
    r"\[BROWSER-TRUNC\]\s+kind=(?P<kind>\S+)\s+limit=(?P<limit>\d+)\s+url=(?P<url>\S+)"
)

STAGES = ["dns_us", "tcp_us", "tls_us", "ttfb_us", "recv_us", "parse_us", "layout_us", "paint_us", "total_us", "bytes"]


def metric_us(row, name):
    value = row.get(f"{name}_us")
    if value is not None:
        return int(value)
    return int(row[f"{name}_ms"]) * 1000


def median(values):
    return statistics.median(values) if values else None


def parse_log(text):
    perf = []
    memory = []
    truncation = []
    for line in text.splitlines():
        match = PERF_RE.search(line)
        if match:
            row = match.groupdict()
            perf.append({
                "url": row["url"],
                "status": int(row["status"]),
                "cache": row["cache"],
                "dns_us": metric_us(row, "dns"),
                "tcp_us": metric_us(row, "tcp"),
                "tls_us": metric_us(row, "tls"),
                "ttfb_us": metric_us(row, "ttfb"),
                "recv_us": metric_us(row, "recv"),
                "parse_us": metric_us(row, "parse"),
                "layout_us": metric_us(row, "layout"),
                "paint_us": metric_us(row, "paint"),
                "total_us": metric_us(row, "total"),
                "bytes": int(row["bytes"]),
                "source": row.get("source") or "page",
            })
            continue
        match = MEM_RE.search(line)
        if match:
            memory.append({
                key: int(value)
                for key, value in match.groupdict().items()
                if value is not None
            })
            continue
        match = TRUNC_RE.search(line)
        if match:
            truncation.append({
                "kind": match.group("kind"),
                "limit": int(match.group("limit")),
                "url": match.group("url"),
            })
    return perf, memory, truncation


def summarize(perf):
    buckets = defaultdict(list)
    for row in perf:
        buckets[(row["url"], row["cache"])].append(row)
    result = {}
    for (url, state), rows in sorted(buckets.items()):
        stage_values = {}
        for stage in STAGES:
            values = [row[stage] for row in rows]
            stage_values[stage] = {
                "minimum": min(values),
                "median": median(values),
                "maximum": max(values),
                "count": len(values),
            }
        result.setdefault(url, {})[state] = stage_values
    return result


def to_markdown(summary, memory, truncation):
    lines = ["# Jinn Browser Performance", "", "| URL | Estado | Etapa | Mínimo | Mediana | Máximo | Amostras |", "|---|---|---|---:|---:|---:|---:|"]
    for url, states in summary.items():
        for state, stages in states.items():
            for stage, values in stages.items():
                med = values["median"]
                med_text = str(int(med)) if isinstance(med, int) else str(med)
                lines.append(
                    f"| `{url}` | {state} | {stage} | {values['minimum']} | {med_text} | {values['maximum']} | {values['count']} |"
                )
    lines.extend(["", "## Memoria", "", "| Campo | Minimo | Mediana | Maximo |"])
    lines.append("|---|---:|---:|---:|")
    if memory:
        fields = memory[0].keys()
        for field in fields:
            values = [row[field] for row in memory]
            med = median(values)
            med_text = str(int(med)) if isinstance(med, int) else str(med)
            lines.append(f"| {field} | {min(values)} | {med_text} | {max(values)} |")
    else:
        lines.append("| nenhuma amostra real | - | - | - |")
    lines.extend(["", "## Truncamentos", "", "| kind | limit | url |", "|---|---:|---|"])
    if truncation:
        for row in truncation:
            lines.append(f"| {row['kind']} | {row['limit']} | `{row['url']}` |")
    else:
        lines.append("| nenhuma linha real detectada | - | - |")
    return "\n".join(lines) + "\n"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("logs", nargs="+")
    parser.add_argument("--json-out")
    parser.add_argument("--md-out")
    args = parser.parse_args()

    perf = []
    memory = []
    truncation = []
    for log in args.logs:
        text = Path(log).read_text(encoding="utf-8", errors="replace")
        p, m, t = parse_log(text)
        perf.extend(p)
        memory.extend(m)
        truncation.extend(t)

    summary = summarize(perf)
    document = to_markdown(summary, memory, truncation)
    if args.md_out:
        Path(args.md_out).write_text(document, encoding="utf-8")
    else:
        print(document)
    if args.json_out:
        Path(args.json_out).write_text(json.dumps({
            "summary": summary,
            "memory": memory,
            "truncation": truncation,
        }, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
