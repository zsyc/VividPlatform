#!/usr/bin/env python3
"""校验新发布 Tag 的版本号大于线上已发布的版本（等价于 Tag 不可变）。

用法:
    curl -sS https://<站点>/_meta.json | scripts/check-version-monotonic.py publish-v2026.10.13.1

退出码:
    0  通过（或线上还没有 _meta.json，跳过检查）
    1  失败关闭（新版本不大于线上，或线上 _meta.json 不是合法 JSON）
"""
import json
import re
import sys

PATTERN = re.compile(r"^publish-v(\d{4})\.(\d{2})\.(\d{2})\.(\d+)$")


def key(tag: str):
    m = PATTERN.match(tag or "")
    return tuple(int(x) for x in m.groups()) if m else None


def main() -> int:
    new = sys.argv[1] if len(sys.argv) > 1 else ""
    raw = sys.stdin.read().strip()
    if not raw:
        print("线上没有 _meta.json（首次发布，或站点暂时不可达）—— 跳过单调性检查")
        return 0
    try:
        data = json.loads(raw)
    except Exception:
        print("线上 /_meta.json 不是合法 JSON —— 失败关闭，人工确认后再发", file=sys.stderr)
        return 1

    live = str(data.get("tag") or "")
    live_key, new_key = key(live), key(new)
    if new_key is None:
        print(f"新 Tag 不合法: {new!r}", file=sys.stderr)
        return 1
    if live_key is None:
        print(f"线上版本是 {live!r}（不是标准 publish tag）—— 跳过单调性检查")
        return 0
    if new_key <= live_key:
        print(f"新版本 {new} 不大于线上 {live} —— 失败关闭（Tag 不可变）", file=sys.stderr)
        return 1
    print(f"版本单调：{live} → {new}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
