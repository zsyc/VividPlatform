import type { Point, Viewport } from '../types/map'
import { MAX_ZOOM, MIN_ZOOM, clamp, screenToWorld } from './geometry'

/**
 * 双指手势：按两指距离缩放，同时让起始中点下的世界坐标跟随当前中点。
 * 这样同一手势既能缩放也能平移。
 */
export function pinchViewport(
  startViewport: Viewport,
  startMid: Point,
  startDistance: number,
  currentMid: Point,
  currentDistance: number,
): Viewport {
  const safeStart = Math.max(startDistance, 0.001)
  const factor = currentDistance / safeStart
  const k = clamp(startViewport.k * factor, MIN_ZOOM, MAX_ZOOM)
  const world = screenToWorld(startMid, startViewport)
  return {
    x: currentMid.x - world.x * k,
    y: currentMid.y - world.y * k,
    k,
  }
}
