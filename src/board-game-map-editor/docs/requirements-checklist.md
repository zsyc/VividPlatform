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
| E06 | 新建几何默认 100×100，并记住上一次手动调整的尺寸 | `DEFAULT_NODE_WIDTH/HEIGHT`、`storage.ts`、`defaultNodeSize` | `storage.test.ts`；手工新建两次 |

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

## 5. 已知 bug / 回归记录

| 日期 | 问题 | 根因 | 修复 | 回归方式 |
| --- | --- | --- | --- | --- |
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
5. 新建节点两次，确认默认 100×100 与尺寸记忆。
