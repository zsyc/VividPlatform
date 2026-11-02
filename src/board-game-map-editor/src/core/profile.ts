import type { BoardMap, Point } from '../types/map'
import {
  CANDIDATE_CLASSES,
  type BoardProfile,
  type ClassAliases,
  type PhotoRegistration,
  type SourceFingerprint,
} from '../types/candidate'
import type {
  TopologyConnection,
  TopologyEdge,
  TopologyJunction,
  TopologyNode,
  TopologySnapshot,
} from '../types/topology'
import { parseMapJson, serializeMap } from './io'
import { nowIso } from './document'
import { buildTopology } from './topology'

export const PROFILE_VERSION = 2 as const

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isFinitePoint = (value: unknown): value is Point =>
  isRecord(value) &&
  typeof value.x === 'number' &&
  Number.isFinite(value.x) &&
  typeof value.y === 'number' &&
  Number.isFinite(value.y)

function parseRegistration(value: unknown): PhotoRegistration | null {
  if (!isRecord(value)) return null
  if (
    typeof value.sourceName !== 'string' ||
    typeof value.sourceWidth !== 'number' ||
    !Number.isFinite(value.sourceWidth) ||
    typeof value.sourceHeight !== 'number' ||
    !Number.isFinite(value.sourceHeight) ||
    typeof value.worldWidth !== 'number' ||
    !Number.isFinite(value.worldWidth) ||
    typeof value.worldHeight !== 'number' ||
    !Number.isFinite(value.worldHeight) ||
    !Array.isArray(value.corners) ||
    value.corners.length !== 4 ||
    !value.corners.every(isFinitePoint)
  ) {
    return null
  }
  return {
    sourceName: value.sourceName,
    sourceWidth: value.sourceWidth,
    sourceHeight: value.sourceHeight,
    corners: value.corners.map((point) => ({ x: point.x, y: point.y })),
    worldWidth: value.worldWidth,
    worldHeight: value.worldHeight,
    createdAt:
      typeof value.createdAt === 'string' ? value.createdAt : nowIso(),
  }
}

function parseFingerprint(value: unknown): SourceFingerprint | null {
  if (!isRecord(value)) return null
  if (
    typeof value.name !== 'string' ||
    typeof value.width !== 'number' ||
    !Number.isFinite(value.width) ||
    typeof value.height !== 'number' ||
    !Number.isFinite(value.height)
  ) {
    return null
  }
  const fingerprint: SourceFingerprint = {
    name: value.name,
    width: value.width,
    height: value.height,
  }
  if (typeof value.bytes === 'number' && Number.isFinite(value.bytes)) {
    fingerprint.bytes = value.bytes
  }
  if (typeof value.sha256 === 'string' && /^[0-9a-f]{64}$/.test(value.sha256)) {
    fingerprint.sha256 = value.sha256
  }
  return fingerprint
}

function parseAliases(value: unknown): ClassAliases {
  if (!isRecord(value)) return {}
  const aliases: ClassAliases = {}
  for (const cls of CANDIDATE_CLASSES) {
    const alias = value[cls]
    if (typeof alias === 'string' && alias.trim()) {
      aliases[cls] = alias.trim().slice(0, 32)
    }
  }
  return aliases
}

function deriveTopology(map: BoardMap): TopologySnapshot {
  const graph = buildTopology(map)
  return {
    junctions: graph.junctions,
    connections: graph.connections,
    nodes: graph.nodes,
    edges: graph.edges,
  }
}

function isJunction(value: unknown): value is TopologyJunction {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    isFinitePoint(value.point) &&
    isRecord(value.source) &&
    (value.source.target === 'line' || value.source.target === 'edge') &&
    typeof value.source.id === 'string' &&
    typeof value.source.index === 'number' &&
    Array.isArray(value.branchIds) &&
    value.branchIds.every((id) => typeof id === 'string')
  )
}

function isConnection(value: unknown): value is TopologyConnection {
  if (
    !isRecord(value) ||
    typeof value.branchId !== 'string' ||
    typeof value.junctionId !== 'string' ||
    !isRecord(value.target)
  ) {
    return false
  }
  const target = value.target
  if (target.type === 'unbound') return true
  if (target.type === 'node') return typeof target.id === 'string'
  if (target.type === 'line-end') {
    return (
      typeof target.id === 'string' &&
      (target.end === 'from' || target.end === 'to')
    )
  }
  if (target.type === 'line-point') {
    return (
      typeof target.id === 'string' &&
      typeof target.index === 'number' &&
      Number.isInteger(target.index) &&
      target.index >= 0
    )
  }
  if (target.type === 'junction') {
    return typeof target.id === 'string' && typeof target.edgeId === 'string'
  }
  return false
}

function isEdge(value: unknown): value is TopologyEdge {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.from === 'string' &&
    typeof value.to === 'string' &&
    (value.kind === 'line' ||
      value.kind === 'edge' ||
      value.kind === 'branch') &&
    typeof value.directed === 'boolean'
  )
}

function isNode(value: unknown): value is TopologyNode {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    (value.type === 'node' ||
      value.type === 'junction' ||
      value.type === 'line-end' ||
      value.type === 'unbound') &&
    typeof value.x === 'number' &&
    Number.isFinite(value.x) &&
    typeof value.y === 'number' &&
    Number.isFinite(value.y) &&
    (value.label === undefined || typeof value.label === 'string')
  )
}

function parseTopology(value: unknown, map: BoardMap): TopologySnapshot {
  if (
    !isRecord(value) ||
    !Array.isArray(value.junctions) ||
    !Array.isArray(value.connections) ||
    !Array.isArray(value.nodes) ||
    !Array.isArray(value.edges) ||
    !value.junctions.every(isJunction) ||
    !value.connections.every(isConnection) ||
    !value.nodes.every(isNode) ||
    !value.edges.every(isEdge)
  ) {
    return deriveTopology(map)
  }
  return {
    junctions: value.junctions,
    connections: value.connections,
    nodes: value.nodes,
    edges: value.edges,
  }
}

export function createProfile(
  map: BoardMap,
  registration: PhotoRegistration | null,
  sourceFingerprint: SourceFingerprint | null,
  classAliases: ClassAliases,
  name?: string,
): BoardProfile {
  const timestamp = nowIso()
  return {
    profileVersion: PROFILE_VERSION,
    name: name?.trim() || map.title || '未命名地图',
    createdAt: timestamp,
    updatedAt: timestamp,
    registration,
    sourceFingerprint,
    classAliases: { ...classAliases },
    topology: deriveTopology(map),
    map,
  }
}

export type ParseProfileResult =
  | { ok: true; profile: BoardProfile }
  | { ok: false; errors: string[] }

export function parseProfileJson(text: string): ParseProfileResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return {
      ok: false,
      errors: [
        `不是有效的 JSON：${error instanceof Error ? error.message : String(error)}`,
      ],
    }
  }
  if (!isRecord(raw)) return { ok: false, errors: ['Profile 根节点必须是对象'] }
  if (raw.profileVersion !== PROFILE_VERSION) {
    return {
      ok: false,
      errors: [
        `不支持的 profileVersion：${String(raw.profileVersion)}（当前只支持 ${PROFILE_VERSION}）`,
      ],
    }
  }
  if (!isRecord(raw.map)) {
    return { ok: false, errors: ['Profile 缺少 map 对象'] }
  }
  const mapResult = parseMapJson(JSON.stringify(raw.map))
  if (!mapResult.ok) return { ok: false, errors: mapResult.errors }
  return {
    ok: true,
    profile: {
      profileVersion: PROFILE_VERSION,
      name:
        typeof raw.name === 'string' && raw.name.trim()
          ? raw.name
          : mapResult.map.title,
      createdAt:
        typeof raw.createdAt === 'string' ? raw.createdAt : nowIso(),
      updatedAt:
        typeof raw.updatedAt === 'string' ? raw.updatedAt : nowIso(),
      registration: parseRegistration(raw.registration),
      sourceFingerprint: parseFingerprint(raw.sourceFingerprint),
      classAliases: parseAliases(raw.classAliases),
      topology: parseTopology(raw.topology, mapResult.map),
      map: mapResult.map,
    },
  }
}

export function serializeProfile(profile: BoardProfile): string {
  const map = JSON.parse(serializeMap(profile.map)) as BoardMap
  return `${JSON.stringify(
    {
      profileVersion: PROFILE_VERSION,
      name: profile.name,
      createdAt: profile.createdAt,
      updatedAt: profile.updatedAt,
      registration: profile.registration,
      sourceFingerprint: profile.sourceFingerprint,
      classAliases: profile.classAliases,
      topology: profile.topology,
      map,
    },
    null,
    2,
  )}\n`
}

export function profileFilename(name: string): string {
  const clean = name
    .trim()
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .slice(0, 60)
  return `${clean || 'board-game-map'}.profile.json`
}
