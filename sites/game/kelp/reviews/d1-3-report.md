# D1.3 一键验收与浏览器质量门 · 交付报告

生成者：dev（kanban t_35a31c0f）
结论：**通过**。`bash scripts/verify.sh` 连续两次执行退出码均为 `0`，两次产物字节数一致（可重复）。

---

## 1. 交付内容

| 文件 | 状态 | 作用 |
|---|---|---|
| `scripts/verify.sh` | 新增（可执行） | 一键验收：按固定顺序跑测试、跑两套边界扫描、起静态服务器、驱动浏览器验收；`set -euo pipefail` + `trap` 清理服务 |
| `scripts/capture-review.mjs` | 新增（可执行） | 只驱动浏览器的验收器：截图、控制台记录、两视口溢出检查、鲨鱼视角隐藏信息审计、提交一条合法命令 |

`engine/`、`web/` **一个字节都没有改**（sha256 见 `reviews/d1-3-diff.txt` 末尾）。这也满足本卡的"必要时才允许改"——本阶段没有发现需要改 UI 或引擎的阻塞问题。

技术选择：`capture-review.mjs` 只用 Node 内置能力（`child_process` + 全局 `WebSocket` + Chrome DevTools Protocol 手写客户端），**没有安装任何 npm 包**，因此 `package.json` 仍只有 `{"type":"module"}`，无 lockfile、无第三方依赖。浏览器按 `--chrome` → `KELP_CHROME_PATH`/`CHROME_PATH`/`CHROME_BIN` → `/opt/hermes/tools/chromium-<ver>/chrome-linux/chrome` → 系统常见路径的顺序查找。

## 2. 一键验收的执行顺序（`scripts/verify.sh`）

1. `node --test engine/kelp-engine.test.js` → 并解析 `fail 0`、`skipped 0`
2. `node scripts/check-engine-boundaries.mjs`
3. `node scripts/check-ui-boundaries.mjs`
4. 占位目录扫描（`web/animation`、`web/voice` 只允许 `.gitkeep`）→ 起静态服务器（`127.0.0.1`，4173–4199 首个可绑定端口）→ 服务器范围探针
5. `node scripts/capture-review.mjs --url … --out reviews/d1-home.png --console reviews/d1-console.log --width 1280 --height 633 --alt-width 1440 --alt-height 900`
6. 校验 `d1-home.png` 非空、`d1-console.log` 非空、日志里 grep 不到 `console.error` / `console.assert` / `pageerror` / `unhandledrejection` / `network.error`、且日志记有 `[result] PASS`

任一步失败立即 `exit 1`，错误输出原样保留在 `reviews/d1-verify-*.log` 与终端。

## 3. 验收必须项逐条对照（最终一次运行）

| 必须项 | 结果 |
|---|---|
| engine 测试全通过，失败 0、跳过 0 | `tests 18 / pass 18 / fail 0 / skipped 0`，退出码 0 |
| engine boundary 通过 | `PASS 引擎与表现层解耦…`，退出码 0 |
| UI boundary 通过 | `PASS UI 文件、engine 适配入口与单一状态边界检查`，退出码 0 |
| 页面能加载版图和引擎视图 | `polygon.zone=9`、`block=9`、`phase="octopus · 第 1 回合"`、`badges` 非空、`tracks` 含"食物轨""成长轨"、手牌区非空、`commands=8`（两个视口各测一次） |
| 页面能完成至少一条合法命令 | 「打出 Fast Learning」→ 出现 4 个目标候选 → 选 1 项 → 确认，摘要变为「章鱼打出 Fast Learning。」，无 `COMMAND_REJECTED`（两个视口各测一次） |
| 鲨鱼视图不泄露隐藏方块 | 9/9 隐藏方块文本只有「？」，无 `aria-label`/`title`/`data-*` 身份、无 `block-*` 内部 id、无类型关键词（章鱼/食物/陷阱/贝壳/双壳） |
| 1280×633 与 1440×900 无横/纵向滚动 | `scrollWidth==clientWidth`（1280/1280、1440/1440）、`scrollHeight==clientHeight`（633/633、900/900） |
| 控制台无 error / pageerror / 未处理 rejection | 0 条（四类通道都挂了监听，见 §5） |
| `reviews/d1-home.png` 非空 | 289,546 字节（1440×900 那张 385,811 字节） |
| `reviews/d1-console.log` 非空且无错误记录 | 非空，末行 `[result] PASS` |
| `web/animation/`、`web/voice/` 仍只有 `.gitkeep` | 通过（脚本内 `find` 扫描 + 报告 §8） |
| 引擎与 UI 状态边界没被破坏 | 两套边界扫描通过；`engine/*`、`web/*` 文件 sha256 与本阶段开始时一致 |

## 4. 验收发现的阻塞问题与决策（**请 Reviewer 重点看这一节**）

**实测现象**（首次运行的真实输出，非推测）：

```
[network.error] network | Failed to load resource: … 404 … | http://127.0.0.1:4176/engine/kelp-engine.js
[fatal] 等待超时：1280x633 页面加载与版图渲染（当前 phase="" 版图区域=0）
```

**根因**：卡里要求"启动只服务 `web/` 的静态服务器"，但页面的 ESM 入口 `web/game.js` 第 1 行是
`import { createGame, applyCommand, getView } from '../engine/kelp-engine.js'`——这是 `AGENTS.md`
"浏览器 UI…只从 `getView` 读、只把命令交给 `applyCommand`" 与"原生 ESM"两条约定的必然结果：
UI 不允许自己实现规则，就必须 import 引擎。只服务 `web/` 时这个请求必然 404，页面白屏，
版图和引擎视图都加载不出来。两者不可能同时为真。

**线上布局佐证**（决定"正确的那一侧"是什么）：

- `REQUIREMENTS.md` 第 1 条：交付形态是"部署到 VividPlatform 的 `sites/game/kelp`，CF Worker 托管"。
- 仓库根 `scripts/build-dist.sh`：把 `sites/<类型>/<名称>/` **整目录原样**拷到 `dist/<类型>/<名称>/`。
- 因此线上页面地址是 `/game/kelp/web/index.html`，其 `../engine/kelp-engine.js` 解析为
  `/game/kelp/engine/kelp-engine.js`——站点根是 `sites/game/kelp`，`engine/` 与 `web/` 是同级静态目录。

**决策（最小改动，只动本卡白名单内的 `scripts/verify.sh`，没动 UI）**：

- 服务器**文档根仍然是 `web/`**：`/`、`/index.html`、`/game.js`、`/game.css` 都从 `web/` 出。
- 只额外放行**唯一一条只读别名** `/engine/kelp-engine.js` → `../engine/kelp-engine.js`，
  路径形状与线上一致，用来复现线上页面真实拿到的 URL。
- 其余路径一律 403/404，脚本用 6 条探针断言：`/index.html`、`/game.js`、`/engine/kelp-engine.js` 必须 200；
  `/AGENTS.md`、`/plans/D1.md`、`/engine/kelp-engine.test.js` 必须 403/404。
- 为什么**不**改 `web/game.js` 的 import：改成 `./kelp-engine.js` 之类会让线上 404（部署后
  `engine/` 不在 `web/` 里）；把引擎复制进 `web/` 违反"`web/` 不得放规则结算"且会产生第二份规则实现。
  这两条都比"验收里多一个只读别名"更糟。
- 如果 Reviewer 认为"只服务 `web/`"必须字面成立：那就得先改部署布局（把 `web/` 的内容发布到站点根，
  或把 `engine/` 移进 `web/`），那是 D1 之外的独立改动，本卡不擅自扩围。

## 5. 反向验证：这道门真的会失败（不是只会打印 PASS）

用**同一份 `web/index.html`** 注入 `console.error` / 未捕获异常 / 未处理 rejection，再用不存在的路径跑一次：

```
--- 注入错误页面 ---
退出码=1（期望 1）
console.error=记录 pageerror=记录 unhandledrejection=记录 network.error=记录
页面已正常渲染且仍判失败=true
--- 不存在的路径 ---
退出码=1（期望 1）
[fatal] 等待超时：1280x633 页面加载与版图渲染（当前 phase="" 版图区域=0）
```

注意到 `页面已正常渲染且仍判失败=true`：`[check] PASS 版图区域渲染` 这些行仍然是 PASS，
失败只来自错误通道——证明失败判定来路正确，不是"页面没渲染导致的一律红"。
完整输出：`reviews/d1-3-negative.log`（注入用的服务器脚本放在 scratch，未入库）。

## 6. 环境事实：这台容器没有中文字体（截图里的方框不是页面缺陷）

`fc-list :lang=zh` 返回 0 条（系统只有 DejaVu Sans），headless Chromium 因此把页面中文渲染成方框。
所以 `reviews/d1-home.png` 是**忠实**截图，中文显示为方框；DOM 断言与引擎测试不受影响。

为了让 Reviewer 能真正看清页面，另外用**同一个** `capture-review.mjs` 截了一张可读版本
`reviews/d1-home-fontcheck.png`：只给浏览器进程一个独立 `fonts.conf`，指向机器上本来就有的
`/opt/data/home/.local/share/fonts/NotoSansSC.otf`，页面和脚本都没有改。复现方式：

```
fonts.conf:
  <fontconfig>
    <include ignore_missing="yes">/etc/fonts/fonts.conf</include>
    <dir>/opt/data/home/.local/share/fonts</dir>
  </fontconfig>

FONTCONFIG_FILE=<上面的 fonts.conf> node scripts/capture-review.mjs --url http://127.0.0.1:<port> \
  --out reviews/d1-home-fontcheck.png --console reviews/d1-fontcheck-console.log
```

装好系统 CJK 字体后，直接 `bash scripts/verify.sh` 就能得到中文截图，验收脚本不用改。
从可读版本肉眼复核：版图 9 个区域（中央浅色 + 4 海藻 + 4 岩礁）、外围水流格与巢穴完整、
右栏有 `octopus · 第 1 回合`、状态徽章、8 条命令按钮，无裁切、无横向溢出。

## 7. 产物路径

| 类型 | 路径 |
|---|---|
| 首屏截图（1280×633，验收产物） | `reviews/d1-home.png`（289,546 B） |
| 第二视口截图（1440×900） | `reviews/d1-home-1440x900.png`（385,811 B） |
| 可读截图（环境补充，同脚本） | `reviews/d1-home-fontcheck.png`、`reviews/d1-home-fontcheck-1440x900.png` |
| 浏览器控制台记录 | `reviews/d1-console.log` |
| 浏览器验收输出 | `reviews/d1-verify-browser.log` |
| 引擎测试输出 | `reviews/d1-verify-engine.log` |
| 边界扫描输出 | `reviews/d1-verify-boundary.log` |
| 一键验收完整输出（两次运行） | `reviews/d1-3-acceptance.log` |
| 变更清单与新增文件 diff | `reviews/d1-3-diff.txt` |
| 失败门反向验证 | `reviews/d1-3-negative.log` |

## 8. 未做 / 边界

- 未 `git commit`、未推送、未打 Tag、未部署；`reviews/` 以外的目录没有写截图或日志
  （浏览器临时 profile 落在 `TMPDIR`，跑完即删，不是验收产物）。
- 只断言**文档级**无滚动。右栏 `.rail{overflow:auto}` 是 D1.2 已评审的固定 100vh 布局设计，
  右栏内部滚动不属于本卡范围（若要"右栏也一屏到底"，属 UI 调整、另开卡）。
- 动画页、声控页仍未实现，目录内只有 `.gitkeep`。
- 未安装任何依赖；`package.json` 未改。

## 9. 复现

```sh
cd /opt/data/projects/VividPlatform/sites/game/kelp
bash scripts/verify.sh; echo "exit=$?"
```
