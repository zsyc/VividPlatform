import type { MapNode, Point, RouteShape, RouteType, Viewport } from '../types/map'

export const MIN_ZOOM = 0.15
export const MAX_ZOOM = 4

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

export function nodeBounds(nodes: MapNode[]): Bounds | null {
  if (nodes.length === 0) return null
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const node of nodes) {
    minX = Math.min(minX, node.x)
    minY = Math.min(minY, node.y)
    maxX = Math.max(maxX, node.x)
    maxY = Math.max(maxY, node.y)
  }
  return { minX, minY, maxX, maxY }
}
