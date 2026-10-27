import {
  ROUTE_TYPES,
  SCHEMA_VERSION,
  type BoardMap,
  type MapEdge,
  type MapNode,
  type Point,
  type RouteShape,
  type RouteType,
} from '../types/map'
import { nowIso } from './document'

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

  return { id: value.id, from, to, route }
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

  const errors: string[] = []
  const nodeIds = new Set<string>()
  const edgeIds = new Set<string>()
  const nodes: MapNode[] = []
  const edges: MapEdge[] = []

  raw.nodes.forEach((value, index) => {
    const node = parseNode(value, index, nodeIds, errors)
    if (node) nodes.push(node)
  })
  raw.edges.forEach((value, index) => {
    const edge = parseEdge(value, index, edgeIds, nodeIds, errors)
    if (edge) edges.push(edge)
  })

  if (errors.length > 0) return { ok: false, errors }

  const timestamp = nowIso()
  const map: BoardMap = {
    schemaVersion: SCHEMA_VERSION,
    title: typeof raw.title === 'string' ? raw.title : '未命名地图',
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : timestamp,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : timestamp,
    nodes,
    edges,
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
      return item
    }),
    edges: map.edges.map((edge) => ({
      id: edge.id,
      from: edge.from,
      to: edge.to,
      route: {
        type: edge.route.type,
        points: edge.route.points.map((point) => ({ x: point.x, y: point.y })),
      },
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
