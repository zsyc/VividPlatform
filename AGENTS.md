# AGENTS.md

给在本仓库工作的 AI 编码代理（opencode / Claude Code / Codex 等）的说明书。
**先读完这一页再动手。** 这里的规则不是建议，是已经付过学费的约束。

---

## 0. 两条红线（比后面的结构图更该先看）

**① 站点内容只有一个去处**：`sites/<类别>/<名称>/`，类别限 `game` / `tool` / `report` / `temporary`（单数），
每个站点根必须有 `index.html`。

**② 发布只由 `publish-v*` Tag 触发**

禁止改 `publish.yml` 的 `on:`；禁止给 `ci.yml` 加 `secrets.` / `wrangler` / 部署步骤。
这两个开关一改，普通提交就可能上线，而表面上一片绿。

> 仓库根的结构由 `scripts/check-layout.sh` 校验：顶层条目、类别名、站点入口不合规都会让 CI 变红。
> 它报错时会把「合法位置」和「怎么登记新增条目」一并打印出来。

---

## 1. 这个仓库是什么

一个**静态网站发布平台**：把任意静态页面（小游戏、工具页、报告、临时页、单文件 HTML 或整套站点）
通过 `GitHub → GitHub Actions → Cloudflare Worker（静态资源）` 发布到统一域名。

- 线上域名：`https://vivid.verymerry.cc`
- 备用入口：`https://vividplatform.verymerry.workers.dev`（同一份资源，不走自定义域名的安全策略）
- URL 结构：**路径式** `https://vivid.verymerry.cc/<类别>/<名称>/`
- 仓库私有，GitHub **Free** 计划（没有 ruleset / 分支保护，靠流水线自保）

**它不是什么**：不是动态后端、不做服务端渲染、不做登录/权限/数据库、不按用户区分内容。
任何需要服务端逻辑的需求都应先开新项目，而不是往这里塞。

**唯一真源是仓库**。生产环境的任何内容都必须能追溯到某个 commit，禁止手工往线上传文件。

---

## 2. 五条铁律（违反任何一条 = 破坏整个设计）

### ① 只有发布 Tag 才上线，普通提交永不上线

```
on:
  push:
    tags: ['publish-v*']     # 唯一自动触发
  workflow_dispatch:          # 手动回滚入口
```

- 推到 `main` 只进历史，**不触发任何部署**。
- Tag 名必须匹配 `^publish-v[0-9]{4}\.[0-9]{2}\.[0-9]{2}\.[0-9]+$`。
- 验证"没触发"的方式是**数 Actions 运行数**，不是读 YAML。

### ② Tag 不可变

永不重推、移动、覆盖、删除已存在的 publish Tag。
回滚走 `wrangler rollback <version-id>`，**不是**重推旧 Tag。

### ③ 整站发布（快照语义）

每次发布都从 Tag 指向的 commit 重新打包**完整** `dist/`，整体部署成一个不可变版本。
因此：回滚是"整个内容集合回到某一版"，新版本里新增的站点会一起变 404 —— 这是正确行为。
做不到"只回滚一个页面"，那叫再发一次。

### ④ 校验失败必须关闭（fail closed）

所有检查默认**拒绝**，只有明确通过才放行。新增任何检查，必须能证明它在坏输入下 exit 1。

### ⑤ 新功能在分支上开发，里程碑才合入 main

- 新功能 / 新工具 / 新游戏 / 重构，一律从 `main` 切分支：
  `feat/<slug>`（功能）· `fix/<slug>`（修 bug）· `docs/<slug>`（纯文档）· `chore/<slug>`（杂务）。
- 分支上可以随时 `commit` / `push` 到远端——**不会上线**：触发器只有 `publish-v*` Tag，
  分支 push 不匹配任何规则，也不会消耗 Actions 额度。
- 到达一个**可验收的里程碑**（本地 `build-dist.sh` + `validate-site.sh` 都通过，
  功能自己跑得起来）之后，才合并回 `main`。
- 合并前先把开发分支相对 `main` 的改动 squash 成一个功能提交，再用 `git merge --no-ff` 合入，形成一个功能提交 + 一个合并提交；不要把开发分支上的全部小提交带进 `main`。
- 原开发分支（本地 + 远端）合并后保留，由用户决定何时删除；只清理临时 squash 集成分支。
- **Tag 只能在合并后的 `main` 上打。** `validate-tag` 会检查 commit 能否追溯到默认分支，
  未合并分支上的 commit 打 Tag 会直接被拒。
- 一个分支 = 一个里程碑，不要长期挂着半成品分支。
- 不要 rebase / 强推已推送的共享分支，**不强推 `main`**。Free 计划没有分支保护，这些全靠纪律。

---

## 3. 目录结构与各层职责

```
.
├── README.md                        操作手册（发布/验证/回滚/删除/已知坑）
├── AGENTS.md                        本文件
├── wrangler.jsonc                   Cloudflare Worker 配置（assets.directory = ./dist）
├── sites/                           ← 内容层（**产物**，可直接发布，永不手改）
│   └── <类别>/<名称>/index.html      类别：game | tool | report | temporary（**单数**）
├── src/                             ← 站点**源码**（仅当该站点需要构建时才存在）及明确登记的专用生成器
│   ├── <名称>/package.json            普通站点源码目录必须有 package.json；产物必须输出到 sites/
│   └── kelp/                         唯一例外：Kelp 专属源码及版图生成器；local/ 不跟踪
├── scripts/                         ← 逻辑层（真正的程序：bash + python）
│   ├── build-dist.sh                打包 sites/ → dist/，生成列表页/404/robots/_headers/_meta.json
│   ├── validate-site.sh             校验 dist/（8 项，失败关闭）
│   ├── check-version-monotonic.py   版本递增检查
│   ├── smoke-paths.py               从 _meta.json 生成冒烟路径
│   ├── worker-deployments.py        解析 Workers 部署列表（list/current/previous/find-tag）
│   ├── rollback-worker.sh           回滚（--list / --previous / --version-id / --tag）
│   └── gh-api.sh                    用只读 token 读 Actions 运行/job/日志
├── .github/workflows/publish.yml    ← 编排层（6 个 job）
└── dist/                            构建产物，**不入库**（.gitignore 忽略）
```

| 层 | 可以改什么 | 不许做什么 |
|---|---|---|
| `sites/` | 加站点、改页面、加资源 | **改由 `src/` 构建出来的产物请改源码**；不放 `.env`、不放 `node_modules` |
| `src/` | 改站点源码（Vue/TS 等）；`src/kelp/` 为 Kelp 专属源码、实验及离线生成器 | 普通站点源码目录须有 `package.json` 且构建产物落到 `sites/`；Kelp 的 `local/` 存放被忽略的本地资料，不得提交。生成器限制输出路径；检查器只检查 `src/kelp/` 内图片，其他路径须人工审查 |
| `scripts/` | 加校验/改算法 | 让脚本依赖本机路径、依赖网络才能跑核心逻辑 |
| `.github/workflows/` | 加 job、调顺序 | 把多行 python/bash 内嵌进 `run: \|`（缩进会被破坏） |
| `dist/` | 什么都不改 | **绝不提交**。它是派生物，任何时候都能从源码重建 |

**URL 与目录一一对应**：`sites/<类别>/<名称>/` → `/<类别>/<名称>/`（例：`sites/tool/hello/` → `/tool/hello/`）。
类别名一律用**单数**：`game` / `tool` / `report` / `temporary`。
历史例外：`sites/tools/hello/`（复数）是先建的，仍在线于 `/tools/hello/`；迁移它会造成 URL 变更，必须经用户确认。
不建子域名（已评估否决：会让发布变成 N 次循环，或把静态不限量换成 10 万/天脚本额度）。

---

## 4. 流水线（6 个 job）

| job | 触发 | 作用 | 失败后果 |
|---|---|---|---|
| `validate-tag` | tag push / dispatch | Tag 格式、commit 在 main、版本递增、`[remove]` 闸门 | 不部署 |
| `build` | needs validate-tag | `build-dist.sh` + `validate-site.sh`，上传 artifact | 不部署 |
| `deploy` | needs build | `npx wrangler@4 deploy --message <tag>` | 不部署 |
| `smoke` | needs build+deploy | 每个 URL curl 到 200（3 次重试） | 触发 `auto-rollback` |
| `auto-rollback` | smoke 失败 | 回到发布前的 version id | — |
| `rollback` | 仅 `workflow_dispatch` 且 `action=rollback` | 按上一版 / Tag / version id 回滚 | — |

凭据（名字固定，流水线按名读取，不要改名）：

| 类型 | 名称 | 值 |
|---|---|---|
| Secret | `CLOUDFLARE_API_TOKEN` | CF token，权限 `Developer Platform → Workers → Editor` |
| Secret | `CLOUDFLARE_ACCOUNT_ID` | CF 账户 ID |
| Variable | `SITE_BASE_URL` | `https://vivid.verymerry.cc` |

**本机没有 `CLOUDFLARE_API_TOKEN`**，所以不要在本地执行 `wrangler deploy` / `rollback`。
部署只能由 Actions 做（或用户临时提供凭据）。

### 另一个工作流：`ci.yml`（只校验，永不部署）

| 项 | 值 |
|---|---|
| 触发 | `push: branches: [main]` + `pull_request: branches: [main]` |
| 做 | `build-dist.sh` → `validate-site.sh`，约 40–70 秒 |
| 不做 | **没有 secrets、没有 wrangler、不接触线上** |
| 为什么存在 | 合并/提 PR 时就知道内容能不能过，而不是等到打 Tag |

**硬禁令**：`ci.yml` 里永远不得出现 `secrets.`、`wrangler`、`CLOUDFLARE*`。
发布是 `publish.yml` 的专属职责，两者混在一起就等于让普通提交上线（违反铁律 ①）。
注意 tag push **不会**触发 `ci.yml`（它只听分支），所以发布不会重复跑校验。

---

## 5. 常用命令（本地，全部可离线运行）

```bash
# 打包（生成 dist/，含列表页、404、robots、_headers、_meta.json）
bash scripts/build-dist.sh --tag "manual-check"

# 校验（必须先看到「校验通过 ✅」）
bash scripts/validate-site.sh

# 读 Actions 运行状态（需要 /opt/data/.env 里的 GITHUB_API_TOKEN）
bash scripts/gh-api.sh runs 5
bash scripts/gh-api.sh jobs <run_id>
bash scripts/gh-api.sh log <job_id>

# 冒烟路径列表
python3 scripts/smoke-paths.py < dist/_meta.json

# 离线测回滚逻辑（不需要凭据）
DEPLOYMENTS_JSON_FILE=/tmp/deployments.json DRY_RUN=1 bash scripts/rollback-worker.sh --previous
```

环境：Linux。`python3` 无 pip（PEP 668），有 `uv`。`node`/`npx` 可用。

---

## 6. 硬性限制（校验器会拦，别绕）

- 单文件 ≤ **25 MiB**；一次发布文件数 < **20,000**
- 每个站点目录**必须有 `index.html`**
- 禁止 `node_modules` / `.env` / `.git` 残留
- **文件名大小写不能冲突**（runner 是 Linux，Windows/macOS 上写文件发现不了）
- 站点目录消失时，commit message 必须含 `[remove]`，否则 `validate-tag` 拒绝
- 全站默认 noindex（`robots.txt` + `_headers` 的 `X-Robots-Tag`），不要额外加密码/登录

---

## 7. 修改代码时必须遵守

1. **逻辑进 `scripts/`，YAML 只编排。** 多行 bash/python 内嵌进 `run: |` 会被缩进规则破坏。
2. **每个 `run:` 块第一行写 `set -euo pipefail`。** 否则失败会被吞掉，CI"绿着出错"。
3. **失败分支必须自己打印原因**：相关变量值、HTTP 状态码、目标 URL、响应头与响应体前几百字符。
   只留一句 `Process completed with exit code 1` 等于没有信息。
4. **新增校验要证明它会失败**：往 `dist/` 塞 30 MiB 文件、大小写冲突对、符号链接、`.env`、
   缺 `index.html` 的站点，逐个确认 exit 1。只测"应该通过"的路径等于没测。
5. **改了 `.github/workflows/` 或 `scripts/` → 必须发新 Tag 才生效**；改外部配置
   （CF 安全设置、仓库 Secret/Variable）→ 点 `Re-run all jobs` 即可，不动 Tag。
6. **保持零构建**：内容是纯文件拷贝。若将来引入构建步骤，产物仍必须是单一 `dist/`。
7. **不要接 Cloudflare 的 Git 集成**：它以**分支**为触发单位，会让每次普通提交都上线，直接违反铁律 ①。

---

## 8. 已知陷阱（都真实踩过）

| 症状 | 原因 | 正解 |
|---|---|---|
| `validate-tag` 读线上 `_meta.json` 得到 **403** | Cloudflare **Bot Fight Mode** 对 GitHub runner 的 IP 发 JS 挑战（`cf-mitigated: challenge`），`curl` 解不了 | 保持它在 `Application security → Settings → Bot traffic` **关闭**；Free 计划下不能按域名/路径配置，也不能用 WAF 规则豁免 |
| Security Events 里查不到那条 403 | Free 计划是**抽样日志** | "日志里没有" ≠ "没发生" |
| CF 控制台报 `API Request Failed: .../firewall/ua_rules/usage` | 面板调用遗留接口失败的**假失败** | 刷新看真实状态，保存通常已生效 |
| CI 红、本地全过 | 本地没复刻 CI 的取法（浅克隆缺 tag / 缺 history） | job 需要 tag 历史时 `fetch-depth: 0` + `fetch-tags: true` |
| 删除检查静默失效 | `awk -F/` 下站点字段是 `$2`/`$3`（`$1` 是 `sites`） | 别写成 `$1"/"$2` |
| 脚本无输出直接退出 | `shift` 在 `set -e` 下第二次无参数可移 | 一律 `shift || true`，缺参数交给显式检查报错 |
| `wrangler rollback` 在 CI 卡住 | 没传 `--message` 会弹交互确认 | 必须带 `--message` |
| `pages.dev` 不存在 | 本项目部署目标是 **Worker**，不是 Pages | 别按 Pages 排查 |
| YAML 推不上去 / 工作流不出现 | 用 PAT 推 workflow 文件缺 `workflow` scope | 用 SSH deploy key 推 |

---

## 9. 协作规则（对本仓库的人类维护者）

- **新功能一律走分支**：`feat/<slug>` → 里程碑 → squash 成一个功能提交，再 `--no-ff` 合并回 `main`（形成单独合并提交）→ 需要上线时再打 Tag。
  直接在 `main` 上开发新功能是错的（除非用户在当场明确要求）。
- 合并后保留原开发分支（本地与远端），由用户决定删除；不要自行删除。Squash 集成用的临时分支在合并后可以清理。
- **未经明确同意，不要 `git commit`、`git push`、不要打 Tag。**
  默认流程：改文件 → 本地跑 build+validate → 汇报「待提交文件清单 + 摘要」→ 停下等确认。
- **用户说「提交」= 提交并推送**：`git commit` 后立即 `git push` 到当前分支的远端；
  只 commit 不 push 视为没做完。说「发布」才打 Tag。
- **新项目开工前先报「类别 + 目录路径 + 最终 URL」**，等确认后再写内容。
- 打 Tag 只在用户明确说"发布"之后。
- 事实自己查（仓库、域名、文件内容），只有**决策**交给用户。
- 需要用户点控制台时，给**逐步点击路径 + 每步"你应该看到什么"**，不要只丢深链。
- 凭据永不出现在代码、提交历史、日志或聊天里；只走 GitHub Secrets 与 `/opt/data/.env`。

---

## 10. 未来扩展的约束

想加东西之前，先确认它不破坏以下不变量：

1. **发布粒度不变**：依然"一个 Tag = 一次整站发布 = 一个不可变版本"。
2. **触发器不变**：只允许 tag push 与 workflow_dispatch；不要加 `push: branches`。
3. **内容层与平台层解耦**：换部署平台（例如国内 Linux 服务器）时，只允许新增/修改 `deploy/`
   适配层与部署相关配置（`wrangler.jsonc`、workflow 的 deploy job），**不动 `sites/` 里的任何内容**。
4. **URL 仍是路径式**，不引入子域名映射（用户已否决）。
5. **仍保持零运行时依赖**：静态资源请求免费不限量；任何"运行时拉取/改写"的改造都会把
   免费额度换成 10 万次/天脚本调用，属破坏性变更，需用户明确同意。
6. **新增类别 = 新增 `sites/<类别>/` 目录**，不加配置、不加 DNS、不加 Worker。
7. **删除 = 删目录 + commit 含 `[remove]` + 新 Tag**，永不手工删线上文件。
8. **可追溯性不能丢**：`dist/_meta.json` 必须继续记录 tag / commit / built_at / 站点清单，
   它是"线上是哪一版"的唯一凭据。

如果某个需求与上述任何一条冲突，**先停下来跟用户确认**，不要自行折中——这个平台的
可靠性全部建立在"规则少、规则硬"上。

---

## 11. 需求与缺陷归档（强制流程）

适用于 `src/board-game-map-editor`，其他子项目照此执行。

**需求**：先登记，再实现。
1. 在 `src/board-game-map-editor/docs/requirements-checklist.md` 增加一行（编号、契约、实现位置、验证方式）。
2. 契约要写成可验收的行为，不写"优化体验""完善交互"这类无法判定的话。
3. 实现后把"验证"补成具体的测试文件 + 用例名，或写明手动复现步骤。

**缺陷**：先有失败路径，再修。
1. 能写成自动化测试的，先补一条会失败的测试；UI 手势类至少给出可复现步骤。
2. 修复后在 `src/board-game-map-editor/docs/regressions.md` 增加一行：症状、根因、修复位置、回归验证。
3. 若修复改变了契约，同步更新 requirements-checklist 对应行。

**提交前自检**（缺一项就不算完成）：
- 本轮每一条需求/缺陷，需求表或回归表里都有对应行；
- 每一行都能指到具体测试或用例，或写明手动步骤；
- 新增核心逻辑（`core/`）必须有单测；纯交互手势允许只有手动步骤，但要在表里写清楚。

不要把这条流程写进 README：README 面向使用者，AGENTS.md 面向代理与维护者。
