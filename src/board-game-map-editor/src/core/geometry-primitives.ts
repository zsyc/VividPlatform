import type { MapNode, Point, RouteShape } from '../types/map'
import {
  distance,
  nodeHeight,
  nodeShape,
  nodeSides,
  nodeWidth,
  pointInPolygon,
  polygonVertices,
  rotateVector,
} from './geometry'

/** 吸附类型，数组顺序即优先级。 */
export const SNAP_PRIORITY = [
  'vertex',
  'center',
  'endpoint',
  'junction',
  'corner',
  'outline',
  'edge',
] as const
export type SnapKind = (typeof SNAP_PRIORITY)[number]

export interface GeometryBounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export function pointsBounds(points: Point[]): GeometryBounds | null {
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const point of points) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      continue
    }
    if (point.x < minX) minX = point.x
    if (point.y < minY) minY = point.y
    if (point.x > maxX) maxX = point.x
    if (point.y > maxY) maxY = point.y
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null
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

export function nearestOnPolyline(point: Point, points: Point[]): Point | null {
  if (points.length < 2) return null
  let best: Point | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  for (let index = 1; index < points.length; index += 1) {
    const candidate = closestPointOnSegment(
      point,
      points[index - 1],
      points[index],
    )
    const currentDistance = distance(point, candidate)
    if (currentDistance < bestDistance) {
      bestDistance = currentDistance
      best = candidate
    }
  }
  return best
}

/** 闭合多边形边界上的最近点；顶点少于 3 时返回 null。 */
export function nearestOnPolygonBoundary(
  point: Point,
  points: Point[],
): Point | null {
  if (points.length < 3) return null
  let best: Point | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  for (let index = 0; index < points.length; index += 1) {
    const candidate = closestPointOnSegment(
      point,
      points[index],
      points[(index + 1) % points.length],
    )
    const currentDistance = distance(point, candidate)
    if (currentDistance < bestDistance) {
      bestDistance = currentDistance
      best = candidate
    }
  }
  return best
}

/** 点在节点形状内（用于「点节点 = 取中心」）。area 走 point-in-polygon。 */
export function pointInNode(node: MapNode, point: Point): boolean {
  if (node.primitive === 'area') {
    return pointInPolygon(node.points ?? [], point)
  }
  const local = rotateVector(
    { x: point.x - node.x, y: point.y - node.y },
    -(node.rotation ?? 0),
  )
  const halfWidth = nodeWidth(node) / 2
  const halfHeight = nodeHeight(node) / 2
  const shape = nodeShape(node)
  const epsilon = 1e-6

  if (shape === 'circle') {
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
  return pointInPolygon(
    polygonVertices(nodeWidth(node), nodeHeight(node), sides),
    local,
  )
}

/** 节点几何顶点；圆 / 椭圆不参与常规对象吸附的顶点类别。 */
export function nodeVertices(node: MapNode): Point[] {
  if (node.primitive === 'area') {
    return (node.points ?? [])
      .filter(
        (point) =>
          point && Number.isFinite(point.x) && Number.isFinite(point.y),
      )
      .map((point) => ({ x: point.x, y: point.y }))
  }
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
    return []
  }
  const rotation = node.rotation ?? 0
  return local.map((vertex) => {
    const rotated = rotateVector(vertex, rotation)
    return { x: node.x + rotated.x, y: node.y + rotated.y }
  })
}

/** 专供对齐辅助使用：节点中心加几何顶点，圆/椭圆四极点视为顶点。 */
export function nodeAlignmentPoints(node: MapNode): Point[] {
  if (node.primitive === 'area') return [{ x: node.x, y: node.y }, ...nodeVertices(node)]
  const shape = nodeShape(node)
  if (shape !== 'circle' && shape !== 'ellipse') {
    return [{ x: node.x, y: node.y }, ...nodeVertices(node)]
  }
  const halfWidth = nodeWidth(node) / 2
  const halfHeight = nodeHeight(node) / 2
  const rotation = node.rotation ?? 0
  const poles = [
    { x: 0, y: -halfHeight },
    { x: halfWidth, y: 0 },
    { x: 0, y: halfHeight },
    { x: -halfWidth, y: 0 },
  ].map((point) => {
    const rotated = rotateVector(point, rotation)
    return { x: node.x + rotated.x, y: node.y + rotated.y }
  })
  return [{ x: node.x, y: node.y }, ...poles]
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
