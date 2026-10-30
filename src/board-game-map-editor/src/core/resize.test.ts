import { describe, expect, it } from 'vitest'
import {
  resizeBackgroundDims,
  resizeBackgroundFrame,
  nodeResizeStart,
  resizeNodeDims,
  resizeNodeFrame,
  scaleGroup,
} from './resize'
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

describe('standard-anchor frames', () => {
  it('keeps the opposite edge fixed when resizing a node', () => {
    const node = rect()
    const frame = resizeNodeFrame(
      nodeResizeStart(node),
      'e',
      { x: 50, y: 0 },
      { x: 150, y: 0 },
      100,
      50,
    )
    expect(frame.width).toBeCloseTo(200, 6)
    expect(frame.height).toBe(50)
    expect(frame.x).toBeCloseTo(-50, 6)
    expect(frame.center.x).toBeCloseTo(50, 6)
  })

  it('keeps the opposite corner fixed for a background box', () => {
    const frame = resizeBackgroundFrame(
      'se',
      { x: 130, y: 80 },
      { x: 100, y: 50 },
      100,
      50,
      { x: 50, y: 25 },
      0,
    )
    // 角手柄等比缩放：投影比例 1.36。
    expect(frame.width).toBeCloseTo(136, 6)
    expect(frame.height).toBeCloseTo(68, 6)
    expect(frame.x).toBeCloseTo(0, 6)
    expect(frame.y).toBeCloseTo(0, 6)
  })

  it('supports a shifted background origin', () => {
    const frame = resizeBackgroundFrame(
      'se',
      { x: 220, y: 130 },
      { x: 200, y: 100 },
      100,
      50,
      { x: 150, y: 75 },
      0,
    )
    // 锚点 (100,50) 固定；投影比例 1.28。
    expect(frame.width).toBeCloseTo(128, 6)
    expect(frame.height).toBeCloseTo(64, 6)
    expect(frame.x).toBeCloseTo(100, 6)
    expect(frame.y).toBeCloseTo(50, 6)
  })

  it('stretches a background on one axis with an edge handle', () => {
    // 东侧手柄：只改宽度，高度不变，左边缘固定。
    const frame = resizeBackgroundFrame(
      'e',
      { x: 160, y: 25 },
      { x: 100, y: 25 },
      100,
      50,
      { x: 50, y: 25 },
      0,
    )
    expect(frame.width).toBeCloseTo(160, 6)
    expect(frame.height).toBeCloseTo(50, 6)
    expect(frame.x).toBeCloseTo(0, 6)
    expect(frame.y).toBeCloseTo(0, 6)
  })

  it('keeps the start aspect ratio with Shift on an edge handle', () => {
    // 东侧手柄 + Shift：宽度拖到 200，高度按 100:50 推出 100；左边缘固定，垂直居中。
    const frame = resizeBackgroundFrame(
      'e',
      { x: 200, y: 25 },
      { x: 100, y: 25 },
      100,
      50,
      { x: 50, y: 25 },
      0,
      true,
    )
    expect(frame.width).toBeCloseTo(200, 6)
    expect(frame.height).toBeCloseTo(100, 6)
    expect(frame.x).toBeCloseTo(0, 6)
    // 垂直方向以中心为轴向上/下各长 25。
    expect(frame.y).toBeCloseTo(-25, 6)
  })

  it('keeps the start aspect ratio with Shift on a vertical edge handle', () => {
    const frame = resizeBackgroundFrame(
      's',
      { x: 50, y: 100 },
      { x: 50, y: 50 },
      100,
      50,
      { x: 50, y: 25 },
      0,
      true,
    )
    expect(frame.height).toBeCloseTo(100, 6)
    expect(frame.width).toBeCloseTo(200, 6)
    // 上边缘固定时，水平以中心为轴左右各长 50。
    expect(frame.y).toBeCloseTo(0, 6)
    expect(frame.x).toBeCloseTo(-50, 6)
  })

  it('clamps the aspect-locked size so both axes stay above the minimum', () => {
    // 极度压扁：先钳宽度到 24，但高度会低于 24，于是按比例回推到 48×24。
    const frame = resizeBackgroundFrame(
      'e',
      { x: -100, y: 25 },
      { x: 100, y: 25 },
      100,
      50,
      { x: 50, y: 25 },
      0,
      true,
    )
    expect(frame.width).toBeCloseTo(48, 6)
    expect(frame.height).toBeCloseTo(24, 6)
  })
})

describe('scaleGroup', () => {
  it('scales selected nodes and only fully internal edge controls', () => {
    const nodes: MapNode[] = [
      { id: 'a', label: '1', x: 10, y: 10, width: 20, height: 20 },
      { id: 'b', label: '2', x: 30, y: 10, width: 20, height: 20 },
      { id: 'c', label: '3', x: 90, y: 10, width: 20, height: 20 },
    ]
    const edges = [
      {
        id: 'internal',
        from: 'a',
        to: 'b',
        route: { type: 'polyline' as const, points: [{ x: 20, y: 0 }] },
      },
      {
        id: 'external',
        from: 'a',
        to: 'c',
        route: { type: 'polyline' as const, points: [{ x: 50, y: 0 }] },
      },
    ]
    const result = scaleGroup(nodes, edges, new Set(['a', 'b']), { x: 0, y: 0 }, 2)
    expect(result.nodes.get('a')).toEqual({ x: 20, y: 20, width: 40, height: 40 })
    expect(result.nodes.get('c')).toBeUndefined()
    expect(result.edgePoints.get('internal')).toEqual([{ x: 40, y: 0 }])
    expect(result.edgePoints.has('external')).toBe(false)
  })
})

describe('rotated standard-anchor frames', () => {
  const node: MapNode = {
    id: 'n',
    label: '1',
    x: 10,
    y: 20,
    shape: 'rect',
    width: 100,
    height: 50,
    rotation: 30,
  }

  function corner(
    center: { x: number; y: number },
    dx: number,
    dy: number,
    width: number,
    height: number,
  ) {
    const local = { x: (dx * width) / 2, y: (dy * height) / 2 }
    const rad = (30 * Math.PI) / 180
    return {
      x: center.x + local.x * Math.cos(rad) - local.y * Math.sin(rad),
      y: center.y + local.x * Math.sin(rad) + local.y * Math.cos(rad),
    }
  }

  it('keeps the opposite corner fixed for a rotated node', () => {
    const startWorld = corner({ x: node.x, y: node.y }, 1, 1, 100, 50)
    const world = {
      x: startWorld.x + 40 * Math.cos((30 * Math.PI) / 180),
      y: startWorld.y + 40 * Math.sin((30 * Math.PI) / 180) + 20,
    }
    const frame = resizeNodeFrame(nodeResizeStart(node), 'se', startWorld, world, 100, 50)
    const after = corner(frame.center, -1, -1, frame.width, frame.height)
    const before = corner({ x: node.x, y: node.y }, -1, -1, 100, 50)
    expect(after.x).toBeCloseTo(before.x, 6)
    expect(after.y).toBeCloseTo(before.y, 6)
  })

  it('keeps the opposite edge fixed for a rotated node', () => {
    const startWorld = corner({ x: node.x, y: node.y }, 1, 0, 100, 50)
    const world = {
      x: startWorld.x + 30 * Math.cos((30 * Math.PI) / 180),
      y: startWorld.y + 30 * Math.sin((30 * Math.PI) / 180),
    }
    const frame = resizeNodeFrame(nodeResizeStart(node), 'e', startWorld, world, 100, 50)
    const rad = (30 * Math.PI) / 180
    const opposite = {
      x: frame.center.x - frame.width / 2 * Math.cos(rad),
      y: frame.center.y - frame.width / 2 * Math.sin(rad),
    }
    const before = {
      x: node.x - 50 * Math.cos(rad),
      y: node.y - 50 * Math.sin(rad),
    }
    expect(opposite.x).toBeCloseTo(before.x, 6)
    expect(opposite.y).toBeCloseTo(before.y, 6)
  })
})

describe('node resize drag loop (regression)', () => {
  it('keeps the opposite corner fixed across successive frames', () => {
    const node = rect()
    const startWorld = { x: 50, y: 25 }
    const start = nodeResizeStart(node)

    for (let step = 1; step <= 20; step += 1) {
      const frame = resizeNodeFrame(
        start,
        'se',
        startWorld,
        { x: 50 + step * 5, y: 25 + step * 2.5 },
        100,
        50,
      )
      // 模拟组件把 frame 写回当前节点：下一帧仍只能用起始快照。
      node.x = frame.center.x
      node.y = frame.center.y
      node.width = frame.width
      node.height = frame.height

      expect(frame.center.x - frame.width / 2).toBeCloseTo(-50, 6)
      expect(frame.center.y - frame.height / 2).toBeCloseTo(-25, 6)
    }
  })

  it('keeps a rotated opposite corner fixed across successive frames', () => {
    const node: MapNode = {
      ...rect(),
      rotation: 30,
    }
    const rad = (30 * Math.PI) / 180
    const corner = (dx: number, dy: number) => ({
      x: node.x + (dx * 100) / 2 * Math.cos(rad) - (dy * 50) / 2 * Math.sin(rad),
      y: node.y + (dx * 100) / 2 * Math.sin(rad) + (dy * 50) / 2 * Math.cos(rad),
    })
    const startWorld = corner(1, 1)
    const start = nodeResizeStart(node)
    const before = corner(-1, -1)

    for (let step = 1; step <= 20; step += 1) {
      const frame = resizeNodeFrame(
        start,
        'se',
        startWorld,
        { x: startWorld.x + step * 3, y: startWorld.y + step * 2 },
        100,
        50,
      )
      node.x = frame.center.x
      node.y = frame.center.y
      node.width = frame.width
      node.height = frame.height

      const after = {
        x: frame.center.x - (frame.width / 2) * Math.cos(rad) + (frame.height / 2) * Math.sin(rad),
        y: frame.center.y - (frame.width / 2) * Math.sin(rad) - (frame.height / 2) * Math.cos(rad),
      }
      expect(after.x).toBeCloseTo(before.x, 6)
      expect(after.y).toBeCloseTo(before.y, 6)
    }
  })

  it('does not read the live node after the snapshot was taken', () => {
    const node = rect()
    const start = nodeResizeStart(node)
    node.x = 400
    node.y = -300
    node.width = 999
    node.height = 111

    const frame = resizeNodeFrame(start, 'e', { x: 50, y: 0 }, { x: 150, y: 0 }, 100, 50)
    expect(frame.width).toBeCloseTo(200, 6)
    expect(frame.height).toBeCloseTo(50, 6)
    expect(frame.center.x).toBeCloseTo(50, 6)
    expect(frame.center.y).toBeCloseTo(0, 6)
  })
})
