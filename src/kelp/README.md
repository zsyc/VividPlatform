# Kelp（藻影追猎）电子桌游

> 唯一文档入口。本目录集中存放《藻影追猎》对局引擎、66 节点版图几何、解耦交互状态机、新版桌面 UI 与离线版图生成器。
> 需求与回归归档见 [requirements-checklist.md](requirements-checklist.md) 与 [regressions.md](regressions.md)。

---

## 1. 目录与四层架构

```text
src/kelp/
├── engine/                 纯规则引擎 + 牌面目录 + 全量单测（唯一规则真源）
├── geometry/               版图几何快照、端口方向转移、66 节点锚点（board-slots.js）
├── interaction/            与 UI 解耦的交互状态机、本地存档、Swift 路径与键盘激活
├── ui/                     新版桌面 UI（table.html / table.js / tokens.css / uikit.html / assets/）
├── scripts/                浏览器回归与存档离线重放校验（e2e-natural.mjs / verify-natural-save.mjs）
├── render_manual_layout.py 离线双视角版图生成器（Python + Pillow）
└── local/                  Git 忽略的本地素材目录（不得提交或发布）
```

### 必须保持的分层与约束
- **纯状态 + 纯命令**：`engine/kelp-engine.js` 是规则唯一真源，`legalCommands` 是唯一合法性来源；状态只含 JSON 值，随机只走 `state.rng`；`applyCommand` 不修改输入状态，返回 `{ state, events }`。
- **解耦交互层**：`interaction/interaction.js` 负责选择、草稿、确认、取消与命令组装，不复制规则判定，不依赖 DOM。
- **只读渲染层**：`ui/table.js` 只渲染 `getView(state, role)` 的展示数据，把输入交回 `interaction`；严禁直接引入 `card-catalog.js`（由 `card-catalog.test.js` 强约束）。
- **角色隐私边界**：`getView(state, role)` 必须过滤未揭示方块、章鱼手牌、未公开抽牌堆顺序、海螺候选与未揭对峙选择。中文界面统一使用「**版图 / 地图**」，不使用「棋盘」。
- **单机热座定位**：角色视图过滤用于防止同屏泄密，不构成多人联机权限边界。

---

## 2. 本地运行与验证

### 本地启动试玩
在仓库根目录运行：

```powershell
python -m http.server 8000 --bind 127.0.0.1 --directory src/kelp
```

浏览器打开：
- **对局桌面（支持 `?seed=<0–4294967295>` 与 `?seat=octopus|shark`）**：`http://127.0.0.1:8000/ui/table.html?seed=17`
- **视觉基准规范（UI Kit）**：`http://127.0.0.1:8000/ui/uikit.html`

### 自动化测试
```bash
# Linux / macOS
cd src/kelp && npm test
```
```powershell
# Windows PowerShell（显式展开通配符）
Push-Location src/kelp
$files = Get-ChildItem engine/*.test.js, geometry/*.test.js, interaction/*.test.js | ForEach-Object { $_.FullName }
node --test $files
Pop-Location
```

```bash
# Python 生成器安全检查
python3 -m unittest discover -s src/kelp -p 'test_*.py'
```

---

## 3. 用户已裁定的核心规则（优先于通用解释，已对齐盲审 2A + 2B 定案）

0. **开局布置**：进入 `setup-shark-den` 阶段，由**章鱼玩家**在版图 4 个巢穴（`cur-0` / `cur-4` / `cur-8` / `cur-12`）中选择 1 处放置鲨鱼（朝向中央），随后正式进入章鱼第 1 回合。
1. **移动方向与放置互斥**：正常前向只禁止精确 `180°` 原路掉头，其余所有相连出口（含斜向）均允许；使用 `Agile`（180° 掉头）后同样在 2 度水流格严格禁行原前进方向出口。蓝色水流骰只能放置到空闲水流格，禁止放置到鲨鱼当前所在格。`Swift`（矫健）两段移动之间经过空水流格时，两段内部各自严格递减，跨段无需继续递减。
2. **秘密对峙与 7 饥饿顺序**：双方各有黄 / 红 / 青绿三张对峙牌。**同色 → 鲨鱼立即赢得整局**；**异色 → 章鱼逃脱**，先立即将本次打击骰放入饥饿轨——若已放满第 7 颗则立即判章鱼胜并跳过生存策略；否则进入章鱼生存策略选择。每次对峙后移除章鱼所出牌与鲨鱼手中同色牌。双方仅剩最后 1 对同色对峙牌时打击跳过盲选直接匹配由鲨鱼获胜；「敌意（`shark-S3-3`）」改为鲨鱼回合内任意时机手动主动触发，仅剩最后 1 对时禁止使用。
3. **生存策略（异色逃脱且未满 7 饥饿后）**：章鱼逃脱后必须显式选择「执行」或「不执行」，不得自动跳过。
   | 颜色 | 章鱼牌 | 生存策略 | 效果 |
   |---|---|---|---|
   | 青绿 | 畏缩 | 牺牲触手 | 交换章鱼和任意相邻方块（保持各自隐藏/揭示状态） |
   | 红 | 战斗 | 扼制鲨鱼 | 将鲨鱼移动到**除当前所在巢穴以外**的其他巢穴之一；有空闲他巢时不选被水流占住的他巢，其余 3 巢全占时先移除选定巢穴上的水流骰回袋并移入鲨鱼 |
   | 黄 | 脱逃 | 墨汁遁逃 | 隐藏章鱼；**然后可以选择**将其和任意一个隐藏方块一同混洗（如可能） |
4. **ENERGY 储能区与单牌裁决**：固定 **3 个骰位**；1–2 颗可买可不买，3 颗存在可买牌时必须购买；满 3 颗且所有可用牌都买不起时全部回袋、不加饥饿；**0 费牌不算花费，可在 0 颗储能骰时购买且不放饥饿骰**。同回合无论买几张收费牌仅入 1 颗饥饿骰；允许投机减 1 点换牌（不强制场上另留可买牌，也不强制必须购买）。`Adventure`（冒险）留作待使用仅保留一次性牌面效果（不再从供应获骰）；供应缺骰时购牌/冒险拿骰按 `0..N` 仅取现存骰；`Vigilant`（警惕）保存的骰子可在后续回合（无暂存行动且未购/刷前）转入储能区。
5. **成长板 2**：储能区 ≥ 1 颗骰且点数和为 `1–5` 时，进入 ENERGY 时预算永久锁定 `+5`（0 颗骰或 > 5 点不加成，换牌降点不追溯触发）。
6. **学习额度与单回合不反弹**：`Learn 2`（快速学习 / 敏锐感官）必须学满两项，凑不满（扣翻块代价且仅计最多 1 项进食牌）时**不能打出该牌**；多步学习同一次学习内禁止复用同一交换格，也禁止立即把刚换出到备品区的方块再换回版图。`南非鲍鱼` 效果为「至多学习 3」，可随时提前结束，无剩余可学项时仅提供 `END_LEARNING`。
7. **陷阱结算与多骰揭示**：陷阱由章鱼结算，若鲨鱼持有可用「敏锐」则先询问是否忽略；`hide-2` 禁止隐藏陷阱自身、拒绝重复区域与非数组畸形参数；移动回巢同样排除鲨鱼当前所在巢穴。同回合多颗骰先全部放置再自选揭示顺序，若前序位移导致后续目标不再合法（或失邻、或目标不再可搜/可打）则退回骰袋。搜索揭示非中央章鱼且持有未用「欺诈（`shark-S2-2`）」时进入可选询问窗口（`SHARK_FRAUD` / `SHARK_SKIP_FRAUD`）。
8. **成长板 1 & 3 重掷时机**：仅限移动前（`shark-move` 且 `drawWindow === true`），放置水流或移动后及 `shark-actions` 内禁止重掷；两格全翻支持同骰两掷或异骰各一掷。
9. **海螺搜索与无红骰绝境**：海螺搜索一旦开始不可取消，含抽牌堆时无论取自何处均洗混剩余抽牌堆，取 1 张后才消耗效果。行动结算完毕或回合边界 6/7 饥饿且全区无红骰及无免饥饿获红骰路径（待使用 `daring` 不构成豁免）时立即判章鱼胜。
10. **公开与保密边界 & 牌名校准**：弃牌堆与废弃区按规则公开可查；秘密信息按角色隔离。47 张牌名已核对闭环（`O1-2 隐蔽伪装`、`O2-5 故作伎俩`）。中文界面与文档统一使用「**版图 / 地图**」，不使用「棋盘」。

---

## 4. 本地存档与版本契约

- 按 `?seed=N` 在浏览器 `localStorage` 中分区自动保存（`kelp-local-save-1-seed-<N>`），未确认的 UI 选择草稿不入档。
- 当前版本契约为 `kelp-day-v15-graph-26-blind-review`（全 440 项 JS 单测 + 5 项 Python 安全检查通过）；读取或导入存档时校验版本号并从 `seed` 重放完整 `history` 核对状态一致性，旧版存档（含 `graph-25` 及更早）与篡改槽位**明确拒绝并锁定保护**，不做静默迁移或覆盖。

---

## 5. 素材管理与版图生成器

- **运行时底图**：`ui/assets/board-clean.jpg`（约 1.34 MiB）与 `geometry/board-slots.js`（66 节点与端口曲线）纳入普通 Git 跟踪，保证多端拉取开箱即用。
- **原始母图与标注工程包（14+ MiB）**：存放在 GitHub 私有仓库 Releases 附件中，本地拉取到 `local/baseline/v15/`（`.gitignore` 忽略）。
- **版图生成器**（仓库根运行，仅允许输出到 `src/kelp/local/output/` 或仓库外）：
  ```bash
  python3 src/kelp/render_manual_layout.py \
    --map-zip src/kelp/local/baseline/v15/kelp-map.zip \
    --background src/kelp/local/baseline/v15/背景.jpg \
    --font src/kelp/local/inputs/NotoSansSC.otf \
    --output-dir src/kelp/local/output/v15
  ```
- **发布规则**：`sites/` 是产物层，禁止直接手改；发布只由 `publish-v*` Tag 触发。
