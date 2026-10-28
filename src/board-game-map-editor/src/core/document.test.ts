import { describe, expect, it } from 'vitest'
import { isReactive, reactive } from 'vue'
import {
  cloneMap,
  connectionIdentity,
  connectionKey,
  createEmptyMap,
  hasConnection,
  makeId,
  mapContentKey,
  nextNodeLabel,
  roundCoord,
} from './document'
import type { MapEdge, MapNode } from '../types/map'

function node(id: string, label: string): MapNode {
  return { id, label, x: 0, y: 0 }
}

describe('createEmptyMap', () => {
  it('creates a versioned empty document', () => {
    const map = createEmptyMap()
    expect(map.schemaVersion).toBe(1)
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
      from: 'a',
      to: 'b',
      route: { type: 'straight', points: [] },
    })
    expect(hasConnection(map, 'a', 'b')).toBe(true)
    expect(hasConnection(map, 'b', 'a')).toBe(true)
    expect(hasConnection(map, 'a', 'c')).toBe(false)
  })

  it('treats directed connections as one-way', () => {
    const map = createEmptyMap()
    map.edges.push({
      id: 'e1',
      from: 'a',
      to: 'b',
      route: { type: 'straight', points: [] },
      directed: true,
    })
    expect(hasConnection(map, 'a', 'b', true)).toBe(true)
    expect(hasConnection(map, 'b', 'a', true)).toBe(false)
    // 无向查询：只要存在任意连接都算有
    expect(hasConnection(map, 'a', 'b')).toBe(true)
    expect(hasConnection(map, 'b', 'a')).toBe(true)
  })

  it('keys directed edges by direction and undirected edges by pair', () => {
    const undirectedAtoB: MapEdge = {
      id: 'e1',
      from: 'a',
      to: 'b',
      route: { type: 'straight', points: [] },
    }
    const undirectedBtoA: MapEdge = {
      id: 'e2',
      from: 'b',
      to: 'a',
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
