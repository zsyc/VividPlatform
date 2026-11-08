import type { BoardMap, Point } from '../types/map'
import { distance } from './geometry'
import {
  type GeometryBounds,
  type SnapKind,
  SNAP_PRIORITY,
} from './geometry-primitives'
import {
  adapterFor,
  edgeJunctionPoint,
  geometryRefs,
  resolveLineJunctionPoint,
  type GeometrySnapTarget,
} from './geometry-adapters'

export { SNAP_PRIORITY } from './geometry-primitives'
export type { SnapKind } from './geometry-primitives'
export {
  closestPointOnSegment,
  nodeVertices,
  pointInNode,
  routeCorners,
} from './geometry-primitives'

export interface SnapCandidate {
  kind: SnapKind
  /** 吸附后的地图坐标。 */
  point: Point
  /** 指针到吸附点的距离（地图坐标）。 */
  distance: number
  /** 命中的对象 ID（节点 / 连线 / 线条），用于提示与高亮。 */
  targetId: string
  /** 命中对象的类型，决定提示文案（例如「连线」还是「线条」）。 */
  target: 'node' | 'edge' | 'line' | 'junction'
}

export interface SnapOptions {
  /** 吸附半径（地图坐标）；调用方按 `像素 / 缩放` 换算。 */
  radius: number
  excludeNodeIds?: ReadonlySet<string>
  excludePathIds?: ReadonlySet<string>
  excludeJunctionIds?: ReadonlySet<string>
  /**
   * 指针落在节点内部时是否无条件吸附到中心（默认 true）。
   * 放置测量点用 true（点节点 = 取中心）；拖动端点用 false，
   * 否则一进节点范围就被吸住，反而无法在节点内部自由取点。
   */
  insideCenter?: boolean
}

function withinBounds(
  point: Point,
  bounds: GeometryBounds,
  radius: number,
): boolean {
  return (
    point.x >= bounds.minX - radius &&
    point.x <= bounds.maxX + radius &&
    point.y >= bounds.minY - radius &&
    point.y <= bounds.maxY + radius
  )
}

function junctionSnapTargets(map: BoardMap): GeometrySnapTarget[] {
  const targets: GeometrySnapTarget[] = []
  for (const edge of map.edges) {
    for (const junction of edge.junctions ?? []) {
      const point = edgeJunctionPoint(map, edge, junction)
      if (!point) continue
      targets.push({
        kind: 'junction',
        point,
        targetId: `edge:${edge.id}:${junction.id}`,
        target: 'junction',
      })
    }
  }
  for (const line of map.lines) {
    for (const junction of line.junctions ?? []) {
      const point = resolveLineJunctionPoint(map, line, junction)
      if (!point) continue
      targets.push({
        kind: 'junction',
        point,
        targetId: `line:${line.id}:${junction.id}`,
        target: 'junction',
      })
    }
  }
  return targets
}

/**
 * 求最佳吸附点：按 SNAP_PRIORITY 分档，档内取最近。
 * 几何候选由 geometry-adapters 提供；这里只负责半径过滤、优先级和强制中心规则。
 */
export function snapPoint(
  map: BoardMap,
  point: Point,
  options: SnapOptions,
): SnapCandidate | null {
  const radius = Math.max(0, options.radius)
  const best = new Map<SnapKind, SnapCandidate>()
  /** 每个 kind 当前候选的来源：always / fallback / 普通。 */
  const forceModes = new Map<SnapKind, 'always' | 'fallback' | undefined>()

  const consider = (target: GeometrySnapTarget): void => {
    if (
      target.target === 'junction' &&
      options.excludeJunctionIds?.has(target.targetId)
    ) {
      return
    }
    const mode = target.force
    const forceEnabled = mode !== undefined && options.insideCenter !== false
    const isAlways = mode === 'always' && forceEnabled
    const isFallback = mode === 'fallback' && forceEnabled
    const currentDistance = distance(point, target.point)
    if (!forceEnabled && currentDistance > radius) return

    const previous = best.get(target.kind)
    const previousMode = forceModes.get(target.kind)
    const rank = isAlways ? 2 : isFallback ? 0 : 1
    const previousRank =
      previousMode === 'always' ? 2 : previousMode === 'fallback' ? 0 : 1
    if (
      previous &&
      (rank < previousRank ||
        (rank === previousRank && previous.distance <= currentDistance))
    ) {
      return
    }
    best.set(target.kind, {
      kind: target.kind,
      point: target.point,
      distance: currentDistance,
      targetId: target.targetId,
      target: target.target,
    })
    if (isAlways) forceModes.set(target.kind, 'always')
    else if (isFallback) forceModes.set(target.kind, 'fallback')
    else forceModes.delete(target.kind)
  }

  for (const target of junctionSnapTargets(map)) consider(target)

  for (const ref of geometryRefs(map)) {
    if (ref.kind === 'spot-node' || ref.kind === 'area-node') {
      if (options.excludeNodeIds?.has(ref.node.id)) continue
    } else if (ref.kind === 'edge-route') {
      if (options.excludePathIds?.has(ref.edge.id)) continue
    } else if (options.excludePathIds?.has(ref.line.id)) {
      continue
    }

    const adapter = adapterFor(ref)
    const bounds = adapter.prefilterBounds?.(ref) ?? adapter.bounds(ref)
    if (!bounds || !withinBounds(point, bounds, radius)) continue

    for (const target of adapter.snapTargets(ref, point)) {
      consider(target)
    }
  }

  // fallback 中心只有在附近没有任何非 fallback 候选时才允许兜底。
  const hasNonFallbackNearby = [...best.entries()].some(
    ([kind, candidate]) =>
      candidate.distance <= radius && forceModes.get(kind) !== 'fallback',
  )
  for (const kind of SNAP_PRIORITY) {
    const candidate = best.get(kind)
    if (!candidate) continue
    if (
      forceModes.get(kind) === 'fallback' &&
      candidate.distance > radius &&
      hasNonFallbackNearby
    ) {
      continue
    }
    return candidate
  }
  return null
}

/** 吸附类型的界面文案。 */
export const SNAP_LABELS: Record<SnapKind, string> = {
  vertex: '顶点',
  center: '中心',
  endpoint: '端点',
  junction: '连接点',
  corner: '拐点',
  outline: '轮廓',
  edge: '连线',
}

/** 结合命中对象类型给出更准确的提示（连线 / 线条）。 */
export function snapLabel(candidate: SnapCandidate): string {
  if (candidate.kind === 'edge') {
    return candidate.target === 'line' ? '线条' : '连线'
  }
  return SNAP_LABELS[candidate.kind]
}

/** 调试/测试用：把点列去重（保持首尾）。 */
export function dedupePoints(points: Point[]): Point[] {
  const result: Point[] = []
  for (const point of points) {
    const last = result[result.length - 1]
    if (
      last &&
      Math.abs(last.x - point.x) < 1e-9 &&
      Math.abs(last.y - point.y) < 1e-9
    ) {
      continue
    }
    result.push(point)
  }
  return result
}
