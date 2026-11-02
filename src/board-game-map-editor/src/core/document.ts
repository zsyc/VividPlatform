import {
  SCHEMA_VERSION,
  type BoardMap,
  type MapEdge,
  type MapLine,
  type MapMeasurement,
  type MapNode,
  type Selection,
} from '../types/map'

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

export function edgeIdsForNode(map: BoardMap, nodeId: string): string[] {
  return map.edges
    .filter((edge) => edge.from === nodeId || edge.to === nodeId)
    .map((edge) => edge.id)
}

/**
 * 删除选择集里的所有对象，返回新地图（不修改入参）。
 * 节点被删时连带删除挂在它身上的连接；线条、测量按 ID 删除。
 */
export function withoutSelection(map: BoardMap, selection: Selection): BoardMap {
  const nodeIds = new Set(selection.nodes)
  const edgeIds = new Set(selection.edges)
  const lineIds = new Set(selection.lines)
  const measurementIds = new Set(selection.measurements)
  return {
    ...map,
    nodes: map.nodes.filter((node) => !nodeIds.has(node.id)),
    edges: map.edges.filter(
      (edge) =>
        !edgeIds.has(edge.id) &&
        !nodeIds.has(edge.from) &&
        !nodeIds.has(edge.to),
    ),
    lines: map.lines.filter((line) => !lineIds.has(line.id)),
    measurements: map.measurements.filter(
      (measurement) => !measurementIds.has(measurement.id),
    ),
  }
}

/** 无向连接使用无序键，避免 A→B 与 B→A 被当成两条不同连接。 */
export function connectionKey(a: string, b: string): string {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`
}

/**
 * 连接的去重身份：有向边按 from→to 定向（A→B 与 B→A 不同），
 * 无向边用无序键（双向去重）。
 */
export function connectionIdentity(edge: MapEdge): string {
  if (edge.directed) return `d:${edge.from}\u0000${edge.to}`
  return `u:${connectionKey(edge.from, edge.to)}`
}

/**
 * 判断两个节点之间是否已有连接。
 * directed=false（无向查询）：只要存在任意连接（有向或无向）就算有；
 * directed=true（有向查询）：仅当存在一条 directed 且 from=a、to=b 的连接。
 */
export function hasConnection(
  map: BoardMap,
  a: string,
  b: string,
  directed = false,
): boolean {
  return map.edges.some((edge) => {
    if (directed) {
      return edge.directed === true && edge.from === a && edge.to === b
    }
    return (
      (edge.from === a && edge.to === b) || (edge.from === b && edge.to === a)
    )
  })
}

/** 找两个节点之间现有的无向边（忽略方向）。 */
export function findUndirectedEdge(
  map: BoardMap,
  a: string,
  b: string,
): MapEdge | undefined {
  return map.edges.find(
    (edge) =>
      edge.directed !== true &&
      ((edge.from === a && edge.to === b) ||
        (edge.from === b && edge.to === a)),
  )
}

/** 反转路线方向：折线倒序、贝塞尔交换两个控制柄。 */
export function reverseRouteShape(route: MapEdge['route']): MapEdge['route'] {
  const next: MapEdge['route'] = {
    type: route.type,
    points: [...route.points].reverse().map((point) => ({ ...point })),
  }
  if (route.cornerRadius !== undefined) next.cornerRadius = route.cornerRadius
  return next
}

/** 把一条连接摆成 from→to；需要时交换端点并反转路线。 */
export function orientEdge(edge: MapEdge, from: string, to: string): MapEdge {
  if (edge.from === from && edge.to === to) return edge
  return {
    ...edge,
    from,
    to,
    route: reverseRouteShape(edge.route),
  }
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
