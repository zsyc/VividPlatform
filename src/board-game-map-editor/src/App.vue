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
  MapEdge,
  MapEdgeEndpoint,
  MapEdgeJunction,
  MapLine,
  MapLineEndpoint,
  MapLineJunction,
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
  releaseLineEndpoints,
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
  cubicControlsFromBezierHandle,
  moveBezierAnchor,
  moveBezierSegmentHandle,
  defaultRoute,
  DEFAULT_LINE_WIDTH,
  distance,
  interiorAngleDeg,
  isSimplePolygon,
  polygonArea,
  polygonRepresentativePoint,
  rotatePoint,
  splitBezierControls,
} from './core/geometry'
import {
  adapterFor,
  edgeJunctionPoint,
  edgeRenderEndpoints,
  edgeRotationCenter,
  geometryRefForNode,
  nearestBezierT,
  nearestLineBezierT,
  resolveEdgeRawEndpoints,
  resolveLineJunctionPoint,
  resolveLinePoints,
  type GeometryRef,
} from './core/geometry-adapters'
import {
  edgeJunctionEndpoint,
  freeEndpoint,
  lineJunctionEndpoint,
  nodeEndpoint,
  visualNodeEndpoint,
} from './core/endpoints'
import {
  findEdgeAnchor,
  materializeEdgeJunction,
} from './core/anchors'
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
  loadStoredNewDefaults,
  loadStoredViewport,
  saveStoredBackground,
  saveStoredDefaultNodeSize,
  saveStoredDefaultShape,
  saveStoredMap,
  saveStoredNewDefaults,
  startupNotices,
  saveStoredViewport,
  type StoredNewDefaults,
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
/** 新建对象的持久化默认值（只含非文字属性）。 */
const storedNewDefaults = loadStoredNewDefaults()
const storedNodeDefaults = storedNewDefaults?.node
const storedAreaDefaults = storedNewDefaults?.area
const storedLineDefaults = storedNewDefaults?.line
const storedEdgeDefaults = storedNewDefaults?.edge

/** 新建节点默认形状：记忆上一次使用过的形状。 */
const defaultShape = ref<NodeShape>(
  storedNodeDefaults?.shape ?? loadStoredDefaultShape() ?? 'circle',
)
/** 新建节点默认尺寸：记忆上一次手动调整过的宽高。 */
const defaultNodeSize = ref(
  storedNodeDefaults?.width && storedNodeDefaults?.height
    ? {
        width: storedNodeDefaults.width,
        height: storedNodeDefaults.height,
      }
    : (loadStoredDefaultNodeSize() ?? {
        width: DEFAULT_NODE_WIDTH,
        height: DEFAULT_NODE_HEIGHT,
      }),
)
/**
 * 新节点草稿：编辑模式下没有选中对象时，右侧属性面板直接编辑它。
 * 它不是文档的一部分，点击空白时才会复制成真正的 MapNode。
 */
const newNodeDraft = ref<MapNode>({
  id: '__new__',
  label: '',
  x: 0,
  y: 0,
  shape: defaultShape.value,
  width: defaultNodeSize.value.width,
  height: defaultNodeSize.value.height,
  ...(storedNodeDefaults?.sides !== undefined
    ? { sides: storedNodeDefaults.sides }
    : {}),
  ...(storedNodeDefaults?.color ? { color: storedNodeDefaults.color } : {}),
  ...(storedNodeDefaults?.opacity !== undefined
    ? { opacity: storedNodeDefaults.opacity }
    : {}),
  ...(storedNodeDefaults?.stroke ? { stroke: storedNodeDefaults.stroke } : {}),
  ...(storedNodeDefaults?.strokeWidth !== undefined
    ? { strokeWidth: storedNodeDefaults.strokeWidth }
    : {}),
  ...(storedNodeDefaults?.showStroke !== undefined
    ? { showStroke: storedNodeDefaults.showStroke }
    : {}),
})
/** 新建面（area）默认属性。 */
const newAreaDraft = ref<MapNode>({
  id: '__new_area__',
  label: '',
  x: 0,
  y: 0,
  primitive: 'area',
  points: [],
  color: storedAreaDefaults?.color ?? '#ffffff',
  opacity: storedAreaDefaults?.opacity ?? 0.6,
  ...(storedAreaDefaults?.stroke ? { stroke: storedAreaDefaults.stroke } : {}),
  ...(storedAreaDefaults?.strokeWidth !== undefined
    ? { strokeWidth: storedAreaDefaults.strokeWidth }
    : {}),
  showStroke: storedAreaDefaults?.showStroke ?? true,
})
/** 新建独立线条默认属性。 */
const newLineDraft = ref<MapLine>({
  id: '__new_line__',
  from: freeEndpoint({ x: 0, y: 0 }),
  to: freeEndpoint({ x: 0, y: 0 }),
  route:
    storedLineDefaults?.route?.type === 'bezier'
      ? storedLineDefaults.route
      : { type: 'polyline', points: [] },
  color: storedLineDefaults?.color ?? '#475569',
  width: storedLineDefaults?.width ?? 3,
  opacity: storedLineDefaults?.opacity ?? 1,
  dash: storedLineDefaults?.dash ?? 'solid',
  startCap: storedLineDefaults?.startCap ?? 'none',
  endCap: storedLineDefaults?.endCap ?? 'none',
  arrowStyle: storedLineDefaults?.arrowStyle ?? 'triangle',
  arrowSize: storedLineDefaults?.arrowSize ?? 14,
})
/** 新建连线默认属性。 */
const newEdgeDraft = ref<MapEdge>({
  id: '__new_edge__',
  from: nodeEndpoint('__from__'),
  to: nodeEndpoint('__to__'),
  route: {
    type:
      storedEdgeDefaults?.routeType === 'orthogonal' ||
      storedEdgeDefaults?.routeType === 'bezier'
        ? storedEdgeDefaults.routeType
        : 'straight',
    points: [],
  },
  color: storedEdgeDefaults?.color ?? '#64748b',
  width: storedEdgeDefaults?.width ?? DEFAULT_LINE_WIDTH,
  opacity: storedEdgeDefaults?.opacity ?? 1,
  dash: storedEdgeDefaults?.dash ?? 'solid',
  directed: storedEdgeDefaults?.directed ?? false,
  startCap: storedEdgeDefaults?.startCap ?? 'none',
  endCap: storedEdgeDefaults?.endCap ?? 'none',
  arrowStyle: storedEdgeDefaults?.arrowStyle ?? 'triangle',
  arrowSize: storedEdgeDefaults?.arrowSize ?? 14,
})
if (storedEdgeDefaults?.cornerRadius !== undefined) {
  newEdgeDraft.value.route.cornerRadius = storedEdgeDefaults.cornerRadius
}
connectDirected.value = newEdgeDraft.value.directed === true
/** 当前工具对应的「新建默认属性」面板类型；null = 不在新建准备态。 */
const creatingKind = computed<'node' | 'line' | 'area' | 'edge' | null>(() => {
  if (!isSelectionEmpty(selection.value) || backgroundEditable.value) return null
  if (mode.value === 'select' && createOnEmpty.value) return 'node'
  if (mode.value === 'line' && !branchDraftSource.value) return 'line'
  if (mode.value === 'area' && lineDraftPoints.value.length === 0) return 'area'
  if (mode.value === 'connect' && !connectStartId.value) return 'edge'
  return null
})
const activeDraftNode = computed(() =>
  creatingKind.value === 'area' ? newAreaDraft.value : newNodeDraft.value,
)
/** 按草稿 ID 取新建默认值；不是草稿则返回 null。 */
function draftNodeById(id: string): MapNode | null {
  if (id === newNodeDraft.value.id) return newNodeDraft.value
  if (id === newAreaDraft.value.id) return newAreaDraft.value
  return null
}

/** 把某个已有节点的非文字属性回写到对应新建草稿。 */
function rememberNodeDefaultsFrom(
  node: MapNode,
  includeGeometry = false,
): void {
  const target =
    node.primitive === 'area' ? newAreaDraft.value : newNodeDraft.value
  target.color = node.color
  target.opacity = node.opacity
  target.stroke = node.stroke
  target.strokeWidth = node.strokeWidth
  target.showStroke = node.showStroke
  if (includeGeometry && node.primitive !== 'area') {
    if (node.shape) target.shape = node.shape
    if (node.width !== undefined) target.width = node.width
    if (node.height !== undefined) target.height = node.height
    if (node.sides !== undefined) target.sides = node.sides
  }
}

/** 把某条已有独立线条的非文字属性回写到新建线条草稿。 */
function rememberLineDefaultsFrom(line: MapLine, includeRoute = false): void {
  const target = newLineDraft.value
  if (includeRoute) {
    target.route = {
      type: line.route.type === 'bezier' ? 'bezier' : 'polyline',
      points:
        line.route.type === 'bezier'
          ? line.route.points.map((point) => ({ ...point }))
          : [],
      ...(line.route.cornerRadius !== undefined
        ? { cornerRadius: line.route.cornerRadius }
        : {}),
    }
  }
  target.color = line.color
  target.width = line.width
  target.opacity = line.opacity
  target.dash = line.dash
  target.startCap = line.startCap
  target.endCap = line.endCap
  target.arrowStyle = line.arrowStyle
  target.arrowSize = line.arrowSize
}

function rememberLineCornerRadius(line: MapLine): void {
  if (line.route.cornerRadius !== undefined) {
    newLineDraft.value.route.cornerRadius = line.route.cornerRadius
  } else {
    delete newLineDraft.value.route.cornerRadius
  }
}

function rememberEdgeCornerRadius(edge: MapEdge): void {
  if (edge.route.cornerRadius !== undefined) {
    newEdgeDraft.value.route.cornerRadius = edge.route.cornerRadius
  } else {
    delete newEdgeDraft.value.route.cornerRadius
  }
}

/** 把某条已有连线的非文字属性回写到新建连线草稿。 */
function rememberEdgeDefaultsFrom(edge: MapEdge, includeRoute = false): void {
  const target = newEdgeDraft.value
  if (includeRoute) {
    target.route.type = edge.route.type
    if (edge.route.cornerRadius !== undefined) {
      target.route.cornerRadius = edge.route.cornerRadius
    } else {
      delete target.route.cornerRadius
    }
  }
  target.color = edge.color
  target.width = edge.width
  target.opacity = edge.opacity
  target.dash = edge.dash
  target.directed = edge.directed === true
  target.startCap = edge.startCap
  target.endCap = edge.endCap
  target.arrowStyle = edge.arrowStyle
  target.arrowSize = edge.arrowSize
  connectDirected.value = target.directed
}

/** 把三个新建草稿中「除文字外」的属性写进 localStorage。 */
function persistNewDefaults(): void {
  const node = newNodeDraft.value
  const area = newAreaDraft.value
  const line = newLineDraft.value
  const payload: StoredNewDefaults = {
    node: {
      shape: node.shape,
      width: node.width,
      height: node.height,
      sides: node.sides,
      color: node.color,
      opacity: node.opacity,
      stroke: node.stroke,
      strokeWidth: node.strokeWidth,
      showStroke: node.showStroke,
    },
    area: {
      color: area.color,
      opacity: area.opacity,
      stroke: area.stroke,
      strokeWidth: area.strokeWidth,
      showStroke: area.showStroke,
    },
    line: {
      route: line.route,
      color: line.color,
      width: line.width,
      opacity: line.opacity,
      dash: line.dash,
      startCap: line.startCap,
      endCap: line.endCap,
      arrowStyle: line.arrowStyle,
      arrowSize: line.arrowSize,
    },
    edge: {
      routeType: newEdgeDraft.value.route.type,
      cornerRadius: newEdgeDraft.value.route.cornerRadius,
      color: newEdgeDraft.value.color,
      width: newEdgeDraft.value.width,
      opacity: newEdgeDraft.value.opacity,
      dash: newEdgeDraft.value.dash,
      directed: newEdgeDraft.value.directed,
      startCap: newEdgeDraft.value.startCap,
      endCap: newEdgeDraft.value.endCap,
      arrowStyle: newEdgeDraft.value.arrowStyle,
      arrowSize: newEdgeDraft.value.arrowSize,
    },
  }
  saveStoredNewDefaults(payload)
}
/** 编辑模式开/关：关时空白点击不新建节点。 */
const createOnEmpty = ref(true)
/** 测量类型（先选择再测量）。 */
const measureType = ref<MeasurementType>('length')
/** 测量待确认点（世界坐标），攒够 2（长度）/ 3（角度）个点即记录为测量并清空。 */
const measurePending = ref<Point[]>([])
/** 多段绘制状态；贝塞尔的锚点与切线确认阶段共用这组点/控制柄草稿。 */
const lineDraftPoints = ref<Point[]>([])
const lineDraftHandles = ref<(Point | null)[]>([])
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
 * 当前正在绘制的分支来源：起点锚定在某个 Junction 上。
 * - domain 'edge'：从 Edge Junction 出发，完成后得到 MapEdge（拓扑连接）；
 * - domain 'line'：从 Line Junction 出发，完成后得到受约束 MapLine（线条分支）。
 */
const branchDraftSource = ref<{
  domain: 'edge' | 'line'
  ownerId: string
  junctionId: string
  point: Point
  /** 草稿阶段临时创建的东西；取消绘制时回滚。 */
  cleanup?: { junctionId: string; insertedPointIdx?: number }
} | null>(null)
/** 分支从哪种模式发起；完成/取消后回到这里（例如连接模式）。 */
let branchReturnMode: EditorMode | null = null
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
    {
      line: MapLine
      from: MapLineEndpoint
      to: MapLineEndpoint
      /** 拖动起点的世界坐标（解析后的起点），用于计算位移。 */
      anchor: Point
      points: Point[]
    }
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
    if (newLineDraft.value.route.type === 'bezier') {
      if (count === 0) {
        return '贝塞尔：左键单击放置首个锚点 · 左键拖拽平移画布 · 右键结束 · Esc 取消'
      }
      if (count > 0 && lineDraftHandles.value.at(-1) === null) {
        return `贝塞尔：已放 ${count} 个锚点 · 移动鼠标调曲率 · 左键单击确认切线 · 右键结束 · 左键拖拽平移画布 · Esc 取消`
      }
      return `贝塞尔：已确认切线 · 左键单击放置下一锚点 · 左键拖拽平移画布 · 右键结束 · Esc 取消`
    }
    if (count > 0) {
      return `线条模式：已放 ${count} 个点 · 左键单击添加 · 双击闭合 · 左键拖拽平移画布 · 右键结束 · Esc 放弃最后一点并固定 · 按住 Ctrl 关吸附`
    }
    return '线条模式：左键单击落点（可吸附）· 左键拖拽平移画布 · 右键结束 · Esc 取消'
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
  lineDraftHandles.value = []
  abortBranchDraft()
})

function setMode(next: EditorMode): void {
  if (mode.value === next) {
    if (next === 'line') sidebarTab.value = 'inspector'
    return
  }
  commitPendingFieldEdit()
  mode.value = next
  if (next === 'line') sidebarTab.value = 'inspector'
  connectStartId.value = null
  if (next !== 'measure') measurePending.value = []
  if (next !== 'select') backgroundEditable.value = false
  if (
    next === 'connect' ||
    next === 'measure' ||
    next === 'line' ||
    next === 'area'
  ) {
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
  lineDraftHandles.value = []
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

/** 线条模式：普通路线点击追加点；贝塞尔交替确认切线与放置锚点。 */
function onAddLine(x: number, y: number): void {
  const point = { x: roundCoord(x), y: roundCoord(y) }
  const points = lineDraftPoints.value
  if (
    mode.value === 'line' &&
    !branchDraftSource.value &&
    newLineDraft.value.route.type === 'bezier' &&
    points.length >= 2 &&
    lineDraftHandles.value.at(-1) === null
  ) {
    // Confirm the exterior handle for the latest completed segment.
    lineDraftHandles.value = lineDraftHandles.value.map((handle, index) =>
      index === lineDraftHandles.value.length - 1 ? point : handle,
    )
    return
  }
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
    lineDraftHandles.value = []
  }
  const branch = branchDraftSource.value
  if (branch && points.length > 0) {
    // 终点落在节点 / 连接点上：直接完成分支，不需要再按右键。
      const bound = findBranchTarget(branch, point)
      if (bound) {
        lineDraftPoints.value = [...points, point]
        lineDraftHandles.value = [...lineDraftHandles.value, null]
        finishLine(bound)
      return
    }
  }
  lineDraftPoints.value = [...points, point]
  if (points.length > 0 && mode.value === 'line' && newLineDraft.value.route.type === 'bezier') {
    lineDraftHandles.value = [...lineDraftHandles.value, null]
  }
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
  const defaults = newAreaDraft.value
  const node: MapNode = {
    id: makeId('node'),
    label: defaults.label.trim() || nextNodeLabel(doc.value.nodes),
    x: roundCoord(representative?.x ?? bounds.x + bounds.width / 2),
    y: roundCoord(representative?.y ?? bounds.y + bounds.height / 2),
    primitive: 'area',
    points: vertices,
    ...(defaults.color ? { color: defaults.color } : { color: '#ffffff' }),
    ...(defaults.opacity !== undefined
      ? { opacity: defaults.opacity }
      : { opacity: 0.6 }),
    ...(defaults.stroke ? { stroke: defaults.stroke } : {}),
    ...(defaults.strokeWidth !== undefined
      ? { strokeWidth: defaults.strokeWidth }
      : {}),
    ...(defaults.showStroke !== undefined
      ? { showStroke: defaults.showStroke }
      : { showStroke: true }),
    ...(defaults.name ? { name: defaults.name } : {}),
    ...(defaults.region ? { region: defaults.region } : {}),
    ...(defaults.textStyles
      ? {
          textStyles: {
            label: defaults.textStyles.label
              ? {
                  ...defaults.textStyles.label,
                  offset: defaults.textStyles.label.offset
                    ? { ...defaults.textStyles.label.offset }
                    : undefined,
                }
              : undefined,
            name: defaults.textStyles.name
              ? {
                  ...defaults.textStyles.name,
                  offset: defaults.textStyles.name.offset
                    ? { ...defaults.textStyles.name.offset }
                    : undefined,
                }
              : undefined,
            region: defaults.textStyles.region
              ? {
                  ...defaults.textStyles.region,
                  offset: defaults.textStyles.region.offset
                    ? { ...defaults.textStyles.region.offset }
                    : undefined,
                }
              : undefined,
          },
        }
      : {}),
  }
  transact(() => {
    doc.value.nodes.push(node)
  })
  // 文字内容按单个面重置；颜色/透明度/边框继续作为下一个面的默认值。
  defaults.label = ''
  defaults.name = undefined
  defaults.region = undefined
  selection.value = selectSingle('node', node.id)
  sidebarTab.value = 'inspector'
  return node
}

function finishLine(prebound?: BoundBranchTarget): void {
  const points = [...lineDraftPoints.value]
  const handles = [...lineDraftHandles.value]
  lineDraftPoints.value = []
  lineDraftHandles.value = []
  if (points.length === 0) return
  if (mode.value === 'area') {
    const node = createAreaNode(points)
    if (!node) {
      lineDraftPoints.value = points
      lineDraftHandles.value = handles
      return
    }
    addToast(`已添加 ${node.points?.length ?? 0} 边形面`, 'success')
    return
  }
  if (points.length < 2) {
    abortBranchDraft(true)
    if (points.length === 1) addToast('线条至少需要两个点，已取消', 'warning')
    return
  }
  const created = createLine(trimLineTail(points), prebound, handles)
  if (!created) {
    // 分支仍未绑定目标：保留草稿，让用户继续画或按 Esc 取消。
    lineDraftPoints.value = points
    lineDraftHandles.value = handles
    return
  }
  if (created.from.kind === 'edge-junction') {
    addToast('已添加连线，可继续拖动端点或连接点调整', 'success')
    return
  }
  const line = created as MapLine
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
  const handles = [...lineDraftHandles.value]
  lineDraftPoints.value = []
  lineDraftHandles.value = []
  if (points.length === 0) return
  if (mode.value === 'area') {
    const node = createAreaNode(points)
    if (!node) {
      lineDraftPoints.value = points
      lineDraftHandles.value = handles
      return
    }
    addToast(`已添加 ${node.points?.length ?? 0} 边形面`, 'success')
    return
  }
  if (points.length < 2) {
    abortBranchDraft(true)
    if (points.length === 1) addToast('线条至少需要两个点，已取消', 'warning')
    return
  }
  const created = createLine([...points, { ...points[0] }], undefined, [...handles, handles[0] ?? null])
  if (!created) {
    lineDraftPoints.value = points
    lineDraftHandles.value = handles
    return
  }
  if (created.from.kind === 'edge-junction') {
    addToast('已添加连线', 'success')
    return
  }
  const line = created as MapLine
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
  const handles = [...lineDraftHandles.value]
  if (points.length === 0) return
  const kept = points.slice(0, -1)
  const keptHandles = handles.slice(0, -1)
  if (mode.value === 'area') {
    if (kept.length < 3) {
      lineDraftPoints.value = []
      lineDraftHandles.value = []
      abortBranchDraft(true)
      addToast('已放弃最后一个点，剩余顶点不足，面绘制取消', 'info')
      return
    }
    lineDraftPoints.value = []
    lineDraftHandles.value = []
    const node = createAreaNode(kept)
    if (!node) {
      lineDraftPoints.value = points
      lineDraftHandles.value = handles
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
    lineDraftHandles.value = []
    abortBranchDraft(true)
    addToast('已放弃最后一个点，剩余点数不足，画线取消', 'info')
    return
  }
  lineDraftPoints.value = []
  lineDraftHandles.value = []
  const cleaned = trimLineTail(kept)
  const created = createLine(cleaned, undefined, keptHandles)
  if (!created) {
    lineDraftPoints.value = points
    lineDraftHandles.value = handles
    return
  }
  if (created.from.kind === 'edge-junction') {
    addToast('已放弃最后一个点，固定为连线', 'success')
    return
  }
  const line = created as MapLine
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

/**
 * 放弃绘制中的分支：清空草稿。
 * 若这次分支已经临时创建了锚点 / 插入了路线点，取消时一并回滚，
 * 避免留下无法单独删除的孤儿 Junction。
 */
function abortBranchDraft(restoreReturnMode = false): void {
  const branch = branchDraftSource.value
  const hadBranch = Boolean(branch)
  if (branch?.cleanup) rollbackBranchCleanup(branch)
  branchDraftSource.value = null
  if (restoreReturnMode && hadBranch) {
    restoreBranchReturnMode()
  } else {
    branchReturnMode = null
  }
}

/** 回滚分支草稿阶段创建的 Junction 与自动插入的路线点。 */
function rollbackBranchCleanup(branch: {
  domain: 'edge' | 'line'
  ownerId: string
  cleanup?: { junctionId: string; insertedPointIdx?: number }
}): void {
  const cleanup = branch.cleanup
  if (!cleanup) return
  if (branch.domain === 'edge') {
    const edge = findEdge(doc.value, branch.ownerId)
    if (edge?.junctions) {
      edge.junctions = edge.junctions.filter(
        (item) => item.id !== cleanup.junctionId,
      )
      if (cleanup.insertedPointIdx !== undefined) {
        removeRoutePointSilently(edge.route, cleanup.insertedPointIdx)
        shiftEdgeJunctionIndices(edge.id, cleanup.insertedPointIdx + 1, -1)
      }
      if (edge.junctions.length === 0) delete edge.junctions
    }
    return
  }
  const line = findLine(doc.value, branch.ownerId)
  if (!line?.junctions) return
  line.junctions = line.junctions.filter(
    (item) => item.id !== cleanup.junctionId,
  )
  if (cleanup.insertedPointIdx !== undefined) {
    removeRoutePointSilently(line.route, cleanup.insertedPointIdx)
    shiftLineJunctionIndices(line.id, cleanup.insertedPointIdx + 1, -1)
  }
  if (line.junctions.length === 0) delete line.junctions
}

/** 删除草稿插入的路线点；折线删空后退回直线。 */
function removeRoutePointSilently(
  route: MapEdge['route'],
  index: number,
): void {
  if (!route.points[index]) return
  route.points.splice(index, 1)
  if (route.type === 'polyline' && route.points.length === 0) {
    route.type = 'straight'
  }
}

/** 分支完成/取消后回到发起时的模式；从连接模式发起就回连接模式。 */
function restoreBranchReturnMode(): void {
  const target = branchReturnMode
  branchReturnMode = null
  if (target && mode.value !== target) setMode(target)
}

/** 取消当前线条 / 面 / 分支草稿，保证任何失败状态都有明确出口。 */
function cancelDraft(): void {
  if (lineDraftPoints.value.length === 0 && !branchDraftSource.value) return
  lineDraftPoints.value = []
  lineDraftHandles.value = []
  abortBranchDraft(true)
  addToast('已取消当前绘制', 'info')
}

/** 撤销草稿的最后一个顶点；清空后自动退出绘制。 */
function removeLastDraftPoint(): void {
  const points = lineDraftPoints.value
  if (points.length === 0) return
  if (
    mode.value === 'line' &&
    newLineDraft.value.route.type === 'bezier' &&
    points.length >= 2 &&
    lineDraftHandles.value.at(-1) !== null
  ) {
    lineDraftHandles.value = lineDraftHandles.value.map((handle, index) =>
      index === lineDraftHandles.value.length - 1 ? null : handle,
    )
    addToast('已撤销最后一个切线确认', 'info')
    return
  }
  lineDraftPoints.value = points.slice(0, -1)
  lineDraftHandles.value = lineDraftHandles.value.slice(0, -1)
  if (lineDraftPoints.value.length === 0) {
    abortBranchDraft(true)
    addToast('已撤销最后一个点，绘制取消', 'info')
    return
  }
  addToast(
    `已撤销上一个点，剩余 ${lineDraftPoints.value.length} 个点`,
    'info',
  )
}

function branchStyleDefaults(): Partial<MapLine> | null {
  const branch = branchDraftSource.value
  if (!branch) return null
  if (branch.domain === 'edge') {
    const edge = findEdge(doc.value, branch.ownerId)
    if (!edge) return null
    return {
      color: edge.color ?? '#64748b',
      width: edge.width ?? DEFAULT_LINE_WIDTH,
      opacity: edge.opacity ?? 1,
      dash: edge.dash ?? 'solid',
      startCap: edge.startCap ?? 'none',
      endCap: edge.endCap ?? (edge.directed ? 'arrow' : 'none'),
      arrowStyle: edge.arrowStyle ?? 'triangle',
      arrowSize: edge.arrowSize ?? 14,
    }
  }
  const line = findLine(doc.value, branch.ownerId)
  if (!line) return null
  return {
    color: line.color ?? '#475569',
    width: line.width ?? DEFAULT_LINE_WIDTH,
    opacity: line.opacity ?? 1,
    dash: line.dash ?? 'solid',
    startCap: line.startCap ?? 'none',
    endCap: line.endCap ?? 'none',
    arrowStyle: line.arrowStyle ?? 'triangle',
    arrowSize: line.arrowSize ?? 14,
  }
}

function createLine(
  points: Point[],
  prebound?: BoundBranchTarget,
  handles: (Point | null)[] = [],
): MapLine | MapEdge | null {
  const from = points[0]
  const to = points[points.length - 1]
  const middle = points.slice(1, -1)
  const branch = branchDraftSource.value
  const defaults = branchStyleDefaults() ?? newLineDraft.value
  const routeDefaults = branch ? { type: 'straight' as const, points: [] } : newLineDraft.value.route
  let route: MapLine['route']
  if (routeDefaults.type === 'bezier' && points.length >= 2) {
    route = { type: 'bezier', points: bezierDraftControls(points, handles) }
  } else if (middle.length > 0) {
    route = {
      type: routeDefaults.type === 'orthogonal' ? 'orthogonal' : 'polyline',
      points: middle,
      ...(routeDefaults.cornerRadius !== undefined
        ? { cornerRadius: routeDefaults.cornerRadius }
        : {}),
    }
  } else if (routeDefaults.type === 'straight') {
    route = { type: 'straight', points: [] }
  } else if (routeDefaults.type === 'polyline') {
    route = { type: 'polyline', points: [] }
  } else {
    route = defaultRoute(routeDefaults.type, from, to)
    if (routeDefaults.cornerRadius !== undefined) {
      route.cornerRadius = routeDefaults.cornerRadius
    }
  }
  if (branch) {
    const bound = prebound ?? findBranchTarget(branch, to)
    if (branch.domain === 'edge') {
      // 连接分支 = 一条新的 MapEdge，端点引用源 Junction 与目标。
      if (!bound || bound.domain !== 'edge') {
        addToast(
          '连线末端必须落在节点或连线连接点上：继续点击目标，Backspace 撤销上一点，Esc 取消',
          'warning',
        )
        return null
      }
      const source = findEdge(doc.value, branch.ownerId)
      const style = source ?? newEdgeDraft.value
      // 分支就是普通连线：方向与箭头跟随来源连线，不再强制无向。
      const directed = source?.directed === true
      const endCap = style.endCap ?? (directed ? ('arrow' as LineCap) : 'none')
      const branchRouteType = newEdgeDraft.value.route.type
      const edgeRoute: MapEdge['route'] =
        branchRouteType === 'bezier'
          ? { type: 'bezier', points: bezierDraftControls(points, handles) }
          : branchRouteType === 'orthogonal' && middle.length > 0
            ? { type: 'orthogonal', points: middle }
            : middle.length > 0
              // Explicit waypoints in the branch-drawing gesture remain a polyline.
              ? { type: 'polyline', points: middle }
              : defaultRoute(branchRouteType, branch.point, bound.point)
      if (newEdgeDraft.value.route.cornerRadius !== undefined) {
        edgeRoute.cornerRadius = newEdgeDraft.value.route.cornerRadius
      }
      const edge: MapEdge = {
        id: makeId('edge'),
        from: edgeJunctionEndpoint(branch.ownerId, branch.junctionId),
        to: bound.endpoint,
        route: edgeRoute,
        ...(style.color ? { color: style.color } : {}),
        ...(style.width !== undefined ? { width: style.width } : {}),
        ...(style.dash ? { dash: style.dash } : {}),
        ...(style.opacity !== undefined ? { opacity: style.opacity } : {}),
        ...(style.startCap ? { startCap: style.startCap } : {}),
        ...(endCap && endCap !== 'none' ? { endCap } : {}),
        ...(style.arrowStyle ? { arrowStyle: style.arrowStyle } : {}),
        ...(style.arrowSize !== undefined ? { arrowSize: style.arrowSize } : {}),
        ...(directed ? { directed: true } : {}),
      }
      transact(() => {
        doc.value.edges.push(edge)
      })
      branchDraftSource.value = null
      selection.value = selectSingle('edge', edge.id)
      sidebarTab.value = 'inspector'
      resetLineDraftText()
      restoreBranchReturnMode()
      return edge
    }

    // 线条分支 = 受约束的 MapLine：起点引用 Line Junction，终点可自由。
    const branchLine: MapLine = {
      id: makeId('line'),
      from: lineJunctionEndpoint(branch.ownerId, branch.junctionId),
      to:
        bound &&
        (bound.endpoint.kind === 'node' ||
          bound.endpoint.kind === 'line-junction')
          ? bound.endpoint
          : freeEndpoint(to),
      route,
      ...(defaults.color ? { color: defaults.color } : {}),
      ...(defaults.width !== undefined ? { width: defaults.width } : {}),
      ...(defaults.dash ? { dash: defaults.dash } : {}),
      ...(defaults.opacity !== undefined ? { opacity: defaults.opacity } : {}),
      ...(defaults.startCap ? { startCap: defaults.startCap } : {}),
      ...(defaults.endCap ? { endCap: defaults.endCap } : {}),
      ...(defaults.arrowStyle ? { arrowStyle: defaults.arrowStyle } : {}),
      ...(defaults.arrowSize !== undefined
        ? { arrowSize: defaults.arrowSize }
        : {}),
    }
    transact(() => {
      doc.value.lines.push(branchLine)
    })
    branchDraftSource.value = null
    selection.value = selectSingle('line', branchLine.id)
    sidebarTab.value = 'inspector'
    resetLineDraftText()
    restoreBranchReturnMode()
    return branchLine
  }

  const line: MapLine = {
    id: makeId('line'),
    from: freeEndpoint(from),
    to: freeEndpoint(to),
    route,
    ...(defaults.color ? { color: defaults.color } : {}),
    ...(defaults.width !== undefined ? { width: defaults.width } : {}),
    ...(defaults.dash ? { dash: defaults.dash } : {}),
    ...(defaults.opacity !== undefined ? { opacity: defaults.opacity } : {}),
    ...(defaults.startCap ? { startCap: defaults.startCap } : {}),
    ...(defaults.endCap ? { endCap: defaults.endCap } : {}),
    ...(defaults.arrowStyle ? { arrowStyle: defaults.arrowStyle } : {}),
    ...(defaults.arrowSize !== undefined
      ? { arrowSize: defaults.arrowSize }
      : {}),
    ...(defaults.label ? { label: defaults.label } : {}),
    ...(defaults.textStyle
      ? {
          textStyle: {
            ...defaults.textStyle,
            offset: defaults.textStyle.offset
              ? { ...defaults.textStyle.offset }
              : undefined,
          },
        }
      : {}),
    ...(defaults.labels && route.type === 'polyline'
      ? {
          labels: defaults.labels.map((label) => ({
            ...label,
            offset: label.offset ? { ...label.offset } : undefined,
          })),
        }
      : {}),
  }
  transact(() => {
    // 普通吸附只保存坐标；只有显式从 Junction 发起的分支建立依赖。
    doc.value.lines.push(line)
  })
  branchDraftSource.value = null
  selection.value = selectSingle('line', line.id)
  sidebarTab.value = 'inspector'
  resetLineDraftText()
  restoreBranchReturnMode()
  return line
}

/** 线条文字属于单条线；创建后清空，样式/颜色默认值继续保留。 */
function resetLineDraftText(): void {
  newLineDraft.value.label = ''
  newLineDraft.value.labels = undefined
}

function addNodeAt(x: number, y: number): void {
  const draft = newNodeDraft.value
  const node: MapNode = {
    ...draft,
    id: makeId('node'),
    label: draft.label.trim() || nextNodeLabel(doc.value.nodes),
    x,
    y,
    shape: draft.shape ?? defaultShape.value,
    width: roundCoord(draft.width ?? defaultNodeSize.value.width),
    height: roundCoord(draft.height ?? defaultNodeSize.value.height),
    textStyles: draft.textStyles
      ? {
          label: draft.textStyles.label
            ? {
                ...draft.textStyles.label,
                offset: draft.textStyles.label.offset
                  ? { ...draft.textStyles.label.offset }
                  : undefined,
              }
            : undefined,
          name: draft.textStyles.name
            ? {
                ...draft.textStyles.name,
                offset: draft.textStyles.name.offset
                  ? { ...draft.textStyles.name.offset }
                  : undefined,
              }
            : undefined,
          region: draft.textStyles.region
            ? {
                ...draft.textStyles.region,
                offset: draft.textStyles.region.offset
                  ? { ...draft.textStyles.region.offset }
                  : undefined,
              }
            : undefined,
        }
      : undefined,
  }
  transact(() => {
    doc.value.nodes.push(node)
  })
  // 文字内容属于单个节点；创建后清空，视觉默认值继续保留给下一个节点。
  draft.label = ''
  draft.name = undefined
  draft.region = undefined
  selection.value = selectSingle('node', node.id)
  sidebarTab.value = 'inspector'
}

function setConnectDirected(directed: boolean): void {
  connectDirected.value = directed
  newEdgeDraft.value.directed = directed
  persistNewDefaults()
}

/** 连接模式下点击已有线条：从它的视觉锚定节点继续连线。 */
function connectFromLine(lineId: string): void {
  const line = findLine(doc.value, lineId)
  if (!line) return
  const points = resolveLinePoints(doc.value, line)
  let nodeId: string | null =
    line.from.kind === 'node'
      ? line.from.nodeId
      : line.to.kind === 'node'
        ? line.to.nodeId
        : null
  if (!nodeId && points) {
    const near = doc.value.nodes.find(
      (node) =>
        distance(node, points.from) < 0.5 || distance(node, points.to) < 0.5,
    )
    nodeId = near?.id ?? null
  }
  if (!nodeId) {
    addToast('这条线没有锚定节点，无法从它开始连线', 'warning')
    return
  }
  connectNode(nodeId)
}

/** 只读探测：落点是否在任一连线上。 */
function findEdgeAnchorAtPreview(
  point: Point,
  threshold: number,
): { point: Point } | null {
  const hit = findEdgeAnchor(doc.value, point, threshold)
  return hit ? { point: hit.point } : null
}

/** 连接模式：起点节点已选，落点在另一条连线上 → 吸附并新建连接点后连通。 */
function connectAtPoint(x: number, y: number): void {
  const startId = connectStartId.value
  if (!startId) return
  const from = findNode(doc.value, startId)
  const threshold = 18 / Math.max(viewport.value.k, 0.01)
  if (!from) {
    connectStartId.value = null
    return
  }
  const target = findEdgeAnchorAtPreview({ x, y }, threshold)
  if (!target) {
    connectStartId.value = null
    addToast('没有落在连线上，已取消连接起点', 'info')
    return
  }
  const defaults = newEdgeDraft.value
  const directed = connectDirected.value
  const endCap =
    directed && (!defaults.endCap || defaults.endCap === 'none')
      ? ('arrow' as LineCap)
      : defaults.endCap
  let createdId: string | null = null
  transact(() => {
    const endpoint = materializeEdgeJunction(doc.value, { x, y }, threshold)
    if (!endpoint) return
    let route = defaultRoute(defaults.route.type, from, target.point)
    if (defaults.route.cornerRadius !== undefined) {
      route = { ...route, cornerRadius: defaults.route.cornerRadius }
    }
    const edge: MapEdge = {
      id: makeId('edge'),
      from: nodeEndpoint(from.id),
      to: endpoint,
      route,
      ...(defaults.color ? { color: defaults.color } : {}),
      ...(defaults.width !== undefined ? { width: defaults.width } : {}),
      ...(defaults.dash ? { dash: defaults.dash } : {}),
      ...(defaults.opacity !== undefined ? { opacity: defaults.opacity } : {}),
      ...(directed ? { directed: true } : {}),
      ...(defaults.startCap ? { startCap: defaults.startCap } : {}),
      ...(endCap ? { endCap } : {}),
      ...(defaults.arrowStyle ? { arrowStyle: defaults.arrowStyle } : {}),
      ...(defaults.arrowSize !== undefined
        ? { arrowSize: defaults.arrowSize }
        : {}),
    }
    doc.value.edges.push(edge)
    createdId = edge.id
  })
  connectStartId.value = null
  if (createdId) {
    selection.value = selectSingle('edge', createdId)
    addToast('已连接到连线连接点', 'success')
  }
}

function enterGeometryEdit(): void {
  setMode('select')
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
    if (
      hasConnection(doc.value, nodeEndpoint(from.id), nodeEndpoint(node.id), true)
    ) {
      connectStartId.value = null
      addToast('这两个节点之间已经有同向连接', 'warning')
      return
    }
    // 已有无向连接：原地转为有向，必要时交换端点并反转路线。
    const undirected = findUndirectedEdge(
      doc.value,
      nodeEndpoint(from.id),
      nodeEndpoint(node.id),
    )
    if (undirected) {
      transact(() => {
        const target = findEdge(doc.value, undirected.id)
        if (!target) return
        const oriented = orientEdge(
          target,
          nodeEndpoint(from.id),
          nodeEndpoint(node.id),
        )
        target.from = oriented.from
        target.to = oriented.to
        target.route = oriented.route
        target.junctions = oriented.junctions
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
  } else if (
    hasConnection(doc.value, nodeEndpoint(from.id), nodeEndpoint(node.id))
  ) {
    // 无向模式：任意已有连接都阻止。
    connectStartId.value = null
    addToast('这两个节点之间已经有连接', 'warning')
    return
  }

  const edgeDefaults = newEdgeDraft.value
  const endCap =
    directed && (!edgeDefaults.endCap || edgeDefaults.endCap === 'none')
      ? ('arrow' as LineCap)
      : edgeDefaults.endCap
  let edgeRoute = defaultRoute(edgeDefaults.route.type, from, node)
  if (edgeDefaults.route.cornerRadius !== undefined) {
    edgeRoute = {
      ...edgeRoute,
      cornerRadius: edgeDefaults.route.cornerRadius,
    }
  }
  const edge: MapEdge = {
    id: makeId('edge'),
    from: nodeEndpoint(from.id),
    to: nodeEndpoint(node.id),
    route: edgeRoute,
    ...(edgeDefaults.color ? { color: edgeDefaults.color } : {}),
    ...(edgeDefaults.width !== undefined ? { width: edgeDefaults.width } : {}),
    ...(edgeDefaults.dash ? { dash: edgeDefaults.dash } : {}),
    ...(edgeDefaults.opacity !== undefined
      ? { opacity: edgeDefaults.opacity }
      : {}),
    ...(directed ? { directed: true } : {}),
    ...(edgeDefaults.startCap ? { startCap: edgeDefaults.startCap } : {}),
    ...(endCap ? { endCap } : {}),
    ...(edgeDefaults.arrowStyle ? { arrowStyle: edgeDefaults.arrowStyle } : {}),
    ...(edgeDefaults.arrowSize !== undefined
      ? { arrowSize: edgeDefaults.arrowSize }
      : {}),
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
    doc.value = withoutSelection(doc.value, {
      nodes: [id],
      edges: [],
      lines: [],
      measurements: [],
    })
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
  let cascaded = 0
  transact(() => {
    doc.value.edges = doc.value.edges.filter((item) => item.id !== id)
    cascaded = pruneDependents([id]).edges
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
    cascaded > 0 ? `已删除连接及 ${cascaded} 条依赖连接` : '已删除连接',
    'success',
  )
}

function deleteLine(id: string): void {
  const line = findLine(doc.value, id)
  if (!line) return
  transact(() => {
    doc.value = withoutSelection(doc.value, {
      nodes: [],
      edges: [],
      lines: [id],
      measurements: [],
    })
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

function updateEdgeStyle(id: string, patch: Partial<MapEdge>): void {
  if (id === newEdgeDraft.value.id) {
    Object.assign(newEdgeDraft.value, patch)
    if (patch.directed !== undefined) {
      connectDirected.value = patch.directed
    }
    persistNewDefaults()
    return
  }
  const edge = findEdge(doc.value, id)
  if (!edge) return
  Object.assign(edge, patch)
  rememberEdgeDefaultsFrom(edge)
  if (patch.route !== undefined) rememberEdgeCornerRadius(edge)
  persistNewDefaults()
}

function updateLineStyle(id: string, patch: Partial<MapLine>): void {
  if (id === newLineDraft.value.id) {
    Object.assign(newLineDraft.value, patch)
    persistNewDefaults()
    return
  }
  const line = findLine(doc.value, id)
  if (!line) return
  Object.assign(line, patch)
  if (line.from.kind !== 'line-junction') {
    rememberLineDefaultsFrom(line)
    if (patch.route !== undefined) rememberLineCornerRadius(line)
    persistNewDefaults()
  }
}

function deleteNodes(ids: string[]): void {
  const valid = ids.filter((id) => findNode(doc.value, id))
  if (valid.length === 0) return
  transact(() => {
    doc.value = withoutSelection(doc.value, {
      nodes: valid,
      edges: [],
      lines: [],
      measurements: [],
    })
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
  transact(() => {
    doc.value = withoutSelection(doc.value, selection.value)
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
  if (draftNodeById(id)) {
    const draft = draftNodeById(id)
    if (!draft) return
    if (field === 'label') draft.label = value
    else if (field === 'name') {
      if (value === '') delete draft.name
      else draft.name = value
    } else if (value === '') delete draft.region
    else draft.region = value
    return
  }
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
  if (ids.includes(newNodeDraft.value.id)) {
    newNodeDraft.value.shape = shape
    if (shape === 'polygon' && (newNodeDraft.value.sides ?? 5) < 3) {
      newNodeDraft.value.sides = 5
    }
  }
  const targets = ids
    .filter((id) => id !== newNodeDraft.value.id)
    .map((id) => findNode(doc.value, id))
    .filter((node): node is MapNode => Boolean(node))
  if (targets.length > 0) {
    transact(() => {
      for (const node of targets) {
        node.shape = shape
        if (shape === 'polygon' && (node.sides ?? 5) < 3) node.sides = 5
        rememberNodeDefaultsFrom(node, true)
      }
    })
  }
  saveStoredDefaultShape(shape)
  defaultShape.value = shape
  newNodeDraft.value.shape = shape
  persistNewDefaults()
  addToast(`形状已切换为${SHAPE_NAMES[shape]}`, 'success')
}

function setNodeColor(ids: string[], color: string): void {
  const touchedDraft = ids.some((id) => draftNodeById(id))
  for (const id of ids) {
    const draft = draftNodeById(id)
    if (draft) draft.color = color
  }
  const targets = ids
    .filter((id) => !draftNodeById(id))
    .map((id) => findNode(doc.value, id))
    .filter((node): node is MapNode => Boolean(node))
  if (targets.length === 0) {
    if (touchedDraft) persistNewDefaults()
    return
  }
  // 不在这里逐条记历史：颜色选取期间的连续变更由 field-focus/field-blur 分组为一步。
  for (const node of targets) {
    node.color = color
    rememberNodeDefaultsFrom(node)
  }
  persistNewDefaults()
}

function setNodeOpacity(ids: string[], opacity: number): void {
  const value = clamp(opacity, 0, 1)
  const touchedDraft = ids.some((id) => draftNodeById(id))
  for (const id of ids) {
    const draft = draftNodeById(id)
    if (draft) draft.opacity = value
  }
  const targets = ids
    .filter((id) => !draftNodeById(id))
    .map((id) => findNode(doc.value, id))
    .filter((node): node is MapNode => Boolean(node))
  if (targets.length === 0) {
    if (touchedDraft) persistNewDefaults()
    return
  }
  // 不在这里逐条记历史：滑块拖动期间的连续变更由 field-focus/field-blur 分组为一步。
  for (const node of targets) {
    node.opacity = value
    rememberNodeDefaultsFrom(node)
  }
  persistNewDefaults()
}

function setNodeStrokeColor(ids: string[], color: string): void {
  const touchedDraft = ids.some((id) => draftNodeById(id))
  for (const id of ids) {
    const draft = draftNodeById(id)
    if (draft) draft.stroke = color
  }
  const targets = ids
    .filter((id) => !draftNodeById(id))
    .map((id) => findNode(doc.value, id))
    .filter((node): node is MapNode => Boolean(node))
  if (targets.length === 0) {
    if (touchedDraft) persistNewDefaults()
    return
  }
  // 与节点颜色一致：连续变更由 field-focus/field-blur 分组为一步。
  for (const node of targets) {
    node.stroke = color
    rememberNodeDefaultsFrom(node)
  }
  persistNewDefaults()
}

function setNodeStrokeWidth(ids: string[], width: number): void {
  const value = clamp(width, 0, 24)
  const touchedDraft = ids.some((id) => draftNodeById(id))
  for (const id of ids) {
    const draft = draftNodeById(id)
    if (draft) draft.strokeWidth = value
  }
  const targets = ids
    .filter((id) => !draftNodeById(id))
    .map((id) => findNode(doc.value, id))
    .filter((node): node is MapNode => Boolean(node))
  if (targets.length === 0) {
    if (touchedDraft) persistNewDefaults()
    return
  }
  for (const node of targets) {
    node.strokeWidth = value
    rememberNodeDefaultsFrom(node)
  }
  persistNewDefaults()
}

function setNodeShowStroke(ids: string[], show: boolean): void {
  const touchedDraft = ids.some((id) => draftNodeById(id))
  for (const id of ids) {
    const draft = draftNodeById(id)
    if (draft) draft.showStroke = show
  }
  const targets = ids
    .filter((id) => !draftNodeById(id))
    .map((id) => findNode(doc.value, id))
    .filter((node): node is MapNode => Boolean(node))
  if (targets.length === 0) {
    if (touchedDraft) persistNewDefaults()
    return
  }
  for (const node of targets) {
    node.showStroke = show
    rememberNodeDefaultsFrom(node)
  }
  persistNewDefaults()
}

function setNodeSize(id: string, width: number, height: number): void {
  const w = Math.max(MIN_NODE_SIZE, width)
  const h = Math.max(MIN_NODE_SIZE, height)
  if (id === newNodeDraft.value.id) {
    newNodeDraft.value.width = roundCoord(w)
    newNodeDraft.value.height = roundCoord(h)
    rememberNodeSize(w, h)
    return
  }
  const node = findNode(doc.value, id)
  if (!node) return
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
  newNodeDraft.value.width = size.width
  newNodeDraft.value.height = size.height
  saveStoredDefaultNodeSize(size)
  persistNewDefaults()
}

function setNodeSides(id: string, sides: number): void {
  const value = clamp(Math.round(sides), 3, 12)
  if (id === newNodeDraft.value.id) {
    newNodeDraft.value.sides = value
    persistNewDefaults()
    return
  }
  const node = findNode(doc.value, id)
  if (!node) return
  if (node.sides === value) return
  transact(() => {
    node.sides = value
  })
  rememberNodeDefaultsFrom(node, true)
  persistNewDefaults()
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
    {
      line: MapLine
      from: MapLineEndpoint
      to: MapLineEndpoint
      anchor: Point
      points: Point[]
    }
  >()
  for (const id of selection.value.lines) {
    const line = findLine(doc.value, id)
    if (!line) continue
    const resolved = resolveLinePoints(doc.value, line)
    lines.set(id, {
      line,
      from: cloneLineEndpoint(line.from),
      to: cloneLineEndpoint(line.to),
      anchor: resolved ? { ...resolved.from } : { x: 0, y: 0 },
      points: line.route.points.map((point) => ({ ...point })),
    })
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
  for (const base of groupDragBase.lines.values()) {
    const line = base.line
    line.from = cloneLineEndpoint(base.from)
    line.to = cloneLineEndpoint(base.to)
    line.route.points = base.points.map((point) => ({ ...point }))
    const ref = { kind: 'line-route' as const, line, map: doc.value }
    adapterFor(ref).translate?.(ref, { x: dx, y: dy })
    if (line.from.kind === 'free') {
      line.from = freeEndpoint({
        x: roundCoord(line.from.point.x),
        y: roundCoord(line.from.point.y),
      })
    }
    if (line.to.kind === 'free') {
      line.to = freeEndpoint({
        x: roundCoord(line.to.point.x),
        y: roundCoord(line.to.point.y),
      })
    }
    line.route.points = line.route.points.map((point) => ({
      x: roundCoord(point.x),
      y: roundCoord(point.y),
    }))
  }
  for (const base of groupDragBase.edges.values()) {
    const edge = base.edge
    edge.route.points = base.points.map((point) => ({ ...point }))
    const ref = { kind: 'edge-route' as const, edge, map: doc.value }
    adapterFor(ref).translate?.(ref, { x: dx, y: dy })
    edge.route.points = edge.route.points.map((point) => ({
      x: roundCoord(point.x),
      y: roundCoord(point.y),
    }))
  }
  // 端点与锚点都是引用：几何变化后自动跟随，不再需要额外的分支同步。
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
  applyGroupDelta(fromX - base.anchor.x, fromY - base.anchor.y)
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
}

/** 端点 / 连接点都是引用，几何变化后自动跟随。 */
function syncAfterGroupTransform(): void {
  // 保留钩子：目前无需额外同步。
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
    const textKey = key as NodeTextKey
    const draft = draftNodeById(id)
    if (draft) {
      const styles = { ...(draft.textStyles ?? {}) }
      styles[textKey] = { ...(styles[textKey] ?? {}), fontSize: value }
      draft.textStyles = styles
      return
    }
    const node = findNode(doc.value, id)
    if (!node) return
    const styles = { ...(node.textStyles ?? {}) }
    styles[textKey] = { ...(styles[textKey] ?? {}), fontSize: value }
    node.textStyles = styles
    return
  }
  if (id === newLineDraft.value.id) {
    if (key === 'line') {
      newLineDraft.value.textStyle = {
        ...(newLineDraft.value.textStyle ?? {}),
        fontSize: value,
      }
      return
    }
    const labels = [...(newLineDraft.value.labels ?? [])]
    labels[key as number] = {
      ...(labels[key as number] ?? { text: '' }),
      fontSize: value,
    }
    newLineDraft.value.labels = labels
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
  if (target === 'node') {
    const draft = draftNodeById(id)
    if (draft) {
      const style = draft.textStyles?.[key as NodeTextKey]
      if (style) delete style.offset
      return
    }
  }
  if (target === 'line' && id === newLineDraft.value.id) {
    if (key === 'line') {
      if (newLineDraft.value.textStyle) delete newLineDraft.value.textStyle.offset
      return
    }
    const entry = newLineDraft.value.labels?.[key as number]
    if (entry) delete entry.offset
    return
  }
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

/** 多选复位文字位置：所有对象放进同一次撤销记录。 */
function resetNodeTextPositions(ids: string[], key: NodeTextKey): void {
  if (ids.length === 0) return
  transact(() => {
    for (const id of ids) {
      const style = findNode(doc.value, id)?.textStyles?.[key]
      if (style) delete style.offset
    }
  })
}

/** 整条线的名称（直线 / 贝塞尔 / 正交）。 */
function updateLineLabel(id: string, text: string): void {
  if (id === newLineDraft.value.id) {
    newLineDraft.value.label = text
    return
  }
  const line = findLine(doc.value, id)
  if (!line) return
  line.label = text
}

/** 折线某一段的名称。 */
function updateLineSegmentLabel(id: string, index: number, text: string): void {
  if (id === newLineDraft.value.id) {
    const labels = [...(newLineDraft.value.labels ?? [])]
    labels[index] = { ...(labels[index] ?? { text: '' }), text }
    newLineDraft.value.labels = labels
    return
  }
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
  const endpoint = end === 'from' ? line.from : line.to
  // 拖动线条分支起点 = 移动源线条上的锚点。
  if (end === 'from' && endpoint.kind === 'line-junction') {
    const source = findLine(doc.value, endpoint.lineId)
    const junction = source?.junctions?.find(
      (item) => item.id === endpoint.junctionId,
    )
    if (!source || !junction) return
    if (junction.t !== undefined) {
      const t = nearestLineBezierT(doc.value, source, { x, y })
      if (t === null) return
      junction.t = t
      return
    }
    const anchor = source.route.points[junction.pointIdx]
    if (!anchor) return
    anchor.x = roundCoord(x)
    anchor.y = roundCoord(y)
    return
  }

  // 普通吸附仅辅助放置；提交时固定为自由坐标，不建立持续跟随关系。
  const free = freeEndpoint({ x: roundCoord(x), y: roundCoord(y) })
  if (end === 'from') line.from = free
  else line.to = free
}

function moveLineWidth(lineId: string, width: number): void {
  const line = findLine(doc.value, lineId)
  if (!line) return
  line.width = roundCoord(Math.max(1, width))
}

/** 拖动连接点：直接修改它所属路径的锚点（折线改坐标，贝塞尔改 t）。 */
function onJunctionDragStart(
  _domain: 'edge' | 'line',
  _ownerId: string,
  _junctionId: string,
): void {
  selectedRoutePoint.value = null
  beginDrag()
}

function moveJunctionAnchor(
  domain: 'edge' | 'line',
  ownerId: string,
  junctionId: string,
  x: number,
  y: number,
): void {
  if (domain === 'edge') {
    const edge = findEdge(doc.value, ownerId)
    const junction = edge?.junctions?.find((item) => item.id === junctionId)
    if (!edge || !junction) return
    if (junction.t !== undefined) {
      const t = nearestBezierT(doc.value, edge, { x, y })
      if (t !== null) junction.t = t
      return
    }
    const point = edge.route.points[junction.pointIdx]
    if (!point) return
    point.x = roundCoord(x)
    point.y = roundCoord(y)
    return
  }
  const line = findLine(doc.value, ownerId)
  const junction = line?.junctions?.find((item) => item.id === junctionId)
  if (!line || !junction) return
  if (junction.t !== undefined) {
    const t = nearestLineBezierT(doc.value, line, { x, y })
    if (t !== null) junction.t = t
    return
  }
  const point = line.route.points[junction.pointIdx]
  if (!point) return
  point.x = roundCoord(x)
  point.y = roundCoord(y)
}

function moveControlPoint(edgeId: string, index: number, x: number, y: number): void {
  const edge = findEdge(doc.value, edgeId)
  if (!edge) return
  if (edge.route.type === 'bezier') {
    const endpoints = edgeRenderEndpoints(doc.value, edge)
    const offset = index * 3
    if (!endpoints || !edge.route.points[offset] || !edge.route.points[offset + 1]) return
    const moved = moveBezierSegmentHandle(
      endpoints.start,
      edge.route.points,
      endpoints.end,
      index,
      { x, y },
    )
    if (!moved) return
    const [control1, control2] = moved
    edge.route.points[offset] = control1
    edge.route.points[offset + 1] = control2
    return
  }
  const point = edge.route.points[index]
  if (!point) return
  point.x = x
  point.y = y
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
  if (line.route.type === 'bezier') {
    const endpoints = resolveLinePoints(doc.value, line)
    const offset = index * 3
    if (!endpoints || !line.route.points[offset] || !line.route.points[offset + 1]) return
    const moved = moveBezierSegmentHandle(
      endpoints.from,
      line.route.points,
      endpoints.to,
      index,
      { x, y },
    )
    if (!moved) return
    const [control1, control2] = moved
    line.route.points[offset] = control1
    line.route.points[offset + 1] = control2
    return
  }
  const point = line.route.points[index]
  if (!point) return
  point.x = x
  point.y = y
}

function onBezierAnchorDragStart(
  target: 'edge' | 'line',
  id: string,
  index: number,
): void {
  const route = target === 'edge'
    ? findEdge(doc.value, id)?.route
    : findLine(doc.value, id)?.route
  if (route?.type !== 'bezier' || route.points[index] === undefined) return
  beginDrag()
}

function moveBezierAnchorPoint(
  target: 'edge' | 'line',
  id: string,
  index: number,
  x: number,
  y: number,
): void {
  const route = target === 'edge'
    ? findEdge(doc.value, id)?.route
    : findLine(doc.value, id)?.route
  if (route?.type !== 'bezier') return
  const moved = moveBezierAnchor(route.points, index, { x, y })
  if (moved) route.points = moved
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


/** 节点作为线条视觉锚点时的落点：面节点走真实边界，其余取中心。 */
function nodeAttachmentPoint(node: MapNode, reference: Point): Point {
  const ref = geometryRefForNode(node)
  const adapter = adapterFor(ref)
  if (adapter.renderMode?.(ref) !== 'polygon') {
    return { x: node.x, y: node.y }
  }
  const direction = { x: reference.x - node.x, y: reference.y - node.y }
  return adapter.boundaryPoint?.(ref, direction) ?? { x: node.x, y: node.y }
}

/** 线条分支的源（起点锚定在本域 Junction 上）。 */
/** 连线是否直接连接到某个节点。 */
/** 连线是否引用某条连线的 Junction。 */
/** 连线路线锚点的世界坐标。 */
function junctionPoint(edge: MapEdge, junction: MapEdgeJunction): Point | null {
  return edgeJunctionPoint(doc.value, edge, junction)
}

/** 端点引用是不可变值：快照 / 恢复时按值复制。 */
function cloneLineEndpoint(endpoint: MapLineEndpoint): MapLineEndpoint {
  if (endpoint.kind === 'free') {
    return { kind: 'free', point: { x: endpoint.point.x, y: endpoint.point.y } }
  }
  return { ...endpoint }
}

function edgeJunctionKey(edgeId: string, junctionId: string): string {
  return `edge:${edgeId}:${junctionId}`
}

function lineJunctionKey(lineId: string, junctionId: string): string {
  return `line:${lineId}:${junctionId}`
}

/**
 * 删除对象后清理依赖：
 * - 引用已消失连线 / Edge Junction 的连线级联删除；
 * - 引用已消失线条的线条级联删除；
 * - 引用已删除 Line Junction（owner 仍在）的线条端点退回当前坐标；
 * - 被删对象从选择集中移除。
 */
/**
 * 清理依赖：
 * - 引用已删除连线 / 已删除 Edge Junction 的连线级联删除；
 * - 引用了已删除 Line Junction 的线条端点，按调用方预先解析好的坐标退回自由端点。
 *
 * 注意：Junction 坐标必须在删除**之前**解析，否则释放会失败。
 */
function pruneDependents(
  initialEdgeIds: Iterable<string> = [],
  removedEdgeJunctions: Iterable<string> = [],
  lineReleases: Map<string, Point> = new Map(),
): { edges: number; lines: number } {
  const removedEdges = new Set(initialEdgeIds)
  const junctions = new Set(removedEdgeJunctions)

  releaseLineEndpoints(doc.value.lines, lineReleases)

  for (;;) {
    let changed = false
    for (const edge of doc.value.edges) {
      if (removedEdges.has(edge.id)) continue
      const dead = [edge.from, edge.to].some((endpoint) => {
        if (endpoint.kind !== 'edge-junction') return false
        if (removedEdges.has(endpoint.edgeId)) return true
        return junctions.has(edgeJunctionKey(endpoint.edgeId, endpoint.junctionId))
      })
      if (dead) {
        removedEdges.add(edge.id)
        changed = true
      }
    }
    if (!changed) break
  }

  const beforeEdges = doc.value.edges.length
  if (removedEdges.size > 0) {
    doc.value.edges = doc.value.edges.filter((edge) => !removedEdges.has(edge.id))
    selection.value.edges = selection.value.edges.filter(
      (id) => !removedEdges.has(id),
    )
  }
  return { edges: beforeEdges - doc.value.edges.length, lines: 0 }
}

/** 删除线条（含引用其 Junction 的线条分支）。 */
/** 收集直接连接这些节点的连线。 */
/** 路线点插入 / 删除后重排锚点下标。 */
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
  edge.junctions.sort(
    (a, b) => a.pointIdx - b.pointIdx || (a.t ?? 0) - (b.t ?? 0),
  )
}

/** 路线点被删除：该位置的连接点失效，依赖它的连线级联删除。 */
function removeEdgeJunctionAt(edgeId: string, pointIdx: number): number {
  const edge = findEdge(doc.value, edgeId)
  if (!edge?.junctions) return 0
  const removedKeys: string[] = []
  const kept: MapEdgeJunction[] = []
  for (const junction of edge.junctions) {
    if (junction.pointIdx === pointIdx) {
      removedKeys.push(edgeJunctionKey(edgeId, junction.id))
      continue
    }
    if (junction.pointIdx > pointIdx) junction.pointIdx -= 1
    kept.push(junction)
  }
  if (kept.length > 0) edge.junctions = kept
  else delete edge.junctions
  if (removedKeys.length === 0) return 0
  return pruneDependents([], removedKeys).edges
}

/**
 * 路线形状被整体重置 / 转换：原有锚点全部失效。
 * 同域连线级联删除，编辑整体可撤销。
 */
function dropEdgeJunctionsForRouteChange(edgeId: string): number {
  const edge = findEdge(doc.value, edgeId)
  if (!edge?.junctions) return 0
  const keys = edge.junctions.map((junction) =>
    edgeJunctionKey(edgeId, junction.id),
  )
  delete edge.junctions
  return pruneDependents([], keys).edges
}

/** 删除线条后，解除其 Junction 上的依赖（保留被删线条自身不复活）。 */
/** 连线 / 线条是否仍指向已失效的连接点。 */
type BoundBranchTarget =
  | { domain: 'edge'; endpoint: MapEdgeEndpoint; point: Point }
  | { domain: 'line'; endpoint: MapLineEndpoint; point: Point }

/**
 * 分支末端吸附：节点总是可选；Edge 分支还能接其它 Edge Junction，
 * 线条分支还能接其它 Line Junction。两域不互通。
 */
function findBranchTarget(
  branch: { domain: 'edge' | 'line'; ownerId: string; junctionId: string },
  point: Point,
): BoundBranchTarget | null {
  const threshold = 18 / Math.max(viewport.value.k, 0.01)
  let best: (BoundBranchTarget & { distance: number }) | null = null

  for (const node of doc.value.nodes) {
    const targetPoint = nodeAttachmentPoint(node, point)
    const distance = Math.hypot(point.x - targetPoint.x, point.y - targetPoint.y)
    if (distance > threshold) continue
    if (best && best.distance <= distance) continue
    best = branch.domain === 'edge'
      ? {
          domain: 'edge',
          distance,
          point: targetPoint,
          endpoint: nodeEndpoint(node.id),
        }
      : {
          domain: 'line',
          distance,
          point: targetPoint,
          endpoint: visualNodeEndpoint(node.id),
        }
  }

  if (branch.domain === 'edge') {
    for (const edge of doc.value.edges) {
      for (const junction of edge.junctions ?? []) {
        if (edge.id === branch.ownerId && junction.id === branch.junctionId) {
          continue
        }
        const candidate = junctionPoint(edge, junction)
        if (!candidate) continue
        const distance = Math.hypot(point.x - candidate.x, point.y - candidate.y)
        if (distance > threshold) continue
        if (best && best.distance <= distance) continue
        best = {
          domain: 'edge',
          distance,
          point: candidate,
          endpoint: edgeJunctionEndpoint(edge.id, junction.id),
        }
      }
    }
  } else {
    for (const line of doc.value.lines) {
      for (const junction of line.junctions ?? []) {
        if (line.id === branch.ownerId && junction.id === branch.junctionId) {
          continue
        }
        const candidate = resolveLineJunctionPoint(doc.value, line, junction)
        if (!candidate) continue
        const distance = Math.hypot(point.x - candidate.x, point.y - candidate.y)
        if (distance > threshold) continue
        if (best && best.distance <= distance) continue
        best = {
          domain: 'line',
          distance,
          point: candidate,
          endpoint: lineJunctionEndpoint(line.id, junction.id),
        }
      }
    }
  }

  return best
    ? best.domain === 'edge'
      ? { domain: 'edge', endpoint: best.endpoint as MapEdgeEndpoint, point: best.point }
      : { domain: 'line', endpoint: best.endpoint as MapLineEndpoint, point: best.point }
    : null
}

/** Create one cubic per pair of placed anchors; dragged pen handles set tangents. */
function bezierDraftControls(
  anchors: Point[],
  handles: (Point | null)[],
): Point[] {
  const controls: Point[] = []
  for (let index = 0; index < anchors.length - 1; index += 1) {
    const start = anchors[index]
    const end = anchors[index + 1]
    const chord = { x: (end.x - start.x) / 3, y: (end.y - start.y) / 3 }
    const segmentControls = handles[index]
      ? cubicControlsFromBezierHandle(start, end, handles[index]!)
      : [
          { x: start.x + chord.x, y: start.y + chord.y },
          { x: end.x - chord.x, y: end.y - chord.y },
        ]
    controls.push(...segmentControls)
    if (index < anchors.length - 2) controls.push({ ...end })
  }
  return controls
}

function startBranch(
  domain: 'edge' | 'line',
  ownerId: string,
  junctionId: string,
  x: number,
  y: number,
  cleanup?: { junctionId: string; insertedPointIdx?: number },
): void {
  const originMode = mode.value
  const draftMode: EditorMode = domain === 'edge' ? 'connect' : 'line'
  if (mode.value !== draftMode) setMode(draftMode)
  selectedRoutePoint.value = null
  branchReturnMode = domain === 'edge' && originMode === 'select'
    ? 'connect'
    : originMode
  branchDraftSource.value = {
    domain,
    ownerId,
    junctionId,
    point: { x: roundCoord(x), y: roundCoord(y) },
    ...(cleanup ? { cleanup } : {}),
  }
  lineDraftPoints.value = [{ x: roundCoord(x), y: roundCoord(y) }]
  lineDraftHandles.value = [null]
  addToast(
    domain === 'edge'
      ? '从连接点画连线：左键追加，右键结束，Esc 放弃最后一点'
      : '从连接点画线条：左键追加，右键结束，Esc 放弃最后一点',
    'info',
  )
}

function startBranchAtJunction(edgeId: string, junctionId: string): void {
  const edge = findEdge(doc.value, edgeId)
  const junction = edge?.junctions?.find((item) => item.id === junctionId)
  if (!edge || !junction) return
  const point = junctionPoint(edge, junction)
  if (!point) return
  startBranch('edge', edge.id, junction.id, point.x, point.y)
}

function startBranchAtLinePoint(lineId: string, junctionId: string): void {
  const line = findLine(doc.value, lineId)
  const junction = line?.junctions?.find((item) => item.id === junctionId)
  if (!line || !junction) return
  const point = resolveLineJunctionPoint(doc.value, line, junction)
  if (!point) return
  startBranch('line', line.id, junction.id, point.x, point.y)
}


function shiftLineJunctionIndices(
  lineId: string,
  fromIndex: number,
  delta: number,
): void {
  const line = findLine(doc.value, lineId)
  if (!line?.junctions) return
  for (const junction of line.junctions) {
    if (junction.pointIdx >= fromIndex) junction.pointIdx += delta
  }
  line.junctions.sort(
    (a, b) => a.pointIdx - b.pointIdx || (a.t ?? 0) - (b.t ?? 0),
  )
}

function createEdgeJunction(
  edge: MapEdge,
  pointIdx: number,
  t?: number,
): MapEdgeJunction {
  const junction: MapEdgeJunction = {
    id: makeId('junction'),
    pointIdx,
    ...(t !== undefined ? { t } : {}),
  }
  edge.junctions = [...(edge.junctions ?? []), junction].sort(
    (a, b) => a.pointIdx - b.pointIdx || (a.t ?? 0) - (b.t ?? 0),
  )
  return junction
}

function createLineJunction(
  line: MapLine,
  pointIdx: number,
  t?: number,
): MapLineJunction {
  const junction: MapLineJunction = {
    id: makeId('junction'),
    pointIdx,
    ...(t !== undefined ? { t } : {}),
  }
  line.junctions = [...(line.junctions ?? []), junction].sort(
    (a, b) => a.pointIdx - b.pointIdx || (a.t ?? 0) - (b.t ?? 0),
  )
  return junction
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
    const endpoints = target === 'edge'
      ? (() => {
          const frame = edgeRenderEndpoints(doc.value, item as MapEdge)
          return frame ? { from: frame.start, to: frame.end } : null
        })()
      : resolveLinePoints(doc.value, item as MapLine)
    if (!endpoints) return null
    const t = target === 'edge'
      ? nearestBezierT(doc.value, item as MapEdge, { x, y })
      : nearestLineBezierT(doc.value, item as MapLine, { x, y })
    if (t === null) return null
    const split = splitBezierControls(endpoints.from, route.points, endpoints.to, t)
    if (!split) return null
    const segmentCount = (route.points.length + 1) / 3
    const splitPosition = t * segmentCount
    const splitSegment = Math.min(segmentCount - 1, Math.floor(splitPosition))
    const splitLocal = splitPosition >= segmentCount ? 1 : splitPosition - splitSegment
    const insertedIndex = splitSegment * 3 + 2
    const applyBezier = (): void => {
      const junctions = item.junctions ?? []
      for (const junction of junctions) {
        if (junction.t === undefined) continue
        const oldPosition = junction.t * segmentCount
        const oldSegment = Math.min(segmentCount - 1, Math.floor(oldPosition))
        const oldLocal = oldPosition >= segmentCount ? 1 : oldPosition - oldSegment
        let newSegment = oldSegment
        let newLocal = oldLocal
        if (oldSegment > splitSegment || (oldSegment === splitSegment && oldLocal > splitLocal)) {
          newSegment += 1
          if (oldSegment === splitSegment) newLocal = (oldLocal - splitLocal) / Math.max(1e-9, 1 - splitLocal)
        } else if (oldSegment === splitSegment) {
          newLocal = oldLocal / Math.max(1e-9, splitLocal)
        }
        junction.t = (newSegment + newLocal) / (segmentCount + 1)
      }
      route.points = split.controls
    }
    if (silent) applyBezier()
    else transact(applyBezier)
    selectedRoutePoint.value = { target, id, index: insertedIndex }
    if (!silent) addToast('已保形拆分贝塞尔曲线，可拖动新锚点调整', 'success')
    return insertedIndex
  }
  let from: Point
  let to: Point
  if (target === 'edge') {
    const points = resolveEdgeRawEndpoints(doc.value, item as MapEdge)
    if (!points) return null
    from = points.from
    to = points.to
  } else {
    const points = resolveLinePoints(doc.value, item as MapLine)
    if (!points) return null
    from = points.from
    to = points.to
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
  const apply = (): void => {
    if (route.type === 'straight') route.type = 'polyline'
    if (target === 'edge') shiftEdgeJunctionIndices(id, insertIndex, 1)
    else shiftLineJunctionIndices(id, insertIndex, 1)
    route.points.splice(insertIndex, 0, {
      x: roundCoord(x),
      y: roundCoord(y),
    })
  }
  if (silent) apply()
  else transact(apply)
  selectedRoutePoint.value = { target, id, index: insertIndex }
  if (!silent) addToast('已插入角点，可拖动或按 Delete 删除', 'success')
  return insertIndex
}

/** 在路线上取一个可用锚点：复用附近已有 Junction，否则新建。 */
function branchAtPath(
  target: 'edge' | 'line',
  id: string,
  x: number,
  y: number,
): void {
  const reuseThreshold = 48 / Math.max(viewport.value.k, 0.01)

  if (target === 'edge') {
    const edge = findEdge(doc.value, id)
    if (!edge) return
    let nearest:
      | { junction: MapEdgeJunction; point: Point; distance: number }
      | null = null
    for (const junction of edge.junctions ?? []) {
      const point = edgeJunctionPoint(doc.value, edge, junction)
      if (!point) continue
      const current = distance(point, { x, y })
      if (current > reuseThreshold) continue
      if (!nearest || current < nearest.distance) {
        nearest = { junction, point, distance: current }
      }
    }
    if (nearest) {
      startBranch(
        'edge',
        edge.id,
        nearest.junction.id,
        nearest.point.x,
        nearest.point.y,
      )
      return
    }
    if (edge.route.type === 'bezier') {
      const t = nearestBezierT(doc.value, edge, { x, y })
      if (t === null) return
      const point = edgeJunctionPoint(doc.value, edge, { pointIdx: 0, t })
      if (!point) return
      const junction = createEdgeJunction(edge, 0, t)
      startBranch('edge', edge.id, junction.id, point.x, point.y, {
        junctionId: junction.id,
      })
      return
    }
    const index = insertPathPoint('edge', id, x, y, true)
    if (index === null) return
    const point = edge.route.points[index]
    if (!point) return
    const junction = createEdgeJunction(edge, index)
    startBranch('edge', edge.id, junction.id, point.x, point.y, {
      junctionId: junction.id,
      insertedPointIdx: index,
    })
    return
  }

  const line = findLine(doc.value, id)
  if (!line) return
  let nearest:
    | { junction: MapLineJunction; point: Point; distance: number }
    | null = null
  for (const junction of line.junctions ?? []) {
    const point = resolveLineJunctionPoint(doc.value, line, junction)
    if (!point) continue
    const current = distance(point, { x, y })
    if (current > reuseThreshold) continue
    if (!nearest || current < nearest.distance) {
      nearest = { junction, point, distance: current }
    }
  }
  if (nearest) {
    startBranch(
      'line',
      line.id,
      nearest.junction.id,
      nearest.point.x,
      nearest.point.y,
    )
    return
  }
  if (line.route.type === 'bezier') {
    // 贝塞尔线条与贝塞尔连线能力一致：锚点用曲线参数 t 表达。
    const t = nearestLineBezierT(doc.value, line, { x, y })
    if (t === null) return
    const point = resolveLineJunctionPoint(doc.value, line, { pointIdx: 0, t })
    if (!point) return
    const junction = createLineJunction(line, 0, t)
    startBranch('line', line.id, junction.id, point.x, point.y, {
      junctionId: junction.id,
    })
    return
  }
  const index = insertPathPoint('line', id, x, y, true)
  if (index === null) return
  const point = line.route.points[index]
  if (!point) return
  const junction = createLineJunction(line, index)
  startBranch('line', line.id, junction.id, point.x, point.y, {
    junctionId: junction.id,
    insertedPointIdx: index,
  })
}

/**
 * Delete only the selected corner, then let the neighbouring points connect.
 * Endpoints are owned by nodes / anchors, so only route waypoints are eligible.
 */
function deleteSelectedRoutePoint(): boolean {
  const selected = selectedRoutePoint.value
  if (!selected) return false
  const route =
    selected.target === 'edge'
      ? findEdge(doc.value, selected.id)?.route
      : findLine(doc.value, selected.id)?.route
  if (!route || !route.points[selected.index]) return false
  if (route.type === 'bezier') {
    addToast('贝塞尔控制点不能单独删除：请先切换路线类型', 'warning')
    return false
  }
  const targetId = selected.id
  const target = selected.target
  let removed = 0
  transact(() => {
    const currentRoute =
      target === 'edge'
        ? findEdge(doc.value, targetId)?.route
        : findLine(doc.value, targetId)?.route
    if (!currentRoute) return
    removed +=
      target === 'edge'
        ? removeEdgeJunctionAt(targetId, selected.index)
        : removeLineJunctionAt(targetId, selected.index)
    currentRoute.points.splice(selected.index, 1)
    if (currentRoute.type === 'polyline' && currentRoute.points.length === 0) {
      currentRoute.type = 'straight'
    }
  })
  selectedRoutePoint.value = null
  addToast(
    removed > 0
      ? `已删除角点及其 ${removed} 条依赖连接`
      : '已删除角点，前后点已直接连接',
    'success',
  )
  return true
}

/** 线条路线点被删除：先解析坐标，再删锚点并释放依赖端点。 */
function removeLineJunctionAt(lineId: string, pointIdx: number): number {
  const line = findLine(doc.value, lineId)
  if (!line?.junctions) return 0
  const releases = new Map<string, Point>()
  const kept: MapLineJunction[] = []
  for (const junction of line.junctions) {
    if (junction.pointIdx === pointIdx) {
      const point = resolveLineJunctionPoint(doc.value, line, junction)
      if (point) releases.set(lineJunctionKey(lineId, junction.id), point)
      continue
    }
    if (junction.pointIdx > pointIdx) junction.pointIdx -= 1
    kept.push(junction)
  }
  if (kept.length > 0) line.junctions = kept
  else delete line.junctions
  if (releases.size === 0) return 0
  releaseLineEndpoints(doc.value.lines, releases)
  return releases.size
}

/** 线条路线形状重置 / 转换：锚点全部失效，依赖的线条端点解除。 */
function dropLineJunctionsForRouteChange(lineId: string): number {
  const line = findLine(doc.value, lineId)
  if (!line?.junctions) return 0
  const releases = new Map<string, Point>()
  for (const junction of line.junctions) {
    const point = resolveLineJunctionPoint(doc.value, line, junction)
    if (point) releases.set(lineJunctionKey(lineId, junction.id), point)
  }
  delete line.junctions
  releaseLineEndpoints(doc.value.lines, releases)
  return releases.size
}

/** 批量切换路线类型：每条对象各自做一次形状转换，全部记为一步。 */
function setRouteType(
  target: 'edge' | 'line',
  ids: string[],
  type: RouteType,
): void {
  if (target === 'edge' && ids.includes(newEdgeDraft.value.id)) {
    const cornerRadius = newEdgeDraft.value.route.cornerRadius
    newEdgeDraft.value.route = {
      type,
      points: [],
      ...(cornerRadius !== undefined ? { cornerRadius } : {}),
    }
    ids = ids.filter((id) => id !== newEdgeDraft.value.id)
    persistNewDefaults()
  }
  if (target === 'line' && ids.includes(newLineDraft.value.id)) {
    const cornerRadius = newLineDraft.value.route.cornerRadius
    const next = defaultRoute(type, { x: 0, y: 0 }, { x: 100, y: 0 })
    if (cornerRadius !== undefined) next.cornerRadius = cornerRadius
    newLineDraft.value.route = next
    ids = ids.filter((id) => id !== newLineDraft.value.id)
    persistNewDefaults()
  }
  let changed = 0
  let removedBranches = 0
  transact(() => {
    for (const id of ids) {
      const item =
        target === 'edge' ? findEdge(doc.value, id) : findLine(doc.value, id)
      if (!item || item.route.type === type) continue
      let from: Point
      let to: Point
      if (target === 'edge') {
        const points = resolveEdgeRawEndpoints(doc.value, item as MapEdge)
        if (!points) continue
        from = points.from
        to = points.to
      } else {
        const points = resolveLinePoints(doc.value, item as MapLine)
        if (!points) continue
        from = points.from
        to = points.to
      }
      if (target === 'edge') {
        removedBranches += dropEdgeJunctionsForRouteChange(id)
      } else {
        // 必须在换路线前解析锚点坐标，否则旧锚点会落到新曲线上。
        removedBranches += dropLineJunctionsForRouteChange(id)
      }
      item.route = convertRoute(item.route, type, from, to)
      changed += 1
    }
  })
  if (changed === 0) return
  if (target === 'edge') {
    for (const id of ids) {
      const edge = findEdge(doc.value, id)
      if (edge) rememberEdgeDefaultsFrom(edge, true)
    }
    persistNewDefaults()
  }
  if (target === 'line') {
    for (const id of ids) {
      const line = findLine(doc.value, id)
      if (line && line.from.kind !== 'line-junction') {
        rememberLineDefaultsFrom(line, true)
      }
    }
    persistNewDefaults()
  }
  if (
    selectedRoutePoint.value?.target === target &&
    ids.includes(selectedRoutePoint.value.id)
  ) {
    selectedRoutePoint.value = null
  }
  const suffix =
    removedBranches > 0
      ? `，${removedBranches} 条依赖连接因连接点失效已删除`
      : ''
  addToast(`路线已切换为${ROUTE_NAMES[type]}${suffix}`, 'success')
}

/** 批量重置路线形状。 */
function resetRoute(target: 'edge' | 'line', ids: string[]): void {
  if (target === 'edge' && ids.includes(newEdgeDraft.value.id)) {
    const cornerRadius = newEdgeDraft.value.route.cornerRadius
    newEdgeDraft.value.route = {
      type: newEdgeDraft.value.route.type,
      points: [],
      ...(cornerRadius !== undefined ? { cornerRadius } : {}),
    }
    ids = ids.filter((id) => id !== newEdgeDraft.value.id)
    persistNewDefaults()
  }
  if (target === 'line' && ids.includes(newLineDraft.value.id)) {
    newLineDraft.value.route = defaultRoute(
      newLineDraft.value.route.type,
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    )
    ids = ids.filter((id) => id !== newLineDraft.value.id)
    persistNewDefaults()
  }
  let changed = 0
  let removedBranches = 0
  transact(() => {
    for (const id of ids) {
      const item =
        target === 'edge' ? findEdge(doc.value, id) : findLine(doc.value, id)
      if (!item) continue
      let from: Point
      let to: Point
      if (target === 'edge') {
        const points = resolveEdgeRawEndpoints(doc.value, item as MapEdge)
        if (!points) continue
        from = points.from
        to = points.to
      } else {
        const points = resolveLinePoints(doc.value, item as MapLine)
        if (!points) continue
        from = points.from
        to = points.to
      }
      if (target === 'edge') {
        removedBranches += dropEdgeJunctionsForRouteChange(id)
      } else {
        removedBranches += dropLineJunctionsForRouteChange(id)
      }
      item.route = defaultRoute(item.route.type, from, to)
      changed += 1
    }
  })
  if (changed === 0) return
  if (target === 'edge') {
    for (const id of ids) {
      const edge = findEdge(doc.value, id)
      if (edge) rememberEdgeDefaultsFrom(edge, true)
    }
    persistNewDefaults()
  }
  if (target === 'line') {
    for (const id of ids) {
      const line = findLine(doc.value, id)
      if (line && line.from.kind !== 'line-junction') {
        rememberLineDefaultsFrom(line, true)
      }
    }
    persistNewDefaults()
  }
  if (
    selectedRoutePoint.value?.target === target &&
    ids.includes(selectedRoutePoint.value.id)
  ) {
    selectedRoutePoint.value = null
  }
  const suffix =
    removedBranches > 0
      ? `，${removedBranches} 条依赖连接因连接点失效已删除`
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
          from: freeEndpoint(first),
          to: freeEndpoint(last),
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
      from: MapLineEndpoint
      to: MapLineEndpoint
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
}

function onLineRotateStart(id: string): void {
  const line = findLine(doc.value, id)
  if (!line) return
  // 分支线的起点锚定在连接点上，不允许旋转整条分支破坏绑定。
  if (line.from.kind === 'line-junction') return
  const resolved = resolveLinePoints(doc.value, line)
  if (!resolved) return
  selection.value = selectSingle('line', id)
  beginDrag()
  lineRotateBase = {
    id,
    from: cloneLineEndpoint(line.from),
    to: cloneLineEndpoint(line.to),
    points: line.route.points.map((point) => ({ ...point })),
    center: {
      x: (resolved.from.x + resolved.to.x) / 2,
      y: (resolved.from.y + resolved.to.y) / 2,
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
  line.from = cloneLineEndpoint(base.from)
  line.to = cloneLineEndpoint(base.to)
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
  const ref = { kind: 'line-route' as const, line, map: doc.value }
  adapterFor(ref).rotate?.(ref, delta, base.center)
}

function onEdgeRotateStart(id: string): void {
  const edge = findEdge(doc.value, id)
  if (!edge || edge.route.points.length === 0) return
  selection.value = selectSingle('edge', id)
  beginDrag()
  const center = edgeRotationCenter(doc.value, edge)
  if (!center) return
  const points = edge.route.points.map((point) => ({ ...point }))
  edgeRotateBase = { id, points, center }
}

/** 连线只有路线控制点可旋转；端点始终跟随节点。 */
function rotateEdge(id: string, delta: number): void {
  const base = edgeRotateBase
  const edge = findEdge(doc.value, id)
  if (!base || !edge || base.id !== id) return
  edge.route.points = base.points.map((point) => ({ ...point }))
  const ref = { kind: 'edge-route' as const, edge, map: doc.value }
  adapterFor(ref).rotate?.(ref, delta, base.center)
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
      if (
        mode.value === 'area' ||
        branchDraftSource.value ||
        (mode.value === 'line' && newLineDraft.value.route.type === 'bezier')
      ) {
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
          :line-draft-handles="lineDraftHandles"
          :line-draft-route-type="branchDraftSource ? (branchDraftSource.domain === 'edge' ? newEdgeDraft.route.type : 'straight') : mode === 'area' ? 'polyline' : newLineDraft.route.type"
          :snap-on="snapOn"
          :ctrl-held="ctrlHeld"
          :alignment-on="snapEnabled"
          :branch-drawing="Boolean(branchDraftSource)"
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
          @enter-edit="enterGeometryEdit"
          @add-node="addNodeAt"
          @add-line="onAddLine"
          @finish-line="finishLine"
          @close-line="finishLineClosed"
          @connect-node="connectNode"
          @connect-from-line="connectFromLine"
          @connect-point="connectAtPoint"
          @start-branch-at-junction="startBranchAtJunction"
          @start-branch-at-line-point="startBranchAtLinePoint"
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
          @junction-drag-start="onJunctionDragStart"
          @junction-drag-move="moveJunctionAnchor"
          @junction-drag-end="endDrag"
          @control-drag-start="onControlDragStart"
          @control-drag-move="moveControlPoint"
          @control-drag-end="endDrag"
          @line-control-drag-start="onLineControlDragStart"
          @line-control-drag-move="moveLineControlPoint"
          @line-control-drag-end="endDrag"
          @bezier-anchor-drag-start="onBezierAnchorDragStart"
          @bezier-anchor-drag-move="moveBezierAnchorPoint"
          @bezier-anchor-drag-end="endDrag"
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
                  ? branchDraftSource.domain === 'edge'
                    ? '完成连线'
                    : '完成线条'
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
              @click="setConnectDirected(false)"
            >
              无向
            </button>
            <button
              type="button"
              :class="{ active: connectDirected }"
              :aria-pressed="connectDirected"
              @click="setConnectDirected(true)"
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
            :creating-kind="creatingKind"
            :draft-node="activeDraftNode"
            :draft-line="newLineDraft"
            :draft-edge="newEdgeDraft"
            @field-focus="beginFieldEdit"
            @field-blur="endFieldEdit"
            @update-node-field="updateNodeField"
            @update-node-shape="setNodeShape"
            @update-node-color="setNodeColor"
            @update-node-opacity="setNodeOpacity"
            @update-node-stroke-color="setNodeStrokeColor"
            @update-node-stroke-width="setNodeStrokeWidth"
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
            @reset-node-text-positions="resetNodeTextPositions"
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
