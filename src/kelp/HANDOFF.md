# Kelp（藻影追猎）电子桌游 · 交接文档

> 更新：2026-11-15（鲨鱼23实体市场/牌效里程碑完成并提交 `d18b340`；graph24）· 下文§1–23保留历史。
> 当前状态：第三大步七项自然局及存档本地自验完成，等待父代理独立审查；当前事实和证据以 §31 为准，§1–30 是各时点历史，不代表当前缺口。
> 用途：换会话/换代理继续开发时，先读本文件再动手。

---

## 1. 位置与环境

- 工作目录：`/opt/data/projects/VividPlatform/src/kelp`
- 上游仓库根：`/opt/data/projects/VividPlatform`（分支 `feat/kelp-integration`，已多次提交推送，未合 main）
- Git 现状（2026-11-15）：HEAD `d18b340`（鲨鱼23实体市场与牌效），远端 `origin/feat/kelp-integration` 一致、工作树干净。
  提交链：`d887890` → `5df1a86` → `437d1f9` → `1b113a7` → `ed21bf7` → **`d18b340`**。
- **硬性约定：未经用户逐次同意，不执行 `git commit` / `git push` / `git add`。**
- 运行测试：
  ```bash
  cd /opt/data/projects/VividPlatform/src/kelp
  npm test                    # node --test engine/*.test.js geometry/*.test.js interaction/*.test.js preview/*.test.js
  python -B test_render_safety.py
  npm run e2e                 # 自然局端到端浏览器回归（需本机 Chrome，不进 npm test）
  ```
  当前实测：**完整 JavaScript 445 项通过 / 0 失败；Python 5 项通过**（提交 `d18b340` 时）。
  另有 40 seed × 6220 步守恒 fuzz（每步 JSON/35骰/23鲨牌/18块）与关键路径真实 Chrome 回归，见 §24.8–24.9。
- 本地预览：
  ```bash
  python3 -m http.server 8767 --bind 127.0.0.1 --directory /opt/data/projects/VividPlatform/src/kelp
  # 打开 http://127.0.0.1:8767/preview/game.html
  ```
- 自然开局可复现：`game.html?seed=<数字>`（默认 17）。seed 决定骰序、方块与牌堆顺序；
  `engine/natural-seed-draw.test.js` 钉住 seed 1 / 17 的首次抽骰结果，改 RNG 时必须同步。
- 规则资料：`/opt/data/reference/kelp13.txt`、`/opt/data/reference/kelp13.pdf`（v1.3，含 FAQ 与第 19 页牌效说明）。
- 版图底图与 `local/` 资源在 `.gitignore` 中，不跟踪；缺 `local/demo/map.json` 时部分预览测试会失败，不代表代码问题。

---

## 2. 用户已裁定的规则（**优先于任何通用解释**）

1. **移动方向**：只禁止精确 180° 掉头，其余所有相连出口都允许。不要引入角度阈值或“不能斜向”等额外限制。
2. **对峙（用户已明确裁定；同色判定与下述官方说明一致）**：双方各有红/黄/蓝三色对峙牌，**同色 → 鲨鱼立即赢得整局；异色 → 章鱼逃脱成功**。
   鲨鱼的同色牌就是「反制」牌，牌面文字写的正是它取消的那个章鱼效果（反制畏缩·击晕肢解 / 反制战斗·死亡翻滚 /
   反制脱逃·守住出口）。用户 2026-11-11 明确：**同色 = 反制成功 = 取消章鱼效果 = 立刻获胜**，不需要额外的取消结算步骤。
   每次对峙后移除「章鱼出的那张」和「鲨鱼手中同色的那张」。因此连续两次逃脱后第三次只剩一组同色，**鲨鱼必胜**。
   官方原版是「鲨鱼猜中章鱼所选颜色则胜」，与上述同色反制判定一致。此前“与官方不同/变体”标签错误，
   本轮仅修正文档标签，不改变任何用户裁定行为，也不据此宣称其他实现细节都与官方一致。
3. **鲨鱼胜 → 游戏结束（鲨鱼赢）**；**章鱼胜 → 把本次打击骰放入饥饿轨，第 7 颗则章鱼赢整局，否则继续鲨鱼行动**。
4. **生存策略**：章鱼逃脱后**可以选择执行**所选对峙牌上的生存策略，实现为「必须显式选择执行或不执行」，**不得自动跳过**。
   三张牌面照片已由用户提供（2026-11-11），效果如下（规则书 p.17 只写「can perform the survival strategy described on the card」，
   具体效果以牌面为准）：
   | 颜色 | 章鱼牌 | 生存策略 | 效果 |
   |---|---|---|---|
   | 青绿 | 畏缩 | 牺牲触手 | 交换章鱼和任意相邻方块（保持各自隐藏/揭示状态） |
   | 红 | 战斗 | 扼制鲨鱼 | 将鲨鱼移动到任意一个巢穴（有空巢穴时不能选被水流占住的；四个都被占时移除一颗水流骰回袋，规则书 p.19） |
   | 黄 | 脱逃 | 墨汁遁逃 | 隐藏章鱼；**然后可以选择**将其和任意一个隐藏方块一同混洗（如可能） |
   鲨鱼三张「反制」牌（击晕肢解 / 死亡翻滚 / 守住出口）文字已核实，含义就是取消对应的章鱼效果；按裁定**同色即反制成功、
   立即赢得整局**，因此没有独立的「取消」步骤。结果展示会写明是哪张反制牌（`lastResult.counterCard/counterName`），
   异色时 `octopusStrategy` 记录将要执行的生存策略。
5. **ENERGY 储能区 = 3 个骰位**（规则书第 4 页棋盘图核实过）：1–2 颗可买可不买，3 颗必须购买；满 3 颗且所有可用牌都买不起 → 全部回袋、不加饥饿。
6. **成长板 2**：花费储能点数和为 1–5 且有至少 1 颗储能骰时，本次预算 +5。项目采用「进入 ENERGY 时锁定」的解读：换牌降点不追溯增/减。
7. **Learn 2（Fast Learning / Sharp Senses）必须完成两项**，凑不满时**不能打出该牌**；南非鲍食物效果是 “up to 3”，可以提前结束（`optional: true`）。
8. **陷阱由章鱼结算**（隐藏、移除 1–2 个水流、把鲨鱼送回巢穴），引擎只在该阶段给章鱼合法命令。
9. **搜索/打击**：同回合要用多颗骰时**先全部放置、再自选揭示顺序**；揭示后若下一目标因效果不再相邻，则该骰回袋。
10. **海螺**：章鱼开始搜索后**私下查看真实候选**（对手不可见），取一张后洗牌；搜索一旦开始不可取消。

---

## 3. 架构与分层（必须保持）

```
engine/kelp-engine.js      纯状态 + 纯命令；规则唯一事实来源；legalCommands = 唯一合法性来源
interaction/interaction.js 选择 / 草稿 / 确认 / 取消 / 组装命令；不复制规则判定
preview/game.js, game.html 只渲染 getView() 的展示数据，把输入交回 interaction
geometry/                  版图几何、端口、朝向转移；与规则分离
```

- `getView(state, role)` 是角色视图；秘密信息（手牌、未揭示方块、对峙选择、海螺候选、牌堆顶）必须按角色过滤。
- 状态只含 JSON 值，随机只走 `state.rng`；`applyCommand` 不修改输入状态，返回 `{state, events}`。
- 状态版本不兼容时**明确拒绝**（`旧版存档`），不做静默迁移。
- 中文界面用「版图 / 地图」，不要写「棋盘」。

---

## 4. 已实现并验证的功能

### 引擎
- 自然开局、章鱼回合（2 行动 + 行动后食物窗口 + `END_OCTOPUS_TURN`）、鲨鱼抽/掷/放置/移动/搜索/打击。
- 抽骰时序：先抽取（必要时回收水流）→ 抽后掷前窗口 → 一次性掷出；抽前洗袋；空袋由玩家选择回收哪些水流骰。
- 成长轨：骰子先入 `pendingGrowth`，行动与搜索结算后统一结算；满 3 颗翻面并把原骰回袋；重掷、额外抽骰（可选）已接入。
- ENERGY：3 格容量、购买/换牌/结束、成长板 2 +5、空市场按“无可用牌”结算、0 费牌不算花费、饥饿结算。
- 鲨鱼牌效果：`Agile`（掉头）、`Daring`（饥饿换骰值 6）、`Hungry`（额外抽掷、空袋回收）、`Relentless`（重掷 1–2 颗）、`Observant`（陷阱可忽略）、`Reactive`（抽后掷前换骰）、`Vigilant`（保存骰子跨回合使用）、`Swift` 的确定子集（两次移动都到空格，或仅一段连续水流）。
- 陷阱四种效果 + 决策者权限；对峙三色判定 + 逃脱移牌 + 三种生存策略（或显式不执行）+ 揭牌后双方可见。
- 搜索/打击分阶段（放置 → 选揭示顺序），陷阱/对峙中断后可续揭示。
- 物理骰身份守恒：水流格、成长轨、饥饿轨、待结算对峙、Vigilant 保存骰都保留 `{id,color,value}`，`engine/dice-conservation.test.js` 校验全局唯一与 JSON 往返。
- 角色一致性：鲨鱼专属/章鱼专属命令拒绝显式矛盾 `role`（省略 `role` 仍兼容）；**这不是身份认证**，多人联机需服务端绑定身份。

### 交互与预览
- 目标 → 骰/选项 → 确认/取消 的统一流；确认时按当前视图复核。
- 键盘 Enter/Space 激活版图目标，重渲染后保留焦点，目标消失时焦点落到确认按钮。
- ENERGY、学习（分步）、海螺（私密检索 + 确认前重选 + 牌堆数量）、Swift 路线/卡牌区分、Relentless/Reactive/Vigilant/Agile 等均有预览入口与测试。
- 对峙生存策略：三种效果都可执行（青绿=相邻交换、红=把鲨鱼送回巢穴、黄=隐藏章鱼 + 可选混洗），也可显式选择不执行；
  构造场景 `?scenario=strategy-turquoise|strategy-red|strategy-yellow`（页面标注构造状态）。
  混洗用 `state.rng` 随机分配两个位置，日志只公布位置、不公布方块身份。
- `?seed=` 可复现指定自然开局；页面在无市场数据时如实显示「市场牌面数据尚未录入」。

### 自然局端到端浏览器回归（`scripts/e2e-natural.mjs`）
- 真实 Chrome + CDP，Node 自带 WebSocket，零第三方依赖；自带静态服务器，自动找 Chrome（`CHROME_BIN` 可覆盖）。
- 全部用真实鼠标事件点击（`Input.dispatchMouseEvent`），并在点击后校验 `elementFromPoint` 命中的就是目标元素；
  被遮挡或被别的元素截获直接抛错，不调用 `element.click()`。
- 覆盖：章鱼 2 行动（Fast Learning 强制两项的分步确认、抽牌至上限）→ 结束回合 → 鲨鱼抽骰/掷前/掷骰 →
  放置水流 → 路线确认 → 搜索放置与揭示 → 结束回合 → ENERGY（空市场结算）→ 第 3 回合章鱼。
- 两个固定 seed 覆盖两条分支：`npm run e2e`（seed 1，抽到搜索骰 → 必须出现搜索目标并揭示）与
  `npm run e2e:seed17`（seed 17，仅水流骰 → 必须命中「无合法搜索/打击」提示）。
  `--expect-search` 与 seed 不符会直接判失败，不会自我降级。
- 产物：`local/e2e-natural/<时间戳>-seed<N>/` 的 `step-NN.jpg`、`run.jsonl`（每步 DOM 快照）、`summary.json`（检查项/失败摘要；
  任何一步抛错也会在 finally 落盘）。
- 回归脚本自身的硬约束（改脚本时别退回去）：CLI `--seed` 与页面 `parseSeed` 同口径（0–4294967295，非法 exit 2）；
  `--expect-search` 与 seed 期望不符直接判失败，不会自我降级；点击后按 `elementFromPoint` 校验命中（点击前测，避免重渲染误判）；
  静态服务器只发 `/preview/`、`/engine/`、`/interaction/`、`/geometry/`、`/local/demo/`、`/local/baseline/v15/` 下的前端资源，
  `.zip`/字体等一律 403；CDP 超时定时器随响应清理（否则进程尾部多挂 30 秒）。
  `local/` 不跟踪，截图不进库；Chrome profile 跑完自动删除。

### 构造场景（`game.html?scenario=...`，页面会标注“构造状态”）
`octopus-hide`、`octopus-swap`、`octopus-cost`、`octopus-learn-block`、`octopus-eat`、
`shark-search`、`shark-strike`、`shark-energy`、`shark-energy-bonus`、`shark-energy-overflow`、
`shark-draw-empty`、`shark-draw-no-currents`、`shark-draw-no-currents-reroll`、`shark-growth-draw`、
`shark-growth-draw-unavailable`、`shark-card-effects`、`shark-agile`、`shark-hungry-empty`、
`shark-reactive`、`shark-swift`、`shark-vigilant`、`trap-discard-2`、`trap-hide-2`、`trap-observant`。

---

## 5. 当前运行时阻塞（实体目录已录入，尚未接入）

用户明确确认（消息 `1570250382846988401`）：鲨鱼5费「灵活」获得骰子恰好青+黄；章鱼全部起始牌就是照片第一排8张（含快速学习）。正确开局应为快速学习+其余7张洗后抽3，抽牌堆剩4张。原代码12张起始牌是假设错误。2026-11-12仅获授权执行批次A：`engine/card-catalog.js` 已记录47张实体（章鱼24、鲨鱼23），完整证据见 `CARD-CATALOG-EVIDENCE.md`；规格及计划仍在 `/opt/data/cache/scratch/kelp-card-spec-draft.md`、`kelp-opencode-technical-plan.md`。**目录未被引擎引用，运行时上述错误未修复；后续批次未授权、未执行。** 本轮未改模型或OpenCode配置、未派子代理。

| 项目 | 缺什么 | 现状 |
|---|---|---|
| 鲨鱼市场牌 | 23张独立实体已录入静态目录；底排5费灵活青+黄已确认 | `createGame` 的市场与牌库仍为空、`marketDataComplete=false`，**自然局买不到任何鲨鱼牌**；未接入运行时 |
| Hostile（敌视） | 照片明确标注「立即」；费用 10，图示一颗青骰 | 购买时立即移除随机一对对应对峙牌；尚未接入 |
| Ruthless（残忍） | 照片有两张不同牌：6 费、黄骰、最多 +2；5 费、青黄骰、最多 +3；时点为抽取和掷骰期间 | 已知不是二选一；尚未接入 |
| Swift | 跨空格/两段水流的递减是否重置、额外一格被堵是否回收 | 只实现确定子集，其余路线不生成命令并标注“实现限制，非官方禁止” |

2026-11-11 用户提供23张鲨鱼牌照片，路径：`/opt/data/cache/documents/native-inputs/d6f906103ad1b62a794d36e0d1e48b957df6162c3885d87f816c6cd2b3847c2c/img_ba49e51e9566.jpeg`（缓存路径不保证长期保留）。本批已打开照片、对照已核实规格逐张录入；底排S4-3截断部分采用用户确认补证，不凭数量猜图标。目录完成不等于自然市场或牌效完成。

---

## 6. 已知限制 / 风险

- **章鱼运行时重大占位问题（批次A未修复）**：引擎`CARDS`里的 Fast Learning仍费用0、只学习2；实物「快速学习」费用1，学习2后可选将获得的1张牌放到抽牌堆顶。Sharp Senses仍费用1，缺少非进食牌可选入手效果；实物「敏锐感官」费用2。FAQ `kelp13.txt:1137–1140`明确进食牌可以学，但不能通过额外效果入手。新目录记录了正确费用/参数，不会改变现有运行时。
- **章鱼运行时牌库仍不是实物构成**：`createGame`仍用11张相同Hide、4张Nimble Dodge、2张Hide、2张Sharp Senses占位，开局手4、抽牌堆8。正确实体构成已确认并录入目录：起始8+隐藏4+学习4+移动4+食物4，开局应手4、抽牌堆4。用户照片缓存：`/opt/data/cache/documents/native-inputs/7f352b4c8d05517e4c97d56ada40c17318a649ca66ad91ea28191fd3ffcbae78/img_0640e75af15f.jpeg`。无需再问数量/归堆；O2-5/O3-2仅名称字形待确认。目录测试通过不代表自然开局已修复。
- **混洗运行时限制未修复**：黄色对峙策略仍自动随机放回，没有规则书378–386要求的鲨鱼指定放回位置步骤；目录没有引入混洗执行器。
- **其他待核实边界**：Swift跨空格/多段水流递减、成长归属及堵路处理；多谋异色面值兼容；冒险取骰后牌去向/无骰分支/取得敌视，以及立即效果与补市场的交叠顺序。均见证据契约，未静默填默认值。
- **自然局尚未验证完整整局**：鲨鱼市场为空，无法购买牌或通过市场增加骰子；构造状态测试不能证明自然局可达。引擎开局骰袋本来已有 1 颗红色打击骰，因此不能断言自然局完全没有红骰或绝对无法对峙。
- 浏览器回归只覆盖 seed 1 / 17 的单轮（第 1→3 回合）与两条搜索分支；对峙、陷阱、ENERGY 购买仍未在自然局中到达，
  因此「自然局能打完一整局」依然不成立。回归脚本也不做性能、内存和多人权限验证。
- 海螺必须“开始搜索”才能看候选（实现约束），开始后不可取消；规则书未明确“不可取消”，属实现选择。
- ENERGY 换牌限制（每阶段 1 次、换后必须购买、必须有公开可买的牌保障）部分超出规则书明文，属保守解释，已在测试中标明。
- 视角过滤是本地原型，**不是多人安全边界**；完整状态与 `history` 含私密信息，不能直接发给对手。
- 键盘焦点测试基于模拟 DOM；真实浏览器只覆盖了部分路径，辅助技术未验。
- `preview/move-preview.js` 是独立移动演示页，主游戏走 `game.js`，两者都要改时别只改一个。

---

## 7. 下一步计划（建议顺序）

1. **（照片已提供，逐项核实）** 接入 Hostile / 两种 Ruthless / 鲨鱼市场数据；Swift 剩余边界仍待确认 → 让自然局能买牌并继续验证对峙；
   生存策略与反制裁定已接入（见 §2 第 2、4 条）。
2. ~~**（不依赖资料）** 自然局端到端浏览器回归~~ ✅ 已完成：`scripts/e2e-natural.mjs`（seed 1 / 17 双分支，
   17 步 49 项 / 16 步 43 项）。后续如需扩展，优先加：多轮连续（3→6 回合）、陷阱/饥饿分支的新 seed。
3. **（不依赖资料）** 继续按规则书排查未覆盖分支（陷阱各效果组合、多骰揭示顺序、饥饿/四食物终局优先级）。
4. **（可选）** 断线与恢复：存档导入、状态迁移策略；多人身份与权限（需服务端）。
5. 每轮改完：`npm test` + `python -B test_render_safety.py` +（改到预览/交互时）`npm run e2e`，
   再让独立只读子代理复核，最后才向用户汇报。

---

## 8. 接手须知（工程约定）

- 先读 `README.md` 与 `docs/rules-d1.md`（若存在），再读 `engine/kelp-engine.js` 顶部的版本与注释。
- 改规则前先在 `/opt/data/reference/kelp13.txt` 找到原文行号；找不到就**标为待确认，不猜**。
- 规则/交互/UI 三层不混：UI 不得复制规则判断，交互层不得决定规则。
- 新增状态字段或语义变化 → 升 `VERSION`，旧档显式拒绝。
- 测试驱动：先写失败用例，再实现；构造状态测试要标明“构造”，不能当作自然可达证明。
- 提交前必须获得用户逐次同意；默认只本地保存。

---

## 9. 关键文件速查

| 文件 | 作用 |
|---|---|
| `engine/kelp-engine.js` | 规则引擎（约 3150 行，`VERSION` 在第 18 行） |
| `engine/*.test.js` | 规则/边界测试（energy、learning、dice-conservation、staged-actions、confrontation-rps、confrontation-strategy-effects…） |
| `preview/confrontation-strategy.test.js` | 策略阶段的版图目标与两步混洗交互 |
| `interaction/interaction.js` | 选择/确认/取消与命令组装 |
| `preview/game.js` / `game.html` | 可玩预览与构造场景 |
| `preview/move-preview.js` | 独立移动演示页 |
| `scripts/e2e-natural.mjs` | 自然局端到端浏览器回归（真实 Chrome + CDP，零依赖） |
| `engine/natural-seed-draw.test.js` | 钉住 seed 1 / 17 的首次抽骰结果，保护回归脚本假设 |
| `geometry/day-v15-*.js` | 版图、端口、朝向转移 |
| `README.md` | 面向使用者的运行与限制说明 |

---

## 10. 批次 A 完成记录（到此停止）

本批仅改以下六个文件；未改引擎/已有测试/interaction/preview/geometry/package.json/README/脚本/AGENTS/sites/发布配置/local基线，状态版本不变。

| 路径 | 本批交付 |
|---|---|
| `engine/card-catalog.js` | 47张独立实体、印刷费用类型/骰子/时点、结构化参数、原文、字段来源与未知项；深冻结、JSON可序列化；不接引擎 |
| `engine/card-catalog.test.js` | 51项新测试：47张逐牌参数、身份归堆、原文/证据/未知状态、深冻结/JSON、运行时隔离 |
| `CARD-CATALOG-EVIDENCE.md` | 完整47行审计表、来源定位、核实/未知/实现状态及未解决边界 |
| `requirements-checklist.md` | 实现前登记A01–A06可验收契约与具体测试入口 |
| `regressions.md` | 既有占位、空市场、混洗与错误文档标签记录；明确运行时未修复 |
| `HANDOFF.md` | 仅同步本批范围、真实验证、未修复状态及修正同色标签 |

日志均在 `/opt/data/cache/scratch/`，下表文件名均带 `kelp-build-A-` 前缀，保存真实输出。
命令先重定向到日志、捕获退出码，再输出摘要并以原码退出，没有用管道吞失败。

| 日志文件名 | 命令/阶段 | 实测结果/退出码 |
|---|---|---|
| `kelp-build-A-baseline.log` | 改前npm test | 282通过，exit 0 |
| `kelp-build-A-red-identity.log` | 专测：缺目录 | 1失败，ERR_MODULE_NOT_FOUND，exit 1 |
| `kelp-build-A-green-identity.log` | 最小身份目录 | 1通过，exit 0 |
| `kelp-build-A-red-octopus.log` | 专测：章鱼字段缺失 | 24失败、1通过，exit 1 |
| `kelp-build-A-green-octopus.log` | 章鱼24实体参数 | 25通过，exit 0 |
| `kelp-build-A-red-shark.log` | 专测：鲨鱼字段缺失 | 23失败、25通过，exit 1 |
| `kelp-build-A-green-shark.log` | 鲨鱼23实体参数 | 48通过，exit 0 |
| `kelp-build-A-red-evidence.log` | 专测：证据契约缺失、尚未冻结 | 2失败、49通过，exit 1 |
| `kelp-build-A-green-evidence.log` | 原文/来源/状态及冻结 | 51通过，exit 0 |
| `kelp-build-A-red-ruling-source.log` | 专测：Learn2学满缺用户裁定来源 | 1失败、50通过，exit 1 |
| `kelp-build-A-green-final.log` | node --test engine/card-catalog.test.js | 51通过、0失败/跳过，exit 0 |
| `kelp-build-A-full.log` | npm test | 333通过、0失败/跳过，exit 0 |
| `kelp-build-A-python.log` | python3 -B test_render_safety.py | 5通过，exit 0 |

Python测试TMPDIR定向到scratch中的`kelp-build-A-python-*`临时目录；未使用系统/tmp，未改测试源码或项目目录。未运行浏览器e2e、未生成新截图。
**无任何Git写操作，无提交/推送/Tag/部署，无依赖安装或配置变更。仅完成A，不继续B。**

## 11. B1当前交接（本批到此为止，不自动进入B2）

- 用户仅授权B1；不改模型/配置、不调用子代理，不执行任何git写操作、部署或依赖安装。
- 章鱼24张实体已接入：O1-5单独＋其余7洗抽3；手4抽4；隐藏/学习/移动/食物各4分别洗。uid等于physicalId，同名副本不合并；鲨鱼市场/牌库仍空。
- 快速学习1费，按每一精确支付组合提供合法学习候选；提交后学满2；所得默认弃牌，仅本次所得一牌可选置顶或显式跳过；只有方块则自动收尾。新块可换刚支付揭示块，不能换出章鱼/食物；Eat每回合上限1及下一顶回合末公开保持。
- pendingLearning为JSON：来源physicalId、stage、决策角色、paidCost、revealedZoneIds、remaining、gainedCards/gainedBlocks引用、learningStep。上下文不算实体副本；已提交步骤不可取消或重付；待续阻止其他行动。不得直接向鲨鱼暴露手牌、未公开draw身份、置顶候选/选择或私密pending，后续事件不直接公布所选身份。**这不承诺阻止公开信息推断**：FAQ kelp13.txt:1030–1033规定弃牌/废弃公开可查，查看不改弃牌顺序；getView真实公开discard及市场变化正确，置顶后可由公开弃牌差分推断所移实体。禁止为消除合理推断而隐藏/伪造/延迟公开区。
- 运行时支持独立于47张静态verified：O1-5为b1-complete；两张灵活躲避与四食物仅保留已匹配的existing-mechanism，不新增声称完整链验收；其余not-implemented可学、可弃，但不能伪执行。不把隐藏伪装当隐藏1，不实现B2混洗/隐藏后续等。
- graph16及所有旧档明确拒绝，不迁移。初始化40次RNG：骰袋10＋陷阱3＋方块8＋起始6＋四市场各3＋巢穴1。growth-timing-regression只改首例说明/期望，其余未动。
- 旧seed骰序已重新核准：弃两真实实体后首次掷骰，seed1/17为水流3＋水流3；seed4为水流1＋搜索5。保留搜索保障，不让脚本自我降级。
- e2e现在限定B1：`npm run e2e`（seed1置顶），`npm run e2e:seed17`（seed17显式跳过）。实际点击北区支付、逐项学习、取消/角色切换、置顶或跳过、正常抽牌、结束章鱼回合即停止；不再拿空鲨鱼市场当完整成功。默认写已有`/opt/data/cache/scratch`，文件唯一kelp-B1前缀，Chrome临时profile也在scratch；不新建项目输出目录。
- 旧回归迁移理由与继承保障见regressions.md B1。独立复核由用户后续安排；本会话不派子代理，也不把自检称第三方复核。

### B1真实验证记录

全部日志位于`/opt/data/cache/scratch/`，唯一文件名、不覆盖旧证据。命令先保存真实输出、捕获退出码，未通过管道吞失败。

| 日志名 | 实测结果 |
|---|---|
| kelp-B1-red-init-B2HmRG.log | 新实体初始化RED，1失败，exit1 |
| kelp-B1-green-init-b33xe6.log | 实体初始化GREEN，1通过 |
| kelp-B1-init-regressions-NRXj82.log | 初始化后完整回归：308通过/26失败；全部为白名单内夹具/机制待迁移 |
| kelp-B1-red-learning-EEI9VD.log | 学习闭环RED，3失败：缺支付后候选 |
| kelp-B1-red-support-psDB0Y.log | 支持状态RED，1失败 |
| kelp-B1-red-preview-topdeck-PHp2Cx.log | 预览待续/置顶RED，1失败 |
| kelp-B1-green-vertical-3z91iC.log | 初始化/支持/RNG/学习/预览8专项GREEN |
| kelp-B1-red-interaction-role-Ps63gC.log | 交互矛盾角色RED，1失败；修复后由最终完整测试覆盖GREEN |
| kelp-B1-red-browser-2K1SRh.log | 真实Chrome RED，25检查中2失败：DOM实体身份缺失 |
| kelp-B1-green-browser-skip-zDgwpU.log | 文件名前缀不代表结果：实际exit1，北区固定支付前脚本选中章鱼导致方块来源断言失败；未降低断言，改为seed1/17均明确北区贝壳后复跑 |
| kelp-B1-red-food-adaptation-9tqJbr.log | 实物食物非数字费用适配RED，1失败；最终完整回归GREEN（构造，非完整链） |
| kelp-B1-green-final-full-m2Lwi0.log | 最终npm test：342通过、0失败/跳过，exit0；保留333基线保障并新增9项 |
| kelp-B1-green-final-python-hCJ0Rn.log | 最终python3 -B test_render_safety.py：5通过，exit0；TMPDIR在scratch |
| kelp-B1-green-final-browser-choose-mrbN3S.log | Chrome seed1置顶：8步25检查、0失败，exit0；octopus-O3-1学习→置顶→正常抽到同一physicalId |
| kelp-B1-green-final-browser-skip-rDGZPV.log | Chrome seed17跳过：8步24检查、0失败，exit0 |

最终浏览器产物（均直接放scratch，不建项目目录）：
- `kelp-B1-2026-11-12T04-26-30-081Z-200915-seed1-choose-{summary.json,run.jsonl,step-01.jpg…step-08.jpg}`
- `kelp-B1-2026-11-12T04-26-30-050Z-200917-seed17-skip-{summary.json,run.jsonl,step-01.jpg…step-08.jpg}`

实际改动22文件（相对src/kelp）：`engine/{kelp-engine.js,card-catalog.js,card-catalog.test.js,kelp-engine.test.js,learning-mandatory.test.js,learning-staged.test.js,learning-sequence.test.js,octopus-role.test.js,octopus-rule-regressions.test.js,natural-seed-draw.test.js,growth-timing-regression.test.js}`、`interaction/{interaction.js,interaction.test.js}`、`preview/{game.js,octopus-window-learn.test.js}`、`scripts/e2e-natural.mjs`、`package.json`、`requirements-checklist.md`、`regressions.md`、`HANDOFF.md`、`CARD-CATALOG-EVIDENCE.md`、`README.md`。
条件白名单：card-catalog.js只改顶部过时隔离说明；package.json只改两个B1 e2e入口参数。growth文件只改首例计数说明/精确期望。未改geometry、生成器、底图、AGENTS、平台脚本、工作流、sites、依赖或部署配置；无任何git写操作。

同代理单独只读自检核对了实体区/所得引用、JSON断点、阶段阻断、实际费用、公开事件和角色过滤，并发现后补RED修复了非数字食物费用适配。它不是独立第三方审查；**停止等待用户安排独立复核，不继续B2。** 当前无待扩展白名单。已知未完成范围：其余未实现章鱼牌效、双角色混洗、四食物完整自然链、鲨鱼23实体市场与完整自然整局，均不属B1交付。

## 12. B1独立review反馈收尾（用户已转交发现，仅处理本节范围）

- P2：`learning-sequence.test.js`第二张Eat缺交换位用例漏`learningStep`，旧断言只保证拒绝，掩盖测试退化。先锁定“交换目标必须是一个有方块且已揭示的区域”跑出真实RED（实际陈旧步骤），再补当前token得GREEN。审查同文件发现“库存不足”也被批量规则提前拦截；先强化原因RED，再修为单项及排除替代来源，分别断言空堆/无法学满。独立保留库存0/1/充足的批量预选拒绝测试；Eat回合上限也锁定当前token和具体原因。未删弱旧保障。
- P1：按FAQ1030–1033澄清B105：公开discard及市场变化允许历史差分推断；不得直接暴露秘密draw数组、手牌、候选/选择、pending及直接选择事件。新增跨时点choose/skip规则边界测试，公开弃牌每一步等于真实区且保持顺序，变化允许推断，查看不改RNG/历史。既有引擎行为正确，因此只加测试/修文档，不制造错误RED，不隐藏或伪造弃牌。
- requirements顶端/A段明确为历史，当前B1契约以B1段为准；README/regressions同步规则边界。
- 本轮仅写`engine/learning-sequence.test.js`、`engine/rejection-privacy.test.js`、`requirements-checklist.md`、`regressions.md`、`HANDOFF.md`、`README.md`。未改引擎/交互/预览行为，无B2、git写操作、模型/API切换或子代理。
- 本轮起始指纹：`/opt/data/cache/scratch/kelp-B1-review-before-wkmrkotq.json`；唯一review前缀真实日志，不覆盖前轮证据。下表均为本轮重新实际运行，不沿用§11结果。

| 本轮日志（均在/opt/data/cache/scratch/） | 真实结果 |
|---|---|
| kelp-B1-review-RED-sequence-2KMThk.log | 加强具体原因后2失败/2通过，exit1：缺交换位实际被陈旧步骤拦截；库存实际被批量逐项限制拦截 |
| kelp-B1-review-GREEN-sequence-RF0I4E.log | 修夹具入口及当前learningStep后5通过，exit0；保留且新增独立批量预选保障 |
| kelp-B1-review-GREEN-public-boundary-XJ5eJS.log | sequence＋privacy8通过，exit0；P1既有正确行为的边界测试首次即GREEN，无引擎行为修改 |
| kelp-B1-review-GREEN-full-npm-0ZvhEm.log | 完整npm test：344通过、0失败/跳过，exit0（前轮342＋新增2） |
| kelp-B1-review-GREEN-python-QWrWBC.log | python3 -B test_render_safety.py：5通过，exit0；临时目录在scratch |
| kelp-B1-review-Chrome-choose-ZWMydP.log | 真实Chrome seed1 choose：8步25检查、0失败，exit0 |
| kelp-B1-review-Chrome-skip-5TwreJ.log | 真实Chrome seed17 skip：8步24检查、0失败，exit0 |

本轮浏览器摘要/DOM日志/截图仍由既有脚本生成唯一B1前缀，直接放scratch：
- `kelp-B1-2026-11-12T05-12-28-281Z-205130-seed1-choose-{summary.json,run.jsonl,step-01.jpg…step-08.jpg}`
- `kelp-B1-2026-11-12T05-12-28-408Z-205143-seed17-skip-{summary.json,run.jsonl,step-01.jpg…step-08.jpg}`

review反馈处理及本轮真实验证完成，停止等待用户复核；不进入B2。未遇provider限制，未换模型/配置/API，未执行git写操作。无待扩展白名单；既有非B1未完成范围不变。

## 13. B2当前交接（起始隐藏／交换／废弃，本批到此为止）

- 用户已授权B2（不是B3）。基线提交：`d88789082f59d926d8f98e854b895fbb475da500`（`feat/kelp-integration`，已推送）。本批改动**尚未提交**。
- 状态版本：`kelp-day-v15-graph-18-starter-effects`；graph17及更旧档明确拒绝，不迁移历史。
- 已实现并验收的五实体：
  - **O1-2 隐藏伪装（0费）**：恰好隐藏两个不同已揭示实体；不足两块时该牌不出现在合法行动中；重复/隐藏/陈旧目标拒绝且无副作用。
  - **O1-3 / O1-4 灵活躲避（1费）**：两张独立实体，各自支付与使用，正交交换保持各自可见状态，不能重复提交同一实体。
  - **O1-6 全新战术（1费）**：强制 Learn1 完成后进入 `trash-choice`，可废弃手牌或弃牌堆一牌（含本次所得），排除来源牌自身、抽牌堆、市场与已废弃区；可显式跳过；费用与行动只结算一次。
  - **O1-7 融入环境（0费）**：藏 1 后进入 `swap-hidden-block`，只允许把**本次刚隐藏的方块**与正交邻块交换，或显式跳过；隐藏已提交不可撤销、不重复扣费。
- 新的统一后续上下文 `pendingCardEffect`：JSON 含来源 `physicalId`、`stage`、`decisionRole`、`paidCost`、`revealedZoneIds`、`hiddenBlockId/hiddenZoneId`、`gainedCards/gainedBlocks`、`returnPhase`、`effectStep`。存在该上下文时只接受 `RESOLVE_CARD_EFFECT`，其他命令一律拒绝（含抽牌、结束回合、打其他牌）。
- 公开信息：`getView` 新增双方可见的真实 `trash` 牌面（此前只有 `trashCount`）；`discard`/`trash` 与市场变化保持真实公开，允许跨时点推断；秘密 `pendingCardEffect`、候选、手牌与未公开抽牌堆只给章鱼。
- 支持状态：`runtimeSupport` 现在返回 `b1-complete`（O1-5）、`b2-complete`（O1-2/3/4/6/7）、`existing-mechanism`（其余迁移中机制）、`not-implemented`。界面按状态标注，不再把未实现牌显示为可执行。
- **本批不等于起始8张完成**：O1-1/O1-8（瞒天过海，两块混洗）与黄色生存策略的双角色放置仍属B3；累计六个起始实体可验收。

### B2真实验证记录

全部日志在 `/opt/data/cache/scratch/`，唯一 `kelp-B2-` 前缀，未覆盖旧证据；命令先落盘再取退出码。

| 日志名 | 实测结果 |
|---|---|
| kelp-B2-parent-full-084738.log | 完整 `npm test`：355通过、0失败/跳过，exit0 |
| （同上命令内）`python3 -B test_render_safety.py` | 5通过，exit0 |
| （同上命令内）`git diff --check` | 无输出，exit0 |
| kelp-B2-parent-chrome-hide-two.log | Chrome seed2 隐藏伪装：5步13检查、0失败，exit0 |
| kelp-B2-parent-chrome-tactics-trash.log、-2.log | 首跑因脚本精确匹配按钮文案失败（exit1，未放宽断言）；改前缀匹配后 5步12检查、0失败，exit0 |
| kelp-B2-parent-chrome-tactics-skip.log、-2.log | 同上，最终 5步12检查、0失败，exit0 |
| kelp-B2-parent-chrome-blend-swap.log | Chrome seed1 融入环境交换＋两张灵活躲避：5步12检查、0失败，exit0 |
| kelp-B2-parent-chrome-blend-skip.log | Chrome seed1 融入环境跳过＋两张灵活躲避：5步12检查、0失败，exit0 |
| kelp-B2-parent-b1-choose.log | B1 seed1 置顶回归：8步25检查、0失败，exit0 |
| kelp-B2-parent-b1-skip.log | B1 seed17 跳过回归：8步24检查、0失败，exit0 |

- 改动范围（相对 `src/kelp`，与 `/opt/data/cache/scratch/kelp-B2-build-before-d887890.json` 指纹比对）：12 文件、无新增源码文件、均在授权白名单内：`engine/{kelp-engine.js,card-catalog.test.js,kelp-engine.test.js,octopus-role.test.js,octopus-rule-regressions.test.js,rejection-privacy.test.js}`、`interaction/{interaction.js,interaction.test.js}`、`preview/{game.js,octopus-window-learn.test.js}`、`scripts/e2e-natural.mjs`、`requirements-checklist.md`、`regressions.md`、`HANDOFF.md`、`README.md`、`CARD-CATALOG-EVIDENCE.md`（后四者为本节文档同步）。
- 未改：`card-catalog.js` 牌面、`geometry/`、生成器、底图、`game.html`、`package.json`、AGENTS、平台脚本、发布配置、依赖。初始化 RNG 与首抽 seed 未变。
- Chrome 入口：`node scripts/e2e-natural.mjs --b2-case hide-two|tactics-trash|tactics-skip|blend-swap|blend-skip`（seed 2/3/3/1/1）；B1 仍为 `--seed 1 --topdeck choose`、`--seed 17 --topdeck skip`。
- 执行过程：本批先由 OpenCode Build 实现，中途因 **ChatGPT 订阅用量限制**中断两次（第二次在文档同步阶段失败）。代码与测试在其第一次中断前已完成；父代理随后实跑全部测试与五条 Chrome 路径，并只修了一处脚本匹配方式。**独立复核尚未进行**，因此本节不宣称第三方验收，也不宣称起始8张或整局完成。
- 下一步（需另行授权）：B3 两块混洗（O1-1/O1-8）＋黄色生存策略迁移为“章鱼盲抽→鲨鱼逐块指定空位”；完成后才可宣称起始8张完整可用。

## 14. B3当前交接（本地验证完成，停止等待联合独立复核）

- 起点 `feat/kelp-integration` 的 `5df1a863902056a1966d0bfebd5778ed84c99c5e`，B2已提交并推送；§13“本批尚未提交”为历史误差，B2独立review尚未进行。B3改动未提交、未推送；未执行git写操作、部署、依赖安装、模型切换或子代理。
- graph19拒绝graph18及更旧存档，不迁移。O1-1/O1-8各2费：按费用后状态选两个不同隐藏块；两个实体入袋随机一次、章鱼盲抽、鲨鱼选择本次空位，重复两次，全程隐藏放回并恢复章鱼行动。起始8个独立实体已有本地验证；不是24张或整局完成。
- `pendingShuffle` 记录来源、返回阶段、费用/支付区域、决策角色、步骤token、私有袋/已抽引用和本次空位。引擎唯一结算，`state.rng`只在入袋时洗一次；提交后不可取消、重付或插入其他操作。鲨鱼视图仅公开阶段、数量、空位；不提供袋序、抽中身份或隐藏映射；弃牌/废弃仍真实公开。本地角色过滤不是多人认证。
- 黄色策略可整体跳过；执行后先隐藏章鱼，再可跳过混洗或选另一隐藏块。入袋后完成同一双角色流程才收尾；原打击骰、待揭示骰及待成长保留，第七饥饿骰立即终局；同色/异色裁定不变。
- 实测起点JS 355/355：`kelp-B3-baseline-js-29LtqY.log`；Python 5/5：`kelp-B3-baseline-python-dIdRn2.log`。起始牌RED真实拒绝未实现：`kelp-B3-red-starter-GPktWw.log`；GREEN：`kelp-B3-green-starter-7U3f4O.log`；阶段、隐私、对峙与交互专项：`kelp-B3-targeted-extra-3SQULK.log`。中间完整回归 `kelp-B3-full-mid-xtbG6t.log` 为357通过；非最终计数。
- 固定自然搜索：`kelp-B3-discovery-ojl275.log` 找到O1-1 seed4、O1-8 seed1；`kelp-B3-yellow-discovery-VScQUP.log` 搜到seed16自然打击、异色逃脱。日志尾部搜索上限写300，实际命中后于seed16停止。Chrome均实际鼠标，不注入状态或命令。
- 本轮最终JS/Python及全部Chrome日志均在 `/opt/data/cache/scratch/`：`kelp-B3-final-js-NPGpu7.log`（360通过，0失败）、`kelp-B3-final-python-0YFwfL.log`（5通过）。Chrome日志与同前缀摘要/截图：
  - B1 `kelp-B3-final-browser-b1-choose-YS3QdZ.log` 25检查，`kelp-B3-final-browser-b1-skip-w7MGVs.log` 24检查；均0失败。
  - B2 `kelp-B3-final-browser-hide-two-2GCSLK.log` 13检查；`kelp-B3-final-browser-tactics-trash-2B1MnO.log`、`kelp-B3-final-browser-tactics-skip-devEfk.log`、`kelp-B3-final-browser-blend-swap-x2W6WW.log`、`kelp-B3-final-browser-blend-skip-C28jxl.log` 各12检查，均0失败。
  - B3 `kelp-B3-final-browser-starter-1-7dErnP.log` 和 `kelp-B3-final-browser-starter-8-Yewia2.log` 各12检查；`kelp-B3-final-browser-yellow-iF1RqZ.log` 8检查；均0失败。脚本生成的每步DOM与截图路径记录在各日志的summary/timeline对应的唯一 `kelp-B3-*` 文件中。
- 未做B4四食物完整链、其他章鱼牌效、鲨鱼市场或自然整局；禁止将本地自验说成独立复核。完成后停止，由Hermes安排B2+B3联合只读审查。
- 以 `/opt/data/cache/scratch/kelp-B3-before-1794587126806462006.json` 对照：15个修改文件均在授权白名单，无基线文件缺失；记录 `kelp-B3-fingerprint-Vi9eFQ.log`。最终 `git diff --check` 通过；范围不含geometry、生成器、底图、AGENTS、平台或sites。

## 15. B2+B3联合独立review P2测试修正（待复核确认）

- 独立报告 `/opt/data/cache/scratch/kelp-independent-B23-review.md`：未发现必修运行时缺陷；P2指出两条黄色混洗测试错误使用 `state.shark.pendingGrowth`，实际内部队列为根级 `state.pendingGrowth`，视图才映射至 `shark.pendingGrowth`。原测试无法检出真实成长队列丢失，B305此前保障有缺口。
- 本轮只改测试及本节、需求表、回归表：`engine/confrontation-strategy-effects.test.js` 两用例从真实骰袋移出11骰中的对应实体，并逐提交断点检查根级队列、打击骰、其他待揭示骰及全局11骰身份唯一守恒；包括普通恢复和第七饥饿终局。未修改引擎、交互、页面或脚本行为。
- RED：`/opt/data/cache/scratch/kelp-B23-review-red-XNmnXe.log`，本次真实测试文件逐字复制、仅将引擎import重定向至scratch mutant（副本 `/opt/data/cache/scratch/kelp-B23-review-mutant-test-I7dpK4.mjs`，已验证替回import与项目测试完全一致）；mutant仅在完成混洗时清空根级待成长队列，2失败/0通过，exit1，失败均为缺失真实骰。项目引擎未注入缺陷。
- GREEN：`/opt/data/cache/scratch/kelp-B23-review-green-1x9hOq.log`，真实引擎2通过/0失败。完整 `npm test`：`/opt/data/cache/scratch/kelp-B23-review-full-lzmmMG.log`，360通过/0失败；`python3 -B test_render_safety.py`：`/opt/data/cache/scratch/kelp-B23-review-python-lTDAhY.log`，5通过。行为未改，本轮未重跑浏览器。
- 修正交回时为待复核状态；以下为父代理收到独立复核结果后的最终结论。

## 16. B2+B3联合审查闭环（当前最终状态）

- 联合独立审查未复现必修运行时或泄密缺陷；唯一P2为黄色测试错误字段，已由OpenCode修正，父代理复验和另一只读代理定点复核均通过。此前§13–15中的待审查状态为历史。
- 独立定点复核实际执行两条真实测试：2通过、exit0；程序化核对scratch测试与项目测试仅引擎import不同，mutant引擎仅额外清空真实pendingGrowth（其余为依赖路径重定向）；重跑mutant为2失败、exit1，明确缺少真实成长骰die-4，证明回归能检出丢骰。
- 最终完整回归360项JavaScript及5项Python通过；B1两条、B2五条、B3三条自然Chrome路径均有通过证据，父代理另实跑B3三条，独立主审另实跑B3三条及B2废弃路径，并对鲨鱼放置时完整DOM属性检查身份泄露。测试修正未改运行时，不重复浏览器矩阵。
- 起始8实体及黄色双角色混洗本阶段验收通过。仍不代表其余16张章鱼牌、四食物完整自然链、鲨鱼市场、多人认证或完整自然整局完成。
- 工作仍在feat/kelp-integration，本轮B3未提交或推送；停在本阶段，等待用户决定提交或下一阶段。

## 17. B4食物链本地验证（待Hermes复验和独立review）

- 起点仍为HEAD `5df1a863902056a1966d0bfebd5778ed84c99c5e`，B3工作树未提交但B2+B3独立审查闭环见§16；B4增量以 `/opt/data/cache/scratch/kelp-B4-before-1794589051350.json` 为基准，不把B3已存在改动记为B4。未提交、推送、部署、安装或调用子代理。
- 四食物O3-5/6/7/8真实市场学习、配套食物入场、快速学习置顶后正常抽到、相邻进食、牌进公开废弃和激活已有各自自然Chrome路径；龙虾另自然保存到下个章鱼回合。鲍鱼0/1/2/3及海螺抽/弃/两者由测试覆盖；蟹上限5、超额不弃及龙虾隐藏所有揭示块有专项测试。`runtimeSupport` 仅四实体标 `b4-complete`；非完整24牌或整局。
- 真实缺口：鲍鱼可选分步原没有步骤token；重复旧继续命令可作用新堆顶。新增测试先RED `/opt/data/cache/scratch/kelp-B4-red-abalone-step-8qI9Il.log`，引擎为鲍鱼待续赋予并校验 `learningStep` 后GREEN `/opt/data/cache/scratch/kelp-B4-green-abalone-step-kiTx5i.log`。状态语义升 `kelp-day-v15-graph-20-food-learning`，拒绝graph19及更旧档，不迁移。
- 公开信息澄清：最初误将从公开弃牌取回牌名的既有事件视为泄密，错误RED `/opt/data/cache/scratch/kelp-B4-red-snail-discard-S6M56l.log`。Hermes核对既有规则后澄清：保留公开弃牌召回真实牌名/机制ID；只保密未公开抽堆、私密候选/手牌等，正确边界测试GREEN `/opt/data/cache/scratch/kelp-B4-public-boundary-OJZBTW.log`。未修改白名单外 `engine/kelp-engine.test.js`。
- 真实起点基线JS 360、Python 5：`kelp-B4-baseline-js-WBPwf6.log`、`kelp-B4-baseline-python-LNtaoD.log`。最终JS 370通过、Python 5通过：`kelp-B4-final-js-HXjThj.log`、`kelp-B4-final-python-xa80OB.log`。B4十项专项含实体、断点、角色、真实块/牌/11骰守恒、三来源与终局：`kelp-B4-food-edge-6uA38D.log`。
- 自然四实体引擎seed搜索与轨迹 `kelp-B4-discovery-DTSr6b.log`；另做有界引擎策略搜索 `kelp-B4-four-food-search-xO9MOd.log`，seed3第152步达到自然第四食物胜利（纯引擎，非Chrome）。真实Chrome第四食物终局**未运行/未验收**；构造终局测试不能代替此缺口。
- Chrome日志均位于 `/opt/data/cache/scratch/` 且0失败：B1 `kelp-B4-final-browser-b1-choose-n9hKIM.log` 25检查、`kelp-B4-final-browser-b1-skip-muP7Aj.log` 24；B2 `kelp-B4-final-browser-hide-two-DmGkcY.log` 13、`tactics-trash-FaPVYd`、`tactics-skip-ysGgRa`、`blend-swap-kzHQTg`、`blend-skip-nUwZT7` 各12（后四文件完整前缀为`kelp-B4-final-browser-`、后缀`.log`）；B3 `starter-1-gEgIbi`、`starter-8-UcyBct` 各12、`yellow-s0GOYu` 8（同前缀后缀）。
- B4 Chrome：`kelp-B4-final-browser-lobster-NxavTp.log` 11检查、`kelp-B4-final-browser-snail-NpIkmc.log` 10、`kelp-B4-final-browser-abalone-cEB1J2.log` 9、`kelp-B4-final-browser-crab-yHd5Vr.log` 10，均0失败；对应截图/DOM摘要以唯一 `kelp-B4-*` 前缀在同一scratch目录。
- 未扩B5及以后、鲨鱼市场或完整整局；本地自验不是独立review。交回Hermes安排核验及只读审查，特别关注自然第四食物Chrome终局缺口。
- 对B4起点manifest比对：13个增量文件均在授权白名单内、无基线文件缺失，记录 `/opt/data/cache/scratch/kelp-B4-fingerprint-uWeU6e.log`；B3既存改动未回退。`git diff --check` 通过。

## 18. B4独立审查反馈及第四食物自然Chrome补验（实现记录，最终验收见§19）

- 独立审查发现鲍鱼可选学习剩余2项时，候选生成错误要求凑满2项；只剩一个合法来源时UI无法选，但引擎直接提交可成功。本轮先新增真实RED `kelp-B4-closeout-red-kFfXJb.log`，后让可选待续仅校验当前一项，强制学习仍使用原余量检查；GREEN `kelp-B4-closeout-green-40Xl6U.log`。这是纠正graph20已表达的可选语义，无新状态字段，保留graph20并继续拒绝graph19。仓库测试覆盖候选耗尽、0/1/2/3界面、旧token、JSON、真实牌/块/骰守恒及不扣行动：`kelp-B4-closeout-ui-all-4WO9h8.log`。
- seed3原纯引擎152步自然轨迹已转为真实鼠标操作：`node scripts/e2e-natural.mjs --b4-case four-food`，20聚合步骤69项检查、0失败；第35回合第四食物入轨立即章鱼胜、无后续操作，四食物实体均在真实公开废弃区，终局前后可见身份无重复且四市场/手牌/抽牌/弃牌/废弃数量合计24。日志 `/opt/data/cache/scratch/kelp-B4-four-food-chrome-final-dEGHZC.log`；唯一截图/DOM产物前缀可从日志timeline定位。未注入状态或引擎命令；隐藏抽堆/市场身份未在浏览器端读取，24项是区位数量与公开身份核对，完整物理守恒由引擎测试验证。
- 新版鲍鱼自然Chrome执行2项后提前结束：`kelp-B4-closeout-browser-abalone-0JNeFN.log`，4步9检查0失败。B1 choose/skip、B2 tactics-trash、B3 starter-1/yellow及其余三食物自然Chrome均重跑通过，日志前缀 `/opt/data/cache/scratch/kelp-B4-closeout-browser-`。此前全部14条路径记录见§17。
- 最终 `npm test` 373通过、0失败：`/opt/data/cache/scratch/kelp-B4-closeout-final-js-DbX5jL.log`；Python 5通过：`/opt/data/cache/scratch/kelp-B4-closeout-final-python-WHbdRm.log`。不自动进入B5；未提交/推送，待Hermes复验并安排本次修正的聚焦独立复核，不宣称复核已通过。
- 指纹对照：相对本次收尾起点9个文件、相对B4起点14个文件发生变化，均在原B4授权白名单内、无基线文件缺失；日志 `/opt/data/cache/scratch/kelp-B4-closeout-fingerprint-rxQaG8.log`。
## 19. B4最终验收（当前状态）

- 主审及收尾聚焦独立复核已闭环，无剩余必修。鲍鱼可选候选修正不放宽强制学习；0–3项、JSON、旧token及真实实体守恒通过。独立复核43项相关测试通过，日志 `/opt/data/cache/scratch/b4-focus-review-tests.log`，探针 `/opt/data/cache/scratch/b4-focus-review-probe.mjs`；四种scratch故障注入分别检出旧过滤、缺token、丢牌与重复废弃，不修改生产引擎。
- 父代理已复跑18项相关专项，并独立实跑seed3长程Chrome：20聚合步骤69检查0失败，第35回合自然第四食物即时胜。日志 `/opt/data/cache/scratch/kelp-B4-parent-closeout-tests-5He5cg.log`、`/opt/data/cache/scratch/kelp-B4-parent-four-food-p5jSMB.log`。独立审查另实跑同一路径同样通过，日志 `/opt/data/cache/scratch/b4-focus-review-chrome.log`；未注入状态或隐藏命令，终局四张Eat实体各一次进入公开废弃，无后续激活。
- 最终完整回归373项JavaScript、5项Python通过，详见§18原始日志。graph20及旧档拒绝策略保持不变。本次B4四食物完整链与自然第四食物终局验收通过，不代表全部24张章鱼牌、鲨鱼市场或所有整局分支完成。
- B3与B4改动仍未提交/推送；不自动进入B5，等待用户下一步授权。

## 20. B5子集：O2-2光线把戏与O2-4眼皮底下（本地实现与自验，独立复核未进行）

- 起点 `feat/kelp-integration` HEAD `437d1f9e63be45b151c409f3e7b2a5a0749ca5a2`，B3/B4已提交推送。本批仅两张牌，未实现O2-1、B6及以后、鲨鱼市场。状态版本 `kelp-day-v15-graph-21-hide-followups`，graph20及旧档明确拒绝、不迁移。改动未提交/推送；未执行git写、部署、依赖安装或子代理。
- O2-2（0费）：隐藏1或2个不同已揭示块后进入 `trash-choice`，可废弃手牌或弃牌一真实实体（排除本牌）或显式跳过；复用B2公开废弃契约。O2-4（0费）：隐藏1或2块后进入 `draw-choice`，可恰抽1张或显式跳过；空抽堆先把弃牌洗回、抽1张，不补到手牌上限、不复制实体；来源皆空时不提供抽牌命令并精确拒绝。
- `pendingCardEffect` 记录来源实体、stage、hiddenZoneIds/hiddenBlockIds、effectStep与返回阶段；已提交隐藏不可撤销或重复付款；错误角色、来源、陈旧步骤、错误目标及重复提交均无副作用。只给章鱼私密候选/上下文；鲨鱼视图无draw/手牌/pending，公开discard/trash真实。
- RED：起始两张真实被拒绝（`kelp-B5-red-engine-Upb8ZV.log`）；GREEN：`kelp-B5-green-engine-P48lTB.log`；后续专项 `kelp-B5-staged-test-sBfB3g.log`、`kelp-B5-vertical-MWL10a.log`。自然搜索 `kelp-B5-discovery-k4DGf8.log`（O2-4 seed1、O2-2 seed2藏一块）与两块路径 `kelp-B5-discovery-two-MYaTae.log`（seed2经灵活躲避交换）。
- 最终完整JS 376通过/0失败：`kelp-B5-final-js-E0BsRa.log`；Python 5通过：`kelp-B5-final-python-1kIdsL.log`；`git diff --check` 通过。19条真实鼠标Chrome路径全部0失败（日志前缀 `/opt/data/cache/scratch/kelp-B5-final2-browser-`）：
  - B5：trash 10检查、trash-skip 9、draw 10、draw-skip 9，均5步。
  - B1 choose 8步25、skip 8步24；B2 hide-two 13、tactics-trash/tactics-skip/blend-swap/blend-skip各12；B3 starter-1 12、starter-8 12、yellow 8；B4 lobster 11、snail 10、abalone 9、crab 10、four-food 20步69（第四食物自然即时胜）。
- 支持标签：两牌为 `b5-implemented`（本地实现，待独立复核），不并入 `b4-complete`，不宣称B5全部或整局完成。O2-1隐入海藻“零目标能否只自废弃”仍待用户裁定，整张保持 `not-implemented`。
- 范围：相对 `/opt/data/cache/scratch/kelp-B5-before-1794628250679747854.json` 共13个增量文件（8个代码/测试/脚本＋5个文档），均在授权白名单内、无基线缺失；最终记录 `kelp-B5-fingerprint-final-ryqLYQ.log`。独立review由Hermes安排，本次自验不是第三方通过。

### B5独立审查反馈修正（不宣称复核通过）

- 审查指出 `card-catalog.test.js` 的B5支持分支是死代码：原循环只遍历 seed17 起始手牌，实为 O1-5/O1-8/O1-2/O1-7，不含 O2-2/O2-4，故 `b5-implemented` 从未被断言。已改为显式断言起始手牌不含 B5 实体，从真实市场取出 O2-2/O2-4 后断言 `b5-implemented` 且存在合法打牌命令；O2-1 同样取出后断言 `not-implemented`、无合法命令、提交被精确拒绝且状态不变。未改变初始化或把 B5 牌塞进起始手牌。
- 补充断言：O2-2/O2-4 的 skip 与后续实际完成后，被隐藏块仍为 hidden。O2-2 “不能废弃本牌自身”改为克隆 pending 并把来源实体放回手牌后断言拒绝，不再依赖来源已在 played 的空过路径。`trash-choice` 对多余字段的拒绝属 B2 共用逻辑，记录但不改。
- README 当前版本由错误的 graph20 更正为 `graph21-hide-followups`、拒绝 graph20 及更旧；历史段落保留。运行时与交互行为未改。
- 修正后实际运行完整JS/Python及B5四条Chrome（trash/trash-skip/draw/draw-skip）：日志 `kelp-B5-fix-final-js-*.log`、`kelp-B5-fix-final-python-*.log`、`kelp-B5-fix-browser-*.log`，均为0失败。此修正仍待Hermes复验，不宣称独立复核通过。

### B5子集最终验收（当前状态）

- 主审未发现引擎阻塞；提交前两项必修（`b5-implemented`死分支、README graph20）已修正，并经另一个只读代理定点复核确认闭环：实跑 `card-catalog.test.js` 53通过、B5相关43通过、完整376 JS＋5 Python通过。
- 复核用scratch变异测试证明新断言非空：把 `b5-implemented` 改坏、把O2-1加入已实现、改动拒绝文案、删除“不能废弃自身”排除条件、及在收尾前回显隐藏状态，均能使对应断言失败；项目文件未注入缺陷。
- O2-2 光线把戏、O2-4 眼皮底下 可视为**本阶段验收通过**（`b5-implemented`）。父代理另实跑89项相关测试通过，并独立重跑四条B5 Chrome（trash 10/trash-skip 9/draw 10/draw-skip 9，0失败）。
- **O2-1 隐入海藻仍未验收**：缺少“海藻区无已揭示块时能否只废弃本牌”的用户裁定，整张保持 `not-implemented`。B5 因此**未全部完成**，不宣称章节完成。
- 已知非阻断项：O2-1 断言中 `deepEqual(rejected.state, before)` 因 `reject()` 返回入参克隆而结构恒真，起作用的是支持标签、无合法命令与精确拒绝原因三项；如需更强“无副作用”断言，应作为引擎整体契约另批处理。
- 改动仍未提交/推送（13文件）；下一步取决于O2-1裁定与用户授权，方进入B6。

## 21. B5第三张O2-1隐入海藻（用户裁定后实现，复核闭环见下文）

- 用户裁定消息 `1571034571909107824`：海藻区没有已揭示方块时**不允许**打出，也不能只自废弃；至少一个海藻区已揭示块才可打。该结论是用户裁定，不是规则书原文明示。
- 实现：O2-1零费，仅检查四个 `kelp-*` 区域；有至少一个已揭示块时隐藏这些区域内的全部已揭示块（包括位于其中的章鱼、食物、陷阱，不触发鲨鱼陷阱流程），随后把来源实体直接加入公开 `trash` 并发布 `CARD_TRASHED`，不进入 `played`/`discard`，无 `pendingCardEffect` 后续。零目标不提供 `OCTOPUS_PLAY_CARD`，直接提交精确拒绝“海藻区没有已揭示方块，不能打出隐入海藻”，状态/RNG/历史不变；带 `zoneId(s)` 目标被拒绝为“隐入海藻不使用目标选择”。一次行动，正常继续或结束回合。
- 本次未新增状态字段，保持 `kelp-day-v15-graph-21-hide-followups`；graph20及更旧仍拒绝，graph21存档兼容。支持状态 O2-1 改为 `b5-implemented`，并保留 O2-3/O2-5 等 `not-implemented` 防护。
- RED：`kelp-B5-O21-red-volRpw.log`（真实仍报“实现限制”）；GREEN：`kelp-B5-O21-green-engine-sqQo2N.log`；预览专项 `kelp-B5-O21-preview-uSdmpJ.log`；支持矩阵 `kelp-B5-O21-support-4BKfQE.log`。自然发现 `kelp-B5-O21-discovery-Zh21Hv.log`（seed3支付kelp-n→可打）与零目标自然状态（同seed支付center，见浏览路径）。
- 完整JS 378通过/0失败：`kelp-B5-O21-final-js-Mc44B2.log`；Python 5通过：`kelp-B5-O21-final-python-TNQY82.log`；`git diff --check` 通过。关键浏览器均0失败（前缀 `/opt/data/cache/scratch/kelp-B5-O21-final-browser-`）：
  - O2-1：hide-kelp 4步12检查（隐藏海藻区、公开废弃、回合末不重复）；hide-kelp-zero 4步7检查（零目标无出牌按钮，仍可正常行动）。
  - B5既有：trash 10、trash-skip 9、draw 10、draw-skip 9；B1 choose 25/skip 24；B2 tactics-trash 12；B3 starter-1 12/yellow 8；B4 four-food 20步69（自然第四食物即时胜）。
- 范围：相对新起点 `/opt/data/cache/scratch/kelp-B5-O21-before-1794634252480464219.json`，代码/测试/脚本增量5文件＋文档5文件，均在B5白名单内；最终日志 `kelp-B5-O21-fingerprint-final-03Yfj5.log`。交回时B5整体未提交/推送，独立复核状态以下文为准。

### B5全部验收闭环（当前状态）

- O2-1增量独立复核无必修，实跑3项相关专测通过；scratch探针 `/opt/data/cache/scratch/kelp-O21-readonly-probe.mjs` 验证64个矩阵场景及10个负测，包含四海藻区揭示组合、剩余行动1/2、角色、章鱼/食物/陷阱目标、非海藻区不变、JSON与重复拒绝、自废弃唯一和回合末不重复。每阶段核对18块/24牌/11骰完整身份唯一性及秘密/公开视图边界。
- 父代理实跑91项相关测试及O2-1两条Chrome，均通过：`kelp-B5-O21-parent-tests-B0juUi.log`、`kelp-B5-O21-parent-hide-kelp-b5gqba.log`、`kelp-B5-O21-parent-hide-kelp-zero-gJyoYR.log`。完整378项JavaScript及5项Python与关键旧回归通过，原始证据见本节实现记录。
- 三张B5实体O2-1/O2-2/O2-4均完成实现、自验、父代理核验和独立复核。B5验收完成；用户零目标禁出的裁定保持，不再列为待决。
- B5尚未提交/推送，不自动进入B6。下一批既有计划为O2-3遁入暗影（隐藏恰好两块后，仅混洗这两块），需要用户继续授权。

## 22. B6 O2-3遁入暗影（独立复核已闭环，最终结论见下文）

- 用户批准复用审计A方案；起点HEAD `1b113a7e730e208abe080d18289a0c5f335d7175`，B5已提交。仅实现 O2-3，不扩B7-B11、鲨鱼或食物；未执行git写、部署、依赖安装或子代理。
- 数据驱动衔接：`octopusPlayCard` 通用 hide 完成后，若目录牌效为 `after.type==='shuffle' && target==='those-two-blocks'`，把本次恰好两个 `target.zoneIds` 交给既有 `beginShuffle`（`engine/kelp-engine.js:1341-1358,2569`）。不按 `physicalId` 增牌效特判、不复制混洗、不抽象DSL、不改已验证分支。
- 仅 `runtimeSupport` 显式把 `octopus-O2-3` 解锁为 `b6-implemented`（`engine/kelp-engine.js:503-510`）；O2-5等仍 `not-implemented`。preview 增加对应文案“B6本地实现，待独立复核”（用户批准的唯一 `preview/game.js` 追加）。
- 状态保持 `graph21`：未新增字段，`pendingShuffle` 原结构；graph20及更旧拒绝，graph21存档兼容。提交后不可取消/改选/重复扣费，来源牌进played、回合末只进一次discard。
- RED：`kelp-B6-red-RutOwy.log`；GREEN引擎：`kelp-B6-green-engine-gFJT8J.log`；支持矩阵53项：`kelp-B6-support-jl63Hh.log`；preview `kelp-B6-preview-Eqm77N.log`；interaction `kelp-B6-interaction-odbazW.log`；privacy `kelp-B6-privacy-VlF5qn.log`。
- 自然搜索：`kelp-B6-discovery-OBDmrg.log`（seed7，1目标→O1-3揭示第二块→2目标→两次混洗）；零目标有限搜索 `kelp-B6-zero-discovery-ONcqs6.log`（seed4，O1-7藏掉唯一揭示块）。
- 完整JS 383通过/0失败：`kelp-B6-final-js-f4ZpTW.log`；Python 5通过：`kelp-B6-final-python-tpLCCA.log`；`git diff --check` 通过。13条关键Chrome均0失败（前缀 `/opt/data/cache/scratch/kelp-B6-final-browser-`）：
  - B6 shadow 6步13检查、shadow-zero 4步9检查；B5六条trash10/trash-skip9/draw10/draw-skip9/hide-kelp12/hide-kelp-zero7；B3 starter-1 12/yellow 8；B4 four-food 20步69；B1 choose 25/skip 24。
- 范围：相对起点manifest `/opt/data/cache/scratch/kelp-B6-before-1794652579408875609.json`，最终日志 `kelp-B6-fingerprint-79CtIX.log`；13个增量文件（8代码/测试/脚本＋5文档，含用户批准的 `preview/game.js` 一行支持文案），均在B6授权白名单内、无基线缺失。本段为实现交回记录，最终复核结论如下。

### B6最终验收闭环（当前状态）

- 独立只读审查无必修：确认数据驱动衔接复用既有混洗、无新增牌效牌号特判/第二套执行器/状态字段。独立探针覆盖216条路径、1728个状态断点、3674次精确拒绝；JSON与24牌/18块/11骰完整身份守恒、只混洗本次两实体、一次行动、来源回合末仅弃一次均通过。五类scratch故障注入命中业务断言失败，不是导入失败。
- 与起点旧引擎比较36个graph21断点，既有hide/混洗结果一致（仅归一化预期的O2-3支持标签变化）；其余8张未支持实体跨3seed共24次门禁检查通过。探针：`kelp-b6-independent-probe.mjs`、`kelp-b6-graph21-probe.mjs`、`kelp-b6-privacy-cancel-probe.mjs`，均位于scratch。
- 父代理实跑6项关键专测及两条自然Chrome：主路径13检查、零目标9检查，0失败。日志：`kelp-B6-parent-tests-RBfBZg.log`、`kelp-B6-parent-shadow-4BitYM.log`、`kelp-B6-parent-shadow-zero-bBdqg8.log`。完整383项JavaScript与5项Python及13条Chrome证据见上文；总数准确为B6新2条＋旧回归11条，不是旧13条。
- B6验收通过，仍未提交/推送，不自动进入B7。界面`b6-implemented`是实现批次标签，历史“待独立复核”显示文案不代表本交接最终验收未闭环。下一批既有计划为O2-6敏锐感官：支付2、学满2项，再可将本次所得一张非进食牌入手。

## 23. 章鱼24张整合里程碑（最终验收通过，独立复核闭环）

**当前最终结论：第一大步“章鱼24张完整可用及整合验收”已完成。** 前六牌主审、最后两牌与F1集成审查、F1聚焦复核均已闭环；剩余必修0。独立聚焦报告 `/opt/data/cache/scratch/kelp-f1-focused-review.md` 确认生产render/adapter不能拼非法组合、合法全部支付仍可执行，scratch恢复旧UI或移除adapter守卫可令现行测试真实RED；四条新增反向自然路径独立Chrome复跑通过；矩阵恰24个唯一physicalId、六列144格非空。

覆盖口径：每实体完整主路径有自然来源及使用证据；敏锐感官零入手候选、足智多谋多块/食物随赠/换出/零候选、三混洗坏支付等资源边界为构造引擎/生产render覆盖，**不声称所有边界均已自然闭环**。这不阻断本阶段牌效整合验收，也不代表鲨鱼或所有整局分支完成。父代理实跑F1三层3项专项和四反向自然路径、两三混洗Chrome均通过；日志 `kelp-final-parent-*`。审查结束后仅同步UI/notice/README/证据表/需求表的验收文案及对应文本断言，规则行为未改。B6及本里程碑仍未提交/推送，不自动进入鲨鱼阶段。下面保留实现及原始验证记录。

- 起点 `feat/kelp-integration` HEAD `1b113a7e730e208abe080d18289a0c5f335d7175`，B6已验收未提交树保留。状态升 `kelp-day-v15-graph-22-complete`：新增顺序交换后续、三块混洗参数化与学习后续语义，graph21及更旧明确拒绝，不迁移。未执行git写/部署/依赖/子代理。
- 本轮实现八张：O2-6敏锐感官、O2-5狡诈技俩、O2-8诡计多端、O2-7足智多谋、O3-1这是陷阱！、O3-2突然闪避、O3-3墨汁云雾、O3-4铤而走险。复用学习支付/候选/后续、`pendingCardEffect`、`beginShuffle`与既有角色/JSON/守恒保障；未复制执行器、未改静态牌文。
  - O2-6：Learn2后仅本次所得非Eat牌可加入手牌或skip。
  - O2-5：按本次费用是否含陷阱锁定Learn3/Learn1；UI支付选择后目标步数同步。
  - O2-8：Learn3学满后可废弃或skip。
  - O2-7：按用户裁定，Learn2全部完成后再选本次新得且仍在版图上的方块，可隐藏任意子集或skip。
  - O3-1：按用户裁定，只能选当前隐藏陷阱，揭示后与任意其他方块交换；不触发鲨鱼陷阱流程。
  - O3-2：先换一对，再按更新状态换第二对；可复用同一块；无skip。
  - O3-3：支付3，必要时揭示章鱼→隐藏，再与另两隐藏块三块混洗。
  - O3-4：支付2，两隐藏块+中央块三块混洗；中央可原已揭示。
- 独立review F1已修：O3-3/O3-4的支付候选按每种支付后的克隆状态推演，只有能选满目标集合的支付才出现；交互在换支付时同步更新目标候选。O2-7/O3-1按 `kelp-octopus-final-two-user-rulings.json` 实现，非规则书原文明示。
- 24行整合矩阵（本地状态/自然证据）：

| physicalId | 原文/费用 | 获得/到手 | 主效果+后续 | 去向/恢复/角色 | 自然/构造证据 |
|---|---|---|---|---|---|
| octopus-O1-1 | spec L46；费2；混洗2隐藏块 | B3 seed4自然起始/置顶抽回 | 选两隐藏块→双角色两次盲抽放回 | played→回合末discard；pendingShuffle+JSON/step；章鱼/鲨鱼分阶段 | B3 starter-1 |
| octopus-O1-2 | spec L47；费0；藏2 | B2 seed2自然起始 | 恰藏两个不同已揭示块 | played→discard；无后续；章鱼权限 | B2 hide-two |
| octopus-O1-3 | spec L48；费1；相邻交换 | B2 seed1自然起始 | 支付后交换一对相邻块，状态随实体 | played→discard；无后续 | B2 blend-swap/skip（两副本各自出牌） |
| octopus-O1-4 | spec L49；费1；相邻交换 | 同上，独立实体 | 同上，独立副本 | 同上 | B2 blend-swap/skip |
| octopus-O1-5 | spec L50；费1；Learn2 | B1 seed1自然起始 | 强制逐项学满2→本次所得可置顶或skip | played→discard；pendingLearning/token；正常抽回同实体 | B1 choose/skip |
| octopus-O1-6 | spec L51；费1；Learn1→废弃 | B2 seed3自然起始 | 学1→可废弃手/弃牌或skip，排除自身 | played→discard；pendingCardEffect；来源不重复 | B2 tactics-trash/skip |
| octopus-O1-7 | spec L52；费0；藏1→交换 | B2 seed1自然起始 | 藏1→仅刚藏块与正交邻块交换或skip | played→discard；隐藏不可撤销 | B2 blend-swap/skip |
| octopus-O1-8 | spec L53；费2；混洗2隐藏块 | B3 seed1自然起始 | 同O1-1，独立副本 | played→discard；pendingShuffle | B3 starter-8 |
| octopus-O2-1 | spec L54；费0；藏海藻全部→自废弃 | B5 seed3市场学习/置顶抽回 | 海藻区至少1个已揭示块→全藏该区→本卡trash | 直接trash，不进played/discard；零目标禁出（用户裁定） | B5 hide-kelp/zero |
| octopus-O2-2 | spec L55；费0；藏1/2→废弃 | B5 seed2自然起始 | 藏1或2→可废弃手/弃牌一牌或skip | played→discard；pendingCardEffect/公开trash | B5 trash/trash-skip |
| octopus-O2-3 | spec L56；费0；藏2→混洗这2块 | B6 seed7市场学习/抽回 | 恰藏2→仅这2块双角色混洗 | played→discard；pendingShuffle；提交后不可改选 | B6 shadow/zero |
| octopus-O2-4 | spec L57；费0；藏1/2→抽1 | B5 seed1自然起始 | 藏1或2→恰抽1或skip；空堆先洗弃牌 | played→discard；pendingCardEffect；不补至上限 | B5 draw/draw-skip |
| octopus-O2-5 | spec L58；费1；含陷阱Learn3否则Learn1 | o25 seed4市场学习/抽回 | 本次费用锁定1/3，强制逐项学满 | played→discard；pendingLearning/token | o25陷阱3；o25simple非陷阱1 |
| octopus-O2-6 | spec L59；费2；Learn2→非Eat入手 | o26 seed5市场学习/抽回 | 学满2→本次非Eat牌可入手或skip；Eat不可入手 | played→discard；pendingCardEffect；候选仅本次 | o26主路径/o26skip/o26eat |
| octopus-O2-7 | spec L60；费1；Learn2→藏本次新块 | o27 seed1市场学习/抽回 | 学满2后任意子集藏本次仍在场新块或skip；旧块/换出拒绝（用户裁定） | played→discard；pendingCardEffect/step；部分隐藏可继续 | o27自然单块；构造覆盖2块/食物/换出 |
| octopus-O2-8 | spec L61；费2；Learn3→废弃 | o28 seed3市场学习/抽回 | 学满3→可废弃手/弃牌一牌或skip，排除自身 | played→discard；pendingCardEffect/公开trash | o28 skip；o28trash实际废弃 |
| octopus-O3-1 | spec L62；费0；揭示陷阱→任意交换 | o31 seed1市场学习/抽回 | 只选当前隐藏陷阱→揭示→与任意其他块交换；不触发鲨鱼陷阱（用户裁定） | played→discard；pendingCardEffect；同块/skip/已揭示拒绝 | o31自然；构造覆盖非相邻/visibility |
| octopus-O3-2 | spec L63；费2；两次相邻交换 | o32 seed2市场学习/抽回 | 第一对后按更新状态选第二对；可复用同块；无skip | played→discard；pendingCardEffect/step | o32自然；构造同块反向 |
| octopus-O3-3 | spec L64；费3；章鱼+另2块混洗 | o33 seed6市场学习/抽回 | 必要时揭示章鱼→隐藏→与另2隐藏块三块混洗 | played→discard；pendingShuffle；章鱼可付费 | o33自然；构造章鱼原隐藏/揭示/付费 |
| octopus-O3-4 | spec L65；费2；中央+2隐藏三混洗 | o34 seed12市场学习/抽回 | 两隐藏块+中央块→三块混洗；中央可原揭示 | played→discard；pendingShuffle；中央不计入两目标 | o34自然；构造中央隐藏/揭示/双壳 |
| octopus-O3-5 | spec L66；未印数字；进食→废弃；激活全藏 | B4 lobster seed3自然链/抽回 | 相邻进食→牌trash/食物track→免费隐藏全部揭示块 | Eat牌trash；food-track；一次性效果 | B4 lobster/four-food |
| octopus-O3-6 | spec L67；未印数字；进食→废弃；激活检索 | B4 snail seed1自然链/抽回 | 进食→免费私密检索抽/弃/两者1牌入手，搜抽堆洗牌 | Eat牌trash；food-track；开始后不可取消 | B4 snail/four-food |
| octopus-O3-7 | spec L68；未印数字；进食→废弃；激活Learn0–3 | B4 abalone seed4自然链/抽回 | 进食→免费学习至多3项，0/1/2提前结束，不扣行动 | Eat牌trash；food-track；user-ruling | B4 abalone/four-food |
| octopus-O3-8 | spec L69；未印数字；进食→废弃；激活上限5补牌 | B4 crab seed5自然链/抽回 | 进食→手牌上限永久5并补至5；不丢超额 | Eat牌trash；food-track；一次性 | B4 crab/four-food |

- 最终两牌的用户裁定（`/opt/data/cache/scratch/kelp-octopus-final-two-user-rulings.json`）：O2-7在两项全部学完后选择隐藏本次新得且仍在版图上的方块，允许任意子集；O3-1只可选择当前隐藏陷阱，先揭示再任意交换，已揭示陷阱不可选。该两条为**用户裁定**，不是规则书原文明示。两项均已实现并纳入支持矩阵。
- F1 完整修复：引擎 `shufflePayments` 保持唯一完整支付集合；preview 费用按钮按“当前前缀可扩展到至少一个完整支付”启用/禁用，版图 overlay 同步；凑满坏组合不再进入目标页，shuffle target 页提供“重新选择费用”；interaction 的 update/commit 只接受可扩展前缀与精确完整支付，清空过时 target。生产 render 反例专项 `kelp-octopus-final-repair-f1-ui-GvnaAp.log`、adapter `kelp-octopus-final-repair-f1-adapter-6blJ7o.log` 通过。
- 关键日志（scratch，唯一 `kelp-*`前缀）：F1引擎 `kelp-octopus-complete-f1-ubIaZD.log`；O2-7/O3-1专项 `kelp-octopus-complete-finaltwo-ZoeJQ4.log`；B7/B8 `kelp-completion-b7-green-Qle4LG.log`、`kelp-completion-b7b8-red-RjQ4RO.log`；B10/B11 `kelp-completion-b10b11-t6IlgQ.log`；支持矩阵 `kelp-completion-support-Ia7JZm.log`；自然发现 `kelp-completion-discovery-eYffrc.log`、`kelp-octopus-complete-last-discovery-6QtaII.log`。
- 八张主路径（前缀 `kelp-octopus-final-repair-main-`）均0失败：o25 3步5检查、o26/o28/o32/o33/o34 各3步6检查、o27 3步5检查、o31 3步7检查。反向自然分支同样0失败：o26skip 6检查、o26eat 6、o25simple 6、o28trash 6（前缀 `kelp-octopus-final-repair-`）。三混洗坏支付边界由生产render构造专项覆盖并明确非自然；F1真实render复现脚本仍可作反例基线。
- 最终完整JS 396通过/0失败：`kelp-octopus-final-repair-js-9F1tVH.log`；Python 5通过：`kelp-octopus-final-repair-python-1qheKF.log`。矩阵Python计数/唯一性断言24行：`kelp-octopus-final-repair-matrix-assert-ie5iM3.log`。`git diff --check` 通过；关键旧回归（前缀 `kelp-octopus-final-repair-reg-`）均0失败：B1 choose 25/skip 24、B2 tactics-trash 12、B3 starter-1 12/yellow 8、B4 four-food 20步69、B5 hide-kelp-zero 7、B6 shadow 13。
- 范围：相对起点manifest `/opt/data/cache/scratch/kelp-octopus-completion-before-1794656896037201670.json` 的增量核对为14个文件，均在 `src/kelp` 授权路径内，无基线缺失；最终指纹 `kelp-octopus-final-repair-fingerprint-7C3oYi.log`，矩阵24行唯一性 `kelp-octopus-final-repair-matrix-final-asflbp.log`。B6未提交树保留。独立整合复核由Hermes安排；本次自验不称第三方通过，不进入鲨鱼或提交。

## 24. 鲨鱼真实市场 S1/S2/S3 checkpoint（未完成23牌效，待核验）

- 起点 HEAD `ed21bf7c49514529faa92375a9c703b68b7180c4`，原章鱼24/396JS+5Python基线保留。状态升 `kelp-day-v15-graph-23-shark-market`，graph22及更旧拒绝，不迁移。未执行git写/提交/推送/部署/依赖/子代理。
- **S1 真实市场/供应/购买**：23张鲨鱼实体进入运行时；开局4市场+19牌库、`marketDataComplete=true`；35颗骰为固定实体供应：初始袋11（7青/3黄/1红）+供应24（8青/7黄/9红），购买从供应移入bag，不足时明确拒绝，不创建虚构骰；购买补市场、换牌被替换牌进入`shark.discard`、使用牌保留used状态。新增真实市场/35骰专项通过：`kelp-shark-s1-purchase-ByjVRe.log`；完整JS 399/5：`kelp-shark-s1-final-js-MDC6JQ.log`、`kelp-shark-s1-final-python-N0J1Rl.log`。
- **S2 现有机制绑定**：Reactive/Vigilant/Daring/Hungry/Relentless/Observant/Agile/Swift 确定子集使用真实实体`cardId`与目录费用/骰子；23实体映射与独立副本核对通过：`kelp-shark-mapping-y2DsfM.log`。Swift仍为既有确定子集，复杂边界未扩展。
- **S3 无争议部分**：Ruthless S1-6/S4-1 共用参数化 handler（+2/+3），S1-4无一次性效果仅获两红骰；真实实体测试通过：`kelp-shark-ruthless-byETLQ.log`。
- 旧初始化/空市场迁移：`card-catalog.test`改为真实4/19、true、35供应；`natural-seed-draw`按真实市场版本重新钉住 seed1/4/17 骰序；`growth-timing` RNG 计数更新为62；旧空市场测试改为显式耗尽fixture，未删除保障。
- **仍未完成/需继续**：Fraud、Hostile 已在 §24.2 接入并自验；Cunning 已在 §24.4 接入；Adventure 尚未实现；Swift复杂边界未裁定；23牌逐牌自然购买/使用矩阵尚未完成；旧B1-B6 e2e自然轨迹因新增23牌shuffle RNG改变，需重新搜索固定seed（B4 four-food 旧seed已按 §24.1 迁移）。`marketDataComplete=true`只代表实体齐全，不代表23牌效验收；`runtimeSupport`继续区分已实现/部分/未实现。
- 待裁定/证据问题（需Hermes转交）：Swift 跨空格/两段水流/堵路；Cunning 异色超面值；Adventure 牌去向/无骰/立即牌交叠；Hostile FAQ已明确随机移除对应一对，但购买、补市场、Adventure的顺序需原文/实现契约确认；Fraud 搜索揭示章鱼触发是否自动/确认及恢复队列。未把这些问题伪装成已实现。
- 范围：相对起点manifest `/opt/data/cache/scratch/kelp-shark-before-1794670560169231681.json` 共16个增量文件，均在授权路径；指纹 `kelp-shark-s1-fingerprint-cdb1Jg.log`。本轮只完成 checkpoint，不宣称鲨鱼23完成或整局完成；待父代理核验后继续无争议机制与自然路径。

### 24.1 自然 Chrome 证据补录（2026-11-15，运行时冻结）

本轮只改 `scripts/e2e-natural.mjs` 与文档，`engine/`、`interaction/`、`preview/` 源码与测试未再改动。实现状态仍以 §24 为准；以下是**自验**，不是独立审查通过。

- **B4 four-food 已修复并实跑通过（seed 9）**：新增合法自然轨迹（14 个章鱼回合，先学 O3-7、再依次学/食 O3-8、O3-5、O3-6），四张食物实体均真实从市场学习、进入手牌、逐张进食并进入公开废弃区；第 4 个食物时立即章鱼胜。保留原有真实学习/进食/弃牌/阶段/24 实体守恒断言。证据 `kelp-shark-evidence-fourfood-Uuz51y.log`（57 项检查全过）；轨迹搜索 `kelp-shark-evidence-b4plan3-3mdLnG.log`。旧 seed3 固定轨迹不再适用，未伪造旧 seed。
- **B4 单项回归**：snail（seed1）、abalone（seed4）、crab（seed5）仍通过；lobster（seed3）因真实市场需购买，已把第二次 ENERGY 结束改为“有购买则购买、否则结束”的自适应流程后通过。日志 `kelp-shark-evidence-snail-6WqZ4E.log`、`...-abalone-3aq07u.log`、`...-crab-nVktKN.log`、`...-lobster2-vOJXXB.log`。
- **B1 choose/skip**：seed1 choose、seed17 skip 均通过：`kelp-shark-evidence-b1choose-AmTeLd.log`、`kelp-shark-evidence-b1skip-ASKYuT.log`。
- **B3 yellow 迁移**：旧 seed16 在新 RNG 下不再滚出可打击海藻区·东的打击骰（`kelp-shark-evidence-b3yellow-NClzoq.log`），改为 seed10 并按实际打击骰点数读取目标标签；其余对抗/逃脱/黄色策略断言不变，已通过：`kelp-shark-evidence-b3yellow4-PHcYcE.log`；候选搜索 `kelp-shark-evidence-b3search2-sOfXui.log`。B3 starter-1 仍通过：`kelp-shark-evidence-b3s1-r83kSD.log`。
- **其他章鱼自然路径抽查**：B5 trash/draw/hide-kelp/hide-kelp-zero、B6 shadow/shadow-zero、八牌 o25/o26/o27/o28/o31/o32/o33/o34（含 skip/eat/simple/trash 变体）本机实跑均通过；日志前缀 `kelp-shark-evidence-{b5...,b6...,o...}-*.log`。B2 与 B5 的两个 skip 变体本轮未重跑。
- **新增鲨鱼真实自然 Chrome（seed 14，市场/购买/跨回合）**：开局市场 4 张；第一次 ENERGY 明确购买真实 `shark-S1-6`（残忍，费用 6），不是首张勇猛；页面核验市场仍 4 张且补入 `shark-S2-4`（矫健），供应由青8/黄7/红9变为青8/黄6/红9。引擎侧同一轨迹确认供应 24→23、bag 9→10、牌库 19→18，购入牌留在 `shark.cards`；下一鲨鱼回合用该牌发动 Ruthless，`die-1` 2→3，牌标记已使用，随后正常结束回合进入下一章鱼回合。证据 `kelp-shark-evidence-naturalmarket-Sy9UZn.log`；引擎侧计划 `kelp-shark-evidence-sharkplan2-0ARye1.log`。
- **未在 Chrome 直接可见的量**：预览页不显示骰袋数量，bag 9→10 由引擎侧同轨迹证据确认；供应减少与补市场在 Chrome 可见。
- **已知 UI 标签缺口（冻结期未改 preview）**：`#sharkCards` 对 Ruthless 仍显示“一次性效果执行尚未接入”，但 ENERGY 市场的 `runtimeSupport` 标签为“已实现”，且真实购买后可正常发动；标签不作为验收，功能以合法按钮/结算事件为准。
- 收尾最终重跑：four-food `kelp-shark-evidence-final-fourfood-T9tyaE.log`、shark market `kelp-shark-evidence-final-shark-ckka15.log` 均 0 失败。本轮只改脚本+5文档，指纹 `kelp-shark-evidence-fingerprint-5xLklD.log`；engine/interaction/preview 及其测试本轮未再改。
- 仍未完成：Fraud、Hostile、Cunning 已接入（§24.2/§24.4）；Adventure 未实现，Swift 复杂边界未裁定；23 牌逐实体自然购买/使用矩阵见 §24.4；`marketDataComplete=true` 仍只表示实体齐全。不得据此宣称鲨鱼 23 或整局完成。独立 review 由 Hermes 安排，本文只记录自验。

### 24.2 独立 review 三项必修 + Fraud/Hostile（2026-11-15，待聚焦 re-review）

独立 review 报告实际文件为 `/opt/data/cache/scratch/kelp-shark-independent-review.mjs`（不是 .md）；本节是实现与自验记录，不称 review 通过。

- **P1 Daring 窗口**：handler 现在要求 `drawWindow===true`，且使用后不再置 `false`；命令生成也在 `drawWindow` 为真时才给 Daring。负测：PLACE_CURRENT/MOVE 后 Daring 被精确拒绝，state/RNG/history 不变；正测：真实 S1-3 + S1-6 同一 draw/roll 窗口先 Daring 再 Ruthless，骰池/饥饿唯一。Reactive 仍在 pre-roll，Hungry/Relentless/Vigilant 仍要求 drawWindow，未放宽。测试 `engine/shark-daring-window.test.js`；自然 seed119 `kelp-shark-fix-final-daring-SvOZOu.log`。
- **P2 展示契约**：`preview/game.js` 不再用硬编码名单；`#sharkCards` 由 `card.runtimeSupport` 驱动。S1-4 显示“无效果（Aggressive 仅获骰）”；Swift 显示“部分实现（Swift 仅确定子集；跨空格/两段水流/堵路未实现）”；Adventure 显示“未接入”（Cunning 已在 §24.4 接入）；市场支持标签同样用 runtimeSupport。`engine/kelp-engine.js` 的 `supportNotice` 改为“鲨鱼真实市场与购买已接入…非整局验收”。生产 render 测试 `preview/shark-card-display.test.js` 断言残忍无“尚未接入”且按钮可用、S1-4 无假效果、Swift 部分标签、notice 不再说市场未接入。
- **P3 35 骰守恒**：`engine/dice-conservation.test.js` 的守恒函数改为全 35 实体（含 `shark.supply`），在 Vigilant 保存/跨回合/购买/刷新/ENERGY/真实对峙终局各阶段断言 35 唯一；保留原 11 玩家骰子集断言。独立 mutation M3（购买改为新造骰）在加强测试下 RED（36/37≠35，见 `/opt/data/cache/scratch/kelp-shark-mutation-matrix.md`）；持久证据以 M3 为准，不再引用一次性探针。
- **Fraud S2-2**：只在“搜索揭示章鱼”时自动触发；中央无方块或章鱼已在中央时不触发；搜索以外的揭示/打击不触发；与中央块交换、牌 used、事件/JSON/23鲨牌18块35骰守恒（章鱼24由 card-catalog 测试覆盖）。测试 `engine/shark-fraud-hostile.test.js`；自然 seed750：购买真实欺诈后第二回合搜索海藻区·东触发，`kelp-shark-fix-final-fraud-q4zllo.log`。
- **Hostile S3-3**：购买立即按 FAQ 1100–1102 随机翻出并废弃一张剩余章鱼对峙牌，再废弃同色鲨鱼对峙牌；随机只走 rng；对应鲨鱼牌已无则明确 `sharkTrashed=false` 不虚构。购买顺序固定为“校验支付→取实体/供应骰→加牌/骰→立即效果→从 deck 补市场”，事件顺序 `SHARK_CARD_BOUGHT → HOSTILE_TRIGGERED → SHARK_MARKET_REFILLED`。测试同上；自然 seed14：第二回合购买费用 10 敌视，供应青8→7、市场补 S2-4，`kelp-shark-fix-final-hostile-OsnAwv.log`。
- **本轮验证**：完整 JS 412/412 `kelp-shark-fix-full-js-final2-uizpq0.log`；Python 5/5 `kelp-shark-fix-python-final-GRHd4a.log`。自然重跑：four-food seed9、natural-market seed14、daring seed119、fraud seed750、hostile seed14、B1 choose/skip、B3 yellow/starter、B4 snail/lobster/abalone/crab、B5 trash/hide-kelp、B6 shadow/shadow-zero、o26/o31/o33/o34、B2 hide-two 均 0 失败；日志前缀 `kelp-shark-fix-*`。
- **兼容性**：未新增状态字段，版本保持 `kelp-day-v15-graph-23-shark-market`；旧 graph23 存档结构不变。Daring 仅按真实牌文收紧使用窗口，Fraud/Hostile 复用既有 blocks/cards/confrontation.remaining（§24.5 因 Adventure 新增待使用区升 graph24）。
- **仍待裁定/未实现**：Adventure 取骰后牌去向/无骰/立即牌交叠、Swift 跨空格/两段水流/堵路；Adventure 运行时不支持，Swift 仅确定子集。Cunning 已在 §24.4 按全 1–6 实现。23 牌自然矩阵见 §24.4；`marketDataComplete=true` 仍只表示实体齐全。未提交或进入整局第三阶段，停待 Hermes 复验与聚焦 re-review。

### 24.4 蓝骰全 1–6 与 Cunning（2026-11-15，待复验）

- **真实规则修复**：`DIE_FACES` 从 `{current:3,search:6,strike:6}` 改为全 6。依据 `kelp13.txt:42`（15 蓝/10 黄/10 红标准六面骰）与 `175–181`（只规定初始袋 7 蓝/3 黄/1 红）；全文无颜色专属面值。未改初始袋构成、35 骰身份、supply 24、几何或 card-catalog 静态牌文。
- **逐处审计**：掷骰 1885/1912/1968/1995、Ruthless 上限 1899/3885 均自动走 `DIE_FACES`；region value 1–5、水流递减比较、Growth 1–5 能量加成均为独立规则，不读蓝骰面值，未发现第二份 `current≤3` 假设。旧测试无“蓝骰≤3”前提；`natural-seed-draw` seed1/4 骰序按新分布改写（seed1 `current:4,strike:4`；seed4 `search:6,current:3`），seed17 不变。RNG 消耗次数/顺序未变（只改面值），`growth-timing` 62 仍通过。
- **Cunning S3-4**：费用 4、获 2 蓝、时点“抽取和掷骰期间”。实现为 `sharkCunning`：要求 `drawWindow`、牌未用、骰池中两个不同 dieId；交换点数，不改颜色/身份/位置，不消耗骰，只置 `used`。`legalCommands` 生成全部不同骰对；interaction 身份 `['cardId','dieIds']`；preview 复用确认前缀；`runtimeSupport` 归 implemented，notice 矩阵变为 20 implemented / 2 partial / 1 not-implemented（Adventure）；§24.7 最终为 23/0/0。
- **Cunning 负测**：窗口外、同一骰两次、骰池<2、错角色、陈旧 cardId/dieId、重复使用全部精确拒绝且 state/RNG/history 不变；正测真实 S3-4 在窗口内交换后，搜索骰由 2→6 使原本非法的 zone 搜索变为合法；JSON 往返、23鲨牌/18块/35骰守恒；interaction adapter 确认路径通过。测试 `engine/shark-cunning.test.js`。自然 Chrome seed1：购买真实多谋（费用4，供应青8→6），第三回合交换 die-7(2) 与 die-12(5)，`kelp-shark-dice6-cunning-0f2FS5.log`。
- **seed/矩阵重搜**：蓝骰改面后重新搜索 23 实体矩阵：`kelp-shark-dice6-natural-matrix-DRG9rx.md`（脚本/日志 `kelp-shark-dice6-matrix-*`）。23/23 自然购买；Cunning 已用效；19 其他 implemented 仍用效；S1-4 无效果；Hostile 购买立即；Swift 仅简单移动；Adventure 仅购买、gated。旧矩阵 `kelp-shark-fix2-natural-matrix-j8olam.md` 不再作为当前种子依据。
- **关键 Chrome 重跑**：four-food、natural-market/Ruthless、Daring、Fraud、Hostile、Cunning、B1 choose/skip、B3 yellow/starter、B4 snail/lobster/abalone/crab、B5 trash/hide-kelp、B6 shadow/shadow-zero、o26/o31/o33/o34、B2 hide-two 均 0 失败；日志前缀 `kelp-shark-dice6-*`。完整 JS 419/419 `kelp-shark-dice6-full-final-1NktaA.log`；Python 5/5 `kelp-shark-dice6-python-js7MDW.log`。
- **兼容性**：未新增状态字段，版本保持 `kelp-day-v15-graph-23-shark-market`；旧 graph23 存档结构不变。Cunning 只是新增合法命令与效果，不改变旧存档解释；DIE_FACES 是规则修正，旧轨迹的骰值解释按新规则重算，旧 seed 断言已重写（§24.5 因 Adventure 新增待使用区升 graph24）。

### 24.3 聚焦 re-review 小修 + 23 实体自然矩阵（2026-11-15，待复验）

- **notice 单一真相**：`sharkSupportNotice()` 由 `sharkSupportMatrix()`（遍历 23 实体并调用 `sharkRuntimeSupport`）派生，不再维护第二份手写状态；`octopusPublicView.supportNotice` 直接引用。新增 `engine/shark-support-notice.test.js`，钉住 19 implemented / 2 partial / 2 not-implemented 的 23 实体矩阵并检查 notice 分组（Cunning 接入后 §24.4 更新为 20/2/1；§24.7 最终 23/0/0）。M12（从 runtimeSupport 移除 fraud）真实 RED：`kelp-shark-fix2-m12-ct38Ww.log`。
- **Fraud 中央无块假绿**：测试现在断言该路径有 `BLOCK_SEARCHED`/`OCTOPUS_FOUND` 且无 `COMMAND_REJECTED`，不是“结算异常”假通过。M6（移除中央块 guard）真实 RED：`kelp-shark-fix2-m6-zt6rLO.log`。
- **Fraud 已触发不重复**：删除“章鱼已在中央”这一不可达假契约；改为真实路径：先用 Fraud 把章鱼移入中央，再在后续回合搜索另一隐藏区，断言无第二次 `SHARK_CARD_USED`/`BLOCKS_SWAPPED`，章鱼仍在中央、23鲨牌/18块/35骰守恒。
- **Daring 同骰负测**：`engine/shark-daring-window.test.js` 新增 `hungerDieId===strikeDieId` 精确拒绝、state/RNG/history 不变，并断言命令生成不提供同骰组合。
- **interaction 断言恢复**：seed1/seed4 的自然回合改回精确 `PLACE_CURRENT cur-0 → MOVE cur-17/cur-18`；seed4 的储能断言恢复为恰好 1 颗、与抽到的 `search:6` 同一实体，不再用 `>0`/最多 20 次模糊上限。
- **文档口径**：Fraud/Hostile 的守恒描述改为 23 鲨牌/18块/35骰（章鱼24由 card-catalog 覆盖）；display 测试新增 Fraud/Hostile 卡片渲染一致断言；守恒 RED 证据改引 M3 变异（`kelp-shark-mutation-matrix.md`），不再引用一次性 Zey8oy 探针。
- **23 实体自然矩阵**：`kelp-shark-fix2-natural-matrix-j8olam.md`（脚本/日志 `kelp-shark-fix2-matrix4-*`）。真实 `createGame(seed)` + 合法命令，23/23 完成自然购买；19 implemented 全部有真实用效/触发，S1-4 购买无效果仅获骰，Hostile 购买立即触发，Swift 两个实体仅验证简单额外移动（复杂边界 gated），Cunning/Adventure 仅完成购买、运行时不支持（Cunning 已在 §24.4 接入）。矩阵中的种子/回合/供应→bag/市场补牌/用效命令均可按日志复现；不把“买得到”当成“牌效完成”。
- **本轮验证**：完整 JS 415/415 `kelp-shark-fix2-full-final-F4p8SK.log`；Python 5/5 `kelp-shark-fix2-python-final-9i7zqm.log`。自然关键 Chrome 重跑 0 失败：four-food `kelp-shark-fix2-four-food-uZUhIE.log`、natural-market `kelp-shark-fix2-natural-market-4TvlIi.log`、daring `kelp-shark-fix2-daring-XLmcy1.log`、fraud `kelp-shark-fix2-fraud-nhsn4E.log`、hostile `kelp-shark-fix2-hostile-gBnZ4w.log`、B1 choose/skip `kelp-shark-fix2-b1choose-D3OpFr.log` / `kelp-shark-fix2-b1skip-eGhBiK.log`。矩阵与 mutation 证据均为自验，不称独立审查通过。
### 24.5 Adventure 与 Swift 用户裁定实现（2026-11-15，待复验）

- **用户裁定来源**：`/opt/data/cache/scratch/kelp-shark-adventure-swift-user-rulings.md`。Adventure 23 牌均为“效果+获骰”，不存在无骰顶牌；Swift 额外 1 格必须符合普通移动全部前提，可跨水流且多段仍严格递减，目标被占/不可达则作废。
- **Adventure S3-5**：能量期间使用，抽牌库顶 1 张（deck 顺序不公开；抽出的牌公开）→ 二选一：
  - 拿骰：按该牌获骰图标从真实 supply 移入 bag，牌进公开弃牌；市场不补、不抽市场。
  - 留牌：牌进入新的公开“待使用”区（实现为 `shark.cards` 中 `available:true, diceGranted:false`），本次不拿骰；之后在自身时点首次使用时从 supply 获骰并复用既有机制，用后 `available:false, used:true`。
  - 抽牌后若 supply 不足，拿骰命令不生成，伪造拿骰精确拒绝且 pending 不变；留牌仍合法。牌库空/重复/陈旧/错角色精确拒绝。
  - 新的公开区纳入 23 牌守恒、JSON、角色可见性；章鱼可见已抽/待使用牌身份，但不暴露 deck 顺序。新增 `pendingAdventure` 与 `available` 标记，版本升 **`kelp-day-v15-graph-24-shark-available`**（graph23 及旧档拒绝），理由是新公开区与 pending 状态。
  - 测试 `engine/shark-adventure.test.js`；自然 Chrome seed2 两分支：`kelp-shark-advswift-adventure-gain-66bH8R.log`、`...-adventure-keep-gbNsFp.log`。
- **Swift S2-4/S4-2**：`swiftMovementPaths` 改为组合两段合法普通移动：整步跨过的所有水流按路径顺序严格递减；两段各自合法（空格/朝向/禁掉头/不重复格）；成长轨仍是 `skipped[0]`，只收第一颗；目标被占/越界/逆向/递减不成立时无命令。移除旧“资料不足/两段水流不生成”的限制文案。
  - 测试 `engine/swift.test.js` 覆盖跨两段递减（cur-16=3, cur-17=2）只收第一颗、反向不减不生成、端口转向、伪造/已用拒绝；`preview/game-swift.test.js` 更新为新限制文案。
  - 两实体真实自然购买+两段 Swift 用效（engine 合法轨迹）：S2-4 seed12 买于 turn2，turn4 Swift 跳过 cur-0/cur-1，成长 die-4；S4-2 seed1 买于 turn2，turn12 Swift 跳过 cur-0/cur-4，成长 die-2。探针/日志 `kelp-shark-advswift-probe-swift-febWKs.log`；23 矩阵 `kelp-shark-advswift-23-matrix-eLoN1h.md`。（§24.7 更正：实际为生产 UI 放置/移动 target 重叠缺陷，已修并两条 Chrome 闭环。）
- **notice 矩阵**：Adventure 归 implemented；Swift 在当时因 Chrome 未闭环标 partial；§24.7 闭环后为 **23 implemented / 0 partial / 0 not-implemented**。
- **验证**：完整 JS 425/425 `kelp-shark-advswift-full-final2-GcG3UE.log`；Python 5/5 `kelp-shark-advswift-python-final-b2notm.log`；关键 Chrome 0 失败：four-food、B1 choose、B2 hide-two、B3 yellow/starter、B4 snail/lobster/abalone/crab、B5 trash/hide-kelp、B6 shadow/shadow-zero、o25/o26/o27/o28/o31/o32/o33/o34、Adventure gain/keep、Cunning、natural-market、Daring、Fraud、Hostile。
- **兼容性**：新增 `pendingAdventure` 与 card.available 字段，必须新版本 graph24；旧 graph23 拒绝，不迁移。
### 24.6 中间核查（已被 §24.7 取代）

- 本节当时判断 Swift Chrome 失败为 e2e 脚本问题；§24.7 重新定位后确认存在生产 UI 的放置/移动 SVG target 重叠缺陷，已修复并两条 Chrome 闭环。
- 本节当时把 Adventure 留牌遇到立刻/无时点牌列为待裁定；用户裁定3已明确“可以留，效果不用，牌一直躺待使用区”，由 §24.7 落实。

### 24.7 Swift Chrome 闭环 + Adventure 裁定3（2026-11-15）

- **Swift Chrome 根因**：生产 UI 在同一个 Current 节点同时渲染“放置水流”和“移动到”两个 SVG target；移动 target 后渲染并覆盖放置 target，真实鼠标点击放置被截获。属于生产 UI 死路，不是规则或数据问题。修复 `preview/game.js`：为每个放置目标在 `#actions` 增加“放置水流到 cur-X”入口，点击后进入骰子选择；新增 `preview/shark-card-display.test.js`「shark-move exposes an actions fallback for current placement when SVG targets overlap」反向 UI 断言。
- **Swift Chrome 两条真实鼠标轨迹（均通过）**：
  - S2-4 seed12：turn2 购买（费用5），turn4 Swift 到 `cur-3`，越过 `cur-0 → cur-1`，成长 `die-4`，成长轨 0→1；`kelp-shark-swiftchrome-swift-s2-4-V19EyX.log`。
  - S4-2 seed52：turn2 购买（费用4），turn8 Swift 到 `cur-16`，越过 `cur-2 → cur-1`，成长 `die-2`，成长轨 1→2；`kelp-shark-swiftchrome-swift-s4-2-SFuPNP.log`。
  - 两条均随后正常进入章鱼回合；e2e 使用真实鼠标/动作按钮，未注入 state、未伪造点击。
- **Adventure 裁定3**：留牌抽到 Hostile（立刻）或 S1-4（无效果/无时点）时仍可留牌；不结算效果、之后无打出命令，牌永久静置待使用区。引擎 `availableCards` 标记 `availableNoTiming:true`，UI 显示“已留待使用（无可用时点）：不结算效果，不提供打出命令”。实测 `pendingAdventure` 清空、END ENERGY 可用、正常进入章鱼，不软锁；23 牌守恒继续包含该牌。测试 `engine/shark-adventure.test.js` 两张实体 + `preview/shark-card-display.test.js` 标签断言。裁定3已落实，不再列为待裁定。
- **notice 计数**：Swift Chrome 闭环后转 implemented；当前 **23 implemented / 0 partial / 0 not-implemented**。23 矩阵 `kelp-shark-advswift-23-matrix-eLoN1h.md` 同步 Swift 为 implemented。
- **本轮验证**：完整 JS 428/428 `kelp-shark-swiftchrome-full-final-VyKsdF.log`；Python 5/5 `kelp-shark-swiftchrome-python-final-EBHXXH.log`；日志前缀 `kelp-shark-swiftchrome-*`。不称独立审查通过。
### 24.8 独立验收 4 项必修修复（2026-11-15，待复验）

- **必修1 Reactive 丢骰**：`sharkReactive` 先校验替换骰存在，随后 `activateAvailableCard`，再从**激活后的当前 bag**重新构造可替换集合；不再用旧 `available` 快照覆盖 bag。验收复现 `repro-retained-reactive.mjs 17` 现为 `dice after:35 unique:35 LOST:[]`（`kelp-shark-accept-fix-reactive-AlEXvE.log`；验收报告 RED 为 35→33）。新增 `engine/shark-available-activation.test.js` 覆盖留牌后 Reactive/Hungry/Relentless/Daring/Cunning/Vigilant/Agile/Observant/Ruthless/Fraud 十类激活的 supply→bag 与 35 骰守恒。
- **必修2 Hungry 永不获骰**：`sharkHungry` 现在统一调用 `activateAvailableCard`；空袋回收分支在激活前校验，留牌 Hungry 先生成“额外抽掷”命令（不要求 spaceId）。测试断言 supply 24→22、player 骰总数 +2、`available=false`、`used=true`、35 守恒。
- **必修3 pendingAdventure 门死代码**：改为 `state.shark?.pendingAdventure`；新增负测 `END_SHARK_ENERGY`/`SHARK_BUY_CARD` 精确拒绝、`reason==='必须先完成冒险选择'`、state 不变且 pending 不残留；法律命令仅 gain/keep。删除该门的 mutation M8 真实 RED：`kelp-shark-accept-fix-m8-ozc77w.log`。
- **必修4 命令类型**：`PUBLIC_COMMAND_TYPES` 增加 `SHARK_CUNNING`/`SHARK_RUTHLESS` 并导出；新增 `engine/public-command-types.test.js` 用真实合法命令枚举（含 5 seed 合法行走）断言每个类型都在公开集合内，Cunning/Ruthless 拒绝事件 `commandType` 正确且 reason 非空。
- **必修5a 内部异常**：`applyCommand` 不再把 handler 异常吞成 `COMMAND_REJECTED:结算异常`，改为抛出 `内部结算异常：<type>：<message>`；新增 Cunning throwing getter 守卫测试。`shell` 负测 helper 均附加 reason 非空且非“结算异常”。M23 真实 RED：`kelp-shark-accept-fix-m23-xaltdO.log`。
- **必修5b 守恒测试真实性**：`dice-conservation.test.js` 增加 `conservedAll`，断言 supply+bag+pool+drawn+stored+hunger+saved+growth+board currents+staged+pending+confrontation 的 35 唯一集合；替换同义反复的 `conserved(s, playerDice(s))` 调用。40 seed × 6220 步合法对局 fuzz（40 局到 gameover）每步 JSON/35/23/18 全通过：`kelp-shark-accept-fix-fuzz-ip9eYK.log`。
- **必修5c Swift 真实卡**：`engine/swift.test.js` 全部改用真实 `shark-S2-4`/`shark-S4-2` 实体，不再用合成 `{cardId:'swift'}`；原断言强度保留。
- **必修5d/6 UI 重叠**：生产 UI 将同一 Current 的放置/移动按动作分层：放置 target 占上半格、移动 target 占下半格，移动 kind 明确为 `move` 并有独立样式；保留 `#actions` 旁路。真浏览器 case `--shark-case target-overlap` 断言 `elementFromPoint` 在放置中心返回“在 cur-16 放置水流”，点击后进入骰子选择并完成放置；同时移动 actions 入口可打开路线。`kelp-shark-accept-fix-overlap-5hEAR6.log`；预览 render 单测也断言层序/kind/点击完成。
- **验证**：完整 JS 442/442 `kelp-shark-accept-fix-full-final2-erSmIG.log`；Python 5/5 `kelp-shark-accept-fix-python-final2-2Ktgx6.log`；40 seed fuzz 见上。关键 Chrome 0 失败：four-food、B1 skip/choose、B2、B3、B4 四项、B5 trash/hide-kelp、B6 shadow/shadow-zero、o25–o34、natural-market、Daring、Fraud、Hostile、Adventure gain/keep、Cunning、Swift S2-4/S4-2、target-overlap。notice 维持 23/0/0（有上述全绿与十类激活覆盖支撑）。
- **仍存缺口**：无已知规则/功能缺口；23 张逐条 Chrome 未全部覆盖（矩阵区分 engine 自然轨迹与关键 Chrome），不称整局验收或独立审查通过。
### 24.9 留牌供应不足命令门（2026-11-15，待复验）

- **缺陷**：留牌（available）卡在 supply 不足时仍在 `legalCommands` 给出必然被拒的获骰命令；Hungry 袋空且 supply 0 时还错误报“骰袋不为空”。
- **修法**：新增 `canOfferCard(s,card)`（与执行同源 `sharkSupplyEnough`），对 available 卡在 Reactive/Vigilant/Agile/Cunning/Ruthless/Hungry/Relentless/Daring/Swift/Observant/Adventure 命令生成前统一过滤；Hungry handler 先判 `available && !sharkSupplyEnough` 并返回“待使用牌获骰的骰子供应不足”，不再被 spaceId 分支文案掩盖。available 卡视图增加 `availableSupplyBlocked`，UI 显示“供应不足，无法使用；牌保持待使用，不置已使用”。
- **测试**：`engine/shark-available-activation.test.js` 两例（留牌 Hungry 袋空/供应不足、留牌 Reactive 供应不足）：命令不生成、伪造执行精确拒绝、state 不变、35 守恒、reason 准确；`preview/shark-card-display.test.js` 供应不足标签。变异 `canOfferCard` 恒真 RED：`kelp-shark-supplygate-mutation-XfwR88.log`。
- **验证**：完整 JS 445/445 `kelp-shark-supplygate-full-YxSxpI.log`；Python 5/5 `kelp-shark-supplygate-python-goZdJm.log`；40 seed × 6220 步 fuzz `kelp-shark-supplygate-fuzz-hvPswA.log`；关键 Chrome 0 失败（four-food/B1/B2/B3/B4/B5/B6/o25/o34/Adventure/Swift/Cunning/target-overlap）。notice 维持 23/0/0。
- **仍未覆盖的验收缺口**：23 张逐条 Chrome 未全部跑（矩阵区分 engine 自然轨迹与关键 Chrome）；UI 命中分层由 `scripts/e2e-natural.mjs --shark-case target-overlap` 真浏览器探针验证，未纳入 `npm test`。不称独立审查通过。
- **待裁定项**：无（Adventure/Swift/Cunning 均由用户裁定解决；Adventure 留牌立刻/无时点牌按裁定3静置待使用区）。

---

## 25. 鲨鱼23实体里程碑完成与交接（2026-11-15，提交 `d18b340`）

### 25.1 已完成

- **真实市场**：开局市场 4 张 + 牌库 19 张，共 23 个唯一 `physicalId`；购买从真实 supply 取骰、从牌库顶补市场；换牌把被替换牌放入公开 `shark.discard`，不补市场；一次性牌用后 `used=true` 并保留在 `shark.cards`（展示为“已使用并移出游戏”）。
- **骰子规则修正**：全色普通六面骰 1–6（15 蓝 / 10 黄 / 10 红）。初始袋 7 蓝 / 3 黄 / 1 红，其余 24 颗为 supply（8/7/9）。35 颗全程身份唯一守恒，购买与留牌激活都从真实 supply 移入 bag，不新造骰。此前“蓝骰 1–3”是旧原型残留错误，已按规则书 `kelp13.txt:42,175–181` 纠正。
- **23 张牌效**：Agile / Daring / Fraud / Hostile / Hungry / Relentless / Observant / Reactive / Vigilant / Swift×2 / Ruthless×2 / Cunning / Adventure / S1-4（无效果仅获骰）全部接入真实实体；同名变体按 `physicalId` 参数化（费用/获骰/强度各自独立），不按牌名合并。
- **Adventure**：抽牌库顶 → 二选一（拿骰进袋并弃牌 / 留入公开待使用区）。留牌后在自身时点首次使用时获骰并结算；用户裁定：抽到“立刻”或无时点牌仍可留，**不结算效果、永久静置待使用区**，UI 显示“无可用时点”。
- **Swift**：额外 1 格必须满足普通移动全部前提（空格、沿朝向、禁掉头/倒退，多段水流严格递减），可在进入水流前或后使用；成长轨只收本次移动越过的第一颗水流骰。
- **Cunning**：交换骰池中两颗不同骰子的点数，不消耗骰、不改颜色/身份，只在“抽取和掷骰期间”窗口内可用。
- **Hostile**：购买立即按 FAQ 1100–1102 随机翻出并废弃一张剩余章鱼对峙牌，再废弃同色鲨鱼对峙牌；顺序固定为“校验支付 → 取实体/供应骰 → 加牌/骰 → 立即效果 → 补市场”。
- **Fraud**：仅在“搜索揭示章鱼”时自动与中央块交换（牌文无 may），其他揭示不触发，已触发不重复。
- **状态版本**：`kelp-day-v15-graph-24-shark-available`（graph23 及更旧拒绝，不迁移）。

### 25.2 本轮修掉的实质缺陷（防止复发）

1. Adventure 留牌后用 Reactive 丢两颗实体骰（旧 bag 快照覆盖激活结果，35→33）。
2. 留牌后用 Hungry 永远不获骰（唯一未走统一激活路径的机制）。
3. `pendingAdventure` 阶段门读错字段（`state.pendingAdventure` vs `state.shark.pendingAdventure`），抽牌待选时仍可结束能量/购买。
4. 留牌卡在 supply 不足时仍列出必然被拒的命令，Hungry 报错原因与实际相反。
5. 生产 UI 同一 Current 格“放置水流”与“移动到”两个 SVG 目标几何重合，移动目标截获点击，玩家无法完成必做放置。现为放置占上半格、移动占下半格，并保留 `#actions` 兜底入口。
6. `applyCommand` 曾把内部异常吞成 `COMMAND_REJECTED:结算异常`，故意 throw 的处理器仍能让全套测试通过；现改为抛出内部异常。
7. 守恒测试曾只覆盖玩家 11 颗骰、含死代码与同义反复；现覆盖全部 35 颗（supply/bag/pool/drawn/stored/hunger/saved/growth/场上水流/staged/pending/对峙）。

### 25.3 当前证据基线

- 完整 JS **445/445**，Python **5/5**（`kelp-shark-supplygate-*` 系列日志）。
- 40 seed × 6220 步合法对局 fuzz，每步 JSON 往返 + 35 骰 / 23 鲨牌 / 18 方块守恒，40 局到 gameover。
- 关键 Chrome（真实鼠标、无注入）：four-food 终局、B1–B6、o25–o34、自然市场购买/Ruthless、Daring、Fraud、Hostile、Adventure 两分支、Cunning、Swift S2-4/S4-2、放置/移动重叠。
- 变异矩阵：`/opt/data/cache/scratch/kelp-accept/mutation-results.json`、`kelp-verify2/VERIFY-REPORT2.md`，证明关键断言能真报错。

### 25.4 明确的验收缺口（不得当成已完成）

- **23 张牌没有逐张浏览器点击回归**：引擎层有 23/23 自然购买与用效轨迹（`kelp-shark-advswift-23-matrix-eLoN1h.md`），浏览器只覆盖关键路径。
- **UI 命中分层**由 `scripts/e2e-natural.mjs --shark-case target-overlap` 真浏览器探针验证，未纳入 `npm test`。
- **整局完整验收未做**：没有从开局到胜负的完整对局验收（章鱼四食物胜/鲨鱼同色对峙胜/章鱼七饥饿拖胜/成长四格全翻/牌库耗尽），也没有存档读档与多人/网络对局回归。

### 25.5 下一步（第三大步：整局完整验收）

1. 真实鼠标跑完整对局终局链路：章鱼四食物胜、鲨鱼同色对峙胜、章鱼七饥饿拖胜、成长四格全翻、牌库耗尽；各固定 seed 并记录事件序列与守恒。
2. 存档/读档：每阶段 JSON 往返 + 旧版本拒绝 + 刷新页面恢复。
3. 章鱼 24 与鲨鱼 23 的交叉回归（对峙/陷阱/欺诈/敌视在完整对局中的交互）。
4. 补齐证据：23 张逐张浏览器回归（如用户要求）、UI 命中测试进 npm test。

### 25.6 提交记录

- `d18b340` feat(kelp): 鲨鱼真实23实体市场与牌效接入（分支 `feat/kelp-integration`，已推送，未合 main）。
- `28aec4e` docs(kelp): HANDOFF 更新鲨鱼23里程碑与下一步整局验收

---

## 26. 下一会话启动说明（只读本节即可开始）

> 历史启动说明；实际HEAD、实施进展和当前剩余事项见 §31。

**任务**：第三大步——整局完整验收。章鱼24与鲨鱼23均已接入真实实体并独立验收完毕；本轮要证明**整局能从开局走到各个终局**，而不只是单牌单机制可用。

**开场先读**：本节 → §25（当前状态/缺口）→ 需要细节时回看 §23（章鱼24）、§24（鲨鱼23）。规则以 `/opt/data/reference/kelp13.txt` 原文为准；引擎实现优先级最低，可能与原文冲突（如曾把蓝骰错设为 1–3）。

**环境**：分支 `feat/kelp-integration`，HEAD `28aec4e`（代码 `d18b340`），工作树干净，未合 main。测试 `npm --prefix src/kelp test`（445 项）+ `python3 -B test_render_safety.py`（5 项）。

**本轮要交付的验收**（缺一不可，每条固定 seed、真实鼠标、无 state 注入）：
1. 章鱼四食物胜。
2. 鲨鱼同色对峙胜（整局立即结束）。
3. 章鱼拖到鲨鱼第 7 颗饥饿耗尽。
4. 成长轨四格全翻。
5. 牌库/市场耗尽等边界终局。
6. 存档读档：各阶段 JSON 往返、旧版本拒绝、刷新恢复。
7. 章鱼24 × 鲨鱼23 交叉交互（对峙/陷阱/欺诈/敌视/冒险留牌）在完整对局中的表现。

**已知缺口（不要当成已完成）**：23 张牌无逐张浏览器回归（引擎层 23/23 轨迹齐全）；UI 命中分层仅在浏览器探针验证、未进 `npm test`；无整局终局验收、无读档回归、无多人对局。

**流程**：Hermes 负责规则裁定/协调/父代理复验/独立 review；OpenCode CLI（`opencode run --session <ses> --agent plan|build --format json`）负责 Plan 与 Build。证据只写 `/opt/data/cache/scratch/kelp-*`，唯一命名、不覆盖旧证据。大阶段内连续推进，只有真正缺失的规则才问用户；提问用实物场景、一次一题、带可点选项。

**硬约束**：不猜缺失牌面资料；不执行 git 提交/推送（需用户逐次同意）；不改 `card-catalog.js` 静态牌文、几何、底图、生成器、AGENTS、平台脚本、依赖、配置；不新增项目目录；未真实跑通不得宣称完成或「整局验收通过」。

## 27. 第三大步部分进展（未验收）

> 历史阶段快照，后续结果见 §31。

- 实际起点 `58846a8`，分支 `feat/kelp-integration`。用户允许跨多条完整自然局组成交叉覆盖矩阵，不要求所有特殊交互在同一局；不执行平台构建发布脚本。
- 起点 `npm test` 445通过、Python 5通过；日志分别为 `/opt/data/cache/scratch/kelp-fullgame-baseline-npm-nUVYl1.log`、`kelp-fullgame-baseline-python-G2yd12.log`。seed9四食物真实鼠标完整局重跑通过：`kelp-fullgame-four-food-4TRQ30.log`；脚本摘要及截图路径见该日志。
- 新增 `engine/fullgame-natural.test.js` 与需求 FG01：固定seed 1/17引擎自然局每步JSON恢复结算及35骰、23鲨牌、18块身份守恒，均到终局；首次运行即GREEN，非生产缺陷修复，不是浏览器验收。scratch丢骰变异34≠35如期失败：`kelp-fullgame-mutant-result-1EUGa8.log`；未修改生产引擎。已有40 seed fuzz重跑6220步40局终局：`kelp-fullgame-fuzz-baseline-rnbU98.log`。
- 增量后 `npm test` 446通过：`kelp-fullgame-partial-npm-i2vcAm.log`。未实现存档UI/刷新恢复，也未完成其余自然浏览器目标或交叉完整局；第三大步远未验收，独立review尚未进行。

## 28. 两条自然终局纵向验证（其余第三大步仍未完成）

> 历史阶段快照，后续结果见 §31。

- 固定 seed10：`node scripts/e2e-natural.mjs --b3-case same-color-win`，真实鼠标从自然开局弃牌、抽掷、移动、打击章鱼，双方选择红色，鲨鱼立即胜且无后续行动；5项检查通过。日志 `/opt/data/cache/scratch/kelp-fullgame-same-color-yCbyP1.log`，逐步DOM事件及截图索引 `/opt/data/cache/scratch/kelp-B6-2026-11-14T23-06-14-051Z-409068-seed10-same-color-win-run.jsonl`。
- 固定 seed9：`node scripts/e2e-natural.mjs --b3-case hunger-win`，真实鼠标自然开局、7次购买与ENERGY结算，第14回合第七颗饥饿骰立即章鱼胜，无后续行动；3项检查通过。日志 `/opt/data/cache/scratch/kelp-fullgame-hunger-attempt-Z4uOhS.log`，逐回合DOM事件及截图索引 `/opt/data/cache/scratch/kelp-B6-2026-11-14T23-07-06-483Z-409245-seed9-hunger-win-run.jsonl`。牌库/市场耗尽不构成终局。
- 配套 `engine/fullgame-natural.test.js` 两条同轨迹测试每步核查35骰、23鲨牌、24章鱼牌、18块身份守恒，seed9另钉住7次移动、7张真实购买及饥饿1–7。正确行为首次即GREEN；本轮未修改引擎。引擎事件与浏览器DOM日志逐条比较：seed9共85条、seed10共14条，数量和顺序完全一致，记录 `/opt/data/cache/scratch/kelp-fullgame-dom-order-FPR1y3.log`，完整引擎轨迹 `kelp-fullgame-trace-FagFFJ.log`。
- scratch 测试副本将章鱼红色选择改为黄色，终局赢家断言按预期失败（`null !== shark`）：`kelp-fullgame-same-color-mutant-6u4VJM.log`；这是输入变异，不是生产引擎变异。
- 完整 `npm test` 448通过：`kelp-fullgame-two-wins-npm-1YOi8k.log`；Python 5通过：`kelp-fullgame-two-wins-python-fvcg4s.log`；原seed10异色黄色策略Chrome回归通过：`kelp-fullgame-yellow-regression-aYpGuP.log`。第三大步的成长/资源耗尽/存档/交叉完整局仍未验收；未做独立review。

## 29. 成长完整自然局与存档接口（进行中）

> 历史阶段快照，后续结果见 §31。

- `node scripts/e2e-natural.mjs --b3-case growth-full`：seed1真实鼠标自然局，四板逐格翻面、翻满后已用水流/搜索骰回袋，继续至第46回合第七饥饿章鱼胜，终局无后续行动；同局章鱼抽堆耗尽洗回弃牌并继续。日志 `/opt/data/cache/scratch/kelp-growth-reshuffle-chrome-XNvU29.log`。先前 `kelp-growth-chrome-attempt-L8aHrV.log` 和 `kelp-growth-chrome-attempt-Jh9UPc.log` 为脚本身份断言及抽骰确认缺失的失败尝试，均未改生产规则。
- 配套 `engine/fullgame-natural.test.js` 的 `seed1自然成长四格全翻后已用骰回袋并继续到终局` 首次GREEN，逐命令检查35骰、23鲨牌、24章鱼牌和18块身份，日志 `kelp-growth-engine-i9IHrw.log`。独立记录的同轨引擎298条事件与浏览器日志逐条顺序一致：`kelp-growth-events-match-uI4Zei.log`；该核对用上一轮同轨Chrome日志，随后只新增章鱼洗牌断言，无行为变化。scratch测试副本过滤回袋事件导致断言失败：`kelp-growth-mutant-bWaVra.log`；未修改引擎。
- 鲨鱼牌库耗尽尚未达成：首策略最多搜索到seed58后命令超时（`kelp-exhaustion-search-result-xqso3i.log`），其中最好seed15/36终局仍剩3张；调整换牌和Adventure优先的25 seed搜索也未达到空堆（`kelp-exhaustion-alt-result-IUeTwd.log`）。这只是有界搜索结果，不证明不可达，更不是资源耗尽即终局；不得将章鱼洗牌分支冒充鲨鱼耗尽。
- 新增 `preview/local-save.js` / `local-save.test.js`：接口仅对自然状态尝试按seed及历史重放核对全状态，拒绝旧档、非法JSON、错误角色及篡改状态；秘密仍在本地完整存档内，不是多人安全边界。接口先RED缺模块 `kelp-save-red-l36GvJ.log`，后GREEN三项 `kelp-save-green-staged-sDkNvw.log`，含自然对峙单方暗选恢复。**尚未接入页面、持久化、导入导出或刷新恢复；各阶段兼容及真实Chrome均未验收。** 显式seed优先级、损坏档保护、UI草稿清理仍待设计和实测，不得称存档完成。
- 本轮遵用户要求未重复完整suite或三条胜负回归；成长专项及存档专项如上。第三大步仍未完成；无git写操作、部署或独立review。

## 30. 本地存档与交叉完整局（待父代理独立复核）

> 本节记录当时成果；资源耗尽后续见 §31。

- `preview/local-save.js` 保存完整JSON，恢复/导入按seed重放历史并核对完整状态；保存每步只序列化，不重放。`interaction.snapshot()` 返回已提交状态的深拷贝，草稿不存。自然页按seed分别自动保存和恢复；`?seed=N` 只使用N槽位，无参数默认17；重新开局选择下一个空槽位并更新URL。导出/导入是本地JSON，含双方秘密；不是多人认证或安全边界。场景局不启用自然自动存档；刷新不恢复可见事件列表，但完整历史在状态中。
- 损坏/旧档/非法JSON/seed不匹配拒绝，不迁移；损坏槽位锁定、不覆盖，操作停止且可导出原文。其他页面修改同槽、存储失败也停止并提示。合法导入显式替换当前有效槽位，需同seed。详细使用见README。接口RED `kelp-save-store-red-kwmY6s.log`、交互快照RED `kelp-save-snapshot-red-5cqDyC.log`、页面入口RED `kelp-save-ui-red-wfg2n1.log`；对应GREEN分别 `kelp-save-store-green-gKBNop.log`、`kelp-save-snapshot-green-DVefbt.log`、`kelp-save-protection-final-Q6FHRO.log`。浏览器坏档测试故意写入无效字串验证保护，未用构造状态推进自然局。
- 真实鼠标自然局刷新并导出以下阶段：普通章鱼/鲨鱼、逐项学习、卡后续、混洗已抽待放、陷阱、单方暗选、Adventure待选及留牌、打击待揭示、成长待结算、ENERGY、终局。日志分别 `kelp-save-protection-final-Q6FHRO.log`、`kelp-save-learn-export-kNL9zc.log`、`kelp-save-followup-export-Ujb2Fb.log`、`kelp-save-shuffle-export-c9S9cg.log`、`kelp-save-adventure-export-KZ2tPA.log`、`kelp-save-growth-export-sNo95B.log`。每阶段导出真实存档离线重放，比较双方完整视图/合法命令、下一合法操作结果与实体守恒：`kelp-save-main-verify-ISc7CH.log`、`kelp-save-checkpoint-verify-final-KVqyjG.log`；首次阶段验证的学习模板缺少必填gain曾失败 `kelp-save-checkpoint-verify-mESmgy.log`，补合法gain后全过，未改生产规则。入口 `node scripts/e2e-natural.mjs --b3-case save-reload --save-checkpoints`，其余阶段对应原B1/B2/B3/Adventure/growth入口加 `--save-checkpoints`。
- 五条交叉自然完整局均真实鼠标继续至第七饥饿章胜且无后续操作：Fraud seed750 `kelp-cross-fraud-final-6Y0ttP.log`、Hostile seed14 `kelp-cross-hostile-final-09ghvJ.log`、Adventure留牌 seed2 `kelp-cross-adventure-final-OHz8jJ.log`、异色对峙 seed10 `kelp-cross-yellow-final-6ekT7B.log`，入口分别为 `--shark-case fraud-search|hostile-purchase|adventure-keep --to-gameover`、`--b3-case yellow --to-gameover`；陷阱 seed1 为 `kelp-save-growth-complete-abYbsV.log`。真实终局导出、离线逐步35骰/23鲨牌/24章牌/18块守恒及阶段视图/下一步核对分别为 `kelp-cross-fraud-verify-koDRGk.log`、`kelp-cross-hostile-verify-7CEBpN.log`、`kelp-cross-adventure-verify-nlIdOO.log`、`kelp-cross-yellow-verify-5oW8hc.log`、`kelp-cross-trap-verify-ouml6Y.log`；校验脚本 `scripts/verify-natural-save.mjs`。四局并发首次各自240秒超时，仅部分轨迹，不当成通过；串行重跑以上均通过。
- 101步真实Fraud终局存档42,060字节，本机Node恢复重放约47ms，连续100次仅编码约9ms：`kelp-save-cost-vhBmzh.log`（不是浏览器性能保证；`/usr/bin/time` 不存在，首次测量 exit127：`kelp-save-cost-yvEtDs.log`）。本轮完整JS 455/455 `kelp-save-cross-final-npm-lxJqjq.log`，Python 5/5 `kelp-save-cross-final-python-vFamvb.log`。资源耗尽中的鲨鱼牌库空及市场缩减仍待另一搜索结果，不宣称第三大步整体通过；未做独立review或git写操作。
- 相对 `/opt/data/cache/scratch/kelp-fullgame-before-1794697106948393564.json` 的源码范围核对：8个已跟踪文件修改、4个新增文件、无缺失或范围外文件；记录 `kelp-fullgame-scope-wNaa3m.log`。记录后仅增本行交接，范围未扩大。

## 31. 第三大步自验收尾（冻结运行时，待父代理独立审查）

- 七项本地自然验收证据齐备：四食物seed9（§27）、同色鲨胜seed10与第七饥饿章胜seed9（§28）、四成长翻面与翻满后已用骰回袋seed1（§29）、分阶段存档和五条交叉完整局（§30）、鲨鱼牌库和市场耗尽seed176（本节）。交叉按用户澄清可由多条完整局组成矩阵。**这是本地自验，不是独立审查通过，也不是多人认证或全部规则边界已验收。**
- seed176入口：`node scripts/e2e-natural.mjs --b3-case exhaustion`。固定164项UI选择及原始事件哈希保存在 `scripts/exhaustion-seed176.mjs`，不依赖scratch轨迹；浏览器只派发真实鼠标事件，不注入状态或调用引擎。Chrome 22聚合步、8检查、0失败：`/opt/data/cache/scratch/kelp-exhaustion-browser-attempt-Jca0Co.log`。第140步牌库0、市场4、饥饿5且未终局；141/142市场缩为3/2；151保留两骰12点；161三骰18点；163市场0、饥饿6且仍在ENERGY；164结束ENERGY，第七饥饿章胜，无后续行动。此局不覆盖“空市场开始下一次ENERGY”，不得宣称该边界已被自然验证。
- 浏览器在关键断点通过页面导出真实自然存档；逐步DOM事件日志 `kelp-B6-2026-11-15T00-09-38-800Z-422568-seed176-exhaustion-commands.jsonl`，终局导出 `kelp-save-seed-176-0b2a4f51-207f-40e3-a383-f1369b3a6747.json`。`node scripts/verify-natural-save.mjs <终局导出> --exhaustion --audit <DOM日志>`：164步动作逐字段与固定轨迹一致，完整事件规范化哈希 `15f7b300a0c86f251b49e783868add0d3916811bde7374bbef5d5fb52c552a75` 一致，164步浏览器消息均匹配，每步35骰/23鲨牌/24章牌/18块守恒；日志 `kelp-exhaustion-browser-verify-THuZEP.log`。
- `engine/fullgame-exhaustion.test.js` 首次GREEN `kelp-exhaustion-unit-W4Ky6J.log`；scratch测试副本在第163步故意模拟空市场即终局，断言按预期失败 `kelp-exhaustion-mutant-result-NNnu0k.log`，未注入生产引擎。固定动作数据与父代理发现的164命令逐字段核对 `kelp-exhaustion-fixed-plan-8nmboZ.log`；父代理原始发现及独立引擎重放 `kelp-exhaustion-discovery-1794699127-HANDOFF.md`、`kelp-exhaustion-discovery-1794699127-success-176-26-verified.json`。
- 父代理save-reload RED保留 `kelp-fullgame-parent-save-browser-enemok03.log` 和 `kelp-B6-2026-11-14T23-42-20-260Z-416309-seed10-save-reload-step-02.jpg`：截图显示HTML存在但图片和阶段未就绪，不能单凭此断言CPU为唯一原因。回归脚本等待新文档的完整加载与阶段信息，10秒增至60秒，超时记录文档状态和页面错误；不降低恢复断言。连续真实Chrome两次17检查0失败：`kelp-parent-save-rerun1-37iYx1.log`、`kelp-parent-save-rerun2-Dd8vpw.log`。
- 代表性学习及异色完整局回归通过：`kelp-exhaustion-b1-regression-MSLO8p.log`、`kelp-exhaustion-yellow-regression-rpODUW.log`；最终完整 `npm test` 456通过/0失败 `kelp-third-final-npm-5SdWkM.log`，Python 5通过 `kelp-third-final-python-SrogxA.log`。不改几何、牌面目录、生成器、AGENTS、依赖配置或平台脚本；未执行git写、提交、推送、部署或独立review。现在停止修改运行时，交父代理review。
- 相对第三大步起点manifest，9个既有文件修改、6个新增文件，无缺失及范围外文件：`kelp-third-final-scope-gWFoSY.log`；该清单核对后仅追加本行交接，范围未扩大。
## 32. 第三大步独立审查闭环（最终状态）

- 独立只读审查报告 `/opt/data/cache/scratch/kelp-fullgame-review-report-1794701928629757245.md`（证据目录同前缀目录名）：**必修 0 项**。审查员实跑完整 `npm test` 456/456、Python 5/5，独立真实 Chrome 复跑 save-reload（8 步 27 检查）与 exhaustion（22 步 8 检查）均 0 失败；21 份既有导出 + 7 份自建导出全部 `verify-natural-save.mjs --checkpoint` 离线重放通过；seed176 另用 `--exhaustion --audit` 核对 164 步动作、事件哈希与逐行消息；存档保护 3 类 scratch 变异均业务断言真红（非导入失败），另加真实第二标签页改档与 quota 写失败探针。
- 审查确认七项均在声明范围内成立，未发现构造注入、提前停、死断言、公开区伪造、存档泄密或坏档覆盖；`engine/kelp-engine.js` 与规则行为未改。父代理此前 save-reload 未就绪与 13 阶段 `--checkpoint` 漏参均未复现为代码缺陷。
- 非阻断 8 项中四项已在父代理层收敛（非规则层）：e2e 阶段标签由「Adventure永久留牌」改为「Adventure留牌（待使用牌可在自身时点使用）」，该局待使用牌实为 `shark-S4-3`「灵活」（timing 移动前）；所以**无时点永久静置仍只有构造单测覆盖**。`engine/fullgame-natural.test.js` 明示为候选轮转 fuzz，不称自然对局。`scripts/verify-natural-save.mjs` 审计增加日志长度断言。失败态「导出存档」提示改为「已导出槽位现存存档（不是当前内存状态）」。
- 仍为已声明缺口（非阻断）：`preview/game.js:133–146,315` 的存档冻结 UI 分支只由浏览器脚本覆盖，未进 `npm test`（删除冻结仍全绿）；访问 `?seed=N` 即占槽、存储不可写时新局启动即冻结，属 README 明文契约；`--to-gameover` 是脚本内贪心偏好，复现依赖同版本脚本与 UI 文案；`fullgame-exhaustion.test.js` 的 step 取自 state（仍经 `applyCommand` 校验，离线重放不补 step 亦通过）。
- 未覆盖范围不变：23 张鲨鱼逐牌 Chrome、多人/网络与权限、空市场后「下一次 ENERGY」边界、人工下载/选文件 GUI、其他浏览器或无 localStorage 环境。
- 收敛修复由父代理在非规则层完成（该轮 OpenCode 会话因 ChatGPT 订阅用量限制报 `subscription_sharing_usage_limit_exceeded` 未能执行），因此**不算独立复核**；修复后父代理复跑：完整 JS 456/456 与 Python 5/5（`kelp-final-closure-npm-*.log`、`kelp-final-closure-python-*.log`）、`--b3-case exhaustion` 22 步 8 检查、`--b3-case save-reload` 8 步 17 检查、`--b3-case yellow --to-gameover` 16 步 11 检查均 0 失败（同前缀日志），seed176 `--exhaustion --audit` 仍逐行匹配（164 步、事件哈希 `15f7b300…52a75`）。仍未提交、未推送、未部署。
