import type {
  ArrowStyle,
  BoardMap,
  DashStyle,
  LineCap,
  NodeShape,
  RouteShape,
  Viewport,
} from '../types/map'
import {
  ARROW_STYLES,
  DASH_STYLES,
  LINE_CAPS,
  NODE_SHAPES,
  ROUTE_TYPES,
} from '../types/map'
import { MAX_ZOOM, MIN_ZOOM } from './geometry'
import { parseMapJson, serializeMap } from './io'
import type { BackgroundImage } from '../types/ui'

const MAP_KEY = 'bgme.map.v7'
const VIEWPORT_KEY = 'bgme.viewport.v1'
const DEFAULT_SHAPE_KEY = 'bgme.default-shape.v1'
const DEFAULT_NODE_SIZE_KEY = 'bgme.default-node-size.v2'
/** 新建对象（几何 / 线条 / 面）除文字外的完整默认属性。 */
const NEW_DEFAULTS_KEY = 'bgme.new-object-defaults.v1'
/** 底图元数据（几百字节）与图片本体分开存：拖动位置时只重写元数据。 */
const BACKGROUND_META_KEY = 'bgme.background.meta.v1'
const BACKGROUND_IMAGE_KEY = 'bgme.background.image.v1'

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

/** 新建节点默认值：只保存非文字属性。 */
export interface StoredNodeDefaults {
  shape?: NodeShape
  width?: number
  height?: number
  sides?: number
  color?: string
  opacity?: number
  stroke?: string
  strokeWidth?: number
  showStroke?: boolean
}

/** 新建面默认值：只保存非文字属性。 */
export interface StoredAreaDefaults {
  color?: string
  opacity?: number
  stroke?: string
  strokeWidth?: number
  showStroke?: boolean
}

/** 新建线条默认值：只保存非文字属性。 */
export interface StoredLineDefaults {
  route?: RouteShape
  color?: string
  width?: number
  opacity?: number
  dash?: DashStyle
  startCap?: LineCap
  endCap?: LineCap
  arrowStyle?: ArrowStyle
  arrowSize?: number
}

/** 新建连线默认值：路线只保存类型/圆角，控制点由两个节点重新生成。 */
export interface StoredEdgeDefaults {
  routeType?: (typeof ROUTE_TYPES)[number]
  cornerRadius?: number
  color?: string
  width?: number
  opacity?: number
  dash?: DashStyle
  directed?: boolean
  startCap?: LineCap
  endCap?: LineCap
  arrowStyle?: ArrowStyle
  arrowSize?: number
}

export interface StoredNewDefaults {
  node?: StoredNodeDefaults
  area?: StoredAreaDefaults
  line?: StoredLineDefaults
  edge?: StoredEdgeDefaults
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

/** 读一个存档 key；读取本身失败（如隐私模式）时给出用户可读的错误。 */
function readMapRaw(
  storage: Storage,
  key: string,
): { raw: string | null; error?: string } {
  try {
    return { raw: storage.getItem(key) }
  } catch (error) {
    return {
      raw: null,
      error: `读取本地自动保存失败：${error instanceof Error ? error.message : String(error)}`,
    }
  }
}

/**
 * 只读当前存档 key。旧版本从未发布使用，不做回读兼容
 * （旧 key `bgme.map.v3` / `bgme.map.v2` 即使存在也会被忽略，且不会被删除/改写）。
 *
 * 注意：解析失败时**不删除**损坏的存档，保留原始字符串，便于用户手动找回。
 */
export function loadStoredMap(): LoadedMap {
  const storage = getStorage()
  if (!storage) return { map: null }

  const current = readMapRaw(storage, MAP_KEY)
  if (current.error) return { map: null, error: current.error }
  if (!current.raw) return { map: null }

  const parsed = parseMapJson(current.raw)
  if (!parsed.ok) {
    // 保留原始存档：既删除、也不覆盖，打开空白地图并让上层提示一次。
    return {
      map: null,
      error:
        '本地自动保存的数据已损坏或不兼容，已打开空白地图；原始存档已保留，未被删除。',
    }
  }
  return { map: parsed.map }
}

/** 启动提示：一次加载最多产生一条。 */
export interface StartupNotice {
  tone: 'warning' | 'info'
  text: string
}

/**
 * 把加载结果转成「最多一条」的启动提示：
 * 有错误就只提示错误（优先于「已恢复」），读到了地图就提示恢复成功，其余情况静默。
 */
export function startupNotices(result: LoadedMap): StartupNotice[] {
  if (result.error) return [{ tone: 'warning', text: result.error }]
  if (result.map) return [{ tone: 'info', text: '已恢复上次自动保存的地图' }]
  return []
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

const HEX_COLOR = /^#[0-9a-f]{6}$/i

function finiteInRange(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  if (value < min || value > max) return undefined
  return value
}

function hexColor(value: unknown): string | undefined {
  return typeof value === 'string' && HEX_COLOR.test(value)
    ? value.toLowerCase()
    : undefined
}

function sanitizeRoute(value: unknown): RouteShape | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const raw = value as Record<string, unknown>
  if (
    typeof raw.type !== 'string' ||
    !ROUTE_TYPES.includes(raw.type as (typeof ROUTE_TYPES)[number])
  ) {
    return undefined
  }
  const type = raw.type as (typeof ROUTE_TYPES)[number]
  const points: { x: number; y: number }[] = []
  if (raw.points !== undefined) {
    if (!Array.isArray(raw.points)) return undefined
    for (const item of raw.points) {
      if (typeof item !== 'object' || item === null) return undefined
      const point = item as Record<string, unknown>
      const x = finiteInRange(point.x, -1e9, 1e9)
      const y = finiteInRange(point.y, -1e9, 1e9)
      if (x === undefined || y === undefined) return undefined
      points.push({ x, y })
    }
  }
  if (type === 'bezier' && (points.length < 2 || (points.length - 2) % 3 !== 0)) return undefined
  if (type === 'polyline' && points.length === 0) {
    // 允许；2 点线的默认折线可能没有控制点。
  }
  const cornerRadius = finiteInRange(raw.cornerRadius, 0, 1e6)
  return {
    type,
    points,
    ...(cornerRadius !== undefined ? { cornerRadius } : {}),
  }
}

function sanitizeNodeDefaults(value: unknown): StoredNodeDefaults | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const raw = value as Record<string, unknown>
  const result: StoredNodeDefaults = {}
  if (
    typeof raw.shape === 'string' &&
    NODE_SHAPES.includes(raw.shape as NodeShape)
  ) {
    result.shape = raw.shape as NodeShape
  }
  const width = finiteInRange(raw.width, 1, 1e6)
  const height = finiteInRange(raw.height, 1, 1e6)
  if (width !== undefined) result.width = width
  if (height !== undefined) result.height = height
  const sides = finiteInRange(raw.sides, 3, 12)
  if (sides !== undefined) result.sides = Math.round(sides)
  const color = hexColor(raw.color)
  if (color) result.color = color
  const opacity = finiteInRange(raw.opacity, 0, 1)
  if (opacity !== undefined) result.opacity = opacity
  const stroke = hexColor(raw.stroke)
  if (stroke) result.stroke = stroke
  const strokeWidth = finiteInRange(raw.strokeWidth, 0, 24)
  if (strokeWidth !== undefined) result.strokeWidth = strokeWidth
  if (typeof raw.showStroke === 'boolean') result.showStroke = raw.showStroke
  return Object.keys(result).length > 0 ? result : undefined
}

function sanitizeAreaDefaults(value: unknown): StoredAreaDefaults | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const raw = value as Record<string, unknown>
  const result: StoredAreaDefaults = {}
  const color = hexColor(raw.color)
  if (color) result.color = color
  const opacity = finiteInRange(raw.opacity, 0, 1)
  if (opacity !== undefined) result.opacity = opacity
  const stroke = hexColor(raw.stroke)
  if (stroke) result.stroke = stroke
  const strokeWidth = finiteInRange(raw.strokeWidth, 0, 24)
  if (strokeWidth !== undefined) result.strokeWidth = strokeWidth
  if (typeof raw.showStroke === 'boolean') result.showStroke = raw.showStroke
  return Object.keys(result).length > 0 ? result : undefined
}

function sanitizeEdgeDefaults(value: unknown): StoredEdgeDefaults | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const raw = value as Record<string, unknown>
  const result: StoredEdgeDefaults = {}
  if (
    typeof raw.routeType === 'string' &&
    ROUTE_TYPES.includes(raw.routeType as (typeof ROUTE_TYPES)[number])
  ) {
    result.routeType = raw.routeType as (typeof ROUTE_TYPES)[number]
  }
  const cornerRadius = finiteInRange(raw.cornerRadius, 0, 1e6)
  if (cornerRadius !== undefined) result.cornerRadius = cornerRadius
  const color = hexColor(raw.color)
  if (color) result.color = color
  const width = finiteInRange(raw.width, 1, 24)
  if (width !== undefined) result.width = width
  const opacity = finiteInRange(raw.opacity, 0, 1)
  if (opacity !== undefined) result.opacity = opacity
  if (
    typeof raw.dash === 'string' &&
    DASH_STYLES.includes(raw.dash as DashStyle)
  ) {
    result.dash = raw.dash as DashStyle
  }
  if (typeof raw.directed === 'boolean') result.directed = raw.directed
  if (
    typeof raw.startCap === 'string' &&
    LINE_CAPS.includes(raw.startCap as LineCap)
  ) {
    result.startCap = raw.startCap as LineCap
  }
  if (
    typeof raw.endCap === 'string' &&
    LINE_CAPS.includes(raw.endCap as LineCap)
  ) {
    result.endCap = raw.endCap as LineCap
  }
  if (
    typeof raw.arrowStyle === 'string' &&
    ARROW_STYLES.includes(raw.arrowStyle as ArrowStyle)
  ) {
    result.arrowStyle = raw.arrowStyle as ArrowStyle
  }
  const arrowSize = finiteInRange(raw.arrowSize, 4, 64)
  if (arrowSize !== undefined) result.arrowSize = arrowSize
  return Object.keys(result).length > 0 ? result : undefined
}

function sanitizeLineDefaults(value: unknown): StoredLineDefaults | undefined {  if (typeof value !== 'object' || value === null) return undefined
  const raw = value as Record<string, unknown>
  const result: StoredLineDefaults = {}
  const route = sanitizeRoute(raw.route)
  if (route) result.route = route
  const color = hexColor(raw.color)
  if (color) result.color = color
  const width = finiteInRange(raw.width, 1, 24)
  if (width !== undefined) result.width = width
  const opacity = finiteInRange(raw.opacity, 0, 1)
  if (opacity !== undefined) result.opacity = opacity
  if (
    typeof raw.dash === 'string' &&
    DASH_STYLES.includes(raw.dash as DashStyle)
  ) {
    result.dash = raw.dash as DashStyle
  }
  if (
    typeof raw.startCap === 'string' &&
    LINE_CAPS.includes(raw.startCap as LineCap)
  ) {
    result.startCap = raw.startCap as LineCap
  }
  if (
    typeof raw.endCap === 'string' &&
    LINE_CAPS.includes(raw.endCap as LineCap)
  ) {
    result.endCap = raw.endCap as LineCap
  }
  if (
    typeof raw.arrowStyle === 'string' &&
    ARROW_STYLES.includes(raw.arrowStyle as ArrowStyle)
  ) {
    result.arrowStyle = raw.arrowStyle as ArrowStyle
  }
  const arrowSize = finiteInRange(raw.arrowSize, 4, 64)
  if (arrowSize !== undefined) result.arrowSize = arrowSize
  return Object.keys(result).length > 0 ? result : undefined
}

export function loadStoredNewDefaults(): StoredNewDefaults | null {
  const storage = getStorage()
  if (!storage) return null
  try {
    const raw = storage.getItem(NEW_DEFAULTS_KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as Record<string, unknown>
    if (typeof value !== 'object' || value === null) return null
    const result: StoredNewDefaults = {}
    const node = sanitizeNodeDefaults(value.node)
    if (node) result.node = node
    const area = sanitizeAreaDefaults(value.area)
    if (area) result.area = area
    const line = sanitizeLineDefaults(value.line)
    if (line) result.line = line
    const edge = sanitizeEdgeDefaults(value.edge)
    if (edge) result.edge = edge
    return Object.keys(result).length > 0 ? result : null
  } catch {
    return null
  }
}

export function saveStoredNewDefaults(defaults: StoredNewDefaults): void {
  const storage = getStorage()
  if (!storage) return
  try {
    storage.setItem(NEW_DEFAULTS_KEY, JSON.stringify(defaults))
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
