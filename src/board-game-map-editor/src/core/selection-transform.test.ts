import { describe, expect, it } from 'vitest'
import type { BoardMap, Selection } from '../types/map'
import { createEmptyMap } from './document'
import {
  indexSelectionSource,
  restoreSelectionGeometry,
  rotateSelection,
  scaleSelection,
  selectionBounds,
  selectedGeometryRefs,
  transformableEdgeIds,
  transformableGeometryRefs,
} from './selection-transform'
import { freeEndpoint, nodeEndpoint } from './endpoints'

function selectionOf(lines: string[]): Selection {
  return { nodes: [], edges: [], lines, measurements: [] }
}

function mapWithLines() {
  const map = createEmptyMap('selection transform')
  map.lines = [
    {
      id: 'l1',
      from: freeEndpoint({ x: 0, y: 0 }),
      to: freeEndpoint({ x: 200, y: 0 }),
      route: { type: 'polyline', points: [{ x: 100, y: 60 }] },
    },
    {
      id: 'l2',
      from: freeEndpoint({ x: 300, y: 0 }),
      to: freeEndpoint({ x: 500, y: 0 }),
      route: { type: 'straight', points: [] },
    },
  ]
  return map
}

describe('selection transform', () => {
  it('includes selected lines in bounds', () => {
    expect(selectionBounds(mapWithLines(), selectionOf(['l1', 'l2']))).toEqual({
      minX: 0,
      minY: 0,
      maxX: 500,
      maxY: 60,
    })
  })

  it('scales lines around an anchor', () => {
    const map = mapWithLines()
    scaleSelection(map, selectionOf(['l1']), 2, { x: 0, y: 0 })
    expect(map.lines[0].from).toEqual(freeEndpoint({ x: 0, y: 0 }))
    expect(map.lines[0].to).toEqual(freeEndpoint({ x: 400, y: 0 }))
    expect(map.lines[0].route.points[0]).toEqual({ x: 200, y: 120 })
    expect(map.lines[1]).toEqual(mapWithLines().lines[1])
  })

  it('rotates lines around an anchor', () => {
    const map = mapWithLines()
    rotateSelection(map, selectionOf(['l1']), 90, { x: 0, y: 0 })
    const from = map.lines[0].from
    const to = map.lines[0].to
    if (from.kind !== 'free' || to.kind !== 'free') {
      throw new Error('expected free endpoints')
    }
    expect(from.point.x).toBeCloseTo(0, 6)
    expect(from.point.y).toBeCloseTo(0, 6)
    expect(to.point.x).toBeCloseTo(0, 6)
    expect(to.point.y).toBeCloseTo(200, 6)
    expect(map.lines[0].route.points[0].x).toBeCloseTo(-60, 6)
    expect(map.lines[0].route.points[0].y).toBeCloseTo(100, 6)
  })

  it('restores selected geometry from a snapshot', () => {
    const source = mapWithLines()
    const live = mapWithLines()
    scaleSelection(live, selectionOf(['l1']), 2, { x: 0, y: 0 })
    restoreSelectionGeometry(source, live, selectionOf(['l1']))
    expect(live.lines[0]).toEqual(source.lines[0])
  })

  it('is idempotent across repeated restore + transform frames', () => {
    const map = createEmptyMap('multi frame')
    map.nodes = [
      {
        id: 'a',
        label: 'A',
        x: 0,
        y: 0,
        textStyles: { label: { offset: { x: 5, y: 3 } } },
      },
      { id: 'b', label: 'B', x: 100, y: 0 },
    ]
    map.edges = [
      {
        id: 'inner',
        from: nodeEndpoint('a'),
        to: nodeEndpoint('b'),
        route: { type: 'polyline', points: [{ x: 50, y: 20 }] },
      },
    ]
    map.lines = [
      {
        id: 'l',
        from: freeEndpoint({ x: 0, y: 50 }),
        to: freeEndpoint({ x: 100, y: 50 }),
        route: { type: 'straight', points: [] },
        textStyle: { fontSize: 12, offset: { x: 4, y: 2 } },
      },
    ]
    const selection: Selection = { nodes: ['a', 'b'], edges: [], lines: ['l'], measurements: [] }
    const source = JSON.parse(JSON.stringify(map)) as BoardMap
    const live = JSON.parse(JSON.stringify(map)) as BoardMap
    const index = indexSelectionSource(source)
    const refs = transformableGeometryRefs(live, selection)
    for (let frame = 0; frame < 3; frame += 1) {
      restoreSelectionGeometry(source, live, selection, index)
      scaleSelection(live, selection, 2, { x: 0, y: 0 }, refs)
    }
    expect(live.edges[0].route.points[0]).toEqual({ x: 100, y: 40 })
    expect(live.nodes[0].textStyles?.label?.offset).toEqual({ x: 10, y: 6 })
    expect(live.lines[0].textStyle?.offset).toEqual({ x: 8, y: 4 })
  })

  it('exposes only selected geometry refs', () => {
    const refs = selectedGeometryRefs(mapWithLines(), selectionOf(['l2']))
    expect(refs).toHaveLength(1)
    expect(refs[0]).toMatchObject({ kind: 'line-route', line: { id: 'l2' } })
  })

  it('includes internal edges when both endpoints are selected', () => {
    const map = createEmptyMap('internal edges')
    map.nodes = [
      { id: 'a', label: 'A', x: 0, y: 0 },
      { id: 'b', label: 'B', x: 100, y: 0 },
      { id: 'c', label: 'C', x: 200, y: 0 },
    ]
    map.edges = [
      {
        id: 'inner',
        from: nodeEndpoint('a'),
        to: nodeEndpoint('b'),
        route: { type: 'polyline', points: [{ x: 50, y: 20 }] },
      },
      {
        id: 'partial',
        from: nodeEndpoint('b'),
        to: nodeEndpoint('c'),
        route: { type: 'polyline', points: [{ x: 150, y: 20 }] },
      },
    ]
    const selection: Selection = { nodes: ['a', 'b'], edges: [], lines: [], measurements: [] }
    const refs = transformableGeometryRefs(map, selection)
    expect(refs.filter((ref) => ref.kind === 'edge-route')).toHaveLength(1)
    scaleSelection(map, selection, 2, { x: 0, y: 0 })
    expect(map.edges[0].route.points[0]).toEqual({ x: 100, y: 40 })
    expect(map.edges[1].route.points[0]).toEqual({ x: 150, y: 20 })
    expect(transformableEdgeIds(map, selection)).toEqual(new Set(['inner']))
  })
})
