import type { BoardMap, Point } from '../types/map'
import type { BackgroundImage } from '../types/ui'
import {
  type Bounds,
  measurementDefaultLabel,
  nodeExtent,
  orthogonalPath,
  rotatePoint,
} from './geometry'

/** 扩展边界以包含一个点。 */
function include(bounds: Bounds, point: Point): void {
  bounds.minX = Math.min(bounds.minX, point.x)
  bounds.minY = Math.min(bounds.minY, point.y)
  bounds.maxX = Math.max(bounds.maxX, point.x)
  bounds.maxY = Math.max(bounds.maxY, point.y)
}

function emptyBounds(): Bounds {
  return {
    minX: Number.POSITIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY,
  }
}

function isValid(bounds: Bounds): boolean {
  return (
    Number.isFinite(bounds.minX) &&
    Number.isFinite(bounds.minY) &&
    Number.isFinite(bounds.maxX) &&
    Number.isFinite(bounds.maxY)
  )
}

/** 路线在包围盒里的点：端点 + 控制点 + 正交肘形。 */
function includeRoute(
  bounds: Bounds,
  start: Point,
  controls: Point[],
  end: Point,
  type: BoardMap['edges'][number]['route']['type'],
): void {
  include(bounds, start)
  include(bounds, end)
  for (const point of controls) include(bounds, point)
  if (type === 'orthogonal') {
    for (const point of orthogonalPath(start, controls, end)) {
      include(bounds, point)
    }
  }
}

/**
 * 地图内容包围盒：
 * - 节点、连线控制点、独立线条、测量点/标签参与；
 * - 底图默认不参与，只有完全没有其它内容时才按底图兜底。
 */
export function mapContentBounds(
  map: BoardMap,
  background: BackgroundImage | null,
): Bounds | null {
  const bounds = emptyBounds()
  const nodeById = new Map(map.nodes.map((node) => [node.id, node]))
  let hasContent = false

  for (const node of map.nodes) {
    if (node.primitive === 'area' && Array.isArray(node.points) && node.points.length > 0) {
      // area 的几何是 points，宽高对它是无意义的缺省值，不能拿 nodeExtent 兜底。
      for (const point of node.points) include(bounds, point)
      hasContent = true
      continue
    }
    const extent = nodeExtent(node)
    bounds.minX = Math.min(bounds.minX, node.x - extent.x)
    bounds.minY = Math.min(bounds.minY, node.y - extent.y)
    bounds.maxX = Math.max(bounds.maxX, node.x + extent.x)
    bounds.maxY = Math.max(bounds.maxY, node.y + extent.y)
    hasContent = true
  }

  for (const edge of map.edges) {
    const from = nodeById.get(edge.from)
    const to = nodeById.get(edge.to)
    if (!from || !to) continue
    includeRoute(bounds, from, edge.route.points, to, edge.route.type)
    hasContent = true
  }

  for (const line of map.lines) {
    includeRoute(bounds, line.from, line.route.points, line.to, line.route.type)
    hasContent = true
  }

  for (const measurement of map.measurements) {
    for (const point of measurement.points) include(bounds, point)
    const label = measurementDefaultLabel(
      measurement.type,
      measurement.points,
    )
    include(bounds, {
      x: label.x + measurement.labelOffset.x,
      y: label.y + measurement.labelOffset.y,
    })
    hasContent = true
  }

  if (hasContent && isValid(bounds)) return bounds

  if (background) {
    const x = background.x ?? 0
    const y = background.y ?? 0
    const center = {
      x: x + background.width / 2,
      y: y + background.height / 2,
    }
    const corners: Point[] = [
      { x, y },
      { x: x + background.width, y },
      { x: x + background.width, y: y + background.height },
      { x, y: y + background.height },
    ]
    for (const corner of corners) {
      include(bounds, rotatePoint(corner, center, background.rotation ?? 0))
    }
    if (isValid(bounds)) return bounds
  }

  return null
}
