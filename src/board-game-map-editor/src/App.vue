<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from 'vue'
import JSZip from 'jszip'
import MapCanvas from './components/MapCanvas.vue'
import InspectorPanel from './components/InspectorPanel.vue'
import ValidationPanel from './components/ValidationPanel.vue'
import MeasurePanel from './components/MeasurePanel.vue'
import ToastStack from './components/ToastStack.vue'
import ConfirmDialog from './components/ConfirmDialog.vue'
import type {
  BoardMap,
  EditorMode,
  LineCap,
  MapEdge,
  MapLine,
  MapMeasurement,
  MapNode,
  MeasurementType,
  NodeShape,
  Point,
  RouteType,
  Selection,
  Viewport,
} from './types/map'
import { emptySelection, isSelectionEmpty } from './types/map'
import type {
  BackgroundImage,
  DialogOptions,
  ToastMessage,
  ToastTone,
} from './types/ui'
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
  rotatePoint,
} from './core/geometry'
import { scaleGroup } from './core/resize'
import {
  filterSelection,
  mergeMixed,
  restrictToKind,
  selectSingle,
  toggleNode as toggleNodeSelection,
} from './core/selection'
import { validateMap } from './core/validation'
import { parseMapJson, safeFilename, serializeMap } from './core/io'
import { exportZip } from './core/archive'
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
const sidebarTab = ref<'inspector' | 'validation' | 'measure'>('inspector')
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
/** 线条模式的两点创建：第一点确认后暂存，第二次点击才真正落线。 */
const lineDraftStart = ref<Point | null>(null)
/** 底图（编辑器辅助层）。 */
const backgroundImage = ref<BackgroundImage | null>(null)
/** 底图是否被选中（显示缩放/旋转手柄）。 */
const backgroundSelected = ref(false)
/** 导入下拉菜单开合。 */
const importMenuOpen = ref(false)

const undoStack = ref<BoardMap[]>([])
const redoStack = ref<BoardMap[]>([])
const canUndo = computed(() => undoStack.value.length > 0)
const canRedo = computed(() => redoStack.value.length > 0)

const canvasRef = ref<CanvasExpose | null>(null)
const mapFileInputRef = ref<HTMLInputElement | null>(null)
const backgroundFileInputRef = ref<HTMLInputElement | null>(null)

const validation = computed(() => validateMap(doc.value))
const errorCount = computed(() => validation.value.errors.length)
const warningCount = computed(() => validation.value.warnings.length)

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
let fieldBefore: BoardMap | null = null
let storageErrorShown = false
let docDirty = false
let groupDragBase: {
  nodes: Map<string, Point>
  lines: Map<string, { from: Point; to: Point; points: Point[] }>
} | null = null
/** 本次缩放结束时要记住的新节点尺寸（避免 pointermove 每帧写 localStorage）。 */
let pendingNodeSize: { width: number; height: number } | null = null
let groupResizeSource: BoardMap | null = null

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
    return '测量模式：点击画布放置测量点（最多 3 个）· 两点看长度与夹角 · 三点看中间夹角'
  }
  if (mode.value === 'line') {
    if (lineDraftStart.value) {
      return '线条模式：起点已确定，再点一次确定终点 · Esc 取消'
    }
    return '线条模式：点空白确定起点 · 再点一次确定终点 · 点既有线条/几何选中'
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

function addToast(text: string, tone: ToastTone = 'info'): void {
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

function record(before: BoardMap): void {
  if (mapContentKey(before) === mapContentKey(doc.value)) return
  undoStack.value.push(before)
  if (undoStack.value.length > 100) undoStack.value.shift()
  redoStack.value = []
}

function commitGroup(before: BoardMap | null): void {
  if (!before) return
  if (mapContentKey(before) === mapContentKey(doc.value)) return
  touch()
  record(before)
}

function transact(mutator: () => void): void {
  const before = cloneMap(doc.value)
  mutator()
  touch()
  record(before)
}

function undo(): void {
  if (dragBefore) return
  const previous = undoStack.value.pop()
  if (!previous) {
    addToast('没有可撤销的操作', 'info')
    return
  }
  redoStack.value.push(cloneMap(doc.value))
  doc.value = previous
  normalizeSelection()
}

function redo(): void {
  if (dragBefore) return
  const next = redoStack.value.pop()
  if (!next) {
    addToast('没有可重做的操作', 'info')
    return
  }
  undoStack.value.push(cloneMap(doc.value))
  doc.value = next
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

function flushSave(): void {
  if (mapSaveTimer !== undefined) {
    window.clearTimeout(mapSaveTimer)
    mapSaveTimer = undefined
  }
  if (viewportSaveTimer !== undefined) {
    window.clearTimeout(viewportSaveTimer)
    viewportSaveTimer = undefined
  }
  if (docDirty) saveStoredMap(doc.value)
  saveStoredViewport(viewport.value)
}

watch(
  doc,
  () => {
    docDirty = true
    normalizeSelection()
    scheduleSave()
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

// 离开线条模式时，未完成的起点立即作废（不写入文档、不进入撤销栈）。
watch(mode, (next) => {
  if (next !== 'line') lineDraftStart.value = null
})

function setMode(next: EditorMode): void {
  if (mode.value === next) return
  mode.value = next
  connectStartId.value = null
  if (next !== 'measure') measurePending.value = []
  if (next !== 'select') backgroundSelected.value = false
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
  sidebarTab.value = 'inspector'
  if (mode.value === 'measure') setMode('select')
}

function openMeasureTab(): void {
  sidebarTab.value = 'measure'
  setMode('measure')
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
  dragBefore = cloneMap(doc.value)
  const measurement = findMeasurement(doc.value, id)
  if (!measurement) return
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
  dragBefore = cloneMap(doc.value)
  const measurement = findMeasurement(doc.value, id)
  if (!measurement) return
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
  dragBefore = cloneMap(doc.value)
  const measurement = findMeasurement(doc.value, id)
  if (!measurement || measurement.type !== 'angle') return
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
  lineDraftStart.value = null
  if (mode.value === 'connect') {
    mode.value = 'select'
    connectStartId.value = null
  }
  selection.value = selectSingle('node', id)
}

function toggleNode(id: string): void {
  if (!findNode(doc.value, id) || mode.value === 'connect') return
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
function restrictSelection(kind: 'node' | 'edge' | 'line'): void {
  selection.value = restrictToKind(selection.value, kind)
}

function selectEdge(id: string): void {
  if (!findEdge(doc.value, id)) return
  if (mode.value === 'connect') {
    mode.value = 'select'
    connectStartId.value = null
  }
  selection.value = selectSingle('edge', id)
}

function selectLine(id: string): void {
  if (!findLine(doc.value, id)) return
  lineDraftStart.value = null
  if (mode.value === 'connect') {
    mode.value = 'select'
    connectStartId.value = null
  }
  selection.value = selectSingle('line', id)
}

function selectMeasurement(id: string): void {
  if (!findMeasurement(doc.value, id)) return
  if (mode.value === 'connect') {
    mode.value = 'select'
    connectStartId.value = null
  }
  selection.value = selectSingle('measurement', id)
}

function clearSelection(): void {
  selection.value = emptySelection()
  backgroundSelected.value = false
}

function cancelConnect(): void {
  connectStartId.value = null
}

/** 线条模式：第一次点击只确定起点，第二次点击才创建线条。 */
function onAddLine(x: number, y: number): void {
  if (!lineDraftStart.value) {
    lineDraftStart.value = { x: roundCoord(x), y: roundCoord(y) }
    // 开始画新线时结束旧选择，避免“选中态”与“画线中”混在一起。
    selection.value = emptySelection()
    backgroundSelected.value = false
    addToast('已确定线条起点，再点一次确定终点（Esc 取消）', 'info')
    return
  }
  const start = lineDraftStart.value
  // 以屏幕距离判断“太近”，避免高缩放下误判为有效长度。
  const minDistance = 4 / Math.max(viewport.value.k, 0.01)
  if (Math.hypot(x - start.x, y - start.y) < minDistance) {
    addToast('终点离起点太近，请点远一点', 'warning')
    return
  }
  const line: MapLine = {
    id: makeId('line'),
    from: start,
    to: { x: roundCoord(x), y: roundCoord(y) },
    route: { type: 'straight', points: [] },
  }
  lineDraftStart.value = null
  transact(() => {
    doc.value.lines.push(line)
  })
  selection.value = selectSingle('line', line.id)
  sidebarTab.value = 'inspector'
  addToast('已添加线条，可继续拖动端点 / 路线控制点调整', 'success')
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
  backgroundSelected.value = false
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
  transact(() => {
    doc.value.edges = doc.value.edges.filter((item) => item.id !== id)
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
  addToast('已删除连接', 'success')
}

function deleteLine(id: string): void {
  const line = findLine(doc.value, id)
  if (!line) return
  transact(() => {
    doc.value.lines = doc.value.lines.filter((item) => item.id !== id)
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
  transact(() => {
    doc.value.nodes = doc.value.nodes.filter((item) => !valid.includes(item.id))
    doc.value.edges = doc.value.edges.filter(
      (edge) => !valid.includes(edge.from) && !valid.includes(edge.to),
    )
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

function beginFieldEdit(): void {
  if (!fieldBefore) fieldBefore = cloneMap(doc.value)
}

function endFieldEdit(): void {
  const before = fieldBefore
  fieldBefore = null
  commitGroup(before)
}

/** 记录当前选择里所有节点/线条的初始位置，供整体拖动按增量平移。 */
function buildGroupDragBase(): void {
  const nodes = new Map<string, Point>()
  for (const id of selection.value.nodes) {
    const node = findNode(doc.value, id)
    if (node) nodes.set(id, { x: node.x, y: node.y })
  }
  const lines = new Map<string, { from: Point; to: Point; points: Point[] }>()
  for (const id of selection.value.lines) {
    const line = findLine(doc.value, id)
    if (line) {
      lines.set(id, {
        from: { ...line.from },
        to: { ...line.to },
        points: line.route.points.map((point) => ({ ...point })),
      })
    }
  }
  groupDragBase = { nodes, lines }
}

/** 把所有初始位置的节点/线条平移 (dx, dy)。 */
function applyGroupDelta(dx: number, dy: number): void {
  if (!groupDragBase) return
  for (const [id, base] of groupDragBase.nodes) {
    const node = findNode(doc.value, id)
    if (node) {
      node.x = roundCoord(base.x + dx)
      node.y = roundCoord(base.y + dy)
    }
  }
  for (const [id, base] of groupDragBase.lines) {
    const line = findLine(doc.value, id)
    if (line) {
      line.from = {
        x: roundCoord(base.from.x + dx),
        y: roundCoord(base.from.y + dy),
      }
      line.to = {
        x: roundCoord(base.to.x + dx),
        y: roundCoord(base.to.y + dy),
      }
      line.route.points = base.points.map((point) => ({
        x: roundCoord(point.x + dx),
        y: roundCoord(point.y + dy),
      }))
    }
  }
}

function onNodeDragStart(id: string): void {
  dragBefore = cloneMap(doc.value)
  if (!findNode(doc.value, id)) return
  if (!selection.value.nodes.includes(id)) {
    selection.value = selectSingle('node', id)
  }
  buildGroupDragBase()
}

function moveNode(id: string, x: number, y: number): void {
  const base = groupDragBase?.nodes.get(id)
  if (!base) {
    const node = findNode(doc.value, id)
    if (node) {
      node.x = x
      node.y = y
    }
    return
  }
  applyGroupDelta(x - base.x, y - base.y)
}

/** 拖动线条本体：把线条加入选择后按组拖动。 */
function onLineMoveStart(id: string): void {
  dragBefore = cloneMap(doc.value)
  if (!findLine(doc.value, id)) return
  if (!selection.value.lines.includes(id)) {
    selection.value = selectSingle('line', id)
  }
  buildGroupDragBase()
}

function moveLine(id: string, fromX: number, fromY: number): void {
  const base = groupDragBase?.lines.get(id)
  if (!base) return
  applyGroupDelta(fromX - base.from.x, fromY - base.from.y)
}

function onResizeNodeStart(id: string): void {
  dragBefore = cloneMap(doc.value)
  const node = findNode(doc.value, id)
  if (node) selection.value = selectSingle('node', id)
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
  node.x = roundCoord(x)
  node.y = roundCoord(y)
  node.width = roundCoord(Math.max(MIN_NODE_SIZE, width))
  node.height = roundCoord(Math.max(MIN_NODE_SIZE, height))
  pendingNodeSize = { width: node.width, height: node.height }
}

/** 多节点组缩放：每次移动都从起始快照重新计算，避免误差累积。 */
function onGroupResizeStart(): void {
  dragBefore = cloneMap(doc.value)
  groupResizeSource = cloneMap(doc.value)
}

function resizeGroup(scale: number, anchorX: number, anchorY: number): void {
  const source = groupResizeSource
  if (!source) return
  const ids = new Set(selection.value.nodes)
  const result = scaleGroup(source.nodes, source.edges, ids, {
    x: anchorX,
    y: anchorY,
  }, scale)
  for (const [id, dims] of result.nodes) {
    const node = findNode(doc.value, id)
    if (!node) continue
    node.x = roundCoord(dims.x)
    node.y = roundCoord(dims.y)
    node.width = roundCoord(dims.width)
    node.height = roundCoord(dims.height)
  }
  for (const [id, points] of result.edgePoints) {
    const edge = findEdge(doc.value, id)
    if (!edge) continue
    edge.route.points = points.map((point) => ({
      x: roundCoord(point.x),
      y: roundCoord(point.y),
    }))
  }
}

function endGroupResize(): void {
  groupResizeSource = null
  endDrag()
}

function endDrag(): void {
  const before = dragBefore
  dragBefore = null
  groupDragBase = null
  groupResizeSource = null
  lineRotateBase = null
  edgeRotateBase = null
  measurementRotateBase = null
  commitGroup(before)
  if (pendingNodeSize) {
    rememberNodeSize(pendingNodeSize.width, pendingNodeSize.height)
    pendingNodeSize = null
  }
}

function onControlDragStart(edgeId: string): void {
  dragBefore = cloneMap(doc.value)
  const edge = findEdge(doc.value, edgeId)
  if (edge) selection.value = selectSingle('edge', edgeId)
}

function onLineDragStart(lineId: string): void {
  dragBefore = cloneMap(doc.value)
  const line = findLine(doc.value, lineId)
  if (line) selection.value = selectSingle('line', lineId)
}

function moveLineEndpoint(
  lineId: string,
  end: 'from' | 'to',
  x: number,
  y: number,
): void {
  const line = findLine(doc.value, lineId)
  if (!line) return
  line[end].x = x
  line[end].y = y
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
}

/** 独立线条的控制点：与连线共用同一套拖拽事件与撤销分组。 */
function onLineControlDragStart(
  lineId: string,
  _index: number,
): void {
  dragBefore = cloneMap(doc.value)
  const line = findLine(doc.value, lineId)
  if (line) selection.value = selectSingle('line', lineId)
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
}

function setRouteType(
  target: 'edge' | 'line',
  id: string,
  type: RouteType,
): void {
  const source =
    target === 'edge' ? findEdge(doc.value, id) : findLine(doc.value, id)
  if (!source || source.route.type === type) return
  const from =
    target === 'edge'
      ? findNode(doc.value, (source as MapEdge).from)
      : (source as MapLine).from
  const to =
    target === 'edge'
      ? findNode(doc.value, (source as MapEdge).to)
      : (source as MapLine).to
  if (!from || !to) return
  const next = convertRoute(source.route, type, from, to)
  transact(() => {
    if (target === 'edge') {
      const item = findEdge(doc.value, id)
      if (item) item.route = next
    } else {
      const item = findLine(doc.value, id)
      if (item) item.route = next
    }
  })
  addToast(`路线已切换为${ROUTE_NAMES[type]}`, 'success')
}

function resetRoute(target: 'edge' | 'line', id: string): void {
  const source =
    target === 'edge' ? findEdge(doc.value, id) : findLine(doc.value, id)
  if (!source) return
  const from =
    target === 'edge'
      ? findNode(doc.value, (source as MapEdge).from)
      : (source as MapLine).from
  const to =
    target === 'edge'
      ? findNode(doc.value, (source as MapEdge).to)
      : (source as MapLine).to
  if (!from || !to) return
  const next = defaultRoute(source.route.type, from, to)
  transact(() => {
    if (target === 'edge') {
      const item = findEdge(doc.value, id)
      if (item) item.route = next
    } else {
      const item = findLine(doc.value, id)
      if (item) item.route = next
    }
  })
  addToast('已重置路线形状', 'success')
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
  backgroundSelected.value = false
  nextTick(() => canvasRef.value?.fitView())
  addToast('已新建空白地图', 'success')
}

function openValidation(): void {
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

/** zip 里同时可能有底图：先校验 map.json，通过后再尝试恢复底图。 */
async function importZipFile(file: File): Promise<void> {
  try {
    const zip = await JSZip.loadAsync(file)
    const mapEntry = zip.file('map.json')
    if (!mapEntry) {
      addToast('zip 里没有 map.json', 'error')
      return
    }
    const text = await mapEntry.async('string')
    // 先校验地图：地图不通过时完全不动底图。
    const result = parseMapJson(text)
    if (!result.ok) {
      showImportErrors(result.errors)
      addToast('导入失败，当前地图与底图均未改变', 'error')
      return
    }

    const imageEntry = Object.values(zip.files).find(
      (entry) =>
        entry.dir === false &&
        entry.name !== 'map.json' &&
        /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(entry.name),
    )
    if (imageEntry) {
      const base64 = await imageEntry.async('base64')
      const mime =
        imageEntry.name.toLowerCase().endsWith('.png')
          ? 'image/png'
          : imageEntry.name.toLowerCase().endsWith('.webp')
            ? 'image/webp'
            : imageEntry.name.toLowerCase().endsWith('.gif')
              ? 'image/gif'
              : imageEntry.name.toLowerCase().endsWith('.svg')
                ? 'image/svg+xml'
                : 'image/jpeg'
      try {
        const { width, height } = await readImageSize(
          `data:${mime};base64,${base64}`,
        )
        backgroundImage.value = {
          dataUrl: `data:${mime};base64,${base64}`,
          width,
          height,
          name: imageEntry.name,
        }
        const error = saveStoredBackground(backgroundImage.value)
        if (error) addToast(error, 'warning')
      } catch {
        // 图片失败不阻塞地图；保留旧底图并明确提示。
        addToast('地图已导入，但 zip 里的底图无法读取，已保留原底图', 'warning')
      }
    }
    applyMapObject(result.map)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    addToast(`导入 zip 失败：${message}`, 'error')
  }
}

function applyImportedMap(text: string): void {
  const result = parseMapJson(text)
  if (!result.ok) {
    showImportErrors(result.errors)
    addToast('导入失败，当前地图未改变', 'error')
    return
  }
  applyMapObject(result.map)
}

function applyMapObject(imported: BoardMap): void {
  transact(() => {
    doc.value = imported
  })
  selection.value = emptySelection()
  connectStartId.value = null
  mode.value = 'select'
  sidebarTab.value = 'inspector'
  measurePending.value = []
  backgroundSelected.value = false
  nextTick(() => canvasRef.value?.fitView())
  addToast(
    `导入成功：${imported.nodes.length} 个节点、${imported.edges.length} 条连接`,
    'success',
  )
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
  try {
    const dataUrl = await readFileAsDataUrl(file)
    const { width, height } = await readImageSize(dataUrl)
    backgroundImage.value = { dataUrl, width, height, name: file.name }
    const error = saveStoredBackground(backgroundImage.value)
    if (error) addToast(error, 'warning')
    else addToast(`已导入底图：${file.name}`, 'success')
  } catch (error) {
    addToast(
      `导入底图失败：${error instanceof Error ? error.message : String(error)}`,
      'error',
    )
  }
}

function clearBackground(): void {
  backgroundImage.value = null
  backgroundSelected.value = false
  saveStoredBackground(null)
  addToast('已移除底图', 'info')
}

function toggleBackgroundSelection(): void {
  backgroundSelected.value = !backgroundSelected.value
  if (backgroundSelected.value) selection.value = emptySelection()
}

function saveBackgroundNow(): void {
  if (!backgroundImage.value) return
  const error = saveStoredBackground(backgroundImage.value)
  if (error) addToast(error, 'warning')
}

function setBackgroundOpacity(event: Event): void {
  if (!backgroundImage.value) return
  backgroundImage.value.opacity = clamp(
    Number((event.target as HTMLInputElement).value) / 100,
    0,
    1,
  )
}

function setBackgroundSaturation(event: Event): void {
  if (!backgroundImage.value) return
  backgroundImage.value.saturation = clamp(
    Number((event.target as HTMLInputElement).value),
    0,
    200,
  )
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
let lineRotateBase:
  | { id: string; from: Point; to: Point; points: Point[]; center: Point }
  | null = null
let edgeRotateBase:
  | { id: string; points: Point[]; center: Point }
  | null = null
let measurementRotateBase:
  | { id: string; points: Point[]; pivot: Point }
  | null = null

function onNodeRotateStart(id: string): void {
  dragBefore = cloneMap(doc.value)
  const node = findNode(doc.value, id)
  if (!node) return
  selection.value = selectSingle('node', id)
}

function rotateNode(id: string, rotation: number): void {
  const node = findNode(doc.value, id)
  if (!node) return
  node.rotation = rotation
}

function onLineRotateStart(id: string): void {
  const line = findLine(doc.value, id)
  if (!line) return
  dragBefore = cloneMap(doc.value)
  selection.value = selectSingle('line', id)
  lineRotateBase = {
    id,
    from: { ...line.from },
    to: { ...line.to },
    points: line.route.points.map((point) => ({ ...point })),
    center: {
      x: (line.from.x + line.to.x) / 2,
      y: (line.from.y + line.to.y) / 2,
    },
  }
}

function rotateLine(id: string, delta: number): void {
  const base = lineRotateBase
  const line = findLine(doc.value, id)
  if (!base || !line || base.id !== id) return
  line.from = rotatePoint(base.from, base.center, delta)
  line.to = rotatePoint(base.to, base.center, delta)
  line.route.points = base.points.map((point) =>
    rotatePoint(point, base.center, delta),
  )
}

function onEdgeRotateStart(id: string): void {
  const edge = findEdge(doc.value, id)
  if (!edge || edge.route.points.length === 0) return
  dragBefore = cloneMap(doc.value)
  selection.value = selectSingle('edge', id)
  const from = findNode(doc.value, edge.from)
  const to = findNode(doc.value, edge.to)
  const points = edge.route.points.map((point) => ({ ...point }))
  const all = [...points]
  if (from) all.push({ x: from.x, y: from.y })
  if (to) all.push({ x: to.x, y: to.y })
  const center = boundsCenter(all)
  edgeRotateBase = { id, points, center }
}

/** 连线只有路线控制点可旋转；端点始终跟随节点。 */
function rotateEdge(id: string, delta: number): void {
  const base = edgeRotateBase
  const edge = findEdge(doc.value, id)
  if (!base || !edge || base.id !== id) return
  edge.route.points = base.points.map((point) =>
    rotatePoint(point, base.center, delta),
  )
}

function boundsCenter(points: Point[]): Point {
  const xs = points.map((point) => point.x)
  const ys = points.map((point) => point.y)
  return {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2,
  }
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

function onKeyDown(event: KeyboardEvent): void {
  if (dialog.value) return

  if (isTypingTarget(event.target)) {
    if (event.key === 'Escape') (event.target as HTMLElement).blur()
    return
  }

  if (event.key === 'Escape') {
    if (lineDraftStart.value) {
      lineDraftStart.value = null
    } else if (connectStartId.value) {
      connectStartId.value = null
    } else if (backgroundSelected.value) {
      backgroundSelected.value = false
    } else if (!isSelectionEmpty(selection.value)) {
      selection.value = emptySelection()
    }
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
    if (!isSelectionEmpty(selection.value)) {
      event.preventDefault()
      deleteSelection()
    }
    return
  }
  if (mod || event.altKey) return

  const key = event.key.toLowerCase()
  if (key === 'v') setMode('select')
  else if (key === 'c') setMode('connect')
  else if (key === 'l') setMode('line')
  else if (key === 'm') openMeasureTab()
}

onMounted(() => {
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('beforeunload', flushSave)
  window.addEventListener('click', closeImportMenu)
  if (storedResult.error) addToast(storedResult.error, 'warning')
  else if (storedResult.map) addToast('已恢复上次自动保存的地图', 'info')

  window.setTimeout(() => {
    if (!restoredViewport) canvasRef.value?.fitView()
  }, 0)
})

function closeImportMenu(): void {
  importMenuOpen.value = false
}

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown)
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
            title="导入棋盘 JSON / zip，或导入底图"
            @click.stop="importMenuOpen = !importMenuOpen"
          >
            <span class="tool-glyph" aria-hidden="true">▾</span>导入
          </button>
          <div v-if="importMenuOpen" class="import-popover" @click.stop>
            <button type="button" @click="triggerMapImport">
              导入棋盘 JSON（.json / .zip）
            </button>
            <button type="button" @click="triggerBackgroundImport">
              导入底图（图片）
            </button>
          </div>
        </div>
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
          :background-selected="backgroundSelected"
          :measure-pending="measurePending"
          :line-start="lineDraftStart"
          @update:viewport="onViewportChange"
          @select-node="selectNode"
          @toggle-node="toggleNode"
          @select-mixed="selectMixed"
          @select-edge="selectEdge"
          @select-line="selectLine"
          @select-measurement="selectMeasurement"
          @clear-selection="clearSelection"
          @cancel-connect="cancelConnect"
          @add-node="addNodeAt"
          @add-line="onAddLine"
          @connect-node="connectNode"
          @measure-point="onMeasurePoint"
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
          @control-drag-start="onControlDragStart"
          @control-drag-move="moveControlPoint"
          @control-drag-end="endDrag"
          @line-control-drag-start="onLineControlDragStart"
          @line-control-drag-move="moveLineControlPoint"
          @line-control-drag-end="endDrag"
        />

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
            <span class="schema">schema v2</span>
          </div>
          <div v-if="backgroundImage" class="bg-panel">
            <div class="bg-indicator">
              <span class="bg-dot" aria-hidden="true"></span>
              <span class="bg-name" :title="backgroundImage.name">
                {{ backgroundImage.name }}
              </span>
              <button
                type="button"
                class="bg-edit"
                :class="{ active: backgroundSelected }"
                :aria-pressed="backgroundSelected"
                title="选中底图以缩放 / 旋转"
                @click="toggleBackgroundSelection"
              >
                编辑
              </button>
              <button
                type="button"
                class="bg-remove"
                title="移除底图"
                @click="clearBackground"
              >
                ×
              </button>
            </div>
            <label class="bg-opacity">
              <span>透明度 {{ Math.round((backgroundImage.opacity ?? 1) * 100) }}%</span>
              <input
                type="range"
                min="0"
                max="100"
                step="1"
                :value="Math.round((backgroundImage.opacity ?? 1) * 100)"
                @input="setBackgroundOpacity"
                @change="saveBackgroundNow"
              />
            </label>
            <label class="bg-opacity">
              <span>饱和度 {{ Math.round(backgroundImage.saturation ?? 100) }}%</span>
              <input
                type="range"
                min="0"
                max="200"
                step="1"
                :value="Math.round(backgroundImage.saturation ?? 100)"
                @input="setBackgroundSaturation"
                @change="saveBackgroundNow"
              />
            </label>
            <p class="bg-hint">
              底图在最底层；选中「编辑」后画布上可拖 8 个手柄缩放、拖角上圆形标记旋转。
            </p>
            <button
              type="button"
              class="bg-delete block"
              title="删除底图"
              @click="clearBackground"
            >
              删除底图
            </button>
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
        </div>

        <div class="sidebar-body">
          <InspectorPanel
            v-if="sidebarTab === 'inspector'"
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
          />
          <ValidationPanel
            v-else-if="sidebarTab === 'validation'"
            :doc="doc"
            :validation="validation"
            @select-node="openNodeFromValidation"
            @select-edge="openEdgeFromValidation"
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

    <ToastStack :toasts="toasts" @dismiss="dismissToast" />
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

.bg-remove:hover {
  color: var(--danger);
}

.bg-panel {
  margin-top: 0.5rem;
  display: grid;
  gap: 0.4rem;
}

.bg-edit {
  flex: none;
  border: 1px solid var(--line);
  background: #fff;
  color: var(--ink-2);
  border-radius: 5px;
  font: inherit;
  font-size: 10px;
  padding: 0.15rem 0.4rem;
  cursor: pointer;
}

.bg-edit.active {
  color: var(--accent);
  border-color: var(--accent);
  background: #eef2ff;
}

.bg-opacity {
  display: grid;
  gap: 0.2rem;
  font-size: 10px;
  color: var(--muted);
}

.bg-opacity input[type='range'] {
  width: 100%;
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
