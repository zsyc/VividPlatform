import { describe, expect, it } from 'vitest'
import { isReactive, reactive } from 'vue'
import {
  cloneMap,
  connectionIdentity,
  connectionKey,
  createEmptyMap,
  findUndirectedEdge,
  hasConnection,
  makeId,
  mapContentKey,
  nextNodeLabel,
  orientEdge,
  reverseEdge,
  reverseRouteShape,
  roundCoord,
  withoutSelection,
} from './document'
import type { MapEdge, MapNode } from '../types/map'
import {
  edgeJunctionEndpoint,
  freeEndpoint,
  lineJunctionEndpoint,
  nodeEndpoint,
} from './endpoints'

function node(id: string, label: string): MapNode {
  return { id, label, x: 0, y: 0 }
}

describe('createEmptyMap', () => {
  it('creates a versioned empty document', () => {
    const map = createEmptyMap()
    expect(map.schemaVersion).toBe(7)
    expect(map.title).toBe('未命名地图')
    expect(map.nodes).toEqual([])
    expect(map.edges).toEqual([])
    expect(Number.isNaN(Date.parse(map.createdAt))).toBe(false)
    expect(Number.isNaN(Date.parse(map.updatedAt))).toBe(false)
  })
})

describe('cloneMap', () => {
  it('clones reactive Vue state without throwing and returns a detached object', () => {
    const map = reactive(createEmptyMap('响应式地图'))
    map.nodes.push(node('a', '1'))
    const cloned = cloneMap(map)
    expect(isReactive(cloned)).toBe(false)
    expect(cloned.nodes).toEqual(map.nodes)
    cloned.nodes[0].x = 99
    expect(map.nodes[0].x).toBe(0)
  })
})

describe('nextNodeLabel', () => {
  it('returns the smallest unused positive integer', () => {
    expect(
      nextNodeLabel([node('a', '1'), node('b', '2'), node('c', '4')]),
    ).toBe('3')
  })

  it('ignores non-numeric labels', () => {
    expect(nextNodeLabel([node('a', '起点'), node('b', '')])).toBe('1')
  })

  it('treats zero-padded numbers as occupied', () => {
    expect(nextNodeLabel([node('a', '01'), node('b', '3')])).toBe('2')
  })
})

describe('connections', () => {
  it('uses an order-independent key', () => {
    expect(connectionKey('a', 'b')).toBe(connectionKey('b', 'a'))
  })

  it('detects a connection in both directions', () => {
    const map = createEmptyMap()
    map.edges.push({
      id: 'e1',
      from: nodeEndpoint('a'),
      to: nodeEndpoint('b'),
      route: { type: 'straight', points: [] },
    })
    expect(hasConnection(map, nodeEndpoint('a'), nodeEndpoint('b'))).toBe(true)
    expect(hasConnection(map, nodeEndpoint('b'), nodeEndpoint('a'))).toBe(true)
    expect(hasConnection(map, nodeEndpoint('a'), nodeEndpoint('c'))).toBe(false)
  })

  it('treats directed connections as one-way', () => {
    const map = createEmptyMap()
    map.edges.push({
      id: 'e1',
      from: nodeEndpoint('a'),
      to: nodeEndpoint('b'),
      route: { type: 'straight', points: [] },
      directed: true,
    })
    expect(hasConnection(map, nodeEndpoint('a'), nodeEndpoint('b'), true)).toBe(true)
    expect(hasConnection(map, nodeEndpoint('b'), nodeEndpoint('a'), true)).toBe(false)
    // 无向查询：只要存在任意连接都算有
    expect(hasConnection(map, nodeEndpoint('a'), nodeEndpoint('b'))).toBe(true)
    expect(hasConnection(map, nodeEndpoint('b'), nodeEndpoint('a'))).toBe(true)
  })

  it('keys directed edges by direction and undirected edges by pair', () => {
    const undirectedAtoB: MapEdge = {
      id: 'e1',
      from: nodeEndpoint('a'),
      to: nodeEndpoint('b'),
      route: { type: 'straight', points: [] },
    }
    const undirectedBtoA: MapEdge = {
      id: 'e2',
      from: nodeEndpoint('b'),
      to: nodeEndpoint('a'),
      route: { type: 'straight', points: [] },
    }
    const directedAtoB: MapEdge = {
      ...undirectedAtoB,
      id: 'e3',
      directed: true,
    }
    const directedBtoA: MapEdge = {
      ...undirectedBtoA,
      id: 'e4',
      directed: true,
    }
    expect(connectionIdentity(undirectedAtoB)).toBe(
      connectionIdentity(undirectedBtoA),
    )
    expect(connectionIdentity(directedAtoB)).not.toBe(
      connectionIdentity(directedBtoA),
    )
  })
})

describe('helpers', () => {
  it('generates prefixed ids', () => {
    expect(makeId('node')).toMatch(/^node-/)
    expect(makeId('edge')).toMatch(/^edge-/)
    expect(makeId('line')).toMatch(/^line-/)
    expect(makeId('measurement')).toMatch(/^measurement-/)
  })

  it('rounds coordinates to one decimal', () => {
    expect(roundCoord(1.24)).toBe(1.2)
    expect(roundCoord(-1.26)).toBe(-1.3)
  })

  it('ignores updatedAt in content comparison', () => {
    const a = createEmptyMap('同名')
    const b = structuredClone(a)
    b.updatedAt = '2030-01-01T00:00:00.000Z'
    expect(mapContentKey(a)).toBe(mapContentKey(b))
  })
})

describe('directed connection helpers', () => {
  const base = (): MapEdge => ({
    id: 'e1',
    from: nodeEndpoint('a'),
    to: nodeEndpoint('b'),
    route: {
      type: 'polyline',
      points: [
        { x: 10, y: 0 },
        { x: 20, y: 0 },
      ],
      cornerRadius: 6,
    },
  })

  it('finds an existing undirected edge regardless of direction', () => {
    const map = createEmptyMap()
    const edge = base()
    map.edges = [edge]
    expect(findUndirectedEdge(map, nodeEndpoint('b'), nodeEndpoint('a'))?.id).toBe('e1')
    edge.directed = true
    expect(findUndirectedEdge(map, nodeEndpoint('a'), nodeEndpoint('b'))).toBeUndefined()
  })

  it('ignores undirected edges in directed hasConnection lookups', () => {
    const map = createEmptyMap()
    map.edges = [base()]
    expect(hasConnection(map, nodeEndpoint('a'), nodeEndpoint('b'))).toBe(true)
    expect(hasConnection(map, nodeEndpoint('a'), nodeEndpoint('b'), true)).toBe(false)
    map.edges[0].directed = true
    expect(hasConnection(map, nodeEndpoint('a'), nodeEndpoint('b'), true)).toBe(true)
    expect(hasConnection(map, nodeEndpoint('b'), nodeEndpoint('a'), true)).toBe(false)
  })

  it('reverses route points and keeps the corner radius', () => {
    expect(reverseRouteShape(base().route)).toEqual({
      type: 'polyline',
      points: [
        { x: 20, y: 0 },
        { x: 10, y: 0 },
      ],
      cornerRadius: 6,
    })
  })

  it('orients an edge when converting an undirected link', () => {
    const edge = base()
    const oriented = orientEdge(edge, nodeEndpoint('b'), nodeEndpoint('a'))
    expect(oriented.from).toEqual(nodeEndpoint('b'))
    expect(oriented.to).toEqual(nodeEndpoint('a'))
    expect(oriented.route.points[0]).toEqual({ x: 20, y: 0 })
    expect(orientEdge(edge, nodeEndpoint('a'), nodeEndpoint('b'))).toBe(edge)
  })
})


describe('withoutSelection', () => {
  function sample() {
    const map = createEmptyMap()
    map.nodes = [node('a', '1'), node('b', '2'), node('c', '3')]
    map.edges = [
      { id: 'e1', from: nodeEndpoint('a'), to: nodeEndpoint('b'), route: { type: 'straight', points: [] } },
      { id: 'e2', from: nodeEndpoint('b'), to: nodeEndpoint('c'), route: { type: 'straight', points: [] } },
    ]
    map.lines = [
      {
        id: 'l1',
        from: freeEndpoint({ x: 0, y: 0 }),
        to: freeEndpoint({ x: 10, y: 0 }),
        route: { type: 'straight', points: [] },
      },
      {
        id: 'l2',
        from: freeEndpoint({ x: 0, y: 20 }),
        to: freeEndpoint({ x: 10, y: 20 }),
        route: { type: 'straight', points: [] },
      },
      {
        id: 'l3',
        from: freeEndpoint({ x: 0, y: 40 }),
        to: freeEndpoint({ x: 10, y: 40 }),
        route: { type: 'straight', points: [] },
      },
    ]
    map.measurements = [
      {
        id: 'm1',
        type: 'length',
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
        ],
        labelOffset: { x: 0, y: 0 },
      },
    ]
    return map
  }

  it('deletes every selected line when only lines are selected', () => {
    const next = withoutSelection(sample(), {
      nodes: [],
      edges: [],
      lines: ['l1', 'l2'],
      measurements: [],
    })
    expect(next.lines.map((line) => line.id)).toEqual(['l3'])
    expect(next.nodes).toHaveLength(3)
    expect(next.edges).toHaveLength(2)
  })

  it('deletes selected nodes together with their attached edges', () => {
    const next = withoutSelection(sample(), {
      nodes: ['a'],
      edges: [],
      lines: [],
      measurements: [],
    })
    expect(next.nodes.map((item) => item.id)).toEqual(['b', 'c'])
    expect(next.edges.map((edge) => edge.id)).toEqual(['e2'])
  })

  it('can delete a mixed selection in one pass without touching unrelated objects', () => {
    const next = withoutSelection(sample(), {
      nodes: ['c'],
      edges: ['e1'],
      lines: ['l2'],
      measurements: ['m1'],
    })
    expect(next.nodes.map((item) => item.id)).toEqual(['a', 'b'])
    expect(next.edges).toEqual([])
    expect(next.lines.map((line) => line.id)).toEqual(['l1', 'l3'])
    expect(next.measurements).toEqual([])
  })

  it('cascades edges that reference a deleted edge junction', () => {
    const map = sample()
    map.edges[0].route = { type: 'polyline', points: [{ x: 100, y: 0 }] }
    map.edges[0].junctions = [{ id: 'j1', pointIdx: 0 }]
    map.edges.push({
      id: 'branch',
      from: edgeJunctionEndpoint('e1', 'j1'),
      to: nodeEndpoint('c'),
      route: { type: 'straight', points: [] },
    })
    const next = withoutSelection(map, {
      nodes: [],
      edges: ['e1'],
      lines: [],
      measurements: [],
    })
    expect(next.edges.map((edge) => edge.id)).toEqual(['e2'])
  })

  it('releases a line that anchors to a deleted node', () => {
    const map = sample()
    map.lines[0] = {
      ...map.lines[0],
      from: { kind: 'node', nodeId: 'a' },
    }
    const next = withoutSelection(map, {
      nodes: ['a'],
      edges: [],
      lines: [],
      measurements: [],
    })
    expect(next.lines[0].from).toEqual(freeEndpoint({ x: 0, y: 0 }))
    expect(next.lines).toHaveLength(3)
  })

  it('releases lines that reference a deleted line junction', () => {
    const map = sample()
    map.lines[0].route = { type: 'polyline', points: [{ x: 5, y: 0 }] }
    map.lines[0].junctions = [{ id: 'j1', pointIdx: 0 }]
    map.lines.push({
      id: 'branch',
      from: lineJunctionEndpoint('l1', 'j1'),
      to: freeEndpoint({ x: 9, y: 9 }),
      route: { type: 'straight', points: [] },
    })
    const next = withoutSelection(map, {
      nodes: [],
      edges: [],
      lines: ['l1'],
      measurements: [],
    })
    // 线条分支保留，起点退回删除前的坐标。
    expect(next.lines.map((line) => line.id)).toEqual(['l2', 'l3', 'branch'])
    const branch = next.lines.find((line) => line.id === 'branch')
    expect(branch?.from).toEqual(freeEndpoint({ x: 5, y: 0 }))
  })
})

describe('reverseEdge', () => {
  it('remaps polyline junction indices when reversing', () => {
    const edge: MapEdge = {
      id: 'e1',
      from: nodeEndpoint('a'),
      to: nodeEndpoint('b'),
      route: { type: 'polyline', points: [{ x: 10, y: 0 }, { x: 20, y: 0 }] },
      junctions: [{ id: 'j1', pointIdx: 0 }],
    }
    const reversed = reverseEdge(edge)
    expect(reversed.junctions?.[0].pointIdx).toBe(1)
    expect(reversed.route.points[0]).toEqual({ x: 20, y: 0 })
  })

  it('mirrors bezier t when reversing', () => {
    const edge: MapEdge = {
      id: 'e1',
      from: nodeEndpoint('a'),
      to: nodeEndpoint('b'),
      route: {
        type: 'bezier',
        points: [
          { x: 10, y: 10 },
          { x: 20, y: 10 },
        ],
      },
      junctions: [{ id: 'j1', pointIdx: 0, t: 0.25 }],
    }
    const reversed = reverseEdge(edge)
    expect(reversed.junctions?.[0].t).toBe(0.75)
  })
})
