import type { Point } from './map'

export interface TopologyJunction {
  id: string
  point: Point
  source: {
    target: 'line' | 'edge'
    id: string
    index: number
  }
  branchIds: string[]
}

export interface TopologyConnection {
  branchId: string
  junctionId: string
  target:
    | { type: 'node'; id: string }
    | { type: 'line-end'; id: string; end: 'from' | 'to' }
    | { type: 'unbound' }
}

export type TopologyNodeType = 'node' | 'junction' | 'line-end' | 'unbound'

export interface TopologyNode {
  id: string
  type: TopologyNodeType
  x: number
  y: number
  label?: string
}

export type TopologyEdgeKind = 'line' | 'edge' | 'branch'

export interface TopologyEdge {
  id: string
  from: string
  to: string
  kind: TopologyEdgeKind
}

export type TopologyIssueCode =
  | 'branch-missing-source'
  | 'branch-source-missing'
  | 'branch-target-missing'

export interface TopologyIssue {
  code: TopologyIssueCode
  lineId: string
  message: string
}

export interface TopologyGraph {
  junctions: TopologyJunction[]
  connections: TopologyConnection[]
  nodes: TopologyNode[]
  edges: TopologyEdge[]
  issues: TopologyIssue[]
}

/** Persisted snapshot; issues are recomputed at validation time. */
export interface TopologySnapshot {
  junctions: TopologyJunction[]
  connections: TopologyConnection[]
  nodes: TopologyNode[]
  edges: TopologyEdge[]
}
