<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from 'vue'
import MapCanvas from './components/MapCanvas.vue'
import InspectorPanel from './components/InspectorPanel.vue'
import ValidationPanel from './components/ValidationPanel.vue'
import ToastStack from './components/ToastStack.vue'
import ConfirmDialog from './components/ConfirmDialog.vue'
import type {
  BoardMap,
  EditorMode,
  MapEdge,
  MapNode,
  RouteType,
  Selection,
  Viewport,
} from './types/map'
import type { DialogOptions, ToastMessage, ToastTone } from './types/ui'
import {
  cloneMap,
  createEmptyMap,
  edgeIdsForNode,
  findEdge,
  findNode,
  hasConnection,
  makeId,
  mapContentKey,
  nextNodeLabel,
  nodeLabel,
  nowIso,
} from './core/document'
import { convertRoute, defaultRoute } from './core/geometry'
import { validateMap } from './core/validation'
import { parseMapJson, safeFilename, serializeMap } from './core/io'
import {
  loadStoredMap,
  loadStoredViewport,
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
}

const doc = ref<BoardMap>(createEmptyMap())
const mode = ref<EditorMode>('select')
const selection = ref<Selection>({ kind: 'none' })
const connectStartId = ref<string | null>(null)
const viewport = ref<Viewport>({ x: 0, y: 0, k: 1 })
const sidebarTab = ref<'inspector' | 'validation'>('inspector')

const undoStack = ref<BoardMap[]>([])
const redoStack = ref<BoardMap[]>([])
const canUndo = computed(() => undoStack.value.length > 0)
const canRedo = computed(() => redoStack.value.length > 0)

const canvasRef = ref<CanvasExpose | null>(null)
const fileInputRef = ref<HTMLInputElement | null>(null)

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

const storedResult = loadStoredMap()
const restoredViewport = loadStoredViewport()
if (storedResult.map) {
  doc.value = storedResult.map
  const updated = new Date(storedResult.map.updatedAt)
  if (!Number.isNaN(updated.getTime())) lastSavedAt.value = updated
}
if (restoredViewport) viewport.value = restoredViewport

const zoomPercent = computed(() => `${Math.round(viewport.value.k * 100)}%`)

const connectSourceLabel = computed(() => {
  const node = findNode(doc.value, connectStartId.value)
  return node ? nodeLabel(node) : ''
})

const modeHint = computed(() => {
  if (mode.value === 'add') {
    return '新建节点：单击空白放置节点 · 中键或滚轮调整视图'
  }
  if (mode.value === 'connect') {
    return connectStartId.value
      ? `连接模式：起点「${connectSourceLabel.value}」已选，点击第二个节点`
      : '连接模式：依次点击两个节点建立无向连接 · Esc 取消'
  }
  return '选择模式：拖动节点 · 拖动空白平移 · 滚轮缩放 · 点击连线编辑路线'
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
  if (selection.value.kind === 'node' && !findNode(doc.value, selection.value.id)) {
    selection.value = { kind: 'none' }
  } else if (
    selection.value.kind === 'edge' &&
    !findEdge(doc.value, selection.value.id)
  ) {
    selection.value = { kind: 'none' }
  }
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

function setMode(next: EditorMode): void {
  if (mode.value === next) return
  mode.value = next
  connectStartId.value = null
  if (next === 'connect') selection.value = { kind: 'none' }
}

function selectNode(id: string): void {
  if (!findNode(doc.value, id)) return
  if (mode.value === 'connect') {
    mode.value = 'select'
    connectStartId.value = null
  }
  selection.value = { kind: 'node', id }
}

function selectEdge(id: string): void {
  if (!findEdge(doc.value, id)) return
  if (mode.value === 'connect') {
    mode.value = 'select'
    connectStartId.value = null
  }
  selection.value = { kind: 'edge', id }
}

function clearSelection(): void {
  selection.value = { kind: 'none' }
}

function cancelConnect(): void {
  connectStartId.value = null
}

function addNodeAt(x: number, y: number): void {
  const node: MapNode = {
    id: makeId('node'),
    label: nextNodeLabel(doc.value.nodes),
    x,
    y,
  }
  transact(() => {
    doc.value.nodes.push(node)
  })
  selection.value = { kind: 'node', id: node.id }
  sidebarTab.value = 'inspector'
}

function connectNode(id: string): void {
  const node = findNode(doc.value, id)
  if (!node) return

  if (!connectStartId.value) {
    connectStartId.value = id
    selection.value = { kind: 'node', id }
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

  if (hasConnection(doc.value, from.id, node.id)) {
    connectStartId.value = null
    addToast('这两个节点之间已经有连接', 'warning')
    return
  }

  const edge: MapEdge = {
    id: makeId('edge'),
    from: from.id,
    to: node.id,
    route: defaultRoute('straight', from, node),
  }
  transact(() => {
    doc.value.edges.push(edge)
  })
  connectStartId.value = null
  mode.value = 'select'
  selection.value = { kind: 'edge', id: edge.id }
  addToast(
    `已连接「${nodeLabel(from)}」—「${nodeLabel(node)}」，可在右侧切换路线类型`,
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
  if (selection.value.kind === 'node' && selection.value.id === id) {
    selection.value = { kind: 'none' }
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
  if (selection.value.kind === 'edge' && selection.value.id === id) {
    selection.value = { kind: 'none' }
  }
  addToast('已删除连接', 'success')
}

function deleteSelection(): void {
  if (selection.value.kind === 'node') {
    deleteNode(selection.value.id)
  } else if (selection.value.kind === 'edge') {
    deleteEdge(selection.value.id)
  } else {
    addToast('请先选择一个节点或连接', 'info')
  }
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

function onNodeDragStart(id: string): void {
  dragBefore = cloneMap(doc.value)
  const node = findNode(doc.value, id)
  if (node) selection.value = { kind: 'node', id }
}

function moveNode(id: string, x: number, y: number): void {
  const node = findNode(doc.value, id)
  if (!node) return
  node.x = x
  node.y = y
}

function endDrag(): void {
  const before = dragBefore
  dragBefore = null
  commitGroup(before)
}

function onControlDragStart(edgeId: string): void {
  dragBefore = cloneMap(doc.value)
  const edge = findEdge(doc.value, edgeId)
  if (edge) selection.value = { kind: 'edge', id: edgeId }
}

function moveControlPoint(edgeId: string, index: number, x: number, y: number): void {
  const edge = findEdge(doc.value, edgeId)
  if (!edge) return
  const point = edge.route.points[index]
  if (!point) return
  point.x = x
  point.y = y
}

function setRouteType(edgeId: string, type: RouteType): void {
  const edge = findEdge(doc.value, edgeId)
  if (!edge || edge.route.type === type) return
  const from = findNode(doc.value, edge.from)
  const to = findNode(doc.value, edge.to)
  if (!from || !to) return
  const next = convertRoute(edge.route, type, from, to)
  transact(() => {
    const target = findEdge(doc.value, edgeId)
    if (target) target.route = next
  })
  addToast(`路线已切换为${ROUTE_NAMES[type]}`, 'success')
}

function resetRoute(edgeId: string): void {
  const edge = findEdge(doc.value, edgeId)
  if (!edge) return
  const from = findNode(doc.value, edge.from)
  const to = findNode(doc.value, edge.to)
  if (!from || !to) return
  const next = defaultRoute(edge.route.type, from, to)
  transact(() => {
    const target = findEdge(doc.value, edgeId)
    if (target) target.route = next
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
  selection.value = { kind: 'none' }
  connectStartId.value = null
  mode.value = 'select'
  sidebarTab.value = 'inspector'
  nextTick(() => canvasRef.value?.fitView())
  addToast('已新建空白地图', 'success')
}

function openValidation(): void {
  sidebarTab.value = 'validation'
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

function triggerImport(): void {
  fileInputRef.value?.click()
}

async function onFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return

  let text: string
  try {
    text = await file.text()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    openDialog({
      title: '读取文件失败',
      message,
      confirmText: '知道了',
      cancelText: null,
    })
    addToast('导入失败，当前地图未改变', 'error')
    return
  }

  const result = parseMapJson(text)
  if (!result.ok) {
    showImportErrors(result.errors)
    addToast('导入失败，当前地图未改变', 'error')
    return
  }

  const imported = result.map
  transact(() => {
    doc.value = imported
  })
  selection.value = { kind: 'none' }
  connectStartId.value = null
  mode.value = 'select'
  sidebarTab.value = 'inspector'
  nextTick(() => canvasRef.value?.fitView())
  addToast(
    `导入成功：${imported.nodes.length} 个节点、${imported.edges.length} 条连接`,
    'success',
  )
}

function exportMap(): void {
  const map = cloneMap(doc.value)
  map.updatedAt = nowIso()
  doc.value.updatedAt = map.updatedAt
  const json = serializeMap(map)
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = safeFilename(map.title)
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)

  if (errorCount.value > 0) {
    addToast(
      `已导出 JSON（包含 ${errorCount.value} 个结构错误，仍可再次导入）`,
      'warning',
    )
  } else {
    addToast('已导出地图 JSON', 'success')
  }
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
    if (connectStartId.value) {
      connectStartId.value = null
    } else if (selection.value.kind !== 'none') {
      selection.value = { kind: 'none' }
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
    if (selection.value.kind !== 'none') {
      event.preventDefault()
      deleteSelection()
    }
    return
  }
  if (mod || event.altKey) return

  const key = event.key.toLowerCase()
  if (key === 'v') setMode('select')
  else if (key === 'n') setMode('add')
  else if (key === 'c') setMode('connect')
}

onMounted(() => {
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('beforeunload', flushSave)
  if (storedResult.error) addToast(storedResult.error, 'warning')
  else if (storedResult.map) addToast('已恢复上次自动保存的地图', 'info')

  window.setTimeout(() => {
    if (!restoredViewport) canvasRef.value?.fitView()
  }, 0)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('beforeunload', flushSave)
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
          :class="{ active: mode === 'select' }"
          :aria-pressed="mode === 'select'"
          title="选择模式（V）"
          @click="setMode('select')"
        >
          <span class="mode-key">V</span>选择
        </button>
        <button
          type="button"
          class="mode-button"
          :class="{ active: mode === 'add' }"
          :aria-pressed="mode === 'add'"
          title="新建节点（N）"
          @click="setMode('add')"
        >
          <span class="mode-key">N</span>新建节点
        </button>
        <button
          type="button"
          class="mode-button"
          :class="{ active: mode === 'connect' }"
          :aria-pressed="mode === 'connect'"
          title="连接两个节点（C）"
          @click="setMode('connect')"
        >
          <span class="mode-key">C</span>连接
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
        <button type="button" class="tool-button" @click="triggerImport">
          导入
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
          @update:viewport="onViewportChange"
          @select-node="selectNode"
          @select-edge="selectEdge"
          @clear-selection="clearSelection"
          @cancel-connect="cancelConnect"
          @add-node="addNodeAt"
          @connect-node="connectNode"
          @node-drag-start="onNodeDragStart"
          @node-drag-move="moveNode"
          @node-drag-end="endDrag"
          @control-drag-start="onControlDragStart"
          @control-drag-move="moveControlPoint"
          @control-drag-end="endDrag"
        />

        <div v-if="mode === 'connect'" class="connect-banner">
          <span class="connect-dot" aria-hidden="true"></span>
          <span v-if="connectStartId">
            起点「{{ connectSourceLabel }}」已选，点击第二个节点
          </span>
          <span v-else>连接模式：点击第一个节点</span>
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
            <span class="schema">schema v1</span>
          </div>
        </div>

        <div class="sidebar-tabs" role="tablist" aria-label="侧栏">
          <button
            type="button"
            role="tab"
            :aria-selected="sidebarTab === 'inspector'"
            :class="{ active: sidebarTab === 'inspector' }"
            @click="sidebarTab = 'inspector'"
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
        </div>

        <div class="sidebar-body">
          <InspectorPanel
            v-if="sidebarTab === 'inspector'"
            :doc="doc"
            :selection="selection"
            @field-focus="beginFieldEdit"
            @field-blur="endFieldEdit"
            @update-node-field="updateNodeField"
            @delete-node="deleteNode"
            @delete-edge="deleteEdge"
            @select-node="selectNode"
            @set-route-type="setRouteType"
            @reset-route="resetRoute"
          />
          <ValidationPanel
            v-else
            :doc="doc"
            :validation="validation"
            @select-node="openNodeFromValidation"
            @select-edge="openEdgeFromValidation"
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
      ref="fileInputRef"
      type="file"
      accept=".json,application/json"
      hidden
      @change="onFileChange"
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

.mode-add .status-dot {
  background: var(--accent);
}

.mode-connect .status-dot {
  background: var(--warning);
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
