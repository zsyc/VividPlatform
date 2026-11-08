import { describe, expect, it } from 'vitest'
import type { BoardMap, MapEdge, MapLine } from '../types/map'
import { createEmptyMap } from './document'
import { detectAnchorCycles } from './anchor-dependencies'
import {
  edgeJunctionEndpoint,
  freeEndpoint,
  lineJunctionEndpoint,
  nodeEndpoint,
} from './endpoints'

function edge(
  id: string,
  from: MapEdge['from'],
  to: MapEdge['to'],
  junctionId?: string,
): MapEdge {
  return {
    id,
    from,
    to,
    route:
      junctionId === undefined
        ? { type: 'straight', points: [] }
        : { type: 'polyline', points: [{ x: 100, y: 0 }] },
    ...(junctionId === undefined
      ? {}
      : { junctions: [{ id: junctionId, pointIdx: 0 }] }),
  }
}

function line(
  id: string,
  from: MapLine['from'],
  to: MapLine['to'],
  junctionId?: string,
): MapLine {
  return {
    id,
    from,
    to,
    route:
      junctionId === undefined
        ? { type: 'straight', points: [] }
        : { type: 'polyline', points: [{ x: 100, y: 0 }] },
    ...(junctionId === undefined
      ? {}
      : { junctions: [{ id: junctionId, pointIdx: 0 }] }),
  }
}

function mapOf(patch: Partial<BoardMap>): BoardMap {
  return { ...createEmptyMap('t'), ...patch }
}

describe('detectAnchorCycles', () => {
  it('accepts a chain of junction references', () => {
    const map = mapOf({
      nodes: [
        { id: 'a', label: 'a', x: 0, y: 0 },
        { id: 'b', label: 'b', x: 200, y: 0 },
      ],
      edges: [
        edge('e1', nodeEndpoint('a'), edgeJunctionEndpoint('e2', 'j2'), 'j1'),
        edge('e2', nodeEndpoint('b'), nodeEndpoint('a'), 'j2'),
      ],
    })
    expect(detectAnchorCycles(map)).toEqual([])
  })

  it('rejects an edge that references its own junction', () => {
    const map = mapOf({
      nodes: [{ id: 'a', label: 'a', x: 0, y: 0 }],
      edges: [edge('e1', nodeEndpoint('a'), edgeJunctionEndpoint('e1', 'j1'), 'j1')],
    })
    expect(detectAnchorCycles(map)).toHaveLength(1)
  })

  it('rejects a two-edge junction cycle', () => {
    const map = mapOf({
      nodes: [{ id: 'a', label: 'a', x: 0, y: 0 }],
      edges: [
        edge('e1', edgeJunctionEndpoint('e2', 'j2'), nodeEndpoint('a'), 'j1'),
        edge('e2', edgeJunctionEndpoint('e1', 'j1'), nodeEndpoint('a'), 'j2'),
      ],
    })
    expect(detectAnchorCycles(map).length).toBeGreaterThan(0)
  })

  it('rejects a line-junction cycle', () => {
    const map = mapOf({
      lines: [
        line('l1', lineJunctionEndpoint('l2', 'j2'), freeEndpoint({ x: 100, y: 0 }), 'j1'),
        line('l2', lineJunctionEndpoint('l1', 'j1'), freeEndpoint({ x: 0, y: 100 }), 'j2'),
      ],
    })
    expect(detectAnchorCycles(map).length).toBeGreaterThan(0)
  })

  it('does not treat visual node anchoring as a dependency cycle', () => {
    const map = mapOf({
      nodes: [{ id: 'a', label: 'a', x: 0, y: 0 }],
      lines: [
        line('l1', { kind: 'node', nodeId: 'a' }, freeEndpoint({ x: 10, y: 10 })),
      ],
    })
    expect(detectAnchorCycles(map)).toEqual([])
  })

  it('ignores plain topology cycles', () => {
    const map = mapOf({
      nodes: [
        { id: 'a', label: 'a', x: 0, y: 0 },
        { id: 'b', label: 'b', x: 100, y: 0 },
      ],
      edges: [
        edge('e1', nodeEndpoint('a'), nodeEndpoint('b')),
        edge('e2', nodeEndpoint('b'), nodeEndpoint('a')),
      ],
    })
    expect(detectAnchorCycles(map)).toEqual([])
  })
})
