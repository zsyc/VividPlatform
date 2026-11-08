import { describe, expect, it } from 'vitest'
import { createEmptyMap } from './document'
import {
  adapterFor,
  edgeBezierPoint,
  edgeJunctionPoint,
  edgeRenderEndpoints,
  geometryRefForNode,
  geometryRefs,
  nearestBezierT,
  nearestLineBezierT,
  resolveLineJunctionPoint,
  selfLoopRoute,
  type GeometryRef,
} from './geometry-adapters'
import { bezierPoint } from './geometry'
import { scaleSelection } from './selection-transform'
import { freeEndpoint, nodeEndpoint } from './endpoints'

function mapWithAllKinds() {
  const map = createEmptyMap('adapters')
  map.nodes = [
    { id: 'spot', label: 'S', x: 0, y: 0, width: 40, height: 40 },
    {
      id: 'area',
      label: 'A',
      x: 50,
      y: 50,
      primitive: 'area',
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 0, y: 100 },
      ],
    },
    { id: 'other', label: 'O', x: 200, y: 0 },
  ]
  map.edges = [
    { id: 'edge', from: nodeEndpoint('spot'), to: nodeEndpoint('other'), route: { type: 'straight', points: [] } },
  ]
  map.lines = [
    {
      id: 'line',
      from: freeEndpoint({ x: 0, y: 200 }),
      to: freeEndpoint({ x: 100, y: 200 }),
      route: { type: 'straight', points: [] },
    },
  ]
  return map
}

describe('geometry adapters', () => {
  it('covers every geometry object in the map', () => {
    const refs = geometryRefs(mapWithAllKinds())
    expect(refs.map((ref) => ref.kind)).toEqual([
      'spot-node',
      'area-node',
      'spot-node',
      'edge-route',
      'line-route',
    ])
    for (const ref of refs) {
      const adapter = adapterFor(ref)
      expect(adapter.kind).toBe(ref.kind)
      expect(adapter.bounds(ref)).not.toBeNull()
      expect(adapter.snapTargets(ref, { x: 0, y: 0 }).length).toBeGreaterThan(0)
    }
  })

  it('exposes area vertices, center and nearest boundary', () => {
    const map = mapWithAllKinds()
    const ref = geometryRefs(map).find(
      (item): item is Extract<GeometryRef, { kind: 'area-node' }> =>
        item.kind === 'area-node',
    )
    expect(ref).toBeTruthy()
    if (!ref) return
    const adapter = adapterFor(ref)
    const targets = adapter.snapTargets(ref, { x: 97, y: 50 })
    expect(targets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'vertex', point: { x: 100, y: 0 } }),
        expect.objectContaining({ kind: 'center', force: 'fallback' }),
        expect.objectContaining({ kind: 'outline', point: { x: 100, y: 50 } }),
      ]),
    )
    expect(adapter.contains?.(ref, { x: 50, y: 50 })).toBe(true)
    expect(adapter.contains?.(ref, { x: 150, y: 50 })).toBe(false)
  })

  it('rotates spot nodes by storing the angle', () => {
    const map = mapWithAllKinds()
    const ref = geometryRefs(map).find(
      (item): item is Extract<GeometryRef, { kind: 'spot-node' }> =>
        item.kind === 'spot-node',
    )
    expect(ref).toBeTruthy()
    if (!ref) return
    adapterFor(ref).rotate?.(ref, 30, { x: ref.node.x, y: ref.node.y })
    expect(ref.node.rotation).toBe(30)
  })

  it('bakes area rotation into points and keeps the accumulated angle', () => {
    const map = mapWithAllKinds()
    const ref = geometryRefs(map).find(
      (item): item is Extract<GeometryRef, { kind: 'area-node' }> =>
        item.kind === 'area-node',
    )
    expect(ref).toBeTruthy()
    if (!ref) return
    adapterFor(ref).rotate?.(ref, 90, { x: 50, y: 50 })
    expect(ref.node.rotation).toBe(90)
    expect(ref.node.points?.[0].x).toBeCloseTo(100, 6)
    expect(ref.node.points?.[0].y).toBeCloseTo(0, 6)
    const bounds = adapterFor(ref).bounds(ref)
    expect(bounds).toBeTruthy()
    expect(bounds?.minX).toBeCloseTo(0, 6)
    expect(bounds?.maxX).toBeCloseTo(100, 6)
    expect(bounds?.minY).toBeCloseTo(0, 6)
    expect(bounds?.maxY).toBeCloseTo(100, 6)
  })

  it('declares box resizing for spot nodes and applies it', () => {
    const map = mapWithAllKinds()
    const spot = map.nodes[0]
    const ref = geometryRefForNode(spot)
    const adapter = adapterFor(ref)
    expect(adapter.resizeMode(ref)).toBe('box')
    adapter.resizeBox?.(ref, { x: 10, y: 20, width: 60, height: 80 })
    expect(spot.x).toBe(10)
    expect(spot.y).toBe(20)
    expect(spot.width).toBe(60)
    expect(spot.height).toBe(80)
  })

  it('declares vertex resizing for area nodes and moves vertices', () => {
    const map = mapWithAllKinds()
    const area = map.nodes[1]
    const ref = geometryRefForNode(area)
    const adapter = adapterFor(ref)
    expect(adapter.resizeMode(ref)).toBe('vertices')
    adapter.moveVertex?.(ref, 1, { x: 140, y: 10 })
    expect(area.points?.[1]).toEqual({ x: 140, y: 10 })
    expect(area.x).toBeCloseTo(50, 6)
    expect(area.y).toBeCloseTo(50, 6)
    expect(adapter.contains?.(ref, { x: area.x, y: area.y })).toBe(true)
  })

  it('declares no resizing for routes', () => {
    const map = mapWithAllKinds()
    for (const ref of geometryRefs(map)) {
      if (ref.kind !== 'edge-route' && ref.kind !== 'line-route') continue
      expect(adapterFor(ref).resizeMode(ref)).toBe('none')
    }
  })

  it('scales spot nodes and area vertices around an anchor', () => {
    const map = mapWithAllKinds()
    const spot = map.nodes[0]
    const spotRef = geometryRefForNode(spot)
    adapterFor(spotRef).scale?.(spotRef, 2, { x: 0, y: 0 })
    expect(spot).toMatchObject({ x: 0, y: 0, width: 80, height: 80 })

    const area = map.nodes[1]
    const areaRef = geometryRefForNode(area)
    adapterFor(areaRef).scale?.(areaRef, 2, { x: 0, y: 0 })
    expect(area.x).toBe(100)
    expect(area.y).toBe(100)
    expect(area.points?.[1]).toEqual({ x: 200, y: 0 })
    expect(area.points?.[2]).toEqual({ x: 200, y: 200 })
  })

  it('translates nodes, areas, lines and routes', () => {
    const map = mapWithAllKinds()
    const delta = { x: 10, y: 20 }
    for (const ref of geometryRefs(map)) {
      adapterFor(ref).translate?.(ref, delta)
    }
    expect(map.nodes[0]).toMatchObject({ x: 10, y: 20 })
    expect(map.nodes[1]).toMatchObject({
      x: 60,
      y: 70,
      points: [
        { x: 10, y: 20 },
        { x: 110, y: 20 },
        { x: 110, y: 120 },
        { x: 10, y: 120 },
      ],
    })
    expect(map.lines[0]).toMatchObject({
      from: freeEndpoint({ x: 10, y: 220 }),
      to: freeEndpoint({ x: 110, y: 220 }),
    })
    expect(map.edges[0].route.points).toEqual([])
  })

  it('uses the real area boundary for connected edge endpoints', () => {
    const map = createEmptyMap('area edge')
    const area = mapWithAllKinds().nodes[1]
    const spot = { id: 'spot', label: 'S', x: 300, y: 50, width: 40, height: 40 }
    map.nodes = [area, spot]
    map.edges = [
      { id: 'e', from: nodeEndpoint('area'), to: nodeEndpoint('spot'), route: { type: 'straight', points: [] } },
    ]
    const endpoints = edgeRenderEndpoints(map, map.edges[0])
    expect(endpoints).toBeTruthy()
    // area 为 0..100 的正方形，spot 在右侧：边应从 (100, 50) 附近出发。
    expect(endpoints?.start.x).toBeCloseTo(100, 6)
    expect(endpoints?.start.y).toBeCloseTo(50, 6)
  })

  it('resolves bezier branch points by curve parameter t', () => {
    const map = createEmptyMap('bezier t')
    const from = { id: 'a', label: 'A', x: 0, y: 0, width: 0, height: 0 }
    const to = { id: 'b', label: 'B', x: 200, y: 0, width: 0, height: 0 }
    map.nodes = [from, to]
    const edge = {
      id: 'curve',
      from: nodeEndpoint('a'),
      to: nodeEndpoint('b'),
      route: {
        type: 'bezier' as const,
        points: [
          { x: 50, y: 100 },
          { x: 150, y: 100 },
        ],
      },
    }
    map.edges = [edge]
    const frame = edgeRenderEndpoints(map, edge)
    if (!frame) throw new Error('frame missing')
    const point = edgeBezierPoint(frame, edge, 0.5)
    expect(point).toBeTruthy()
    expect(point?.x).toBeCloseTo(100, 6)
    expect(point?.y).toBeCloseTo(75, 6)
    expect(nearestBezierT(map, edge, { x: 100, y: 75 })).toBeCloseTo(
      0.5,
      2,
    )
    expect(
      edgeJunctionPoint(map, edge, { pointIdx: 0, t: 0.5 }),
    ).toEqual(point)
  })

  it('finds bezier line parameters with the same precision as edges', () => {
    const map = createEmptyMap('line bezier')
    const line = {
      id: 'l',
      from: freeEndpoint({ x: 0, y: 0 }),
      to: freeEndpoint({ x: 200, y: 0 }),
      route: {
        type: 'bezier' as const,
        points: [
          { x: 60, y: 100 },
          { x: 140, y: 100 },
        ],
      },
    }
    map.lines = [line]
    const mid = nearestLineBezierT(map, line, { x: 100, y: 75 })
    expect(mid).not.toBeNull()
    expect(mid).toBeCloseTo(0.5, 2)
    const junction = { id: 'j', pointIdx: 0, t: mid! }
    const point = resolveLineJunctionPoint(map, line, junction)
    expect(point?.x).toBeCloseTo(100, 1)
    expect(point?.y).toBeCloseTo(75, 1)
  })

  it('resolves bezier junctions on the rendered (clipped) curve', () => {
    const map = createEmptyMap('bezier clipped')
    map.nodes = [
      { id: 'a', label: 'A', x: 0, y: 0, width: 120, height: 80 },
      { id: 'b', label: 'B', x: 300, y: 0, width: 120, height: 80 },
    ]
    const edge = {
      id: 'curve',
      from: nodeEndpoint('a'),
      to: nodeEndpoint('b'),
      route: {
        type: 'bezier' as const,
        points: [
          { x: 80, y: 120 },
          { x: 220, y: 120 },
        ],
      },
      junctions: [{ id: 'j', pointIdx: 0, t: 0.4 }],
    }
    map.edges = [edge]
    const frame = edgeRenderEndpoints(map, edge)
    if (!frame) throw new Error('frame missing')
    const sampled = edgeBezierPoint(frame, edge, 0.4)
    expect(edgeJunctionPoint(map, edge, { pointIdx: 0, t: 0.4 })).toEqual(sampled)
    // 端点被裁剪到节点边界，因此结果不等于「节点中心 + 控制点」的未裁剪曲线。
    expect(sampled?.x).not.toBeCloseTo(
      bezierPoint({ x: 0, y: 0 }, edge.route.points[0], edge.route.points[1], { x: 300, y: 0 }, 0.4).x,
      3,
    )
  })

  it('uses synthesized loop controls for self-loop bounds and snapping', () => {    const map = createEmptyMap('self loop')
    map.nodes = [{ id: 'n', label: 'N', x: 0, y: 0, width: 40, height: 40 }]
    map.edges = [
      { id: 'loop', from: nodeEndpoint('n'), to: nodeEndpoint('n'), route: { type: 'straight', points: [] } },
    ]
    const ref = geometryRefs(map).find(
      (item): item is Extract<GeometryRef, { kind: 'edge-route' }> =>
        item.kind === 'edge-route',
    )
    expect(ref).toBeTruthy()
    if (!ref) return
    const adapter = adapterFor(ref)
    const bounds = adapter.bounds(ref)
    expect(bounds).toBeTruthy()
    // 环在节点右侧，bounds 必须覆盖合成控制点，而不是只等于节点包围盒。
    expect(bounds?.maxX).toBeGreaterThan(40)
    const targets = adapter.snapTargets(ref, { x: 48, y: 0 })
    expect(targets.some((target) => target.kind === 'edge')).toBe(true)
    // 合成控制点不是可编辑角点，不应出现在吸附候选中。
    expect(targets.some((target) => target.kind === 'corner')).toBe(false)
  })

  it('uses rendered loop geometry for self-loop bezier branch points', () => {
    const map = createEmptyMap('self loop t')
    const node = { id: 'n', label: 'N', x: 0, y: 0, width: 40, height: 40 }
    map.nodes = [node]
    const edge = {
      id: 'loop',
      from: nodeEndpoint('n'),
      to: nodeEndpoint('n'),
      route: {
        type: 'bezier' as const,
        points: [
          { x: 0, y: 0 },
          { x: 0, y: 0 },
        ],
      },
    }
    map.edges = [edge]
    const loop = selfLoopRoute(node)
    const expected = bezierPoint(
      loop.start,
      loop.controls[0],
      loop.controls[1],
      loop.end,
      0.5,
    )
    const loopFrame = edgeRenderEndpoints(map, edge)
    if (!loopFrame) throw new Error('frame missing')
    expect(edgeBezierPoint(loopFrame, edge, 0.5)).toEqual(expected)
  })

  it('rotates line routes and edge route points through the adapter', () => {
    const map = createEmptyMap('rotate routes')
    map.nodes = [
      { id: 'a', label: 'A', x: 0, y: 0 },
      { id: 'b', label: 'B', x: 200, y: 0 },
    ]
    map.lines = [
      {
        id: 'l',
        from: freeEndpoint({ x: 0, y: 0 }),
        to: freeEndpoint({ x: 200, y: 0 }),
        route: { type: 'polyline', points: [{ x: 100, y: 60 }] },
      },
    ]
    map.edges = [
      {
        id: 'e',
        from: nodeEndpoint('a'),
        to: nodeEndpoint('b'),
        route: { type: 'polyline', points: [{ x: 100, y: 60 }] },
      },
    ]
    const lineRef = geometryRefs(map).find(
      (ref): ref is Extract<GeometryRef, { kind: 'line-route' }> =>
        ref.kind === 'line-route',
    )
    const edgeRef = geometryRefs(map).find(
      (ref): ref is Extract<GeometryRef, { kind: 'edge-route' }> =>
        ref.kind === 'edge-route',
    )
    expect(lineRef && edgeRef).toBeTruthy()
    if (!lineRef || !edgeRef) return
    adapterFor(lineRef).rotate?.(lineRef, 90, { x: 0, y: 0 })
    adapterFor(edgeRef).rotate?.(edgeRef, 90, { x: 0, y: 0 })
    if (map.lines[0].to.kind !== 'free') throw new Error('expected free endpoint')
    expect(map.lines[0].to.point.x).toBeCloseTo(0, 6)
    expect(map.lines[0].to.point.y).toBeCloseTo(200, 6)
    expect(map.lines[0].route.points[0].x).toBeCloseTo(-60, 6)
    expect(map.lines[0].route.points[0].y).toBeCloseTo(100, 6)
    expect(map.edges[0].route.points[0].x).toBeCloseTo(-60, 6)
    expect(map.edges[0].route.points[0].y).toBeCloseTo(100, 6)
    // 连线端点仍由节点拥有，旋转只动控制点。
    expect(map.nodes[0]).toMatchObject({ x: 0, y: 0 })
    expect(map.nodes[1]).toMatchObject({ x: 200, y: 0 })
  })

  it('exposes render mode, outline, vertex handles and rotation anchors', () => {
    const map = mapWithAllKinds()
    const spot = map.nodes[0]
    const spotRef = geometryRefForNode(spot)
    expect(adapterFor(spotRef).renderMode?.(spotRef)).toBe('shape')
    expect(adapterFor(spotRef).vertexHandles?.(spotRef)).toBeUndefined()
    expect(adapterFor(spotRef).rotationAnchor?.(spotRef)).toEqual({ x: 0, y: -20 })

    const area = map.nodes[1]
    const areaRef = geometryRefForNode(area)
    expect(adapterFor(areaRef).renderMode?.(areaRef)).toBe('polygon')
    expect(adapterFor(areaRef).outlinePoints?.(areaRef)).toEqual(area.points)
    expect(adapterFor(areaRef).vertexHandles?.(areaRef)).toEqual(area.points)
    expect(adapterFor(areaRef).rotationAnchor?.(areaRef)).toEqual({ x: 0, y: 0 })
  })

  it('keeps the area representative point inside after a non-symmetric rotation', () => {
    const map = createEmptyMap('area rotate invariant')
    const area = {
      id: 'area',
      label: 'A',
      x: 50,
      y: 10,
      rotation: 0,
      primitive: 'area' as const,
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 0, y: 20 },
      ],
    }
    map.nodes = [area]
    const ref = geometryRefForNode(area)
    adapterFor(ref).rotate?.(ref, 30, { x: 50, y: 10 })
    expect(adapterFor(ref).contains?.(ref, { x: area.x, y: area.y })).toBe(true)
    expect(area.rotation).toBe(30)
  })

  it('scales geometry but keeps text size while scaling offsets', () => {
    const map = createEmptyMap('text offsets')
    const node = {
      id: 'n',
      label: 'N',
      x: 0,
      y: 0,
      width: 40,
      height: 40,
      textStyles: { label: { fontSize: 12, offset: { x: 5, y: 3 } } },
    }
    map.nodes = [node]
    map.lines = [
      {
        id: 'l',
        from: freeEndpoint({ x: 0, y: 0 }),
        to: freeEndpoint({ x: 100, y: 0 }),
        route: { type: 'straight', points: [] },
        textStyle: { fontSize: 12, offset: { x: 4, y: 2 } },
        labels: [{ text: 'a', fontSize: 12, offset: { x: 1, y: 2 } }],
      },
    ]
    scaleSelection(map, { nodes: ['n'], edges: [], lines: ['l'], measurements: [] }, 2, { x: 0, y: 0 })
    expect(node.textStyles?.label).toEqual({
      fontSize: 12,
      offset: { x: 10, y: 6 },
    })
    expect(map.lines[0].textStyle?.fontSize).toBe(12)
    expect(map.lines[0].textStyle?.offset).toEqual({ x: 8, y: 4 })
    expect(map.lines[0].labels?.[0]).toMatchObject({
      fontSize: 12,
      offset: { x: 2, y: 4 },
    })
  })
})
