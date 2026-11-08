# VividPlatform

通过 Hermes 发布和更新静态网页的平台：小游戏、工具页、报告、临时页面，以及任何单文件 HTML 或成套静态站点。

## 设计要点

- **本仓库是唯一真源**：网站内容、打包脚本、发布流水线都在这里，历史可追溯。
- **普通提交不上线**：只有推送符合约定的发布 Tag 才触发部署；Tag 之外的一切推送只进历史。
- **整站发布**：每次发布都从 Tag 指向的 commit 重新打包出完整站点再整体部署，避免"更新一个页面时误删其他页面"。
- **部署与内容解耦**：打包产物统一为 `dist/`，由部署适配层交给目标平台；更换平台不需要改网站内容。

## 流水线

```
Hermes → GitHub → GitHub Actions → 部署平台
                     │
              校验 Tag → 打包 dist/ → 部署 → 冒烟检查
```

当前部署目标：**Cloudflare Worker + 静态资源**（`wrangler deploy`，配置见根目录 `wrangler.jsonc`）。

- 部署单位是 Worker 的**版本（version）**：每次发布生成一个不可变版本。
- 回滚命令是 `wrangler rollback <version-id>`（按发布 Tag 找版本）；不是 Pages 的部署回滚。
- HTTP 层不依赖 Cloudflare 专有能力，将来换到国内服务器只需替换适配层。
  未来目标：国内 Linux 服务器（SSH 上传 + 切版本，域名与 HTTPS 单独处理）。

发布的 6 个 job：

| job | 作用 | 失败后果 |
| --- | --- | --- |
| `validate-tag` | Tag 格式、commit 在 main、版本递增、`[remove]` 闸门 | 不部署 |
| `build` | `scripts/build-dist.sh` 打包出 `dist/` | 不部署 |
| `deploy` | `wrangler deploy --message <tag>` | 不部署 |
| `smoke` | 部署后逐路径检查状态码 | 触发自动回滚 |
| `rollback` | 手动触发的回滚入口（`workflow_dispatch`） | — |
| `auto-rollback` | `smoke` 失败时自动回到上一版 | — |

## 日常操作

### 分支开发（新功能 / 新工具 / 新游戏）

```bash
git switch -c feat/<slug>                      # 从 main 切出
# …开发，随时 commit / push 到远端（不会上线）
bash scripts/build-dist.sh --tag "check" && bash scripts/validate-site.sh
# 将开发分支改动 squash 成一个功能提交，再用临时集成分支制造独立合并提交
git switch main && git switch -c integration/<slug>
git merge --squash feat/<slug> && git commit -m "feat: <milestone>"
git switch main && git merge --no-ff integration/<slug> -m "merge: <milestone>"
git push origin main
# 清理临时集成分支；原 feat/<slug> 分支保留，由用户决定何时删除
git branch -d integration/<slug>
```

- 分支 push **不触发任何工作流**（触发器只有 `publish-v*` Tag）。
- 里程碑达成、本地打包与校验都通过，才合并回 `main`。**合并也不会上线**。
- 一个分支 = 一个里程碑；main 历史保留一个 squash 功能提交和一个 `--no-ff` 合并提交。
- 合并后保留原开发分支（本地 + 远端），由用户决定何时删除；只清理临时集成分支。
- **Tag 只能打在合并后的 `main` 上**：`validate-tag` 会检查 commit 能否追溯到默认分支，未合并的会被拒。
- 不强推 `main`、不 rebase 已推送的共享分支。

### 发布

```bash
cd /opt/data/projects/VividPlatform
# 1. 内容改动提交到 main 并推送（这一步不会上线）
git add -A && git commit -m "..." && git push origin main
# 2. 打发布 Tag 并推送（这一步才会上线）
git tag publish-v2026.10.17.1
git push origin publish-v2026.10.17.1
```

然后到 Actions 看 `publish` 工作流。6 个 job 全绿 = 发布完成。

### 验证线上

```bash
curl -s https://vivid.verymerry.cc/_meta.json          # tag / commit / built_at
curl -o /dev/null -w '%{http_code}\n' https://vivid.verymerry.cc/
curl -o /dev/null -w '%{http_code}\n' https://vivid.verymerry.cc/<类型>/<名称>/
```

### 回滚

**网页方式（推荐，本机不需要凭据）**
Actions → `publish` → `Run workflow` → `action` 选 `rollback`：
- `target` 留空 → 回到上一个版本
- `target` 填 Tag（如 `publish-v2026.10.13.3`）→ 精确回滚到那一版
- `target` 填 version id → 按版本号回滚

**本地方式（需要 `CLOUDFLARE_API_TOKEN` 环境变量）**

```bash
bash scripts/rollback-worker.sh --list        # 看所有版本
bash scripts/rollback-worker.sh --previous    # 回上一版
bash scripts/rollback-worker.sh --tag publish-v2026.10.13.3
```

### 删除站点

删掉站点目录后正常提交，**并在 commit message 里写 `[remove]`**（`validate-tag` 会检查这个闸门），然后打 Tag 发布。整站重新部署后该站点即消失，其他站点不受影响。

## 已知坑（重开会踩，务必记住）

1. **Bot Fight Mode 必须保持关闭**。Free 计划下它会对 GitHub runner 的出口 IP 发 JS 挑战（`cf-mitigated: challenge`），`curl` 永远解不了 → `validate-tag` 读线上 `_meta.json` 得到 403，发布卡死。
   它无法按主机名/路径配置，也不能用 WAF 规则开白名单；`Application security → Settings → Bot traffic`。
2. **Security Events 在 Free 计划是抽样日志**：查不到事件 ≠ 没被拦。
3. **控制台报 `API Request Failed: .../firewall/ua_rules/usage (undefined)` 是假失败**：刷新后确认状态，保存通常已生效。
4. **重跑不需要发新 Tag**：Actions → 该 run → `Re-run all jobs`，Tag 不变（不违反 Tag 不可变）。

### 自动校验（ci.yml）

| 触发 | 内容 |
|---|---|
| push 到 `main` | `build-dist.sh` + `validate-site.sh`（约 40–70 秒） |
| 开 / 更新 PR | 同上 |
| **tag push** | **不触发**（发布只走 `publish.yml`） |

纯文档改动（`**.md`）不会触发它。它**没有任何凭据、不接触线上**，删掉也不影响发布。

## 发布约定

- 发布 Tag 形如 `publish-vYYYY.MM.DD.N`，例如 `publish-v2026.10.17.1`。
- Tag 不可变：不覆盖、不删除。回滚走部署平台的 rollback 接口，而不是重推旧 Tag。
- 删除内容同样走一次正常发布：在新 Tag 的 commit 里删掉文件，整站重新部署。

## 仓库配置（名字固定，流水线按名读取）

| 类型 | 名称 | 值 |
| --- | --- | --- |
| Secret | `CLOUDFLARE_API_TOKEN` | Cloudflare token，权限 `Developer Platform → Workers → Editor` |
| Secret | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare 账户 ID |
| Variable | `SITE_BASE_URL` | `https://vivid.verymerry.cc` |

## 目录

按需创建，不预建空目录：

| 路径 | 用途 |
| --- | --- |
| `sites/<类型>/<名称>/` | 单个网站或页面，类型如 `game` / `tool` / `report` / `temporary`（**单数**） |
| `src/board-game-map-editor/` | 桌游地图编辑器源码；`npm run build` 输出到 `sites/tool/board-game-map-editor/` |
| `shared/` | 多个站点复用的 CSS、JS、图片 |
| `scripts/` | 打包与校验脚本 |
| `deploy/` | 部署适配层，按 `DEPLOY_TARGET` 选择 |
| `.github/workflows/` | 发布流水线 |

站点 URL 采用路径式：`<域名>/<类型>/<名称>/`。每个站点目录需要自己的 `index.html`。
根路径 `index.html` 与 `404.html` 由 `scripts/build-dist.sh` 自动生成（站点列表页 / 未找到页），不需要手工维护。

## 进度

- [x] 仓库、部署密钥、首次提交
- [x] 打包与校验脚本（`scripts/`）
- [x] 发布流水线（`.github/workflows/publish.yml`）
- [x] Cloudflare Worker 与自定义域名 `vivid.verymerry.cc`（已能访问）
- [x] 首次发布：`publish-v2026.10.13.3` → version `59668f39`，全链路绿
- [x] 回滚演练（2026-10-17）：
      `--previous` → 回到 `manual-first-upload`/`e0e85b69`（整站快照回滚，新站点内容一并消失）；
      `--tag publish-v2026.10.13.3` → 精确回到 `59668f39`
- [x] 第二个站点（多文件）：`reports/pipeline-report`（HTML + CSS + SVG），发布 `publish-v2026.10.17.1`
      后 `/reports/pipeline-report/`、`style.css`(text/css)、`assets/pipeline.svg`(image/svg+xml) 全 200，
      `/tools/hello/` 保留
- [x] 删除演练（2026-10-17）：不带 `[remove]` 的删除 commit 在 CI 被 step 6 拒绝（`build/deploy/smoke` 全 skipped，
      线上不受影响）；加 `[remove]` 后发布 `publish-v2026.10.17.3` 通过，`/reports/pipeline-report/` 变 404，
      `/tools/hello/` 仍 200，首页列表同步移除
- [ ] 非法 Tag 格式在 CI 中 fail-closed（本地 8/8 已验；CI 侧会留一个永久垃圾 Tag，故未执行）
