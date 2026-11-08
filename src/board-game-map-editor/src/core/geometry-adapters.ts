import type {
  BoardMap,
  MapEdge,
  MapEdgeJunction,
  MapLine,
  MapNode,
  Point,
  RouteShape,
} from '../types/map'
import { ROUTE_TYPES } from '../types/map'
import {
  MAX_CORNER_RADIUS,
  bezierPoint,
  bezierRoutePoint,
  isSimplePolygon,
  nodeBoundaryPoint,
  nodeExtent,
  nodeHeight,
  nodeShape,
  nodeSides,
  nodeWidth,
  pointInPolygon,
  polygonRepresentativePoint,
  polygonVertices,
  rotatePoint,
  routeEndDirection,
  routeSamplePoints,
  routeStartDirection,
} from './geometry'
import {
  type GeometryBounds,
  type SnapKind,
  nearestOnPolygonBoundary,
  nearestOnPolyline,
  nodeVertices,
  pointInNode,
  pointsBounds,
  routeCorners,
} from './geometry-primitives'

export type GeometryKind = 'spot-node' | 'area-node' | 'edge-route' | 'line-route'

export type GeometryRef =
  | { kind: 'spot-node'; node: MapNode }
  | { kind: 'area-node'; node: MapNode }
  | { kind: 'edge-route'; edge: MapEdge; map: BoardMap }
  | { kind: 'line-route'; line: MapLine; map: BoardMap }

export interface GeometrySnapTarget {
  kind: SnapKind
  point: Point
  targetId: string
  target: 'node' | 'edge' | 'line' | 'junction'
  /**
   * 中心候选的优先级策略：
   * - always：节点内始终吸中心（普通点节点的既有语义）；
   * - fallback：只有附近没有其它候选时才吸中心（大面积面允许多边形边缘优先）。
   */
  force?: 'always' | 'fallback'
}

export interface GeometryIssue {
  severity: 'error' | 'warning'
  code: string
  message: string
}

type RefOf<K extends GeometryKind> = Extract<GeometryRef, { kind: K }>

export interface GeometryAdapter<K extends GeometryKind = GeometryKind> {
  readonly kind: K
  bounds(ref: RefOf<K>): GeometryBounds | null
  /** 比 bounds 更廉价的剪枝盒；不保证精确，主要用于每帧吸附预筛。 */
  prefilterBounds?(ref: RefOf<K>): GeometryBounds | null
  /** 从代表点沿 direction 求边界点；area 与点形状都应由几何自己回答。 */
  boundaryPoint?(ref: RefOf<K>, direction: Point): Point
  contains?(ref: RefOf<K>, point: Point): boolean
  snapTargets(ref: RefOf<K>, point: Point): GeometrySnapTarget[]
  /** 围绕 center 旋转 delta 度；面积节点会把旋转烘焙进顶点。 */
  rotate?(ref: RefOf<K>, deltaDegrees: number, center: Point): void
  /** 整体平移：面节点连顶点一起移动，线条移动端点与路径。 */
  translate?(ref: RefOf<K>, delta: Point): void
  /** 节点渲染方式：普通点形状或闭合多边形。 */
  renderMode?(ref: RefOf<K>): 'shape' | 'polygon'
  /** polygon 渲染与命中的世界坐标顶点。 */
  outlinePoints?(ref: RefOf<K>): Point[]
  /** 可编辑顶点句柄；没有顶点编辑能力的几何返回空/省略。 */
  vertexHandles?(ref: RefOf<K>): Point[]
  /** 单选旋转手柄挂点（世界坐标）。 */
  rotationAnchor?(ref: RefOf<K>): Point | null
  /**
   * 缩放方式：
   * - box：外接矩形 8 点位（普通点节点）；
   * - vertices：拖动实际顶点（面节点）；
   * - none：不提供缩放。
   */
  resizeMode(ref: RefOf<K>): 'box' | 'vertices' | 'none'
  /** 仅 box 模式：写入新的中心与宽高。 */
  resizeBox?(
    ref: RefOf<K>,
    box: { x: number; y: number; width: number; height: number },
  ): void
  /** 仅 vertices 模式：移动第 index 个顶点并更新代表位置。 */
  moveVertex?(ref: RefOf<K>, index: number, point: Point): void
  /** 几何有效性检查；返回的 code 由上层映射到校验结果。 */
  validate?(ref: RefOf<K>): GeometryIssue[]
  /**
   * 组缩放：以 anchor 为中心等比缩放。
   * 普通点节点改中心与宽高；面节点缩放顶点；线条缩放端点与路径。
   */
  scale?(ref: RefOf<K>, factor: number, anchor: Point): void
}

/** 从节点中心沿 direction 求边界点；area 用多边形真实边界。 */
function nodeBoundaryFor(node: MapNode, direction: Point): Point {
  const ref = geometryRefForNode(node)
  return (
    adapterFor(ref).boundaryPoint?.(ref, direction) ??
    nodeBoundaryPoint(node, direction)
  )
}

function unitDirection(point: Point): Point {
  const length = Math.hypot(point.x, point.y) || 1
  return { x: point.x / length, y: point.y / length }
}

/** 解析后的连线端点几何；Junction 端点不做边界裁剪。 */
export interface EdgeFrame {
  /** 渲染起点（节点端点已裁到形状边界）。 */
  start: Point
  /** 渲染终点（节点端点已裁到形状边界）。 */
  end: Point
  selfLoop: boolean
  fromNode?: MapNode
  toNode?: MapNode
}

const EDGE_KEY = (id: string) => `edge\u0000${id}`
const LINE_KEY = (id: string) => `line\u0000${id}`

/** 线条端点坐标：自由坐标 / 节点中心 / 同域 Junction。 */
export function resolveLineEndpointPoint(
  map: BoardMap,
  endpoint: MapLine['from'],
  seen: Set<string> = new Set(),
): Point | null {
  if (endpoint.kind === 'free') return { ...endpoint.point }
  if (endpoint.kind === 'node') {
    const node = map.nodes.find((item) => item.id === endpoint.nodeId)
    return node ? { x: node.x, y: node.y } : null
  }
  const owner = map.lines.find((item) => item.id === endpoint.lineId)
  if (!owner) return null
  const junction = (owner.junctions ?? []).find(
    (item) => item.id === endpoint.junctionId,
  )
  if (!junction) return null
  return resolveLineJunctionPoint(map, owner, junction, seen)
}

/** 线条两个端点的坐标。 */
export function resolveLinePoints(
  map: BoardMap,
  line: MapLine,
  seen: Set<string> = new Set(),
): { from: Point; to: Point } | null {
  const key = LINE_KEY(line.id)
  if (seen.has(key)) return null
  seen.add(key)
  const from = resolveLineEndpointPoint(map, line.from, seen)
  const to = resolveLineEndpointPoint(map, line.to, seen)
  seen.delete(key)
  if (!from || !to) return null
  return { from, to }
}

/** 线条路线锚点坐标（贝塞尔按 t 取样，否则取路线点）。 */
export function resolveLineJunctionPoint(
  map: BoardMap,
  line: MapLine,
  junction: Pick<MapEdgeJunction, 'pointIdx' | 't'>,
  seen: Set<string> = new Set(),
): Point | null {
  const points = resolveLinePoints(map, line, seen)
  if (!points) return null
  if (junction.t !== undefined && line.route.type === 'bezier') {
    return bezierOnRoute(
      line.route,
      points.from,
      points.to,
      junction.t,
    )
  }
  const point = line.route.points[junction.pointIdx]
  return point ? { x: point.x, y: point.y } : null
}

function bezierOnRoute(
  route: RouteShape,
  start: Point,
  end: Point,
  t: number,
): Point | null {
  if (route.type !== 'bezier' || route.points.length < 2) return null
  const clamped = Math.min(1, Math.max(0, t))
  return bezierRoutePoint(start, route.points, end, clamped)
}

/** 连线两个端点的原始坐标（未做节点边界裁剪）。 */
export function resolveEdgeRawEndpoints(
  map: BoardMap,
  edge: MapEdge,
  seen: Set<string> = new Set(),
): { from: Point; to: Point; fromNode?: MapNode; toNode?: MapNode } | null {
  const key = EDGE_KEY(edge.id)
  if (seen.has(key)) return null
  seen.add(key)
  const from = resolveEdgeEndpointPoint(map, edge.from, seen)
  const to = resolveEdgeEndpointPoint(map, edge.to, seen)
  seen.delete(key)
  if (!from || !to) return null
  const fromEndpoint = edge.from
  const toEndpoint = edge.to
  return {
    from,
    to,
    fromNode:
      fromEndpoint.kind === 'node'
        ? map.nodes.find((node) => node.id === fromEndpoint.nodeId)
        : undefined,
    toNode:
      toEndpoint.kind === 'node'
        ? map.nodes.find((node) => node.id === toEndpoint.nodeId)
        : undefined,
  }
}

/** 单个连线端点坐标：节点取中心，连线 Junction 递归解析。 */
export function resolveEdgeEndpointPoint(
  map: BoardMap,
  endpoint: MapEdge['from'],
  seen: Set<string> = new Set(),
): Point | null {
  if (endpoint.kind === 'node') {
    const node = map.nodes.find((item) => item.id === endpoint.nodeId)
    return node ? { x: node.x, y: node.y } : null
  }
  const owner = map.edges.find((item) => item.id === endpoint.edgeId)
  if (!owner) return null
  const junction = (owner.junctions ?? []).find(
    (item) => item.id === endpoint.junctionId,
  )
  if (!junction) return null
  const frame = edgeRenderEndpoints(map, owner, seen)
  if (!frame) return null
  return junctionPointFrom(owner, junction, frame)
}

/** 连线路线锚点坐标：贝塞尔按 t 在渲染端点上取样，否则取路线点。 */
export function edgeJunctionPoint(
  map: BoardMap,
  edge: MapEdge,
  junction: Pick<MapEdgeJunction, 'pointIdx' | 't'>,
  seen: Set<string> = new Set(),
): Point | null {
  const frame = edgeRenderEndpoints(map, edge, seen)
  if (!frame) return null
  return junctionPointFrom(edge, junction, frame)
}

function junctionPointFrom(
  edge: MapEdge,
  junction: Pick<MapEdgeJunction, 'pointIdx' | 't'>,
  frame: EdgeFrame,
): Point | null {
  if (junction.t !== undefined && edge.route.type === 'bezier') {
    return edgeBezierPoint(frame, edge, junction.t)
  }
  const point = edge.route.points[junction.pointIdx]
  return point ? { x: point.x, y: point.y } : null
}

/**
 * 自环的渲染几何：从节点边界出发，两个控制点绕到节点右侧，再回到边界。
 * 画布渲染、bounds / 吸附 / 旋转中心共用这一份合成结果，避免各自推导漂移。
 */
export function selfLoopRoute(node: MapNode): {
  start: Point
  end: Point
  controls: [Point, Point]
  polyline: Point[]
} {
  const nodeRef = geometryRefForNode(node)
  const bounds = adapterFor(nodeRef).bounds(nodeRef)
  const radius = bounds
    ? Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) / 2
    : Math.max(nodeWidth(node), nodeHeight(node)) / 2
  const start = nodeBoundaryFor(node, unitDirection({ x: 1, y: -0.6 }))
  const end = nodeBoundaryFor(node, unitDirection({ x: 1, y: 0.6 }))
  const controls: [Point, Point] = [
    { x: node.x + radius * 2.4, y: node.y - radius * 0.9 },
    { x: node.x + radius * 2.4, y: node.y + radius * 0.9 },
  ]
  return {
    start,
    end,
    controls,
    polyline: routePolyline(start, controls, end, {
      type: 'bezier',
      points: controls,
    }),
  }
}

/** 连线渲染端点：只有节点端点做形状边界裁剪，Junction 端点精确落点。 */
export function edgeRenderEndpoints(
  map: BoardMap,
  edge: MapEdge,
  seen: Set<string> = new Set(),
): EdgeFrame | null {
  const raw = resolveEdgeRawEndpoints(map, edge, seen)
  if (!raw) return null
  const selfLoop =
    edge.from.kind === 'node' &&
    edge.to.kind === 'node' &&
    edge.from.nodeId === edge.to.nodeId
  if (selfLoop && raw.fromNode) {
    const loop = selfLoopRoute(raw.fromNode)
    return {
      start: loop.start,
      end: loop.end,
      selfLoop: true,
      fromNode: raw.fromNode,
      toNode: raw.toNode,
    }
  }
  const startDirection = routeStartDirection(
    raw.from,
    edge.route.points,
    raw.to,
    edge.route.type,
  )
  const endDirection = routeEndDirection(
    raw.from,
    edge.route.points,
    raw.to,
    edge.route.type,
  )
  return {
    start: raw.fromNode ? nodeBoundaryFor(raw.fromNode, startDirection) : raw.from,
    end: raw.toNode
      ? nodeBoundaryFor(raw.toNode, { x: -endDirection.x, y: -endDirection.y })
      : raw.to,
    selfLoop: false,
    fromNode: raw.fromNode,
    toNode: raw.toNode,
  }
}

/**
 * 贝塞尔连线在参数 t 处的点；非贝塞尔或控制点不足时返回 null。
 * 分支点的位置由 t 决定，因此拖动控制点/节点后仍能贴合曲线。
 */
export function edgeBezierPoint(
  frame: EdgeFrame,
  edge: MapEdge,
  t: number,
): Point | null {
  if (
    edge.route.type !== 'bezier' ||
    edge.route.points.length < 2 ||
    !Number.isFinite(t)
  ) {
    return null
  }
  const clamped = Math.min(1, Math.max(0, t))
  // 自环实际渲染的是 selfLoopRoute 的合成控制点；用用户控制点会算到看不见的曲线上。
  if (frame.selfLoop && frame.fromNode) {
    const loop = selfLoopRoute(frame.fromNode)
    return bezierPoint(
      loop.start,
      loop.controls[0],
      loop.controls[1],
      loop.end,
      clamped,
    )
  }
  return bezierRoutePoint(frame.start, edge.route.points, frame.end, clamped)
}

/** 在采样器上找离 point 最近的参数 t（连线与线条共用同一套逼近）。 */
function nearestT(
  sampleAt: (t: number) => Point | null,
  point: Point,
): number {
  let bestT = 0
  let bestDistance = Number.POSITIVE_INFINITY
  const steps = 64
  for (let index = 0; index <= steps; index += 1) {
    const t = index / steps
    const candidate = sampleAt(t)
    if (!candidate) continue
    const distance = Math.hypot(candidate.x - point.x, candidate.y - point.y)
    if (distance < bestDistance) {
      bestDistance = distance
      bestT = t
    }
  }
  // 在最近采样点附近再细化，避免分支落点偏离曲线。
  const span = 1 / steps
  for (let index = 1; index < 16; index += 1) {
    const t = Math.min(1, Math.max(0, bestT - span + (span * 2 * index) / 16))
    const candidate = sampleAt(t)
    if (!candidate) continue
    const distance = Math.hypot(candidate.x - point.x, candidate.y - point.y)
    if (distance < bestDistance) {
      bestDistance = distance
      bestT = t
    }
  }
  return bestT
}

/** 找到贝塞尔连线上离 point 最近的参数 t。 */
export function nearestBezierT(
  map: BoardMap,
  edge: MapEdge,
  point: Point,
): number | null {
  if (edge.route.type !== 'bezier' || edge.route.points.length < 2) {
    return null
  }
  const frame = edgeRenderEndpoints(map, edge)
  if (!frame) return null
  return nearestT((t) => edgeBezierPoint(frame, edge, t), point)
}

/** 找到贝塞尔线条上离 point 最近的参数 t（与连线同一套语义）。 */
export function nearestLineBezierT(
  map: BoardMap,
  line: MapLine,
  point: Point,
): number | null {
  if (line.route.type !== 'bezier' || line.route.points.length < 2) {
    return null
  }
  const points = resolveLinePoints(map, line)
  if (!points) return null
  return nearestT(
    (t) => bezierOnRoute(line.route, points.from, points.to, t),
    point,
  )
}

/** 连线旋转中心：裁剪端点 + 路线控制点的包围盒中心。 */
export function edgeRotationCenter(map: BoardMap, edge: MapEdge): Point | null {
  const frame = edgeRenderEndpoints(map, edge)
  if (!frame) return null
  const points =
    frame.selfLoop && frame.fromNode
      ? selfLoopRoute(frame.fromNode).polyline
      : [frame.start, ...edge.route.points, frame.end]
  const xs = points.map((point) => point.x)
  const ys = points.map((point) => point.y)
  return {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2,
  }
}


/** area 几何有效性。message 是相对 subject 的后缀。 */
export function validateAreaGeometry(node: MapNode): GeometryIssue[] {
  const issues: GeometryIssue[] = []
  const points = node.points
  if (!Array.isArray(points) || points.length < 3) {
    issues.push({
      severity: 'error',
      code: 'area-points-count',
      message: '是 area，points 必须是至少 3 个顶点的数组。',
    })
  } else {
    const invalid = points.some(
      (point) =>
        !point || !Number.isFinite(point.x) || !Number.isFinite(point.y),
    )
    if (invalid) {
      issues.push({
        severity: 'error',
        code: 'area-point-invalid',
        message: '的 area 顶点包含无效数值。',
      })
    } else if (!isSimplePolygon(points)) {
      issues.push({
        severity: 'warning',
        code: 'area-self-intersection',
        message: '的 area 轮廓自相交。',
      })
    }
  }
  if (node.shape !== undefined || node.sides !== undefined) {
    issues.push({
      severity: 'error',
      code: 'area-shape-conflict',
      message: '是 area，不能再设置 shape / sides。',
    })
  }
  if (node.width !== undefined || node.height !== undefined) {
    issues.push({
      severity: 'warning',
      code: 'area-size-ignored',
      message: '是 area，width / height 会被忽略。',
    })
  }
  return issues
}

/** 路线几何有效性。message 是相对 subject 的后缀。 */
export function validateRouteGeometry(route: RouteShape): GeometryIssue[] {
  const issues: GeometryIssue[] = []
  if (!route || !ROUTE_TYPES.includes(route.type)) {
    issues.push({
      severity: 'error',
      code: 'invalid-route-type',
      message: '的路线类型无效。',
    })
    return issues
  }
  if (!Array.isArray(route.points)) {
    issues.push({
      severity: 'error',
      code: 'invalid-route-points',
      message: '的控制点不是数组。',
    })
    return issues
  }
  const invalidPoint = route.points.some(
    (point) => !point || !Number.isFinite(point.x) || !Number.isFinite(point.y),
  )
  if (invalidPoint) {
    issues.push({
      severity: 'error',
      code: 'invalid-route-point',
      message: '的控制点包含无效数值。',
    })
    return issues
  }
  if (route.type === 'straight' && route.points.length > 0) {
    issues.push({
      severity: 'error',
      code: 'unused-route-points',
      message: `是直线，但带有 ${route.points.length} 个不会显示的控制点。`,
    })
  }
  if (route.type === 'polyline' && route.points.length === 0) {
    issues.push({
      severity: 'error',
      code: 'polyline-without-points',
      message: '是折线，但没有控制点；请改用直线或至少添加 1 个控制点。',
    })
  }
  if (
    route.type === 'bezier' &&
    (route.points.length < 2 || (route.points.length - 2) % 3 !== 0)
  ) {
    issues.push({
      severity: 'error',
      code: 'bezier-point-count',
      message: `的贝塞尔路线需按 c1、c2、锚点编码完整曲线段（至少 2 个控制点，后续每段增加 3 点；当前 ${route.points.length} 个）。`,
    })
  }
  if (route.cornerRadius !== undefined) {
    if (route.type !== 'polyline' && route.type !== 'orthogonal') {
      issues.push({
        severity: 'error',
        code: 'invalid-corner-radius',
        message: '的圆角只支持折线和正交路线。',
      })
    } else if (
      !Number.isFinite(route.cornerRadius) ||
      route.cornerRadius < 0 ||
      route.cornerRadius > MAX_CORNER_RADIUS
    ) {
      issues.push({
        severity: 'error',
        code: 'invalid-corner-radius',
        message: `的圆角半径必须是 0–${MAX_CORNER_RADIUS} 的数值。`,
      })
    }
  }
  return issues
}

const spotNodeAdapter: GeometryAdapter<'spot-node'> = {
  kind: 'spot-node',
  bounds(ref) {
    const extent = nodeExtent(ref.node)
    return {
      minX: ref.node.x - extent.x,
      minY: ref.node.y - extent.y,
      maxX: ref.node.x + extent.x,
      maxY: ref.node.y + extent.y,
    }
  },
  boundaryPoint(ref, direction) {
    return nodeBoundaryPoint(ref.node, direction)
  },
  contains(ref, point) {
    return pointInNode(ref.node, point)
  },
  snapTargets(ref, point) {
    const node = ref.node
    const targets: GeometrySnapTarget[] = nodeVertices(node).map((vertex) => ({
      kind: 'vertex',
      point: vertex,
      targetId: node.id,
      target: 'node',
    }))
    const forced = pointInNode(node, point)
    targets.push({
      kind: 'center',
      point: { x: node.x, y: node.y },
      targetId: node.id,
      target: 'node',
      force: forced ? 'always' : undefined,
    })
    const direction = { x: point.x - node.x, y: point.y - node.y }
    targets.push({
      kind: 'outline',
      point: nodeBoundaryPoint(node, direction),
      targetId: node.id,
      target: 'node',
    })
    return targets
  },
  rotate(ref, deltaDegrees, center) {
    const node = ref.node
    const moved = rotatePoint(node, center, deltaDegrees)
    node.x = moved.x
    node.y = moved.y
    node.rotation = (node.rotation ?? 0) + deltaDegrees
    transformNodeTextOffsets(node, (offset) =>
      rotateOffset(offset, deltaDegrees),
    )
  },
  translate(ref, delta) {
    ref.node.x += delta.x
    ref.node.y += delta.y
  },
  renderMode() {
    return 'shape'
  },
  rotationAnchor(ref) {
    const node = ref.node
    const shape = nodeShape(node)
    const w = nodeWidth(node)
    const h = nodeHeight(node)
    let anchor: Point
    if (shape === 'triangle' || shape === 'polygon') {
      anchor = polygonVertices(
        w,
        h,
        shape === 'triangle' ? 3 : nodeSides(node),
      )[0]
    } else if (shape === 'rect') {
      anchor = { x: -w / 2, y: -h / 2 }
    } else {
      anchor = { x: 0, y: -h / 2 }
    }
    return rotatePoint(
      { x: node.x + anchor.x, y: node.y + anchor.y },
      { x: node.x, y: node.y },
      node.rotation ?? 0,
    )
  },
  resizeMode() {
    return 'box'
  },
  resizeBox(ref, box) {
    ref.node.x = box.x
    ref.node.y = box.y
    ref.node.width = box.width
    ref.node.height = box.height
  },
  scale(ref, factor, anchor) {
    const node = ref.node
    node.x = anchor.x + (node.x - anchor.x) * factor
    node.y = anchor.y + (node.y - anchor.y) * factor
    node.width = nodeWidth(node) * factor
    node.height = nodeHeight(node) * factor
    transformNodeTextOffsets(node, (offset) => scaleOffset(offset, factor))
  },
}

const areaNodeAdapter: GeometryAdapter<'area-node'> = {
  kind: 'area-node',
  bounds(ref) {
    return pointsBounds(ref.node.points ?? [])
  },
  boundaryPoint(ref, direction) {
    const points = ref.node.points ?? []
    if (points.length < 3) return { x: ref.node.x, y: ref.node.y }
    const center = { x: ref.node.x, y: ref.node.y }
    const length = Math.hypot(direction.x, direction.y)
    if (length < 1e-9) {
      return nearestOnPolygonBoundary(center, points) ?? { ...points[0] }
    }
    let best: Point | null = null
    let bestT = Number.POSITIVE_INFINITY
    for (let index = 0; index < points.length; index += 1) {
      const a = points[index]
      const b = points[(index + 1) % points.length]
      const sx = b.x - a.x
      const sy = b.y - a.y
      const denom = direction.x * sy - direction.y * sx
      if (Math.abs(denom) < 1e-12) continue
      const wx = a.x - center.x
      const wy = a.y - center.y
      const t = (wx * sy - wy * sx) / denom
      const u = (wx * direction.y - wy * direction.x) / denom
      if (t < 0 || u < 0 || u > 1) continue
      if (t < bestT) {
        bestT = t
        best = { x: center.x + direction.x * t, y: center.y + direction.y * t }
      }
    }
    return best ?? nearestOnPolygonBoundary(center, points) ?? { ...points[0] }
  },
  contains(ref, point) {
    return pointInPolygon(ref.node.points ?? [], point)
  },
  snapTargets(ref, point) {
    const node = ref.node
    const points = node.points ?? []
    const targets: GeometrySnapTarget[] = nodeVertices(node).map((vertex) => ({
      kind: 'vertex',
      point: vertex,
      targetId: node.id,
      target: 'node',
    }))
    targets.push({
      kind: 'center',
      point: { x: node.x, y: node.y },
      targetId: node.id,
      target: 'node',
      force: pointInPolygon(points, point) ? 'fallback' : undefined,
    })
    const boundary = nearestOnPolygonBoundary(point, points)
    if (boundary) {
      targets.push({
        kind: 'outline',
        point: boundary,
        targetId: node.id,
        target: 'node',
      })
    }
    return targets
  },
  rotate(ref, deltaDegrees, center) {
    const node = ref.node
    if (!node.points?.length) return
    const moved = rotatePoint({ x: node.x, y: node.y }, center, deltaDegrees)
    node.x = moved.x
    node.y = moved.y
    node.points = node.points.map((point) =>
      rotatePoint(point, center, deltaDegrees),
    )
    // 累计角度只用于后续旋转增量；x/y 是面内代表点，旋转后仍在面内。
    node.rotation = (node.rotation ?? 0) + deltaDegrees
    transformNodeTextOffsets(node, (offset) =>
      rotateOffset(offset, deltaDegrees),
    )
  },
  translate(ref, delta) {
    const node = ref.node
    node.x += delta.x
    node.y += delta.y
    node.points = (node.points ?? []).map((point) => ({
      x: point.x + delta.x,
      y: point.y + delta.y,
    }))
  },
  renderMode() {
    return 'polygon'
  },
  outlinePoints(ref) {
    return ref.node.points ?? []
  },
  vertexHandles(ref) {
    return ref.node.points ?? []
  },
  rotationAnchor(ref) {
    const points = ref.node.points ?? []
    if (points.length === 0) return null
    return points.reduce((best, point) => (point.y < best.y ? point : best))
  },
  resizeMode() {
    return 'vertices'
  },
  moveVertex(ref, index, point) {
    const node = ref.node
    if (!node.points?.[index]) return
    node.points[index] = { x: point.x, y: point.y }
    // x/y 是面内拓扑代表点；只有它跑到面外时才重新选点。
    if (!pointInPolygon(node.points, { x: node.x, y: node.y })) {
      const representative = polygonRepresentativePoint(node.points)
      if (representative) {
        node.x = representative.x
        node.y = representative.y
      }
    }
  },
  scale(ref, factor, anchor) {
    const node = ref.node
    node.x = anchor.x + (node.x - anchor.x) * factor
    node.y = anchor.y + (node.y - anchor.y) * factor
    node.points = (node.points ?? []).map((point) => ({
      x: anchor.x + (point.x - anchor.x) * factor,
      y: anchor.y + (point.y - anchor.y) * factor,
    }))
    transformNodeTextOffsets(node, (offset) => scaleOffset(offset, factor))
  },
  validate(ref) {
    return validateAreaGeometry(ref.node)
  },
}

function routePolyline(
  start: Point,
  middle: Point[],
  end: Point,
  route: MapEdge['route'],
): Point[] {
  try {
    return routeSamplePoints(start, middle, end, route)
  } catch {
    return [start, ...middle, end]
  }
}

function transformNodeTextOffsets(
  node: MapNode,
  transform: (point: Point) => Point,
): void {
  if (!node.textStyles) return
  for (const style of Object.values(node.textStyles)) {
    if (style?.offset) style.offset = transform(style.offset)
  }
}

function transformLineTextOffsets(
  line: MapLine,
  transform: (point: Point) => Point,
): void {
  if (line.textStyle?.offset) line.textStyle.offset = transform(line.textStyle.offset)
  for (const label of line.labels ?? []) {
    if (label.offset) label.offset = transform(label.offset)
  }
}

function scaleOffset(point: Point, factor: number): Point {
  return { x: point.x * factor, y: point.y * factor }
}

function rotateOffset(point: Point, deltaDegrees: number): Point {
  return rotatePoint(point, { x: 0, y: 0 }, deltaDegrees)
}

const edgeRouteAdapter: GeometryAdapter<'edge-route'> = {
  kind: 'edge-route',
  bounds(ref) {
    const frame = edgeRenderEndpoints(ref.map, ref.edge)
    if (!frame) return null
    const polyline = frame.selfLoop && frame.fromNode
      ? selfLoopRoute(frame.fromNode).polyline
      : routePolyline(
          frame.start,
          ref.edge.route.points,
          frame.end,
          ref.edge.route,
        )
    return pointsBounds(polyline)
  },
  prefilterBounds(ref) {
    const frame = edgeRenderEndpoints(ref.map, ref.edge)
    if (!frame) return null
    if (frame.selfLoop && frame.fromNode) {
      const loop = selfLoopRoute(frame.fromNode)
      return pointsBounds([loop.start, ...loop.controls, loop.end])
    }
    return pointsBounds([frame.start, ...ref.edge.route.points, frame.end])
  },
  snapTargets(ref, point) {
    const frame = edgeRenderEndpoints(ref.map, ref.edge)
    if (!frame) return []
    if (frame.selfLoop && frame.fromNode) {
      // 自环没有用户可编辑的控制点：控制点是渲染合成出来的，不能作为 corner 候选，
      // 否则低缩放下会把指针吸到环外的隐形位置。只提供曲线上的最近点。
      const loop = selfLoopRoute(frame.fromNode)
      const nearest = nearestOnPolyline(point, loop.polyline)
      return nearest
        ? [
            {
              kind: 'edge',
              point: nearest,
              targetId: ref.edge.id,
              target: 'edge',
            },
          ]
        : []
    }
    const targets: GeometrySnapTarget[] = []
    for (const corner of routeCorners(ref.edge.route)) {
      targets.push({
        kind: 'corner',
        point: corner,
        targetId: ref.edge.id,
        target: 'edge',
      })
    }
    const polyline = routePolyline(
      frame.start,
      ref.edge.route.points,
      frame.end,
      ref.edge.route,
    )
    const nearest = nearestOnPolyline(point, polyline)
    if (nearest) {
      targets.push({
        kind: 'edge',
        point: nearest,
        targetId: ref.edge.id,
        target: 'edge',
      })
    }
    return targets
  },
  rotate(ref, deltaDegrees, center) {
    ref.edge.route.points = ref.edge.route.points.map((point) =>
      rotatePoint(point, center, deltaDegrees),
    )
  },
  translate(ref, delta) {
    ref.edge.route.points = ref.edge.route.points.map((point) => ({
      x: point.x + delta.x,
      y: point.y + delta.y,
    }))
  },
  scale(ref, factor, anchor) {
    ref.edge.route.points = ref.edge.route.points.map((point) => ({
      x: anchor.x + (point.x - anchor.x) * factor,
      y: anchor.y + (point.y - anchor.y) * factor,
    }))
  },
  resizeMode() {
    return 'none'
  },
  validate(ref) {
    return validateRouteGeometry(ref.edge.route)
  },
}

/** 端点是否自由坐标（只有自由端点能随线条变换移动）。 */
export function isFreeLineEndpoint(endpoint: MapLine['from']): boolean {
  return endpoint.kind === 'free'
}

const lineRouteAdapter: GeometryAdapter<'line-route'> = {
  kind: 'line-route',
  bounds(ref) {
    const points = resolveLinePoints(ref.map, ref.line)
    if (!points) return null
    return pointsBounds(
      routePolyline(points.from, ref.line.route.points, points.to, ref.line.route),
    )
  },
  prefilterBounds(ref) {
    const points = resolveLinePoints(ref.map, ref.line)
    if (!points) return null
    return pointsBounds([points.from, ...ref.line.route.points, points.to])
  },
  snapTargets(ref, point) {
    const line = ref.line
    const points = resolveLinePoints(ref.map, line)
    if (!points) return []
    const targets: GeometrySnapTarget[] = [
      { kind: 'endpoint', point: points.from, targetId: line.id, target: 'line' },
      { kind: 'endpoint', point: points.to, targetId: line.id, target: 'line' },
    ]
    for (const corner of routeCorners(line.route)) {
      targets.push({
        kind: 'corner',
        point: corner,
        targetId: line.id,
        target: 'line',
      })
    }
    const polyline = routePolyline(
      points.from,
      line.route.points,
      points.to,
      line.route,
    )
    const nearest = nearestOnPolyline(point, polyline)
    if (nearest) {
      targets.push({
        kind: 'edge',
        point: nearest,
        targetId: line.id,
        target: 'line',
      })
    }
    return targets
  },
  rotate(ref, deltaDegrees, center) {
    const line = ref.line
    if (line.from.kind === 'free') {
      line.from = {
        kind: 'free',
        point: rotatePoint(line.from.point, center, deltaDegrees),
      }
    }
    if (line.to.kind === 'free') {
      line.to = {
        kind: 'free',
        point: rotatePoint(line.to.point, center, deltaDegrees),
      }
    }
    line.route.points = line.route.points.map((point) =>
      rotatePoint(point, center, deltaDegrees),
    )
    transformLineTextOffsets(line, (offset) =>
      rotateOffset(offset, deltaDegrees),
    )
  },
  translate(ref, delta) {
    const line = ref.line
    if (line.from.kind === 'free') {
      line.from = {
        kind: 'free',
        point: { x: line.from.point.x + delta.x, y: line.from.point.y + delta.y },
      }
    }
    if (line.to.kind === 'free') {
      line.to = {
        kind: 'free',
        point: { x: line.to.point.x + delta.x, y: line.to.point.y + delta.y },
      }
    }
    line.route.points = line.route.points.map((point) => ({
      x: point.x + delta.x,
      y: point.y + delta.y,
    }))
  },
  scale(ref, factor, anchor) {
    const line = ref.line
    const scalePoint = (point: Point): Point => ({
      x: anchor.x + (point.x - anchor.x) * factor,
      y: anchor.y + (point.y - anchor.y) * factor,
    })
    if (line.from.kind === 'free') {
      line.from = { kind: 'free', point: scalePoint(line.from.point) }
    }
    if (line.to.kind === 'free') {
      line.to = { kind: 'free', point: scalePoint(line.to.point) }
    }
    line.route.points = line.route.points.map(scalePoint)
    transformLineTextOffsets(line, (offset) => scaleOffset(offset, factor))
  },
  resizeMode() {
    return 'none'
  },
  validate(ref) {
    return validateRouteGeometry(ref.line.route)
  },
}

const ADAPTERS: { [K in GeometryKind]: GeometryAdapter<K> } = {
  'spot-node': spotNodeAdapter,
  'area-node': areaNodeAdapter,
  'edge-route': edgeRouteAdapter,
  'line-route': lineRouteAdapter,
}

export function adapterFor(ref: GeometryRef): GeometryAdapter {
  return ADAPTERS[ref.kind] as GeometryAdapter
}

export function geometryRefForNode(
  node: MapNode,
): Extract<GeometryRef, { kind: 'spot-node' | 'area-node' }> {
  return node.primitive === 'area'
    ? { kind: 'area-node', node }
    : { kind: 'spot-node', node }
}

/** 把地图对象展开成几何引用；新增几何类型时在这里接入一次。 */
export function geometryRefs(map: BoardMap): GeometryRef[] {
  const refs: GeometryRef[] = []
  for (const node of map.nodes) {
    const primitive = node.primitive ?? 'spot'
    switch (primitive) {
      case 'spot':
        refs.push({ kind: 'spot-node', node })
        break
      case 'area':
        refs.push({ kind: 'area-node', node })
        break
      default: {
        // 新增 primitive 时这里会编译失败，强制接入几何适配器。
        // 运行时遇到损坏 / 未来数据只跳过，不在鼠标热路径抛异常。
        const exhaustive: never = primitive
        void exhaustive
        break
      }
    }
  }
  for (const edge of map.edges) {
    // 端点可能引用其它连线的 Junction：能否解析由 adapter 的 bounds 再判定。
    refs.push({ kind: 'edge-route', edge, map })
  }
  for (const line of map.lines) {
    refs.push({ kind: 'line-route', line, map })
  }
  return refs
}
