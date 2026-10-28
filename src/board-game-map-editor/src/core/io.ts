import {
  LINE_CAPS,
  MEASUREMENT_TYPES,
  NODE_SHAPES,
  ROUTE_TYPES,
  SCHEMA_VERSION,
  type BoardMap,
  type LineCap,
  type MapEdge,
  type MapLine,
  type MapMeasurement,
  type MapNode,
  type MeasurementType,
  type NodeShape,
  type Point,
  type RouteShape,
  type RouteType,
} from '../types/map'
import { nowIso } from './document'
import { isValidHexColor } from './color'

export type ParseMapResult =
  | { ok: true; map: BoardMap }
  | { ok: false; errors: string[] }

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

function parseRoute(value: unknown, where: string, errors: string[]): RouteShape | null {
  if (!isRecord(value)) {
    errors.push(`${where} 不是路线对象。`)
    return null
  }
  if (
    typeof value.type !== 'string' ||
    !ROUTE_TYPES.includes(value.type as RouteType)
  ) {
    errors.push(`${where}.type 必须是 straight、polyline 或 bezier。`)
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
  if (type === 'bezier' && points.length !== 2) {
    errors.push(`${where} 是贝塞尔曲线，必须正好有 2 个控制点。`)
  }
  return { type, points }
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

  const edge: MapEdge = { id: value.id, from, to, route }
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

  const line: MapLine = { id: value.id, from, to }

  if (value.color !== undefined) {
    if (typeof value.color !== 'string' || !isValidHexColor(value.color)) {
      errors.push(`${where}.color 必须是 #rrggbb 形式的颜色。`)
      return null
    }
    line.color = value.color
  }
  if (value.width !== undefined) {
    if (!isFiniteNumber(value.width) || value.width <= 0) {
      errors.push(`${where}.width 必须是大于 0 的数值。`)
      return null
    }
    line.width = value.width
  }
  if (value.cap !== undefined) {
    if (
      typeof value.cap !== 'string' ||
      !LINE_CAPS.includes(value.cap as LineCap)
    ) {
      errors.push(`${where}.cap 必须是 none、arrow、dot、hollow-dot 或 hollow-arrow。`)
      return null
    }
    line.cap = value.cap as LineCap
  }
  if (value.dashed !== undefined) {
    if (typeof value.dashed !== 'boolean') {
      errors.push(`${where}.dashed 必须是布尔值。`)
      return null
    }
    line.dashed = value.dashed
  }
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

  return { id: value.id, type, points, labelOffset: offset }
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
  return { ok: true, map }
}

/** 导出的字段顺序固定，方便 diff；结果可以再次导入。 */
export function serializeMap(map: BoardMap): string {
  const output = {
    schemaVersion: map.schemaVersion,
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
      return item
    }),
    edges: map.edges.map((edge) => {
      const item: Record<string, unknown> = {
        id: edge.id,
        from: edge.from,
        to: edge.to,
        route: {
          type: edge.route.type,
          points: edge.route.points.map((point) => ({ x: point.x, y: point.y })),
        },
      }
      if (edge.color !== undefined) item.color = edge.color
      if (edge.directed !== undefined) item.directed = edge.directed
      return item
    }),
    lines: map.lines.map((line) => {
      const item: Record<string, unknown> = {
        id: line.id,
        from: { x: line.from.x, y: line.from.y },
        to: { x: line.to.x, y: line.to.y },
      }
      if (line.color !== undefined) item.color = line.color
      if (line.width !== undefined) item.width = line.width
      if (line.cap !== undefined) item.cap = line.cap
      if (line.dashed !== undefined) item.dashed = line.dashed
      return item
    }),
    measurements: map.measurements.map((measurement) => ({
      id: measurement.id,
      type: measurement.type,
      points: measurement.points.map((point) => ({ x: point.x, y: point.y })),
      labelOffset: { x: measurement.labelOffset.x, y: measurement.labelOffset.y },
    })),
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
