import { describe, expect, it } from 'vitest'
import {
  bezierPoint,
  bezierSegmentHandles,
  cubicControlsFromBezierHandle,
  moveBezierSegmentHandle,
  moveBezierAnchor,
  bezierRoutePoint,
  splitBezierControls,
  convertRoute,
  defaultRoute,
  distanceToLine,
  interiorAngleDeg,
  lineAngleDeg,
  measurementDefaultLabel,
  nodeBoundaryPoint,
  nodeBounds,
  nodeHeight,
  nodeShape,
  nodeSides,
  nodeWidth,
  orthogonalPath,
  pointInPolygon,
  polygonVertices,
  roundedPathD,
  routeEndDirection,
  routeEndAngleDeg,
  routePathD,
  routeStartDirection,
  screenToWorld,
  segmentAngleDeg,
  shapePathD,
  rotatePoint,
  signedDistanceToLine,
  isSimplePolygon,
  polygonArea,
  polygonRepresentativePoint,
  worldToScreen,
} from './geometry'
import type { Point } from '../types/map'

const from: Point = { x: 100, y: 50 }
const to: Point = { x: 400, y: 250 }

describe('coordinate transforms', () => {
  it('round-trips between world and screen coordinates', () => {
    const viewport = { x: 37.5, y: -18, k: 1.75 }
    const world = { x: 123.4, y: -56.7 }
    const screen = worldToScreen(world, viewport)
    const back = screenToWorld(screen, viewport)
    expect(back.x).toBeCloseTo(world.x, 10)
    expect(back.y).toBeCloseTo(world.y, 10)
  })

  it('keeps the point under the cursor fixed while zooming', () => {
    const viewport = { x: 20, y: 30, k: 1 }
    const cursor = { x: 240, y: 180 }
    const world = screenToWorld(cursor, viewport)
    const nextK = 2.5
    const nextViewport = {
      x: cursor.x - world.x * nextK,
      y: cursor.y - world.y * nextK,
      k: nextK,
    }
    expect(worldToScreen(world, nextViewport)).toEqual(cursor)
  })
})

describe('defaultRoute', () => {
  it('has no control points for a straight line', () => {
    expect(defaultRoute('straight', from, to)).toEqual({
      type: 'straight',
      points: [],
    })
  })

  it('generates one finite control point for a polyline', () => {
    const route = defaultRoute('polyline', from, to)
    expect(route.points).toHaveLength(1)
    expect(Number.isFinite(route.points[0].x)).toBe(true)
    expect(Number.isFinite(route.points[0].y)).toBe(true)
  })

  it('generates two finite control points for a bezier curve', () => {
    const route = defaultRoute('bezier', from, to)
    expect(route.points).toHaveLength(2)
    for (const point of route.points) {
      expect(Number.isFinite(point.x)).toBe(true)
      expect(Number.isFinite(point.y)).toBe(true)
    }
  })
})

describe('convertRoute', () => {
  it('drops control points when switching to straight', () => {
    const route = defaultRoute('bezier', from, to)
    expect(convertRoute(route, 'straight', from, to)).toEqual({
      type: 'straight',
      points: [],
    })
  })

  it('samples a bezier into polyline points on the curve', () => {
    const bezier = defaultRoute('bezier', from, to)
    const polyline = convertRoute(bezier, 'polyline', from, to)
    expect(polyline.points).toHaveLength(2)
    expect(polyline.points[0]).toEqual(
      bezierPoint(from, bezier.points[0], bezier.points[1], to, 1 / 3),
    )
    expect(polyline.points[1]).toEqual(
      bezierPoint(from, bezier.points[0], bezier.points[1], to, 2 / 3),
    )
  })

  it('keeps first and last polyline controls when switching to bezier', () => {
    const polyline = {
      type: 'polyline' as const,
      points: [
        { x: 150, y: 20 },
        { x: 250, y: 80 },
        { x: 350, y: 200 },
      ],
    }
    const bezier = convertRoute(polyline, 'bezier', from, to)
    expect(bezier.type).toBe('bezier')
    expect(bezier.points).toEqual([
      { x: 150, y: 20 },
      { x: 350, y: 200 },
    ])
  })

  it('builds a usable bezier from a single polyline control point', () => {
    const polyline = {
      type: 'polyline' as const,
      points: [{ x: 250, y: 100 }],
    }
    const bezier = convertRoute(polyline, 'bezier', from, to)
    expect(bezier.points).toHaveLength(2)
    expect(bezier.points[0]).toEqual({ x: 250, y: 100 })
    expect(bezier.points[1]).not.toEqual(bezier.points[0])
  })
})

describe('routePathD', () => {
  it('renders straight lines with a line command', () => {
    expect(routePathD(from, [], to, 'straight')).toBe(
      'M 100 50 L 400 250',
    )
  })

  it('renders polyline through all controls', () => {
    const d = routePathD(from, [{ x: 200, y: 100 }], to, 'polyline')
    expect(d).toBe('M 100 50 L 200 100 L 400 250')
  })

  it('renders cubic bezier with two controls', () => {
    const d = routePathD(
      from,
      [
        { x: 150, y: 0 },
        { x: 350, y: 300 },
      ],
      to,
      'bezier',
    )
    expect(d).toContain(' C ')
    expect(d.endsWith('400 250')).toBe(true)
  })

  it('falls back to a quadratic when bezier has one control', () => {
    const d = routePathD(from, [{ x: 200, y: 0 }], to, 'bezier')
    expect(d).toContain(' Q ')
  })
})

describe('single exterior Bézier handles', () => {
  it('maps a cubic segment to one handle and reconstructs its cubic controls', () => {
    const start = { x: 0, y: 0 }
    const end = { x: 9, y: 0 }
    const controls = [{ x: 3, y: 6 }, { x: 6, y: 6 }]
    const [handle] = bezierSegmentHandles(start, controls, end)

    expect(handle).toEqual({ x: 4.5, y: 9 })
    expect(cubicControlsFromBezierHandle(start, end, handle)).toEqual(controls)
  })

  it('returns and edits one independent handle per encoded cubic segment', () => {
    const start = { x: 0, y: 0 }
    const middle = { x: 10, y: 10 }
    const end = { x: 20, y: 0 }
    const secondControls = cubicControlsFromBezierHandle(middle, end, { x: 15, y: 10 })
    const controls = [
      { x: 2, y: 4 }, { x: 7, y: 8 }, middle,
      ...secondControls,
    ]
    const handles = bezierSegmentHandles(start, controls, end)
    expect(handles).toHaveLength(2)

    const changedFirst = cubicControlsFromBezierHandle(start, middle, { x: 5, y: 20 })
    expect(changedFirst).not.toEqual(controls.slice(0, 2))
    expect(cubicControlsFromBezierHandle(middle, end, handles[1])).toEqual(secondControls)
    expect(controls[2]).toEqual(middle)
  })

  it('returns no handles for malformed cubic control arrays', () => {
    expect(bezierSegmentHandles(from, [{ x: 1, y: 2 }], to)).toEqual([])
  })

  it('keeps arbitrary existing cubic controls unchanged until its handle moves', () => {
    const start = { x: 0, y: 0 }
    const middle = { x: 10, y: 10 }
    const end = { x: 20, y: 0 }
    const controls = [
      { x: 2, y: 5 }, { x: 8, y: 3 }, middle,
      { x: 13, y: 6 }, { x: 17, y: 3 },
    ]
    const original = structuredClone(controls)
    const handle = bezierSegmentHandles(start, controls, end)[0]
    expect(moveBezierSegmentHandle(start, controls, end, 0, handle)).toEqual(original.slice(0, 2))

    const moved = moveBezierSegmentHandle(start, controls, end, 0, {
      x: handle.x + 6,
      y: handle.y - 3,
    })
    expect(moved).toEqual([
      { x: controls[0].x + 4, y: controls[0].y - 2 },
      { x: controls[1].x + 4, y: controls[1].y - 2 },
    ])
    expect(controls.slice(3)).toEqual(original.slice(3))
  })

  it('moves an interior anchor and only its adjacent cubic controls', () => {
    const points = [
      { x: 2, y: 0 }, { x: 8, y: 0 }, { x: 10, y: 5 },
      { x: 12, y: 10 }, { x: 18, y: 10 },
    ]
    const moved = moveBezierAnchor(points, 2, { x: 15, y: 2 })
    expect(moved).toEqual([
      { x: 2, y: 0 }, { x: 13, y: -3 }, { x: 15, y: 2 },
      { x: 17, y: 7 }, { x: 18, y: 10 },
    ])
    expect(points[0]).toEqual({ x: 2, y: 0 })
    expect(points[4]).toEqual({ x: 18, y: 10 })
  })

  it('rejects cubic endpoints and non-anchor route point indices', () => {
    const points = [
      { x: 2, y: 0 }, { x: 8, y: 0 }, { x: 10, y: 5 },
      { x: 12, y: 10 }, { x: 18, y: 10 },
    ]
    expect(moveBezierAnchor(points, 1, { x: 0, y: 0 })).toBeNull()
    expect(moveBezierAnchor(points, 5, { x: 0, y: 0 })).toBeNull()
  })
})

describe('multi-segment bezier routes', () => {
  it('renders continuous cubic segments from the compact route point encoding', () => {
    const start = { x: 0, y: 0 }
    const controls = [
      { x: 20, y: 0 }, { x: 30, y: 20 }, { x: 50, y: 20 },
      { x: 70, y: 20 }, { x: 80, y: 0 },
    ]
    const d = routePathD(start, controls, { x: 100, y: 0 }, 'bezier')
    expect((d.match(/ C /g) ?? []).length).toBe(2)
    expect(bezierRoutePoint(start, controls, { x: 100, y: 0 }, 0.5)).toEqual({ x: 50, y: 20 })
  })

  it('splits a cubic without changing its geometric locus', () => {
    const start = { x: 0, y: 0 }
    const end = { x: 100, y: 0 }
    const controls = [{ x: 10, y: 80 }, { x: 90, y: 80 }]
    const split = splitBezierControls(start, controls, end, 0.4)
    expect(split).not.toBeNull()
    expect(bezierRoutePoint(start, controls, end, 0.4).x).toBeCloseTo(split!.point.x, 8)
    expect(bezierRoutePoint(start, controls, end, 0.4).y).toBeCloseTo(split!.point.y, 8)
    expect(bezierRoutePoint(start, split!.controls, end, 0.5).x).toBeCloseTo(split!.point.x, 8)
    expect(bezierRoutePoint(start, split!.controls, end, 0.5).y).toBeCloseTo(split!.point.y, 8)
    for (const t of [0, 0.1, 0.25, 0.6, 0.9, 1]) {
      const oldPoint = bezierRoutePoint(start, controls, end, t)
      const mappedT = t <= 0.4 ? (t / 0.4) * 0.5 : (0.5 + ((t - 0.4) / 0.6) * 0.5)
      const newPoint = bezierRoutePoint(start, split!.controls, end, mappedT)
      expect(newPoint.x).toBeCloseTo(oldPoint.x, 6)
      expect(newPoint.y).toBeCloseTo(oldPoint.y, 6)
    }
  })
})

describe('measurement angles', () => {
  it('measures a segment angle relative to horizontal', () => {
    expect(segmentAngleDeg({ x: 0, y: 0 }, { x: 10, y: 0 })).toBe(0)
    expect(segmentAngleDeg({ x: 0, y: 0 }, { x: 0, y: 10 })).toBe(90)
    expect(segmentAngleDeg({ x: 0, y: 0 }, { x: 10, y: -10 })).toBe(-45)
  })

  it('measures the interior angle at the middle point', () => {
    expect(
      interiorAngleDeg({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 1 }),
    ).toBeCloseTo(90, 10)
    expect(
      interiorAngleDeg({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: -1, y: 0 }),
    ).toBeCloseTo(180, 10)
    expect(
      interiorAngleDeg({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 }),
    ).toBe(0)
  })

  it('computes the tangent angle at the route end', () => {
    expect(routeEndAngleDeg({ x: 0, y: 0 }, [], { x: 10, y: 0 }, 'straight')).toBe(0)
    expect(
      routeEndAngleDeg({ x: 0, y: 0 }, [{ x: 0, y: 5 }], { x: 0, y: 10 }, 'polyline'),
    ).toBe(90)
    expect(
      routeEndAngleDeg({ x: 0, y: 0 }, [{ x: 5, y: 0 }, { x: 9, y: 0 }], { x: 10, y: 0 }, 'bezier'),
    ).toBe(0)
  })

  it('measures the distance from a point to a line', () => {
    expect(distanceToLine({ x: 0, y: 5 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBeCloseTo(5, 10)
    expect(distanceToLine({ x: 5, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBeCloseTo(0, 10)
  })

  it('computes a signed distance so the two sides differ', () => {
    const a = { x: 0, y: 0 }
    const b = { x: 10, y: 0 }
    const above = signedDistanceToLine({ x: 5, y: 5 }, a, b)
    const below = signedDistanceToLine({ x: 5, y: -5 }, a, b)
    expect(above).toBeCloseTo(5, 10)
    expect(below).toBeCloseTo(-5, 10)
  })

  it('measures the line direction angle', () => {
    expect(lineAngleDeg({ x: 0, y: 0 }, { x: 10, y: 0 })).toBe(0)
    expect(lineAngleDeg({ x: 0, y: 0 }, { x: 0, y: 10 })).toBe(90)
  })

  it('places a length label at the midpoint with a perpendicular offset', () => {
    const pos = measurementDefaultLabel('length', [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ])
    expect(pos.x).toBeCloseTo(5, 10)
    expect(pos.y).toBeCloseTo(16, 10)
  })

  it('places an angle label inside the interior along the bisector', () => {
    const pos = measurementDefaultLabel('angle', [
      { x: 10, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 10 },
    ])
    const len = Math.hypot(pos.x, pos.y)
    expect(len).toBeCloseTo(22, 10)
    expect(pos.x).toBeCloseTo(pos.y, 6)
  })
})

describe('rotatePoint', () => {
  it('rotates around the center by the given degrees', () => {
    const center = { x: 10, y: 10 }
    const p = { x: 20, y: 10 }
    expect(rotatePoint(p, center, 0)).toEqual({ x: 20, y: 10 })
    const rotated = rotatePoint(p, center, 90)
    expect(rotated.x).toBeCloseTo(10, 10)
    expect(rotated.y).toBeCloseTo(20, 10)
  })

  it('keeps the center fixed', () => {
    const center = { x: 5, y: 5 }
    const rotated = rotatePoint(center, center, 37)
    expect(rotated.x).toBeCloseTo(5, 10)
    expect(rotated.y).toBeCloseTo(5, 10)
  })
})

describe('nodeBounds', () => {
  it('returns null for no nodes', () => {
    expect(nodeBounds([])).toBeNull()
  })

  it('covers node positions plus default shape radius', () => {
    expect(
      nodeBounds([
        { id: 'a', label: '1', x: -5, y: 10 },
        { id: 'b', label: '2', x: 15, y: -20 },
      ]),
    ).toEqual({ minX: -30, minY: -45, maxX: 40, maxY: 35 })
  })

  it('accounts for custom node sizes', () => {
    expect(
      nodeBounds([
        { id: 'a', label: '1', x: 0, y: 0, width: 100, height: 20 },
        { id: 'b', label: '2', x: 50, y: 0, width: 20, height: 100 },
      ]),
    ).toEqual({ minX: -50, minY: -50, maxX: 60, maxY: 50 })
  })
})

describe('nodeSides', () => {
  it('defaults to 5 and clamps to 3–12', () => {
    expect(nodeSides({})).toBe(5)
    expect(nodeSides({ sides: 2 })).toBe(3)
    expect(nodeSides({ sides: 99 })).toBe(12)
    expect(nodeSides({ sides: 2.7 })).toBe(5)
    expect(nodeSides({ sides: 6 })).toBe(6)
  })
})

describe('node shape size helpers', () => {
  it('defaults to circle / 50×50', () => {
    expect(nodeShape({})).toBe('circle')
    expect(nodeWidth({})).toBe(50)
    expect(nodeHeight({})).toBe(50)
  })

  it('honors explicit shape and size', () => {
    expect(nodeShape({ shape: 'rect' })).toBe('rect')
    expect(nodeWidth({ width: 80 })).toBe(80)
    expect(nodeHeight({ height: 60 })).toBe(60)
  })
})

describe('polygonVertices', () => {
  it('builds a triangle pointing up with the first vertex on top', () => {
    const points = polygonVertices(2, 2, 3)
    expect(points).toHaveLength(3)
    expect(points[0].x).toBeCloseTo(0, 10)
    expect(points[0].y).toBeCloseTo(-1, 10)
    expect(points[1].x).toBeCloseTo(Math.sqrt(3) / 2, 10)
    expect(points[1].y).toBeCloseTo(0.5, 10)
    expect(points[2].x).toBeCloseTo(-Math.sqrt(3) / 2, 10)
    expect(points[2].y).toBeCloseTo(0.5, 10)
  })

  it('clamps side count to 3–12', () => {
    expect(polygonVertices(10, 10, 2)).toHaveLength(3)
    expect(polygonVertices(10, 10, 99)).toHaveLength(12)
  })
})

describe('shapePathD', () => {
  it('returns null for shapes rendered directly as SVG elements', () => {
    expect(shapePathD('circle', 40, 40, 1, 5)).toBeNull()
    expect(shapePathD('rect', 40, 40, 1, 5)).toBeNull()
    expect(shapePathD('ellipse', 40, 40, 1, 5)).toBeNull()
  })

  it('builds a closed triangle path scaled by k', () => {
    const d = shapePathD('triangle', 40, 40, 2, 5)
    expect(d).toBe('M 0 -40 L 34.64 20 L -34.64 20 Z')
  })

  it('builds a closed polygon path', () => {
    const d = shapePathD('polygon', 40, 40, 1, 5)
    expect(d).not.toBeNull()
    expect(d!.startsWith('M 0 -20 ')).toBe(true)
    expect(d!.endsWith('Z')).toBe(true)
    expect(d).toContain('L ')
  })
})

describe('node boundary and orthogonal routes', () => {
  it('finds the boundary of a circle along a direction', () => {
    const node = { id: 'n', label: '1', x: 10, y: 20, width: 40, height: 40 }
    expect(nodeBoundaryPoint(node, { x: 1, y: 0 })).toEqual({ x: 30, y: 20 })
    const up = nodeBoundaryPoint(node, { x: 0, y: -2 })
    expect(up.x).toBeCloseTo(10, 6)
    expect(up.y).toBeCloseTo(0, 6)
  })

  it('accounts for rotation when finding the boundary', () => {
    const node = {
      id: 'n',
      label: '1',
      x: 0,
      y: 0,
      shape: 'rect' as const,
      width: 100,
      height: 50,
      rotation: 90,
    }
    // 旋转 90° 后，水平方向的边界由半高 25 决定。
    expect(nodeBoundaryPoint(node, { x: 1, y: 0 }).x).toBeCloseTo(25, 6)
  })

  it('builds an automatic elbow for orthogonal routes', () => {
    expect(orthogonalPath({ x: 0, y: 0 }, [], { x: 100, y: 50 })).toEqual([
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 50 },
      { x: 100, y: 50 },
    ])
  })

  it('inserts elbows before and after waypoints', () => {
    expect(
      orthogonalPath({ x: 0, y: 0 }, [{ x: 40, y: 30 }], { x: 100, y: 50 }),
    ).toEqual([
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: 40, y: 30 },
      { x: 100, y: 30 },
      { x: 100, y: 50 },
    ])
  })

  it('rounds corners without changing the endpoints', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 50 },
    ]
    const sharp = roundedPathD(points, 0)
    expect(sharp).toContain('M 0 0')
    expect(sharp).toContain('L 50 50')
    const round = roundedPathD(points, 10)
    expect(round).toContain('Q')
    expect(round.startsWith('M 0 0')).toBe(true)
    expect(round.endsWith('L 50 50')).toBe(true)
  })

  it('reports orthogonal start and end directions', () => {
    const start = routeStartDirection(
      { x: 0, y: 0 },
      [],
      { x: 100, y: 50 },
      'orthogonal',
    )
    expect(start.x).toBeCloseTo(1, 6)
    expect(start.y).toBeCloseTo(0, 6)
    const end = routeEndDirection(
      { x: 0, y: 0 },
      [],
      { x: 100, y: 50 },
      'orthogonal',
    )
    expect(end.x).toBeCloseTo(1, 6)
    expect(end.y).toBeCloseTo(0, 6)
  })
})

describe('editable orthogonal routes', () => {
  it('seeds a draggable elbow when creating an orthogonal route', () => {
    const route = defaultRoute('orthogonal', { x: 0, y: 0 }, { x: 100, y: 50 })
    expect(route).toEqual({
      type: 'orthogonal',
      points: [{ x: 50, y: 50 }],
    })
    expect(orthogonalPath({ x: 0, y: 0 }, route.points, { x: 100, y: 50 })).toEqual([
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 50 },
      { x: 100, y: 50 },
    ])
  })

  it('keeps an elbow when converting a straight route to orthogonal', () => {
    const route = convertRoute(
      { type: 'straight', points: [] },
      'orthogonal',
      { x: 0, y: 0 },
      { x: 40, y: 100 },
    )
    expect(route).toEqual({
      type: 'orthogonal',
      points: [{ x: 0, y: 50 }],
    })
  })
})

describe('pointInPolygon', () => {
  const square = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 0, y: 100 },
  ]

  it('detects a point inside and outside a convex polygon', () => {
    expect(pointInPolygon(square, { x: 50, y: 50 })).toBe(true)
    expect(pointInPolygon(square, { x: 150, y: 50 })).toBe(false)
    expect(pointInPolygon(square, { x: -1, y: 50 })).toBe(false)
  })

  it('handles a concave polygon', () => {
    // L 形：右侧中部是缺角
    const lShape = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 40 },
      { x: 40, y: 40 },
      { x: 40, y: 100 },
      { x: 0, y: 100 },
    ]
    expect(pointInPolygon(lShape, { x: 20, y: 20 })).toBe(true)
    expect(pointInPolygon(lShape, { x: 80, y: 80 })).toBe(false)
    expect(pointInPolygon(lShape, { x: 20, y: 80 })).toBe(true)
  })

  it('returns false for degenerate input', () => {
    expect(pointInPolygon([], { x: 0, y: 0 })).toBe(false)
    expect(pointInPolygon([{ x: 0, y: 0 }], { x: 0, y: 0 })).toBe(false)
    expect(
      pointInPolygon(
        [
          { x: 0, y: 0 },
          { x: Number.NaN, y: 0 },
          { x: 10, y: 10 },
        ],
        { x: 1, y: 1 },
      ),
    ).toBe(false)
  })
})

describe('polygon helpers', () => {
  it('computes absolute area regardless of winding', () => {
    const square = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ]
    expect(polygonArea(square)).toBe(100)
    expect(polygonArea([...square].reverse())).toBe(100)
    expect(polygonArea(square.slice(0, 2))).toBe(0)
  })

  it('accepts a simple polygon and rejects self-intersection', () => {
    expect(
      isSimplePolygon([
        { x: 0, y: 0 },
        { x: 40, y: 0 },
        { x: 40, y: 40 },
        { x: 0, y: 40 },
      ]),
    ).toBe(true)
    expect(
      isSimplePolygon([
        { x: 0, y: 0 },
        { x: 40, y: 40 },
        { x: 40, y: 0 },
        { x: 0, y: 40 },
      ]),
    ).toBe(false)
  })

  it('rejects duplicate vertices and degenerate polygons', () => {
    expect(
      isSimplePolygon([
        { x: 0, y: 0 },
        { x: 20, y: 0 },
        { x: 20, y: 0 },
        { x: 0, y: 20 },
      ]),
    ).toBe(false)
    expect(
      isSimplePolygon([
        { x: 0, y: 0 },
        { x: 10, y: 10 },
        { x: 20, y: 20 },
      ]),
    ).toBe(false)
  })

  it('picks an interior representative point for a concave polygon', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 40 },
      { x: 40, y: 40 },
      { x: 40, y: 100 },
      { x: 0, y: 100 },
    ]
    const point = polygonRepresentativePoint(points)
    expect(point).toBeTruthy()
    if (!point) return
    let inside = false
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const a = points[i]
      const b = points[j]
      if (
        a.y > point.y !== b.y > point.y &&
        point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
      ) {
        inside = !inside
      }
    }
    expect(inside).toBe(true)
  })
})
