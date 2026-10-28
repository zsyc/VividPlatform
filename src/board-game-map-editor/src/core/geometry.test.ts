import { describe, expect, it } from 'vitest'
import {
  bezierPoint,
  convertRoute,
  defaultRoute,
  nodeBounds,
  routePathD,
  screenToWorld,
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

describe('nodeBounds', () => {
  it('returns null for no nodes', () => {
    expect(nodeBounds([])).toBeNull()
  })

  it('covers all node positions', () => {
    expect(
      nodeBounds([
        { id: 'a', label: '1', x: -5, y: 10 },
        { id: 'b', label: '2', x: 15, y: -20 },
      ]),
    ).toEqual({ minX: -5, minY: -20, maxX: 15, maxY: 10 })
  })
})
