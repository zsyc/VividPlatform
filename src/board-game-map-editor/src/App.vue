<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue'
import MapCanvas from './components/MapCanvas.vue'
import InspectorPanel from './components/InspectorPanel.vue'
import ValidationPanel from './components/ValidationPanel.vue'
import MeasurePanel from './components/MeasurePanel.vue'
import CandidatePanel from './components/CandidatePanel.vue'
import BackgroundPanel from './components/BackgroundPanel.vue'
import PhotoRegisterDialog from './components/PhotoRegisterDialog.vue'
import ToastStack from './components/ToastStack.vue'
import ConfirmDialog from './components/ConfirmDialog.vue'
import type {
  BoardMap,
  EditorMode,
  LineCap,
  MapBranchTarget,
  MapEdge,
  MapEdgeBranch,
  MapEdgeJunction,
  MapLine,
  MapMeasurement,
  MapNode,
  MeasurementType,
  NodeShape,
  NodeTextKey,
  Point,
  RouteType,
  Selection,
  Viewport,
} from './types/map'
import {
  SCHEMA_VERSION,
  emptySelection,
  isSelectionEmpty,
} from './types/map'
import type {
  BackgroundImage,
  DialogOptions,
  ToastMessage,
  ToastTone,
} from './types/ui'
import {
  CANDIDATE_SHAPES,
  type CandidateFilters,
  type CandidateShape,
  type ClassAliases,
  type ExtractedCandidate,
  type PhotoRegistration,
  type SourceFingerprint,
} from './types/candidate'
import { detectCandidates } from './core/candidates'
import { loadOpenCv } from './core/opencv'
import {
  createProfile,
  parseProfileJson,
  profileFilename,
  serializeProfile,
} from './core/profile'
import {
  cloneMap,
  createEmptyMap,
  edgeIdsForNode,
  findEdge,
  findLine,
  findMeasurement,
  findNode,
  findUndirectedEdge,
  hasConnection,
  makeId,
  mapContentKey,
  nextNodeLabel,
  nodeLabel,
  nowIso,
  orientEdge,
  roundCoord,
  withoutSelection,
} from './core/document'
import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  MIN_NODE_SIZE,
  clamp,
  convertRoute,
  defaultRoute,
  distance,
  interiorAngleDeg,
  isSimplePolygon,
  polygonArea,
  polygonRepresentativePoint,
  rotatePoint,
} from './core/geometry'
import {
  adapterFor,
  edgeRotationCenter,
  geometryRefForNode,
  type GeometryRef,
} from './core/geometry-adapters'
import {
  indexSelectionSource,
  restoreSelectionGeometry,
  rotateSelection,
  scaleSelection,
  selectionBounds,
  transformableEdgeIds,
  transformableGeometryRefs,
  type SelectionSourceIndex,
} from './core/selection-transform'
import {
  filterSelection,
  mergeMixed,
  restrictToKind,
  selectSingle,
  toggleNode as toggleNodeSelection,
} from './core/selection'
import { validateMap, type ValidationResult } from './core/validation'
import { parseMapJson, ROLE_PATTERN, safeFilename, serializeMap } from './core/io'
import {
  exportZip,
  readArchive,
  type ArchiveBackgroundEntry,
} from './core/archive'
import { resolveImageType } from './core/image'
import { TEXT_SIZE_DEFAULTS, clampTextSize } from './core/text'
import {
  loadStoredBackground,
  loadStoredDefaultNodeSize,
  loadStoredDefaultShape,
  loadStoredMap,
  loadStoredViewport,
  saveStoredBackground,
  saveStoredDefaultNodeSize,
  saveStoredDefaultShape,
  saveStoredMap,
  startupNotices,
  saveStoredViewport,
} from './core/storage'

interface CanvasExpose {
  fitView(): void
  zoomBy(factor: number): void
}

const ROUTE_NAMES: Record<RouteType, string> = {
  straight: '直线',
  polyline: '折线',
  bezier: '贝塞尔曲线',
  orthogonal: '正交',
}

const SHAPE_NAMES: Record<NodeShape, string> = {
  circle: '圆形',
  rect: '矩形',
  ellipse: '椭圆',
  triangle: '三角',
  polygon: '多边形',
}

const doc = ref<BoardMap>(createEmptyMap())
const mode = ref<EditorMode>('select')
const selection = ref<Selection>(emptySelection())
const connectStartId = ref<string | null>(null)
/** 连接模式的方向选择：默认无向；只在本次会话内记住。 */
const connectDirected = ref(false)
const viewport = ref<Viewport>({ x: 0, y: 0, k: 1 })
const sidebarTab = ref<
  'inspector' | 'background' | 'validation' | 'measure' | 'extract'
>('inspector')
/** 新建节点默认形状：记忆上一次使用过的形状。 */
const defaultShape = ref<NodeShape>(loadStoredDefaultShape() ?? 'circle')
/** 新建节点默认尺寸：记忆上一次手动调整过的宽高。 */
const defaultNodeSize = ref(
  loadStoredDefaultNodeSize() ?? {
    width: DEFAULT_NODE_WIDTH,
    height: DEFAULT_NODE_HEIGHT,
  },
)
/** 编辑模式开/关：关时空白点击不新建节点。 */
const createOnEmpty = ref(true)
/** 测量类型（先选择再测量）。 */
const measureType = ref<MeasurementType>('length')
/** 测量待确认点（世界坐标），攒够 2（长度）/ 3（角度）个点即记录为测量并清空。 */
const measurePending = ref<Point[]>([])
/** 线条模式的多段绘制：每次点击追加一个点，双击结束。 */
const lineDraftPoints = ref<Point[]>([])
/** 吸附总开关（顶栏按钮）；按住 Ctrl/Cmd 时临时关闭。 */
const snapEnabled = ref(true)
/** 是否正按住 Ctrl/Cmd（只用来临时抑制吸附，不影响多选）。 */
const ctrlHeld = ref(false)
/** 实际生效的吸附状态：按钮开着且没按修饰键。 */
const snapOn = computed(() => snapEnabled.value && !ctrlHeld.value)
/** 底图（编辑器辅助层）。 */
const backgroundImage = ref<BackgroundImage | null>(null)
/** 底图是否被选中（显示缩放/旋转手柄）。 */
/** 底图是否进入「可移动 / 可缩放」编辑态（独立开关，与选择无关）。 */
const backgroundEditable = ref(false)
/** 导入下拉菜单开合。 */
const importMenuOpen = ref(false)
/** 照片配准对话框。 */
const photoDialogOpen = ref(false)
const pendingPhoto = ref<{
  dataUrl: string
  name: string
  width: number
  height: number
} | null>(null)
const photoRegistration = ref<PhotoRegistration | null>(null)
/** 非破坏性 OpenCV 候选层。 */
const candidates = ref<ExtractedCandidate[]>([])
const candidateVisible = ref(true)
const colorSegmentationEnabled = ref(false)
const extractShapes = ref<CandidateShape[]>([...CANDIDATE_SHAPES])
const extractElements = ref(true)
const extractPaths = ref(false)
const candidateFilters = ref<CandidateFilters>({
  kinds: ['element', 'path'],
  shapes: [...CANDIDATE_SHAPES],
  minConfidence: 0,
  minArea: 0,
  maxArea: 0,
  minAspect: 0,
  maxAspect: 0,
})
const selectedCandidateIds = ref<string[]>([])
const selectedRoutePoint = ref<{
  target: 'edge' | 'line'
  id: string
  index: number
} | null>(null)
/**
 * 当前正在绘制的分支来源。
 * - target: 'edge' → schema v5 结构化分支，关系写入 MapEdge.junctions；
 * - target: 'line' → 旧式 MapLine 分支，关系仍写在 props。
 */
const branchDraftSource = ref<{
  target: 'edge' | 'line'
  id: string
  index: number
} | null>(null)
const candidateExtracting = ref(false)
const candidateError = ref('')
/** 当前照片原图（会话内保留；Profile 只保存配准元数据）。 */
const photoSourceDataUrl = ref('')
const photoFingerprint = ref<SourceFingerprint | null>(null)
const classAliases = ref<ClassAliases>({})
const profileFileInputRef = ref<HTMLInputElement | null>(null)
const hasBackground = computed(() => Boolean(backgroundImage.value))
const filteredCandidates = computed(() => {
  const filters = candidateFilters.value
  return candidates.value.filter((candidate) => {
    const kind = candidate.visualClass === 'path' ? 'path' : 'element'
    if (!filters.kinds.includes(kind)) return false
    if (candidate.confidence < filters.minConfidence) return false
    if (kind === 'path') return true
    if (!filters.shapes.includes(candidate.shape)) return false
    if (filters.minArea > 0 && candidate.area < filters.minArea) return false
    if (filters.maxArea > 0 && candidate.area > filters.maxArea) return false
    if (filters.minAspect > 0 && candidate.aspect < filters.minAspect) return false
    if (filters.maxAspect > 0 && candidate.aspect > filters.maxAspect) return false
    return true
  })
})
const photoCanonicalSize = computed(() => {
  const registration = photoRegistration.value
  if (!registration) return null
  return {
    width: registration.worldWidth,
    height: registration.worldHeight,
  }
})
const profileHint = computed(() => {
  const registration = photoRegistration.value
  if (!registration) {
    return '尚未记录配准；从照片校正底图后会自动记录，并可随 Profile 导出。'
  }
  const hash = photoFingerprint.value?.sha256?.slice(0, 12)
  return (
    `世界坐标 ${registration.worldWidth} × ${registration.worldHeight}` +
    (hash ? ` · 来源指纹 ${hash}…` : '')
  )
})
const photoInitialPhoto = computed(() => {
  if (pendingPhoto.value) return pendingPhoto.value
  const registration = photoRegistration.value
  if (!registration || !photoSourceDataUrl.value) return null
  return {
    dataUrl: photoSourceDataUrl.value,
    name: registration.sourceName,
    width: registration.sourceWidth,
    height: registration.sourceHeight,
  }
})
const photoInitialCorners = computed(() =>
  pendingPhoto.value ? null : (photoRegistration.value?.corners ?? null),
)

const undoStack = ref<BoardMap[]>([])
const redoStack = ref<BoardMap[]>([])
const canUndo = computed(() => undoStack.value.length > 0)
const canRedo = computed(() => redoStack.value.length > 0)

const canvasRef = ref<CanvasExpose | null>(null)
const mapFileInputRef = ref<HTMLInputElement | null>(null)
const backgroundFileInputRef = ref<HTMLInputElement | null>(null)

/** 校验是 O(文档大小) 的，拖动时不能每帧跑：合并到改动停下后再算。 */
const validation = shallowRef<ValidationResult>(validateMap(doc.value))
const errorCount = computed(() => validation.value.errors.length)
const warningCount = computed(() => validation.value.warnings.length)
let validationTimer: number | undefined

function refreshValidation(): void {
  if (validationTimer !== undefined) {
    window.clearTimeout(validationTimer)
    validationTimer = undefined
  }
  validation.value = validateMap(doc.value)
}

function scheduleValidation(): void {
  if (validationTimer !== undefined) window.clearTimeout(validationTimer)
  validationTimer = window.setTimeout(() => {
    validationTimer = undefined
    validation.value = validateMap(doc.value)
  }, 200)
}

const saveState = ref<'saved' | 'saving' | 'error'>('saved')
const lastSavedAt = ref<Date | null>(null)
const lastSaveError = ref<string | null>(null)

const toasts = ref<ToastMessage[]>([])
const dialog = ref<DialogOptions | null>(null)
let toastSequence = 0
const toastTimers = new Map<number, number>()

let mapSaveTimer: number | undefined
let viewportSaveTimer: number | undefined
let dragBefore: BoardMap | null = null
let storageErrorShown = false
let docDirty = false
let groupDragBase: {
  nodes: Map<
    string,
    { node: MapNode; x: number; y: number; points: Point[] | null }
  >
  lines: Map<
    string,
    { line: MapLine; from: Point; to: Point; points: Point[] }
  >
  edges: Map<string, { edge: MapEdge; points: Point[] }>
  nodeIds: Set<string>
  lineIds: Set<string>
  edgeIds: Set<string>
} | null = null
/** 本次缩放结束时要记住的新节点尺寸（避免 pointermove 每帧写 localStorage）。 */
let pendingNodeSize: { width: number; height: number } | null = null
let groupResizeSource: BoardMap | null = null
let groupResizeIndex: SelectionSourceIndex | null = null
let groupResizeRefs: GeometryRef[] = []
let groupRotateSource: BoardMap | null = null
let groupRotateIndex: SelectionSourceIndex | null = null
let groupRotateRefs: GeometryRef[] = []
let groupRotateCenter: Point | null = null

const storedResult = loadStoredMap()
const restoredViewport = loadStoredViewport()
const storedBackground = loadStoredBackground()
if (storedResult.map) {
  doc.value = storedResult.map
  const updated = new Date(storedResult.map.updatedAt)
  if (!Number.isNaN(updated.getTime())) lastSavedAt.value = updated
}
if (restoredViewport) viewport.value = restoredViewport
if (storedBackground) backgroundImage.value = storedBackground

const zoomPercent = computed(() => `${Math.round(viewport.value.k * 100)}%`)

const connectSourceLabel = computed(() => {
  const node = findNode(doc.value, connectStartId.value)
  return node ? nodeLabel(node) : ''
})

const modeHint = computed(() => {
  if (mode.value === 'connect') {
    const kind = connectDirected.value ? '有向' : '无向'
    return connectStartId.value
      ? `连接模式（${kind}）：起点「${connectSourceLabel.value}」已选，点击第二个节点`
      : `连接模式（${kind}）：依次点击两个节点建立${kind}连接 · Esc 取消`
  }
  if (mode.value === 'measure') {
    return `测量模式：点击画布放置测量点 · 吸附会自动贴合顶点/中心/端点/轮廓/连线 · 按住 Ctrl 自由取点`
  }
  if (mode.value === 'area') {
    const count = lineDraftPoints.value.length
    if (count > 0) {
      return `面模式：已放 ${count} 个顶点 · 继续点击添加 · 点击首点附近 / 双击 / 右键闭合 · Backspace 撤销上一点 · Esc 取消`
    }
    return '面模式：依次点击顶点，自动闭合为面节点（可点在几何上，自动吸附）'
  }
  if (mode.value === 'line') {
    const count = lineDraftPoints.value.length
    if (branchDraftSource.value) {
      return `分支绘制：已放 ${count} 个点 · 末端必须落在节点 / 连接点 · 继续点击添加 · Backspace 撤销上一点 · Esc 取消`
    }
    if (count > 0) {
      return `线条模式：已放 ${count} 个点 · 继续点击添加 · 双击闭合 · 右键结束（保留全部点）· Esc 放弃最后一点并固定 · 按住 Ctrl 关吸附`
    }
    return '线条模式：依次点击放点（可点在几何上，自动吸附）· 双击或右键结束 · Esc 取消'
  }
  return createOnEmpty.value
    ? '编辑模式（开）：点空白新建节点 · 点节点选中/拖动 · 右键框选 · Ctrl+点击多选'
    : '编辑模式（关）：点空白不新建 · 点节点选中/拖动 · 右键框选 · Ctrl+点击多选'
})

const saveLabel = computed(() => {
  if (saveState.value === 'error') return '保存失败'
  if (saveState.value === 'saving') return '保存中…'
  if (lastSavedAt.value) {
    return `已保存 ${lastSavedAt.value.toLocaleTimeString('zh-CN', {
      hour12: false,
    })}`
  }
  return '等待编辑'
})

/** 启动提示：一次加载只弹一条（错误优先于「已恢复」）。 */
function showStartupNotice(): void {
  if (startupNoticeShown) return
  startupNoticeShown = true
  const [notice] = startupNotices(storedResult)
  if (notice) addToast(notice.text, notice.tone)
}

/** 上一次 toast 的指纹：用于把「同一句话被重复上报」合并成一条。 */
let lastToast: { text: string; tone: ToastTone; at: number } | null = null
/** 启动提示只发一次（重复挂载 / 热更新重跑 setup 时不再叠加）。 */
let startupNoticeShown = false

function addToast(text: string, tone: ToastTone = 'info'): void {
  const now = Date.now()
  if (
    lastToast &&
    lastToast.text === text &&
    lastToast.tone === tone &&
    now - lastToast.at < 1200
  ) {
    return
  }
  lastToast = { text, tone, at: now }
  const id = (toastSequence += 1)
  toasts.value.push({ id, text, tone })
  const timer = window.setTimeout(
    () => dismissToast(id),
    tone === 'error' ? 6500 : 4000,
  )
  toastTimers.set(id, timer)
  while (toasts.value.length > 4) {
    const oldest = toasts.value.shift()
    if (!oldest) break
    const oldestTimer = toastTimers.get(oldest.id)
    if (oldestTimer !== undefined) window.clearTimeout(oldestTimer)
    toastTimers.delete(oldest.id)
  }
}

function dismissToast(id: number): void {
  const timer = toastTimers.get(id)
  if (timer !== undefined) window.clearTimeout(timer)
  toastTimers.delete(id)
  toasts.value = toasts.value.filter((toast) => toast.id !== id)
}

function openDialog(options: DialogOptions): void {
  commitPendingFieldEdit()
  dialog.value = options
}

function closeDialog(): void {
  dialog.value = null
}

function confirmDialog(): void {
  const current = dialog.value
  dialog.value = null
  current?.onConfirm?.()
}

function touch(): void {
  doc.value.updatedAt = nowIso()
}

function normalizeSelection(): void {
  selection.value = filterSelection(selection.value, (kind, id) => {
    switch (kind) {
      case 'node':
        return Boolean(findNode(doc.value, id))
      case 'edge':
        return Boolean(findEdge(doc.value, id))
      case 'line':
        return Boolean(findLine(doc.value, id))
      case 'measurement':
        return Boolean(findMeasurement(doc.value, id))
    }
  })
  if (connectStartId.value && !findNode(doc.value, connectStartId.value)) {
    connectStartId.value = null
  }
}

/**
 * 历史记录只在这里去重并对齐时间戳。
 * 注意：不要在 record() 里再比较一次——调用方已经确认过内容变化，
 * 重复比较会让一次提交对整张地图做 4 次 JSON 序列化。
 */
function record(before: BoardMap): void {
  undoStack.value.push(before)
  if (undoStack.value.length > 100) undoStack.value.shift()
  redoStack.value = []
}

function commitGroup(before: BoardMap | null): void {
  if (!before) return
  if (mapContentKey(before) === mapContentKey(doc.value)) return
  touch()
  record(before)
  normalizeSelection()
}

/** 所有会改动文档的命令的唯一入口：先收尾未提交的字段编辑，再算一次差异。 */
function transact(mutator: () => void): void {
  commitPendingFieldEdit()
  const before = cloneMap(doc.value)
  mutator()
  commitGroup(before)
}

/** 字段编辑（输入框 / 滑块 / 取色）的进行中事务。 */
let fieldBefore: BoardMap | null = null

function beginFieldEdit(): void {
  // 上一个字段若因为失焦丢事件没有结束，必须先收尾，否则会把两次编辑并成一步。
  commitPendingFieldEdit()
  fieldBefore = cloneMap(doc.value)
}

function endFieldEdit(): void {
  commitPendingFieldEdit()
}

/** 收尾进行中的字段编辑；在选择/模式/导入/新建等改变上下文前必须调用。 */
function commitPendingFieldEdit(): void {
  const before = fieldBefore
  fieldBefore = null
  commitGroup(before)
}

/**
 * 开始一次拖拽事务：先结束未提交的字段编辑，再快照当前文档。
 * 必须在确认目标对象存在之后调用，避免留下不会被消费的过期快照。
 */
function beginDrag(): void {
  commitPendingFieldEdit()
  dragBefore = cloneMap(doc.value)
}

function undo(): void {
  if (dragBefore) return
  commitPendingFieldEdit()
  const previous = undoStack.value.pop()
  if (!previous) {
    addToast('没有可撤销的操作', 'info')
    return
  }
  redoStack.value.push(cloneMap(doc.value))
  doc.value = previous
  selectedRoutePoint.value = null
  normalizeSelection()
}

function redo(): void {
  if (dragBefore) return
  commitPendingFieldEdit()
  const next = redoStack.value.pop()
  if (!next) {
    addToast('没有可重做的操作', 'info')
    return
  }
  undoStack.value.push(cloneMap(doc.value))
  doc.value = next
  selectedRoutePoint.value = null
  normalizeSelection()
}

function scheduleSave(): void {
  docDirty = true
  saveState.value = 'saving'
  if (mapSaveTimer !== undefined) window.clearTimeout(mapSaveTimer)
  mapSaveTimer = window.setTimeout(() => {
    mapSaveTimer = undefined
    const error = saveStoredMap(doc.value)
    if (error) {
      saveState.value = 'error'
      if (!storageErrorShown || lastSaveError.value !== error) {
        addToast(error, 'error')
        storageErrorShown = true
      }
      lastSaveError.value = error
      return
    }
    docDirty = false
    saveState.value = 'saved'
    lastSavedAt.value = new Date()
    lastSaveError.value = null
    storageErrorShown = false
  }, 450)
}

function scheduleViewportSave(): void {
  if (viewportSaveTimer !== undefined) window.clearTimeout(viewportSaveTimer)
  viewportSaveTimer = window.setTimeout(() => {
    viewportSaveTimer = undefined
    saveStoredViewport(viewport.value)
  }, 350)
}

/** 离开页面前落盘；失败时不能假装已保存。 */
function flushSave(event?: BeforeUnloadEvent): void {
  if (mapSaveTimer !== undefined) {
    window.clearTimeout(mapSaveTimer)
    mapSaveTimer = undefined
  }
  if (viewportSaveTimer !== undefined) {
    window.clearTimeout(viewportSaveTimer)
    viewportSaveTimer = undefined
  }
  if (docDirty) {
    const error = saveStoredMap(doc.value)
    if (error) {
      lastSaveError.value = error
      saveState.value = 'error'
      if (event) {
        event.preventDefault()
        event.returnValue = ''
      }
    } else {
      docDirty = false
    }
  }
  saveStoredViewport(viewport.value)
}

watch(
  doc,
  () => {
    docDirty = true
    scheduleSave()
    scheduleValidation()
  },
  { deep: true },
)

watch(
  viewport,
  () => {
    scheduleViewportSave()
  },
  { deep: true },
)

watch(candidates, (list) => {
  const available = new Set(list.map((candidate) => candidate.id))
  selectedCandidateIds.value = selectedCandidateIds.value.filter((id) =>
    available.has(id),
  )
})

watch(filteredCandidates, (list) => {
  const available = new Set(list.map((candidate) => candidate.id))
  selectedCandidateIds.value = selectedCandidateIds.value.filter((id) =>
    available.has(id),
  )
})

watch(
  selection,
  (value) => {
    if (!isSelectionEmpty(value)) selectedCandidateIds.value = []
    const point = selectedRoutePoint.value
    if (point) {
      const stillSelected =
        point.target === 'edge'
          ? value.edges.includes(point.id)
          : value.lines.includes(point.id)
      if (!stillSelected) selectedRoutePoint.value = null
    }
  },
  { deep: true },
)

// 离开线条 / 面模式时，未完成的草稿立即作废（不写入文档、不进入撤销栈）。
watch(mode, (next, previous) => {
  if (next === previous) return
  const wasDraftMode = previous === 'line' || previous === 'area'
  if (!wasDraftMode) return
  lineDraftPoints.value = []
  abortBranchDraft()
})

function setMode(next: EditorMode): void {
  if (mode.value === next) return
  commitPendingFieldEdit()
  mode.value = next
  connectStartId.value = null
  if (next !== 'measure') measurePending.value = []
  if (next !== 'select') backgroundEditable.value = false
  if (next === 'connect' || next === 'measure') {
    selection.value = emptySelection()
  }
}

/** 编辑按钮：非编辑模式时回到编辑，编辑模式时切换「空白点击是否新建」。 */
function toggleCreateMode(): void {
  if (mode.value === 'select') {
    createOnEmpty.value = !createOnEmpty.value
    return
  }
  setMode('select')
}

function openInspectorTab(): void {
  commitPendingFieldEdit()
  sidebarTab.value = 'inspector'
  if (mode.value === 'measure') setMode('select')
}

function openBackgroundTab(): void {
  commitPendingFieldEdit()
  sidebarTab.value = 'background'
  if (mode.value === 'measure') setMode('select')
}

function openMeasureTab(): void {
  commitPendingFieldEdit()
  sidebarTab.value = 'measure'
  setMode('measure')
}

function openCandidateTab(): void {
  commitPendingFieldEdit()
  sidebarTab.value = 'extract'
  if (mode.value === 'measure') setMode('select')
}

function setMeasureType(type: MeasurementType): void {
  if (measureType.value === type) return
  measureType.value = type
  measurePending.value = []
}

/** 测量模式：攒够点即记录为地图上的测量，然后自动进入下一次（连续测量）。 */
function onMeasurePoint(x: number, y: number): void {
  const needed = measureType.value === 'length' ? 2 : 3
  if (measurePending.value.length >= needed) return
  measurePending.value.push({ x, y })
  if (measurePending.value.length < needed) return
  const points = measurePending.value
  measurePending.value = []
  const measurement: MapMeasurement = {
    id: makeId('measurement'),
    type: measureType.value,
    points,
    labelOffset: { x: 0, y: 0 },
  }
  transact(() => {
    doc.value.measurements.push(measurement)
  })
  const value =
    measureType.value === 'length'
      ? String(Number(distance(points[0], points[1]).toFixed(1)))
      : `${Math.round(interiorAngleDeg(points[0], points[1], points[2]))}°`
  addToast(
    `已记录${measureType.value === 'length' ? '长度' : '角度'} ${value}，可继续测量`,
    'success',
  )
}

function clearMeasurePending(): void {
  measurePending.value = []
}

/** 是否有选中的测量（用于测量面板的删除按钮）。 */
const canDeleteMeasurement = computed(
  () => selection.value.measurements.length > 0,
)

/** 删除当前选中的测量。 */
function deleteSelectedMeasurement(): void {
  const ids = selection.value.measurements
  if (ids.length === 0) return
  transact(() => {
    doc.value.measurements = doc.value.measurements.filter(
      (measurement) => !ids.includes(measurement.id),
    )
  })
  selection.value = emptySelection()
  addToast(ids.length > 1 ? `已删除 ${ids.length} 个测量` : '已删除测量', 'success')
}

function onMeasurementLabelStart(id: string): void {
  const measurement = findMeasurement(doc.value, id)
  if (!measurement) return
  beginDrag()
  selection.value = emptySelection()
}

function moveMeasurementLabel(
  id: string,
  offsetX: number,
  offsetY: number,
): void {
  const measurement = findMeasurement(doc.value, id)
  if (!measurement) return
  measurement.labelOffset.x = offsetX
  measurement.labelOffset.y = offsetY
}

function onMeasurementPointStart(id: string): void {
  const measurement = findMeasurement(doc.value, id)
  if (!measurement) return
  beginDrag()
  selection.value = selectSingle('measurement', id)
}

/** 拖动测量端点：free 直接改点；vertex 整体平移。 */
function moveMeasurementPoint(
  id: string,
  index: number,
  mode: 'free' | 'vertex',
  x: number,
  y: number,
): void {
  const measurement = findMeasurement(doc.value, id)
  if (!measurement) return
  if (mode === 'vertex') {
    const dx = x - measurement.points[index].x
    const dy = y - measurement.points[index].y
    for (const point of measurement.points) {
      point.x = roundCoord(point.x + dx)
      point.y = roundCoord(point.y + dy)
    }
  } else {
    measurement.points[index].x = x
    measurement.points[index].y = y
  }
}

function onMeasurementRotateStart(id: string): void {
  const measurement = findMeasurement(doc.value, id)
  if (!measurement || measurement.type !== 'angle') return
  beginDrag()
  selection.value = selectSingle('measurement', id)
  measurementRotateBase = {
    id,
    points: measurement.points.map((point) => ({ ...point })),
    pivot: { ...measurement.points[1] },
  }
}

function rotateMeasurement(id: string, delta: number): void {
  const base = measurementRotateBase
  const measurement = findMeasurement(doc.value, id)
  if (!base || !measurement || base.id !== id) return
  measurement.points = base.points.map((point) =>
    rotatePoint(point, base.pivot, delta),
  )
}

function selectNode(id: string): void {
  if (!findNode(doc.value, id)) return
  commitPendingFieldEdit()
  lineDraftPoints.value = []
  if (mode.value === 'connect') {
    mode.value = 'select'
    connectStartId.value = null
  }
  selection.value = selectSingle('node', id)
}

function toggleNode(id: string): void {
  if (!findNode(doc.value, id) || mode.value === 'connect') return
  commitPendingFieldEdit()
  selection.value = toggleNodeSelection(selection.value, id)
}

/** 框选混合选择：节点 + 线条 + 端点都在框内的连线，一并选中；测量模式只传测量。 */
function selectMixed(
  nodes: string[],
  lines: string[],
  edges: string[],
  measurements: string[],
  additive: boolean,
): void {
  const validNodes = nodes.filter((id) => findNode(doc.value, id))
  const validLines = lines.filter((id) => findLine(doc.value, id))
  const validEdges = edges.filter((id) => findEdge(doc.value, id))
  const validMeasurements = measurements.filter((id) =>
    findMeasurement(doc.value, id),
  )
  commitPendingFieldEdit()
  selection.value = mergeMixed(
    selection.value,
    validNodes,
    validLines,
    validEdges,
    validMeasurements,
    additive,
  )
}

/** 混选时按类别收窄选择，便于批量编辑该类对象。 */
function restrictSelection(kind: 'node' | 'edge' | 'line' | 'measurement'): void {
  commitPendingFieldEdit()
  selection.value = restrictToKind(selection.value, kind)
}

function selectEdge(id: string): void {
  if (!findEdge(doc.value, id)) return
  commitPendingFieldEdit()
  if (mode.value === 'connect') {
    mode.value = 'select'
    connectStartId.value = null
  }
  selection.value = selectSingle('edge', id)
}

/** 连接模式下选中连线，但不切换模式：用于「插点 / 分支」操作条。 */
function selectEdgeForPath(id: string): void {
  if (!findEdge(doc.value, id)) return
  commitPendingFieldEdit()
  selection.value = selectSingle('edge', id)
}

function selectLine(id: string): void {
  if (!findLine(doc.value, id)) return
  commitPendingFieldEdit()
  lineDraftPoints.value = []
  if (mode.value === 'connect') {
    mode.value = 'select'
    connectStartId.value = null
  }
  selection.value = selectSingle('line', id)
}

function selectMeasurement(id: string): void {
  if (!findMeasurement(doc.value, id)) return
  commitPendingFieldEdit()
  if (mode.value === 'connect') {
    mode.value = 'select'
    connectStartId.value = null
  }
  selection.value = selectSingle('measurement', id)
}

function clearSelection(): void {
  commitPendingFieldEdit()
  selection.value = emptySelection()
  selectedCandidateIds.value = []
  selectedRoutePoint.value = null
}

function cancelConnect(): void {
  connectStartId.value = null
}

/** 线条模式：每次点击追加一个点；双击结束成线，Esc 撤回上一个点。 */
function onAddLine(x: number, y: number): void {
  const point = { x: roundCoord(x), y: roundCoord(y) }
  const points = lineDraftPoints.value
  // 面模式：点击首点附近即闭合，不再追加重复顶点。
  if (mode.value === 'area' && points.length >= 3) {
    const closeDistance = 10 / Math.max(viewport.value.k, 0.01)
    if (distance(points[0], point) < closeDistance) {
      finishLine()
      return
    }
  }
  const last = points[points.length - 1]
  if (last) {
    // 以屏幕距离判断「太近」：双击的第二次点击会被这里吞掉，不会产生重复点。
    const minDistance = 4 / Math.max(viewport.value.k, 0.01)
    if (distance(last, point) < minDistance) return
  }
  if (points.length === 0) {
    // 开始画新线时结束旧选择，避免“选中态”与“画线中”混在一起。
    abortBranchDraft()
    selection.value = emptySelection()
  }
  const branch = branchDraftSource.value
  if (branch?.target === 'edge' && points.length > 0) {
    const edge = findEdge(doc.value, branch.id)
    // 终点落在节点 / 连接点上：直接完成分支，不需要再按右键。
    // 这里先把绑定结果算出来传给 finishLine，避免 createLine 再扫描一遍。
    const bound = edge
      ? findBranchTarget(point, edge.id, branch.index)
      : null
    if (bound) {
      lineDraftPoints.value = [...points, point]
      finishLine(bound)
      return
    }
  }
  lineDraftPoints.value = [...points, point]
}

/** 双击结束：2 个点 = 直线，3 个及以上 = 多段线（中间点作为控制点）。 */
/**
 * 用当前顶点创建面节点。失败时不修改文档，调用方保留草稿。
 * 面是 MapNode，不是闭合 MapLine；points 首尾不重复。
 */
function createAreaNode(points: Point[]): MapNode | null {
  const vertices: Point[] = []
  for (const point of points) {
    const rounded = { x: roundCoord(point.x), y: roundCoord(point.y) }
    const last = vertices[vertices.length - 1]
    if (last && distance(last, rounded) <= 1e-9) continue
    vertices.push(rounded)
  }
  while (
    vertices.length > 1 &&
    distance(vertices[0], vertices[vertices.length - 1]) <= 1e-9
  ) {
    vertices.pop()
  }
  if (vertices.length < 3) {
    addToast('面至少需要 3 个不同顶点（Backspace 撤销上一点，Esc 取消）', 'warning')
    return null
  }
  if (polygonArea(vertices) <= 1e-6) {
    addToast(
      '面的面积太小或顶点共线：Backspace 撤销上一点，或 Esc 取消后重画',
      'warning',
    )
    return null
  }
  if (!isSimplePolygon(vertices)) {
    addToast(
      '轮廓自相交：Backspace 撤销上一点，或 Esc 取消后重画',
      'warning',
    )
    return null
  }
  const representative = polygonRepresentativePoint(vertices)
  const bounds = boundsOfPoints(vertices)
  const node: MapNode = {
    id: makeId('node'),
    label: nextNodeLabel(doc.value.nodes),
    x: roundCoord(representative?.x ?? bounds.x + bounds.width / 2),
    y: roundCoord(representative?.y ?? bounds.y + bounds.height / 2),
    primitive: 'area',
    points: vertices,
    color: '#ffffff',
    opacity: 0.6,
    showStroke: true,
  }
  transact(() => {
    doc.value.nodes.push(node)
  })
  selection.value = selectSingle('node', node.id)
  sidebarTab.value = 'inspector'
  return node
}

function finishLine(prebound?: BoundBranchTarget): void {
  const points = [...lineDraftPoints.value]
  lineDraftPoints.value = []
  if (points.length === 0) return
  if (mode.value === 'area') {
    const node = createAreaNode(points)
    if (!node) {
      lineDraftPoints.value = points
      return
    }
    addToast(`已添加 ${node.points?.length ?? 0} 边形面`, 'success')
    return
  }
  if (points.length < 2) {
    abortBranchDraft()
    if (points.length === 1) addToast('线条至少需要两个点，已取消', 'warning')
    return
  }
  const line = createLine(trimLineTail(points), prebound)
  if (!line) {
    // 分支仍未绑定目标：保留草稿，让用户继续画或按 Esc 取消。
    lineDraftPoints.value = points
    return
  }
  addToast(
    line.route.type === 'polyline'
      ? `已添加 ${line.route.points.length + 2} 点折线线条，可继续拖控制点调整`
      : '已添加线条，可继续拖动端点 / 路线控制点调整',
    'success',
  )
}

/**
 * 双击结束：自动把最后一个点连回首点，形成闭合折线。
 */
function finishLineClosed(): void {
  const points = trimLineTail([...lineDraftPoints.value])
  lineDraftPoints.value = []
  if (points.length === 0) return
  if (mode.value === 'area') {
    const node = createAreaNode(points)
    if (!node) {
      lineDraftPoints.value = points
      return
    }
    addToast(`已添加 ${node.points?.length ?? 0} 边形面`, 'success')
    return
  }
  if (points.length < 2) {
    abortBranchDraft()
    if (points.length === 1) addToast('线条至少需要两个点，已取消', 'warning')
    return
  }
  const line = createLine([...points, { ...points[0] }])
  if (!line) {
    lineDraftPoints.value = points
    return
  }
  addToast(
    `已闭合并添加 ${line.route.points.length + 2} 点线条`,
    'success',
  )
}

/**
 * Esc：放弃最后一个点，并把已经成形的部分固定成线条。
 * 只剩一个点（或本来不足两点）时无法成线，直接取消草稿。
 */
function settleLine(): void {
  const points = [...lineDraftPoints.value]
  if (points.length === 0) return
  const kept = points.slice(0, -1)
  if (mode.value === 'area') {
    if (kept.length < 3) {
      lineDraftPoints.value = []
      abortBranchDraft()
      addToast('已放弃最后一个点，剩余顶点不足，面绘制取消', 'info')
      return
    }
    lineDraftPoints.value = []
    const node = createAreaNode(kept)
    if (!node) {
      lineDraftPoints.value = points
      return
    }
    addToast(
      `已放弃最后一个点，闭合为 ${node.points?.length ?? 0} 边形面`,
      'success',
    )
    return
  }
  if (kept.length < 2) {
    lineDraftPoints.value = []
    abortBranchDraft()
    addToast('已放弃最后一个点，剩余点数不足，画线取消', 'info')
    return
  }
  lineDraftPoints.value = []
  const cleaned = trimLineTail(kept)
  const line = createLine(cleaned)
  if (!line) {
    lineDraftPoints.value = points
    return
  }
  addToast(
    line.route.type === 'polyline'
      ? `已放弃最后一个点，固定为 ${line.route.points.length + 2} 点线条`
      : '已放弃最后一个点，固定为直线',
    'success',
  )
}

/** 双击时第二下可能略微漂移：按「太近」阈值收敛尾部重复点。 */
function trimLineTail(points: Point[]): Point[] {
  const minDistance = 4 / Math.max(viewport.value.k, 0.01)
  const result = [...points]
  while (
    result.length > 2 &&
    distance(result[result.length - 2], result[result.length - 1]) <
      minDistance
  ) {
    result.pop()
  }
  return result
}

/** 放弃绘制中的分支：清空草稿。Junction 只在分支落地时创建。 */
function abortBranchDraft(): void {
  branchDraftSource.value = null
}

/** 取消当前线条 / 面 / 分支草稿，保证任何失败状态都有明确出口。 */
function cancelDraft(): void {
  if (lineDraftPoints.value.length === 0 && !branchDraftSource.value) return
  lineDraftPoints.value = []
  abortBranchDraft()
  addToast('已取消当前绘制', 'info')
}

/** 撤销草稿的最后一个顶点；清空后自动退出绘制。 */
function removeLastDraftPoint(): void {
  const points = lineDraftPoints.value
  if (points.length === 0) return
  lineDraftPoints.value = points.slice(0, -1)
  if (lineDraftPoints.value.length === 0) {
    abortBranchDraft()
    addToast('已撤销最后一个点，绘制取消', 'info')
    return
  }
  addToast(
    `已撤销上一个点，剩余 ${lineDraftPoints.value.length} 个点`,
    'info',
  )
}

function createLine(
  points: Point[],
  prebound?: BoundBranchTarget,
): MapLine | null {
  const from = points[0]
  const to = points[points.length - 1]
  const middle = points.slice(1, -1)
  const branch = branchDraftSource.value
  const line: MapLine = {
    id: makeId('line'),
    from,
    to,
    route:
      middle.length > 0
        ? { type: 'polyline', points: middle }
        : { type: 'straight', points: [] },
  }
  if (branch?.target === 'edge') {
    // v5：分支关系归 MapEdge.junctions 所有，MapLine 只保存几何。
    const edge = findEdge(doc.value, branch.id)
    const point = edge?.route.points[branch.index]
    if (!edge || !point) {
      abortBranchDraft()
      addToast('分支的源路线点已不存在，已取消', 'warning')
      return null
    }
    line.from = { x: point.x, y: point.y }
    const bound =
      prebound ?? findBranchTarget(line.to, edge.id, branch.index)
    if (!bound) {
      addToast(
        '分支末端必须连接有效节点或连接点：继续点击目标，Backspace 撤销上一点，Esc 取消',
        'warning',
      )
      return null
    }
    line.to = { ...bound.point }
    transact(() => {
      doc.value.lines.push(line)
      const record: MapEdgeBranch = {
        lineId: line.id,
        target: bound.target,
        direction: 'both',
      }
      const existing = edge.junctions?.find(
        (item) => item.pointIdx === branch.index,
      )
      if (existing) {
        existing.branches.push(record)
      } else {
        const junction: MapEdgeJunction = {
          id: makeId('junction'),
          pointIdx: branch.index,
          branches: [record],
        }
        edge.junctions = [...(edge.junctions ?? []), junction].sort(
          (a, b) => a.pointIdx - b.pointIdx,
        )
      }
    })
    branchDraftSource.value = null
    selection.value = selectSingle('line', line.id)
    sidebarTab.value = 'inspector'
    return line
  }
  if (branch) {
    // 旧式 MapLine 分支：保持原有 props 结构，不受 v5 影响。
    line.role = 'branch'
    line.props = {
      branchFrom: branch.id,
      branchTarget: branch.target,
      branchIndex: branch.index,
    }
    if (line.from.x !== line.to.x || line.from.y !== line.to.y) {
      bindBranchEnd(line)
    }
  }
  transact(() => {
    doc.value.lines.push(line)
  })
  branchDraftSource.value = null
  selection.value = selectSingle('line', line.id)
  sidebarTab.value = 'inspector'
  return line
}

function addNodeAt(x: number, y: number): void {
  const node: MapNode = {
    id: makeId('node'),
    label: nextNodeLabel(doc.value.nodes),
    x,
    y,
    shape: defaultShape.value,
    width: roundCoord(defaultNodeSize.value.width),
    height: roundCoord(defaultNodeSize.value.height),
  }
  transact(() => {
    doc.value.nodes.push(node)
  })
  selection.value = selectSingle('node', node.id)
  sidebarTab.value = 'inspector'
}

function connectNode(id: string): void {
  const node = findNode(doc.value, id)
  if (!node) return

  if (!connectStartId.value) {
    connectStartId.value = id
    selection.value = selectSingle('node', id)
    return
  }

  if (connectStartId.value === id) {
    connectStartId.value = null
    addToast('已取消连接起点', 'info')
    return
  }

  const from = findNode(doc.value, connectStartId.value)
  if (!from) {
    connectStartId.value = null
    return
  }

  const directed = connectDirected.value

  if (directed) {
    // 已有同向有向连接：阻止。反向有向连接允许共存。
    if (hasConnection(doc.value, from.id, node.id, true)) {
      connectStartId.value = null
      addToast('这两个节点之间已经有同向连接', 'warning')
      return
    }
    // 已有无向连接：原地转为有向，必要时交换端点并反转路线。
    const undirected = findUndirectedEdge(doc.value, from.id, node.id)
    if (undirected) {
      transact(() => {
        const target = findEdge(doc.value, undirected.id)
        if (!target) return
        const oriented = orientEdge(target, from.id, node.id)
        target.from = oriented.from
        target.to = oriented.to
        target.route = oriented.route
        target.directed = true
        if (target.endCap === undefined) target.endCap = 'arrow'
      })
      connectStartId.value = null
      selection.value = selectSingle('edge', undirected.id)
      addToast(
        `已把「${nodeLabel(from)}」—「${nodeLabel(node)}」的无向连接转为有向 ${nodeLabel(from)}→${nodeLabel(node)}`,
        'success',
      )
      return
    }
  } else if (hasConnection(doc.value, from.id, node.id)) {
    // 无向模式：任意已有连接都阻止。
    connectStartId.value = null
    addToast('这两个节点之间已经有连接', 'warning')
    return
  }

  const edge: MapEdge = {
    id: makeId('edge'),
    from: from.id,
    to: node.id,
    route: defaultRoute('straight', from, node),
    ...(directed ? { directed: true, endCap: 'arrow' as LineCap } : {}),
  }
  transact(() => {
    doc.value.edges.push(edge)
  })
  connectStartId.value = null
  // 保持连接模式，可继续连下一对节点；起点已重置。
  selection.value = selectSingle('edge', edge.id)
  addToast(
    directed
      ? `已建立有向连接 ${nodeLabel(from)}→${nodeLabel(node)}，可在右侧调整样式`
      : `已连接「${nodeLabel(from)}」—「${nodeLabel(node)}」，可在右侧切换路线类型`,
    'success',
  )
}

function deleteNode(id: string): void {
  const node = findNode(doc.value, id)
  if (!node) return
  const connectionCount = edgeIdsForNode(doc.value, id).length
  transact(() => {
    doc.value.nodes = doc.value.nodes.filter((item) => item.id !== id)
    doc.value.edges = doc.value.edges.filter(
      (edge) => edge.from !== id && edge.to !== id,
    )
  })
  if (selection.value.nodes.includes(id)) {
    selection.value = {
      nodes: selection.value.nodes.filter((item) => item !== id),
      edges: selection.value.edges,
      lines: selection.value.lines,
      measurements: selection.value.measurements,
    }
    if (isSelectionEmpty(selection.value)) selection.value = emptySelection()
  }
  if (connectStartId.value === id) connectStartId.value = null
  addToast(
    connectionCount > 0
      ? `已删除节点「${nodeLabel(node)}」及 ${connectionCount} 条连接`
      : `已删除节点「${nodeLabel(node)}」`,
    'success',
  )
}

function deleteEdge(id: string): void {
  const edge = findEdge(doc.value, id)
  if (!edge) return
  const cascade = collectEdgeCascadeLineIds(id)
  transact(() => {
    doc.value.edges = doc.value.edges.filter((item) => item.id !== id)
    pruneEdgeBranches(
      (_edge, _junction, branch) =>
        branch.target.type === 'junction' && branch.target.edgeId === id,
    )
    removeLinesByIds(cascade)
    detachBranchesForSource('edge', id)
  })
  if (selection.value.edges.includes(id)) {
    selection.value = {
      nodes: selection.value.nodes,
      edges: selection.value.edges.filter((item) => item !== id),
      lines: selection.value.lines,
      measurements: selection.value.measurements,
    }
    if (isSelectionEmpty(selection.value)) selection.value = emptySelection()
  }
  addToast(
    cascade.size > 0
      ? `已删除连接及 ${cascade.size} 条分支`
      : '已删除连接',
    'success',
  )
}

function deleteLine(id: string): void {
  const line = findLine(doc.value, id)
  if (!line) return
  transact(() => {
    pruneEdgeBranches((_edge, _junction, branch) => branch.lineId === id)
    doc.value.lines = doc.value.lines.filter((item) => item.id !== id)
    detachBranchesForSource('line', id)
    detachBranchEndsForLine(id)
  })
  if (selection.value.lines.includes(id)) {
    selection.value = {
      nodes: selection.value.nodes,
      edges: selection.value.edges,
      lines: selection.value.lines.filter((item) => item !== id),
      measurements: selection.value.measurements,
    }
    if (isSelectionEmpty(selection.value)) selection.value = emptySelection()
  }
  addToast('已删除线条', 'success')
}

/** 连线/线条的样式补丁：连续控件用 field-focus/blur 分组，离散按钮也复用。 */
function updateEdgeStyle(id: string, patch: Partial<MapEdge>): void {
  const edge = findEdge(doc.value, id)
  if (!edge) return
  Object.assign(edge, patch)
}

function updateLineStyle(id: string, patch: Partial<MapLine>): void {
  const line = findLine(doc.value, id)
  if (!line) return
  Object.assign(line, patch)
}

function deleteNodes(ids: string[]): void {
  const valid = ids.filter((id) => findNode(doc.value, id))
  if (valid.length === 0) return
  const nodeSet = new Set(valid)
  const removedEdgeIds = doc.value.edges
    .filter(
      (edge) => nodeSet.has(edge.from) || nodeSet.has(edge.to),
    )
    .map((edge) => edge.id)
  const removedEdgeSet = new Set(removedEdgeIds)
  const cascade = collectNodeCascadeLineIds(nodeSet)
  for (const edgeId of removedEdgeIds) {
    for (const lineId of collectEdgeCascadeLineIds(edgeId)) cascade.add(lineId)
  }
  transact(() => {
    doc.value.nodes = doc.value.nodes.filter((item) => !nodeSet.has(item.id))
    doc.value.edges = doc.value.edges.filter(
      (edge) => !removedEdgeSet.has(edge.id),
    )
    pruneEdgeBranches(
      (_edge, _junction, branch) =>
        (branch.target.type === 'node' &&
          nodeSet.has(branch.target.id)) ||
        (branch.target.type === 'junction' &&
          removedEdgeSet.has(branch.target.edgeId ?? '')),
    )
    removeLinesByIds(cascade)
    for (const edgeId of removedEdgeIds) detachBranchesForSource('edge', edgeId)
    for (const nodeId of valid) detachBranchEndsForNode(nodeId)
  })
  if (connectStartId.value && valid.includes(connectStartId.value)) {
    connectStartId.value = null
  }
  selection.value = {
    nodes: selection.value.nodes.filter((id) => !valid.includes(id)),
    edges: selection.value.edges,
    lines: selection.value.lines,
    measurements: selection.value.measurements,
  }
  if (isSelectionEmpty(selection.value)) selection.value = emptySelection()
  addToast(
    valid.length > 1
      ? `已删除 ${valid.length} 个节点及关联连接`
      : '已删除节点',
    'success',
  )
}

/** 删除当前选中的所有对象（节点 + 连线 + 线条 + 测量），一次撤销。 */
function deleteSelection(): void {
  const { nodes, edges, lines, measurements } = selection.value
  if (
    nodes.length === 0 &&
    edges.length === 0 &&
    lines.length === 0 &&
    measurements.length === 0
  ) {
    addToast('请先选择要删除的对象', 'info')
    return
  }
  const nodeSet = new Set(nodes)
  const edgeSet = new Set(edges)
  const lineSet = new Set(lines)
  const cascade = collectNodeCascadeLineIds(nodeSet)
  for (const edgeId of edges) {
    for (const lineId of collectEdgeCascadeLineIds(edgeId)) cascade.add(lineId)
  }
  for (const lineId of lines) {
    if (edgeBranchOfLine(lineId)) cascade.add(lineId)
  }
  transact(() => {
    doc.value = withoutSelection(doc.value, selection.value)
    pruneEdgeBranches(
      (_edge, _junction, branch) =>
        lineSet.has(branch.lineId) ||
        (branch.target.type === 'node' && nodeSet.has(branch.target.id)) ||
        (branch.target.type === 'junction' &&
          edgeSet.has(branch.target.edgeId ?? '')),
    )
    removeLinesByIds(cascade)
    for (const id of edges) detachBranchesForSource('edge', id)
    for (const id of lines) {
      detachBranchesForSource('line', id)
      detachBranchEndsForLine(id)
    }
    for (const id of nodes) detachBranchEndsForNode(id)
  })
  if (connectStartId.value && nodes.includes(connectStartId.value)) {
    connectStartId.value = null
  }
  selection.value = emptySelection()
  selectedRoutePoint.value = null
  const count = nodes.length + edges.length + lines.length + measurements.length
  addToast(`已删除 ${count} 个对象`, 'success')
}

function updateNodeField(
  id: string,
  field: 'label' | 'name' | 'region',
  value: string,
): void {
  const node = findNode(doc.value, id)
  if (!node) return
  if (field === 'label') {
    node.label = value
  } else if (field === 'name') {
    if (value === '') delete node.name
    else node.name = value
  } else if (value === '') {
    delete node.region
  } else {
    node.region = value
  }
}

function setNodeShape(ids: string[], shape: NodeShape): void {
  const targets = ids
    .map((id) => findNode(doc.value, id))
    .filter((node): node is MapNode => Boolean(node))
  if (targets.length === 0) return
  transact(() => {
    for (const node of targets) {
      node.shape = shape
      if (shape === 'polygon' && (node.sides ?? 5) < 3) node.sides = 5
    }
  })
  saveStoredDefaultShape(shape)
  defaultShape.value = shape
  addToast(`形状已切换为${SHAPE_NAMES[shape]}`, 'success')
}

function setNodeColor(ids: string[], color: string): void {
  const targets = ids
    .map((id) => findNode(doc.value, id))
    .filter((node): node is MapNode => Boolean(node))
  if (targets.length === 0) return
  // 不在这里逐条记历史：颜色选取期间的连续变更由 field-focus/field-blur 分组为一步。
  for (const node of targets) node.color = color
}

function setNodeOpacity(ids: string[], opacity: number): void {
  const targets = ids
    .map((id) => findNode(doc.value, id))
    .filter((node): node is MapNode => Boolean(node))
  if (targets.length === 0) return
  const value = clamp(opacity, 0, 1)
  // 不在这里逐条记历史：滑块拖动期间的连续变更由 field-focus/field-blur 分组为一步。
  for (const node of targets) node.opacity = value
}

function setNodeStrokeColor(ids: string[], color: string): void {
  const targets = ids
    .map((id) => findNode(doc.value, id))
    .filter((node): node is MapNode => Boolean(node))
  if (targets.length === 0) return
  // 与节点颜色一致：连续变更由 field-focus/field-blur 分组为一步。
  for (const node of targets) node.stroke = color
}

function setNodeShowStroke(ids: string[], show: boolean): void {
  const targets = ids
    .map((id) => findNode(doc.value, id))
    .filter((node): node is MapNode => Boolean(node))
  if (targets.length === 0) return
  for (const node of targets) node.showStroke = show
}

function setNodeSize(id: string, width: number, height: number): void {
  const node = findNode(doc.value, id)
  if (!node) return
  const w = Math.max(MIN_NODE_SIZE, width)
  const h = Math.max(MIN_NODE_SIZE, height)
  if (node.width === w && node.height === h) return
  transact(() => {
    node.width = roundCoord(w)
    node.height = roundCoord(h)
  })
  rememberNodeSize(w, h)
}

/** 记住最近一次手动调整的节点尺寸，供下一次新建节点使用。 */
function rememberNodeSize(width: number, height: number): void {
  const size = {
    width: roundCoord(Math.max(MIN_NODE_SIZE, width)),
    height: roundCoord(Math.max(MIN_NODE_SIZE, height)),
  }
  defaultNodeSize.value = size
  saveStoredDefaultNodeSize(size)
}

function setNodeSides(id: string, sides: number): void {
  const node = findNode(doc.value, id)
  if (!node) return
  const value = clamp(Math.round(sides), 3, 12)
  if (node.sides === value) return
  transact(() => {
    node.sides = value
  })
}

function updateTitle(event: Event): void {
  doc.value.title = (event.target as HTMLInputElement).value
}

/**
 * 记录当前选择里所有节点/线条的初始位置，供整体拖动按增量平移。
 * 直接持有对象引用：拖拽每帧都要用，走 findNode() 会退化成 O(选择数 × 文档大小)。
 */
function buildGroupDragBase(): void {
  const nodes = new Map<
    string,
    { node: MapNode; x: number; y: number; points: Point[] | null }
  >()
  for (const id of selection.value.nodes) {
    const node = findNode(doc.value, id)
    if (!node) continue
    // 有顶点编辑能力的几何（面节点）拖动时连顶点一起平移。
    const ref = geometryRefForNode(node)
    const vertices = adapterFor(ref).vertexHandles?.(ref)
    const points =
      vertices && vertices.length > 0
        ? vertices.map((point) => ({ x: point.x, y: point.y }))
        : null
    nodes.set(id, { node, x: node.x, y: node.y, points })
  }
  const lines = new Map<
    string,
    { line: MapLine; from: Point; to: Point; points: Point[] }
  >()
  for (const id of selection.value.lines) {
    const line = findLine(doc.value, id)
    if (line) {
      lines.set(id, {
        line,
        from: { ...line.from },
        to: { ...line.to },
        points: line.route.points.map((point) => ({ ...point })),
      })
    }
  }
  const edges = new Map<string, { edge: MapEdge; points: Point[] }>()
  for (const id of transformableEdgeIds(doc.value, selection.value)) {
    const edge = findEdge(doc.value, id)
    if (edge) {
      edges.set(id, {
        edge,
        points: edge.route.points.map((point) => ({ ...point })),
      })
    }
  }
  groupDragBase = {
    nodes,
    lines,
    edges,
    nodeIds: new Set(nodes.keys()),
    lineIds: new Set(lines.keys()),
    edgeIds: new Set(edges.keys()),
  }
}

/** 把所有初始位置的节点/线条平移 (dx, dy)；area 连顶点一起平移。 */
function applyGroupDelta(dx: number, dy: number): void {
  if (!groupDragBase) return
  for (const base of groupDragBase.nodes.values()) {
    const node = base.node
    node.x = base.x
    node.y = base.y
    if (base.points) {
      node.points = base.points.map((point) => ({ ...point }))
    }
    const ref = geometryRefForNode(node)
    adapterFor(ref).translate?.(ref, { x: dx, y: dy })
    node.x = roundCoord(node.x)
    node.y = roundCoord(node.y)
    if (node.points) {
      node.points = node.points.map((point) => ({
        x: roundCoord(point.x),
        y: roundCoord(point.y),
      }))
    }
  }
  const movedNodeIds = groupDragBase.nodeIds
  for (const base of groupDragBase.lines.values()) {
    const line = base.line
    line.from = { ...base.from }
    line.to = { ...base.to }
    line.route.points = base.points.map((point) => ({ ...point }))
    const ref = { kind: 'line-route' as const, line }
    adapterFor(ref).translate?.(ref, { x: dx, y: dy })
    line.from = { x: roundCoord(line.from.x), y: roundCoord(line.from.y) }
    line.to = { x: roundCoord(line.to.x), y: roundCoord(line.to.y) }
    line.route.points = line.route.points.map((point) => ({
      x: roundCoord(point.x),
      y: roundCoord(point.y),
    }))
  }
  const movedLineIds = groupDragBase.lineIds
  for (const base of groupDragBase.edges.values()) {
    const edge = base.edge
    edge.route.points = base.points.map((point) => ({ ...point }))
    const from = findNode(doc.value, edge.from)
    const to = findNode(doc.value, edge.to)
    if (!from || !to) continue
    const ref = { kind: 'edge-route' as const, edge, from, to }
    adapterFor(ref).translate?.(ref, { x: dx, y: dy })
    edge.route.points = edge.route.points.map((point) => ({
      x: roundCoord(point.x),
      y: roundCoord(point.y),
    }))
  }
  const movedEdgeIds = groupDragBase.edgeIds
  for (const base of groupDragBase.lines.values()) {
    const source = branchSourceOf(base.line)
    if (source && !(source.target === 'line' && movedLineIds.has(source.id))) {
      detachBranchLine(base.line)
    }
    const end = branchEndOf(base.line)
    if (end) {
      const targetMoved =
        (end.type === 'node' && movedNodeIds.has(end.id)) ||
        (end.type === 'line' && movedLineIds.has(end.id))
      if (!targetMoved) detachBranchEnd(base.line)
    }
  }
  for (const id of movedLineIds) {
    syncBranchesForSource('line', id)
    syncBranchEndsForLine(id)
  }
  for (const id of movedEdgeIds) {
    syncBranchesForSource('edge', id)
    syncEdgeJunctionBranches(id)
  }
  // 结构化分支：被拖动的分支线两个端点重新钉回拓扑目标；
  // 未拖动但目标节点被拖动的分支，终点跟随节点。
  syncEdgeBranchLines(movedLineIds)
  syncBranchEndsForNodes(movedNodeIds)
}

function onNodeDragStart(id: string): void {
  if (!findNode(doc.value, id)) return
  if (!selection.value.nodes.includes(id)) {
    selection.value = selectSingle('node', id)
  }
  beginDrag()
  buildGroupDragBase()
}

function moveNode(id: string, x: number, y: number): void {
  const base = groupDragBase?.nodes.get(id)
  if (!base) {
    const node = findNode(doc.value, id)
    if (node) {
      const ref = geometryRefForNode(node)
      adapterFor(ref).translate?.(ref, { x: x - node.x, y: y - node.y })
      syncBranchEndsForNode(id)
    }
    return
  }
  applyGroupDelta(x - base.x, y - base.y)
}

/** 拖动线条本体：把线条加入选择后按组拖动。 */
function onLineMoveStart(id: string): void {
  if (!findLine(doc.value, id)) return
  if (!selection.value.lines.includes(id)) {
    selection.value = selectSingle('line', id)
  }
  beginDrag()
  buildGroupDragBase()
}

function moveLine(id: string, fromX: number, fromY: number): void {
  const base = groupDragBase?.lines.get(id)
  if (!base) return
  applyGroupDelta(fromX - base.from.x, fromY - base.from.y)
}

function onResizeNodeStart(id: string): void {
  const node = findNode(doc.value, id)
  if (!node) return
  selection.value = selectSingle('node', id)
  beginDrag()
}

function resizeNode(
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  const node = findNode(doc.value, id)
  if (!node) return
  const box = {
    x: roundCoord(x),
    y: roundCoord(y),
    width: roundCoord(Math.max(MIN_NODE_SIZE, width)),
    height: roundCoord(Math.max(MIN_NODE_SIZE, height)),
  }
  const ref = geometryRefForNode(node)
  adapterFor(ref).resizeBox?.(ref, box)
  pendingNodeSize = { width: box.width, height: box.height }
  syncBranchEndsForNode(id)
}

/** 组缩放 / 组旋转结束后，让分支端点重新贴合几何。 */
function syncAfterGroupTransform(): void {
  syncBranchEndsForNodes(new Set(selection.value.nodes))
  for (const id of selection.value.lines) {
    syncBranchesForSource('line', id)
    syncBranchEndsForLine(id)
  }
  syncEdgeBranchLines(new Set(selection.value.lines))
  for (const id of transformableEdgeIds(doc.value, selection.value)) {
    syncBranchesForSource('edge', id)
    syncEdgeJunctionBranches(id)
  }
}

/** 组缩放：每次移动都从起始快照重新计算，避免误差累积。 */
function onGroupResizeStart(): void {
  beginDrag()
  groupResizeSource = cloneMap(doc.value)
  groupResizeIndex = indexSelectionSource(groupResizeSource)
  groupResizeRefs = transformableGeometryRefs(doc.value, selection.value)
}

function resizeGroup(scale: number, anchorX: number, anchorY: number): void {
  const source = groupResizeSource
  if (!source) return
  restoreSelectionGeometry(
    source,
    doc.value,
    selection.value,
    groupResizeIndex ?? undefined,
  )
  scaleSelection(
    doc.value,
    selection.value,
    scale,
    { x: anchorX, y: anchorY },
    groupResizeRefs,
  )
  syncAfterGroupTransform()
}

function onGroupRotateStart(): void {
  beginDrag()
  groupRotateSource = cloneMap(doc.value)
  groupRotateIndex = indexSelectionSource(groupRotateSource)
  groupRotateRefs = transformableGeometryRefs(doc.value, selection.value)
  const bounds = selectionBounds(doc.value, selection.value)
  groupRotateCenter = bounds
    ? {
        x: (bounds.minX + bounds.maxX) / 2,
        y: (bounds.minY + bounds.maxY) / 2,
      }
    : null
}

function rotateGroup(delta: number): void {
  const source = groupRotateSource
  const center = groupRotateCenter
  if (!source || !center) return
  restoreSelectionGeometry(
    source,
    doc.value,
    selection.value,
    groupRotateIndex ?? undefined,
  )
  rotateSelection(
    doc.value,
    selection.value,
    delta,
    center,
    groupRotateRefs,
  )
  syncAfterGroupTransform()
}

function endGroupRotate(): void {
  groupRotateSource = null
  groupRotateCenter = null
  endDrag()
}

function endGroupResize(): void {
  groupResizeSource = null
  endDrag()
}

function cancelDrag(): void {
  const before = dragBefore
  dragBefore = null
  groupDragBase = null
  groupResizeSource = null
  groupResizeIndex = null
  groupResizeRefs = []
  groupRotateSource = null
  groupRotateIndex = null
  groupRotateRefs = []
  groupRotateCenter = null
  nodeRotateBase = null
  lineRotateBase = null
  edgeRotateBase = null
  measurementRotateBase = null
  pendingNodeSize = null
  if (before) doc.value = before
}

function endDrag(): void {
  const before = dragBefore
  dragBefore = null
  groupDragBase = null
  groupResizeSource = null
  groupResizeIndex = null
  groupResizeRefs = []
  groupRotateSource = null
  groupRotateIndex = null
  groupRotateRefs = []
  groupRotateCenter = null
  nodeRotateBase = null
  lineRotateBase = null
  edgeRotateBase = null
  measurementRotateBase = null
  commitGroup(before)
  if (pendingNodeSize) {
    rememberNodeSize(pendingNodeSize.width, pendingNodeSize.height)
    pendingNodeSize = null
  }
}

/** 文字拖动：整段拖动算一步撤销，只改偏移。 */
function onTextDragStart(): void {
  beginDrag()
}

function moveText(
  target: 'node' | 'line',
  id: string,
  key: NodeTextKey | 'line' | number,
  x: number,
  y: number,
): void {
  if (target === 'node') {
    const node = findNode(doc.value, id)
    if (!node) return
    const styles = { ...(node.textStyles ?? {}) }
    const textKey = key as NodeTextKey
    styles[textKey] = { ...(styles[textKey] ?? {}), offset: { x, y } }
    node.textStyles = styles
    return
  }
  const line = findLine(doc.value, id)
  if (!line) return
  if (key === 'line') {
    line.textStyle = { ...(line.textStyle ?? {}), offset: { x, y } }
    return
  }
  const labels = [...(line.labels ?? [])]
  const entry = labels[key as number]
  if (!entry) return
  labels[key as number] = { ...entry, offset: { x, y } }
  line.labels = labels
}

/** 字号改到统一范围（地图坐标）。 */
function updateTextSize(
  target: 'node' | 'line',
  id: string,
  key: NodeTextKey | 'line' | number,
  size: number,
): void {
  const fallback =
    key === 'line'
      ? TEXT_SIZE_DEFAULTS.line
      : TEXT_SIZE_DEFAULTS[key as NodeTextKey]
  const value = Math.round(clampTextSize(size, fallback) * 10) / 10
  if (target === 'node') {
    const node = findNode(doc.value, id)
    if (!node) return
    const styles = { ...(node.textStyles ?? {}) }
    const textKey = key as NodeTextKey
    styles[textKey] = { ...(styles[textKey] ?? {}), fontSize: value }
    node.textStyles = styles
    return
  }
  const line = findLine(doc.value, id)
  if (!line) return
  if (key === 'line') {
    line.textStyle = { ...(line.textStyle ?? {}), fontSize: value }
    return
  }
  const labels = [...(line.labels ?? [])]
  const entry = labels[key as number]
  if (!entry) return
  labels[key as number] = { ...entry, fontSize: value }
  line.labels = labels
}

/** 复位文字位置：只删偏移，保留字号。 */
function resetTextPosition(
  target: 'node' | 'line',
  id: string,
  key: NodeTextKey | 'line' | number,
): void {
  transact(() => {
    if (target === 'node') {
      const style = findNode(doc.value, id)?.textStyles?.[key as NodeTextKey]
      if (style) delete style.offset
      return
    }
    const line = findLine(doc.value, id)
    if (!line) return
    if (key === 'line') {
      if (line.textStyle) delete line.textStyle.offset
      return
    }
    const entry = line.labels?.[key as number]
    if (entry) delete entry.offset
  })
}

/** 整条线的名称（直线 / 贝塞尔 / 正交）。 */
function updateLineLabel(id: string, text: string): void {
  const line = findLine(doc.value, id)
  if (!line) return
  line.label = text
}

/** 折线某一段的名称。 */
function updateLineSegmentLabel(id: string, index: number, text: string): void {
  const line = findLine(doc.value, id)
  if (!line) return
  const labels = [...(line.labels ?? [])]
  labels[index] = { ...(labels[index] ?? { text: '' }), text }
  line.labels = labels
}

function onControlDragStart(edgeId: string): void {
  if (!findEdge(doc.value, edgeId)) return
  selection.value = selectSingle('edge', edgeId)
  beginDrag()
}

function onLineDragStart(lineId: string): void {
  if (!findLine(doc.value, lineId)) return
  selection.value = selectSingle('line', lineId)
  beginDrag()
}

function moveLineEndpoint(
  lineId: string,
  end: 'from' | 'to',
  x: number,
  y: number,
): void {
  const line = findLine(doc.value, lineId)
  if (!line) return
  const structured = edgeBranchOfLine(lineId)
  if (structured) {
    if (end === 'from') {
      // 分支起点属于连接点，不能拖走。
      const point = junctionPoint(structured.edge, structured.junction)
      if (point) line.from = { ...point }
      return
    }
    const bound = findBranchTarget(
      { x, y },
      structured.edge.id,
      structured.junction.pointIdx,
    )
    if (!bound) return
    line.to = { ...bound.point }
    structured.branch.target = bound.target
    return
  }
  if (end === 'to') detachBranchEnd(line)
  line[end].x = x
  line[end].y = y
  syncBranchEndsForLine(lineId)
}

function moveLineWidth(lineId: string, width: number): void {
  const line = findLine(doc.value, lineId)
  if (!line) return
  line.width = roundCoord(Math.max(1, width))
}

function moveControlPoint(edgeId: string, index: number, x: number, y: number): void {
  const edge = findEdge(doc.value, edgeId)
  if (!edge) return
  const point = edge.route.points[index]
  if (!point) return
  point.x = x
  point.y = y
  syncBranchesForSource('edge', edgeId)
  syncEdgeJunctionBranches(edgeId)
}

/** 独立线条的控制点：与连线共用同一套拖拽事件与撤销分组。 */
function onLineControlDragStart(
  lineId: string,
  _index: number,
): void {
  if (!findLine(doc.value, lineId)) return
  selection.value = selectSingle('line', lineId)
  beginDrag()
}

function moveLineControlPoint(
  lineId: string,
  index: number,
  x: number,
  y: number,
): void {
  const line = findLine(doc.value, lineId)
  if (!line) return
  const point = line.route.points[index]
  if (!point) return
  point.x = x
  point.y = y
  syncBranchesForSource('line', lineId)
  syncBranchEndsForLine(lineId)
}

function selectRoutePoint(
  target: 'edge' | 'line',
  id: string,
  index: number,
): void {
  const route =
    target === 'edge'
      ? findEdge(doc.value, id)?.route
      : findLine(doc.value, id)?.route
  if (!route || !route.points[index]) return
  if (route.type !== 'polyline' && route.type !== 'orthogonal') return
  selectedRoutePoint.value = { target, id, index }
}

function distanceToSegment(
  point: Point,
  a: Point,
  b: Point,
): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSq = dx * dx + dy * dy
  if (lengthSq === 0) return Math.hypot(point.x - a.x, point.y - a.y)
  const t = Math.max(
    0,
    Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq),
  )
  return Math.hypot(point.x - (a.x + dx * t), point.y - (a.y + dy * t))
}

function detachBranchLine(line: MapLine): boolean {
  const props = line.props
  if (!props || props.branchTarget === undefined || props.branchFrom === undefined) {
    return false
  }
  delete line.role
  delete props.branchFrom
  delete props.branchTarget
  delete props.branchIndex
  if (Object.keys(props).length === 0) delete line.props
  return true
}

function branchSourceOf(
  line: MapLine,
): { target: 'edge' | 'line'; id: string; index: number } | null {
  const props = line.props
  if (!props) return null
  const target =
    props.branchTarget === 'edge' || props.branchTarget === 'line'
      ? props.branchTarget
      : null
  const id = typeof props.branchFrom === 'string' ? props.branchFrom : null
  const index =
    typeof props.branchIndex === 'number' ? props.branchIndex : null
  if (!target || !id || index === null) return null
  return { target, id, index }
}

function sourceRoutePoint(
  target: 'edge' | 'line',
  id: string,
  index: number,
): Point | null {
  const route =
    target === 'edge'
      ? findEdge(doc.value, id)?.route
      : findLine(doc.value, id)?.route
  return route?.points[index] ?? null
}

interface BranchEnd {
  type: 'node' | 'line'
  id: string
  end?: 'from' | 'to'
  index?: number
}

function branchEndOf(line: MapLine): BranchEnd | null {
  const props = line.props
  if (!props) return null
  const type =
    props.branchToType === 'node' || props.branchToType === 'line'
      ? props.branchToType
      : null
  const id =
    typeof props.branchToId === 'string' ? props.branchToId : null
  const end =
    props.branchToEnd === 'from' || props.branchToEnd === 'to'
      ? props.branchToEnd
      : undefined
  const index =
    typeof props.branchToIndex === 'number' ? props.branchToIndex : undefined
  if (!type || !id) return null
  return { type, id, end, index }
}

function detachBranchEnd(line: MapLine): boolean {
  const props = line.props
  if (!props || props.branchToId === undefined) return false
  delete props.branchToType
  delete props.branchToId
  delete props.branchToEnd
  delete props.branchToIndex
  if (Object.keys(props).length === 0) delete line.props
  return true
}

/** 面节点的分支/线条落点：逻辑目标仍是节点，几何落点走真实边界。 */
function nodeAttachmentPoint(node: MapNode, reference: Point): Point {
  const ref = geometryRefForNode(node)
  const adapter = adapterFor(ref)
  if (adapter.renderMode?.(ref) !== 'polygon') {
    return { x: node.x, y: node.y }
  }
  const direction = { x: reference.x - node.x, y: reference.y - node.y }
  return adapter.boundaryPoint?.(ref, direction) ?? { x: node.x, y: node.y }
}

function syncBranchEndsForNodes(nodeIds: Set<string>): void {
  if (nodeIds.size === 0) return
  const nodesById = new Map(doc.value.nodes.map((node) => [node.id, node]))
  const linesById = new Map(doc.value.lines.map((line) => [line.id, line]))
  for (const line of doc.value.lines) {
    const end = branchEndOf(line)
    if (end?.type !== 'node' || !nodeIds.has(end.id)) continue
    const node = nodesById.get(end.id)
    if (node) {
      const reference =
        line.route.points[line.route.points.length - 1] ?? line.from
      line.to = nodeAttachmentPoint(node, reference)
    }
  }
  for (const edge of doc.value.edges) {
    for (const junction of edge.junctions ?? []) {
      for (const branch of junction.branches) {
        if (branch.target.type !== 'node' || !nodeIds.has(branch.target.id)) {
          continue
        }
        const node = nodesById.get(branch.target.id)
        const line = linesById.get(branch.lineId)
        if (node && line) {
          const reference =
            line.route.points[line.route.points.length - 1] ?? line.from
          line.to = nodeAttachmentPoint(node, reference)
        }
      }
    }
  }
}

function syncBranchEndsForNode(nodeId: string): void {
  syncBranchEndsForNodes(new Set([nodeId]))
}

function syncBranchEndsForLine(lineId: string): void {
  const target = findLine(doc.value, lineId)
  if (!target) return
  for (const line of doc.value.lines) {
    const end = branchEndOf(line)
    if (end?.type !== 'line' || end.id !== lineId) continue
    if (end.end) {
      line.to = { ...target[end.end] }
      continue
    }
    if (end.index !== undefined) {
      const point = target.route.points[end.index]
      if (point) line.to = { ...point }
      else detachBranchEnd(line)
    }
  }
}

/** 目标线条插入路线点时，把绑定到该线条角点的分支索引一起后移。 */
function shiftBranchTargetIndices(
  lineId: string,
  fromIndex: number,
  delta: number,
): void {
  for (const line of doc.value.lines) {
    const end = branchEndOf(line)
    if (end?.type !== 'line' || end.id !== lineId) continue
    if (end.index !== undefined && end.index >= fromIndex && line.props) {
      line.props.branchToIndex = end.index + delta
    }
  }
}

/** 目标线条删除角点：命中则解除绑定，之后的角点索引前移。 */
function handleDeletedTargetPoint(lineId: string, index: number): number {
  let detached = 0
  for (const line of doc.value.lines) {
    const end = branchEndOf(line)
    if (end?.type !== 'line' || end.id !== lineId) continue
    if (end.index === undefined) continue
    if (end.index === index) {
      if (detachBranchEnd(line)) detached += 1
    } else if (end.index > index && line.props) {
      line.props.branchToIndex = end.index - 1
    }
  }
  return detached
}

/** 目标线条路线类型变化：角点索引失效，只解除角点绑定，保留端点绑定。 */
function detachBranchCornerEndsForLine(lineId: string): number {
  let detached = 0
  for (const line of doc.value.lines) {
    const props = line.props
    if (
      props?.branchToType !== 'line' ||
      props.branchToId !== lineId ||
      typeof props.branchToIndex !== 'number'
    ) {
      continue
    }
    if (detachBranchEnd(line)) detached += 1
  }
  return detached
}

function detachBranchEndsForNode(nodeId: string): number {
  let detached = 0
  for (const line of doc.value.lines) {
    const end = branchEndOf(line)
    if (end?.type === 'node' && end.id === nodeId) {
      if (detachBranchEnd(line)) detached += 1
    }
  }
  return detached
}

function detachBranchEndsForLine(lineId: string): number {
  let detached = 0
  for (const line of doc.value.lines) {
    const end = branchEndOf(line)
    if (end?.type === 'line' && end.id === lineId) {
      if (detachBranchEnd(line)) detached += 1
    }
  }
  return detached
}

/** Bind a newly created branch end to the nearest node / line endpoint / line corner. */
function bindBranchEnd(line: MapLine): boolean {
  const threshold = 18 / Math.max(viewport.value.k, 0.01)
  let best:
    | {
        distance: number
        type: 'node' | 'line'
        id: string
        point: Point
        end?: 'from' | 'to'
        index?: number
      }
    | null = null
  for (const node of doc.value.nodes) {
    const targetPoint = nodeAttachmentPoint(node, line.to)
    const distance = Math.hypot(line.to.x - targetPoint.x, line.to.y - targetPoint.y)
    if (distance > threshold) continue
    if (!best || distance < best.distance) {
      best = { distance, type: 'node', id: node.id, point: targetPoint }
    }
  }
  // 结构化分支线没有可引用的角点拓扑，不把它作为绑定目标。
  const structuredBranchLines = new Set<string>()
  for (const edge of doc.value.edges) {
    for (const junction of edge.junctions ?? []) {
      for (const branch of junction.branches) {
        structuredBranchLines.add(branch.lineId)
      }
    }
  }
  for (const target of doc.value.lines) {
    if (target.id === line.id) continue
    if (structuredBranchLines.has(target.id)) continue
    for (const end of ['from', 'to'] as const) {
      const point = target[end]
      const distance = Math.hypot(line.to.x - point.x, line.to.y - point.y)
      if (distance > threshold) continue
      if (best && best.distance <= distance) continue
      best = {
        distance,
        type: 'line',
        id: target.id,
        point: { x: point.x, y: point.y },
        end,
      }
    }
    for (let index = 0; index < target.route.points.length; index += 1) {
      const point = target.route.points[index]
      const distance = Math.hypot(line.to.x - point.x, line.to.y - point.y)
      if (distance > threshold) continue
      if (best && best.distance <= distance) continue
      best = {
        distance,
        type: 'line',
        id: target.id,
        point: { x: point.x, y: point.y },
        index,
      }
    }
  }
  if (!best) return false
  line.to = { ...best.point }
  const props = { ...(line.props ?? {}) }
  delete props.branchToType
  delete props.branchToId
  delete props.branchToEnd
  delete props.branchToIndex
  line.props = {
    ...props,
    branchToType: best.type,
    branchToId: best.id,
    ...(best.end ? { branchToEnd: best.end } : {}),
    ...(best.index !== undefined ? { branchToIndex: best.index } : {}),
  }
  return true
}

interface BoundBranchTarget {
  target: MapBranchTarget
  point: Point
}

function junctionPoint(
  edge: MapEdge,
  junction: MapEdgeJunction,
): Point | null {
  const point = edge.route.points[junction.pointIdx]
  return point ? { x: point.x, y: point.y } : null
}

/** 分支末端只允许绑定 MapNode 或另一条连线上的 Junction。 */
function findBranchTarget(
  point: Point,
  sourceEdgeId: string,
  sourcePointIdx: number,
): BoundBranchTarget | null {
  const threshold = 18 / Math.max(viewport.value.k, 0.01)
  let best: (BoundBranchTarget & { distance: number }) | null = null
  for (const node of doc.value.nodes) {
    const targetPoint = nodeAttachmentPoint(node, point)
    const distance = Math.hypot(point.x - targetPoint.x, point.y - targetPoint.y)
    if (distance > threshold) continue
    if (best && best.distance <= distance) continue
    best = {
      distance,
      target: { type: 'node', id: node.id },
      point: targetPoint,
    }
  }
  for (const edge of doc.value.edges) {
    for (const junction of edge.junctions ?? []) {
      if (edge.id === sourceEdgeId && junction.pointIdx === sourcePointIdx) {
        continue
      }
      const candidate = junctionPoint(edge, junction)
      if (!candidate) continue
      const distance = Math.hypot(point.x - candidate.x, point.y - candidate.y)
      if (distance > threshold) continue
      if (best && best.distance <= distance) continue
      best = {
        distance,
        target: {
          type: 'junction',
          id: junction.id,
          edgeId: edge.id,
        },
        point: candidate,
      }
    }
  }
  return best ? { target: best.target, point: best.point } : null
}

/** 找到（必要时创建）路线点上的连接点。pointIdx 必须指向 route.points。 */

function edgeBranchOfLine(
  lineId: string,
): { edge: MapEdge; junction: MapEdgeJunction; branch: MapEdgeBranch } | null {
  for (const edge of doc.value.edges) {
    for (const junction of edge.junctions ?? []) {
      const branch = junction.branches.find((item) => item.lineId === lineId)
      if (branch) return { edge, junction, branch }
    }
  }
  return null
}

/**
 * 批量重新钉住被移动的结构化分支线（起点 Junction + 终点目标）。
 * 一次遍历所有连线，避免按线条数量重复扫描整张图。
 */
function syncEdgeBranchLines(lineIds: Set<string>): void {
  if (lineIds.size === 0) return
  const linesById = new Map(doc.value.lines.map((line) => [line.id, line]))
  const nodesById = new Map(doc.value.nodes.map((node) => [node.id, node]))
  const edgesById = new Map(doc.value.edges.map((edge) => [edge.id, edge]))
  for (const edge of doc.value.edges) {
    for (const junction of edge.junctions ?? []) {
      const fromPoint = junctionPoint(edge, junction)
      for (const branch of junction.branches) {
        if (!lineIds.has(branch.lineId)) continue
        const line = linesById.get(branch.lineId)
        if (!line) continue
        if (fromPoint) line.from = { ...fromPoint }
        if (branch.target.type === 'node') {
          const node = nodesById.get(branch.target.id)
          if (node) {
            const reference =
              line.route.points[line.route.points.length - 1] ?? line.from
            line.to = nodeAttachmentPoint(node, reference)
          }
          continue
        }
        const targetEdge = edgesById.get(branch.target.edgeId)
        const targetJunction = targetEdge?.junctions?.find(
          (item) => item.id === branch.target.id,
        )
        if (!targetEdge || !targetJunction) continue
        const targetPoint = junctionPoint(targetEdge, targetJunction)
        if (targetPoint) line.to = { ...targetPoint }
      }
    }
  }
}

function branchLineIdsForEdge(edge: MapEdge): string[] {
  return (edge.junctions ?? []).flatMap((junction) =>
    junction.branches.map((branch) => branch.lineId),
  )
}

/** 删除连线前，收集必须一起消失的分支线条（含指向它连接点的分支）。 */
function collectEdgeCascadeLineIds(edgeId: string): Set<string> {
  const ids = new Set<string>()
  const edge = findEdge(doc.value, edgeId)
  if (edge) {
    for (const lineId of branchLineIdsForEdge(edge)) ids.add(lineId)
  }
  for (const other of doc.value.edges) {
    if (other.id === edgeId) continue
    for (const junction of other.junctions ?? []) {
      for (const branch of junction.branches) {
        if (
          branch.target.type === 'junction' &&
          branch.target.edgeId === edgeId
        ) {
          ids.add(branch.lineId)
        }
      }
    }
  }
  return ids
}

/** 收集绑定到这些节点的分支线条。 */
function collectNodeCascadeLineIds(nodeIds: Set<string>): Set<string> {
  const ids = new Set<string>()
  for (const edge of doc.value.edges) {
    for (const junction of edge.junctions ?? []) {
      for (const branch of junction.branches) {
        if (
          branch.target.type === 'node' &&
          nodeIds.has(branch.target.id)
        ) {
          ids.add(branch.lineId)
        }
      }
    }
  }
  return ids
}

/**
 * 删除不满足条件的结构化分支记录，返回被删除的分支线条 ID。
 * 记录是唯一真源；线条由调用方统一删除。
 */
function pruneEdgeBranches(
  predicate: (
    edge: MapEdge,
    junction: MapEdgeJunction,
    branch: MapEdgeBranch,
  ) => boolean,
): Set<string> {
  const removed = new Set<string>()
  for (const edge of doc.value.edges) {
    for (const junction of edge.junctions ?? []) {
      junction.branches = junction.branches.filter((branch) => {
        const shouldRemove = predicate(edge, junction, branch)
        if (shouldRemove) removed.add(branch.lineId)
        return !shouldRemove
      })
    }
    edge.junctions = (edge.junctions ?? []).filter(
      (junction) => junction.branches.length > 0,
    )
    if (edge.junctions.length === 0) delete edge.junctions
  }
  return removed
}

function removeLinesByIds(ids: Set<string>): number {
  if (ids.size === 0) return 0
  const before = doc.value.lines.length
  doc.value.lines = doc.value.lines.filter((line) => !ids.has(line.id))
  const removed = before - doc.value.lines.length
  if (removed > 0) {
    selection.value = {
      ...selection.value,
      lines: selection.value.lines.filter((id) => !ids.has(id)),
    }
  }
  return removed
}

/** Keep structured branch geometry glued to its junction / target. */
function syncEdgeJunctionBranches(edgeId: string): void {
  const edge = findEdge(doc.value, edgeId)
  if (edge) {
    for (const junction of edge.junctions ?? []) {
      const point = junctionPoint(edge, junction)
      if (!point) continue
      for (const branch of junction.branches) {
        const line = findLine(doc.value, branch.lineId)
        if (line) line.from = { ...point }
      }
    }
  }
  // 其他连线绑到本连线连接点的分支，终点跟随。
  for (const other of doc.value.edges) {
    if (other.id === edgeId) continue
    for (const junction of other.junctions ?? []) {
      for (const branch of junction.branches) {
        if (
          branch.target.type !== 'junction' ||
          branch.target.edgeId !== edgeId
        ) {
          continue
        }
        const targetEdge = findEdge(doc.value, edgeId)
        const targetJunction = targetEdge?.junctions?.find(
          (item) => item.id === branch.target.id,
        )
        if (!targetEdge || !targetJunction) continue
        const point = junctionPoint(targetEdge, targetJunction)
        const line = findLine(doc.value, branch.lineId)
        if (point && line) line.to = { ...point }
      }
    }
  }
}

function shiftEdgeJunctionIndices(
  edgeId: string,
  fromIndex: number,
  delta: number,
): void {
  const edge = findEdge(doc.value, edgeId)
  if (!edge?.junctions) return
  for (const junction of edge.junctions) {
    if (junction.pointIdx >= fromIndex) junction.pointIdx += delta
  }
  edge.junctions.sort((a, b) => a.pointIdx - b.pointIdx)
}

/** 路线点被删除：删掉该连接点及其所有分支，后续索引前移。 */
function removeEdgeJunctionAt(
  edgeId: string,
  pointIdx: number,
): Set<string> {
  const removed = new Set<string>()
  const edge = findEdge(doc.value, edgeId)
  if (!edge?.junctions) return removed
  const removedJunctionIds = new Set<string>()
  const kept: MapEdgeJunction[] = []
  for (const junction of edge.junctions) {
    if (junction.pointIdx === pointIdx) {
      removedJunctionIds.add(junction.id)
      for (const branch of junction.branches) removed.add(branch.lineId)
      continue
    }
    if (junction.pointIdx > pointIdx) junction.pointIdx -= 1
    kept.push(junction)
  }
  if (kept.length > 0) edge.junctions = kept
  else delete edge.junctions
  if (removedJunctionIds.size > 0) {
    // 指向这些连接点的其他连线分支也必须一起删掉。
    for (const lineId of pruneEdgeBranches(
      (_edge, _junction, branch) =>
        branch.target.type === 'junction' &&
        branch.target.edgeId === edgeId &&
        removedJunctionIds.has(branch.target.id),
    )) {
      removed.add(lineId)
    }
  }
  return removed
}

/** 路线形状被整体重置 / 转换：原有连接点全部失效，级联删除分支。 */
function dropEdgeJunctionsForRouteChange(edgeId: string): number {
  const edge = findEdge(doc.value, edgeId)
  if (!edge?.junctions) return 0
  const removed = new Set<string>()
  const removedJunctionIds = new Set<string>()
  for (const junction of edge.junctions) {
    removedJunctionIds.add(junction.id)
    for (const branch of junction.branches) removed.add(branch.lineId)
  }
  delete edge.junctions
  for (const lineId of pruneEdgeBranches(
    (_edge, _junction, branch) =>
      branch.target.type === 'junction' &&
      branch.target.edgeId === edgeId &&
      removedJunctionIds.has(branch.target.id),
  )) {
    removed.add(lineId)
  }
  return removeLinesByIds(removed)
}

function detachBranchesForSource(
  target: 'edge' | 'line',
  id: string,
): number {
  let detached = 0
  for (const line of doc.value.lines) {
    const source = branchSourceOf(line)
    if (source?.target !== target || source.id !== id) continue
    if (detachBranchLine(line)) detached += 1
  }
  return detached
}

/** Keep branch starts glued to the source route point. */
function syncBranchesForSource(target: 'edge' | 'line', id: string): void {
  for (const line of doc.value.lines) {
    const source = branchSourceOf(line)
    if (source?.target !== target || source.id !== id) continue
    const point = sourceRoutePoint(target, id, source.index)
    if (point) line.from = { x: point.x, y: point.y }
    else detachBranchLine(line)
  }
}

function shiftBranchIndices(
  target: 'edge' | 'line',
  id: string,
  fromIndex: number,
  delta: number,
): void {
  for (const line of doc.value.lines) {
    const source = branchSourceOf(line)
    if (source?.target !== target || source.id !== id) continue
    if (source.index >= fromIndex && line.props) {
      line.props.branchIndex = source.index + delta
    }
  }
}

function handleDeletedSourcePoint(
  target: 'edge' | 'line',
  id: string,
  index: number,
): number {
  let detached = 0
  for (const line of doc.value.lines) {
    const source = branchSourceOf(line)
    if (source?.target !== target || source.id !== id) continue
    if (source.index === index) {
      if (detachBranchLine(line)) detached += 1
    } else if (source.index > index && line.props) {
      line.props.branchIndex = source.index - 1
    }
  }
  return detached
}

function startBranch(
  target: 'edge' | 'line',
  id: string,
  index: number,
  x: number,
  y: number,
): void {
  if (mode.value !== 'line') setMode('line')
  // 分支一旦开始，源角点不再是「待删除的选中角点」，避免 Delete 误删连接点。
  selectedRoutePoint.value = null
  if (target === 'edge') {
    const edge = findEdge(doc.value, id)
    const point = edge?.route.points[index]
    if (!edge || !point) {
      addToast('该位置无法建立连接点', 'warning')
      return
    }
    branchDraftSource.value = { target, id, index }
    lineDraftPoints.value = [{ x: roundCoord(point.x), y: roundCoord(point.y) }]
  } else {
    branchDraftSource.value = { target, id, index }
    lineDraftPoints.value = [{ x: roundCoord(x), y: roundCoord(y) }]
  }
  addToast(
    target === 'edge'
      ? '从连线连接点画分支：左键追加，右键结束，双击闭合，Esc 放弃最后一点'
      : '从连接点画分支：左键追加，右键结束，双击闭合，Esc 放弃最后一点',
    'info',
  )
}

function insertPathPoint(
  target: 'edge' | 'line',
  id: string,
  x: number,
  y: number,
  silent = false,
): number | null {
  const item =
    target === 'edge' ? findEdge(doc.value, id) : findLine(doc.value, id)
  if (!item) return null
  const route = item.route
  if (route.type === 'bezier') {
    if (!silent) addToast('贝塞尔曲线的控制柄不能作为角点插入', 'warning')
    return null
  }
  let from: Point
  let to: Point
  if (target === 'edge') {
    const edge = item as MapEdge
    const fromNode = findNode(doc.value, edge.from)
    const toNode = findNode(doc.value, edge.to)
    if (!fromNode || !toNode) return null
    from = fromNode
    to = toNode
  } else {
    const line = item as MapLine
    from = line.from
    to = line.to
  }
  const vertices = [from, ...route.points, to]
  let insertIndex = 0
  let bestDistance = Number.POSITIVE_INFINITY
  for (let index = 0; index < vertices.length - 1; index += 1) {
    const distance = distanceToSegment(
      { x, y },
      vertices[index],
      vertices[index + 1],
    )
    if (distance < bestDistance) {
      bestDistance = distance
      insertIndex = index
    }
  }
  transact(() => {
    if (route.type === 'straight') route.type = 'polyline'
    shiftBranchIndices(target, id, insertIndex, 1)
    if (target === 'edge') {
      shiftEdgeJunctionIndices(id, insertIndex, 1)
    } else {
      shiftBranchTargetIndices(id, insertIndex, 1)
    }
    route.points.splice(insertIndex, 0, {
      x: roundCoord(x),
      y: roundCoord(y),
    })
  })
  selectedRoutePoint.value = { target, id, index: insertIndex }
  if (!silent) addToast('已插入连接点，可拖动或按 Delete 删除', 'success')
  return insertIndex
}

function branchAtPath(
  target: 'edge' | 'line',
  id: string,
  x: number,
  y: number,
): void {
  const index = insertPathPoint(target, id, x, y, true)
  if (index === null) return
  const point = sourceRoutePoint(target, id, index)
  if (!point) return
  startBranch(target, id, index, point.x, point.y)
}

/**
 * Delete only the selected corner, then let the neighbouring points connect.
 * Endpoints are owned by nodes / line ends, so only route waypoints are eligible.
 */
function deleteSelectedRoutePoint(): boolean {
  const selected = selectedRoutePoint.value
  if (!selected) return false
  const route =
    selected.target === 'edge'
      ? findEdge(doc.value, selected.id)?.route
      : findLine(doc.value, selected.id)?.route
  if (!route || !route.points[selected.index]) return false
  const targetId = selected.id
  const target = selected.target
  let detached = 0
  let removedBranches = 0
  transact(() => {
    const currentRoute =
      target === 'edge'
        ? findEdge(doc.value, targetId)?.route
        : findLine(doc.value, targetId)?.route
    if (!currentRoute) return
    if (target === 'edge') {
      // 连接点归属的路线点即将消失：连带删除它的分支，不能留下悬空引用。
      removedBranches = removeLinesByIds(
        removeEdgeJunctionAt(targetId, selected.index),
      )
    }
    detached += handleDeletedTargetPoint(targetId, selected.index)
    currentRoute.points.splice(selected.index, 1)
    detached += handleDeletedSourcePoint(target, targetId, selected.index)
    if (currentRoute.type === 'polyline' && currentRoute.points.length === 0) {
      currentRoute.type = 'straight'
    }
  })
  selectedRoutePoint.value = null
  addToast(
    removedBranches > 0
      ? `已删除角点及其 ${removedBranches} 条分支`
      : detached > 0
        ? `已删除角点，${detached} 条分支已脱离为独立线条`
        : '已删除角点，前后点已直接连接',
    'success',
  )
  return true
}

/** 批量切换路线类型：每条对象各自做一次形状转换，全部记为一步。 */
function setRouteType(
  target: 'edge' | 'line',
  ids: string[],
  type: RouteType,
): void {
  let changed = 0
  let removedBranches = 0
  let detachedBranches = 0
  transact(() => {
    for (const id of ids) {
      const item =
        target === 'edge' ? findEdge(doc.value, id) : findLine(doc.value, id)
      if (!item || item.route.type === type) continue
      const from =
        target === 'edge'
          ? findNode(doc.value, (item as MapEdge).from)
          : (item as MapLine).from
      const to =
        target === 'edge'
          ? findNode(doc.value, (item as MapEdge).to)
          : (item as MapLine).to
      if (!from || !to) continue
      item.route = convertRoute(item.route, type, from, to)
      if (target === 'edge') {
        removedBranches += dropEdgeJunctionsForRouteChange(id)
      } else {
        detachBranchesForSource(target, id)
        detachedBranches += detachBranchCornerEndsForLine(id)
      }
      changed += 1
    }
  })
  if (changed === 0) return
  if (
    selectedRoutePoint.value?.target === target &&
    ids.includes(selectedRoutePoint.value.id)
  ) {
    selectedRoutePoint.value = null
  }
  const suffix =
    removedBranches > 0
      ? `，${removedBranches} 条分支因连接点失效已删除`
      : detachedBranches > 0
        ? `，${detachedBranches} 条分支的角点绑定已解除`
        : ''
  addToast(`路线已切换为${ROUTE_NAMES[type]}${suffix}`, 'success')
}

/** 批量重置路线形状。 */
function resetRoute(target: 'edge' | 'line', ids: string[]): void {
  let changed = 0
  let removedBranches = 0
  let detachedBranches = 0
  transact(() => {
    for (const id of ids) {
      const item =
        target === 'edge' ? findEdge(doc.value, id) : findLine(doc.value, id)
      if (!item) continue
      const from =
        target === 'edge'
          ? findNode(doc.value, (item as MapEdge).from)
          : (item as MapLine).from
      const to =
        target === 'edge'
          ? findNode(doc.value, (item as MapEdge).to)
          : (item as MapLine).to
      if (!from || !to) continue
      item.route = defaultRoute(item.route.type, from, to)
      if (target === 'edge') {
        removedBranches += dropEdgeJunctionsForRouteChange(id)
      } else {
        detachBranchesForSource(target, id)
        detachedBranches += detachBranchCornerEndsForLine(id)
      }
      changed += 1
    }
  })
  if (changed === 0) return
  if (
    selectedRoutePoint.value?.target === target &&
    ids.includes(selectedRoutePoint.value.id)
  ) {
    selectedRoutePoint.value = null
  }
  const suffix =
    removedBranches > 0
      ? `，${removedBranches} 条分支因连接点失效已删除`
      : detachedBranches > 0
        ? `，${detachedBranches} 条分支的角点绑定已解除`
        : ''
  addToast(`已重置路线形状${suffix}`, 'success')
}

function requestNewMap(): void {
  openDialog({
    title: '新建空白地图？',
    message: '当前地图的节点、连接和标题会被清空。此操作可以撤销。',
    confirmText: '清空并新建',
    cancelText: '取消',
    tone: 'danger',
    onConfirm: createNewMap,
  })
}

function createNewMap(): void {
  transact(() => {
    doc.value = createEmptyMap()
  })
  selection.value = emptySelection()
  connectStartId.value = null
  mode.value = 'select'
  sidebarTab.value = 'inspector'
  backgroundEditable.value = false
  backgroundImage.value = null
  photoRegistration.value = null
  photoSourceDataUrl.value = ''
  photoFingerprint.value = null
  selectedCandidateIds.value = []
  selectedRoutePoint.value = null
  branchDraftSource.value = null
  saveStoredBackground(null)
  candidates.value = []
  candidateError.value = ''
  nextTick(() => canvasRef.value?.fitView())
  addToast('已新建空白地图', 'success')
}

function onAreaPointStart(nodeId: string): void {
  if (!findNode(doc.value, nodeId)) return
  beginDrag()
}

function onAreaPointMove(nodeId: string, index: number, x: number, y: number): void {
  const node = findNode(doc.value, nodeId)
  if (!node) return
  const ref = geometryRefForNode(node)
  adapterFor(ref).moveVertex?.(ref, index, { x, y })
  syncBranchEndsForNode(nodeId)
}

function openValidation(): void {
  commitPendingFieldEdit()
  refreshValidation()
  sidebarTab.value = 'validation'
  if (mode.value === 'measure') setMode('select')
  if (errorCount.value === 0 && warningCount.value === 0) {
    addToast('结构校验通过', 'success')
  } else if (errorCount.value > 0) {
    addToast(
      `发现 ${errorCount.value} 个错误、${warningCount.value} 个警告`,
      'warning',
    )
  }
}

function showImportErrors(errors: string[]): void {
  const details = errors.slice(0, 20)
  if (errors.length > details.length) {
    details.push(`…另有 ${errors.length - details.length} 条错误未显示`)
  }
  openDialog({
    title: '导入失败',
    message: '文件没有被载入，当前地图保持不变。请修正以下问题后重试：',
    details,
    confirmText: '知道了',
    cancelText: null,
    tone: 'default',
  })
}

function triggerMapImport(): void {
  importMenuOpen.value = false
  mapFileInputRef.value?.click()
}

function triggerBackgroundImport(): void {
  importMenuOpen.value = false
  backgroundFileInputRef.value?.click()
}

async function onMapFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (file.name.toLowerCase().endsWith('.zip')) {
    await importZipFile(file)
    return
  }
  await importJsonFile(file)
}

async function importJsonFile(file: File): Promise<void> {
  let text: string
  try {
    text = await file.text()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    openDialog({ title: '读取文件失败', message, confirmText: '知道了', cancelText: null })
    addToast('导入失败，当前地图未改变', 'error')
    return
  }
  applyImportedMap(text)
}

/**
 * zip 导入 = 「完整项目」：地图 + 底图 + 底图元数据全部先在内存里解析好，
 * 任何一步失败都不动当前文档，成功后一次性应用。
 */
async function importZipFile(file: File): Promise<void> {
  let contents: Awaited<ReturnType<typeof readArchive>>
  try {
    contents = await readArchive(file)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    addToast(`导入 zip 失败：${message}`, 'error')
    return
  }

  const result = parseMapJson(contents.mapText)
  if (!result.ok) {
    showImportErrors(result.errors)
    addToast('导入失败，当前地图与底图均未改变', 'error')
    return
  }

  // zip 就是完整项目：没有图片 = 这个项目没有底图，所以一并清空。
  let background: BackgroundImage | null = null
  if (contents.background) {
    try {
      background = await toBackgroundImage(contents.background)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      addToast(`导入失败：zip 里的底图无法读取（${message}），当前地图未改变`, 'error')
      return
    }
  }

  applyProject(result.map, {
    background,
    warnings: [...contents.warnings, ...result.warnings],
  })
}

/** 把 zip 里的底图条目还原成编辑器状态（缺元数据时退回自然尺寸、0,0）。 */
async function toBackgroundImage(
  entry: ArchiveBackgroundEntry,
): Promise<BackgroundImage> {
  const natural = await readImageSize(entry.dataUrl)
  const meta = entry.meta
  if (!meta) {
    return {
      dataUrl: entry.dataUrl,
      width: natural.width,
      height: natural.height,
      name: entry.fileName,
    }
  }
  return {
    dataUrl: entry.dataUrl,
    x: meta.x,
    y: meta.y,
    width: meta.width,
    height: meta.height,
    name: meta.name || entry.fileName,
    opacity: meta.opacity,
    saturation: meta.saturation,
    rotation: meta.rotation,
    ...(meta.pixelated ? { pixelated: true } : {}),
  }
}

function applyImportedMap(text: string): void {
  const result = parseMapJson(text)
  if (!result.ok) {
    showImportErrors(result.errors)
    addToast('导入失败，当前地图未改变', 'error')
    return
  }
  // 纯 JSON 只替换地图，不动底图。
  applyProject(result.map, { warnings: result.warnings })
}

function applyProject(
  imported: BoardMap,
  options: { background?: BackgroundImage | null; warnings?: string[] },
): void {
  const clearsBackground =
    options.background === null && backgroundImage.value !== null
  transact(() => {
    doc.value = imported
  })
  if (options.background !== undefined) {
    backgroundImage.value = options.background
    backgroundEditable.value = false
    photoRegistration.value = null
    photoSourceDataUrl.value = ''
    photoFingerprint.value = null
    candidates.value = []
    candidateError.value = ''
    reportBackgroundSave(saveStoredBackground(options.background))
  }
  candidates.value = []
  candidateError.value = ''
  classAliases.value = {}
  selection.value = emptySelection()
  connectStartId.value = null
  mode.value = 'select'
  sidebarTab.value = 'inspector'
  measurePending.value = []
  backgroundEditable.value = false
  nextTick(() => canvasRef.value?.fitView())

  const backgroundState =
    options.background === undefined
      ? ''
      : options.background
        ? '，已恢复底图'
        : clearsBackground
          ? '，已清除原底图'
          : ''
  addToast(
    `导入成功：${imported.nodes.length} 个节点、${imported.edges.length} 条连接${backgroundState}`,
    'success',
  )
  // 未知字段等提示最多弹 3 条，避免一次导入刷满屏幕。
  const warnings = options.warnings ?? []
  for (const warning of warnings.slice(0, 3)) addToast(warning, 'warning')
  if (warnings.length > 3) {
    addToast(`…另有 ${warnings.length - 3} 条导入提示`, 'info')
  }
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function exportMap(): Promise<void> {
  refreshValidation()
  const map = cloneMap(doc.value)
  map.updatedAt = nowIso()
  doc.value.updatedAt = map.updatedAt
  const json = serializeMap(map)

  if (backgroundImage.value) {
    try {
      const blob = await exportZip(json, backgroundImage.value)
      downloadBlob(blob, `${safeFilename(map.title).replace(/\.json$/i, '')}.zip`)
    } catch (error) {
      addToast(
        `导出失败：${error instanceof Error ? error.message : String(error)}`,
        'error',
      )
      return
    }
  } else {
    downloadBlob(new Blob([json], { type: 'application/json;charset=utf-8' }), safeFilename(map.title))
  }

  if (errorCount.value > 0) {
    addToast(
      backgroundImage.value
        ? `已导出 zip（含 ${errorCount.value} 个结构错误，仍可再次导入）`
        : `已导出 JSON（包含 ${errorCount.value} 个结构错误，仍可再次导入）`,
      'warning',
    )
  } else {
    addToast(
      backgroundImage.value ? '已导出 zip（地图 + 底图）' : '已导出地图 JSON',
      'success',
    )
  }
}

async function onBackgroundFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (!resolveImageType(file.name, file.type)) {
    addToast(
      `不支持的图片格式：${file.name}（请用 PNG / JPEG / WebP / GIF / BMP / SVG）`,
      'error',
    )
    return
  }
  try {
    const dataUrl = await readFileAsDataUrl(file)
    const { width, height } = await readImageSize(dataUrl)
    pendingPhoto.value = {
      dataUrl,
      name: file.name,
      width,
      height,
    }
    importMenuOpen.value = false
    photoDialogOpen.value = true
  } catch (error) {
    addToast(
      `导入底图失败：${error instanceof Error ? error.message : String(error)}`,
      'error',
    )
  }
}

function closePhotoDialog(): void {
  photoDialogOpen.value = false
  pendingPhoto.value = null
}

function applyRawBackground(payload: {
  dataUrl: string
  width: number
  height: number
  name: string
  sourceDataUrl: string
}): void {
  backgroundImage.value = {
    dataUrl: payload.dataUrl,
    width: payload.width,
    height: payload.height,
    name: payload.name,
  }
  photoRegistration.value = null
  photoSourceDataUrl.value = ''
  photoFingerprint.value = null
  candidates.value = []
  candidateError.value = ''
  classAliases.value = {}
  backgroundEditable.value = false
  pendingPhoto.value = null
  photoDialogOpen.value = false
  sidebarTab.value = 'background'
  const error = saveStoredBackground(backgroundImage.value)
  reportBackgroundSave(error)
  nextTick(() => canvasRef.value?.fitView())
  if (!error) addToast(`已导入底图：${payload.name}`, 'success')
}

function clearBackground(): void {
  backgroundImage.value = null
  backgroundEditable.value = false
  candidates.value = []
  candidateError.value = ''
  photoRegistration.value = null
  photoSourceDataUrl.value = ''
  photoFingerprint.value = null
  classAliases.value = {}
  saveStoredBackground(null)
  addToast('已移除底图', 'info')
}

function openPhotoDialog(): void {
  commitPendingFieldEdit()
  importMenuOpen.value = false
  photoDialogOpen.value = true
}

function onPhotoApplied(payload: {
  dataUrl: string
  width: number
  height: number
  name: string
  sourceDataUrl: string
  fingerprint: SourceFingerprint
  registration: PhotoRegistration
}): void {
  const previousFingerprint = photoFingerprint.value
  backgroundImage.value = {
    dataUrl: payload.dataUrl,
    x: 0,
    y: 0,
    width: payload.width,
    height: payload.height,
    name: payload.name,
  }
  photoRegistration.value = payload.registration
  photoSourceDataUrl.value = payload.sourceDataUrl
  photoFingerprint.value = payload.fingerprint
  pendingPhoto.value = null
  candidates.value = []
  candidateError.value = ''
  backgroundEditable.value = false
  photoDialogOpen.value = false
  sidebarTab.value = 'background'
  reportBackgroundSave(saveStoredBackground(backgroundImage.value))
  nextTick(() => canvasRef.value?.fitView())
  const samePhoto =
    previousFingerprint?.sha256 &&
    payload.fingerprint.sha256 &&
    previousFingerprint.sha256 === payload.fingerprint.sha256
  addToast(
    samePhoto
      ? '照片已重新校正（与 Profile 记录的来源相同），现有对象位置保持不变'
      : '照片已校正并设为底图，接下来可以提取元素',
    'success',
  )
}

async function runCandidateExtraction(): Promise<void> {
  const background = backgroundImage.value
  if (!background || candidateExtracting.value) {
    if (!background) addToast('请先导入底图或从照片校正底图', 'warning')
    return
  }
  if (!extractElements.value && !extractPaths.value) {
    addToast('至少选择“封闭元素”或“开放路径”', 'warning')
    return
  }
  if (extractElements.value && extractShapes.value.length === 0) {
    addToast('至少选择一种要提取的形状', 'warning')
    return
  }
  candidateExtracting.value = true
  candidateError.value = ''
  try {
    const cv = await loadOpenCv()
    const detected = await detectCandidates(
      background.dataUrl,
      background,
      cv as unknown as Record<string, any>,
      colorSegmentationEnabled.value,
      extractShapes.value,
      extractElements.value,
      extractPaths.value,
    )
    candidates.value = detected
    candidateFilters.value = {
      ...candidateFilters.value,
      kinds: [
        ...(extractElements.value ? (['element'] as const) : []),
        ...(extractPaths.value ? (['path'] as const) : []),
      ],
      shapes: [...extractShapes.value],
    }
    selectedCandidateIds.value = []
    candidateVisible.value = true
    sidebarTab.value = 'extract'
    addToast(
      detected.length
        ? `已生成 ${detected.length} 个候选；接受后会变成普通编辑器对象`
        : '没有找到候选；可以换一张底图或稍后调整识别参数',
      detected.length ? 'success' : 'warning',
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    candidateError.value = message
    addToast(`元素提取失败：${message}`, 'error')
  } finally {
    candidateExtracting.value = false
  }
}

function clearCandidates(): void {
  candidates.value = []
  candidateError.value = ''
  selectedCandidateIds.value = []
}

function rejectCandidate(id: string): void {
  candidates.value = candidates.value.filter((item) => item.id !== id)
  selectedCandidateIds.value = selectedCandidateIds.value.filter(
    (candidateId) => candidateId !== id,
  )
}

function rejectSelectedCandidates(): void {
  if (selectedCandidateIds.value.length === 0) return
  const selected = new Set(selectedCandidateIds.value)
  candidates.value = candidates.value.filter((item) => !selected.has(item.id))
  selectedCandidateIds.value = []
  addToast(`已丢弃 ${selected.size} 个候选`, 'info')
}

function toggleCandidateVisibility(): void {
  candidateVisible.value = !candidateVisible.value
}

function toggleExtractShape(shape: CandidateShape): void {
  const current = extractShapes.value
  extractShapes.value = current.includes(shape)
    ? current.filter((item) => item !== shape)
    : [...current, shape]
}

function toggleExtractElements(): void {
  extractElements.value = !extractElements.value
}

function toggleExtractPaths(): void {
  extractPaths.value = !extractPaths.value
}

function toggleFilterKind(kind: 'element' | 'path'): void {
  const current = candidateFilters.value.kinds
  updateCandidateFilters({
    kinds: current.includes(kind)
      ? current.filter((item) => item !== kind)
      : [...current, kind],
  })
}

function updateCandidateFilters(patch: Partial<CandidateFilters>): void {
  candidateFilters.value = { ...candidateFilters.value, ...patch }
}

function toggleFilterShape(shape: CandidateShape): void {
  const current = candidateFilters.value.shapes
  updateCandidateFilters({
    shapes: current.includes(shape)
      ? current.filter((item) => item !== shape)
      : [...current, shape],
  })
}

function setClassAlias(
  cls: keyof ClassAliases,
  value: string,
): void {
  const trimmed = value.trim().slice(0, 32)
  const next = { ...classAliases.value }
  if (trimmed) next[cls] = trimmed
  else delete next[cls]
  classAliases.value = next
}

function boundsOfPoints(points: Point[]) {
  const xs = points.map((point) => point.x)
  const ys = points.map((point) => point.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return {
    x,
    y,
    width: Math.max(...xs) - x,
    height: Math.max(...ys) - y,
  }
}

function candidateSemantics(candidate: ExtractedCandidate): {
  role?: string
  props: Record<string, string>
  status: 'accepted'
  confidence: number
  source: { method: 'cv' }
} {
  const alias = classAliases.value[candidate.visualClass]?.trim() ?? ''
  const props: Record<string, string> = {
    visualClass: candidate.visualClass,
  }
  if (alias) props.classAlias = alias
  return {
    // Aliases are free text; only pattern-safe aliases can double as role.
    ...(alias && ROLE_PATTERN.test(alias) ? { role: alias } : {}),
    props,
    status: 'accepted',
    confidence: candidate.confidence,
    source: { method: 'cv' },
  }
}

function invertedHex(color: string | undefined): string {
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return '#111827'
  const value = Number.parseInt(color.slice(1), 16)
  return `#${(0xffffff ^ value).toString(16).padStart(6, '0')}`
}

function spotShapeFor(candidate: ExtractedCandidate): MapNode['shape'] {
  if (candidate.shape === 'circle') return 'circle'
  if (candidate.shape === 'ellipse') return 'ellipse'
  return 'rect'
}

function acceptCandidates(ids: string[]): void {
  const selected = new Set(ids)
  const accepted = candidates.value.filter((item) => selected.has(item.id))
  if (accepted.length === 0) return
  const newNodeIds: string[] = []
  const newLineIds: string[] = []
  transact(() => {
    for (const candidate of accepted) {
      if (candidate.worldPoints.length < 2) continue
      if (candidate.visualClass === 'path') {
        const first = candidate.worldPoints[0]
        const last = candidate.worldPoints[candidate.worldPoints.length - 1]
        const middle = candidate.worldPoints.slice(1, -1)
        const line: MapLine = {
          id: makeId('line'),
          from: { ...first },
          to: { ...last },
          route: {
            type: middle.length ? 'polyline' : 'straight',
            points: middle.map((point) => ({ ...point })),
          },
          color: '#ffffff',
          width: 2,
          opacity: 0.6,
          ...candidateSemantics(candidate),
        }
        doc.value.lines.push(line)
        newLineIds.push(line.id)
        continue
      }

      const bounds = boundsOfPoints(candidate.worldPoints)
      const isArea =
        candidate.visualClass === 'frame' || candidate.visualClass === 'region'
      const elementColor = '#ffffff'
      const outlineColor = invertedHex(candidate.color)
      if (isArea && candidate.worldPoints.length >= 3) {
        const representative = polygonRepresentativePoint(candidate.worldPoints)
        const node: MapNode = {
          id: makeId('node'),
          label: nextNodeLabel(doc.value.nodes),
          x: representative?.x ?? bounds.x + bounds.width / 2,
          y: representative?.y ?? bounds.y + bounds.height / 2,
          primitive: 'area',
          points: candidate.worldPoints.map((point) => ({ ...point })),
          color: elementColor,
          opacity: 0.5,
          stroke: outlineColor,
          showStroke: true,
          ...candidateSemantics(candidate),
        }
        doc.value.nodes.push(node)
        newNodeIds.push(node.id)
      } else {
        const shape = spotShapeFor(candidate)
        const spotWidth =
          shape === 'circle'
            ? Math.max(bounds.width, bounds.height)
            : bounds.width
        const spotHeight =
          shape === 'circle'
            ? Math.max(bounds.width, bounds.height)
            : bounds.height
        const node: MapNode = {
          id: makeId('node'),
          label: nextNodeLabel(doc.value.nodes),
          x: bounds.x + bounds.width / 2,
          y: bounds.y + bounds.height / 2,
          shape,
          width: Math.max(8, spotWidth),
          height: Math.max(8, spotHeight),
          color: elementColor,
          opacity: 0.6,
          stroke: outlineColor,
          showStroke: true,
          ...candidateSemantics(candidate),
        }
        doc.value.nodes.push(node)
        newNodeIds.push(node.id)
      }
    }
  })
  candidates.value = candidates.value.filter((item) => !selected.has(item.id))
  selectedCandidateIds.value = []
  selection.value = {
    nodes: newNodeIds,
    edges: [],
    lines: newLineIds,
    measurements: [],
  }
  addToast(
    `已接受 ${accepted.length} 个候选；现在可以用现有工具修正`,
    'success',
  )
}

function acceptCandidate(id: string): void {
  acceptCandidates([id])
}

function selectCandidate(id: string, additive = false): void {
  if (!candidates.value.some((candidate) => candidate.id === id)) return
  if (additive) {
    selectedCandidateIds.value = selectedCandidateIds.value.includes(id)
      ? selectedCandidateIds.value.filter((candidateId) => candidateId !== id)
      : [...selectedCandidateIds.value, id]
  } else {
    selectedCandidateIds.value = [id]
  }
  if (selectedCandidateIds.value.length > 0) {
    selection.value = emptySelection()
    sidebarTab.value = 'extract'
  }
}

function selectCandidates(ids: string[], additive = false): void {
  const available = new Set(candidates.value.map((candidate) => candidate.id))
  const valid = ids.filter((id) => available.has(id))
  if (additive) {
    const next = new Set(selectedCandidateIds.value)
    for (const id of valid) next.add(id)
    selectedCandidateIds.value = [...next]
  } else {
    selectedCandidateIds.value = valid
    selection.value = emptySelection()
  }
  if (selectedCandidateIds.value.length > 0) {
    selection.value = emptySelection()
    sidebarTab.value = 'extract'
  }
}

function acceptSelectedCandidates(): void {
  acceptCandidates([...selectedCandidateIds.value])
}

function acceptAllCandidates(): void {
  acceptCandidates(candidates.value.map((item) => item.id))
}

function exportProfile(): void {
  const profile = createProfile(
    cloneMap(doc.value),
    photoRegistration.value,
    photoFingerprint.value,
    classAliases.value,
    doc.value.title,
  )
  downloadBlob(
    new Blob([serializeProfile(profile)], {
      type: 'application/json;charset=utf-8',
    }),
    profileFilename(profile.name),
  )
  addToast('已导出 Profile（世界坐标 + 配准 + 来源指纹 + 类别别名）', 'success')
}

function triggerProfileImport(): void {
  importMenuOpen.value = false
  profileFileInputRef.value?.click()
}

async function onProfileFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  let text: string
  try {
    text = await file.text()
  } catch (error) {
    addToast(
      `读取 Profile 失败：${error instanceof Error ? error.message : String(error)}`,
      'error',
    )
    return
  }
  const result = parseProfileJson(text)
  if (!result.ok) {
    showImportErrors(result.errors)
    addToast('Profile 导入失败，当前地图未改变', 'error')
    return
  }
  applyProject(result.profile.map, { warnings: [] })
  photoRegistration.value = result.profile.registration
  photoFingerprint.value = result.profile.sourceFingerprint
  photoSourceDataUrl.value = ''
  classAliases.value = { ...result.profile.classAliases }
  sidebarTab.value = 'extract'
  const registration = result.profile.registration
  addToast(
    `已导入 Profile：${result.profile.map.nodes.length} 个节点、${result.profile.map.lines.length} 条线条`,
    'success',
  )
  if (registration) {
    addToast(
      `Profile 坐标系 ${registration.worldWidth} × ${registration.worldHeight}；` +
        '导入新照片时会按这个尺寸校正，现有对象自动对齐',
      'info',
    )
    const current = backgroundImage.value
    if (
      current &&
      (Math.abs(current.width - registration.worldWidth) > 1 ||
        Math.abs(current.height - registration.worldHeight) > 1)
    ) {
      addToast(
        '当前底图尺寸与 Profile 坐标系不一致；请用「从照片校正底图」重新导入照片',
        'warning',
      )
    }
  }
}

function toggleBackgroundEditable(): void {
  if (!backgroundImage.value) return
  backgroundEditable.value = !backgroundEditable.value
  if (backgroundEditable.value) selection.value = emptySelection()
}

/** 拖动底图本体：只改左上角，尺寸与旋转保持不变。 */
function moveBackground(x: number, y: number): void {
  if (!backgroundImage.value) return
  backgroundImage.value.x = x
  backgroundImage.value.y = y
}

/** 像素风开关：放大/拉伸时保持硬边（适合低分辨率像素棋盘）。 */
function toggleBackgroundPixelated(): void {
  const background = backgroundImage.value
  if (!background) return
  background.pixelated = !background.pixelated
  saveBackgroundNow()
}

/**
 * 恢复原比例：宽度不变，高度按原图宽高比重算，中心保持不动。
 * 需要真实的图片像素尺寸，所以现解码一次（点击频率极低，不做缓存）。
 */
async function restoreBackgroundAspect(): Promise<void> {
  const background = backgroundImage.value
  if (!background) return
  let natural: { width: number; height: number }
  try {
    natural = await readImageSize(background.dataUrl)
  } catch {
    addToast('无法读取底图尺寸，恢复原比例失败', 'error')
    return
  }
  if (natural.width <= 0 || natural.height <= 0) return
  const centerY = (background.y ?? 0) + background.height / 2
  const height = Math.max(24, background.width / (natural.width / natural.height))
  background.height = roundCoord(height)
  background.y = roundCoord(centerY - height / 2)
  saveBackgroundNow()
  addToast('已恢复原图宽高比', 'success')
}

function saveBackgroundNow(): void {
  if (!backgroundImage.value) return
  reportBackgroundSave(saveStoredBackground(backgroundImage.value))
}

/**
 * 底图保存失败只提示一次：图片超出配额时，每次拖动都会失败，
 * 逐次弹窗会盖住画布。成功后自动复位，下一次真出问题还能再提醒。
 */
let lastBackgroundSaveError: string | null = null

function reportBackgroundSave(error: string | null): void {
  if (!error) {
    lastBackgroundSaveError = null
    return
  }
  if (lastBackgroundSaveError === error) return
  lastBackgroundSaveError = error
  addToast(error, 'warning')
}

function updateBackgroundOpacity(value: number): void {
  if (!backgroundImage.value) return
  backgroundImage.value.opacity = clamp(value / 100, 0, 1)
}

function updateBackgroundSaturation(value: number): void {
  if (!backgroundImage.value) return
  backgroundImage.value.saturation = clamp(value, 0, 200)
}

function resizeBackground(
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  if (!backgroundImage.value) return
  backgroundImage.value.x = x
  backgroundImage.value.y = y
  backgroundImage.value.width = Math.max(24, width)
  backgroundImage.value.height = Math.max(24, height)
}

function rotateBackground(rotation: number): void {
  if (!backgroundImage.value) return
  backgroundImage.value.rotation = rotation
}

// ---- 旋转（节点 / 线条 / 连线） ----
let nodeRotateBase: { id: string; center: Point } | null = null
let lineRotateBase:
  | {
      id: string
      from: Point
      to: Point
      points: Point[]
      center: Point
      textStyle?: MapLine['textStyle']
      labels?: MapLine['labels']
    }
  | null = null
let edgeRotateBase:
  | { id: string; points: Point[]; center: Point }
  | null = null
let measurementRotateBase:
  | { id: string; points: Point[]; pivot: Point }
  | null = null

function onNodeRotateStart(id: string): void {
  const node = findNode(doc.value, id)
  if (!node) return
  selection.value = selectSingle('node', id)
  beginDrag()
  // 面节点旋转后会重算 x/y；拖拽期间必须使用固定的起始中心。
  nodeRotateBase = { id, center: { x: node.x, y: node.y } }
}

function rotateNode(id: string, rotation: number): void {
  const node = findNode(doc.value, id)
  if (!node) return
  const previous = node.rotation ?? 0
  const delta = rotation - previous
  if (Math.abs(delta) < 1e-9) return
  const ref = geometryRefForNode(node)
  const center =
    nodeRotateBase?.id === id
      ? nodeRotateBase.center
      : { x: node.x, y: node.y }
  adapterFor(ref).rotate?.(ref, delta, center)
  syncBranchEndsForNode(id)
}

function onLineRotateStart(id: string): void {
  const line = findLine(doc.value, id)
  if (!line) return
  // 分支线的起点/终点属于拓扑连接，不允许旋转整条分支破坏绑定。
  if (line.role === 'branch' || edgeBranchOfLine(id)) return
  selection.value = selectSingle('line', id)
  beginDrag()
  lineRotateBase = {
    id,
    from: { ...line.from },
    to: { ...line.to },
    points: line.route.points.map((point) => ({ ...point })),
    center: {
      x: (line.from.x + line.to.x) / 2,
      y: (line.from.y + line.to.y) / 2,
    },
    textStyle: line.textStyle
      ? {
          ...line.textStyle,
          offset: line.textStyle.offset ? { ...line.textStyle.offset } : undefined,
        }
      : undefined,
    labels: line.labels?.map((label) => ({
      ...label,
      offset: label.offset ? { ...label.offset } : undefined,
    })),
  }
}

function rotateLine(id: string, delta: number): void {
  const base = lineRotateBase
  const line = findLine(doc.value, id)
  if (!base || !line || base.id !== id) return
  line.from = { ...base.from }
  line.to = { ...base.to }
  line.route.points = base.points.map((point) => ({ ...point }))
  line.textStyle = base.textStyle
    ? {
        ...base.textStyle,
        offset: base.textStyle.offset ? { ...base.textStyle.offset } : undefined,
      }
    : undefined
  line.labels = base.labels?.map((label) => ({
    ...label,
    offset: label.offset ? { ...label.offset } : undefined,
  }))
  const ref = { kind: 'line-route' as const, line }
  adapterFor(ref).rotate?.(ref, delta, base.center)
  syncBranchesForSource('line', id)
  syncBranchEndsForLine(id)
  // 结构化分支线不能旋转自己的起点；非分支线这里无副作用。
  syncEdgeBranchLines(new Set([id]))
}

function onEdgeRotateStart(id: string): void {
  const edge = findEdge(doc.value, id)
  if (!edge || edge.route.points.length === 0) return
  selection.value = selectSingle('edge', id)
  beginDrag()
  const from = findNode(doc.value, edge.from)
  const to = findNode(doc.value, edge.to)
  if (!from || !to) return
  const center = edgeRotationCenter(edge, from, to)
  if (!center) return
  const points = edge.route.points.map((point) => ({ ...point }))
  edgeRotateBase = { id, points, center }
}

/** 连线只有路线控制点可旋转；端点始终跟随节点。 */
function rotateEdge(id: string, delta: number): void {
  const base = edgeRotateBase
  const edge = findEdge(doc.value, id)
  if (!base || !edge || base.id !== id) return
  const from = findNode(doc.value, edge.from)
  const to = findNode(doc.value, edge.to)
  if (!from || !to) return
  edge.route.points = base.points.map((point) => ({ ...point }))
  const ref = { kind: 'edge-route' as const, edge, from, to }
  adapterFor(ref).rotate?.(ref, delta, base.center)
  syncBranchesForSource('edge', id)
  syncEdgeJunctionBranches(id)
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('读取文件失败'))
    reader.readAsDataURL(file)
  })
}

function readImageSize(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight })
    image.onerror = () => reject(new Error('不是有效的图片'))
    image.src = dataUrl
  })
}

function onViewportChange(next: Viewport): void {
  viewport.value = next
}

function zoomIn(): void {
  canvasRef.value?.zoomBy(1.2)
}

function zoomOut(): void {
  canvasRef.value?.zoomBy(1 / 1.2)
}

function fitToContent(): void {
  canvasRef.value?.fitView()
}

function openNodeFromValidation(id: string): void {
  setMode('select')
  selectNode(id)
  sidebarTab.value = 'inspector'
}

function openEdgeFromValidation(id: string): void {
  setMode('select')
  selectEdge(id)
  sidebarTab.value = 'inspector'
}

function openLineFromValidation(id: string): void {
  setMode('select')
  selectLine(id)
  sidebarTab.value = 'inspector'
}

function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null
  if (!element) return false
  return (
    element.tagName === 'INPUT' ||
    element.tagName === 'TEXTAREA' ||
    element.tagName === 'SELECT' ||
    element.isContentEditable
  )
}

/** Ctrl / Cmd 按下即临时关闭吸附；松开恢复。 */
function trackModifier(event: KeyboardEvent, down: boolean): void {
  if (event.key !== 'Control' && event.key !== 'Meta') return
  ctrlHeld.value = down
}

function onKeyUp(event: KeyboardEvent): void {
  trackModifier(event, false)
}

/** 窗口失焦时按键状态不可靠，直接复位，避免吸附被永久关掉。 */
function resetModifiers(): void {
  ctrlHeld.value = false
}

function onKeyDown(event: KeyboardEvent): void {
  trackModifier(event, true)
  if (dialog.value) return

  if (isTypingTarget(event.target)) {
    if (event.key === 'Escape') (event.target as HTMLElement).blur()
    return
  }

  if (event.key === 'Escape') {
    if (lineDraftPoints.value.length > 0) {
      // 面 / 分支草稿没有「部分落地」的合理语义，Esc 直接取消；
      // 普通线条仍按原习惯：放弃最后一点并固定剩余部分。
      if (mode.value === 'area' || branchDraftSource.value) {
        event.preventDefault()
        cancelDraft()
      } else {
        settleLine()
      }
    } else if (selectedRoutePoint.value) {
      selectedRoutePoint.value = null
    } else if (connectStartId.value) {
      connectStartId.value = null
    } else if (backgroundEditable.value) {
      backgroundEditable.value = false
    } else if (!isSelectionEmpty(selection.value)) {
      selection.value = emptySelection()
    }
    return
  }

  if (event.key === 'Enter' && lineDraftPoints.value.length > 0) {
    event.preventDefault()
    finishLine()
    return
  }

  const mod = event.ctrlKey || event.metaKey
  if (mod && (event.key === 'z' || event.key === 'Z')) {
    event.preventDefault()
    if (event.shiftKey) redo()
    else undo()
    return
  }
  if (mod && (event.key === 'y' || event.key === 'Y')) {
    event.preventDefault()
    redo()
    return
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    // 绘制中优先撤销草稿顶点：这是自相交 / 未绑定分支的修改出口。
    if (lineDraftPoints.value.length > 0) {
      event.preventDefault()
      removeLastDraftPoint()
      return
    }
    if (selectedRoutePoint.value) {
      event.preventDefault()
      deleteSelectedRoutePoint()
      return
    }
    if (!isSelectionEmpty(selection.value)) {
      event.preventDefault()
      deleteSelection()
      return
    }
    if (selectedCandidateIds.value.length > 0) {
      event.preventDefault()
      rejectSelectedCandidates()
      return
    }
    return
  }
  if (mod || event.altKey) return

  const key = event.key.toLowerCase()
  if (key === 'v') setMode('select')
  else if (key === 'c') setMode('connect')
  else if (key === 'l') setMode('line')
  else if (key === 'a') setMode('area')
  else if (key === 'm') openMeasureTab()
}

onMounted(() => {
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', resetModifiers)
  window.addEventListener('beforeunload', flushSave)
  window.addEventListener('click', closeImportMenu)
  showStartupNotice()

  window.setTimeout(() => {
    if (!restoredViewport) canvasRef.value?.fitView()
  }, 0)
})

function closeImportMenu(): void {
  importMenuOpen.value = false
}

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('keyup', onKeyUp)
  window.removeEventListener('blur', resetModifiers)
  window.removeEventListener('beforeunload', flushSave)
  window.removeEventListener('click', closeImportMenu)
  for (const timer of toastTimers.values()) window.clearTimeout(timer)
  toastTimers.clear()
  if (mapSaveTimer !== undefined) window.clearTimeout(mapSaveTimer)
  if (viewportSaveTimer !== undefined) window.clearTimeout(viewportSaveTimer)
})
</script>

<template>
  <div class="app-shell">
    <header class="topbar">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none">
            <circle cx="6" cy="6" r="2.4" />
            <circle cx="18" cy="10" r="2.4" />
            <circle cx="9" cy="18" r="2.4" />
            <path d="M8.1 7.1l7.7 1.9M7.3 8.2l1.4 7.4M16.6 12l-6 4.1" />
          </svg>
        </span>
        <div class="brand-text">
          <h1>桌游地图编辑器</h1>
          <p>Board Game Map Editor</p>
        </div>
      </div>

      <nav class="mode-group" aria-label="编辑模式">
        <button
          type="button"
          class="mode-button"
          :class="{ active: mode === 'select' || mode === 'line' }"
          :aria-pressed="mode === 'select' || mode === 'line'"
          :title="
            createOnEmpty
              ? '编辑模式开：点空白新建节点（再按一次关闭）'
              : '编辑模式关：点空白不新建（再按一次开启）'
          "
          @click="toggleCreateMode"
        >
          <span class="mode-key">V</span>编辑{{ mode === 'select' && !createOnEmpty ? '（关）' : '' }}
        </button>
        <button
          type="button"
          class="mode-button mode-icon"
          :class="{ active: mode === 'select' }"
          :aria-pressed="mode === 'select'"
          title="几何：选择 / 新建节点"
          @click="setMode('select')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="4" y="4" width="8" height="8" />
            <circle cx="15.5" cy="15.5" r="4.5" />
          </svg>
        </button>
        <button
          type="button"
          class="mode-button mode-icon"
          :class="{ active: mode === 'line' }"
          :aria-pressed="mode === 'line'"
          title="线条：绘制独立线条（L）"
          @click="setMode('line')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <line x1="5" y1="19" x2="19" y2="5" />
            <circle cx="5" cy="19" r="2" />
            <circle cx="19" cy="5" r="2" />
          </svg>
        </button>
        <button
          type="button"
          class="mode-button mode-icon"
          :class="{ active: mode === 'area' }"
          :aria-pressed="mode === 'area'"
          title="面：依次点击顶点，闭合成不规则面节点（A）"
          @click="setMode('area')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 7 L12 3 L20 9 L17 19 L6 21 Z" />
          </svg>
        </button>
        <button
          type="button"
          class="mode-button"
          :class="{ active: mode === 'connect' }"
          :aria-pressed="mode === 'connect'"
          title="连接两个节点（C），连接后保持本模式"
          @click="setMode('connect')"
        >
          <span class="mode-key">C</span>连接
        </button>
        <button
          type="button"
          class="mode-button"
          :class="{ active: mode === 'measure' }"
          :aria-pressed="mode === 'measure'"
          title="测量长度 / 角度（M），同时打开右侧测量面板"
          @click="openMeasureTab"
        >
          <span class="mode-key">M</span>测量
        </button>
      </nav>

      <button
        type="button"
        class="snap-toggle"
        :class="{ active: snapOn, suppressed: snapEnabled && !snapOn }"
        :aria-pressed="snapEnabled"
        :title="
          snapEnabled
            ? '吸附已开：测量取点/画线会自动贴合顶点、中心、端点、轮廓与路径（按住 Ctrl 临时关闭）'
            : '吸附已关：取点完全自由（点一下重新开启）'
        "
        @click="snapEnabled = !snapEnabled"
      >
        <span class="snap-text">吸附</span>
        <span class="snap-switch" aria-hidden="true"><i></i></span>
        <span v-if="snapEnabled && !snapOn" class="snap-note">Ctrl</span>
      </button>

      <div class="toolbar-actions">
        <button
          type="button"
          class="tool-button"
          :disabled="!canUndo"
          title="撤销（Ctrl/Cmd+Z）"
          @click="undo"
        >
          <span class="tool-glyph" aria-hidden="true">↶</span>撤销
        </button>
        <button
          type="button"
          class="tool-button"
          :disabled="!canRedo"
          title="重做（Ctrl/Cmd+Shift+Z）"
          @click="redo"
        >
          <span class="tool-glyph" aria-hidden="true">↷</span>重做
        </button>
        <span class="toolbar-divider" aria-hidden="true"></span>
        <button
          type="button"
          class="tool-button"
          title="清空当前地图并新建空白地图"
          @click="requestNewMap"
        >
          新建地图
        </button>
        <div class="import-menu">
          <button
            type="button"
            class="tool-button"
            :class="{ open: importMenuOpen }"
            title="导入棋盘 JSON / zip、Profile，或导入底图"
            @click.stop="importMenuOpen = !importMenuOpen"
          >
            <span class="tool-glyph" aria-hidden="true">▾</span>导入
          </button>
          <div v-if="importMenuOpen" class="import-popover" @click.stop>
            <button type="button" @click="triggerMapImport">
              导入棋盘 JSON（.json / .zip）
            </button>
            <button type="button" @click="triggerBackgroundImport">
              导入底图 / 照片（四角校正）
            </button>
            <button type="button" @click="triggerProfileImport">
              导入 Profile（.profile.json）
            </button>
          </div>
        </div>
        <button
          type="button"
          class="tool-button validate-button"
          :title="
            hasBackground
              ? '用本地 OpenCV 从底图提取元素候选'
              : '先导入底图或从照片校正底图'
          "
          :disabled="!hasBackground"
          @click="openCandidateTab"
        >
          提取
          <span v-if="candidates.length" class="issue-badge candidate">
            {{ candidates.length }}
          </span>
        </button>
        <button type="button" class="tool-button" @click="exportMap">
          导出
        </button>
        <button
          type="button"
          class="tool-button validate-button"
          :class="{ 'has-errors': errorCount > 0, 'has-warnings': errorCount === 0 && warningCount > 0 }"
          title="查看结构校验结果"
          @click="openValidation"
        >
          校验
          <span
            v-if="errorCount > 0"
            class="issue-badge error"
            :title="`${errorCount} 个错误`"
            >{{ errorCount }}</span
          >
          <span
            v-else-if="warningCount > 0"
            class="issue-badge warning"
            :title="`${warningCount} 个警告`"
            >{{ warningCount }}</span
          >
        </button>
      </div>
    </header>

    <main class="workspace">
      <section class="canvas-area">
        <MapCanvas
          ref="canvasRef"
          :doc="doc"
          :viewport="viewport"
          :mode="mode"
          :selection="selection"
          :connect-start-id="connectStartId"
          :create-on-empty="createOnEmpty"
          :background="backgroundImage"
          :background-editable="backgroundEditable"
          :candidates="filteredCandidates"
          :show-candidates="candidateVisible"
          :selected-candidate-ids="selectedCandidateIds"
          :candidate-mode="sidebarTab === 'extract'"
          :selected-route-point="selectedRoutePoint"
          :measure-pending="measurePending"
          :measure-type="measureType"
          :line-draft="lineDraftPoints"
          :snap-on="snapOn"
          @update:viewport="onViewportChange"
          @select-node="selectNode"
          @toggle-node="toggleNode"
          @select-mixed="selectMixed"
          @select-edge="selectEdge"
          @select-edge-path="selectEdgeForPath"
          @select-line="selectLine"
          @select-measurement="selectMeasurement"
          @clear-selection="clearSelection"
          @cancel-drag="cancelDrag"
          @select-candidate="selectCandidate"
          @select-candidates="selectCandidates"
          @select-control="selectRoutePoint"
          @insert-path-point="insertPathPoint"
          @branch-at-path="branchAtPath"
          @start-branch="startBranch"
          @cancel-connect="cancelConnect"
          @add-node="addNodeAt"
          @add-line="onAddLine"
          @finish-line="finishLine"
          @close-line="finishLineClosed"
          @connect-node="connectNode"
          @measure-point="onMeasurePoint"
          @text-drag-start="onTextDragStart"
          @text-drag-move="moveText"
          @text-drag-end="endDrag"
          @measurement-label-start="onMeasurementLabelStart"
          @measurement-label-move="moveMeasurementLabel"
          @measurement-label-end="endDrag"
          @measurement-point-start="onMeasurementPointStart"
          @measurement-point-move="moveMeasurementPoint"
          @measurement-point-end="endDrag"
          @measurement-rotate-start="onMeasurementRotateStart"
          @measurement-rotate-move="rotateMeasurement"
          @measurement-rotate-end="endDrag"
          @line-move-start="onLineMoveStart"
          @line-move="moveLine"
          @line-move-end="endDrag"
          @line-drag-start="onLineDragStart"
          @line-endpoint-move="moveLineEndpoint"
          @line-width-move="moveLineWidth"
          @line-drag-end="endDrag"
          @background-resize-move="resizeBackground"
          @background-resize-end="saveBackgroundNow"
          @background-move="moveBackground"
          @background-move-end="saveBackgroundNow"
          @background-rotate-move="rotateBackground"
          @background-rotate-end="saveBackgroundNow"
          @node-rotate-start="onNodeRotateStart"
          @node-rotate-move="rotateNode"
          @node-rotate-end="endDrag"
          @line-rotate-start="onLineRotateStart"
          @line-rotate-move="rotateLine"
          @line-rotate-end="endDrag"
          @edge-rotate-start="onEdgeRotateStart"
          @edge-rotate-move="rotateEdge"
          @edge-rotate-end="endDrag"
          @node-drag-start="onNodeDragStart"
          @node-drag-move="moveNode"
          @node-drag-end="endDrag"
          @resize-node-start="onResizeNodeStart"
          @resize-node-move="resizeNode"
          @resize-node-end="endDrag"
          @resize-group-start="onGroupResizeStart"
          @resize-group-move="resizeGroup"
          @resize-group-end="endGroupResize"
          @group-rotate-start="onGroupRotateStart"
          @group-rotate-move="rotateGroup"
          @group-rotate-end="endGroupRotate"
          @control-drag-start="onControlDragStart"
          @control-drag-move="moveControlPoint"
          @control-drag-end="endDrag"
          @line-control-drag-start="onLineControlDragStart"
          @line-control-drag-move="moveLineControlPoint"
          @line-control-drag-end="endDrag"
          @area-point-start="onAreaPointStart"
          @area-point-move="onAreaPointMove"
          @area-point-end="endDrag"
        />

        <ToastStack :toasts="toasts" @dismiss="dismissToast" />

        <div
          v-if="lineDraftPoints.length > 0"
          class="draft-actions"
          role="toolbar"
          aria-label="绘制操作"
        >
          <span class="draft-count">{{ lineDraftPoints.length }} 点</span>
          <button type="button" @click="removeLastDraftPoint">撤销上一点</button>
          <button type="button" class="draft-finish" @click="finishLine()">
            {{
              mode === 'area'
                ? '闭合面'
                : branchDraftSource
                  ? '完成分支'
                  : '结束线条'
            }}
          </button>
          <button type="button" class="draft-cancel" @click="cancelDraft">
            取消
          </button>
        </div>

        <div v-if="mode === 'connect'" class="connect-banner">
          <span class="connect-dot" aria-hidden="true"></span>
          <span v-if="connectStartId">
            起点「{{ connectSourceLabel }}」已选，点击第二个节点
          </span>
          <span v-else>连接模式：点击第一个节点</span>
          <div class="connect-kind" role="group" aria-label="连接方向">
            <button
              type="button"
              :class="{ active: !connectDirected }"
              :aria-pressed="!connectDirected"
              @click="connectDirected = false"
            >
              无向
            </button>
            <button
              type="button"
              :class="{ active: connectDirected }"
              :aria-pressed="connectDirected"
              @click="connectDirected = true"
            >
              有向 A→B
            </button>
          </div>
          <button
            v-if="connectStartId"
            type="button"
            class="banner-action"
            @click="cancelConnect"
          >
            取消
          </button>
        </div>
      </section>

      <aside class="sidebar">
        <div class="map-meta">
          <label for="map-title">地图标题</label>
          <input
            id="map-title"
            :value="doc.title"
            autocomplete="off"
            placeholder="未命名地图"
            @input="updateTitle"
            @focus="beginFieldEdit"
            @blur="endFieldEdit"
          />
          <div class="map-stats">
            <span><strong>{{ doc.nodes.length }}</strong> 节点</span>
            <span><strong>{{ doc.edges.length }}</strong> 连接</span>
            <span class="schema">schema v{{ SCHEMA_VERSION }}</span>
          </div>
        </div>
        <div class="sidebar-tabs" role="tablist" aria-label="侧栏">
          <button
            type="button"
            role="tab"
            :aria-selected="sidebarTab === 'inspector'"
            :class="{ active: sidebarTab === 'inspector' }"
            @click="openInspectorTab"
          >
            属性
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="sidebarTab === 'background'"
            :class="{ active: sidebarTab === 'background' }"
            @click="openBackgroundTab"
          >
            底图
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="sidebarTab === 'validation'"
            :class="{ active: sidebarTab === 'validation' }"
            @click="openValidation"
          >
            校验
            <span
              v-if="errorCount > 0"
              class="tab-badge error"
              >{{ errorCount }}</span
            >
            <span
              v-else-if="warningCount > 0"
              class="tab-badge warning"
              >{{ warningCount }}</span
            >
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="sidebarTab === 'measure'"
            :class="{ active: sidebarTab === 'measure' }"
            @click="openMeasureTab"
          >
            测量
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="sidebarTab === 'extract'"
            :class="{ active: sidebarTab === 'extract' }"
            @click="openCandidateTab"
          >
            候选
            <span v-if="candidates.length" class="tab-badge candidate">{{
              candidates.length
            }}</span>
          </button>
        </div>

        <div class="sidebar-body">
          <BackgroundPanel
            v-if="sidebarTab === 'background'"
            :background="backgroundImage"
            :editable="backgroundEditable"
            @import-background="triggerBackgroundImport"
            @recalibrate="openPhotoDialog"
            @remove="clearBackground"
            @toggle-editable="toggleBackgroundEditable"
            @opacity="updateBackgroundOpacity"
            @saturation="updateBackgroundSaturation"
            @toggle-pixelated="toggleBackgroundPixelated"
            @restore-aspect="restoreBackgroundAspect"
            @save="saveBackgroundNow"
          />
          <InspectorPanel
            v-else-if="sidebarTab === 'inspector'"
            :doc="doc"
            :selection="selection"
            @field-focus="beginFieldEdit"
            @field-blur="endFieldEdit"
            @update-node-field="updateNodeField"
            @update-node-shape="setNodeShape"
            @update-node-color="setNodeColor"
            @update-node-opacity="setNodeOpacity"
            @update-node-stroke-color="setNodeStrokeColor"
            @update-node-show-stroke="setNodeShowStroke"
            @update-node-size="setNodeSize"
            @update-node-sides="setNodeSides"
            @update-edge-style="updateEdgeStyle"
            @update-line-style="updateLineStyle"
            @delete-line="deleteLine"
            @delete-node="deleteNode"
            @delete-nodes="deleteNodes"
            @delete-selection="deleteSelection"
            @notify="addToast"
            @delete-edge="deleteEdge"
            @select-node="selectNode"
            @restrict-selection="restrictSelection"
            @set-route-type="setRouteType"
            @reset-route="resetRoute"
            @update-text-size="updateTextSize"
            @reset-text-position="resetTextPosition"
            @update-line-label="updateLineLabel"
            @update-line-segment-label="updateLineSegmentLabel"
          />
          <ValidationPanel
            v-else-if="sidebarTab === 'validation'"
            :doc="doc"
            :validation="validation"
            @select-node="openNodeFromValidation"
            @select-edge="openEdgeFromValidation"
            @select-line="openLineFromValidation"
          />
          <MeasurePanel
            v-else-if="sidebarTab === 'measure'"
            :type="measureType"
            :pending="measurePending"
            :can-delete="canDeleteMeasurement"
            :selected-count="selection.measurements.length"
            @set-type="setMeasureType"
            @clear-pending="clearMeasurePending"
            @delete-selected="deleteSelectedMeasurement"
          />
          <CandidatePanel
            v-else-if="sidebarTab === 'extract'"
            :candidates="filteredCandidates"
            :extracting="candidateExtracting"
            :has-background="hasBackground"
            :background-name="backgroundImage?.name ?? ''"
            :visible="candidateVisible"
            :error="candidateError"
            :aliases="classAliases"
            :profile-hint="profileHint"
            :selected-ids="selectedCandidateIds"
            :color-segmentation="colorSegmentationEnabled"
            :extract-shapes="extractShapes"
            :extract-elements="extractElements"
            :extract-paths="extractPaths"
            :filters="candidateFilters"
            :total-count="candidates.length"
            @run="runCandidateExtraction"
            @clear="clearCandidates"
            @toggle-visible="toggleCandidateVisibility"
            @toggle-extract-shape="toggleExtractShape"
            @toggle-extract-elements="toggleExtractElements"
            @toggle-extract-paths="toggleExtractPaths"
            @update-filters="updateCandidateFilters"
            @toggle-filter-shape="toggleFilterShape"
            @toggle-filter-kind="toggleFilterKind"
            @select="selectCandidate"
            @accept-selected="acceptSelectedCandidates"
            @reject-selected="rejectSelectedCandidates"
            @accept="acceptCandidate"
            @reject="rejectCandidate"
            @accept-all="acceptAllCandidates"
            @remove-all="clearCandidates"
            @export-profile="exportProfile"
            @set-alias="setClassAlias"
            @toggle-color-segmentation="colorSegmentationEnabled = !colorSegmentationEnabled"
          />
        </div>
      </aside>
    </main>

    <footer class="statusbar">
      <div class="mode-hint" :class="`mode-${mode}`">
        <span class="status-dot" aria-hidden="true"></span>
        {{ modeHint }}
      </div>
      <div class="status-actions">
        <span
          class="save-status"
          :class="saveState"
          :title="lastSaveError ?? '编辑内容会自动保存到浏览器本地存储'"
        >
          <span class="save-dot" aria-hidden="true"></span>{{ saveLabel }}
        </span>
        <span class="status-divider" aria-hidden="true"></span>
        <button type="button" class="zoom-button" title="缩小" @click="zoomOut">
          −
        </button>
        <button
          type="button"
          class="zoom-value"
          title="适应全部节点"
          @click="fitToContent"
        >
          {{ zoomPercent }}
        </button>
        <button type="button" class="zoom-button" title="放大" @click="zoomIn">
          ＋
        </button>
        <button
          type="button"
          class="fit-button"
          title="缩放到全部节点"
          @click="fitToContent"
        >
          适应
        </button>
      </div>
    </footer>

    <input
      ref="mapFileInputRef"
      type="file"
      accept=".json,.zip,application/json"
      hidden
      @change="onMapFileChange"
    />
    <input
      ref="backgroundFileInputRef"
      type="file"
      accept="image/*"
      hidden
      @change="onBackgroundFileChange"
    />
    <input
      ref="profileFileInputRef"
      type="file"
      accept=".json,application/json"
      hidden
      @change="onProfileFileChange"
    />

    <PhotoRegisterDialog
      v-if="photoDialogOpen"
      :canonical-size="photoCanonicalSize"
      :initial-photo="photoInitialPhoto"
      :initial-corners="photoInitialCorners"
      @close="closePhotoDialog"
      @apply="onPhotoApplied"
      @apply-raw="applyRawBackground"
    />

    <ConfirmDialog
      v-if="dialog"
      :dialog="dialog"
      @confirm="confirmDialog"
      @cancel="closeDialog"
    />
  </div>
</template>

<style scoped>
.app-shell {
  height: 100vh;
  height: 100dvh;
  display: flex;
  flex-direction: column;
  background: var(--bg);
  color: var(--ink);
  overflow: hidden;
}

.topbar {
  flex: none;
  height: 56px;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 0 14px;
  background: #fff;
  border-bottom: 1px solid var(--line);
  box-shadow: 0 1px 0 rgba(15, 23, 42, 0.02);
  position: relative;
  z-index: 10;
}

.brand {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  flex: none;
  min-width: 192px;
}

.brand-mark {
  width: 34px;
  height: 34px;
  border-radius: 9px;
  background: linear-gradient(145deg, #4f46e5, #6366f1);
  color: #fff;
  display: grid;
  place-items: center;
  box-shadow: 0 4px 10px rgba(79, 70, 229, 0.26);
}

.brand-mark svg {
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
}

.brand-text h1 {
  margin: 0;
  font-size: 14px;
  font-weight: 700;
  letter-spacing: -0.01em;
  line-height: 1.15;
}

.brand-text p {
  margin: 0.12rem 0 0;
  font-size: 9px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--muted);
}

.mode-group {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--line);
  background: var(--surface-2);
  border-radius: 8px;
  flex: none;
}

/* 吸附开关：贴在「测量」右侧，用留白与模式组拉开距离。 */
.snap-toggle {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  flex: none;
  margin-left: 10px;
  border: 1px solid var(--line);
  background: #fff;
  color: var(--muted);
  border-radius: 8px;
  font: inherit;
  font-size: 12px;
  font-weight: 550;
  padding: 0.42rem 0.6rem;
  cursor: pointer;
  white-space: nowrap;
}

.snap-toggle:hover {
  border-color: #94a3b8;
}

.snap-toggle.active {
  color: var(--accent);
  border-color: rgba(79, 70, 229, 0.4);
  background: #eef2ff;
}

.snap-toggle.suppressed {
  color: #94a3b8;
  border-style: dashed;
}

.snap-text {
  line-height: 1;
}

/* 左右切换的滑块：开=靠右且为主题色，关=靠左灰色。 */
.snap-switch {
  position: relative;
  flex: none;
  width: 26px;
  height: 14px;
  border-radius: 999px;
  background: #cbd5e1;
  transition: background 120ms ease;
}

.snap-switch i {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.25);
  transition: transform 120ms ease;
}

.snap-toggle.active .snap-switch {
  background: var(--accent);
}

.snap-toggle.active .snap-switch i {
  transform: translateX(12px);
}

.snap-note {
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.04em;
  border: 1px solid currentColor;
  border-radius: 3px;
  padding: 0 3px;
  opacity: 0.75;
}

.mode-button {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  border: 0;
  background: transparent;
  color: var(--ink-2);
  border-radius: 5px;
  font: inherit;
  font-size: 12px;
  font-weight: 550;
  padding: 0.35rem 0.55rem;
  cursor: pointer;
  white-space: nowrap;
}

.mode-button:hover {
  background: rgba(255, 255, 255, 0.75);
}

.mode-button.active {
  background: #fff;
  color: var(--accent);
  font-weight: 650;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.12);
}

.mode-button.mode-icon {
  width: 26px;
  padding: 0.35rem 0.1rem;
  justify-content: center;
}

.mode-icon svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
}

.mode-key {
  display: inline-grid;
  place-items: center;
  width: 15px;
  height: 15px;
  border: 1px solid currentColor;
  border-radius: 3px;
  font-size: 8px;
  opacity: 0.55;
}

.mode-button.active .mode-key {
  opacity: 0.8;
}

.toolbar-actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 2px;
  flex: none;
}

.tool-button {
  border: 1px solid transparent;
  background: transparent;
  color: var(--ink-2);
  border-radius: 6px;
  font: inherit;
  font-size: 12px;
  padding: 0.38rem 0.52rem;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  white-space: nowrap;
}

.tool-button:hover:not(:disabled) {
  background: var(--surface-2);
  border-color: var(--line);
}

.tool-button:disabled {
  opacity: 0.38;
  cursor: default;
}

.import-menu {
  position: relative;
}

.import-menu .tool-button.open {
  background: var(--surface-2);
  border-color: var(--line);
}

.import-popover {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 50;
  min-width: 190px;
  background: #fff;
  border: 1px solid var(--line);
  border-radius: 8px;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.14);
  padding: 4px;
  display: grid;
  gap: 2px;
}

.import-popover button {
  border: 0;
  background: transparent;
  color: var(--ink-2);
  font: inherit;
  font-size: 12px;
  text-align: left;
  padding: 0.5rem 0.6rem;
  border-radius: 5px;
  cursor: pointer;
}

.import-popover button:hover {
  background: var(--surface-2);
  color: var(--ink);
}

.tool-glyph {
  font-size: 15px;
  line-height: 1;
  margin-top: -1px;
}

.toolbar-divider,
.status-divider {
  width: 1px;
  height: 18px;
  background: var(--line);
  margin: 0 4px;
}

.validate-button.has-warnings {
  color: #b45309;
}

.validate-button.has-errors {
  color: #b91c1c;
}

.issue-badge {
  min-width: 17px;
  height: 17px;
  border-radius: 999px;
  padding: 0 4px;
  font-size: 10px;
  font-weight: 700;
  display: inline-grid;
  place-items: center;
  color: #fff;
}

.issue-badge.error,
.tab-badge.error {
  background: #dc2626;
}

.issue-badge.warning,
.tab-badge.warning {
  background: #d97706;
}

.workspace {
  flex: 1;
  min-height: 0;
  display: flex;
}

.canvas-area {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 0;
}

.draft-actions {
  position: absolute;
  left: 50%;
  bottom: 18px;
  transform: translateX(-50%);
  z-index: 6;
  display: flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.35rem 0.45rem;
  border-radius: 999px;
  border: 1px solid rgba(15, 118, 110, 0.35);
  background: rgba(255, 255, 255, 0.96);
  box-shadow: 0 8px 22px rgba(15, 23, 42, 0.16);
  font-size: 12px;
  color: #0f172a;
}

.draft-actions .draft-count {
  padding: 0 0.35rem;
  color: #0f766e;
  font-variant-numeric: tabular-nums;
}

.draft-actions button {
  border: 1px solid #cbd5e1;
  background: #fff;
  color: #0f172a;
  border-radius: 999px;
  padding: 0.3rem 0.7rem;
  font-size: 12px;
  cursor: pointer;
}

.draft-actions button:hover {
  border-color: #0f766e;
  color: #0f766e;
}

.draft-actions .draft-finish {
  border-color: #0f766e;
  background: #0f766e;
  color: #fff;
}

.draft-actions .draft-finish:hover {
  background: #115e59;
  color: #fff;
}

.draft-actions .draft-cancel {
  color: #b91c1c;
}

.draft-actions .draft-cancel:hover {
  border-color: #b91c1c;
  color: #b91c1c;
}

.connect-banner {
  position: absolute;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 5;
  display: flex;
  align-items: center;
  gap: 0.45rem;
  background: rgba(255, 251, 235, 0.96);
  border: 1px solid #fcd34d;
  color: #92400e;
  font-size: 12px;
  border-radius: 999px;
  padding: 0.35rem 0.7rem;
  box-shadow: 0 4px 14px rgba(120, 53, 15, 0.14);
  pointer-events: none;
  white-space: nowrap;
}

.connect-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #f59e0b;
  box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.18);
}

.banner-action {
  pointer-events: auto;
  border: 0;
  background: rgba(146, 64, 14, 0.1);
  color: #92400e;
  border-radius: 999px;
  font: inherit;
  font-size: 10px;
  padding: 0.15rem 0.45rem;
  cursor: pointer;
}

.banner-action:hover {
  background: rgba(146, 64, 14, 0.18);
}

.connect-kind {
  pointer-events: auto;
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border-radius: 999px;
  background: rgba(146, 64, 14, 0.1);
}

.connect-kind button {
  border: 0;
  background: transparent;
  color: #92400e;
  font: inherit;
  font-size: 10px;
  padding: 0.15rem 0.5rem;
  border-radius: 999px;
  cursor: pointer;
}

.connect-kind button.active {
  background: #f59e0b;
  color: #fff;
}

.sidebar {
  flex: none;
  width: 324px;
  min-height: 0;
  background: #fff;
  border-left: 1px solid var(--line);
  display: flex;
  flex-direction: column;
}

.map-meta {
  flex: none;
  padding: 0.85rem 1rem 0.75rem;
  border-bottom: 1px solid var(--line);
}

.map-meta > label {
  display: block;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--muted);
  margin-bottom: 0.3rem;
}

.map-meta input {
  width: 100%;
  border: 1px solid transparent;
  border-radius: 6px;
  padding: 0.3rem 0.35rem;
  margin-left: -0.35rem;
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: 14px;
  font-weight: 650;
  outline: none;
}

.map-meta input:hover {
  border-color: var(--line);
}

.map-meta input:focus {
  border-color: var(--accent);
  background: #fff;
  box-shadow: 0 0 0 3px rgba(79, 70, 229, 0.1);
}

.map-stats {
  display: flex;
  align-items: center;
  gap: 0.8rem;
  margin-top: 0.45rem;
  font-size: 10px;
  color: var(--muted);
}

.map-stats strong {
  color: var(--ink-2);
  font-weight: 650;
}

.bg-indicator {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  min-width: 0;
  margin-top: 0.5rem;
  font-size: 11px;
  color: var(--ink-2);
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 0.3rem 0.5rem;
}

.bg-dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #6366f1;
}

.bg-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bg-remove {
  flex: none;
  border: 0;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 14px;
  line-height: 1;
  padding: 0 0.2rem;
  cursor: pointer;
}

.bg-recalibrate {
  flex: none;
  border: 1px solid var(--line);
  border-radius: 4px;
  background: #fff;
  color: var(--muted);
  font: inherit;
  font-size: 10px;
  padding: 0.15rem 0.3rem;
  cursor: pointer;
}

.bg-recalibrate:hover {
  border-color: var(--accent);
  color: var(--accent-dark);
}

.bg-remove:hover {
  color: var(--danger);
}

.bg-panel {
  margin-top: 0.5rem;
  display: grid;
  /* 单列必须允许收缩：隐式 auto 轨道会被 nowrap 的文件名撑开，导致整块溢出侧栏。 */
  grid-template-columns: minmax(0, 1fr);
  gap: 0.4rem;
  min-width: 0;
}

.bg-move-toggle {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  flex: none;
  border: 1px solid var(--line);
  background: #fff;
  color: var(--muted);
  border-radius: 6px;
  font: inherit;
  font-size: 10px;
  padding: 0.15rem 0.35rem;
  cursor: pointer;
  white-space: nowrap;
}

.bg-move-toggle:hover {
  border-color: #94a3b8;
}

.bg-move-toggle.active {
  color: var(--accent);
  border-color: rgba(79, 70, 229, 0.4);
  background: #eef2ff;
}

.bg-move-toggle .snap-switch {
  width: 22px;
  height: 12px;
}

.bg-move-toggle .snap-switch i {
  width: 8px;
  height: 8px;
}

.bg-move-toggle.active .snap-switch {
  background: var(--accent);
}

.bg-move-toggle.active .snap-switch i {
  transform: translateX(10px);
}

.bg-opacity {
  display: grid;
  gap: 0.2rem;
  min-width: 0;
  font-size: 10px;
  color: var(--muted);
}

.bg-opacity input[type='range'] {
  width: 100%;
}

.bg-tools {
  display: flex;
  gap: 0.4rem;
  align-items: stretch;
  min-width: 0;
}

.bg-tool {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.3rem;
  flex: 1;
  min-width: 0;
  border: 1px solid var(--line);
  background: #fff;
  color: var(--ink-2);
  border-radius: 6px;
  font: inherit;
  font-size: 11px;
  padding: 0.42rem 0.4rem;
  cursor: pointer;
  white-space: nowrap;
}

.bg-tool:hover {
  border-color: #94a3b8;
}

.bg-tool.active {
  color: var(--accent);
  border-color: rgba(79, 70, 229, 0.4);
  background: #eef2ff;
}

.bg-tool .snap-switch {
  width: 22px;
  height: 12px;
}

.bg-tool .snap-switch i {
  width: 8px;
  height: 8px;
}

.bg-tool.active .snap-switch {
  background: var(--accent);
}

.bg-tool.active .snap-switch i {
  transform: translateX(10px);
}

.bg-tool-badge {
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 13px;
  height: 13px;
  border-radius: 50%;
  border: 1px solid #fbbf24;
  background: #fffbeb;
  color: #b45309;
  font-size: 9px;
  font-weight: 700;
  line-height: 1;
}

.bg-tool-note {
  display: flex;
  align-items: flex-start;
  gap: 0.35rem;
  margin: 0;
  font-size: 10px;
  line-height: 1.5;
  color: var(--muted);
}

.bg-tool-note .bg-tool-badge {
  margin-top: 1px;
}

.bg-hint {
  margin: 0;
  font-size: 10px;
  line-height: 1.5;
  color: var(--muted);
}

.bg-delete {
  width: 100%;
  border: 1px solid #fecaca;
  background: #fff;
  color: var(--danger);
  border-radius: 7px;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  padding: 0.45rem 0.6rem;
  cursor: pointer;
}

.bg-delete:hover {
  background: #fef2f2;
  border-color: #fca5a5;
}

.schema {
  margin-left: auto;
  font-size: 9px;
  border: 1px solid var(--line);
  border-radius: 4px;
  padding: 0.05rem 0.3rem;
}

.sidebar-tabs {
  flex: none;
  display: flex;
  border-bottom: 1px solid var(--line);
  padding: 0 0.65rem;
  gap: 0.25rem;
}

.sidebar-tabs button {
  border: 0;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 12px;
  font-weight: 550;
  padding: 0.55rem 0.5rem 0.5rem;
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
}

.sidebar-tabs button:hover {
  color: var(--ink);
}

.sidebar-tabs button.active {
  color: var(--accent);
  border-bottom-color: var(--accent);
}

.tab-badge {
  min-width: 15px;
  height: 15px;
  padding: 0 3px;
  border-radius: 999px;
  color: #fff;
  font-size: 9px;
  display: inline-grid;
  place-items: center;
}

.sidebar-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.statusbar {
  flex: none;
  height: 34px;
  display: flex;
  align-items: center;
  gap: 1rem;
  padding: 0 12px;
  background: #fff;
  border-top: 1px solid var(--line);
  font-size: 11px;
  color: var(--muted);
  position: relative;
  z-index: 10;
}

.mode-hint {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  display: flex;
  align-items: center;
  gap: 0.4rem;
}

.status-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #94a3b8;
}

.mode-connect .status-dot {
  background: var(--warning);
}

.mode-measure .status-dot {
  background: #0ea5e9;
}

.mode-line .status-dot {
  background: #8b5cf6;
}

.status-actions {
  margin-left: auto;
  flex: none;
  display: flex;
  align-items: center;
  gap: 3px;
}

.save-status {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  white-space: nowrap;
}

.save-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #22c55e;
}

.save-status.saving .save-dot {
  background: #f59e0b;
}

.save-status.error {
  color: #b91c1c;
}

.save-status.error .save-dot {
  background: #dc2626;
}

.zoom-button,
.fit-button,
.zoom-value {
  border: 1px solid transparent;
  background: transparent;
  color: var(--ink-2);
  font: inherit;
  font-size: 11px;
  border-radius: 5px;
  height: 23px;
  cursor: pointer;
}

.zoom-button {
  width: 24px;
  font-size: 14px;
  line-height: 1;
}

.zoom-value {
  min-width: 42px;
  font-variant-numeric: tabular-nums;
  color: var(--muted);
}

.fit-button {
  padding: 0 0.4rem;
}

.zoom-button:hover,
.fit-button:hover,
.zoom-value:hover {
  background: var(--surface-2);
  border-color: var(--line);
}

@media (max-width: 1120px) {
  .brand {
    min-width: 0;
  }

  .brand-text p {
    display: none;
  }

  .mode-key {
    display: none;
  }

  .mode-button {
    padding: 0.35rem 0.45rem;
  }

  .tool-button {
    padding: 0.38rem 0.4rem;
  }
}

@media (max-width: 860px) {
  .topbar {
    height: auto;
    min-height: 56px;
    flex-wrap: wrap;
    padding: 8px 10px;
    gap: 8px;
  }

  .brand {
    flex: 1;
  }

  .mode-group {
    order: 3;
  }

  .snap-toggle {
    order: 3;
    margin-left: 0;
  }

  .toolbar-actions {
    order: 4;
    width: 100%;
    margin-left: 0;
    justify-content: flex-end;
  }

  .sidebar {
    width: 280px;
  }
}
</style>
