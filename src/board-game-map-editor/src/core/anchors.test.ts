import { describe, expect, it } from 'vitest'
import type { BoardMap, MapEdge, MapLine } from '../types/map'
import { createEmptyMap } from './document'
import {
  findEdgeAnchor,
  findLineAnchor,
  materializeEdgeJunction,
  materializeLineJunction,
  projectOnSegment,
} from './anchors'
import { freeEndpoint, nodeEndpoint } from './endpoints'

function mapOf(patch: Partial<BoardMap>): BoardMap {
  return { ...createEmptyMap('anchors'), ...patch }
}

function line(id: string, patch: Partial<MapLine> = {}): MapLine {
  return {
    id,
    from: freeEndpoint({ x: 0, y: 0 }),
    to: freeEndpoint({ x: 200, y: 0 }),
    route: { type: 'straight', points: [] },
    ...patch,
  }
}

function edge(id: string, patch: Partial<MapEdge> = {}): MapEdge {
  return {
    id,
    from: nodeEndpoint('a'),
    to: nodeEndpoint('b'),
    route: { type: 'straight', points: [] },
    ...patch,
  }
}

describe('projectOnSegment', () => {
  it('projects inside the segment and clamps outside it', () => {
    expect(projectOnSegment({ x: 50, y: 10 }, { x: 0, y: 0 }, { x: 100, y: 0 })).toEqual({
      x: 50,
      y: 0,
    })
    expect(projectOnSegment({ x: -20, y: 5 }, { x: 0, y: 0 }, { x: 100, y: 0 })).toEqual({
      x: 0,
      y: 0,
    })
  })
})

describe('findLineAnchor / findEdgeAnchor', () => {
  it('ignores geometry outside the threshold', () => {
    const map = mapOf({ lines: [line('l1')] })
    expect(findLineAnchor(map, { x: 100, y: 200 }, 20)).toBeNull()
  })

  it('returns the projected point on the nearest segment', () => {
    const map = mapOf({ lines: [line('l1')] })
    const hit = findLineAnchor(map, { x: 100, y: 8 }, 20)
    expect(hit?.line.id).toBe('l1')
    expect(hit?.point).toEqual({ x: 100, y: 0 })
  })
})

describe('materializeLineJunction', () => {
  it('inserts a route point and creates a junction on a polyline', () => {
    const map = mapOf({
      lines: [line('l1', { route: { type: 'polyline', points: [{ x: 100, y: 0 }] } })],
    })
    const endpoint = materializeLineJunction(map, { x: 50, y: 0 }, 10)
    expect(endpoint).toMatchObject({ kind: 'line-junction', lineId: 'l1' })
    const target = map.lines[0]
    expect(target.route.points).toEqual([
      { x: 50, y: 0 },
      { x: 100, y: 0 },
    ])
    expect(target.junctions).toHaveLength(1)
    expect(target.junctions?.[0].pointIdx).toBe(0)
  })

  it('reuses a nearby junction instead of adding a duplicate', () => {
    const map = mapOf({
      lines: [
        line('l1', {
          route: { type: 'polyline', points: [{ x: 100, y: 0 }] },
          junctions: [{ id: 'j1', pointIdx: 0 }],
        }),
      ],
    })
    const endpoint = materializeLineJunction(map, { x: 102, y: 3 }, 10)
    expect(endpoint).toMatchObject({ lineId: 'l1', junctionId: 'j1' })
    expect(map.lines[0].junctions).toHaveLength(1)
    expect(map.lines[0].route.points).toHaveLength(1)
  })

  it('anchors a bezier line by curve parameter', () => {
    const map = mapOf({
      lines: [
        line('l1', {
          from: freeEndpoint({ x: 0, y: 0 }),
          to: freeEndpoint({ x: 200, y: 0 }),
          route: {
            type: 'bezier',
            points: [
              { x: 60, y: 100 },
              { x: 140, y: 100 },
            ],
          },
        }),
      ],
    })
    const endpoint = materializeLineJunction(map, { x: 100, y: 75 }, 10)
    expect(endpoint).toMatchObject({ lineId: 'l1' })
    expect(map.lines[0].junctions?.[0].t).toBeCloseTo(0.5, 1)
  })

  it('returns null when the point is not near any line', () => {
    const map = mapOf({ lines: [line('l1')] })
    expect(materializeLineJunction(map, { x: 0, y: 500 }, 10)).toBeNull()
  })
})

describe('materializeEdgeJunction', () => {
  it('creates a junction on an edge and keeps indices ordered', () => {
    const map = mapOf({
      nodes: [
        { id: 'a', label: 'a', x: 0, y: 0 },
        { id: 'b', label: 'b', x: 200, y: 0 },
      ],
      edges: [
        edge('e1', {
          route: { type: 'polyline', points: [{ x: 100, y: 0 }] },
          junctions: [{ id: 'existing', pointIdx: 0 }],
        }),
      ],
    })
    const endpoint = materializeEdgeJunction(map, { x: 50, y: 0 }, 10)
    expect(endpoint).toMatchObject({ kind: 'edge-junction', edgeId: 'e1' })
    const target = map.edges[0]
    expect(target.route.points).toHaveLength(2)
    const existing = target.junctions?.find((item) => item.id === 'existing')
    expect(existing?.pointIdx).toBe(1)
  })

  it('returns null when the point is far from every edge', () => {
    const map = mapOf({
      nodes: [
        { id: 'a', label: 'a', x: 0, y: 0 },
        { id: 'b', label: 'b', x: 200, y: 0 },
      ],
      edges: [edge('e1')],
    })
    expect(materializeEdgeJunction(map, { x: 100, y: 400 }, 10)).toBeNull()
    expect(findEdgeAnchor(map, { x: 100, y: 400 }, 10)).toBeNull()
  })
})
