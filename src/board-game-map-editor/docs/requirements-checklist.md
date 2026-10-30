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
