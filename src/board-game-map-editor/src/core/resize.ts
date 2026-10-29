import type { MapNode, Point } from '../types/map'
import { MIN_NODE_SIZE, nodeShape, rotatePoint } from './geometry'

/** 8 个拉伸手柄：四角 + 四边中点。 */
export type ResizeHandleKey = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

export const RESIZE_HANDLES: ResizeHandleKey[] = [
  'nw',
  'n',
  'ne',
  'e',
  'se',
  's',
  'sw',
  'w',
]

/** 手柄在包围盒内的位置比例（相对中心，×宽/高即得偏移）。 */
export const HANDLE_OFFSETS: Record<ResizeHandleKey, Point> = {
  nw: { x: -0.5, y: -0.5 },
  n: { x: 0, y: -0.5 },
  ne: { x: 0.5, y: -0.5 },
  e: { x: 0.5, y: 0 },
  se: { x: 0.5, y: 0.5 },
  s: { x: 0, y: 0.5 },
  sw: { x: -0.5, y: 0.5 },
  w: { x: -0.5, y: 0 },
}

/** 手柄移动方向：dx/dy 表示该手柄会推动哪条边向外（-1/0/1）。 */
export const HANDLE_DIR: Record<
  ResizeHandleKey,
  { dx: -1 | 0 | 1; dy: -1 | 0 | 1 }
> = {
  nw: { dx: -1, dy: -1 },
  n: { dx: 0, dy: -1 },
  ne: { dx: 1, dy: -1 },
  e: { dx: 1, dy: 0 },
  se: { dx: 1, dy: 1 },
  s: { dx: 0, dy: 1 },
  sw: { dx: -1, dy: 1 },
  w: { dx: -1, dy: 0 },
}

export const HANDLE_CURSORS: Record<ResizeHandleKey, string> = {
  nw: 'nwse-resize',
  n: 'ns-resize',
  ne: 'nesw-resize',
  e: 'ew-resize',
  se: 'nwse-resize',
  s: 'ns-resize',
  sw: 'nesw-resize',
  w: 'ew-resize',
}

export interface BoxResizeInput {
  handle: ResizeHandleKey
  /** 当前指针世界坐标。 */
  world: Point
  /** 拖拽起点世界坐标（等比缩放的投影基准）。 */
  startWorld: Point
  /** 包围盒中心（世界坐标）。 */
  center: Point
  /** 旋转角（度）。 */
  rotation: number
  startWidth: number
  startHeight: number
  /** 最小边长，缺省 12。 */
  minSize?: number
  /** true 时所有手柄都强制等比（如圆形，必须保持圆）。 */
  proportionalOnAll?: boolean
  /** 按住 Shift：边手柄先变成规则形（w=h），再按比例伸缩。 */
  snapRegular?: boolean
}

/**
 * 经典 8 点缩放：
 * - 四个角点：等比缩放（保持宽高比）。
 * - 四个边点：只沿对应方向拉伸/压扁，另一轴保持不变。
 * 越过锚点即钳到最小值，绝不反向放大（等比例用投影、单轴用带符号距离）。
 */
export function resizeBoxDims(input: BoxResizeInput): {
  width: number
  height: number
} {
  const {
    handle,
    world,
    startWorld,
    center,
    rotation,
    startWidth,
    startHeight,
  } = input
  const minSize = input.minSize ?? MIN_NODE_SIZE
  const dir = HANDLE_DIR[handle]
  const isCorner = dir.dx !== 0 && dir.dy !== 0
  const localWorld = rotatePoint(world, center, -rotation)
  const localStart = rotatePoint(startWorld, center, -rotation)

  if (isCorner || input.proportionalOnAll === true) {
    // 等比缩放：固定对侧角/边为锚点，沿「锚点→手柄」初始方向投影，越过后钳最小值。
    const anchorX = center.x - dir.dx * (startWidth / 2)
    const anchorY = center.y - dir.dy * (startHeight / 2)
    const startVec = { x: localStart.x - anchorX, y: localStart.y - anchorY }
    const startDist = Math.hypot(startVec.x, startVec.y) || 1
    const ux = startVec.x / startDist
    const uy = startVec.y / startDist
    const projection =
      (localWorld.x - anchorX) * ux + (localWorld.y - anchorY) * uy
    const minScale = Math.max(
      minSize / Math.max(startWidth, 1),
      minSize / Math.max(startHeight, 1),
    )
    const scale = Math.max(minScale, projection / startDist)
    return { width: startWidth * scale, height: startHeight * scale }
  }

  // 边手柄 + Shift：先变成规则形（宽=高，即正方形/正圆/正三角形/正多边形），再等比。
  if (input.snapRegular === true) {
    const edgeDim =
      dir.dx !== 0
        ? dir.dx === 1
          ? localWorld.x - (center.x - startWidth / 2)
          : center.x + startWidth / 2 - localWorld.x
        : dir.dy === 1
          ? localWorld.y - (center.y - startHeight / 2)
          : center.y + startHeight / 2 - localWorld.y
    const size = Math.max(minSize, edgeDim)
    return { width: size, height: size }
  }

  // 边点：单轴自由拉伸/压扁；带符号距离保证越过对侧后钳最小值，不反向。
  const width =
    dir.dx === 0
      ? startWidth
      : Math.max(
          minSize,
          dir.dx === 1
            ? localWorld.x - (center.x - startWidth / 2)
            : center.x + startWidth / 2 - localWorld.x,
        )
  const height =
    dir.dy === 0
      ? startHeight
      : Math.max(
          minSize,
          dir.dy === 1
            ? localWorld.y - (center.y - startHeight / 2)
            : center.y + startHeight / 2 - localWorld.y,
        )
  return { width, height }
}

/** 节点缩放：圆形强制等比，其余按经典角/边规则；Shift 时边手柄先规则化。 */
export function resizeNodeDims(
  node: MapNode,
  handle: ResizeHandleKey,
  startWorld: Point,
  world: Point,
  startWidth: number,
  startHeight: number,
  snapRegular = false,
): { width: number; height: number } {
  return resizeBoxDims({
    handle,
    world,
    startWorld,
    center: { x: node.x, y: node.y },
    rotation: node.rotation ?? 0,
    startWidth,
    startHeight,
    proportionalOnAll: nodeShape(node) === 'circle',
    snapRegular,
  })
}

/** 底图缩放：矩形的经典角/边规则，最小边 24。 */
export function resizeBackgroundDims(
  handle: ResizeHandleKey,
  world: Point,
  startWorld: Point,
  startWidth: number,
  startHeight: number,
  center: Point,
  rotation: number,
): { width: number; height: number } {
  return resizeBoxDims({
    handle,
    world,
    startWorld,
    center,
    rotation,
    startWidth,
    startHeight,
    minSize: 24,
  })
}
