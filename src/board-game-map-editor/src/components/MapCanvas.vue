<script setup lang="ts">
// 画布只负责渲染与命中/拖拽上报，不改文档；状态由 App 持有。
// SVG 图层自下而上：底图 → 连线 → 独立线条 → 节点 → 测量标注 → 各类手柄/预览。
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue'
import type {
  BoardMap,
  EditorMode,
  MapEdge,
  MapLine,
  MapMeasurement,
  MapNode,
  MeasurementType,
  NodeTextKey,
  Point,
  RouteType,
  Selection,
  Viewport,
} from '../types/map'
import { isSelectionEmpty } from '../types/map'
import { boxSelect, resolveEmptyClick } from '../core/boxselect'
import {
  DEFAULT_ARROW_SIZE,
  DEFAULT_CORNER_RADIUS,
  DEFAULT_LINE_WIDTH,
  MAX_ZOOM,
  MIN_NODE_SIZE,
  MIN_ZOOM,
  clamp,
  distance,
  defaultRoute,
  bezierSegmentHandles,
  cubicControlsFromBezierHandle,
  interiorAngleDeg,
  measurementDefaultLabel,
  nodeHeight,
  nodeSides,
  nodeShape,
  nodeWidth,
  routeEndAngleDeg,
  routeEndDirection,
  routePathD,
  routeStartDirection,
  rotatePoint,
  screenToWorld,
  shapePathD,
  signedDistanceToLine,
  unitVector,
  worldToScreen,
} from '../core/geometry'
import { roundCoord } from '../core/document'
import { labelColorFor } from '../core/color'
import { buildTopology } from '../core/topology'
import {
  lineTextPlacements,
  nodeTextPlacements,
  textOffset,
} from '../core/text'
import { pinchViewport } from '../core/gesture'
import type { BackgroundImage } from '../types/ui'
import type { ExtractedCandidate } from '../types/candidate'
import { snapLabel, snapPoint, type SnapKind } from '../core/snap'
import { isSelfLoopEdge } from '../core/document'
import { alignFeaturePoints, type AlignmentGuide } from '../core/alignment'
import { nodeAlignmentPoints, routeCorners } from '../core/geometry-primitives'
import {
  adapterFor,
  edgeRenderEndpoints,
  geometryRefForNode,
  resolveEdgeRawEndpoints,
  resolveLineJunctionPoint,
  resolveLinePoints,
  selfLoopRoute,
} from '../core/geometry-adapters'
import { selectionBounds } from '../core/selection-transform'
import { mapContentBounds } from '../core/fit'
import {
  HANDLE_CURSORS,
  HANDLE_OFFSETS,
  RESIZE_HANDLES,
  groupResizeTransform,
  nodeResizeStart,
  resizeBackgroundFrame,
  resizeNodeFrame,
  type GroupBounds,
  type NodeResizeStart,
  type ResizeHandleKey,
} from '../core/resize'
import LineCapMark from './LineCapMark.vue'

const props = defineProps<{
  doc: BoardMap
  viewport: Viewport
  mode: EditorMode
  selection: Selection
  connectStartId: string | null
  /** 编辑模式开/关：关时空白点击不新建节点。 */
  createOnEmpty: boolean
  /** 底图（编辑器辅助层，世界坐标）。 */
  background: BackgroundImage | null
  /** 底图是否被选中（显示缩放/旋转手柄）。 */
  backgroundEditable: boolean
  /** 非破坏性候选层；不参与正式地图数据。 */
  candidates: ExtractedCandidate[]
  showCandidates: boolean
  selectedCandidateIds: string[]
  /** 候选选项卡：右键框选只选择候选，不选择正式对象。 */
  candidateMode: boolean
  /** 当前选中的路径角点；只对折线 / 正交线有效。 */
  selectedRoutePoint: {
    target: 'edge' | 'line'
    id: string
    index: number
  } | null
  /** 测量模式：已放置的待确认点（世界坐标），用于预览。 */
  measurePending: Point[]
  /** 测量类型：决定跟随线旁边实时显示距离还是角度。 */
  measureType: MeasurementType
  /** 线条/面模式：已确定的点序列（世界坐标）；结束后由上层清空。 */
  lineDraft: Point[]
  lineDraftHandles: (Point | null)[]
  lineDraftRouteType: RouteType
  /** 吸附总开关：顶栏按钮与 Ctrl 临时抑制合成后的结果。 */
  snapOn: boolean
  /** Ctrl 时保留辅助线但关闭对齐吸附。 */
  ctrlHeld: boolean
  alignmentOn: boolean
  branchDrawing: boolean
}>()

const emit = defineEmits<{
  'update:viewport': [viewport: Viewport]
  'select-node': [id: string]
  'toggle-node': [id: string]
  'select-mixed': [nodes: string[], lines: string[], edges: string[], measurements: string[], additive: boolean]
  'select-edge': [id: string]
  'select-edge-path': [id: string]
  'select-line': [id: string]
  'select-measurement': [id: string]
  'clear-selection': []
  'cancel-drag': []
  'select-candidate': [id: string, additive: boolean]
  'select-candidates': [ids: string[], additive: boolean]
  'select-control': [target: 'edge' | 'line', id: string, index: number]
  'insert-path-point': [
    target: 'edge' | 'line',
    id: string,
    x: number,
    y: number,
  ]
  'branch-at-path': [
    target: 'edge' | 'line',
    id: string,
    x: number,
    y: number,
  ]
  'start-branch': [
    target: 'edge' | 'line',
    id: string,
    index: number,
    x: number,
    y: number,
  ]
  'cancel-connect': []
  'add-node': [x: number, y: number]
  'add-line': [x: number, y: number, handleX?: number, handleY?: number]
  'finish-line': []
  'close-line': []
  'connect-node': [id: string]
  'connect-from-line': [id: string]
  'connect-point': [x: number, y: number]
  'start-branch-at-junction': [edgeId: string, junctionId: string]
  'junction-drag-start': [
    domain: 'edge' | 'line',
    ownerId: string,
    junctionId: string,
  ]
  'junction-drag-move': [
    domain: 'edge' | 'line',
    ownerId: string,
    junctionId: string,
    x: number,
    y: number,
  ]
  'junction-drag-end': []
  'start-branch-at-line-point': [lineId: string, junctionId: string]
  'enter-edit': []
  'measure-point': [x: number, y: number]
  'select-background': []
  'background-resize-start': []
  'background-resize-move': [x: number, y: number, width: number, height: number]
  'background-resize-end': []
  'background-move': [x: number, y: number]
  'background-move-end': []
  'background-rotate-start': []
  'background-rotate-move': [rotation: number]
  'background-rotate-end': []
  'node-rotate-start': [id: string]
  'node-rotate-move': [id: string, rotation: number]
  'node-rotate-end': []
  'line-rotate-start': [id: string]
  'line-rotate-move': [id: string, delta: number]
  'line-rotate-end': []
  'edge-rotate-start': [id: string]
  'edge-rotate-move': [id: string, delta: number]
  'edge-rotate-end': []
  'text-drag-start': [target: 'node' | 'line', id: string, key: NodeTextKey | 'line' | number]
  'text-drag-move': [target: 'node' | 'line', id: string, key: NodeTextKey | 'line' | number, offsetX: number, offsetY: number]
  'text-drag-end': []
  'measurement-label-start': [measurementId: string]
  'measurement-label-move': [measurementId: string, offsetX: number, offsetY: number]
  'measurement-label-end': []
  'measurement-point-start': [measurementId: string]
  'measurement-point-move': [measurementId: string, index: number, mode: 'free' | 'vertex', x: number, y: number]
  'measurement-point-end': []
  'measurement-rotate-start': [measurementId: string]
  'measurement-rotate-move': [measurementId: string, delta: number]
  'measurement-rotate-end': []
  'line-drag-start': [lineId: string]
  'line-endpoint-move': [lineId: string, end: 'from' | 'to', x: number, y: number]
  'line-width-move': [lineId: string, width: number]
  'line-drag-end': []
  'line-move-start': [lineId: string]
  'line-move': [lineId: string, fromX: number, fromY: number]
  'line-move-end': []
  'node-drag-start': [id: string]
  'node-drag-move': [id: string, x: number, y: number]
  'node-drag-end': []
  'resize-node-start': [id: string]
  'resize-node-move': [id: string, x: number, y: number, width: number, height: number]
  'resize-node-end': []
  'resize-group-start': []
  'resize-group-move': [scale: number, anchorX: number, anchorY: number]
  'resize-group-end': []
  'group-rotate-start': []
  'group-rotate-move': [delta: number]
  'group-rotate-end': []
  'control-drag-start': [edgeId: string, index: number]
  'control-drag-move': [edgeId: string, index: number, x: number, y: number]
  'control-drag-end': []
  'line-control-drag-start': [lineId: string, index: number]
  'line-control-drag-move': [lineId: string, index: number, x: number, y: number]
  'line-control-drag-end': []
  'bezier-anchor-drag-start': [target: 'edge' | 'line', id: string, index: number]
  'bezier-anchor-drag-move': [target: 'edge' | 'line', id: string, index: number, x: number, y: number]
  'bezier-anchor-drag-end': []
  'area-point-start': [nodeId: string]
  'area-point-move': [nodeId: string, index: number, x: number, y: number]
  'area-point-end': []
}>()

interface EdgeView {
  edge: MapEdge
  start: Point
  end: Point
  controls: Point[]
  d: string
  /** 起点装饰锚点（沿路线外侧留出 gap 后的屏幕坐标）。 */
  startCapPoint: Point
  /** 终点装饰锚点（节点外侧）。 */
  endCapPoint: Point
  /** 起点装饰朝向（指向起点节点，度）。 */
  startAngle: number
  /** 终点装饰朝向（指向终点节点，度）。 */
  endAngle: number
  /** 屏幕上的描边粗细。 */
  width: number
  /** 端点装饰尺寸（屏幕像素）。 */
  capSize: number
  color: string
  /** 不透明度；未设置时由 CSS 处理。 */
  opacity: number
  /** 屏幕上的虚线间距；null = 实线。 */
  dashArray: string | null
}

/** 装饰与节点边界之间留出的空隙（地图坐标）。 */
const CAP_GAP = 2

/** 测量取点的吸附半径（屏幕像素，按缩放换算到地图坐标）。 */
const SNAP_RADIUS_PX = 12

/** 吸附预览：只在视觉上真的变化时才写响应式状态，避免鼠标移动导致整块重渲染。 */
interface SnapPreviewState {
  kind: SnapKind
  label: string
  /** 屏幕坐标（标记位置）。 */
  x: number
  y: number
  /** 地图坐标（预览线终点也要落在吸附点上，做到所见即所得）。 */
  world: Point
}

const snapPreview = shallowRef<SnapPreviewState | null>(null)
const alignmentGuides = shallowRef<AlignmentGuide[]>([])
/** 测量模式下的指针位置（已吸附）：用于「跟随鼠标的测量线」。 */
const measureCursor = shallowRef<Point | null>(null)

function snapRadiusWorld(): number {
  return SNAP_RADIUS_PX / Math.max(props.viewport.k, 0.01)
}

/** 吸附总开关（顶栏按钮 + Ctrl 临时抑制）由上层统一给出。 */
/** 线条分支自身所在的 Junction，拖动它的起点时不能吸附回自己。 */
function junctionIdForLine(lineId: string): string | null {
  const line = props.doc.lines.find((item) => item.id === lineId)
  if (!line) return null
  if (line.from.kind === 'line-junction') {
    return `line:${line.from.lineId}:${line.from.junctionId}`
  }
  return null
}

function resolveSnap(
  world: Point,
  insideCenter = true,
  excludePathIds?: ReadonlySet<string>,
  excludeJunctionIds?: ReadonlySet<string>,
) {
  if (!props.snapOn) return null
  return snapPoint(props.doc, world, {
    radius: snapRadiusWorld(),
    insideCenter,
    excludePathIds,
    excludeJunctionIds,
  })
}

/** 取点时的吸附解析：命中则返回吸附点，否则原样返回。 */
function snapPointFor(world: Point): Point {
  const candidate = resolveSnap(world)
  return candidate ? candidate.point : world
}

/** 把吸附结果写进预览状态（位置/目标没变就不写，避免无意义重渲染）。 */
function publishSnap(candidate: ReturnType<typeof resolveSnap>): void {
  const previous = snapPreview.value
  if (!candidate) {
    if (previous) snapPreview.value = null
    return
  }
  const screen = worldToScreen(candidate.point, props.viewport)
  if (
    previous &&
    previous.kind === candidate.kind &&
    Math.abs(previous.x - screen.x) < 0.5 &&
    Math.abs(previous.y - screen.y) < 0.5
  ) {
    return
  }
  snapPreview.value = {
    kind: candidate.kind,
    label: snapLabel(candidate),
    x: screen.x,
    y: screen.y,
    world: candidate.point,
  }
}

/** 测量模式：更新吸附标记，并把指针位置推给「跟随测量线」。 */
function updateMeasureSnap(world: Point): void {
  const candidate = resolveSnap(world)
  publishSnap(candidate)
  // 只有已经放下首点时，才需要把指针位置推给「跟随测量线」。
  if (props.measurePending.length > 0) {
    measureCursor.value = candidate ? candidate.point : world
  }
}

// 退出「测量 / 线条」模式、缩放平移、或关掉吸附后，旧标记就不再成立。
watch(
  () => props.mode,
  (next) => {
    if (next !== 'measure') measureCursor.value = null
    if (next !== 'measure' && next !== 'line') snapPreview.value = null
    insertPointPreview.value = null
  },
)
watch(
  () => props.snapOn,
  (on) => {
    if (!on) snapPreview.value = null
  },
)
watch(
  () => props.viewport,
  () => {
    if (snapPreview.value) snapPreview.value = null
    if (measureCursor.value) measureCursor.value = null
    insertPointPreview.value = null
  },
)

/** 沿装饰朝向反方向退 gap，得到节点外侧的装饰锚点。 */
function capAnchor(point: Point, angleDeg: number, k: number): Point {
  const rad = (angleDeg * Math.PI) / 180
  return {
    x: point.x - Math.cos(rad) * CAP_GAP * k,
    y: point.y - Math.sin(rad) * CAP_GAP * k,
  }
}

function dashArrayFor(
  dash: 'solid' | 'dashed' | 'dotted' | undefined,
  width: number,
  k: number,
): string | null {
  if (dash === 'dashed') return `${8 * width * k} ${5 * width * k}`
  if (dash === 'dotted') return `${Math.max(1, width * k)} ${3 * width * k}`
  return null
}

const edgeViews = computed<EdgeView[]>(() => {
  const views: EdgeView[] = []
  for (const edge of props.doc.edges) {
    const frame = edgeRenderEndpoints(props.doc, edge)
    const raw = resolveEdgeRawEndpoints(props.doc, edge)
    if (!frame || !raw) continue
    const controls = edge.route.points
    let startWorld: Point
    let endWorld: Point
    let startAngle: number
    let endAngle: number
    let routeControls = controls
    let d: string

    if (frame.selfLoop && frame.fromNode) {
      // 自环：绕节点右侧画一个默认环；合成几何与适配层共用同一份。
      const loop = selfLoopRoute(frame.fromNode)
      const startDirection = unitVector({ x: 1, y: -0.6 })
      startWorld = loop.start
      endWorld = loop.end
      routeControls = loop.controls
      startAngle =
        (Math.atan2(-startDirection.y, -startDirection.x) * 180) / Math.PI
      endAngle = routeEndAngleDeg(loop.start, routeControls, loop.end, 'bezier')
      d = routePathD(
        worldToScreen(startWorld, props.viewport),
        routeControls.map((point) => worldToScreen(point, props.viewport)),
        worldToScreen(endWorld, props.viewport),
        'bezier',
      )
    } else {
      const startDirection = routeStartDirection(
        raw.from,
        controls,
        raw.to,
        edge.route.type,
      )
      const endDirection = routeEndDirection(
        raw.from,
        controls,
        raw.to,
        edge.route.type,
      )
      startWorld = frame.start
      endWorld = frame.end
      startAngle =
        (Math.atan2(-startDirection.y, -startDirection.x) * 180) / Math.PI
      endAngle = (Math.atan2(endDirection.y, endDirection.x) * 180) / Math.PI
      const startScreen = worldToScreen(startWorld, props.viewport)
      const endScreen = worldToScreen(endWorld, props.viewport)
      const controlsScreen = controls.map((point) =>
        worldToScreen(point, props.viewport),
      )
      d = routePathD(
        startScreen,
        controlsScreen,
        endScreen,
        edge.route.type,
        edge.route.cornerRadius ?? DEFAULT_CORNER_RADIUS,
      )
    }

    const width = edge.width ?? DEFAULT_LINE_WIDTH
    const startScreen = worldToScreen(startWorld, props.viewport)
    const endScreen = worldToScreen(endWorld, props.viewport)
    views.push({
      edge,
      start: startScreen,
      end: endScreen,
      controls: routeControls.map((point) =>
        worldToScreen(point, props.viewport),
      ),
      d,
      startCapPoint: capAnchor(startScreen, startAngle, props.viewport.k),
      endCapPoint: capAnchor(endScreen, endAngle, props.viewport.k),
      startAngle,
      endAngle,
      width,
      capSize: (edge.arrowSize ?? DEFAULT_ARROW_SIZE) * props.viewport.k,
      color: edge.color ?? '#64748b',
      opacity: edge.opacity ?? 1,
      dashArray: dashArrayFor(edge.dash, width, props.viewport.k),
    })
  }
  return views
})

interface PanDrag {
  kind: 'pan'
  pointerId: number
  button: number
  /** 这次按下是否算「放置点」（含 macOS 上被当成右键的 Ctrl+左键）。 */
  place: boolean
  start: Point
  /** pointerdown 时的世界坐标；左键原地松开时用来新建节点。 */
  world: Point
  clickAction?: { kind: 'line-branch'; lineId: string; junctionId: string }
  viewport: Viewport
  moved: boolean
}

interface NodeDrag {
  kind: 'node'
  pointerId: number
  nodeId: string
  startNode: MapNode
  start: Point
  offset: Point
  started: boolean
}

/** 拉伸手柄：nw/n/ne/e/se/s/sw/w，对应包围盒四角与四边中点。 */
interface ResizeDrag {
  kind: 'resize'
  pointerId: number
  nodeId: string
  handle: ResizeHandleKey
  start: Point
  /** 拖拽开始时手柄所在的世界坐标（对侧锚点也用它算比例）。 */
  startWorld: Point
  /** 拖拽开始时的几何快照；缩放中节点会被更新，绝不能改用当前节点。 */
  startNode: NodeResizeStart
  startWidth: number
  startHeight: number
  started: boolean
}

/** 右键框选：拖出矩形，松开时选中框内节点。 */
interface MarqueeDrag {
  kind: 'marquee'
  pointerId: number
  startScreen: Point
  currentScreen: Point
  /** Ctrl / Shift 按住时把框内节点追加到当前选择，否则替换。 */
  additive: boolean
  started: boolean
}

/** 拖动路线连接点：连线域与线条域各自更新自己的锚点。 */
interface JunctionDrag {
  kind: 'junction'
  pointerId: number
  domain: 'edge' | 'line'
  ownerId: string
  junctionId: string
  start: Point
  started: boolean
}

interface ControlDrag {
  kind: 'control'
  pointerId: number
  /** 控制点属于连线（edge）还是独立线条（line）。 */
  target: 'edge' | 'line'
  id: string
  index: number
  start: Point
  offset: Point
  started: boolean
}

interface BezierAnchorDrag {
  kind: 'bezier-anchor'
  pointerId: number
  target: 'edge' | 'line'
  id: string
  index: number
  start: Point
  offset: Point
  started: boolean
}

interface AreaPointDrag {
  kind: 'area-point'
  pointerId: number
  nodeId: string
  index: number
  start: Point
  offset: Point
  started: boolean
}

/** 拖动裸线条的端点（长度拉伸）。 */
interface LineEndpointDrag {
  kind: 'line-endpoint'
  pointerId: number
  lineId: string
  end: 'from' | 'to'
  start: Point
  offset: Point
  started: boolean
}

/** 拖动裸线条的中点手柄（粗细拉伸）。 */
interface LineWidthDrag {
  kind: 'line-width'
  pointerId: number
  lineId: string
  start: Point
  from: Point
  to: Point
  /** 初始时指针在直线的哪一侧（+1/-1），用于防止越过直线后反向变粗。 */
  side: number
  /** 手柄超出线宽的额外偏移（世界坐标），抵消拖拽起始的跳变。 */
  excess: number
  started: boolean
}

/** 拖动线条本体（平移整条线 / 与选中对象一起移动）。 */
interface LineMoveDrag {
  kind: 'line-move'
  pointerId: number
  lineId: string
  start: Point
  offset: Point
  started: boolean
}

/** 拖动文字（节点的某类文字 / 线条的某段文字）。 */
interface TextDrag {
  kind: 'text'
  pointerId: number
  target: 'node' | 'line'
  id: string
  textKey: NodeTextKey | 'line' | number
  start: Point
  startWorld: Point
  /** 拖拽开始时的偏移（地图坐标）。 */
  startOffset: Point
  started: boolean
}

/** 拖动测量标注的数值标签。 */
interface MeasurementLabelDrag {
  kind: 'measurement-label'
  pointerId: number
  measurementId: string
  start: Point
  /** 标签默认位置（世界坐标），拖拽时算偏移用。 */
  defaultPos: Point
  started: boolean
}

/** 拖动测量标注的端点：长度自由、角度端点自由、顶点整体平移。 */
interface MeasurementPointDrag {
  kind: 'measurement-point'
  pointerId: number
  measurementId: string
  index: number
  mode: 'free' | 'vertex'
  start: Point
  offset: Point
  started: boolean
}

/** 旋转整个角度测量：绕顶点转动两条射线。 */
interface MeasurementRotateDrag {
  kind: 'measurement-rotate'
  pointerId: number
  measurementId: string
  center: Point
  start: Point
  startAngle: number
  started: boolean
}

/** 旋转：绕对象的几何中心拖动旋转。 */
interface RotateDrag {
  kind: 'rotate'
  pointerId: number
  target: 'node' | 'line' | 'edge' | 'group' | 'background'
  id?: string
  /** 旋转中心（世界坐标）。 */
  center: Point
  start: Point
  startAngle: number
  baseRotation: number
  started: boolean
}

/** 底图缩放：8 手柄，指针逆旋转到底图本地系计算。 */
interface BackgroundResizeDrag {
  kind: 'bg-resize'
  pointerId: number
  handle: ResizeHandleKey
  start: Point
  startWorld: Point
  center: Point
  rotation: number
  startWidth: number
  startHeight: number
  started: boolean
}

/** 底图拖动本体：只改左上角，尺寸/旋转不变。 */
interface BackgroundMoveDrag {
  kind: 'bg-move'
  pointerId: number
  start: Point
  startWorld: Point
  /** 拖拽开始时的左上角（地图坐标）。 */
  origin: Point
  started: boolean
}

/** 多节点组缩放：所有手柄强制等比。 */
interface GroupResizeDrag {
  kind: 'group-resize'
  pointerId: number
  handle: ResizeHandleKey
  start: Point
  startWorld: Point
  bounds: GroupBounds
  minScale: number
  started: boolean
}

type DragState =
  | PanDrag
  | NodeDrag
  | ControlDrag
  | BezierAnchorDrag
  | JunctionDrag
  | JunctionDrag
  | AreaPointDrag
  | ResizeDrag
  | MarqueeDrag
  | LineEndpointDrag
  | LineWidthDrag
  | LineMoveDrag
  | MeasurementLabelDrag
  | TextDrag
  | MeasurementPointDrag
  | MeasurementRotateDrag
  | RotateDrag
  | BackgroundResizeDrag
  | BackgroundMoveDrag
  | GroupResizeDrag

const wrapRef = ref<HTMLDivElement | null>(null)
const svgRef = ref<SVGSVGElement | null>(null)
const width = ref(800)
const height = ref(600)
const hoverWorld = ref<Point | null>(null)
const hoveredNodeId = ref<string | null>(null)
const drag = ref<DragState | null>(null)
const insertPointPreview = ref<{
  target: 'edge' | 'line'
  id: string
  screen: Point
  world: Point
  /** 贝塞尔曲线不能在控制点上插角点，只保留分支操作。 */
  insertable: boolean
} | null>(null)

/** 当前按下的触摸指针（只登记 touch，鼠标/笔不参与双指手势）。 */
const touchPointers = new Map<number, Point>()
interface PinchGesture {
  startViewport: Viewport
  startMid: Point
  startDistance: number
  /** 手势结束后，剩余手指抬起前不再开始新的拖拽。 */
  active: boolean
}
const pinch = ref<PinchGesture | null>(null)

let resizeObserver: ResizeObserver | null = null

const nodeMap = computed(() => {
  const map = new Map<string, MapNode>()
  for (const node of props.doc.nodes) map.set(node.id, node)
  return map
})

/** 节点设置了颜色/透明度/边框时才给内联样式，否则交给 CSS（保留选中高亮的填充变化）。 */
function nodeStyle(
  node: MapNode,
  scale: number,
): Record<string, string> | null {
  const style: Record<string, string> = {}
  if (node.color) style.fill = node.color
  if (node.opacity !== undefined) style.opacity = String(node.opacity)
  if (node.showStroke === false) {
    style.stroke = 'none'
    style.strokeWidth = '0'
  } else {
    if (node.stroke) style.stroke = node.stroke
    style.strokeWidth = `${Math.max(0, node.strokeWidth ?? 2) * scale}px`
  }
  return Object.keys(style).length > 0 ? style : null
}

const nodeViews = computed(() =>
  props.doc.nodes.map((node) => {
    const screen = worldToScreen(node, props.viewport)
    const shape = nodeShape(node)
    const width = nodeWidth(node)
    const height = nodeHeight(node)
    const sides = nodeSides(node)
    const geometryRef = geometryRefForNode(node)
    const adapter = adapterFor(geometryRef)
    const renderMode = adapter.renderMode?.(geometryRef) ?? 'shape'
    const isPolygon = renderMode === 'polygon'
    const resizeMode = adapter.resizeMode(geometryRef)
    const outline = adapter.outlinePoints?.(geometryRef) ?? []
    const vertices = adapter.vertexHandles?.(geometryRef) ?? []
    // polygon 的几何是 points（世界坐标），与 width/height/shape/rotation 无关。
    const areaPoints = isPolygon
      ? outline
          .map((point) => {
            const pointScreen = worldToScreen(point, props.viewport)
            return `${pointScreen.x},${pointScreen.y}`
          })
          .join(' ')
      : ''
    return {
      node,
      x: screen.x,
      y: screen.y,
      shape,
      isPolygon,
      resizeMode,
      areaPoints,
      w: width * props.viewport.k,
      h: height * props.viewport.k,
      sides,
      rotation: node.rotation ?? 0,
      pathD: shapePathD(shape, width, height, props.viewport.k, sides),
      bodyStyle: nodeStyle(node, props.viewport.k),
      areaPointViews: vertices.map((point, index) => ({
        index,
        point: worldToScreen(point, props.viewport),
      })),
    }
  }),
)

const selectedNodeIds = computed<string[]>(() => props.selection.nodes)
const selectedEdgeIds = computed<string[]>(() => props.selection.edges)
const selectedLineIds = computed<string[]>(() => props.selection.lines)
const selectedMeasurementIds = computed<string[]>(
  () => props.selection.measurements,
)
/** 单选几何对象时显示单体手柄；多选只显示组变换手柄，避免两套手柄重叠。 */
const geometrySelectionCount = computed(
  () =>
    selectedNodeIds.value.length +
    selectedEdgeIds.value.length +
    selectedLineIds.value.length +
    selectedMeasurementIds.value.length,
)
const singleGeometrySelection = computed(
  () => geometrySelectionCount.value === 1,
)
/**
 * 渲染热路径上的成员判断必须 O(1)：
 * 模板里每个节点/边/线条都要问一次「我被选中了吗」，用数组 includes 会退化成 O(n×m)。
 */
const selectedNodeSet = computed(() => new Set(selectedNodeIds.value))
const selectedEdgeSet = computed(() => new Set(selectedEdgeIds.value))
const selectedLineSet = computed(() => new Set(selectedLineIds.value))
const selectedMeasurementSet = computed(
  () => new Set(selectedMeasurementIds.value),
)
const selectedEdgeId = computed(() =>
  props.selection.edges.length === 1 ? props.selection.edges[0] : null,
)

/** 编辑态 = 选择 / 线条 / 面模式；它们共享同一套选中框、缩放与旋转手柄。 */
const editActive = computed(
  () =>
    props.mode === 'select' ||
    props.mode === 'line' ||
    props.mode === 'area',
)

const lineDraftMode = computed(
  () => props.mode === 'line' || props.mode === 'area' || props.branchDrawing,
)
const bezierHandlePending = computed(
  () =>
    props.mode === 'line' &&
    !props.branchDrawing &&
    props.lineDraftRouteType === 'bezier' &&
    props.lineDraft.length >= 2 &&
    props.lineDraftHandles.at(-1) === null,
)

/** 是否正在多点草稿中（线条或面）。 */
const draftActive = computed(
  () =>
    lineDraftMode.value &&
    props.lineDraft.length > 0,
)

const selectedEdgeView = computed(() =>
  edgeViews.value.find((view) => view.edge.id === selectedEdgeId.value),
)

function bezierHandleGuides(start: Point, controls: Point[], end: Point) {
  if (controls.length < 2 || (controls.length - 2) % 3 !== 0) return []
  const anchors = [start]
  for (let index = 2; index < controls.length; index += 3) {
    anchors.push(controls[index])
  }
  anchors.push(end)
  return anchors.slice(0, -1).map((from, index) => ({
    from: { x: (from.x + anchors[index + 1].x) / 2, y: (from.y + anchors[index + 1].y) / 2 },
    to: bezierSegmentHandles(start, controls, end)[index],
  }))
}

function bezierInteriorAnchors(routePoints: Point[]) {
  return routePoints.flatMap((point, index) =>
    index >= 2 && index % 3 === 2
      ? [{ index, point: worldToScreen(point, props.viewport) }]
      : [],
  )
}

const showHandles = computed(() =>
  editActive.value &&
  props.mode === 'select' &&
  singleGeometrySelection.value &&
  selectedEdgeView.value &&
  !isSelfLoopEdge(selectedEdgeView.value.edge)
      ? {
        ...selectedEdgeView.value,
        anchors:
          selectedEdgeView.value.edge.route.type === 'bezier'
            ? bezierInteriorAnchors(selectedEdgeView.value.edge.route.points)
            : [],
        controlGuides:
          selectedEdgeView.value.edge.route.type === 'bezier'
            ? bezierHandleGuides(
                selectedEdgeView.value.start,
                selectedEdgeView.value.edge.route.points.map((point) =>
                  worldToScreen(point, props.viewport),
                ),
                selectedEdgeView.value.end,
              )
            : [],
        controls:
          selectedEdgeView.value.edge.route.type === 'bezier'
            ? bezierSegmentHandles(
                selectedEdgeView.value.start,
                selectedEdgeView.value.edge.route.points.map((point) =>
                  worldToScreen(point, props.viewport),
                ),
                selectedEdgeView.value.end,
              )
            : selectedEdgeView.value.controls,
      }
    : undefined,
)

/** 选中节点在画布上的包围盒与 8 个拉伸手柄位置（屏幕坐标）。仅单选时显示。 */
const selectedResize = computed(() => {
  if (
    !editActive.value ||
    props.mode !== 'select' ||
    !singleGeometrySelection.value ||
    selectedNodeIds.value.length !== 1
  ) {
    return null
  }
  const id = selectedNodeIds.value[0]
  const node = nodeMap.value.get(id)
  if (!node) return null
  const ref = geometryRefForNode(node)
  // 由适配器声明缩放方式：普通几何用外接框，面节点用顶点。
  if (adapterFor(ref).resizeMode(ref) !== 'box') return null
  const screen = worldToScreen(node, props.viewport)
  const w = nodeWidth(node) * props.viewport.k
  const h = nodeHeight(node) * props.viewport.k
  const rotation = node.rotation ?? 0
  // 手柄偏移随节点旋转，保证与旋转后的形状对齐。
  const rad = (rotation * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const handles = RESIZE_HANDLES.map((key) => {
    const offset = HANDLE_OFFSETS[key]
    const ox = offset.x * w
    const oy = offset.y * h
    return { key, x: ox * cos - oy * sin, y: ox * sin + oy * cos }
  })
  return { node, x: screen.x, y: screen.y, w, h, rotation, handles }
})

/** 多对象组变换：轴对齐包围盒 + 8 个缩放手柄 + 1 个旋转手柄。 */
const selectedGroupResize = computed<{
  bounds: GroupBounds
  box: { x: number; y: number; width: number; height: number }
  minScale: number
  handles: { key: ResizeHandleKey; x: number; y: number }[]
  centerWorld: Point
  rotateHandle: Point
} | null>(() => {
  const totalSelected =
    selectedNodeIds.value.length +
    selectedEdgeIds.value.length +
    selectedLineIds.value.length
  if (
    !editActive.value ||
    props.mode !== 'select' ||
    totalSelected < 2
  ) {
    return null
  }
  const bounds = selectionBounds(props.doc, props.selection)
  if (!bounds) return null
  const nodes = props.doc.nodes.filter((node) =>
    selectedNodeSet.value.has(node.id),
  )
  const minScale =
    nodes.length > 0
      ? Math.max(
          ...nodes.map((node) =>
            Math.max(
              MIN_NODE_SIZE / Math.max(nodeWidth(node), 1),
              MIN_NODE_SIZE / Math.max(nodeHeight(node), 1),
            ),
          ),
        )
      : 0.05
  const centerX = (bounds.minX + bounds.maxX) / 2
  const centerY = (bounds.minY + bounds.maxY) / 2
  const positions: Record<ResizeHandleKey, Point> = {
    nw: { x: bounds.minX, y: bounds.minY },
    n: { x: centerX, y: bounds.minY },
    ne: { x: bounds.maxX, y: bounds.minY },
    e: { x: bounds.maxX, y: centerY },
    se: { x: bounds.maxX, y: bounds.maxY },
    s: { x: centerX, y: bounds.maxY },
    sw: { x: bounds.minX, y: bounds.maxY },
    w: { x: bounds.minX, y: centerY },
  }
  const handles = (Object.keys(positions) as ResizeHandleKey[]).map((key) => {
    const screen = worldToScreen(positions[key], props.viewport)
    return { key, x: screen.x, y: screen.y }
  })
  const topLeft = worldToScreen(
    { x: bounds.minX, y: bounds.minY },
    props.viewport,
  )
  const bottomRight = worldToScreen(
    { x: bounds.maxX, y: bounds.maxY },
    props.viewport,
  )
  const topCenter = worldToScreen(
    { x: centerX, y: bounds.minY },
    props.viewport,
  )
  return {
    bounds,
    box: {
      x: topLeft.x,
      y: topLeft.y,
      width: bottomRight.x - topLeft.x,
      height: bottomRight.y - topLeft.y,
    },
    minScale,
    handles,
    centerWorld: { x: centerX, y: centerY },
    rotateHandle: { x: topCenter.x, y: topCenter.y - 28 },
  }
})

const connectSource = computed(() => {
  if (!props.connectStartId) return null
  const node = nodeMap.value.get(props.connectStartId)
  if (!node) return null
  return {
    node,
    screen: worldToScreen(node, props.viewport),
  }
})

/** 从节点中心沿 toward 方向求真实边界点（面节点走多边形边界）。 */
function nodeBoundaryToward(node: MapNode, toward: Point): Point {
  const ref = geometryRefForNode(node)
  const adapter = adapterFor(ref)
  return (
    adapter.boundaryPoint?.(ref, {
      x: toward.x - node.x,
      y: toward.y - node.y,
    }) ?? { x: node.x, y: node.y }
  )
}

const connectPreview = computed(() => {
  if (props.mode !== 'connect' || !connectSource.value || !hoverWorld.value) {
    return null
  }
  const source = connectSource.value.node
  const hoverNode = hoveredNodeId.value
    ? nodeMap.value.get(hoveredNodeId.value) ?? null
    : null
  const target = hoverNode && hoverNode.id !== source.id ? hoverNode : null
  const targetWorld = target ?? hoverWorld.value
  return {
    start: worldToScreen(nodeBoundaryToward(source, targetWorld), props.viewport),
    end: worldToScreen(
      target ? nodeBoundaryToward(target, source) : hoverWorld.value,
      props.viewport,
    ),
    target: Boolean(target),
  }
})

/**
 * 线条 / 面模式：多段绘制。已确定的点连成实线，最后一点到指针画虚线预览。
 * 面模式额外显示闭合预览。
 */
const lineDraftPreview = computed(() => {
  const draftMode = lineDraftMode.value
  if (!draftMode || props.lineDraft.length === 0) return null
  const points = props.lineDraft.map((point) =>
    worldToScreen(point, props.viewport),
  )
  const anchors = [...props.lineDraft]
  const routeType = props.lineDraftRouteType
  let d: string | null = null
  const handles = [...props.lineDraftHandles]
  if (routeType === 'bezier' && bezierHandlePending.value && hoverWorld.value) {
    handles[handles.length - 1] = hoverWorld.value
  }
  if (hoverWorld.value && (!bezierHandlePending.value || routeType !== 'bezier')) {
    anchors.push(hoverWorld.value)
  }
  const routePoints = [...anchors]
  if (routeType === 'orthogonal' && routePoints.length === 2) {
    routePoints.splice(1, 0, ...defaultRoute('orthogonal', routePoints[0], routePoints[1]).points)
  }
  const pathJoined = routePoints
    .map((point) => worldToScreen(point, props.viewport))
    .map((point) => `${point.x},${point.y}`)
    .join(' ')
  if (routeType === 'bezier' && anchors.length >= 2) {
    const controls: Point[] = []
    for (let index = 0; index < anchors.length - 1; index += 1) {
      const start = anchors[index]
      const end = anchors[index + 1]
      const chord = { x: (end.x - start.x) / 3, y: (end.y - start.y) / 3 }
      controls.push(
        ...(handles[index]
          ? cubicControlsFromBezierHandle(start, end, handles[index]!)
          : [
              { x: start.x + chord.x, y: start.y + chord.y },
              { x: end.x - chord.x, y: end.y - chord.y },
            ]),
      )
      if (index < anchors.length - 2) controls.push({ ...end })
    }
    d = routePathD(
      worldToScreen(anchors[0], props.viewport),
      controls.map((point) => worldToScreen(point, props.viewport)),
      worldToScreen(anchors[anchors.length - 1], props.viewport),
      'bezier',
    )
  }
  return {
    points,
    joined: points.map((point) => `${point.x},${point.y}`).join(' '),
    pathJoined,
    routeType,
    d,
    cursor: hoverWorld.value
      && !bezierHandlePending.value
      ? worldToScreen(hoverWorld.value, props.viewport)
      : null,
    handle: bezierHandlePending.value && hoverWorld.value
      ? {
          from: {
            x: (points[points.length - 2].x + points[points.length - 1].x) / 2,
            y: (points[points.length - 2].y + points[points.length - 1].y) / 2,
          },
          to: worldToScreen(hoverWorld.value, props.viewport),
        }
      : null,
    last: points[points.length - 1],
    area: props.mode === 'area',
    closeTo: points[0],
  }
})

/** 右键框选的屏幕矩形（拖拽中显示）。 */
const marqueeRect = computed(() => {
  const current = drag.value
  if (!current || current.kind !== 'marquee') return null
  const x = Math.min(current.startScreen.x, current.currentScreen.x)
  const y = Math.min(current.startScreen.y, current.currentScreen.y)
  const width = Math.abs(current.currentScreen.x - current.startScreen.x)
  const height = Math.abs(current.currentScreen.y - current.startScreen.y)
  return { x, y, width, height }
})

/** 选中节点的旋转标记：只画一个，挂在形状的「基准顶点」外侧。 */
const nodeRotationHandles = computed<
  { id: string; x: number; y: number; center: Point; rotation: number }[] | null
>(() => {
  if (
    !editActive.value ||
    props.mode !== 'select' ||
    !singleGeometrySelection.value ||
    selectedNodeIds.value.length !== 1
  ) {
    return null
  }
  const id = selectedNodeIds.value[0]
  const node = nodeMap.value.get(id)
  if (!node) return null
  const ref = geometryRefForNode(node)
  const world = adapterFor(ref).rotationAnchor?.(ref)
  if (!world) return null
  const center = { x: node.x, y: node.y }
  const rotation = node.rotation ?? 0
  const centerScreen = worldToScreen(center, props.viewport)
  const s = worldToScreen(world, props.viewport)
  const dx = s.x - centerScreen.x
  const dy = s.y - centerScreen.y
  const len = Math.hypot(dx, dy) || 1
  return [
    {
      id,
      x: s.x + (dx / len) * 16,
      y: s.y + (dy / len) * 16,
      center,
      rotation,
    },
  ]
})

/** 选中线条的旋转标记：只画一个，挂在终点外侧。 */
const lineRotationHandles = computed<
  { id: string; x: number; y: number; center: Point }[] | null
>(() => {
  if (
    !editActive.value ||
    props.mode !== 'select' ||
    !singleGeometrySelection.value ||
    !selectedLineId.value
  ) {
    return null
  }
  const line = props.doc.lines.find((item) => item.id === selectedLineId.value)
  if (!line) return null
  const points = resolveLinePoints(props.doc, line)
  if (!points) return null
  const start = worldToScreen(points.from, props.viewport)
  const end = worldToScreen(points.to, props.viewport)
  const center = {
    x: (points.from.x + points.to.x) / 2,
    y: (points.from.y + points.to.y) / 2,
  }
  const dx = end.x - start.x
  const dy = end.y - start.y
  const len = Math.hypot(dx, dy) || 1
  return [
    {
      id: line.id,
      x: end.x + (dx / len) * 18,
      y: end.y + (dy / len) * 18,
      center,
    },
  ]
})

/** 选中连线的旋转标记：只画一个，挂在路线终点外侧（直线没有控制点时不显示）。 */
const edgeRotationHandles = computed<
  { id: string; x: number; y: number; center: Point }[] | null
>(() => {
  if (
    !editActive.value ||
    props.mode !== 'select' ||
    !singleGeometrySelection.value ||
    !selectedEdgeView.value
  ) {
    return null
  }
  const view = selectedEdgeView.value
  if (view.edge.route.points.length === 0) return null
  const points = [view.start, ...view.controls, view.end]
  const minX = Math.min(...points.map((point) => point.x))
  const maxX = Math.max(...points.map((point) => point.x))
  const minY = Math.min(...points.map((point) => point.y))
  const maxY = Math.max(...points.map((point) => point.y))
  const centerScreen = {
    x: (minX + maxX) / 2,
    y: (minY + maxY) / 2,
  }
  const center = screenToWorld(centerScreen, props.viewport)
  const dx = view.end.x - centerScreen.x
  const dy = view.end.y - centerScreen.y
  const len = Math.hypot(dx, dy) || 1
  return [
    {
      id: view.edge.id,
      x: view.end.x + (dx / len) * 18,
      y: view.end.y + (dy / len) * 18,
      center,
    },
  ]
})

/** 底图是否可交互：要同时满足「开关打开」和「几何模式」。 */
const backgroundEditing = computed(
  () => props.mode === 'select' && props.backgroundEditable && !!props.background,
)

/** 底图选中后的 8 个缩放手柄 + 4 个旋转标记。 */
const backgroundHandles = computed<{
  resize: { key: ResizeHandleKey; x: number; y: number }[]
  rotation: { x: number; y: number }[]
} | null>(() => {
  if (!backgroundEditing.value || !props.background) return null
  const bg = props.background
  const x = bg.x ?? 0
  const y = bg.y ?? 0
  const w = bg.width
  const h = bg.height
  const center = { x: x + w / 2, y: y + h / 2 }
  const rotation = bg.rotation ?? 0
  const toScreen = (point: Point): Point =>
    worldToScreen(rotatePoint(point, center, rotation), props.viewport)
  const positions: Record<ResizeHandleKey, Point> = {
    nw: { x, y },
    n: { x: x + w / 2, y },
    ne: { x: x + w, y },
    e: { x: x + w, y: y + h / 2 },
    se: { x: x + w, y: y + h },
    s: { x: x + w / 2, y: y + h },
    sw: { x, y: y + h },
    w: { x, y: y + h / 2 },
  }
  const resize = (Object.keys(positions) as ResizeHandleKey[]).map((key) => {
    const s = toScreen(positions[key])
    return { key, x: s.x, y: s.y }
  })
  const centerScreen = worldToScreen(center, props.viewport)
  // 旋转标记只保留一个：放在旋转后的上边中点外侧（与几何/线条的约定一致）。
  const topMid = toScreen({ x: x + w / 2, y })
  const topDx = topMid.x - centerScreen.x
  const topDy = topMid.y - centerScreen.y
  const topLen = Math.hypot(topDx, topDy) || 1
  const rotationHandles = [
    {
      x: topMid.x + (topDx / topLen) * 16,
      y: topMid.y + (topDy / topLen) * 16,
    },
  ]
  return { resize, rotation: rotationHandles }
})

/** 选中角度测量的整体旋转手柄（沿角平分线外侧，避免与数值标签重叠）。 */
const measurementRotationHandle = computed<{
  measurement: MapMeasurement
  x: number
  y: number
  center: Point
} | null>(() => {
  if (props.mode !== 'select' || !selectedMeasurementId.value) return null
  const view = measurementViews.value.find(
    (item) => item.measurement.id === selectedMeasurementId.value,
  )
  if (!view || view.type !== 'angle') return null
  const vertex = view.measurement.points[1]
  const label = measurementDefaultLabel('angle', view.measurement.points)
  const marker = {
    x: vertex.x + (label.x - vertex.x) * 2.2,
    y: vertex.y + (label.y - vertex.y) * 2.2,
  }
  const screen = worldToScreen(marker, props.viewport)
  return {
    measurement: view.measurement,
    x: screen.x,
    y: screen.y,
    center: vertex,
  }
})

/** 选中测量的端点手柄（屏幕坐标）。角度端点可自由拖动，顶点拖动整体平移。 */
const measurementHandles = computed<{
  measurement: MapMeasurement
  points: { index: number; x: number; y: number }[]
} | null>(() => {
  if (props.mode !== 'select' || !selectedMeasurementId.value) return null
  const view = measurementViews.value.find(
    (item) => item.measurement.id === selectedMeasurementId.value,
  )
  if (!view) return null
  return {
    measurement: view.measurement,
    points: view.pts.map((point, index) => ({ index, x: point.x, y: point.y })),
  }
})

/** 测量待确认点（世界坐标 → 屏幕坐标）。 */
const pendingScreenPoints = computed<Point[]>(() =>
  props.measurePending.map((point) => worldToScreen(point, props.viewport)),
)

/**
 * 测量模式的跟随线：放下首点后，从最后一点持续画到指针（吸附后）。
 * 同时给出实时数值，点下去之前就能看到长度/角度。
 */
const measurePreview = computed<{
  from: Point
  to: Point
  label: string
} | null>(() => {
  if (props.mode !== 'measure') return null
  const pending = props.measurePending
  if (pending.length === 0) return null
  const cursor = measureCursor.value
  if (!cursor) return null
  const last = pending[pending.length - 1]
  let label = ''
  if (props.measureType === 'length') {
    label = String(Number(distance(last, cursor).toFixed(1)))
  } else if (pending.length >= 2) {
    label = `${Math.round(interiorAngleDeg(pending[0], last, cursor))}°`
  }
  return {
    from: worldToScreen(last, props.viewport),
    to: worldToScreen(cursor, props.viewport),
    label,
  }
})

interface MeasurementView {
  measurement: MapMeasurement
  type: 'length' | 'angle'
  pts: Point[]
  label: Point
  value: string
  arc: { path: string } | null
}

const fmtNum = (value: number): string => String(Number(value.toFixed(1)))

/** 地图上的测量标注视图。 */
const measurementViews = computed<MeasurementView[]>(() =>
  props.doc.measurements.map((measurement) => {
    const type = measurement.type
    const pts = measurement.points.map((point) =>
      worldToScreen(point, props.viewport),
    )
    const defaultPos = measurementDefaultLabel(type, measurement.points)
    const label = worldToScreen(
      {
        x: defaultPos.x + measurement.labelOffset.x,
        y: defaultPos.y + measurement.labelOffset.y,
      },
      props.viewport,
    )
    let value = ''
    let arc: { path: string } | null = null
    if (type === 'length') {
      value = fmtNum(distance(measurement.points[0], measurement.points[1]))
    } else if (type === 'angle') {
      value = `${Math.round(
        interiorAngleDeg(
          measurement.points[0],
          measurement.points[1],
          measurement.points[2],
        ),
      )}°`
      const b = pts[1]
      const a = pts[0]
      const c = pts[2]
      const radius = 16
      const angleA = Math.atan2(a.y - b.y, a.x - b.x)
      const angleC = Math.atan2(c.y - b.y, c.x - b.x)
      const delta = ((angleC - angleA + Math.PI * 3) % (Math.PI * 2)) - Math.PI
      const sweep = delta > 0 ? 1 : 0
      const start = {
        x: b.x + radius * Math.cos(angleA),
        y: b.y + radius * Math.sin(angleA),
      }
      const end = {
        x: b.x + radius * Math.cos(angleA + delta),
        y: b.y + radius * Math.sin(angleA + delta),
      }
      arc = {
        path: `M ${fmtNum(start.x)} ${fmtNum(start.y)} A ${radius} ${radius} 0 0 ${sweep} ${fmtNum(end.x)} ${fmtNum(end.y)}`,
      }
    }
    return { measurement, type, pts, label, value, arc }
  }),
)

interface LineView {
  line: MapLine
  start: Point
  end: Point
  controls: Point[]
  d: string
  /** 起点装饰朝向（沿线路切线向外，度）。 */
  startAngle: number
  /** 终点装饰朝向（沿线路切线向外，度）。 */
  endAngle: number
  width: number
  capSize: number
  color: string
  opacity: number
  dashArray: string | null
}

const lineViews = computed<LineView[]>(() =>
  props.doc.lines.map((line) => {
    const points = resolveLinePoints(props.doc, line)
    if (!points) return null
    const start = worldToScreen(points.from, props.viewport)
    const end = worldToScreen(points.to, props.viewport)
    const controls = line.route.points.map((point) =>
      worldToScreen(point, props.viewport),
    )
    const startDirection = routeStartDirection(
      points.from,
      line.route.points,
      points.to,
      line.route.type,
    )
    const endDirection = routeEndDirection(
      points.from,
      line.route.points,
      points.to,
      line.route.type,
    )
    const width = line.width ?? DEFAULT_LINE_WIDTH
    return {
      line,
      start,
      end,
      controls,
      d: routePathD(
        start,
        controls,
        end,
        line.route.type,
        line.route.cornerRadius ?? DEFAULT_CORNER_RADIUS,
      ),
      startAngle:
        (Math.atan2(-startDirection.y, -startDirection.x) * 180) / Math.PI,
      endAngle:
        (Math.atan2(endDirection.y, endDirection.x) * 180) / Math.PI,
      width: width * props.viewport.k,
      capSize: (line.arrowSize ?? DEFAULT_ARROW_SIZE) * props.viewport.k,
      color: line.color ?? '#475569',
      opacity: line.opacity ?? 1,
      dashArray: dashArrayFor(line.dash, width, props.viewport.k),
    }
  }).filter((view): view is LineView => view !== null),
)

const selectedLineId = computed(() =>
  props.selection.lines.length === 1 ? props.selection.lines[0] : null,
)

// 模式或选择一变，旧的路径操作条必须立刻消失（不能等下一次 pointermove）。
watch(
  [() => props.mode, selectedEdgeId, selectedLineId],
  () => {
    insertPointPreview.value = null
  },
)

/** 线条域的连接点：只画标记，不进入游戏拓扑。 */
const lineJunctions = computed(() =>
  props.doc.lines.flatMap((line) =>
    (line.junctions ?? []).flatMap((junction) => {
      const point = resolveLineJunctionPoint(props.doc, line, junction)
      if (!point) return []
      const width = (line.width ?? DEFAULT_LINE_WIDTH) * props.viewport.k
      return [
        {
          id: `${line.id}:${junction.id}`,
          lineId: line.id,
          junctionId: junction.id,
          screen: worldToScreen(point, props.viewport),
          color: invertedJunctionColor(line.color ?? '#475569'),
          radius: Math.max(7, width / 2 + 5),
        },
      ]
    }),
  ),
)

const topologyJunctions = computed(() =>
  buildTopology(props.doc).junctions.map((junction) => {
    const edge = props.doc.edges.find((item) => item.id === junction.edgeId)
    const sourceColor = edge?.color ?? '#64748b'
    const sourceWidth = (edge?.width ?? DEFAULT_LINE_WIDTH) * props.viewport.k
    return {
      ...junction,
      screen: worldToScreen(junction.point, props.viewport),
      color: invertedJunctionColor(sourceColor),
      radius: Math.max(8, sourceWidth / 2 + 6),
      edgeId: junction.edgeId,
      junctionId: junction.junctionId,
    }
  }),
)

/** Junction 标记取来源线条颜色的 RGB 反色，保证和线路本体明显区分。 */
function invertedJunctionColor(color: string): string {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return '#0f766e'
  const value = Number.parseInt(color.slice(1), 16)
  return `#${(0xffffff ^ value).toString(16).padStart(6, '0')}`
}

/** 文字视图：位置/字号都已换算到屏幕坐标（字号按地图坐标随缩放）。 */
interface TextViewItem {
  key: string
  target: 'node' | 'line'
  id: string
  textKey: NodeTextKey | 'line' | number
  text: string
  size: number
  weight: number
  haloWidth: number
  x: number
  y: number
  fill: string
  halo: string
  selected: boolean
}

function textColors(color: string | undefined): { fill: string; halo: string } {
  const fill = color ? labelColorFor(color) : '#0f172a'
  return {
    fill,
    halo: fill === '#ffffff' ? 'rgba(15, 23, 42, 0.55)' : 'rgba(255, 255, 255, 0.92)',
  }
}

function textWeight(key: NodeTextKey | 'line' | number): number {
  if (key === 'label') return 700
  if (key === 'name') return 600
  if (key === 'region') return 500
  return 600
}

const nodeTextView = computed<TextViewItem[]>(() => {
  const items: TextViewItem[] = []
  for (const node of props.doc.nodes) {
    const placements = nodeTextPlacements(node)
    if (placements.length === 0) continue
    const colors = textColors(node.color)
    const selected = selectedNodeSet.value.has(node.id)
    for (const placement of placements) {
      const screen = worldToScreen(
        {
          x: placement.anchor.x + placement.offset.x,
          y: placement.anchor.y + placement.offset.y,
        },
        props.viewport,
      )
      const size = placement.size * props.viewport.k
      items.push({
        key: `${node.id}:${placement.key}`,
        target: 'node',
        id: node.id,
        textKey: placement.key,
        text: placement.text,
        size,
        weight: textWeight(placement.key),
        haloWidth: Math.max(2, size * 0.16),
        x: screen.x,
        y: screen.y,
        fill: colors.fill,
        halo: colors.halo,
        selected,
      })
    }
  }
  return items
})

const lineTextView = computed<TextViewItem[]>(() => {
  const items: TextViewItem[] = []
  for (const line of props.doc.lines) {
    const placements = lineTextPlacements(props.doc, line)
    if (placements.length === 0) continue
    const colors = textColors(line.color)
    const selected = selectedLineSet.value.has(line.id)
    for (const placement of placements) {
      const screen = worldToScreen(
        {
          x: placement.anchor.x + placement.offset.x,
          y: placement.anchor.y + placement.offset.y,
        },
        props.viewport,
      )
      const size = placement.size * props.viewport.k
      items.push({
        key: `${line.id}:${placement.key}`,
        target: 'line',
        id: line.id,
        textKey: placement.key,
        text: placement.text,
        size,
        weight: textWeight(placement.key),
        haloWidth: Math.max(2, size * 0.16),
        x: screen.x,
        y: screen.y,
        fill: colors.fill,
        halo: colors.halo,
        selected,
      })
    }
  }
  return items
})

/** 文字当前的偏移（拖拽起点用）。 */
function currentTextOffset(
  target: 'node' | 'line',
  id: string,
  textKey: NodeTextKey | 'line' | number,
): Point {
  if (target === 'node') {
    const node = nodeMap.value.get(id)
    const style = node?.textStyles?.[textKey as NodeTextKey]
    return textOffset(style?.offset)
  }
  const line = props.doc.lines.find((item) => item.id === id)
  if (!line) return { x: 0, y: 0 }
  if (textKey === 'line') return textOffset(line.textStyle?.offset)
  return textOffset(line.labels?.[textKey as number]?.offset)
}

/**
 * 选中线条/连线时，沿路径本身描一圈虚线高亮（而不是框一个包围盒）。
 * 包围盒对曲线来说又大又空，贴着线的轮廓更清楚也更省视觉噪音。
 */
const selectedPathOutlines = computed<
  { key: string; d: string; width: number }[]
>(() => {
  const outlines: { key: string; d: string; width: number }[] = []
  for (const view of lineViews.value) {
    if (!selectedLineSet.value.has(view.line.id)) continue
    outlines.push({
      key: `line-${view.line.id}`,
      d: view.d,
      width: view.width,
    })
  }
  for (const view of edgeViews.value) {
    if (!selectedEdgeSet.value.has(view.edge.id)) continue
    outlines.push({
      key: `edge-${view.edge.id}`,
      d: view.d,
      width: view.width * props.viewport.k,
    })
  }
  return outlines
})

const selectedMeasurementId = computed(() =>
  props.selection.measurements.length > 0
    ? props.selection.measurements[0]
    : null,
)

const selectedLineView = computed(() =>
  lineViews.value.find((view) => view.line.id === selectedLineId.value),
)

/** 选中线条的拉伸手柄：两端点（长度）+ 中点垂直偏移（粗细）。 */
const lineHandles = computed<{
  line: MapLine
  start: Point
  end: Point
  widthHandle: Point
} | null>(() => {
  if (
    !editActive.value ||
    props.mode !== 'select' ||
    !singleGeometrySelection.value ||
    !selectedLineView.value
  ) {
    return null
  }
  const view = selectedLineView.value
  const mid = {
    x: (view.start.x + view.end.x) / 2,
    y: (view.start.y + view.end.y) / 2,
  }
  const px = view.end.x - view.start.x
  const py = view.end.y - view.start.y
  const len = Math.hypot(px, py)
  const nx = len > 0.0001 ? -py / len : 0
  const ny = len > 0.0001 ? px / len : 1
  const offset = view.width / 2 + 10
  return {
    line: view.line,
    start: view.start,
    end: view.end,
    widthHandle: { x: mid.x + nx * offset, y: mid.y + ny * offset },
  }
})

/** 选中线条的路线控制点手柄（与连线共用控制点交互）。 */
const lineControlHandles = computed<{
  line: MapLine
  start: Point
  end: Point
  controls: Point[]
  controlGuides: { from: Point; to: Point }[]
  anchors: { index: number; point: Point }[]
} | null>(() => {
  if (
    !editActive.value ||
    props.mode !== 'select' ||
    !selectedLineView.value
  ) {
    return null
  }
  const view = selectedLineView.value
  if (view.line.route.type === 'straight') return null
  if (view.controls.length === 0) return null
  return {
    line: view.line,
    start: view.start,
    end: view.end,
    anchors:
      view.line.route.type === 'bezier'
        ? bezierInteriorAnchors(view.line.route.points)
        : [],
    controlGuides:
      view.line.route.type === 'bezier'
        ? bezierHandleGuides(
            view.start,
            view.line.route.points.map((point) =>
              worldToScreen(point, props.viewport),
            ),
            view.end,
          )
        : [],
    controls:
      view.line.route.type === 'bezier'
        ? bezierSegmentHandles(
            view.start,
            view.line.route.points.map((point) =>
              worldToScreen(point, props.viewport),
            ),
            view.end,
          )
        : view.controls,
  }
})

const branchAnchor = computed(() => {
  const point = props.selectedRoutePoint
  if (!point || props.lineDraft.length > 0) return null
  // 连线：插点 / 分支只在连接模式提供；裸线条：留在编辑页。
  if (point.target === 'edge' && props.mode !== 'connect') return null
  if (
    point.target === 'line' &&
    props.mode !== 'select' &&
    !(props.mode === 'line' && props.lineDraft.length === 0)
  ) {
    return null
  }
  const view =
    point.target === 'line'
      ? lineControlHandles.value
      : showHandles.value
  if (!view) return null
  const id =
    point.target === 'line'
      ? (view as { line: MapLine }).line.id
      : (view as { edge: MapEdge }).edge.id
  if (id !== point.id) return null
  const screen = view.controls[point.index]
  if (!screen) return null
  return {
    ...point,
    screen,
    world: screenToWorld(screen, props.viewport),
  }
})

const cursorClass = computed(() => {
  if (drag.value?.kind === 'pan') return 'cursor-panning'
  if (props.branchDrawing) return 'cursor-line'
  if (props.mode === 'connect') return 'cursor-connect'
  if (props.mode === 'measure') return 'cursor-measure'
  if (props.mode === 'line' || props.mode === 'area' || props.branchDrawing) return 'cursor-line'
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

function clientToScreenXY(clientX: number, clientY: number): Point {
  const rect = svgRef.value?.getBoundingClientRect()
  if (!rect) return { x: 0, y: 0 }
  return { x: clientX - rect.left, y: clientY - rect.top }
}

function clientToScreen(event: PointerEvent | WheelEvent): Point {
  return clientToScreenXY(event.clientX, event.clientY)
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

function startPan(
  event: PointerEvent,
  clickAction?: PanDrag['clickAction'],
): void {
  const secondBezierClick =
    props.mode === 'line' &&
    !props.branchDrawing &&
    props.lineDraftRouteType === 'bezier' &&
    !bezierHandlePending.value &&
    event.detail === 2
  drag.value = {
    kind: 'pan',
    pointerId: event.pointerId,
    button: event.button,
    place: isPlacementPress(event) && !secondBezierClick,
    start: clientToScreen(event),
    world: clientToWorld(event),
    ...(clickAction ? { clickAction } : {}),
    viewport: { ...props.viewport },
    moved: false,
  }
  capture(event.pointerId)
}

function startMarquee(event: PointerEvent): void {
  drag.value = {
    kind: 'marquee',
    pointerId: event.pointerId,
    startScreen: clientToScreen(event),
    currentScreen: clientToScreen(event),
    additive: event.ctrlKey || event.metaKey || event.shiftKey,
    started: false,
  }
  capture(event.pointerId)
}

function startNodeDrag(event: PointerEvent, node: MapNode): void {
  const start = clientToWorld(event)
  drag.value = {
    kind: 'node',
    pointerId: event.pointerId,
    nodeId: node.id,
    startNode: { ...node, points: node.points?.map((point) => ({ ...point })) },
    start: clientToScreen(event),
    offset: { x: start.x - node.x, y: start.y - node.y },
    started: false,
  }
  capture(event.pointerId)
}

function nodeAlignmentTargets(excludeNodeId: string): Point[] {
  const points: Point[] = []
  for (const node of props.doc.nodes) {
    if (node.id !== excludeNodeId) points.push(...nodeAlignmentPoints(node))
  }
  for (const edge of props.doc.edges) {
    const frame = edgeRenderEndpoints(props.doc, edge)
    if (!frame) continue
    points.push(frame.start, frame.end, ...routeCorners(edge.route))
  }
  for (const line of props.doc.lines) {
    const frame = resolveLinePoints(props.doc, line)
    if (!frame) continue
    points.push(frame.from, frame.to, ...routeCorners(line.route))
  }
  return points
}

function pathAlignmentTargets(): Point[] {
  const points: Point[] = []
  for (const node of props.doc.nodes) points.push(...nodeAlignmentPoints(node))
  for (const edge of props.doc.edges) {
    const frame = edgeRenderEndpoints(props.doc, edge)
    if (frame) points.push(frame.start, frame.end, ...routeCorners(edge.route))
  }
  for (const line of props.doc.lines) {
    const frame = resolveLinePoints(props.doc, line)
    if (frame) points.push(frame.from, frame.to, ...routeCorners(line.route))
  }
  return points
}

function startControlDrag(
  event: PointerEvent,
  target: 'edge' | 'line',
  id: string,
  index: number,
  point: Point,
): void {
  const start = clientToWorld(event)
  drag.value = {
    kind: 'control',
    pointerId: event.pointerId,
    target,
    id,
    index,
    start: clientToScreen(event),
    offset: { x: start.x - point.x, y: start.y - point.y },
    started: false,
  }
  capture(event.pointerId)
}

function startAreaPointDrag(
  event: PointerEvent,
  node: MapNode,
  index: number,
  point: Point,
): void {
  if (event.button !== 0 || !node.points?.[index]) return
  event.preventDefault()
  event.stopPropagation()
  const start = clientToWorld(event)
  drag.value = {
    kind: 'area-point',
    pointerId: event.pointerId,
    nodeId: node.id,
    index,
    start: clientToScreen(event),
    offset: { x: start.x - point.x, y: start.y - point.y },
    started: false,
  }
  capture(event.pointerId)
}

function onResizeDown(
  event: PointerEvent,
  node: MapNode,
  handle: ResizeHandleKey,
): void {
  if (event.button !== 0) return
  event.stopPropagation()
  event.preventDefault()
  const startWidth = nodeWidth(node)
  const startHeight = nodeHeight(node)
  drag.value = {
    kind: 'resize',
    pointerId: event.pointerId,
    nodeId: node.id,
    handle,
    start: clientToScreen(event),
    startWorld: clientToWorld(event),
    startNode: nodeResizeStart(node),
    startWidth,
    startHeight,
    started: false,
  }
  capture(event.pointerId)
}

/**
 * 是否「放置点」的左键按下。
 *
 * macOS 上 Ctrl+左键会被系统/浏览器当成右键（button=2），
 * 而我们的交互是「按住 Ctrl 关闭吸附后取点」，所以测量/线条模式下
 * 把带 Ctrl/Cmd 的右键按下也视为放置，否则点位根本落不下去。
 */
function isPlacementPress(event: PointerEvent): boolean {
  if (event.button === 0) return true
  if (event.button !== 2) return false
  if (!(event.ctrlKey || event.metaKey)) return false
  return props.mode === 'measure' || props.mode === 'line' || props.mode === 'area'
}

function onCandidateDown(event: PointerEvent, id: string): void {
  if (event.button !== 0) return
  event.preventDefault()
  event.stopPropagation()
  if (lineDraftMode.value) {
    startPan(event)
    return
  }
  emit(
    'select-candidate',
    id,
    event.ctrlKey || event.metaKey || event.shiftKey,
  )
}

function closestPointOnPath(
  path: SVGPathElement,
  point: Point,
): { screen: Point; distance: number } | null {
  let length = 0
  try {
    length = path.getTotalLength()
  } catch {
    return null
  }
  if (!Number.isFinite(length) || length <= 0) return null
  const steps = Math.max(24, Math.min(240, Math.ceil(length / 10)))
  let best: { screen: Point; distance: number } | null = null
  for (let step = 0; step <= steps; step += 1) {
    const current = path.getPointAtLength((step / steps) * length)
    const candidate = { x: current.x, y: current.y }
    const distance = Math.hypot(candidate.x - point.x, candidate.y - point.y)
    if (!best || distance < best.distance) {
      best = { screen: candidate, distance }
    }
  }
  return best
}

function pointerInActionZone(clientX: number, clientY: number): boolean {
  const preview = insertPointPreview.value
  if (!preview) return false
  const pointer = clientToScreenXY(clientX, clientY)
  const barY = preview.screen.y - 34
  return (
    pointer.x >= preview.screen.x - 72 &&
    pointer.x <= preview.screen.x + 72 &&
    pointer.y >= barY - 22 &&
    pointer.y <= preview.screen.y + 18
  )
}

function updateInsertPointPreview(clientX: number, clientY: number): void {
  // 连线：连接模式仅「分支」，编辑状态提供「插点 / 分支」；裸线条继续保留原入口。
  // 测量、拖拽中、底图编辑态都不显示。
  const lineId = selectedLineId.value
  const edgeId = selectedEdgeId.value
  if (!lineId && !edgeId) {
    insertPointPreview.value = null
    return
  }
  const target = lineId ? 'line' : 'edge'
  const pathActionsAllowed =
    props.mode === 'connect' ||
    (target === 'edge' && props.mode === 'select') ||
    (target === 'line' &&
      (props.mode === 'select' ||
        (props.mode === 'line' && props.lineDraft.length === 0)))
  if (!pathActionsAllowed || drag.value || props.backgroundEditable) {
    insertPointPreview.value = null
    return
  }
  // Keep the action bar still while the pointer moves toward its buttons.
  if (pointerInActionZone(clientX, clientY)) return
  const id = lineId ?? edgeId
  if (!id) return
  const path = svgRef.value?.querySelector<SVGPathElement>(
    lineId
      ? `path[data-line-id="${lineId}"]`
      : `path[data-edge-id="${edgeId}"]`,
  )
  if (!path) {
    insertPointPreview.value = null
    return
  }
  const pointer = clientToScreenXY(clientX, clientY)
  const closest = closestPointOnPath(path, pointer)
  if (!closest || closest.distance > 60) {
    insertPointPreview.value = null
    return
  }
  const handles =
    target === 'line' ? lineControlHandles.value : showHandles.value
  const nearbyHandle =
    handles &&
    [
      handles.start,
      handles.end,
      ...handles.controls,
    ].some(
      (handle) =>
        Math.hypot(handle.x - closest.screen.x, handle.y - closest.screen.y) <
        18,
    )
  if (nearbyHandle) {
    insertPointPreview.value = null
    return
  }
  const edge = target === 'edge'
    ? props.doc.edges.find((item) => item.id === id)
    : undefined
  // 自环的画布几何是合成的，路线点不对应可见路径；不提供插点/分支，避免写出错位连接点。
  if (edge && isSelfLoopEdge(edge)) {
    insertPointPreview.value = null
    return
  }
  insertPointPreview.value = {
    target,
    id,
    screen: closest.screen,
    world: screenToWorld(closest.screen, props.viewport),
    insertable: props.mode !== 'connect',
  }
}

function onInsertPointDown(event: PointerEvent): void {
  if (event.button !== 0) return
  const preview = insertPointPreview.value
  if (!preview) return
  event.preventDefault()
  event.stopPropagation()
  if (lineDraftMode.value) {
    startPan(event)
    return
  }
  emit(
    'insert-path-point',
    preview.target,
    preview.id,
    roundCoord(preview.world.x),
    roundCoord(preview.world.y),
  )
  insertPointPreview.value = null
}

function onLineJunctionDown(
  event: PointerEvent,
  junction: { lineId: string; junctionId: string },
): void {
  if (event.button !== 0) return
  event.preventDefault()
  event.stopPropagation()
  if (props.mode === 'line') {
    startPan(event, {
      kind: 'line-branch',
      lineId: junction.lineId,
      junctionId: junction.junctionId,
    })
    return
  }
  if (props.mode !== 'select' || !editActive.value) return
  drag.value = {
    kind: 'junction',
    pointerId: event.pointerId,
    domain: 'line',
    ownerId: junction.lineId,
    junctionId: junction.junctionId,
    start: clientToScreen(event),
    started: false,
  }
  capture(event.pointerId)
}

function onJunctionDown(
  event: PointerEvent,
  junction: {
    edgeId: string
    junctionId: string
  },
): void {
  if (event.button !== 0) return
  event.preventDefault()
  event.stopPropagation()
  if (props.mode === 'connect') {
    emit('start-branch-at-junction', junction.edgeId, junction.junctionId)
    return
  }
  if (lineDraftMode.value) {
    startPan(event)
    return
  }
  if (props.mode !== 'select' || !editActive.value) return
  drag.value = {
    kind: 'junction',
    pointerId: event.pointerId,
    domain: 'edge',
    ownerId: junction.edgeId,
    junctionId: junction.junctionId,
    start: clientToScreen(event),
    started: false,
  }
  capture(event.pointerId)
}

function onBranchAtPath(event: PointerEvent): void {
  if (event.button !== 0) return
  const preview = insertPointPreview.value
  if (!preview) return
  event.preventDefault()
  event.stopPropagation()
  emit(
    'branch-at-path',
    preview.target,
    preview.id,
    roundCoord(preview.world.x),
    roundCoord(preview.world.y),
  )
  insertPointPreview.value = null
}

function onStartBranch(event: PointerEvent): void {
  if (event.button !== 0) return
  const anchor = branchAnchor.value
  if (!anchor) return
  event.preventDefault()
  event.stopPropagation()
  emit(
    'start-branch',
    anchor.target,
    anchor.id,
    anchor.index,
    roundCoord(anchor.world.x),
    roundCoord(anchor.world.y),
  )
}

function onBackgroundDown(event: PointerEvent): void {
  const placing = isPlacementPress(event)
  if (!placing && event.button === 2) {
    if (draftActive.value) {
      event.preventDefault()
      emit('finish-line')
      return
    }
    event.preventDefault()
    startMarquee(event)
    return
  }
  if (!placing && event.button === 1) {
    event.preventDefault()
    startPan(event)
    return
  }
  if (!placing && event.button !== 0) return
  event.preventDefault()

  if (props.mode === 'measure') {
    // 测量取点：优先吸附顶点 / 中心 / 轮廓 / 连线，落在空处则用原始坐标。
    const point = snapPointFor(clientToWorld(event))
    emit('measure-point', roundCoord(point.x), roundCoord(point.y))
    return
  }
  if (props.mode === 'connect') {
    // 与编辑状态一致：左键拖动平移画布；原地松开仍取消当前连接起点。
    startPan(event)
    return
  }
  // 自适应（几何/线条模式一致）：左键点空白原地松开 = 新建；拖动 = 平移。
  startPan(event)
}

function onSvgPointerDown(event: PointerEvent): void {
  // 右键从任意表面开始框选；线条绘制中右键改为「保留全部点并落地」。
  if (isPlacementPress(event)) return
  if (event.button === 2) {
    if (draftActive.value) {
      event.preventDefault()
      emit('finish-line')
      return
    }
    event.preventDefault()
    startMarquee(event)
    return
  }
  if (event.button === 1) {
    event.preventDefault()
    startPan(event)
  }
}

/** 文字只有在其对象被选中时才接收指针事件，避免挡住图形本体。 */
function onTextDown(
  event: PointerEvent,
  target: 'node' | 'line',
  id: string,
  textKey: NodeTextKey | 'line' | number,
): void {
  if (event.button !== 0) return
  // 线条 / 面模式下，文字层不能吞掉取点：与几何点击一致，优先落一个点。
  if (lineDraftMode.value) {
    event.stopPropagation()
    event.preventDefault()
    startPan(event)
    return
  }
  if (target === 'node' && !selectedNodeSet.value.has(id)) return
  if (target === 'line' && !selectedLineSet.value.has(id)) return
  event.stopPropagation()
  event.preventDefault()
  drag.value = {
    kind: 'text',
    pointerId: event.pointerId,
    target,
    id,
    textKey,
    start: clientToScreen(event),
    startWorld: clientToWorld(event),
    startOffset: currentTextOffset(target, id, textKey),
    started: false,
  }
  capture(event.pointerId)
}

function onNodeDown(event: PointerEvent, node: MapNode): void {
  if (event.button === 1) return
  if (!isPlacementPress(event)) return
  event.stopPropagation()
  event.preventDefault()

  // 线条 / 面模式：点已有几何也作为取点，草稿为空时同样成立。
  if (lineDraftMode.value) {
    startPan(event)
    return
  }

  if (props.mode === 'measure') {
    // 点节点 = 取中心（点在形状内部时「中心」会无条件入选），
    // 但点得靠近某个顶点时优先给顶点，与预览一致。
    const point = snapPointFor(clientToWorld(event))
    emit('measure-point', roundCoord(point.x), roundCoord(point.y))
    return
  }
  if (props.mode === 'connect') {
    emit('connect-node', node.id)
    return
  }
  if (event.ctrlKey || event.metaKey) {
    emit('toggle-node', node.id)
    return
  }
  if (!selectedNodeSet.value.has(node.id)) {
    emit('select-node', node.id)
  }
  if (editActive.value) {
    startNodeDrag(event, node)
  }
}

function onEdgeDown(event: PointerEvent, edge: MapEdge): void {
  if (!isPlacementPress(event)) return
  event.stopPropagation()
  event.preventDefault()
  if (lineDraftMode.value) {
    startPan(event)
    return
  }
  // 测量模式下点在连线上也要能落点，否则命中层会把事件吞掉。
  if (props.mode === 'measure') {
    const point = snapPointFor(clientToWorld(event))
    emit('measure-point', roundCoord(point.x), roundCoord(point.y))
    return
  }
  if (props.mode === 'connect' && props.connectStartId) {
    // 起点已选：点在连线上＝吸附到该位置并建立连接点后连通。
    const world = snapPointFor(clientToWorld(event))
    emit('connect-point', roundCoord(world.x), roundCoord(world.y))
    return
  }
  if (!editActive.value) {
    // 连接模式下允许选中连线，以便使用「插点 / 分支」操作条，但不离开连接模式。
    if (props.mode === 'connect') emit('select-edge-path', edge.id)
    return
  }
  emit('select-edge', edge.id)
}

function onLineDown(event: PointerEvent, line: MapLine): void {
  if (!isPlacementPress(event)) return
  event.stopPropagation()
  event.preventDefault()
  if (lineDraftMode.value) {
    startPan(event)
    return
  }
  // 测量模式下点在线条（本体）上也要能落点。
  if (props.mode === 'measure') {
    const point = snapPointFor(clientToWorld(event))
    emit('measure-point', roundCoord(point.x), roundCoord(point.y))
    return
  }
  if (props.mode === 'connect') {
    emit('connect-from-line', line.id)
    return
  }
  if (!editActive.value) return
  // 若线条已在选择中（多选/混选），保留选择以便整体拖动；否则单选它。
  if (!selectedLineSet.value.has(line.id)) {
    emit('select-line', line.id)
  }
  const startWorld = clientToWorld(event)
  const points = resolveLinePoints(props.doc, line)
  if (!points) return
  drag.value = {
    kind: 'line-move',
    pointerId: event.pointerId,
    lineId: line.id,
    start: clientToScreen(event),
    offset: { x: startWorld.x - points.from.x, y: startWorld.y - points.from.y },
    started: false,
  }
  capture(event.pointerId)
}

function onLineEndpointDown(
  event: PointerEvent,
  line: MapLine,
  end: 'from' | 'to',
): void {
  if (event.button !== 0) return
  event.stopPropagation()
  event.preventDefault()
  const points = resolveLinePoints(props.doc, line)
  if (!points) return
  const point = end === 'from' ? points.from : points.to
  const start = clientToWorld(event)
  drag.value = {
    kind: 'line-endpoint',
    pointerId: event.pointerId,
    lineId: line.id,
    end,
    start: clientToScreen(event),
    offset: { x: start.x - point.x, y: start.y - point.y },
    started: false,
  }
  capture(event.pointerId)
}

function onLineWidthDown(event: PointerEvent, line: MapLine): void {
  if (event.button !== 0) return
  event.stopPropagation()
  event.preventDefault()
  const startWorld = clientToWorld(event)
  const points = resolveLinePoints(props.doc, line)
  if (!points) return
  const signed = signedDistanceToLine(startWorld, points.from, points.to)
  const startWidth = line.width ?? 3
  drag.value = {
    kind: 'line-width',
    pointerId: event.pointerId,
    lineId: line.id,
    start: clientToScreen(event),
    from: { ...points.from },
    to: { ...points.to },
    side: signed >= 0 ? 1 : -1,
    excess: Math.abs(signed) - startWidth / 2,
    started: false,
  }
  capture(event.pointerId)
}

function onMeasurementLabelDown(
  event: PointerEvent,
  measurement: MapMeasurement,
): void {
  if (!isPlacementPress(event)) return
  event.stopPropagation()
  event.preventDefault()
  // 线条 / 面模式下，测量层不能吞掉取点。
  if (lineDraftMode.value) {
    startPan(event)
    return
  }
  if (props.mode === 'measure') {
    // 测量模式下点击标签 = 继续放测量点（同样参与吸附）。
    const point = snapPointFor(clientToWorld(event))
    emit('measure-point', roundCoord(point.x), roundCoord(point.y))
    return
  }
  if (props.mode !== 'select') return
  emit('select-measurement', measurement.id)
  drag.value = {
    kind: 'measurement-label',
    pointerId: event.pointerId,
    measurementId: measurement.id,
    start: clientToScreen(event),
    defaultPos: measurementDefaultLabel(measurement.type, measurement.points),
    started: false,
  }
  capture(event.pointerId)
}

/** 点击测量图形（线段/射线）选中它，Delete 可删除；测量模式下继续落点。 */
function onMeasurementDown(
  event: PointerEvent,
  measurement: MapMeasurement,
): void {
  if (!isPlacementPress(event)) return
  event.stopPropagation()
  event.preventDefault()
  // 线条 / 面模式下，测量层不能吞掉取点。
  if (lineDraftMode.value) {
    startPan(event)
    return
  }
  if (props.mode === 'measure') {
    const point = snapPointFor(clientToWorld(event))
    emit('measure-point', roundCoord(point.x), roundCoord(point.y))
    return
  }
  if (props.mode !== 'select') return
  emit('select-measurement', measurement.id)
}

/** 拖动测量端点：长度自由拖、角度外点绕顶点旋转、顶点整体平移。 */
function onMeasurementPointDown(
  event: PointerEvent,
  measurement: MapMeasurement,
  index: number,
): void {
  if (event.button !== 0) return
  event.stopPropagation()
  event.preventDefault()
  if (props.mode !== 'select') return
  const mode: 'free' | 'vertex' =
    measurement.type === 'angle' && index === 1 ? 'vertex' : 'free'
  const point = measurement.points[index]
  const startWorld = clientToWorld(event)
  drag.value = {
    kind: 'measurement-point',
    pointerId: event.pointerId,
    measurementId: measurement.id,
    index,
    mode,
    start: clientToScreen(event),
    offset: { x: startWorld.x - point.x, y: startWorld.y - point.y },
    started: false,
  }
  capture(event.pointerId)
}

/** 绕顶点旋转整个角度测量。 */
function onMeasurementRotateDown(
  event: PointerEvent,
  measurement: MapMeasurement,
): void {
  if (event.button !== 0) return
  event.stopPropagation()
  event.preventDefault()
  if (props.mode !== 'select' || measurement.type !== 'angle') return
  const center = measurement.points[1]
  const startWorld = clientToWorld(event)
  drag.value = {
    kind: 'measurement-rotate',
    pointerId: event.pointerId,
    measurementId: measurement.id,
    center: { ...center },
    start: clientToScreen(event),
    startAngle: Math.atan2(
      startWorld.y - center.y,
      startWorld.x - center.x,
    ),
    started: false,
  }
  capture(event.pointerId)
}

/** 开始绕 center 旋转（节点 / 线条 / 连线 / 底图）。 */
function onRotateDown(
  event: PointerEvent,
  target: 'node' | 'line' | 'edge' | 'group' | 'background',
  id: string | undefined,
  center: Point,
  baseRotation: number,
): void {
  if (event.button !== 0) return
  event.stopPropagation()
  event.preventDefault()
  if (!editActive.value) return
  const startWorld = clientToWorld(event)
  drag.value = {
    kind: 'rotate',
    pointerId: event.pointerId,
    target,
    id,
    center,
    start: clientToScreen(event),
    startAngle: Math.atan2(startWorld.y - center.y, startWorld.x - center.x),
    baseRotation,
    started: false,
  }
  capture(event.pointerId)
}

/** 底图拖动本体：只有开关打开且处于几何模式时才能拖。 */
function onBackgroundMoveDown(event: PointerEvent): void {
  if (!backgroundEditing.value || !props.background) {
    if (lineDraftMode.value && isPlacementPress(event)) {
      event.stopPropagation()
      event.preventDefault()
      startPan(event)
    }
    return
  }
  if (event.button !== 0) return
  event.stopPropagation()
  event.preventDefault()
  drag.value = {
    kind: 'bg-move',
    pointerId: event.pointerId,
    start: clientToScreen(event),
    startWorld: clientToWorld(event),
    origin: {
      x: props.background.x ?? 0,
      y: props.background.y ?? 0,
    },
    started: false,
  }
  capture(event.pointerId)
}

/** 底图 8 手柄缩放。 */
function onBackgroundResizeDown(
  event: PointerEvent,
  handle: ResizeHandleKey,
): void {
  if (event.button !== 0 || !props.background) return
  event.stopPropagation()
  event.preventDefault()
  if (!backgroundEditing.value) return
  drag.value = {
    kind: 'bg-resize',
    pointerId: event.pointerId,
    handle,
    start: clientToScreen(event),
    startWorld: clientToWorld(event),
    center: {
      x: (props.background.x ?? 0) + props.background.width / 2,
      y: (props.background.y ?? 0) + props.background.height / 2,
    },
    rotation: props.background.rotation ?? 0,
    startWidth: props.background.width,
    startHeight: props.background.height,
    started: false,
  }
  capture(event.pointerId)
}

/** 多节点组缩放。 */
function onGroupResizeDown(
  event: PointerEvent,
  handle: ResizeHandleKey,
): void {
  if (event.button !== 0 || !selectedGroupResize.value) return
  event.stopPropagation()
  event.preventDefault()
  if (!editActive.value) return
  drag.value = {
    kind: 'group-resize',
    pointerId: event.pointerId,
    handle,
    start: clientToScreen(event),
    startWorld: clientToWorld(event),
    bounds: { ...selectedGroupResize.value.bounds },
    minScale: selectedGroupResize.value.minScale,
    started: false,
  }
  capture(event.pointerId)
}

function onControlDown(
  event: PointerEvent,
  edge: MapEdge,
  index: number,
): void {
  if (event.button !== 0) return
  event.stopPropagation()
  event.preventDefault()
  const point = edge.route.type === 'bezier'
    ? showHandles.value?.controls[index]
      ? screenToWorld(showHandles.value.controls[index], props.viewport)
      : undefined
    : edge.route.points[index]
  if (!point) return
  if (edge.route.type === 'polyline' || edge.route.type === 'orthogonal') {
    emit('select-control', 'edge', edge.id, index)
  }
  startControlDrag(event, 'edge', edge.id, index, point)
}

function onLineControlDown(
  event: PointerEvent,
  line: MapLine,
  index: number,
): void {
  if (event.button !== 0) return
  event.stopPropagation()
  event.preventDefault()
  const point = line.route.type === 'bezier'
    ? lineControlHandles.value?.controls[index]
      ? screenToWorld(lineControlHandles.value.controls[index], props.viewport)
      : undefined
    : line.route.points[index]
  if (!point) return
  if (line.route.type === 'polyline' || line.route.type === 'orthogonal') {
    emit('select-control', 'line', line.id, index)
  }
  startControlDrag(event, 'line', line.id, index, point)
}

function onBezierAnchorDown(
  event: PointerEvent,
  target: 'edge' | 'line',
  id: string,
  index: number,
  screenPoint: Point,
): void {
  if (event.button !== 0) return
  event.stopPropagation()
  event.preventDefault()
  const pointerWorld = clientToWorld(event)
  const anchorWorld = screenToWorld(screenPoint, props.viewport)
  drag.value = {
    kind: 'bezier-anchor',
    pointerId: event.pointerId,
    target,
    id,
    index,
    start: clientToScreen(event),
    offset: {
      x: pointerWorld.x - anchorWorld.x,
      y: pointerWorld.y - anchorWorld.y,
    },
    started: false,
  }
  capture(event.pointerId)
}

interface PointerSnapshot {
  clientX: number
  clientY: number
  shiftKey: boolean
  pointerId: number
}

let pendingMove: PointerSnapshot | null = null
let moveFrame: number | null = null

/**
 * pointermove 可能比屏幕刷新率还高（高刷鼠标 / 触控笔）。
 * 只保留最新一次坐标，按动画帧提交，避免一帧内多次重算整块画布。
 */
function onPointerMove(event: PointerEvent): void {
  pendingMove = {
    clientX: event.clientX,
    clientY: event.clientY,
    shiftKey: event.shiftKey,
    pointerId: event.pointerId,
  }
  if (moveFrame === null) moveFrame = requestAnimationFrame(flushPointerMove)
}

/** 结束拖拽前必须把最后一帧补上，否则会丢掉最后一点位移。 */
function flushPointerMove(): void {
  if (moveFrame !== null) {
    cancelAnimationFrame(moveFrame)
    moveFrame = null
  }
  const move = pendingMove
  pendingMove = null
  if (!move) return
  applyPointerMove(move)
}

function applyPointerMove(move: PointerSnapshot): void {
  const screen = clientToScreenXY(move.clientX, move.clientY)
  updateInsertPointPreview(move.clientX, move.clientY)
  // 只有需要「跟随指针的预览」时才记录世界坐标：
  // 否则每次移动都会更新响应式状态，让整块画布白重渲染一次。
  const world = screenToWorld(screen, props.viewport)
  if (props.mode === 'connect' && props.connectStartId) {
    // 连接模式也要吸附：优先节点 / 连线，线条不同域不参与。
    const candidate = resolveSnap(world)
    publishSnap(candidate)
    hoverWorld.value =
      candidate && candidate.target !== 'line' ? candidate.point : world
  } else if (lineDraftMode.value && bezierHandlePending.value) {
    // Tangent adjustment is hover-only, so every left drag can pan the canvas.
    publishSnap(null)
    hoverWorld.value = world
    alignmentGuides.value = []
  } else if (lineDraftMode.value) {
    // 线条与测量共用同一套吸附：预览线终点也落在吸附点上，做到所见即所得。
    const candidate = resolveSnap(world)
    publishSnap(candidate)
    if (props.lineDraft.length > 0) {
      const aligned = alignFeaturePoints(
        candidate?.point ?? world,
        [{ x: 0, y: 0 }],
        [...pathAlignmentTargets(), ...props.lineDraft],
        8 / Math.max(props.viewport.k, 0.01),
        props.alignmentOn && !props.ctrlHeld,
      )
      alignmentGuides.value = props.alignmentOn ? aligned.guides : []
      hoverWorld.value = aligned.point
    } else if (hoverWorld.value !== null) {
      // 草稿结束后清掉旧指针位置，避免下一条线首帧预览到上一条线的位置。
      hoverWorld.value = null
      alignmentGuides.value = []
    }
  } else if (props.mode === 'measure') {
    updateMeasureSnap(world)
  }

  const current = drag.value
  if (!current || current.pointerId !== move.pointerId) return

  if (current.kind === 'junction') {
    if (!current.started) {
      if (distance(screen, current.start) <= 2) return
      current.started = true
      emit('junction-drag-start', current.domain, current.ownerId, current.junctionId)
    }
    {
      const world = screenToWorld(screen, props.viewport)
      emit(
        'junction-drag-move',
        current.domain,
        current.ownerId,
        current.junctionId,
        roundCoord(world.x),
        roundCoord(world.y),
      )
    }
    return
  }

  if (current.kind === 'marquee') {
    current.currentScreen = screen
    if (distance(screen, current.startScreen) > 3) current.started = true
    return
  }

  if (current.kind === 'pan') {
    if (distance(screen, current.start) > 2) current.moved = true
    if (!current.moved) return
    alignmentGuides.value = []
    snapPreview.value = null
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
    const proposed = {
      x: roundCoord(world.x - current.offset.x),
      y: roundCoord(world.y - current.offset.y),
    }
    const movingFeatures = nodeAlignmentPoints(current.startNode).map((point) => ({
      x: point.x - current.startNode.x,
      y: point.y - current.startNode.y,
    }))
    const alignment = alignFeaturePoints(
      proposed,
      movingFeatures,
      nodeAlignmentTargets(current.nodeId),
      8 / Math.max(props.viewport.k, 0.01),
      props.alignmentOn && !props.ctrlHeld,
    )
    alignmentGuides.value = alignment.guides
    emit(
      'node-drag-move',
      current.nodeId,
      alignment.point.x,
      alignment.point.y,
    )
    return
  }

  if (current.kind === 'resize') {
    if (!current.started) {
      if (distance(screen, current.start) <= 2) return
      current.started = true
      emit('resize-node-start', current.nodeId)
    }
    const node = nodeMap.value.get(current.nodeId)
    if (!node) return
    const world = screenToWorld(screen, props.viewport)
    const frame = resizeNodeFrame(
      current.startNode,
      current.handle,
      current.startWorld,
      world,
      current.startWidth,
      current.startHeight,
      move.shiftKey,
    )
    emit(
      'resize-node-move',
      current.nodeId,
      roundCoord(frame.center.x),
      roundCoord(frame.center.y),
      roundCoord(frame.width),
      roundCoord(frame.height),
    )
    return
  }

  if (current.kind === 'group-resize') {
    if (!current.started) {
      if (distance(screen, current.start) <= 2) return
      current.started = true
      emit('resize-group-start')
    }
    const world = screenToWorld(screen, props.viewport)
    const transform = groupResizeTransform(
      current.handle,
      world,
      current.startWorld,
      current.bounds,
      current.minScale,
    )
    emit(
      'resize-group-move',
      transform.scale,
      roundCoord(transform.anchor.x),
      roundCoord(transform.anchor.y),
    )
    return
  }

  if (current.kind === 'line-endpoint') {
    if (!current.started) {
      if (distance(screen, current.start) <= 2) return
      current.started = true
      emit('line-drag-start', current.lineId)
    }
    const world = screenToWorld(screen, props.viewport)
    // 线条端点拖动与测量端点拖动同源：同一套吸附、同一套「内部不强制取中心」。
    const ownJunction = junctionIdForLine(current.lineId)
    const candidate = resolveSnap(
      world,
      false,
      new Set([current.lineId]),
      ownJunction ? new Set([ownJunction]) : undefined,
    )
    publishSnap(candidate)
    const target = candidate
      ? candidate.point
      : { x: world.x - current.offset.x, y: world.y - current.offset.y }
    emit(
      'line-endpoint-move',
      current.lineId,
      current.end,
      roundCoord(target.x),
      roundCoord(target.y),
    )
    return
  }

  if (current.kind === 'line-width') {
    if (!current.started) {
      if (distance(screen, current.start) <= 2) return
      current.started = true
      emit('line-drag-start', current.lineId)
    }
    const world = screenToWorld(screen, props.viewport)
    const signed = signedDistanceToLine(world, current.from, current.to)
    // 只在初始那一侧计粗细；越过直线后钳到最细，绝不反向变粗。
    const magnitude = Math.max(0, signed * current.side - current.excess)
    emit('line-width-move', current.lineId, roundCoord(Math.max(1, magnitude * 2)))
    return
  }

  if (current.kind === 'line-move') {
    if (!current.started) {
      if (distance(screen, current.start) <= 2) return
      current.started = true
      emit('line-move-start', current.lineId)
    }
    const world = screenToWorld(screen, props.viewport)
    emit(
      'line-move',
      current.lineId,
      roundCoord(world.x - current.offset.x),
      roundCoord(world.y - current.offset.y),
    )
    return
  }

  if (current.kind === 'measurement-label') {
    if (!current.started) {
      if (distance(screen, current.start) <= 2) return
      current.started = true
      emit('measurement-label-start', current.measurementId)
    }
    const world = screenToWorld(screen, props.viewport)
    emit(
      'measurement-label-move',
      current.measurementId,
      roundCoord(world.x - current.defaultPos.x),
      roundCoord(world.y - current.defaultPos.y),
    )
    return
  }
  if (current.kind === 'area-point') {
    if (!current.started) {
      if (distance(screen, current.start) <= 2) return
      current.started = true
      emit('area-point-start', current.nodeId)
    }
    const target = screenToWorld(screen, props.viewport)
    emit(
      'area-point-move',
      current.nodeId,
      current.index,
      roundCoord(target.x - current.offset.x),
      roundCoord(target.y - current.offset.y),
    )
    return
  }

  if (current.kind === 'measurement-point') {
    if (!current.started) {
      if (distance(screen, current.start) <= 2) return
      current.started = true
      emit('measurement-point-start', current.measurementId)
    }
    const world = screenToWorld(screen, props.viewport)
    // 拖动端点也参与吸附；但不用「进入节点即取中心」，否则节点内部寸步难行。
    const candidate = resolveSnap(world, false)
    publishSnap(candidate)
    const target = candidate
      ? candidate.point
      : { x: world.x - current.offset.x, y: world.y - current.offset.y }
    emit(
      'measurement-point-move',
      current.measurementId,
      current.index,
      current.mode,
      roundCoord(target.x),
      roundCoord(target.y),
    )
    return
  }

  if (current.kind === 'measurement-rotate') {
    if (!current.started) {
      if (distance(screen, current.start) <= 2) return
      current.started = true
      emit('measurement-rotate-start', current.measurementId)
    }
    const world = screenToWorld(screen, props.viewport)
    const angle = Math.atan2(
      world.y - current.center.y,
      world.x - current.center.x,
    )
    emit(
      'measurement-rotate-move',
      current.measurementId,
      roundCoord(((angle - current.startAngle) * 180) / Math.PI),
    )
    return
  }

  if (current.kind === 'rotate') {
    if (!current.started) {
      if (distance(screen, current.start) <= 2) return
      current.started = true
      if (current.target === 'node') emit('node-rotate-start', current.id ?? '')
      else if (current.target === 'line') emit('line-rotate-start', current.id ?? '')
      else if (current.target === 'edge') emit('edge-rotate-start', current.id ?? '')
      else if (current.target === 'group') emit('group-rotate-start')
      else emit('background-rotate-start')
    }
    const world = screenToWorld(screen, props.viewport)
    const angle = Math.atan2(world.y - current.center.y, world.x - current.center.x)
    const delta = ((angle - current.startAngle) * 180) / Math.PI
    const rotation = current.baseRotation + delta
    if (current.target === 'node') {
      emit('node-rotate-move', current.id ?? '', roundCoord(rotation))
    } else if (current.target === 'line') {
      emit('line-rotate-move', current.id ?? '', roundCoord(delta))
    } else if (current.target === 'edge') {
      emit('edge-rotate-move', current.id ?? '', roundCoord(delta))
    } else if (current.target === 'group') {
      emit('group-rotate-move', roundCoord(delta))
    } else {
      emit('background-rotate-move', roundCoord(rotation))
    }
    return
  }

  if (current.kind === 'bg-move') {
    if (!current.started) {
      if (distance(screen, current.start) <= 2) return
      current.started = true
    }
    const world = screenToWorld(screen, props.viewport)
    emit(
      'background-move',
      roundCoord(current.origin.x + world.x - current.startWorld.x),
      roundCoord(current.origin.y + world.y - current.startWorld.y),
    )
    return
  }

  if (current.kind === 'bg-resize') {
    if (!current.started) {
      if (distance(screen, current.start) <= 2) return
      current.started = true
      emit('background-resize-start')
    }
    const world = screenToWorld(screen, props.viewport)
    const frame = resizeBackgroundFrame(
      current.handle,
      world,
      current.startWorld,
      current.startWidth,
      current.startHeight,
      current.center,
      current.rotation,
      move.shiftKey,
    )
    emit(
      'background-resize-move',
      roundCoord(frame.x),
      roundCoord(frame.y),
      roundCoord(frame.width),
      roundCoord(frame.height),
    )
    return
  }

  if (current.kind === 'text') {
    if (!current.started) {
      if (distance(screen, current.start) <= 2) return
      current.started = true
      emit('text-drag-start', current.target, current.id, current.textKey)
    }
    const world = screenToWorld(screen, props.viewport)
    emit(
      'text-drag-move',
      current.target,
      current.id,
      current.textKey,
      roundCoord(current.startOffset.x + world.x - current.startWorld.x),
      roundCoord(current.startOffset.y + world.y - current.startWorld.y),
    )
    return
  }

  if (current.kind === 'bezier-anchor') {
    if (!current.started) {
      if (distance(screen, current.start) <= 2) return
      current.started = true
      emit('bezier-anchor-drag-start', current.target, current.id, current.index)
    }
    emit(
      'bezier-anchor-drag-move',
      current.target,
      current.id,
      current.index,
      roundCoord(world.x - current.offset.x),
      roundCoord(world.y - current.offset.y),
    )
    return
  }

  if (current.kind !== 'control') return

  if (!current.started) {
    if (distance(screen, current.start) <= 2) return
    current.started = true
    if (current.target === 'edge') {
      emit('control-drag-start', current.id, current.index)
    } else {
      emit('line-control-drag-start', current.id, current.index)
    }
  }
  // 复用函数开头的 world，避免重复声明
  if (current.target === 'edge') {
    emit(
      'control-drag-move',
      current.id,
      current.index,
      roundCoord(world.x - current.offset.x),
      roundCoord(world.y - current.offset.y),
    )
  } else {
    emit(
      'line-control-drag-move',
      current.id,
      current.index,
      roundCoord(world.x - current.offset.x),
      roundCoord(world.y - current.offset.y),
    )
  }
}

function finishDrag(event: PointerEvent, cancelled: boolean): void {
  const current = drag.value
  if (!current || current.pointerId !== event.pointerId) return
  // 把最后一帧还没提交的位移补上，避免松手时丢掉末尾几个像素。
  flushPointerMove()
  drag.value = null
  alignmentGuides.value = []
  // 拖拽结束后吸附标记没有意义，立刻收起。
  snapPreview.value = null
  release(event.pointerId)
  completeDrag(current, cancelled)
}

/** 结束一个拖拽状态；第二指落下时也会用到（cancelled=true 不触发点击/新建）。 */
function completeDrag(current: DragState, cancelled: boolean): void {
  if (cancelled && current.kind !== 'pan' && current.kind !== 'marquee') {
    emit('cancel-drag')
    return
  }
  if (current.kind === 'pan') {
    if (!cancelled && !current.moved) {
      if (current.clickAction?.kind === 'line-branch') {
        emit(
          'start-branch-at-line-point',
          current.clickAction.lineId,
          current.clickAction.junctionId,
        )
        return
      }
      // 连接模式：优先吸附到节点；否则按吸附点（可能是连线上的位置）提交。
      if (current.place && props.mode === 'connect' && !props.branchDrawing) {
        if (!props.connectStartId) {
          emit('cancel-connect')
          return
        }
        const candidate = resolveSnap(current.world)
        if (candidate?.target === 'node') {
          emit('connect-node', candidate.targetId)
          return
        }
        const point =
          candidate && candidate.target !== 'line'
            ? candidate.point
            : current.world
        emit('connect-point', roundCoord(point.x), roundCoord(point.y))
        return
      }
      // 线条 / 面模式：空白单击永远作为“一个点”，不因当前有选中而变成取消选中。
      if (current.place && lineDraftMode.value) {
        if (bezierHandlePending.value) {
          emit('add-line', roundCoord(current.world.x), roundCoord(current.world.y))
          return
        }
        const point = snapPointFor(current.world)
        emit('add-line', roundCoord(point.x), roundCoord(point.y))
        return
      }
      if (current.place && props.mode === 'select') {
        // 底图编辑态不再算「有选中」：它是模式开关，不该被空白点击关掉。
        const action = resolveEmptyClick(
          props.createOnEmpty,
          !isSelectionEmpty(props.selection),
        )
        if (action === 'create') {
          // 编辑模式开：每次空白单击都新建节点；拖动仍然只平移画布。
          emit('add-node', roundCoord(current.world.x), roundCoord(current.world.y))
        } else if (action === 'deselect') {
          emit('clear-selection')
        }
      } else if (current.button === 1) {
        emit('clear-selection')
      }
    }
    return
  }
  if (current.kind === 'marquee') {
    if (!cancelled && !current.started) {
      // 空白处右键单击（没有拖动成框选）：回到几何编辑模式，并取消当前选择。
      emit('enter-edit')
      if (!isSelectionEmpty(props.selection)) emit('clear-selection')
      return
    }
    if (!cancelled && current.started) {
      const a = screenToWorld(current.startScreen, props.viewport)
      const b = screenToWorld(current.currentScreen, props.viewport)
      const minX = Math.min(a.x, b.x)
      const maxX = Math.max(a.x, b.x)
      const minY = Math.min(a.y, b.y)
      const maxY = Math.max(a.y, b.y)
      if (props.candidateMode) {
        if (!props.showCandidates) {
          emit('select-candidates', [], false)
          return
        }
        const ids = props.candidates
          .filter((candidate) => {
            let x0 = Number.POSITIVE_INFINITY
            let y0 = Number.POSITIVE_INFINITY
            let x1 = Number.NEGATIVE_INFINITY
            let y1 = Number.NEGATIVE_INFINITY
            for (const point of candidate.worldPoints) {
              x0 = Math.min(x0, point.x)
              y0 = Math.min(y0, point.y)
              x1 = Math.max(x1, point.x)
              y1 = Math.max(y1, point.y)
            }
            return x1 >= minX && x0 <= maxX && y1 >= minY && y0 <= maxY
          })
          .map((candidate) => candidate.id)
        emit('select-candidates', ids, current.additive)
        return
      }
      const result = boxSelect(props.doc, {
        minX,
        maxX,
        minY,
        maxY,
      }, { mode: props.mode === 'measure' ? 'measurements' : 'objects' })
      // 框里有什么就选中什么；测量模式只选测量标注。
      emit(
        'select-mixed',
        result.nodes,
        result.lines,
        result.edges,
        result.measurements,
        current.additive,
      )
    }
    return
  }
  if (current.kind === 'node') {
    if (current.started) emit('node-drag-end')
    return
  }
  if (current.kind === 'area-point') {
    if (current.started) emit('area-point-end')
    return
  }
  if (current.kind === 'resize') {
    if (current.started) emit('resize-node-end')
    return
  }
  if (current.kind === 'group-resize') {
    if (current.started) emit('resize-group-end')
    return
  }
  if (current.kind === 'line-endpoint' || current.kind === 'line-width') {
    if (current.started) emit('line-drag-end')
    return
  }
  if (current.kind === 'line-move') {
    if (current.started) emit('line-move-end')
    return
  }
  if (current.kind === 'text') {
    if (current.started) emit('text-drag-end')
    return
  }
  if (current.kind === 'measurement-label') {
    if (current.started) emit('measurement-label-end')
    return
  }
  if (current.kind === 'measurement-point') {
    if (current.started) emit('measurement-point-end')
    return
  }
  if (current.kind === 'measurement-rotate') {
    if (current.started) emit('measurement-rotate-end')
    return
  }
  if (current.kind === 'rotate') {
    if (current.started) {
      if (current.target === 'node') emit('node-rotate-end')
      else if (current.target === 'line') emit('line-rotate-end')
      else if (current.target === 'edge') emit('edge-rotate-end')
      else if (current.target === 'group') emit('group-rotate-end')
      else emit('background-rotate-end')
    }
    return
  }
  if (current.kind === 'bg-resize') {
    if (current.started) emit('background-resize-end')
    return
  }
  if (current.kind === 'bg-move') {
    if (current.started) emit('background-move-end')
    return
  }
  if (current.kind === 'control') {
    if (current.started) {
      if (current.target === 'edge') emit('control-drag-end')
      else emit('line-control-drag-end')
    }
    return
  }
  if (current.kind === 'bezier-anchor') {
    if (current.started) emit('bezier-anchor-drag-end')
    return
  }
  if (current.kind === 'junction') {
    if (current.started) emit('junction-drag-end')
    return
  }
}

function onPointerUp(event: PointerEvent): void {
  finishDrag(event, false)
}

function onPointerCancel(event: PointerEvent): void {
  finishDrag(event, true)
}

/** 双击闭合多段线 / 面；贝塞尔双击被保留为逐步确认手势。 */
function onDoubleClick(event: MouseEvent): void {
  if (!draftActive.value) return
  event.preventDefault()
  // Bézier uses successive clicks to confirm tangent handles; right-click finishes it.
  if (props.mode === 'line' && props.lineDraftRouteType === 'bezier') return
  if (props.mode === 'area') {
    emit('finish-line')
    return
  }
  emit('close-line')
}

/** 双指手势结束后，剩余手指抬起前不再开始新的单指拖拽。 */
let suppressTouchDrag = false

function touchPoints(): Point[] {
  return [...touchPointers.values()]
}

function startPinchGesture(): void {
  const points = touchPoints()
  if (points.length < 2) return
  const [a, b] = points
  pinch.value = {
    startViewport: { ...props.viewport },
    startMid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    startDistance: Math.max(distance(a, b), 0.001),
    active: true,
  }
}

/** capture 阶段登记触摸指针；第二指落下立即结束当前单指拖拽并进入手势。 */
function onPointerDownCapture(event: PointerEvent): void {
  if (event.pointerType !== 'touch') return
  touchPointers.set(event.pointerId, clientToScreen(event))

  if (suppressTouchDrag && !pinch.value) {
    // 手势刚结束，最后几根手指还在屏幕上：吞掉，避免误触拖拽。
    event.stopPropagation()
    event.preventDefault()
    return
  }

  if (touchPointers.size < 2 || pinch.value) return
  event.stopPropagation()
  event.preventDefault()
  // 结束当前单指拖拽（当作取消：不产生点击/新建节点）。
  const current = drag.value
  if (current) {
    // 先补上最后一帧位移，避免手指切换瞬间丢掉位置。
    flushPointerMove()
    drag.value = null
    release(current.pointerId)
    completeDrag(current, true)
  }
  startPinchGesture()
}

function onPointerMoveCapture(event: PointerEvent): void {
  if (event.pointerType !== 'touch' || !touchPointers.has(event.pointerId)) return
  touchPointers.set(event.pointerId, clientToScreen(event))
  if (!pinch.value || touchPointers.size < 2) return
  event.stopPropagation()
  event.preventDefault()
  const points = touchPoints()
  const [a, b] = points
  emit(
    'update:viewport',
    pinchViewport(
      pinch.value.startViewport,
      pinch.value.startMid,
      pinch.value.startDistance,
      { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      distance(a, b),
    ),
  )
}

function onPointerUpCapture(event: PointerEvent): void {
  if (event.pointerType !== 'touch' || !touchPointers.has(event.pointerId)) return
  touchPointers.delete(event.pointerId)
  if (!pinch.value) {
    if (touchPointers.size === 0) suppressTouchDrag = false
    return
  }
  event.stopPropagation()
  event.preventDefault()
  if (touchPointers.size < 2) {
    pinch.value = null
    suppressTouchDrag = touchPointers.size > 0
  }
}

function onPointerLeave(): void {
  if (!drag.value) {
    hoverWorld.value = null
    snapPreview.value = null
  }
  insertPointPreview.value = null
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
  const bounds = mapContentBounds(props.doc, props.background)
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
  if (moveFrame !== null) {
    cancelAnimationFrame(moveFrame)
    moveFrame = null
  }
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
      @pointerdown.capture="onPointerDownCapture"
      @pointermove="onPointerMove"
      @pointermove.capture="onPointerMoveCapture"
      @pointerup="onPointerUp"
      @pointerup.capture="onPointerUpCapture"
      @pointercancel="onPointerCancel"
      @pointercancel.capture="onPointerUpCapture"
      @pointerleave="onPointerLeave"
      @wheel.prevent="onWheel"
      @dblclick="onDoubleClick"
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

      <g v-if="alignmentGuides.length" class="alignment-guides">
        <g
          v-for="guide in alignmentGuides"
          :key="`${guide.axis}-${guide.from.x}-${guide.from.y}-${guide.to.x}-${guide.to.y}`"
        >
          <line
            :x1="worldToScreen(guide.from, viewport).x"
            :y1="worldToScreen(guide.from, viewport).y"
            :x2="worldToScreen(guide.to, viewport).x"
            :y2="worldToScreen(guide.to, viewport).y"
          />
          <circle
            class="alignment-guide-point"
            :cx="worldToScreen(guide.from, viewport).x"
            :cy="worldToScreen(guide.from, viewport).y"
            r="2.5"
          />
          <circle
            class="alignment-guide-point"
            :cx="worldToScreen(guide.to, viewport).x"
            :cy="worldToScreen(guide.to, viewport).y"
            r="2.5"
          />
        </g>
      </g>

      <g
        v-if="background"
        class="bg-layer"
        :class="{ editable: backgroundEditing }"
        :transform="`translate(${viewport.x} ${viewport.y}) scale(${viewport.k})`"
      >
        <g :transform="`translate(${background.x ?? 0} ${background.y ?? 0})`">
          <g
            :transform="`rotate(${background.rotation ?? 0} ${background.width / 2} ${background.height / 2})`"
          >
            <image
              class="bg-image"
              :href="background.dataUrl"
              x="0"
              y="0"
              :width="background.width"
              :height="background.height"
              :opacity="background.opacity ?? 1"
              preserveAspectRatio="none"
              :style="{
                filter: `saturate(${background.saturation ?? 100}%)`,
                imageRendering: background.pixelated ? 'pixelated' : 'auto',
              }"
              @pointerdown="onBackgroundMoveDown"
            />
          </g>
        </g>
      </g>

      <g
        v-if="showCandidates && candidates.length"
        class="candidate-layer"
        :transform="`translate(${viewport.x} ${viewport.y}) scale(${viewport.k})`"
      >
        <g
          v-for="candidate in candidates"
          :key="candidate.id"
          class="candidate-shape"
          :class="[
            `candidate-${candidate.visualClass}`,
            { selected: selectedCandidateIds.includes(candidate.id) },
          ]"
          @pointerdown="onCandidateDown($event, candidate.id)"
        >
          <polyline
            v-if="candidate.visualClass === 'path'"
            :points="candidate.worldPoints.map((p) => `${p.x},${p.y}`).join(' ')"
            fill="none"
            stroke="#111827"
            :stroke-width="
              (selectedCandidateIds.includes(candidate.id) ? 3.5 : 2) /
              viewport.k
            "
            stroke-dasharray="6 4"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
          <polygon
            v-else
            :points="candidate.worldPoints.map((p) => `${p.x},${p.y}`).join(' ')"
            fill="rgba(255, 255, 255, 0.8)"
            stroke="#111827"
            :stroke-width="
              (selectedCandidateIds.includes(candidate.id) ? 3.5 : 2) /
              viewport.k
            "
            stroke-dasharray="6 4"
            stroke-linejoin="round"
          />
        </g>
      </g>

      <g class="edges">
        <g v-for="view in edgeViews" :key="view.edge.id">
          <path
            class="edge-hit"
            :d="view.d"
            :stroke-width="Math.max(view.width * viewport.k + 10, 16)"
            @pointerdown="onEdgeDown($event, view.edge)"
          />
          <path
            class="edge-line"
            :data-edge-id="view.edge.id"
            :class="{ selected: selectedEdgeSet.has(view.edge.id) }"
            :d="view.d"
            :style="{
              '--edge-color': view.color,
              strokeWidth: `${Math.max(view.width * viewport.k, 0.5)}px`,
              opacity: view.opacity,
              strokeDasharray: view.dashArray ?? undefined,
            }"
          />
          <LineCapMark
            :cap="view.edge.startCap ?? 'none'"
            :x="view.startCapPoint.x"
            :y="view.startCapPoint.y"
            :angle="view.startAngle"
            :size="view.capSize"
            :color="view.color"
            :arrow-style="view.edge.arrowStyle ?? 'triangle'"
            :stroke-width="view.width * viewport.k"
          />
          <LineCapMark
            :cap="
              view.edge.endCap ??
              (view.edge.directed ? 'arrow' : 'none')
            "
            :x="view.endCapPoint.x"
            :y="view.endCapPoint.y"
            :angle="view.endAngle"
            :size="view.capSize"
            :color="view.color"
            :arrow-style="view.edge.arrowStyle ?? 'triangle'"
            :stroke-width="view.width * viewport.k"
          />
        </g>
      </g>

      <g class="lines">
        <g
          v-for="view in lineViews"
          :key="view.line.id"
          class="line"
          :class="{ selected: selectedLineSet.has(view.line.id) }"
          @pointerdown="onLineDown($event, view.line)"
        >
          <path
            class="line-hit"
            :d="view.d"
            :stroke-width="Math.max(view.width + 8, 14)"
          />
          <path
            class="line-body"
            :data-line-id="view.line.id"
            :d="view.d"
            :style="{
              '--line-color': view.color,
              strokeWidth: `${Math.max(view.width, 0.5)}px`,
              opacity: view.opacity,
              strokeDasharray: view.dashArray ?? undefined,
            }"
          />
          <LineCapMark
            :cap="view.line.startCap ?? 'none'"
            :x="view.start.x"
            :y="view.start.y"
            :angle="view.startAngle"
            :size="view.capSize"
            :color="view.color"
            :arrow-style="view.line.arrowStyle ?? 'triangle'"
            :stroke-width="view.width"
          />
          <LineCapMark
            :cap="view.line.endCap ?? 'none'"
            :x="view.end.x"
            :y="view.end.y"
            :angle="view.endAngle"
            :size="view.capSize"
            :color="view.color"
            :arrow-style="view.line.arrowStyle ?? 'triangle'"
            :stroke-width="view.width"
          />
        </g>
      </g>

      <!-- 线条文字：折线每段一个，其他路线整条一个 -->
      <g class="line-texts">
        <text
          v-for="item in lineTextView"
          :key="item.key"
          class="map-text"
          :class="{ selected: item.selected }"
          :x="item.x"
          :y="item.y"
          text-anchor="middle"
          dominant-baseline="central"
          :font-size="item.size"
          :font-weight="item.weight"
          :stroke-width="item.haloWidth"
          :fill="item.fill"
          :stroke="item.halo"
          @pointerdown="onTextDown($event, item.target, item.id, item.textKey)"
        >
          {{ item.text }}
        </text>
      </g>

      <g v-if="lineJunctions.length" class="junction-layer line-junction-layer">
        <g
          v-for="junction in lineJunctions"
          :key="junction.id"
          class="junction-marker"
          :class="{
            interactive: mode === 'line',
            draggable: mode === 'select' && editActive,
          }"
          :transform="`translate(${junction.screen.x} ${junction.screen.y})`"
          @pointerdown.stop.prevent="onLineJunctionDown($event, junction)"
        >
          <title>线条连接点</title>
          <circle class="junction-hit" :r="junction.radius + 6" />
          <circle
            class="junction-ring"
            :r="junction.radius"
            :style="{ stroke: junction.color }"
          />
          <circle
            class="junction-core"
            :r="Math.max(2.5, junction.radius * 0.32)"
            :style="{ fill: junction.color }"
          />
        </g>
      </g>

      <g v-if="topologyJunctions.length" class="junction-layer">
        <g
          v-for="junction in topologyJunctions"
          :key="junction.id"
          class="junction-marker"
          :class="{
            interactive: mode === 'connect',
            draggable: mode === 'select' && editActive,
          }"
          :transform="`translate(${junction.screen.x} ${junction.screen.y})`"
          @pointerdown.stop.prevent="onJunctionDown($event, junction)"
        >
          <title>
            拓扑连接点 · {{ junction.edgeIds.length }} 条连线
          </title>
          <circle class="junction-hit" :r="junction.radius + 6" />
          <circle
            class="junction-ring"
            :r="junction.radius"
            :style="{ stroke: junction.color }"
          />
          <circle
            class="junction-core"
            :r="Math.max(2.5, junction.radius * 0.32)"
            :style="{ fill: junction.color }"
          />
        </g>
      </g>

      <g class="nodes">
        <g
          v-for="view in nodeViews"
          :key="view.node.id"
          class="node"
          :class="{
            selected: selectedNodeSet.has(view.node.id),
            'connect-source': view.node.id === connectStartId,
            hovered: view.node.id === hoveredNodeId,
            'area-node': view.isPolygon,
          }"
          :transform="
            view.isPolygon
              ? undefined
              : `translate(${view.x} ${view.y}) rotate(${view.rotation})`
          "
          @pointerdown="onNodeDown($event, view.node)"
          @pointerenter="hoveredNodeId = view.node.id"
          @pointerleave="hoveredNodeId = null"
        >
          <title>
            {{ view.node.label || '未命名' }}
            <template v-if="view.node.name"> · {{ view.node.name }}</template>
          </title>
          <rect
            v-if="
              !view.isPolygon &&
              (selectedNodeSet.has(view.node.id) ||
                view.node.id === connectStartId)
            "
            class="node-selection-ring"
            :x="-(view.w / 2) - 7"
            :y="-(view.h / 2) - 7"
            :width="view.w + 14"
            :height="view.h + 14"
          />
          <polygon
            v-if="view.isPolygon"
            class="node-body"
            :points="view.areaPoints"
            :style="view.bodyStyle"
          />
          <circle
            v-else-if="view.shape === 'circle'"
            class="node-body"
            :r="view.w / 2"
            :style="view.bodyStyle"
          />
          <rect
            v-else-if="view.shape === 'rect'"
            class="node-body"
            :x="-(view.w / 2)"
            :y="-(view.h / 2)"
            :width="view.w"
            :height="view.h"
            :style="view.bodyStyle"
          />
          <ellipse
            v-else-if="view.shape === 'ellipse'"
            class="node-body"
            :rx="view.w / 2"
            :ry="view.h / 2"
            :style="view.bodyStyle"
          />
          <path
            v-else
            class="node-body"
            :d="view.pathD ?? ''"
            :style="view.bodyStyle"
          />
          <g
            v-if="
              view.resizeMode === 'vertices' &&
              selectedNodeSet.has(view.node.id) &&
              singleGeometrySelection &&
              mode === 'select' &&
              !draftActive
            "
            class="area-overlay"
          >
            <polygon class="area-selection-ring" :points="view.areaPoints" />
            <g class="area-point-handles">
              <circle
                v-for="handle in view.areaPointViews"
                :key="`area-point-${view.node.id}-${handle.index}`"
                class="area-point-hit"
                :cx="handle.point.x"
                :cy="handle.point.y"
                r="11"
                @pointerdown="
                  startAreaPointDrag($event, view.node, handle.index, view.node.points![handle.index])
                "
              />
              <circle
                v-for="handle in view.areaPointViews"
                :key="`area-point-dot-${view.node.id}-${handle.index}`"
                class="area-point-dot"
                :cx="handle.point.x"
                :cy="handle.point.y"
                r="4"
                pointer-events="none"
              />
            </g>
          </g>
        </g>
      </g>

      <!-- 节点文字：独立图层（不随节点旋转），字号按地图坐标随缩放变化 -->
      <g class="node-texts">
        <text
          v-for="item in nodeTextView"
          :key="item.key"
          class="map-text"
          :class="{ selected: item.selected }"
          :x="item.x"
          :y="item.y"
          text-anchor="middle"
          dominant-baseline="central"
          :font-size="item.size"
          :font-weight="item.weight"
          :stroke-width="item.haloWidth"
          :fill="item.fill"
          :stroke="item.halo"
          @pointerdown="onTextDown($event, item.target, item.id, item.textKey)"
        >
          {{ item.text }}
        </text>
      </g>

      <g v-if="selectedPathOutlines.length" class="selection-overlay paths">
        <path
          v-for="outline in selectedPathOutlines"
          :key="outline.key"
          class="selection-path-outline"
          :d="outline.d"
          :style="{ strokeWidth: `${Math.max(outline.width + 7, 11)}px` }"
        />
      </g>

      <g v-if="selectedResize" class="resize-overlay">
        <rect
          class="resize-bbox"
          :x="selectedResize.x - selectedResize.w / 2"
          :y="selectedResize.y - selectedResize.h / 2"
          :width="selectedResize.w"
          :height="selectedResize.h"
          :transform="`rotate(${selectedResize.rotation} ${selectedResize.x} ${selectedResize.y})`"
        />
        <g
          v-for="handle in selectedResize.handles"
          :key="handle.key"
          class="resize-handle"
          :class="`cursor-${HANDLE_CURSORS[handle.key]}`"
          :style="{ cursor: HANDLE_CURSORS[handle.key] }"
          @pointerdown="
            onResizeDown($event, selectedResize.node, handle.key)
          "
        >
          <rect
            class="resize-handle-hit"
            :x="selectedResize.x + handle.x - 11"
            :y="selectedResize.y + handle.y - 11"
            width="22"
            height="22"
          />
          <rect
            class="resize-handle-dot"
            :x="selectedResize.x + handle.x - 5"
            :y="selectedResize.y + handle.y - 5"
            width="10"
            height="10"
            rx="2"
          />
        </g>
      </g>

      <g v-if="selectedGroupResize" class="resize-overlay group">
        <rect
          class="resize-bbox"
          :x="selectedGroupResize.box.x"
          :y="selectedGroupResize.box.y"
          :width="selectedGroupResize.box.width"
          :height="selectedGroupResize.box.height"
        />
        <g
          v-for="handle in selectedGroupResize.handles"
          :key="`group-${handle.key}`"
          class="resize-handle"
          :style="{ cursor: HANDLE_CURSORS[handle.key] }"
          @pointerdown="onGroupResizeDown($event, handle.key)"
        >
          <rect
            class="resize-handle-hit"
            :x="handle.x - 11"
            :y="handle.y - 11"
            width="22"
            height="22"
          />
          <rect
            class="resize-handle-dot"
            :x="handle.x - 5"
            :y="handle.y - 5"
            width="10"
            height="10"
            rx="2"
          />
        </g>
        <g
          class="rotate-marker"
          :transform="`translate(${selectedGroupResize.rotateHandle.x} ${selectedGroupResize.rotateHandle.y})`"
          @pointerdown="
            onRotateDown(
              $event,
              'group',
              undefined,
              selectedGroupResize.centerWorld,
              0,
            )
          "
        >
          <title>旋转整个选择</title>
          <circle class="rotate-marker-hit" r="11" />
          <circle class="rotate-marker-dot" r="6" />
          <path class="rotate-marker-icon" d="M -3 -2 A 3.5 3.5 0 1 1 3 2" />
        </g>
      </g>

      <g v-if="lineHandles" class="line-handles">
        <rect
          class="line-handle-dot"
          :x="lineHandles.start.x - 5"
          :y="lineHandles.start.y - 5"
          width="10"
          height="10"
          rx="2"
          @pointerdown="onLineEndpointDown($event, lineHandles.line, 'from')"
        />
        <rect
          class="line-handle-dot"
          :x="lineHandles.end.x - 5"
          :y="lineHandles.end.y - 5"
          width="10"
          height="10"
          rx="2"
          @pointerdown="onLineEndpointDown($event, lineHandles.line, 'to')"
        />
        <rect
          class="line-handle-dot width"
          :x="lineHandles.widthHandle.x - 5"
          :y="lineHandles.widthHandle.y - 5"
          width="10"
          height="10"
          rx="2"
          :title="`粗细 ${Math.round(lineHandles.line.width ?? 3)}`"
          @pointerdown="onLineWidthDown($event, lineHandles.line)"
        />
      </g>

      <g v-if="lineControlHandles" class="handles">
        <template v-if="lineControlHandles.line.route.type === 'bezier'">
          <line
            v-for="(guide, index) in lineControlHandles.controlGuides"
            :key="`line-guide-${lineControlHandles.line.id}-${index}`"
            class="control-guide"
            :x1="guide.from.x"
            :y1="guide.from.y"
            :x2="guide.to.x"
            :y2="guide.to.y"
          />
        </template>
        <g
          v-for="anchor in lineControlHandles.anchors"
          :key="`line-anchor-${lineControlHandles.line.id}-${anchor.index}`"
          class="bezier-anchor-handle"
          @pointerdown="onBezierAnchorDown($event, 'line', lineControlHandles.line.id, anchor.index, anchor.point)"
        >
          <title>拖动贝塞尔中间锚点（相邻控制点随动）</title>
          <circle class="bezier-anchor-hit" :cx="anchor.point.x" :cy="anchor.point.y" r="11" />
          <rect class="bezier-anchor-dot" :x="anchor.point.x - 5" :y="anchor.point.y - 5" width="10" height="10" rx="1.5" />
        </g>
        <g
          v-for="(point, index) in lineControlHandles.controls"
          :key="`${lineControlHandles.line.id}-${index}`"
          class="control"
          :class="{
            selected:
              selectedRoutePoint?.target === 'line' &&
              selectedRoutePoint.id === lineControlHandles.line.id &&
              selectedRoutePoint.index === index,
          }"
          @pointerdown="onLineControlDown($event, lineControlHandles.line, index)"
        >
          <circle class="control-hit" :cx="point.x" :cy="point.y" r="12" />
          <rect
            v-if="lineControlHandles.line.route.type === 'polyline'"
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

      <g v-if="measurementHandles" class="measurement-handles">
        <rect
          v-for="handle in measurementHandles.points"
          :key="handle.index"
          class="measurement-handle-dot"
          :class="{ vertex: measurementHandles.measurement.type === 'angle' && handle.index === 1 }"
          :x="handle.x - 5"
          :y="handle.y - 5"
          width="10"
          height="10"
          rx="2"
          :title="
            measurementHandles.measurement.type === 'length'
              ? '拖动自由调整长度'
              : handle.index === 1
                ? '拖动移动整个角度'
                : '拖动自由调整端点'
          "
          @pointerdown="
            onMeasurementPointDown(
              $event,
              measurementHandles.measurement,
              handle.index,
            )
          "
        />
      </g>

      <g v-if="measurementRotationHandle" class="rotate-handles">
        <g
          class="rotate-marker"
          :transform="`translate(${measurementRotationHandle.x} ${measurementRotationHandle.y})`"
          @pointerdown="
            onMeasurementRotateDown(
              $event,
              measurementRotationHandle.measurement,
            )
          "
        >
          <title>拖动旋转整个角度</title>
          <circle class="rotate-marker-hit" r="11" />
          <circle class="rotate-marker-dot" r="6" />
          <path class="rotate-marker-icon" d="M -3 -2 A 3.5 3.5 0 1 1 3 2" />
        </g>
      </g>

      <g v-if="nodeRotationHandles" class="rotate-handles">
        <g
          v-for="(handle, index) in nodeRotationHandles"
          :key="`nrot-${index}`"
          class="rotate-marker"
          :transform="`translate(${handle.x} ${handle.y})`"
          @pointerdown="
            onRotateDown($event, 'node', handle.id, handle.center, handle.rotation)
          "
        >
          <circle class="rotate-marker-hit" r="11" />
          <circle class="rotate-marker-dot" r="6" />
          <path class="rotate-marker-icon" d="M -3 -2 A 3.5 3.5 0 1 1 3 2" />
        </g>
      </g>

      <g v-if="lineRotationHandles" class="rotate-handles">
        <g
          v-for="(handle, index) in lineRotationHandles"
          :key="`lrot-${index}`"
          class="rotate-marker"
          :transform="`translate(${handle.x} ${handle.y})`"
          @pointerdown="
            onRotateDown($event, 'line', handle.id, handle.center, 0)
          "
        >
          <circle class="rotate-marker-hit" r="11" />
          <circle class="rotate-marker-dot" r="6" />
          <path class="rotate-marker-icon" d="M -3 -2 A 3.5 3.5 0 1 1 3 2" />
        </g>
      </g>

      <g v-if="edgeRotationHandles" class="rotate-handles">
        <g
          v-for="(handle, index) in edgeRotationHandles"
          :key="`erot-${index}`"
          class="rotate-marker"
          :transform="`translate(${handle.x} ${handle.y})`"
          @pointerdown="
            onRotateDown($event, 'edge', handle.id, handle.center, 0)
          "
        >
          <title>拖动旋转连线路线</title>
          <circle class="rotate-marker-hit" r="11" />
          <circle class="rotate-marker-dot" r="6" />
          <path class="rotate-marker-icon" d="M -3 -2 A 3.5 3.5 0 1 1 3 2" />
        </g>
      </g>

      <g v-if="backgroundHandles" class="bg-handles">
        <g
          v-for="handle in backgroundHandles.resize"
          :key="`bgr-${handle.key}`"
          class="resize-handle"
          :style="{ cursor: HANDLE_CURSORS[handle.key] }"
          @pointerdown="onBackgroundResizeDown($event, handle.key)"
        >
          <rect
            class="resize-handle-hit"
            :x="handle.x - 11"
            :y="handle.y - 11"
            width="22"
            height="22"
          />
          <rect
            class="resize-handle-dot"
            :x="handle.x - 5"
            :y="handle.y - 5"
            width="10"
            height="10"
            rx="2"
          />
        </g>
        <g
          v-for="(handle, index) in backgroundHandles.rotation"
          :key="`bgrot-${index}`"
          class="rotate-marker"
          :transform="`translate(${handle.x} ${handle.y})`"
          @pointerdown="
            onRotateDown(
              $event,
              'background',
              undefined,
              background
                ? {
                    x: (background.x ?? 0) + background.width / 2,
                    y: (background.y ?? 0) + background.height / 2,
                  }
                : { x: 0, y: 0 },
              background?.rotation ?? 0,
            )
          "
        >
          <title>拖动旋转底图</title>
          <circle class="rotate-marker-hit" r="11" />
          <circle class="rotate-marker-dot" r="6" />
          <path class="rotate-marker-icon" d="M -3 -2 A 3.5 3.5 0 1 1 3 2" />
        </g>
      </g>

      <g v-if="showHandles" class="handles">
        <template v-if="showHandles.edge.route.type === 'bezier'">
          <line
            v-for="(guide, index) in showHandles.controlGuides"
            :key="`edge-guide-${showHandles.edge.id}-${index}`"
            class="control-guide"
            :x1="guide.from.x"
            :y1="guide.from.y"
            :x2="guide.to.x"
            :y2="guide.to.y"
          />
        </template>
        <g
          v-for="anchor in showHandles.anchors"
          :key="`edge-anchor-${showHandles.edge.id}-${anchor.index}`"
          class="bezier-anchor-handle"
          @pointerdown="onBezierAnchorDown($event, 'edge', showHandles.edge.id, anchor.index, anchor.point)"
        >
          <title>拖动贝塞尔中间锚点（相邻控制点随动）</title>
          <circle class="bezier-anchor-hit" :cx="anchor.point.x" :cy="anchor.point.y" r="11" />
          <rect class="bezier-anchor-dot" :x="anchor.point.x - 5" :y="anchor.point.y - 5" width="10" height="10" rx="1.5" />
        </g>
        <g
          v-for="(point, index) in showHandles.controls"
          :key="`${showHandles.edge.id}-${index}`"
          class="control"
          :class="{
            selected:
              selectedRoutePoint?.target === 'edge' &&
              selectedRoutePoint.id === showHandles.edge.id &&
              selectedRoutePoint.index === index,
          }"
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

      <g
        v-if="insertPointPreview"
        class="path-insert-marker"
        :transform="`translate(${insertPointPreview.screen.x} ${insertPointPreview.screen.y - 34})`"
      >
        <rect
          class="path-action-bg"
          :x="insertPointPreview.insertable ? -60 : -30"
          y="-13"
          :width="insertPointPreview.insertable ? 120 : 60"
          height="26"
          rx="13"
        />
        <g
          v-if="insertPointPreview.insertable"
          class="path-insert-action"
          @pointerdown.stop.prevent="onInsertPointDown"
        >
          <title>在路径上插入角点</title>
          <rect class="path-action-hit" x="-58" y="-11" width="56" height="22" rx="11" />
          <text class="path-action-text insert" x="-30" y="0">+ 插点</text>
        </g>
        <g
          class="path-branch-action"
          :transform="insertPointPreview.insertable ? undefined : 'translate(-30 0)'"
          @pointerdown.stop.prevent="onBranchAtPath"
        >
          <title>从此处创建分支</title>
          <rect class="path-action-hit" x="2" y="-11" width="56" height="22" rx="11" />
          <text class="path-action-text branch" x="30" y="0">分支</text>
        </g>
        <circle
          class="path-action-anchor"
          cx="0"
          cy="34"
          r="3.5"
        />
      </g>

      <g
        v-if="branchAnchor"
        class="branch-start-marker"
        :transform="`translate(${branchAnchor.screen.x + 16} ${branchAnchor.screen.y - 16})`"
        @pointerdown.stop.prevent="onStartBranch"
      >
        <title>从这个连接点拉出新线</title>
        <circle class="branch-start-hit" r="13" />
        <circle class="branch-start-dot" r="8" />
        <path class="branch-start-icon" d="M -4 4 L 0 0 L 4 -4 M 0 0 L 0 6" />
      </g>

      <g v-if="connectPreview" class="connect-preview" :class="{ snap: connectPreview.target }">
        <line
          :x1="connectPreview.start.x"
          :y1="connectPreview.start.y"
          :x2="connectPreview.end.x"
          :y2="connectPreview.end.y"
        />
        <circle :cx="connectPreview.end.x" :cy="connectPreview.end.y" r="4" />
      </g>

      <g v-if="lineDraftPreview" class="line-draft">
        <polygon
          v-if="lineDraftPreview.area && lineDraftPreview.points.length >= 3"
          class="area-draft-fill"
          :points="lineDraftPreview.joined"
        />
        <polyline
          v-if="lineDraftPreview.points.length > 1 && lineDraftPreview.routeType !== 'bezier'"
          class="line-draft-path"
          :points="lineDraftPreview.pathJoined"
        />
        <path
          v-if="lineDraftPreview.d"
          class="line-draft-path"
          :d="lineDraftPreview.d"
        />
        <line
          v-if="lineDraftPreview.area && lineDraftPreview.points.length >= 3"
          class="line-draft-preview area-draft-closing"
          :x1="lineDraftPreview.last.x"
          :y1="lineDraftPreview.last.y"
          :x2="lineDraftPreview.closeTo.x"
          :y2="lineDraftPreview.closeTo.y"
        />
        <line
          v-if="lineDraftPreview.handle"
          class="line-draft-handle"
          :x1="lineDraftPreview.handle.from.x"
          :y1="lineDraftPreview.handle.from.y"
          :x2="lineDraftPreview.handle.to.x"
          :y2="lineDraftPreview.handle.to.y"
        />
        <circle
          v-if="lineDraftPreview.handle"
          class="line-draft-handle-point"
          :cx="lineDraftPreview.handle.to.x"
          :cy="lineDraftPreview.handle.to.y"
          r="3.5"
        />
        <line
          v-if="lineDraftPreview.cursor"
          class="line-draft-preview"
          :x1="lineDraftPreview.last.x"
          :y1="lineDraftPreview.last.y"
          :x2="lineDraftPreview.cursor.x"
          :y2="lineDraftPreview.cursor.y"
        />
        <circle
          v-for="(point, index) in lineDraftPreview.points"
          :key="`draft-${index}`"
          class="line-draft-start"
          :cx="point.x"
          :cy="point.y"
          :r="index === 0 ? 4 : 3"
        />
        <line
          class="line-draft-cross"
          :x1="lineDraftPreview.last.x - 9"
          :y1="lineDraftPreview.last.y"
          :x2="lineDraftPreview.last.x + 9"
          :y2="lineDraftPreview.last.y"
        />
        <line
          class="line-draft-cross"
          :x1="lineDraftPreview.last.x"
          :y1="lineDraftPreview.last.y - 9"
          :x2="lineDraftPreview.last.x"
          :y2="lineDraftPreview.last.y + 9"
        />
      </g>

      <rect
        v-if="marqueeRect"
        class="marquee"
        :x="marqueeRect.x"
        :y="marqueeRect.y"
        :width="marqueeRect.width"
        :height="marqueeRect.height"
      />

      <g class="measurements">
        <g
          v-for="view in measurementViews"
          :key="view.measurement.id"
          class="measurement"
          :class="{ selected: selectedMeasurementSet.has(view.measurement.id) }"
        >
          <template v-if="view.type === 'length'">
            <line
              class="measurement-hit"
              :x1="view.pts[0].x"
              :y1="view.pts[0].y"
              :x2="view.pts[1].x"
              :y2="view.pts[1].y"
              @pointerdown="onMeasurementDown($event, view.measurement)"
            />
            <line
              class="measurement-line"
              :x1="view.pts[0].x"
              :y1="view.pts[0].y"
              :x2="view.pts[1].x"
              :y2="view.pts[1].y"
            />
            <circle
              class="measurement-point"
              :cx="view.pts[0].x"
              :cy="view.pts[0].y"
              r="3"
            />
            <circle
              class="measurement-point"
              :cx="view.pts[1].x"
              :cy="view.pts[1].y"
              r="3"
            />
          </template>
          <template v-else>
            <line
              class="measurement-hit"
              :x1="view.pts[1].x"
              :y1="view.pts[1].y"
              :x2="view.pts[0].x"
              :y2="view.pts[0].y"
              @pointerdown="onMeasurementDown($event, view.measurement)"
            />
            <line
              class="measurement-hit"
              :x1="view.pts[1].x"
              :y1="view.pts[1].y"
              :x2="view.pts[2].x"
              :y2="view.pts[2].y"
              @pointerdown="onMeasurementDown($event, view.measurement)"
            />
            <line
              class="measurement-ray"
              :x1="view.pts[1].x"
              :y1="view.pts[1].y"
              :x2="view.pts[0].x"
              :y2="view.pts[0].y"
            />
            <line
              class="measurement-ray"
              :x1="view.pts[1].x"
              :y1="view.pts[1].y"
              :x2="view.pts[2].x"
              :y2="view.pts[2].y"
            />
            <path
              v-if="view.arc"
              class="measurement-arc"
              :d="view.arc.path"
            />
            <circle
              class="measurement-point"
              :cx="view.pts[1].x"
              :cy="view.pts[1].y"
              r="3"
            />
          </template>
          <g
            class="measurement-label"
            @pointerdown="onMeasurementLabelDown($event, view.measurement)"
          >
            <rect
              class="measurement-label-hit"
              :x="view.label.x - 18"
              :y="view.label.y - 11"
              width="36"
              height="22"
            />
            <text
              class="measurement-text"
              :x="view.label.x"
              :y="view.label.y"
              text-anchor="middle"
              dominant-baseline="central"
            >
              {{ view.value }}
            </text>
          </g>
        </g>
      </g>

      <g
        v-if="snapPreview"
        class="snap-marker"
        :class="`kind-${snapPreview.kind}`"
      >
        <circle
          class="snap-ring"
          :cx="snapPreview.x"
          :cy="snapPreview.y"
          r="7"
        />
        <circle
          class="snap-dot"
          :cx="snapPreview.x"
          :cy="snapPreview.y"
          r="2.2"
        />
        <text
          class="snap-label"
          :x="snapPreview.x + 10"
          :y="snapPreview.y + 15"
        >
          {{ snapPreview.label }}
        </text>
      </g>

      <g v-if="measurePreview" class="measure-preview">
        <line
          class="measure-preview-line"
          :x1="measurePreview.from.x"
          :y1="measurePreview.from.y"
          :x2="measurePreview.to.x"
          :y2="measurePreview.to.y"
        />
        <circle
          class="measure-preview-dot"
          :cx="measurePreview.to.x"
          :cy="measurePreview.to.y"
          r="4"
        />
        <text
          v-if="measurePreview.label"
          class="measure-preview-label"
          :x="(measurePreview.from.x + measurePreview.to.x) / 2"
          :y="(measurePreview.from.y + measurePreview.to.y) / 2 - 10"
          text-anchor="middle"
        >
          {{ measurePreview.label }}
        </text>
      </g>

      <g v-if="pendingScreenPoints.length" class="measure-pending">
        <polyline
          v-if="pendingScreenPoints.length >= 2"
          class="measure-pending-line"
          :points="pendingScreenPoints.map((p) => `${p.x},${p.y}`).join(' ')"
        />
        <circle
          v-for="(point, index) in pendingScreenPoints"
          :key="index"
          class="measure-pending-dot"
          :cx="point.x"
          :cy="point.y"
          r="4"
        />
      </g>
    </svg>

    <div v-if="doc.nodes.length === 0" class="empty-hint">
      <div class="empty-mark" aria-hidden="true">◎</div>
      <strong>空白画布</strong>
      <p>在画布空白处单击：新建节点（编辑模式开）</p>
      <p class="empty-tip">滚轮缩放 · 拖动空白平移 · 右键拖出框选 · Ctrl+点击多选</p>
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
.canvas-svg.cursor-connect {
  cursor: copy;
}
.canvas-svg.cursor-measure {
  cursor: crosshair;
}
.canvas-svg.cursor-line {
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
  stroke: var(--edge-color, #94a3b8);
  stroke-width: 2.5;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
  transition: stroke 120ms ease, stroke-width 120ms ease;
}

.line-hit {
  fill: none;
  stroke: transparent;
  pointer-events: stroke;
  cursor: pointer;
}

.line-body {
  fill: none;
  stroke: var(--line-color, #475569);
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
}

.line-cap {
  pointer-events: none;
}

.line-handles {
  pointer-events: none;
}

.line-handle-dot {
  fill: #ffffff;
  stroke: var(--accent);
  stroke-width: 1.5;
  pointer-events: all;
  cursor: grab;
  filter: drop-shadow(0 1px 2px rgba(15, 23, 42, 0.25));
}

.line-handle-dot.width {
  fill: #e0e7ff;
  stroke: var(--accent);
  cursor: ns-resize;
}

.measurement-handles {
  pointer-events: none;
}

.measurement-handle-dot {
  fill: #ffffff;
  stroke: var(--accent);
  stroke-width: 1.5;
  pointer-events: all;
  cursor: grab;
  filter: drop-shadow(0 1px 2px rgba(15, 23, 42, 0.25));
}

.measurement-handle-dot.vertex {
  fill: #e0e7ff;
  stroke: var(--accent);
}

.rotate-handles {
  pointer-events: none;
}

.rotate-marker {
  pointer-events: all;
  cursor: grab;
}

.rotate-marker-hit {
  fill: transparent;
  pointer-events: all;
}

.rotate-marker-dot {
  fill: #eef2ff;
  stroke: var(--accent);
  stroke-width: 1.5;
  pointer-events: none;
  filter: drop-shadow(0 1px 2px rgba(15, 23, 42, 0.25));
}

.rotate-marker-icon {
  fill: none;
  stroke: var(--accent);
  stroke-width: 1.4;
  stroke-linecap: round;
  pointer-events: none;
}

.bg-handles {
  pointer-events: none;
}

.line-preview line {
  stroke: var(--accent);
  stroke-width: 2;
  stroke-dasharray: 6 5;
  pointer-events: none;
}

.line-preview circle {
  fill: var(--accent);
  pointer-events: none;
}

.bg-layer {
  pointer-events: none;
}

.candidate-layer {
  pointer-events: none;
}

.candidate-shape {
  pointer-events: auto;
  cursor: pointer;
  opacity: 0.95;
}

.candidate-shape.selected {
  opacity: 1;
  filter: drop-shadow(0 0 2px rgba(15, 23, 42, 0.8));
}

/* 只有「移动/缩放」开关打开时才让底图参与命中，否则点击穿透到画布。 */
.bg-layer.editable {
  pointer-events: auto;
}

.bg-image {
  user-select: none;
}

.bg-layer.editable .bg-image {
  cursor: move;
}

.node {
  cursor: pointer;
}

.node .node-body {
  fill: #ffffff;
  stroke: #475569;
  stroke-width: 2;
  filter: drop-shadow(0 3px 5px rgba(15, 23, 42, 0.12));
  transition: fill 120ms ease, stroke 120ms ease, filter 120ms ease;
}

.node.hovered .node-body {
  filter: drop-shadow(0 0 4px rgba(79, 70, 229, 0.65));
}

.area-selection-ring {
  fill: none;
  stroke: var(--accent);
  stroke-width: 3;
  stroke-dasharray: 8 4;
  pointer-events: none;
}

.area-point-hit {
  fill: transparent;
  cursor: move;
  pointer-events: all;
}

.area-point-dot {
  fill: #fff;
  stroke: var(--accent);
  stroke-width: 2;
}

.path-insert-marker {
  cursor: default;
}
.path-action-bg {
  fill: #fff;
  stroke: #cbd5e1;
  stroke-width: 1;
  filter: drop-shadow(0 3px 6px rgba(15, 23, 42, 0.18));
}
.path-action-hit {
  fill: transparent;
  pointer-events: all;
}
.path-insert-action,
.path-branch-action {
  cursor: pointer;
}
.path-action-text {
  font-size: 11px;
  font-weight: 600;
  text-anchor: middle;
  dominant-baseline: central;
  pointer-events: none;
}
.path-action-text.insert {
  fill: var(--accent-dark);
}
.path-action-text.branch {
  fill: #0f766e;
}
.path-action-anchor {
  fill: var(--accent);
  stroke: #fff;
  stroke-width: 1.5;
  pointer-events: none;
}

.junction-layer {
  pointer-events: none;
}
.junction-marker.interactive {
  pointer-events: auto;
  cursor: crosshair;
}
.junction-marker.draggable {
  pointer-events: auto;
  cursor: move;
}
.junction-hit {
  fill: transparent;
  pointer-events: none;
}
.junction-marker.interactive .junction-hit,
.junction-marker.draggable .junction-hit {
  pointer-events: all;
}
.junction-ring {
  fill: none;
  stroke-width: 2;
}
.junction-core {
  stroke: none;
}

.branch-start-marker {
  cursor: crosshair;
}

.branch-start-hit {
  fill: transparent;
  pointer-events: all;
}

.branch-start-dot {
  fill: #0f766e;
  stroke: #fff;
  stroke-width: 2;
  filter: drop-shadow(0 2px 4px rgba(15, 23, 42, 0.3));
}

.branch-start-icon {
  fill: none;
  stroke: #fff;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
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
  pointer-events: none;
}

.node.connect-source .node-selection-ring {
  stroke: var(--warning);
}

/* 地图文字（节点三类 + 线条分段）：未选中时不拦事件，选中后可拖。 */
.map-text {
  paint-order: stroke;
  stroke-linejoin: round;
  pointer-events: none;
  user-select: none;
}

.map-text.selected {
  pointer-events: auto;
  cursor: move;
}

.alignment-guides line {
  stroke: #f43f5e;
  stroke-width: 1;
  stroke-dasharray: 5 4;
  vector-effect: non-scaling-stroke;
  pointer-events: none;
}

.alignment-guides .alignment-guide-point {
  fill: #f43f5e;
  stroke: #fff;
  stroke-width: 1;
  vector-effect: non-scaling-stroke;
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

.control.selected .control-dot {
  fill: var(--accent);
  stroke: #ffffff;
  stroke-width: 2.5;
  filter: drop-shadow(0 0 4px rgba(79, 70, 229, 0.55));
}

.control.selected .control-hit {
  cursor: pointer;
}

.resize-overlay {
  pointer-events: none;
}

.resize-bbox {
  fill: none;
  stroke: var(--accent);
  stroke-width: 1.5;
  stroke-dasharray: 4 4;
  pointer-events: none;
}

.resize-handle {
  pointer-events: all;
}

.resize-handle-hit {
  fill: transparent;
  pointer-events: all;
}

.resize-handle-dot {
  fill: #ffffff;
  stroke: var(--accent);
  stroke-width: 1.5;
  pointer-events: none;
  filter: drop-shadow(0 1px 2px rgba(15, 23, 42, 0.25));
}

.connect-preview line {
  stroke: var(--warning);
  stroke-width: 2;
  stroke-dasharray: 6 5;
  pointer-events: none;
}

.connect-preview.snap line {
  stroke: #16a34a;
}

.connect-preview circle {
  fill: var(--warning);
  pointer-events: none;
}

.connect-preview.snap circle {
  fill: #16a34a;
}

.line-draft {
  pointer-events: none;
}

.line-draft-preview {
  stroke: var(--accent);
  stroke-width: 1.5;
  stroke-dasharray: 6 5;
}

.bezier-anchor-handle {
  cursor: grab;
}

.bezier-anchor-hit {
  fill: transparent;
  pointer-events: all;
  cursor: grab;
}

.bezier-anchor-dot {
  fill: #fff;
  stroke: #ea580c;
  stroke-width: 2;
  pointer-events: none;
  filter: drop-shadow(0 1px 2px rgba(15, 23, 42, 0.25));
}

.line-draft-handle {
  stroke: #ea580c;
  stroke-width: 1.5;
  stroke-dasharray: 3 3;
}

.line-draft-handle-point {
  fill: #fff7ed;
  stroke: #ea580c;
  stroke-width: 1.5;
}

.line-draft-path {
  fill: none;
  stroke: var(--accent);
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.area-draft-fill {
  fill: rgba(15, 118, 110, 0.14);
  stroke: none;
}

.area-draft-closing {
  stroke-dasharray: 3 4;
}

.line-draft-start {
  fill: var(--accent);
}

.line-draft-cross {
  stroke: var(--accent);
  stroke-width: 1.5;
}

.selection-overlay {
  pointer-events: none;
}

.selection-path-outline {
  fill: none;
  stroke: var(--accent);
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-dasharray: 6 5;
  opacity: 0.55;
  pointer-events: none;
}

.marquee {
  fill: rgba(79, 70, 229, 0.08);
  stroke: var(--accent);
  stroke-width: 1.5;
  stroke-dasharray: 4 4;
  pointer-events: none;
}

.measure-pending {
  pointer-events: none;
}

.measure-preview {
  pointer-events: none;
}

.measure-preview-line {
  stroke: #0ea5e9;
  stroke-width: 1.5;
  stroke-dasharray: 6 4;
}

.measure-preview-dot {
  fill: #ffffff;
  stroke: #0ea5e9;
  stroke-width: 2;
}

.measure-preview-label {
  fill: #0ea5e9;
  font-size: 11px;
  font-weight: 700;
  paint-order: stroke;
  stroke: rgba(255, 255, 255, 0.95);
  stroke-width: 3px;
}

.snap-marker {
  pointer-events: none;
  color: var(--accent);
}

.snap-marker.kind-center {
  color: var(--warning);
}

.snap-marker.kind-outline {
  color: #0ea5e9;
}

.snap-marker.kind-edge {
  color: #8b5cf6;
}

.snap-ring {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  opacity: 0.9;
}

.snap-dot {
  fill: currentColor;
}

.snap-label {
  fill: currentColor;
  font-size: 10px;
  font-weight: 700;
  paint-order: stroke;
  stroke: rgba(255, 255, 255, 0.95);
  stroke-width: 3px;
}

.measure-pending-line {
  fill: none;
  stroke: #94a3b8;
  stroke-width: 1.5;
  stroke-dasharray: 5 4;
}

.measure-pending-dot {
  fill: #ffffff;
  stroke: #94a3b8;
  stroke-width: 2;
}

.measurement {
  pointer-events: none;
}

.measurement.selected .measurement-line,
.measurement.selected .measurement-ray,
.measurement.selected .measurement-arc {
  stroke: var(--accent);
  stroke-width: 2;
}

.measurement.selected .measurement-text {
  fill: var(--accent);
}

.measurement-hit {
  stroke: transparent;
  stroke-width: 14;
  pointer-events: stroke;
  cursor: pointer;
}

.measurement-line,
.measurement-ray {
  stroke: #94a3b8;
  stroke-width: 1.5;
  stroke-dasharray: 6 4;
}

.measurement-arc {
  fill: none;
  stroke: #94a3b8;
  stroke-width: 1.5;
}

.measurement-point {
  fill: #ffffff;
  stroke: #64748b;
  stroke-width: 1.5;
}

.measurement-label {
  pointer-events: all;
  cursor: grab;
}

.measurement-label-hit {
  fill: transparent;
  pointer-events: all;
}

.measurement-text {
  fill: #0f172a;
  font-size: 12px;
  font-weight: 700;
  paint-order: stroke;
  stroke: rgba(255, 255, 255, 0.95);
  stroke-width: 3px;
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
