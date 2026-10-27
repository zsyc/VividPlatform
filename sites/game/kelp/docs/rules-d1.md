# D1 规则结算依据

规则来源：`/opt/data/reference/kelp13.txt`（Shark vs. Octopus，rulebook v1.3，只读）。页码指规则书页脚页码。
旧原型 `/opt/data/games/kelp-game.html` 不参与本文件，也不作为规则依据（理由见 `docs/SPIKE-engine.md`）。

本文件记录 `engine/kelp-engine.js` 中每条已实现规则：页码、命令、前置、状态变化、事件、对应测试名。
`engine/` 的任何结算都可以用「命令 + 初始状态」在 Node 原生测试里复现，不需要浏览器。

## 1. 引擎接口

| 导出 | 作用 | 约束 |
|---|---|---|
| `createGame(seed)` | 生成初始状态；`seed` 必须是 uint32 | 同 seed 初始状态 JSON 字节串完全一致 |
| `applyCommand(state, command)` | 结算一条命令，返回 `{ state, events }` | 不变更输入 state；非法命令返回 `COMMAND_REJECTED` 且返回状态与输入深度相等 |
| `getView(state, role)` | 角色视图（`'octopus'` / `'shark'`） | 只含该角色可见信息；视图内自带 `legalCommands`、`board.geometry`、`options` |

状态只含 JSON 值：`rng`（uint32，mulberry32）、`history`（命令记录，含 `rngBefore`/`rngAfter`）、`turn`、`phase`、`activeRole`、公开状态与章鱼私密状态。
随机性只经 `state.rng` 与命令参数消耗；`history` 从初始状态顺序重放后与当前状态 JSON 相同。

`phase` 取值：`octopus`、`shark-draw`、`shark-move`、`shark-actions`、`trap`、`confrontation`、`gameover`。

## 2. 结算表

### 2.1 四食物胜利

| 项 | 内容 |
|---|---|
| 页码 | p.9（Eat 流程）、p.10（"If you place a food block on the last spot on the Food Track, you win the game immediately."）、p.17（End of game · Octopus victory） |
| 命令 | `OCTOPUS_PLAY_CARD`，`cardId` 为 Eat 卡，`target.zoneId` 指向场上食物方块 |
| 前置 | 章鱼方块与该食物方块正交相邻；手牌有同名 Eat 卡；板边有备用贝壳 |
| 状态变化 | 食物与章鱼转 `revealed`；食物方块换成备用贝壳（揭示）；食物移入 `foodTrack`；Eat 卡进 `trash`；`foodTrack` 满 4 张 → `phase = 'gameover'`、`winner = 'octopus'`、`endReason = 'four-food'` |
| 事件 | `BLOCK_REVEALED`、`FOOD_EATEN`（`track = 4`）、`GAME_OVER`（`winner = 'octopus'`、`reason = 'four-food'`） |
| 测试名 | `四食物获胜` |

### 2.2 饥饿轨第七颗骰

| 项 | 内容 |
|---|---|
| 页码 | p.12（Hunger Track）、p.16（Energy 花费同样上饥饿轨）、p.17（Octopus victory · 鲨鱼力竭） |
| 命令 | `STRIKE`（目标为章鱼以外方块）；另 `CONFRONTATION_CHOICE` 逃脱结算也会放红骰 |
| 前置 | 骰池有红骰；骰子点数 ≥ 目标区域值；`shark.hunger` 已有 6 颗 |
| 状态变化 | 该红骰加入 `shark.hunger`；长度达到 7 → `phase = 'gameover'`、`winner = 'octopus'`、`endReason = 'exhausted'` |
| 事件 | `HUNGER_ADDED`（`count = 7`）、`GAME_OVER`（`winner = 'octopus'`、`reason = 'exhausted'`） |
| 测试名 | `饥饿到第七格失败` |

### 2.3 三张对峙牌

| 项 | 内容 |
|---|---|
| 页码 | p.14（打击章鱼立即进入对峙）、p.17（Confrontation：颜色匹配即鲨鱼胜利；逃脱后双方弃掉匹配色的牌；第三次对峙鲨鱼必定成功） |
| 命令 | `STRIKE`（目标为章鱼方块）→ `CONFRONTATION_CHOICE`（双方各一条，`role` + `color`） |
| 前置 | 红骰点数 ≥ 章鱼所在区域值；`confrontation.remaining[role]` 含所选颜色 |
| 状态变化 | 打击时建立 `confrontation`（`round`、`remaining` 各 3 色）并进入 `phase = 'confrontation'`；双方都选题后：颜色匹配 → `phase = 'gameover'`、`winner = 'shark'`、`endReason = 'confrontation'`；不匹配 → 双方 `remaining` 各删除「章鱼所选颜色」，`round + 1`，红骰上饥饿轨，`phase = 'shark-actions'`，剩余牌与次数保留到下一次打击；`round === 3` 时无论颜色是否匹配都判鲨鱼胜 |
| 事件 | `BLOCK_STRUCK`、`CONFRONTATION_STARTED`（`round`）、`CONFRONTATION_CHOSEN`、`CONFRONTATION_RESOLVED`（`outcome` 为 `'escape'` 或 `'shark-win'`）、`HUNGER_ADDED`、`GAME_OVER` |
| 测试名 | `三张对峙牌消耗与必胜` |

### 2.4 四种陷阱

共同部分：陷阱在鲨鱼 `SEARCH`/`STRIKE` 揭示时触发（p.14「If you trigger a trap, its effect comes into play」，陷阱定义见 p.11）。
触发后 `phase = 'trap'` 并产生 `TRAP_TRIGGERED`；章鱼用 `RESOLVE_TRAP` 提交选择，结算完成产生 `TRAP_RESOLVED` 并回到 `phase = 'shark-actions'`。

| 陷阱 | 页码 | 命令 | 前置 | 状态变化 | 事件 |
|---|---|---|---|---|---|
| 隐藏 2 个方块 | p.11（Hide 2 blocks） | `RESOLVE_TRAP` `choice.zoneIds`（≤2） | 目标是已揭示方块；不能是该陷阱方块自身 | 这些方块转 `hidden`；陷阱方块保持 `revealed` | `BLOCK_HIDDEN`（每条一个）、`TRAP_RESOLVED` |
| 弃 1 个水流 | p.11（Discard 1 Current） | `RESOLVE_TRAP` `choice.spaceId` | 场上有水流骰 | 该水流格清空，骰回骰袋 | `CURRENT_DISCARDED`（`count = 1`）、`TRAP_RESOLVED` |
| 弃至多 2 个水流 | p.11（Discard 2 Currents） | `RESOLVE_TRAP` `choice.spaceIds`（≤2） | 选中的格子都有水流骰且不重复 | 这些格子清空，骰回骰袋 | `CURRENT_DISCARDED`（`count` = 弃掉的颗数）、`TRAP_RESOLVED` |
| 鲨鱼回巢 | p.11（Move the Shark to a den） | `RESOLVE_TRAP` `choice.spaceId` | 目标是 4 个巢穴水流格之一 | 鲨鱼移动到该格、`facing = 'center'`；若该格被水流骰占据，先清空并回骰袋（p.11：四个巢穴都被占据时移除其中一个） | `SHARK_MOVED_TO_DEN`、必要时 `CURRENT_RETURNED`、`TRAP_RESOLVED` |

测试名：`四种陷阱效果`（同一测试内四段，分别覆盖上表四行与「陷阱方块不可自隐藏」「占据巢穴的水流骰须回袋」两条边界）。

### 2.5 搜索到章鱼

| 项 | 内容 |
|---|---|
| 页码 | p.14（Search：只揭示；「If you find the Octopus with a Search die, you now know their position. Apart from that, there is no effect.」）、p.15（搜索骰上成长轨） |
| 命令 | `SEARCH`（`dieId` + `zoneId`） |
| 前置 | 黄骰点数 ≥ 区域值；目标区域与鲨鱼所在水流格正交相邻；目标方块处于隐藏状态 |
| 状态变化 | 方块转 `revealed`；该黄骰移出骰池并进 `shark.growth`；不产生对峙、不结束对局、`shark.hunger` 不变 |
| 事件 | `BLOCK_SEARCHED`、`OCTOPUS_FOUND`；不产生 `CONFRONTATION_STARTED`/`GAME_OVER` |
| 测试名 | `鲨鱼搜索到章鱼` |

### 2.6 状态契约（非规则书条目）

| 项 | 内容 | 测试名 |
|---|---|---|
| 确定性初始化 | 同 seed 初始状态 JSON 字节串一致；不同 seed 不同 | `同 seed 初始状态字节串相同`、`不同 seed 初始状态不同` |
| JSON 状态 | 状态可 `JSON.stringify`/`parse` 往返；`rng` 为 uint32 | `状态只含 JSON 值且 rng 为 uint32` |
| 非法命令 | 返回 `COMMAND_REJECTED`，返回状态与输入 JSON 深度相等，输入 state 不被改变 | `非法命令返回 COMMAND_REJECTED 且状态深度相等`、`applyCommand 不变更输入状态` |
| 命令回放 | 从初始状态按 `history` 顺序重放，结果 JSON 与当前状态一致（≥12 条命令） | `序列化重放：12 条以上命令回放后状态一致` |
| 视图隔离 | 鲨鱼视图里隐藏方块只有 `{ zoneId, visibility }`；无 `blocks`、`rng`、`seed`、手牌、市场；`octopusZoneId` 仅在章鱼已揭示时给出 | `视图隔离：鲨鱼视图不泄漏隐藏方块与章鱼私密信息` |
| 合法命令 | `legalCommands` 由引擎给出，并自带支付费用与目标候选 | `合法命令自带候选，UI 不必复制规则判定` |

## 3. 事件清单

事件只描述已发生的规则事实，不含动画时长、CSS 类名、DOM 节点、坐标变换或渲染指令。

`TURN_STARTED`、`CARD_PLAYED`、`CARD_DISCARDED`、`CARD_LEARNED`、`CARD_RECALLED`、`CARDS_DRAWN`、`DISCARD_RESHUFFLED`、`BLOCK_REVEALED`、`BLOCK_HIDDEN`、`BLOCK_GAINED`、`BLOCK_EXCHANGED_OUT`、`BLOCKS_SWAPPED`、`FOOD_EATEN`、`FOOD_EFFECT_USED`、`HAND_SIZE_INCREASED`、`DICE_ROLLED`、`DICE_REROLLED`、`CURRENT_PLACED`、`CURRENT_DISCARDED`、`CURRENT_RETURNED`、`SHARK_MOVED`、`SHARK_MOVED_TO_DEN`、`BLOCK_SEARCHED`、`BLOCK_STRUCK`、`OCTOPUS_FOUND`、`TRAP_TRIGGERED`、`TRAP_RESOLVED`、`TRAP_NO_EFFECT`、`GROWTH_DIE_PLACED`、`GROWTH_DIE_TO_BAG`、`GROWTH_TILE_FLIPPED`、`HUNGER_ADDED`、`CONFRONTATION_STARTED`、`CONFRONTATION_CHOSEN`、`CONFRONTATION_RESOLVED`、`ENERGY_STORED`、`GAME_OVER`、`COMMAND_REJECTED`。

## 4. D1 解读（规则书未逐条公布的部分）

以下条目是 D1 的实现选择，登记在此以便评审逐条核对；它们不改变规则书已写明的结算。

| 项 | D1 选择 | 依据 |
|---|---|---|
| 章鱼卡表 | 只实现规则书点名的卡：`Hide`、`Fast Learning`、`Sharp Senses`、`Nimble Dodge` 与 4 张 `Eat` 卡 | p.5、p.8、p.9、p.10、p.19 点名的卡；完整 24 张牌面未在规则书公布 |
| 章鱼卡费用 | `Hide` 0、`Fast Learning` 0（起始卡）、`Sharp Senses` 1、`Nimble Dodge` 1、`Eat` 0 | p.7「The cost varies between 0-3」未逐张列出，按最低可用档位取值 |
| 骰面 | 蓝色水流骰 1–3；黄色搜索骰 1–6；红色打击骰 1–6 | p.4 水流格标 1/2/3；p.13「values run from higher to lower」；p.14 区域值 4+/5+ |
| 骰袋空时的抽骰 | 按 `cur-0…cur-15` 顺序取场上的水流骰回袋，直到够抽 | p.17 FAQ「Draw & Roll：remove Current dice of your choice」；选择顺序交给引擎以外会引入策略，D1 固定顺序以保证可回放 |
| 打击陷阱的结算顺序 | 先把红骰放上饥饿轨，再结算陷阱 | p.14「After a lost confrontation or a strike against another block, any used red dice are placed on the bottom empty space on the Hunger Track immediately」 |
| 对峙状态保留 | 逃脱后 `confrontation.active = false`，`remaining` 与 `round` 保留到下一次打击 | p.17「On the next confrontation…」「On the third confrontation, the Shark definitely succeeds」 |
| 区域值 | 中央 2+；四个海藻区 4+；四个岩礁角区 5+ | p.4 版图解剖图（`/opt/data/reference/page4.png`）；DESIGN.md §2.1 |
| 水流格顺序 | 16 格固定阅读顺序，巢穴格落在序位 0/4/8/12 | p.4 巢穴位于岩礁区；DESIGN.md §2.1 |
| 范围外 | `Energy` 买牌（p.16）与 23 张鲨鱼卡不在 D1 §3 结算集内；饥饿轨目前只经打击与对峙逃脱累积 | plans/D1.md §3 结算集 |

## 5. 复现命令

```sh
cd /opt/data/projects/VividPlatform/sites/game/kelp
node --test engine/kelp-engine.test.js
node scripts/check-engine-boundaries.mjs
```

命名规则测试：

```sh
node --test --test-name-pattern="四食物|第七格|对峙|陷阱|搜索到章鱼" engine/kelp-engine.test.js
```

验收记录（测试输出、边界扫描、变异检查）在 `reviews/d1-phase2-4-test.log`、`reviews/d1-phase2-4-boundaries.log`、`reviews/d1-phase2-4-mutation.log`。
