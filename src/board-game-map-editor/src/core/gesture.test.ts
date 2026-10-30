import { describe, expect, it } from 'vitest'
import { MAX_ZOOM, screenToWorld } from './geometry'
import { pinchViewport } from './gesture'

describe('pinchViewport', () => {
  it('scales around the midpoint world coordinate', () => {
    const start = { x: 0, y: 0, k: 1 }
    const mid = { x: 200, y: 100 }
    const worldBefore = screenToWorld(mid, start)
    const next = pinchViewport(start, mid, 100, mid, 200)
    expect(next.k).toBeCloseTo(2, 6)
    const worldAfter = screenToWorld(mid, next)
    expect(worldAfter.x).toBeCloseTo(worldBefore.x, 6)
    expect(worldAfter.y).toBeCloseTo(worldBefore.y, 6)
  })

  it('pans when the midpoint moves without changing distance', () => {
    const start = { x: 10, y: 20, k: 1.5 }
    const next = pinchViewport(
      start,
      { x: 100, y: 100 },
      80,
      { x: 140, y: 120 },
      80,
    )
    expect(next.k).toBeCloseTo(1.5, 6)
    expect(next.x).toBeCloseTo(start.x + 40, 6)
    expect(next.y).toBeCloseTo(start.y + 20, 6)
  })

  it('clamps zoom to the maximum', () => {
    const next = pinchViewport(
      { x: 0, y: 0, k: MAX_ZOOM },
      { x: 0, y: 0 },
      10,
      { x: 0, y: 0 },
      100,
    )
    expect(next.k).toBe(MAX_ZOOM)
  })
})
