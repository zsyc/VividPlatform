#!/usr/bin/env bash
# 把 sites/ 下的全部网站拼成一个完整、可直接部署的 dist/。
#
# 用法:
#   scripts/build-dist.sh [--out <目录>] [--tag <publish tag>]
#   （--tag 优先；否则取 GITHUB_REF_NAME；否则取 HEAD 上的 tag；都没有则记为 dev）
#
# 产出:
#   dist/<类型>/<名称>/…   各站点原样拷贝（零构建）
#   dist/shared/…          仓库根 shared/ 存在时一并拷贝，站点用 ../../shared/… 引用
#   dist/index.html        自动生成的站点列表页（零维护入口）
#   dist/_meta.json        可追溯信息：tag、commit、构建时间、站点清单
#   dist/robots.txt        全站默认 noindex
#   dist/_headers          Cloudflare Pages / Netlify 响应头：noindex
#
# 需要 python3（仅用于生成 index.html 与 _meta.json）。
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$REPO_ROOT/dist"
TAG_ARG=""

while [ $# -gt 0 ]; do
  case "$1" in
    --out) OUT="$2"; shift 2 ;;
    --tag) TAG_ARG="$2"; shift 2 ;;
    -h|--help) sed -n '2,18p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "未知参数: $1" >&2; exit 2 ;;
  esac
done

SITES_DIR="$REPO_ROOT/sites"
[ -d "$SITES_DIR" ] || { echo "错误：找不到 sites/ 目录（${SITES_DIR}）" >&2; exit 1; }
command -v python3 >/dev/null || { echo "错误：需要 python3 来生成 index.html / _meta.json" >&2; exit 1; }

if [ -n "$TAG_ARG" ]; then
  TAG="$TAG_ARG"
elif [ -n "${GITHUB_REF_NAME:-}" ]; then
  TAG="$GITHUB_REF_NAME"
else
  TAG="$(git -C "$REPO_ROOT" describe --tags --exact-match HEAD 2>/dev/null || echo dev)"
fi
COMMIT="$(git -C "$REPO_ROOT" rev-parse HEAD 2>/dev/null || echo unknown)"
BUILT_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

echo "打包 → $OUT"
echo "tag=$TAG  commit=${COMMIT:0:7}"

rm -rf "$OUT"
mkdir -p "$OUT"

TSV="$(mktemp)"
trap 'rm -f "$TSV"' EXIT

site_count=0
shopt -s nullglob
for type_dir in "$SITES_DIR"/*/; do
  type_name="$(basename "$type_dir")"
  for site_dir in "$type_dir"*/; do
    name="$(basename "$site_dir")"
    rel="$type_name/$name"
    dest="$OUT/$rel"
    mkdir -p "$dest"
    ( cd "$site_dir" && tar cf - . ) | ( cd "$dest" && tar xf - )

    if [ -f "$dest/index.html" ]; then
      title="$(grep -oim1 '<title>[^<]*' "$dest/index.html" | sed 's/^[^>]*>//' | tr -d '\r\n' || true)"
      [ -n "${title:-}" ] || title="$name"
    else
      title="$name"
      echo "警告：sites/$rel 没有 index.html —— 线上该目录会 404，校验会拦下它" >&2
    fi
    printf '%s\t%s\t%s\t%s\n' "$type_name" "$name" "$title" "$rel" >> "$TSV"
    site_count=$((site_count + 1))
    echo "  + $rel  （${title}）"
  done
done
shopt -u nullglob

if [ -d "$REPO_ROOT/shared" ]; then
  mkdir -p "$OUT/shared"
  ( cd "$REPO_ROOT/shared" && tar cf - . ) | ( cd "$OUT/shared" && tar xf - )
  echo "  + shared/（站点里用 ../../shared/… 引用）"
fi

printf 'User-agent: *\nDisallow: /\n' > "$OUT/robots.txt"
printf '/*\n  X-Robots-Tag: noindex\n' > "$OUT/_headers"

python3 - "$TSV" "$OUT" "$TAG" "$COMMIT" "$BUILT_AT" <<'PY'
import html, json, os, sys

tsv, out, tag, commit, built_at = sys.argv[1:6]

sites = []
with open(tsv, encoding="utf-8") as fh:
    for line in fh:
        parts = line.rstrip("\n").split("\t")
        if len(parts) != 4:
            continue
        t, n, title, rel = parts
        sites.append({"type": t, "name": n, "title": title, "path": f"/{rel}/"})
sites.sort(key=lambda s: (s["type"], s["name"]))

manifest = {
    "generator": "VividPlatform/scripts/build-dist.sh",
    "tag": tag,
    "commit": commit,
    "built_at": built_at,
    "site_count": len(sites),
    "sites": sites,
}
with open(os.path.join(out, "_meta.json"), "w", encoding="utf-8") as fh:
    json.dump(manifest, fh, ensure_ascii=False, indent=2)
    fh.write("\n")

groups = {}
for s in sites:
    groups.setdefault(s["type"], []).append(s)

rows = []
for t in sorted(groups):
    rows.append(f'<section><h2>{html.escape(t)}</h2><ul>')
    for s in groups[t]:
        rows.append(
            f'<li><a href="{html.escape(s["path"])}">{html.escape(s["title"])}</a>'
            f'<code>{html.escape(s["path"])}</code></li>'
        )
    rows.append("</ul></section>")
if not sites:
    rows.append('<p>还没有站点。把内容放进 <code>sites/&lt;类型&gt;/&lt;名称&gt;/index.html</code> 就会出现在这里。</p>')

doc = f"""<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>VividPlatform · 站点列表</title>
<style>
  :root {{ color-scheme: light dark; --ink:#1b1f24; --dim:#6b747d; --line:#e3e7ec; --card:#fff; --bg:#f7f8fa; }}
  @media (prefers-color-scheme: dark) {{ :root {{ --ink:#e8ebef; --dim:#9aa3ad; --line:#2b3138; --card:#171b20; --bg:#0f1216; }} }}
  * {{ box-sizing:border-box }}
  body {{ margin:0; padding:2.4rem 1.2rem 4rem; background:var(--bg); color:var(--ink);
         font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif }}
  main {{ max-width:46rem; margin:0 auto }}
  h1 {{ font-size:1.5rem; margin:0 0 .3rem }}
  p.sub {{ color:var(--dim); margin:0 0 2rem; font-size:.9rem }}
  section {{ margin:0 0 1.6rem }}
  h2 {{ font-size:.78rem; letter-spacing:.08em; text-transform:uppercase; color:var(--dim); margin:0 0 .5rem; font-weight:600 }}
  ul {{ list-style:none; margin:0; padding:0; border:1px solid var(--line); border-radius:10px; overflow:hidden }}
  li {{ padding:.7rem .95rem; border-top:1px solid var(--line); background:var(--card) }}
  li:first-child {{ border-top:0 }}
  a {{ color:inherit; text-decoration:none; font-weight:600 }}
  a:hover {{ text-decoration:underline }}
  code {{ color:var(--dim); font-size:.8rem; margin-left:.5rem }}
  .empty {{ border:1px dashed var(--line); border-radius:10px; padding:1rem; color:var(--dim) }}
  footer {{ color:var(--dim); font-size:.75rem; margin-top:2.5rem; border-top:1px solid var(--line); padding-top:.8rem }}
</style></head>
<body><main>
<h1>VividPlatform</h1>
<p class="sub">自动生成的站点列表 —— 每次发布重建，不需要手工维护。</p>
{chr(10).join(rows)}
<footer>tag {html.escape(tag)} · commit {html.escape(commit[:7])} · built {html.escape(built_at)} · {len(sites)} 个站点</footer>
</main></body></html>
"""
with open(os.path.join(out, "index.html"), "w", encoding="utf-8") as fh:
    fh.write(doc)

# 404.html：Worker 的 not_found_handling="404-page" 会把它当作未匹配路径的响应
# （样式直接复用列表页，避免两份 CSS 漂移；rows 已内联进 doc，所以能整段替换掉）
rows_html = chr(10).join(rows)
notfound = (
    doc.replace("<title>VividPlatform · 站点列表</title>", "<title>页面不存在 · VividPlatform</title>")
       .replace("<h1>VividPlatform</h1>", "<h1>页面不存在</h1>")
       .replace(
           '<p class="sub">自动生成的站点列表 —— 每次发布重建，不需要手工维护。</p>',
           '<p class="sub">这个路径下没有内容 —— 可能拼错了，或者该页面已被删除。</p>',
       )
       .replace(rows_html, '<p class="empty"><a href="/">← 回到站点列表</a></p>')
)
with open(os.path.join(out, "404.html"), "w", encoding="utf-8") as fh:
    fh.write(notfound)

print(f"生成 dist/index.html、dist/404.html 与 dist/_meta.json（{len(sites)} 个站点）")
PY

echo "完成：$site_count 个站点 → $OUT"
