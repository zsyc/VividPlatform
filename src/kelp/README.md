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

## 3. 用户已裁定的核心规则（优先于通用解释）

1. **移动方向**：只禁止精确 `180°` 原路掉头，其余所有相连出口（含斜向）均允许，不引入额外角度阈值。
2. **秘密对峙**：双方各有黄 / 红 / 青绿三张对峙牌。**同色 → 鲨鱼立即赢得整局**（取消对应章鱼效果，无额外取消步骤）；**异色 → 章鱼逃脱**，打击骰放入饥饿轨（第 7 颗则章鱼胜，否则继续鲨鱼行动）。每次对峙后移除章鱼所出牌与鲨鱼手中同色牌，因此连续两次逃脱后第三次鲨鱼必胜。
3. **生存策略（异色逃脱后）**：章鱼逃脱后必须显式选择「执行」或「不执行」，不得自动跳过。
   | 颜色 | 章鱼牌 | 生存策略 | 效果 |
   |---|---|---|---|
   | 青绿 | 畏缩 | 牺牲触手 | 交换章鱼和任意相邻方块（保持各自隐藏/揭示状态） |
   | 红 | 战斗 | 扼制鲨鱼 | 将鲨鱼移动到任意一个巢穴（有空巢穴时不选被水流占住的；四个都被占时移除一颗水流骰回袋） |
   | 黄 | 脱逃 | 墨汁遁逃 | 隐藏章鱼；**然后可以选择**将其和任意一个隐藏方块一同混洗（如可能） |
4. **ENERGY 储能区**：固定 **3 个骰位**；1–2 颗可买可不买，3 颗必须购买；满 3 颗且所有可用牌都买不起时全部回袋、不加饥饿；0 费牌不算花费，不放饥饿骰。
5. **成长板 2**：花费储能点数和为 `1–5` 且至少 1 颗储能骰时，本次预算 `+5`，采用「进入 ENERGY 时锁定」口径（换牌降点不追溯增减）。
6. **学习额度**：`Learn 2`（快速学习 / 敏锐感官）必须学满两项，凑不满时**不能打出该牌**；`南非鲍鱼` 效果为「至多学习 3」，可提前结束（`optional: true`）。
7. **陷阱结算**：由章鱼结算（隐藏、移除 1–2 个水流、将鲨鱼送回巢穴），若鲨鱼持有可用「敏锐」则先询问是否忽略。
8. **搜索与打击**：同回合使用多颗骰时**先全部放置在麻将旁的数字格（`58–66`），再自选揭示顺序**；若前一次揭示导致下一目标不再相邻，则该骰回袋。
9. **海螺搜索**：章鱼私下查看指定牌堆候选（对手不可见），一旦开始不可取消；搜索包含抽牌堆时无论最终取自哪个牌堆都洗混剩余抽牌堆；取一张后才消耗海螺效果。
10. **公开与保密边界**：弃牌堆与废弃区按规则公开可查，不承诺消除基于公开区变更的合理推断；秘密信息（手牌、抽牌堆顺序、未揭示方块、置顶选择）严格按角色过滤。

---

## 4. 本地存档与版本契约

- 按 `?seed=N` 在浏览器 `localStorage` 中分区自动保存（`kelp-local-save-1-seed-<N>`），未确认的 UI 选择草稿不入档。
- 读取或导入存档时校验版本号并从 `seed` 重放完整 `history` 核对状态一致性；版本不兼容（`旧版存档`）、JSON 损坏、历史不一致或跨页面篡改的槽位**明确拒绝并锁定保护**，不做静默迁移或覆盖。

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
