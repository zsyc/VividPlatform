import type { BoardMap } from '../types/map'

export interface Box {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export interface BoxSelectResult {
  nodes: string[]
  lines: string[]
  edges: string[]
}

/** 世界坐标矩形内的点。 */
function pointInBox(x: number, y: number, box: Box): boolean {
  return (
    x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY
  )
}

/** 两线段是否相交（端点接触也算）。 */
function segmentsIntersect(
  a1: { x: number; y: number },
  a2: { x: number; y: number },
  b1: { x: number; y: number },
  b2: { x: number; y: number },
): boolean {
  const orientation = (
    p: { x: number; y: number },
    q: { x: number; y: number },
    r: { x: number; y: number },
  ): number => {
    const cross = (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
    if (Math.abs(cross) < 1e-9) return 0
    return cross > 0 ? 1 : 2
  }
  const onSegment = (
    p: { x: number; y: number },
    q: { x: number; y: number },
    r: { x: number; y: number },
  ): boolean =>
    q.x <= Math.max(p.x, r.x) &&
    q.x >= Math.min(p.x, r.x) &&
    q.y <= Math.max(p.y, r.y) &&
    q.y >= Math.min(p.y, r.y)

  const o1 = orientation(a1, a2, b1)
  const o2 = orientation(a1, a2, b2)
  const o3 = orientation(b1, b2, a1)
  const o4 = orientation(b1, b2, a2)

  if (o1 !== o2 && o3 !== o4) return true
  if (o1 === 0 && onSegment(a1, b1, a2)) return true
  if (o2 === 0 && onSegment(a1, b2, a2)) return true
  if (o3 === 0 && onSegment(b1, a1, b2)) return true
  if (o4 === 0 && onSegment(b1, a2, b2)) return true
  return false
}

/** 线段是否命中框：端点在框内，或线段穿过框边界。 */
function lineHitsBox(
  from: { x: number; y: number },
  to: { x: number; y: number },
  box: Box,
): boolean {
  if (pointInBox(from.x, from.y, box) || pointInBox(to.x, to.y, box)) {
    return true
  }
  const frame: Array<
    [{ x: number; y: number }, { x: number; y: number }]
  > = [
    [{ x: box.minX, y: box.minY }, { x: box.maxX, y: box.minY }],
    [{ x: box.maxX, y: box.minY }, { x: box.maxX, y: box.maxY }],
    [{ x: box.maxX, y: box.maxY }, { x: box.minX, y: box.maxY }],
    [{ x: box.minX, y: box.maxY }, { x: box.minX, y: box.minY }],
  ]
  return frame.some(([p1, p2]) =>
    segmentsIntersect(from, to, p1, p2),
  )
}

/**
 * 框选：框里有什么就选中什么。
 * - 节点：中心点在框内
 * - 线条：端点在框内，或线段穿过框
 * - 连线：两个端点节点都在框内
 * （测量不参与框选，单独点击/删除）
 */
export function boxSelect(doc: BoardMap, box: Box): BoxSelectResult {
  const nodes = doc.nodes
    .filter((node) => pointInBox(node.x, node.y, box))
    .map((node) => node.id)
  const nodeSet = new Set(nodes)

  const lines = doc.lines
    .filter((line) => lineHitsBox(line.from, line.to, box))
    .map((line) => line.id)

  const edges = doc.edges
    .filter((edge) => nodeSet.has(edge.from) && nodeSet.has(edge.to))
    .map((edge) => edge.id)

  return { nodes, lines, edges }
}

/**
 * 编辑模式左键点空白的决策：
 * - 有选中 → 取消选中
 * - 没选中且编辑模式开 → 新建节点
 * - 没选中且编辑模式关 → 什么都不做
 */
export function resolveEmptyClick(
  createOnEmpty: boolean,
  hasSelection: boolean,
): 'create' | 'deselect' | 'none' {
  if (hasSelection) return 'deselect'
  if (createOnEmpty) return 'create'
  return 'none'
}
