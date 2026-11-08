import { describe, expect, it } from 'vitest'
import { createEmptyMap } from './document'
import { mapContentBounds } from './fit'
import type { BackgroundImage } from '../types/ui'
import { freeEndpoint, nodeEndpoint } from './endpoints'

function background(): BackgroundImage {
  return {
    dataUrl: 'data:image/png;base64,xxx',
    x: 100,
    y: 50,
    width: 200,
    height: 100,
    name: 'bg.png',
  }
}

describe('mapContentBounds', () => {
  it('includes nodes, route controls, lines and measurements', () => {
    const map = createEmptyMap()
    map.nodes = [
      { id: 'a', label: '1', x: 0, y: 0, width: 20, height: 20 },
      { id: 'b', label: '2', x: 100, y: 0, width: 20, height: 20 },
    ]
    map.edges = [
      {
        id: 'e1',
        from: nodeEndpoint('a'),
        to: nodeEndpoint('b'),
        route: { type: 'polyline', points: [{ x: 50, y: -40 }] },
      },
    ]
    map.lines = [
      {
        id: 'l1',
        from: freeEndpoint({ x: 200, y: 200 }),
        to: freeEndpoint({ x: 240, y: 240 }),
        route: { type: 'straight', points: [] },
      },
    ]
    map.measurements = [
      {
        id: 'm1',
        type: 'length',
        points: [
          { x: -50, y: 0 },
          { x: -30, y: 0 },
        ],
        labelOffset: { x: 0, y: -20 },
      },
    ]
    expect(mapContentBounds(map, background())).toEqual({
      minX: -50,
      minY: -40,
      maxX: 240,
      maxY: 240,
    })
  })

  it('ignores the background when the map has content', () => {
    const map = createEmptyMap()
    map.nodes = [{ id: 'a', label: '1', x: 0, y: 0 }]
    const bounds = mapContentBounds(map, {
      ...background(),
      x: -1000,
      y: -1000,
    })
    expect(bounds).toEqual({ minX: -25, minY: -25, maxX: 25, maxY: 25 })
  })

  it('falls back to the background when the map is empty', () => {
    const bounds = mapContentBounds(createEmptyMap(), background())
    expect(bounds).toEqual({ minX: 100, minY: 50, maxX: 300, maxY: 150 })
  })

  it('returns null when there is neither content nor background', () => {
    expect(mapContentBounds(createEmptyMap(), null)).toBeNull()
  })
})

describe('mapContentBounds with area primitives', () => {
  it('uses area vertices instead of the default node box', () => {
    const map = createEmptyMap()
    map.nodes = [
      {
        id: 'area-1',
        label: 'A',
        // x/y 故意放在远离几何的位置：bounds 必须来自 points。
        x: 5000,
        y: 5000,
        primitive: 'area',
        points: [
          { x: -100, y: -50 },
          { x: 300, y: -50 },
          { x: 300, y: 200 },
          { x: -100, y: 200 },
        ],
      },
    ]
    expect(mapContentBounds(map, null)).toEqual({
      minX: -100,
      minY: -50,
      maxX: 300,
      maxY: 200,
    })
  })

  it('mixes areas with regular nodes', () => {
    const map = createEmptyMap()
    map.nodes = [
      { id: 'a', label: '1', x: -200, y: 0, width: 20, height: 20 },
      {
        id: 'area-1',
        label: 'A',
        x: 100,
        y: 100,
        primitive: 'area',
        points: [
          { x: 50, y: 50 },
          { x: 250, y: 150 },
        ],
      },
    ]
    const bounds = mapContentBounds(map, null)
    expect(bounds?.minX).toBe(-210)
    expect(bounds?.maxY).toBe(150)
  })
})
