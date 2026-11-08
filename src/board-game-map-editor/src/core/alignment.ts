import type { Point } from '../types/map'

export interface AlignmentGuide {
  axis: 'x' | 'y'
  from: Point
  to: Point
}

export interface AlignmentResult {
  point: Point
  guides: AlignmentGuide[]
  snapped: boolean
}

/**
 * 对一个或多个移动特征点做水平/垂直对齐。
 * x、y 轴独立取最近匹配，距离阈值由调用方按屏幕像素换算到地图坐标。
 */
export function alignFeaturePoints(
  anchor: Point,
  movingOffsets: Point[],
  targets: Point[],
  threshold: number,
  snap: boolean,
): AlignmentResult {
  const radius = Math.max(0, threshold)
  let matchX: { distance: number; delta: number; moving: Point; target: Point } | null = null
  let matchY: { distance: number; delta: number; moving: Point; target: Point } | null = null

  for (const offset of movingOffsets) {
    const moving = { x: anchor.x + offset.x, y: anchor.y + offset.y }
    for (const target of targets) {
      const xDistance = Math.abs(target.x - moving.x)
      if (xDistance <= radius && xDistance < (matchX?.distance ?? Number.POSITIVE_INFINITY)) {
        matchX = { distance: xDistance, delta: target.x - moving.x, moving, target }
      }
      const yDistance = Math.abs(target.y - moving.y)
      if (yDistance <= radius && yDistance < (matchY?.distance ?? Number.POSITIVE_INFINITY)) {
        matchY = { distance: yDistance, delta: target.y - moving.y, moving, target }
      }
    }
  }

  const dx = snap ? matchX?.delta ?? 0 : 0
  const dy = snap ? matchY?.delta ?? 0 : 0
  const guides: AlignmentGuide[] = []
  if (matchX) {
    guides.push({
      axis: 'x',
      from: snap
        ? { x: matchX.target.x, y: matchX.moving.y }
        : matchX.moving,
      to: matchX.target,
    })
  }
  if (matchY) {
    guides.push({
      axis: 'y',
      from: snap
        ? { x: matchY.moving.x, y: matchY.target.y }
        : matchY.moving,
      to: matchY.target,
    })
  }
  return {
    point: snap
      ? { x: anchor.x + dx, y: anchor.y + dy }
      : { ...anchor },
    guides,
    snapped: snap && (matchX !== null || matchY !== null),
  }
}
