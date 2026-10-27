# Kelp 对战页工作约定

## 范围

本目录只交付 Kelp 对战页。动画页目录为 `web/animation/`，声控页目录为 `web/voice/`；二者只保留 `.gitkeep`，不得添加 HTML、JavaScript、CSS、媒体或功能代码。

## 技术栈

- 浏览器代码：原生 ESM；`<script type="module">`。
- 运行时：Node.js 原生 `node:test` 与 `node:assert/strict`。
- 构建：零构建步骤；不得引入 bundler、转译器或打包产物。
- 页面依赖：0 个第三方 npm、CDN、字体、图标、遥测或分析依赖。
- ESM 边界：根 `package.json` 必须只提供 `{"type":"module"}`；不定义 scripts、dependencies 或 devDependencies。
- 引擎随机性：只经状态中的可回放 RNG 状态和命令参数消耗；不得调用 `Math.random()`。
- 浏览器 UI：只从 `getView(state, role)` 读取视图，只把用户操作转换为命令后传给 `applyCommand`；不得持有第二份规则状态。

## 目录约定

- `engine/`：规则状态、命令结算、玩家视图和原生测试。
- `web/`：对战页 HTML、ESM 渲染器、SVG/CSS 资源；不得放规则结算。
- `web/animation/`：空占位目录，仅 `.gitkeep`。
- `web/voice/`：空占位目录，仅 `.gitkeep`。
- `scripts/`：可执行验收脚本。
- `docs/`：规则依据、设计说明、评审材料和截图说明。
- `plans/`：分阶段执行 spec。
- `reviews/`：`verify.sh` 生成的截图和浏览器控制台记录；不得手工编辑验收输出。

## 禁止修改

- `/opt/data/reference/kelp13.txt`：规则书原文，只读。
- `/opt/data/games/kelp-game.html`：旧原型，只读参考；不得复制其九宫格、补位牌、估配费用或逃脱后果。
- `docs/SPIKE-engine.md`：S1 审计结论，只读。
- `.git/`、Git 历史、远端配置、Git hooks：不得修改。
- `reviews/` 内由验收生成的文件：不得手工修改。

## 验收命令

在仓库根目录执行：

```sh
bash scripts/verify.sh
```

该命令必须依次执行：

```sh
node --test engine/kelp-engine.test.js
node scripts/check-engine-boundaries.mjs
node scripts/capture-review.mjs --url http://127.0.0.1:4173 --out reviews/d1-home.png --console reviews/d1-console.log
```

验收通过条件：三个命令退出码均为 `0`；`reviews/d1-home.png` 存在且大小大于 `0`；`reviews/d1-console.log` 不含 `console.error`、`pageerror` 或未处理 rejection。

## 提交与发布规则

- 禁止执行 `git commit`、`git push`、`git tag`、`git reset`、`git rebase`、`git merge`、部署、发布或上传。
- 不修改锁文件；不运行 `npm install`、`pnpm install`、`yarn install`。
- 每个实现阶段只修改该阶段 spec 的“可改文件白名单”。白名单之外的改动为 FAIL。
- 每次完成阶段后运行该阶段验收命令；未通过时不得宣称完成。
