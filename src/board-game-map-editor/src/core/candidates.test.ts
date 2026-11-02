import { describe, expect, it } from 'vitest'
import { sourcePointToWorld } from './candidates'
import type { BackgroundImage } from '../types/ui'

function background(overrides: Partial<BackgroundImage> = {}): BackgroundImage {
  return {
    dataUrl: 'data:image/jpeg;base64,AA==',
    width: 200,
    height: 100,
    name: 'board.jpg',
    x: 10,
    y: 20,
    ...overrides,
  }
}

describe('sourcePointToWorld', () => {
  it('maps source pixels onto the displayed background rectangle', () => {
    expect(sourcePointToWorld({ x: 0, y: 0 }, 100, 50, background())).toEqual({
      x: 10,
      y: 20,
    })
    expect(
      sourcePointToWorld({ x: 100, y: 50 }, 100, 50, background()),
    ).toEqual({ x: 210, y: 120 })
    expect(
      sourcePointToWorld({ x: 50, y: 25 }, 100, 50, background()),
    ).toEqual({ x: 110, y: 70 })
  })

  it('stretches with the background size independently of the source size', () => {
    const wide = background({ width: 400, height: 100 })
    expect(sourcePointToWorld({ x: 50, y: 25 }, 100, 50, wide)).toEqual({
      x: 210,
      y: 70,
    })
  })

  it('applies the background rotation around its centre', () => {
    const rotated = background({ rotation: 180 })
    const point = sourcePointToWorld({ x: 0, y: 0 }, 100, 50, rotated)
    expect(point.x).toBeCloseTo(210)
    expect(point.y).toBeCloseTo(120)
  })
})
