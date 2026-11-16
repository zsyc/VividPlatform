# Kelp 版图生成器

`src/kelp/` 集中存放 Kelp 源码和本地资料。Python 生成器和本说明可由 Git 跟踪；`local/` 整体被 `.gitignore` 忽略，不得强制加入 Git。忽略并不等于备份，迁移机器或克隆仓库时须另行复制 `local/`。

```text
src/kelp/
├── render_manual_layout.py    v15 生成器源码
└── local/                     本地资料，不跟踪、不发布
    ├── baseline/v15/          用户确认的地图 ZIP、背景、双视角图及原脚本
    ├── inputs/                本地渲染字体
    ├── experiments/           交互原型和三层联通实验压缩包
    └── output/                重新生成的图片，不覆盖 baseline
```

## 生成预览

依赖 Python 3 和 Pillow。以下路径相对于仓库根目录：

```bash
python3 src/kelp/render_manual_layout.py \
  --map-zip src/kelp/local/baseline/v15/藻影追猎地图.zip \
  --background src/kelp/local/baseline/v15/背景.jpg \
  --font src/kelp/local/inputs/NotoSansSC.otf \
  --output-dir src/kelp/local/output/v15
```

生成鲨鱼、章鱼两张 JPG。仓库内部的输出仅允许放入 `src/kelp/local/output/`；也可以输出到仓库外。基线图和原始输入只作参考，不应被新实验覆盖。

## 三层联通实验（不是完整游戏）

**整局自然验收自测（graph24，待独立审查）：**固定 seed 的真实鼠标局已覆盖四食物胜、同色对峙鲨胜、第七饥饿章胜、四成长板翻面后已用骰回袋、分阶段本地存档，以及 Fraud／Hostile／Adventure留牌／陷阱／异色对峙交叉完整局。seed176另真实走完164步：鲨鱼牌库耗尽、市场逐渐缩减，市场空且饥饿6时仍继续，第七饥饿才章鱼胜；资源耗尽本身不是终局。入口 `node scripts/e2e-natural.mjs --b3-case exhaustion`。该轨迹不验证“已经空市场的下一次 ENERGY 阶段”，不代表多人认证、所有规则边界或23张逐牌Chrome均已验收。以下批次说明保留各自当时范围，当前结果以本段和 HANDOFF §31 为准。

**鲨鱼市场与规则修复（graph24）：**23张鲨鱼实体已进入真实运行时：4张公开市场+19张牌库，购买从35颗有限骰供应（初始11+供应24）移入骰袋。蓝/黄/红骰均为标准六面 1–6（`kelp13.txt:42`，旧蓝骰1–3原型残留已修正）；初始袋仍为7蓝/3黄/1红，35骰身份与supply不变。已实现并绑定真实实体的能力包括 Reactive/Vigilant/Daring/Hungry/Relentless/Observant/Agile、Ruthless、S1-4 无效果、Fraud（搜索揭示章鱼自动换中央块）、Hostile（购买立即随机移除对应一对对峙牌）和 Cunning（抽取和掷骰期间交换骰池两颗不同骰的点数）。Daring/Cunning 均限制在 `drawWindow`；展示层由 `runtimeSupport` 驱动，S1-4 显示“无效果（Aggressive 仅获骰）”，Swift 已实现两段合法移动/整步递减；Adventure 已实现（拿骰/留待使用，立刻/无时点牌标“已留待使用（无可用时点）”）。骰子守恒测试覆盖含 supply 的全 35 颗。自然 Chrome 已补：seed14 Ruthless/Hostile、seed119 Daring、seed750 Fraud、seed1 Cunning、seed9 四食物终局。23 实体自然购买已用真实 seed 全部验证；23 个 implemented 能力均已绑定真实实体；Adventure 拿骰/留待使用两分支、Cunning、Swift 两实体 Chrome 自然轨迹均已跑通；Swift Chrome 修复了移动/放置 target 重叠的生产 UI 死路。独立验收 4 项必修已修：留牌 Reactive 不再覆盖 bag 丢骰、留牌 Hungry 统一获骰、pendingAdventure 门使用正确字段、Cunning/Ruthless 拒绝保留 commandType；内部异常不再伪装成规则拒绝；同一 Current 的放置/移动按上半/下半分层并可分别命中。留牌供应不足时不再生成必然被拒的获骰命令，UI 显示“供应不足，无法使用”并保持 available；notice 维持 23 implemented / 0 partial / 0 not-implemented，依据为完整 445 JS + 5 Python + 40 seed 每步守恒 fuzz + 关键 Chrome。仍未覆盖：23 张逐条 Chrome、UI 命中分层仅浏览器探针未进 npm test；不宣称整局验收完成。当前版本 `kelp-day-v15-graph-24-shark-available`（新增 Adventure 待使用公开区与 pending 状态；graph23及旧档拒绝）。以下为章鱼历史说明。

**章鱼24张整合更新（graph22）：**本轮补齐 O2-6敏锐感官、O2-5狡诈技俩、O2-8诡计多端、O2-7足智多谋、O3-1这是陷阱！、O3-2突然闪避、O3-3墨汁云雾、O3-4铤而走险；连同既有牌，共24/24张本地实现并有自然/专项证据。O2-7按用户裁定在学满两项后任意子集隐藏本次所得块；O3-1仅可选择当前隐藏陷阱，揭示后任意交换。24张牌效及整合验收已通过独立复核，不宣称所有边界均已自然覆盖，也不宣称整局或鲨鱼完成。当前状态版本为 `kelp-day-v15-graph-22-complete`，graph21及更旧存档拒绝。以下为历史批次说明。

**B6更新：**O2-3「遁入暗影」已在本地实现：零费隐藏恰好2个不同已揭示块后，仅这两个刚藏实体进入既有的章鱼盲抽／鲨鱼指定空位混洗；恢复章鱼行动，来源牌回合末只进一次弃牌。少于2个目标不可打出。该牌复用现有混洗状态机，未新增状态字段，当前仍为 `kelp-day-v15-graph-22-complete`；B6独立复核已通过；不宣称整局完成。以下为历史批次说明。

**B5子集更新：**O2-2「光线把戏」、O2-4「眼皮底下」与O2-1「隐入海藻」已在本地实现。前两张零费隐藏1或2个已揭示块，分别接可选真实废弃或恰抽1张；O2-1零费隐藏四个海藻区全部已揭示块后把本卡直接放入公开废弃区。依据用户裁定（消息 `1571034571909107824`），海藻区没有已揭示块时不可打出，也不能只自废弃；该条不是规则书原文明示。三牌已通过独立复核，B5验收完成；不宣称整局完成。当前状态版本为 `kelp-day-v15-graph-21-hide-followups`，graph20及旧档拒绝。以下为历史批次说明。

**B4更新：**四个食物实体的市场学习、配套块入场、牌回流、相邻进食、废弃和一次性效果已有自然浏览器分项验证；龙虾效果也验证了保存至后续回合。鲍鱼可免费学习0–3项，海螺可搜索抽牌和/或公开弃牌，蟹将手牌上限变为5。seed3自然浏览器路径已验证第四食物立即终局；审查反馈修复后仍待聚焦独立复核，不代表24张章鱼牌或完整整局已完成。以下B3描述为历史批次范围。

**B3：起始8个独立实体的牌效及黄色策略混洗已通过本地验证，独立复核已通过；本段保留该批次范围，不代表完整整局。** 自然开局是快速学习＋其余7张起始洗抽3，手4抽堆4，四市场各4张独立实体。快速学习支付1并逐项学满2；隐藏伪装藏2；两张灵活躲避各自支付1并相邻交换；全新战术强制学习1后可废弃或跳过；融入环境藏1后可交换刚藏块或跳过。两张瞒天过海各支付2、选择费用后仍隐藏的两个不同块，入袋后章鱼盲抽，鲨鱼指定空位，重复两次。黄色策略可整体跳过，也可藏章鱼后跳过混洗；一旦入袋必须完成。界面显示真实公开弃牌及废弃区。其余未实现牌可学习但不能执行；鲨鱼23张只有静态目录，运行时市场仍空。

当前状态版本为 `kelp-day-v15-graph-24-shark-available`；graph23及所有旧存档/历史明确拒绝，不迁移。下文旧版本机制描述不构成兼容承诺。

**公开信息与保密边界**：规则书v1.3 FAQ（`kelp13.txt:1030–1033`）规定弃牌/废弃公开可查，查看不得改变弃牌顺序。鲨鱼视图公开真实弃牌是正确行为；例如某张公开弃牌迁入抽堆后，玩家可以根据前后弃牌差分推断它的去向，市场变化也可作为推断依据。这里不承诺消除合理推断，也不隐藏、伪造或延迟公开区。保密要求是：不直接暴露章鱼手牌、未公开抽堆身份/顺序、置顶候选/选择或私密待续上下文，后续事件不直接公布置顶选择。角色视图过滤仍不是多人认证安全边界。

- `engine/`：从旧 `feat/kelp` 的 `2461e7b` 提取的独立引擎和测试，另修复了重掷候选漏报。
- `geometry/`：v15 手工标注 UUID 与引擎九个区域 ID 的方块位对照、20 水流格和 28 条线的拓扑快照。
- `interaction/`：将方块位搜索及水流格路径选择转换为引擎合法命令；测试局面是构造的，不代表真实对局。
- `preview/`：本地视觉实验；v15 图片是静态参考。自然开局页可逐步操作章鱼行动、鲨鱼掷骰/放置/移动/行动、ENERGY 储能购买与回合交接；搜索/打击采用“选版图目标→选骰→确认”，陷阱有目标选择与多选流程。构造状态仅用于专项交互检查，页面会明确标注，不代表自然对局。多人权限隔离尚未实现。

从仓库根目录准备原始地图并启动本地服务器：

```bash
python3 -c "import pathlib,zipfile; p=pathlib.Path('src/kelp/local/demo'); p.mkdir(parents=True,exist_ok=True); z=zipfile.ZipFile('src/kelp/local/baseline/v15/藻影追猎地图.zip'); (p/'map.json').write_bytes(z.read('map.json'))"
python3 -m http.server 8000 --bind 127.0.0.1 --directory src/kelp
```

打开 `http://127.0.0.1:8000/preview/` 体验搜索，`http://127.0.0.1:8000/preview/move.html` 体验构造移动案例，或 `http://127.0.0.1:8000/preview/game.html` 从引擎自然开局逐步走章鱼行动与鲨鱼掷骰、放置、移动和行动。专项交互测试可用 `game.html?scenario=octopus-hide`、`?scenario=shark-search`、`?scenario=shark-strike`、`?scenario=shark-energy-overflow`、`?scenario=shark-energy`、`?scenario=trap-discard-2`、`?scenario=trap-hide-2`；页面会醒目标注构造状态。鲨鱼 ENERGY 的交互和通用结算已接入：储能区按规则书第 4 页棋盘图为 **3 个骰位**（满 3 颗必须购买，满位且都买不起则全部回袋、不加饥饿），成长板 2 在花费 1–5 点储能时额外提供 5 点预算（进入阶段时锁定，换牌降点不追溯）；牌列为空时按“没有可用牌”结算（全部回袋、不加饥饿），只有场上存在未录入牌价时才保守阻塞。0 费牌不算花费，不需要放饥饿骰。但完整鲨鱼牌面数据尚未录入；构造 ENERGY 场景只有一个规则书示例牌可购买，其余牌位明确标为未核实，不代表完整牌库或自然对局；`?scenario=shark-energy-bonus` 演示成长板 2 的 +5 预算（示例牌为构造数据）。地图校验使用 SHA-256，不匹配时不启用目标；`local/` 本地文件必须由使用者另行提供。当前自然局 UI 只开放已接入的牌效，其他牌效会明确标出；多人权限隔离和所有规则完备性仍未完成。

```bash
node --test src/kelp/engine/*.test.js src/kelp/geometry/*.test.js src/kelp/interaction/*.test.js src/kelp/preview/*.test.js
python3 -m unittest discover -s src/kelp -p 'test_*.py'
```

## 自然局端到端浏览器回归

`scripts/e2e-natural.mjs` 用真实 Chrome + CDP（Node 自带 WebSocket，无第三方依赖）验证限定路径：B1置顶/跳过；B2 `--b2-case hide-two|tactics-trash|tactics-skip|blend-swap|blend-skip`；B3 `--b3-case starter-1|starter-8|yellow` 分别从自然开局使用两张瞒天过海，以及自然打击异色逃脱后的黄色混洗。均为真实鼠标点击，不宣称完整鲨鱼市场或整局验收。

```bash
cd src/kelp
npm run e2e            # seed1：置顶并正常抽到同一实体
npm run e2e:seed17     # seed17：显式跳过，正常继续
node scripts/e2e-natural.mjs --seed 1 --topdeck choose --out /opt/data/cache/scratch
node scripts/e2e-natural.mjs --b3-case starter-1
node scripts/e2e-natural.mjs --b3-case starter-8
node scripts/e2e-natural.mjs --b3-case yellow
node scripts/e2e-natural.mjs --b4-case lobster # 或 snail / abalone / crab
node scripts/e2e-natural.mjs --b4-case four-food # seed3长程自然终局
```

产物写入已有scratch目录，文件带唯一`kelp-B4-<时间戳>-<pid>-seed<N>-...`前缀：`step-NN.jpg`、`run.jsonl`、`summary.json`。不创建项目输出目录、不覆盖旧证据；临时Chrome profile仅在scratch。每步用真实鼠标事件并校验`elementFromPoint`命中，被遮挡直接报错。需要本机Chrome/Chromium，支持`CHROME_BIN`。脚本不进入`npm test`，也不是性能或多人权限测试。

## 发布可玩页

线上站点由 `scripts/package-kelp-site.sh` 从本目录生成：它把 `preview/` 页面、`engine/`、`interaction/`、`geometry/` 的运行时模块（不含 `*.test.js`）与 `local/demo/map.json`、`local/baseline/v15/` 两张底图拷到 `sites/game/kelp/`，并生成跳转到 `preview/game.html` 的 `index.html`。线上地址 `/game/kelp/`。

```bash
bash scripts/package-kelp-site.sh
bash scripts/build-dist.sh && bash scripts/validate-site.sh
```

`sites/` 是产物层，不要手改；改玩法只改 `src/kelp`，再重新打包。发布只由 `publish-v*` Tag 触发。

重要限制：20 格移动使用源地图曲线切线生成端口表；按你的规则解释，除精确 180° 原路掉头外，所有相连出口均允许。UI/几何判定用方向向量排除掉头；这是本项目采用的明确规则决定。`day-v15-ports.js` 是运行时快照，有本地原始地图时测试会核对快照一致性；无原始地图时跳过源地图核验测试。规则书 v1.3 FAQ p.18 允许同一骰在两次成长重掷中被重掷两次。测试通过不等于整套规则已验收；旧版状态/历史不兼容新路径模型。

对峙双方各有黄色、红色、青绿色三张牌，秘密选择后同时揭牌：同色鲨鱼赢得整局，异色章鱼逃脱。逃脱后章鱼可选择执行该牌的生存策略，也可显式选择不执行；随后移除章鱼所选牌及鲨鱼同色牌，打击骰放入饥饿轨，第七颗时章鱼获胜，否则继续鲨鱼行动。两次逃脱后双方只余同色牌，第三次鲨鱼必胜。青绿「畏缩／牺牲触手」交换章鱼与相邻方块，红「战斗／扼制鲨鱼」把鲨鱼送回巢穴，黄「脱逃／墨汁遁逃」隐藏章鱼并可与另一隐藏块混洗。黄色混洗与瞒天过海共用章鱼盲抽、鲨鱼选择空位的分阶段流程；放完才完成对峙收尾。构造场景 `?scenario=strategy-turquoise|strategy-red|strategy-yellow` 可专项验证。

### 存档与陷阱命令兼容性

自然局按 seed 自动保存到浏览器本地存储，同一 seed 刷新自动恢复已提交状态及视角；未确认的选择草稿不保存。显式 `?seed=N` 只使用该 seed 的槽位，不覆盖其他 seed；不带参数默认使用 seed 17。点击「重新开局」选择下一个空槽位并更新 URL；可用「导出存档」「导入存档」备份或恢复当前 seed 的 JSON。导入会替换当前有效槽位；不同 seed 的文件请先打开对应 `?seed=N`。存档包含双方手牌、隐藏身份和随机状态等秘密，只能当作本地单机文件，不是多人认证或保密边界。

恢复或导入时校验版本并从 seed 重放历史核对完整状态；保存每步只序列化，不重放历史。损坏、旧版、非法或 seed 不符的存档明确拒绝；启动发现损坏会停止操作并保留原文，不自动开新局或覆盖，可先用「导出存档」备份。其他页面修改同一槽位、浏览器存储不可用或容量不足时停止继续操作并提示。构造场景不启用自然局自动存档。刷新恢复不会保留页面事件列表，但已提交历史仍在存档内。

已知限制：打开 `?seed=N` 即占用该 seed 槽位（「重新开局」会跳过已占用与损坏槽位）；存储可读不可写时新局在启动阶段即冻结，按上条契约不自动降级为无存档对局。存档冻结/导入拒绝等 UI 分支目前只由浏览器回归脚本覆盖，不在 `npm test` 内。失败态下「导出存档」导出的是槽位现存字节，不是当前内存状态，页面提示已说明这一点。

引擎状态包含 `version` 和 `history`；不同版本的状态会被明确拒绝，不自动迁移。旧记录的外层 `role` 可能是回合方鲨鱼，而非陷阱决策方；不要把它当作决策方或自动改写。直接通过引擎 `applyCommand` 重放时，无 `role` 的旧 `RESOLVE_TRAP` 命令会被拒绝；不能仅凭外层历史角色自动补写。需要保留原始存档并由用户核实命令来源；没有历史迁移工具。

交互层是本地 UI 的新命令构造入口，不是原样重放接口：对 `RESOLVE_TRAP`，`execute` 和 `selectCommand` 后的 `confirm` 会用当前视角的角色覆盖传入命令的 `role`（包括缺失或不一致的值），并根据当前合法选项及引擎规则校验。因此同一个无角色对象在章鱼视角可能成功作为新命令提交，不能将旧历史命令送入这些入口来判断其可重放性或恢复其决策方。`setRole` 可切换本地视角；这些检查不是多人权限安全边界。

海螺搜索（状态版本 `kelp-day-v15-graph-12-private-snail`）：章鱼先选择搜索抽牌堆、弃牌堆或两者；只提供非空牌堆组合，两个牌堆均空时不能使用效果。确认开始前可取消交互选择；开始后必须从实际搜索到的牌中选择一张，不能取消或执行其他命令。搜索包含抽牌堆时，无论最终取自哪个牌堆，都洗混剩余抽牌堆；完成选择后才消耗海螺效果，不消耗章鱼行动，允许暂时超过手牌上限。抽牌堆候选仅章鱼视图可见，公共事件不公布抽牌堆牌面。旧版本存档（包括 graph-11）明确拒绝，不自动迁移；请保留原始存档。此本地原型的角色视图过滤不构成多人服务器的认证或安全边界。
