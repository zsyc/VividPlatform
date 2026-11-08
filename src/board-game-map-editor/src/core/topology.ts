import type { BoardMap, MapEdge } from '../types/map'
import type {
  TopologyEdge,
  TopologyGraph,
  TopologyIssue,
  TopologyJunction,
  TopologyNode,
} from '../types/topology'
import { vertexKey, vertexRefFor } from './endpoints'
import {
  edgeJunctionPoint,
  resolveEdgeRawEndpoints,
} from './geometry-adapters'

export type {
  TopologyGraph,
  TopologyIssue,
  TopologyIssueCode,
  TopologyJunction,
  TopologyNode,
  TopologySnapshot,
  TopologyVertexRef,
} from '../types/topology'

/**
 * 游戏拓扑图：只由 MapNode 与 MapEdge 派生。
 *
 * - 顶点：MapNode，以及 MapEdge 路线上的 Junction；
 * - 边：每条 MapEdge 按其 Junction 拆成的连续路段。
 *
 * MapLine 与 Line Junction 完全不参与这里，它们只是视觉几何。
 * 图由 `map` 派生，`map` 仍是唯一真源。
 */
export function buildTopology(map: BoardMap): TopologyGraph {
  const issues: TopologyIssue[] = []
  const nodes = new Map<string, TopologyNode>()

  for (const node of map.nodes) {
    const ref = { kind: 'node' as const, nodeId: node.id }
    const id = vertexKey(ref)
    nodes.set(id, {
      id,
      type: 'node',
      ref,
      x: node.x,
      y: node.y,
      label: node.name || node.label || node.id,
    })
  }

  // 端点能否解析决定了这条连线是否进入图。
  const resolvable = new Set<string>()
  for (const edge of map.edges) {
    const raw = resolveEdgeRawEndpoints(map, edge)
    if (!raw) {
      issues.push({
        code: 'edge-junction-unresolved',
        edgeId: edge.id,
        message: `连线「${edge.id}」的端点无法解析（引用缺失或存在循环依赖）。`,
      })
      continue
    }
    resolvable.add(edge.id)
  }

  /** 每条连线被其它连线引用的次数与引用者（含 owner 自身）。 */
  const junctionRefs = new Map<string, Set<string>>()
  for (const edge of map.edges) {
    for (const junction of edge.junctions ?? []) {
      const id = vertexKey({
        kind: 'edge-junction',
        edgeId: edge.id,
        junctionId: junction.id,
      })
      const set = junctionRefs.get(id)
      if (set) set.add(edge.id)
      else junctionRefs.set(id, new Set([edge.id]))
    }
    for (const endpoint of [edge.from, edge.to]) {
      if (endpoint.kind !== 'edge-junction') continue
      const id = vertexKey({
        kind: 'edge-junction',
        edgeId: endpoint.edgeId,
        junctionId: endpoint.junctionId,
      })
      const set = junctionRefs.get(id)
      if (set) set.add(edge.id)
      else junctionRefs.set(id, new Set([edge.id]))
    }
  }

  const junctions: TopologyJunction[] = []
  for (const edge of map.edges) {
    if (!resolvable.has(edge.id)) continue
    for (const junction of edge.junctions ?? []) {
      const point = edgeJunctionPoint(map, edge, junction)
      if (!point) {
        issues.push({
          code: 'edge-junction-unresolved',
          edgeId: edge.id,
          message: `连线「${edge.id}」的连接点「${junction.id}」坐标无法解析。`,
        })
        continue
      }
      const ref = {
        kind: 'edge-junction' as const,
        edgeId: edge.id,
        junctionId: junction.id,
      }
      const id = vertexKey(ref)
      junctions.push({
        id,
        edgeId: edge.id,
        junctionId: junction.id,
        point,
        edgeIds: [...(junctionRefs.get(id) ?? [])].sort(),
      })
      if (!nodes.has(id)) {
        nodes.set(id, {
          id,
          type: 'junction',
          ref,
          x: point.x,
          y: point.y,
          label: '连接点',
        })
      }
    }
  }

  const edges: TopologyEdge[] = []
  for (const edge of map.edges) {
    if (!resolvable.has(edge.id)) continue
    const fromId = vertexKey(vertexRefFor(edge.from))
    const toId = vertexKey(vertexRefFor(edge.to))
    if (!nodes.has(fromId) || !nodes.has(toId)) {
      const missing = !nodes.has(fromId) ? edge.from : edge.to
      const label =
        missing.kind === 'node'
          ? `节点「${missing.nodeId}」`
          : `连接点「${missing.edgeId}/${missing.junctionId}」`
      issues.push({
        code:
          missing.kind === 'node' ? 'edge-endpoint-missing' : 'edge-junction-missing',
        edgeId: edge.id,
        message: `连线「${edge.id}」引用了不存在的${label}。`,
      })
      continue
    }

    const owned = (edge.junctions ?? [])
      .filter((junction) =>
        nodes.has(
          vertexKey({
            kind: 'edge-junction',
            edgeId: edge.id,
            junctionId: junction.id,
          }),
        ),
      )
      .slice()
      .sort((a, b) => anchorOrder(edge, a) - anchorOrder(edge, b))

    const chain = [
      fromId,
      ...owned.map((junction) =>
        vertexKey({
          kind: 'edge-junction',
          edgeId: edge.id,
          junctionId: junction.id,
        }),
      ),
      toId,
    ]
    for (let index = 0; index < chain.length - 1; index += 1) {
      edges.push({
        id: `${edge.id}#${index}`,
        edgeId: edge.id,
        from: chain[index],
        to: chain[index + 1],
        kind: 'edge',
        directed: edge.directed === true,
      })
    }
  }

  return { junctions, nodes: [...nodes.values()], edges, issues }
}

/** 路线锚点在路线上的先后顺序：贝塞尔按 t，其余按路线点下标。 */
function anchorOrder(
  edge: MapEdge,
  junction: { pointIdx: number; t?: number },
): number {
  if (edge.route.type === 'bezier') return junction.t ?? 0
  return junction.pointIdx
}
