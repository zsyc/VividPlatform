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
      result.warnings.some((item) => item.code === 'unused-route-points'),
    ).toBe(true)
    expect(result.errors).toEqual([])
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
