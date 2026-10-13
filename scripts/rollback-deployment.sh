#!/usr/bin/env bash
# 回滚 Cloudflare Pages 的生产部署 —— 把某个旧部署重新标记为生产（不重新构建、不重传，秒级生效）。
#
# 用法:
#   scripts/rollback-deployment.sh --list                    # 列出最近的生产部署
#   scripts/rollback-deployment.sh --deployment-id <id>      # 回到指定部署
#   scripts/rollback-deployment.sh --tag <publish tag>       # 回到该 Tag 发布的那一版
#                                                           #（部署时用 --commit-message=<tag> 写入，见 publish.yml）
#   scripts/rollback-deployment.sh --previous                # 回到当前生产部署的上一个
#
# 环境变量:
#   CLOUDFLARE_API_TOKEN   必需，权限 Account → Cloudflare Pages: Edit
#   CLOUDFLARE_ACCOUNT_ID  必需
#   CF_PROJECT             必需，Pages 项目名
#
# 需要 python3（解析 API 返回的 JSON）与 curl。
set -euo pipefail

API="https://api.cloudflare.com/client/v4"

MODE=""
TARGET=""
while [ $# -gt 0 ]; do
  case "$1" in
    --list) MODE=list; shift ;;
    --previous) MODE=previous; shift ;;
    --deployment-id) MODE=id; TARGET="$2"; shift 2 ;;
    --tag) MODE=tag; TARGET="$2"; shift 2 ;;
    -h|--help) sed -n '2,20p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "未知参数: $1" >&2; exit 2 ;;
  esac
done

[ -n "$MODE" ] || { echo "必须指定 --list / --previous / --deployment-id / --tag 之一" >&2; exit 2; }
: "${CLOUDFLARE_API_TOKEN:?需要环境变量 CLOUDFLARE_API_TOKEN}"
: "${CLOUDFLARE_ACCOUNT_ID:?需要环境变量 CLOUDFLARE_ACCOUNT_ID}"
: "${CF_PROJECT:?需要环境变量 CF_PROJECT（Pages 项目名）}"
command -v python3 >/dev/null || { echo "需要 python3" >&2; exit 1; }

DEPLOYMENTS_URL="$API/accounts/$CLOUDFLARE_ACCOUNT_ID/pages/projects/$CF_PROJECT/deployments"

fetch_production() {
  # 输出 TSV：id \t created_on \t commit_message \t commit_hash \t url，只含生产环境，按时间倒序
  curl -sS -m 30 -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" "$DEPLOYMENTS_URL?per_page=100" \
  | python3 -c '
import json, sys
try:
    payload = json.load(sys.stdin)
except Exception as exc:
    sys.exit(f"API 返回不是 JSON: {exc}")
if not payload.get("success", False):
    errs = payload.get("errors") or payload
    sys.exit(f"API 调用失败: {errs}")
rows = []
for d in payload.get("result") or []:
    if d.get("environment") != "production":
        continue
    md = d.get("metadata") or {}
    rows.append((d.get("created_on") or "", d.get("id") or "", md.get("commit_message") or "",
                 (md.get("commit_hash") or "")[:7], d.get("url") or ""))
rows.sort(reverse=True)
for created, did, msg, sha, url in rows:
    print(f"{did}\t{created}\t{msg}\t{sha}\t{url}")
'
}

case "$MODE" in
  list)
    echo "项目 $CF_PROJECT 的生产部署（新 → 旧）："
    fetch_production | while IFS=$'\t' read -r did created msg sha url; do
      printf '  %s  %-22s  %-7s  %s\n' "${did:0:8}" "$msg" "$sha" "$url"
    done
    ;;
  previous|id|tag)
    mapfile -t rows < <(fetch_production)
    if [ "${#rows[@]}" -eq 0 ]; then
      echo "错误：项目 $CF_PROJECT 还没有任何生产部署，无法回滚" >&2
      exit 1
    fi
    current_id="$(printf '%s\n' "${rows[0]}" | cut -f1)"
    target_id=""
    case "$MODE" in
      previous)
        if [ "${#rows[@]}" -lt 2 ]; then
          echo "错误：只有 1 个生产部署，没有可回退的上一个版本" >&2
          exit 1
        fi
        target_id="$(printf '%s\n' "${rows[1]}" | cut -f1)"
        ;;
      id) target_id="$TARGET" ;;
      tag)
        for row in "${rows[@]}"; do
          if [ "$(printf '%s' "$row" | cut -f3)" = "$TARGET" ]; then target_id="$(printf '%s' "$row" | cut -f1)"; break; fi
        done
        if [ -z "$target_id" ]; then
          echo "错误：找不到 Tag「$TARGET」对应的生产部署。现有部署：" >&2
          printf '  %s\n' "${rows[@]}" | cut -f1,3 >&2
          exit 1
        fi
        ;;
    esac

    if [ "$target_id" = "$current_id" ]; then
      echo "目标部署就是当前生产部署（${target_id:0:8}），什么都不用做。"
      exit 0
    fi

    target_desc="$(printf '%s\n' "${rows[@]}" | awk -F'\t' -v id="$target_id" '$1==id {print $3" ("substr($1,1,8)", "$4")"}')"
    echo "回滚：当前 ${current_id:0:8} → 目标 ${target_id:0:8}  ${target_desc}"

    resp="$(curl -sS -m 60 -X POST -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
            "$DEPLOYMENTS_URL/$target_id/rollback")"
    echo "$resp" | python3 -c '
import json, sys
payload = json.load(sys.stdin)
if not payload.get("success", False):
    errs = payload.get("errors") or payload
    sys.exit("回滚失败: %s" % (errs,))
res = payload.get("result") or {}
print("回滚已提交：新部署 %s → %s" % (str(res.get("id"))[:8], res.get("url")))
'
    if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
      {
        echo "## 已回滚"
        echo
        echo "- 目标部署：\`${target_id:0:8}\` ${target_desc}"
        echo "- 原生产部署：\`${current_id:0:8}\`"
      } >> "$GITHUB_STEP_SUMMARY"
    fi
    ;;
esac
