import type {
  BoardMap,
  MapEdge,
  MapLine,
  MapNode,
  Point,
  RouteShape,
} from '../types/map'
import { ROUTE_TYPES } from '../types/map'
import {
  MAX_CORNER_RADIUS,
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
  | { kind: 'edge-route'; edge: MapEdge; from: MapNode; to: MapNode }
  | { kind: 'line-route'; line: MapLine }

export interface GeometrySnapTarget {
  kind: SnapKind
  point: Point
  targetId: string
  target: 'node' | 'edge' | 'line'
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

/** 连线被裁剪后的两个端点（与画布渲染保持一致）。 */
export function edgeRenderEndpoints(
  edge: MapEdge,
  from: MapNode,
  to: MapNode,
): { start: Point; end: Point } | null {
  if (edge.from === edge.to) {
    const startDirection = unitDirection({ x: 1, y: -0.6 })
    const endDirection = unitDirection({ x: 1, y: 0.6 })
    return {
      start: nodeBoundaryFor(from, startDirection),
      end: nodeBoundaryFor(from, endDirection),
    }
  }
  const startDirection = routeStartDirection(
    from,
    edge.route.points,
    to,
    edge.route.type,
  )
  const endDirection = routeEndDirection(from, edge.route.points, to, edge.route.type)
  return {
    start: nodeBoundaryFor(from, startDirection),
    end: nodeBoundaryFor(to, { x: -endDirection.x, y: -endDirection.y }),
  }
}

function unitDirection(point: Point): Point {
  const length = Math.hypot(point.x, point.y) || 1
  return { x: point.x / length, y: point.y / length }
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

/** 连线旋转中心：裁剪端点 + 路线控制点的包围盒中心。 */
export function edgeRotationCenter(
  edge: MapEdge,
  from: MapNode,
  to: MapNode,
): Point | null {
  const endpoints = edgeRenderEndpoints(edge, from, to)
  if (!endpoints) return null
  const points =
    edge.from === edge.to
      ? selfLoopRoute(from).polyline
      : [endpoints.start, ...edge.route.points, endpoints.end]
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
  if (route.type === 'bezier' && route.points.length !== 2) {
    issues.push({
      severity: 'error',
      code: 'bezier-point-count',
      message: `的贝塞尔曲线需要 2 个控制点（当前 ${route.points.length} 个）。`,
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
    if (ref.edge.from === ref.edge.to) {
      return pointsBounds(selfLoopRoute(ref.from).polyline)
    }
    const endpoints = edgeRenderEndpoints(ref.edge, ref.from, ref.to)
    if (!endpoints) return null
    const polyline = routePolyline(
      endpoints.start,
      ref.edge.route.points,
      endpoints.end,
      ref.edge.route,
    )
    return pointsBounds(polyline)
  },
  prefilterBounds(ref) {
    if (ref.edge.from === ref.edge.to) {
      const loop = selfLoopRoute(ref.from)
      return pointsBounds([loop.start, ...loop.controls, loop.end])
    }
    const endpoints = edgeRenderEndpoints(ref.edge, ref.from, ref.to)
    if (!endpoints) return null
    return pointsBounds([
      endpoints.start,
      ...ref.edge.route.points,
      endpoints.end,
    ])
  },
  snapTargets(ref, point) {
    if (ref.edge.from === ref.edge.to) {
      // 自环没有用户可编辑的控制点：控制点是渲染合成出来的，不能作为 corner 候选，
      // 否则低缩放下会把指针吸到环外的隐形位置。只提供曲线上的最近点。
      const loop = selfLoopRoute(ref.from)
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
    const endpoints = edgeRenderEndpoints(ref.edge, ref.from, ref.to)
    if (!endpoints) return []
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
      endpoints.start,
      ref.edge.route.points,
      endpoints.end,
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

const lineRouteAdapter: GeometryAdapter<'line-route'> = {
  kind: 'line-route',
  bounds(ref) {
    const polyline = routePolyline(
      ref.line.from,
      ref.line.route.points,
      ref.line.to,
      ref.line.route,
    )
    return pointsBounds(polyline)
  },
  prefilterBounds(ref) {
    return pointsBounds([
      ref.line.from,
      ...ref.line.route.points,
      ref.line.to,
    ])
  },
  snapTargets(ref, point) {
    const line = ref.line
    const targets: GeometrySnapTarget[] = [
      { kind: 'endpoint', point: line.from, targetId: line.id, target: 'line' },
      { kind: 'endpoint', point: line.to, targetId: line.id, target: 'line' },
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
      line.from,
      line.route.points,
      line.to,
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
    line.from = rotatePoint(line.from, center, deltaDegrees)
    line.to = rotatePoint(line.to, center, deltaDegrees)
    line.route.points = line.route.points.map((point) =>
      rotatePoint(point, center, deltaDegrees),
    )
    transformLineTextOffsets(line, (offset) =>
      rotateOffset(offset, deltaDegrees),
    )
  },
  translate(ref, delta) {
    const line = ref.line
    line.from = { x: line.from.x + delta.x, y: line.from.y + delta.y }
    line.to = { x: line.to.x + delta.x, y: line.to.y + delta.y }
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
    line.from = scalePoint(line.from)
    line.to = scalePoint(line.to)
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
  const nodeById = new Map(map.nodes.map((node) => [node.id, node]))
  for (const edge of map.edges) {
    const from = nodeById.get(edge.from)
    const to = nodeById.get(edge.to)
    if (!from || !to) continue
    refs.push({ kind: 'edge-route', edge, from, to })
  }
  for (const line of map.lines) {
    refs.push({ kind: 'line-route', line })
  }
  return refs
}
