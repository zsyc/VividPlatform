<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type {
  BoardMap,
  EditorMode,
  MapEdge,
  MapNode,
  Point,
  Selection,
  Viewport,
} from '../types/map'
import {
  MAX_ZOOM,
  MIN_ZOOM,
  clamp,
  distance,
  nodeBounds,
  routePathD,
  screenToWorld,
  worldToScreen,
} from '../core/geometry'
import { roundCoord } from '../core/document'

const NODE_RADIUS = 20

const props = defineProps<{
  doc: BoardMap
  viewport: Viewport
  mode: EditorMode
  selection: Selection
  connectStartId: string | null
}>()

const emit = defineEmits<{
  'update:viewport': [viewport: Viewport]
  'select-node': [id: string]
  'select-edge': [id: string]
  'clear-selection': []
  'cancel-connect': []
  'add-node': [x: number, y: number]
  'connect-node': [id: string]
  'node-drag-start': [id: string]
  'node-drag-move': [id: string, x: number, y: number]
  'node-drag-end': []
  'control-drag-start': [edgeId: string, index: number]
  'control-drag-move': [edgeId: string, index: number, x: number, y: number]
  'control-drag-end': []
}>()

interface EdgeView {
  edge: MapEdge
  start: Point
  end: Point
  controls: Point[]
  d: string
}

interface PanDrag {
  kind: 'pan'
  pointerId: number
  start: Point
  viewport: Viewport
  moved: boolean
}

interface NodeDrag {
  kind: 'node'
  pointerId: number
  nodeId: string
  start: Point
  offset: Point
  started: boolean
}

interface ControlDrag {
  kind: 'control'
  pointerId: number
  edgeId: string
  index: number
  start: Point
  offset: Point
  started: boolean
}

type DragState = PanDrag | NodeDrag | ControlDrag

const wrapRef = ref<HTMLDivElement | null>(null)
const svgRef = ref<SVGSVGElement | null>(null)
const width = ref(800)
const height = ref(600)
const hoverWorld = ref<Point | null>(null)
const hoveredNodeId = ref<string | null>(null)
const drag = ref<DragState | null>(null)

let resizeObserver: ResizeObserver | null = null

const nodeMap = computed(() => {
  const map = new Map<string, MapNode>()
  for (const node of props.doc.nodes) map.set(node.id, node)
  return map
})

const nodeViews = computed(() =>
  props.doc.nodes.map((node) => {
    const screen = worldToScreen(node, props.viewport)
    return { node, x: screen.x, y: screen.y }
  }),
)

const edgeViews = computed<EdgeView[]>(() => {
  const views: EdgeView[] = []
  for (const edge of props.doc.edges) {
    const from = nodeMap.value.get(edge.from)
    const to = nodeMap.value.get(edge.to)
    if (!from || !to) continue
    const start = worldToScreen(from, props.viewport)
    const end = worldToScreen(to, props.viewport)
    const controls = edge.route.points.map((point) =>
      worldToScreen(point, props.viewport),
    )
    views.push({
      edge,
      start,
      end,
      controls,
      d: routePathD(start, controls, end, edge.route.type),
    })
  }
  return views
})

const selectedNodeId = computed(() =>
  props.selection.kind === 'node' ? props.selection.id : null,
)
const selectedEdgeId = computed(() =>
  props.selection.kind === 'edge' ? props.selection.id : null,
)

const selectedEdgeView = computed(() =>
  edgeViews.value.find((view) => view.edge.id === selectedEdgeId.value),
)

const showHandles = computed(() =>
  props.mode === 'select' ? selectedEdgeView.value : undefined,
)

const connectSource = computed(() => {
  if (!props.connectStartId) return null
  const node = nodeMap.value.get(props.connectStartId)
  if (!node) return null
  return {
    node,
    screen: worldToScreen(node, props.viewport),
  }
})

const connectPreview = computed(() => {
  if (props.mode !== 'connect' || !connectSource.value || !hoverWorld.value) {
    return null
  }
  return {
    start: connectSource.value.screen,
    end: worldToScreen(hoverWorld.value, props.viewport),
  }
})

const cursorClass = computed(() => {
  if (drag.value?.kind === 'pan') return 'cursor-panning'
  if (props.mode === 'add') return 'cursor-add'
  if (props.mode === 'connect') return 'cursor-connect'
  return 'cursor-select'
})

const gridStyle = computed(() => {
  const size = Math.max(8, 24 * props.viewport.k)
  return {
    backgroundImage:
      'radial-gradient(circle, rgba(100, 116, 139, 0.32) 1px, transparent 1.2px)',
    backgroundSize: `${size}px ${size}px`,
    backgroundPosition: `${props.viewport.x}px ${props.viewport.y}px`,
  }
})

function clientToScreen(event: PointerEvent | WheelEvent): Point {
  const rect = svgRef.value?.getBoundingClientRect()
  if (!rect) return { x: 0, y: 0 }
  return { x: event.clientX - rect.left, y: event.clientY - rect.top }
}

function clientToWorld(event: PointerEvent): Point {
  return screenToWorld(clientToScreen(event), props.viewport)
}

function capture(pointerId: number): void {
  try {
    svgRef.value?.setPointerCapture(pointerId)
  } catch {
    // 某些浏览器在指针已释放时会抛错，忽略即可。
  }
}

function release(pointerId: number): void {
  try {
    svgRef.value?.releasePointerCapture(pointerId)
  } catch {
    // 同上。
  }
}

function startPan(event: PointerEvent): void {
  drag.value = {
    kind: 'pan',
    pointerId: event.pointerId,
    start: clientToScreen(event),
    viewport: { ...props.viewport },
    moved: false,
  }
  capture(event.pointerId)
}

function startNodeDrag(event: PointerEvent, node: MapNode): void {
  const start = clientToWorld(event)
  drag.value = {
    kind: 'node',
    pointerId: event.pointerId,
    nodeId: node.id,
    start: clientToScreen(event),
    offset: { x: start.x - node.x, y: start.y - node.y },
    started: false,
  }
  capture(event.pointerId)
}

function startControlDrag(
  event: PointerEvent,
  edge: MapEdge,
  index: number,
): void {
  const point = edge.route.points[index]
  if (!point) return
  const start = clientToWorld(event)
  drag.value = {
    kind: 'control',
    pointerId: event.pointerId,
    edgeId: edge.id,
    index,
    start: clientToScreen(event),
    offset: { x: start.x - point.x, y: start.y - point.y },
    started: false,
  }
  capture(event.pointerId)
}

function onBackgroundDown(event: PointerEvent): void {
  if (event.button === 1) {
    event.preventDefault()
    startPan(event)
    return
  }
  if (event.button !== 0) return
  event.preventDefault()

  if (props.mode === 'add') {
    const point = clientToWorld(event)
    emit('add-node', roundCoord(point.x), roundCoord(point.y))
    return
  }
  if (props.mode === 'connect') {
    emit('cancel-connect')
    return
  }
  startPan(event)
}

function onSvgPointerDown(event: PointerEvent): void {
  // 中键在任何模式、任何目标上都用于平移；节点/连线自身会在左键时阻止冒泡。
  if (event.button === 1) {
    event.preventDefault()
    startPan(event)
  }
}

function onNodeDown(event: PointerEvent, node: MapNode): void {
  if (event.button === 1) return
  if (event.button !== 0) return
  event.stopPropagation()
  event.preventDefault()

  if (props.mode === 'connect') {
    emit('connect-node', node.id)
    return
  }
  emit('select-node', node.id)
  if (props.mode === 'select') startNodeDrag(event, node)
}

function onEdgeDown(event: PointerEvent, edge: MapEdge): void {
  if (event.button !== 0) return
  event.stopPropagation()
  if (props.mode !== 'select') return
  emit('select-edge', edge.id)
}

function onControlDown(
  event: PointerEvent,
  edge: MapEdge,
  index: number,
): void {
  if (event.button !== 0) return
  event.stopPropagation()
  event.preventDefault()
  startControlDrag(event, edge, index)
}

function onPointerMove(event: PointerEvent): void {
  const screen = clientToScreen(event)
  hoverWorld.value = screenToWorld(screen, props.viewport)

  const current = drag.value
  if (!current || current.pointerId !== event.pointerId) return

  if (current.kind === 'pan') {
    if (distance(screen, current.start) > 2) current.moved = true
    if (!current.moved) return
    emit('update:viewport', {
      x: current.viewport.x + (screen.x - current.start.x),
      y: current.viewport.y + (screen.y - current.start.y),
      k: current.viewport.k,
    })
    return
  }

  if (current.kind === 'node') {
    if (!current.started) {
      if (distance(screen, current.start) <= 2) return
      current.started = true
      emit('node-drag-start', current.nodeId)
    }
    const world = screenToWorld(screen, props.viewport)
    emit(
      'node-drag-move',
      current.nodeId,
      roundCoord(world.x - current.offset.x),
      roundCoord(world.y - current.offset.y),
    )
    return
  }

  if (!current.started) {
    if (distance(screen, current.start) <= 2) return
    current.started = true
    emit('control-drag-start', current.edgeId, current.index)
  }
  const world = screenToWorld(screen, props.viewport)
  emit(
    'control-drag-move',
    current.edgeId,
    current.index,
    roundCoord(world.x - current.offset.x),
    roundCoord(world.y - current.offset.y),
  )
}

function finishDrag(event: PointerEvent, cancelled: boolean): void {
  const current = drag.value
  if (!current || current.pointerId !== event.pointerId) return
  drag.value = null
  release(event.pointerId)

  if (current.kind === 'pan') {
    if (!cancelled && !current.moved && props.mode === 'select') {
      emit('clear-selection')
    }
    return
  }
  if (current.kind === 'node') {
    if (current.started) emit('node-drag-end')
    return
  }
  if (current.started) emit('control-drag-end')
}

function onPointerUp(event: PointerEvent): void {
  finishDrag(event, false)
}

function onPointerCancel(event: PointerEvent): void {
  finishDrag(event, true)
}

function onPointerLeave(): void {
  if (!drag.value) hoverWorld.value = null
}

function onWheel(event: WheelEvent): void {
  const screen = clientToScreen(event)
  const viewport = props.viewport
  const factor = Math.exp(-event.deltaY * 0.0015)
  const k = clamp(viewport.k * factor, MIN_ZOOM, MAX_ZOOM)
  if (k === viewport.k) return

  const world = screenToWorld(screen, viewport)
  emit('update:viewport', {
    x: screen.x - world.x * k,
    y: screen.y - world.y * k,
    k,
  })
}

function zoomBy(factor: number): void {
  const viewport = props.viewport
  const k = clamp(viewport.k * factor, MIN_ZOOM, MAX_ZOOM)
  if (k === viewport.k) return
  const center = { x: width.value / 2, y: height.value / 2 }
  const world = screenToWorld(center, viewport)
  emit('update:viewport', {
    x: center.x - world.x * k,
    y: center.y - world.y * k,
    k,
  })
}

function fitView(): void {
  const element = wrapRef.value
  if (element) {
    width.value = element.clientWidth
    height.value = element.clientHeight
  }
  const bounds = nodeBounds(props.doc.nodes)
  if (!bounds) {
    emit('update:viewport', {
      x: width.value / 2,
      y: height.value / 2,
      k: 1,
    })
    return
  }

  const spanX = bounds.maxX - bounds.minX
  const spanY = bounds.maxY - bounds.minY
  const padding = 90
  const k = clamp(
    Math.min(
      (width.value - padding * 2) / Math.max(spanX, 1),
      (height.value - padding * 2) / Math.max(spanY, 1),
    ),
    MIN_ZOOM,
    1.5,
  )
  const centerX = (bounds.minX + bounds.maxX) / 2
  const centerY = (bounds.minY + bounds.maxY) / 2
  emit('update:viewport', {
    x: width.value / 2 - centerX * k,
    y: height.value / 2 - centerY * k,
    k,
  })
}

function onResize(): void {
  const element = wrapRef.value
  if (!element) return
  width.value = element.clientWidth
  height.value = element.clientHeight
}

onMounted(() => {
  onResize()
  if (wrapRef.value) {
    resizeObserver = new ResizeObserver(onResize)
    resizeObserver.observe(wrapRef.value)
  }
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
})

defineExpose({ fitView, zoomBy })
</script>

<template>
  <div ref="wrapRef" class="map-canvas" :style="gridStyle">
    <svg
      ref="svgRef"
      class="canvas-svg"
      :class="cursorClass"
      width="100%"
      height="100%"
      aria-label="桌游地图画布"
      @pointerdown="onSvgPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerCancel"
      @pointerleave="onPointerLeave"
      @wheel.prevent="onWheel"
      @contextmenu.prevent
    >
      <rect
        class="canvas-background"
        x="0"
        y="0"
        width="100%"
        height="100%"
        @pointerdown.stop="onBackgroundDown"
      />

      <g class="edges">
        <g v-for="view in edgeViews" :key="view.edge.id">
          <path
            class="edge-hit"
            :d="view.d"
            @pointerdown="onEdgeDown($event, view.edge)"
          />
          <path
            class="edge-line"
            :class="{ selected: view.edge.id === selectedEdgeId }"
            :d="view.d"
          />
        </g>
      </g>

      <g class="nodes">
        <g
          v-for="view in nodeViews"
          :key="view.node.id"
          class="node"
          :class="{
            selected: view.node.id === selectedNodeId,
            'connect-source': view.node.id === connectStartId,
            hovered: view.node.id === hoveredNodeId,
          }"
          :transform="`translate(${view.x} ${view.y})`"
          @pointerdown="onNodeDown($event, view.node)"
          @pointerenter="hoveredNodeId = view.node.id"
          @pointerleave="hoveredNodeId = null"
        >
          <title>
            {{ view.node.label || '未命名' }}
            <template v-if="view.node.name"> · {{ view.node.name }}</template>
          </title>
          <circle
            v-if="
              view.node.id === selectedNodeId ||
              view.node.id === connectStartId
            "
            class="node-selection-ring"
            :r="NODE_RADIUS + 6"
          />
          <circle class="node-body" :r="NODE_RADIUS" />
          <text
            class="node-label"
            text-anchor="middle"
            dominant-baseline="central"
            :font-size="(view.node.label || '?').length > 4 ? 9 : 12"
          >
            {{ view.node.label || '?' }}
          </text>
          <text
            v-if="view.node.name"
            class="node-name"
            text-anchor="middle"
            :y="NODE_RADIUS + 14"
          >
            {{ view.node.name.length > 18 ? `${view.node.name.slice(0, 18)}…` : view.node.name }}
          </text>
        </g>
      </g>

      <g v-if="showHandles" class="handles">
        <template v-if="showHandles.edge.route.type === 'bezier'">
          <line
            v-if="showHandles.controls[0]"
            class="control-guide"
            :x1="showHandles.start.x"
            :y1="showHandles.start.y"
            :x2="showHandles.controls[0].x"
            :y2="showHandles.controls[0].y"
          />
          <line
            v-if="showHandles.controls[1]"
            class="control-guide"
            :x1="showHandles.end.x"
            :y1="showHandles.end.y"
            :x2="showHandles.controls[1].x"
            :y2="showHandles.controls[1].y"
          />
        </template>
        <g
          v-for="(point, index) in showHandles.controls"
          :key="`${showHandles.edge.id}-${index}`"
          class="control"
          @pointerdown="
            onControlDown($event, showHandles.edge, index)
          "
        >
          <circle
            class="control-hit"
            :cx="point.x"
            :cy="point.y"
            r="12"
          />
          <rect
            v-if="showHandles.edge.route.type === 'polyline'"
            class="control-dot"
            :x="point.x - 5"
            :y="point.y - 5"
            width="10"
            height="10"
            rx="2"
          />
          <circle
            v-else
            class="control-dot"
            :cx="point.x"
            :cy="point.y"
            r="5"
          />
        </g>
      </g>

      <g v-if="connectPreview" class="connect-preview">
        <line
          :x1="connectPreview.start.x"
          :y1="connectPreview.start.y"
          :x2="connectPreview.end.x"
          :y2="connectPreview.end.y"
        />
        <circle :cx="connectPreview.end.x" :cy="connectPreview.end.y" r="4" />
      </g>
    </svg>

    <div v-if="doc.nodes.length === 0" class="empty-hint">
      <div class="empty-mark" aria-hidden="true">◎</div>
      <strong>空白画布</strong>
      <p>按 <kbd>N</kbd> 或选择「新建节点」，然后在画布上单击。</p>
      <p class="empty-tip">滚轮缩放 · 拖动空白平移 · 中键随时平移</p>
    </div>
  </div>
</template>

<style scoped>
.map-canvas {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background-color: var(--canvas);
  touch-action: none;
}

.canvas-svg {
  display: block;
  width: 100%;
  height: 100%;
  user-select: none;
}

.canvas-svg.cursor-select {
  cursor: default;
}
.canvas-svg.cursor-add {
  cursor: crosshair;
}
.canvas-svg.cursor-connect {
  cursor: copy;
}
.canvas-svg.cursor-panning {
  cursor: grabbing;
}

.canvas-background {
  fill: transparent;
}

.edge-hit {
  fill: none;
  stroke: transparent;
  stroke-width: 16;
  pointer-events: stroke;
  cursor: pointer;
}

.edge-line {
  fill: none;
  stroke: #94a3b8;
  stroke-width: 2.5;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
  transition: stroke 120ms ease, stroke-width 120ms ease;
}

.edge-line.selected {
  stroke: var(--accent);
  stroke-width: 3.5;
}

.node {
  cursor: pointer;
}

.node .node-body {
  fill: #ffffff;
  stroke: #475569;
  stroke-width: 2;
  filter: drop-shadow(0 3px 5px rgba(15, 23, 42, 0.12));
  transition: fill 120ms ease, stroke 120ms ease;
}

.node.hovered .node-body {
  stroke: var(--accent);
}

.node.selected .node-body {
  fill: #eef2ff;
  stroke: var(--accent);
  stroke-width: 2.5;
}

.node.connect-source .node-body {
  fill: #fff7ed;
  stroke: var(--warning);
  stroke-width: 2.5;
}

.node-selection-ring {
  fill: none;
  stroke: var(--accent);
  stroke-width: 1.5;
  stroke-dasharray: 4 4;
  opacity: 0.85;
}

.node.connect-source .node-selection-ring {
  stroke: var(--warning);
}

.node-label {
  fill: #0f172a;
  font-weight: 700;
  pointer-events: none;
}

.node-name {
  fill: #334155;
  font-size: 10px;
  font-weight: 500;
  paint-order: stroke;
  stroke: rgba(255, 255, 255, 0.9);
  stroke-width: 3px;
  pointer-events: none;
}

.control-guide {
  stroke: #f59e0b;
  stroke-width: 1.5;
  stroke-dasharray: 4 4;
  pointer-events: none;
}

.control-hit {
  fill: transparent;
  pointer-events: all;
  cursor: grab;
}

.control-dot {
  fill: #f59e0b;
  stroke: #ffffff;
  stroke-width: 2;
  pointer-events: none;
  filter: drop-shadow(0 2px 3px rgba(15, 23, 42, 0.2));
}

.control {
  cursor: grab;
}

.connect-preview line {
  stroke: var(--warning);
  stroke-width: 2;
  stroke-dasharray: 6 5;
  pointer-events: none;
}

.connect-preview circle {
  fill: var(--warning);
  pointer-events: none;
}

.empty-hint {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.35rem;
  pointer-events: none;
  color: var(--muted);
  text-align: center;
  padding: 1rem;
}

.empty-mark {
  width: 54px;
  height: 54px;
  border-radius: 50%;
  border: 1.5px dashed #cbd5e1;
  display: grid;
  place-items: center;
  font-size: 24px;
  color: #94a3b8;
  margin-bottom: 0.35rem;
}

.empty-hint strong {
  color: var(--ink);
  font-size: 15px;
}

.empty-hint p {
  margin: 0;
  font-size: 13px;
}

.empty-tip {
  color: #94a3b8;
  font-size: 12px !important;
  margin-top: 0.2rem !important;
}

.empty-hint kbd {
  font: inherit;
  font-size: 11px;
  border: 1px solid var(--line);
  border-bottom-width: 2px;
  border-radius: 4px;
  padding: 0 4px;
  background: #fff;
}
</style>
