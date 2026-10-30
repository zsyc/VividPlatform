import type { MapEdge, MapNode, NodeShape, Point } from '../types/map'
import {
  MIN_NODE_SIZE,
  nodeHeight,
  nodeShape,
  nodeWidth,
  rotatePoint,
  rotateVector,
} from './geometry'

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
  /**
   * 边手柄按住 Shift 的另一种语义：保持「起始宽高比」做等比伸缩
   * （底图用这个，而不是变正方形）。锚点仍是对侧边。
   */
  keepAspect?: boolean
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

  // 边手柄 + Shift（保持起始宽高比）：按被拖动的那一轴算出新尺寸，另一轴按比例推出。
  if (input.keepAspect === true) {
    const baseWidth = Math.max(startWidth, 0.0001)
    const baseHeight = Math.max(startHeight, 0.0001)
    if (dir.dx !== 0) {
      const raw =
        dir.dx === 1
          ? localWorld.x - (center.x - startWidth / 2)
          : center.x + startWidth / 2 - localWorld.x
      let width = Math.max(minSize, raw)
      let height = (width * baseHeight) / baseWidth
      if (height < minSize) {
        height = minSize
        width = (height * baseWidth) / baseHeight
      }
      return { width, height }
    }
    const raw =
      dir.dy === 1
        ? localWorld.y - (center.y - startHeight / 2)
        : center.y + startHeight / 2 - localWorld.y
    let height = Math.max(minSize, raw)
    let width = (height * baseWidth) / baseHeight
    if (width < minSize) {
      width = minSize
      height = (width * baseHeight) / baseWidth
    }
    return { width, height }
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

export interface BoxFrame {
  /** 左上角（仅底图等轴对齐框使用）。 */
  x: number
  y: number
  width: number
  height: number
  /** 缩放后的中心（节点直接使用）。 */
  center: Point
}

/**
 * 标准锚点缩放：拖哪个手柄，就固定对侧边 / 角。
 * 在 resizeBoxDims 算出新宽高后，沿旋转后的局部轴移动中心。
 */
export function resizeBoxFrame(input: BoxResizeInput): BoxFrame {
  const { width, height } = resizeBoxDims(input)
  const dir = HANDLE_DIR[input.handle]
  const shift = rotateVector(
    {
      x: (dir.dx * (width - input.startWidth)) / 2,
      y: (dir.dy * (height - input.startHeight)) / 2,
    },
    input.rotation,
  )
  const center = {
    x: input.center.x + shift.x,
    y: input.center.y + shift.y,
  }
  return {
    x: center.x - width / 2,
    y: center.y - height / 2,
    width,
    height,
    center,
  }
}

/**
 * 节点缩放的起始快照。
 * 只能是拖拽开始时拍下的值：拖拽过程中节点本身会被更新，
 * 若从最新节点取中心，锚点会随每一帧漂移（整块几何被拉飞）。
 */
export interface NodeResizeStart {
  center: Point
  rotation: number
  shape: NodeShape
}

/** 在 pointerdown 时调用，拍下本次缩放的固定几何基准。 */
export function nodeResizeStart(node: MapNode): NodeResizeStart {
  return {
    center: { x: node.x, y: node.y },
    rotation: node.rotation ?? 0,
    shape: nodeShape(node),
  }
}

/** 节点标准锚点缩放：基准只来自起始快照，返回值不依赖节点当前状态。 */
export function resizeNodeFrame(
  start: NodeResizeStart,
  handle: ResizeHandleKey,
  startWorld: Point,
  world: Point,
  startWidth: number,
  startHeight: number,
  snapRegular = false,
): BoxFrame {
  return resizeBoxFrame({
    handle,
    world,
    startWorld,
    center: start.center,
    rotation: start.rotation,
    startWidth,
    startHeight,
    proportionalOnAll: start.shape === 'circle',
    snapRegular,
  })
}

/** 底图标准锚点缩放：返回左上角、宽高与新中心；keepAspect=按住 Shift 保持原比例。 */
export function resizeBackgroundFrame(
  handle: ResizeHandleKey,
  world: Point,
  startWorld: Point,
  startWidth: number,
  startHeight: number,
  center: Point,
  rotation: number,
  keepAspect = false,
): BoxFrame {
  return resizeBoxFrame({
    handle,
    world,
    startWorld,
    center,
    rotation,
    startWidth,
    startHeight,
    minSize: 24,
    keepAspect,
  })
}

export interface GroupBounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/**
 * 多节点组缩放：所有手柄都强制等比。
 * 对侧边 / 角作为锚点，指针位置投影到「锚点 → 起始手柄」方向得到比例。
 */
export function groupResizeTransform(
  handle: ResizeHandleKey,
  world: Point,
  startWorld: Point,
  bounds: GroupBounds,
  minScale = 0.05,
): { scale: number; anchor: Point } {
  const dir = HANDLE_DIR[handle]
  const anchor = {
    x:
      dir.dx === 1
        ? bounds.minX
        : dir.dx === -1
          ? bounds.maxX
          : (bounds.minX + bounds.maxX) / 2,
    y:
      dir.dy === 1
        ? bounds.minY
        : dir.dy === -1
          ? bounds.maxY
          : (bounds.minY + bounds.maxY) / 2,
  }
  const startVector = {
    x: startWorld.x - anchor.x,
    y: startWorld.y - anchor.y,
  }
  const startDistance = Math.hypot(startVector.x, startVector.y)
  if (startDistance < 0.001) return { scale: 1, anchor }
  const ux = startVector.x / startDistance
  const uy = startVector.y / startDistance
  const projection =
    (world.x - anchor.x) * ux + (world.y - anchor.y) * uy
  const scale = Math.max(minScale, projection / startDistance)
  return { scale, anchor }
}

export interface GroupScaleResult {
  nodes: Map<string, { x: number; y: number; width: number; height: number }>
  /** 只有两端都在组内的连线才会出现在这里。 */
  edgePoints: Map<string, Point[]>
}

/**
 * 以 anchor 为中心等比缩放一组节点。
 * 节点位置、宽高按同一比例变化，旋转角不变；
 * 只有两端都在组内的连线控制点一起缩放。
 */
export function scaleGroup(
  nodes: MapNode[],
  edges: MapEdge[],
  ids: ReadonlySet<string>,
  anchor: Point,
  scale: number,
): GroupScaleResult {
  const result: GroupScaleResult = {
    nodes: new Map(),
    edgePoints: new Map(),
  }
  const transform = (point: Point): Point => ({
    x: anchor.x + (point.x - anchor.x) * scale,
    y: anchor.y + (point.y - anchor.y) * scale,
  })

  for (const node of nodes) {
    if (!ids.has(node.id)) continue
    const position = transform(node)
    result.nodes.set(node.id, {
      x: position.x,
      y: position.y,
      width: nodeWidth(node) * scale,
      height: nodeHeight(node) * scale,
    })
  }

  for (const edge of edges) {
    if (!ids.has(edge.from) || !ids.has(edge.to)) continue
    result.edgePoints.set(
      edge.id,
      edge.route.points.map((point) => transform(point)),
    )
  }

  return result
}
