import { describe, expect, it } from 'vitest'
import type { BoardMap, MapEdge, MapLine, MapNode } from '../types/map'
import { createEmptyMap } from './document'
import { buildTopology } from './topology'
import {
  edgeJunctionEndpoint,
  freeEndpoint,
  lineJunctionEndpoint,
  nodeEndpoint,
  visualNodeEndpoint,
} from './endpoints'

function node(id: string, x: number, y: number): MapNode {
  return { id, label: id, x, y }
}

function edge(
  id: string,
  from: MapEdge['from'],
  to: MapEdge['to'],
  patch: Partial<MapEdge> = {},
): MapEdge {
  return { id, from, to, route: { type: 'straight', points: [] }, ...patch }
}

function line(
  id: string,
  from: MapLine['from'],
  to: MapLine['to'],
  patch: Partial<MapLine> = {},
): MapLine {
  return { id, from, to, route: { type: 'straight', points: [] }, ...patch }
}

function mapOf(patch: Partial<BoardMap>): BoardMap {
  return { ...createEmptyMap('t'), ...patch }
}

describe('buildTopology', () => {
  it('keeps every node as a vertex', () => {
    const map = mapOf({ nodes: [node('a', 0, 0), node('b', 100, 0)] })
    const graph = buildTopology(map)
    expect(graph.nodes).toHaveLength(2)
    expect(graph.edges).toHaveLength(0)
    expect(graph.issues).toHaveLength(0)
  })

  it('turns a node-to-node edge into one graph edge', () => {
    const map = mapOf({
      nodes: [node('a', 0, 0), node('b', 100, 0)],
      edges: [edge('e1', nodeEndpoint('a'), nodeEndpoint('b'))],
    })
    const graph = buildTopology(map)
    expect(graph.edges).toHaveLength(1)
    expect(graph.edges[0]).toMatchObject({ edgeId: 'e1', kind: 'edge', directed: false })
  })

  it('keeps directed edges directed', () => {
    const map = mapOf({
      nodes: [node('a', 0, 0), node('b', 100, 0)],
      edges: [edge('e1', nodeEndpoint('a'), nodeEndpoint('b'), { directed: true })],
    })
    expect(buildTopology(map).edges[0].directed).toBe(true)
  })

  it('splits an edge at its junction and exposes a junction vertex', () => {
    const map = mapOf({
      nodes: [node('a', 0, 0), node('b', 200, 0)],
      edges: [
        edge('e1', nodeEndpoint('a'), nodeEndpoint('b'), {
          route: { type: 'polyline', points: [{ x: 100, y: 0 }] },
          junctions: [{ id: 'j1', pointIdx: 0 }],
        }),
      ],
    })
    const graph = buildTopology(map)
    expect(graph.junctions).toHaveLength(1)
    expect(graph.junctions[0].point).toEqual({ x: 100, y: 0 })
    expect(graph.nodes.filter((item) => item.type === 'junction')).toHaveLength(1)
    expect(graph.edges).toHaveLength(2)
    // 两段共用同一个 Junction 顶点
    expect(graph.edges[0].to).toBe(graph.edges[1].from)
  })

  it('lets another edge end on a shared junction', () => {
    const map = mapOf({
      nodes: [node('a', 0, 0), node('b', 200, 0), node('c', 100, 100)],
      edges: [
        edge('e1', nodeEndpoint('a'), nodeEndpoint('b'), {
          route: { type: 'polyline', points: [{ x: 100, y: 0 }] },
          junctions: [{ id: 'j1', pointIdx: 0 }],
        }),
        edge('e2', edgeJunctionEndpoint('e1', 'j1'), nodeEndpoint('c')),
      ],
    })
    const graph = buildTopology(map)
    const junction = graph.junctions[0]
    expect(junction.edgeIds.sort()).toEqual(['e1', 'e2'])
    const branch = graph.edges.find((item) => item.edgeId === 'e2')
    expect(branch).toBeTruthy()
    expect(branch?.from).toBe(junction.id)
  })

  it('orders bezier junctions by curve parameter', () => {
    const map = mapOf({
      nodes: [node('a', 0, 0), node('b', 200, 0)],
      edges: [
        edge('e1', nodeEndpoint('a'), nodeEndpoint('b'), {
          route: {
            type: 'bezier',
            points: [
              { x: 50, y: 100 },
              { x: 150, y: 100 },
            ],
          },
          junctions: [
            { id: 'late', pointIdx: 0, t: 0.8 },
            { id: 'early', pointIdx: 0, t: 0.2 },
          ],
        }),
      ],
    })
    const graph = buildTopology(map)
    expect(graph.edges).toHaveLength(3)
    const earlyId = graph.junctions.find((item) => item.junctionId === 'early')?.id
    expect(graph.edges[0].to).toBe(earlyId)
  })

  it('ignores lines and line junctions entirely', () => {
    const map = mapOf({
      nodes: [node('a', 0, 0)],
      lines: [
        line('l1', freeEndpoint({ x: 0, y: 0 }), freeEndpoint({ x: 100, y: 0 }), {
          route: { type: 'polyline', points: [{ x: 50, y: 0 }] },
          junctions: [{ id: 'j1', pointIdx: 0 }],
        }),
        line('l2', lineJunctionEndpoint('l1', 'j1'), visualNodeEndpoint('a')),
      ],
    })
    const graph = buildTopology(map)
    expect(graph.junctions).toHaveLength(0)
    expect(graph.edges).toHaveLength(0)
    expect(graph.nodes).toHaveLength(1)
  })

  it('reports edges with dangling node endpoints', () => {
    const map = mapOf({
      nodes: [node('a', 0, 0)],
      edges: [edge('e1', nodeEndpoint('a'), nodeEndpoint('missing'))],
    })
    const graph = buildTopology(map)
    expect(graph.issues.map((issue) => issue.code)).toContain('edge-junction-unresolved')
    expect(graph.edges).toHaveLength(0)
  })

  it('reports edges whose endpoint references a missing junction', () => {
    const map = mapOf({
      nodes: [node('a', 0, 0)],
      edges: [
        edge('e1', nodeEndpoint('a'), edgeJunctionEndpoint('ghost', 'j1')),
      ],
    })
    const graph = buildTopology(map)
    expect(graph.issues.length).toBeGreaterThan(0)
    expect(graph.edges).toHaveLength(0)
  })
})
