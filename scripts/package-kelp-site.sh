#!/usr/bin/env bash
# 把 src/kelp 的可玩页面打包成静态站点 sites/game/kelp/。
#
# 用法:
#   scripts/package-kelp-site.sh
#
# 说明:
#   - sites/ 是产物层，不要手改；改玩法请改 src/kelp 再跑本脚本。
#   - 只拷贝运行时需要的浏览器模块（不含 *.test.js），以及 local/ 下的
#     map.json 与两张底图；local/ 其余资料（ZIP、生成器输出、实验）不发布。
#   - sites/game/kelp/index.html 由本脚本生成，只负责跳转到 preview/game.html。
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$REPO_ROOT/src/kelp"
DST="$REPO_ROOT/sites/game/kelp"

[ -d "$SRC" ] || { echo "错误：找不到 $SRC" >&2; exit 1; }
[ -f "$SRC/local/demo/map.json" ] || { echo "错误：缺少 src/kelp/local/demo/map.json（见 src/kelp/README.md 准备步骤）" >&2; exit 1; }
for f in 鲨鱼.jpg 章鱼.jpg; do
  [ -f "$SRC/local/baseline/v15/$f" ] || { echo "错误：缺少底图 src/kelp/local/baseline/v15/$f" >&2; exit 1; }
done

rm -rf "$DST"
mkdir -p "$DST/preview" "$DST/engine" "$DST/interaction" "$DST/geometry" \
         "$DST/local/demo" "$DST/local/baseline/v15"

cp "$SRC"/preview/game.html "$SRC"/preview/game.js \
   "$SRC"/preview/keyboard-activation.js "$SRC"/preview/swift-routes.js \
   "$SRC"/preview/local-save.js "$DST/preview/"

cp "$SRC"/engine/*.js "$DST/engine/"
rm -f "$DST"/engine/*.test.js
cp "$SRC"/interaction/interaction.js "$DST/interaction/"
cp "$SRC"/geometry/*.js "$DST/geometry/"
rm -f "$DST"/geometry/*.test.js

cp "$SRC/local/demo/map.json" "$DST/local/demo/"
cp "$SRC/local/baseline/v15/鲨鱼.jpg" "$SRC/local/baseline/v15/章鱼.jpg" "$DST/local/baseline/v15/"

cat > "$DST/index.html" <<'HTML'
<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>藻影追猎 · 电子桌游</title>
<meta http-equiv="refresh" content="0;url=./preview/game.html">
<link rel="canonical" href="./preview/game.html">
<style>body{margin:0;background:#091c20;color:#e7f3ed;font:16px/1.6 system-ui,sans-serif;display:grid;place-items:center;min-height:100vh}a{color:#9de0c2}</style>
</head>
<body>
<p>正在打开 <a href="./preview/game.html">藻影追猎 · 逐步行动实验</a>。</p>
</body>
</html>
HTML

count="$(find "$DST" -type f | wc -l | tr -d ' ')"
size="$(du -sh "$DST" | cut -f1)"
echo "打包完成：$DST （${count} 个文件，${size}）"
