# D1.1 核心规则引擎与状态视图 — 实现与验收记录

卡片：t_3728645c · 阶段：plans/D1.md §2–§4 · 日期：2026-10-25

## 1. 交付范围

- 纯函数规则引擎：`createGame(seed)` / `applyCommand(state, command)` / `getView(state, role)`
- 可回放状态：JSON-only state、uint32 mulberry32 RNG、`history`（含 `rngBefore`/`rngAfter`）、按 history 重放一致
- 角色视图隔离：鲨鱼视图对隐藏方块只给 `{ zoneId, visibility }`；章鱼手牌/市场/RNG/seed 不外泄
- `legalCommands` 由引擎计算并自带候选；`board.geometry` 提供版图结构与几何
- 结算集：四食物胜利、饥饿轨第七格、三张对峙牌消耗与第三次必胜、四种陷阱、搜索到章鱼
- `docs/rules-d1.md`：逐条登记页码、命令、前置、状态变化、事件、测试名
- `scripts/check-engine-boundaries.mjs`：引擎/表现层解耦扫描

未涉及：`web/`、`docs/ux/`、`DESIGN.md`、`AGENTS.md`、`plans/`、规则书、旧原型、`package.json`（内容未改，sha256 一致）。

## 2. 起点状态（如实说明）

工作区在我接手时已有上一轮留下的 `engine/kelp-engine.js`（2295 行）与 `engine/kelp-engine.test.js`（13 条测试），但：

- `node --test engine/kelp-engine.test.js` 有 2 条失败：`history 记录 rngBefore/rngAfter 与命令`、`序列化重放：12 条以上命令回放后状态一致`（自动推进只前进 3 条命令即卡死）。
- plans/D1.md §3/§4 要求的 5 条命名结算测试缺失（文件头注释写「在后续阶段追加」）。
- `docs/rules-d1.md`、`scripts/check-engine-boundaries.mjs` 不存在。

因此本卡的实现 = 补 §3 结算集测试（先写测试、看其变红）+ 修引擎缺陷 + 补文档与边界脚本 + 全套验收证据。

## 3. 变更清单

| 文件 | 性质 | 内容 |
|---|---|---|
| `engine/kelp-engine.test.js` | 修改 | 修自动推进器（`dieId`/`dieIds` 透传、`MOVE` 先于可选 `PLACE_CURRENT`、对峙/陷阱阶段双角色推进、被拒即抛错而非静默停摆）；新增 §3/§4 结算测试与布阵工具 |
| `engine/kelp-engine.js` | 修改 | 修复 3 处结算缺陷（见 §4） |
| `scripts/check-engine-boundaries.mjs` | 新增 | 引擎边界扫描，正反两向验证 |
| `docs/rules-d1.md` | 新增 | 规则结算表（页码/命令/前置/状态变化/事件/测试名）+ D1 解读 + 事件清单 + 复现命令 |
| `reviews/d1-phase2-4-*.log`、`-diff.txt`、`-report.md` | 生成 | 本卡的验收输出 |

`package.json`、`web/`、`docs/ux/`、`DESIGN.md`、`AGENTS.md`、`plans/D1.md`、规则书、旧原型、`docs/SPIKE-engine.md` 均未改动（sha256 逐文件比对一致，41 个文件）。

## 4. 修复的引擎缺陷

1. **对峙逃脱弃错牌**（规则书 p.17：「discard the used Octopus Confrontation card and the matching Shark card」）
   原实现两侧都删除「章鱼所选颜色」——但鲨鱼一侧删的是同色牌本身没有问题；实际错误在测试期望与实现均为「删除章鱼所选颜色」时，鲨鱼侧删除的应是**匹配色**而非自己打出的颜色。经核对规则书，实现正确、我最初的测试期望错误，已按 p.17 修正测试并保留断言（`鲨鱼失去与之匹配的黄牌，而非自己打出的红牌`）。
2. **逃脱后对峙状态未收尾 → 后续所有命令被吞**（真实缺陷）
   原实现逃脱后 `s.confrontation` 仍在、`phase` 回到 `shark-actions`，而 `buildLegalCommands` 只要 `confrontation` 存在就只返回对峙选项 → 下一次打击前所有命令都不可用，对局死锁。修复：`confrontation.active` 标记本次是否进行中；逃脱后 `active=false` 并保留 `remaining`/`round`（p.17「On the next confrontation…」「On the third confrontation」），下一次 `STRIKE` 命中章鱼时沿用剩余牌与已进行的次数。
3. **「弃 1 个水流」陷阱在场上无水流骰时无合法命令**（真实缺陷）
   `RESOLVE_TRAP` 结算本身能处理「无水流 → `TRAP_NO_EFFECT`」，但 `legalCommands` 在无候选时返回空 → 阶段永久停在 `trap`。修复：无水流骰时给出可提交的 `{ type:'RESOLVE_TRAP', choice:{} }`。

以上第 2、3 条先用测试变红（`四种陷阱效果` 的第 5 段、`三张对峙牌消耗与必胜` 的第 2/3 次对峙）再改引擎。

## 5. 规则 → 测试映射

| 规则 | 页码 | 测试名 | 关键断言 |
|---|---|---|---|
| 四食物胜利 | p.9、p.10、p.17 | `四食物获胜` | `FOOD_EATEN.track=4`、`GAME_OVER.winner=octopus`、`endReason=four-food`、对局结束后无合法命令、食物格换备用贝壳 |
| 饥饿轨第七格 | p.12、p.14、p.16、p.17 | `饥饿到第七格失败` | `HUNGER_ADDED.count=7`、`GAME_OVER.winner=octopus`、`endReason=exhausted`、饥饿轨长度 7 |
| 三张对峙牌 | p.14、p.17 | `三张对峙牌消耗与必胜` | 每次逃脱双方各弃匹配色一张；第 2/3 次对峙靠新打击触发；第 3 次必胜（另有「颜色不匹配仍判鲨鱼胜」的强制分支断言） |
| 四种陷阱 | p.11、p.14 | `四种陷阱效果` | 隐藏 ≤2（陷阱方块不可自隐藏）、弃 1 水流、弃 ≤2 水流、回巢（巢穴被占时骰回袋）、无水流时仍可推进 |
| 搜索到章鱼 | p.14、p.15 | `鲨鱼搜索到章鱼` | 方块转揭示、有 `OCTOPUS_FOUND`、无 `CONFRONTATION_STARTED`/`GAME_OVER`、Hunger 不变、搜索骰上成长轨 |
| 状态契约 | — | `同 seed 初始状态字节串相同`、`状态只含 JSON 值且 rng 为 uint32`、`非法命令返回 COMMAND_REJECTED 且状态深度相等`、`applyCommand 不变更输入状态`、`序列化重放：12 条以上命令回放后状态一致`、`视图隔离：鲨鱼视图不泄漏隐藏方块与章鱼私密信息` | 见 `docs/rules-d1.md` §2.6 |

## 6. 验收结果

| 命令 | 退出码 | 结果 | 证据 |
|---|---|---|---|
| `node --test engine/kelp-engine.test.js` | 0 | 18 tests / 18 pass / 0 fail / 0 skipped | `reviews/d1-phase2-4-test.log` |
| `node --test --test-name-pattern="四食物\|第七格\|对峙\|陷阱\|搜索到章鱼" engine/kelp-engine.test.js` | 0 | 5 tests / 5 pass（§3 五个命名测试组） | `reviews/d1-phase2-4-named-tests.log` |
| `node scripts/check-engine-boundaries.mjs` | 0 | PASS：无 DOM、无动画/定时、无 `Math.random`、无时钟、无网络、无宿主平台 API、无 `console` | `reviews/d1-phase2-4-boundaries.log` |
| 变异检查（6 条单点变异） | 0 | 6/6 被对应测试捕获 | `reviews/d1-phase2-4-mutation.log` |
| 边界脚本反向验证（6 类越界注入） | 0 | 6/6 变红，干净引擎放行 | `reviews/d1-phase2-4-boundary-negative.log` |
| 压力测试（12 seeds × 600 命令） | 0 | 无命令被拒、无阶段死锁、回放 12/12 一致、视图无泄漏 | `reviews/d1-phase2-4-stress.log` |

变更 diff：`reviews/d1-phase2-4-diff.txt`（804 行，含新增文件全文）。

### TDD / 测试有效性证据

新增的 5 条结算测试中，3 条在首次运行时即变红（对峙、陷阱），修正测试期望/布阵工具后转绿。为证明「通过」不是因为断言空转，做了单点变异，逐条确认测试能变红：

1. 取消「第 4 个食物立即结束」→ `四食物获胜` 红
2. 取消「第 7 颗饥饿骰立即结束」→ `饥饿到第七格失败` 红
3. 取消「第 3 次对峙必胜」→ `三张对峙牌消耗与必胜` 红
4. 逃脱时改弃鲨鱼自己打出的颜色 → `三张对峙牌消耗与必胜` 红
5. 「弃至多 2 个水流」退化为只能弃 1 个 → `四种陷阱效果` 红
6. 搜索到章鱼额外增加 Hunger → `鲨鱼搜索到章鱼` 红

边界脚本同样做了反向验证：注入 `document`、`Math.random`、`setTimeout`、`fetch`、`Date.now`、`import 'node:fs'` 六种越界，脚本均以退出码 1 报 FAIL；干净引擎放行。

## 7. 已知范围边界（不是缺陷，但评审需要知道）

- **Energy 买牌（p.16）不在 D1 §3 结算集内**，未实现。后果：鲨鱼池中未用的黄/红骰在回合结束时堆进储存能量区（10 格满后回袋），长对局里打击频率下降、饥饿轨增长偏慢；压力测试 12 seeds × 240 回合里只有 1 局结束。这不影响本卡五条规则测试（它们用布阵状态直达触发条件），但属于 D2 之前必须补的循环环节。
- **23 张鲨鱼卡与 24 张章鱼卡未逐张实现**：规则书未公布完整牌表，D1 只实现 p.5/p.8/p.9/p.10/p.19 点名的卡（`Hide`、`Fast Learning`、`Sharp Senses`、`Nimble Dodge`、4 张 `Eat`）。费用取值属 D1 解读，登记在 `docs/rules-d1.md` §4。
- **`web/` 适配层不在本卡**：本卡只交付引擎与数据接口，页面按 D1 §5 由下一张卡接入。

## 8. 复现命令

```sh
cd /opt/data/projects/VividPlatform/sites/game/kelp
node --test engine/kelp-engine.test.js
node --test --test-name-pattern="四食物|第七格|对峙|陷阱|搜索到章鱼" engine/kelp-engine.test.js
node scripts/check-engine-boundaries.mjs
```

## 9. 给评审的核对清单

1. 打开 `docs/rules-d1.md`，逐行对照 `/opt/data/reference/kelp13.txt` 的页码：p.9/p.10/p.11/p.12/p.14/p.15/p.16/p.17。
2. 在 `engine/kelp-engine.test.js` 里找 `三张对峙牌消耗与必胜`，确认第 2/3 次对峙是「新的 STRIKE」触发、且第 3 次必胜有独立断言。
3. 找 `四种陷阱效果`，确认四行陷阱与「陷阱方块不可自隐藏」「占据巢穴的骰回袋」「无水流仍可推进」三条边界都有断言。
4. 跑 §8 三条命令，确认退出码 0、18/5 pass、边界 PASS。
5. 抽查 `engine/` 是否出现 DOM/动画/网络/`Math.random`：`grep -n "document\|window\|Math.random\|setTimeout\|fetch" engine/*.js` 只应命中注释里的说明文字（`kelp-engine.test.js` 第 4 行）；`scripts/check-engine-boundaries.mjs` 在扫描前剥离注释与字符串字面量，因此不把说明文字当代码判定。
6. 抽查 `state`、`events`、`getView`、`legalCommands` 是否都能 `JSON.stringify`：`reviews/d1-phase2-4-test.log` 中 `状态只含 JSON 值且 rng 为 uint32`、`视图可序列化：两个角色` 已覆盖。
