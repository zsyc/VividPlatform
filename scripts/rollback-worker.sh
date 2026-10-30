#!/usr/bin/env bash
# 把 Cloudflare Worker（静态资源模式）回滚到指定版本。
#
# 用法：
#   scripts/rollback-worker.sh --list                        # 只看历史部署，不动线上
#   scripts/rollback-worker.sh --previous                    # 回到上一版
#   scripts/rollback-worker.sh --version-id <uuid>           # 回到指定版本
#   scripts/rollback-worker.sh --tag publish-v2026.10.13.1   # 回到某个发布 Tag 当时的版本
#   DRY_RUN=1 scripts/rollback-worker.sh --previous          # 只打印将要执行的命令
#
# 需要环境变量：CLOUDFLARE_API_TOKEN、CLOUDFLARE_ACCOUNT_ID、CF_WORKER
#   测试钩子：DEPLOYMENTS_JSON_FILE=<文件> 时用本地 JSON 代替线上 API（用于离线演练）
#
# 与 Pages 版本的关键差别（别混用）：Worker 的回滚单位是「版本(version)」，
# 不是部署(deployment)；wrangler 命令是 `wrangler rollback <version-id>`。
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CF_WORKER="${CF_WORKER:-vividplatform}"
DRY_RUN="${DRY_RUN:-0}"

usage() {
  sed -n '2,12p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
  exit "${1:-1}"
}

MODE=""
VALUE=""
while [ $# -gt 0 ]; do
  case "$1" in
    --list)       MODE="list" ;;
    --previous)   MODE="previous" ;;
    --version-id) MODE="version-id"; VALUE="${2:-}"; shift ;;
    --tag)        MODE="tag";        VALUE="${2:-}"; shift ;;
    -h|--help)    usage 0 ;;
    *)            echo "未知参数：$1" >&2; usage 1 ;;
  esac
  # 注意：不带值的 --version-id/--tag 会让第二次 shift 无参数可移，
  # 裸 shift 在 set -e 下会静默退出（曾经踩到），所以容忍失败。
  shift || true
done
[ -n "$MODE" ] || usage 1
if [ "$MODE" = "version-id" ] && [ -z "$VALUE" ]; then
  echo "--version-id 需要一个 uuid" >&2; exit 1
fi
if [ "$MODE" = "tag" ] && [ -z "$VALUE" ]; then
  echo "--tag 需要一个发布 Tag（形如 publish-v2026.10.13.1）" >&2; exit 1
fi

# ---- 取部署历史 ------------------------------------------------------------
if [ -n "${DEPLOYMENTS_JSON_FILE:-}" ]; then
  [ -f "$DEPLOYMENTS_JSON_FILE" ] || { echo "找不到 DEPLOYMENTS_JSON_FILE：$DEPLOYMENTS_JSON_FILE" >&2; exit 1; }
  json="$(cat "$DEPLOYMENTS_JSON_FILE")"
  echo "（离线模式：使用 ${DEPLOYMENTS_JSON_FILE}）" >&2
else
  : "${CLOUDFLARE_API_TOKEN:?需要环境变量 CLOUDFLARE_API_TOKEN（这条命令要碰线上，必须显式提供）}"
  : "${CLOUDFLARE_ACCOUNT_ID:?需要环境变量 CLOUDFLARE_ACCOUNT_ID}"
  api="https://api.cloudflare.com/client/v4/accounts/${CLOUDFLARE_ACCOUNT_ID}/workers/scripts/${CF_WORKER}/deployments"
  json="$(curl -sS -m 30 -H "Authorization: Bearer ${CLOUDFLARE_API_TOKEN}" "$api")"
fi

parser() { python3 "$SCRIPT_DIR/worker-deployments.py" "$@"; }

# ---- 只看历史 --------------------------------------------------------------
if [ "$MODE" = "list" ]; then
  printf '%s' "$json" | parser list
  exit 0
fi

# ---- 解析出目标 version_id -------------------------------------------------
case "$MODE" in
  previous)   target="$(printf '%s' "$json" | parser previous-version)" ;;
  version-id) target="$VALUE" ;;
  tag)        target="$(printf '%s' "$json" | parser find-tag "$VALUE")" ;;
esac
[ -n "$target" ] || { echo "解析目标版本失败" >&2; exit 1; }

echo "目标版本：$target" >&2
echo "Worker：$CF_WORKER" >&2

reason="回滚到 ${MODE}${VALUE:+ $VALUE}"
cmd=(npx --yes wrangler@4 rollback "$target" --name "$CF_WORKER" --message "$reason")

if [ "$DRY_RUN" = "1" ]; then
  echo "DRY_RUN=1，将要执行：${cmd[*]}"
  exit 0
fi

: "${CLOUDFLARE_API_TOKEN:?需要环境变量 CLOUDFLARE_API_TOKEN}"
: "${CLOUDFLARE_ACCOUNT_ID:?需要环境变量 CLOUDFLARE_ACCOUNT_ID}"
echo "执行：${cmd[*]}" >&2
"${cmd[@]}"
echo "回滚完成 → 版本 $target"
