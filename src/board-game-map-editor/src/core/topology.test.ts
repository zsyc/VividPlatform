import { describe, expect, it } from 'vitest'
import { createEmptyMap } from './document'
import { buildTopology } from './topology'
import type { MapLine } from '../types/map'

function branchLine(
  id: string,
  props: Record<string, string | number>,
): MapLine {
  return {
    id,
    from: { x: 320, y: 120 },
    to: { x: 700, y: 300 },
    route: { type: 'straight', points: [] },
    role: 'branch',
    props,
  }
}

function baseMap() {
  const map = createEmptyMap('拓扑地图')
  map.nodes = [{ id: 'n1', label: '1', x: 700, y: 300 }]
  map.lines = [
    {
      id: 'main',
      from: { x: 100, y: 120 },
      to: { x: 620, y: 120 },
      route: { type: 'polyline', points: [{ x: 320, y: 120 }] },
    },
  ]
  return map
}

describe('buildTopology', () => {
  it('derives a junction and a node connection from a branch', () => {
    const map = baseMap()
    map.lines.push(
      branchLine('br', {
        branchFrom: 'main',
        branchTarget: 'line',
        branchIndex: 0,
        branchToType: 'node',
        branchToId: 'n1',
      }),
    )
    const graph = buildTopology(map)
    expect(graph.issues).toEqual([])
    expect(graph.junctions).toHaveLength(1)
    expect(graph.junctions[0]).toMatchObject({
      id: 'line:main:0',
      point: { x: 320, y: 120 },
      branchIds: ['br'],
    })
    expect(graph.connections).toEqual([
      {
        branchId: 'br',
        junctionId: 'line:main:0',
        target: { type: 'node', id: 'n1' },
      },
    ])
    expect(graph.nodes.map((node) => node.id)).toEqual(
      expect.arrayContaining([
        'node:n1',
        'line:main:from',
        'line:main:to',
        'junction:line:main:0',
      ]),
    )
    expect(graph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'line-edge:main:0',
          from: 'line:main:from',
          to: 'junction:line:main:0',
          kind: 'line',
        }),
        expect.objectContaining({
          id: 'line-edge:main:1',
          from: 'junction:line:main:0',
          to: 'line:main:to',
          kind: 'line',
        }),
        expect.objectContaining({
          id: 'branch:br',
          from: 'junction:line:main:0',
          to: 'node:n1',
          kind: 'branch',
        }),
      ]),
    )
  })

  it('supports a line endpoint connection and unbound branches', () => {
    const map = baseMap()
    map.lines.push(
      branchLine('br1', {
        branchFrom: 'main',
        branchTarget: 'line',
        branchIndex: 0,
        branchToType: 'line',
        branchToId: 'main',
        branchToEnd: 'to',
      }),
      branchLine('br2', {
        branchFrom: 'main',
        branchTarget: 'line',
        branchIndex: 0,
      }),
    )
    const graph = buildTopology(map)
    expect(graph.junctions).toHaveLength(1)
    expect(graph.junctions[0].branchIds).toEqual(['br1', 'br2'])
    expect(graph.connections[0].target).toEqual({
      type: 'line-end',
      id: 'main',
      end: 'to',
    })
    expect(graph.connections[1].target).toEqual({ type: 'unbound' })
  })

  it('reports missing sources and targets, and degrades targets to unbound', () => {
    const map = baseMap()
    map.lines.push(
      branchLine('missing-source', {
        branchFrom: 'main',
        branchTarget: 'line',
        branchIndex: 9,
      }),
      branchLine('missing-target', {
        branchFrom: 'main',
        branchTarget: 'line',
        branchIndex: 0,
        branchToType: 'node',
        branchToId: 'ghost',
      }),
      {
        id: 'no-meta',
        from: { x: 0, y: 0 },
        to: { x: 1, y: 1 },
        route: { type: 'straight', points: [] },
        role: 'branch',
      },
    )
    const graph = buildTopology(map)
    expect(graph.issues.map((issue) => issue.code)).toEqual([
      'branch-source-missing',
      'branch-target-missing',
      'branch-missing-source',
    ])
    expect(graph.connections.find((item) => item.branchId === 'missing-target')?.target).toEqual({
      type: 'unbound',
    })
  })
})

describe('buildTopology with MapEdge junctions', () => {
  function structuredMap() {
    const map = createEmptyMap('连线分支')
    map.nodes = [
      { id: 'a', label: 'A', x: 0, y: 0 },
      { id: 'b', label: 'B', x: 400, y: 0 },
      { id: 'c', label: 'C', x: 200, y: 200 },
      { id: 'd', label: 'D', x: 300, y: -200 },
    ]
    map.edges = [
      {
        id: 'ab',
        from: 'a',
        to: 'b',
        directed: true,
        route: {
          type: 'polyline',
          points: [
            { x: 100, y: 0 },
            { x: 250, y: 0 },
          ],
        },
        junctions: [
          {
            id: 'j1',
            pointIdx: 0,
            branches: [
              {
                lineId: 'to-c',
                target: { type: 'node', id: 'c' },
                direction: 'both',
              },
            ],
          },
          {
            id: 'j2',
            pointIdx: 1,
            branches: [
              {
                lineId: 'to-d',
                target: { type: 'node', id: 'd' },
                direction: 'forward',
              },
            ],
          },
        ],
      },
    ]
    map.lines = [
      {
        id: 'to-c',
        from: { x: 100, y: 0 },
        to: { x: 200, y: 200 },
        route: { type: 'straight', points: [] },
      },
      {
        id: 'to-d',
        from: { x: 250, y: 0 },
        to: { x: 300, y: -200 },
        route: { type: 'straight', points: [] },
      },
    ]
    return map
  }

  it('splits a directed edge at junctions in route order', () => {
    const graph = buildTopology(structuredMap())
    expect(graph.issues).toEqual([])
    expect(graph.junctions.map((junction) => junction.id)).toEqual([
      'edge:ab:j1',
      'edge:ab:j2',
    ])
    expect(graph.connections).toEqual([
      {
        branchId: 'to-c',
        junctionId: 'edge:ab:j1',
        target: { type: 'node', id: 'c' },
        direction: 'both',
      },
      {
        branchId: 'to-d',
        junctionId: 'edge:ab:j2',
        target: { type: 'node', id: 'd' },
        direction: 'forward',
      },
    ])
    expect(graph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'graph-edge:ab:0',
          from: 'node:a',
          to: 'junction:edge:ab:j1',
          kind: 'edge',
          directed: true,
        }),
        expect.objectContaining({
          id: 'graph-edge:ab:1',
          from: 'junction:edge:ab:j1',
          to: 'junction:edge:ab:j2',
          kind: 'edge',
          directed: true,
        }),
        expect.objectContaining({
          id: 'graph-edge:ab:2',
          from: 'junction:edge:ab:j2',
          to: 'node:b',
          kind: 'edge',
          directed: true,
        }),
        expect.objectContaining({
          id: 'branch:to-c',
          from: 'junction:edge:ab:j1',
          to: 'node:c',
          kind: 'branch',
          directed: false,
        }),
        expect.objectContaining({
          id: 'branch:to-d',
          from: 'junction:edge:ab:j2',
          to: 'node:d',
          kind: 'branch',
          directed: true,
        }),
      ]),
    )
    // 分支几何不能同时被当成独立线条链。
    expect(graph.nodes.map((node) => node.id)).not.toContain('line:to-c:from')
  })

  it('links two junctions and honours reverse direction', () => {
    const map = structuredMap()
    map.edges[0].directed = false
    map.edges[0].junctions?.[1].branches.push({
      lineId: 'link',
      target: { type: 'junction', id: 'j1', edgeId: 'ab' },
      direction: 'reverse',
    })
    map.lines.push({
      id: 'link',
      from: { x: 250, y: 0 },
      to: { x: 100, y: 0 },
      route: { type: 'straight', points: [] },
    })
    const graph = buildTopology(map)
    expect(graph.issues).toEqual([])
    const link = graph.edges.find((edge) => edge.id === 'branch:link')
    expect(link).toMatchObject({
      from: 'junction:edge:ab:j1',
      to: 'junction:edge:ab:j2',
      directed: true,
    })
    expect(graph.edges.find((edge) => edge.kind === 'edge')?.directed).toBe(false)
  })

  it('reports missing branch lines and invalid junction anchors', () => {
    const map = structuredMap()
    map.edges[0].junctions?.[0].branches.push({
      lineId: 'ghost-line',
      target: { type: 'node', id: 'c' },
      direction: 'both',
    })
    map.edges[0].junctions?.push({
      id: 'broken',
      pointIdx: 9,
      branches: [],
    })
    const graph = buildTopology(map)
    expect(graph.issues.map((issue) => issue.code)).toEqual([
      'branch-source-missing',
      'branch-line-missing',
    ])
    expect(
      graph.edges.some((edge) => edge.id === 'branch:ghost-line'),
    ).toBe(false)
  })
})

describe('legacy branch targeting a line corner', () => {
  it('splits the target line at the bound corner', () => {
    const map = createEmptyMap('corner target')
    map.lines = [
      {
        id: 'path',
        from: { x: 0, y: 0 },
        to: { x: 100, y: 0 },
        route: {
          type: 'polyline',
          points: [
            { x: 50, y: 0 },
            { x: 50, y: 50 },
          ],
        },
      },
      {
        id: 'other',
        from: { x: 0, y: 100 },
        to: { x: 100, y: 100 },
        route: { type: 'polyline', points: [{ x: 50, y: 100 }] },
      },
      {
        id: 'link',
        from: { x: 50, y: 100 },
        to: { x: 50, y: 50 },
        route: { type: 'straight', points: [] },
        role: 'branch',
        props: {
          branchFrom: 'other',
          branchTarget: 'line',
          branchIndex: 0,
          branchToType: 'line',
          branchToId: 'path',
          branchToIndex: 1,
        },
      },
    ]
    const graph = buildTopology(map)
    expect(graph.issues).toEqual([])
    expect(graph.junctions.map((junction) => junction.id)).toEqual(
      expect.arrayContaining(['line:other:0', 'line:path:1']),
    )
    expect(graph.connections).toEqual([
      {
        branchId: 'link',
        junctionId: 'line:other:0',
        target: { type: 'line-point', id: 'path', index: 1 },
      },
    ])
    expect(graph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'line-edge:path:0',
          from: 'line:path:from',
          to: 'junction:line:path:1',
          kind: 'line',
        }),
        expect.objectContaining({
          id: 'line-edge:path:1',
          from: 'junction:line:path:1',
          to: 'line:path:to',
          kind: 'line',
        }),
        expect.objectContaining({
          id: 'branch:link',
          from: 'junction:line:other:0',
          to: 'junction:line:path:1',
          kind: 'branch',
        }),
      ]),
    )
  })
})
