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

当前部署目标：**Cloudflare Pages（Direct Upload）**。
未来目标：国内 Linux 服务器（SSH 上传 + 切版本，域名与 HTTPS 单独处理）。

## 发布约定

- 发布 Tag 形如 `publish-vYYYY.MM.DD.N`，例如 `publish-v2026.10.12.1`。
- Tag 不可变：不覆盖、不删除。回滚走部署平台的 rollback 接口，而不是重推旧 Tag。
- 删除内容同样走一次正常发布：在新 Tag 的 commit 里删掉文件，整站重新部署。

## 目录

按需创建，不预建空目录：

| 路径 | 用途 |
| --- | --- |
| `sites/<类型>/<名称>/` | 单个网站或页面，类型如 `games` / `tools` / `reports` / `temporary` |
| `shared/` | 多个站点复用的 CSS、JS、图片 |
| `scripts/` | 打包与校验脚本 |
| `deploy/` | 部署适配层，按 `DEPLOY_TARGET` 选择 |
| `.github/workflows/` | 发布流水线 |

站点 URL 采用路径式：`<域名>/<类型>/<名称>/`。每个站点目录需要自己的 `index.html`。
根目录 `index.html` 是可选的；没有它时根路径 `/` 返回 404，但不影响其他页面的发布与访问。

## 进度

- [x] 仓库、部署密钥、首次提交
- [ ] 打包与校验脚本（`scripts/`）
- [ ] 发布流水线（`.github/workflows/publish.yml`）
- [ ] Cloudflare Pages 项目与自定义域名
- [ ] 首次发布与回滚演练
