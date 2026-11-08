import { describe, expect, it } from 'vitest'
import { createEmptyMap } from './document'
import { boxSelect, resolveEmptyClick } from './boxselect'
import type { BoardMap } from '../types/map'
import { freeEndpoint, nodeEndpoint } from './endpoints'

function sampleDoc(): BoardMap {
  const map = createEmptyMap('框选测试')
  map.nodes = [
    { id: 'n1', label: '1', x: 10, y: 10 },
    { id: 'n2', label: '2', x: 30, y: 10 },
    { id: 'n3', label: '3', x: 100, y: 100 },
  ]
  map.edges = [
    {
      id: 'e1',
      from: nodeEndpoint('n1'),
      to: nodeEndpoint('n2'),
      route: { type: 'straight', points: [] },
    },
  ]
  map.lines = [
    {
      id: 'l1',
      from: freeEndpoint({ x: 15, y: 5 }),
      to: freeEndpoint({ x: 25, y: 15 }),
      route: { type: 'straight', points: [] },
    },
  ]
  map.measurements = [
    {
      id: 'm1',
      type: 'length',
      points: [
        { x: 20, y: 5 },
        { x: 20, y: 20 },
      ],
      labelOffset: { x: 0, y: 0 },
    },
  ]
  return map
}

describe('boxSelect', () => {
  it('selects nodes, lines and edges inside the box', () => {
    const result = boxSelect(sampleDoc(), { minX: 0, minY: 0, maxX: 40, maxY: 40 })
    expect(result.nodes).toEqual(['n1', 'n2'])
    expect(result.lines).toEqual(['l1'])
    // e1 的两个端点 n1、n2 都在框内
    expect(result.edges).toEqual(['e1'])
  })

  it('does not select a node outside the box', () => {
    const result = boxSelect(sampleDoc(), { minX: 0, minY: 0, maxX: 40, maxY: 40 })
    expect(result.nodes).not.toContain('n3')
  })

  it('selects a line when only one endpoint is inside', () => {
    const map = sampleDoc()
    map.lines = [
      {
        id: 'l-outer',
        from: freeEndpoint({ x: 10, y: 10 }),
        to: freeEndpoint({ x: 500, y: 500 }),
        route: { type: 'straight', points: [] },
      },
    ]
    const result = boxSelect(map, { minX: 0, minY: 0, maxX: 40, maxY: 40 })
    expect(result.lines).toEqual(['l-outer'])
  })

  it('selects a line that crosses the box even when both endpoints are outside', () => {
    const map = sampleDoc()
    map.lines = [
      {
        id: 'l-cross',
        from: freeEndpoint({ x: -100, y: 20 }),
        to: freeEndpoint({ x: 200, y: 20 }),
        route: { type: 'straight', points: [] },
      },
    ]
    const result = boxSelect(map, { minX: 0, minY: 0, maxX: 40, maxY: 40 })
    expect(result.lines).toEqual(['l-cross'])
  })

  it('returns empty arrays for an empty box', () => {
    expect(boxSelect(sampleDoc(), { minX: 999, minY: 999, maxX: 1000, maxY: 1000 })).toEqual({
      nodes: [],
      lines: [],
      edges: [],
      measurements: [],
    })
  })

  it('selects measurements only in measurement mode', () => {
    const result = boxSelect(
      sampleDoc(),
      { minX: 0, minY: 0, maxX: 40, maxY: 40 },
      { mode: 'measurements' },
    )
    expect(result.measurements).toEqual(['m1'])
    expect(result.nodes).toEqual([])
    expect(result.lines).toEqual([])
    expect(result.edges).toEqual([])
  })
})

describe('resolveEmptyClick', () => {
  it('creates whenever edit mode is on, even with a selection', () => {
    expect(resolveEmptyClick(true, false)).toBe('create')
    expect(resolveEmptyClick(true, true)).toBe('create')
  })

  it('deselects when edit mode is off and something is selected', () => {
    expect(resolveEmptyClick(false, true)).toBe('deselect')
  })

  it('does nothing when edit mode is off and nothing is selected', () => {
    expect(resolveEmptyClick(false, false)).toBe('none')
  })
})

describe('boxSelect geometry adapters', () => {
  it('selects a large area when the box intersects its polygon even if the center is outside', () => {
    const map = createEmptyMap('area box')
    map.nodes = [
      {
        id: 'area',
        label: 'A',
        x: 500,
        y: 500,
        primitive: 'area',
        points: [
          { x: 0, y: 0 },
          { x: 200, y: 0 },
          { x: 200, y: 200 },
          { x: 0, y: 200 },
        ],
      },
    ]
    const result = boxSelect(map, { minX: 10, minY: 10, maxX: 40, maxY: 40 })
    expect(result.nodes).toEqual(['area'])
  })

  it('selects a polyline when only its middle segment crosses the box', () => {
    const map = createEmptyMap('polyline box')
    map.lines = [
      {
        id: 'l',
        from: freeEndpoint({ x: -100, y: 100 }),
        to: freeEndpoint({ x: 200, y: 100 }),
        route: { type: 'polyline', points: [{ x: 20, y: 20 }] },
      },
    ]
    const result = boxSelect(map, { minX: 0, minY: 0, maxX: 40, maxY: 50 })
    expect(result.lines).toEqual(['l'])
  })
})
