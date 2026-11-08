# 需求与回归清单

> 目的：避免「替换一个组件时，把它自带的能力一起丢掉」。
> 规则：新增或替换交互组件前，先在这里登记它承担的需求；改完后必须在「验证」列留痕
> （自动化测试名 / 手工回归步骤）。没有登记和验证的功能，视为未完成。

## 1. 编辑与选中

| ID | 需求 | 实现位置 | 验证 |
| --- | --- | --- | --- |
| E01 | 选择模式与线条模式共用同一套编辑手柄，选中任何对象都出现包围框 | `MapCanvas.vue` 的 `editActive` / `selectedResize` / `selectedPathBoxes` | 手工：两种模式分别选中节点、线条、连线；浏览器检查手柄数量 |
| E02 | 节点：8 个缩放手柄 + 旋转标记 | `selectedResize` / `nodeRotationHandles` | `resize.test.ts`；手工拖拽 |
| E03 | 线条：包围框 + 端点伸缩 + 粗细手柄 + 旋转标记 | `lineHandles` / `lineRotationHandles` | 手工 |
| E04 | 连线：包围框 + 路线控制点 + 曲线路线旋转 | `showHandles` / `edgeRotationHandles` / `rotateEdge` | 手工；`edge-rotate` 流程实测 |
| E05 | 框选混合选择、按类别过滤后拖动只移动该类别 | `selectMixed` / `restrictSelection` / `buildGroupDragBase` | `selection.test.ts`；浏览器实测筛选线条后拖线，节点坐标不变 |
| E06 | 新建几何默认 50×50，并记住上一次手动调整的尺寸 | `DEFAULT_NODE_WIDTH/HEIGHT`、`storage.ts`、`defaultNodeSize` | `storage.test.ts`；手工新建两次 |

## 2. 线路样式

| ID | 需求 | 实现位置 | 验证 |
| --- | --- | --- | --- |
| L01 | 端点装饰与箭头外观合并为图示选项，不显示文字选项 | `LineCapPicker.vue` | 手工；组件内 9 个图示选项 |
| L02 | 箭头「大小」并入端点装饰字段 | `InspectorPanel.vue` 端点装饰区 | 手工 |
| L03 | 起点 / 终点装饰独立；有向连线终点固定箭头 | `setEdgeStartCap` / `setEdgeEndCap` / `Renderer` | `validation.test.ts`；手工 |
| L04 | 路线形状、圆角、线型、颜色、粗细、透明度 | `InspectorPanel.vue` / `geometry.ts` | `geometry.test.ts`、`io.test.ts` |

## 3. 颜色

| ID | 需求 | 实现位置 | 验证 |
| --- | --- | --- | --- |
| C01 | 色板 + 十六进制输入 | `ColorPicker.vue` | 手工 |
| C02 | 双击颜色浮层任意位置关闭，提供大号「关闭」 | `ColorPicker.vue` | 手工 |
| C03 | **屏幕滴管取色**：Firefox / Chrome 都能用；使用原生颜色弹窗（自带滴管），不依赖 EyeDropper API | `ColorPicker.vue` 的「系统取色 / 更多颜色」原生 input；属性栏外部滴管按钮作为 Chrome 快捷入口 | 手工：Firefox / Chrome 打开系统取色并点滴管；无 EyeDropper 时外部按钮给出替代路径提示 |
| C04 | 取色失败 / 用户取消不改变当前颜色 | 原生 input / `pickScreenColor` | 手工取消 |
| C05 | 色板包含纯红、纯黄、纯绿、纯蓝（`#ff0000` / `#ffff00` / `#00ff00` / `#0000ff`） | `ColorPicker.vue` `PALETTE` | 手工目视 |

## 4. 测量

| ID | 需求 | 实现位置 | 验证 |
| --- | --- | --- | --- |
| M01 | 顶栏「测量」按钮与测量选项卡联动；`M` 快捷键 | `openMeasureTab` | 手工 |
| M02 | 长度 2 点 / 角度 3 点，可连续测量 | `onMeasurePoint` | `geometry.test.ts` |
| M03 | 长度端点自由伸缩；角度端点自由移动 | `MeasurementPointDrag.mode = free` | 手工 |
| M04 | 角度可绕顶点整体旋转 | `measurement-rotate-*` / `rotateMeasurement` | 手工 |
| M05 | 测量界面右键框选只选测量，支持批量删除 | `boxSelect({ mode: 'measurements' })` | `boxselect.test.ts`；手工 |
| M06 | 进入测量界面清空其它类型选中，避免 Delete 误删实体 | `setMode` | 手工 |
| M07 | 测量取点吸附：顶点 > 中心 > 轮廓 > 连线/线条；半径 12 屏幕像素；悬停显示吸附标记 | `core/snap.ts`、`MapCanvas.snapPreview` | `snap.test.ts`（24 条）；手工目视标记与落点 |
| M08 | 点在节点内部时仍取中心（保持原有手感），靠近顶点时优先顶点 | `pointInNode` + 优先级顺序 | `snap.test.ts` |
| M09 | 放下首点后持续显示跟随指针的测量线，并实时显示数值 | `MapCanvas.measurePreview` / `measureCursor` | 手工：放首点后移动鼠标 |
| M10 | 拖动测量端点时同样吸附（不在节点内部强制取中心） | `snapPoint({ insideCenter: false })` | `snap.test.ts`；手工拖端点 |
| L05 | 线条逐点绘制：单击追加点、双击结束；2 点=直线，3 点以上=多段线 | `App.onAddLine` / `finishLine`、`MapCanvas.onDoubleClick` | 手工：画折线并双击；`Esc` 撤回 |
| L06 | 绘制中点击几何只追加点，不切换成选择 | `MapCanvas.onNodeDown/onEdgeDown/onLineDown` 的草稿分支 | 手工：首点后点节点 |
| L07 | `Esc` 放弃最后一点并固定已成形的线条（不足两点则取消） | `App.settleLine` | 手工：3 点后按 Esc |
| L08 | 线条与测量共用同一套吸附（含悬停标记、Ctrl 临时关闭、端点拖动吸附） | `MapCanvas.resolveSnap` 作为唯一入口 | `snap.test.ts`；手工对比两种模式的标记与落点 |
| M11 | 线条端点作为独立吸附目标，标签「端点」 | `snap.ts` 的 `endpoint` 档 | `snap.test.ts` |
| M13 | 多段线/正交的每个转角点也是独立吸附目标，标签「拐点」；贝塞尔控制柄不参与 | `snap.ts` 的 `routeCorners` + `corner` 档 | `snap.test.ts`（含"贝塞尔柄不算拐点"） |
| M12 | 顶栏吸附开关 + 按住 Ctrl 联动（按钮同步显示关闭） | `App.snapEnabled` / `ctrlHeld` / `snapOn` | 手工：按住 Ctrl 看标记消失、按钮变灰 |
| B01 | 底图「移动/缩放」独立开关：开=可拖动本体+8 手柄缩放+1 个旋转标记；关=锁定且点击穿透，透明度/饱和度仍可调 | `App.backgroundEditable`、`MapCanvas.backgroundEditing` / `onBackgroundMoveDown` | 手工：开关关闭时拖底图不动、点空白仍能新建；打开后拖动生效 |
| B02 | 底图四边手柄单向拉伸（`preserveAspectRatio="none"`），按住 Shift 保持起始宽高比 | `resize.ts` 的 `keepAspect`、`MapCanvas` 传 `shiftKey` | `resize.test.ts`（3 条：单轴、横向 Shift、纵向 Shift、最小尺寸） |
| B03 | 像素风开关：`image-rendering: pixelated`，随底图保存/导出（localStorage + zip） | `BackgroundImage.pixelated`、`storage.ts`、`archive.ts` | `storage.test.ts`、`archive.test.ts` |
| B04 | 「恢复原比例」：宽度不变、按原图宽高比重算高度、中心不动 | `App.restoreBackgroundAspect` | 手工：单向拉伸后点一下 |
| B05 | 最终电子版图不直接使用实体版图照片作为底图；照片仅作为结构录入和视觉参考，后续需形成风格一致的电子化底图，具体方式待定 | 后续需求，暂未实现 | 待方案确认 |
| E07 | 旋转标记每个对象只保留一个（节点挂在顶点、线条/连线挂在终点） | `nodeRotationHandles` / `lineRotationHandles` / `edgeRotationHandles` | 手工目视 |
| E08 | 选中的线条/连线用沿路径描边高亮，不再画包围盒 | `selectedPathOutlines` | 手工目视：曲线选中态 |

## 5. 已知 bug / 回归记录

| 日期 | 问题 | 根因 | 修复 | 回归方式 |
| --- | --- | --- | --- | --- |
| 2026-10-30 | 拖动中途切换双指/被系统取消时，不确定是否算完成 | 取消与提交没有区分 | 取消路径显式补发最后一帧后统一收尾，位移保留并记一条历史 | 手工：单指拖节点时落第二指；观察节点停在松手位置且撤销一步回退 |
| 2026-10-30 | macOS 上按住 Ctrl 取点时点位落不下去 | Ctrl+左键被系统当作右键（`button=2`），先命中右键框选分支 | 新增 `isPlacementPress()`：测量/线条模式下把「Ctrl/Cmd + 右键按下」视为放置；pan 记录 `place` 供收尾判断 | 手工：macOS 按住 Ctrl 在空白/节点/线条上各点一次 |
| 2026-10-30 | 测量时点到线条上无法落点（吸附标记会显示，但点下去没反应） | 线条/连线的 hit 层先 `stopPropagation`，再因「非选择模式」直接 return，事件被吞掉 | `onLineDown` / `onEdgeDown` / `onMeasurementDown` 增加测量分支：先吸附再落点 | 手工：测量模式下分别点连线本体、线条本体、已有测量线段，都应落点 |
| 2026-10-30 | 编辑输入框后在画布上新建节点，撤销会同时回退两件事 | 字段编辑只有单一全局快照，且依赖 blur | 抽出 `beginFieldEdit/commitPendingFieldEdit`；切换选择、模式、导入、新建、拖拽前强制收尾 | 手工：改编号→空白单击新建→`Ctrl+Z` 只回退新建 |
| 2026-10-30 | zip 导入后底图位置/旋转/透明度丢失，且 BMP 被当成 JPEG | 导出只带图片；MIME 分支缺 bmp | 增加 `background.json`；统一 `core/image.ts` 类型表；导入改为全解析后一次性应用 | `archive.test.ts`；手工导出→导入比对底图 |
| 2026-10-30 | 多选连线/线条时改样式只改第一条 | 面板只读写 `edges[0]` / `lines[0]` | 新增 `applyEdgePatch` / `applyLinePatch`，按每条自身 route 生成补丁；多选时显示提示 | 手工：框选 3 条线改颜色/线型/圆角，三条同时变化，撤销一步回退 |
| 2026-10-30 | 选中测量后属性面板显示「未选择对象」 | `totalCount` 不含 measurements，模板无测量分支 | 计入统计、混选过滤器新增「测量」，补充测量属性区 | 手工：编辑模式点选测量，属性栏出现坐标与删除按钮 |
| 2026-10-30 | 空白点击存在两套相反规则 | `resolveEmptyClick` 未被使用且语义与画布实现相反 | 以画布实际行为为准改写纯函数并由画布调用 | `boxselect.test.ts` |
| 2026-10-30 | 线条模式选中几何不出现包围框 | 手柄计算硬编码 `mode === 'select'` | 抽出 `editActive` 统一两种编辑模式 | 浏览器检查 `.resize-handle` / `.rotate-marker` |
| 2026-10-30 | 角度端点只能绕顶点转，不能自由伸缩 | 端点拖拽模式固定为 `rotate` | 端点改 `free`，另加整体旋转标记 | 手工拖端点 / 旋转标记 |
| 2026-10-30 | 框选后筛选类别，拖动仍像在动全部对象 | 拖拽分组直接读取混合选择 | 过滤后的选择集只保留该类；拖拽按当前选择建组 | 浏览器实测节点坐标不变 |
| 2026-10-30 | 自定义颜色浮层替换原生 color input 后丢掉滴管 | 只对比了「色板 + 双击关闭」，没有登记原生弹窗能力 | 在浮层内恢复 EyeDropper | 手工：浮层内滴管 + 外部按钮；取消不改变颜色 |
| 2026-10-30 | 浮层内的 EyeDropper 在 Firefox 不可用；色板黄 / 绿不够纯 | EyeDropper API 只有部分 Chromium 支持；色板用了偏灰的 Tailwind 色 | 改为真实原生 `input[type=color]` 覆盖按钮（系统弹窗自带滴管），色板加入纯红黄绿蓝 | Firefox / Chrome 手工打开系统取色；目视色板 |

## 6. 发布前检查

```bash
cd src/board-game-map-editor
npm run typecheck
npm test
npm run build   # 会写入 sites/tool/board-game-map-editor/
```

浏览器手工回归至少覆盖：

1. 编辑模式 / 线条模式各选中节点、线条、连线，确认包围框和手柄。
2. 框选混合对象 → 过滤类别 → 拖动，确认只移动该类。
3. 颜色浮层：选色、双击关闭、浮层内滴管、外部滴管、取消。
4. 测量：长度、角度端点自由拖、角度整体旋转、右键框选、批量删除。
5. 新建节点两次，确认默认 50×50 与尺寸记忆。

## 7. schema v3（S1：通用图元层）

契约见 `docs/E1-handoff-v3.md`，字段说明见 `docs/schema-v3.md`。

| ID | 需求 | 实现位置 | 验证 |
| --- | --- | --- | --- |
| V01 | `schemaVersion` 升到 4；**只接受当前版本**（v1/v2/v3 一律拒绝）；未知字段丢弃并写进 warnings（导入后以提示条展示，最多 3 条） | `core/io.ts`、`App.vue`（提示出口）、侧栏版本徽标读 `SCHEMA_VERSION` | `io.test.ts`（旧版本被拒绝、未知字段提示） |
| V02 | `area` 是 `primitive === 'area'` 的 `MapNode`，几何为 `points`（≥3、首尾不重复），与 `shape` / `sides` 互斥 | `types/map.ts`、`core/io.ts`、`core/validation.ts` | `io.test.ts`、`validation.test.ts` |
| V03 | area 渲染：按 `points` 画填充多边形（`color` / `opacity` / `stroke` / `showStroke`），不画编号文字与手柄 | `components/MapCanvas.vue` | 手工：导入 `docs/schema-v3.md` 的示例 JSON |
| V04 | area 可点选（point-in-polygon）；吸附可落到 area 顶点；`适应内容` 计入 area 顶点 | `core/geometry.ts`、`core/snap.ts`、`core/fit.ts` | `geometry.test.ts`、`snap.test.ts`、`fit.test.ts` |
| V05 | 存档只写、只读 `bgme.map.v4`；旧 key 被忽略（不删除、不改写，旧版本不兼容） | `core/storage.ts` | `storage.test.ts` |
| V06 | 新字段校验：11 个 error code（primitive / points / area / role / status / confidence / source / props / 保留键）与 2 个 warning code（size / rotation） | `core/validation.ts` | `validation.test.ts` 的 `schema v3 semantics` |
| V07 | `role` / `props` 可挂在 edge / line / measurement 上（透传，不解释） | `types/map.ts`、`core/io.ts` | `io.test.ts` |
| V08 | 选中 area 时隐藏「形状 / 大小 / 边数」控件并给出说明，避免手滑写入非法 `shape`；普通 spot 控件不受影响 | `components/InspectorPanel.vue` 的 `hasArea` | 手工：分别选中 area 与 spot，对比属性栏 |
| V09 | area 可整体拖动：平移 `points` 与代表点 `x/y`，一次拖动一步撤销；组缩放暂不作用于 area（避免只改 x/y 的数据漂移） | `App.vue` 的 `buildGroupDragBase` / `applyGroupDelta` / `resizeGroup` | 浏览器实测：拖动后顶点与屏幕位置同步位移、撤销可回退 |

S1 的已知阶段性缺陷（契约允许）：area 渲染在 nodes 分组内会盖住连线；页面上没有新建 area 的入口，只能导入 JSON；
属性栏没有 area 专属区块；area 的 `width/height/rotation` 不参与任何计算。

## 8. schema v4（统一文字）

| ID | 需求 | 实现位置 | 验证 |
| --- | --- | --- | --- |
| T01 | 几何三类文字（编号 / 名称 / 区域）默认在图形内部**居中堆叠**，只排非空行 | `core/text.ts` 的 `nodeTextPlacements` | `text.test.ts` |
| T02 | 每类文字可单独设**字号**（4–96，地图坐标，随缩放变化） | `TextStyle.fontSize`、`App.updateTextSize`、`InspectorPanel` | `text.test.ts`、`io.test.ts` |
| T03 | 选中对象后可在画布上直接**拖动**文字位置；未选中时文字不拦事件 | `MapCanvas.onTextDown` / `text-drag-*` | 浏览器实测：选中后可拖、未选中点得到图形 |
| T04 | 「复位位置」只清偏移、保留字号 | `App.resetTextPosition` | 手工 |
| T05 | 线条有一个显示名称（默认空）；**折线每段一个名称**，直线/贝塞尔/正交整条一个 | `core/text.ts` 的 `lineTextPlacements`、`MapLine.label` / `labels` | `text.test.ts`、`io.test.ts` |
| T06 | 线条文字与几何文字属性一致：字号 + 可拖 + 可复位 | `MapLine.textStyle` / `labels[]` | 浏览器实测 |
| T07 | 文字位置与字号进 JSON（`node.textStyles` / `line.textStyle` / `line.labels`），导出再导入完全一致 | `core/io.ts` | `io.test.ts` |
| T08 | 文字字号的合法性与偏移的合法性有独立校验码 | `core/validation.ts` 的 `invalid-text-style` / `invalid-font-size` / `invalid-text-offset` / `invalid-line-label` / `invalid-segment-label` | `validation.test.ts` |

## 9. 照片配准、候选层与 Profile（B + Profile）

> **当前决策：OpenCV 自动元素提取暂停。**原因是候选质量不令人满意；当前不把候选层用于正式录入，也不继续调参扩展。此决定适用于 P04–P07、P14、P17–P18、P21–P24、P26–P29；这些条目记录的是已有实验实现与历史验证，不代表它们是当前推荐工作流。未来如恢复自动提取，改为评估视觉模型。
>
> P01–P03 的四角照片配准仍可使用；OpenCV 在此处只负责透视校正，不等同于自动元素提取。当前元素录入以人工在底图上直接创建、编辑、保存为准。手工闭合 area 的创建入口目前缺失，若需要此类对象，应作为独立的手工绘制能力补齐。详见 [`board-image-digitization-workflow.md`](board-image-digitization-workflow.md)。

| ID | 需求 | 实现位置 | 验证 |
| --- | --- | --- | --- |
| P01 | 点击「导入 → 导入底图 / 照片（四角校正）」或底图面板「校正」→ 选图片 → 打开四角对话框；拖角点 → 实时预览 → 应用为底图 | `PhotoRegisterDialog.vue`、`App.onBackgroundFileChange` / `App.onPhotoApplied` | `extract-profile.js`（headless Edge，真实 day.jpg） |
| P02 | 校正先在四角点上求透视变换，输出图直接落在世界坐标；原图与配准参数单独保留，不覆盖原文件 | `PhotoRegisterDialog.warp`、`PhotoRegistration` | 手工：应用后底图尺寸 = 角点平均边长；原图仍可重新校正 |
| P03 | OpenCV.js 完全本地加载：开发走 Vite 中间件，构建时复制到产物根目录 | `core/opencv.ts`、`vite.config.ts` 的 `serveLocalOpenCv` / `copyOpenCvToDist`、`predev` / `prebuild` / `prepare:opencv` | 断网仍可识别；`npm run build` 产物含 `opencv.js` |
| P04 | 通用候选层只产出 `frame` / `block` / `icon` / `path` / `region`，不使用棋盘坐标、模板或 AI；三遍检测：边缘轮廓 + 自适应阈值暗区 + HSV 色相/中性色分割补漏 | `core/candidates.ts` 的 `detectCandidates` | `candidates.test.ts`；headless 实测候选数与分类计数 |
| P05 | 候选只存在于独立图层，接受前不写入 `BoardMap` / schema v4 / 导出 JSON；点击画布候选只会选中它，不会新建几何 | `App.candidates`、`MapCanvas.candidate-layer` / `onCandidateDown` | headless：提取后 `.node` 仍为 0；点候选后对象数不变、出现选中条 |
| P06 | 候选可显示/隐藏、单个接受/丢弃、全部接受/丢弃、清空；选中候选出现「接受 / 丢弃」条，接受后自动选中新对象 | `CandidatePanel.vue`、`App.selectCandidate` / `acceptCandidates` | headless：点候选 → 选中条 → 接受后候选 -1、对象 +1 |
| P07 | 接受后落到现有图元：`frame` / `region` → area 节点；`block` / `icon` → spot 节点；`path` → `MapLine` | `App.acceptCandidates` | `validation.test.ts` 数据约束；headless 结构校验 0 error |
| P08 | Profile JSON v1 保存：已确认对象的世界坐标、配准参数、原图来源指纹、类别别名 | `types/candidate.ts`、`core/profile.ts`、`App.exportProfile` | `profile.test.ts`（往返、版本拒绝、坏字段降级、别名截断） |
| P09 | Profile 可导入；导入后恢复地图、配准与别名，并提示坐标系尺寸 | `App.onProfileFileChange` | headless：新建清空 → 导入 Profile → 节点/线条/别名一致 |
| P10 | 导入 Profile 后再拍新照片，照片按 Profile 的 `worldWidth/worldHeight` 校正，已有对象无需重新定位 | `PhotoRegisterDialog.canonicalSize`、`App.photoCanonicalSize` | 手工：Profile 世界尺寸 X×Y → 新照片应用后底图仍为 X×Y |
| P11 | 类别别名只作为语义提示：写入 `props.classAlias`；只有符合 role 正则的别名才同时写 `role` | `App.candidateSemantics`、`ROLE_PATTERN` | `profile.test.ts`；`validation.test.ts` 的 role 规则 |
| P12 | 应用过一次照片后，再点底图面板「校正」会沿用本次会话的原图与四角点，可直接微调；选新文件则替换 | `PhotoRegisterDialog.initialPhoto` / `initialCorners`、`App.photoInitialPhoto` | headless：重新打开后 4 个手柄和预览仍在 |
| P13 | 「导入底图」默认走四角校正；已校正图片可在对话框点「直接使用原图」跳过校正，不额外增加菜单行 | `App.onBackgroundFileChange` / `applyRawBackground`、`PhotoRegisterDialog.onApplyRaw` | headless：直接使用原图后底图尺寸 = 原图 2906×3718 |
| P14 | `Delete` / `Backspace` 统一删除：优先正式选择；没有正式选择时丢弃当前选中的候选 | `App.onKeyDown` | headless：选中候选按 Delete 后候选 -1、节点数不变 |
| P15 | 校正预览使用全分辨率原图的角点，预览按世界尺寸缩小，不放大局部 | `PhotoRegisterDialog.warp` 的 `srcPointMat(..., 1)` | headless：预览显示完整棋盘；`photo-dialog.png` 目视 |
| P16 | 底图控制独立成侧栏「底图」选项卡；无底图时显示导入入口，不再占用标题下方空间 | `components/BackgroundPanel.vue`、`App.openBackgroundTab` | headless：`.background-panel` 可见、`.map-meta .bg-panel` 不存在 |
| P17 | 候选统一白底（80%）黑边；接受后 opacity 0.5、描边取区域主色；area 选中显示额外虚线选框 | `MapCanvas.candidate-layer`、`App.acceptCandidates`、`.area-selection-ring` | headless：候选 fill/stroke、接受后对象透明度/颜色、DOM 形状 |
| P18 | 小元素按轮廓圆度与长宽比决定 `rect` / `circle`，非正方形不能强制成正圆 | `core/candidates.ts` 的 `shapeHint`、`App.acceptCandidates` | headless：长宽比 >1.35 的 icon 接受后是 `<rect>` |
| P19 | 折线：右键结束并保留全部点；Esc 放弃最后一个点并落地剩余部分；双击自动连回首点闭合 | `MapCanvas.onSvgPointerDown` / `onDoubleClick`、`App.finishLine` / `settleLine` / `finishLineClosed` | headless：右键生成保留末点的折线；双击生成 from=to 的闭合折线；`zero-length-line` 不误报 |
| P20 | 新建地图同时清除底图、配准信息、来源指纹与候选层 | `App.createNewMap` | 手工/headless：有底图时新建后画布无底图、底图状态为空 |
| P21 | 颜色分割默认关闭，仅作为候选面板里的实验性补漏开关；默认结果不包含背景纹理分割 | `App.colorSegmentationEnabled`、`CandidatePanel`、`detectCandidates(..., enableColorSegmentation)` | headless：默认运行仍为边缘/区域结果；开启后才运行 HSV 色相与中性色分割 |
| P22 | 接受候选后作为白色遮罩（opacity 0.6），边框取底色反色；area 选中显示顶点拖动点 | `App.acceptCandidates`、`MapCanvas.area-point-*` | 手工/headless：接受后检查样式；选中 area 后拖动顶点，points 和代表坐标同步变化 |
| P23 | 候选多边形去重、去首尾重复点；检测到边自相交时回退到凸包，进入地图前保持简单闭合多边形 | `core/candidates.ts` 的 `sanitizePolygon` | 单元/手工：候选 SVG polygon 不自相交；导出 map 的 area points 不重复首点 |
| P24 | 候选选项卡右键框选多个候选，Ctrl / Shift 追加；选中条支持一键「接受选中 / 丢弃选中」，Delete 丢弃整组 | `MapCanvas` 的候选 marquee、`App.selectCandidates` / `acceptSelectedCandidates` / `rejectSelectedCandidates` | headless：右键框选 5 个、一键丢弃、Ctrl 选 2 个一键接受、Delete 丢弃整组 |
| P25 | 折线 / 正交线的中间角点可单独选中；Delete 只删除该角点并连接前后点；端点不可删；最后一角点删除后退化为直线 | `App.selectRoutePoint` / `deleteSelectedRoutePoint`、`MapCanvas` 的 `.control.selected` | headless：角点选中、删除后点数 -1 / 端点不变、最后角点变 straight、Ctrl+Z 恢复 |
| P26 | 候选带几何家族：矩形 / 圆角矩形 / 圆 / 椭圆 / 半圆 / 多边形 / 不规则；提取前可多选形状偏好，至少保留一种 | `types/candidate.ts` 的 `CANDIDATE_SHAPES`、`core/candidates.ts` 的 `classifyShape`、`CandidatePanel` 提取形状区 | headless：只勾矩形重新提取，结果只含矩形 |
| P27 | 提取后可按形状、最低置信度、面积区间、长宽比区间过滤；过滤同时作用于画布和列表，并清理已隐藏候选的选中状态 | `App.filteredCandidates` / `candidateFilters`、`CandidatePanel` 过滤区 | headless：关闭多边形后画布与列表同步减少；置信度 70% 后 74→9 |
| P28 | 路径 / 水流作为独立候选类型：提取对象可分别选择「封闭元素」和「开放路径」；路径不受形状勾选影响，可按类型单独过滤 | `CandidatePanel` 的提取对象与过滤类型、`candidates.ts` 的 `collectPaths` | headless：路径开启后生成路径候选；路径可单独过滤；仅路径提取时无元素候选 |
| P29 | 路径候选由亮区连通分量生成中心线，简化为多段线；接受后成为 `MapLine`，不自动写成 `MapEdge` | `core/candidates.ts` 的 `collectPaths`、`App.acceptCandidates` 的 path 分支 | headless：接受路径后 `.line-body` +1，节点数不变 |
| P30 | 选中线 / 连线后，鼠标靠近路径显示插入标记；点击在最近段插入角点并选中；直线插入后转为 polyline；可拖动、Delete 删除并连接前后点 | `MapCanvas.updateInsertPointPreview` / `onInsertPointDown`、`App.insertPathPoint` | headless：多段线、直线、连线上插入均成功，删除与撤销正确 |
| P31 | 选中路径角点后出现分支手柄；点击从该点开始画新线；右键结束 / Esc 放弃最后一点 / 双击闭合；新线记录 branchFrom / branchTarget / branchIndex | `MapCanvas` 的 `branchAnchor` / `start-branch`、`App.startBranch` / `createLine` | headless：分支起点与角点完全一致，新线 role=branch，Props 指向主线 |
| P32 | 分支起点跟随源角点拖动；源角点删除、源线条删除或路线类型重置时分支自动脱离为独立线条；插入角点时同步 branchIndex | `App.syncBranchesForSource` / `detachBranchesForSource` / `shiftBranchIndices` | headless：拖动主线角点后分支 from 同步；删除源角点后分支保留且 role/props 清除 |
| P33 | 新建分支末端靠近节点 / 线条端点时自动绑定；绑定端点随目标移动；目标删除或分支被单独移动时解除绑定但保留线条 | `App.bindBranchEnd` / `syncBranchEndsForNode` / `syncBranchEndsForLine` / `detachBranchEnd` | headless：分支末端绑定节点、拖动节点同步、删除节点后分支保留并清除 branchTo* |
| P34 | 拓扑层从分支元数据实时推导 Junction 与连接关系；校验面板显示连接点/分支数量，断开的源/目标产生 warning 并可定位到线条 | `core/topology.ts` 的 `buildTopology`、`core/validation.ts`、`ValidationPanel` | `topology.test.ts`；headless：绑定分支后校验面板显示 1 个连接点 |
| P35 | Profile JSON 持久化拓扑快照（junctions / connections / 图节点 / 图边）；旧 Profile 缺少快照时从 map 重新推导；画布显示拓扑连接点 | `types/topology.ts`、`core/profile.ts`、`MapCanvas.junction-layer` | `profile.test.ts`、`topology.test.ts`；headless：绑定分支后出现 junction marker |
| P36 | 悬停线条 / 连线任意位置可「插入角点」或「从此处创建分支」；分支操作自动插入连接点并立即进入画线状态 | `MapCanvas` 的 `path-insert-marker` / `path-branch-action`、`App.branchAtPath` | headless：直线任意位置分支后主线路转 polyline 且 branchIndex 指向新角点 |
| P37 | MapLine 分支终点可绑定节点、线条端点或另一条线条的角点（`branchToIndex`）；目标角点移动/插点/删除时同步、平移或解绑 | `App.bindBranchEnd` / `syncBranchEndsForLine` / `shiftBranchTargetIndices` / `handleDeletedTargetPoint` | `topology.test.ts`；headless：分支终点落在另一条线角点后记录 `branchToIndex` |
| P38 | 连接模式下点击连线可选中它但不离开连接模式，悬停仍可使用「插点 / 分支」 | `MapCanvas.onEdgeDown` / `updateInsertPointPreview`、`App.selectEdgeForPath` | headless：连接模式点连线后出现分支操作条，模式仍为连接 |
| P39 | 从连线画分支时，若落点吸附到有效节点 / 连接点，自动结束分支，无需再按右键 | `App.onAddLine` / `finishLine` | headless：点节点即生成分支，未再按右键 |
| P40 | 独立面工具：依次点击顶点，点击首点附近 / 双击 / 右键闭合；完成后生成单个 `MapNode { primitive: 'area' }`，不是闭合 `MapLine`；顶点首尾不重复 | `EditorMode` 的 `area`、`App.createAreaNode` / `finishLine`、`MapCanvas` 的面草稿预览 | headless：绘制五边形后只有 1 个 area 节点、0 条线；整体拖动与单顶点拖动同步 |
| P41 | 面轮廓必须通过简单多边形校验：至少 3 个不同顶点、面积大于 0、任意两条不相邻边不相交；失败时保留草稿并提示，不写入文档 | `core/geometry.ts` 的 `polygonArea` / `isSimplePolygon`、`App.createAreaNode` | `geometry.test.ts`；headless：自相交轮廓被拒绝且节点数不变 |
| P42 | 绘制中按 Backspace / Delete 撤销最后一个草稿点；面与分支草稿按 Esc 直接取消（普通线条 Esc 仍保留「放弃最后一点并固定」）；自相交面、未绑定分支的报错必须同时给出这两个出口 | `App.onKeyDown` / `cancelDraft` / `removeLastDraftPoint`、`createAreaNode` / `createLine` 的提示文案 | headless：自相交面 Backspace 减点、Esc 退出；未绑定分支 Backspace 退回起点、Esc 退出 |
| P43 | 草稿期间画布底部显示固定操作条：撤销上一点 / 闭合面（或完成分支 / 结束线条）/ 取消；纯鼠标即可修正或退出，不依赖键盘 | `App.vue` 的 `.draft-actions`、`removeLastDraftPoint` / `finishLine` / `cancelDraft` | headless：操作条撤销面顶点、取消面草稿、取消未绑定分支；「闭合面」创建节点 |
| P44 | 吸附迁移到几何能力适配层：`GeometryRef` + 注册表 + 每种几何的 `bounds / contains / snapTargets`；面节点提供顶点、中心和最近边界吸附；面内靠近边时轮廓优先于兜底中心 | `core/geometry-adapters.ts`、`core/geometry-primitives.ts`、`core/snap.ts` | `geometry-adapters.test.ts`、`snap.test.ts`；headless：在多边形内外靠近边都能吸到轮廓，线条起点落在边上 |
| P45 | 节点旋转迁移到几何适配器；面节点显示旋转按钮，拖动时把旋转烘焙进 `points` 并累计 `rotation` 供后续增量使用；普通点节点仍写 `rotation` | `core/geometry-adapters.ts` 的 `rotate`、`App.rotateNode`、`MapCanvas.nodeRotationHandles` | `geometry-adapters.test.ts`；headless：面节点出现旋转按钮，拖动后顶点变化且 `rotation` 更新 |
| P46 | 缩放下沉到几何适配器：`resizeMode` 区分 `box`（普通节点 8 点位）/ `vertices`（面节点顶点）/ `none`；单选与组缩放都按能力执行，面节点组缩放同步缩放顶点 | `core/geometry-adapters.ts`、`App.resizeNode` / `onAreaPointMove` / `resizeGroup`、`core/resize.ts`、`MapCanvas.selectedResize` | `geometry-adapters.test.ts`；headless：普通节点出现 8 手柄、面节点只有顶点手柄；多选组缩放同时改变面顶点与普通节点尺寸 |
| P47 | 框选组变换覆盖节点 / 面 / 连线路径 / 多段线：`selectionBounds` 统一包围盒，`scaleSelection` / `rotateSelection` 通过适配器执行；过滤到线条后仍显示组缩放与组旋转手柄 | `core/selection-transform.ts`、`App.resizeGroup` / `onGroupRotateStart` / `rotateGroup`、`MapCanvas.selectedGroupResize` | `geometry-adapters.test.ts`；headless：线条过滤后组旋转、组缩放均生效，未选中节点不变 |
| P48 | 组旋转手柄与提示条不抢事件：Toast 本体 `pointer-events: none`，仅关闭按钮可点击，避免顶部提示遮挡画布手柄 | `components/ToastStack.vue`、`MapCanvas` 组旋转手柄 | headless：提示条存在时旋转手柄仍是命中目标 |
| P49 | 整体平移迁移到几何适配器：`translate` 对普通节点移动中心、面节点移动顶点、线条移动端点与路径、连线移动控制点；框选拖动每帧从基准快照重算 | `core/geometry-adapters.ts`、`App.buildGroupDragBase` / `applyGroupDelta` / `moveNode` | `geometry-adapters.test.ts`；headless：面节点整体拖动时全部顶点平移，既有分支与组变换回归 |
| P50 | 节点边界点进入适配器；area 用射线与多边形求交，连线渲染与 edge-route 吸附共用同一端点，不再按默认圆裁剪 | `core/geometry-adapters.ts` 的 `boundaryPoint` / `edgeRenderEndpoints`、`MapCanvas.edgeViews` | `geometry-adapters.test.ts`；headless：大面节点作为连线端点时从多边形边出发 |
| P51 | 单选几何手柄（8 点位 / 单对象旋转）只在总选择数为 1 时显示；多选、混合选择或过滤后的多对象只显示组变换手柄，避免两套手柄重叠并改写选择 | `MapCanvas` 的 `singleGeometrySelection` / `selectedResize` / `nodeRotationHandles` / 线条与连线手柄 | headless：面 + 通常规节点混选时只出现组手柄；过滤到线条后只出现组变换 |
| P52 | fit / 框选 / 包围盒统一走适配器：`mapContentBounds` 使用几何 bounds；框选节点按 bounds 相交而不是中心点，多段线按完整路径采样判断是否穿过选择框 | `core/fit.ts`、`core/boxselect.ts` | `fit.test.ts`、`boxselect.test.ts`；面积节点与框相交即可选中，多段线中段穿过框即可选中 |
| P53 | 单选线条 / 连线旋转改为消费适配器 `rotate`，每帧从起始快照恢复后重算；连线旋转中心与画布手柄共用 `edgeRotationCenter` | `App.rotateLine` / `rotateEdge`、`core/geometry-adapters.ts` | `geometry-adapters.test.ts`；headless：线条/连线旋转仍可用 |
| P54 | 几何校验下沉：area 顶点数/无效坐标/自相交/尺寸冲突、路线类型/控制点/圆角由适配器返回 issue，`validation.ts` 只负责聚合与错误码映射 | `core/geometry-adapters.ts` 的 `validateAreaGeometry` / `validateRouteGeometry`、`core/validation.ts` | `validation.test.ts`；自相交 area 产生 `area-self-intersection` warning |
| P55 | 性能：snap 使用轻量 `prefilterBounds` 避免路线重复采样；组变换开始时缓存源索引和几何引用，平移缓存选中 ID 集合，减少每帧全量扫描 | `core/geometry-adapters.ts`、`core/snap.ts`、`core/selection-transform.ts`、`App.onGroupResizeStart` / `onGroupRotateStart` / `applyGroupDelta` | 单元与 headless 回归；组缩放/旋转/平移行为不变 |
| P56 | 节点渲染与手柄接入适配器：`renderMode` 决定 shape/polygon，`outlinePoints` 提供闭合轮廓，`vertexHandles` 提供顶点句柄，`rotationAnchor` 提供旋转把手锚点；`MapCanvas` 与 `App` 不再按 `primitive === 'area'` 分支 | `core/geometry-adapters.ts`、`MapCanvas.nodeViews` / `nodeRotationHandles`、`App.buildGroupDragBase` | `geometry-adapters.test.ts`；headless：面节点顶点手柄/旋转、普通节点头柄、组变换回归 |
| P57 | 产品决策落地：组变换纳入两端都选中的内部连线；组缩放只改几何，标签偏移随变换但字号/线宽/箭头不变；面节点 `x/y` 改为面内拓扑代表点，顶点编辑后仅在跑出面外时重算 | `core/selection-transform.ts`、`core/geometry-adapters.ts`、`core/geometry.ts` 的 `polygonRepresentativePoint`、`App.createAreaNode` | `selection-transform.test.ts`、`geometry.test.ts`、`geometry-adapters.test.ts`；凹面代表点在面内 |
| P58 | 审计 bug 修复：面节点分支端点走真实边界、自环走适配器边界、line/area 模式首点优先落点、拖拽取消恢复快照、线条端点拖动排除自身路径 | `App.nodeAttachmentPoint` / `cancelDrag`、`MapCanvas` 的取点与 `resolveSnap`、`core/geometry-adapters.ts` 自环端点 | 单元与 headless 回归；面内起笔、取消拖拽、端点拖动不吸自身 |
| P59 | 复检收口：组变换/单对象/控制点手柄全部限制在 select 模式；文字与测量覆盖层在 line/area 模式下让位取点；自环渲染、bounds、prefilter、吸附、旋转中心共用 `selfLoopRoute`，且合成控制点不作为可吸附角点 | `MapCanvas` 的 `selectedGroupResize` / `lineControlHandles` / `onTextDown` / `onMeasurement*Down`、`core/geometry-adapters.ts` | `geometry-adapters.test.ts` 自环 bounds/吸附；headless 文字与测量标签落点回归 |
| P60 | 路径操作入口分流：连线的「插点 / 分支」只在连接模式出现，编辑状态不再显示；裸线条仍在选择/线条编辑页保留。连接预览吸附到目标节点真实边界；连接模式左键拖动改为平移画布，原地单击仍取消起点 | `MapCanvas.updateInsertPointPreview` / `branchAnchor` / `connectPreview` / `onBackgroundDown` / `completeDrag`、`App` 的 `selectEdgeForPath` | headless：编辑模式无连线操作条、连接模式有操作条；预览吸附、左键平移回归 |
| P61 | 贝塞尔连线分支：新增 `MapEdgeJunction.t`（0–1 曲线参数），分支点固定在曲线上；插点入口对贝塞尔隐藏。IO、拓扑排序、分支起点同步都按 t 解析 | `types/map.ts`、`core/geometry-adapters.ts` 的 `edgeBezierPoint` / `nearestBezierT` / `edgeJunctionPoint`、`core/topology.ts`、`core/io.ts`、`App.branchAtPath` / `startBranch` / `createLine` / `junctionPoint` | `geometry-adapters.test.ts`、`io.test.ts`、`topology.test.ts`；headless：贝塞尔曲线分支写入 t 并生成分支线 |
| P62 | 新建节点默认属性前置：编辑模式未选中时右侧直接显示完整节点字段（编号/名称/区域/形状/尺寸/颜色/边框/字号），修改后应用到下一次空白新建；创建后清空文字内容、保留视觉默认值 | `App.newNodeDraft` / `creatingNode` / `addNodeAt` 及各默认字段处理器、`InspectorPanel.creating` / `draftNode` | headless：未选中显示默认属性、设置形状/尺寸后新建节点生效 |
| P63 | 底图导出无损：四角未调整时直接使用原文件字节；照片校正输出 PNG；zip 以 STORE 写入底图，避免二次压缩 | `PhotoRegisterDialog.defaultPoints` / `isFullFrame` / `onApply`、`core/archive.ts` | `archive.test.ts` 原始字节一致；headless：原图导入→导出 zip 字节与源文件相同 |
| P64 | 新建默认属性跟随当前工具：几何显示完整节点字段，线条显示路线/文字/装饰/线型/颜色/粗细/透明度，面显示编号/名称/区域/颜色/透明度/边框；新建时分别套用对应草稿。进入线条/面工具会清空旧选择，确保默认面板可见 | `App.newNodeDraft` / `newLineDraft` / `newAreaDraft` / `creatingKind` / `createLine` / `createAreaNode`、`InspectorPanel.creatingKind` | headless：线条默认颜色/粗细、面默认透明度应用到新对象 |
| P65 | 选中连线/线条时不再用强调色覆盖实际描边；选中态由外侧虚线轮廓表达，颜色修改立即显示 | `MapCanvas` 的 `.edge-line` / `.line-body` 样式、`selectedPathOutlines` | headless：选中状态改色后 computed stroke 立即等于新颜色 |
| P66 | 新建默认值持久化：几何/线条/面除文字外的属性全部写入 `bgme.new-object-defaults.v1`，刷新后恢复；节点记形状/尺寸/边数/颜色/透明度/边框，面记颜色/透明度/边框，线条记路线/圆角/装饰/线型/颜色/粗细/透明度。编辑已有对象时也会把这些非文字属性回写到对应草稿。文字内容与文字样式不持久化 | `core/storage.ts` 的 `loadStoredNewDefaults` / `saveStoredNewDefaults`、`App.persistNewDefaults` / `rememberNodeDefaultsFrom` / `rememberLineDefaultsFrom` 及各默认字段处理器 | `storage.test.ts` 往返与非法值丢弃；headless：编辑已有节点/线条/面后新建对象沿用属性，刷新后默认值保留、文字清空 |
| P67 | 节点/面选中态不再覆盖实际填充与描边：隐藏边框、填充色、边框色在选中/悬停时仍按对象属性显示，选中提示只由外接选择环承担 | `MapCanvas` 的 `.node .node-body` 样式、`node-selection-ring` / `area-selection-ring` | headless：新建隐藏边框节点选中时 computed stroke 为 none；新面选中时 fill/stroke 等于默认值 |
| P68 | 节点/面新增边框粗细 `strokeWidth`（地图坐标，0–24，默认 2）：Inspector 可编辑，渲染按缩放换算为屏幕描边；默认值持久化并支持编辑已有对象后新建沿用 | `types/map.ts`、`core/io.ts`、`core/storage.ts`、`MapCanvas.nodeStyle`、`App.setNodeStrokeWidth` / `rememberNodeDefaultsFrom`、`InspectorPanel` 边框区 | `io.test.ts`、`storage.test.ts`；headless：节点/面边框粗细应用、连续新建沿用 |
| P69 | 多选几何体统一编辑文字：显示编号 / 备注 / 区域三项及字号；文字全部相同显示共同值，有差异显示「（多样）」并留空，全空留空；字号相同显示共同值，不同显示「多样」；输入后统一写入所有选中几何体，清空也统一清空，复位文字位置也统一作用于全部对象，整次操作记为一步撤销 | `InspectorPanel.multiNodeText` / `multiNodeTextSize` / `updateMultiNodeText` / `setMultiTextSize` / `resetMultiTextPosition`、`App.resetNodeTextPositions` + 既有 field-focus/blur 分组 | headless：多选共同值/多样占位、统一填写、字号统一修改、复位整体撤销、统一清空 |
| P70 | 连线默认属性：连接模式未选起点时显示连线默认面板，记住路线类型/圆角/颜色/粗细/线型/透明度/方向/端点装饰/箭头；编辑已有连线也会回写，新建连线套用并刷新后保留 | `App.newEdgeDraft` / `rememberEdgeDefaultsFrom` / `connectNode` / `setConnectDirected`、`InspectorPanel` 连线新建分支、`core/storage.ts` | `storage.test.ts`；headless：默认值创建、编辑已有连线后新建沿用、刷新保留 |
| P71 | 连线分支继承主连线样式：新建分支时复制颜色、粗细、线型、透明度、起止装饰、箭头样式/大小；MapEdge 与 MapLine 类型不同，只复制共有视觉字段，不复制文字、拓扑和方向；分支自身路线由用户绘制 | `App.branchStyleDefaults` / `createLine` | headless：红色/7 粗细/虚线/半透明/箭头的连线创建分支后样式一致，分支无文字 |
| P72 | 分支起点可拖动：裸线条分支拖动起点时同步移动源线条拐点；连线分支拖动起点时移动源路线点（贝塞尔则重算 t），Junction / 分支起点一起跟随，不再留下孤立拐点 | `App.moveLineEndpoint`、`syncBranchesForSource` / `syncEdgeJunctionBranches`、`nearestBezierT` | headless：线条/连线分支拖动后源拐点与分支起点一致 |
| P73 | 复检收口：多选连线/线条改路线仍作用于全部选中对象；边框粗细空值/非法输入忽略；改已有线条/连线圆角只回写默认圆角，不覆盖默认路线类型 | `InspectorPanel.setRoute` / `reset-route` 模板 / `setStrokeWidth`、`App.rememberLineCornerRadius` / `rememberEdgeCornerRadius` | `multi-edge-route.js`、`corner-default.js`、`edge-defaults.js`；headless 回归 |
| P74 | 连接模式从既有分支继续连线：点击分支线时使用其绑定的目标节点作为起点；空白处右键单击（未拖成框选、无绘制草稿）回到几何编辑模式 | `MapCanvas.onLineDown` / `completeDrag` 的 `enter-edit`、`App.connectFromLine` / `enterGeometryEdit` | headless：从分支末端节点继续连线；line 模式空白右键切回几何模式 |
| P75 | 分支界面与 Junction：属性栏区分「连线分支 / 线条分支 / 独立线条」并显示来源、连接点、目标；Junction 作为吸附类型，裸线条/连线可吸附；同位置再建分支复用已有 Junction；现有 Junction 标记放大并按来源线条颜色取反 | `InspectorPanel.selectedLineBranch`、`core/snap.ts` 的 `junctionSnapTargets` / `SnapKind`、`App.branchAtPath` 复用、`MapCanvas.topologyJunctions` | `snap.test.ts`；headless：分支/独立线条标识、Junction 反色放大、同一 Junction 挂多条分支 |
| P76 | Junction 可直接作为分支起点：连接模式下点击 Junction 标记开始画分支；分支完成或取消后回到发起时的模式（连接模式发起则回连接模式），不再停留在线条编辑模式 | `MapCanvas.onJunctionDown` / `topologyJunctions` 的 interactive、`App.startBranchAtJunction` / `startBranchAtLinePoint` / `branchReturnMode` / `restoreBranchReturnMode` | headless：点 Junction 建分支并复用、完成/取消后连接模式保持与不残留线条 |

手工回归步骤：

1. 导入照片 → 拖动四角 → 应用为底图 → 顶栏「提取」 → 开始提取。
2. 确认候选层显示、计数非零，且此时地图节点数仍为 0；候选为白底 80% + 黑边。
3. 在画布上点一个候选：应出现「已选 candidate-xxx」条，且不会新建节点；按 Delete 可丢弃它。
4. 给 `block` 填别名（如「地块」）→ 接受选中候选 → 检查对象透明度 50%、描边为原图主色，属性栏可编辑。
5. 「导出 Profile」→ 检查 JSON 含 `profileVersion`、`registration`、`sourceFingerprint.sha256`、`classAliases`、`map`。
6. 新建地图 → 导入该 Profile → 点底图选项卡「校正」导入新照片，确认底图尺寸沿用 Profile 的世界尺寸。
7. 再导入一张已校正图片，点「直接使用原图」，确认底图按原图尺寸加载。
8. 线条模式：左键逐点；右键结束并保留全部点；Esc 放弃最后一点并落地；双击自动回到首点闭合。

## 10. schema v5（连线分支与 Junction）

| 编号 | 契约 | 实现位置 | 验证 |
|---|---|---|---|
| V5-01 | `schemaVersion` 升到 5，只接受当前版本；本地存档 key 改为 `bgme.map.v5` | `types/map.ts`、`core/storage.ts` | `io.test.ts`、`storage.test.ts`、`document.test.ts` |
| V5-02 | `MapEdge.junctions?: { id, pointIdx, branches }[]`：Junction 归属于连线，`pointIdx` 指向该边 `route.points` 的中间点；`id` 才是稳定身份 | `types/map.ts`、`core/io.ts` | `io.test.ts` |
| V5-03 | 分支几何仍是 `MapLine`，但关系存于 `MapEdge.junctions[].branches`：`{ lineId, target, direction }`；目标只允许 `MapNode` 或另一条连线上的 Junction（`edgeId + id`） | `types/map.ts`、`core/io.ts` | `io.test.ts`（悬空 lineId / 节点 / Junction / 重复引用均被拒绝） |
| V5-04 | 分支方向 `both / forward / reverse`；新建分支固定 `both`。主线有向时主边分段保留方向，分支不继承 | `core/topology.ts` | `topology.test.ts` |
| V5-05 | 拓扑推导：先把所有连线 Junction 展开成图节点，再按 `pointIdx` 排序把主边拆段；分支作为 Junction → 目标图边；分支线条不再被当成独立线条链 | `core/topology.ts` | `topology.test.ts` |
| V5-06 | 分支完成时必须绑定有效节点或 Junction：未绑定时不写文档，保留绘制草稿并提示；Junction 只在分支落地时创建，取消绘制不会留下空 Junction | `App.createLine` / `findBranchTarget` / `abortBranchDraft` | headless：未吸附时线条数不变 |
| V5-07 | 删除路线点、删除连线、删除目标节点/连线时级联删除分支线条和记录，不留悬空引用；插入路线点时同步平移 `pointIdx` | `App.removeEdgeJunctionAt` / `deleteEdge` / `deleteNodes` / `deleteSelection` / `insertPathPoint` | headless：删除目标节点后 junction 与分支线条一起消失 |
| V5-08 | Profile 版本升到 2，拓扑快照增加 `directed` 与 Junction 目标；旧 Profile 不做兼容 | `types/candidate.ts`、`core/profile.ts`、`types/topology.ts` | `profile.test.ts` |

## 11. schema v6（分域拓扑）

v5 的全部条款作废，以下为当前契约。

| 编号 | 契约 | 实现位置 | 验证 |
|---|---|---|---|
| V6-01 | `schemaVersion` 升到 6；只接受 6，v5 文件直接拒绝，旧本地 key 不覆盖不删除 | `types/map.ts`、`core/io.ts`、`core/storage.ts` | `io.test.ts`、`storage.test.ts`、`document.test.ts` |
| V6-02 | `MapEdge.from/to` 是 `MapEdgeEndpoint`：`{kind:'node',nodeId}` 或 `{kind:'edge-junction',edgeId,junctionId}` | `types/map.ts`、`core/io.ts` | `io.test.ts` |
| V6-03 | `MapLine.from/to` 是 `MapLineEndpoint`：`free` / `node`（视觉锚定） / `line-junction`；线条不参与游戏拓扑 | `types/map.ts`、`core/topology.ts` | `topology.test.ts` |
| V6-04 | 两域严格隔离：连线端点不得引用线条连接点，线条端点不得引用连线连接点；`MapNode` 是唯一共享锚点 | `core/io.ts`、`core/validation.ts` | `io.test.ts`（两个方向的跨域引用都被拒绝） |
| V6-05 | 删除 `MapEdgeBranch` 与 `junctions[].branches`；连线分支 = 引用同一 Junction 的独立 `MapEdge`；多条连线可共享一个 Junction | `types/map.ts`、`App.finishLine` | `topology.test.ts`（共享 Junction 的 `edgeIds`） |
| V6-06 | 拓扑只从 `MapNode` + `MapEdge` 派生，按 Junction 拆段；线条与线条连接点一律不进图 | `core/topology.ts` | `topology.test.ts` |
| V6-07 | Junction 坐标只由 owner 路线解析；端点解析、owner 路线与 Junction 定位形成独立依赖图，成环即拒绝（拓扑环允许） | `core/anchor-dependencies.ts`、`core/io.ts`、`core/validation.ts` | `anchor-dependencies.test.ts` |
| V6-08 | 方向 = `directed` + 端点顺序；箭头等装饰不参与连接身份；反转时 `pointIdx → n-1-i`、`t → 1-t` | `core/document.ts` | `document.test.ts` |
| V6-09 | 删除：引用已消失 Junction 的连线级联删除；删单条引用不删共享 Junction；删线条 Junction 时依赖线条端点退回自由坐标 | `core/document.ts`、`App.pruneDependents` | `document.test.ts` |
| V6-10 | Profile 版本升到 3；`topology` 只作快照，导入时从 map 重派生并比对，不一致拒绝 | `core/profile.ts`、`types/candidate.ts` | `profile.test.ts` |
| V6-11 | 线条端点可持久化锚定 `MapNode`：节点移动时跟随，但不产生拓扑连通，也不消除孤立节点告警 | `core/geometry-adapters.ts`、`App.moveLineEndpoint` | `topology.test.ts`、`document.test.ts` |
| V6-12 | 两域锚点能力一致：折线/正交用 `pointIdx`，贝塞尔用曲线参数 `t`；贝塞尔线条同样可建连接点并可拖动调整 `t` | `core/geometry-adapters.nearestLineBezierT`、`App.branchAtPath`、`App.moveLineEndpoint` | `geometry-adapters.test.ts` |
| V6-13 | 选择模式下可直接拖动连线/线条的 Junction：折线/正交移动对应路线点，贝塞尔修改 `t`；一次拖动一步撤销 | `MapCanvas` 的 `junction-drag-*`、`App.moveJunctionAnchor` | 手动：拖折线连接点、拖贝塞尔连接点、撤销 |
| V6-14 | 选择模式下空白处右键单击取消选择；右键拖动仍是框选 | `MapCanvas.completeDrag` 的 marquee 分支 | 手动：选中对象后空白右键单击 |
| V6-15 | 新线条起点落在另一条线条上时，交点自动物化为源线条的 Junction；附近已有 Junction 复用，不重复建 | `core/anchors.materializeLineJunction`、`App.createLine` | `anchors.test.ts`（插入路线点 / 复用 / 贝塞尔 t） |
| V6-16 | 连接模式下从节点连线，落点在另一条连线上时投影并物化 Junction，再建立连通 | `core/anchors.materializeEdgeJunction`、`App.connectAtPoint`、`MapCanvas.onEdgeDown` | `anchors.test.ts`、手动：节点→连线中段 |
| V6-17 | 界面不再区分「分支」：连线分支显示为连线，线条分支显示为线条，按钮与提示同步 | `InspectorPanel`、`App` toast / 草稿按钮 | 手动：Inspector 标题与草稿按钮文案 |
| V6-18 | 锚点命中测试按真实路径：贝塞尔用曲线采样，不用控制多边形 | `core/anchors.ts` `bezierVertices` | `anchors.test.ts`「anchors a bezier line by curve parameter」 |
| V6-19 | 界面不暴露内部 ID：Junction 用所属路线的节点名描述，序号显示为「第 N 个」 | `InspectorPanel.describeEdgeEndpoint` / `junctionOrdinal` / `selectedEdgeTitle` | 手动：选中连线分支，标题为「A — B → C」，来源与连接点均无 ID |
| V6-20 | 分支连线的方向与来源连线一致（`directed` 与箭头同进同出），不存在「无向但有箭头」的状态 | `App.createLine` 分支分支 | 手动：从有向/无向连线各建一条分支，检查属性栏与箭头一致 |
| V6-21 | 连接模式全程参与吸附：悬停时预览吸附到节点/连线；落点优先吸附节点，其次落在连线上并物化 Junction；线条（跨域）不吸附 | `MapCanvas.applyPointerMove` / `completeDrag` connect 分支、`App.connectAtPoint` | 手动：节点→节点、节点→连线（不精确命中）、节点→空白三种落点；`anchors.test.ts` 覆盖连线落点物化 |
| V6-22 | 连线标题只用「—」；Junction 端点用括号包裹所属连线，标题内不得出现表示方向的箭头 | `InspectorPanel.selectedEdgeTitle` | 手动：节点→连线中段，标题为 `19 —（20 — 18）` |

## 12. schema v7（吸附定位、多段路线与绘制辅助）

v7 是不兼容的干净数据模型；不迁移 v6 JSON、自动存档或 Profile。旧数据必须保留原文且不得被新格式覆盖。

| 编号 | 契约 | 实现位置 | 验证 |
|---|---|---|---|
| V7-01 | 连接模式下连线仅显示「分支」；编辑模式下连线显示「插点 / 分支」；编辑模式发起分支后切到连接模式，完成或取消均停留连接模式 | `MapCanvas` 路径操作入口、`App` 分支模式状态 | 手动：两种模式检查操作项；发起分支后分别完成/取消 |
| V7-02 | 贝塞尔连线插点通过保形分割增加锚点；曲线几何、已有分支锚点与拓扑保持不变 | `core/geometry.ts` 贝塞尔分割、`App.insertPathPoint`、Junction 参数重映射 | `geometry.test.ts` / `topology.test.ts`：分割前后采样几何与分支坐标一致 |
| V7-03 | 线条端点/拐点吸附只辅助定位，落下后保存为普通坐标；移动节点或路径不带动线条，避免视觉吸附被误读为功能连接。显式线条分支仍按既有 Line Junction 关系工作 | `App.moveLineEndpoint`、线条创建吸附 | `anchors.test.ts` / `geometry-adapters.test.ts`；手动：端点/拐点吸附后移动目标，线条坐标保持不变；拓扑不变 |
| V7-04 | 画布左键拖拽始终平移；新建线条右侧只提供多段线/贝塞尔，编辑线条只提供直线/正交/贝塞尔。贝塞尔首点后直接点击放置第二点；每个后续锚点落下后，悬浮控制柄调整刚建立段的曲率，再次点击确认后进入下一锚点；各段独立，不自动平滑连接处 | `InspectorPanel` 路线选项、`App` 绘制草稿状态、`MapCanvas` 指针/预览 | 手动：空白处/已有几何上左键拖动画布；分别检查新建与编辑路线选项；贝塞尔首点→第二点→调柄→确认→下一点、拐角、取消、撤销/重做 |
| V7-05 | 线条绘制期间，最近的水平/垂直几何对齐显示连接实际匹配特征点的短辅助线并吸附；参考节点顶点/中心、线条/连线端点与拐点、当前草稿点；Ctrl 仅取消吸附而保留成对提示 | `core/alignment.ts`、`MapCanvas` 草稿预览 | `alignment.test.ts`：轴向独立选取、匹配特征点配对、阈值、排除当前路径；手动：辅助线只连接参与匹配的两个点，缩放/Ctrl/草稿自参考 |
| V7-06 | 拖动节点时，仅节点顶点与中心作为移动侧特征；其他节点仅顶点与中心作为目标，路径端点/拐点也可作目标；水平/垂直辅助线按屏幕像素阈值吸附，Ctrl 仅取消吸附 | `core/alignment.ts`、`MapCanvas` node drag、`App.moveNode` | `alignment.test.ts`：circle/ellipse 四极点、polygon 顶点、中心、路径特征；手动：多形状拖动、缩放、Ctrl |
| V7-07 | 编辑多段贝塞尔时，每段只显示一个曲线外侧控制点；拖动只改变该段曲率，不联动相邻段；两段连接处不自动平滑。底层 cubic 路线格式保持不变 | `core/geometry.ts` 单控制点↔cubic 控制点适配、`MapCanvas` 线条/连线控制柄、`App.moveLineControlPoint` / `moveControlPoint` | `geometry.test.ts`：cubic/单控制点映射与单段更新；`validation.test.ts`「accepts valid multi-segment cubic routes」；手动：多段曲线每段仅一个外侧柄，独立调整两段并确认接点不自动联动 |
| V7-08 | 新建连线的路线选项仅直线/正交/贝塞尔；编辑时同样优先提供这三种。已有多段线连线必须保留并明确显示当前类型，不自动转换；只有用户选另一类型时才转换。连线仍按起点/终点节点创建并立即建立拓扑，不改成线条式自由绘制 | `App` 新建连线默认类型、`InspectorPanel` edge route options、`App.connectNode` | `validation.test.ts` / `document.test.ts`；手动：检查新建选项；完成节点连接即建立拓扑；打开旧多段线连线确认类型可见、路径不变，显式切换后才转换；检查分支创建 |
| V7-09 | 多段贝塞尔每个内部锚点（route point 索引 2、5、8…）显示为方形且可拖动；拖动锚点时该锚点及两侧相邻 cubic 控制点同量平移，只影响邻接段，不联动控制手柄方向、不自动平滑。线条与连线都支持 | `core/geometry.ts` 内锚点平移 helper、`MapCanvas` 贝塞尔锚点 overlay、`App` 锚点拖动事务 | `geometry.test.ts`：只移动锚点与相邻两控制点，其他段不变；手动：线条/连线多段 Bézier 中间方形锚点可见可拖，分支连接点、撤销/重做、导入导出保持正确 |
