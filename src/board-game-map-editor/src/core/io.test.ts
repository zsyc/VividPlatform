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

  it('round-trips node shapes, sizes, colors and polygon sides', () => {
    const map = sampleMap()
    map.nodes[0] = {
      ...map.nodes[0],
      shape: 'rect',
      width: 80,
      height: 40,
      color: '#3b82f6',
      opacity: 0.6,
      stroke: '#0f172a',
      showStroke: false,
      rotation: 45,
    }
    map.nodes[1] = {
      ...map.nodes[1],
      shape: 'polygon',
      width: 60,
      height: 60,
      sides: 6,
    }
    const result = parseMapJson(serializeMap(map))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.map.nodes).toEqual(map.nodes)
    // 未设置 shape 的节点：序列化不写入，解析后仍是缺省
    expect(result.map.nodes[2].shape).toBeUndefined()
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

  it('rejects an unknown node shape', () => {
    const raw = JSON.parse(serializeMap(sampleMap()))
    raw.nodes[0].shape = 'hexagon'
    const result = parseMapJson(JSON.stringify(raw))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.join('\n')).toContain('shape')
  })

  it('rejects non-positive node sizes', () => {
    const raw = JSON.parse(serializeMap(sampleMap()))
    raw.nodes[0].width = 0
    const result = parseMapJson(JSON.stringify(raw))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.join('\n')).toContain('width')
  })

  it('rejects polygon sides outside 3–12', () => {
    const raw = JSON.parse(serializeMap(sampleMap()))
    raw.nodes[0].sides = 2
    const result = parseMapJson(JSON.stringify(raw))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.join('\n')).toContain('sides')
  })

  it('round-trips edge colors and direction', () => {
    const map = sampleMap()
    map.edges[0] = {
      ...map.edges[0],
      color: '#ef4444',
      directed: true,
    }
    const result = parseMapJson(serializeMap(map))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.map.edges).toEqual(map.edges)
    // 未设置 color/directed 的边：序列化不写入，解析后仍是缺省
    expect(result.map.edges[1].color).toBeUndefined()
    expect(result.map.edges[1].directed).toBeUndefined()
  })

  it('round-trips standalone lines with route, dash, caps and arrow', () => {
    const map = sampleMap()
    map.lines = [
      {
        id: 'line-1',
        from: { x: 10, y: 20 },
        to: { x: 120, y: -30 },
        route: { type: 'polyline', points: [{ x: 60, y: -10 }], cornerRadius: 8 },
        startCap: 'dot',
        endCap: 'hollow-arrow',
        arrowStyle: 'open',
        arrowSize: 18,
        color: '#22c55e',
        width: 5,
        dash: 'dashed',
        opacity: 0.6,
      },
    ]
    const result = parseMapJson(serializeMap(map))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.map.lines).toEqual(map.lines)
  })

  it('rejects an invalid dash field', () => {
    const raw = JSON.parse(serializeMap(sampleMap()))
    raw.lines = [
      {
        id: 'l1',
        from: { x: 0, y: 0 },
        to: { x: 1, y: 1 },
        route: { type: 'straight', points: [] },
        dash: 'wavy',
      },
    ]
    const result = parseMapJson(JSON.stringify(raw))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.join('\n')).toContain('dash')
  })

  it('rejects invalid line caps, arrow, color and width', () => {
    const raw = JSON.parse(serializeMap(sampleMap()))
    const base = {
      id: 'l1',
      from: { x: 0, y: 0 },
      to: { x: 1, y: 1 },
      route: { type: 'straight', points: [] },
    }
    raw.lines = [{ ...base, startCap: 'star' }]
    const badCap = parseMapJson(JSON.stringify(raw))
    expect(badCap.ok).toBe(false)
    if (!badCap.ok) expect(badCap.errors.join('\n')).toContain('startCap')

    raw.lines = [{ ...base, arrowStyle: 'triangle-ish' }]
    const badArrow = parseMapJson(JSON.stringify(raw))
    expect(badArrow.ok).toBe(false)
    if (!badArrow.ok) expect(badArrow.errors.join('\n')).toContain('arrowStyle')

    raw.lines = [{ ...base, color: 'blue' }]
    const badColor = parseMapJson(JSON.stringify(raw))
    expect(badColor.ok).toBe(false)
    if (!badColor.ok) expect(badColor.errors.join('\n')).toContain('color')

    raw.lines = [{ ...base, width: -2 }]
    const badWidth = parseMapJson(JSON.stringify(raw))
    expect(badWidth.ok).toBe(false)
    if (!badWidth.ok) expect(badWidth.errors.join('\n')).toContain('width')
  })

  it('rejects v1 schema maps', () => {
    const raw = JSON.parse(serializeMap(sampleMap()))
    raw.schemaVersion = 1
    const result = parseMapJson(JSON.stringify(raw))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.join('\n')).toContain('schemaVersion')
  })

  it('rejects an invalid fill color', () => {
    const raw = JSON.parse(serializeMap(sampleMap()))
    raw.nodes[0].color = 'red'
    const result = parseMapJson(JSON.stringify(raw))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.join('\n')).toContain('color')
  })

  it('round-trips measurements recorded on the map', () => {
    const map = sampleMap()
    map.measurements = [
      {
        id: 'measure-1',
        type: 'length',
        points: [
          { x: 0, y: 0 },
          { x: 120, y: 40 },
        ],
        labelOffset: { x: 0, y: -8 },
      },
      {
        id: 'measure-2',
        type: 'angle',
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
        ],
        labelOffset: { x: 0, y: 0 },
      },
    ]
    const result = parseMapJson(serializeMap(map))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.map.measurements).toEqual(map.measurements)
  })

  it('rejects measurements with wrong point count, bad type or bad offset', () => {
    const raw = JSON.parse(serializeMap(sampleMap()))
    raw.measurements = [
      { id: 'm1', type: 'length', points: [{ x: 0, y: 0 }], labelOffset: { x: 0, y: 0 } },
    ]
    const badCount = parseMapJson(JSON.stringify(raw))
    expect(badCount.ok).toBe(false)
    if (!badCount.ok) expect(badCount.errors.join('\n')).toContain('点')

    raw.measurements = [
      { id: 'm1', type: 'radius', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], labelOffset: { x: 0, y: 0 } },
    ]
    const badType = parseMapJson(JSON.stringify(raw))
    expect(badType.ok).toBe(false)
    if (!badType.ok) expect(badType.errors.join('\n')).toContain('type')

    raw.measurements = [
      { id: 'm1', type: 'length', points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], labelOffset: { x: 'a', y: 0 } },
    ]
    const badOffset = parseMapJson(JSON.stringify(raw))
    expect(badOffset.ok).toBe(false)
    if (!badOffset.ok) expect(badOffset.errors.join('\n')).toContain('labelOffset')
  })

  it('rejects an invalid edge color', () => {
    const raw = JSON.parse(serializeMap(sampleMap()))
    raw.edges[0].color = 'red'
    const result = parseMapJson(JSON.stringify(raw))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.join('\n')).toContain('color')
  })

  it('rejects a non-boolean directed field', () => {
    const raw = JSON.parse(serializeMap(sampleMap()))
    raw.edges[0].directed = 'yes'
    const result = parseMapJson(JSON.stringify(raw))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.join('\n')).toContain('directed')
  })

  it('rejects opacity outside 0–1', () => {
    const raw = JSON.parse(serializeMap(sampleMap()))
    raw.nodes[0].opacity = 1.5
    const result = parseMapJson(JSON.stringify(raw))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.join('\n')).toContain('opacity')
  })

  it('rejects an invalid node stroke color and showStroke flag', () => {
    const badStroke = JSON.parse(serializeMap(sampleMap()))
    badStroke.nodes[0].stroke = 'red'
    const result1 = parseMapJson(JSON.stringify(badStroke))
    expect(result1.ok).toBe(false)
    if (!result1.ok) expect(result1.errors.join('\n')).toContain('stroke')

    const badShow = JSON.parse(serializeMap(sampleMap()))
    badShow.nodes[0].showStroke = 'no'
    const result2 = parseMapJson(JSON.stringify(badShow))
    expect(result2.ok).toBe(false)
    if (!result2.ok) expect(result2.errors.join('\n')).toContain('showStroke')
  })

  it('rejects a non-numeric node rotation', () => {
    const raw = JSON.parse(serializeMap(sampleMap()))
    raw.nodes[0].rotation = 'spin'
    const result = parseMapJson(JSON.stringify(raw))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.join('\n')).toContain('rotation')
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

describe('schema v3 migration and primitives', () => {
  const areaPoints = [
    { x: 0, y: 0 },
    { x: 120, y: 0 },
    { x: 120, y: 90 },
    { x: 20, y: 110 },
  ]

  it('rejects older schema versions (v2 / v3 were never released)', () => {
    for (const version of [1, 2, 3]) {
      const raw = JSON.parse(serializeMap(sampleMap())) as Record<string, any>
      raw.schemaVersion = version

      const result = parseMapJson(JSON.stringify(raw))
      expect(result.ok).toBe(false)
      if (result.ok) continue
      expect(result.errors.join('\n')).toContain('schemaVersion')
    }
  })

  it('lists dropped unknown fields instead of dropping them silently', () => {
    const raw = JSON.parse(serializeMap(sampleMap())) as Record<string, any>
    raw.rootExtra = true
    raw.nodes[0].legacyNote = '旧字段'

    const result = parseMapJson(JSON.stringify(raw))
    expect(result.ok).toBe(true)
    if (!result.ok) return

    // 未知字段被丢弃，但要在 warnings 里点名
    expect(result.map.nodes[0]).not.toHaveProperty('legacyNote')
    const warningText = result.warnings.join('\n')
    expect(warningText).toContain('legacyNote')
    expect(warningText).toContain('rootExtra')
  })

  it('round-trips an area primitive with points and semantics', () => {
    const map = sampleMap()
    map.nodes.push({
      id: 'area-1',
      label: 'A',
      x: 60,
      y: 60,
      primitive: 'area',
      points: areaPoints,
      role: 'block-space',
      groupId: 'group-1',
      props: { capacity: 3, hidden: true, name: '港湾' },
      status: 'candidate',
      confidence: 0.82,
      source: { imageId: 'img-1', pixelPoints: [{ x: 5, y: 6 }], method: 'cv' },
      color: '#22c55e',
    })

    const result = parseMapJson(serializeMap(map))
    expect(result.ok).toBe(true)
    if (!result.ok) return

    const area = result.map.nodes.find((item) => item.id === 'area-1')
    expect(area?.primitive).toBe('area')
    expect(area?.points).toEqual(areaPoints)
    expect(area?.role).toBe('block-space')
    expect(area?.groupId).toBe('group-1')
    expect(area?.props).toEqual({ capacity: 3, hidden: true, name: '港湾' })
    expect(area?.status).toBe('candidate')
    expect(area?.confidence).toBe(0.82)
    expect(area?.source).toEqual({
      imageId: 'img-1',
      pixelPoints: [{ x: 5, y: 6 }],
      method: 'cv',
    })
    expect(result.warnings).toEqual([])
  })

  it('keeps role and props on edges, lines and measurements', () => {
    const map = sampleMap()
    map.edges[0].role = 'route'
    map.edges[0].props = { cost: 2 }
    map.lines = [
      {
        id: 'line-1',
        from: { x: 0, y: 0 },
        to: { x: 10, y: 10 },
        route: { type: 'straight', points: [] },
        role: 'wall',
        props: { thickness: 3 },
      },
    ]
    map.measurements = [
      {
        id: 'm-1',
        type: 'length',
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
        ],
        labelOffset: { x: 0, y: 0 },
        role: 'note',
        props: { dashed: true },
      },
    ]

    const result = parseMapJson(serializeMap(map))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.map.edges[0]).toMatchObject({
      role: 'route',
      props: { cost: 2 },
    })
    expect(result.map.lines?.[0]).toMatchObject({
      role: 'wall',
      props: { thickness: 3 },
    })
    expect(result.map.measurements?.[0]).toMatchObject({
      role: 'note',
      props: { dashed: true },
    })
  })

  it('rejects an area without three points', () => {
    const map = sampleMap()
    map.nodes.push({
      id: 'area-1',
      label: 'A',
      x: 0,
      y: 0,
      primitive: 'area',
      points: [{ x: 0, y: 0 }],
    })
    const result = parseMapJson(serializeMap(map))
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.join('\n')).toContain('area')
  })

  it('rejects points on a non-area node', () => {
    const raw = JSON.parse(serializeMap(sampleMap())) as Record<string, any>
    raw.nodes[0].points = areaPoints
    const result = parseMapJson(JSON.stringify(raw))
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.join('\n')).toContain('points')
  })

  it('rejects an area that also sets shape', () => {
    const raw = JSON.parse(serializeMap(sampleMap())) as Record<string, any>
    raw.nodes[0] = {
      ...raw.nodes[0],
      primitive: 'area',
      points: areaPoints,
      shape: 'rect',
    }
    const result = parseMapJson(JSON.stringify(raw))
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.join('\n')).toContain('shape')
  })

  it('rejects malformed semantics', () => {
    const cases: Array<Record<string, unknown>> = [
      { role: 'Bad Role' },
      { status: 'done' },
      { confidence: 2 },
      { props: { value: null } },
      { props: JSON.parse('{"__proto__": 1}') },
      { source: { imageId: 5 } },
      { source: { method: 'magic' } },
    ]
    for (const patch of cases) {
      const raw = JSON.parse(serializeMap(sampleMap())) as Record<string, any>
      raw.nodes[0] = { ...raw.nodes[0], ...patch }
      const result = parseMapJson(JSON.stringify(raw))
      expect(result.ok).toBe(false)
    }
  })
})

describe('text styles', () => {
  it('round-trips node text styles and line labels', () => {
    const map = sampleMap()
    map.nodes[0] = {
      ...map.nodes[0],
      textStyles: {
        label: { fontSize: 20, offset: { x: 3, y: -4 } },
        name: { fontSize: 8 },
      },
    }
    map.lines = [
      {
        id: 'line-poly',
        from: { x: 0, y: 0 },
        to: { x: 100, y: 0 },
        route: { type: 'polyline', points: [{ x: 50, y: 0 }] },
        labels: [
          { text: '甲', fontSize: 10, offset: { x: 1, y: 2 } },
          { text: '乙' },
        ],
      },
      {
        id: 'line-straight',
        from: { x: 0, y: 50 },
        to: { x: 100, y: 50 },
        route: { type: 'straight', points: [] },
        label: '主路',
        textStyle: { fontSize: 14, offset: { x: -2, y: 3 } },
      },
    ]

    const result = parseMapJson(serializeMap(map))
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.map.nodes[0].textStyles).toEqual({
      label: { fontSize: 20, offset: { x: 3, y: -4 } },
      name: { fontSize: 8 },
    })
    expect(result.map.lines?.[0].labels).toEqual([
      { text: '甲', fontSize: 10, offset: { x: 1, y: 2 } },
      { text: '乙' },
    ])
    expect(result.map.lines?.[1]).toMatchObject({
      label: '主路',
      textStyle: { fontSize: 14, offset: { x: -2, y: 3 } },
    })
    expect(result.warnings).toEqual([])
  })

  it('omits empty text style objects on export', () => {
    const map = sampleMap()
    map.nodes[0] = { ...map.nodes[0], textStyles: { label: {} } }
    const raw = JSON.parse(serializeMap(map)) as Record<string, any>
    expect(raw.nodes[0].textStyles).toBeUndefined()
  })

  it('rejects unusable text styles', () => {
    const cases: Array<Record<string, unknown>> = [
      { textStyles: { label: { fontSize: 999 } } },
      { textStyles: { label: { fontSize: 0 } } },
      { textStyles: { label: { offset: { x: 'a', y: 0 } } } },
      { textStyles: { unknownKind: {} } },
    ]
    for (const patch of cases) {
      const raw = JSON.parse(serializeMap(sampleMap())) as Record<string, any>
      raw.nodes[0] = { ...raw.nodes[0], ...patch }
      expect(parseMapJson(JSON.stringify(raw)).ok).toBe(false)
    }
  })

  it('rejects unusable line labels', () => {
    const cases: Array<Record<string, unknown>> = [
      { label: 42 },
      { labels: [{ text: 42 }] },
      { labels: [{ fontSize: 5 }] },
      { labels: [{ text: 'a', unknownKey: 1 }] },
    ]
    for (const patch of cases) {
      const raw = JSON.parse(serializeMap(sampleMap())) as Record<string, any>
      raw.lines = [
        {
          id: 'l1',
          from: { x: 0, y: 0 },
          to: { x: 10, y: 0 },
          route: { type: 'straight', points: [] },
          ...patch,
        },
      ]
      expect(parseMapJson(JSON.stringify(raw)).ok).toBe(false)
    }
  })
})

describe('schema v5 edge junctions', () => {
  function junctionMap(): BoardMap {
    const map = sampleMap()
    map.edges[0] = {
      ...map.edges[0],
      junctions: [
        {
          id: 'j1',
          pointIdx: 0,
          branches: [
            {
              lineId: 'branch-c',
              target: { type: 'node', id: 'node-c' },
              direction: 'both',
            },
          ],
        },
      ],
    }
    map.lines = [
      {
        id: 'branch-c',
        from: { x: 60, y: -10 },
        to: { x: 200, y: 90 },
        route: { type: 'straight', points: [] },
      },
    ]
    return map
  }

  function rawMap(): Record<string, any> {
    return JSON.parse(serializeMap(junctionMap())) as Record<string, any>
  }

  it('round-trips junctions, targets and directions', () => {
    const map = junctionMap()
    const result = parseMapJson(serializeMap(map))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.map.edges).toEqual(map.edges)
    expect(result.map.lines).toEqual(map.lines)
  })

  it('rejects dangling branch references and bad anchors', () => {
    const patches: Array<(raw: Record<string, any>) => void> = [
      (raw) => {
        raw.edges[0].junctions[0].branches[0].lineId = 'ghost'
      },
      (raw) => {
        raw.edges[0].junctions[0].pointIdx = 9
      },
      (raw) => {
        raw.edges[0].junctions[0].branches[0].target.id = 'ghost'
      },
      (raw) => {
        raw.edges[0].junctions[0].branches[0].target = {
          type: 'junction',
          id: 'missing',
          edgeId: 'edge-1',
        }
      },
      (raw) => {
        raw.edges[0].junctions.push({
          id: 'j2',
          pointIdx: 0,
          branches: [
            {
              lineId: 'branch-c',
              target: { type: 'node', id: 'node-c' },
              direction: 'both',
            },
          ],
        })
      },
      (raw) => {
        raw.edges[0].junctions[0].branches[0].direction = 'sideways'
      },
      (raw) => {
        raw.edges[0].junctions[0].id = 'j1'
        raw.edges[0].junctions.push({
          id: 'j1',
          pointIdx: 0,
          branches: [],
        })
      },
      (raw) => {
        raw.edges[0].route = { type: 'straight', points: [] }
      },
    ]
    for (const patch of patches) {
      const raw = rawMap()
      patch(raw)
      expect(parseMapJson(JSON.stringify(raw)).ok).toBe(false)
    }
  })
})
