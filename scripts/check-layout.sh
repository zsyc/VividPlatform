#!/usr/bin/env bash
# 布局校验：拦住"仓库结构被随意扩张"。
#
# 为什么需要它：build-dist.sh 只读 sites/，validate-site.sh 只查 dist/，
# 所以仓库根被塞进 app/ src/ lib/ 这类目录时，流水线依然是绿的。
# 这个脚本是唯一会对此变红的地方。
#
# 用法：
#   scripts/check-layout.sh [--root <目录>]
# 退出码：0 = 布局合法；1 = 有非法条目（逐条打印原因）
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
while [ $# -gt 0 ]; do
  case "$1" in
    --root) [ $# -ge 2 ] || { echo "错误：--root 缺少值" >&2; exit 2; }; ROOT="$2"; shift 2 ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "错误：未知参数 $1" >&2; exit 2 ;;
  esac
done
[ -d "$ROOT" ] || { echo "错误：目录不存在 $ROOT" >&2; exit 2; }

# 顶层唯一允许的条目（目录必须带结尾斜杠）
ALLOWED_TOP=".agents/ .github/ .gitignore AGENTS.md README.md dist/ scripts/ sites/ src/ wrangler.jsonc"
# sites/ 下的类别白名单（单数）
ALLOWED_CATEGORIES="game tool report temporary"

bad=0
ok()  { printf '   ✓ %s\n' "$1"; }
err() { printf '   ✗ %s\n' "$1"; bad=1; }

echo "== 顶层条目白名单 =="
echo "  允许：$ALLOWED_TOP"
while IFS= read -r name; do
  [ "$name" = ".git" ] && continue
  # 被 .gitignore 忽略的条目进不了 git，CI 也看不到，不参与判定（如 .wrangler/ 缓存）
  if git -C "$ROOT" rev-parse --git-dir >/dev/null 2>&1; then
    git -C "$ROOT" check-ignore -q --no-index "$name" 2>/dev/null && continue
  fi
  if [ -d "$ROOT/$name" ]; then entry="$name/"; else entry="$name"; fi
  case " $ALLOWED_TOP " in
    *" $entry "*) ;;
    *) err "非法顶层条目：$entry
       合法位置：sites/<类别>/<名称>/（类别限 game/tool/report/temporary）
       允许的顶层条目：$ALLOWED_TOP
       确需新增顶层条目：同时修改本脚本的 ALLOWED_TOP，并在提交说明里写明用途" ;;
  esac
done < <(ls -A "$ROOT")

echo "== sites/ 类别白名单 =="
echo "  允许：${ALLOWED_CATEGORIES}（单数）"
if [ -d "$ROOT/sites" ]; then
  while IFS= read -r cat; do
    [ -z "$cat" ] && continue
    case " $ALLOWED_CATEGORIES " in
      *" $cat "*) ;;
      *) err "非法类别目录：sites/$cat/ —— 只允许 $ALLOWED_CATEGORIES" ;;
    esac
  done < <(find "$ROOT/sites" -mindepth 1 -maxdepth 1 -type d -exec basename {} \; | sort)
fi

echo "== src/ 站点源码与登记的生成器例外 =="
if [ -d "$ROOT/src" ]; then
  apps=0
  generators=0
  while IFS= read -r d; do
    name=${d##*/}
    if [ "$name" = "kelp" ]; then
      generators=$((generators + 1))
      [ -f "$d/render_manual_layout.py" ] || err "src/kelp/ 缺少 render_manual_layout.py"
      [ -f "$d/README.md" ] || err "src/kelp/ 缺少 README.md"
      images="$(find "$d" \( -path "$d/local" -o -path "$d/ui/assets" \) -prune -o -type f \( -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.png' \) -print -quit)"
      [ -z "$images" ] || err "src/kelp/ 的 local/ 与 ui/assets/ 之外不得存放图片：${images#$ROOT/}"
      if git -C "$ROOT" rev-parse --show-toplevel >/dev/null 2>&1; then
        tracked_local="$(git -C "$ROOT" ls-files -- src/kelp/local/)"
        [ -z "$tracked_local" ] || err "src/kelp/local/ 为本地资料目录，不得跟踪文件"
      fi
      continue
    fi
    apps=$((apps + 1))
    if [ ! -f "$d/package.json" ]; then
      err "src/$name/ 缺少 package.json —— 普通 src/ 子目录必须是可构建的站点源码"
    fi
  done < <(find "$ROOT/src" -mindepth 1 -maxdepth 1 -type d | sort)
  [ "$apps" -gt 0 ] && ok "$apps 个普通站点源码目录都有 package.json"
  [ "$generators" -gt 0 ] && ok "Kelp 源码及离线生成器例外已登记（local/ 不跟踪）"
fi

echo "== 每个站点目录必须有 index.html =="
if [ -d "$ROOT/sites" ]; then
  sites=0
  while IFS= read -r d; do
    sites=$((sites + 1))
    [ -f "$d/index.html" ] || err "站点缺 index.html：${d#$ROOT/}/"
  done < <(find "$ROOT/sites" -mindepth 2 -maxdepth 2 -type d | sort)
  [ "$sites" -gt 0 ] && ok "$sites 个站点目录都检查过"
fi

echo
if [ "$bad" -ne 0 ]; then
  echo "布局校验失败 ❌  —— 结构不符合约定，拒绝继续。"
  exit 1
fi
echo "布局校验通过 ✅  $ROOT"
