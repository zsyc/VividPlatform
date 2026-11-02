# 几何能力适配层

目标：新增几何类型或新增几何相关功能时，不再把逻辑散落到每个调用点。

## 分层

- 地图对象保留各自语义：`MapNode`（spot / area）、`MapEdge`、`MapLine`。
- `core/geometry-adapters.ts` 把对象转换为统一的几何引用，并提供能力适配器。
- 功能层（例如吸附）只消费能力，不判断具体几何类型。

```ts
GeometryRef =
  | { kind: 'spot-node'; node: MapNode }
  | { kind: 'area-node'; node: MapNode }
  | { kind: 'edge-route'; edge: MapEdge; from: MapNode; to: MapNode }
  | { kind: 'line-route'; line: MapLine }
```

适配器当前提供：

- `bounds`：包围盒，用于快速剪枝；
- `prefilterBounds`：更廉价的吸附预筛盒；路线不采样，只取端点/控制点，避免每帧两次采样；
- `boundaryPoint(direction)`：从代表点沿方向求真实边界点；area 用射线与多边形求交，连线渲染与吸附共用；
- `contains`：点是否在几何内部（可选）；
- `snapTargets(point)`：顶点、中心、端点、拐点、轮廓、路径等吸附候选；
- `rotate(delta, center)`：围绕中心旋转。普通点节点写 `rotation`；面节点把旋转烘焙进顶点，并累计 `rotation` 供下一次增量使用；
- `translate(delta)`：整体平移。普通节点移动中心；面节点连顶点一起移动；线条移动端点与路径；连线移动路线控制点。
- `resizeMode` / `resizeBox` / `moveVertex` / `scale`：声明并执行缩放。
  - `box`：普通点节点使用外接框 8 点位，改中心与宽高；
  - `vertices`：面节点拖动实际顶点，不显示 8 点位；
  - `none`：路线不参与节点式缩放。
- `renderMode` / `outlinePoints` / `vertexHandles` / `rotationAnchor`：节点渲染与手柄由几何自己声明，画布不再按 `primitive === 'area'` 分支。
- 组变换（`core/selection-transform.ts`）：
  - `selectionBounds` 汇总所有选中几何的包围盒；
  - `scaleSelection` / `rotateSelection` 对选中几何统一执行；
  - 组缩放会同时缩放节点、面顶点和线条端点/路径；
  - 组旋转围绕选择包围盒中心，支持过滤到单一类别后的选择；
  - 拖拽开始时缓存源索引和几何引用，每帧只恢复/变换选中对象。
- `validate`：area 顶点/面积/自相交/属性冲突，以及路线类型、控制点、圆角等几何有效性。

后续能力（平移、可编辑句柄、几何校验）继续加在适配器上，再逐步替换调用点，不一次性重写。

## 新增几何类型

1. 在 `GeometryRef` 增加 kind。
2. 在 `GeometryKind` 和 `ADAPTERS` 注册表增加适配器；遗漏会导致 TypeScript 失败。
3. 实现 `bounds` 和 `snapTargets`，需要内部判断时实现 `contains`。
4. 在 `geometryRefs()` 接入对应地图对象；`primitive` 的 switch 已做穷尽检查。
5. 在 `geometry-adapters.test.ts` 增加覆盖。

新增地图对象集合（例如新的顶层数组）时，必须同步修改 `geometryRefs()` 和契约测试。

## 吸附优先级

`vertex > center > endpoint > corner > outline > edge`，同档取最近。

中心候选有两种策略：

- `force: 'always'`：普通点节点内部始终吸中心，保持既有操作习惯；
- `force: 'fallback'`：面节点内部仅在附近没有其它候选时吸中心。

这样面内部靠近边时轮廓优先，不会因为“面内强制中心”而无法吸附到多边形边界。

## 当前迁移状态

- 已迁移：吸附、节点旋转/缩放、组缩放/旋转、整体平移、包围盒/fit/框选、单选线条与连线旋转、几何校验、节点渲染方式与手柄锚点。
- 仍在使用既有实现：SVG DOM 命中（由统一渲染轮廓承载）、部分分支同步的全量扫描。
- 这些能力后续按同一适配器契约迁移；迁移一类补一类测试，避免大爆炸重构。
