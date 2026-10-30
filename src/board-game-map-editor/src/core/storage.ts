import type { BoardMap, NodeShape, Viewport } from '../types/map'
import { MAX_ZOOM, MIN_ZOOM } from './geometry'
import { parseMapJson, serializeMap } from './io'
import { NODE_SHAPES } from '../types/map'
import type { BackgroundImage } from '../types/ui'

const MAP_KEY = 'bgme.map.v2'
const VIEWPORT_KEY = 'bgme.viewport.v1'
const DEFAULT_SHAPE_KEY = 'bgme.default-shape.v1'
const DEFAULT_NODE_SIZE_KEY = 'bgme.default-node-size.v2'
/** 底图元数据（几百字节）与图片本体分开存：拖动位置时只重写元数据。 */
const BACKGROUND_META_KEY = 'bgme.background.meta.v1'
const BACKGROUND_IMAGE_KEY = 'bgme.background.image.v1'
/** 旧版本把图片与参数塞在同一个 key 里；读到就顺手迁移，避免用户的底图凭空消失。 */
const LEGACY_BACKGROUND_KEY = 'bgme.background.v2'

/** 图片写不下时的固定文案：同样的话只提示一次，避免每次拖动都弹。 */
const BACKGROUND_IMAGE_TOO_LARGE =
  '底图保存失败：图片超出浏览器本地存储上限。当前会话仍可正常使用，导出 zip 会把底图一起带走。'

/** 已经写进 localStorage 的图片本体（同一个字符串引用就不重复写）。 */
let storedImageDataUrl: string | null = null
/** 已确认写不下的图片：同一张图不再反复重试。 */
let oversizedImageDataUrl: string | null = null
/** 记录缓存对应的 Storage 实例，换实例（如测试）时自动失效。 */
let cachedStorage: Storage | null = null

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
    const storage = window.localStorage
    if (cachedStorage !== storage) {
      // 换了 Storage 实例（测试、隐私模式切换）：缓存的「已存图片」不再可信。
      cachedStorage = storage
      storedImageDataUrl = null
      oversizedImageDataUrl = null
    }
    return storage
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

interface StoredBackgroundMeta {
  width: number
  height: number
  name: string
  x?: number
  y?: number
  opacity?: number
  saturation?: number
  rotation?: number
  pixelated?: boolean
}

function backgroundMetaOf(background: BackgroundImage): StoredBackgroundMeta {
  const meta: StoredBackgroundMeta = {
    width: background.width,
    height: background.height,
    name: background.name,
  }
  if (background.x !== undefined) meta.x = background.x
  if (background.y !== undefined) meta.y = background.y
  if (background.opacity !== undefined) meta.opacity = background.opacity
  if (background.saturation !== undefined) meta.saturation = background.saturation
  if (background.rotation !== undefined) meta.rotation = background.rotation
  if (background.pixelated === true) meta.pixelated = true
  return meta
}

/** 把旧版「一个 key 装全部」的底图拆成图片 + 元数据；失败就丢弃旧数据。 */
function migrateLegacyBackground(storage: Storage): void {
  let raw: string | null = null
  try {
    raw = storage.getItem(LEGACY_BACKGROUND_KEY)
  } catch {
    return
  }
  if (!raw) return
  try {
    const value = JSON.parse(raw) as Record<string, unknown>
    const dataUrl = value.dataUrl
    if (
      typeof dataUrl !== 'string' ||
      !dataUrl.startsWith('data:image/') ||
      typeof value.width !== 'number' ||
      !Number.isFinite(value.width) ||
      typeof value.height !== 'number' ||
      !Number.isFinite(value.height)
    ) {
      storage.removeItem(LEGACY_BACKGROUND_KEY)
      return
    }
    const meta: StoredBackgroundMeta = {
      width: value.width,
      height: value.height,
      name: typeof value.name === 'string' && value.name ? value.name : 'background',
    }
    for (const key of ['x', 'y', 'opacity', 'saturation', 'rotation'] as const) {
      const item = value[key]
      if (typeof item === 'number' && Number.isFinite(item)) meta[key] = item
    }
    storage.setItem(BACKGROUND_IMAGE_KEY, dataUrl)
    storage.setItem(BACKGROUND_META_KEY, JSON.stringify(meta))
    storage.removeItem(LEGACY_BACKGROUND_KEY)
    storedImageDataUrl = dataUrl
  } catch {
    // 旧数据坏了就算了，不影响新流程。
  }
}

/**
 * 底图存在两个 key 里：
 * - 图片本体（可能是几 MB，只在换图时写一次）
 * - 元数据（位置/尺寸/旋转/透明度/饱和度，拖动时只写这一小段）
 * 这样拖底图不会每帧/每次松手都同步重写几 MB，也避免触发配额失败。
 */
export function loadStoredBackground(): BackgroundImage | null {
  const storage = getStorage()
  if (!storage) return null
  try {
    if (
      !storage.getItem(BACKGROUND_META_KEY) ||
      !storage.getItem(BACKGROUND_IMAGE_KEY)
    ) {
      migrateLegacyBackground(storage)
    }
    const metaRaw = storage.getItem(BACKGROUND_META_KEY)
    const dataUrl = storage.getItem(BACKGROUND_IMAGE_KEY)
    if (!metaRaw || !dataUrl || !dataUrl.startsWith('data:image/')) {
      // 只有一半的数据没有意义，清掉避免下次继续误读。
      if (metaRaw || dataUrl) {
        storage.removeItem(BACKGROUND_META_KEY)
        storage.removeItem(BACKGROUND_IMAGE_KEY)
      }
      storedImageDataUrl = null
      return null
    }
    const value = JSON.parse(metaRaw) as Record<string, unknown>
    if (
      typeof value.width !== 'number' ||
      !Number.isFinite(value.width) ||
      typeof value.height !== 'number' ||
      !Number.isFinite(value.height)
    ) {
      return null
    }
    storedImageDataUrl = dataUrl
    return {
      dataUrl,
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
      pixelated: value.pixelated === true ? true : undefined,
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
  if (!background) {
    try {
      storage.removeItem(BACKGROUND_META_KEY)
      storage.removeItem(BACKGROUND_IMAGE_KEY)
    } catch {
      // 清理失败不影响当前会话
    }
    storedImageDataUrl = null
    oversizedImageDataUrl = null
    return null
  }

  if (background.dataUrl !== storedImageDataUrl) {
    // 同一张图已经确认写不下：不再每次拖动都尝试 + 报错。
    if (background.dataUrl === oversizedImageDataUrl) {
      return BACKGROUND_IMAGE_TOO_LARGE
    }
    try {
      storage.setItem(BACKGROUND_IMAGE_KEY, background.dataUrl)
      storedImageDataUrl = background.dataUrl
      oversizedImageDataUrl = null
    } catch (error) {
      oversizedImageDataUrl = background.dataUrl
      // 图片写不进去时，别留下「有元数据没图片」的半残状态。
      try {
        storage.removeItem(BACKGROUND_META_KEY)
      } catch {
        // 忽略
      }
      return `${BACKGROUND_IMAGE_TOO_LARGE}（${error instanceof Error ? error.message : String(error)}）`
    }
  }

  try {
    storage.setItem(
      BACKGROUND_META_KEY,
      JSON.stringify(backgroundMetaOf(background)),
    )
    return null
  } catch (error) {
    return `底图参数保存失败：${error instanceof Error ? error.message : String(error)}`
  }
}
