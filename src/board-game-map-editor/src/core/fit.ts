import type { BoardMap, Point } from '../types/map'
import type { BackgroundImage } from '../types/ui'
import {
  type Bounds,
  measurementDefaultLabel,
  rotatePoint,
} from './geometry'
import { adapterFor, geometryRefForNode } from './geometry-adapters'

/** 扩展边界以包含一个点。 */
function include(bounds: Bounds, point: Point): void {
  bounds.minX = Math.min(bounds.minX, point.x)
  bounds.minY = Math.min(bounds.minY, point.y)
  bounds.maxX = Math.max(bounds.maxX, point.x)
  bounds.maxY = Math.max(bounds.maxY, point.y)
}

function includeBounds(bounds: Bounds, next: Bounds): void {
  bounds.minX = Math.min(bounds.minX, next.minX)
  bounds.minY = Math.min(bounds.minY, next.minY)
  bounds.maxX = Math.max(bounds.maxX, next.maxX)
  bounds.maxY = Math.max(bounds.maxY, next.maxY)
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

/**
 * 地图内容包围盒：
 * - 节点、连线、独立线条、测量点/标签参与；
 * - 几何包围盒统一由适配器给出；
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
    const ref = geometryRefForNode(node)
    const next = adapterFor(ref).bounds(ref)
    if (!next) continue
    includeBounds(bounds, next)
    hasContent = true
  }

  for (const edge of map.edges) {
    const from = nodeById.get(edge.from)
    const to = nodeById.get(edge.to)
    if (!from || !to) continue
    const ref = { kind: 'edge-route' as const, edge, from, to }
    const next = adapterFor(ref).bounds(ref)
    if (!next) continue
    includeBounds(bounds, next)
    hasContent = true
  }

  for (const line of map.lines) {
    const ref = { kind: 'line-route' as const, line }
    const next = adapterFor(ref).bounds(ref)
    if (!next) continue
    includeBounds(bounds, next)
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
