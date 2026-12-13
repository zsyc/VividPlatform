# Kelp 已知回归与批次 A 边界

## 第三大步收尾

| 编号 | 症状/复现 | 根因或证据边界 | 修复位置 | 回归验证 |
|---|---|---|---|---|
| FG-R01 | 父代理 `--b3-case save-reload` 在第二次刷新报告10秒内页面未就绪 | 失败截图仅有HTML，版图图片与阶段尚未出现，无页面异常；不能断言唯一原因为CPU | `scripts/e2e-natural.mjs` 的 `waitReady` 等待新文档完整加载及阶段信息，最长60秒，失败输出状态和页面错误；不放宽恢复断言 | 原始 `kelp-fullgame-parent-save-browser-enemok03.log`；连续真实Chrome两次 `kelp-parent-save-rerun1-37iYx1.log`、`kelp-parent-save-rerun2-Dd8vpw.log` 均17检查通过 |

| 编号 | 症状/复现 | 根因 | 本批处理位置/状态 | 回归验证 |
|---|---|---|---|---|
| A-R01 | createGame开局章鱼抽牌堆8而非4，起始12而非8；快速学习0费、敏锐感官1费且缺后续 | engine/kelp-engine.js 的占位CARDS与初始化 | card-catalog.js仅登记真实实体；运行时未修复 | card-catalog.test.js：运行时隔离与占位基线；后续批次才迁移 |
| A-R02 | createGame自然市场与鲨鱼牌库为空，无法自然购买实体牌 | marketDataComplete=false及空数组 | 仅新增23张目录；运行时未修复 | 同上；既有自然seed测试继续保持 |
| A-R03 | 黄色对峙混洗自动分配位置，缺鲨鱼指定放回步骤 | 现有混洗直接随机分配 | 未改引擎，留待混洗批次；不是已修复 | 手动：构造strategy-yellow，选混洗后当前直接恢复鲨鱼行动；后续需双角色流程测试 |
| A-R04 | HANDOFF把同色反制标为“与官方不同”，与所引官方规则矛盾 | 文档错误标签 | HANDOFF仅修标签，保留用户裁定行为 | 人工复核§2：同色鲨鱼整局胜、异色逃脱；不改任何规则代码 |

以上运行时缺陷不以新增目录测试通过宣称解决。既有用户文件与回归证据不删除、不改写。

## B1（以上A记录为历史）

| 编号 | 症状/复现 | 根因 | B1修复位置/边界 | 回归验证 |
|---|---|---|---|---|
| B1-R01 | 原开局手4抽8、市场数量不实，虚构Hide进入自然牌库 | 旧12张起始占位 | createGame改为实体24、8起始，四市场各4洗牌；不接鲨鱼 | card-catalog.test.js：B1实体初始化；47张逐牌断言原样保留 |
| B1-R02 | 快速学习免费、无本次所得置顶、缺断点上下文 | 旧机制仅Learn2 | octopusPlayCard/continueLearning/resolveLearningTopdeck：费用1、强制逐项、所得引用、可选置顶；graph17拒旧档 | learning-staged.test.js：B1支付逐项学满后仅本次所得可置顶，JSON恢复及正常抽到同实体；B1草稿取消不扣费 |
| B1-R03 | 费用前候选用“所有块已揭示”放宽；UI自行估算学习能力 | 旧可完成性近似与UI复制规则 | learningPayments/合法gains按精确支付组合提供；interaction仅匹配模板，preview只渲染候选 | learning-staged.test.js：B1仅获得方块直接收尾；preview/octopus-window-learn.test.js：学习交换只显示实际支付方块 |
| B1-R04 | 真实牌学到后可能误走隐藏1等占位效果 | 按同名机制套旧实现 | runtimeSupport独立于牌面verified；快速学习本批完整、交换与食物保留既有机制，其余不可执行 | card-catalog.test.js：B1支持状态与静态核实分开；浏览器抽到未实现牌不伪执行 |
| B1-R05 | 置顶交互可覆盖矛盾角色；重复继续步骤可能作用于新堆顶 | 缺阶段身份及角色校验 | learningStep锁定提交断点；交互拒绝矛盾学习角色，置顶事件不含所选实体 | interaction.test.js：B1置顶交互确认取消、错误角色及陈旧步骤拒绝且视图不变；learning-staged B1闭环 |
| B1-R06 | 初始化与自然骰序旧断言不再成立 | 正确实体洗牌改变随机消耗 | 首个growth setup用例35→40；重新核准seed1/17两水流3，seed4水流1+搜索5；不补虚构洗牌 | growth-timing-regression首例（其余未改）；natural-seed-draw.test.js固定精确值 |
| B1-R07 | 实物食物无数字费用，接入后被旧数字费用比较错误拒绝 | 将not-printed的null传入数字支付校验 | 进食不走数字费用，仍检查对应牌/相邻/备用壳并揭示双方、废弃原实体；不扩展食物效果 | learning-staged.test.js：B1既有进食谨慎适配实物非数字费用（真实RED后修复；构造状态非完整链） |
| B1-R08（review P2） | 第二项Eat缺交换位测试漏learningStep，实际只测到陈旧步骤；库存不足用例因批量预选提前拒绝，未测到库存 | 仅检查被拒绝/非异常，未锁定规则原因，夹具入口不正确 | 仅修learning-sequence.test.js：先加强具体错误断言跑出RED，再提供当前learningStep；库存0/1排除替代来源并仅提交当前一步；另保留库存0/1/充足的批量预选拒绝保障；Eat上限也从自身当前阶段取token并锁定具体错误 | 同文件5用例GREEN：缺交换位精确错误、空堆/不能学满精确错误、批量逐项错误、Eat上限精确错误及状态/RNG/历史深等；review日志见HANDOFF §12 |
| B1-R09（review P1规则边界澄清） | B105“牌堆或置顶选择不泄漏”措辞可能被误读为禁止公开弃牌差分推断 | 未区分秘密数据直接暴露与公开信息合理推断 | 规则书kelp13.txt:1030–1033规定弃牌/废弃公开可查且查看不改弃牌顺序；getView公开discard正确，不改引擎，不隐藏/伪造/延迟公开弃牌。B105/README/HANDOFF明确允许公开discard及市场变化推断，只禁止直接暴露手牌、未公开draw、置顶候选/选择及私密pending | rejection-privacy.test.js：B1公开弃牌跨时点变化允许推断，鲨鱼无秘密draw/置顶候选/pending及直接选择事件；真实choose/skip断点检查，首次即GREEN（正确既有行为的规则边界测试，不伪造RED或引擎修复） |

旧测试迁移保留的保障：批量/重复学习拒绝、强制Learn2、Eat回合上限及延迟公开、支付后交换、取消、角色、终局、隐私、历史重放、骰子守恒及待续阻断。旧c1换physicalId、免费改支付1；新增置顶阶段须显式收尾，不删测试/skip/放宽断言。鲨鱼、混洗及四食物完整自然链未在B1新增验收。

## B2（以上为历史）

| 编号 | 症状/复现 | 根因 | B2修复位置/边界 | 回归验证 |
|---|---|---|---|---|
| B2-R01 | 旧隐藏执行器只接受一个`zoneId`，「隐藏伪装」若直接套用会只藏1块却宣称藏2 | 牌效参数未区分`count` | `octopusPlayCard`隐藏分支按`effect.count`校验并逐个隐藏；`buildLegalCommands`在可揭示块不足count时不出牌；`playCardRequirements`新增`hide-zones`候选 | octopus-rule-regressions.test.js「B2隐藏伪装恰好藏两个不同已揭示实体」「不足两个目标不能打出，隐藏1不冒充隐藏2」；preview「B2预览隐藏伪装选择两块才可确认」 |
| B2-R02 | 两张「灵活躲避」只有既有机制标记，没有按实体逐个验收 | 旧实现按同名机制视为已支持 | runtimeSupport对O1-3/O1-4返回`b2-complete`；支付与交换仍走既有正确路径，未造RD | octopus-rule-regressions.test.js「B2两张灵活躲避真实实体各支付1，交换保持状态且不能重复提交」；Chrome blend-swap/blend-skip两副本各自实际打出并入公开弃牌 |
| B2-R03 | 「全新战术」Learn1学完即清空上下文，缺少可选的废弃手牌/弃牌后续；公开界面只有`trashCount`，看不到真实废弃牌 | 学习收尾只处理快速学习置顶；视图未提供trash明细 | `finishLearningStep`为O1-6建立`pendingCardEffect`（`trash-choice`）；`resolveCardEffect`实现废弃与跳过并排除来源自身；`getView`新增公开`trash`牌面 | octopus-rule-regressions.test.js B2全新战术两用例；interaction.test.js后续取消；preview「B2预览全新战术废弃刚所得及显式跳过，双方可查真实废弃区」；Chrome tactics-trash/tactics-skip |
| B2-R04 | 「融入环境」隐藏后没有“仅交换刚藏块”的后续，易误换成别的方块 | 旧隐藏效果结算是终点 | 隐藏提交后建立`swap-hidden-block`上下文，绑定`hiddenBlockId`与`hiddenZoneId`；只允许该实体与正交邻块交换，或显式跳过；隐藏不可撤销 | octopus-rule-regressions.test.js「B2融入环境只交换本次刚藏实体，显式跳过保留隐藏，JSON后续不重扣」；preview对应UI；Chrome blend-swap/blend-skip |
| B2-R05 | 未决牌效后续可被抽牌、结束回合或其他命令绕过；错误角色/陈旧步骤可能提交 | 缺统一后续阶段守卫与步骤token | `applyCommand`统一拦截：存在`pendingCardEffect`时仅接受`RESOLVE_CARD_EFFECT`，并校验角色、来源实体与`effectStep` | octopus-role.test.js、interaction.test.js「B2交互后续取消不退已提交步骤，切角色清草稿，陈旧命令和矛盾角色拒绝」 |
| B2-R06 | 废弃候选或pending可能直接泄露给鲨鱼；反向风险是为防推断而隐藏真实公开区 | 信息公开边界未按规则区分 | 仅章鱼视图含`pendingCardEffect`；鲨鱼视图无候选/pending/直接选择事件；`discard`/`trash`按FAQ 1030–1033保持真实公开 | rejection-privacy.test.js「B2废弃候选和pending不直泄，实际废弃后双方真实公开且查看不改顺序」 |
| B2-R07 | 状态语义变化后旧档可能被静默接受 | 版本未升 | `VERSION`升`kelp-day-v15-graph-18-starter-effects`，graph17及更旧档明确拒绝，不迁移 | card-catalog.test.js仅迁移版本与支持矩阵运行时断言；47张静态逐牌断言未动 |

B2未纳入范围：两块混洗（O1-1/O1-8）、黄色生存策略双角色放置、其余章鱼牌效、四食物完整自然链、鲨鱼23张市场。B2完成只代表累计六个起始实体可验收，**不代表起始8张或24张完整可玩**。

## B3（以上为历史）

| 编号 | 症状/复现 | 根因 | B3处理 | 回归验证 |
|---|---|---|---|---|
| B3-R01 | 瞒天过海不可执行，且付费后不能校验两块隐藏目标 | 缺实体混洗执行器 | O1-1/O1-8各支付2后选两个不同仍隐藏块；入袋启动pendingShuffle | octopus-rule-regressions.test.js「B3两张瞒天过海」；自然Chrome seed4/1 |
| B3-R02 | 黄色策略自动随机分配位置，缺盲抽与鲨鱼指定空位 | 旧shuffleOctopusWithBlock一步结算 | 共用阶段机两次章鱼盲抽/鲨鱼放回，待续阻断及步骤token | confrontation-strategy-effects.test.js黄色策略；preview/confrontation-strategy.test.js；自然Chrome seed16 |
| B3-R03 | 混洗中身份、来源与角色容易泄露或重放 | 旧机制没有断点与决策角色 | 私有袋序只在状态中；角色视图仅有阶段/空位/数量；JSON断点及来源/步骤校验 | rejection-privacy.test.js「B3混洗各断点」；interaction.test.js「B3混洗交互取消仅重选」；octopus-rule-regressions.test.js B3 |
| B3-R04 | 黄色混洗若过早收尾可能丢打击骰或其他待结算，七饥饿未即时终局 | 混洗与对峙收尾耦合 | 最后一次放置后才调用原收尾 | confrontation-strategy-effects.test.js「B3黄色混洗完成前保留打击骰」「B3黄色混洗后恢复其他待揭示骰」；既有第三次对峙保障未删 |
| B3-R05 | 旧档不能表达袋与放置阶段 | 状态语义变化 | graph19，graph18及更旧档拒绝不迁移 | card-catalog.test.js运行时版本/旧档断言；静态47牌断言不改 |

B1/B2两条及五条Chrome路径均重跑通过；完整JS/Python与日志见HANDOFF §14。B3不扩展四食物完整链、其他章鱼牌效或鲨鱼市场。B2+B3联合独立复核尚待Hermes安排。

## B2+B3联合独立review反馈

| 编号 | 症状/复现 | 根因 | 本轮处理 | 回归验证 |
|---|---|---|---|---|
| B3-R06（P2） | 清空真实 `state.pendingGrowth` 的scratch mutant仍通过两条黄色混洗测试 | 测试误写内部状态 `state.shark.pendingGrowth`；该路径只存在于角色视图 | 仅修 `engine/confrontation-strategy-effects.test.js`：从真实袋中移动骰至根级待成长、待揭示、对峙及饥饿区，每个提交断点检查11骰唯一守恒及三类关键骰身份；运行时不改 | 本次真实测试只替换导入路径运行scratch mutant，两项失败；真实引擎两项通过；完整JS 360、Python 5通过。日志见HANDOFF §15；修正待独立复核确认 |

## B4

| 编号 | 症状/复现 | 根因 | 本轮处理 | 回归验证 |
|---|---|---|---|---|
| B4-R01 | 鲍鱼第一项学习后无步骤token，重复旧命令可能继续获取新堆顶 | 可选学习上下文未设置/校验 `learningStep` | 创建待续时分配步骤token，继续学习校验并更新；状态语义升graph20 | learning-staged.test.js「B4鲍鱼分步学习具当前步骤token」；真实RED/GREEN及完整回归见HANDOFF §17 |
| B4-R02（规则边界澄清） | 初版新增测试误要求隐藏从公开弃牌取回的名称 | 未区分公开弃牌取回与秘密抽牌候选 | 保留既有公开召回名称/机制ID；不泄未公开抽堆、私密候选及额外手牌信息 | rejection-privacy.test.js「B4海螺公开弃牌」；原误报RED及正确边界GREEN见HANDOFF §17 |

本地单项验证不代表独立复核完成；第四食物自然Chrome终局现已补验，见HANDOFF §18。

| 编号 | 症状/复现 | 根因 | 本轮处理 | 回归验证 |
|---|---|---|---|---|
| B4-R03 | 鲍鱼剩余两次但只有一个合法来源时UI不提供该来源，直接命令却能成功 | 候选生成误把可选学习视为必须完成所有剩余项 | 可选待续按当前一步生成候选；强制学习依然校验可学满；graph20不变 | learning-staged.test.js「B4鲍鱼可选学习只剩一项」RED→GREEN；preview「B4鲍鱼只剩一个来源」；自然Chrome鲍鱼两项及完整回归见HANDOFF §18；待聚焦复核 |

## B5子集（仅O2-2/O2-4；O2-1待裁定）

| 编号 | 症状/复现 | 根因 | 处理 | 回归验证 |
|---|---|---|---|---|
| B5-R01 | 两张隐藏后牌不可执行，旧隐藏执行器只支持固定count且无后续 | 牌面为min1/max2可变目标，且缺draw-choice | 隐藏分支支持min/max；建立统一pendingCardEffect的trash-choice/draw-choice，来源与step锁定 | octopus-rule-regressions.test.js「B5两实体」；preview「B5预览两牌」；Chrome四条 |
| B5-R02 | 抽1若复用补手牌函数会错误补至上限；空抽堆需先洗弃牌 | 缺专用单抽后续 | draw-choice调用单张drawCards（仅在空堆时洗弃牌），skip显式；无来源拒绝 | 同规则测试空堆重洗/无来源；自然Chrome draw/draw-skip |
| B5-R03 | 新后续语义与graph20不同 | 状态新增hiddenZoneIds/hiddenBlockIds及draw-choice | graph21，graph20及旧档拒绝不迁移 | card-catalog.test.js运行时旧档断言；完整回归 |

| B5-R04 | O2-1隐藏后若走普通出牌区路径，会在回合末再次进入弃牌形成重复 | 指定自身废弃与普通出牌共用played路径 | 主效果全量隐藏四个海藻区后直接把来源实体放入公开trash，并发布CARD_TRASHED；零目标不出牌且拒绝“仅自废弃” | octopus-rule-regressions.test.js「B5裁定O2-1」；preview；Chrome hide-kelp/hide-kelp-zero |

B5三牌均已本地实现与自验；O2-1零目标拒绝依据用户裁定消息 `1571034571909107824`（非规则书原文明示）。独立复核尚待Hermes聚焦本次增量；不代表B5章节已全部验收或整局完成。

## B6 O2-3遁入暗影

| 编号 | 症状/复现 | 根因 | 处理 | 回归验证 |
|---|---|---|---|---|
| B6-R01 | O2-3不可执行；若另写混洗会复制B3双角色流程 | 隐藏完成后的 after=shuffle 未接通 | 通用hide完成后按 `after.type==='shuffle'` 调用现有 `beginShuffle`，仅两刚藏实体入袋；不增牌号特判、不复制状态机 | octopus-rule-regressions.test.js「B6 O2-3」；preview/interaction专项；Chrome shadow |
| B6-R02 | 少于2个已揭示块时不应出牌；0目标不能混洗或自废弃 | 目标数量与来源状态必须校验 | 复用count=2校验与buildLegal门禁；直接命令精确拒绝且状态/RNG不变 | 同引擎测试0/1目标；Chrome shadow（1→2）与shadow-zero（0） |
| B6-R03 | 混洗袋序/抽中身份/内部blockId可能泄露 | 新增来源接入共享状态机 | 复用既有pendingShuffle视图过滤；事件只含公开区域 | rejection-privacy.test.js「B6遁入暗影袋序」；Chrome角色切换 |

B6仅O2-3本地实现与自验，未扩B7-B11；状态结构不变，graph21兼容、graph20及更旧拒绝。独立复核由Hermes安排，不自报通过。

## B7-B11 章鱼整合

| 编号 | 症状/复现 | 根因 | 处理 | 回归验证 |
|---|---|---|---|---|
| B7-R01 | O2-6学习完毕后无法把本次所得非Eat牌加入手牌 | 学习收尾只处理置顶/废弃 | `finishLearningStep`按目录after创建`to-hand-choice`，仅本次gainedCards且排除Eat；可skip | learning-staged.test.js B7两用例；Chrome o26 |
| B8-R01 | O2-5固定Learn1，无法按费用是否含陷阱锁定Learn3 | 学习数量写死 | `learningAmount`按本次支付块是否含陷阱选择1/3；候选/目标/剩余同步 | learning-staged.test.js「B8狡诈技俩」；Chrome o25 |
| B8-R02 | O2-8 Learn3后无废弃后续 | 收尾只识别O1-6 | 改为按目录`after.type==='trash'`生成trash-choice，覆盖O1-6/O2-8 | learning-staged.test.js「B8诡计多端」；Chrome o28 |
| B10-R01 | O3-2一次性选两对，未按第一次交换后的状态选第二对 | 旧swap应用全部pairs | 顺序模式先执行一对并建立`swap-pairs-sequential`，第二对按更新状态选择；无skip | octopus-rule-regressions.test.js「B10突然闪避」；preview；Chrome o32 |
| B11-R01 | 混洗硬编码2块，无法三块 | `beginShuffle`文案/流程按2块 | 按`zoneIds.length`通用化；O3-3含章鱼、O3-4含中央，三次盲抽/放回 | octopus-rule-regressions.test.js B11两用例；Chrome o33/o34 |
| B12-R01 | 24张最终两牌因规则未决曾无法实现 | O2-7隐藏时序/范围、O3-1已揭示陷阱目标未裁定 | 用户裁定后实现：O2-7学满两项后任意子集隐藏本次所得块；O3-1只可当前隐藏陷阱、先揭示再任意交换 | HANDOFF §23矩阵；完整JS/Python与o27/o31自然Chrome |
| B12-R02 | 三混洗UI按费用总和放行坏组合，凑满后目标不足；adapter保留默认target | `requires.reveal.candidates`仅为成员并集，preview未按完整支付前缀过滤，adapter未精确清空 | 引擎保留`shufflePayments`完整集合；preview按当前前缀可扩展支付启用按钮/overlay并可重选费用；adapter update/commit精确匹配完整支付，坏组合拒绝且清target | F1 render/adapter专项RED→GREEN；完整JS396/Python5；HANDOFF §23 |

版本升graph22（新增顺序交换后续与三块混洗语义），graph21及更旧拒绝，不迁移。O2-7/O3-1待Hermes转问用户；独立复核未完成。

## 鲨鱼市场 checkpoint（graph23）

| 编号 | 症状/复现 | 根因 | 处理 | 回归验证 |
|---|---|---|---|---|
| SH-R01 | 自然局鲨鱼市场/牌库为空，购买不可用 | createGame未接23实体 | 真实4市场+19牌库，marketDataComplete=true，市场/牌库实体唯一 | card-catalog.test；shark-energy真实购买 |
| SH-R02 | 购买曾动态创建骰ID，忽略有限供应 | 初期实现用nextDieId | 改为初始11+供应24固定35颗，购买按颜色从supply移入bag；不足拒绝 | shark-energy 35骰守恒专项 |
| SH-R03 | 旧空市场测试与旧seed/RNG假设失真 | 初始化新增23牌shuffle | 空市场改为显式耗尽fixture；seed1/4/17重新钉住；growth RNG 62；不调整洗牌迁就旧seed | natural-seed-draw、growth-timing、完整JS |
| SH-R04 | 23实体只有目录，已有机制未绑真实副本 | 旧synthetic cardId测试 | 真实physicalId映射到共享机制；Ruthless参数化/S1-4无效果；Swift仅确定子集 | shark-card-effects真实映射；待逐牌自然矩阵 |
| SH-R05 | B4 four-food 旧seed3在新市场shuffle后无法按时拿到O3-7，四食物自然Chrome中断 | 23牌shuffle改变后续RNG；旧固定轨迹不再合法，不是牌效缺陷 | 用纯引擎搜索合法轨迹，脚本改seed9的数据化自然计划；保留学习/进食/废弃/阶段/24守恒断言 | `kelp-shark-evidence-fourfood-Uuz51y.log`（57项全过）；`...-b4plan3-3mdLnG.log` |
| SH-R06 | B4 lobster 第二次ENERGY没有“结束 ENERGY”，旧脚本直接点击失败 | 真实市场有可购买牌时必须先购买；预览不再直接给结束按钮 | lobster分支改为“有购买则购买、否则结束”的自适应ENERGY流程，其余断言不变 | `kelp-shark-evidence-lobster2-vOJXXB.log` |
| SH-R07 | B3 yellow 旧seed16不再滚出可打击海藻区·东的打击骰 | 23牌shuffle改变RNG；打击骰点数/颜色变化 | 纯引擎搜索改seed10；按当前打击骰点数读取目标标签；对抗/逃脱/策略断言保留 | `kelp-shark-evidence-b3yellow4-PHcYcE.log`；`...-b3search2-sOfXui.log` |
| SH-R08 | 缺鲨鱼真实自然Chrome（市场/购买/补牌/跨回合） | S1购买只有引擎专项，没有自然鼠标证据 | 新增seed14自然case：买真实S1-6/6费、供应黄7→6、补S2-4、下一回合Ruthless；引擎侧确认bag9→10 | `kelp-shark-evidence-naturalmarket-Sy9UZn.log`；`...-sharkplan2-0ARye1.log` |
| SH-R09 | PLACE_CURRENT/MOVE 后仍能用 Daring，且使用 Daring 会关闭整个抽掷窗口，导致同回合 Ruthless 消失 | handler 缺 drawWindow 检查；使用后置 drawWindow=false；命令生成未按窗口过滤 | 要求 drawWindow=true；使用后保留窗口；命令生成同步过滤；负测精确拒绝且 state/RNG/history 不变 | `engine/shark-daring-window.test.js`；seed119 `kelp-shark-fix-final-daring-SvOZOu.log` |
| SH-R10 | 预览按硬编码名单把已实现残忍标“尚未接入”，S1-4“无效果”被追加假效果，Swift 无部分限制，notice 仍说市场未接入 | 展示层硬编码 cardId 名单，未使用 runtimeSupport | `#sharkCards`/市场标签改由 runtimeSupport 驱动；S1-4/Swift/未接入分别显示；notice 更新 | `preview/shark-card-display.test.js` |
| SH-R11 | 守恒测试只收集初始11颗，supply 少一颗仍绿 | 测试未包含 shark.supply | 守恒函数改为全35（含 supply），覆盖 Vigilant/购买/刷新/ENERGY/终局；保留11玩家骰子集断言 | `engine/dice-conservation.test.js`；独立 mutation M3 RED（见 `kelp-shark-mutation-matrix.md`） |
| SH-R12 | Fraud S2-2 未实现；搜索揭示章鱼无自动换中央块 | 运行时只有映射，无 handler | 仅在真实搜索揭示章鱼时自动触发；中心无块不触发且搜索仍成功；已触发过不重复交换；牌 used；事件/JSON/守恒 | `engine/shark-fraud-hostile.test.js`；seed750 `kelp-shark-fix-final-fraud-q4zllo.log` |
| SH-R13 | Hostile S3-3 未实现；购买后的立即对峙对移除缺失 | 运行时只有映射，无立即效果与固定购买顺序 | 购买顺序固定；随机只走 rng；随机移除对应一对；无对应牌明确无效果不虚构 | `engine/shark-fraud-hostile.test.js`；seed14 `kelp-shark-fix-final-hostile-OsnAwv.log` |
| SH-R14 | 蓝骰被当1–3面值，Ruthless/掷骰/骰值比较全部错误 | 旧原型残留 `DIE_FACES.current=3`；组件与全文均为标准六面1–6 | 全色改1–6；初始袋7蓝3黄1红与35骰身份/supply不变；重写seed1/4骰序并重跑自然路径 | `natural-seed-draw`；完整JS 419；`kelp-shark-dice6-*` |
| SH-R15 | Cunning S3-4 未实现，窗口内无法交换骰值 | 仅有机制映射，无 handler/命令 | drawWindow内交换两颗不同骰点数；不消耗骰/不改身份；全对候选、精确负测、used | `engine/shark-cunning.test.js`；seed1 `kelp-shark-dice6-cunning-0f2FS5.log` |
| SH-R16 | Adventure S3-5 未实现；无待使用公开区 | 仅有机制映射，无能量期抽牌/二选一/状态字段 | 抽牌库顶→拿骰（supply→bag，牌进弃牌）或留牌（公开待使用，首次使用时获骰）；市场不补；负测精确拒绝 | `engine/shark-adventure.test.js`；seed2 gain/keep Chrome |
| SH-R17 | Swift 仅简单额外一步，两段水流被旧“资料不足”排除；同一节点放置/移动 target 重叠导致 Swift Chrome 无法放置 | `swiftMovementPaths` 排除两段 firstCurrent；SVG target 覆盖 | 组合两段合法普通移动/整步递减/成长第一颗；`#actions` 增加放置入口；两条 Chrome 闭环 | `engine/swift.test.js`；`kelp-shark-swiftchrome-swift-s2-4-V19EyX.log` / `...-s4-2-SFuPNP.log`；render 断言 |
| SH-R18 | 新增 Adventure pending/available 状态仍用 graph23 会误读旧档 | 新公开区与 pending 字段 | 升 `kelp-day-v15-graph-24-shark-available`，graph23及旧档拒绝；不迁移 | `card-catalog.test`/`octopus-rule-regressions` 版本断言；完整JS |
| SH-R19 | Swift Chrome 未闭环；Adventure 留牌抽到立即/无时点牌无后续命令 | e2e 放置 target 被移动 target 截获；Adventure 语义由用户裁定3明确 | 修复 preview 放置入口并跑通两条 Swift Chrome；Adventure 按裁定3可留/不结算/无命令/标“已留待使用（无可用时点）”，不锁回合 | `kelp-shark-swiftchrome-*`；`engine/shark-adventure.test.js`；display 标签断言 |
| SH-R20 | 留牌 Reactive 激活后旧 bag 快照覆盖新 supply 骰，35→33 | `available` 在 activate 前快照，activate 后仍用旧集合赋值 | 激活后重新读取 bag；十类留牌激活统一 supply→bag 并守恒 | `engine/shark-available-activation.test.js`；repro GREEN |
| SH-R21 | 留牌 Hungry 不获骰，available 残留 | `sharkHungry` 未调用 activateAvailableCard | 空袋分支先校验、激活后抽骰；命令在留牌时不要求 spaceId | activation 测试 supply24→22/available=false/used=true |
| SH-R22 | pendingAdventure 门读错字段，END/BUY 可越过选择 | `state.pendingAdventure` 而非 `state.shark.pendingAdventure` | 修字段并加精确负测 | M8 RED `kelp-shark-accept-fix-m8-ozc77w.log` |
| SH-R23 | Cunning/Ruthless 拒绝 commandType 为 null；handler 异常被当规则拒绝 | 公开类型缺项；catch 吞异常 | 补齐/导出公开集合；内部异常抛出 | `engine/public-command-types.test.js`；M23 RED |
| SH-R24 | 测试同义反复/合成 Swift 卡/重叠用例只查按钮；同一节点移动/放置完全重合 | 守恒期望自算；假 DOM 无布局；target 重叠 | conservedAll 全35集合；Swift 真实卡；上/下半分层+真浏览器 elementFromPoint | 445 JS；40 seed fuzz；target-overlap Chrome |
| SH-R25 | 留牌 available 卡 supply 不足仍给出必然被拒命令；Hungry 袋空误报“骰袋不为空” | 命令生成未按 supply 过滤；执行 reason 顺序错误 | `canOfferCard` 与执行同源门控；Hungry 先报供应不足；UI 供应不足标签且保持 available | `engine/shark-available-activation.test.js`；`kelp-shark-supplygate-mutation-XfwR88.log` |

市场实体齐全不等于23牌效完成；Adventure/Cunning/Swift/蓝骰已实现并自验，Swift 两实体 Chrome 已闭环；独立验收4项必修与供应不足命令门已修。自然Chrome/40 seed fuzz为自验，非独立审查；23张逐条 Chrome 与 UI 命中 npm 化仍未覆盖。23实体矩阵见 `kelp-shark-advswift-23-matrix-eLoN1h.md`。

## 阶段 1：Rulebook v1.3 / FAQ 对齐（graph-25）

| 编号 | 症状/复现 | 根因 | 处理 | 回归验证 |
|---|---|---|---|---|
| V13-R01 | 回合末曾缺 `eatPileFoodId` 自动翻开与移区逻辑，且 `reserve` 内未出场食物方块可被当作 `kind:'block'` 单独学习 | `endOctopusTurn` 未调用顶牌翻开同步；`candidateLearningGains`/`validateGains` 未过滤 `type==='food'` | 新增 `learnableReserveBlockIds` 与 `revealNextEatTop`，在 `endOctopusTurn` 回合末把新顶牌对应食物移至 `eat-pile` 并更新 `eatPileFoodId`；`validateGains` 拒绝单独学习食物块 | `engine/negative-legality.test.js`：`NEG-15`、`NEG-17`；`engine/octopus-rule-regressions.test.js`「B12足智多谋」 |
| V13-R02 | 饥饿轨 6/7 且无红骰及无免饥饿获红骰路径时未及时终局；0 费学习牌在 `payments.length===1` 时曾跳过付费前状态同步 | 缺回合边界无红骰绝境检查；`playCardRequirements` 对 0 费单支付路径复用了未克隆基态候选 | 新增 `checkNoStrikeDieHopeless`（含 `hasReturnableStoredStrikeDie` 对成长板 2 `sum=6` 低谷的精确判定），限定仅在 5 处行动结算完毕/回合边界检查；0 费单支付使用 `clone(payments[0].target)` | `engine/negative-legality.test.js`：`NEG-18`、`NEG-26`；`engine/fullgame-exhaustion.test.js` |
| V13-R03 | 满 3 颗储能骰且已买 0 费牌、市场仍存在可买牌时，`legalCommands` 仍提前生成 `END_SHARK_ENERGY`，与 `applyCommand` 拒收不一致 | `buildLegalCommands` 判断 `energyPurchased > 0 && energySpent === 0` 时漏检 `storedEnergy.length >= ENERGY_SLOTS && affordable.length > 0` 与 `energyBlockedReason` | 将 `legalCommands` 门控与 `sharkEndEnergy` 完全同源对齐 | `engine/negative-legality.test.js`：`NEG-09`、`NEG-12` |
| V13-R04 | 双方仅剩最后 1 对同色对峙牌时打击仍进入盲选，且「敌意」仍可能把最后 1 对移空 | `resolveStrike` 未检测最后 1 对唯一匹配；`resolveHostilePurchase` 未在最后 1 对时保护 | 新增 `isLastMatchingConfrontationPair`；打击时跳过盲选直接 `shark` 胜并设 `autoMatched:true`；「敌意」按方案 B 仍可买牌拿蓝骰但置 `used=true`、发 `HOSTILE_NO_EFFECT`、`rng` 不消耗 | `engine/shark-fraud-hostile.test.js`「规则 15（方案 B）」；`engine/kelp-engine.test.js`；`engine/negative-legality.test.js`：`RULE-15` |
| V13-R05 | 场上有水流骰时 `discard-2-currents` 陷阱仍允许传入 `spaceIds: []` 逃避弃骰 | `resolveTrap` 与 `buildOptions` 仅设上界 `max:2`，缺少有水流时下界 `min:1` | 场上 `occupied.length > 0` 时要求 `spaceIds.length >= 1`，`options.trapChoices` 同步附带 `min` | `engine/negative-legality.test.js`：`NEG-21` |
| V13-R06 | 版图交互或存档规则语义改变后，`graph-24` 旧档与篡改历史需显式拦截 | 规则 11/12/15 改变状态语义与事件判定 | `VERSION` 升至 `kelp-day-v15-graph-25-v13-faq`，显式拒绝 `graph-24` 及更旧存档，不做静默迁移 | `engine/card-catalog.test.js`；`engine/octopus-rule-regressions.test.js`；`interaction/local-save.test.js`：`NEG-25` |
| V13-R07 | `B12足智多谋` 夹具在禁单学食物块后，第二步自动选用第一个 `block` 候选恰好换回了第一步刚放置到 `zone 1` 的同一块，导致终局仅剩 1 块新方块 | 原测试夹具依赖旧漏洞中立 `food` 块消耗另一个交换位，未筛选不同 `exchangeZoneId` | 更新 `octopus-rule-regressions.test.js` 第 2 步选取 `g.exchangeZoneId !== firstGain.exchangeZoneId`，使其落入夹具预置的第 2 个已揭示区 | `engine/octopus-rule-regressions.test.js`「B12足智多谋：学满两项后仅本次新得且仍在版图上的方块可任意子集隐藏」 |

## 阶段 2：独立盲审 2A + 2B 偏差修复与裁决回归（graph-26）

| 编号 | 症状/复现 | 根因 | 处理 | 回归验证 |
|---|---|---|---|---|
| BR2A-R01 | `Agile`（180° 掉头）在 20/20 2 度水流格未禁行原前进方向，可穿回原顺向出口 | `reversed:true` 仅做浮点点积 `> -1 + 1e-10`，而 2 度弯折切线夹角不为精确 `-1` | 在 2 度水流格 `reversed:true` 下严格仅放行 `p.id === incoming.id`；同步禁行原前进端 | `engine/blind-review-stage2.test.js`「Stage2A B1-1」；`engine/shark-card-effects.test.js` |
| BR2A-R02 | `PLACE_CURRENT` 可把蓝色水流骰直接放置到鲨鱼所占水流格，造成与鲨鱼重叠 | `sharkPlaceCurrent` 与 `buildOptions` 未排除 `space.index === s.shark.position.space` | 双层拒绝鲨鱼所在格；同步按 `A-1` 增设开局 `setup-shark-den` 由章鱼择巢 | `engine/blind-review-stage2.test.js`「Stage2A A-1」「Stage2A B1-2」；`interaction/interaction.test.js` |
| BR2A-R03 | 6/7 饥饿且秘密对峙异色逃脱时未立即放第 7 颗饥饿骰终局，反先进入生存策略；待使用区 `daring` 误豁免无红骰绝境 | `confrontationChoice` 把 `placeHungerDie` 延迟到 `finalizeConfrontationStrategy`；`isSharkNoStrikeDieHopeless` 把需红骰前提+加饥饿的 `daring` 当豁免路径 | 异色逃脱瞬间立即落入饥饿骰并判第 7 颗终局，跳过生存策略；绝境判定移除 `daring` 豁免 | `engine/blind-review-stage2.test.js`「Stage2A B2-1」「Stage2A B2-2」；`engine/confrontation-rps.test.js`；`engine/confrontation-strategy.test.js` |
| BR2A-R04 | 成长板重掷可在移动后 `shark-actions`（含揭示后）使用；`O1/O2/O3` 死牌混入 `legalCommands` 且学习牌顶层 `target.legalGains` 漏算付费后新翻格 | `sharkReroll` 阶段列表含 `shark-actions`；`buildLegalCommands` 未用完整子集/可行性预检；`playCardRequirements` 在未付费基态计算 `target.legalGains` | 收紧 `REROLL` 至 `shark-move && drawWindow`；`playCardRequirements` 合并付费后合法状态并按 `amount` 校核，`buildLegalCommands` 过滤所有不可打出章鱼牌 | `engine/blind-review-stage2.test.js`「Stage2A B3-1 & A-4①」「Stage2A B3-2 & B5-2」「Stage2A B3-3」；`engine/kelp-reroll.test.js` |
| BR2A-R05 | 陷阱 `observantPending` 检查曾与候选脱节；`hide-2` 允许重复 `zoneIds`；多骰前序位移使后一格变为不可搜/不可打时仍继续结算 | `resolveTrap` 缺去重/类型检查；`revealAction`/`resumeStagedActions` 只检范围未复检当前可见性 | `hide-2` 拒绝重复与非数组 `zoneIds`；新增 `isStagedActionValid` 在揭示前与恢复阶段将失效骰退回骰袋 | `engine/blind-review-stage2.test.js`「Stage2A B4-1」「Stage2A B4-2」「Stage2A B4-3」 |
| BR2A-R06 | 红色策略/回巢陷阱可放回鲨鱼当前所在格；ENERGY 禁投机换牌；0 费牌在 0 储能骰拒买；多步学习第二步可换回第一步刚换出块；6 个公开指令拒收 `commandType` 为 `null` | `moveSharkDenCandidates` 未排除当前格；`sharkRefreshCard` 强制 `marketRefreshMustBuy`；`sharkBuyCard` 无差别校验 `storedEnergy.length > 0`；`validateGains` 缺步间已用格/已换出块传递；`PUBLIC_COMMAND_TYPES` 漏列 | 按 `A-2②`、`A-3`、`A-4②`、`A-5①`、`A-6` 逐项定案修复，更新 `VERSION = 'kelp-day-v15-graph-26-blind-review'` | `engine/blind-review-stage2.test.js`（`A-2②`..`A-6`）；`engine/negative-legality.test.js`：`NEG-13`；`engine/shark-energy.test.js` |
| BR2B-R01 | `O1-2` 误写「隐藏伪装」、`O2-5` 误写「狡诈技俩」；南非鲍鱼剩 0 可学项仍生成空 `legalGains` 的 `CONTINUE_LEARNING` | 初版待定字形未对照确认；`buildLegalCommands` 无条件推送 `CONTINUE_LEARNING` | 校准名称与 `namePending=false`；空 `legalGains` 时停止发射 `CONTINUE_LEARNING`，只留 `END_LEARNING` | `engine/blind-review-stage2.test.js`「Stage2B B5-1 / 2B-1」「Stage2B B5-3」；`engine/learning-staged.test.js` |
| BR2B-R02 | `Adventure` 留牌激活二次拿骰、`Hungry` 袋空被供应 gate 误拒、供应缺骰整牌拒买；`Hostile` 买即自动移除；`Fraud` 自动交换；`Swift` 误禁跨段独立递减；`Vigilant` 无法在次回合移入储能 | 阶段 1 与旧原型逻辑混用 | 按 `B6-1..B6-4` 与 `2B-1..2B-4` 彻底对齐实拍原文与用户裁定，UI/交互同步适配 `SHARK_HOSTILE`/`SHARK_FRAUD`/`SHARK_SKIP_FRAUD`/`SHARK_VIGILANT_STORE_ENERGY` 与 `SETUP_SHARK_DEN` | `engine/blind-review-stage2.test.js`（全 23 例）；`engine/shark-fraud-hostile.test.js`；`engine/shark-adventure.test.js`；`engine/swift.test.js` |
| BR2-R03 | `setup-shark-den` 移除开局 `random.int(4)` 后原有固定 RNG 轨迹（62→61）与旧 `Swift` 跨段负例、`seed 176` 164 步轨迹过期 | 开局与单牌规则变更 | 重钉 `seed 1/4/17` 抽骰测试、`seed 9/10` 自然局、`swift.test.js` 同段 vs 跨段，并在 `cur-12` 重发现 269 步自然 `seed 176` 耗尽轨迹锁死哈希 | `engine/fullgame-exhaustion.test.js`；`engine/fullgame-natural.test.js`；`npm test` 435 通过 / 5 PRE-SKIP / 0 失败 |

## 阶段 5：23 张鲨鱼牌浏览器回归与 UI 缺陷修复

| 编号 | 症状 | 根因 | 修复位置 | 回归验证 |
|---|---|---|---|---|
| S5-R01 | 骰盘看不到 `Vigilant` 保存的骰子，无法点选 | 骰盘只渲染骰池 | `ui/table.js` `allSelectableSharkDice`、`#dice-tray-pool` 渲染（`data-from-vigilant`） | `scripts/e2e-stage5-23cards.mjs` 边界 `shark-vigilant-store-energy` |
| S5-R02 | 选中蓝骰后，与移动终点重叠的水流格点击被当作移动 | `showMoveDest` 先于 `PLACE_CURRENT` | `ui/table.js` `renderBoard`（放置邀请优先） | 边界 `blue-die-vs-move-overlap` |
| S5-R03 | 饥饿轨小骰不分颜色 | 未按 `current`/`search`/`strike` 加类 | `ui/table.js`、`ui/table.html` | 边界 `confrontation-duel`（`.hunger-die.strike` 计数 1） |
| S5-R04 | 空鲨鱼市场无占位、无准确提示 | 未渲染空牌列 | `ui/table.js`、`ui/table.html`（`.shark-market-empty`） | 边界 `empty-market-energy` |
| S5-R05 | 已购技能牌不可键盘激活、「待使用」不明显、多子命令不显示牌名 | 缺 `is-activatable`/键盘绑定 | `ui/table.js` `#acquired-row`、`pendingCardSkillId` 技能选择器 | 23 牌回归（`shark-S3-3` 键盘 `Enter`）、`shark-S3-5` KEEP 分支 |
| S5-R06 | 双窗调试对峙等待态不明确 | 无等待提示 | `ui/table.js` `renderDuel` | 边界 `confrontation-duel` |
| S5-R07 | `sea-snail` 食物按钮不出现 | 匹配值写成 `'snail'` | `ui/table.js` | 手动：章鱼视角食物效果区 |
| S5-R08 | 混洗放回时空区块槽无法点击 | `renderBoard` 跳过空 `pendingShuffle` 区 | `ui/table.js`（`.is-empty-shuffle-slot`） | 边界 `shuffle-dual-role` |
| S5-R09 | 暗置进食堆显示「已售罄」 | `count>0 && top===null` 未区分 | `ui/table.js` `buildOctMarketCards`、对手胶囊 | 边界 `octopus-learn-eat-hidden` |
| S5-R10 | `Swift` 芯片点击后版图无亮起终点、路线文案出现「undefined」 | `moveTargets[].nodeId` 是 UUID，UI 却按 `SPACE_NODE` 数字键查表，且 `describeMove` 读不到 `destination` | `ui/table.js` `moveTargetSpaceId`/`moveTargetRectKey`/`describeMoveTarget` | 23 牌回归 `shark-S2-4`/`shark-S4-2`、边界 `shark-swift-two-segments`（断言文案不含 `undefined`） |
| S5-R11 | `Vigilant` 保存骰仅有「移入储能」命令时仍不显示在骰盘 | `allSelectableSharkDice` 只认放置/搜索/打击命令 | `ui/table.js` `allSelectableSharkDice` 加入 `SHARK_VIGILANT_STORE_ENERGY` | 边界 `shark-vigilant-store-energy` |
| S5-R12 | 「快速学习」等两步/三步学习牌在第 2 项点击「选择下一项学习」后市场与备用池不高亮、无法继续学习 | `CONTINUE_LEARNING` 的候选挂在 `requires.gain`，而 `table.js` 4 处只读 `requires.target` | `ui/table.js` 新增 `commandTarget`/`exchangeZonesForPendingGain` 统一兼容 `requires.target || requires.gain` | `interaction/learning-ui-contract.test.js`；`scripts/e2e-stage5-23cards.mjs` `octopus-fast-learning-two-steps` |
| S5-R13 | 「南非鲍鱼」食物效果在桌面 UI 连续点选多项学习会被引擎拒收「每步只能选择一项学习」 | `table.js` 误将多项攒入 `foodGains` 一次提交，与引擎单步提交 + `pendingLearning` 契约不符 | `ui/table.js` `submitGainChoice`/`renderActionStrip` 改为单步提交与「跳过学习（0 项）」 | `interaction/learning-ui-contract.test.js` |
| S5-R14 | 成长轨骰子全画成黄色且游过水流后未展示 `pendingGrowth`；进食牌始终显示「缺食物」；界面透出 `cur-9`/`kelp-n`/UUID 路径与冗余悬停浮窗 | `.growth-pips` 漏传颜色类且未渲染 `pendingGrowth`；`table.js` 读不存在的 `pile.foodAvailable`；直接展示事件原文 `cur-N` 与重复 `bindInspector` | `ui/table.html`、`ui/table.js` 新增颜色类/待成长预览、`eatPileFoodId` 判断、`humanizeUiText` 并移除 6 处冗余浮窗 | `scripts/e2e-stage5-23cards.mjs` `octopus-fast-learning-two-steps`、`shark-growth-color-and-pending` 与玩家文案禁词门禁 |
| S5-R15 | 开局仅章鱼选巢、9 枚起始方块由随机数自动摆入版图，缺鲨鱼盲摆与双方无序并行开局 | `createGame` 提前把 `bagBlocks` 放入 `zones` 且仅设 `setup-shark-den` 单边阶段 | `engine/kelp-engine.js`（`graph-27`）、`engine/invariants.js`、`interaction/interaction.js`、`ui/table.js` 新增 `phase='setup'`、`SETUP_PLACE_BLOCK`/`SETUP_AUTO_PLACE_BLOCKS` 并行开局与零泄露守恒 | `engine/parallel-setup.test.js`；`scripts/e2e-stage5-23cards.mjs` `parallel-setup-dual`；全量单测 |
