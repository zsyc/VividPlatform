#!/usr/bin/env bash
# Kelp 一键验收（plans/D1.md §6）。
#
# 只做四件事：跑测试、跑边界扫描、起一个文档根为 web/ 的静态服务器、驱动浏览器验收。
# 本脚本不含任何规则判定；页面行为由脚本调用的 node 程序与浏览器检查负责。
#
# 顺序（任一失败立即以非 0 退出，并保留真实输出）：
#   1. node --test engine/kelp-engine.test.js
#   2. node scripts/check-engine-boundaries.mjs
#   3. node scripts/check-ui-boundaries.mjs
#   4. 静态服务器（127.0.0.1，4173-4199 首个可绑定端口，文档根 web/；
#      唯一额外放行的是页面按 AGENTS.md 必须引入的 /engine/kelp-engine.js，
#      见第 4 步注释与 reviews/d1-3-report.md「服务器范围」一节）
#   5. node scripts/capture-review.mjs（截图 + 控制台记录 + 1280x633 / 1440x900 两视口）
#
# 产物全部写在 reviews/：
#   reviews/d1-home.png                 首屏截图（1280x633）
#   reviews/d1-home-1440x900.png        第二视口截图
#   reviews/d1-console.log              浏览器控制台记录
#   reviews/d1-verify-engine.log        引擎测试输出
#   reviews/d1-verify-boundary.log      边界扫描输出
#   reviews/d1-verify-browser.log       浏览器验收输出

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
ROOT="$PWD"
REVIEWS="$ROOT/reviews"

SHOT="$REVIEWS/d1-home.png"
ALT_SHOT="$REVIEWS/d1-home-1440x900.png"
CONSOLE_LOG="$REVIEWS/d1-console.log"
ENGINE_LOG="$REVIEWS/d1-verify-engine.log"
BOUNDARY_LOG="$REVIEWS/d1-verify-boundary.log"
BROWSER_LOG="$REVIEWS/d1-verify-browser.log"

SERVER_PID=""
PORT=""

step() { printf '\n==== %s ====\n' "$1"; }
fail() { printf 'FAIL %s\n' "$1" >&2; exit 1; }

cleanup() {
  local status=$?
  if [[ -n "$SERVER_PID" ]] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  return "$status"
}
trap cleanup EXIT INT TERM

mkdir -p "$REVIEWS"
rm -f "$SHOT" "$ALT_SHOT" "$CONSOLE_LOG" "$ENGINE_LOG" "$BOUNDARY_LOG" "$BROWSER_LOG"

printf 'Kelp 一键验收开始：%s\n' "$ROOT"

# ---------------------------------------------------------------------------
step "1/5 引擎测试 node --test engine/kelp-engine.test.js"
set +e
node --test engine/kelp-engine.test.js 2>&1 | tee "$ENGINE_LOG"
TEST_STATUS=${PIPESTATUS[0]}
set -e
[[ "$TEST_STATUS" -eq 0 ]] || fail "引擎测试退出码 $TEST_STATUS（${ENGINE_LOG}）"
grep -Eq '^(# fail 0|ℹ fail 0)$' "$ENGINE_LOG" || fail "引擎测试失败数不为 0（${ENGINE_LOG}）"
grep -Eq '^(# skipped 0|ℹ skipped 0)$' "$ENGINE_LOG" || fail "引擎测试跳过数不为 0（${ENGINE_LOG}）"
printf 'PASS 引擎测试：失败 0、跳过 0\n'

# ---------------------------------------------------------------------------
step "2/5 引擎边界扫描 node scripts/check-engine-boundaries.mjs"
set +e
node scripts/check-engine-boundaries.mjs 2>&1 | tee "$BOUNDARY_LOG"
ENGINE_BOUNDARY_STATUS=${PIPESTATUS[0]}
set -e
[[ "$ENGINE_BOUNDARY_STATUS" -eq 0 ]] || fail "引擎边界扫描退出码 $ENGINE_BOUNDARY_STATUS（${BOUNDARY_LOG}）"
printf 'PASS 引擎边界扫描\n'

# ---------------------------------------------------------------------------
step "3/5 UI 边界扫描 node scripts/check-ui-boundaries.mjs"
set +e
node scripts/check-ui-boundaries.mjs 2>&1 | tee -a "$BOUNDARY_LOG"
UI_BOUNDARY_STATUS=${PIPESTATUS[0]}
set -e
[[ "$UI_BOUNDARY_STATUS" -eq 0 ]] || fail "UI 边界扫描退出码 $UI_BOUNDARY_STATUS（${BOUNDARY_LOG}）"
printf 'PASS UI 边界扫描\n'

# ---------------------------------------------------------------------------
step "4/5 占位目录检查与静态服务器（文档根 web/）"
for dir in web/animation web/voice; do
  [[ -d "$dir" ]] || fail "$dir 目录缺失"
  [[ -f "$dir/.gitkeep" ]] || fail "$dir/.gitkeep 缺失"
  extras=$(find "$dir" -mindepth 1 -maxdepth 1 ! -name '.gitkeep' -print)
  [[ -z "$extras" ]] || fail "$dir 只允许 .gitkeep，发现：$extras"
done
printf 'PASS web/animation 与 web/voice 只有 .gitkeep\n'

for candidate in $(seq 4173 4199); do
  if ! (exec 3<>"/dev/tcp/127.0.0.1/$candidate") 2>/dev/null; then
    PORT="$candidate"
    break
  fi
done
[[ -n "$PORT" ]] || fail "4173-4199 之间没有可绑定端口"

# 服务器文档根固定为 web/，仓库其他目录一律 404。
# 唯一例外是 UI 按 AGENTS.md 必须原生 ESM 引入的引擎模块：线上站点根目录是
# sites/game/kelp（REQUIREMENTS.md 第 1 条，build-dist.sh 原样拷贝整个站点目录），
# 所以 web/index.html 里的 `../engine/kelp-engine.js` 在线上解析为 /engine/kelp-engine.js。
# 本地验收用同名只读别名复现该路径，不暴露 engine/ 的其他文件。
SERVER_JS=$(cat <<'JS'
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const port = Number(process.argv[1]);
const root = process.argv[2];
const siteRoot = process.argv[3];
const aliases = new Map([['/engine/kelp-engine.js', path.join(siteRoot, 'engine', 'kelp-engine.js')]]);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/favicon.ico') {
    res.writeHead(204);
    res.end();
    return;
  }
  let relative = decodeURIComponent(url.pathname);
  if (relative.endsWith('/')) relative += 'index.html';
  const aliased = aliases.has(relative);
  const file = aliased ? aliases.get(relative) : path.join(root, path.normalize(relative));
  if (!aliased && !file.startsWith(root + path.sep)) {
    res.writeHead(403);
    res.end('forbidden');
    return;
  }
  fs.stat(file, (error, stat) => {
    if (error || !stat.isFile()) {
      res.writeHead(404);
      res.end('not found: ' + relative);
      return;
    }
    res.writeHead(200, {
      'content-type': types[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'content-length': stat.size,
      'cache-control': 'no-store'
    });
    fs.createReadStream(file).pipe(res);
  });
});
server.on('error', (error) => {
  console.error('[verify] 静态服务器启动失败：' + error.message);
  process.exit(1);
});
server.listen(port, '127.0.0.1', () => {
  console.log('[verify] 静态服务器 http://127.0.0.1:' + port + ' 文档根 ' + root);
  console.log('[verify] 只读别名 /engine/kelp-engine.js -> ' + aliases.get('/engine/kelp-engine.js'));
});
JS
)

node -e "$SERVER_JS" "$PORT" "$ROOT/web" "$ROOT" &
SERVER_PID=$!

ready=0
for _ in $(seq 1 100); do
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    fail "静态服务器在开始监听前退出（端口 $PORT）"
  fi
  if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then
    ready=1
    break
  fi
  sleep 0.1
done
[[ "$ready" -eq 1 ]] || fail "静态服务器未在预期时间内监听 127.0.0.1:$PORT"
printf 'PASS 静态服务器 127.0.0.1:%s（文档根 web/ + /engine/kelp-engine.js 只读别名）\n' "$PORT"

# 服务器范围检查：web/ 之外的文件一律不可取，唯一例外是页面引入的引擎模块。
node -e '
const base = "http://127.0.0.1:" + process.argv[1];
const probes = [
  ["/index.html", [200]],
  ["/game.js", [200]],
  ["/engine/kelp-engine.js", [200]],
  ["/AGENTS.md", [403, 404]],
  ["/plans/D1.md", [403, 404]],
  ["/engine/kelp-engine.test.js", [403, 404]]
];
(async () => {
  for (const [path, allowed] of probes) {
    const status = (await fetch(base + path)).status;
    const pass = allowed.includes(status);
    console.log("[verify] 服务器范围 " + path + " -> " + status + (pass ? " OK" : " FAIL"));
    if (!pass) process.exit(1);
  }
})().catch((error) => {
  console.error("[verify] 服务器范围检查异常：" + error.message);
  process.exit(1);
});
' "$PORT" || fail "静态服务器暴露了 web/ 之外的路径（或页面资源 404）"
printf 'PASS 服务器只暴露 web/ 与 /engine/kelp-engine.js\n'

# ---------------------------------------------------------------------------
step "5/5 浏览器验收 node scripts/capture-review.mjs"
set +e
node scripts/capture-review.mjs \
  --url "http://127.0.0.1:$PORT" \
  --out "reviews/d1-home.png" \
  --console "reviews/d1-console.log" \
  --width 1280 --height 633 \
  --alt-width 1440 --alt-height 900 2>&1 | tee "$BROWSER_LOG"
BROWSER_STATUS=${PIPESTATUS[0]}
set -e
[[ "$BROWSER_STATUS" -eq 0 ]] || fail "浏览器验收退出码 $BROWSER_STATUS（${BROWSER_LOG}）"

[[ -s "$SHOT" ]] || fail "reviews/d1-home.png 不存在或为空"
[[ -s "$CONSOLE_LOG" ]] || fail "reviews/d1-console.log 不存在或为空"

if grep -Eq '^\[(console\.error|console\.assert|pageerror|unhandledrejection|network\.error)\]' "$CONSOLE_LOG"; then
  grep -En '^\[(console\.error|console\.assert|pageerror|unhandledrejection|network\.error)\]' "$CONSOLE_LOG" >&2 || true
  fail "reviews/d1-console.log 含错误记录"
fi
grep -Eq '^\[result\] PASS' "$CONSOLE_LOG" || fail "reviews/d1-console.log 未记录通过结论"

# ---------------------------------------------------------------------------
step "验收结果"
printf '命令 1  node --test engine/kelp-engine.test.js                 退出码 %s\n' "$TEST_STATUS"
printf '命令 2  node scripts/check-engine-boundaries.mjs              退出码 %s\n' "$ENGINE_BOUNDARY_STATUS"
printf '命令 3  node scripts/check-ui-boundaries.mjs                  退出码 %s\n' "$UI_BOUNDARY_STATUS"
printf '命令 4  静态服务器 127.0.0.1:%s（文档根 web/ + 引擎模块只读别名）  已由 trap 停止\n' "$PORT"
printf '命令 5  node scripts/capture-review.mjs                       退出码 %s\n' "$BROWSER_STATUS"
printf '截图    %s（%s 字节）\n' "$SHOT" "$(wc -c <"$SHOT" | tr -d ' ')"
if [[ -s "$ALT_SHOT" ]]; then
  printf '截图    %s（%s 字节）\n' "$ALT_SHOT" "$(wc -c <"$ALT_SHOT" | tr -d ' ')"
fi
printf '日志    %s\n' "$CONSOLE_LOG"
printf '日志    %s\n' "$ENGINE_LOG"
printf '日志    %s\n' "$BOUNDARY_LOG"
printf '日志    %s\n' "$BROWSER_LOG"
printf 'PASS 一键验收全部通过\n'
