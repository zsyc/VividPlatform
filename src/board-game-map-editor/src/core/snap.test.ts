import { describe, expect, it } from 'vitest'
import type { BoardMap, MapEdge, MapLine, MapNode } from '../types/map'
import { createEmptyMap } from './document'
import {
  closestPointOnSegment,
  nodeVertices,
  pointInNode,
  SNAP_PRIORITY,
  snapLabel,
  snapPoint,
} from './snap'
import { freeEndpoint, nodeEndpoint } from './endpoints'

function node(id: string, patch: Partial<MapNode> = {}): MapNode {
  return { id, label: id, x: 0, y: 0, width: 40, height: 40, ...patch }
}

function mapOf(patch: Partial<BoardMap>): BoardMap {
  return { ...createEmptyMap(), ...patch }
}

function edge(id: string, from: string, to: string): MapEdge {
  return {
    id,
    from: nodeEndpoint(from),
    to: nodeEndpoint(to),
    route: { type: 'straight', points: [] },
  }
}

describe('closestPointOnSegment', () => {
  it('projects onto the segment', () => {
    expect(closestPointOnSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toEqual({ x: 5, y: 0 })
  })

  it('clamps beyond both ends', () => {
    expect(closestPointOnSegment({ x: -5, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toEqual({ x: 0, y: 0 })
    expect(closestPointOnSegment({ x: 50, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toEqual({ x: 10, y: 0 })
  })
})

describe('nodeVertices', () => {
  it('returns rect corners', () => {
    const corners = nodeVertices(node('a', { shape: 'rect' }))
    expect(corners).toHaveLength(4)
    expect(corners).toContainEqual({ x: -20, y: -20 })
    expect(corners).toContainEqual({ x: 20, y: 20 })
  })

  it('returns polygon vertices', () => {
    expect(nodeVertices(node('a', { shape: 'polygon', sides: 6 }))).toHaveLength(6)
    expect(nodeVertices(node('a', { shape: 'triangle' }))).toHaveLength(3)
  })

  it('has no regular snap vertices for circle/ellipse', () => {
    expect(nodeVertices(node('a', { shape: 'circle' }))).toEqual([])
    expect(nodeVertices(node('a', { shape: 'ellipse' }))).toEqual([])
  })

  it('applies rotation', () => {
    const corners = nodeVertices(node('a', { shape: 'rect', rotation: 45 }))
    expect(corners[0].x).toBeCloseTo(0, 6)
    expect(corners[0].y).toBeCloseTo(-Math.SQRT2 * 20, 6)
  })
})

describe('pointInNode', () => {
  it('handles circle/ellipse/rect', () => {
    expect(pointInNode(node('a', { shape: 'circle' }), { x: 19, y: 0 })).toBe(true)
    expect(pointInNode(node('a', { shape: 'circle' }), { x: 21, y: 0 })).toBe(false)
    expect(pointInNode(node('a', { shape: 'rect' }), { x: 19, y: 19 })).toBe(true)
    expect(pointInNode(node('a', { shape: 'rect' }), { x: 21, y: 0 })).toBe(false)
  })

  it('handles triangle (corners are outside the sloped edge)', () => {
    const triangle = node('a', { shape: 'triangle' })
    expect(pointInNode(triangle, { x: 0, y: 0 })).toBe(true)
    expect(pointInNode(triangle, { x: 19, y: 19 })).toBe(false)
  })

  it('respects rotation', () => {
    const rect = node('a', { shape: 'rect', width: 100, height: 20 })
    expect(pointInNode(rect, { x: 40, y: 0 })).toBe(true)
    expect(pointInNode({ ...rect, rotation: 90 }, { x: 40, y: 0 })).toBe(false)
    expect(pointInNode({ ...rect, rotation: 90 }, { x: 0, y: 40 })).toBe(true)
  })
})

describe('snapPoint priority', () => {
  it('snaps to a rect corner', () => {
    const map = mapOf({ nodes: [node('a', { shape: 'rect' })] })
    const result = snapPoint(map, { x: 19, y: 19 }, { radius: 5 })
    expect(result?.kind).toBe('vertex')
    expect(result?.point).toEqual({ x: 20, y: 20 })
    expect(result?.targetId).toBe('a')
  })

  it('prefers vertex over center when both are in range', () => {
    const small = node('a', { shape: 'rect', width: 20, height: 20 })
    const result = snapPoint(mapOf({ nodes: [small] }), { x: 9, y: 9 }, { radius: 20 })
    expect(result?.kind).toBe('vertex')
  })

  it('snaps to center when the pointer is inside the node', () => {
    const big = node('a', { shape: 'rect', width: 200, height: 200 })
    const result = snapPoint(mapOf({ nodes: [big] }), { x: 70, y: 70 }, { radius: 4 })
    expect(result?.kind).toBe('center')
    expect(result?.point).toEqual({ x: 0, y: 0 })
  })

  it('snaps to the outline just outside the node', () => {
    const result = snapPoint(
      mapOf({ nodes: [node('a', { shape: 'rect' })] }),
      { x: 23, y: 0 },
      { radius: 5 },
    )
    expect(result?.kind).toBe('outline')
    expect(result?.point).toEqual({ x: 20, y: 0 })
  })

  it('snaps to a circle outline', () => {
    const result = snapPoint(
      mapOf({ nodes: [node('a', { shape: 'circle' })] }),
      { x: 22, y: 0 },
      { radius: 4 },
    )
    expect(result?.kind).toBe('outline')
    expect(result?.point).toEqual({ x: 20, y: 0 })
  })

  it('prefers center over outline when the pointer is inside', () => {
    const result = snapPoint(
      mapOf({ nodes: [node('a', { shape: 'rect' })] }),
      { x: 18, y: 0 },
      { radius: 5 },
    )
    expect(result?.kind).toBe('center')
  })
})

describe('snapPoint on paths', () => {
  it('snaps to a straight connection between node boundaries', () => {
    const map = mapOf({
      nodes: [node('a', { x: 0, y: 0 }), node('b', { x: 100, y: 0 })],
      edges: [edge('e1', 'a', 'b')],
    })
    const result = snapPoint(map, { x: 50, y: 3 }, { radius: 6 })
    expect(result?.kind).toBe('edge')
    expect(result?.point.x).toBeCloseTo(50, 6)
    expect(result?.point.y).toBeCloseTo(0, 6)
    expect(result?.targetId).toBe('e1')
  })

  it('does not snap to the clipped part of a line inside a node', () => {
    const big = node('a', { x: 0, y: 0, width: 200, height: 200 })
    const map = mapOf({
      nodes: [big, node('b', { x: 400, y: 0 })],
      edges: [edge('e1', 'a', 'b')],
    })
    // 节点内部且离中心很远：会吸附到中心，但不会吸附到被裁掉的连线。
    const inside = snapPoint(map, { x: 60, y: 3 }, { radius: 4 })
    expect(inside?.kind).toBe('center')

    // 排除节点后，连线在节点内不存在，因此没有可吸附目标。
    const withoutNode = snapPoint(map, { x: 60, y: 3 }, {
      radius: 4,
      excludeNodeIds: new Set(['a']),
    })
    expect(withoutNode).toBeNull()
  })

  it('snaps to a polyline segment', () => {
    const line: MapLine = {
      id: 'l1',
      from: freeEndpoint({ x: 0, y: 0 }),
      to: freeEndpoint({ x: 100, y: 0 }),
      route: { type: 'polyline', points: [{ x: 50, y: 40 }] },
    }
    const result = snapPoint(
      mapOf({ lines: [line] }),
      { x: 25, y: 19 },
      { radius: 4 },
    )
    expect(result?.kind).toBe('edge')
    expect(result?.targetId).toBe('l1')
    // 最近点在 0,0 → 50,40 这条边上（投影 t≈0.49）
    expect(result?.point.x).toBeCloseTo(24.51, 1)
    expect(result?.point.y).toBeCloseTo(19.61, 1)
  })

  it('snaps to a bezier curve', () => {
    const line: MapLine = {
      id: 'l1',
      from: freeEndpoint({ x: 0, y: 0 }),
      to: freeEndpoint({ x: 100, y: 0 }),
      route: {
        type: 'bezier',
        points: [
          { x: 0, y: 60 },
          { x: 100, y: 60 },
        ],
      },
    }
    // 三次贝塞尔的最高点在 t=0.5，y = 45
    const result = snapPoint(
      mapOf({ lines: [line] }),
      { x: 50, y: 43 },
      { radius: 5 },
    )
    expect(result?.kind).toBe('edge')
    expect(result?.point.y).toBeCloseTo(45, 0)
  })

  it('ignores self loops', () => {
    const map = mapOf({
      nodes: [node('a')],
      edges: [edge('e1', 'a', 'a')],
    })
    expect(snapPoint(map, { x: 19, y: 0 }, { radius: 2 })).not.toMatchObject({
      kind: 'edge',
    })
  })
})

describe('snapPoint boundaries', () => {
  it('returns null beyond the radius', () => {
    const map = mapOf({ nodes: [node('a')] })
    expect(snapPoint(map, { x: 100, y: 100 }, { radius: 5 })).toBeNull()
  })

  it('honours exclusions', () => {
    const map = mapOf({ nodes: [node('a')] })
    const result = snapPoint(map, { x: 21, y: 0 }, {
      radius: 5,
      excludeNodeIds: new Set(['a']),
    })
    expect(result).toBeNull()
  })

  it('exposes the documented priority order', () => {
    expect(SNAP_PRIORITY).toEqual([
      'vertex',
      'center',
      'endpoint',
      'junction',
      'corner',
      'outline',
      'edge',
    ])
  })

  it('snaps to an existing edge junction with higher priority than the path', () => {
    const map = mapOf({
      nodes: [node('a', { x: 0, y: 0 }), node('b', { x: 200, y: 0 })],
      edges: [
        {
          id: 'e',
          from: nodeEndpoint('a'),
          to: nodeEndpoint('b'),
          route: { type: 'polyline', points: [{ x: 100, y: 0 }] },
          junctions: [
            {
              id: 'j',
              pointIdx: 0,
            },
          ],
        },
      ],
    })
    const result = snapPoint(map, { x: 108, y: 2 }, { radius: 20 })
    expect(result?.kind).toBe('junction')
    expect(result?.point).toEqual({ x: 100, y: 0 })
    expect(result?.targetId).toBe('edge:e:j')
  })

  it('can exclude a junction from snapping', () => {
    const map = mapOf({
      nodes: [node('a', { x: 0, y: 0 }), node('b', { x: 200, y: 0 })],
      edges: [
        {
          id: 'e',
          from: nodeEndpoint('a'),
          to: nodeEndpoint('b'),
          route: { type: 'polyline', points: [{ x: 100, y: 0 }] },
          junctions: [{ id: 'j', pointIdx: 0 }],
        },
      ],
    })
    const result = snapPoint(map, { x: 108, y: 2 }, {
      radius: 20,
      excludeJunctionIds: new Set(['edge:e:j']),
    })
    expect(result?.kind).not.toBe('junction')
  })

  it('snaps to every polyline corner of an independent line', () => {
    const line: MapLine = {
      id: 'l1',
      from: freeEndpoint({ x: 0, y: 0 }),
      to: freeEndpoint({ x: 100, y: 0 }),
      route: {
        type: 'polyline',
        points: [
          { x: 40, y: 60 },
          { x: 70, y: 20 },
        ],
      },
    }
    const first = snapPoint(
      mapOf({ lines: [line] }),
      { x: 42, y: 58 },
      { radius: 6 },
    )
    expect(first?.kind).toBe('corner')
    expect(first?.point).toEqual({ x: 40, y: 60 })

    const second = snapPoint(
      mapOf({ lines: [line] }),
      { x: 71, y: 22 },
      { radius: 6 },
    )
    expect(second?.kind).toBe('corner')
    expect(second?.point).toEqual({ x: 70, y: 20 })
    expect(snapLabel(second!)).toBe('拐点')
  })

  it('snaps to a polyline corner of a connection', () => {
    const map = mapOf({
      nodes: [node('a', { x: 0, y: 0 }), node('b', { x: 200, y: 0 })],
      edges: [
        {
          id: 'e1',
          from: nodeEndpoint('a'),
          to: nodeEndpoint('b'),
          route: { type: 'polyline', points: [{ x: 100, y: 80 }] },
        },
      ],
    })
    const result = snapPoint(map, { x: 101, y: 79 }, { radius: 6 })
    expect(result?.kind).toBe('corner')
    expect(result?.point).toEqual({ x: 100, y: 80 })
  })

  it('does not treat bezier handles as corners (they are off the curve)', () => {
    const line: MapLine = {
      id: 'l1',
      from: freeEndpoint({ x: 0, y: 0 }),
      to: freeEndpoint({ x: 100, y: 0 }),
      route: {
        type: 'bezier',
        points: [
          { x: 0, y: 60 },
          { x: 100, y: 60 },
        ],
      },
    }
    const onHandle = snapPoint(
      mapOf({ lines: [line] }),
      { x: 2, y: 58 },
      { radius: 8 },
    )
    // 控制柄在曲线外，只能吸到附近的端点/路径，不能是 corner。
    expect(onHandle?.kind).not.toBe('corner')
  })

  it('prefers an endpoint over a nearby corner', () => {
    const line: MapLine = {
      id: 'l1',
      from: freeEndpoint({ x: 0, y: 0 }),
      to: freeEndpoint({ x: 100, y: 0 }),
      route: { type: 'polyline', points: [{ x: 4, y: 3 }] },
    }
    const result = snapPoint(
      mapOf({ lines: [line] }),
      { x: 3, y: 2 },
      { radius: 8 },
    )
    expect(result?.kind).toBe('endpoint')
  })

  it('snaps to a line endpoint and labels it 端点', () => {
    const line: MapLine = {
      id: 'l1',
      from: freeEndpoint({ x: 0, y: 0 }),
      to: freeEndpoint({ x: 100, y: 0 }),
      route: { type: 'straight', points: [] },
    }
    const result = snapPoint(
      mapOf({ lines: [line] }),
      { x: 97, y: 2 },
      { radius: 5 },
    )
    expect(result?.kind).toBe('endpoint')
    expect(result?.point).toEqual({ x: 100, y: 0 })
    expect(result?.target).toBe('line')
    expect(snapLabel(result!)).toBe('端点')
  })

  it('prefers a line endpoint over the line body', () => {
    const line: MapLine = {
      id: 'l1',
      from: freeEndpoint({ x: 0, y: 0 }),
      to: freeEndpoint({ x: 100, y: 0 }),
      route: { type: 'straight', points: [] },
    }
    const result = snapPoint(
      mapOf({ lines: [line] }),
      { x: 98, y: 1 },
      { radius: 5 },
    )
    expect(result?.kind).toBe('endpoint')
  })

  it('can ignore center-inside snapping for drag operations', () => {
    const big = node('a', { shape: 'rect', width: 200, height: 200 })
    const map = mapOf({ nodes: [big] })
    expect(snapPoint(map, { x: 70, y: 70 }, { radius: 4 })?.kind).toBe('center')
    expect(
      snapPoint(map, { x: 70, y: 70 }, { radius: 4, insideCenter: false }),
    ).toBeNull()
  })

  it('reports the hit target so the UI can label it', () => {
    const map = mapOf({
      nodes: [node('a', { x: 0, y: 0 }), node('b', { x: 100, y: 0 })],
      edges: [edge('e1', 'a', 'b')],
    })
    const onEdge = snapPoint(map, { x: 50, y: 2 }, { radius: 6 })
    expect(onEdge?.target).toBe('edge')
    expect(snapLabel(onEdge!)).toBe('连线')

    const onNode = snapPoint(map, { x: 23, y: 0 }, { radius: 4 })
    expect(onNode?.target).toBe('node')
    expect(snapLabel(onNode!)).toBe('轮廓')
  })
})

describe('area nodes', () => {
  const area: MapNode = {
    id: 'area-1',
    label: 'A',
    // x/y 取质心：仅作为「中心」吸附候选，几何以 points 为准。
    x: 50,
    y: 50,
    primitive: 'area',
    points: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ],
  }

  it('pointInNode uses point-in-polygon', () => {
    expect(pointInNode(area, { x: 50, y: 50 })).toBe(true)
    expect(pointInNode(area, { x: 150, y: 50 })).toBe(false)
    expect(pointInNode(area, { x: 60, y: 120 })).toBe(false)
  })

  it('nodeVertices returns the area corners', () => {
    expect(nodeVertices(area)).toEqual(area.points)
    expect(nodeVertices({ ...area, points: undefined })).toEqual([])
  })

  it('snaps to an area corner even outside the default node box', () => {
    const result = snapPoint(mapOf({ nodes: [area] }), { x: 98, y: 2 }, {
      radius: 6,
    })
    expect(result?.kind).toBe('vertex')
    expect(result?.point).toEqual({ x: 100, y: 0 })
  })

  it('snaps to the area center when the pointer is inside', () => {
    const result = snapPoint(mapOf({ nodes: [area] }), { x: 60, y: 70 }, {
      radius: 4,
    })
    expect(result?.kind).toBe('center')
    expect(result?.point).toEqual({ x: 50, y: 50 })
  })

  it('snaps to the nearest area boundary', () => {
    const result = snapPoint(mapOf({ nodes: [area] }), { x: 102, y: 50 }, {
      radius: 4,
    })
    expect(result?.kind).toBe('outline')
    expect(result?.point).toEqual({ x: 100, y: 50 })
  })

  it('prefers the area boundary over a far center when the pointer is inside', () => {
    const result = snapPoint(mapOf({ nodes: [area] }), { x: 97, y: 50 }, {
      radius: 4,
    })
    expect(result?.kind).toBe('outline')
    expect(result?.point).toEqual({ x: 100, y: 50 })
  })

  it('is independent of node order when spot center and area fallback overlap', () => {
    const spot: MapNode = { id: 'spot', label: 'S', x: 200, y: 40, width: 40, height: 40 }
    const largeArea: MapNode = {
      ...area,
      x: 200,
      y: 200,
      points: [
        { x: 0, y: 0 },
        { x: 400, y: 0 },
        { x: 400, y: 400 },
        { x: 0, y: 400 },
      ],
    }
    const pointer = { x: 200, y: 40 }
    const first = snapPoint(mapOf({ nodes: [spot, largeArea] }), pointer, {
      radius: 30,
    })
    const second = snapPoint(mapOf({ nodes: [largeArea, spot] }), pointer, {
      radius: 30,
    })
    expect(first?.kind).toBe('center')
    expect(first?.targetId).toBe('spot')
    expect(second?.kind).toBe('center')
    expect(second?.targetId).toBe('spot')
  })

  it('works on a concave area', () => {
    const lShape: MapNode = {
      ...area,
      x: 20,
      y: 20,
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 40 },
        { x: 40, y: 40 },
        { x: 40, y: 100 },
        { x: 0, y: 100 },
      ],
    }
    expect(pointInNode(lShape, { x: 20, y: 80 })).toBe(true)
    expect(pointInNode(lShape, { x: 80, y: 80 })).toBe(false)
  })
})
