import type {
  MapNode,
  MeasurementType,
  NodeShape,
  Point,
  RouteShape,
  RouteType,
  Viewport,
} from '../types/map'

export const MIN_ZOOM = 0.15
export const MAX_ZOOM = 4

/** 节点默认外接矩形尺寸（地图坐标）。 */
export const DEFAULT_NODE_WIDTH = 50
export const DEFAULT_NODE_HEIGHT = 50
/** 拉伸手柄允许的最小边长（地图坐标）。 */
export const MIN_NODE_SIZE = 12
export const MIN_POLYGON_SIDES = 3
export const MAX_POLYGON_SIDES = 12

/** 线路默认视觉参数（地图坐标）。 */
export const DEFAULT_LINE_WIDTH = 3
export const DEFAULT_ARROW_SIZE = 14
export const DEFAULT_CORNER_RADIUS = 0
export const MAX_CORNER_RADIUS = 64

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function worldToScreen(point: Point, viewport: Viewport): Point {
  return {
    x: point.x * viewport.k + viewport.x,
    y: point.y * viewport.k + viewport.y,
  }
}

export function screenToWorld(point: Point, viewport: Viewport): Point {
  return {
    x: (point.x - viewport.x) / viewport.k,
    y: (point.y - viewport.y) / viewport.k,
  }
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

/** 点到直线 AB（无限延伸）的垂直距离，用于线条粗细手柄。 */
export function distanceToLine(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const length = Math.hypot(dx, dy)
  if (length < 0.0001) return distance(point, a)
  return Math.abs(dx * (point.y - a.y) - dy * (point.x - a.x)) / length
}

/** 点到直线 AB 的带符号垂直距离（正负表示在直线两侧），用于避免拉伸反向。 */
export function signedDistanceToLine(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const length = Math.hypot(dx, dy)
  if (length < 0.0001) return 0
  return (dx * (point.y - a.y) - dy * (point.x - a.x)) / length
}

/** 线段方向角（度，-180..180），用于线条端点装饰。 */
export function lineAngleDeg(a: Point, b: Point): number {
  return (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI
}

/**
 * 角度测量的内角平分线方向（从顶点指向内角一侧的单位向量）。
 * points = [a, vertex, c]；退化时退回第一条边的反方向。
 */
export function angleBisectorDirection(points: Point[]): Point {
  if (points.length < 3) return { x: 0, y: 1 }
  const [a, b, c] = points
  const v1 = normalizeLocal(a, b)
  const v2 = normalizeLocal(c, b)
  const bx = v1.x + v2.x
  const by = v1.y + v2.y
  const length = Math.hypot(bx, by)
  if (length > 0.0001) return { x: bx / length, y: by / length }
  return { x: -v1.x, y: -v1.y }
}

/**
 * 测量标签的默认位置（世界坐标）：
 * length = 线段中点沿中垂线偏移 16；angle = 顶点沿内角平分线方向偏移 22。
 * 实际渲染位置 = 默认位置 + labelOffset。
 */
export function measurementDefaultLabel(
  type: MeasurementType,
  points: Point[],
): Point {
  if (type === 'length' && points.length >= 2) {
    const a = points[0]
    const b = points[1]
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const dx = b.x - a.x
    const dy = b.y - a.y
    const length = Math.hypot(dx, dy)
    const nx = length > 0.0001 ? -dy / length : 0
    const ny = length > 0.0001 ? dx / length : 1
    return { x: mid.x + nx * 16, y: mid.y + ny * 16 }
  }
  if (type === 'angle' && points.length >= 3) {
    const vertex = points[1]
    const direction = angleBisectorDirection(points)
    return {
      x: vertex.x + direction.x * 22,
      y: vertex.y + direction.y * 22,
    }
  }
  return { x: 0, y: 0 }
}

function normalizeLocal(point: Point, origin: Point): Point {
  const dx = point.x - origin.x
  const dy = point.y - origin.y
  const length = Math.hypot(dx, dy)
  if (length < 0.0001) return { x: 0, y: 1 }
  return { x: dx / length, y: dy / length }
}

/** 绕 center 旋转一点（度）。 */
export function rotatePoint(
  point: Point,
  center: Point,
  angleDeg: number,
): Point {
  const rad = (angleDeg * Math.PI) / 180
  const dx = point.x - center.x
  const dy = point.y - center.y
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  return {
    x: center.x + dx * cos - dy * sin,
    y: center.y + dx * sin + dy * cos,
  }
}

/** 单位向量；零向量退回 (0,1)。 */
export function unitVector(vector: Point): Point {
  const length = Math.hypot(vector.x, vector.y)
  if (length < 0.0001) return { x: 0, y: 1 }
  return { x: vector.x / length, y: vector.y / length }
}

/** 反向单位向量。 */
export function oppositeVector(vector: Point): Point {
  const unit = unitVector(vector)
  return { x: -unit.x, y: -unit.y }
}

/** 绕原点旋转向量（度）。 */
export function rotateVector(vector: Point, angleDeg: number): Point {
  const rad = (angleDeg * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  return {
    x: vector.x * cos - vector.y * sin,
    y: vector.x * sin + vector.y * cos,
  }
}

/** 线段与水平方向的夹角（度，-180..180），用于测量。 */
export function segmentAngleDeg(a: Point, b: Point): number {
  return (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI
}

/** 以 b 为顶点，向量 b→a 与 b→c 的内角（度，0..180），用于测量三点夹角。 */
export function interiorAngleDeg(a: Point, b: Point, c: Point): number {
  const v1 = { x: a.x - b.x, y: a.y - b.y }
  const v2 = { x: c.x - b.x, y: c.y - b.y }
  const length = Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y)
  if (length === 0) return 0
  const cos = clamp((v1.x * v2.x + v1.y * v2.y) / length, -1, 1)
  return (Math.acos(cos) * 180) / Math.PI
}

/** 去掉重复点和共线点，保持路径简洁。 */
export function simplifyPath(points: Point[]): Point[] {
  const result: Point[] = []
  for (const point of points) {
    const last = result[result.length - 1]
    if (last && distance(last, point) < 0.001) continue
    if (result.length >= 2) {
      const a = result[result.length - 2]
      const b = result[result.length - 1]
      const cross =
        (b.x - a.x) * (point.y - b.y) - (b.y - a.y) * (point.x - b.x)
      if (Math.abs(cross) < 0.001) {
        result[result.length - 1] = point
        continue
      }
    }
    result.push(point)
  }
  return result
}

/**
 * 正交路径：把端点与 waypoint 用横平竖直的线段连接起来。
 * 没有 waypoint 时自动生成一个居中的肘形。
 */
export function orthogonalPath(
  start: Point,
  controls: Point[],
  end: Point,
): Point[] {
  const raw: Point[] = [start]
  if (controls.length === 0) {
    if (Math.abs(end.x - start.x) >= Math.abs(end.y - start.y)) {
      const midX = (start.x + end.x) / 2
      raw.push({ x: midX, y: start.y }, { x: midX, y: end.y })
    } else {
      const midY = (start.y + end.y) / 2
      raw.push({ x: start.x, y: midY }, { x: end.x, y: midY })
    }
  } else {
    let previous = start
    for (const waypoint of controls) {
      if (
        Math.abs(previous.x - waypoint.x) > 0.001 &&
        Math.abs(previous.y - waypoint.y) > 0.001
      ) {
        raw.push({ x: waypoint.x, y: previous.y })
      }
      raw.push(waypoint)
      previous = waypoint
    }
    if (
      Math.abs(previous.x - end.x) > 0.001 &&
      Math.abs(previous.y - end.y) > 0.001
    ) {
      raw.push({ x: end.x, y: previous.y })
    }
  }
  raw.push(end)
  return simplifyPath(raw)
}

/** 生成带圆角的折线 path；radius=0 时等价于尖角。 */
export function roundedPathD(points: Point[], radius: number): string {
  if (points.length === 0) return ''
  if (points.length === 1) return `M ${fmt(points[0].x)} ${fmt(points[0].y)}`
  if (radius <= 0.001 || points.length === 2) {
    return [
      `M ${fmt(points[0].x)} ${fmt(points[0].y)}`,
      ...points.slice(1).map((point) => `L ${fmt(point.x)} ${fmt(point.y)}`),
    ].join(' ')
  }

  const parts = [`M ${fmt(points[0].x)} ${fmt(points[0].y)}`]
  for (let index = 1; index < points.length - 1; index += 1) {
    const previous = points[index - 1]
    const current = points[index]
    const next = points[index + 1]
    const lengthBefore = distance(previous, current)
    const lengthAfter = distance(current, next)
    const r = Math.min(radius, lengthBefore / 2, lengthAfter / 2)
    if (r <= 0.001) {
      parts.push(`L ${fmt(current.x)} ${fmt(current.y)}`)
      continue
    }
    const before = unitVector({
      x: previous.x - current.x,
      y: previous.y - current.y,
    })
    const after = unitVector({
      x: next.x - current.x,
      y: next.y - current.y,
    })
    const entry = {
      x: current.x + before.x * r,
      y: current.y + before.y * r,
    }
    const exit = {
      x: current.x + after.x * r,
      y: current.y + after.y * r,
    }
    parts.push(`L ${fmt(entry.x)} ${fmt(entry.y)}`)
    parts.push(`Q ${fmt(current.x)} ${fmt(current.y)} ${fmt(exit.x)} ${fmt(exit.y)}`)
  }
  const last = points[points.length - 1]
  parts.push(`L ${fmt(last.x)} ${fmt(last.y)}`)
  return parts.join(' ')
}

/** 路线起点处的外向切线方向。 */
export function routeStartDirection(
  start: Point,
  controls: Point[],
  end: Point,
  type: RouteType,
): Point {
  if (type === 'orthogonal') {
    const path = orthogonalPath(start, controls, end)
    return unitVector({
      x: path[1].x - path[0].x,
      y: path[1].y - path[0].y,
    })
  }
  if (type === 'polyline' && controls.length > 0) {
    return unitVector({
      x: controls[0].x - start.x,
      y: controls[0].y - start.y,
    })
  }
  if (type === 'bezier' && controls.length >= 1) {
    return unitVector({
      x: controls[0].x - start.x,
      y: controls[0].y - start.y,
    })
  }
  return unitVector({ x: end.x - start.x, y: end.y - start.y })
}

/** 路线终点处的行进方向（指向终点）。 */
export function routeEndDirection(
  start: Point,
  controls: Point[],
  end: Point,
  type: RouteType,
): Point {
  if (type === 'orthogonal') {
    const path = orthogonalPath(start, controls, end)
    const last = path[path.length - 1]
    const previous = path[path.length - 2]
    return unitVector({
      x: last.x - previous.x,
      y: last.y - previous.y,
    })
  }
  if (type === 'polyline' && controls.length > 0) {
    const last = controls[controls.length - 1]
    return unitVector({ x: end.x - last.x, y: end.y - last.y })
  }
  if (type === 'bezier' && controls.length >= 2) {
    const last = controls[controls.length - 1]
    return unitVector({ x: end.x - last.x, y: end.y - last.y })
  }
  return unitVector({ x: end.x - start.x, y: end.y - start.y })
}

/** 路线终点处的切线方向（度），用于画有向箭头。 */
export function routeEndAngleDeg(
  start: Point,
  controls: Point[],
  end: Point,
  type: RouteType,
): number {
  const direction = routeEndDirection(start, controls, end, type)
  return (Math.atan2(direction.y, direction.x) * 180) / Math.PI
}

function normal(from: Point, to: Point): Point {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const length = Math.hypot(dx, dy)
  if (length < 0.0001) return { x: 0, y: 1 }
  return { x: -dy / length, y: dx / length }
}

function lerp(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

function offsetAmount(from: Point, to: Point): number {
  return clamp(distance(from, to) * 0.18, 24, 70)
}

/** 正交路线的默认肘点：鼠标可拖动它改变转折位置。 */
function defaultOrthogonalPoint(from: Point, to: Point): Point {
  if (Math.abs(to.x - from.x) >= Math.abs(to.y - from.y)) {
    return { x: (from.x + to.x) / 2, y: to.y }
  }
  return { x: from.x, y: (from.y + to.y) / 2 }
}

/** 为一种路线类型生成一组看起来合理、可立即拖动的默认控制点。 */
export function defaultRoute(type: RouteType, from: Point, to: Point): RouteShape {
  if (type === 'straight') return { type, points: [] }
  if (type === 'orthogonal') {
    return { type, points: [defaultOrthogonalPoint(from, to)] }
  }

  const side = normal(from, to)
  const amount = offsetAmount(from, to)
  const offset = (point: Point): Point => ({
    x: point.x + side.x * amount,
    y: point.y + side.y * amount,
  })

  if (type === 'polyline') {
    return { type, points: [offset(lerp(from, to, 0.5))] }
  }

  return {
    type,
    points: [offset(lerp(from, to, 1 / 3)), offset(lerp(from, to, 2 / 3))],
  }
}

export function bezierPoint(
  start: Point,
  control1: Point,
  control2: Point,
  end: Point,
  t: number,
): Point {
  const u = 1 - t
  return {
    x:
      u * u * u * start.x +
      3 * u * u * t * control1.x +
      3 * u * t * t * control2.x +
      t * t * t * end.x,
    y:
      u * u * u * start.y +
      3 * u * u * t * control1.y +
      3 * u * t * t * control2.y +
      t * t * t * end.y,
  }
}

interface CubicSegment {
  start: Point
  control1: Point
  control2: Point
  end: Point
}

/** Route points encode each cubic as c1,c2,anchor; final anchor is the endpoint. */
function bezierSegments(start: Point, controls: Point[], end: Point): CubicSegment[] {
  if (controls.length < 2 || (controls.length - 2) % 3 !== 0) return []
  const result: CubicSegment[] = []
  let segmentStart = start
  const count = (controls.length + 1) / 3
  for (let index = 0; index < count; index += 1) {
    const offset = index * 3
    const segmentEnd = offset + 2 < controls.length ? controls[offset + 2] : end
    result.push({
      start: segmentStart,
      control1: controls[offset],
      control2: controls[offset + 1],
      end: segmentEnd,
    })
    segmentStart = segmentEnd
  }
  return result
}

/** One quadratic-style exterior handle for each cubic segment. */
export function bezierSegmentHandles(
  start: Point,
  controls: Point[],
  end: Point,
): Point[] {
  return bezierSegments(start, controls, end).map((segment) => ({
    x:
      (3 * segment.control1.x + 3 * segment.control2.x - segment.start.x - segment.end.x) /
      4,
    y:
      (3 * segment.control1.y + 3 * segment.control2.y - segment.start.y - segment.end.y) /
      4,
  }))
}

/** Convert one quadratic-style handle into the equivalent pair of cubic controls. */
export function cubicControlsFromBezierHandle(
  start: Point,
  end: Point,
  handle: Point,
): [Point, Point] {
  return [
    {
      x: start.x + (2 / 3) * (handle.x - start.x),
      y: start.y + (2 / 3) * (handle.y - start.y),
    },
    {
      x: end.x + (2 / 3) * (handle.x - end.x),
      y: end.y + (2 / 3) * (handle.y - end.y),
    },
  ]
}

/** Move one segment's exterior handle while preserving any cubic shape offset. */
export function moveBezierSegmentHandle(
  start: Point,
  controls: Point[],
  end: Point,
  segmentIndex: number,
  handle: Point,
): [Point, Point] | null {
  const segments = bezierSegments(start, controls, end)
  const segment = segments[segmentIndex]
  if (!segment) return null
  const [currentHandle] = bezierSegmentHandles(start, controls, end).slice(segmentIndex)
  if (!currentHandle) return null
  const dx = (handle.x - currentHandle.x) * (2 / 3)
  const dy = (handle.y - currentHandle.y) * (2 / 3)
  return [
    { x: segment.control1.x + dx, y: segment.control1.y + dy },
    { x: segment.control2.x + dx, y: segment.control2.y + dy },
  ]
}

/** Move an interior cubic anchor and translate its two adjacent controls with it. */
export function moveBezierAnchor(
  controls: Point[],
  anchorIndex: number,
  anchor: Point,
): Point[] | null {
  if (
    !Number.isInteger(anchorIndex) ||
    anchorIndex < 2 ||
    anchorIndex >= controls.length ||
    anchorIndex % 3 !== 2 ||
    anchorIndex + 1 >= controls.length
  ) {
    return null
  }
  const current = controls[anchorIndex]
  const dx = anchor.x - current.x
  const dy = anchor.y - current.y
  const moved = controls.map((point) => ({ ...point }))
  for (const index of [anchorIndex - 1, anchorIndex, anchorIndex + 1]) {
    moved[index] = { x: controls[index].x + dx, y: controls[index].y + dy }
  }
  return moved
}

export function reverseBezierControls(controls: Point[]): Point[] {
  if (controls.length < 2 || (controls.length - 2) % 3 !== 0) return [...controls].reverse()
  const count = (controls.length + 1) / 3
  const reversed: Point[] = []
  for (let reverseIndex = 0; reverseIndex < count; reverseIndex += 1) {
    const segmentIndex = count - 1 - reverseIndex
    const offset = segmentIndex * 3
    reversed.push({ ...controls[offset + 1] }, { ...controls[offset] })
    if (reverseIndex < count - 1) {
      const previousEnd = controls[offset - 1]
      if (previousEnd) reversed.push({ ...previousEnd })
    }
  }
  return reversed
}

/** Evaluate a chained cubic route with normalized global parameter [0,1]. */
export function bezierRoutePoint(
  start: Point,
  controls: Point[],
  end: Point,
  t: number,
): Point {
  const segments = bezierSegments(start, controls, end)
  if (segments.length === 0) return { ...start }
  const scaled = clamp(t, 0, 1) * segments.length
  const index = Math.min(segments.length - 1, Math.floor(scaled))
  const localT = scaled >= segments.length ? 1 : scaled - index
  const segment = segments[index]
  return bezierPoint(segment.start, segment.control1, segment.control2, segment.end, localT)
}

/** Split a chained cubic at global t using De Casteljau; resulting route is shape-equivalent. */
export function splitBezierControls(
  start: Point,
  controls: Point[],
  end: Point,
  t: number,
): { controls: Point[]; point: Point } | null {
  const segments = bezierSegments(start, controls, end)
  if (segments.length === 0) return null
  const scaled = clamp(t, 0, 1) * segments.length
  const index = Math.min(segments.length - 1, Math.floor(scaled))
  const localT = scaled >= segments.length ? 1 : scaled - index
  const segment = segments[index]
  const lerpPoint = (a: Point, b: Point): Point => ({
    x: a.x + (b.x - a.x) * localT,
    y: a.y + (b.y - a.y) * localT,
  })
  const p01 = lerpPoint(segment.start, segment.control1)
  const p12 = lerpPoint(segment.control1, segment.control2)
  const p23 = lerpPoint(segment.control2, segment.end)
  const p012 = lerpPoint(p01, p12)
  const p123 = lerpPoint(p12, p23)
  const point = lerpPoint(p012, p123)
  const left: CubicSegment = {
    start: segment.start,
    control1: p01,
    control2: p012,
    end: point,
  }
  const right: CubicSegment = {
    start: point,
    control1: p123,
    control2: p23,
    end: segment.end,
  }
  const all = [...segments.slice(0, index), left, right, ...segments.slice(index + 1)]
  const next: Point[] = []
  all.forEach((item, itemIndex) => {
    next.push(item.control1, item.control2)
    if (itemIndex < all.length - 1) next.push(item.end)
  })
  return { controls: next, point }
}

/**
 * 切换路线类型时尽量沿用当前形状：
 * 贝塞尔 ↔ 折线用采样点/控制点过渡，正交用自动肘形或现有路径点。
 */
export function convertRoute(
  current: RouteShape,
  nextType: RouteType,
  from: Point,
  to: Point,
): RouteShape {
  const cornerRadius =
    current.type === 'polyline' || current.type === 'orthogonal'
      ? current.cornerRadius
      : undefined

  if (current.type === nextType) {
    const next: RouteShape = {
      type: current.type,
      points: current.points.map((point) => ({ ...point })),
    }
    if (cornerRadius !== undefined) next.cornerRadius = cornerRadius
    return next
  }

  if (nextType === 'straight') {
    return { type: 'straight', points: [] }
  }

  if (nextType === 'orthogonal') {
    return {
      type: 'orthogonal',
      points: [defaultOrthogonalPoint(from, to)],
      ...(cornerRadius !== undefined ? { cornerRadius } : {}),
    }
  }

  if (nextType === 'polyline') {
    if (current.type === 'bezier' && current.points.length >= 2) {
      return {
        type: 'polyline',
        points: [
          bezierPoint(from, current.points[0], current.points[1], to, 1 / 3),
          bezierPoint(from, current.points[0], current.points[1], to, 2 / 3),
        ],
        ...(cornerRadius !== undefined ? { cornerRadius } : {}),
      }
    }
    if (current.type === 'orthogonal') {
      const points = orthogonalPath(from, current.points, to).slice(1, -1)
      return {
        type: 'polyline',
        points,
        ...(cornerRadius !== undefined ? { cornerRadius } : {}),
      }
    }
    if (current.type === 'polyline' && current.points.length > 0) {
      return {
        type: 'polyline',
        points: current.points.map((point) => ({ ...point })),
        ...(cornerRadius !== undefined ? { cornerRadius } : {}),
      }
    }
    return defaultRoute('polyline', from, to)
  }

  // nextType === 'bezier'
  if (current.type === 'polyline' && current.points.length >= 2) {
    return {
      type: 'bezier',
      points: [
        { ...current.points[0] },
        { ...current.points[current.points.length - 1] },
      ],
    }
  }

  if (current.type === 'polyline' && current.points.length === 1) {
    const point = current.points[0]
    const middle = lerp(from, to, 0.5)
    return {
      type: 'bezier',
      points: [
        { ...point },
        { x: middle.x * 2 - point.x, y: middle.y * 2 - point.y },
      ],
    }
  }

  if (current.type === 'orthogonal') {
    const path = orthogonalPath(from, current.points, to)
    if (path.length >= 4) {
      return { type: 'bezier', points: [{ ...path[1] }, { ...path[path.length - 2] }] }
    }
  }

  return defaultRoute('bezier', from, to)
}

const fmt = (value: number): string => String(Number(value.toFixed(2)))

/** 二次贝塞尔采样（仅用于控制点不足 2 个的退化情况）。 */
export function quadraticBezierPoint(
  start: Point,
  control: Point,
  end: Point,
  t: number,
): Point {
  const u = 1 - t
  return {
    x: u * u * start.x + 2 * u * t * control.x + t * t * end.x,
    y: u * u * start.y + 2 * u * t * control.y + t * t * end.y,
  }
}

/**
 * 把一条路线采样成折线点列（含首尾）。吸附的最近点、文字的分段锚点都用它，
 * 保证「画出来的形状」和「计算用的形状」是同一套。
 */
export function routeSamplePoints(
  start: Point,
  controls: Point[],
  end: Point,
  route: RouteShape,
): Point[] {
  if (route.type === 'orthogonal') {
    return orthogonalPath(start, controls, end)
  }
  if (route.type === 'bezier') {
    const segments = bezierSegments(start, controls, end)
    if (segments.length > 0) {
      const points: Point[] = []
      const steps = 32
      segments.forEach((segment, segmentIndex) => {
        for (let index = segmentIndex === 0 ? 0 : 1; index <= steps; index += 1) {
          points.push(bezierPoint(
            segment.start, segment.control1, segment.control2, segment.end, index / steps,
          ))
        }
      })
      return points
    }
    if (controls.length === 1) {
      const points: Point[] = []
      const steps = 24
      for (let index = 0; index <= steps; index += 1) {
        points.push(
          quadraticBezierPoint(start, controls[0], end, index / steps),
        )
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

/** 折线中点（按累计长度取一半，不是顶点数的平均）。 */
export function polylineMidpoint(points: Point[]): Point {
  if (points.length === 0) return { x: 0, y: 0 }
  if (points.length === 1) return { ...points[0] }
  let total = 0
  for (let index = 1; index < points.length; index += 1) {
    total += distance(points[index - 1], points[index])
  }
  if (total < 0.0001) return { ...points[0] }
  let remain = total / 2
  for (let index = 1; index < points.length; index += 1) {
    const segment = distance(points[index - 1], points[index])
    if (remain <= segment) {
      const t = segment < 0.0001 ? 0 : remain / segment
      return {
        x: points[index - 1].x + (points[index].x - points[index - 1].x) * t,
        y: points[index - 1].y + (points[index].y - points[index - 1].y) * t,
      }
    }
    remain -= segment
  }
  return { ...points[points.length - 1] }
}

/** 用坐标构造 SVG path；端点由节点位置或线条端点传入。 */
export function routePathD(
  start: Point,
  controls: Point[],
  end: Point,
  type: RouteType,
  cornerRadius = 0,
): string {
  if (type === 'orthogonal') {
    return roundedPathD(orthogonalPath(start, controls, end), cornerRadius)
  }
  const head = `M ${fmt(start.x)} ${fmt(start.y)}`
  if (type === 'straight' || controls.length === 0) {
    return `${head} L ${fmt(end.x)} ${fmt(end.y)}`
  }
  if (type === 'polyline') {
    return roundedPathD([start, ...controls, end], cornerRadius)
  }
  const segments = bezierSegments(start, controls, end)
  if (segments.length > 0) {
    return head + segments.map((segment) =>
      ` C ${fmt(segment.control1.x)} ${fmt(segment.control1.y)} ${fmt(segment.control2.x)} ${fmt(segment.control2.y)} ${fmt(segment.end.x)} ${fmt(segment.end.y)}`,
    ).join('')
  }
  return `${head} Q ${fmt(controls[0].x)} ${fmt(controls[0].y)} ${fmt(
    end.x,
  )} ${fmt(end.y)}`
}

export interface Bounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** 节点生效形状：缺省 circle（兼容旧数据）。 */
export function nodeShape(node: Pick<MapNode, 'shape'>): NodeShape {
  return node.shape ?? 'circle'
}

/** 节点生效宽度（地图坐标）。 */
export function nodeWidth(node: Pick<MapNode, 'width'>): number {
  return node.width ?? DEFAULT_NODE_WIDTH
}

/** 节点生效高度（地图坐标）。 */
export function nodeHeight(node: Pick<MapNode, 'height'>): number {
  return node.height ?? DEFAULT_NODE_HEIGHT
}

/** 多边形生效边数，始终落在 3–12 的整数范围内。 */
export function nodeSides(node: Pick<MapNode, 'sides'>): number {
  if (typeof node.sides !== 'number' || !Number.isInteger(node.sides)) {
    return 5
  }
  return clamp(node.sides, MIN_POLYGON_SIDES, MAX_POLYGON_SIDES)
}

/**
 * 正多边形顶点（本地坐标，原点在形状中心，起点在正上方，顺时针）。
 * 三角形同样用这个函数（n=3），得到顶点朝上的等边三角形。
 */
export function polygonVertices(
  width: number,
  height: number,
  sides: number,
): Point[] {
  const n = clamp(Math.round(sides), 3, 12)
  const rx = Math.max(0.001, width) / 2
  const ry = Math.max(0.001, height) / 2
  const points: Point[] = []
  for (let i = 0; i < n; i += 1) {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / n
    points.push({ x: rx * Math.cos(angle), y: ry * Math.sin(angle) })
  }
  return points
}

/**
 * 生成三角形/多边形的 SVG path（本地屏幕坐标，单位 = 地图坐标 × 缩放）。
 * circle / rect / ellipse 直接用 SVG 元素渲染，这里返回 null。
 */
export function shapePathD(
  shape: NodeShape,
  width: number,
  height: number,
  k: number,
  sides: number,
): string | null {
  const n = shape === 'triangle' ? 3 : sides
  if (shape !== 'polygon' && shape !== 'triangle') return null
  const vertices = polygonVertices(width, height, n).map((point) => ({
    x: point.x * k,
    y: point.y * k,
  }))
  const head = `M ${fmt(vertices[0].x)} ${fmt(vertices[0].y)}`
  const lines = vertices
    .slice(1)
    .map((point) => `L ${fmt(point.x)} ${fmt(point.y)}`)
  return `${head} ${lines.join(' ')} Z`
}

/**
 * 点是否在闭合多边形内（射线法）。`points` 首尾不重复，按顺序围成闭合面。
 * 落在边界上的结果不做保证（S1 不做边界/自交的特殊处理）。
 */
export function pointInPolygon(points: Point[], point: Point): boolean {
  if (!Array.isArray(points) || points.length < 3) return false
  let inside = false
  for (
    let index = 0, previous = points.length - 1;
    index < points.length;
    previous = index, index += 1
  ) {
    const a = points[index]
    const b = points[previous]
    if (!a || !b) continue
    if (!isFinitePoint(a) || !isFinitePoint(b)) continue
    const crosses = a.y > point.y !== b.y > point.y
    if (!crosses) continue
    const x = ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
    if (point.x < x) inside = !inside
  }
  return inside
}

function isFinitePoint(value: Point): boolean {
  return Number.isFinite(value.x) && Number.isFinite(value.y)
}

/** 节点旋转后的半宽 / 半高（用于包围盒和组缩放）。 */
export function nodeExtent(node: MapNode): Point {
  const halfWidth = nodeWidth(node) / 2
  const halfHeight = nodeHeight(node) / 2
  const rad = ((node.rotation ?? 0) * Math.PI) / 180
  const cos = Math.abs(Math.cos(rad))
  const sin = Math.abs(Math.sin(rad))
  return {
    x: halfWidth * cos + halfHeight * sin,
    y: halfWidth * sin + halfHeight * cos,
  }
}

/** 射线（从原点出发）与线段的交点参数 t；没有交点返回 null。 */
function raySegmentT(direction: Point, a: Point, b: Point): number | null {
  const segment = { x: b.x - a.x, y: b.y - a.y }
  const denominator =
    direction.x * segment.y - direction.y * segment.x
  if (Math.abs(denominator) < 1e-9) return null
  const t = (a.x * segment.y - a.y * segment.x) / denominator
  const u = (a.x * direction.y - a.y * direction.x) / denominator
  if (t < -1e-9 || u < -1e-9 || u > 1 + 1e-9) return null
  return t
}

/** 从节点中心沿本地方向求形状边界点（节点本地坐标）。 */
function shapeBoundaryLocal(node: MapNode, direction: Point): Point {
  const shape = nodeShape(node)
  const halfWidth = nodeWidth(node) / 2
  const halfHeight = nodeHeight(node) / 2
  const dir = unitVector(direction)

  if (shape === 'circle') {
    return { x: dir.x * halfWidth, y: dir.y * halfWidth }
  }
  if (shape === 'ellipse') {
    const scale = 1 / Math.sqrt(
      (dir.x * dir.x) / (halfWidth * halfWidth) +
        (dir.y * dir.y) / (halfHeight * halfHeight),
    )
    return { x: dir.x * scale, y: dir.y * scale }
  }

  let vertices: Point[]
  if (shape === 'rect') {
    vertices = [
      { x: -halfWidth, y: -halfHeight },
      { x: halfWidth, y: -halfHeight },
      { x: halfWidth, y: halfHeight },
      { x: -halfWidth, y: halfHeight },
    ]
  } else {
    const sides = shape === 'triangle' ? 3 : nodeSides(node)
    vertices = polygonVertices(nodeWidth(node), nodeHeight(node), sides)
  }

  let best = Number.POSITIVE_INFINITY
  for (let index = 0; index < vertices.length; index += 1) {
    const a = vertices[index]
    const b = vertices[(index + 1) % vertices.length]
    const t = raySegmentT(dir, a, b)
    if (t !== null && t < best) best = t
  }
  if (!Number.isFinite(best)) {
    return { x: dir.x * halfWidth, y: dir.y * halfHeight }
  }
  return { x: dir.x * best, y: dir.y * best }
}

/**
 * 从节点中心沿 direction 求形状边界点（世界坐标）。
 * direction 不需要归一化；零向量按 (1,0) 处理。
 */
export function nodeBoundaryPoint(node: MapNode, direction: Point): Point {
  const rotation = node.rotation ?? 0
  const localDirection = rotateVector(direction, -rotation)
  const localPoint = shapeBoundaryLocal(node, localDirection)
  const world = rotateVector(localPoint, rotation)
  return { x: node.x + world.x, y: node.y + world.y }
}

/** 节点包围盒：计入宽高与旋转后的精确外接矩形。 */
export function nodeBounds(nodes: MapNode[]): Bounds | null {
  if (nodes.length === 0) return null
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const node of nodes) {
    const extent = nodeExtent(node)
    minX = Math.min(minX, node.x - extent.x)
    minY = Math.min(minY, node.y - extent.y)
    maxX = Math.max(maxX, node.x + extent.x)
    maxY = Math.max(maxY, node.y + extent.y)
  }
  return { minX, minY, maxX, maxY }
}

/** 多边形绝对面积（鞋带公式）。顶点顺序不限，首尾不重复。 */
export function polygonArea(points: Point[]): number {
  if (points.length < 3) return 0
  let sum = 0
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index]
    const b = points[(index + 1) % points.length]
    sum += a.x * b.y - b.x * a.y
  }
  return Math.abs(sum) / 2
}

/**
 * 面节点的拓扑代表点：优先外接框中心，其次面积质心，最后在包围盒内网格搜索。
 * 保证返回点尽量落在多边形内部；凹面/质心在面外时也能得到稳定锚点。
 */
export function polygonRepresentativePoint(points: Point[]): Point | null {
  if (points.length < 3) return null
  const bounds = points.reduce(
    (acc, point) => ({
      minX: Math.min(acc.minX, point.x),
      minY: Math.min(acc.minY, point.y),
      maxX: Math.max(acc.maxX, point.x),
      maxY: Math.max(acc.maxY, point.y),
    }),
    {
      minX: Number.POSITIVE_INFINITY,
      minY: Number.POSITIVE_INFINITY,
      maxX: Number.NEGATIVE_INFINITY,
      maxY: Number.NEGATIVE_INFINITY,
    },
  )
  const center = {
    x: (bounds.minX + bounds.maxX) / 2,
    y: (bounds.minY + bounds.maxY) / 2,
  }
  if (pointInPolygon(points, center)) return center

  let crossSum = 0
  let cx = 0
  let cy = 0
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index]
    const b = points[(index + 1) % points.length]
    const cross = a.x * b.y - b.x * a.y
    crossSum += cross
    cx += (a.x + b.x) * cross
    cy += (a.y + b.y) * cross
  }
  if (Math.abs(crossSum) > 1e-9) {
    const centroid = { x: cx / (3 * crossSum), y: cy / (3 * crossSum) }
    if (pointInPolygon(points, centroid)) return centroid
  }

  let best: Point | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  const steps = 32
  for (let row = 1; row < steps; row += 1) {
    for (let column = 1; column < steps; column += 1) {
      const candidate = {
        x: bounds.minX + ((bounds.maxX - bounds.minX) * column) / steps,
        y: bounds.minY + ((bounds.maxY - bounds.minY) * row) / steps,
      }
      if (!pointInPolygon(points, candidate)) continue
      const current = Math.hypot(
        candidate.x - center.x,
        candidate.y - center.y,
      )
      if (current < bestDistance) {
        bestDistance = current
        best = candidate
      }
    }
  }
  return best ?? { ...points[0] }
}

const POLYGON_EPSILON = 1e-9

function cross(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
}

function pointOnSegment(
  point: Point,
  a: Point,
  b: Point,
  epsilon: number,
): boolean {
  return (
    Math.min(a.x, b.x) - epsilon <= point.x &&
    point.x <= Math.max(a.x, b.x) + epsilon &&
    Math.min(a.y, b.y) - epsilon <= point.y &&
    point.y <= Math.max(a.y, b.y) + epsilon
  )
}

function segmentsIntersect(
  a: Point,
  b: Point,
  c: Point,
  d: Point,
): boolean {
  const d1 = cross(a, b, c)
  const d2 = cross(a, b, d)
  const d3 = cross(c, d, a)
  const d4 = cross(c, d, b)
  if (
    ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
    ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
  ) {
    return true
  }
  if (
    Math.abs(d1) <= POLYGON_EPSILON &&
    pointOnSegment(c, a, b, POLYGON_EPSILON)
  ) {
    return true
  }
  if (
    Math.abs(d2) <= POLYGON_EPSILON &&
    pointOnSegment(d, a, b, POLYGON_EPSILON)
  ) {
    return true
  }
  if (
    Math.abs(d3) <= POLYGON_EPSILON &&
    pointOnSegment(a, c, d, POLYGON_EPSILON)
  ) {
    return true
  }
  if (
    Math.abs(d4) <= POLYGON_EPSILON &&
    pointOnSegment(b, c, d, POLYGON_EPSILON)
  ) {
    return true
  }
  return false
}

/**
 * 是否为简单多边形：至少 3 个不同顶点，且任意两条不相邻边不相交、不重叠。
 * 用于手工绘制面节点；自相交的轮廓必须拒绝，而不是静默修正。
 */
export function isSimplePolygon(points: Point[]): boolean {
  if (points.length < 3) return false
  if (polygonArea(points) <= POLYGON_EPSILON) return false
  for (let i = 0; i < points.length; i += 1) {
    for (let j = i + 1; j < points.length; j += 1) {
      if (distance(points[i], points[j]) <= POLYGON_EPSILON) return false
    }
  }
  const count = points.length
  for (let i = 0; i < count; i += 1) {
    const a = points[i]
    const b = points[(i + 1) % count]
    for (let j = i + 1; j < count; j += 1) {
      // 相邻边共享端点，跳过；首尾两条边也属于相邻边。
      if (j === i + 1 || (i === 0 && j === count - 1)) continue
      const c = points[j]
      const d = points[(j + 1) % count]
      if (segmentsIntersect(a, b, c, d)) return false
    }
  }
  return true
}
