# 线路形状与样式系统设计

> 范围：节点之间的「连线」（MapEdge）与自由「独立线条」（MapLine）
> 状态：草案 v0.1
> 日期：2026-10-29
> 数据格式：`schemaVersion: 2`（不做 v1 兼容）

---

## 1. 背景

当前编辑器里，连线和独立线条是两套并行模型：

- **连线**有路线形状（直线 / 折线 / 贝塞尔），但没有粗细、虚线、透明度、箭头样式。
- **独立线条**有颜色、粗细、虚线、端点类型，但只能是一条直线，没有折线 / 曲线 / 正交走线。
- 两者在右侧属性栏里的字段、术语、交互都不一致。

另外，当前连线端点画在节点中心，箭头按「终点回退 14px」定位。默认节点半径是 20，因此箭头会落在节点内部，被节点遮住。有向连接很可能看不到箭头。

这不是单纯“加几个样式”，而是需要把线路的**几何、线型、端点、与节点的贴合关系**统一起来。

---

## 2. 目标

1. 连线和独立线条共享同一套路线形状、线型、端点语义。
2. 支持四种路线：直线、折线、贝塞尔、正交走线。
3. 支持线型：颜色、粗细、虚线、透明度。
4. 支持端点装饰：无、箭头、圆点、空心圆点、空心箭头、竖线。
5. 连线端点裁到节点边界，箭头始终可见。
6. 数据格式升级到 v2，结构清晰，不再背历史兼容包袱。
7. 右侧属性栏和画布交互统一，减少“连线能改、线条不能改”的割裂感。

## 3. 非目标

- 不做自由画笔。
- 不做图层系统。
- 不做线路文字标签（可作为后续扩展）。
- 不做自动避障路由（绕开其它节点）。
- 不做 v1 数据迁移；v2 只接受 v2。
- 不把连线与独立线条合并成同一个类型，二者语义仍然不同：
  - 连线：两端是节点 ID，随节点移动。
  - 独立线条：两端是绝对坐标，不依附节点。

---

## 4. 设计原则

1. **几何与样式分离**：路线形状决定路径，线型决定描边，端点决定装饰。
2. **共享字段，不共享语义**：`MapEdge` 和 `MapLine` 使用相同的 `RouteShape` 与线型字段，但端点的含义不同。
3. **所有尺寸用地图坐标**：粗细、箭头大小、圆角半径都随画布缩放，和节点尺寸保持一致。
4. **默认值明确**：旧字段缺省时有一致的默认值，UI 不显示 `undefined`。
5. **可测试的纯函数**：路径生成、边界求交、圆角、箭头定位都放进 `core/`，不埋在组件里。

---

## 5. 现状盘点

| 能力 | 连线 MapEdge | 独立线条 MapLine |
|---|---|---|
| 直线 | 有 | 有（唯一形状） |
| 折线 | 有（控制点） | 无 |
| 贝塞尔 | 有（2 控制点） | 无 |
| 正交走线 | 无 | 无 |
| 颜色 | 有 | 有 |
| 粗细 | 无 | 有 |
| 虚线 | 无 | 有 |
| 透明度 | 无 | 无 |
| 端点装饰 | 仅有向箭头 | 两端一致 |
| 圆角 | 无 | 无 |
| 端点贴合节点边界 | 无（画到中心） | 不适用 |
| 箭头可见性 | 默认节点下不可见 | 不适用 |

---

## 6. 概念模型

```
线路
├── 路线形状 RouteShape
│   ├── 直线 straight
│   ├── 折线 polyline
│   ├── 贝塞尔 bezier
│   └── 正交 orthogonal
├── 线型 LineStyle
│   ├── 颜色 color
│   ├── 粗细 width
│   ├── 虚线 dash
│   └── 透明度 opacity
├── 端点 EndpointStyle
│   ├── 起点 startCap
│   ├── 终点 endCap
│   └── 箭头样式 arrowStyle / arrowSize
└── 贴合 Attachment（仅连线）
    └── 端点裁到节点边界
```

---

## 7. 路线几何

### 7.1 直线 `straight`

- `points` 必须为空。
- 路径：起点 → 终点。
- 连线：起点、终点分别是两个节点的边界点。

### 7.2 折线 `polyline`

- `points` 是任意数量的中间控制点，使用地图绝对坐标。
- 路径：起点 → 控制点 1 → … → 控制点 n → 终点。
- 控制点不包含两端端点。
- 至少 1 个控制点；0 个控制点应改用 `straight`。
- 支持 `cornerRadius` 圆角。

### 7.3 贝塞尔 `bezier`

- 固定 2 个控制点：
  - `points[0]` 是靠近起点的控制柄。
  - `points[1]` 是靠近终点的控制柄。
- 路径：`M start C points[0] points[1] end`。
- 不支持圆角；曲线本身已经平滑。

### 7.4 正交走线 `orthogonal`

用于房间、管道、地铁图等横平竖直的场景。

- `points` 是可选路径点（waypoint），使用地图绝对坐标。
- 渲染时在相邻点之间生成水平/垂直段。
- 没有 waypoint 时自动生成一个肘形：
  - `|dx| >= |dy|`：起点 → 中点 x → 中点 x → 终点（横-竖-横）。
  - `|dy| > |dx|`：起点 → 中点 y → 中点 y → 终点（竖-横-竖）。
- 生成后去重、去掉共线点。
- 支持 `cornerRadius` 圆角。

**阶段 1 范围**：只做自动正交，不支持拖拽线段改路由。
**阶段 2**：支持拖动 waypoint / 线段，重新排布正交路径。

### 7.5 圆角 `cornerRadius`

- 只对 `polyline` 和 `orthogonal` 生效。
- 单位：地图坐标，默认 0。
- 范围：0–64。
- 每个拐角的实际圆角半径：
  ```
  r = min(cornerRadius, 前一段长度 / 2, 后一段长度 / 2)
  ```
- 使用二次贝塞尔近似：
  ```
  到入点 → Q 拐点 出点
  ```
- 圆角后仍保留原始控制点，便于继续编辑。

### 7.6 连线端点贴合节点边界

连线端点不再使用节点中心，而是沿路线切线方向求与节点形状边界的交点。

输入：

- 节点：中心 `(x,y)`、宽高、形状、旋转角。
- 方向：路线在端点处的单位切线方向。

输出：

- 边界点 `B`。
- 切线角（用于箭头旋转）。

各形状求交：

| 形状 | 方法 |
|---|---|
| `circle` | 射线与圆求交，半径 = width / 2 |
| `ellipse` | 射线与椭圆求交 |
| `rect` | 转到节点本地坐标，射线与矩形求交 |
| `triangle` / `polygon` | 转到本地坐标，射线与每条边求交，取最小正 t |

旋转节点：先把方向逆旋转到节点本地坐标，求交后再旋转回世界坐标。

伪代码：

```ts
function nodeBoundaryPoint(node: MapNode, direction: Point): Point {
  const localDir = rotateVector(direction, -(node.rotation ?? 0))
  const localPoint = intersectShape(node, localDir)
  return {
    x: node.x + rotateVector(localPoint, node.rotation).x,
    y: node.y + rotateVector(localPoint, node.rotation).y,
  }
}
```

### 7.7 路线端点切线

不同路线在端点处的切线方向：

| 路线 | 起点切线 | 终点切线 |
|---|---|---|
| `straight` | 指向终点 | 指向起点（反向） |
| `polyline` | 指向第一个控制点 | 从最后一个控制点指向终点 |
| `bezier` | 指向 `points[0]` | 从 `points[1]` 指向终点 |
| `orthogonal` | 第一段的方向 | 最后一段的方向 |

用切线方向求边界点，再据此裁剪路径：

1. 先用节点中心生成原始路径。
2. 求起点、终点边界点。
3. 把路径首尾替换为边界点。
4. 正交路线需要同步调整第一段/最后一段，保持横平竖直。

### 7.8 箭头定位

目标节点边界点 `B`，路线进入节点的单位方向 `d`（从外部指向节点）。

- 箭头尖：`tip = B - d * gap`，`gap` 默认 2 地图单位。
- 箭头底：`base = tip - d * arrowSize`。
- 箭头朝向：`atan2(d.y, d.x)`。
- 箭头永远画在节点外侧，不再被节点遮挡。

箭头样式：

- `triangle`：实心三角。
- `open`：两条开口线。
- `bar`：垂直于路线的竖线。
- `hollow-arrow`：空心三角（端点类型用）。

### 7.9 自环连接

当 `edge.from === edge.to`：

- 当前直线路线会退化为一个点，无法显示。
- v2 设计为：自动生成一个绕节点的环形贝塞尔路径。
- 起点、终点分别取节点边界上相差约 90° 的两个点。
- 两个控制点放在节点外侧，形成环。
- 有向时箭头在终点。
- 自定义 `polyline` / `bezier` 自环优先使用用户控制点。

阶段 1 可以先实现默认环形；自定义自环放阶段 2。

---

## 8. 线型

| 字段 | 类型 | 默认 | 范围 / 取值 |
|---|---|---|---|
| `color` | `#rrggbb` | `#475569` | 合法十六进制颜色 |
| `width` | number | 3 | 1–24 地图单位 |
| `dash` | enum | `solid` | `solid` / `dashed` / `dotted` |
| `opacity` | number | 1 | 0–1 |

虚线的屏幕间距随 `width` 与缩放变化，建议：

- `dashed`：`8 * width` 实线 + `5 * width` 空白。
- `dotted`：`1 * width` 实线 + `3 * width` 空白，线帽用 `round`。

---

## 9. 端点装饰

### 9.1 端点类型 `LineCap`

```ts
type LineCap =
  | 'none'
  | 'arrow'
  | 'dot'
  | 'hollow-dot'
  | 'hollow-arrow'
  | 'bar'
  | 'hollow-bar'
```

- `arrow`：实心箭头。
- `dot`：实心圆点。
- `hollow-dot`：空心圆点。
- `hollow-arrow`：空心箭头。
- `bar`：垂直短线。
- `hollow-bar`：空心短框（可选）。

### 9.2 独立线条

- `startCap`、`endCap` 独立设置，默认都是 `none`。
- 可以从“无”变成“箭头 / 圆点 / 空心圆点 / 空心箭头 / 竖线”。
- 箭头方向沿线路切线向外。

### 9.3 连线

- `directed` 仍然是**语义方向**，决定 `A→B` 与 `B→A` 是两条不同的连接。
- `directed: true` 时，终点默认 `endCap: 'arrow'`。
- `directed: false` 时，两端默认 `none`，但允许手动加圆点等装饰。
- 有向边的终点箭头由 UI 锁定，避免“有方向但没有箭头”的歧义。
- 起点允许加圆点 / 竖线等装饰。
- `arrowStyle` 与 `arrowSize` 对 `arrow` / `hollow-arrow` 生效。

---

## 10. 数据模型 v2

### 10.1 类型定义

```ts
export const SCHEMA_VERSION = 2 as const

export const ROUTE_TYPES = [
  'straight',
  'polyline',
  'bezier',
  'orthogonal',
] as const

export const DASH_STYLES = ['solid', 'dashed', 'dotted'] as const

export const LINE_CAPS = [
  'none',
  'arrow',
  'dot',
  'hollow-dot',
  'hollow-arrow',
  'bar',
  'hollow-bar',
] as const

export const ARROW_STYLES = ['triangle', 'open', 'bar'] as const

export interface RouteShape {
  type: RouteType
  /** 中间控制点 / waypoint，不含两端端点。 */
  points: Point[]
  /** 仅 polyline / orthogonal：拐角圆角半径（地图坐标）。 */
  cornerRadius?: number
}

export interface MapEdge {
  id: string
  from: string
  to: string
  route: RouteShape
  color?: string
  width?: number
  dash?: DashStyle
  opacity?: number
  /** 语义方向：true 时 from→to，且与反向连接视为不同。 */
  directed?: boolean
  startCap?: LineCap
  endCap?: LineCap
  arrowStyle?: ArrowStyle
  arrowSize?: number
}

export interface MapLine {
  id: string
  from: Point
  to: Point
  route: RouteShape
  color?: string
  width?: number
  dash?: DashStyle
  opacity?: number
  startCap?: LineCap
  endCap?: LineCap
  arrowStyle?: ArrowStyle
  arrowSize?: number
}
```

### 10.2 默认值

| 字段 | 默认 |
|---|---|
| `route` | `{ type: 'straight', points: [] }` |
| `width` | 3 |
| `dash` | `solid` |
| `opacity` | 1 |
| `color` | `#475569` |
| `cornerRadius` | 0 |
| `arrowStyle` | `triangle` |
| `arrowSize` | 14 地图单位 |
| `startCap` / `endCap` | 连线有向时终点 `arrow`，其余 `none` |

### 10.3 示例

```json
{
  "schemaVersion": 2,
  "title": "示例地图",
  "createdAt": "2026-10-29T00:00:00.000Z",
  "updatedAt": "2026-10-29T00:00:00.000Z",
  "nodes": [
    { "id": "node-a", "label": "1", "x": 100, "y": 80 },
    { "id": "node-b", "label": "2", "x": 320, "y": 180 }
  ],
  "edges": [
    {
      "id": "edge-1",
      "from": "node-a",
      "to": "node-b",
      "directed": true,
      "route": { "type": "bezier", "points": [{ "x": 180, "y": 40 }, { "x": 260, "y": 220 }] },
      "color": "#ef4444",
      "width": 4,
      "dash": "solid",
      "opacity": 1,
      "arrowStyle": "triangle",
      "arrowSize": 14,
      "startCap": "none",
      "endCap": "arrow"
    }
  ],
  "lines": [
    {
      "id": "line-1",
      "from": { "x": 400, "y": 40 },
      "to": { "x": 480, "y": 160 },
      "route": {
        "type": "orthogonal",
        "points": [],
        "cornerRadius": 12
      },
      "color": "#22c55e",
      "width": 5,
      "dash": "dashed",
      "opacity": 0.9,
      "startCap": "dot",
      "endCap": "arrow",
      "arrowStyle": "open",
      "arrowSize": 14
    }
  ],
  "measurements": []
}
```

---

## 11. 校验规则

### 错误

- `schemaVersion !== 2`。
- 路线类型不在四种之内。
- `straight` 带有控制点。
- `polyline` 没有控制点。
- `bezier` 控制点数量不是 2。
- `cornerRadius` 不是 0–64 的有限数值，或用在 `straight` / `bezier` 上。
- `width` 不是 1–24 的有限数值。
- `dash` 不在 `solid` / `dashed` / `dotted` 内。
- `opacity` 不在 0–1。
- `startCap` / `endCap` 不在枚举内。
- `arrowStyle` 不在 `triangle` / `open` / `bar` 内。
- `arrowSize` 不在 4–64。
- 连线的 `from` / `to` 引用不存在的节点。
- 线条端点或控制点不是有限数值。
- 节点 / 连线 / 线条 ID 重复或缺失。

### 警告

- 自环连接。
- 同一对节点之间存在多条同向 / 逆向连接。
- 有向边的 `endCap` 不是箭头（UI 应阻止，导入时警告）。
- 正交路线没有 waypoint（使用自动肘形，正常，可不警告）。
- 线条两端点重合（零长度）。

---

## 12. 存储与版本

- `SCHEMA_VERSION = 2`。
- `parseMapJson` 只接受 v2；读到 v1 时明确提示：
  > 此版本只支持 schemaVersion 2。旧版地图不再兼容，请使用旧版导出 JSON 后重新录入。
- `localStorage` 地图键从 `bgme.map.v1` 升为 `bgme.map.v2`，避免读到旧的 v1 自动保存。
- 底图键从 `bgme.background.v1` 升为 `bgme.background.v2`，因为底图新增 `x` / `y`。
- 视图键 `bgme.viewport.v1` 不变。
- 不做自动迁移，也不主动删除旧键；旧数据留在浏览器里，不影响新版本。

---

## 13. UI / UX

### 13.1 右侧属性栏

连线和独立线条共用一套「线路」区块。建议抽成 `LineStyleFields.vue`，避免两套重复模板。

```
线路
├── 形状
│   [直线] [折线] [曲线] [正交]
├── 路线
│   提示文字（当前形状怎么拖）
│   重置路线形状
├── 线型
│   颜色 ■
│   粗细 —●— 3
│   虚线 [实线] [虚线] [点线]
│   透明度 —●— 100%
├── 端点
│   起点 [无 ▾]
│   终点 [箭头 ▾]       （有向边终点锁定为箭头）
│   箭头样式 [三角 ▾]   （仅箭头类端点）
│   箭头大小 —●— 14
├── 方向（仅连线）
│   [无向] [有向 A→B]
├── 转角（仅折线 / 正交）
│   [尖角] [圆角]
│   半径 —●— 12
└── 删除
```

### 13.2 画布手柄

| 对象 | 手柄 | 颜色 / 形状 |
|---|---|---|
| 折线 | 控制点 | 橙色方形 |
| 贝塞尔 | 两个控制点 + 控制臂 | 橙色圆形 + 虚线 |
| 正交 | waypoint / 线段 | 橙色方形（阶段 2） |
| 独立线条 | 两端点 | 绿色方形 |
| 独立线条 | 粗细 | 紫色方形 |
| 独立线条 | 旋转 | 两端外侧圆形标记 |
| 连线 | 控制点 | 橙色 |

### 13.3 交互细节

- 新建连线默认直线，默认无向。
- 新建独立线条默认直线。
- 切换路线类型时：
  - 直线 → 折线：自动插入 1 个中点控制点。
  - 直线 / 折线 → 贝塞尔：自动生成两个控制点，放在 1/3、2/3 处。
  - 任意 → 正交：清空 waypoint，使用自动肘形。
  - 正交 → 折线：保留自动肘形的路径点作为控制点。
- 重置路线形状：回到当前类型的默认控制点。
- 拖动独立线条端点时，路线控制点保持绝对坐标，不自动跟随。
- `Shift` 拖独立线条端点：吸附到 15° 倍数。
- `Shift` 拖折线控制点：水平 / 垂直吸附。
- 多选连线 / 线条：阶段 1 仍只显示第一条；阶段 2 支持批量改线型。

### 13.4 视觉层级

保持现有顺序：

```
底图 → 连线 → 独立线条 → 节点 → 测量 → 手柄
```

连线端点裁到节点边界后，节点仍会遮住线身，但箭头在节点外。

---

## 14. 实施阶段

### 阶段 1：统一模型与基础形状（建议先做）

- `schemaVersion: 2` 类型、校验、导入导出。
- 连线和独立线条共享 `RouteShape`。
- 四种路线：直线、折线、贝塞尔、正交（仅自动）。
- 线型：颜色、粗细、虚线、透明度。
- 端点：起点 / 终点装饰、箭头样式、箭头大小。
- 连线端点裁到节点边界，箭头可见。
- 右侧属性栏统一。
- 圆角 `cornerRadius`。
- 自环默认环形。
- 更新 README 数据格式与操作说明。
- 单元测试 + 类型检查 + 构建。

### 阶段 2：正交编辑与批量

- 正交路线拖 waypoint / 线段。
- 拖动转角手柄调圆角。
- 多选连线 / 线条批量改线型。
- 自定义自环路线。
- 线路预设（道路 / 边界 / 航线 / 虚线）。

### 阶段 3：高级

- 线路文字标签。
- 自动避障路由。
- 线路模板与样式库。

---

## 15. 文件影响

| 文件 | 改动 |
|---|---|
| `src/types/map.ts` | v2 类型、RouteShape、LineCap、DashStyle、ArrowStyle |
| `src/core/geometry.ts` | 路线路径、正交肘形、圆角、节点边界求交、箭头定位 |
| `src/core/document.ts` | 默认路线、路线转换、反转、自环辅助 |
| `src/core/validation.ts` | v2 校验规则 |
| `src/core/io.ts` | v2 解析 / 序列化 |
| `src/core/storage.ts` | localStorage 键升级、底图 x/y |
| `src/core/resize.ts` | 不受影响；组缩放仍只处理节点 |
| `src/components/MapCanvas.vue` | 四种路线渲染、边界裁剪、箭头、端点手柄、正交 waypoint |
| `src/components/InspectorPanel.vue` | 统一线路面板 |
| `src/components/LineStyleFields.vue` | 新增，共享线型/端点字段 |
| `src/App.vue` | 路线切换、样式更新、端点更新、自环 |
| `README.md` | 操作说明、数据格式、已知限制 |
| `src/core/*.test.ts` | 新增几何、校验、IO 测试 |

---

## 16. 测试计划

### 纯函数测试

- `nodeBoundaryPoint`：
  - 圆形、矩形、椭圆、三角、多边形。
  - 旋转 0° / 30° / 90°。
  - 方向水平、垂直、斜向。
- `orthogonalPath`：
  - 无 waypoint、横向为主、纵向为主。
  - 有 waypoint。
  - 去重、去共线。
- `roundedPolylinePath`：
  - 圆角不超过半段长度。
  - 多个拐角。
  - 半径 0 等价于尖角。
- `arrowPlacement`：
  - 箭头尖在节点外。
  - 四种方向。
  - 不同箭头大小。
- `routeEndpointDirections`：
  - 四种路线的起点 / 终点切线。
- `validateMap`：
  - 每条 v2 错误规则。
  - 自环、重复连接、有向边端点警告。
- `parseMapJson`：
  - v2 正常导入。
  - v1 明确拒绝。
  - 坏路线、坏端点、坏样式拒绝。

### 手工验收

- 连线四种路线都能画、能拖控制点。
- 独立线条四种路线都能画。
- 有向连线箭头在所有节点形状外可见，旋转节点也正确。
- 线型、透明度、虚线在缩放后保持视觉比例。
- 圆角在折线和正交线上正确。
- 自环连接可见。
- 撤销 / 重做对路线和样式修改生效。
- 导出 JSON 再导入，所有字段保持。
- `npm test`、`npm run typecheck`、`npm run build` 通过。
- `sites/tool/board-game-map-editor/` 产物同步更新。

---

## 17. 验收标准

1. 连线和独立线条都能选择直线、折线、贝塞尔、正交。
2. 两者都能设置颜色、粗细、虚线、透明度。
3. 两者都能设置起点 / 终点装饰；有向连线终点箭头可见。
4. 连线端点在所有节点形状和旋转下都裁到边界。
5. 折线和正交支持 0–64 地图单位圆角。
6. 数据格式为 v2，v1 被明确拒绝。
7. 旧 localStorage 键不影响新版本。
8. 所有新增纯函数有单元测试。
9. 构建产物与源码一致，站点重新生成。
10. README 与实际行为一致。

---

## 18. 待确认

以下细节可以在实现前再拍板，当前文档给的是建议默认：

1. **有向边起点是否允许装饰**：建议允许圆点 / 竖线，终点固定箭头。
2. **正交路线阶段 1 是否只做自动**：建议是；手动拖段放阶段 2。
3. **多选连线 / 线条批量改线型**：建议放阶段 2。
4. **自环**：建议阶段 1 先做默认环形，自定义路线放阶段 2。
5. **是否保留 `cap` 旧字段**：v2 不保留，统一用 `startCap` / `endCap`。
