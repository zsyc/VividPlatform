import type { BoardMap, NodeShape, Viewport } from '../types/map'
import { MAX_ZOOM, MIN_ZOOM } from './geometry'
import { parseMapJson, serializeMap } from './io'
import { NODE_SHAPES } from '../types/map'
import type { BackgroundImage } from '../types/ui'

const MAP_KEY = 'bgme.map.v2'
const VIEWPORT_KEY = 'bgme.viewport.v1'
const DEFAULT_SHAPE_KEY = 'bgme.default-shape.v1'
const DEFAULT_NODE_SIZE_KEY = 'bgme.default-node-size.v1'
const BACKGROUND_KEY = 'bgme.background.v2'

/** 新建节点时使用的上次尺寸（地图坐标）。 */
export interface NodeSize {
  width: number
  height: number
}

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

/** 新建节点的默认形状：上次使用过的形状，未记忆时为 null（用 circle）。 */
export function loadStoredDefaultShape(): NodeShape | null {
  const storage = getStorage()
  if (!storage) return null
  try {
    const raw = storage.getItem(DEFAULT_SHAPE_KEY)
    if (!raw) return null
    if (!NODE_SHAPES.includes(raw as NodeShape)) return null
    return raw as NodeShape
  } catch {
    return null
  }
}

export function saveStoredDefaultShape(shape: NodeShape): void {
  const storage = getStorage()
  if (!storage) return
  try {
    storage.setItem(DEFAULT_SHAPE_KEY, shape)
  } catch {
    // 记忆失败不影响编辑，静默忽略。
  }
}

/** 新建节点默认尺寸：记住上一次手动调整过的宽高；无效时返回 null。 */
export function loadStoredDefaultNodeSize(): NodeSize | null {
  const storage = getStorage()
  if (!storage) return null
  try {
    const raw = storage.getItem(DEFAULT_NODE_SIZE_KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as Record<string, unknown>
    if (
      typeof value.width !== 'number' ||
      !Number.isFinite(value.width) ||
      value.width <= 0 ||
      typeof value.height !== 'number' ||
      !Number.isFinite(value.height) ||
      value.height <= 0
    ) {
      return null
    }
    return { width: value.width, height: value.height }
  } catch {
    return null
  }
}

export function saveStoredDefaultNodeSize(size: NodeSize): void {
  const storage = getStorage()
  if (!storage) return
  try {
    storage.setItem(
      DEFAULT_NODE_SIZE_KEY,
      JSON.stringify({ width: size.width, height: size.height }),
    )
  } catch {
    // 记忆失败不影响编辑，静默忽略。
  }
}

/** 底图是编辑器辅助层，单独存一个 key，避免拖垮地图自动保存（localStorage 有体积上限）。 */
export function loadStoredBackground(): BackgroundImage | null {
  const storage = getStorage()
  if (!storage) return null
  try {
    const raw = storage.getItem(BACKGROUND_KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as Record<string, unknown>
    if (
      typeof value.dataUrl !== 'string' ||
      !value.dataUrl.startsWith('data:image/') ||
      typeof value.width !== 'number' ||
      !Number.isFinite(value.width) ||
      typeof value.height !== 'number' ||
      !Number.isFinite(value.height)
    ) {
      return null
    }
    return {
      dataUrl: value.dataUrl,
      x:
        typeof value.x === 'number' && Number.isFinite(value.x)
          ? value.x
          : undefined,
      y:
        typeof value.y === 'number' && Number.isFinite(value.y)
          ? value.y
          : undefined,
      width: value.width,
      height: value.height,
      name: typeof value.name === 'string' ? value.name : 'background',
      opacity:
        typeof value.opacity === 'number' && Number.isFinite(value.opacity)
          ? value.opacity
          : undefined,
      saturation:
        typeof value.saturation === 'number' && Number.isFinite(value.saturation)
          ? value.saturation
          : undefined,
      rotation:
        typeof value.rotation === 'number' && Number.isFinite(value.rotation)
          ? value.rotation
          : undefined,
    }
  } catch {
    return null
  }
}

/** 保存底图；返回 null 表示成功，否则返回给用户看的错误。 */
export function saveStoredBackground(
  background: BackgroundImage | null,
): string | null {
  const storage = getStorage()
  if (!storage) return '浏览器不允许使用本地存储，底图不会被保存。'
  try {
    if (background) storage.setItem(BACKGROUND_KEY, JSON.stringify(background))
    else storage.removeItem(BACKGROUND_KEY)
    return null
  } catch (error) {
    return `底图保存失败（可能超出本地存储上限）：${
      error instanceof Error ? error.message : String(error)
    }`
  }
}
