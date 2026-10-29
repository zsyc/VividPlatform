import { describe, expect, it } from 'vitest'
import { resizeBackgroundDims, resizeNodeDims } from './resize'
import { MIN_NODE_SIZE } from './geometry'
import type { MapNode } from '../types/map'

function rect(): MapNode {
  return { id: 'n', label: '1', x: 0, y: 0, shape: 'rect', width: 100, height: 50 }
}

function circle(): MapNode {
  return { id: 'n', label: '1', x: 0, y: 0, shape: 'circle', width: 100, height: 100 }
}

describe('resizeNodeDims — edge handles (single axis)', () => {
  it('changes only the dragged axis on a rect edge', () => {
    // 'e' 只改宽度
    const e = resizeNodeDims(rect(), 'e', { x: 50, y: 0 }, { x: 150, y: 0 }, 100, 50)
    expect(e.width).toBeCloseTo(200, 6)
    expect(e.height).toBe(50)
    // 'n' 只改高度
    const n = resizeNodeDims(rect(), 'n', { x: 0, y: -25 }, { x: 0, y: -125 }, 100, 50)
    expect(n.width).toBe(100)
    expect(n.height).toBeCloseTo(150, 6)
  })

  it('clamps an edge at the minimum without reversing', () => {
    const past = resizeNodeDims(rect(), 'e', { x: 50, y: 0 }, { x: -300, y: 0 }, 100, 50)
    expect(past.width).toBe(MIN_NODE_SIZE)
    expect(past.height).toBe(50)
  })
})

describe('resizeNodeDims — corner handles (proportional)', () => {
  it('keeps the aspect ratio when dragging a rect corner', () => {
    // 锚点是左上(-50,-25)；se 手柄初始在(50,25)
    const dims = resizeNodeDims(rect(), 'se', { x: 50, y: 25 }, { x: 40, y: 20 }, 100, 50)
    expect(dims.width).toBeCloseTo(90, 6)
    expect(dims.height).toBeCloseTo(45, 6)
    expect(dims.width / dims.height).toBeCloseTo(2, 6)
  })

  it('enlarges proportionally when dragged outward', () => {
    const dims = resizeNodeDims(rect(), 'se', { x: 50, y: 25 }, { x: 150, y: 75 }, 100, 50)
    expect(dims.width / dims.height).toBeCloseTo(2, 6)
    expect(dims.width).toBeGreaterThan(100)
  })

  it('clamps at minimum without reverse-enlarging past the anchor', () => {
    const past = resizeNodeDims(rect(), 'se', { x: 50, y: 25 }, { x: -400, y: -300 }, 100, 50)
    // 等比缩到最小：较小的一边(高)触底 12，宽按 2:1 保持为 24
    expect(past.height).toBe(MIN_NODE_SIZE)
    expect(past.width).toBeCloseTo(24, 6)
  })
})

describe('resizeNodeDims — circle (always proportional)', () => {
  it('scales both axes uniformly on an edge handle', () => {
    const dims = resizeNodeDims(circle(), 'e', { x: 50, y: 0 }, { x: 40, y: 0 }, 100, 100)
    expect(dims.width).toBeCloseTo(90, 6)
    expect(dims.height).toBeCloseTo(90, 6)
  })

  it('does not reverse-enlarge past the anchor', () => {
    const past = resizeNodeDims(circle(), 'e', { x: 50, y: 0 }, { x: -300, y: 0 }, 100, 100)
    expect(past.width).toBe(MIN_NODE_SIZE)
    expect(past.height).toBe(MIN_NODE_SIZE)
  })
})

describe('resizeNodeDims — Shift snaps edge drags to regular (w=h)', () => {
  it('makes a rect square when dragging an edge with Shift', () => {
    // rect 100x50，'e' 手柄拖到宽 120；Shift 时宽=高=120
    const dims = resizeNodeDims(rect(), 'e', { x: 50, y: 0 }, { x: 70, y: 0 }, 100, 50, true)
    expect(dims.width).toBeCloseTo(120, 6)
    expect(dims.height).toBeCloseTo(120, 6)
  })

  it('does not affect circle (already uniform)', () => {
    const dims = resizeNodeDims(circle(), 'e', { x: 50, y: 0 }, { x: 40, y: 0 }, 100, 100, true)
    expect(dims.width).toBeCloseTo(90, 6)
    expect(dims.height).toBeCloseTo(90, 6)
  })
})

describe('resizeBackgroundDims', () => {
  // 200×100 的底图，box 为 x[0,200] y[0,100]，中心 (100,50)
  const center = { x: 100, y: 50 }

  it('stretches a single axis on an edge handle', () => {
    const shrink = resizeBackgroundDims('e', { x: 160, y: 50 }, { x: 200, y: 50 }, 200, 100, center, 0)
    expect(shrink.width).toBeCloseTo(160, 6)
    expect(shrink.height).toBe(100)
    const grow = resizeBackgroundDims('e', { x: 260, y: 50 }, { x: 200, y: 50 }, 200, 100, center, 0)
    expect(grow.width).toBeCloseTo(260, 6)
    expect(grow.height).toBe(100)
  })

  it('keeps the aspect ratio on a corner handle', () => {
    // se 手柄在 (200,100)，向内拖到 (180,90) → 等比 0.9
    const dims = resizeBackgroundDims('se', { x: 180, y: 90 }, { x: 200, y: 100 }, 200, 100, center, 0)
    expect(dims.width).toBeCloseTo(180, 6)
    expect(dims.height).toBeCloseTo(90, 6)
    expect(dims.width / dims.height).toBeCloseTo(2, 6)
  })

  it('clamps at the 24px minimum on an edge', () => {
    const dims = resizeBackgroundDims('e', { x: -500, y: 50 }, { x: 200, y: 50 }, 200, 100, center, 0)
    expect(dims.width).toBe(24)
    expect(dims.height).toBe(100)
  })
})
