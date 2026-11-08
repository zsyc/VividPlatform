# schema v6：连线拓扑与视觉线条分域

v6 把「游戏拓扑」和「视觉线条」彻底分开：

- **`MapEdge`** 是一条可通行的连接，参与游戏拓扑；
- **`MapLine`** 只是画出来的线条，永远不参与游戏拓扑；
- 两者各自拥有自己的 **Junction**（路线锚点），互不引用；
- **`MapNode`** 是两边唯一共享的锚点。

v5 的 `MapEdgeBranch`、`junctions[].branches` 以及线条的 `props.branch*` 拓扑字段全部删除。
编辑器**不支持 v5**：`schemaVersion` 不是 6 的文件一律拒绝导入，本地旧存档 key 不覆盖、不删除。

## 1. 结构

```ts
export const SCHEMA_VERSION = 6 as const

/** 连线端点：只能引用节点或连线自己的 Junction。 */
export type MapEdgeEndpoint =
  | { kind: 'node'; nodeId: string }
  | { kind: 'edge-junction'; edgeId: string; junctionId: string }

/** 线条端点：自由坐标、视觉锚定的节点，或线条域 Junction。 */
export type MapLineEndpoint =
  | { kind: 'free'; point: Point }
  | { kind: 'node'; nodeId: string }
  | { kind: 'line-junction'; lineId: string; junctionId: string }

export interface MapEdgeJunction {
  id: string
  pointIdx: number     // 指向 route.points 的下标
  t?: number           // 仅贝塞尔：曲线参数 0–1
}

export interface MapLineJunction {
  id: string
  pointIdx: number
  t?: number
}

export interface MapEdge extends PathStyle, PathText {
  id: string
  from: MapEdgeEndpoint
  to: MapEdgeEndpoint
  route: RouteShape
  junctions?: MapEdgeJunction[]
  directed?: boolean
  role?: string
  props?: Record<string, PropValue>
}

export interface MapLine extends PathStyle, PathText {
  id: string
  from: MapLineEndpoint
  to: MapLineEndpoint
  route: RouteShape
  junctions?: MapLineJunction[]
  role?: string
  props?: Record<string, PropValue>
}
```

`PathStyle` 与 `PathText` 是两类路径共用的视觉字段（颜色、粗细、线型、不透明度、端点装饰、箭头、名称、分段文字），
所以从 Junction 拉出的分支连线同样能带文字，不会因为「分支变成 MapEdge」而丢样式。

## 2. 分域规则

| | MapEdge 域 | MapLine 域 |
|---|---|---|
| 端点 | `node` / `edge-junction` | `free` / `node` / `line-junction` |
| Junction 归属 | 某条 MapEdge | 某条 MapLine |
| 参与游戏拓扑 | 是 | **否** |
| 引用对方 Junction | 禁止 | 禁止 |

- 一个 `MapEdge` 的端点只能引用**它自己所在域**的连接点；跨域引用属于导入错误。
- 两域的锚点能力一致：折线 / 正交用 `pointIdx`，贝塞尔用 `t`；贝塞尔线条同样可以在曲线上建立连接点。
- `MapLine` 引用 `MapNode` 只是**视觉锚定**：节点移动时线条端点跟随，但不产生任何连接。
- 线条分支（从线条连接点画出的线）仍然是 `MapLine`；连接分支（从连线连接点画出的连接）是新的 `MapEdge`。

## 3. 拓扑派生

`buildTopology(map)` 只读取 `MapNode` 与 `MapEdge`：

- 顶点：每个节点，以及每条连线路线上的 Junction；
- 边：每条 `MapEdge` 按其自身 Junction 拆成的连续路段；
- 共享 Junction 在图中是同一个顶点，`edgeIds` 列出引用它的所有连线（含 owner）；
- `MapLine`、`line-junction` 一律不出现在图里。

普通拓扑环（A→B→A）是合法的；**几何定位依赖**不允许成环：Junction 坐标依赖 owner 路线，路线又依赖端点，
端点若再引用 Junction 就可能递归。编辑器对此做独立依赖环检测，命中即拒绝导入/拒绝该次编辑。

## 4. 方向

方向由 `directed` + `from`/`to` 顺序表达：

- `directed: false`（缺省）：无向连接，A→B 与 B→A 是同一条连接的重复；
- `directed: true`：有向连接，`from` 指向 `to`；
- 起点/终点装饰（箭头等）只是视觉属性，不参与连接身份判定。

反转连线时，路线、端点装饰与 Junction 锚点一起反转：`pointIdx → n-1-i`，贝塞尔 `t → 1-t`。

## 5. 删除与路线编辑

- 删除一条引用 Junction 的连线，不会删除仍被其他连线共享的 Junction。
- 删除 Junction 的 owner、删掉锚点所在的路线点、或整体重置/切换路线类型时：
  引用该 Junction 的连接会级联删除（同一事务，可整体撤销）。
- 删掉线条域 Junction 时，引用它的线条端点退回当时的自由坐标，线条本身保留。
- 删除 owner 线条时同理：引用其连接点的线条端点退回删除前坐标，不会被连带删除。
- 删除节点时：直接连接该节点的连线删除；线条的视觉锚定退回节点坐标。
- 没有外部引用的 Junction 仍保留在 owner 路线上，直到显式删除或 owner 消失。

## 6. JSON 示例

主连线在 `J1` 处分叉到节点 `C`：

```json
{
  "schemaVersion": 6,
  "title": "示例",
  "createdAt": "2026-01-01T00:00:00.000Z",
  "updatedAt": "2026-01-01T00:00:00.000Z",
  "nodes": [
    { "id": "a", "label": "1", "x": 0, "y": 0 },
    { "id": "b", "label": "2", "x": 300, "y": 0 },
    { "id": "c", "label": "3", "x": 150, "y": 120 }
  ],
  "edges": [
    {
      "id": "ab",
      "from": { "kind": "node", "nodeId": "a" },
      "to": { "kind": "node", "nodeId": "b" },
      "route": { "type": "polyline", "points": [{ "x": 150, "y": 0 }] },
      "junctions": [{ "id": "j1", "pointIdx": 0 }]
    },
    {
      "id": "j1-c",
      "from": { "kind": "edge-junction", "edgeId": "ab", "junctionId": "j1" },
      "to": { "kind": "node", "nodeId": "c" },
      "route": { "type": "straight", "points": [] }
    }
  ],
  "lines": [
    {
      "id": "deco",
      "from": { "kind": "free", "point": { "x": 0, "y": 60 } },
      "to": { "kind": "node", "nodeId": "c" },
      "route": { "type": "straight", "points": [] }
    }
  ],
  "measurements": []
}
```

`deco` 是对节点 `c` 的视觉锚定，不产生任何拓扑连接；`j1-c` 才是真正的连接。

## 7. Profile

Profile 版本为 3，`topology` 只是快照：导入时始终从 `map` 重新派生并与之比对，
不一致即判定文件被改动并拒绝导入。
