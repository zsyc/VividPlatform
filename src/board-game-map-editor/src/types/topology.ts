import type { Point } from './map'

/**
 * 图顶点引用。拓扑图只包含两类顶点：
 * - node：可停留的游戏位置；
 * - edge-junction：某条连线路线上的 Junction。
 * MapLine 及其 Line Junction 不进入拓扑。
 */
export type TopologyVertexRef =
  | { kind: 'node'; nodeId: string }
  | { kind: 'edge-junction'; edgeId: string; junctionId: string }

/** 已解析的连线 Junction（路线锚点）。 */
export interface TopologyJunction {
  /** 全局唯一键：`${edgeId}\u0000${junctionId}` */
  id: string
  edgeId: string
  junctionId: string
  point: Point
  /** 引用该锚点的连线 id（包含 owner 自身的路段）。 */
  edgeIds: string[]
}

export type TopologyNodeType = 'node' | 'junction'

export interface TopologyNode {
  /** 图顶点 id，与 TopologyVertexRef 的规范化键一致。 */
  id: string
  type: TopologyNodeType
  ref: TopologyVertexRef
  x: number
  y: number
  label?: string
}

/** 拓扑图边永远是 MapEdge 的一段（主线按 Junction 拆段）。 */
export type TopologyEdgeKind = 'edge'

export interface TopologyEdge {
  /** 图边 id：`${edgeId}#${segmentIndex}` */
  id: string
  /** 来源 MapEdge。 */
  edgeId: string
  from: string
  to: string
  kind: TopologyEdgeKind
  /** 有向边；由 MapEdge.directed 与端点顺序决定。 */
  directed: boolean
}

export type TopologyIssueCode =
  | 'edge-endpoint-missing'
  | 'edge-junction-missing'
  | 'edge-junction-unresolved'

export interface TopologyIssue {
  code: TopologyIssueCode
  edgeId: string
  message: string
}

export interface TopologyGraph {
  junctions: TopologyJunction[]
  nodes: TopologyNode[]
  edges: TopologyEdge[]
  issues: TopologyIssue[]
}

/** Persisted snapshot; issues are recomputed at validation time. */
export interface TopologySnapshot {
  junctions: TopologyJunction[]
  nodes: TopologyNode[]
  edges: TopologyEdge[]
}
