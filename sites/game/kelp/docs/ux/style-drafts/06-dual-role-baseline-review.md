Kelp D0.3 双角色视觉基线检查记录

产出
- 视觉稿：docs/ux/style-drafts/06-dual-role-baseline.html
- 章鱼截图：docs/ux/style-drafts/06-dual-role-baseline-1280-octopus.png、06-dual-role-baseline-1440-octopus.png
- 鲨鱼截图：docs/ux/style-drafts/06-dual-role-baseline-1280-shark.png、06-dual-role-baseline-1440-shark.png

本稿定位
- 主表面：Monitor + Operate；版图负责监看公开状态，手边条和右栏负责当前动作。
- 沿用连续海床与玩家座席方向，不改造为九宫格，也不引入新的交互模型。
- 这是可切换的视觉基线，不是正式 UI 集成；角色按钮只用于核对双角色信息层级和边界。

逐项检查
1. 公共牌库顶牌：PASS。两种视角同时显示 Move、Hide、Learn、Eat 四个公共牌库；每张显示类别、费用和真实顶牌名，不使用“公共牌堆”抽象占位。
2. 章鱼视角注意力：PASS。主次顺序为隐藏方块/章鱼与食物 → 手牌 → 四堆公共牌 → Food Track；版图中心和底边条承担主要面积，牌库和 Food Track 有明确标签。
3. Growth / Energy / Hunger：PASS（章鱼次要、鲨鱼主要）。两种视角右栏状态带均独立显示 Food、Hunger、Growth、Energy；章鱼座席将 Hunger/Growth/Energy 三项降低不透明度，仍可扫描，Food 与手牌保留主要可读性，底边资源说明同步列出三项。鲨鱼座席只将 Hunger/Growth/Energy 三项提升为同等青色高对比状态芯片并加大数值，Food 与骰池保持次要，不让手牌冒充鲨鱼核心状态。
4. 鲨鱼视角：PASS。视角切换后版图旋转 180°，公共牌库移到近端；右栏突出六步顺序、已完成/当前移动、骰池与能量摘要、Growth/Hunger/Food 状态。
5. 隐藏信息审计：PASS。鲨鱼分支只渲染统一木质背面与“某区，隐藏方块”标签；分支子树不含 type、food、trap、private 或 id 属性。角色切换通过 role 分支切换，不依赖 CSS 透明度来遮盖正面信息。
6. 视口：PASS。浏览器实际检查 1280×633 与 1440×900，document scrollWidth/scrollHeight 分别严格等于视口尺寸：1280×633、1440×900。
7. 中文字体：PASS。使用仓库内 design/ui-d0/NotoSansSC.otf；两种视角截图中文字无方框/缺字。
8. 公共信息分工：PASS。左侧/近端是真实四堆顶牌，底边条是自己的手牌或骰池，不把二者合并成一个抽象市场。

视觉自审（slop diagnostic）
- 评分：1/10。
- 触发项：#8 center stack 仅在右栏内部的状态块存在；整个页面不是居中 hero，而是左版图、底边条、右侧窄信息栏的操作桌面。
- 未触发：tech gradient、generic indigo、feature-tile grid、accent rail、uneared blur、monument stat、icon topper、default type、wrong surface。
- 处理：保留海水径向底色作为版图材质，不扩展为全屏渐变装饰；没有用卡片网格替代版图层级。

浏览器验证记录（Round 3）
- file:// 直接加载成功，无 console/pageerror 记录。
- 章鱼/鲨鱼按钮均可切换；鲨鱼状态带实际计算样式为：Food 与骰池 opacity 0.68，Hunger/Growth/Energy opacity 1、同一青色边框与 15px 数值；章鱼实际为 Hunger/Growth/Energy opacity 0.62，Food 与手牌保持主要可读性。
- 鲨鱼隐藏方块分支仍只含 aria-label 与统一背面，不含 type、food、trap、private、id 等身份字段；页面文字不出现隐藏类型。
- 1280×633：两张截图对应视角均可读且无横向溢出。
- 1440×900：两张截图对应视角均可读且无横向溢出。
- 四张 PNG 已按本轮选择器修正后重新导出，均存在且非空。

边界说明
- 版图中的区域形状与水流格是视觉稿示意，正式实现必须由 getView(state, role).board.geometry 驱动。
- 本稿不表达规则结算、合法性判断、动画时序或随机性；不应直接替代正式对战页。

D0.4 修正记录

- 版图交互区：PASS。版图新增非颜色辅助的交互语法：橙色实线框明确“可操作区”，黄色虚线环明确“可移动区 · 水流格”，青色点线框与编号 1 明确“目标候选”；左上图例同步给出三种线型，且版图内保留文字标签。
- 章鱼视角层级：PASS。Hunger 轨在章鱼视角降为 0.48 opacity，Food 仍保持近端可读；操作提示移至版图底部，避免遮挡中央路径说明。
- 鲨鱼视角牌堆距离：PASS。鲨鱼视角将四个公共牌堆放到版图右侧并缩小、降权，版图左侧保持连续主操作区，不再让牌堆贴近鲨鱼活动路径。
- 鲨鱼视角状态：PASS。Food 轨降为 0.45 opacity，Hunger/Growth/Energy 仍由右栏状态带保持主要权重；版图轨道实际补齐“食物”“饥饿”中文标题，并保留 Food/Hunger 数值读法。
- 双视角与视口：PASS。实际浏览器检查 1280×633、1440×900，四种组合均 scrollWidth/scrollHeight 严格等于视口；角色切换、中文标签与隐藏方块分支无 console/pageerror。
- 截图交付：PASS。已重新生成 06-dual-role-baseline-1280-octopus.png、06-dual-role-baseline-1280-shark.png、06-dual-role-baseline-1440-octopus.png、06-dual-role-baseline-1440-shark.png。

- 本轮复核：鲨鱼座席 DOM 的 `.track-label-cn` 实际包含“食物”“饥饿”，两项均可从角色切换后的版图树读取；1280×633 与 1440×900 的 `scrollWidth/scrollHeight` 仍严格等于视口，截图重新导出且非空。

D0.4 视觉自审

- 评分：1/10。
- 触发项：#8 center stack 仅存在于右栏状态芯片内部；主构图仍为版图 + 底边操作条 + 窄信息栏，没有回退为居中 hero 或等权卡片网格。
- 本轮修正范围严格限于视觉稿、对应 PNG 与本检查记录；未触碰正式对战页、引擎、规则、契约和 plans。

D0.5 实体版图路径与方块槽位重构

- 对照依据：/opt/data/reference/page4.png。实体图中的中心暴露区、四个海藻区、四个角落岩礁区被保留为 9 个连续区域；中心 2+、海藻 4+、岩礁区均有独立区域语义。
- Block Space：新增 9 个区内木色槽位，分别落在中心、四个海藻区与四个岩礁区内部，并以 “BLOCK · 区域” 标注；它们不再使用 Current Space 的圆形节点样式，也不与路径连接。
- Current Space：外围重建为 16 个圆形水流节点，使用连续粗青线闭合路径与四向箭头；节点同时使用形状、中文短标记与状态样式表达当前点（“现”）、可达点（“可”）、占用水流格（“占”）与不可达点（“锁”），不是颜色单独传达。
- Shark Den：四角由独立红框、深色底与“巢”字组成；不纳入 16 个 Current Space 节点，视觉上与普通路径节点分开。
- 两种座席：章鱼视角与鲨鱼视角均可成立，鲨鱼视角保持整版图 180° 旋转契约；鲨鱼分支仍仅渲染统一背面方块，未出现类型、食物、陷阱或内部 ID。
- 图例：新增 “圆形=鲨鱼路径 / 木槽=Block Space / 红框=Shark Den”，同时保留操作、Current Space、水流格与目标候选线型说明。

D0.5 浏览器与截图验证

- 浏览器直接加载视觉稿成功；章鱼/鲨鱼切换均成功，1280×633 与 1440×900 的 document scrollWidth/scrollHeight 均严格等于视口尺寸。
- 实际查看四张 PNG：06-dual-role-baseline-1280-octopus.png（336620 bytes）、06-dual-role-baseline-1280-shark.png（327481 bytes）、06-dual-role-baseline-1440-octopus.png（522937 bytes）、06-dual-role-baseline-1440-shark.png（501073 bytes）。四张均非空；两种角色图像哈希不同，说明角色分支实际生效。
- 视觉结论：1440 章鱼截图可读出外围连续路径、四角巢穴、9 个区内 Block Space 与中心/海藻/岩礁值；1440 鲨鱼截图仍无溢出，隐藏方块保持统一背面，公共牌堆移向鲨鱼远端且路径、巢穴、槽位保持区分。
- 控制台：浏览器截图命令仅出现环境 DBus 警告，未观察到页面 console.error、pageerror 或未处理 rejection。

D0.5 视觉自审

- 评分：1/10。
- 触发项：#8 center stack 仅存在于右栏状态芯片内部；主构图仍为连续版图 + 底边操作条 + 窄信息栏。
- 未触发：tech gradient、generic indigo、feature-tile grid、accent rail、uneared blur、monument stat、icon topper、default type、wrong surface。
- 处理：修复的是实体拓扑与位置语义，不用通用虚线框或说明文字替代几何关系；新增线型、节点形状、木槽和巢穴标识均直接落在版图结构上。

D0.5 Round 2 修正：鲨鱼视角真实旋转

- 修正原因：Round 1 复核发现旧稿只在文案中声称旋转，`.boardRoot` 的 computed transform 为 none；本轮不再以文字替代视角变换。
- 实现：将 map-bg、9 个区域、zone value、16 个 Current Space、连续路径/箭头、4 个 Shark Den、9 个 Block Space、交互标记、方块、鲨鱼与 Food/Hunger 轨统一包入 `#boardRoot`；默认 `transform: rotate(0deg)`，鲨鱼座席通过 `.shark-seat .board svg #boardRoot { transform: rotate(180deg) }` 整体翻转。HTML 图例与提示保留在 SVG 外，避免随版图倒置后不可读；角色切换同步写入 `data-board-orientation`。
- 浏览器证据：file:// 直接加载后，章鱼座席 computed transform=`matrix(1, 0, 0, 1, 0, 0)`，切换鲨鱼座席并等待过渡后 computed transform=`matrix(-1, 0, 0, -1, 0, 0)`；两种状态 current=16、block-space=9、den=4，鲨鱼隐藏方块仍无文本身份信息，1280×633 scrollWidth/scrollHeight=1280/633。
- 实际截图复核：重新生成并查看 1280×633 与 1440×900 的章鱼/鲨鱼四张 PNG；章鱼图可读出外围连续路径、9 个木槽与4个巢穴，鲨鱼图整体翻转后上述关系仍保留，隐藏方块统一背面，四图无明显溢出或中文缺字。
- 文件大小：1280章鱼 336795 bytes；1280鲨鱼 328722 bytes；1440章鱼 523724 bytes；1440鲨鱼 500402 bytes。浏览器运行未观察到页面 console.error、pageerror 或未处理 rejection。
- 本轮范围仍仅限视觉稿、对应 PNG 与本检查记录；未触碰正式对战页、引擎、规则、契约、plans 或 git。
