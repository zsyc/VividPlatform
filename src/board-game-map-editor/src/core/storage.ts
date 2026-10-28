import type { BoardMap, Viewport } from '../types/map'
import { MAX_ZOOM, MIN_ZOOM } from './geometry'
import { parseMapJson, serializeMap } from './io'

const MAP_KEY = 'bgme.map.v1'
const VIEWPORT_KEY = 'bgme.viewport.v1'

export interface LoadedMap {
  map: BoardMap | null
  error?: string
}

function getStorage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function loadStoredMap(): LoadedMap {
  const storage = getStorage()
  if (!storage) return { map: null }
  let raw: string | null
  try {
    raw = storage.getItem(MAP_KEY)
  } catch (error) {
    return {
      map: null,
      error: `读取本地自动保存失败：${error instanceof Error ? error.message : String(error)}`,
    }
  }
  if (!raw) return { map: null }

  const parsed = parseMapJson(raw)
  if (!parsed.ok) {
    try {
      storage.removeItem(MAP_KEY)
    } catch {
      // 存储不可用时忽略清理失败；下面依然打开空白地图。
    }
    return {
      map: null,
      error: '本地自动保存的数据已损坏或不兼容，已打开空白地图。',
    }
  }
  return { map: parsed.map }
}

/** 返回 null 表示保存成功，否则返回给用户看的错误。 */
export function saveStoredMap(map: BoardMap): string | null {
  const storage = getStorage()
  if (!storage) return '浏览器不允许使用本地存储，自动保存不可用。'
  try {
    storage.setItem(MAP_KEY, serializeMap(map))
    return null
  } catch (error) {
    return `自动保存失败：${error instanceof Error ? error.message : String(error)}`
  }
}

export function loadStoredViewport(): Viewport | null {
  const storage = getStorage()
  if (!storage) return null
  try {
    const raw = storage.getItem(VIEWPORT_KEY)
    if (!raw) return null
    const value: unknown = JSON.parse(raw)
    if (typeof value !== 'object' || value === null) return null
    const candidate = value as Record<string, unknown>
    if (
      typeof candidate.x !== 'number' ||
      !Number.isFinite(candidate.x) ||
      typeof candidate.y !== 'number' ||
      !Number.isFinite(candidate.y) ||
      typeof candidate.k !== 'number' ||
      !Number.isFinite(candidate.k)
    ) {
      return null
    }
    return {
      x: candidate.x,
      y: candidate.y,
      k: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, candidate.k)),
    }
  } catch {
    return null
  }
}

export function saveStoredViewport(viewport: Viewport): void {
  const storage = getStorage()
  if (!storage) return
  try {
    storage.setItem(VIEWPORT_KEY, JSON.stringify(viewport))
  } catch {
    // 视图保存失败不影响地图数据，静默忽略。
  }
}
