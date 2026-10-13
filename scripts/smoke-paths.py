#!/usr/bin/env python3
"""列出需要冒烟检查的 URL 路径：根路径、robots.txt，以及 dist/_meta.json 里的每个站点。

用法:
    scripts/smoke-paths.py dist/_meta.json
"""
import json
import sys


def main() -> int:
    path = sys.argv[1] if len(sys.argv) > 1 else "dist/_meta.json"
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)

    paths = ["/", "/robots.txt"]
    paths += [s["path"] for s in data.get("sites", []) if s.get("path")]

    seen = set()
    for p in paths:
        if p not in seen:
            seen.add(p)
            print(p)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
