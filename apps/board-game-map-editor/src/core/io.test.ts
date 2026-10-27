import { describe, expect, it } from 'vitest'
import { createEmptyMap } from './document'
import { parseMapJson, safeFilename, serializeMap } from './io'
import type { BoardMap } from '../types/map'

function sampleMap(): BoardMap {
  const map = createEmptyMap('港口地图')
  map.createdAt = '2026-01-02T03:04:05.000Z'
  map.updatedAt = '2026-02-03T04:05:06.000Z'
  map.nodes = [
    { id: 'node-a', label: '1', name: '起点', region: '北境', x: 10, y: 20 },
    { id: 'node-b', label: '2', x: 120.5, y: -30 },
    { id: 'node-c', label: '3', x: 200, y: 90 },
  ]
  map.edges = [
    {
      id: 'edge-1',
      from: 'node-a',
      to: 'node-b',
      route: { type: 'polyline', points: [{ x: 60, y: -10 }] },
    },
    {
      id: 'edge-2',
      from: 'node-b',
      to: 'node-c',
      route: {
        type: 'bezier',
        points: [
          { x: 150, y: 0 },
          { x: 180, y: 60 },
        ],
      },
    },
    {
      id: 'edge-3',
      from: 'node-c',
      to: 'node-a',
      route: { type: 'straight', points: [] },
    },
  ]
  return map
}

describe('JSON round-trip', () => {
  it('preserves structure, coordinates and route shapes', () => {
    const map = sampleMap()
    const result = parseMapJson(serializeMap(map))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.map.title).toBe(map.title)
    expect(result.map.nodes).toEqual(map.nodes)
    expect(result.map.edges).toEqual(map.edges)
    expect(result.map.createdAt).toBe(map.createdAt)
    expect(result.map.updatedAt).toBe(map.updatedAt)
  })

  it('produces JSON that is parseable', () => {
    expect(() => JSON.parse(serializeMap(sampleMap()))).not.toThrow()
  })
})

describe('invalid imports', () => {
  it('rejects malformed JSON', () => {
    const result = parseMapJson('{oops')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors[0]).toContain('不是有效的 JSON')
  })

  it('rejects an unknown schema version', () => {
    const raw = JSON.parse(serializeMap(sampleMap()))
    raw.schemaVersion = 99
    const result = parseMapJson(JSON.stringify(raw))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors[0]).toContain('schemaVersion')
  })

  it('rejects a missing schema version', () => {
    const raw = JSON.parse(serializeMap(sampleMap()))
    delete raw.schemaVersion
    const result = parseMapJson(JSON.stringify(raw))
    expect(result.ok).toBe(false)
  })

  it('rejects dangling edge references', () => {
    const raw = JSON.parse(serializeMap(sampleMap()))
    raw.edges[0].to = 'missing-node'
    const result = parseMapJson(JSON.stringify(raw))
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.join('\n')).toContain('不存在的节点')
    }
  })

  it('rejects duplicate node ids', () => {
    const raw = JSON.parse(serializeMap(sampleMap()))
    raw.nodes[1].id = raw.nodes[0].id
    const result = parseMapJson(JSON.stringify(raw))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.join('\n')).toContain('重复')
  })

  it('rejects invalid node coordinates', () => {
    const raw = JSON.parse(serializeMap(sampleMap()))
    raw.nodes[0].x = 'left'
    const result = parseMapJson(JSON.stringify(raw))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.join('\n')).toContain('x/y')
  })

  it('rejects invalid control points', () => {
    const raw = JSON.parse(serializeMap(sampleMap()))
    raw.edges[0].route.points[0].y = null
    const result = parseMapJson(JSON.stringify(raw))
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.join('\n')).toContain('route.points')
    }
  })

  it('rejects a bezier without exactly two controls', () => {
    const raw = JSON.parse(serializeMap(sampleMap()))
    raw.edges[1].route.points = [{ x: 1, y: 2 }]
    const result = parseMapJson(JSON.stringify(raw))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.join('\n')).toContain('贝塞尔')
  })

  it('rejects a non-object root and non-array edges', () => {
    expect(parseMapJson('[]').ok).toBe(false)
    const raw = JSON.parse(serializeMap(sampleMap()))
    raw.edges = {}
    expect(parseMapJson(JSON.stringify(raw)).ok).toBe(false)
  })
})

describe('safeFilename', () => {
  it('removes characters invalid on common filesystems', () => {
    const filename = safeFilename('a/b:c*?"<>|')
    expect(filename.endsWith('.json')).toBe(true)
    expect(filename).not.toMatch(/[\\/:*?"<>|]/)
  })

  it('falls back for an empty title', () => {
    expect(safeFilename('   ')).toBe('board-game-map.json')
  })
})
