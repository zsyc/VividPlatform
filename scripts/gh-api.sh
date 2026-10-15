#!/usr/bin/env bash
# 用只读 token 读 GitHub Actions 的运行记录与日志（没有 gh CLI 时的替代品）。
#
# 用法：
#   scripts/gh-api.sh runs [条数]        # 最近的运行（id / 状态 / 结论 / 提交 / 时间）
#   scripts/gh-api.sh jobs <run_id>      # 某次运行里各 job 的状态（含失败的那一步）
#   scripts/gh-api.sh log <job_id>       # 打印某个 job 的完整日志
#   scripts/gh-api.sh failed [run_id]    # 最近一次（或指定）失败运行里，失败 job 的日志
#
# Token 来源：环境变量 GITHUB_API_TOKEN，或从 $HERMES_HOME/.env 里读（不打印值）。
# 权限要求（只读即可）：Actions: Read-only + Contents: Read-only，且只授本仓库。
set -euo pipefail

REPO="${GH_REPO:-zsyc/VividPlatform}"
ENV_FILE="${HERMES_HOME:-/opt/data}/.env"
API="https://api.github.com"

cmd="${1:-}"; shift || true
case "$cmd" in
  ""|-h|--help) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac

if [ -z "${GITHUB_API_TOKEN:-}" ] && [ -f "$ENV_FILE" ]; then
  # 只取需要的这一行，避免把整个 .env 灌进环境
  GITHUB_API_TOKEN="$(grep -m1 '^GITHUB_API_TOKEN=' "$ENV_FILE" | cut -d= -f2- | tr -d '"'"'"'\r' || true)"
fi
if [ -z "${GITHUB_API_TOKEN:-}" ]; then
  cat >&2 <<'EOF'
错误：找不到 GITHUB_API_TOKEN。

请把只读 token 写进 $HERMES_HOME/.env（默认 /opt/data/.env），格式一行：
  GITHUB_API_TOKEN=github_pat_xxxxxxxx
（不要加引号、不要加空格；文件权限保持 600）

需要的最小权限：Repository permissions → Actions: Read-only、Contents: Read-only，
且 Repository access 只勾 VividPlatform 一个仓库。
EOF
  exit 1
fi

api() { curl -sS -m 40 -H "Authorization: Bearer $GITHUB_API_TOKEN" \
        -H "Accept: application/vnd.github+json" -H "X-GitHub-Api-Version: 2022-11-28" "$@"; }

# 统一的错误解释：401/403/404 在私有仓库上都可能只是权限不对
check() {
  python3 - "$1" <<'PY'
import json, sys
raw = sys.argv[1]
try:
    d = json.loads(raw)
except Exception:
    sys.exit(0)
msg = d.get("message") if isinstance(d, dict) else None
if not msg:
    sys.exit(0)
print(f"⚠ GitHub API 报错：{msg}", file=sys.stderr)
if "Bad credentials" in msg:
    print("  → token 无效/被撤销/复制不完整", file=sys.stderr)
elif msg == "Not Found":
    print("  → 404：token 没有这个仓库的权限，或仓库名写错（私有仓库无权限时也返回 404）", file=sys.stderr)
elif "Forbidden" in msg or "not accessible" in msg:
    print("  → 权限不足：需要 Repository permissions → Actions: Read-only", file=sys.stderr)
sys.exit(1)
PY
}

case "$cmd" in
  runs)
    n="${1:-5}"
    raw="$(api "$API/repos/$REPO/actions/runs?per_page=$n")"
    check "$raw"
    python3 - "$raw" <<'PY'
import json, sys
d = json.loads(sys.argv[1])
runs = d.get("workflow_runs") or []
if not runs:
    print("（没有运行记录）"); raise SystemExit
for r in runs:
    print(f"{r['id']}  {r['status']:<11} {str(r['conclusion']):<9} {r['event']:<16} "
          f"{(r.get('display_title') or '')[:38]:<38} {r['created_at']}")
PY
    ;;

  jobs)
    [ -n "${1:-}" ] || { echo "用法: gh-api.sh jobs <run_id>" >&2; exit 1; }
    raw="$(api "$API/repos/$REPO/actions/runs/$1/jobs")"
    check "$raw"
    python3 - "$raw" <<'PY'
import json, sys
d = json.loads(sys.argv[1])
jobs = d.get("jobs") or []
if not jobs:
    print("（没有 job）"); raise SystemExit
for j in jobs:
    mark = "✗" if j.get("conclusion") == "failure" else ("✓" if j.get("conclusion") == "success" else "…")
    print(f"{mark} {j['name']}  [{j['status']}/{j.get('conclusion')}]  job_id={j['id']}")
    for s in j.get("steps", []):
        if s.get("conclusion") in ("failure", "cancelled", "timed_out") or s.get("status") != "completed":
            print(f"     ↳ {s['number']}. {s['name']}  [{s.get('status')}/{s.get('conclusion')}]")
PY
    ;;

  log)
    [ -n "${1:-}" ] || { echo "用法: gh-api.sh log <job_id>" >&2; exit 1; }
    curl -sSL -m 60 -H "Authorization: Bearer $GITHUB_API_TOKEN" \
      "$API/repos/$REPO/actions/jobs/$1/logs"
    ;;

  failed)
    rid="${1:-}"
    if [ -z "$rid" ]; then
      rid="$(api "$API/repos/$REPO/actions/runs?per_page=10" | python3 -c '
import json,sys
d=json.load(sys.stdin)
for r in d.get("workflow_runs") or []:
    if r.get("conclusion")=="failure":
        print(r["id"]); break')"
    fi
    [ -n "$rid" ] || { echo "最近没有失败的运行" >&2; exit 0; }
    echo "=== 运行 $rid 的失败 job 日志 ==="
    raw="$(api "$API/repos/$REPO/actions/runs/$rid/jobs")"
    ids="$(printf '%s' "$raw" | python3 -c '
import json,sys
d=json.load(sys.stdin)
for j in d.get("jobs") or []:
    if j.get("conclusion")=="failure":
        print(j["id"], j["name"])')"
    [ -n "$ids" ] || { echo "（该运行没有失败的 job）"; exit 0; }
    while read -r jid jname; do
      echo; echo "########## $jname (job $jid) ##########"
      curl -sSL -m 60 -H "Authorization: Bearer $GITHUB_API_TOKEN" \
        "$API/repos/$REPO/actions/jobs/$jid/logs" | tail -60
    done <<< "$ids"
    ;;

  *)
    echo "未知子命令：$cmd" >&2
    sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'
    exit 1
    ;;
esac
