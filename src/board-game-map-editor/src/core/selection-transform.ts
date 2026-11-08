import type { BoardMap, MapEdge, MapLine, MapNode, Point, Selection } from '../types/map'
import {
  adapterFor,
  geometryRefForNode,
  type GeometryRef,
} from './geometry-adapters'
import type { GeometryBounds } from './geometry-primitives'

export interface SelectionSourceIndex {
  nodes: Map<string, MapNode>
  edges: Map<string, MapEdge>
  lines: Map<string, MapLine>
}

/** 组变换开始时建一次索引，避免每帧为整张地图创建 Map。 */
export function indexSelectionSource(source: BoardMap): SelectionSourceIndex {
  return {
    nodes: new Map(source.nodes.map((node) => [node.id, node])),
    edges: new Map(source.edges.map((edge) => [edge.id, edge])),
    lines: new Map(source.lines.map((line) => [line.id, line])),
  }
}

/**
 * 选择变换的几何引用：只包含可被整体缩放 / 旋转的对象。
 * 连线端点由节点拥有，因此连线只提供路线控制点。
 */
export function selectedGeometryRefs(
  map: BoardMap,
  selection: Selection,
): GeometryRef[] {
  const nodeIds = new Set(selection.nodes)
  const edgeIds = new Set(selection.edges)
  const lineIds = new Set(selection.lines)
  const refs: GeometryRef[] = []

  for (const node of map.nodes) {
    if (nodeIds.has(node.id)) refs.push(geometryRefForNode(node))
  }
  for (const edge of map.edges) {
    if (!edgeIds.has(edge.id)) continue
    refs.push({ kind: 'edge-route', edge, map })
  }
  for (const line of map.lines) {
    if (lineIds.has(line.id)) refs.push({ kind: 'line-route', line, map })
  }
  return refs
}

/**
 * 组变换的几何范围：显式选中的对象 + 两端节点都在选择内的内部连线。
 * 只选中一端节点的连线不纳入，避免把端点留在原地、只转控制点。
 * Junction 端点不属于节点，因此不构成“内部连线”。
 */
export function transformableGeometryRefs(
  map: BoardMap,
  selection: Selection,
): GeometryRef[] {
  const refs = selectedGeometryRefs(map, selection)
  const selectedNodes = new Set(selection.nodes)
  const includedEdges = new Set(selection.edges)
  for (const edge of map.edges) {
    if (includedEdges.has(edge.id)) continue
    if (edge.from.kind !== 'node') continue
    if (edge.to.kind !== 'node') continue
    if (!selectedNodes.has(edge.from.nodeId) || !selectedNodes.has(edge.to.nodeId)) {
      continue
    }
    refs.push({ kind: 'edge-route', edge, map })
    includedEdges.add(edge.id)
  }
  return refs
}

/** 组平移同样需要包含两端节点都选中的内部连线。 */
export function transformableEdgeIds(
  map: BoardMap,
  selection: Selection,
): Set<string> {
  const ids = new Set(selection.edges)
  const selectedNodes = new Set(selection.nodes)
  for (const edge of map.edges) {
    if (edge.from.kind !== 'node' || edge.to.kind !== 'node') continue
    if (
      selectedNodes.has(edge.from.nodeId) &&
      selectedNodes.has(edge.to.nodeId)
    ) {
      ids.add(edge.id)
    }
  }
  return ids
}

/** 选择集在几何层的最小包围盒；用于组缩放 / 组旋转的锚点与手柄位置。 */
export function selectionBounds(
  map: BoardMap,
  selection: Selection,
): GeometryBounds | null {
  const refs = selectedGeometryRefs(map, selection)
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  let found = false
  for (const ref of refs) {
    const bounds = adapterFor(ref).bounds(ref)
    if (!bounds) continue
    found = true
    if (bounds.minX < minX) minX = bounds.minX
    if (bounds.minY < minY) minY = bounds.minY
    if (bounds.maxX > maxX) maxX = bounds.maxX
    if (bounds.maxY > maxY) maxY = bounds.maxY
  }
  return found ? { minX, minY, maxX, maxY } : null
}

function clonePoints(points: Point[] | undefined): Point[] | undefined {
  return points?.map((point) => ({ x: point.x, y: point.y }))
}

function cloneTextStyle(
  style: { fontSize?: number; offset?: Point } | undefined,
) {
  if (!style) return undefined
  return {
    ...style,
    offset: style.offset ? { x: style.offset.x, y: style.offset.y } : undefined,
  }
}

function cloneNodeTextStyles(
  styles:
    | {
        label?: { fontSize?: number; offset?: Point }
        name?: { fontSize?: number; offset?: Point }
        region?: { fontSize?: number; offset?: Point }
      }
    | undefined,
) {
  if (!styles) return undefined
  return {
    label: cloneTextStyle(styles.label),
    name: cloneTextStyle(styles.name),
    region: cloneTextStyle(styles.region),
  }
}

/**
 * 把选中对象恢复成组变换开始前的快照。
 * 每帧从同一基准重新计算，避免旋转 / 缩放误差累积。
 */
export function restoreSelectionGeometry(
  source: BoardMap,
  target: BoardMap,
  selection: Selection,
  index?: SelectionSourceIndex,
): void {
  const nodeIds = new Set(selection.nodes)
  const edgeIds = transformableEdgeIds(source, selection)
  const lineIds = new Set(selection.lines)
  const sourceNodes = index?.nodes ?? new Map(source.nodes.map((node) => [node.id, node]))
  const sourceEdges = index?.edges ?? new Map(source.edges.map((edge) => [edge.id, edge]))
  const sourceLines = index?.lines ?? new Map(source.lines.map((line) => [line.id, line]))

  for (const node of target.nodes) {
    if (!nodeIds.has(node.id)) continue
    const base = sourceNodes.get(node.id)
    if (!base) continue
    node.x = base.x
    node.y = base.y
    node.rotation = base.rotation
    node.width = base.width
    node.height = base.height
    node.points = clonePoints(base.points)
    node.textStyles = cloneNodeTextStyles(base.textStyles)
  }
  for (const edge of target.edges) {
    if (!edgeIds.has(edge.id)) continue
    const base = sourceEdges.get(edge.id)
    if (!base) continue
    edge.route.points = clonePoints(base.route.points) ?? []
  }
  for (const line of target.lines) {
    if (!lineIds.has(line.id)) continue
    const base = sourceLines.get(line.id)
    if (!base) continue
    line.from = cloneLineEndpoint(base.from)
    line.to = cloneLineEndpoint(base.to)
    line.route.points = clonePoints(base.route.points) ?? []
    line.textStyle = cloneTextStyle(base.textStyle)
    line.labels = base.labels?.map((label) => ({
      ...label,
      offset: label.offset ? { x: label.offset.x, y: label.offset.y } : undefined,
    }))
  }
}

/** 端点引用是不可变值：恢复快照时按值复制，避免共享同一个对象。 */
function cloneLineEndpoint(endpoint: MapLine['from']): MapLine['from'] {
  if (endpoint.kind === 'free') {
    return { kind: 'free', point: { x: endpoint.point.x, y: endpoint.point.y } }
  }
  return { ...endpoint }
}

export function scaleSelection(
  map: BoardMap,
  selection: Selection,
  factor: number,
  anchor: Point,
  refs?: GeometryRef[],
): void {
  for (const ref of refs ?? transformableGeometryRefs(map, selection)) {
    adapterFor(ref).scale?.(ref, factor, anchor)
  }
}

export function rotateSelection(
  map: BoardMap,
  selection: Selection,
  deltaDegrees: number,
  anchor: Point,
  refs?: GeometryRef[],
): void {
  for (const ref of refs ?? transformableGeometryRefs(map, selection)) {
    adapterFor(ref).rotate?.(ref, deltaDegrees, anchor)
  }
}
