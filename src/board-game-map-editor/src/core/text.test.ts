import { describe, expect, it } from 'vitest'
import type { MapLine, MapNode } from '../types/map'
import { polylineMidpoint } from './geometry'
import {
  TEXT_SIZE_DEFAULTS,
  TEXT_SIZE_MAX,
  TEXT_SIZE_MIN,
  TEXT_STACK_GAP,
  clampTextSize,
  lineTextPlacements,
  nodeTextPlacements,
  textOffset,
} from './text'
import { freeEndpoint } from './endpoints'
import { SCHEMA_VERSION, type BoardMap } from '../types/map'

function node(patch: Partial<MapNode> = {}): MapNode {
  return { id: 'n', label: '1', x: 100, y: 100, ...patch }
}

function line(patch: Partial<MapLine> = {}): MapLine {
  return {
    id: 'l',
    from: freeEndpoint({ x: 0, y: 0 }),
    to: freeEndpoint({ x: 100, y: 0 }),
    route: { type: 'straight', points: [] },
    ...patch,
  }
}

describe('clampTextSize', () => {
  it('falls back for non-numeric values', () => {
    expect(clampTextSize(undefined, 12)).toBe(12)
    expect(clampTextSize(Number.NaN, 12)).toBe(12)
    expect(clampTextSize('14', 12)).toBe(12)
  })

  it('clamps to the supported range', () => {
    expect(clampTextSize(1, 12)).toBe(TEXT_SIZE_MIN)
    expect(clampTextSize(1000, 12)).toBe(TEXT_SIZE_MAX)
    expect(clampTextSize(20, 12)).toBe(20)
  })
})

describe('textOffset', () => {
  it('normalizes invalid offsets to zero', () => {
    expect(textOffset(undefined)).toEqual({ x: 0, y: 0 })
    expect(textOffset({ x: Number.NaN, y: 1 })).toEqual({ x: 0, y: 0 })
    expect(textOffset({ x: 3, y: -4 })).toEqual({ x: 3, y: -4 })
  })
})

describe('nodeTextPlacements', () => {
  it('puts a single label at the node center', () => {
    const placements = nodeTextPlacements(node())
    expect(placements).toHaveLength(1)
    expect(placements[0]).toMatchObject({
      key: 'label',
      text: '1',
      anchor: { x: 100, y: 100 },
      offset: { x: 0, y: 0 },
      size: TEXT_SIZE_DEFAULTS.label,
    })
  })

  it('stacks three texts centered on the node', () => {
    const placements = nodeTextPlacements(
      node({ label: '1', name: '起点', region: '北境' }),
    )
    expect(placements.map((item) => item.key)).toEqual([
      'label',
      'name',
      'region',
    ])
    const sizes = placements.map((item) => item.size)
    const total =
      sizes.reduce((sum, size) => sum + size, 0) + TEXT_STACK_GAP * 2
    // 第一行顶边在 center - total/2，中心在其下半个字号处
    expect(placements[0].anchor.y).toBeCloseTo(100 - total / 2 + sizes[0] / 2, 6)
    // 最后一行底边贴着 center + total/2
    expect(placements[2].anchor.y).toBeCloseTo(100 + total / 2 - sizes[2] / 2, 6)
    for (const item of placements) expect(item.anchor.x).toBe(100)
  })

  it('skips empty texts and keeps the stack centered', () => {
    const placements = nodeTextPlacements(node({ name: '', region: '北境' }))
    expect(placements.map((item) => item.key)).toEqual(['label', 'region'])
    expect(placements[0].anchor.y).toBeLessThan(100)
    expect(placements[1].anchor.y).toBeGreaterThan(100)
  })

  it('applies custom size and offset per text', () => {
    const placements = nodeTextPlacements(
      node({
        textStyles: {
          label: { fontSize: 20, offset: { x: 5, y: -6 } },
        },
      }),
    )
    expect(placements[0].size).toBe(20)
    expect(placements[0].offset).toEqual({ x: 5, y: -6 })
  })

  it('returns nothing when all texts are empty', () => {
    expect(nodeTextPlacements(node({ label: '', name: '', region: '' }))).toEqual(
      [],
    )
  })
})

function mapWith(line: MapLine): BoardMap {
  return {
    schemaVersion: SCHEMA_VERSION,
    title: 't',
    createdAt: '',
    updatedAt: '',
    nodes: [],
    edges: [],
    lines: [line],
    measurements: [],
  }
}

function placementsFor(line: MapLine) {
  return lineTextPlacements(mapWith(line), line)
}

describe('lineTextPlacements', () => {
  it('places the whole-line label at the path midpoint', () => {
    const placements = placementsFor(line({ label: '主路' }))
    expect(placements).toHaveLength(1)
    expect(placements[0]).toMatchObject({
      key: 'line',
      text: '主路',
      anchor: { x: 50, y: 0 },
    })
    expect(placements[0].size).toBe(TEXT_SIZE_DEFAULTS.line)
  })

  it('returns nothing for an empty label', () => {
    expect(placementsFor(line())).toEqual([])
  })

  it('gives each polyline segment its own label', () => {
    const polyline = line({
      route: { type: 'polyline', points: [{ x: 50, y: 0 }] },
      labels: [{ text: 'A' }, { text: 'B' }, { text: 'C' }],
    })
    const placements = placementsFor(polyline)
    // 两个控制点 → 两段；多出来的第三条不渲染
    expect(placements.map((item) => item.key)).toEqual([0, 1])
    expect(placements[0].anchor).toEqual({ x: 25, y: 0 })
    expect(placements[1].anchor).toEqual({ x: 75, y: 0 })
  })

  it('ignores labels on non-polyline routes', () => {
    const straight = line({ labels: [{ text: '段' }] })
    expect(placementsFor(straight)).toEqual([])
  })

  it('applies per-label size and offset', () => {
    const polyline = line({
      route: { type: 'polyline', points: [{ x: 50, y: 0 }] },
      labels: [{ text: 'A', fontSize: 30, offset: { x: 1, y: 2 } }],
    })
    const placements = placementsFor(polyline)
    expect(placements[0].size).toBe(30)
    expect(placements[0].offset).toEqual({ x: 1, y: 2 })
  })
})

describe('polylineMidpoint', () => {
  it('splits by accumulated length, not by vertex count', () => {
    const midpoint = polylineMidpoint([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 110, y: 0 },
    ])
    // 总长 110，一半 55 → 在第二段上
    expect(midpoint).toEqual({ x: 55, y: 0 })
  })

  it('handles degenerate input', () => {
    expect(polylineMidpoint([])).toEqual({ x: 0, y: 0 })
    expect(polylineMidpoint([{ x: 7, y: 8 }])).toEqual({ x: 7, y: 8 })
    expect(
      polylineMidpoint([
        { x: 5, y: 5 },
        { x: 5, y: 5 },
      ]),
    ).toEqual({ x: 5, y: 5 })
  })
})
