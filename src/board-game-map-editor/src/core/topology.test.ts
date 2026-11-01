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
