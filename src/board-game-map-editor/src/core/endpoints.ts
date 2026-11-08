import type {
  BoardMap,
  MapEdge,
  MapEdgeEndpoint,
  MapLineEndpoint,
  MapNode,
  Point,
} from '../types/map'
import type { TopologyVertexRef } from '../types/topology'

/**
 * 端点引用工具。
 *
 * 两个域严格隔离：
 * - MapEdge 端点只允许 MapNode / Edge Junction；
 * - MapLine 端点只允许自由坐标 / MapNode（视觉锚定） / Line Junction。
 * 类型层面已用不同的判别联合隔开，这里提供统一的构造、判定与规范化键。
 */

export function nodeEndpoint(nodeId: string): MapEdgeEndpoint {
  return { kind: 'node', nodeId }
}

export function edgeJunctionEndpoint(
  edgeId: string,
  junctionId: string,
): MapEdgeEndpoint {
  return { kind: 'edge-junction', edgeId, junctionId }
}

export function freeEndpoint(point: Point): MapLineEndpoint {
  return { kind: 'free', point: { x: point.x, y: point.y } }
}

export function visualNodeEndpoint(nodeId: string): MapLineEndpoint {
  return { kind: 'node', nodeId }
}

export function lineJunctionEndpoint(
  lineId: string,
  junctionId: string,
): MapLineEndpoint {
  return { kind: 'line-junction', lineId, junctionId }
}

export function isNodeEndpoint(
  endpoint: MapEdgeEndpoint | MapLineEndpoint,
): endpoint is { kind: 'node'; nodeId: string } {
  return endpoint.kind === 'node'
}

export function isEdgeJunctionEndpoint(
  endpoint: MapEdgeEndpoint,
): endpoint is { kind: 'edge-junction'; edgeId: string; junctionId: string } {
  return endpoint.kind === 'edge-junction'
}

export function isFreeEndpoint(
  endpoint: MapLineEndpoint,
): endpoint is { kind: 'free'; point: Point } {
  return endpoint.kind === 'free'
}

export function isLineJunctionEndpoint(
  endpoint: MapLineEndpoint,
): endpoint is { kind: 'line-junction'; lineId: string; junctionId: string } {
  return endpoint.kind === 'line-junction'
}

/** 端点规范键：用于连接身份比较与图顶点 id。 */
export function endpointKey(
  endpoint: MapEdgeEndpoint | MapLineEndpoint,
): string {
  switch (endpoint.kind) {
    case 'node':
      return `node\u0000${endpoint.nodeId}`
    case 'edge-junction':
      return edgeJunctionKeyOf(endpoint.edgeId, endpoint.junctionId)
    case 'line-junction':
      return lineJunctionKeyOf(endpoint.lineId, endpoint.junctionId)
    case 'free':
      return `free\u0000${endpoint.point.x}\u0000${endpoint.point.y}`
  }
}

/** 连线域 Junction 的规范键（与端点键同一格式）。 */
export function edgeJunctionKeyOf(edgeId: string, junctionId: string): string {
  return `edge-junction\u0000${edgeId}\u0000${junctionId}`
}

/** 线条域 Junction 的规范键（与端点键同一格式）。 */
export function lineJunctionKeyOf(lineId: string, junctionId: string): string {
  return `line-junction\u0000${lineId}\u0000${junctionId}`
}

/** 图顶点引用（拓扑只接受 Node / Edge Junction）。 */
export function vertexRefFor(endpoint: MapEdgeEndpoint): TopologyVertexRef {
  return endpoint.kind === 'node'
    ? { kind: 'node', nodeId: endpoint.nodeId }
    : {
        kind: 'edge-junction',
        edgeId: endpoint.edgeId,
        junctionId: endpoint.junctionId,
      }
}

export function vertexKey(ref: TopologyVertexRef): string {
  return ref.kind === 'node'
    ? `node\u0000${ref.nodeId}`
    : `edge-junction\u0000${ref.edgeId}\u0000${ref.junctionId}`
}

/** 端点是否引用某个节点（用于删除级联、按节点检索连线）。 */
export function endpointTargetsNode(
  endpoint: MapEdgeEndpoint | MapLineEndpoint,
  nodeId: string,
): boolean {
  return endpoint.kind === 'node' && endpoint.nodeId === nodeId
}

/** 端点是否引用某条连线的 Junction。 */
export function endpointTargetsEdgeJunction(
  endpoint: MapEdgeEndpoint,
  edgeId: string,
  junctionId?: string,
): boolean {
  return (
    endpoint.kind === 'edge-junction' &&
    endpoint.edgeId === edgeId &&
    (junctionId === undefined || endpoint.junctionId === junctionId)
  )
}

export function nodeById(map: BoardMap, nodeId: string): MapNode | undefined {
  return map.nodes.find((node) => node.id === nodeId)
}

export function edgeById(map: BoardMap, edgeId: string): MapEdge | undefined {
  return map.edges.find((edge) => edge.id === edgeId)
}

/** 端点解析结果：失败时带原因，调用方必须上报而不是静默跳过。 */
export type EndpointResolution =
  | { ok: true; point: Point }
  | { ok: false; error: string }

export function unresolved(reason: string): EndpointResolution {
  return { ok: false, error: reason }
}

export function resolved(point: Point): EndpointResolution {
  return { ok: true, point }
}
