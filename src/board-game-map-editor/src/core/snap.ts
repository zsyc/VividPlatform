import type {
  BoardMap,
  MapEdge,
  MapLine,
  MapNode,
  Point,
  RouteShape,
} from '../types/map'
import {
  bezierPoint,
  distance,
  nodeBoundaryPoint,
  nodeExtent,
  nodeHeight,
  nodeShape,
  nodeSides,
  nodeWidth,
  orthogonalPath,
  polygonVertices,
  rotateVector,
  routeEndDirection,
  routeStartDirection,
} from './geometry'

/**
 * 吸附类型，数组顺序即优先级：
 * 顶点 > 中心 > 端点 > 拐点 > 几何轮廓 > 连线/线条路径。
 * 点状目标（顶点/中心/端点/拐点）优先于连续目标（轮廓/路径），避免沿路径滑动。
 */
export const SNAP_PRIORITY = [
  'vertex',
  'center',
  'endpoint',
  'corner',
  'outline',
  'edge',
] as const
export type SnapKind = (typeof SNAP_PRIORITY)[number]

export interface SnapCandidate {
  kind: SnapKind
  /** 吸附后的地图坐标。 */
  point: Point
  /** 指针到吸附点的距离（地图坐标）。 */
  distance: number
  /** 命中的对象 ID（节点 / 连线 / 线条），用于提示与高亮。 */
  targetId: string
  /** 命中对象的类型，决定提示文案（例如「连线」还是「线条」）。 */
  target: 'node' | 'edge' | 'line'
}

export interface SnapOptions {
  /** 吸附半径（地图坐标）；调用方按 `像素 / 缩放` 换算。 */
  radius: number
  excludeNodeIds?: ReadonlySet<string>
  excludePathIds?: ReadonlySet<string>
  /**
   * 指针落在节点内部时是否无条件吸附到中心（默认 true）。
   * 放置测量点用 true（点节点 = 取中心）；拖动端点用 false，
   * 否则一进节点范围就被吸住，反而无法在节点内部自由取点。
   */
  insideCenter?: boolean
}

/** 点到线段最近点（线段两端点包含在内）。 */
export function closestPointOnSegment(point: Point, a: Point, b: Point): Point {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared < 1e-9) return { x: a.x, y: a.y }
  const t = Math.max(
    0,
    Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared),
  )
  return { x: a.x + dx * t, y: a.y + dy * t }
}

/** 点在节点形状内（用于「点节点 = 取中心」）。 */
export function pointInNode(node: MapNode, point: Point): boolean {
  const local = rotateVector(
    { x: point.x - node.x, y: point.y - node.y },
    -(node.rotation ?? 0),
  )
  const halfWidth = nodeWidth(node) / 2
  const halfHeight = nodeHeight(node) / 2
  const shape = nodeShape(node)
  const epsilon = 1e-6

  if (shape === 'circle') {
    // 渲染时圆的半径取宽度的一半，高度不参与。
    return local.x * local.x + local.y * local.y <= (halfWidth + epsilon) ** 2
  }
  if (shape === 'ellipse') {
    const nx = local.x / Math.max(halfWidth, epsilon)
    const ny = local.y / Math.max(halfHeight, epsilon)
    return nx * nx + ny * ny <= 1 + epsilon
  }
  if (shape === 'rect') {
    return (
      Math.abs(local.x) <= halfWidth + epsilon &&
      Math.abs(local.y) <= halfHeight + epsilon
    )
  }
  const sides = shape === 'triangle' ? 3 : nodeSides(node)
  return pointInPolygon(local, polygonVertices(nodeWidth(node), nodeHeight(node), sides))
}

function pointInPolygon(point: Point, vertices: Point[]): boolean {
  let inside = false
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i, i += 1) {
    const a = vertices[i]
    const b = vertices[j]
    const intersects =
      a.y > point.y !== b.y > point.y &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y || 1e-9) + a.x
    if (intersects) inside = !inside
  }
  return inside
}

/** 节点可吸附的顶点（本地坐标顶点旋转 + 平移后的世界坐标）。 */
export function nodeVertices(node: MapNode): Point[] {
  const shape = nodeShape(node)
  let local: Point[]
  if (shape === 'rect') {
    const halfWidth = nodeWidth(node) / 2
    const halfHeight = nodeHeight(node) / 2
    local = [
      { x: -halfWidth, y: -halfHeight },
      { x: halfWidth, y: -halfHeight },
      { x: halfWidth, y: halfHeight },
      { x: -halfWidth, y: halfHeight },
    ]
  } else if (shape === 'triangle') {
    local = polygonVertices(nodeWidth(node), nodeHeight(node), 3)
  } else if (shape === 'polygon') {
    local = polygonVertices(nodeWidth(node), nodeHeight(node), nodeSides(node))
  } else {
    // 圆 / 椭圆没有顶点，靠「轮廓」层吸附。
    return []
  }
  const rotation = node.rotation ?? 0
  return local.map((vertex) => {
    const rotated = rotateVector(vertex, rotation)
    return { x: node.x + rotated.x, y: node.y + rotated.y }
  })
}

function pushPoint(points: Point[], point: Point): void {
  const last = points[points.length - 1]
  if (last && Math.abs(last.x - point.x) < 1e-9 && Math.abs(last.y - point.y) < 1e-9) {
    return
  }
  points.push(point)
}

function quadraticPoint(start: Point, control: Point, end: Point, t: number): Point {
  const u = 1 - t
  return {
    x: u * u * start.x + 2 * u * t * control.x + t * t * end.x,
    y: u * u * start.y + 2 * u * t * control.y + t * t * end.y,
  }
}

/** 把一条路线采样成折线点列（贝塞尔按固定步数采样，足够做吸附）。 */
function routePolyline(
  start: Point,
  controls: Point[],
  end: Point,
  route: RouteShape,
): Point[] {
  if (route.type === 'orthogonal') {
    return orthogonalPath(start, controls, end)
  }
  if (route.type === 'bezier') {
    if (controls.length >= 2) {
      const points: Point[] = []
      const steps = 32
      for (let index = 0; index <= steps; index += 1) {
        points.push(bezierPoint(start, controls[0], controls[1], end, index / steps))
      }
      return points
    }
    if (controls.length === 1) {
      const points: Point[] = []
      const steps = 24
      for (let index = 0; index <= steps; index += 1) {
        points.push(quadraticPoint(start, controls[0], end, index / steps))
      }
      return points
    }
    return [start, end]
  }
  if (route.type === 'polyline' && controls.length > 0) {
    return [start, ...controls, end]
  }
  return [start, end]
}

/** 最近点是否落在「这条路线画出来的地方」。 */
function nearestOnPolyline(point: Point, points: Point[]): Point | null {
  if (points.length < 2) return null
  let best: Point | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  for (let index = 1; index < points.length; index += 1) {
    const candidate = closestPointOnSegment(point, points[index - 1], points[index])
    const currentDistance = distance(point, candidate)
    if (currentDistance < bestDistance) {
      bestDistance = currentDistance
      best = candidate
    }
  }
  return best
}

/**
 * 路线上的「拐点」：折线的每个控制点都是真正的转角；
 * 正交的 waypoint 也会被路径穿过。贝塞尔的控制柄在曲线外，不能当拐点。
 */
export function routeCorners(route: RouteShape): Point[] {
  if (route.type === 'polyline' || route.type === 'orthogonal') {
    return route.points
  }
  return []
}

/** 连线被裁剪后的两个端点（与画布渲染保持一致）。 */
function edgeEndpoints(
  edge: MapEdge,
  from: MapNode,
  to: MapNode,
): { start: Point; end: Point } | null {
  if (edge.from === edge.to) return null
  const startDirection = routeStartDirection(
    from,
    edge.route.points,
    to,
    edge.route.type,
  )
  const endDirection = routeEndDirection(from, edge.route.points, to, edge.route.type)
  return {
    start: nodeBoundaryPoint(from, startDirection),
    end: nodeBoundaryPoint(to, { x: -endDirection.x, y: -endDirection.y }),
  }
}

function withinBounds(point: Point, points: Point[], radius: number): boolean {
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const item of points) {
    if (item.x < minX) minX = item.x
    if (item.y < minY) minY = item.y
    if (item.x > maxX) maxX = item.x
    if (item.y > maxY) maxY = item.y
  }
  return (
    point.x >= minX - radius &&
    point.x <= maxX + radius &&
    point.y >= minY - radius &&
    point.y <= maxY + radius
  )
}

/**
 * 求最佳吸附点：按 SNAP_PRIORITY 分档，档内取最近。
 * 指针落在节点内部时「中心」无条件入选（保留「点节点 = 取中心」的习惯）。
 */
export function snapPoint(
  map: BoardMap,
  point: Point,
  options: SnapOptions,
): SnapCandidate | null {
  const radius = Math.max(0, options.radius)
  const best = new Map<SnapKind, SnapCandidate>()

  const consider = (
    kind: SnapKind,
    target: 'node' | 'edge' | 'line',
    candidate: Point,
    targetId: string,
    force = false,
  ): void => {
    const currentDistance = distance(point, candidate)
    if (!force && currentDistance > radius) return
    const previous = best.get(kind)
    if (previous && previous.distance <= currentDistance) return
    best.set(kind, {
      kind,
      point: candidate,
      distance: currentDistance,
      targetId,
      target,
    })
  }

  for (const node of map.nodes) {
    if (options.excludeNodeIds?.has(node.id)) continue
    const extent = nodeExtent(node)
    if (
      point.x < node.x - extent.x - radius ||
      point.x > node.x + extent.x + radius ||
      point.y < node.y - extent.y - radius ||
      point.y > node.y + extent.y + radius
    ) {
      continue
    }

    for (const vertex of nodeVertices(node)) {
      consider('vertex', 'node', vertex, node.id)
    }
    const forceCenter =
      options.insideCenter !== false && pointInNode(node, point)
    consider('center', 'node', { x: node.x, y: node.y }, node.id, forceCenter)
    const direction = { x: point.x - node.x, y: point.y - node.y }
    consider('outline', 'node', nodeBoundaryPoint(node, direction), node.id)
  }

  const nodeById = new Map(map.nodes.map((node) => [node.id, node]))
  for (const edge of map.edges) {
    if (options.excludePathIds?.has(edge.id)) continue
    const from = nodeById.get(edge.from)
    const to = nodeById.get(edge.to)
    if (!from || !to) continue
    const endpoints = edgeEndpoints(edge, from, to)
    if (!endpoints) continue
    for (const corner of routeCorners(edge.route)) {
      consider('corner', 'edge', corner, edge.id)
    }
    const polyline = routePolyline(
      endpoints.start,
      edge.route.points,
      endpoints.end,
      edge.route,
    )
    if (!withinBounds(point, polyline, radius)) continue
    const nearest = nearestOnPolyline(point, polyline)
    if (nearest) consider('edge', 'edge', nearest, edge.id)
  }

  for (const line of map.lines as MapLine[]) {
    if (options.excludePathIds?.has(line.id)) continue
    // 线条端点是自由坐标，单独作为点状目标（与顶点同级体验）。
    consider('endpoint', 'line', line.from, line.id)
    consider('endpoint', 'line', line.to, line.id)
    // 多段线的每个转角点同样是点状目标。
    for (const corner of routeCorners(line.route)) {
      consider('corner', 'line', corner, line.id)
    }
    const polyline = routePolyline(line.from, line.route.points, line.to, line.route)
    if (!withinBounds(point, polyline, radius)) continue
    const nearest = nearestOnPolyline(point, polyline)
    if (nearest) consider('edge', 'line', nearest, line.id)
  }

  for (const kind of SNAP_PRIORITY) {
    const candidate = best.get(kind)
    if (candidate) return candidate
  }
  return null
}

/** 吸附类型的界面文案。 */
export const SNAP_LABELS: Record<SnapKind, string> = {
  vertex: '顶点',
  center: '中心',
  endpoint: '端点',
  corner: '拐点',
  outline: '轮廓',
  edge: '连线',
}

/** 结合命中对象类型给出更准确的提示（连线 / 线条）。 */
export function snapLabel(candidate: SnapCandidate): string {
  if (candidate.kind === 'edge') {
    return candidate.target === 'line' ? '线条' : '连线'
  }
  return SNAP_LABELS[candidate.kind]
}

/** 调试/测试用：把点列去重（保持首尾）。 */
export function dedupePoints(points: Point[]): Point[] {
  const result: Point[] = []
  for (const point of points) pushPoint(result, point)
  return result
}
