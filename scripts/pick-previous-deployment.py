#!/usr/bin/env python3
"""从 Cloudflare Pages 的 deployments API 返回里取出「当前生产部署」的 id。

用法（stdin 传入 API 的 JSON）:
    curl -sS -H "Authorization: Bearer $TOKEN" "<deployments url>" | scripts/pick-previous-deployment.py

输出：部署 id；没有生产部署（首次发布）或 JSON 不可解析时输出空行并以 0 退出 ——
调用方用「输出是否为空」判断有没有可回退的版本。
"""
import json
import sys

try:
    payload = json.load(sys.stdin)
except Exception:
    print("")
    raise SystemExit(0)

production = [d for d in (payload.get("result") or []) if d.get("environment") == "production"]

if not production:
    print("")
    raise SystemExit(0)

# API 默认按时间倒序，但显式排一次更稳
production.sort(key=lambda d: d.get("created_on") or "", reverse=True)
print(production[0].get("id") or "")
