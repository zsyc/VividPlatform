# schema v5：连线 Junction 与分支

> **已被 schema v6 取代。** v6 删除了 `MapEdgeBranch` 与 `junctions[].branches`，分支改为独立的 `MapEdge`；
> 当前格式见 [schema-v6.md](./schema-v6.md)。本文件只保留为历史参考，编辑器不再读写 v5。

v5 只改变 **`MapEdge` 如何记录分支**，不改变节点、自由线条和测量的基本结构。

## 1. 结构

```ts
interface MapEdge {
  id: string
  from: string          // 起点节点 ID
  to: string            // 终点节点 ID
  route: RouteShape     // 路线几何，points 仍是中间点
  directed?: boolean
  junctions?: MapEdgeJunction[]
}

interface MapEdgeJunction {
  id: string            // 稳定身份；拖动 / 插点不改变
  pointIdx: number      // 折线/正交指向 route.points；贝塞尔仅用于兼容排序
  t?: number            // 贝塞尔分支参数 0–1；存在时连接点位于曲线上
  branches: MapEdgeBranch[]
}

interface MapEdgeBranch {
  lineId: string        // 指向保存分支几何的 MapLine
  target:
    | { type: 'node'; id: string }
    | { type: 'junction'; id: string; edgeId: string }
  direction: 'both' | 'forward' | 'reverse'
}
```

- Junction 归属于 `MapEdge`，不是 `MapNode`。
- `pointIdx` 只是当前位置，编辑时必须同步维护；稳定身份是 `junction.id`。
- 折线 / 正交路线：`junctions` 的 `pointIdx` 必须指向有效的中间点。
- 贝塞尔路线：不能把控制点当曲线点，分支用 `t`（0–1）记录曲线位置；`pointIdx` 取 0 即可。
- 分支几何仍由普通 `MapLine` 保存，线条本身不重复存拓扑关系。

## 2. 示例

主连线 `A → B`，在 `J` 处分支到 `C`：

```json
{
  "id": "ab",
  "from": "a",
  "to": "b",
  "directed": true,
  "route": {
    "type": "polyline",
    "points": [{ "x": 200, "y": 0 }]
  },
  "junctions": [
    {
      "id": "j1",
      "pointIdx": 0,
      "branches": [
        {
          "lineId": "branch-c",
          "target": { "type": "node", "id": "c" },
          "direction": "both"
        }
      ]
    }
  ]
}
```

分支线条：

```json
{
  "id": "branch-c",
  "from": { "x": 200, "y": 0 },
  "to": { "x": 200, "y": 200 },
  "route": { "type": "straight", "points": [] }
}
```

逻辑拓扑：

```text
A → J → B
    ↕
    C
```

## 3. 方向

- 主连线有向：拆出的主线段保持 `A → J → B` 的方向。
- 主连线无向：拆出的主线段无向。
- 分支的 `direction` 独立设置，新建时固定为 `both`，不继承主连线方向。

## 4. 完整性规则

- 分支必须绑定有效目标（`MapNode` 或已存在的 Junction），未绑定的绘制只是草稿，不写入文档。
- 删除目标节点、目标 Junction、所属连线或 Junction 所在路线点时，级联删除分支线条与记录。
- 插入路线点时，`pointIdx >= 插入位置` 的 Junction 自动后移。
- 路线类型转换或重置会移除该连线的全部 Junction 及其分支。
- 同一个分支线条只能被一条分支记录引用。

## 5. 版本

- 地图 `schemaVersion` 为 `5`；v1–v4 一律拒绝。
- Profile `profileVersion` 为 `2`，拓扑快照包含线段的 `directed` 和 Junction 目标；不兼容旧 Profile。
- 本地自动保存 key 为 `bgme.map.v5`。

## 6. 独立的 MapLine 分支

`MapLine` 自身的分支不进入本文件定义的 `MapEdge.junctions`，仍按原有 `props` 记录：
`branchFrom / branchTarget / branchIndex`（源）与 `branchToType / branchToId`（目标）。
目标可以是 `MapNode`、另一条线条的端点，或另一条线条的中间角点（`branchToIndex`）。
拓扑推导时，目标角点会成为目标线条上的连接点，线条在该处分段；角点移动、插入、删除时同步、平移或解绑。

