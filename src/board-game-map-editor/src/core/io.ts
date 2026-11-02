import {
  ARROW_STYLES,
  BRANCH_DIRECTIONS,
  DASH_STYLES,
  LINE_CAPS,
  MEASUREMENT_TYPES,
  NODE_SHAPES,
  NODE_TEXT_KEYS,
  OBJECT_STATUSES,
  PRIMITIVES,
  ROUTE_TYPES,
  SCHEMA_VERSION,
  type ArrowStyle,
  type BoardMap,
  type BranchDirection,
  type DashStyle,
  type LineCap,
  type MapBranchTarget,
  type MapEdge,
  type MapEdgeBranch,
  type MapEdgeJunction,
  type MapLine,
  type MapMeasurement,
  type MapNode,
  type MeasurementType,
  type NodeShape,
  type NodeTextKey,
  type NodeTextStyles,
  type ObjectSemantics,
  type ObjectSource,
  type ObjectStatus,
  type Point,
  type Primitive,
  type PropValue,
  type RouteShape,
  type RouteType,
  type SegmentLabel,
  type TextStyle,
} from '../types/map'
import { nowIso } from './document'
import { isValidHexColor } from './color'
import { MAX_CORNER_RADIUS } from './geometry'
import {
  pointInPolygon,
  polygonRepresentativePoint,
} from './geometry'
import { TEXT_SIZE_MAX, TEXT_SIZE_MIN } from './text'

export type ParseMapResult =
  | { ok: true; map: BoardMap; warnings: string[] }
  | { ok: false; errors: string[] }

/** 语义 role 的格式：小写字母/数字开头，后面允许 : _ -，总长 1–64。 */
export const ROLE_PATTERN = /^[a-z0-9][a-z0-9:_-]{0,63}$/

/** props 里不允许出现的键（原型污染防护）。 */
export const FORBIDDEN_PROP_KEYS = ['__proto__', 'constructor', 'prototype']

/** 各层级已知字段：用于把「未知字段」列进 warnings，而不是静默丢弃。 */
const ROOT_KEYS = new Set([
  'schemaVersion',
  'title',
  'createdAt',
  'updatedAt',
  'nodes',
  'edges',
  'lines',
  'measurements',
])
const NODE_KEYS = new Set([
  'id',
  'label',
  'x',
  'y',
  'name',
  'region',
  'shape',
  'width',
  'height',
  'sides',
  'color',
  'opacity',
  'stroke',
  'showStroke',
  'rotation',
  'textStyles',
  'primitive',
  'points',
  'role',
  'groupId',
  'props',
  'status',
  'confidence',
  'source',
])
const EDGE_KEYS = new Set([
  'id',
  'from',
  'to',
  'route',
  'junctions',
  'color',
  'width',
  'dash',
  'opacity',
  'directed',
  'startCap',
  'endCap',
  'arrowStyle',
  'arrowSize',
  'role',
  'props',
])
const LINE_KEYS = new Set([
  'id',
  'from',
  'to',
  'route',
  'label',
  'textStyle',
  'labels',
  'color',
  'width',
  'dash',
  'opacity',
  'startCap',
  'endCap',
  'arrowStyle',
  'arrowSize',
  'role',
  'props',
])
const MEASUREMENT_KEYS = new Set([
  'id',
  'type',
  'points',
  'labelOffset',
  'role',
  'props',
])

function collectUnknownFields(
  value: unknown,
  known: Set<string>,
  where: string,
  warnings: string[],
): void {
  if (!isRecord(value)) return
  const unknown = Object.keys(value).filter((key) => !known.has(key))
  if (unknown.length === 0) return
  warnings.push(`${where} 已忽略未知字段：${unknown.join('、')}`)
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

function parsePoint(value: unknown, where: string, errors: string[]): Point | null {
  if (!isRecord(value)) {
    errors.push(`${where} 不是坐标对象。`)
    return null
  }
  if (!isFiniteNumber(value.x) || !isFiniteNumber(value.y)) {
    errors.push(`${where} 的 x/y 不是有效数值。`)
    return null
  }
  return { x: value.x, y: value.y }
}

/** 文字样式：字号（地图坐标）+ 偏移（地图坐标）。 */
function parseTextStyle(
  value: unknown,
  where: string,
  errors: string[],
): TextStyle | null {
  if (!isRecord(value)) {
    errors.push(`${where} 不是文字样式对象。`)
    return null
  }
  const style: TextStyle = {}
  for (const key of Object.keys(value)) {
    if (key !== 'fontSize' && key !== 'offset') {
      errors.push(`${where} 含未知字段「${key}」。`)
      return null
    }
  }
  if (value.fontSize !== undefined) {
    if (
      !isFiniteNumber(value.fontSize) ||
      value.fontSize < TEXT_SIZE_MIN ||
      value.fontSize > TEXT_SIZE_MAX
    ) {
      errors.push(
        `${where}.fontSize 必须是 ${TEXT_SIZE_MIN}–${TEXT_SIZE_MAX} 的数值。`,
      )
      return null
    }
    style.fontSize = value.fontSize
  }
  if (value.offset !== undefined) {
    const offset = parsePoint(value.offset, `${where}.offset`, errors)
    if (!offset) return null
    style.offset = offset
  }
  return style
}

/** 节点的三类文字样式（只允许 label / name / region）。 */
function parseNodeTextStyles(
  value: unknown,
  where: string,
  errors: string[],
): NodeTextStyles | null {
  if (!isRecord(value)) {
    errors.push(`${where}.textStyles 必须是对象。`)
    return null
  }
  const styles: NodeTextStyles = {}
  for (const key of Object.keys(value)) {
    if (!NODE_TEXT_KEYS.includes(key as NodeTextKey)) {
      errors.push(`${where}.textStyles 含未知文字类型「${key}」。`)
      return null
    }
    const style = parseTextStyle(
      value[key],
      `${where}.textStyles.${key}`,
      errors,
    )
    if (!style) return null
    styles[key as NodeTextKey] = style
  }
  return styles
}

/** 线条的分段文字：text 必填，字号/偏移可选。 */
function parseSegmentLabel(
  value: unknown,
  where: string,
  errors: string[],
): SegmentLabel | null {
  if (!isRecord(value)) {
    errors.push(`${where} 不是文字对象。`)
    return null
  }
  if (typeof value.text !== 'string') {
    errors.push(`${where}.text 必须是字符串。`)
    return null
  }
  for (const key of Object.keys(value)) {
    if (key !== 'text' && key !== 'fontSize' && key !== 'offset') {
      errors.push(`${where} 含未知字段「${key}」。`)
      return null
    }
  }
  const label: SegmentLabel = { text: value.text }
  if (value.fontSize !== undefined) {
    if (
      !isFiniteNumber(value.fontSize) ||
      value.fontSize < TEXT_SIZE_MIN ||
      value.fontSize > TEXT_SIZE_MAX
    ) {
      errors.push(
        `${where}.fontSize 必须是 ${TEXT_SIZE_MIN}–${TEXT_SIZE_MAX} 的数值。`,
      )
      return null
    }
    label.fontSize = value.fontSize
  }
  if (value.offset !== undefined) {
    const offset = parsePoint(value.offset, `${where}.offset`, errors)
    if (!offset) return null
    label.offset = offset
  }
  return label
}

function parseProps(
  value: unknown,
  where: string,
  errors: string[],
): Record<string, PropValue> | null {
  if (!isRecord(value)) {
    errors.push(`${where}.props 必须是对象。`)
    return null
  }
  const props: Record<string, PropValue> = {}
  for (const [key, item] of Object.entries(value)) {
    if (FORBIDDEN_PROP_KEYS.includes(key)) {
      errors.push(`${where}.props 含不允许的键「${key}」。`)
      return null
    }
    if (typeof item === 'string' || typeof item === 'boolean') {
      props[key] = item
    } else if (typeof item === 'number' && Number.isFinite(item)) {
      props[key] = item
    } else {
      errors.push(`${where}.props.${key} 只能是字符串、有限数值或布尔值。`)
      return null
    }
  }
  return props
}

function parseSource(
  value: unknown,
  where: string,
  errors: string[],
): ObjectSource | null {
  if (!isRecord(value)) {
    errors.push(`${where}.source 必须是对象。`)
    return null
  }
  const source: ObjectSource = {}
  if (value.imageId !== undefined) {
    if (typeof value.imageId !== 'string') {
      errors.push(`${where}.source.imageId 必须是字符串。`)
      return null
    }
    source.imageId = value.imageId
  }
  if (value.pixelPoints !== undefined) {
    if (!Array.isArray(value.pixelPoints)) {
      errors.push(`${where}.source.pixelPoints 必须是数组。`)
      return null
    }
    const points: Point[] = []
    value.pixelPoints.forEach((item, index) => {
      const point = parsePoint(
        item,
        `${where}.source.pixelPoints[${index}]`,
        errors,
      )
      if (point) points.push(point)
    })
    if (points.length !== value.pixelPoints.length) return null
    source.pixelPoints = points
  }
  if (value.method !== undefined) {
    if (
      value.method !== 'manual' &&
      value.method !== 'cv' &&
      value.method !== 'ai'
    ) {
      errors.push(`${where}.source.method 必须是 manual / cv / ai。`)
      return null
    }
    source.method = value.method
  }
  return source
}

/** 解析四类对象共用的 role / props（其余语义字段只有节点有）。 */
function parseRoleProps(
  value: Record<string, unknown>,
  where: string,
  errors: string[],
): Pick<ObjectSemantics, 'role' | 'props'> | null {
  const result: Pick<ObjectSemantics, 'role' | 'props'> = {}
  if (value.role !== undefined) {
    if (typeof value.role !== 'string' || !ROLE_PATTERN.test(value.role)) {
      errors.push(
        `${where}.role 必须匹配 ^[a-z0-9][a-z0-9:_-]{0,63}$（例如 block-space）。`,
      )
      return null
    }
    result.role = value.role
  }
  if (value.props !== undefined) {
    const props = parseProps(value.props, where, errors)
    if (!props) return null
    result.props = props
  }
  return result
}

function parseRoute(value: unknown, where: string, errors: string[]): RouteShape | null {
  if (!isRecord(value)) {
    errors.push(`${where} 不是路线对象。`)
    return null
  }
  if (
    typeof value.type !== 'string' ||
    !ROUTE_TYPES.includes(value.type as RouteType)
  ) {
    errors.push(`${where}.type 必须是 straight、polyline、bezier 或 orthogonal。`)
    return null
  }
  if (!Array.isArray(value.points)) {
    errors.push(`${where}.points 必须是数组。`)
    return null
  }
  const points: Point[] = []
  value.points.forEach((item, index) => {
    const point = parsePoint(item, `${where}.points[${index}]`, errors)
    if (point) points.push(point)
  })
  const type = value.type as RouteType
  if (type === 'straight' && points.length > 0) {
    errors.push(`${where} 是直线，不能带控制点。`)
  }
  if (type === 'polyline' && points.length === 0) {
    errors.push(`${where} 是折线，至少需要 1 个控制点。`)
  }
  if (type === 'bezier' && points.length !== 2) {
    errors.push(`${where} 是贝塞尔曲线，必须正好有 2 个控制点。`)
  }
  const route: RouteShape = { type, points }
  if (value.cornerRadius !== undefined) {
    if (type !== 'polyline' && type !== 'orthogonal') {
      errors.push(`${where}.cornerRadius 只支持折线和正交路线。`)
    } else if (
      !isFiniteNumber(value.cornerRadius) ||
      value.cornerRadius < 0 ||
      value.cornerRadius > MAX_CORNER_RADIUS
    ) {
      errors.push(`${where}.cornerRadius 必须是 0–${MAX_CORNER_RADIUS} 的数值。`)
    } else {
      route.cornerRadius = value.cornerRadius
    }
  }
  return route
}

function parseBranchTarget(
  value: unknown,
  where: string,
  errors: string[],
): MapBranchTarget | null {
  if (!isRecord(value)) {
    errors.push(`${where} 不是对象。`)
    return null
  }
  for (const key of Object.keys(value)) {
    if (key !== 'type' && key !== 'id' && key !== 'edgeId') {
      errors.push(`${where} 含未知字段「${key}」。`)
      return null
    }
  }
  if (value.type !== 'node' && value.type !== 'junction') {
    errors.push(`${where}.type 必须是 node 或 junction。`)
    return null
  }
  if (typeof value.id !== 'string' || value.id.trim() === '') {
    errors.push(`${where}.id 必须是非空字符串。`)
    return null
  }
  if (value.type === 'junction') {
    if (typeof value.edgeId !== 'string' || value.edgeId.trim() === '') {
      errors.push(`${where}.edgeId 在目标是连接点时必须是非空连线 ID。`)
      return null
    }
    return { type: 'junction', id: value.id, edgeId: value.edgeId }
  }
  if (value.edgeId !== undefined) {
    errors.push(`${where}.edgeId 只允许在 type 为 junction 时出现。`)
    return null
  }
  return { type: 'node', id: value.id }
}

function parseEdgeJunctions(
  value: unknown,
  route: RouteShape,
  where: string,
  errors: string[],
): MapEdgeJunction[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) {
    errors.push(`${where} 必须是数组。`)
    return undefined
  }
  if (route.type !== 'polyline' && route.type !== 'orthogonal') {
    errors.push(`${where} 只允许出现在折线或正交连线上。`)
    return undefined
  }
  const junctions: MapEdgeJunction[] = []
  const seenIds = new Set<string>()
  const seenLines = new Set<string>()
  value.forEach((item, index) => {
    const itemWhere = `${where}[${index}]`
    if (!isRecord(item)) {
      errors.push(`${itemWhere} 不是对象。`)
      return
    }
    for (const key of Object.keys(item)) {
      if (key !== 'id' && key !== 'pointIdx' && key !== 'branches') {
        errors.push(`${itemWhere} 含未知字段「${key}」。`)
        return
      }
    }
    if (typeof item.id !== 'string' || item.id.trim() === '') {
      errors.push(`${itemWhere}.id 必须是非空字符串。`)
      return
    }
    if (seenIds.has(item.id)) {
      errors.push(`${itemWhere}.id「${item.id}」与同一连线上的其他连接点重复。`)
      return
    }
    seenIds.add(item.id)
    if (
      typeof item.pointIdx !== 'number' ||
      !Number.isInteger(item.pointIdx) ||
      item.pointIdx < 0 ||
      item.pointIdx >= route.points.length
    ) {
      errors.push(
        `${itemWhere}.pointIdx 必须是路线中间点的有效下标（0–${Math.max(0, route.points.length - 1)}）。`,
      )
      return
    }
    if (!Array.isArray(item.branches)) {
      errors.push(`${itemWhere}.branches 必须是数组。`)
      return
    }
    const branches: MapEdgeBranch[] = []
    for (let branchIndex = 0; branchIndex < item.branches.length; branchIndex += 1) {
      const branchWhere = `${itemWhere}.branches[${branchIndex}]`
      const entry = item.branches[branchIndex]
      if (!isRecord(entry)) {
        errors.push(`${branchWhere} 不是对象。`)
        return
      }
      for (const key of Object.keys(entry)) {
        if (key !== 'lineId' && key !== 'target' && key !== 'direction') {
          errors.push(`${branchWhere} 含未知字段「${key}」。`)
          return
        }
      }
      if (typeof entry.lineId !== 'string' || entry.lineId.trim() === '') {
        errors.push(`${branchWhere}.lineId 必须是非空字符串。`)
        return
      }
      if (seenLines.has(entry.lineId)) {
        errors.push(`${branchWhere}.lineId「${entry.lineId}」在连线内被重复引用。`)
        return
      }
      seenLines.add(entry.lineId)
      if (
        typeof entry.direction !== 'string' ||
        !BRANCH_DIRECTIONS.includes(entry.direction as BranchDirection)
      ) {
        errors.push(
          `${branchWhere}.direction 必须是 ${BRANCH_DIRECTIONS.join(' / ')}。`,
        )
        return
      }
      const target = parseBranchTarget(
        entry.target,
        `${branchWhere}.target`,
        errors,
      )
      if (!target) return
      branches.push({
        lineId: entry.lineId,
        target,
        direction: entry.direction as BranchDirection,
      })
    }
    junctions.push({ id: item.id, pointIdx: item.pointIdx, branches })
  })
  return junctions.length > 0 ? junctions : undefined
}

function parseNode(
  value: unknown,
  index: number,
  seenIds: Set<string>,
  errors: string[],
): MapNode | null {
  const where = `nodes[${index}]`
  if (!isRecord(value)) {
    errors.push(`${where} 不是对象。`)
    return null
  }
  if (typeof value.id !== 'string' || value.id.trim() === '') {
    errors.push(`${where}.id 必须是非空字符串。`)
    return null
  }
  if (seenIds.has(value.id)) {
    errors.push(`${where}.id「${value.id}」与前面的节点重复。`)
    return null
  }
  seenIds.add(value.id)

  if (!isFiniteNumber(value.x) || !isFiniteNumber(value.y)) {
    errors.push(`${where} 的 x/y 必须是有效数值。`)
    return null
  }

  let label = ''
  if (value.label !== undefined) {
    if (typeof value.label !== 'string') {
      errors.push(`${where}.label 必须是字符串。`)
      return null
    }
    label = value.label
  }

  const node: MapNode = {
    id: value.id,
    label,
    x: value.x,
    y: value.y,
  }

  if (value.name !== undefined) {
    if (typeof value.name !== 'string') {
      errors.push(`${where}.name 必须是字符串。`)
      return null
    }
    node.name = value.name
  }
  if (value.region !== undefined) {
    if (typeof value.region !== 'string') {
      errors.push(`${where}.region 必须是字符串。`)
      return null
    }
    node.region = value.region
  }
  if (value.shape !== undefined) {
    if (
      typeof value.shape !== 'string' ||
      !NODE_SHAPES.includes(value.shape as NodeShape)
    ) {
      errors.push(`${where}.shape 必须是 circle、rect、ellipse、triangle 或 polygon。`)
      return null
    }
    node.shape = value.shape as NodeShape
  }
  if (value.width !== undefined) {
    if (!isFiniteNumber(value.width) || value.width <= 0) {
      errors.push(`${where}.width 必须是大于 0 的数值。`)
      return null
    }
    node.width = value.width
  }
  if (value.height !== undefined) {
    if (!isFiniteNumber(value.height) || value.height <= 0) {
      errors.push(`${where}.height 必须是大于 0 的数值。`)
      return null
    }
    node.height = value.height
  }
  if (value.sides !== undefined) {
    if (
      typeof value.sides !== 'number' ||
      !Number.isInteger(value.sides) ||
      value.sides < 3 ||
      value.sides > 12
    ) {
      errors.push(`${where}.sides 必须是 3–12 的整数。`)
      return null
    }
    node.sides = value.sides
  }
  if (value.color !== undefined) {
    if (typeof value.color !== 'string' || !isValidHexColor(value.color)) {
      errors.push(`${where}.color 必须是 #rrggbb 形式的颜色。`)
      return null
    }
    node.color = value.color
  }
  if (value.opacity !== undefined) {
    if (!isFiniteNumber(value.opacity) || value.opacity < 0 || value.opacity > 1) {
      errors.push(`${where}.opacity 必须是 0–1 的数值。`)
      return null
    }
    node.opacity = value.opacity
  }
  if (value.stroke !== undefined) {
    if (typeof value.stroke !== 'string' || !isValidHexColor(value.stroke)) {
      errors.push(`${where}.stroke 必须是 #rrggbb 形式的颜色。`)
      return null
    }
    node.stroke = value.stroke
  }
  if (value.showStroke !== undefined) {
    if (typeof value.showStroke !== 'boolean') {
      errors.push(`${where}.showStroke 必须是布尔值。`)
      return null
    }
    node.showStroke = value.showStroke
  }
  if (value.rotation !== undefined) {
    if (!isFiniteNumber(value.rotation)) {
      errors.push(`${where}.rotation 必须是有效数值（度）。`)
      return null
    }
    node.rotation = value.rotation
  }

  if (value.textStyles !== undefined) {
    const styles = parseNodeTextStyles(value.textStyles, where, errors)
    if (!styles) return null
    node.textStyles = styles
  }

  // ---- schema v3：通用图元 + 自由语义字段 ----
  if (value.primitive !== undefined) {
    if (
      typeof value.primitive !== 'string' ||
      !PRIMITIVES.includes(value.primitive as Primitive)
    ) {
      errors.push(`${where}.primitive 必须是 spot 或 area。`)
      return null
    }
    node.primitive = value.primitive as Primitive
  }
  const isArea = node.primitive === 'area'

  if (value.points !== undefined) {
    if (!isArea) {
      errors.push(`${where}.points 只允许出现在 area 节点上。`)
      return null
    }
    if (!Array.isArray(value.points)) {
      errors.push(`${where}.points 必须是数组。`)
      return null
    }
    const points: Point[] = []
    value.points.forEach((item, index) => {
      const point = parsePoint(item, `${where}.points[${index}]`, errors)
      if (point) points.push(point)
    })
    if (points.length !== value.points.length) return null
    node.points = points
  }
  if (isArea) {
    if (!Array.isArray(node.points) || node.points.length < 3) {
      errors.push(`${where} 是 area，需要至少 3 个顶点（points）。`)
      return null
    }
    if (value.shape !== undefined || value.sides !== undefined) {
      errors.push(`${where} 是 area，不能同时设置 shape / sides。`)
      return null
    }
    // x/y 必须是面内代表点；旧数据/外部 JSON 也在这里归一化。
    if (!pointInPolygon(node.points, { x: node.x, y: node.y })) {
      const representative = polygonRepresentativePoint(node.points)
      if (representative) {
        node.x = representative.x
        node.y = representative.y
      }
    }
  }

  const semantics = parseRoleProps(value, where, errors)
  if (!semantics) return null
  if (semantics.role !== undefined) node.role = semantics.role
  if (semantics.props !== undefined) node.props = semantics.props

  if (value.groupId !== undefined) {
    if (typeof value.groupId !== 'string') {
      errors.push(`${where}.groupId 必须是字符串。`)
      return null
    }
    node.groupId = value.groupId
  }
  if (value.status !== undefined) {
    if (
      typeof value.status !== 'string' ||
      !OBJECT_STATUSES.includes(value.status as ObjectStatus)
    ) {
      errors.push(
        `${where}.status 必须是 ${OBJECT_STATUSES.join(' / ')}。`,
      )
      return null
    }
    node.status = value.status as ObjectStatus
  }
  if (value.confidence !== undefined) {
    if (
      !isFiniteNumber(value.confidence) ||
      value.confidence < 0 ||
      value.confidence > 1
    ) {
      errors.push(`${where}.confidence 必须是 0–1 的数值。`)
      return null
    }
    node.confidence = value.confidence
  }
  if (value.source !== undefined) {
    const source = parseSource(value.source, where, errors)
    if (!source) return null
    node.source = source
  }
  return node
}

function parseEdge(
  value: unknown,
  index: number,
  seenIds: Set<string>,
  nodeIds: Set<string>,
  errors: string[],
): MapEdge | null {
  const where = `edges[${index}]`
  if (!isRecord(value)) {
    errors.push(`${where} 不是对象。`)
    return null
  }
  if (typeof value.id !== 'string' || value.id.trim() === '') {
    errors.push(`${where}.id 必须是非空字符串。`)
    return null
  }
  if (seenIds.has(value.id)) {
    errors.push(`${where}.id「${value.id}」与前面的连接重复。`)
    return null
  }
  seenIds.add(value.id)

  if (typeof value.from !== 'string' || value.from.trim() === '') {
    errors.push(`${where}.from 必须是非空节点 ID。`)
    return null
  }
  if (typeof value.to !== 'string' || value.to.trim() === '') {
    errors.push(`${where}.to 必须是非空节点 ID。`)
    return null
  }
  const from = value.from
  const to = value.to

  if (!nodeIds.has(from)) {
    errors.push(`${where}.from 引用了不存在的节点「${from}」。`)
  }
  if (!nodeIds.has(to)) {
    errors.push(`${where}.to 引用了不存在的节点「${to}」。`)
  }

  const route = parseRoute(value.route, `${where}.route`, errors)
  if (!route) return null
  const junctions = parseEdgeJunctions(
    value.junctions,
    route,
    `${where}.junctions`,
    errors,
  )

  const edge: MapEdge = { id: value.id, from, to, route }
  if (junctions) edge.junctions = junctions
  if (value.color !== undefined) {
    if (typeof value.color !== 'string' || !isValidHexColor(value.color)) {
      errors.push(`${where}.color 必须是 #rrggbb 形式的颜色。`)
      return null
    }
    edge.color = value.color
  }
  if (value.directed !== undefined) {
    if (typeof value.directed !== 'boolean') {
      errors.push(`${where}.directed 必须是布尔值。`)
      return null
    }
    edge.directed = value.directed
  }
  if (value.width !== undefined) {
    if (!isFiniteNumber(value.width) || value.width < 1 || value.width > 24) {
      errors.push(`${where}.width 必须是 1–24 的数值。`)
      return null
    }
    edge.width = value.width
  }
  if (value.dash !== undefined) {
    if (
      typeof value.dash !== 'string' ||
      !DASH_STYLES.includes(value.dash as DashStyle)
    ) {
      errors.push(`${where}.dash 必须是 solid、dashed 或 dotted。`)
      return null
    }
    edge.dash = value.dash as DashStyle
  }
  if (value.opacity !== undefined) {
    if (
      !isFiniteNumber(value.opacity) ||
      value.opacity < 0 ||
      value.opacity > 1
    ) {
      errors.push(`${where}.opacity 必须是 0–1 的数值。`)
      return null
    }
    edge.opacity = value.opacity
  }
  if (value.startCap !== undefined) {
    if (
      typeof value.startCap !== 'string' ||
      !LINE_CAPS.includes(value.startCap as LineCap)
    ) {
      errors.push(`${where}.startCap 不是有效的端点装饰。`)
      return null
    }
    edge.startCap = value.startCap as LineCap
  }
  if (value.endCap !== undefined) {
    if (
      typeof value.endCap !== 'string' ||
      !LINE_CAPS.includes(value.endCap as LineCap)
    ) {
      errors.push(`${where}.endCap 不是有效的端点装饰。`)
      return null
    }
    edge.endCap = value.endCap as LineCap
  }
  if (value.arrowStyle !== undefined) {
    if (
      typeof value.arrowStyle !== 'string' ||
      !ARROW_STYLES.includes(value.arrowStyle as ArrowStyle)
    ) {
      errors.push(`${where}.arrowStyle 必须是 triangle、open 或 bar。`)
      return null
    }
    edge.arrowStyle = value.arrowStyle as ArrowStyle
  }
  if (value.arrowSize !== undefined) {
    if (
      !isFiniteNumber(value.arrowSize) ||
      value.arrowSize < 4 ||
      value.arrowSize > 64
    ) {
      errors.push(`${where}.arrowSize 必须是 4–64 的数值。`)
      return null
    }
    edge.arrowSize = value.arrowSize
  }

  const semantics = parseRoleProps(value, where, errors)
  if (!semantics) return null
  if (semantics.role !== undefined) edge.role = semantics.role
  if (semantics.props !== undefined) edge.props = semantics.props
  return edge
}

function parseLine(
  value: unknown,
  index: number,
  seenIds: Set<string>,
  errors: string[],
): MapLine | null {
  const where = `lines[${index}]`
  if (!isRecord(value)) {
    errors.push(`${where} 不是对象。`)
    return null
  }
  if (typeof value.id !== 'string' || value.id.trim() === '') {
    errors.push(`${where}.id 必须是非空字符串。`)
    return null
  }
  if (seenIds.has(value.id)) {
    errors.push(`${where}.id「${value.id}」与前面的线条重复。`)
    return null
  }
  seenIds.add(value.id)

  const from = parsePoint(value.from, `${where}.from`, errors)
  const to = parsePoint(value.to, `${where}.to`, errors)
  if (!from || !to) return null

  const route = parseRoute(value.route, `${where}.route`, errors)
  if (!route) return null

  const line: MapLine = { id: value.id, from, to, route }

  if (value.label !== undefined) {
    if (typeof value.label !== 'string') {
      errors.push(`${where}.label 必须是字符串。`)
      return null
    }
    line.label = value.label
  }
  if (value.textStyle !== undefined) {
    const style = parseTextStyle(value.textStyle, `${where}.textStyle`, errors)
    if (!style) return null
    line.textStyle = style
  }
  if (value.labels !== undefined) {
    if (!Array.isArray(value.labels)) {
      errors.push(`${where}.labels 必须是数组。`)
      return null
    }
    const labels: SegmentLabel[] = []
    for (let index = 0; index < value.labels.length; index += 1) {
      const label = parseSegmentLabel(
        value.labels[index],
        `${where}.labels[${index}]`,
        errors,
      )
      if (!label) return null
      labels.push(label)
    }
    line.labels = labels
  }

  if (value.color !== undefined) {
    if (typeof value.color !== 'string' || !isValidHexColor(value.color)) {
      errors.push(`${where}.color 必须是 #rrggbb 形式的颜色。`)
      return null
    }
    line.color = value.color
  }
  if (value.width !== undefined) {
    if (!isFiniteNumber(value.width) || value.width < 1 || value.width > 24) {
      errors.push(`${where}.width 必须是 1–24 的数值。`)
      return null
    }
    line.width = value.width
  }
  if (value.dash !== undefined) {
    if (
      typeof value.dash !== 'string' ||
      !DASH_STYLES.includes(value.dash as DashStyle)
    ) {
      errors.push(`${where}.dash 必须是 solid、dashed 或 dotted。`)
      return null
    }
    line.dash = value.dash as DashStyle
  }
  if (value.opacity !== undefined) {
    if (
      !isFiniteNumber(value.opacity) ||
      value.opacity < 0 ||
      value.opacity > 1
    ) {
      errors.push(`${where}.opacity 必须是 0–1 的数值。`)
      return null
    }
    line.opacity = value.opacity
  }
  if (value.startCap !== undefined) {
    if (
      typeof value.startCap !== 'string' ||
      !LINE_CAPS.includes(value.startCap as LineCap)
    ) {
      errors.push(`${where}.startCap 不是有效的端点装饰。`)
      return null
    }
    line.startCap = value.startCap as LineCap
  }
  if (value.endCap !== undefined) {
    if (
      typeof value.endCap !== 'string' ||
      !LINE_CAPS.includes(value.endCap as LineCap)
    ) {
      errors.push(`${where}.endCap 不是有效的端点装饰。`)
      return null
    }
    line.endCap = value.endCap as LineCap
  }
  if (value.arrowStyle !== undefined) {
    if (
      typeof value.arrowStyle !== 'string' ||
      !ARROW_STYLES.includes(value.arrowStyle as ArrowStyle)
    ) {
      errors.push(`${where}.arrowStyle 必须是 triangle、open 或 bar。`)
      return null
    }
    line.arrowStyle = value.arrowStyle as ArrowStyle
  }
  if (value.arrowSize !== undefined) {
    if (
      !isFiniteNumber(value.arrowSize) ||
      value.arrowSize < 4 ||
      value.arrowSize > 64
    ) {
      errors.push(`${where}.arrowSize 必须是 4–64 的数值。`)
      return null
    }
    line.arrowSize = value.arrowSize
  }

  const semantics = parseRoleProps(value, where, errors)
  if (!semantics) return null
  if (semantics.role !== undefined) line.role = semantics.role
  if (semantics.props !== undefined) line.props = semantics.props
  return line
}

function parseMeasurement(
  value: unknown,
  index: number,
  seenIds: Set<string>,
  errors: string[],
): MapMeasurement | null {
  const where = `measurements[${index}]`
  if (!isRecord(value)) {
    errors.push(`${where} 不是对象。`)
    return null
  }
  if (typeof value.id !== 'string' || value.id.trim() === '') {
    errors.push(`${where}.id 必须是非空字符串。`)
    return null
  }
  if (seenIds.has(value.id)) {
    errors.push(`${where}.id「${value.id}」与前面的测量重复。`)
    return null
  }
  seenIds.add(value.id)

  if (
    typeof value.type !== 'string' ||
    !MEASUREMENT_TYPES.includes(value.type as MeasurementType)
  ) {
    errors.push(`${where}.type 必须是 length 或 angle。`)
    return null
  }
  const type = value.type as MeasurementType
  if (!Array.isArray(value.points)) {
    errors.push(`${where}.points 必须是数组。`)
    return null
  }
  const expected = type === 'length' ? 2 : 3
  if (value.points.length !== expected) {
    errors.push(`${where} 是${type === 'length' ? '长度' : '角度'}测量，需要正好 ${expected} 个点。`)
    return null
  }
  const points: Point[] = []
  value.points.forEach((item, i) => {
    const point = parsePoint(item, `${where}.points[${i}]`, errors)
    if (point) points.push(point)
  })
  if (points.length !== expected) return null

  const offset = parsePoint(value.labelOffset, `${where}.labelOffset`, errors)
  if (!offset) return null

  const semantics = parseRoleProps(value, where, errors)
  if (!semantics) return null
  const measurement: MapMeasurement = {
    id: value.id,
    type,
    points,
    labelOffset: offset,
  }
  if (semantics.role !== undefined) measurement.role = semantics.role
  if (semantics.props !== undefined) measurement.props = semantics.props
  return measurement
}

/**
 * 只有完整解析并校验通过才返回地图；
 * 调用方必须先拿到成功结果，再替换当前文档，避免导入失败丢数据。
 */
export function parseMapJson(text: string): ParseMapResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    return { ok: false, errors: [`不是有效的 JSON：${detail}`] }
  }

  if (!isRecord(raw)) {
    return { ok: false, errors: ['文件根节点必须是一个 JSON 对象。'] }
  }
  if (raw.schemaVersion !== SCHEMA_VERSION) {
    return {
      ok: false,
      errors: [
        `不支持的 schemaVersion：${String(raw.schemaVersion)}（当前只支持 ${SCHEMA_VERSION}）。`,
      ],
    }
  }
  if (!Array.isArray(raw.nodes)) {
    return { ok: false, errors: ['nodes 必须是数组。'] }
  }
  if (!Array.isArray(raw.edges)) {
    return { ok: false, errors: ['edges 必须是数组。'] }
  }
  if (raw.lines !== undefined && !Array.isArray(raw.lines)) {
    return { ok: false, errors: ['lines 必须是数组。'] }
  }
  if (raw.measurements !== undefined && !Array.isArray(raw.measurements)) {
    return { ok: false, errors: ['measurements 必须是数组。'] }
  }

  // 未知字段不静默丢弃：读到不认识的字段时列进 warnings。
  const warnings: string[] = []
  collectUnknownFields(raw, ROOT_KEYS, '文件根节点', warnings)
  raw.nodes.forEach((value, index) =>
    collectUnknownFields(value, NODE_KEYS, `nodes[${index}]`, warnings),
  )
  raw.edges.forEach((value, index) =>
    collectUnknownFields(value, EDGE_KEYS, `edges[${index}]`, warnings),
  )
  if (Array.isArray(raw.lines)) {
    raw.lines.forEach((value, index) =>
      collectUnknownFields(value, LINE_KEYS, `lines[${index}]`, warnings),
    )
  }
  if (Array.isArray(raw.measurements)) {
    raw.measurements.forEach((value, index) =>
      collectUnknownFields(value, MEASUREMENT_KEYS, `measurements[${index}]`, warnings),
    )
  }

  const errors: string[] = []
  const nodeIds = new Set<string>()
  const edgeIds = new Set<string>()
  const lineIds = new Set<string>()
  const measurementIds = new Set<string>()
  const nodes: MapNode[] = []
  const edges: MapEdge[] = []
  const lines: MapLine[] = []
  const measurements: MapMeasurement[] = []

  raw.nodes.forEach((value, index) => {
    const node = parseNode(value, index, nodeIds, errors)
    if (node) nodes.push(node)
  })
  raw.edges.forEach((value, index) => {
    const edge = parseEdge(value, index, edgeIds, nodeIds, errors)
    if (edge) edges.push(edge)
  })
  if (Array.isArray(raw.lines)) {
    raw.lines.forEach((value, index) => {
      const line = parseLine(value, index, lineIds, errors)
      if (line) lines.push(line)
    })
  }
  if (Array.isArray(raw.measurements)) {
    raw.measurements.forEach((value, index) => {
      const measurement = parseMeasurement(value, index, measurementIds, errors)
      if (measurement) measurements.push(measurement)
    })
  }

  if (errors.length > 0) return { ok: false, errors }

  const timestamp = nowIso()
  const map: BoardMap = {
    schemaVersion: SCHEMA_VERSION,
    title: typeof raw.title === 'string' ? raw.title : '未命名地图',
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : timestamp,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : timestamp,
    nodes,
    edges,
    lines,
    measurements,
  }
  validateJunctionReferences(map, errors)
  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, map, warnings }
}

/** 分支引用跨对象，等 nodes / edges / lines 全部解析完再统一校验。 */
function validateJunctionReferences(map: BoardMap, errors: string[]): void {
  const nodeIds = new Set(map.nodes.map((node) => node.id))
  const edges = new Map(map.edges.map((edge) => [edge.id, edge]))
  const lineIds = new Set(map.lines.map((line) => line.id))
  const usedLines = new Map<string, string>()

  for (const edge of map.edges) {
    for (const junction of edge.junctions ?? []) {
      for (const branch of junction.branches) {
        const where = `连线「${edge.id}」的连接点「${junction.id}」的分支「${branch.lineId}」`
        const previous = usedLines.get(branch.lineId)
        if (previous) {
          errors.push(`${where}重复引用同一条分支线条（已被 ${previous} 引用）。`)
        } else {
          usedLines.set(branch.lineId, where)
        }
        if (!lineIds.has(branch.lineId)) {
          errors.push(`${where}引用了不存在的线条。`)
        }
        if (branch.target.type === 'node') {
          if (!nodeIds.has(branch.target.id)) {
            errors.push(`${where}引用了不存在的节点「${branch.target.id}」。`)
          }
          continue
        }
        const targetEdge = edges.get(branch.target.edgeId ?? '')
        if (!targetEdge) {
          errors.push(
            `${where}引用了不存在的目标连线「${branch.target.edgeId ?? ''}」。`,
          )
          continue
        }
        if (
          !(targetEdge.junctions ?? []).some(
            (item) => item.id === branch.target.id,
          )
        ) {
          errors.push(
            `${where}引用了目标连线「${targetEdge.id}」上不存在的连接点「${branch.target.id}」。`,
          )
        }
      }
    }
  }
}

/** 导出的字段顺序固定，方便 diff；结果可以再次导入。 */
function serializeRoute(route: RouteShape): Record<string, unknown> {
  const item: Record<string, unknown> = {
    type: route.type,
    points: route.points.map((point) => ({ x: point.x, y: point.y })),
  }
  if (route.cornerRadius !== undefined) item.cornerRadius = route.cornerRadius
  return item
}

/** 文字样式：只写存在过的字段，空对象整体省略。 */
function serializeTextStyle(style: TextStyle): Record<string, unknown> {
  const item: Record<string, unknown> = {}
  if (style.fontSize !== undefined) item.fontSize = style.fontSize
  if (style.offset !== undefined) {
    item.offset = { x: style.offset.x, y: style.offset.y }
  }
  return item
}

function serializeNodeTextStyles(
  styles: NodeTextStyles,
): Record<string, unknown> | null {
  const item: Record<string, unknown> = {}
  for (const key of NODE_TEXT_KEYS) {
    const style = styles[key]
    if (!style) continue
    const serialized = serializeTextStyle(style)
    if (Object.keys(serialized).length === 0) continue
    item[key] = serialized
  }
  return Object.keys(item).length > 0 ? item : null
}

/** 来源信息：字段顺序固定，便于 diff。 */
function serializeSource(source: ObjectSource): Record<string, unknown> {
  const item: Record<string, unknown> = {}
  if (source.imageId !== undefined) item.imageId = source.imageId
  if (source.pixelPoints !== undefined) {
    item.pixelPoints = source.pixelPoints.map((point) => ({
      x: point.x,
      y: point.y,
    }))
  }
  if (source.method !== undefined) item.method = source.method
  return item
}

/** 自由语义字段：role / props（四类对象共用）。 */
function applyRoleProps(item: Record<string, unknown>, value: ObjectSemantics): void {
  if (value.role !== undefined) item.role = value.role
  if (value.props !== undefined) item.props = { ...value.props }
}

export function serializeMap(map: BoardMap): string {
  const output = {
    schemaVersion: SCHEMA_VERSION,
    title: map.title,
    createdAt: map.createdAt,
    updatedAt: map.updatedAt,
    nodes: map.nodes.map((node) => {
      const item: Record<string, unknown> = {
        id: node.id,
        label: node.label,
        x: node.x,
        y: node.y,
      }
      if (node.name !== undefined) item.name = node.name
      if (node.region !== undefined) item.region = node.region
      if (node.shape !== undefined) item.shape = node.shape
      if (node.width !== undefined) item.width = node.width
      if (node.height !== undefined) item.height = node.height
      if (node.sides !== undefined) item.sides = node.sides
      if (node.color !== undefined) item.color = node.color
      if (node.opacity !== undefined) item.opacity = node.opacity
      if (node.stroke !== undefined) item.stroke = node.stroke
      if (node.showStroke !== undefined) item.showStroke = node.showStroke
      if (node.rotation !== undefined) item.rotation = node.rotation
      if (node.textStyles !== undefined) {
        const styles = serializeNodeTextStyles(node.textStyles)
        if (styles) item.textStyles = styles
      }
      if (node.primitive !== undefined) item.primitive = node.primitive
      if (node.points !== undefined) {
        item.points = node.points.map((point) => ({ x: point.x, y: point.y }))
      }
      applyRoleProps(item, node)
      if (node.groupId !== undefined) item.groupId = node.groupId
      if (node.status !== undefined) item.status = node.status
      if (node.confidence !== undefined) item.confidence = node.confidence
      if (node.source !== undefined) item.source = serializeSource(node.source)
      return item
    }),
    edges: map.edges.map((edge) => {
      const item: Record<string, unknown> = {
        id: edge.id,
        from: edge.from,
        to: edge.to,
        route: serializeRoute(edge.route),
      }
      if (edge.junctions !== undefined && edge.junctions.length > 0) {
        item.junctions = edge.junctions.map((junction) => ({
          id: junction.id,
          pointIdx: junction.pointIdx,
          branches: junction.branches.map((branch) => ({
            lineId: branch.lineId,
            target:
              branch.target.type === 'junction'
                ? {
                    type: 'junction',
                    id: branch.target.id,
                    edgeId: branch.target.edgeId,
                  }
                : { type: 'node', id: branch.target.id },
            direction: branch.direction,
          })),
        }))
      }
      if (edge.color !== undefined) item.color = edge.color
      if (edge.width !== undefined) item.width = edge.width
      if (edge.dash !== undefined) item.dash = edge.dash
      if (edge.opacity !== undefined) item.opacity = edge.opacity
      if (edge.directed !== undefined) item.directed = edge.directed
      if (edge.startCap !== undefined) item.startCap = edge.startCap
      if (edge.endCap !== undefined) item.endCap = edge.endCap
      if (edge.arrowStyle !== undefined) item.arrowStyle = edge.arrowStyle
      if (edge.arrowSize !== undefined) item.arrowSize = edge.arrowSize
      applyRoleProps(item, edge)
      return item
    }),
    lines: map.lines.map((line) => {
      const item: Record<string, unknown> = {
        id: line.id,
        from: { x: line.from.x, y: line.from.y },
        to: { x: line.to.x, y: line.to.y },
        route: serializeRoute(line.route),
      }
      if (line.label !== undefined) item.label = line.label
      if (line.textStyle !== undefined) {
        const style = serializeTextStyle(line.textStyle)
        if (Object.keys(style).length > 0) item.textStyle = style
      }
      if (line.labels !== undefined) {
        item.labels = line.labels.map((label) => {
          const entry: Record<string, unknown> = { text: label.text }
          if (label.fontSize !== undefined) entry.fontSize = label.fontSize
          if (label.offset !== undefined) {
            entry.offset = { x: label.offset.x, y: label.offset.y }
          }
          return entry
        })
      }
      if (line.color !== undefined) item.color = line.color
      if (line.width !== undefined) item.width = line.width
      if (line.dash !== undefined) item.dash = line.dash
      if (line.opacity !== undefined) item.opacity = line.opacity
      if (line.startCap !== undefined) item.startCap = line.startCap
      if (line.endCap !== undefined) item.endCap = line.endCap
      if (line.arrowStyle !== undefined) item.arrowStyle = line.arrowStyle
      if (line.arrowSize !== undefined) item.arrowSize = line.arrowSize
      applyRoleProps(item, line)
      return item
    }),
    measurements: map.measurements.map((measurement) => {
      const item: Record<string, unknown> = {
        id: measurement.id,
        type: measurement.type,
        points: measurement.points.map((point) => ({ x: point.x, y: point.y })),
        labelOffset: {
          x: measurement.labelOffset.x,
          y: measurement.labelOffset.y,
        },
      }
      applyRoleProps(item, measurement)
      return item
    }),
  }
  return `${JSON.stringify(output, null, 2)}\n`
}

export function safeFilename(title: string): string {
  const cleaned = title
    .trim()
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .slice(0, 60)
  return `${cleaned || 'board-game-map'}.json`
}
