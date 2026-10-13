#!/usr/bin/env python3
"""断言最近一次 Pages 部署是「生产部署」，而不是预览部署。

为什么需要：Direct Upload 项目在控制台里没有 production branch 开关（只有 Git 集成项目有），
改它只能调 API。如果项目的 production branch 不是我们传的 --branch，部署会静默变成预览：
Actions 全绿、日志正常，但自定义域名永远不更新。这个断言把这个失败模式变成一次红色的部署。

用法（stdin 传 deployments API 的 JSON）:
    curl -sS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
      "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/pages/projects/$CF_PROJECT/deployments?per_page=1" \
      | scripts/check-deployment-is-production.py

退出码：0 = 生产部署；1 = 不是生产部署（并打印修复命令）
"""
import json
import os
import sys


def main() -> int:
    try:
        payload = json.load(sys.stdin)
    except Exception as exc:
        print(f"无法解析 deployments API 返回：{exc}", file=sys.stderr)
        return 1

    if not payload.get("success", False):
        print(f"API 调用失败：{payload.get('errors') or payload}", file=sys.stderr)
        return 1

    deployments = payload.get("result") or []
    if not deployments:
        print("部署列表为空，无法判断这次部署是生产还是预览", file=sys.stderr)
        return 1

    deployments.sort(key=lambda d: d.get("created_on") or "", reverse=True)
    latest = deployments[0]
    environment = latest.get("environment")
    deployment_id = str(latest.get("id") or "")[:8]
    url = latest.get("url") or "（无 URL）"

    if environment == "production":
        print(f"✓ 最新部署 {deployment_id} 是生产部署 → {url}")
        return 0

    account_id = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "<account_id>")
    project = os.environ.get("CF_PROJECT", "<project_name>")
    branch = os.environ.get("DEPLOY_BRANCH", "main")

    print(f"✗ 最新部署 {deployment_id} 是预览部署（environment={environment!r}）", file=sys.stderr)
    print(f"  原因：项目 {project} 的 production branch 不是 {branch!r}，", file=sys.stderr)
    print("  所以推上来的这一版只出现在预览别名里，自定义域名仍然是旧内容。", file=sys.stderr)
    print("", file=sys.stderr)
    print("  修复（Direct Upload 项目只能走 API）：", file=sys.stderr)
    print(
        f'    curl -X PATCH "https://api.cloudflare.com/client/v4/accounts/{account_id}'
        f'/pages/projects/{project}" -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" '
        f'-H "Content-Type: application/json" -d \'{{"production_branch": "{branch}"}}\'',
        file=sys.stderr,
    )
    print("", file=sys.stderr)
    print(f"  修好后用**新的 Tag** 重发（旧 Tag 不可重推）。", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
