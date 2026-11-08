import type { BoardMap, MapLine, MapNode, NodeTextKey, Point } from '../types/map'
import { polylineMidpoint, routeSamplePoints } from './geometry'
import { resolveLinePoints } from './geometry-adapters'

/** 各类文字的默认字号（地图坐标）。 */
export const TEXT_SIZE_DEFAULTS: Record<NodeTextKey | 'line', number> = {
  label: 12,
  name: 11,
  region: 9,
  line: 12,
}

export const TEXT_SIZE_MIN = 4
export const TEXT_SIZE_MAX = 96

/** 居中堆叠时两行之间的空隙（地图坐标）。 */
export const TEXT_STACK_GAP = 2

/** 文字在「默认锚点 + 偏移」处的最终位置；key 对节点是类别、对线条是段序号或 'line'。 */
export interface PlacedText {
  key: NodeTextKey | 'line' | number
  text: string
  /** 字号（地图坐标）。 */
  size: number
  /** 默认锚点（地图坐标）。 */
  anchor: Point
  /** 用户拖出来的偏移（地图坐标）。 */
  offset: Point
}

/** 字号：非法值回落到默认，其余夹到 [MIN, MAX]。 */
export function clampTextSize(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback
  }
  return Math.min(TEXT_SIZE_MAX, Math.max(TEXT_SIZE_MIN, value))
}

/** 偏移：非法值当作 0。 */
export function textOffset(value: Point | undefined): Point {
  if (!value || !Number.isFinite(value.x) || !Number.isFinite(value.y)) {
    return { x: 0, y: 0 }
  }
  return { x: value.x, y: value.y }
}

/**
 * 节点三类文字的摆放：以节点中心为基准**居中堆叠**（只排非空的那些行）。
 * area 用它的代表点 x/y 当中心。
 */
export function nodeTextPlacements(node: MapNode): PlacedText[] {
  const entries: { key: NodeTextKey; text: string }[] = [
    { key: 'label', text: node.label ?? '' },
    { key: 'name', text: node.name ?? '' },
    { key: 'region', text: node.region ?? '' },
  ]
  const visible = entries.filter((item) => item.text.trim().length > 0)
  if (visible.length === 0) return []

  const sizes = visible.map((item) =>
    clampTextSize(
      node.textStyles?.[item.key]?.fontSize,
      TEXT_SIZE_DEFAULTS[item.key],
    ),
  )
  const total =
    sizes.reduce((sum, size) => sum + size, 0) +
    TEXT_STACK_GAP * (visible.length - 1)

  let cursor = node.y - total / 2
  return visible.map((item, index) => {
    const size = sizes[index]
    const anchor = { x: node.x, y: cursor + size / 2 }
    cursor += size + TEXT_STACK_GAP
    return {
      key: item.key,
      text: item.text,
      size,
      anchor,
      offset: textOffset(node.textStyles?.[item.key]?.offset),
    }
  })
}

/** 线条被画出来的采样点（与吸附/渲染共用同一套）。 */
function lineSamples(map: BoardMap, line: MapLine): Point[] {
  const points = resolveLinePoints(map, line)
  if (!points) return []
  return routeSamplePoints(points.from, line.route.points, points.to, line.route)
}

/**
 * 线条文字的摆放：
 * - 折线：每段一个（`labels[index]`），锚点为该段中点；
 * - 直线 / 贝塞尔 / 正交：整条线一个（`label`），锚点为整条路径的中点。
 */
export function lineTextPlacements(map: BoardMap, line: MapLine): PlacedText[] {
  const samples = lineSamples(map, line)
  if (samples.length === 0) return []
  if (line.route.type === 'polyline') {
    const placements: PlacedText[] = []
    for (let index = 0; index < samples.length - 1; index += 1) {
      const label = line.labels?.[index]
      if (!label || typeof label.text !== 'string' || label.text.trim() === '') {
        continue
      }
      placements.push({
        key: index,
        text: label.text,
        size: clampTextSize(label.fontSize, TEXT_SIZE_DEFAULTS.line),
        anchor: polylineMidpoint([samples[index], samples[index + 1]]),
        offset: textOffset(label.offset),
      })
    }
    return placements
  }

  if (!line.label || line.label.trim() === '') return []
  return [
    {
      key: 'line',
      text: line.label,
      size: clampTextSize(line.textStyle?.fontSize, TEXT_SIZE_DEFAULTS.line),
      anchor: polylineMidpoint(samples),
      offset: textOffset(line.textStyle?.offset),
    },
  ]
}
