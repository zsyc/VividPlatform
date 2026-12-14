#!/usr/bin/env bash
# 把 src/kelp 的可玩页面（Demo 版）打包成静态站点 sites/game/kelp/。
#
# 用法:
#   scripts/package-kelp-site.sh
#
# 说明:
#   - sites/ 是产物层，不要手改；改玩法请改 src/kelp 再跑本脚本。
#   - 只拷贝运行时需要的浏览器模块（不含 *.test.js 与 debug-*）和已托管底图 assets/board-clean.jpg；
#     local/ 其余本地资料不参与发布。
#   - sites/game/kelp/index.html 由本脚本生成，只负责跳转到 ./ui/table.html。
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$REPO_ROOT/src/kelp"
DST="$REPO_ROOT/sites/game/kelp"

[ -d "$SRC" ] || { echo "错误：找不到 $SRC" >&2; exit 1; }
for f in \
  ui/table.html \
  ui/table.js \
  ui/tokens.css \
  ui/uikit.html \
  ui/assets/board-clean.jpg \
  geometry/board-slots.js \
  interaction/interaction.js \
  interaction/local-save.js \
  interaction/local-sync.js \
  interaction/ai-driver.js \
  interaction/swift-routes.js \
  interaction/keyboard-activation.js \
  ai/index.js \
  ai/belief.js \
  ai/search.js \
  ai/heuristics-octopus.js \
  ai/heuristics-shark.js
do
  [ -f "$SRC/$f" ] || { echo "错误：缺少必需文件 src/kelp/$f" >&2; exit 1; }
done

rm -rf "$DST"
mkdir -p "$DST/ui/assets" "$DST/engine" "$DST/interaction" "$DST/geometry" "$DST/ai"

cp "$SRC/ui/table.html" "$SRC/ui/table.js" "$SRC/ui/tokens.css" "$SRC/ui/uikit.html" "$DST/ui/"
cp "$SRC/ui/assets/board-clean.jpg" "$DST/ui/assets/"

cp "$SRC"/engine/*.js "$DST/engine/"
rm -f "$DST"/engine/*.test.js
rm -f "$DST"/engine/debug-*.js

cp "$SRC/interaction/interaction.js" \
   "$SRC/interaction/local-save.js" \
   "$SRC/interaction/local-sync.js" \
   "$SRC/interaction/ai-driver.js" \
   "$SRC/interaction/swift-routes.js" \
   "$SRC/interaction/keyboard-activation.js" "$DST/interaction/"

cp "$SRC"/ai/*.js "$DST/ai/"
rm -f "$DST"/ai/*.test.js

cp "$SRC"/geometry/*.js "$DST/geometry/"
rm -f "$DST"/geometry/*.test.js

cat > "$DST/index.html" <<'HTML'
<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>藻影追猎 · 电子桌游 Demo</title>
<meta http-equiv="refresh" content="0;url=./ui/table.html">
<link rel="canonical" href="./ui/table.html">
<style>body{margin:0;background:#091c20;color:#e7f3ed;font:16px/1.6 system-ui,sans-serif;display:grid;place-items:center;min-height:100vh}a{color:#9de0c2}</style>
</head>
<body>
<p>正在打开 <a href="./ui/table.html">藻影追猎 · 电子桌游（Demo）</a>。</p>
</body>
</html>
HTML

if find "$DST" -name '*debug*' | grep -q .; then
  echo "错误：打包产物包含禁止发布的 debug-* 文件" >&2
  find "$DST" -name '*debug*' >&2
  exit 1
fi

count="$(find "$DST" -type f | wc -l | tr -d ' ')"
size="$(du -sh "$DST" | cut -f1)"
echo "打包完成：$DST （${count} 个文件，${size}）"
