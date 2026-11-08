import type { BoardMap, MapEdge, MapEdgeEndpoint, MapLine, MapLineEndpoint, Point } from '../types/map'
import { edgeJunctionEndpoint, lineJunctionEndpoint } from './endpoints'
import {
  edgeJunctionPoint,
  edgeRenderEndpoints,
  nearestBezierT,
  nearestLineBezierT,
  resolveLineJunctionPoint,
  resolveLinePoints,
} from './geometry-adapters'
import { routeSamplePoints } from './geometry'

/**
 * 锚点物化：把画布上的一个落点变成某条路线上的稳定 Junction。
 *
 * 两域规则一致：折线 / 正交插入路线点，贝塞尔取曲线参数 t；
 * 附近已有 Junction 时直接复用，不产生重复锚点。
 */

export interface EdgeAnchorHit {
  edge: MapEdge
  point: Point
  segment: number
}

export interface LineAnchorHit {
  line: MapLine
  point: Point
  segment: number
}

/** 点到线段的投影。 */
export function projectOnSegment(point: Point, a: Point, b: Point): Point {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSq = dx * dx + dy * dy
  if (lengthSq < 1e-9) return { x: a.x, y: a.y }
  const t = Math.min(
    1,
    Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq),
  )
  return { x: a.x + dx * t, y: a.y + dy * t }
}

/** 贝塞尔按曲线采样，不能拿控制多边形当路径。 */
function bezierVertices(start: Point, end: Point, controls: Point[]): Point[] {
  return routeSamplePoints(start, controls, end, { type: 'bezier', points: controls })
}

function nearestOnVertices(
  vertices: Point[],
  point: Point,
): { point: Point; segment: number; distance: number } | null {
  let best: { point: Point; segment: number; distance: number } | null = null
  for (let index = 0; index < vertices.length - 1; index += 1) {
    const projected = projectOnSegment(point, vertices[index], vertices[index + 1])
    const distance = Math.hypot(point.x - projected.x, point.y - projected.y)
    if (!best || distance < best.distance) {
      best = { point: projected, segment: index, distance }
    }
  }
  return best
}

/** 离 point 最近的连线（含投影点与所属线段下标）。 */
export function findEdgeAnchor(
  map: BoardMap,
  point: Point,
  threshold: number,
): EdgeAnchorHit | null {
  let best: (EdgeAnchorHit & { distance: number }) | null = null
  for (const edge of map.edges) {
    const frame = edgeRenderEndpoints(map, edge)
    if (!frame) continue
    const vertices =
      edge.route.type === 'bezier'
        ? bezierVertices(frame.start, frame.end, edge.route.points)
        : [frame.start, ...edge.route.points, frame.end]
    const hit = nearestOnVertices(vertices, point)
    if (!hit || hit.distance > threshold) continue
    if (best && best.distance <= hit.distance) continue
    best = { edge, point: hit.point, segment: hit.segment, distance: hit.distance }
  }
  return best ? { edge: best.edge, point: best.point, segment: best.segment } : null
}

/** 离 point 最近的线条（含投影点与所属线段下标）。 */
export function findLineAnchor(
  map: BoardMap,
  point: Point,
  threshold: number,
): LineAnchorHit | null {
  let best: (LineAnchorHit & { distance: number }) | null = null
  for (const line of map.lines) {
    const points = resolveLinePoints(map, line)
    if (!points) continue
    const vertices =
      line.route.type === 'bezier'
        ? bezierVertices(points.from, points.to, line.route.points)
        : [points.from, ...line.route.points, points.to]
    const hit = nearestOnVertices(vertices, point)
    if (!hit || hit.distance > threshold) continue
    if (best && best.distance <= hit.distance) continue
    best = { line, point: hit.point, segment: hit.segment, distance: hit.distance }
  }
  return best ? { line: best.line, point: best.point, segment: best.segment } : null
}

function reuseEdgeJunction(
  map: BoardMap,
  edge: MapEdge,
  point: Point,
  threshold: number,
): MapEdgeEndpoint | null {
  for (const junction of edge.junctions ?? []) {
    const existing = edgeJunctionPoint(map, edge, junction)
    if (existing && Math.hypot(existing.x - point.x, existing.y - point.y) <= threshold) {
      return edgeJunctionEndpoint(edge.id, junction.id)
    }
  }
  return null
}

function reuseLineJunction(
  map: BoardMap,
  line: MapLine,
  point: Point,
  threshold: number,
): MapLineEndpoint | null {
  for (const junction of line.junctions ?? []) {
    const existing = resolveLineJunctionPoint(map, line, junction)
    if (existing && Math.hypot(existing.x - point.x, existing.y - point.y) <= threshold) {
      return lineJunctionEndpoint(line.id, junction.id)
    }
  }
  return null
}

/** 把落点物化成连线上的 Junction（已有则复用），返回端点引用。 */
export function materializeEdgeJunction(
  map: BoardMap,
  point: Point,
  threshold: number,
): MapEdgeEndpoint | null {
  const hit = findEdgeAnchor(map, point, threshold)
  if (!hit) return null
  const { edge } = hit
  const reused = reuseEdgeJunction(map, edge, hit.point, threshold)
  if (reused) return reused

  if (edge.route.type === 'bezier') {
    const t = nearestBezierT(map, edge, hit.point)
    if (t === null) return null
    const junction: { id: string; pointIdx: number; t: number } = {
      id: newId('junction'),
      pointIdx: 0,
      t,
    }
    edge.junctions = [...(edge.junctions ?? []), junction]
    return edgeJunctionEndpoint(edge.id, junction.id)
  }

  const insertIndex = Math.min(hit.segment, edge.route.points.length)
  edge.route.points.splice(insertIndex, 0, { x: point.x, y: point.y })
  for (const junction of edge.junctions ?? []) {
    if (junction.pointIdx >= insertIndex) junction.pointIdx += 1
  }
  const junction: { id: string; pointIdx: number; t?: number } = {
    id: newId('junction'),
    pointIdx: insertIndex,
  }
  edge.junctions = [...(edge.junctions ?? []), junction].sort(
    (a, b) => a.pointIdx - b.pointIdx || (a.t ?? 0) - (b.t ?? 0),
  )
  return edgeJunctionEndpoint(edge.id, junction.id)
}

/** 把落点物化成线条上的 Junction（已有则复用），返回端点引用。 */
export function materializeLineJunction(
  map: BoardMap,
  point: Point,
  threshold: number,
): MapLineEndpoint | null {
  const hit = findLineAnchor(map, point, threshold)
  if (!hit) return null
  const { line } = hit
  const reused = reuseLineJunction(map, line, hit.point, threshold)
  if (reused) return reused

  if (line.route.type === 'bezier') {
    const t = nearestLineBezierT(map, line, hit.point)
    if (t === null) return null
    const junction: { id: string; pointIdx: number; t: number } = {
      id: newId('junction'),
      pointIdx: 0,
      t,
    }
    line.junctions = [...(line.junctions ?? []), junction]
    return lineJunctionEndpoint(line.id, junction.id)
  }

  const insertIndex = Math.min(hit.segment, line.route.points.length)
  line.route.points.splice(insertIndex, 0, { x: point.x, y: point.y })
  for (const junction of line.junctions ?? []) {
    if (junction.pointIdx >= insertIndex) junction.pointIdx += 1
  }
  const junction: { id: string; pointIdx: number; t?: number } = {
    id: newId('junction'),
    pointIdx: insertIndex,
  }
  line.junctions = [...(line.junctions ?? []), junction].sort(
    (a, b) => a.pointIdx - b.pointIdx || (a.t ?? 0) - (b.t ?? 0),
  )
  return lineJunctionEndpoint(line.id, junction.id)
}

/** 与 document.makeId 同格式；这里避免把 App 的 ID 生成引入核心层。 */
function newId(prefix: 'junction'): string {
  const uuid =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  return `${prefix}-${uuid}`
}
