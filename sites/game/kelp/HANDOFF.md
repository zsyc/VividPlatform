# 交接（HANDOFF）— 2026-10-25

## 当前结论

Kelp 项目已经完成规则、引擎、Web 适配和一键验收主线；当前停在 UI 视觉基线尚未确认。不要启动最终 UI 集成，先完成双角色视觉基线整理。

## 看板现状

看板：`kelp-web`

当前保留任务：

- `S1 规则逻辑抽取可行性`（done）
- `P1 骨架规范与执行 spec`（done）
- `P1.1 修订设计与交互基准`（done）
- `D1.1 核心规则引擎与状态视图实现`（done）
- `D1.2 Web 适配层与版图渲染`（done）
- `D1.3 一键验收与浏览器质量门`（done）
- `UI-D0 主界面设计与原生审查流程`（triage，曾因 Review 阻塞并触发循环熔断，当前不运行）
- `UI-D0.2 修复版图水流与步骤状态命名冲突`（done）

已删除错误的自动分解子卡、独立 R0 卡和旧实验卡。自动分解保持关闭。

## 已完成的工程主线

### D1.1 核心引擎

- `createGame(seed)`、`applyCommand(state, command)`、`getView(state, role)` 已实现。
- 状态 JSON-only、随机数可回放、history 可重放。
- `board.geometry`、`legalCommands`、可序列化 `events` 已提供。
- 章鱼和鲨鱼视图完成隐藏信息隔离。
- 18 个原生测试通过，0 failed，0 skipped。
- engine boundary 扫描通过：无 DOM、无浏览器 API、无动画/定时器、无 Math.random、无时钟、无网络、无 console。

### D1.2 Web 适配

- Web 已从 engine 读取 state、getView、legalCommands 和 events。
- 页面操作转换为 command，不在 web 中复制规则判断。
- 版图由 view.board.geometry 渲染。
- 已验证章鱼/鲨鱼视图和隐藏方块隔离。
- 1280×633、1440×900 均无横向溢出。

### D1.3 一键验收

`bash scripts/verify.sh` 已实际通过：

- engine tests：18 pass / 0 fail / 0 skipped
- engine boundary：PASS
- UI boundary：PASS
- 静态服务器范围检查：PASS
- 1280×633 浏览器验收：PASS
- 1440×900 浏览器验收：PASS
- 鲨鱼视图隐藏方块审计：9/9 通过
- 合法命令提交后状态更新：PASS
- console/pageerror/unhandled rejection：无
- 截图：`reviews/d1-home.png`、`reviews/d1-home-1440x900.png`

## UI 设计现状

### 已确认的交互契约

交互契约在以下五份文件中，已经由用户确认，不得自行修改：

- `docs/ux/player-flow.md`
- `docs/ux/board-and-hud.md`
- `docs/ux/shark-turn.md`
- `docs/ux/octopus-turn.md`
- `docs/ux/edge-cases-and-acceptance.md`

实现或 Review 发现问题时，必须报告并请求用户决定，不得自行改契约。

### 已确认的设计方向

- 版图是画面主角。
- 使用玩家坐席视角：自己的组件在近端，对手在远端。
- 章鱼/鲨鱼视角需要旋转 180°。
- 采用深海底和数字桌游重构方向。
- 版图内部使用连续地形和操作时发光边界，不使用简单 CSS 九宫格。
- 牌、方块、骰子、水流和鲨鱼可以有电子游戏生命力，但常驻动画不能干扰读局。
- 操作提示贴近版图，不使用大型固定后台面板。

### 已知 UI 问题

完整 UI-D0 Review 曾发现：

- 中文方框/缺字是 P0。
- 右栏宽度和信息层级不符合规范。
- 版图仍有九宫格色块观感。
- 牌库、手牌、抽牌堆、弃牌堆的分工曾不清楚。
- 角色视角、隐藏信息分支和完整交互状态没有充分表达。

`UI-D0.2` 已修复一个具体问题：

- 版图水流格从 `.current` 改为 `.flow-cell`。
- 回合步骤当前态从 `.current` 改为 `.step-current`。
- 章鱼/鲨鱼两视角和 1280×633、1440×900 无可测溢出。
- UI-D0.2 Review 通过。

当前候选视觉稿：

- `docs/ux/style-drafts/05-living-table-v4.html`
- `docs/ux/style-drafts/05-living-table-v4.png`
- `docs/ux/style-drafts/05-living-table-v4-1280.png`
- `docs/ux/style-drafts/05-living-table-v4-1440.png`

这些文件仍然不是最终视觉基线。

## 用户刚确认的 UI 修订方向

1. 左侧四个公共牌库必须展示各自最上面的实际牌面，不能只显示“公共牌堆”或类别按钮。规则要求玩家始终看到 Move、Hide、Learn、Eat 四个牌库顶牌。
2. 章鱼视角的视觉重点应是隐藏方块、章鱼/食物、自己的手牌、四个公共牌库和 Food Track。
3. Growth、Energy、Hunger 属于鲨鱼状态。章鱼仍需看到这些公开信息，但它们必须降低视觉权重，不能占据章鱼视角的主要注意力。
4. 视觉基线是用户批准的一组参考截图，后续实现和 Review 以它们做结构、层级和显示一致性检查。
5. 必须同时检查章鱼视角和鲨鱼视角后，才能锁定视觉基线。

## 下一步

创建并运行一张新的小范围 UI 卡：

`UI-D0.3 双角色信息层级与公共牌库视觉基线`

范围只包括：

- 章鱼视角展示四个公共牌库的真实顶牌；
- 章鱼视角降低 Growth / Energy / Hunger 的视觉优先级；
- 生成章鱼视角和鲨鱼视角两张对应稿；
- 两种视角都通过 Review 后，交给用户做一次视觉基线确认。

不要继续扩大版图方向，不要重新发明交互，不要进入 D1.4，直到双角色视觉基线确认。

## 工作流规则

- UI 设计使用同一张卡的原生 Review handoff，不创建独立 R0/X0 卡。
- 设计 worker 完成后必须调用 `kanban_request_review`，不能直接 `kanban_complete`。
- Review 通过调用 `kanban_complete`。
- Review 失败调用 `kanban_request_changes`。
- `blocked` 只用于 needs_input、外部依赖或人工决策，不用于普通 Review FAIL。
- 自动分解关闭。
- 目标模式关闭，避免无硬上限的循环消耗。
- 不要并行修改同一工作区的同一批文件。
- 不执行 commit、push、tag、部署或发布。
- 用户使用 Hermes 桌面版看板，不要教用户使用命令行操作看板。

## 给新会话的提示

请先阅读本文件、`REQUIREMENTS.md`、`DECISIONS.md`、`plans/D1.md` 和 `docs/ux/` 五份契约，然后检查 `kelp-web` 看板真实状态，不要询问用户当前卡片状态。

当前工程主线 D1.1 → D1.2 → D1.3 已完成；不要重开 D1.1/D1.2/D1.3。
当前 UI-D0 是历史阻塞记录，不要直接拖动继续；下一步是创建 `UI-D0.3 双角色信息层级与公共牌库视觉基线`。
先做事实检查，再给用户下一步；每次回复都必须推进任务或明确讨论下一步，不要只做总结。

## 新会话操作协议

- 用户使用 Hermes 桌面版看板，不要教用户使用 CLI。
- 需要创建卡片时，逐字段指导桌面版表单；不要替用户创建卡片，除非用户明确要求代理创建。
- 卡片描述是纯文本；复制给用户的内容不要使用 Markdown 表格、标题语法或代码围栏。
- 不要未经用户要求修改 Kanban 卡片、项目文件、配置、部署或 Git 历史。
- 规则事实以 `/opt/data/reference/kelp13.txt` 为准。
- `docs/ux/` 五份文档是用户确认过的交互契约；发现问题只能报告并请求用户决定，不得自行修改。
- 自动分解保持关闭；目标模式保持关闭，除非用户明确授权并确认硬性 turns 上限。
- UI 设计使用同一张卡的 Hermes 原生 Review handoff，不创建独立 R0 或 X0 卡。
- Review 失败使用原生 `kanban_request_changes`；真正需要用户决定或外部前置条件时才进入 `blocked`。
- 不要把 Review 的 FAIL 写成普通文本后直接完成任务。
- 不要在同一个工作区同时启动会修改相同文件范围的 agent。
- 不要在 UI 视觉基线通过前创建 D1.4 最终 UI 集成卡。
- 每次回复必须推进任务或明确讨论下一步，不能只复述状态。

### 下一张卡的边界

下一步创建 `UI-D0.3 双角色信息层级与公共牌库视觉基线`，只处理：

1. 章鱼视角展示 Move、Hide、Learn、Eat 四个公共牌库的真实顶牌。
2. 章鱼视角降低 Growth、Energy、Hunger 的视觉优先级。
3. 生成章鱼视角和鲨鱼视角两张对应视觉稿。
4. 使用同一张卡的原生 Review 流程。
5. Review 通过后交给用户做一次视觉基线确认。

不要继续扩大版图方向，不要重新发明交互，不要创建独立 R0/X0，不要启动 D1.4。

### 新会话首轮要求

1. 读取本文件和相关契约。
2. 读取 `kelp-web` 看板真实状态。
3. 确认 D1.1、D1.2、D1.3 已完成，UI-D0 历史任务仍未通过视觉基线。
4. 给用户提供 UI-D0.3 的桌面版表单填写内容。
5. 不要要求用户重复说明当前状态。
