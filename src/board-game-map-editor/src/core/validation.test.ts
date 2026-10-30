import { describe, expect, it } from 'vitest'
import { createEmptyMap } from './document'
import { validateMap } from './validation'
import type { BoardMap, MapEdge, MapNode } from '../types/map'

function makeMap(nodes: MapNode[], edges: MapEdge[] = []): BoardMap {
  const map = createEmptyMap('测试地图')
  map.nodes = nodes
  map.edges = edges
  return map
}

function node(id: string, label: string, x = 0, y = 0): MapNode {
  return { id, label, x, y }
}

function edge(
  id: string,
  from: string,
  to: string,
  route: MapEdge['route'] = { type: 'straight', points: [] },
): MapEdge {
  return { id, from, to, route }
}

describe('validateMap', () => {
  it('passes a clean two-node map', () => {
    const result = validateMap(
      makeMap([node('a', '1'), node('b', '2')], [edge('e1', 'a', 'b')]),
    )
    expect(result.errors).toEqual([])
    expect(result.warnings).toEqual([])
  })

  it('reports edges that reference missing nodes', () => {
    const result = validateMap(
      makeMap([node('a', '1')], [edge('e1', 'a', 'ghost')]),
    )
    expect(result.errors.some((item) => item.code === 'missing-endpoint')).toBe(
      true,
    )
  })

  it('reports duplicate connection, duplicate label and isolated node', () => {
    const result = validateMap(
      makeMap(
        [node('a', '1'), node('b', '1'), node('c', '3')],
        [edge('e1', 'a', 'b'), edge('e2', 'b', 'a')],
      ),
    )
    expect(result.warnings.some((item) => item.code === 'duplicate-label')).toBe(
      true,
    )
    expect(
      result.warnings.some((item) => item.code === 'duplicate-connection'),
    ).toBe(true)
    expect(result.warnings.some((item) => item.code === 'isolated-node')).toBe(
      true,
    )
  })

  it('reports missing labels as warnings', () => {
    const result = validateMap(makeMap([node('a', '')]))
    expect(result.warnings.some((item) => item.code === 'missing-label')).toBe(
      true,
    )
    expect(result.errors).toEqual([])
  })

  it('reports non-finite coordinates as errors', () => {
    const result = validateMap(makeMap([node('a', '1', Number.NaN, 0)]))
    expect(
      result.errors.some((item) => item.code === 'invalid-node-coordinate'),
    ).toBe(true)
  })

  it('reports invalid shapes, sizes and polygon sides', () => {
    const result = validateMap(
      makeMap([
        { id: 'a', label: '1', x: 0, y: 0, shape: 'hexagon' as never },
        {
          id: 'b',
          label: '2',
          x: 0,
          y: 0,
          width: -5,
        },
        {
          id: 'c',
          label: '3',
          x: 0,
          y: 0,
          shape: 'polygon',
          sides: 20,
        },
      ]),
    )
    expect(
      result.errors.some((item) => item.code === 'invalid-node-shape'),
    ).toBe(true)
    expect(
      result.errors.some((item) => item.code === 'invalid-node-size'),
    ).toBe(true)
    expect(
      result.errors.some((item) => item.code === 'invalid-node-sides'),
    ).toBe(true)
  })

  it('accepts a valid polygon node', () => {
    const result = validateMap(
      makeMap([
        { id: 'a', label: '1', x: 0, y: 0, shape: 'polygon', width: 60, height: 60, sides: 6 },
      ]),
    )
    expect(result.errors).toEqual([])
  })

  it('reports invalid fill color and opacity', () => {
    const result = validateMap(
      makeMap([
        { id: 'a', label: '1', x: 0, y: 0, color: 'blue' },
        { id: 'b', label: '2', x: 0, y: 0, opacity: 1.2 },
      ]),
    )
    expect(
      result.errors.some((item) => item.code === 'invalid-node-color'),
    ).toBe(true)
    expect(
      result.errors.some((item) => item.code === 'invalid-node-opacity'),
    ).toBe(true)
  })

  it('accepts valid color and opacity', () => {
    const result = validateMap(
      makeMap([
        { id: 'a', label: '1', x: 0, y: 0, color: '#ff8800', opacity: 0.35 },
      ]),
    )
    expect(result.errors).toEqual([])
  })

  it('accepts valid stroke and showStroke', () => {
    const result = validateMap(
      makeMap([
        { id: 'a', label: '1', x: 0, y: 0, stroke: '#0f172a', showStroke: false },
      ]),
    )
    expect(result.errors).toEqual([])
  })

  it('reports an invalid node rotation', () => {
    const result = validateMap(
      makeMap([{ id: 'a', label: '1', x: 0, y: 0, rotation: Number.NaN }]),
    )
    expect(
      result.errors.some((item) => item.code === 'invalid-node-rotation'),
    ).toBe(true)
  })

  it('reports invalid stroke color and showStroke flag', () => {
    const result = validateMap(
      makeMap([
        { id: 'a', label: '1', x: 0, y: 0, stroke: 'blue' },
        { id: 'b', label: '2', x: 0, y: 0, showStroke: 'no' as never },
      ]),
    )
    expect(
      result.errors.some((item) => item.code === 'invalid-node-stroke'),
    ).toBe(true)
    expect(
      result.errors.some((item) => item.code === 'invalid-node-show-stroke'),
    ).toBe(true)
  })

  it('reports an invalid edge color and direction flag', () => {
    const badColor = validateMap(
      makeMap(
        [node('a', '1'), node('b', '2')],
        [
          { id: 'e1', from: 'a', to: 'b', route: { type: 'straight', points: [] }, color: 'red' },
        ],
      ),
    )
    expect(
      badColor.errors.some((item) => item.code === 'invalid-edge-color'),
    ).toBe(true)
    const badDir = validateMap(
      makeMap(
        [node('a', '1'), node('b', '2')],
        [
          { id: 'e1', from: 'a', to: 'b', route: { type: 'straight', points: [] }, directed: 'yes' as never },
        ],
      ),
    )
    expect(
      badDir.errors.some((item) => item.code === 'invalid-edge-directed'),
    ).toBe(true)
  })

  it('treats directed a→b and b→a as distinct connections', () => {
    const result = validateMap(
      makeMap(
        [node('a', '1'), node('b', '2')],
        [
          { id: 'e1', from: 'a', to: 'b', route: { type: 'straight', points: [] }, directed: true },
          { id: 'e2', from: 'b', to: 'a', route: { type: 'straight', points: [] }, directed: true },
        ],
      ),
    )
    expect(
      result.warnings.some((item) => item.code === 'duplicate-connection'),
    ).toBe(false)
  })

  it('still flags duplicate undirected connections', () => {
    const result = validateMap(
      makeMap(
        [node('a', '1'), node('b', '2')],
        [edge('e1', 'a', 'b'), edge('e2', 'b', 'a')],
      ),
    )
    expect(
      result.warnings.some((item) => item.code === 'duplicate-connection'),
    ).toBe(true)
  })

  it('validates standalone lines', () => {
    const map = createEmptyMap('线条地图')
    const route = { type: 'straight' as const, points: [] }
    map.lines = [
      { id: 'l1', from: { x: 0, y: 0 }, to: { x: 1, y: 1 }, route, startCap: 'star' as never },
      { id: 'l2', from: { x: 0, y: 0 }, to: { x: Number.NaN, y: 1 }, route },
      { id: 'l3', from: { x: 0, y: 0 }, to: { x: 1, y: 1 }, route, color: 'blue', width: -1 },
    ]
    const result = validateMap(map)
    expect(
      result.errors.some((item) => item.code === 'invalid-line-cap'),
    ).toBe(true)
    expect(
      result.errors.some((item) => item.code === 'invalid-line-point'),
    ).toBe(true)
    expect(
      result.errors.some((item) => item.code === 'invalid-line-color'),
    ).toBe(true)
    expect(
      result.errors.some((item) => item.code === 'invalid-line-width'),
    ).toBe(true)
  })

  it('accepts valid standalone lines', () => {
    const map = createEmptyMap('线条地图')
    map.lines = [
      {
        id: 'l1',
        from: { x: 0, y: 0 },
        to: { x: 10, y: 10 },
        route: { type: 'polyline', points: [{ x: 5, y: 0 }], cornerRadius: 4 },
        startCap: 'dot',
        endCap: 'arrow',
        arrowStyle: 'open',
        arrowSize: 16,
        color: '#22c55e',
        width: 4,
        dash: 'dotted',
        opacity: 0.5,
      },
    ]
    expect(validateMap(map).errors).toEqual([])
  })

  it('reports an invalid dash field', () => {
    const map = createEmptyMap('线条地图')
    map.lines = [
      {
        id: 'l1',
        from: { x: 0, y: 0 },
        to: { x: 10, y: 10 },
        route: { type: 'straight', points: [] },
        dash: 'wavy' as never,
      },
    ]
    const result = validateMap(map)
    expect(
      result.errors.some((item) => item.code === 'invalid-line-dash'),
    ).toBe(true)
  })

  it('validates route shape rules shared by edges and lines', () => {
    const map = createEmptyMap('路线地图')
    map.lines = [
      {
        id: 'l1',
        from: { x: 0, y: 0 },
        to: { x: 10, y: 10 },
        route: { type: 'bezier', points: [{ x: 5, y: 5 }] },
      },
      {
        id: 'l2',
        from: { x: 0, y: 0 },
        to: { x: 10, y: 10 },
        route: { type: 'polyline', points: [] },
      },
    ]
    const result = validateMap(map)
    expect(
      result.errors.some((item) => item.code === 'bezier-point-count'),
    ).toBe(true)
    expect(
      result.errors.some((item) => item.code === 'polyline-without-points'),
    ).toBe(true)
  })

  it('validates measurements', () => {
    const map = createEmptyMap('测量地图')
    map.measurements = [
      { id: 'm1', type: 'length', points: [{ x: 0, y: 0 }], labelOffset: { x: 0, y: 0 } },
      { id: 'm2', type: 'angle', points: [{ x: 0, y: 0 }, { x: 1, y: Number.NaN }, { x: 1, y: 1 }], labelOffset: { x: 0, y: 0 } },
      { id: 'm3', type: 'radius' as never, points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], labelOffset: { x: 0, y: 0 } },
    ]
    const result = validateMap(map)
    expect(
      result.errors.some((item) => item.code === 'invalid-measurement-points'),
    ).toBe(true)
    expect(
      result.errors.some((item) => item.code === 'invalid-measurement-type'),
    ).toBe(true)
  })

  it('accepts valid measurements', () => {
    const map = createEmptyMap('测量地图')
    map.measurements = [
      {
        id: 'm1',
        type: 'length',
        points: [
          { x: 0, y: 0 },
          { x: 50, y: 0 },
        ],
        labelOffset: { x: 0, y: 0 },
      },
    ]
    expect(validateMap(map).errors).toEqual([])
  })

  it('reports invalid control points and wrong bezier count', () => {
    const invalidPoint = validateMap(
      makeMap(
        [node('a', '1'), node('b', '2')],
        [
          edge('e1', 'a', 'b', {
            type: 'polyline',
            points: [{ x: Number.NaN, y: 10 }],
          }),
        ],
      ),
    )
    expect(
      invalidPoint.errors.some((item) => item.code === 'invalid-route-point'),
    ).toBe(true)

    const wrongBezier = validateMap(
      makeMap(
        [node('a', '1'), node('b', '2')],
        [
          edge('e1', 'a', 'b', {
            type: 'bezier',
            points: [{ x: 10, y: 10 }],
          }),
        ],
      ),
    )
    expect(
      wrongBezier.errors.some((item) => item.code === 'bezier-point-count'),
    ).toBe(true)
  })

  it('warns about hidden control points on a straight route', () => {
    const result = validateMap(
      makeMap(
        [node('a', '1'), node('b', '2')],
        [
          edge('e1', 'a', 'b', {
            type: 'straight',
            points: [{ x: 10, y: 10 }],
          }),
        ],
      ),
    )
    expect(
      result.errors.some((item) => item.code === 'unused-route-points'),
    ).toBe(true)
  })

  it('reports duplicate node and edge ids as errors', () => {
    const result = validateMap(
      makeMap(
        [node('a', '1'), node('a', '2')],
        [edge('e1', 'a', 'a'), edge('e1', 'a', 'a')],
      ),
    )
    expect(
      result.errors.filter((item) => item.code === 'duplicate-node-id'),
    ).toHaveLength(1)
    expect(
      result.errors.filter((item) => item.code === 'duplicate-edge-id'),
    ).toHaveLength(1)
  })
})
