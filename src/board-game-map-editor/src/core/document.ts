import {
  SCHEMA_VERSION,
  type BoardMap,
  type MapEdge,
  type MapEdgeEndpoint,
  type MapLine,
  type MapMeasurement,
  type MapNode,
  type Point,
  type Selection,
} from '../types/map'
import { endpointKey } from './endpoints'
import { lineJunctionKeyOf } from './endpoints'
import { resolveLineJunctionPoint } from './geometry-adapters'
import { reverseBezierControls } from './geometry'

export function nowIso(): string {
  return new Date().toISOString()
}

/** 生成稳定且不会与显示编号耦合的 ID。 */
export function makeId(
  prefix: 'node' | 'edge' | 'line' | 'measurement' | 'junction',
): string {
  const uuid =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  return `${prefix}-${uuid}`
}

export function createEmptyMap(title = '未命名地图'): BoardMap {
  const timestamp = nowIso()
  return {
    schemaVersion: SCHEMA_VERSION,
    title,
    createdAt: timestamp,
    updatedAt: timestamp,
    nodes: [],
    edges: [],
    lines: [],
    measurements: [],
  }
}

export function cloneMap(map: BoardMap): BoardMap {
  // 不能用 structuredClone 直接克隆 Vue 的响应式 Proxy（浏览器会抛 DataCloneError）。
  // 地图本来就是纯可序列化数据，JSON 往返既安全又能顺带去掉不存在字段。
  return JSON.parse(JSON.stringify(map)) as BoardMap
}

/** 只比较可编辑内容，不把 updatedAt 的变化当成一次编辑。 */
export function mapContentKey(map: BoardMap): string {
  return JSON.stringify({
    title: map.title,
    nodes: map.nodes,
    edges: map.edges,
    lines: map.lines,
    measurements: map.measurements,
  })
}

export function findNode(map: BoardMap, id: string | null): MapNode | undefined {
  if (!id) return undefined
  return map.nodes.find((node) => node.id === id)
}

export function findEdge(map: BoardMap, id: string | null): MapEdge | undefined {
  if (!id) return undefined
  return map.edges.find((edge) => edge.id === id)
}

export function findLine(map: BoardMap, id: string | null): MapLine | undefined {
  if (!id) return undefined
  return map.lines.find((line) => line.id === id)
}

export function findMeasurement(
  map: BoardMap,
  id: string | null,
): MapMeasurement | undefined {
  if (!id) return undefined
  return map.measurements.find((measurement) => measurement.id === id)
}

/** 端点引用的节点 ID；Junction 端点返回 null。 */
export function endpointNodeId(
  endpoint: MapEdgeEndpoint | MapLine['from'],
): string | null {
  return endpoint.kind === 'node' ? endpoint.nodeId : null
}

/** 连线是否直接连接到某个节点（Junction 端点不算）。 */
export function edgeTouchesNode(edge: MapEdge, nodeId: string): boolean {
  return (
    (edge.from.kind === 'node' && edge.from.nodeId === nodeId) ||
    (edge.to.kind === 'node' && edge.to.nodeId === nodeId)
  )
}

/** 连线端点是否引用某条连线的 Junction。 */
export function edgeTouchesEdgeJunction(
  edge: MapEdge,
  edgeId: string,
  junctionId?: string,
): boolean {
  return [edge.from, edge.to].some(
    (endpoint) =>
      endpoint.kind === 'edge-junction' &&
      endpoint.edgeId === edgeId &&
      (junctionId === undefined || endpoint.junctionId === junctionId),
  )
}

export function edgeIdsForNode(map: BoardMap, nodeId: string): string[] {
  return map.edges
    .filter((edge) => edgeTouchesNode(edge, nodeId))
    .map((edge) => edge.id)
}

/** 连线是否自环（两端指向同一个节点）。 */
export function isSelfLoopEdge(edge: MapEdge): boolean {
  return (
    edge.from.kind === 'node' &&
    edge.to.kind === 'node' &&
    edge.from.nodeId === edge.to.nodeId
  )
}

/**
 * 把引用了已删除 Junction 的线条端点退回自由坐标。
 * positions 的键必须是 `lineJunctionKeyOf(lineId, junctionId)`；
 * 坐标由调用方在删除前解析好，避免「先删后解析」导致释放失败。
 */
export function releaseLineEndpoints(
  lines: MapLine[],
  positions: Map<string, Point>,
): number {
  if (positions.size === 0) return 0
  let released = 0
  for (const line of lines) {
    const from = endpointKey(line.from)
    const to = endpointKey(line.to)
    if (positions.has(from)) {
      line.from = { kind: 'free', point: { ...positions.get(from)! } }
      released += 1
    }
    if (positions.has(to)) {
      line.to = { kind: 'free', point: { ...positions.get(to)! } }
      released += 1
    }
  }
  return released
}

/**
 * 删除选择集里的所有对象，返回新地图（不修改入参）。
 *
 * - 被删节点上的连线一并删除；
 * - 引用已删除连线 Junction 的连线一并删除（级联到稳定）；
 * - 线条对节点的视觉锚定退回该节点坐标，线条本身保留；
 * - 引用已删除线条 Junction 的线条端点退回删除前的坐标，线条本身保留。
 */
export function withoutSelection(map: BoardMap, selection: Selection): BoardMap {
  const nodeIds = new Set(selection.nodes)
  const edgeIds = new Set(selection.edges)
  const lineIds = new Set(selection.lines)
  const measurementIds = new Set(selection.measurements)

  const nodes = map.nodes.filter((node) => !nodeIds.has(node.id))

  // 先解析被删线条上所有 Junction 的坐标，供依赖端点释放。
  const released = new Map<string, Point>()
  for (const line of map.lines) {
    if (!lineIds.has(line.id)) continue
    for (const junction of line.junctions ?? []) {
      const point = resolveLineJunctionPoint(map, line, junction)
      if (point) {
        released.set(lineJunctionKeyOf(line.id, junction.id), point)
      }
    }
  }

  let edges = map.edges.filter((edge) => !edgeIds.has(edge.id))
  let lines = map.lines.filter((line) => !lineIds.has(line.id))

  // 级联：删掉引用已消失 Edge Junction 的连线，直到稳定。
  for (;;) {
    const aliveEdgeIds = new Set(edges.map((edge) => edge.id))
    const nextEdges = edges.filter((edge) => {
      if (edge.from.kind === 'node' && nodeIds.has(edge.from.nodeId)) return false
      if (edge.to.kind === 'node' && nodeIds.has(edge.to.nodeId)) return false
      for (const endpoint of [edge.from, edge.to]) {
        if (
          endpoint.kind === 'edge-junction' &&
          !aliveEdgeIds.has(endpoint.edgeId)
        ) {
          return false
        }
      }
      return true
    })
    const stable = nextEdges.length === edges.length
    edges = nextEdges
    if (stable) break
  }

  const nodeById = new Map(map.nodes.map((node) => [node.id, node]))
  const releasedLines = lines.map((line) => {
    const from = releaseLineEndpoint(line.from, nodeIds, nodeById)
    const to = releaseLineEndpoint(line.to, nodeIds, nodeById)
    if (from === line.from && to === line.to) return line
    return { ...line, from, to }
  })
  releaseLineEndpoints(releasedLines, released)

  return {
    ...map,
    nodes,
    edges,
    lines: releasedLines,
    measurements: map.measurements.filter(
      (measurement) => !measurementIds.has(measurement.id),
    ),
  }
}

/** 节点被删时，把视觉锚定的线条端点退回该节点坐标。 */
function releaseLineEndpoint(
  endpoint: MapLine['from'],
  deletedNodeIds: Set<string>,
  nodeById: Map<string, MapNode>,
): MapLine['from'] {
  if (endpoint.kind !== 'node' || !deletedNodeIds.has(endpoint.nodeId)) {
    return endpoint
  }
  const node = nodeById.get(endpoint.nodeId)
  if (!node) return endpoint
  return { kind: 'free', point: { x: node.x, y: node.y } }
}

/** 无向连接使用无序键，避免 A→B 与 B→A 被当成两条不同连接。 */
export function connectionKey(a: string, b: string): string {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`
}

/**
 * 连接的去重身份：有向边按 from→to 定向（A→B 与 B→A 不同），
 * 无向边用无序键（双向去重）。端点身份使用带类型的规范键。
 */
export function connectionIdentity(edge: MapEdge): string {
  const from = endpointKey(edge.from)
  const to = endpointKey(edge.to)
  if (edge.directed) return `d:${from}\u0000${to}`
  return `u:${connectionKey(from, to)}`
}

/**
 * 判断两个端点之间是否已有连接。
 * directed=false（无向查询）：只要存在任意连接（有向或无向）就算有；
 * directed=true（有向查询）：仅当存在一条 directed 且 from=a、to=b 的连接。
 */
export function hasConnection(
  map: BoardMap,
  a: MapEdgeEndpoint,
  b: MapEdgeEndpoint,
  directed = false,
): boolean {
  const keyA = endpointKey(a)
  const keyB = endpointKey(b)
  return map.edges.some((edge) => {
    const from = endpointKey(edge.from)
    const to = endpointKey(edge.to)
    if (directed) {
      return edge.directed === true && from === keyA && to === keyB
    }
    return (
      (from === keyA && to === keyB) || (from === keyB && to === keyA)
    )
  })
}

/** 找两个端点之间现有的无向边（忽略方向）。 */
export function findUndirectedEdge(
  map: BoardMap,
  a: MapEdgeEndpoint,
  b: MapEdgeEndpoint,
): MapEdge | undefined {
  const keyA = endpointKey(a)
  const keyB = endpointKey(b)
  return map.edges.find((edge) => {
    if (edge.directed === true) return false
    const from = endpointKey(edge.from)
    const to = endpointKey(edge.to)
    return (from === keyA && to === keyB) || (from === keyB && to === keyA)
  })
}

/** 反转路线方向：折线倒序、贝塞尔交换两个控制柄。 */
export function reverseRouteShape(route: MapEdge['route']): MapEdge['route'] {
  const next: MapEdge['route'] = {
    type: route.type,
    points: (route.type === 'bezier'
      ? reverseBezierControls(route.points)
      : [...route.points].reverse()
    ).map((point) => ({ ...point })),
  }
  if (route.cornerRadius !== undefined) next.cornerRadius = route.cornerRadius
  return next
}

/**
 * 反转连接方向：端点交换、路线倒序，并同步重映射路线锚点。
 * 折线 / 正交：pointIdx 反过来；贝塞尔：t 取 1-t。
 */
export function reverseEdge(edge: MapEdge): MapEdge {
  const next: MapEdge = {
    ...edge,
    from: edge.to,
    to: edge.from,
    route: reverseRouteShape(edge.route),
  }
  if (edge.junctions && edge.junctions.length > 0) {
    const last = edge.route.points.length - 1
    next.junctions = edge.junctions.map((junction) => ({
      ...junction,
      pointIdx: edge.route.type === 'bezier' ? junction.pointIdx : last - junction.pointIdx,
      ...(junction.t !== undefined ? { t: 1 - junction.t } : {}),
    }))
  }
  return next
}

/** 把一条连接摆成 from→to；需要时交换端点并反转路线。 */
export function orientEdge(
  edge: MapEdge,
  from: MapEdgeEndpoint,
  to: MapEdgeEndpoint,
): MapEdge {
  if (endpointKey(edge.from) === endpointKey(from) && endpointKey(edge.to) === endpointKey(to)) {
    return edge
  }
  return { ...reverseEdge(edge), from, to }
}

/** 取最小的未占用正整数，作为新节点的默认显示编号。 */
export function nextNodeLabel(nodes: MapNode[]): string {
  const used = new Set<number>()
  for (const node of nodes) {
    const value = node.label.trim()
    if (/^\d+$/.test(value)) {
      const parsed = Number.parseInt(value, 10)
      if (Number.isSafeInteger(parsed) && parsed > 0) used.add(parsed)
    }
  }
  let candidate = 1
  while (used.has(candidate)) candidate += 1
  return String(candidate)
}

export function roundCoord(value: number): number {
  return Math.round(value * 10) / 10
}

export function displayName(node: MapNode): string {
  const label = node.label.trim()
  const name = node.name?.trim()
  if (label && name) return `${label}（${name}）`
  return label || name || '未命名节点'
}

export function nodeLabel(node: MapNode | undefined): string {
  if (!node) return '未知节点'
  return node.label.trim() || node.name?.trim() || '未命名'
}
