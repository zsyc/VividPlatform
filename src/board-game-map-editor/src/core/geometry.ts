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

/** 节点默认外接矩形尺寸（地图坐标）。与旧版固定半径 20 的圆形保持一致。 */
export const DEFAULT_NODE_WIDTH = 40
export const DEFAULT_NODE_HEIGHT = 40
/** 拉伸手柄允许的最小边长（地图坐标）。 */
export const MIN_NODE_SIZE = 12
export const MIN_POLYGON_SIDES = 3
export const MAX_POLYGON_SIDES = 12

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
    const a = points[0]
    const b = points[1]
    const c = points[2]
    const v1 = normalizeLocal(a, b)
    const v2 = normalizeLocal(c, b)
    const bx = v1.x + v2.x
    const by = v1.y + v2.y
    const bl = Math.hypot(bx, by)
    const ux = bl > 0.0001 ? bx / bl : v1.x
    const uy = bl > 0.0001 ? by / bl : v1.y
    return { x: b.x + ux * 22, y: b.y + uy * 22 }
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

/** 路线终点处的切线方向（度），用于画有向箭头。 */
export function routeEndAngleDeg(
  start: Point,
  controls: Point[],
  end: Point,
  type: RouteType,
): number {
  let dx = end.x - start.x
  let dy = end.y - start.y
  if (type === 'polyline' && controls.length > 0) {
    const last = controls[controls.length - 1]
    dx = end.x - last.x
    dy = end.y - last.y
  } else if (type === 'bezier' && controls.length >= 2) {
    const c2 = controls[controls.length - 1]
    dx = end.x - c2.x
    dy = end.y - c2.y
  }
  return (Math.atan2(dy, dx) * 180) / Math.PI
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

/** 为一种路线类型生成一组看起来合理、可立即拖动的默认控制点。 */
export function defaultRoute(type: RouteType, from: Point, to: Point): RouteShape {
  if (type === 'straight') return { type, points: [] }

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

/**
 * 切换路线类型时尽量沿用当前形状：
 * 贝塞尔 ↔ 折线用采样点/控制点过渡，直线则生成新的默认控制点。
 */
export function convertRoute(
  current: RouteShape,
  nextType: RouteType,
  from: Point,
  to: Point,
): RouteShape {
  if (current.type === nextType) {
    return {
      type: current.type,
      points: current.points.map((point) => ({ ...point })),
    }
  }

  if (nextType === 'straight') {
    return { type: 'straight', points: [] }
  }

  if (nextType === 'polyline') {
    if (current.type === 'bezier' && current.points.length >= 2) {
      return {
        type: 'polyline',
        points: [
          bezierPoint(from, current.points[0], current.points[1], to, 1 / 3),
          bezierPoint(from, current.points[0], current.points[1], to, 2 / 3),
        ],
      }
    }
    if (current.type === 'polyline' && current.points.length > 0) {
      return {
        type: 'polyline',
        points: current.points.map((point) => ({ ...point })),
      }
    }
    return defaultRoute('polyline', from, to)
  }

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

  return defaultRoute('bezier', from, to)
}

const fmt = (value: number): string => String(Number(value.toFixed(2)))

/** 用屏幕坐标构造 SVG path；端点始终由节点位置传入。 */
export function routePathD(
  start: Point,
  controls: Point[],
  end: Point,
  type: RouteType,
): string {
  const head = `M ${fmt(start.x)} ${fmt(start.y)}`
  if (type === 'straight' || controls.length === 0) {
    return `${head} L ${fmt(end.x)} ${fmt(end.y)}`
  }
  if (type === 'polyline') {
    const parts = controls.map((point) => `L ${fmt(point.x)} ${fmt(point.y)}`)
    return [head, ...parts, `L ${fmt(end.x)} ${fmt(end.y)}`].join(' ')
  }
  if (controls.length >= 2) {
    return `${head} C ${fmt(controls[0].x)} ${fmt(controls[0].y)} ${fmt(
      controls[1].x,
    )} ${fmt(controls[1].y)} ${fmt(end.x)} ${fmt(end.y)}`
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

/** 节点包围盒：计入形状外接矩形（中心 ± 最大半径），供 fitView 使用。 */
export function nodeBounds(nodes: MapNode[]): Bounds | null {
  if (nodes.length === 0) return null
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const node of nodes) {
    const radius = Math.max(nodeWidth(node), nodeHeight(node)) / 2
    minX = Math.min(minX, node.x - radius)
    minY = Math.min(minY, node.y - radius)
    maxX = Math.max(maxX, node.x + radius)
    maxY = Math.max(maxY, node.y + radius)
  }
  return { minX, minY, maxX, maxY }
}
