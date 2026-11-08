import { describe, expect, it } from 'vitest'
import { alignFeaturePoints } from './alignment'
import { nodeAlignmentPoints } from './geometry-primitives'

describe('alignFeaturePoints', () => {
  it('aligns x and y independently to nearest target coordinates', () => {
    const result = alignFeaturePoints(
      { x: 10, y: 20 },
      [{ x: 0, y: 0 }],
      [{ x: 13, y: 25 }, { x: 11, y: 22 }],
      4,
      true,
    )
    expect(result.point).toEqual({ x: 11, y: 22 })
    expect(result.guides).toEqual([
      { axis: 'x', from: { x: 11, y: 20 }, to: { x: 11, y: 22 } },
      { axis: 'y', from: { x: 10, y: 22 }, to: { x: 11, y: 22 } },
    ])
    expect(result.snapped).toBe(true)
  })

  it('keeps guides visible while Ctrl disables coordinate snapping', () => {
    const result = alignFeaturePoints(
      { x: 10, y: 20 },
      [{ x: 0, y: 0 }],
      [{ x: 12, y: 18 }],
      3,
      false,
    )
    expect(result.point).toEqual({ x: 10, y: 20 })
    expect(result.guides).toEqual([
      { axis: 'x', from: { x: 10, y: 20 }, to: { x: 12, y: 18 } },
      { axis: 'y', from: { x: 10, y: 20 }, to: { x: 12, y: 18 } },
    ])
    expect(result.snapped).toBe(false)
  })

  it('supports multiple moving feature points and ignores out-of-range targets', () => {
    const result = alignFeaturePoints(
      { x: 100, y: 100 },
      [{ x: -10, y: 0 }, { x: 10, y: 0 }],
      [{ x: 89, y: 160 }, { x: 111, y: 90 }, { x: 500, y: 500 }],
      2,
      true,
    )
    expect(result.point).toEqual({ x: 99, y: 100 })
    expect(result.guides).toEqual([
      { axis: 'x', from: { x: 89, y: 100 }, to: { x: 89, y: 160 } },
    ])
  })
})

describe('nodeAlignmentPoints', () => {
  const base = { id: 'n', label: 'N', x: 40, y: 60 }

  it('uses center and four poles for circles and ellipses', () => {
    for (const shape of ['circle', 'ellipse'] as const) {
      const features = nodeAlignmentPoints({ ...base, shape, width: 40, height: 20 })
      expect(features).toHaveLength(5)
      expect(features).toContainEqual({ x: 40, y: 60 })
      expect(features).toContainEqual({ x: 40, y: 50 })
      expect(features).toContainEqual({ x: 60, y: 60 })
    }
  })

  it('uses only polygon vertices plus center for polygonal nodes', () => {
    const features = nodeAlignmentPoints({ ...base, shape: 'triangle' })
    expect(features).toHaveLength(4)
    expect(features[0]).toEqual({ x: 40, y: 60 })
  })
})
