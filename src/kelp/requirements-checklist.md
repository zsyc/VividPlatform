# Kelp 需求契约

## 第三大步（进行中，未验收）

| 编号 | 可验收契约 | 实现位置 | 验证 |
|---|---|---|---|
| FG01 | 固定 seed 自然对局每次已提交行动后 JSON 往返不改变状态及后续结算，并维持35骰、23鲨鱼牌、18方块的身份守恒；必须到真实终局，不以牌库耗尽判胜 | engine/fullgame-natural.test.js | 同文件：固定seed自然局逐步JSON和实体守恒；仅引擎搜索回归，不代替真实鼠标验收 |
| FG02 | 固定seed自然开局真实鼠标完成同色对峙鲨鱼立即胜和第七饥饿章鱼立即胜，终局无后续行动；事件与实体守恒配套核对 | scripts/e2e-natural.mjs、engine/fullgame-natural.test.js | Chrome `--b3-case same-color-win` seed10、`--b3-case hunger-win` seed9；`seed10自然同色对峙鲨胜逐步实体守恒`、`seed9自然购买至第七饥饿终局逐步实体守恒`，逐条事件顺序与浏览器核对见 HANDOFF §28 |
| FG03 | 固定seed自然鼠标局中四成长板翻面，之后至少一颗已用水流或搜索骰回袋，再继续到法定终局；翻满不是终局 | scripts/e2e-natural.mjs、engine/fullgame-natural.test.js | Chrome `--b3-case growth-full` seed1；`seed1自然成长四格全翻后已用骰回袋并继续到终局`；事件与浏览器逐条对应见 HANDOFF §29 |
| FG04 | 本地完整状态存档含秘密，仅单机使用；导入须验证版本与状态完整性，拒绝损坏档且不覆盖原存档；刷新恢复已提交阶段，丢弃未提交草稿，seed槽位互不覆盖 | preview/local-save.js、preview/game.js、interaction/interaction.js | local-save.test.js、interaction.test.js；Chrome `--b3-case save-reload --save-checkpoints` 与学习、混洗、陷阱、成长、ENERGY、Adventure、卡后续阶段自然刷新/导出和离线核对，详见 HANDOFF §30 |
| FG05 | Fraud、Hostile、Adventure留牌、陷阱与异色对峙在多条固定seed真实鼠标自然完整局内实际触发，继续到法定终局；各局逐步实体守恒 | scripts/e2e-natural.mjs、scripts/verify-natural-save.mjs | Fraud seed750、Hostile seed14、Adventure seed2、异色对峙seed10的 `--to-gameover`；陷阱seed1 `--b3-case growth-full --save-checkpoints`；终局导出及离线逐步核对见 HANDOFF §30 |
| FG06 | seed176真实鼠标自然局依次耗尽鲨鱼牌库、缩减并耗尽市场；空市场且饥饿6时仍未终局，继续结算第七饥饿后章鱼胜，逐步事件和实体守恒可核对 | scripts/e2e-natural.mjs、scripts/exhaustion-seed176.mjs、scripts/verify-natural-save.mjs | Chrome `--b3-case exhaustion`；`engine/fullgame-exhaustion.test.js`：seed176自然市场及牌库耗尽不终局，164步事件与实体守恒；真实导出和DOM事件逐步核验见 HANDOFF §31 |

## 批次A历史契约

以下A段记录批次A当时的静态目录范围：当时不修改运行时、自然牌库、状态版本或交互。该历史范围不代表当前实现；当前B1契约以文末B1段为准。

| 编号 | 可验收契约 | 实现位置 | 验证 |
|---|---|---|---|
| A01 | 47 个唯一稳定实体 ID，照片定位及阵营逐张一致；章鱼 24（起始8、隐藏4、学习4、移动4、食物4），鲨鱼23；同名不合并 | engine/card-catalog.js | engine/card-catalog.test.js：实体身份与归堆逐张核对 |
| A02 | 章鱼24张逐张保留名称、费用类型、牌文与结构化参数；快速学习1费且置顶可选，敏锐感官2费且非进食入手可选；食物未印数字栏不写0；鲍鱼牌文学习3与用户至多3分开 | 同上 | 同测试：章鱼逐张牌面与机制参数（逐实体用例） |
| A03 | 鲨鱼23张逐张保留费用、重复骰子、印刷时点与效果；残忍上限2/3、灵活5费青黄、敌视立即；凶狠无效果/时点和冒险无骰均为已核实none | 同上 | 同测试：鲨鱼逐张牌面与机制参数（逐实体用例） |
| A04 | 每张保留证据、字段核实及独立实现状态；未知不假设免费/空效果；两张字形与Swift边界pending；英文仅映射已有源码标识，无依据为null | 同上；CARD-CATALOG-EVIDENCE.md | 同测试：证据与未知状态；完整47行人工审计表 |
| A05 | 深冻结防止嵌套污染，纯ESM零依赖、JSON往返不丢数据 | engine/card-catalog.js | 同测试：深冻结及JSON往返 |
| A06（历史） | 批次A当时不接运行时、版本不变；B1取代此隔离前提，改验章鱼实体接入、鲨鱼未接入及导入无副作用；不删弱47张静态逐牌断言 | HANDOFF.md；regressions.md | card-catalog.test.js：A06历史隔离契约由B1实体接入取代；B1实体初始化 |

批次A历史开局契约只作为静态证据记录：单独取O1-5，余7张洗抽3，手4抽堆4；批次A当时不执行初始化。B1现已接入初始化，以下B1段为当前契约。
批次A验证过程与退出码留在 `/opt/data/cache/scratch/kelp-build-A-*`；先RED后GREEN，历史结果见HANDOFF批次A记录。

## B1（已授权，本地验证完成，停止待独立复核）

A01–A06保留为批次A历史；B1取代A06的运行时隔离前提，不改47张静态牌面验收。

| 编号 | 可验收契约 | 实现位置 | 验证 |
|---|---|---|---|
| B101 | 24张唯一physicalId：8起始、四市场各4分别洗；O1-5加其余7洗抽3，手4抽4；鲨鱼仍未接入；目录导入无副作用 | engine/kelp-engine.js | card-catalog.test.js：B1实体初始化；growth-timing-regression.test.js：setup persists RNG after all setup randomness，精确40次 |
| B102 | 快速学习费用1，按实际费用后状态逐项强制学满2；仅本次所得一牌可选置顶或显式跳过，默认弃牌，正常抽到同实体 | 引擎、interaction、preview | learning-staged.test.js：B1支付逐项学满后仅本次所得可置顶，JSON恢复及正常抽到同实体；preview/octopus-window-learn.test.js：快速学习逐项确认并展示新堆顶；Chrome B1 seed1置顶/17跳过 |
| B103 | JSON上下文记录来源、阶段、费用、所得引用；提交前取消无副作用，提交后不可撤销/双扣；待续不能绕过；错误角色及陈旧命令无副作用；规则负向测试须使用当前步骤并断言具体拒绝原因，不能被陈旧步骤提前拦截冒充覆盖 | 同上 | learning-staged.test.js：B1支付逐项学满；B1草稿取消；interaction.test.js：B1置顶交互确认取消、错误角色及陈旧步骤拒绝且视图不变；learning-sequence.test.js：第二张Eat缺交换位、Eat上限及库存不足的具体原因（review实际RED→GREEN，5用例通过，见HANDOFF §12） |
| B104 | 每回合至多1 Eat，下张回合末公开；支付刚揭示块可替换，章鱼/食物不可换出；24实体守恒，引用不计副本 | 引擎 | learning-staged.test.js：B1真实Eat实体可置顶但本回合不能再学Eat；B1仅获得方块直接收尾；b1Conserved逐断点守恒 |
| B105 | 引擎唯一候选，交互仅草稿确认，预览仅渲染；不得直接向鲨鱼视图/共享事件暴露手牌、未公开draw身份、置顶候选/选择或私密pending上下文。规则书1030–1033规定弃牌/废弃公开可查且查看不改弃牌顺序；公开discard及市场变化允许跨时点推断，不隐藏/伪造公开区，不承诺抵抗合理推断。仅快速学习B1完整验收，未实现牌可学不可伪执行 | 同上、README | rejection-privacy.test.js：B1公开弃牌跨时点变化允许推断，鲨鱼无秘密draw/置顶候选/pending及直接选择事件（review规则边界回归通过）；card-catalog支持状态、interaction置顶、preview快速学习与Chrome B1；review全量344项及Chrome25/24检查通过，见HANDOFF §12 |
| B106 | graph-17语义显式拒绝graph-16及旧档，不迁移；固定seed重新核准，不保旧骰序；继承取消/隐私/角色/终局/待续保障 | 引擎及白名单测试 | card-catalog.test.js B1拒graph16、natural-seed-draw.test.js固定精确骰序；完整npm test、Python、B1 e2e实测见HANDOFF §11 |

旧夹具迁移原则：替换占位身份/免费费用/旧牌数/旧seed与阶段断言，保留行为保障；growth-timing-regression仅首例说明及精确RNG期望获追加授权。不得为保旧RNG增加虚构洗牌。

## B2（已完成验收；仅五实体，不含B3）

| 编号 | 可验收契约 | 实现位置 | 验证 |
|---|---|---|---|
| B201 | O1-2零费恰好隐藏两个不同已揭示实体；不足两块不可打；拒绝重复/隐藏/陈旧目标且无副作用 | 引擎、交互、预览 | octopus-rule-regressions.test.js「B2隐藏伪装恰好藏两个不同已揭示实体」「不足两个目标不能打出」；preview「B2预览隐藏伪装选择两块才可确认」；Chrome hide-two 13检查 |
| B202 | O1-3/O1-4独立真实实体各支付1，正交交换保持各自可见状态，不复制实体 | 同上 | octopus-rule-regressions.test.js「B2两张灵活躲避真实实体各支付1」；Chrome blend-swap / blend-skip 两副本均实际打出并各自入公开弃牌（已有正确机制不造RED） |
| B203 | O1-6支付1强制Learn1，所得真实入弃牌/入场后可废弃手牌或弃牌一牌含刚所得；排除来源/抽堆/市场/已废弃；显式跳过 | 同上 | octopus-rule-regressions.test.js B2全新战术两用例；interaction.test.js后续取消；preview「B2预览全新战术废弃刚所得及显式跳过，双方可查真实废弃区」；Chrome tactics-trash / tactics-skip 各12检查 |
| B204 | O1-7藏1提交后仅该实体可与正交邻块交换或显式跳过；隐藏不可撤销；后续不重付 | 同上 | octopus-rule-regressions.test.js「B2融入环境只交换本次刚藏实体」；preview「B2预览融入环境后续交换或跳过，不撤销已隐藏步骤」；Chrome blend-swap / blend-skip |
| B205 | JSON后续含来源/步骤token/实际费用/所得或刚藏引用/返回阶段；行动费用一次；未决阻其他操作；错误角色/来源/陈旧重复命令拒绝，状态RNG历史不变 | 同上 | octopus-role.test.js、octopus-rule-regressions.test.js、interaction.test.js「B2交互后续取消不退已提交步骤」及preview专项 |
| B206 | 双方实时公开真实discard/trash及顺序，允许跨时点推断；未提交候选、手牌/draw/pending不直接给鲨鱼；实际废弃身份因入公开区可公开 | 引擎/预览 | rejection-privacy.test.js「B2废弃候选和pending不直泄，实际废弃后双方真实公开」；preview公开弃牌/废弃区段落；Chrome双方视角一致检查 |
| B207 | graph18拒graph17及旧档，无迁移；初始化RNG/seed不变；47张静态证据不动；只标五张本批完成，累计六起始而非八起始 | 引擎/运行时测试及文档 | card-catalog.test.js仅迁移版本与支持矩阵运行时断言；完整npm test 355通过、Python 5通过、diff check干净；B1 choose25/skip24与B2五用例全部通过 |

规则依据：牌面O1-2/3/4/6/7；kelp13.txt 315–324完整费用/主效果、377–380正交交换状态、407–436废弃/学习、1030–1033公开弃牌废弃、1126–1127不能废弃来源自身。本轮不实现混洗或黄色策略迁移；旧HANDOFF未提交/待复核为历史，用户已确认B1提交d887890并验收。

B2实测证据（父代理在实现后实跑，日志见HANDOFF §13）：`npm test` 355通过/0失败；`python3 -B test_render_safety.py` 5通过；`git diff --check` 干净；Chrome hide-two 5步13检查、tactics-trash 5步12检查、tactics-skip 5步12检查、blend-swap 5步12检查、blend-skip 5步12检查，全部0失败；B1 seed1置顶8步25检查、seed17跳过8步24检查仍0失败。中断期间补充的一处脚本修正：全新战术支付候选由精确文案匹配改为前缀匹配（按钮已带「（隐藏方块）（1）」后缀），未放宽任何断言。

## B3（B2+B3联合独立复核已闭环；B3尚未提交，见HANDOFF §16）

| 编号 | 可验收契约 | 实现位置 | 验证 |
|---|---|---|---|
| B301 | O1-1与O1-8各支付2后，恰选两个不同仍隐藏的块；入袋后章鱼盲抽、鲨鱼选本次空位，重复两次，均隐藏放回并恢复章鱼回合 | 引擎、交互、预览 | octopus-rule-regressions.test.js「B3两张瞒天过海」；Chrome starter-1 seed4及starter-8 seed1，各12检查 |
| B302 | 混洗上下文记录来源、阶段、步骤token和返回流程，JSON每断点恢复；实体唯一，随机只用state.rng；已提交步骤不可撤销或重复付款 | 同上 | octopus-rule-regressions.test.js「B3两张瞒天过海」；interaction.test.js「B3混洗交互取消仅重选」 |
| B303 | 决策角色与回合归属分离；错误角色、来源、步骤、重复抽放与非法空位拒绝且无副作用；未决阶段阻断其他命令 | 同上 | octopus-rule-regressions.test.js「B3两张瞒天过海」；interaction.test.js「B3混洗交互取消仅重选」 |
| B304 | 鲨鱼不直接获得袋序、盲抽身份或隐藏映射，DOM、命令、事件均不含内部方块ID；空位、数量及公开弃牌废弃真实可见 | 引擎、交互、预览 | rejection-privacy.test.js「B3混洗各断点鲨鱼视图及事件」；Chrome三路径切换视角 |
| B305 | 黄色生存策略可整体跳过；执行后先隐藏章鱼，可跳过混洗或选择另一隐藏块，入袋后须完成双角色流程才恢复对峙收尾；保留打击骰、其他待揭示骰、增长及饥饿，七饥饿立即终局 | 同上 | confrontation-strategy-effects.test.js「B3黄色混洗完成前保留打击骰」「B3黄色混洗后恢复其他待揭示骰」：独立review P2修正根级pendingGrowth，逐断点核对真实11骰唯一守恒；同一修正测试对scratch清队列mutant两项失败、真实引擎两项通过；preview/confrontation-strategy.test.js；自然Chrome yellow seed16。修正待独立复核确认，日志见HANDOFF §15 |
| B306 | 状态升graph19、旧档拒绝不迁移；初始化RNG不变；保留B1/B2、第三次对峙与既有回归，不扩四食物或鲨鱼市场 | 引擎及白名单测试 | card-catalog.test.js运行时版本与支持矩阵；完整JS 360/Python 5；B1两条、B2五条、B3三条Chrome；日志见HANDOFF §14 |

## B4（本地实现与分项自验；独立复核待安排）

| 编号 | 可验收契约 | 实现位置 | 验证 |
|---|---|---|---|
| B401 | 四个真实食物实体各从市场学习，配套块揭示并替换合法已揭示块；正常回流手牌后相邻进食、揭示双方、以备用壳替换、食物上轨、原牌入公开废弃 | 引擎、交互、预览 | learning-staged.test.js「B4自然实体」四seed；自然Chrome `--b4-case lobster/snail/abalone/crab` |
| B402 | 每回合最多学习1张Eat，新顶回合末公开；第四块食物上轨立即终局，不能再行动或激活效果 | 引擎 | learning-staged.test.js「B1真实Eat实体」「B4第四食物」；自然引擎seed3 152步与自然Chrome第35回合终局69检查，日志见HANDOFF §18 |
| B403 | 保存的一次性食物效果可以后回合免费激活且不可重复；龙虾隐藏全部揭示块，蟹永久手牌上限5并立即补至5、不丢超额手牌 | 引擎、交互、预览 | octopus-rule-regressions.test.js「B4龙虾隐藏全部」；Chrome lobster跨回合保存、crab即时补5 |
| B404 | 海螺搜索抽牌堆、弃牌堆或两者；真实实体入手可超上限；搜索抽堆须洗，开始后不可取消；未公开抽堆/私密候选不直泄；公开弃牌召回可记录真实名称和机制ID | 同上 | sea-snail-search.test.js「B4海螺三来源」；rejection-privacy.test.js「B4海螺公开弃牌」；Chrome snail |
| B405 | 鲍鱼免费学习至多3项，允许0/1/2提前结束和完成3，逐步按真实合法候选且不扣行动；剩余来源不足时可选最后一项 | 同上 | learning-staged.test.js「B4鲍鱼可选学习只剩一项」及0–3项；preview「B4鲍鱼只剩一个来源」「B4鲍鱼界面可在一项后结束」；自然Chrome abalone选择2项，见HANDOFF §18 |
| B406 | 每断点JSON重放一致、24牌/方块/11真实骰守恒；拒绝错误角色、陈旧步骤及重复行动无副作用；旧B1/B2/B3回归保持 | 引擎及测试 | learning-staged.test.js「B4自然实体」「B4鲍鱼可选学习只剩一项」；完整JS 373/Python 5及关键Chrome回归，见HANDOFF §18 |

## B5子集（三牌本地实现与自验完成；独立复核待Hermes聚焦本次O2-1增量）

| 编号 | 可验收契约 | 位置 | 验证 |
|---|---|---|---|
| B501 | O2-2零费隐藏1或2个不同已揭示块，然后可废弃手牌/弃牌一实体（排除本牌）或显式跳过 | 引擎、交互、预览 | octopus-rule-regressions.test.js「B5两实体藏一或二后进入对应可选后续」；preview「B5预览两牌藏一或两块」；Chrome trash/trash-skip |
| B502 | O2-4零费隐藏1或2个不同已揭示块，然后可恰抽1张或显式跳过；空抽堆先洗弃牌，不补至上限、不复制 | 同上 | 同规则测试（含空堆重洗）；preview；Chrome draw/draw-skip |
| B503 | 已提交隐藏不可撤销或重复付费；JSON上下文绑定来源与token；错误角色、来源、步骤、目标和重复提交拒绝无副作用；24牌/18块/11骰守恒 | 同上 | 「B5两实体」逐断点守恒/JSON/负测；rejection-privacy.test.js「B5抽一张后续」；完整JS 376/Python 5及19条浏览器路径 |
| B504 | 公开discard/trash真实呈现，允许推断；秘密draw/手牌/pending不直泄；graph21拒graph20旧档 | 同上 | rejection-privacy.test.js B5；card-catalog.test.js运行时版本；HANDOFF §20 |
| B505 | O2-1零费：海藻区至少一个已揭示块才可打；隐藏四个海藻区全部当前已揭示块（含章鱼/食物/陷阱）后本卡直接进入公开废弃区，不进入played/discard，无额外后续；零目标不可打出且不可仅自废弃 | 引擎、交互、预览 | octopus-rule-regressions.test.js「B5裁定O2-1」；preview「B5预览隐入海藻」；Chrome hide-kelp / hide-kelp-zero，见HANDOFF §21 |

O2-1「海藻区无已揭示块时不可只自废弃」依据用户裁定消息 `1571034571909107824`；该条不是规则书原文明示。本次未新增状态字段，沿用graph21并继续拒绝graph20及更旧档。本批不涉及B6或其他后续牌效。

## B6 O2-3遁入暗影（本地实现与自验；独立复核待Hermes安排）

| 编号 | 可验收契约 | 位置 | 验证 |
|---|---|---|---|
| B601 | O2-3零费，必须恰好2个不同且当前已揭示的块；藏后仅这两个刚藏实体进入既有双角色混洗，恢复章鱼行动；来源牌进played、回合末只进一次discard，不自废弃 | 引擎、交互、预览 | octopus-rule-regressions.test.js「B6 O2-3」；interaction.test.js「B6遁入暗影交互」；preview「B6预览遁入暗影」；Chrome shadow |
| B602 | 0/1个目标不可出且直接命令精确拒绝；错误角色/source/step/额外字段/重复出牌/插入其他动作无副作用；JSON逐断点、24牌18块11骰守恒 | 同上 | 同引擎测试；rejection-privacy.test.js「B6遁入暗影袋序」；完整JS/Python |
| B603 | 自然Chrome：市场学习→置顶→抽回→正常鲨鱼回合；1目标不可出，揭示第二块后2目标可出→两次盲抽/鲨鱼放回→正常结束；零目标自然路径不可出 | 脚本 | `--b6-case shadow`（seed7，6步13检查）、`shadow-zero`（seed4，4步9检查） |

实现采用目录 `effect.after.type==='shuffle' && target==='those-two-blocks'` 衔接现有 `beginShuffle`，不按 `physicalId` 增牌效特判、不复制混洗、不增状态字段；仅 `runtimeSupport` 显式解锁 `octopus-O2-3` 为 `b6-implemented`。保持graph21，graph20及更旧拒绝；本地自验不代表独立复核通过。

独立审查修正：B5支持断言改为从真实市场实体取证（原起始手牌循环不含O2-2/4，属死分支）；并断言O2-1无合法打牌且拒绝无副作用。补充skip及后续完成后隐藏块仍hidden、克隆上下文后拒绝废弃来源自身。README版本更正为graph21。运行时行为未改，修正待Hermes复验。

## B7-B11 与章鱼24张整合（独立复核已闭环）

| 编号 | 可验收契约 | 位置 | 验证 |
|---|---|---|---|
| B701 | O2-6支付2强制Learn2；可将本次所得一张非Eat牌加入手牌或skip；食物可学但不可额外入手 | 引擎、交互、预览 | learning-staged.test.js「B7敏锐感官」两用例；Chrome o26 |
| B801 | O2-5支付1，若本次费用揭示含陷阱则锁定Learn3，否则Learn1；不可少学/改额 | 同上 | learning-staged.test.js「B8狡诈技俩」；Chrome o25（陷阱费用） |
| B802 | O2-8支付2强制Learn3，学满后可废弃手/弃牌一牌或skip | 同上 | learning-staged.test.js「B8诡计多端」；Chrome o28 |
| B1001 | O3-2支付2，先交换一对相邻块，再按更新后状态交换第二对；可重复同一块；无skip | 同上 | octopus-rule-regressions.test.js「B10突然闪避」；preview「B10预览突然闪避」；Chrome o32 |
| B1101 | O3-3支付3，必要时揭示章鱼后隐藏，再与另两隐藏块三块混洗；三次盲抽/鲨鱼放回 | 同上 | octopus-rule-regressions.test.js「B11墨汁云雾」；Chrome o33 |
| B1102 | O3-4支付2，两隐藏块+中央块三个不同实体，中央可揭示，三者隐藏放回 | 同上 | octopus-rule-regressions.test.js「B11铤而走险」；preview「B11铤而走险」；Chrome o34 |
| B1201 | 24行实体矩阵：24张本地实现；O2-7按用户裁定学满后任意子集隐藏本次所得块，O3-1只可当前隐藏陷阱先揭示再任意交换；每张记录费用/效果/去向/恢复/自然证据 | HANDOFF §23；CARD-CATALOG-EVIDENCE | 完整JS/Python、B6及旧回归、八张新牌自然Chrome |
| B1202 | O2-7支付1学满2项后，仅本次新得且仍在版图上的方块可任意子集隐藏或skip；旧块/已换出实体不可选，0候选正常收尾 | 引擎、交互、预览 | octopus-rule-regressions.test.js「B12足智多谋」；Chrome o27 |
| B1203 | O3-1零费只能选当前隐藏陷阱，先揭示再与任意其他方块交换；已揭示/非陷阱/同块拒绝，不触发鲨鱼陷阱 | 同上 | octopus-rule-regressions.test.js「B12这是陷阱」；Chrome o31 |

集成review F1补充修复：三混洗牌的 `shufflePayments` 是唯一完整支付集合；preview 只按“当前前缀可扩展到完整支付”启用费用与版图目标，提交坏组合不得进入目标页并可重选费用；interaction update/commit 精确匹配完整支付并清空过时 target。生产render与adapter专项见HANDOFF §23。

版本：新增顺序交换后续与三块混洗参数化，结构/解释变，升 `kelp-day-v15-graph-22-complete`；graph21及更旧拒绝，不迁移。24张均已实现，`not-implemented`为0；整合独立复核已闭环。主自然路径覆盖每实体，少数资源/组合边界仍为构造覆盖，详见HANDOFF最终验收记录。

## 鲨鱼真实市场 S1/S2/S3（checkpoint，未完成23牌效）

| 编号 | 可验收契约 | 位置 | 验证 |
|---|---|---|---|
| S101 | 23唯一鲨鱼实体进入4市场+19牌库；市场公开、牌库隐藏；marketDataComplete仅表示实体齐全 | 引擎、预览 | card-catalog.test真实市场；shark-energy真实购买/视图 |
| S102 | 35颗固定骰：初始11+供应24（青8/黄7/红9）；购买从供应移入袋，不足拒绝；全35身份唯一 | 引擎、测试 | `kelp-shark-s1-purchase-ByjVRe.log` |
| S103 | 购买/补市场/换牌弃置/used去向；JSON/RNG/角色/隐私；真实数量不等于23牌效验收 | 引擎、汇总 | shark-energy真实购买；逐牌矩阵待补 |
| S104 | 自然 Chrome：开局市场4张；购买正确实体/费用；供应减少、bag增加；补市场新顶；下一回合可用已支持能力并跨回合 | 预览、e2e | seed14 `kelp-shark-evidence-naturalmarket-Sy9UZn.log`；引擎侧 `kelp-shark-evidence-sharkplan2-0ARye1.log`（S1-6、6费、黄7→6、bag9→10、补S2-4、Ruthless die-1 2→3） |
| S105 | 自然四食物：4实体真实学习/进食/废弃，第4食物立即章鱼胜，保留守恒断言 | 预览、e2e | seed9 `kelp-shark-evidence-fourfood-Uuz51y.log`（57项检查）；旧seed3轨迹替换并记录 |
| S201 | Reactive/Vigilant/Daring/Hungry/Relentless/Observant/Agile/Swift确定子集绑定真实physicalId与目录费用/骰子；副本独立 | 引擎、测试 | shark-card-effects真实映射；`kelp-shark-mapping-y2DsfM.log` |
| S301 | Ruthless S1-6/S4-1参数+2/+3；S1-4仅获两红骰无效果 | 引擎、测试 | shark-card-effects真实Ruthless；`kelp-shark-ruthless-byETLQ.log` |
| S106 | Daring 只在 drawWindow=true 可用；使用后保留窗口，同回合其余合法抽掷动作仍可用；drawWindow=false 精确拒绝且 state/RNG/history 不变 | 引擎、交互、预览 | `engine/shark-daring-window.test.js`；seed119 `kelp-shark-fix-final-daring-SvOZOu.log` |
| S107 | 鲨鱼牌展示由 runtimeSupport/参数单一来源驱动：已实现显示能力、S1-4 显无效果、Swift/Adventure 显已实现、待使用无时点牌显专门标签；notice 不再说市场未接入 | 预览、引擎 | `preview/shark-card-display.test.js`；生产 render 断言 |
| S108 | 全35实体骰（含 supply）在 Vigilant 保存/跨回合/购买/刷新/ENERGY/终局各阶段唯一守恒；保留原11玩家骰子集断言 | 测试 | `engine/dice-conservation.test.js`；独立 mutation M3 RED（见 `kelp-shark-mutation-matrix.md`） |
| S109 | Fraud 仅在真实搜索揭示章鱼时自动与中央块交换；中心无块不触发且搜索仍成功；已触发过不重复交换；牌 used；事件/JSON/23鲨牌18块35骰守恒 | 引擎、测试 | `engine/shark-fraud-hostile.test.js`；seed750 `kelp-shark-fix-final-fraud-q4zllo.log` |
| S110 | Hostile 购买立即按 FAQ 1100–1102 随机移除对应一对；随机只走 rng；购买顺序固定（校验→取实体/骰→加牌/骰→立即效果→补市场）；无对应牌不虚构 | 引擎、测试 | `engine/shark-fraud-hostile.test.js`；seed14 `kelp-shark-fix-final-hostile-OsnAwv.log` |
| S111 | 蓝/黄/红骰均为标准六面1–6；初始袋7蓝/3黄/1红与35骰身份/supply不变；掷骰、Ruthless上限、Daring/Reactive/Relentless均按全6结算 | 引擎、测试 | `natural-seed-draw`新骰序；完整JS 419；日志 `kelp-shark-dice6-*` |
| S112 | Cunning S3-4：drawWindow内、骰池两颗不同骰交换点数；不改颜色/身份/位置、不消耗骰、只置used；窗口外/同骰/不足2/错角色/陈旧/重复精确拒绝 | 引擎、交互、预览 | `engine/shark-cunning.test.js`；seed1 Chrome `kelp-shark-dice6-cunning-0f2FS5.log` |
| S113 | Adventure S3-5：能量期间抽牌库顶；拿骰从真实supply移入bag、牌进弃牌；留牌进公开待使用区、本次不拿骰，之后首次使用时获骰并复用机制；市场不补；供应不足/空库/重复/陈旧/错角色精确拒绝 | 引擎、交互、预览 | `engine/shark-adventure.test.js`；seed2 Chrome gain/keep `kelp-shark-advswift-adventure-*.log` |
| S114 | Swift S2-4/S4-2：额外1格组合两段合法普通移动；空格/朝向/禁掉头/不重复；整步跨多段水流严格递减；目标被占/不可达作废；成长只收第一颗 | 引擎、预览 | `engine/swift.test.js`；两实体 Chrome `kelp-shark-swiftchrome-swift-s2-4-V19EyX.log` / `...-s4-2-SFuPNP.log`；target 重叠 UI 修复 render 断言 |
| S115 | Adventure 留牌抽到立即/无时点牌按用户裁定3：可留、不结算效果、无打出命令、牌永久静置待使用区、不锁回合；UI 标「已留待使用（无可用时点）」 | 引擎、预览 | `engine/shark-adventure.test.js`「idle card not a lock」；`preview/shark-card-display.test.js` 标签断言 |
| S116 | 留牌后 Reactive 激活不得用旧 bag 快照覆盖新 supply 骰；Hungry 等十类统一激活并保存35骰 | 引擎、测试 | `engine/shark-available-activation.test.js`；`repro-retained-reactive.mjs 17` GREEN |
| S117 | pendingAdventure 使用正确字段；pending 期间 END/BUY 精确拒绝且 pending 不残留 | 引擎、测试 | `engine/shark-adventure.test.js`；M8 RED |
| S118 | 公开命令类型包含 Cunning/Ruthless；所有枚举合法命令类型均在公开集合；内部异常不被吞成规则拒绝 | 引擎、测试 | `engine/public-command-types.test.js`；M23 RED |
| S119 | 守恒测试为全35唯一集合（含 supply/board currents 等），不是同义反复；40 seed fuzz 每步通过 | 测试 | `engine/dice-conservation.test.js`；`kelp-shark-accept-fix-fuzz-ip9eYK.log` |
| S120 | 同一 Current 放置/移动按上/下半分层；elementFromPoint 在放置中心返回放置；移动有独立 kind/入口 | 预览、e2e | `preview/shark-card-display.test.js`；`--shark-case target-overlap` Chrome |
| S121 | 留牌 available 卡 supply 不足时 legalCommands 不生成任何必然被拒获骰命令；UI 标“供应不足，无法使用”；执行 reason 与事实一致且不置 used | 引擎、预览、测试 | `engine/shark-available-activation.test.js` 两例；`preview/shark-card-display.test.js` 标签；`canOfferCard` 变异 RED |

版本 `kelp-day-v15-graph-24-shark-available`（Adventure 待使用区/pending 字段），graph23及旧档拒绝。蓝骰全1–6；Fraud/Hostile/Cunning/Adventure/Swift 已实现并自验；Swift 两实体 Chrome 已闭环。notice 23 implemented / 0 partial / 0 not-implemented（445 JS + 5 Python + 40 seed fuzz + 关键 Chrome）；23 实体自然购买与关键用效矩阵 `kelp-shark-advswift-23-matrix-eLoN1h.md`。自然路径补 S104–S121；均为自验，独立 review 待 Hermes。

## 阶段 1：Rulebook v1.3 / FAQ 对齐与反向单测加固（graph-25）

| 编号 | 可验收契约 | 实现位置 | 验证 |
|---|---|---|---|
| V13-01 | 规则 11（进食牌暗堆与每回合限频）：`reserve` 中 `type==='food'` 方块禁止单独学习，必须随进食牌获取；回合内学走进食牌后堆顶保持暗置（`eat.top === null` 且洗混剩余 `eat` 堆不改变双方 `getView`），回合末（`END_OCTOPUS_TURN`）自动翻开下一张顶牌并将对应食物方块从 `reserve` 移至 `eat-pile` 更新 `eatPileFoodId`；校验支付本牌翻块费用后的版图明置块数（0 费牌按出牌前校验，>=1 费牌可换刚翻开的非章鱼非食物块） | `engine/kelp-engine.js`（`learnableReserveBlockIds`、`validateGains`、`revealNextEatTop`、`endOctopusTurn`、`playCardRequirements`） | `engine/negative-legality.test.js`：`NEG-15`、`NEG-17`、`NEG-18`；`engine/learning-staged.test.js`、`engine/learning-mandatory.test.js`、`engine/octopus-rule-regressions.test.js`「B12足智多谋」 |
| V13-02 | 规则 12（无红骰绝境即刻判负）：仅在 5 个行动结算完毕/回合边界（`END_OCTOPUS_TURN`、`REVEAL_ACTION` 最后一骰、`resumeStagedActions` 队列清空、`enterSharkEnergyPhase`、`END_SHARK_ENERGY`）检查：饥饿轨 6/7、鲨鱼各区域无红骰且无免加饥饿获红骰路径（0 费红骰牌、`available` 红骰卡、`adventure` 牌库供红骰、满足非单调条件含成长板 2 在 sum=6 低谷的可回袋储能红骰）时，发出 `NO_STRIKE_DIE_HOPELESS` 并立即终局 `winner: 'octopus'`, `endReason: 'exhausted'`；动作中途不误判 | `engine/kelp-engine.js`（`hasReturnableStoredStrikeDie`、`isSharkNoStrikeDieHopeless`、`checkNoStrikeDieHopeless`） | `engine/negative-legality.test.js`：`NEG-26`；`engine/fullgame-exhaustion.test.js`、`engine/fullgame-natural.test.js` |
| V13-03 | 规则 13（单回合多买仅入 1 颗饥饿骰 & 0 费与 3 骰门控对齐）：同一 ENERGY 阶段买多张收费牌仅放 1 颗骰入饥饿轨；0 费牌不加饥饿；3 颗储能骰且仅买过 0 费牌但市场尚有其余可买牌时，`END_SHARK_ENERGY` 不得出现在 `legalCommands` 且与 `applyCommand` 同源拒收 | `engine/kelp-engine.js`（`sharkBuyCard`、`sharkEndEnergy`、`buildLegalCommands`） | `engine/negative-legality.test.js`：`NEG-12`、`NEG-27`；`engine/shark-energy.test.js` |
| V13-04 | 规则 14（成长板 3 重掷范围）：成长板 1 与成长板 3 同时解锁并进入重掷范围时，允许对同一颗骰连续重掷两次，或对两颗不同骰各重掷一次；超出次数或同一步超过剩余次数的命令拒绝且不改状态 | `engine/kelp-engine.js`（`rerollsAllowed`、`sharkReroll`、`buildLegalCommands`） | `engine/kelp-reroll.test.js`「成长板 3（重掷范围）：可对同一颗骰连续重掷两次，第三次被拒」「成长板 3（重掷范围）：可对两颗不同骰各重掷一次，单步超过剩余次数被拒」 |
| V13-05 | 规则 15（最后 1 对对峙牌自动匹配 & 方案 B 禁用敌意）：双方各仅剩最后 1 张同色对峙牌时，购买「敌意」(`shark-S3-3`) 仍扣储能并获 1 颗蓝骰，但禁用立即移除对峙牌效果（置 `used=true`、发 `HOSTILE_NO_EFFECT` `reason:'last-pair-protected'`、不耗 `rng`、保留最后一对）；随后打击命中章鱼跳过盲选并直接判鲨鱼胜（`autoMatched: true`） | `engine/kelp-engine.js`（`isLastMatchingConfrontationPair`、`resolveStrike`、`resolveHostilePurchase`） | `engine/shark-fraud-hostile.test.js`「规则 15（方案 B）：仅剩最后 1 对同色对峙牌时仍可购买「敌意」拿蓝骰，但禁用其移除效果并随后跳过盲选获胜」；`engine/negative-legality.test.js`：`RULE-15`；`engine/kelp-engine.test.js` |
| V13-06 | 反向合法性双层加固（`NEG-01` 至 `NEG-27`）与版本契约：全部 27 条非法操作均同时满足「不在 `getView(...).legalCommands` 中」与「直传 `applyCommand` 拒收且零原地修改/`rng` 不变」；`discard-2-currents` 场上存在水流时限制 1–2 颗并反映于 `options.trapChoices.min`；版本升至 `kelp-day-v15-graph-25-v13-faq`，显式拒绝 `graph-24` 及更旧存档并锁定损坏槽位 | `engine/kelp-engine.js`、`interaction/local-save.js` | `engine/negative-legality.test.js`：`NEG-01` 至 `NEG-27`、`RULE-15`；`engine/card-catalog.test.js`；`interaction/local-save.test.js`：`NEG-25` |

## 阶段 2：官方原文独立盲审 2A + 2B 定案与实现（graph-26）

| 编号 | 可验收契约 | 实现位置 | 验证 |
|---|---|---|---|
| BR2A-01 | `A-1`（开局由章鱼择巢）：`createGame` 处于 `phase:'setup-shark-den'`、`activeRole:'octopus'`、`turn:0`、`position.space:null`；仅章鱼可提交 `SETUP_SHARK_DEN` 选 4 个巢穴之一置入鲨鱼后进入第 1 回合 `octopus`，鲨鱼/非巢穴/提前出牌双层拦截；移除初始化抽巢 `random.int(4)` 消耗（62→61 RNG） | `engine/kelp-engine.js`（`createGame`、`setupSharkDen`、`buildLegalCommands`）；`ui/table.js` | `engine/blind-review-stage2.test.js`「Stage2A A-1」；`engine/growth-timing-regression.test.js`；`engine/natural-seed-draw.test.js`；`engine/octopus-role.test.js` |
| BR2A-02 | `B1-1` & `B1-2`（移动 180° 与放置互斥）：`Agile` `reversed:true` 时 2 度水流格仅允许沿 `incoming.id` 方向返回并禁行原前进方向出口；`PLACE_CURRENT` 与 `options.currentPlacements` 双层禁止放置到鲨鱼当前所站水流格 | `engine/kelp-engine.js`（`legalMovementPaths`、`sharkPlaceCurrent`、`buildOptions`） | `engine/blind-review-stage2.test.js`「Stage2A B1-1」「Stage2A B1-2」；`engine/shark-card-effects.test.js` |
| BR2A-03 | `B2-1` & `B2-2`（第 7 饥饿即时终局 & 绝境去豁免）：6/7 饥饿且对峙异色逃脱时立即将打击骰放上饥饿轨触发第 7 颗终局（章鱼胜 `exhausted`）并跳过生存策略；待使用区 `available` `daring` 不能作为 `isSharkNoStrikeDieHopeless` 豁免条件 | `engine/kelp-engine.js`（`confrontationChoice`、`finalizeConfrontationStrategy`、`isSharkNoStrikeDieHopeless`） | `engine/blind-review-stage2.test.js`「Stage2A B2-1」「Stage2A B2-2」；`engine/confrontation-rps.test.js`；`engine/confrontation-strategy.test.js` |
| BR2A-04 | `B3-1` / `A-4①`（成长板重掷窗口）：成长板 1 / 3 的 `REROLL` 仅允许在 `phase==='shark-move' && s.shark.drawWindow===true` 内使用；放置水流、移动之后及 `shark-actions` 内均双层拒绝 | `engine/kelp-engine.js`（`sharkReroll`、`buildLegalCommands`）；`ui/table.js` | `engine/blind-review-stage2.test.js`「Stage2A B3-1 & A-4①」；`engine/kelp-reroll.test.js`；`interaction/interaction.test.js`「重掷选择只接受引擎当前合法骰子」 |
| BR2A-05 | `B3-2` / `B5-2` & `B3-3`（出牌可行性与支付后目标并集）：`buildLegalCommands` 仅列出付费后仍满足全效果前置条件（`eat` / `swap` / `reveal-trap` / `hide` / `shuffle`）的合法章鱼牌；`≥1` 费学习牌顶层 `requires.target.legalGains` 包含支付翻块后新揭示的合法交换区且按 `amount` 过滤可完成性 | `engine/kelp-engine.js`（`playCardRequirements`、`buildLegalCommands`、`shufflePayments`、`learnTargetOptions`） | `engine/blind-review-stage2.test.js`「Stage2A B3-2 & B5-2」「Stage2A B3-3」；`engine/negative-legality.test.js`：`NEG-15`、`NEG-18` |
| BR2A-06 | `B4-1`、`B4-2`、`B4-3`（陷阱与多骰失效回袋）：`observantPending` 与命令生成同源；`hide-2` 拒绝重复 `zoneIds` 与非数组参数；多骰依次揭示期间若前序位移导致搜索目标不再隐藏或打击目标不再合法，自动退回骰袋并记录 `ACTION_DIE_RETURNED` | `engine/kelp-engine.js`（`observantPending`、`resolveTrap`、`isStagedActionValid`、`revealAction`、`resumeStagedActions`） | `engine/blind-review-stage2.test.js`「Stage2A B4-1」「Stage2A B4-2」「Stage2A B4-3」 |
| BR2A-07 | `A-2②`、`A-3`、`A-4②`、`A-5①`、`A-6`（剩余 2A 定案与版本）：`moveSharkDenCandidates` 排除鲨鱼当前所占巢穴（若他巢全占仍选其他 3 巢）；允许投机 `SHARK_REFRESH_CARD` 且不设 `marketRefreshMustBuy` 强买；0 费牌可在 0 颗储能骰时购买且不加饥饿/不加 +5；多步学习同次禁止复用同一交换格或立即购回刚换出块；`PUBLIC_COMMAND_TYPES` 补全全部学习/混洗与阶段 2 新指令；版本升至 `kelp-day-v15-graph-26-blind-review` | `engine/kelp-engine.js`（`moveSharkDenCandidates`、`sharkRefreshCard`、`sharkBuyCard`、`validateGains`、`nextLearningContext`、`PUBLIC_COMMAND_TYPES`、`VERSION`） | `engine/blind-review-stage2.test.js`「Stage2A A-2②」「Stage2A A-3」「Stage2A A-4②」「Stage2A A-5①」「Stage2A A-6」；`engine/negative-legality.test.js`：`NEG-13`；`engine/shark-energy.test.js`；`engine/card-catalog.test.js` |
| BR2B-01 | `B5-1` / `2B-1` & `B5-3`（牌名校准与鲍鱼收尾）：`O1-2` 校准为「隐蔽伪装」，`O2-5` 校准为「故作伎俩」，全目录 `namePending=false`；南非鲍鱼可选学习当后续可学项为空时不再输出 `CONTINUE_LEARNING`，仅提供 `END_LEARNING` | `engine/card-catalog.js`；`engine/kelp-engine.js`（`buildLegalCommands`） | `engine/blind-review-stage2.test.js`「Stage2B B5-1 / 2B-1」「Stage2B B5-3」；`engine/card-catalog.test.js`；`engine/learning-staged.test.js` |
| BR2B-02 | `B6-1` & `2B-4`（留牌不获骰 & 供应不足取 `0..N`）：`Adventure` 留作待使用牌时激活仅执行一次性牌面效果（不再从供应拿骰，废除 `AVAILABLE_CARD_ACTIVATED` 获骰路径）；购买或拿骰遇供应不足时按现存 `0..N` 取骰不拒收；`Hungry`（即使 `available`）在袋空时仍允许回收场上水流骰 | `engine/kelp-engine.js`（`takeSharkSupplyDice`、`activateAvailableCard`、`canOfferCard`、`sharkAdventure*`、`sharkHungry`） | `engine/blind-review-stage2.test.js`「Stage2B B6-1 & 2B-4」；`engine/shark-adventure.test.js`；`engine/shark-available-activation.test.js`；`engine/shark-energy.test.js` |
| BR2B-03 | `B6-2` & `B6-3`（敌意主动发动 & 欺诈可选窗口）：`Hostile` 购买后保持 `used:false`，由鲨鱼在己方回合通过 `SHARK_HOSTILE` 手动激活（仅剩最后 1 对时拦截）；`Fraud` 在非中央搜索揭示章鱼时进入 `phase:'fraud'` 可选窗口，可选 `SHARK_FRAUD` 交换中央块或 `SHARK_SKIP_FRAUD` 保留牌未用 | `engine/kelp-engine.js`（`canActivateHostile`、`sharkHostile`、`offerFraudOnOctopusSearch`、`sharkFraud`、`sharkSkipFraud`）；`interaction/interaction.js`；`ui/table.js` | `engine/blind-review-stage2.test.js`「Stage2B B6-2」「Stage2B B6-3」；`engine/shark-fraud-hostile.test.js`；`engine/negative-legality.test.js`：`RULE-15` |
| BR2B-04 | `B6-4` / `2B-2` & `2B-3`（Swift 双段独立递减 & Vigilant 延后储能）：`Swift` 经由中间空水流格的两段移动各自独立严格递减（跨段无需递减，同段仍禁止非递减）；`Vigilant` 保存的骰子可在后续回合（`s.turn > c.savedTurn`、`shark-actions` 无暂存或 `shark-energy` 购/刷前）经 `SHARK_VIGILANT_STORE_ENERGY` 移入储能区 | `engine/kelp-engine.js`（`swiftMovementPaths`、`sharkVigilantStoreEnergy`、`buildLegalCommands`）；`interaction/interaction.js`；`ui/table.js` | `engine/blind-review-stage2.test.js`「Stage2B B6-4 / 2B-2」「Stage2B 2B-3」；`engine/swift.test.js` |
| BR2-REG | 新版随机序列与耗尽全轨迹回归：重构 `seed 176` 自然耗尽轨迹（`cur-12`，269 步、`exhaustionEventsHash` 锁死校验）与 `seed 1`/`4`/`8`/`9`/`10`/`17` 确定性断言；全 JS 单测与 Python 安全检查全绿 | `scripts/exhaustion-seed176.mjs`、`scripts/verify-natural-save.mjs`、`engine/fullgame-exhaustion.test.js`、`engine/fullgame-natural.test.js` | `npm test`（440 项：435 通过 / 5 PRE-SKIP / 0 失败）；`python3 -m unittest discover -s src/kelp -p 'test_*.py'`（5/5 OK） |

## 阶段 3：纯 Node 千局随机对撞（Fuzzing）+ 守恒断言 + 白话战报

| 编号 | 可验收契约 | 实现位置 | 验证 |
|---|---|---|---|
| S3-01 | 纯浏览器兼容 ESM 守恒与隐私校验器：校验 18 块（含备品区/`eat-pile`/`food-track`/`pendingShuffle` 双向一致性）、35 骰（15 蓝/10 黄/10 红、ID 唯一、容器界限与数值约束）、24+23 实体牌守恒、非终局 `legalCommands` 非空且均属 `PUBLIC_COMMAND_TYPES`、`decisionRoles` 一致及终局清空、双角色 `getView` 零序列化递归令牌集合隐私黑名单（含 `die-1`/`die-10` 整词边界与 DAG 环/共享识别），以及 `applyCommand` 无副作用与同 seed 重放零漂移 | `engine/invariants.js`（`collectPrefixedTokens`、`checkViewPrivacy`、`checkFiniteJsonValues`、`checkStateInvariants`、`checkApplyCommandNoSideEffects`、`checkReplayDeterminism`） | `engine/invariants.test.js`（10/10 全绿）；1,000 局对撞每步 100% 全量校验通过 |
| S3-02 | Fail-closed 守恒单测与固定种子烟雾测试：针对 18 块、35 骰、24+23 牌、停滞/异常终局、双视角隐私泄密（含 `die-1`/`die-10` 不误报）、`applyCommand` 篡改副作用、重放漂移提供逐类必拒（`ok: false` + 精确违例码）反测，并覆盖 `seed 1..20` 完整自然烟雾与白话战报无「棋盘」用语断言 | `engine/invariants.test.js` | `node --test engine/invariants.test.js`：10/10 全绿（「初始状态通过完整状态守恒与视角隐私检查」「18 方块守恒…」「35 骰守恒…」「24+23 牌守恒…」「非终局死锁与终局缺胜者均必拒」「getView 隐私黑名单…」「applyCommand 无副作用校验…」「同 seed 重放一致性校验…」「固定 20 局随机对撞烟雾测试」「中文白话战报导出…」） |
| S3-03 | 纯 Node 随机对撞与中文白话战报导出：支持 4 档纯视角确定性策略（`balanced-random`/`shark-hunter`/`octopus-forager`/`market-chaos`）、`worker_threads` 并行（`--workers`）、`--start-seed`、`--games`、`--max-steps` 与 `--seed=N --report`，跑满 1,000 局退出码为 `0`（0 崩溃、0 死锁、0 守恒违例、0 重放漂移、0 隐私泄露），并人工审阅 3 局不同终局中文白话战报无违背桌游直觉的结算 | `scripts/fuzz-invariants.mjs` | `node scripts/fuzz-invariants.mjs --start-seed 1 --games 1000 --max-steps 1200`（2 线程耗时 `293.41s`，`1000/1000` 均终局、`148,012` 步 0 失败；章鱼出牌 24/24、鲨鱼购牌 23/23、陷阱 4/4、食物 4/4；终局分布：章鱼绝境/饥饿 944、鲨鱼对峙 52、章鱼四食 4）；人工审阅 `--seed=525`（鲨胜·对峙）、`--seed=2`（章鱼胜·四食，含欺诈与龙虾全隐）、`--seed=503`（章鱼胜·无红骰绝境，含敌视/Swift/Daring/混洗） |
| S3-PERF | 零语义变更探测与静态视图克隆优化：`cloneLearningProbe(s)` 替代全量 `JSON.parse(JSON.stringify(s))`、`validRevealSubsets` `cost===0` 快速返回、`learningPayments` 复用 `precomputedLegalGains`，并缓存 `sharkSupportNotice()` 与 `geometryView()` 静态模板 | `engine/kelp-engine.js`（`cloneLearningProbe`、`validRevealSubsets`、`learningPayments`、`learnTargetOptions`、`sharkSupportNotice`、`geometryView`） | 已有测试由 47.08s 提速至 ~15s，且全量单测 0 差异通过 |

## 阶段 4：`?debug=1` 本地双标签页同步 + `Scenario Fixtures`

| 编号 | 可验收契约 | 实现位置 | 验证 |
|---|---|---|---|
| S4-01 | 纯浏览器兼容场景直达器：提供 12 个高危边界场景（含 `trap-keen-prompt`、`empty-market-energy`、`confrontation-duel`、`confrontation-last-pair`、`fraud-prompt`、`shuffle-dual-role`、`octopus-learn-eat-hidden`、`shark-no-strike-hopeless-brink`、`shark-vigilant-store-energy`、`shark-swift-two-segments`、`shark-growth-reroll-window`、`fresh-setup`）与全部 23 张实体鲨鱼牌直达场景（`card-shark-S1-1`..`card-shark-S4-5`），支持 uint32 `&seed=` 覆写；每个场景通过 `assertStateInvariants` 并立即开放目标合法命令 | `engine/debug-fixtures.js` | `engine/debug-fixtures.test.js`（7/7 全绿：「目录列表包含精确 12 个边界场景与 23 张实体鲨鱼牌场景（共 35 项）」「全部 35 项夹具在多个 uint32 seed 下均通过状态守恒、历史清空与确定性重构」「全部 23 张实体鲨鱼牌夹具在多个 seed 下均暴露可执行目标牌命令且执行后守恒」「边界场景：fresh-setup、trap-keen-prompt 与 empty-market-energy」「边界场景：confrontation-duel、confrontation-last-pair、fraud-prompt 与 shuffle-dual-role」「边界场景：octopus-learn-eat-hidden、hopeless-brink、vigilant、swift 与 reroll-window」「Fail-closed：未知 fixtureId 与非法 seed 均抛出异常」） |
| S4-02 | `BroadcastChannel` 双标签页指令同步：在线路上只交换 `{ base, history, rev }`（及框架 `{ type, senderId, epochSeq, epochSender }`），绝不直传原始 `state` 或隐私秘密；提供 `HELLO` 后入补追、同 `rev` 确定性并发裁决（字典序较小 `senderId` 胜出，败方回滚且零死循环）与 fail-closed `checkStateInvariants` 重放校验 | `interaction/debug-sync.js` | `interaction/debug-sync.test.js`（5/5 全绿：「双标签页同步 trap-keen-prompt：鲨鱼跳过敏锐 -> 章鱼结算陷阱，零隐私泄漏」「双标签页同步 empty-market-energy：鲨鱼结束能量后储能清空、饥饿不变且切章鱼回合」「HELLO 后入补追：后打开的标签页自动同步领先端的场景切换与累积历史」「并发同 rev 冲突仲裁：字典序较小 senderId 胜出、败方回滚收敛且零死循环回弹」「Fail-closed 防篡改：拦截越界字段、requires 模板注入、状态泄漏键、非法命令与畸形 base」） |
| S4-03 | `?debug=1` 选项 A 面板与零污染集成：`ui/debug-panel.js` 挂载可折叠调试抽屉（12 边界 + 23 牌场景切换、seed 覆写、房间/rev/守恒徽章、一键开对侧视角页）；`ui/table.js` 仅在 `?debug=1` 时动态 `import('./debug-panel.js')` 并短路 `localStorage`（零读写污染），热座交替改显示无遮罩双窗等待条；非 `?debug=1` 零调试请求；`scripts/package-kelp-site.sh` 排除所有 `debug-*` 模块，打包版带 `?debug=1` 访问时静默降级零异常 | `ui/debug-panel.js`、`ui/table.js`、`scripts/package-kelp-site.sh` | `bash scripts/package-kelp-site.sh` 产出 22 个文件（`find sites/game/kelp -name '*debug*' \| wc -l` = `0`）；Chrome CDP 实测非 `?debug=1` 零 `debug-` 请求、打包版 `?debug=1` 零异常正常渲染「开局布置」 |
| S4-04 | 阶段 4 Node 单测与真实 Google Chrome 双标签页 CDP 验收：`debug-fixtures.test.js`、`debug-sync.test.js` 全绿，真实 Chrome 同上下文双窗实测 `trap-keen-prompt` 与 `empty-market-energy` 全程零 `#privacy-veil.open` 且跨窗同步、`localStorage` 零污染、非 debug 零请求、打包站点静默降级 | `engine/debug-fixtures.test.js`、`interaction/debug-sync.test.js` | Node `12/12` 全绿；`/usr/bin/google-chrome` 同上下文双窗 CDP：`trap-keen-prompt`（鲨→章 `88 ms`、章→鲨 `62 ms`、`rev=2`）、`empty-market-energy`（`218 ms`、`hunger=0`/`storedEnergy=0`）、抽屉切 `fraud-prompt`（`50 ms`），全程 `#privacy-veil.open=0`、哨兵 `localStorage` 未改写、零未捕获异常 |

## 阶段 5：23 张鲨鱼牌端到端浏览器回归与手感打磨收口

| 编号 | 可验收契约 | 实现位置 | 验证 |
|---|---|---|---|
| S5-01 | 全部 23 张实体鲨鱼牌（`shark-S1-1`..`shark-S4-5`）真 Chrome 双标签页端到端 UI 点击回归：每张牌均可通过真实 DOM 交互触发并完成（含 `Swift` 技能芯片激活、`Adventure` 拿骰与留牌双分支、`Vigilant` 次回合保留骰复用/入储能），双窗同步零卡死、零控制台/运行时报错、零 `#privacy-veil.open` | `scripts/e2e-stage5-23cards.mjs`、`ui/table.js` | `npm --prefix src/kelp run e2e:stage5`（真 Chrome CDP 双标签页）实测 `cardsCount: 23`、`boundariesCount: 10`，全部 `ok: true`；同步耗时 `maxSyncMs: 138`、`avgSyncMs: 78`；`shark-S3-3` 以键盘 `Enter` 激活（`usedKeyboard: true`） |
| S5-02 | 高危边界与核心版图手感修复：`empty-market-energy` 展示空牌列占位与准确文案；`shark-move` 选定蓝色水流骰时放置水流优先于移动终点避免点击吞没；`Vigilant` 跨回合保留骰可直接在骰盘点选参与放置/搜索/打击；`acquired-chip` 启用 `.is-activatable` 高亮、键盘 `Enter`/`Space` 激活、`Adventure` 待使用标与多选技能牌名指引；`sea-snail` 食物按钮修复 `food === 'sea-snail'` 匹配；饥饿轨骰子按 `current`/`search`/`strike` 真实颜色渲染 | `ui/table.js`、`ui/table.html` | 同一次 `e2e:stage5` 的 10 个边界全部通过：`empty-market-energy`、`shark-swift-two-segments`、`shark-vigilant-store-energy`、`blue-die-vs-move-overlap`（`cur-1`）、`confrontation-duel`、`confrontation-last-pair`、`shark-no-strike-hopeless-brink`、`shuffle-dual-role`（空混洗槽 2 个）、`octopus-learn-eat-hidden`、`shark-growth-reroll-window`；缺陷与回归见 `regressions.md` 的 `S5-R01`..`S5-R11` |
| S5-03 | 双视角 DOM 隐私零泄密与视口布局核验：在 `confrontation-duel`、`shuffle-dual-role`、`octopus-learn-eat-hidden`、`fresh-setup` 与 23 牌回归中，鲨鱼 DOM 不泄露任何隐藏方块真实身份/`blk-*`/章鱼手牌与抽牌堆/对峙未翻开选择，章鱼 DOM 不泄露鲨鱼骰池与暗牌库；`1600x1080` 与 `1280x800` 视口无横向溢出且关键控件无遮挡 | `scripts/e2e-stage5-23cards.mjs` | 同一次 `e2e:stage5`：`assertDomPrivacy` 全程通过；`1600x1080`（`scrollWidth 1600`）与 `1280x800`（`scrollWidth 1280`）均无横向溢出、折叠调试条与行动指引条无重叠；非 `?debug=1` 零 `debug-` 请求、零异常 |
| S5-04 | 保留现行过渡热座入口不变、Option A 打包隔离零回退（`sites/game/kelp/` 零 `*debug*` 文件）、全部单测/Python/平台脚本全绿，并同步更新 `regressions.md`、`requirements-checklist.md` 与云盘 `Spec_藻影追猎.md` | `scripts/package-kelp-site.sh`、`regressions.md`、`requirements-checklist.md` | `package-kelp-site.sh` 后 `DEBUG_FILE_COUNT=0`（22 个文件）；`npm test` 462 项 / 457 通过 / 0 失败 / 5 SKIP；`python3 -m unittest` 5 项 OK；`check-layout.sh`、`build-dist.sh`、`validate-site.sh` 均通过；打包站点 `?debug=1` 静默降级（无 `#kelp-debug-root`、零异常、显示「开局布置」）；`ui/` 与 e2e 脚本零禁用词（版图用语检查）；云盘 `Spec_藻影追猎.md` 已同步 |

## 阶段 6：纯前端启发式 AI + 本地双屏对战与退役热座

| 编号 | 可验收契约 | 实现位置 | 验证 |
|---|---|---|---|
| AI-01 | `src/kelp/ai/` 纯 ESM 模块零 DOM API（`window`/`document`/`localStorage`/`BroadcastChannel`）、零 `card-catalog.js`、零 `engine/kelp-engine.js` 直接依赖与零 `Math.random`；唯一入口 `createAiMemory(role)` 与 `chooseAiCommand({ view, legalCommands, memory, difficulty, rng })` 只读脱敏 `getView(state, role)`、不修改入参、返回纯 JSON `nextMemory`，篡改对手隐藏信息（暗方块真身/暗抽牌堆/鲨鱼暗牌库/骰袋序/暗进食堆序）不改变输出 | `src/kelp/ai/index.js`、`src/kelp/ai/belief.js`、`src/kelp/ai/search.js`、`src/kelp/ai/ai.test.js` | `ai/ai.test.js`：「AI-01 静态架构隔离审计：src/kelp/ai/ 零 DOM、零 card-catalog、零 kelp-engine 与零 Math.random」「AI-01 零偷看证明：篡改底层隐藏信息不改变双侧三档 AI 的决策与记忆」「AI-01 不可变性与 JSON 往返及确定性 rng 复现」 |
| AI-02 | 全阶段合法命令展开与双侧三档（`easy`/`normal`/`hard`）启发式及信念推理覆盖全流程（含并行开局 `SETUP_AUTO_PLACE_BLOCKS` 一次摆放 9 块、23 张鲨鱼牌/24 张章鱼牌、多步学习/进食、海螺、陷阱/敏锐/欺诈/敌视、混洗、对峙与生存策略），同 `seed`/`difficulty`/`rng` 100% 确定性复现 | `src/kelp/ai/index.js`、`src/kelp/ai/belief.js`、`src/kelp/ai/heuristics-shark.js`、`src/kelp/ai/heuristics-octopus.js` | `ai/ai.test.js`：「AI-02 信念推理：标准/困难记住已翻开再隐藏的非章鱼方块，并随混洗与 O3-3 精确更新」「AI-02 关键战术与反自杀约束：饥饿6禁自杀购牌/勇猛、并行开局自动盲摆、章鱼第4食直胜与无反制必逃色」「AI-02 全 35 项调试夹具（12 边界 + 23 鲨鱼牌）在三档 AI 下均可产出合法不报错命令」「AI-02 无头整局烟雾测试（三档双侧互打 9 局全部零崩溃、零死锁、零违例完赛）」 |
| AI-03 | 困难档有限预算信息集采样前瞻（纯基于 `view + belief` 投影与节点/时间硬上限保护，单步 P95 ≤ 120ms / Max ≤ 300ms）与秘密对峙混合概率博弈 | `src/kelp/ai/search.js` | `ai/ai.test.js`：「AI-03 困难档混合对峙与有限预算（P95 <= 120ms, Max <= 300ms）及极紧 budgetMs 截断保护」 |
| AI-04 | `scripts/ai-benchmark.mjs` 多线程（`worker_threads`）完成 ≥ 600 局配对种子双阵营互换压测：0 崩溃、0 死锁、0 `checkStateInvariants` 违例、0 非法指令；配对合并胜率 `标准 vs 入门 ≥ 60%`、`困难 vs 标准 ≥ 55%`、`入门 > 随机`；单阵营对固定标准档基准对手严格 `困难 > 标准 > 入门 > 随机`；困难档 P95 ≤ 120ms / Max ≤ 300ms | `src/kelp/scripts/ai-benchmark.mjs`、`src/kelp/package.json`（`benchmark:ai`）、`src/kelp/ai/` | `npm --prefix src/kelp run benchmark:ai`（900/900 局、143870 步、303.27s、workers=2）：0 崩溃/0 死锁/0 违例/0 非法；配对合并胜率 入门 vs 随机 54.5%(109/200)、标准 vs 入门 64.0%(128/200)、困难 vs 标准 60.0%(120/200)；单阵营 vs 标准对手：鲨鱼 random=3% < easy=8% < normal=27% < hard=34%，章鱼 random=57% < easy=64% < normal=73% < hard=86%；单步耗时：easy P50=0.12/P95=1.95/Max=30.14ms，normal P50=0.13/P95=2.53/Max=25.18ms，hard P50=0.16/P95=18.54/Max=61.03ms |
| AI-05 | 从 `interaction/debug-sync.js` 抽离纯净生产 `BroadcastChannel` 双窗同步模块 `interaction/local-sync.js`（零 `debug-*` 依赖）并新增 `interaction/ai-driver.js`；开局无参数/无存档先弹模式选择（单人人机执章鱼/执鲨鱼+三档难度、本地双屏一键弹副屏+同浏览器窗口互通提示），带显式模式或 `?debug=1` 直进；`ui/table.js` 封装极简异步串行演出队列（每步停顿 400–600ms + 高亮 + 人话播报，开局 AI 鲨鱼盲摆按 `zoneIds` 顺序依次呈现摆放次序） | `src/kelp/interaction/local-sync.js`、`src/kelp/interaction/ai-driver.js`、`src/kelp/ui/table.html`、`src/kelp/ui/table.js` | `interaction/local-sync.test.js` + `debug-sync.test.js`（9/9）、`interaction/ai-driver.test.js`；`e2e:stage5` Suite 4：4.1 模式弹窗、4.2 人机执章鱼（9 枚按序盲摆/AI 鲨鱼回合/刷新续玩）、4.3 人机执鲨鱼（含混洗放回交互） |
| AI-06 | 严格冻结 `engine/`（方案 A，零改动 `kelp-engine.js`）；升级 `interaction/local-save.js` 封装契约至 `kelp-local-save-2` / `graph-28-ai` 支持人机断点续玩（mode/seat/difficulty/aiRng/aiMemory），沿用 `kelp-local-save-1-seed-<N>` 槽位键显式拒收并锁定旧版 `kelp-local-save-1` / `graph-27` 及更旧热座存档 | `src/kelp/interaction/local-save.js`、`src/kelp/interaction/local-save.test.js` | `interaction/local-save.test.js`（v2 往返/旧档锁定/槽位键）、`engine/negative-legality.test.js` NEG-25；`git diff -- src/kelp/engine/` 为空；E2E 4.2 校验 v2 存档字段，4.5 校验旧档锁定与清除 |
| AI-07 | 彻底移除生产态 `#privacy-veil` 遮盖热座与单页热座切席按钮（保留 HUD `DEMO` 标识与 `?debug=1` 调试能力），更新 `scripts/package-kelp-site.sh` 纳入 `ai/` 与 `local-sync.js`/`ai-driver.js` 且维持线上 `*debug*` 文件数严格为 `0` | `src/kelp/ui/table.html`、`src/kelp/ui/table.js`、`scripts/package-kelp-site.sh` | `e2e:stage5` Suite 3（无遮罩/无切席按钮/DEMO 标识）与 4.4（生产双屏同步零 debug 请求）；`package-kelp-site.sh` 打包 29 文件、`find sites/game/kelp -name '*debug*'` 为空 |
| AI-08 | 全量单测（原有 467 项 + `ai.test.js` + `local-sync.test.js` + `ai-driver.test.js`）、Python 安全检查 5/5、`e2e:stage5`（含无热座适配、人机对战、本地双屏同步与旧档锁定回归）、`check-layout.sh`、`build-dist.sh`、`validate-site.sh` 全绿 | `src/kelp/scripts/e2e-stage5-23cards.mjs`、`src/kelp/package.json` | `npm --prefix src/kelp test`（483 项：478 通过 / 0 失败 / 5 跳过）、`python3 -m unittest`（5/5 通过）、`e2e:stage5`（cards 23 / boundaries 13 / stage6 5）、`check-layout.sh`、`build-dist.sh`、`validate-site.sh` 全绿 |

