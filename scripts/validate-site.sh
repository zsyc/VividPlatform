#!/usr/bin/env bash
# 校验待部署目录（默认 dist/）。任何一项不过就 exit 1 —— 失败关闭，绝不"警告后继续发"。
#
# 用法:
#   scripts/validate-site.sh [--root <目录>] [--tag <publish tag>]
#                            [--max-file-mib <n>] [--max-files <n>]
#
# 检查项:
#   --tag 给了才查：Tag 名必须匹配 ^publish-vYYYY.MM.DD.N$
#   单文件 ≤ 25 MiB、文件数 < 20000（Cloudflare Pages 的硬限额）
#   禁 node_modules / .git / .env 残留
#   大小写冲突（Actions 跑在 Linux，Windows 上写文件发现不了）
#   符号链接（Pages 上传不跟随，会静默丢内容）
#   站点目录（<类型>/<名称>/）缺 index.html
#   文件名含空格（警告，不拦）
#
# 类型目录 = dist/ 下名字不以 "_" 或 "." 开头、且不等于 shared 的目录。
set -euo pipefail

MAX_FILE_MIB=25
MAX_FILES=20000
TAG=""
ROOT=""

while [ $# -gt 0 ]; do
  case "$1" in
    --root) ROOT="$2"; shift 2 ;;
    --tag) TAG="$2"; shift 2 ;;
    --max-file-mib) MAX_FILE_MIB="$2"; shift 2 ;;
    --max-files) MAX_FILES="$2"; shift 2 ;;
    -h|--help) sed -n '2,18p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "未知参数: $1" >&2; exit 2 ;;
  esac
done

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[ -n "$ROOT" ] || ROOT="$REPO_ROOT/dist"
case "$ROOT" in /*) ;; *) ROOT="$REPO_ROOT/$ROOT" ;; esac
ROOT="${ROOT%/}"

fail=0
section() { printf '\n== %s\n' "$1"; }
ok()      { printf '   ✓ %s\n' "$1"; }
bad()     { printf '   ✗ %s\n' "$1"; fail=1; }
warn()    { printf '   ! %s\n' "$1"; }

section "目标目录"
if [ -d "$ROOT" ]; then ok "$ROOT"; else bad "目录不存在：${ROOT}（先跑 scripts/build-dist.sh）"; exit 1; fi

if [ -n "$TAG" ]; then
  section "发布 Tag"
  if printf '%s' "$TAG" | grep -Eq '^publish-v[0-9]{4}\.[0-9]{2}\.[0-9]{2}\.[0-9]+$'; then
    ok "「${TAG}」符合 ^publish-vYYYY.MM.DD.N\$"
  else
    bad "「${TAG}」不符合 ^publish-vYYYY.MM.DD.N\$ —— fail closed，不发布"
  fi
fi

section "文件数量与体积"
file_count="$(find "$ROOT" -type f | wc -l | tr -d ' ')"
if [ "$file_count" -ge "$MAX_FILES" ]; then
  bad "$file_count 个文件，达到或超过上限 $MAX_FILES"
else
  ok "$file_count 个文件（上限 ${MAX_FILES}）"
fi

max_bytes=$((MAX_FILE_MIB * 1024 * 1024))
big_count=0
while IFS= read -r f; do
  [ -n "$f" ] || continue
  big_count=$((big_count + 1))
  [ "$big_count" -le 5 ] && bad "超过 ${MAX_FILE_MIB} MiB：${f#"$ROOT"/}"
done < <(find "$ROOT" -type f -size +"${max_bytes}c" | sort)
if [ "$big_count" -eq 0 ]; then
  ok "单文件都 ≤ ${MAX_FILE_MIB} MiB"
elif [ "$big_count" -gt 5 ]; then
  bad "（另有 $((big_count - 5)) 个超限文件未逐条列出）"
fi

section "禁止的残留"
found_forbidden=0
while IFS= read -r p; do
  [ -n "$p" ] || continue
  found_forbidden=$((found_forbidden + 1))
  bad "禁止出现：${p#"$ROOT"/}"
done < <(find "$ROOT" \( -name node_modules -o -name .git -o -name .env -o -name '.env.*' \) | sort)
[ "$found_forbidden" -eq 0 ] && ok "没有 node_modules / .git / .env"

section "大小写冲突"
collisions=""
if [ -d "$ROOT" ]; then
  collisions="$(cd "$ROOT" && find . -mindepth 1 | sed 's|^\./||' | tr 'A-Z' 'a-z' | LC_ALL=C sort | uniq -d)"
fi
if [ -n "$collisions" ]; then
  while IFS= read -r c; do
    [ -n "$c" ] || continue
    bad "仅有大小写不同，部署后互相覆盖：$c"
  done <<< "$collisions"
else
  ok "没有大小写冲突"
fi

section "符号链接"
link_count=0
while IFS= read -r p; do
  [ -n "$p" ] || continue
  link_count=$((link_count + 1))
  bad "符号链接不会被上传：${p#"$ROOT"/}"
done < <(find "$ROOT" -type l | sort)
[ "$link_count" -eq 0 ] && ok "没有符号链接"

section "站点目录结构"
site_count=0
missing_index=0
shopt -s nullglob
for type_path in "$ROOT"/*/; do
  type_name="$(basename "$type_path")"
  case "$type_name" in _*|.*|shared) continue ;; esac
  has_site=0
  for site_path in "$type_path"*/; do
    has_site=1
    site_count=$((site_count + 1))
    if [ ! -f "$site_path/index.html" ]; then
      missing_index=$((missing_index + 1))
      bad "缺少 index.html：$type_name/$(basename "$site_path")/"
    fi
  done
  [ "$has_site" -eq 1 ] || warn "类型目录 $type_name/ 里没有站点"
done
shopt -u nullglob
if [ "$site_count" -eq 0 ]; then
  warn "一个站点都没有（能发布，但线上只有一个空列表页）"
elif [ "$missing_index" -eq 0 ]; then
  ok "$site_count 个站点，每个都有 index.html"
fi

if [ -f "$ROOT/_meta.json" ]; then
  ok "_meta.json 存在（可追溯 tag/commit）"
else
  warn "_meta.json 不存在 —— 这个目录可能不是 build-dist.sh 生成的"
fi

section "文件名"
space_count=0
while IFS= read -r p; do
  [ -n "$p" ] || continue
  space_count=$((space_count + 1))
  warn "文件名含空格，URL 里会变成 %20：${p#"$ROOT"/}"
done < <(find "$ROOT" -name '* *' | sort)
[ "$space_count" -eq 0 ] && ok "没有含空格的文件名"

printf '\n'
if [ "$fail" -eq 0 ]; then
  echo "校验通过 ✅  $ROOT"
  exit 0
fi
echo "校验失败 ❌  有项目没通过，不要发布。" >&2
exit 1
