# Kelp 批次 A：47 张实体牌证据契约

> 阶段 2B 官方原文独立盲审更新（`graph-26` / `kelp-day-v15-graph-26-blind-review`）：依据实拍牌面照片与官方原文对照闭环 24 章鱼 + 23 鲨鱼全部单牌定案——① `O1-2` 校名为「**隐蔽伪装**」、`O2-5` 校名为「**故作伎俩**」，全目录 `namePending` 清零（`B5-1` / `2B-1`）；② 章鱼手牌出牌前置完整可行性过滤（`B5-2`）与南非鲍鱼可选学习 0 剩余项不再输出 `CONTINUE_LEARNING`（`B5-3`）；③ `Adventure`（`S3-5`）留作待使用仅保留一次性牌面效果、激活不再从供应获骰（`B6-1`）；④ 鲨鱼购牌/冒险拿骰遇供应部分缺骰时仅取 `0..N` 现存骰、缺货不阻断，`Hungry`（`S2-5`/`S4-4`）袋空时即使 `available` 仍可回收场上水流骰（`2B-4`）；⑤ `Hostile`（`S3-3`）改为鲨鱼回合内任意时机手动触发 `SHARK_HOSTILE`，最后 1 对仍受保护（`B6-2`）；⑥ `Fraud`（`S2-2`）搜索揭示非中央章鱼时进入可选询问窗口 `phase:'fraud'`（`SHARK_FRAUD` 交换 / `SHARK_SKIP_FRAUD` 放弃并保留可用， `B6-3`）；⑦ `Swift`（`S2-4`/`S4-2`）两段合法普通移动允许跨中间空水流格各自严格递减，跨段无需继续递减（`B6-4` / `2B-2`）；⑧ `Vigilant`（`S1-2`/`S2-6`）保存的骰子可在后续回合无暂存行动且购刷前通过 `SHARK_VIGILANT_STORE_ENERGY` 移入储能区（`2B-3`）。
>
> 鲨鱼市场 checkpoint（graph24）：23张鲨鱼实体已作为真实运行时牌进入4市场+19牌库；35颗骰按初始11+供应24（青8/黄7/红9）守恒，购买从供应移入袋。蓝/黄/红骰均为标准六面 1–6（kelp13.txt:42；初始袋仍7蓝/3黄/1红）。Reactive/Vigilant/Daring/Hungry/Relentless/Observant/Agile/Swift确定子集、Ruthless、S1-4已绑定；Fraud（搜索揭示章鱼自动换中央块 → 已于 `graph-26` 升级为可选询问窗口）、Hostile（购买立即移除 → 已于 `graph-26` 升级为手动主动激活）、Cunning（窗口内交换两骰点数）与 Adventure（能量期间抽牌库顶，拿骰或留待使用）已实现。Swift 与 47 张牌全部边界已在阶段 2B 盲审闭环。marketDataComplete=true只表示实体齐全；全 47 张经阶段 2A + 2B 官方独立盲审验证。以下更早批次记录保留为历史。
>
> B7-B12运行时更新（graph22）：O2-6、O2-5、O2-8、O2-7、O3-1、O3-2、O3-3、O3-4 全部标为 `complete-local`（实现批次标签，章鱼24整合独立复核已通过）。O2-7按用户裁定在学满两项后任意子集隐藏本次所得块；O3-1按用户裁定只可选择当前隐藏陷阱，先揭示再任意交换。当前24/24张牌效及整合已验收；graph21及更旧拒绝。以下B6记录为历史。
>
> B6运行时更新（graph21，状态结构不变）：`octopus-O2-3` 标为 `b6-implemented`（本地实现，待独立复核）；零费隐藏恰好两个已揭示块后，仅这两个刚藏实体进入既有 `pendingShuffle` 双角色混洗。实现按目录 `effect.after.type==='shuffle'` 衔接，不新增牌号特判或状态字段；O2-5等仍未实现。graph20及更旧拒绝。以下B5记录为历史。
>
> B5子集运行时更新（graph21）：`octopus-O2-2` 与 `octopus-O2-4` 标为 `b5-implemented`（本地实现，待独立复核）；隐藏1或2块分别接可选真实废弃或恰抽1张。`octopus-O2-1` 依据用户裁定（消息 `1571034571909107824`）实现为 `b5-implemented`：海藻区至少有一个已揭示方块才可打出，隐藏四个海藻区全部已揭示块后把本卡直接放入公开废弃区；零目标不可打出，不可仅自废弃。该“零目标不允许”是**用户裁定**，不是规则书原文明示。graph20旧档拒绝；本次未新增状态字段，保持graph21。以下B4记录为历史。
>
> B4运行时更新（graph20）：`octopus-O3-5`、`octopus-O3-6`、`octopus-O3-7`、`octopus-O3-8` 分别标记 `b4-complete`；四实体已有市场学习至进食及食物效果的自然Chrome分项验证，seed3自然Chrome已达第四食物终局。鲍鱼分步加入步骤token，graph19旧档拒绝；独立审查发现的可选学习候选遗漏已修复，待聚焦复核。不改47张静态牌面证据，不宣称其余牌效、鲨鱼市场或完整整局完成。
>
> B3运行时更新（graph19）：`octopus-O1-1` 与 `octopus-O1-8` 为两个独立的 `b3-complete` 实体，各费用2，按支付后状态选择两不同隐藏块，经章鱼两次盲抽和鲨鱼两次指定空位放回。黄色对峙策略也采用相同流程。两实体及黄色策略各有自然Chrome路径；本地验证完成，B2+B3独立联合复核尚待安排。起始8实体均已有本地验证，不代表其余16张、四食物完整链或鲨鱼市场已完成。以下批次A/B1/B2运行时状态均为历史记录；47张静态牌面和证据未改变。
>
> B1运行时更新：本文件下述“未接入/未修复”均保留为批次A历史快照。当前引擎以24张章鱼实体初始化，O1-5快速学习完成费用1→强制逐项Learn2→本次所得可选置顶；鲨鱼23张仍未接入。47张牌面/verified断言不变；目录batch A的runtimeApplied=false及not-integrated是原审计元数据，不代表当前支持状态。当前可执行性只看引擎cardView.runtimeSupport：b1-complete、b2-complete、existing-mechanism、not-implemented；后者依法可学但不能执行。B1不声称起始8或24张完整可玩，也不新增验收四食物完整链。
>
> B2运行时更新（graph-18）：以下五个起始实体已完整验收，`runtimeSupport` 返回 `b2-complete`——
>
> | 实体 | 牌名 | 费用 | 已完成行为 | 排他边界 |
> |---|---|---|---|---|
> | octopus-O1-2 | 隐蔽伪装 | 0 | 恰好隐藏两个不同已揭示方块；不足两块时不出现在合法行动 | 不实现混洗或隐藏后抽牌 |
> | octopus-O1-3 | 灵活躲避 | 1 | 独立实体支付1，正交交换保持各自可见状态 | 不新增额外步骤，不合并同名副本 |
> | octopus-O1-4 | 灵活躲避 | 1 | 同上，独立副本各自验收 | 同上 |
> | octopus-O1-6 | 全新战术 | 1 | 强制Learn1后可选废弃手牌/弃牌一牌（含刚获得），排除来源自身；可显式跳过 | 不实现Learn3变体，不改变Eat上限 |
> | octopus-O1-7 | 融入环境 | 0 | 藏1后仅本次刚隐藏方块可与正交邻块交换，或显式跳过；隐藏不可撤销 | 不实现后续混洗 |
>
> 其余章鱼实体仍为 `not-implemented` 或 `existing-mechanism`；O1-1/O1-8（瞒天过海）留待B3。本表不改变任何牌面/证据字段，只记录引擎当前可执行范围。

## 范围与来源

本批仅完成静态目录与核对测试，**没有接入引擎，没有修复自然牌库或任何运行时牌效**。
`engine/card-catalog.js` 为零依赖 ESM，导出深冻结的 `CARD_CATALOG`、`CATALOG_CONTRACT`。
不读取这些来源文件才可使用目录；以下路径只是证据定位，不是运行依赖。

| 代号 | 来源 |
|---|---|
| O-photo | `/opt/data/cache/documents/native-inputs/7f352b4c8d05517e4c97d56ada40c17318a649ca66ad91ea28191fd3ffcbae78/img_0640e75af15f.jpeg` |
| S-photo | `/opt/data/cache/documents/native-inputs/d6f906103ad1b62a794d36e0d1e48b957df6162c3885d87f816c6cd2b3847c2c/img_ba49e51e9566.jpeg` |
| spec | `/opt/data/cache/scratch/kelp-card-spec-draft.md`（标题残留“待确认”；本批授权附件明确已核实、已批准） |
| user-confirmation | 用户消息 `1570250382846988401`，本批授权附件再次确认8张起始及S4-3恰青黄 |
| rulebook | `/opt/data/reference/kelp13.txt` v1.3；197–203归堆、218–225开局、378–386交换/混洗、414–436学习、439–451进食、1137–1140敏锐感官FAQ |
| user-ruling | `HANDOFF.md` §2.7及spec L88：鲍鱼沿用“至多3”，不将裁定伪装成中文印刷牌文 |

本轮已实际打开两张照片并逐项与已批准规格对照。照片缓存可能失效；下表保留全部47张转写，唯一身份使用照片定位，不以英文牌名或同名合并。
`text` 保留中文牌文，合并换行、规范数字和标点；不声称是排版/字形的逐像素复刻。O1-2 / O2-5 / O3-2 牌名已由实体牌面图（2B）确认，26 项盲审细则（2A + 2B）已全部裁定落地。

## 字段及核实语义

- `physicalId` = 阵营 + `photoPosition`；`faction`、`starter`、`pile`独立。起始牌的pile为`starter`，不是将其塞入学习市场等堆。
- `revealCost` / `energyCost`：`{type:'printed',value:N}`；0为合法印刷0。食物是`{type:'not-printed'}`，**无value字段，不代表免费**。进食另有相邻、持有对应牌及揭示要求，见`CATALOG_CONTRACT.foodUse`和rulebook 439–451。
- `grantedDice`：`printed`附colors数组，保留重复；冒险是已核实`none`附空数组，不是未知。青=`current`，黄=`search`，红=`strike`。
- `printedTiming`：印刷文字原样保留，不映射/覆盖成代码phase。凶狠是已核实`{type:'none',text:null}`；`effect:{type:'none'}`与未知不同。章鱼无鲨鱼时点字段，不补虚构时点。
- `mechanismId`只映射现有源码标识（下面单列来源）；无可信对应时为null，核实状态`unmapped`，不猜英文原名。`effect.type`等为本目录的描述性参数键，**不是英文牌名、不是执行器、不是可用命令**。通用占位`hide`不等于多块隐藏等实物机制，故不硬映射。
- 每张`evidence`包含照片路径/位置及spec精确行号；有用户裁定或FAQ的另有来源。`verification`逐字段记录status与sources；效应`verified`表示**牌面参数核实**，不表示复杂边界或运行时已实现。
- 下表所有行，除标注待确认处，名称、费用、骰子、时点、归属和牌面参数均为`verified`。未知见`unknowns`，不得变成0/免费/无效果。名称待确认为`nameStatus:'pending-glyph'`；无映射不是规则未知。
- **全47张的实现状态统一为** `catalog:'recorded', runtime:'not-integrated'`。`rules:'not-assessed'`，仅两张矫健为`pending-boundaries`。既有引擎已有同名子集，不据此把本批实体标为已支持。

## 章鱼24张（每行独立实体）

来源列的定位均为O-photo同行列，spec L号为独立交叉核对；费用是揭示费用。表中“可”均为可选后续，不吞成必做或省略。

| physicalId / 照片定位 | 名称 | starter / pile | 费用 | 牌文转写与结构化参数契约 | 来源/例外 |
|---|---|---|---|---|---|
| octopus-O1-1 / O1-1 | 瞒天过海 | 是 / starter | 印刷2 | 混洗2个隐藏方块。shuffle count=2，target=hidden-blocks | spec L46 |
| octopus-O1-2 / O1-2 | 隐蔽伪装 | 是 / starter | 印刷0 | 隐藏2个方块。hide count=2 | spec L47；2B 实体图已确认（隐蔽伪装） |
| octopus-O1-3 / O1-3 | 灵活躲避 | 是 / starter | 印刷1 | 交换2个相邻的方块。swap pairs=1，adjacent=true | spec L48 |
| octopus-O1-4 / O1-4 | 灵活躲避 | 是 / starter | 印刷1 | 交换2个相邻的方块。swap pairs=1，adjacent=true；独立副本 | spec L49 |
| octopus-O1-5 / O1-5 | 快速学习 | 是 / starter | 印刷1 | 学习2。如果你获得任意卡牌，你可以将其中1张放到你的抽牌堆顶。amount=2、mustComplete=true；after可选置顶本次所得1牌 | spec L50；用户Learn2学满 |
| octopus-O1-6 / O1-6 | 全新战术 | 是 / starter | 印刷1 | 学习1。然后你可以废弃你手牌或弃牌堆中的1张卡牌。amount=1；after可选trash 1 from hand/discard | spec L51 |
| octopus-O1-7 / O1-7 | 融入环境 | 是 / starter | 印刷0 | 隐藏1个方块。然后你可以用一个相邻方块交换它。hide 1；after可选交换该块、adjacent=true | spec L52 |
| octopus-O1-8 / O1-8 | 瞒天过海 | 是 / starter | 印刷2 | 混洗2个隐藏方块。shuffle count=2，target=hidden-blocks；独立副本 | spec L53 |
| octopus-O2-1 / O2-1 | 隐入海藻 | 否 / hide | 印刷0 | 隐藏海藻区域中所有揭示的方块，然后废弃本卡牌。hide all-revealed-kelp-blocks → trash-self | spec L54 |
| octopus-O2-2 / O2-2 | 光线把戏 | 否 / hide | 印刷0 | 隐藏1个或2个方块。然后你可以废弃你手牌或弃牌堆中的1张卡牌。hide min1/max2 → 可选trash 1 hand/discard | spec L55 |
| octopus-O2-3 / O2-3 | 遁入暗影 | 否 / hide | 印刷0 | 隐藏2个方块，然后将它们一同混洗。hide 2 → shuffle those-two-blocks | spec L56 |
| octopus-O2-4 / O2-4 | 眼皮底下 | 否 / hide | 印刷0 | 隐藏1个或2个方块。然后你可以抽取1张卡牌。hide min1/max2 → 可选draw 1 | spec L57 |
| octopus-O2-5 / O2-5 | 故作伎俩 | 否 / learn | 印刷1 | 学习1。如果你揭示了陷阱作为揭示费用，改为学习3。amount=1；ifRevealCostIncludedTrap=3，不是检查任意已揭示陷阱 | spec L58；2B 实体图已确认（故作伎俩） |
| octopus-O2-6 / O2-6 | 敏锐感官 | 否 / learn | 印刷2 | 学习2。如果你获得了任意卡牌，你可以将其中1张加入你的手牌（进食卡牌除外）。amount=2、mustComplete=true；after可选to-hand 1 non-eat-cards-gained-this-effect | spec L59；FAQ1137–1140；Eat仍可学习 |
| octopus-O2-7 / O2-7 | 足智多谋 | 否 / learn | 印刷1 | 学习2。如果你获得了任意方块，可以在将它们放置入场后隐藏它们。amount=2；after可选hide blocks-gained-and-placed-this-effect | spec L60 |
| octopus-O2-8 / O2-8 | 诡计多端 | 否 / learn | 印刷2 | 学习3。然后你可以废弃你手牌或弃牌堆中的1张卡牌。amount=3 → 可选trash 1 hand/discard | spec L61 |
| octopus-O3-1 / O3-1 | 这是陷阱！ | 否 / move | 印刷0 | 揭示一个陷阱，然后将其和任意一个其他方块交换。它们不需要相邻。reveal-trap 1 → swap that-trap-and-any-other-block，adjacent=false | spec L62 |
| octopus-O3-2 / O3-2 | 突然闪避 | 否 / move | 印刷2 | 交换任意2个相邻方块，然后交换任意2个相邻方块。swap pairs=2、sequential=true、adjacent=true | spec L63；2B 实体图已确认（突然闪避）；是否同块参与不由目录执行 |
| octopus-O3-3 / O3-3 | 墨汁云雾 | 否 / move | 印刷3 | 揭示章鱼（如果其尚未揭示），然后将其隐藏并和任意2个隐藏方块一同混洗。reveal-octopus-if-hidden → hide-octopus → shuffle includeOctopus + otherHiddenBlocks=2 | spec L64 |
| octopus-O3-4 / O3-4 | 铤而走险 | 否 / move | 印刷2 | 将任意2个隐藏方块和中央区域中的方块一同混洗。shuffle hiddenBlocks=2、includeCentralBlock=true | spec L65 |
| octopus-O3-5 / O3-5 | 南非龙虾 | 否 / eat | 未印数字栏 | 进食时：废弃本卡牌。激活时：隐藏所有方块。onEat=trash-self；activation hide all-blocks | spec L66；进食条件另见规则书 |
| octopus-O3-6 / O3-6 | 海螺 | 否 / eat | 未印数字栏 | 进食时：废弃本卡牌。激活时：找出你的1张卡牌并将其加入自己的手牌。activation retrieve-own-card 1 to hand | spec L67；既有不可取消裁定不变 |
| octopus-O3-7 / O3-7 | 南非鲍鱼 | 否 / eat | 未印数字栏 | 进食时：废弃本卡牌。激活时：学习3。printedAmount=3；用户裁定min=0/max=3、optional=true、quantitySource=user-ruling | spec L68、L88；牌面与裁定分开 |
| octopus-O3-8 / O3-8 | 红黄道蟹 | 否 / eat | 未印数字栏 | 进食时：废弃本卡牌。激活时：将手牌上限标记翻至5。抽取卡牌到你的手牌上限。activation set-hand-limit-and-draw limit=5 | spec L69 |

O1整排8张均由用户确认是全部起始。开局数据契约：单独取O1-5；其余7张洗抽3；手4、抽牌堆4。**该契约没有应用到createGame**。24张构成恰8+4+4+4+4，两张灵活躲避、两张瞒天过海均独立ID。

## 鲨鱼23张（全部starter=false，pile=shark-deck）

来源定位均为S-photo同行列。费用为energyCost，所有行均印刷数字；青黄红分别对应current/search/strike。时点栏是印刷文字，不是引擎支持承诺。

| physicalId / 照片定位 | 名称 | 费用 | grantedDice | printedTiming | 牌文与参数契约 | 来源/例外 |
|---|---|---|---|---|---|---|
| shark-S1-1 / S1-1 | 反应 | 8 | 黄红 | 掷骰前 | 将2个骰子放回袋子中，然后选择1个用于替代的骰子。returnCount=2、chooseCount=1 | spec L14 |
| shark-S1-2 / S1-2 | 警觉 | 7 | 青黄 | 抽取和掷骰期间 | 保存一个骰子以供之后的回合中使用（在你通常抽取的骰子之外）。count=1、extra-in-later-turn；2B-3 次回合转入储能区（storedEnergy） | spec L15；2B-3 定案 |
| shark-S1-3 / S1-3 | 勇猛 | 7 | 红 | 抽取和掷骰期间 | 将你骰池中的任意一个骰子移动到饥饿记录条上，并将一个袭击骰子转至6。hungerSource=pool、hungerCount=1、strikeValue=6 | spec L16 |
| shark-S1-4 / S1-4 | 凶狠 | 10 | 红红 | 无时点栏（none） | 无效果。effect.type=none；不是未知效果；重复红骰保留 | spec L17 |
| shark-S1-5 / S1-5 | 敏锐 | 4 | 黄 | 搜索/袭击期间 | 忽略一个陷阱的效果。ignore-trap count=1 | spec L18 |
| shark-S1-6 / S1-6 | 残忍 | 6 | 黄 | 抽取和掷骰期间 | 将你骰池中的1个骰子点数增加最多2。increase-pool-die count=1、maxIncrease=2 | spec L19 |
| shark-S2-1 / S2-1 | 无情 | 6 | 青红 | 抽取和掷骰期间 | 重掷1个或2个骰子。reroll min=1/max=2 | spec L20 |
| shark-S2-2 / S2-2 | 欺诈 | 5 | 黄 | 搜索期间 | 如果章鱼在搜索期间被揭示，将其和中央区域中的方块交换。trigger=search-reveals-octopus；运行时已自动触发（仅真实搜索揭示，中心无块/章鱼已在中心不触发） | spec L21；2A-B6-3 定案 |
| shark-S2-3 / S2-3 | 勇猛 | 6 | 青红 | 抽取和掷骰期间 | 将你骰池中的任意一个骰子移动到饥饿记录条上，并将一个袭击骰子转至6。hungerCount=1、strikeValue=6 | spec L22 |
| shark-S2-4 / S2-4 | 矫健 | 5 | 青黄 | 移动期间 | 移动额外1格。extra-move spaces=1；两段均按合法普通移动生成，经过空水流格时两段内部各自严格递减（跨段无需继续递减），成长只收第一颗；浏览器 E2E 留待 Stage 3+ | spec L23；FAQ L1116–1118；2A-B6-4 / 2B-2 定案 |
| shark-S2-5 / S2-5 | 饥饿 | 8 | 黄红 | 抽取和掷骰期间 | 抽取并投掷额外1个骰子。draw-and-roll count=1 | spec L24 |
| shark-S2-6 / S2-6 | 警觉 | 8 | 黄 | 抽取和掷骰期间 | 保存一个骰子以供之后的回合中使用（在你通常抽取的骰子之外）。count=1、extra-in-later-turn；2B-3 次回合转入储能区（storedEnergy） | spec L25；2B-3 定案 |
| shark-S3-1 / S3-1 | 灵活 | 4 | 青 | 移动前 | 移动前，将鲨鱼转向180°。turn degrees=180 | spec L26 |
| shark-S3-2 / S3-2 | 敏锐 | 6 | 青红 | 搜索/袭击期间 | 忽略一个陷阱的效果。ignore-trap count=1 | spec L27 |
| shark-S3-3 / S3-3 | 敌视 | 10 | 青 | 立刻 | 移除随机一对对应的对决卡牌。count=1、random=true、matching=true、trigger=immediate；运行时按 FAQ 1100–1102：购买固定顺序为校验→取实体/骰→加牌/骰→随机移除对应一对→补市场，无对应鲨鱼牌不虚构；2A-B6-2 限制手动动作，仅购牌自动结算 | spec L28；FAQ 1100–1102；2A-B6-2 定案 |
| shark-S3-4 / S3-4 | 多谋 | 4 | 青青 | 抽取和掷骰期间 | 交换你骰池中2个骰子的数值。swap-pool-values count=2；全骰1–6后无超面值边界，运行时已实现（drawWindow内、两颗不同骰、不消耗骰） | spec L29 |
| shark-S3-5 / S3-5 | 冒险 | 5 | 无图标（none） | 能量期间 | 抽取顶上的鲨鱼卡牌。然后选择将骰子加入你的袋子或将卡牌加入你的待使用卡牌。choose gain-its-dice / add-to-available-cards；用户裁定23牌均有获骰，拿骰分支永远可用；待使用牌首次使用时获骰并复用机制 | spec L30；用户裁定 2026-11-14；2A-B6-1 定案 |
| shark-S3-6 / S3-6 | 无情 | 7 | 红 | 抽取和掷骰期间 | 重掷1个或2个骰子。reroll min=1/max=2 | spec L31 |
| shark-S4-1 / S4-1 | 残忍 | 5 | 青黄 | 抽取和掷骰期间 | 将你骰池中的1个骰子点数增加最多3。increase-pool-die count=1、maxIncrease=3 | spec L32 |
| shark-S4-2 / S4-2 | 矫健 | 4 | 青 | 移动期间 | 移动额外1格。extra-move spaces=1；按两段合法普通移动生成，经过空水流格时两段内部各自严格递减（跨段无需继续递减），成长只收第一颗 | spec L33；2A-B6-4 / 2B-2 定案 |
| shark-S4-3 / S4-3 | 灵活 | 5 | 恰好青黄 | 移动前 | 移动前，将鲨鱼转向180°。turn degrees=180 | spec L34；图标下缘截断，以user-confirmation补证 |
| shark-S4-4 / S4-4 | 饥饿 | 7 | 红 | 抽取和掷骰期间 | 抽取并投掷额外1个骰子。draw-and-roll count=1 | spec L35 |
| shark-S4-5 / S4-5 | 反应 | 7 | 青红 | 掷骰前 | 将2个骰子放回袋子中，然后选择1个用于替代的骰子。returnCount=2、chooseCount=1 | spec L36 |

## 已核实源码机制映射（不是运行时接入）

| 实体 | mechanismId | engine/kelp-engine.js 来源行 |
|---|---|---|
| O1-3、O1-4 | nimble-dodge | 334–340 |
| O1-5 | fast-learning | 317–324（现有费用与后续仍错误） |
| O2-6 | sharp-senses | 326–332（现有费用与后续仍错误） |
| O3-5 / O3-6 / O3-7 / O3-8 | eat-cape-rock-lobster / eat-sea-snail / eat-south-african-abalone / eat-red-rock-crab | 351–358 / 360–367 / 369–376 / 342–349 |
| S1-1、S4-5 | reactive | 1577–1589 |
| S1-2、S2-6 | vigilant | 1465–1472 |
| S1-3、S2-3 | daring | 1495–1506 |
| S1-5、S3-2 | observant | 2216–2224 |
| S2-1、S3-6 | relentless | 1532–1543 |
| S2-4、S4-2 | swift | 1702–1711（仅确定子集） |
| S2-5、S4-4 | hungry | 1510–1528 |
| S3-1、S4-3 | agile | 1485–1491 |

其余实体mechanismId=null、verification.mechanismId=unmapped；描述参数仍逐张完整，不用猜测的Ruthless/Hostile等英文名字建立映射。

## 未解决资料、规则与实现

1. `O1-2`（隐蔽伪装）、`O2-5`（故作伎俩）、`O3-2`（突然闪避）牌名已由 2B 实体牌面图确认，不再 pending。
2. `Swift`（矫健）已按 `2A-B6-4` / `2B-2` 定案实现：额外 1 格按两段合法普通移动生成，经过空水流格时两段内部各自严格递减（跨段无需继续递减），目标被占/不可达作废，成长只收第一颗；浏览器 E2E 留待 Stage 3+。
3. 多谋（Cunning）已按全骰 1–6 实现：窗口内交换两颗不同骰的点数，不再存在“超面值”分支。
4. 冒险（Adventure，2A-B6-1）、敌视（Hostile，2A-B6-2，限制手动指令仅购牌按 FAQ 1100–1102 自动结算，无对应鲨鱼牌不虚构）、欺诈（Fraud，2A-B6-3）及警觉（Observant，2B-3 次回合转入储能区）均已对齐盲审 2A + 2B 定案与单测覆盖。
5. 鲨鱼23实体与真实4市场+19牌库已接入（graph23）；本条历史“所有实体未接入/空鲨鱼市场”描述已被 §24–§24.2 取代，仅保留为批次A隔离证据记录。
6. 章鱼普通混洗与黄色策略的鲨鱼指定放回流程仍按原记录；Stage 2A + 2B 盲审裁定的学习/隐藏/能量/行动切换与上述牌效边界已在 `kelp-day-v15-graph-26-blind-review` 全部落地并由单测覆盖。
7. 用户已裁定的同色整局胜、异色逃脱及可选策略、Learn2学满、鲍鱼至多3、ENERGY三位/成长锁定、精确180°、陷阱决策方、海螺不可取消等均不改（盲审 2A + 2B 补充规则见 `README.md` §3 及 `requirements-checklist.md`）。

## 验证入口

`engine/card-catalog.test.js`：47个逐实体参数用例 + 身份归堆 + 原文/证据/未知字段 + 深冻结/JSON往返 + 运行时隔离，共51项。
逐实体期望是测试内独立转写，不从目录生成；各阶段RED/GREEN日志、完整基线与最终测试结果见HANDOFF批次A记录。仅数据验证，不作为自然可达或完整牌效的证据。
