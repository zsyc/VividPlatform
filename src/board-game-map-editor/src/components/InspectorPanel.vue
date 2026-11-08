<script setup lang="ts">
import { computed } from 'vue'
import type {
  ArrowStyle,
  BoardMap,
  DashStyle,
  LineCap,
  MapEdge,
  MapLine,
  MapNode,
  NodeShape,
  NodeTextKey,
  RouteType,
  Selection,
} from '../types/map'
import { DASH_STYLES, NODE_SHAPES } from '../types/map'
import { nodeLabel } from '../core/document'
import { resolveLinePoints } from '../core/geometry-adapters'
import { TEXT_SIZE_DEFAULTS } from '../core/text'
import {
  DEFAULT_NODE_HEIGHT,
  DEFAULT_NODE_WIDTH,
  MAX_CORNER_RADIUS,
  nodeHeight,
  nodeShape,
  nodeSides,
  nodeWidth,
} from '../core/geometry'
import ColorPicker from './ColorPicker.vue'
import LineCapPicker from './LineCapPicker.vue'

const props = defineProps<{
  doc: BoardMap
  selection: Selection
  /** 编辑模式下未选中对象：面板改为编辑「新对象默认属性」。 */
  creatingKind?: 'node' | 'line' | 'area' | 'edge' | null
  draftNode?: MapNode | null
  draftLine?: MapLine | null
  draftEdge?: MapEdge | null
}>()

const emit = defineEmits<{
  'field-focus': []
  'field-blur': []
  'notify': [text: string]
  'update-node-field': [id: string, field: 'label' | 'name' | 'region', value: string]
  'update-node-shape': [ids: string[], shape: NodeShape]
  'update-node-color': [ids: string[], color: string]
  'update-node-opacity': [ids: string[], opacity: number]
  'update-node-stroke-color': [ids: string[], color: string]
  'update-node-stroke-width': [ids: string[], width: number]
  'update-node-show-stroke': [ids: string[], show: boolean]
  'update-node-size': [id: string, width: number, height: number]
  'update-node-sides': [id: string, sides: number]
  'update-edge-style': [id: string, patch: Partial<MapEdge>]
  'update-line-style': [id: string, patch: Partial<MapLine>]
  'delete-line': [id: string]
  'delete-node': [id: string]
  'delete-nodes': [ids: string[]]
  'delete-edge': [id: string]
  'delete-selection': []
  'select-node': [id: string]
  'restrict-selection': [kind: 'node' | 'edge' | 'line' | 'measurement']
  'set-route-type': [target: 'edge' | 'line', ids: string[], type: RouteType]
  'reset-route': [target: 'edge' | 'line', ids: string[]]
  'update-text-size': [target: 'node' | 'line', id: string, key: NodeTextKey | 'line' | number, size: number]
  'reset-text-position': [target: 'node' | 'line', id: string, key: NodeTextKey | 'line' | number]
  'reset-node-text-positions': [ids: string[], key: NodeTextKey]
  'update-line-label': [id: string, text: string]
  'update-line-segment-label': [id: string, index: number, text: string]
}>()

const creating = computed(() => props.creatingKind !== null && props.creatingKind !== undefined)
const creatingLine = computed(() => props.creatingKind === 'line')
const creatingArea = computed(() => props.creatingKind === 'area')
const creatingEdge = computed(() => props.creatingKind === 'edge')

const draftNodeActive = computed(
  () =>
    (props.creatingKind === 'node' || props.creatingKind === 'area') &&
    Boolean(props.draftNode),
)

const selectedIds = computed<string[]>(() =>
  draftNodeActive.value && props.draftNode
    ? [props.draftNode.id]
    : props.selection.nodes,
)

/** 按 ID 批量取对象：一次建索引，避免「每个 id 扫一遍整个数组」。 */
function pickById<T extends { id: string }>(items: T[], ids: string[]): T[] {
  if (ids.length === 0) return []
  const index = new Map(items.map((item) => [item.id, item]))
  return ids
    .map((id) => index.get(id))
    .filter((item): item is T => Boolean(item))
}

const selectedNodes = computed<MapNode[]>(() =>
  draftNodeActive.value && props.draftNode
    ? [props.draftNode]
    : pickById(props.doc.nodes, selectedIds.value),
)

const primaryNode = computed<MapNode | undefined>(() => selectedNodes.value[0])

const hasNodes = computed(() => selectedNodes.value.length > 0)
const isMulti = computed(
  () => !creating.value && selectedNodes.value.length > 1,
)
/** 选区里只要包含 area，就不给形状/尺寸控件：area 的几何只由 points 决定。 */
const hasArea = computed(() =>
  selectedNodes.value.some((node) => node.primitive === 'area'),
)

const nodeCount = computed(() => selectedNodes.value.length)
const edgeCount = computed(() =>
  creatingEdge.value && props.draftEdge ? 1 : props.selection.edges.length,
)
const lineCount = computed(() =>
  creatingLine.value && props.draftLine ? 1 : props.selection.lines.length,
)
const measurementCount = computed(() => props.selection.measurements.length)
/** 当前选择里的可批量操作对象总数（混合选择也算）。 */
const totalCount = computed(
  () => nodeCount.value + edgeCount.value + lineCount.value + measurementCount.value,
)
/** 选中的对象不止一类（框选混合），此时先显示类别过滤器。 */
const mixedKinds = computed(
  () =>
    [
      nodeCount.value > 0,
      edgeCount.value > 0,
      lineCount.value > 0,
      measurementCount.value > 0,
    ].filter(Boolean).length > 1,
)

/** 多选时样式修改必须应用到每一条，而不是只改第一条。 */
const selectedEdges = computed<MapEdge[]>(() =>
  creatingEdge.value && props.draftEdge
    ? [props.draftEdge]
    : pickById(props.doc.edges, props.selection.edges),
)
const selectedLines = computed<MapLine[]>(() =>
  creatingLine.value && props.draftLine
    ? [props.draftLine]
    : pickById(props.doc.lines, props.selection.lines),
)
const selectedMeasurements = computed(() =>
  pickById(props.doc.measurements, props.selection.measurements),
)

/** 只读参考：多选时面板顶部展示第一条的属性。 */
const selectedEdge = computed<MapEdge | undefined>(() => selectedEdges.value[0])
const selectedLine = computed<MapLine | undefined>(() => selectedLines.value[0])
const lineRouteTypes = computed<RouteType[]>(() =>
  creatingLine.value
    ? ['polyline', 'bezier']
    : selectedLine.value?.route.type === 'polyline'
      ? ['straight', 'orthogonal', 'bezier', 'polyline']
      : ['straight', 'orthogonal', 'bezier'],
)
const edgeRouteTypes = computed<RouteType[]>(() => {
  const types: RouteType[] = ['straight', 'orthogonal', 'bezier']
  if (!creatingEdge.value && selectedEdge.value?.route.type === 'polyline') {
    types.push('polyline')
  }
  return types
})

interface LineBranchInfo {
  kind: 'edge' | 'line'
  source: string
  junction: string
  target: string
  direction?: string
}

/** 连线/线条端点的可读名称：Junction 用所属路线的名字，绝不显示内部 ID。 */
function describeEdgeEndpoint(
  endpoint: MapEdge['from'],
  depth = 0,
): string {
  if (endpoint.kind === 'node') {
    return nodeLabel(props.doc.nodes.find((node) => node.id === endpoint.nodeId))
  }
  const owner = props.doc.edges.find((item) => item.id === endpoint.edgeId)
  if (!owner || depth > 1) return '连线'
  return `${describeEdgeEndpoint(owner.from, depth + 1)} — ${describeEdgeEndpoint(owner.to, depth + 1)}`
}

function describeLineEndpoint(endpoint: MapLine['from']): string {
  if (endpoint.kind === 'free') return '自由坐标'
  if (endpoint.kind === 'node') {
    return nodeLabel(props.doc.nodes.find((node) => node.id === endpoint.nodeId))
  }
  const owner = props.doc.lines.find((item) => item.id === endpoint.lineId)
  return owner?.label?.trim() || '线条'
}

/** 连接点在所属路线里的序号（界面只说第几个，不暴露内部 ID）。 */
function junctionOrdinal(
  owner: MapEdge | MapLine | undefined,
  junctionId: string,
): string {
  const list = owner?.junctions ?? []
  const index = list.findIndex((item) => item.id === junctionId)
  return index >= 0 ? `第 ${index + 1} 个` : '连接点'
}

/** 线条分支：起点锚定在本域 Junction 上，源就是那条线条。 */
const selectedLineBranch = computed<LineBranchInfo | null>(() => {
  const line = selectedLine.value
  if (!line) return null
  if (line.from.kind !== 'line-junction') return null
  const source = line.from
  const owner = props.doc.lines.find((item) => item.id === source.lineId)
  if (!owner) return null
  return {
    kind: 'line',
    source: owner.label?.trim() || '线条',
    junction: junctionOrdinal(owner, source.junctionId),
    target: describeLineEndpoint(line.to),
  }
})

/** 连线分支：端点锚定在 Edge Junction 上。 */
const selectedEdgeBranch = computed<LineBranchInfo | null>(() => {
  const edge = selectedEdge.value
  if (!edge) return null
  const junctionEndpoint = edge.from.kind === 'edge-junction'
    ? edge.from
    : edge.to.kind === 'edge-junction'
      ? edge.to
      : null
  if (!junctionEndpoint) return null
  const owner = props.doc.edges.find(
    (item) => item.id === junctionEndpoint.edgeId,
  )
  return {
    kind: 'edge',
    source: owner
      ? `${describeEdgeEndpoint(owner.from)} — ${describeEdgeEndpoint(owner.to)}`
      : '连线',
    junction: junctionOrdinal(owner, junctionEndpoint.junctionId),
    target: describeEdgeEndpoint(edge.to),
    direction: edge.directed ? '有向' : '双向',
  }
})
/**
 * 连线标题：统一用「—」连接。
 * 端点是 Junction 时加括号，避免把「所属连线」误读成路径中的第三段；
 * 标题里不出现箭头，箭头只由 `directed` 决定是否画在画布上。
 */
const selectedEdgeTitle = computed(() => {
  const edge = selectedEdge.value
  if (!edge) return ''
  const from = describeEdgeEndpoint(edge.from)
  const to = describeEdgeEndpoint(edge.to)
  const fromText = edge.from.kind === 'edge-junction' ? `（${from}）` : from
  const toText = edge.to.kind === 'edge-junction' ? `（${to}）` : to
  return `${fromText} — ${toText}`
})

const selectedMeasurement = computed(() => selectedMeasurements.value[0])

/** 线条两个端点的实际坐标（自由坐标 / 节点 / Junction 统一解析）。 */
const selectedLinePoints = computed(() => {
  const line = selectedLine.value
  if (!line) return null
  return resolveLinePoints(props.doc, line)
})

const edgeFrom = computed(() =>
  selectedEdge.value && selectedEdge.value.from.kind === 'node'
    ? props.doc.nodes.find((node) => node.id === (selectedEdge.value!.from as { nodeId: string }).nodeId)
    : undefined,
)

const edgeTo = computed(() =>
  selectedEdge.value && selectedEdge.value.to.kind === 'node'
    ? props.doc.nodes.find((node) => node.id === (selectedEdge.value!.to as { nodeId: string }).nodeId)
    : undefined,
)

const nodeConnectionCount = computed(() => {
  const id = primaryNode.value?.id
  if (!id) return 0
  return props.doc.edges.filter(
    (edge) =>
      (edge.from.kind === 'node' && edge.from.nodeId === id) ||
      (edge.to.kind === 'node' && edge.to.nodeId === id),
  ).length
})

const edgeColor = computed(() => selectedEdge.value?.color ?? '#94a3b8')

const ROUTE_LABELS: Record<RouteType, string> = {
  straight: '直线',
  polyline: '多段线',
  bezier: '贝塞尔曲线',
  orthogonal: '正交',
}

const ROUTE_HINTS: Record<RouteType, string> = {
  straight: '端点直接相连，不保存控制点。',
  polyline: '拖动橙色方形控制点，路线按顺序折向它们；可加圆角。',
  bezier: '每段拖动一个橙色圆形外侧控制点调整曲率；中间方形锚点可拖动，各段独立。',
  orthogonal: '自动走横平竖直的肘形；拖动控制点可改转折位置，可加圆角。',
}

const SHAPE_LABELS: Record<NodeShape, string> = {
  circle: '圆形',
  rect: '矩形',
  ellipse: '椭圆',
  triangle: '三角',
  polygon: '多边形',
}

const selectedShape = computed(() =>
  primaryNode.value ? nodeShape(primaryNode.value) : 'circle',
)
const selectedWidth = computed(() =>
  primaryNode.value ? nodeWidth(primaryNode.value) : DEFAULT_NODE_WIDTH,
)
const selectedHeight = computed(() =>
  primaryNode.value ? nodeHeight(primaryNode.value) : DEFAULT_NODE_HEIGHT,
)
const selectedSides = computed(() =>
  primaryNode.value ? nodeSides(primaryNode.value) : 5,
)
/** rect / ellipse 允许宽度与高度独立。 */
const freeAspect = computed(
  () => selectedShape.value === 'rect' || selectedShape.value === 'ellipse',
)
/** 颜色/透明度以第一个选中节点为参考；批量修改会应用到所有选中节点。 */
const primaryColor = computed(() => primaryNode.value?.color ?? '#ffffff')
const primaryOpacity = computed(() => primaryNode.value?.opacity ?? 1)
const opacityPercent = computed(() => Math.round(primaryOpacity.value * 100))
/** 边框：颜色与是否显示。 */
const primaryStroke = computed(() => primaryNode.value?.stroke ?? '#475569')
const primaryStrokeWidth = computed(
  () => primaryNode.value?.strokeWidth ?? 2,
)
const primaryShowStroke = computed(() => primaryNode.value?.showStroke ?? true)

function inputValue(event: Event): string {
  return (event.target as HTMLInputElement).value
}

function updateNode(
  field: 'label' | 'name' | 'region',
  event: Event,
): void {
  if (!primaryNode.value) return
  emit('update-node-field', primaryNode.value.id, field, inputValue(event))
}

/** 多选文字：全部相同则显示共同值，否则显示（多样）并留空。 */
function multiNodeText(field: 'label' | 'name' | 'region'): {
  value: string
  mixed: boolean
} {
  const values = selectedNodes.value.map((node) => node[field] ?? '')
  const value = values[0] ?? ''
  const mixed = values.some((item) => item !== value)
  return { value: mixed ? '' : value, mixed }
}

const multiLabel = computed(() => multiNodeText('label'))
const multiName = computed(() => multiNodeText('name'))
const multiRegion = computed(() => multiNodeText('region'))

function multiNodeTextSize(key: NodeTextKey): {
  value: number | ''
  mixed: boolean
} {
  const values = selectedNodes.value.map(
    (node) => node.textStyles?.[key]?.fontSize ?? TEXT_SIZE_DEFAULTS[key],
  )
  const value = values[0] ?? TEXT_SIZE_DEFAULTS[key]
  const mixed = values.some((item) => item !== value)
  return { value: mixed ? '' : value, mixed }
}

const multiLabelSize = computed(() => multiNodeTextSize('label'))
const multiNameSize = computed(() => multiNodeTextSize('name'))
const multiRegionSize = computed(() => multiNodeTextSize('region'))

function setMultiTextSize(key: NodeTextKey, event: Event): void {
  const raw = (event.target as HTMLInputElement).value.trim()
  if (raw === '') return
  const size = Number.parseFloat(raw)
  if (!Number.isFinite(size)) return
  for (const id of selectedIds.value) {
    emit('update-text-size', 'node', id, key, size)
  }
}

function resetMultiTextPosition(key: NodeTextKey): void {
  if (selectedIds.value.length === 0) return
  emit('reset-node-text-positions', selectedIds.value, key)
}

/** 多选编辑文字：一次输入同时写入所有选中几何体；focus/blur 负责合并为一步撤销。 */
function updateMultiNodeText(
  field: 'label' | 'name' | 'region',
  event: Event,
): void {
  const value = inputValue(event)
  for (const id of selectedIds.value) {
    emit('update-node-field', id, field, value)
  }
}

function setRoute(target: 'edge' | 'line', type: RouteType): void {
  const ids =
    target === 'edge'
      ? creatingEdge.value && selectedEdge.value
        ? [selectedEdge.value.id]
        : props.selection.edges
      : creatingLine.value && selectedLine.value
        ? [selectedLine.value.id]
        : props.selection.lines
  if (ids.length === 0) return
  emit('set-route-type', target, ids, type)
}

function setShape(shape: NodeShape): void {
  if (selectedIds.value.length === 0 || selectedShape.value === shape) return
  emit('update-node-shape', selectedIds.value, shape)
}

function numberValue(event: Event): number {
  const value = Number.parseFloat((event.target as HTMLInputElement).value)
  return Number.isFinite(value) ? value : DEFAULT_NODE_WIDTH
}

function setSize(event: Event, applyHeight: boolean): void {
  if (!primaryNode.value) return
  const value = numberValue(event)
  emit(
    'update-node-size',
    primaryNode.value.id,
    value,
    applyHeight ? value : selectedHeight.value,
  )
}

function setHeight(event: Event): void {
  if (!primaryNode.value) return
  emit(
    'update-node-size',
    primaryNode.value.id,
    selectedWidth.value,
    numberValue(event),
  )
}

function setSides(event: Event): void {
  if (!primaryNode.value) return
  emit('update-node-sides', primaryNode.value.id, numberValue(event))
}

function setNodeColorValue(color: string): void {
  if (selectedIds.value.length === 0) return
  emit('field-focus')
  emit('update-node-color', selectedIds.value, color)
  emit('field-blur')
}

function setStrokeColorValue(color: string): void {
  if (selectedIds.value.length === 0) return
  emit('field-focus')
  emit('update-node-stroke-color', selectedIds.value, color)
  emit('field-blur')
}

function setShowStroke(show: boolean): void {
  if (selectedIds.value.length === 0 || primaryShowStroke.value === show) return
  emit('update-node-show-stroke', selectedIds.value, show)
}

function setStrokeWidth(event: Event): void {
  if (selectedIds.value.length === 0) return
  const raw = (event.target as HTMLInputElement).value.trim()
  if (raw === '') return
  const parsed = Number(raw)
  if (!Number.isFinite(parsed)) return
  const width = Math.min(24, Math.max(0, parsed))
  emit('update-node-stroke-width', selectedIds.value, width)
}

function pickStrokeColor(): void {
  void pickScreenColor((hex) => {
    emit('field-focus')
    emit('update-node-stroke-color', selectedIds.value, hex)
    emit('field-blur')
  })
}

function setOpacity(event: Event): void {
  const value = Number((event.target as HTMLInputElement).value) / 100
  if (selectedIds.value.length === 0) return
  emit('update-node-opacity', selectedIds.value, value)
}

async function pickScreenColor(onPicked: (hex: string) => void): Promise<void> {
  const Ctor = window.EyeDropper
  if (!Ctor) {
    emit(
      'notify',
      '当前浏览器不支持屏幕取色；请点颜色浮层里的「系统取色 / 更多颜色」，原生弹窗自带滴管',
    )
    return
  }
  try {
    const result = await new Ctor().open()
    if (result?.sRGBHex) onPicked(result.sRGBHex)
  } catch {
    // 用户取消了取色，什么都不做。
  }
}

function pickNodeColor(): void {
  void pickScreenColor((hex) => {
    emit('field-focus')
    emit('update-node-color', selectedIds.value, hex)
    emit('field-blur')
  })
}

// ---- 连线 / 线条共享的线路字段 ----

const DASH_LABELS: Record<DashStyle, string> = {
  solid: '实线',
  dashed: '虚线',
  dotted: '点线',
}

/**
 * 把补丁应用到「每一条」选中连线。
 * makePatch 接收单条连线，因此 route/points 这类嵌套对象不会在多条之间共享引用。
 */
function applyEdgePatch(
  makePatch: (edge: MapEdge) => Partial<MapEdge> | null,
  group = false,
): void {
  const edges = selectedEdges.value
  if (edges.length === 0) return
  if (group) emit('field-focus')
  for (const edge of edges) {
    const patch = makePatch(edge)
    if (patch) emit('update-edge-style', edge.id, patch)
  }
  if (group) emit('field-blur')
}

function applyLinePatch(
  makePatch: (line: MapLine) => Partial<MapLine> | null,
  group = false,
): void {
  const lines = selectedLines.value
  if (lines.length === 0) return
  if (group) emit('field-focus')
  for (const line of lines) {
    const patch = makePatch(line)
    if (patch) emit('update-line-style', line.id, patch)
  }
  if (group) emit('field-blur')
}

const edgeDash = computed<DashStyle>(() => selectedEdge.value?.dash ?? 'solid')
const edgeStartCap = computed<LineCap>(
  () => selectedEdge.value?.startCap ?? 'none',
)
const edgeEndCap = computed<LineCap>(() => {
  if (!selectedEdge.value) return 'none'
  return selectedEdge.value.endCap ?? (selectedEdge.value.directed ? 'arrow' : 'none')
})
const edgeArrowStyle = computed<ArrowStyle>(
  () => selectedEdge.value?.arrowStyle ?? 'triangle',
)
const edgeArrowSize = computed(() => selectedEdge.value?.arrowSize ?? 14)
const edgeWidth = computed(() => selectedEdge.value?.width ?? 3)
const edgeOpacity = computed(() => selectedEdge.value?.opacity ?? 1)
const edgeCornerRadius = computed(
  () => selectedEdge.value?.route.cornerRadius ?? 0,
)

function setEdgeColorValue(color: string): void {
  applyEdgePatch(() => ({ color }), true)
}

function pickEdgeColor(): void {
  if (!selectedEdge.value) return
  void pickScreenColor((hex) => {
    applyEdgePatch(() => ({ color: hex }), true)
  })
}

/**
 * 有向 = 逻辑方向，endCap = 视觉装饰。
 * 开启有向时只补默认箭头（保留用户已有的空心箭头），关闭时不动视觉样式。
 */
function setEdgeDirected(directed: boolean): void {
  applyEdgePatch((edge) => {
    if (!directed) return edge.directed ? { directed: undefined } : null
    const keepHollow = edge.endCap === 'hollow-arrow'
    if (edge.directed === true && (edge.endCap === 'arrow' || keepHollow)) {
      return null
    }
    return {
      directed: true,
      endCap: keepHollow ? 'hollow-arrow' : 'arrow',
    }
  }, true)
}

function setEdgeCap(
  end: 'start' | 'end',
  cap: LineCap,
  arrowStyle: ArrowStyle | undefined,
): void {
  applyEdgePatch(
    () => {
      const patch: Partial<MapEdge> =
        end === 'start'
          ? { startCap: cap === 'none' ? undefined : cap }
          : { endCap: cap === 'none' ? undefined : cap }
      if (arrowStyle) patch.arrowStyle = arrowStyle
      return patch
    },
    true,
  )
}

function setEdgeStartCap(cap: LineCap, arrowStyle?: ArrowStyle): void {
  setEdgeCap('start', cap, arrowStyle)
}

function setEdgeEndCap(cap: LineCap, arrowStyle?: ArrowStyle): void {
  setEdgeCap('end', cap, arrowStyle)
}

function setEdgeDash(dash: DashStyle): void {
  applyEdgePatch((edge) => (edge.dash === dash ? null : { dash }), true)
}

function setEdgeArrowSize(event: Event): void {
  const value = numberValue(event)
  applyEdgePatch(() => ({ arrowSize: value === 14 ? undefined : value }), true)
}

function setEdgeWidth(event: Event): void {
  const width = Math.min(24, Math.max(1, numberValue(event)))
  applyEdgePatch(() => ({ width }))
}

function setEdgeOpacity(event: Event): void {
  const opacity = Number((event.target as HTMLInputElement).value) / 100
  applyEdgePatch(() => ({ opacity }))
}

function setEdgeCornerRadius(event: Event): void {
  const radius = clampRadius(numberValue(event))
  // 每条连线复制自己的 route，避免多条共享同一个 points 数组。
  applyEdgePatch((edge) => ({
    route: { ...edge.route, cornerRadius: radius || undefined },
  }))
}

function clampRadius(value: number): number {
  return Math.min(MAX_CORNER_RADIUS, Math.max(0, value))
}

const lineColor = computed(() => selectedLine.value?.color ?? '#475569')
const lineWidth = computed(() => selectedLine.value?.width ?? 3)
const lineDash = computed<DashStyle>(() => selectedLine.value?.dash ?? 'solid')
const lineStartCap = computed<LineCap>(
  () => selectedLine.value?.startCap ?? 'none',
)
const lineEndCap = computed<LineCap>(
  () => selectedLine.value?.endCap ?? 'none',
)
const lineArrowStyle = computed<ArrowStyle>(
  () => selectedLine.value?.arrowStyle ?? 'triangle',
)
const lineArrowSize = computed(() => selectedLine.value?.arrowSize ?? 14)
const lineOpacity = computed(() => selectedLine.value?.opacity ?? 1)
const lineCornerRadius = computed(
  () => selectedLine.value?.route.cornerRadius ?? 0,
)

function setLineColorValue(color: string): void {
  applyLinePatch(() => ({ color }), true)
}

function pickLineColor(): void {
  if (!selectedLine.value) return
  void pickScreenColor((hex) => {
    applyLinePatch(() => ({ color: hex }), true)
  })
}

function setLineCap(
  end: 'start' | 'end',
  cap: LineCap,
  arrowStyle: ArrowStyle | undefined,
): void {
  applyLinePatch(
    () => {
      const patch: Partial<MapLine> =
        end === 'start'
          ? { startCap: cap === 'none' ? undefined : cap }
          : { endCap: cap === 'none' ? undefined : cap }
      if (arrowStyle) patch.arrowStyle = arrowStyle
      return patch
    },
    true,
  )
}

function setLineStartCap(cap: LineCap, arrowStyle?: ArrowStyle): void {
  setLineCap('start', cap, arrowStyle)
}

function setLineEndCap(cap: LineCap, arrowStyle?: ArrowStyle): void {
  setLineCap('end', cap, arrowStyle)
}

function setLineDash(dash: DashStyle): void {
  applyLinePatch((line) => (line.dash === dash ? null : { dash }), true)
}

function setLineArrowSize(event: Event): void {
  const value = numberValue(event)
  applyLinePatch(() => ({ arrowSize: value === 14 ? undefined : value }), true)
}

function setLineWidth(event: Event): void {
  const width = Math.min(24, Math.max(1, numberValue(event)))
  applyLinePatch(() => ({ width }))
}

function setLineOpacity(event: Event): void {
  const opacity = Number((event.target as HTMLInputElement).value) / 100
  applyLinePatch(() => ({ opacity }))
}

function setLineCornerRadius(event: Event): void {
  const radius = clampRadius(numberValue(event))
  applyLinePatch((line) => ({
    route: { ...line.route, cornerRadius: radius || undefined },
  }))
}

function deleteSelected(): void {
  if (selectedIds.value.length === 0) return
  if (selectedIds.value.length === 1) {
    emit('delete-node', selectedIds.value[0])
  } else {
    emit('delete-nodes', selectedIds.value)
  }
}

/** 折线有几段（点数 - 1）；非折线返回 0。 */
const lineSegmentCount = computed(() => {
  const line = selectedLine.value
  if (!line || line.route.type !== 'polyline') return 0
  return line.route.points.length + 1
})

function segmentLabelText(index: number): string {
  return selectedLine.value?.labels?.[index]?.text ?? ''
}

function segmentLabelSize(index: number): number {
  return selectedLine.value?.labels?.[index]?.fontSize ?? TEXT_SIZE_DEFAULTS.line
}

function nodeSizeOf(key: NodeTextKey): number {
  return primaryNode.value?.textStyles?.[key]?.fontSize ?? TEXT_SIZE_DEFAULTS[key]
}

function submitTextSize(
  target: 'node' | 'line',
  id: string | undefined,
  key: NodeTextKey | 'line' | number,
  event: Event,
): void {
  if (!id) return
  const value = Number.parseFloat((event.target as HTMLInputElement).value)
  if (!Number.isFinite(value)) return
  emit('update-text-size', target, id, key, value)
}

function resetTextPosition(
  target: 'node' | 'line',
  id: string | undefined,
  key: NodeTextKey | 'line' | number,
): void {
  if (!id) return
  emit('reset-text-position', target, id, key)
}

function coord(value: number): string {
  return Number(value.toFixed(2)).toString()
}

</script>

<template>
  <div class="inspector">
    <div v-if="totalCount > 1" class="batch-bar">
      <span>已选 {{ totalCount }} 个对象</span>
      <button
        type="button"
        class="button danger"
        @click="emit('delete-selection')"
      >
        全部删除
      </button>
    </div>

    <template v-if="mixedKinds">
      <header class="section-head">
        <div>
          <p class="eyebrow">多选 · 混合</p>
          <h2>{{ totalCount }} 个对象</h2>
        </div>
      </header>
      <p class="hint">选中的对象不止一类。先选择要批量编辑的类别：</p>
      <div class="filter-grid">
        <button
          v-if="nodeCount"
          type="button"
          @click="emit('restrict-selection', 'node')"
        >
          几何（{{ nodeCount }}）
        </button>
        <button
          v-if="lineCount"
          type="button"
          @click="emit('restrict-selection', 'line')"
        >
          线条（{{ lineCount }}）
        </button>
        <button
          v-if="edgeCount"
          type="button"
          @click="emit('restrict-selection', 'edge')"
        >
          连线（{{ edgeCount }}）
        </button>
        <button
          v-if="measurementCount"
          type="button"
          @click="emit('restrict-selection', 'measurement')"
        >
          测量（{{ measurementCount }}）
        </button>
      </div>
    </template>

    <template v-else-if="hasNodes">
      <header class="section-head">
        <div>
          <p class="eyebrow">
            {{ creatingArea ? '新面' : creating ? '新节点' : isMulti ? '节点 · 多选' : '节点' }}
          </p>
          <h2>
            {{
              creatingArea
                ? '设置下次新建面的默认属性'
                : creating
                  ? '设置下次新建节点的默认属性'
                  : isMulti
                    ? `${selectedNodes.length} 个节点`
                    : nodeLabel(primaryNode)
            }}
          </h2>
        </div>
        <span v-if="!isMulti && !creating" class="pill">
          {{ nodeConnectionCount }} 条连接
        </span>
      </header>

      <template v-if="isMulti">
        <div class="field">
          <label for="multi-node-label">显示编号 / 名称</label>
          <div class="text-row">
            <input
              id="multi-node-label"
              :value="multiLabel.value"
              :placeholder="multiLabel.mixed ? '（多样）' : '例如 12'"
              autocomplete="off"
              @input="updateMultiNodeText('label', $event)"
              @focus="emit('field-focus')"
              @blur="emit('field-blur')"
            />
            <label class="text-size" title="字号（地图坐标，随缩放变化）">
              <span>字号</span>
              <input
                class="text-size-input"
                type="number"
                min="4"
                max="96"
                step="0.5"
                :value="multiLabelSize.value"
                :placeholder="multiLabelSize.mixed ? '多样' : ''"
                @change="setMultiTextSize('label', $event)"
                @focus="emit('field-focus')"
                @blur="emit('field-blur')"
              />
            </label>
            <button
              type="button"
              class="text-reset"
              title="复位全部选中对象的文字位置"
              @click="resetMultiTextPosition('label')"
            >
              ↺
            </button>
          </div>
        </div>

        <div class="field">
          <label for="multi-node-name">备注名称 <span>可选</span></label>
          <div class="text-row">
            <input
              id="multi-node-name"
              :value="multiName.value"
              :placeholder="multiName.mixed ? '（多样）' : '例如 起点 / 港口'"
              autocomplete="off"
              @input="updateMultiNodeText('name', $event)"
              @focus="emit('field-focus')"
              @blur="emit('field-blur')"
            />
            <label class="text-size" title="字号（地图坐标，随缩放变化）">
              <span>字号</span>
              <input
                class="text-size-input"
                type="number"
                min="4"
                max="96"
                step="0.5"
                :value="multiNameSize.value"
                :placeholder="multiNameSize.mixed ? '多样' : ''"
                @change="setMultiTextSize('name', $event)"
                @focus="emit('field-focus')"
                @blur="emit('field-blur')"
              />
            </label>
            <button
              type="button"
              class="text-reset"
              title="复位全部选中对象的文字位置"
              @click="resetMultiTextPosition('name')"
            >
              ↺
            </button>
          </div>
        </div>

        <div class="field">
          <label for="multi-node-region">区域 <span>可选</span></label>
          <div class="text-row">
            <input
              id="multi-node-region"
              :value="multiRegion.value"
              :placeholder="multiRegion.mixed ? '（多样）' : '例如 北境'"
              autocomplete="off"
              @input="updateMultiNodeText('region', $event)"
              @focus="emit('field-focus')"
              @blur="emit('field-blur')"
            />
            <label class="text-size" title="字号（地图坐标，随缩放变化）">
              <span>字号</span>
              <input
                class="text-size-input"
                type="number"
                min="4"
                max="96"
                step="0.5"
                :value="multiRegionSize.value"
                :placeholder="multiRegionSize.mixed ? '多样' : ''"
                @change="setMultiTextSize('region', $event)"
                @focus="emit('field-focus')"
                @blur="emit('field-blur')"
              />
            </label>
            <button
              type="button"
              class="text-reset"
              title="复位全部选中对象的文字位置"
              @click="resetMultiTextPosition('region')"
            >
              ↺
            </button>
          </div>
        </div>

        <p class="hint">
          多选：文字、字号、复位都会统一作用于选中的
          {{ selectedNodes.length }} 个几何体；留空会同时清空。
        </p>
      </template>

      <template v-if="!isMulti">
        <div class="field">
          <label for="node-label">显示编号 / 名称</label>
          <div class="text-row">
            <input
              id="node-label"
              :value="primaryNode?.label"
              placeholder="例如 12"
              autocomplete="off"
              @input="updateNode('label', $event)"
              @focus="emit('field-focus')"
              @blur="emit('field-blur')"
            />
            <label class="text-size" title="字号（地图坐标，随缩放变化）">
              <span>字号</span>
              <input
                class="text-size-input"
                type="number"
                min="4"
                max="96"
                step="0.5"
                :value="nodeSizeOf('label')"
                @change="submitTextSize('node', primaryNode?.id, 'label', $event)"
                @focus="emit('field-focus')"
                @blur="emit('field-blur')"
              />
            </label>
            <button
              type="button"
              class="text-reset"
              title="复位文字位置"
              @click="resetTextPosition('node', primaryNode?.id, 'label')"
            >
              ↺
            </button>
          </div>
          <p class="hint">默认居中；选中后可在画布上直接拖动，字号按地图坐标随缩放变化。</p>
        </div>

        <div class="field">
          <label for="node-name">备注名称 <span>可选</span></label>
          <div class="text-row">
            <input
              id="node-name"
              :value="primaryNode?.name ?? ''"
              placeholder="例如 起点 / 港口"
              autocomplete="off"
              @input="updateNode('name', $event)"
              @focus="emit('field-focus')"
              @blur="emit('field-blur')"
            />
            <label class="text-size" title="字号（地图坐标，随缩放变化）">
              <span>字号</span>
              <input
                class="text-size-input"
                type="number"
                min="4"
                max="96"
                step="0.5"
                :value="nodeSizeOf('name')"
                @change="submitTextSize('node', primaryNode?.id, 'name', $event)"
                @focus="emit('field-focus')"
                @blur="emit('field-blur')"
              />
            </label>
            <button
              type="button"
              class="text-reset"
              title="复位文字位置"
              @click="resetTextPosition('node', primaryNode?.id, 'name')"
            >
              ↺
            </button>
          </div>
        </div>

        <div class="field">
          <label for="node-region">区域 <span>可选</span></label>
          <div class="text-row">
            <input
              id="node-region"
              :value="primaryNode?.region ?? ''"
              placeholder="例如 北境"
              autocomplete="off"
              @input="updateNode('region', $event)"
              @focus="emit('field-focus')"
              @blur="emit('field-blur')"
            />
            <label class="text-size" title="字号（地图坐标，随缩放变化）">
              <span>字号</span>
              <input
                class="text-size-input"
                type="number"
                min="4"
                max="96"
                step="0.5"
                :value="nodeSizeOf('region')"
                @change="submitTextSize('node', primaryNode?.id, 'region', $event)"
                @focus="emit('field-focus')"
                @blur="emit('field-blur')"
              />
            </label>
            <button
              type="button"
              class="text-reset"
              title="复位文字位置"
              @click="resetTextPosition('node', primaryNode?.id, 'region')"
            >
              ↺
            </button>
          </div>
        </div>
      </template>

      <div v-if="hasArea" class="field">
        <label>区域（area）</label>
        <p class="hint">
          这是「面」图元：外形由顶点（points）决定，不是预置形状，所以这里没有形状 / 大小控件。
          顶点编辑在后续阶段提供；当前可改编号、名称、区域、颜色、透明度与边框。
        </p>
      </div>

      <div v-if="!hasArea" class="field">
        <label>形状</label>
        <div class="shape-grid" role="group" aria-label="节点形状">
          <button
            v-for="shape in NODE_SHAPES"
            :key="shape"
            type="button"
            :class="{ active: selectedShape === shape }"
            :aria-pressed="selectedShape === shape"
            :title="SHAPE_LABELS[shape]"
            @click="setShape(shape)"
          >
            <svg viewBox="0 0 24 24" class="shape-icon" aria-hidden="true">
              <circle v-if="shape === 'circle'" cx="12" cy="12" r="8" />
              <rect v-else-if="shape === 'rect'" x="5" y="6" width="14" height="12" />
              <ellipse
                v-else-if="shape === 'ellipse'"
                cx="12"
                cy="12"
                rx="9"
                ry="6"
              />
              <path v-else-if="shape === 'triangle'" d="M12 5 L20 18 L4 18 Z" />
              <path v-else d="M12 4 L19 8.5 L17 17 L7 17 L5 8.5 Z" />
            </svg>
            <span>{{ SHAPE_LABELS[shape] }}</span>
          </button>
        </div>
        <p class="hint">画布上选中节点后，可拖动 8 个手柄调整大小。</p>
      </div>

      <template v-if="!isMulti && !hasArea">
        <div class="field">
          <label>大小（地图坐标）</label>
          <div v-if="freeAspect" class="size-row">
            <label class="size-item">
              <span>宽</span>
              <input
                type="number"
                min="12"
                step="1"
                :value="Math.round(selectedWidth)"
                @change="setSize($event, false)"
              />
            </label>
            <label class="size-item">
              <span>高</span>
              <input
                type="number"
                min="12"
                step="1"
                :value="Math.round(selectedHeight)"
                @change="setHeight($event)"
              />
            </label>
          </div>
          <input
            v-else
            type="number"
            min="12"
            step="1"
            :value="Math.round(selectedWidth)"
            @change="setSize($event, true)"
          />
          <p class="hint">矩形 / 椭圆可独立调宽高（可调成正方形 / 圆形）；其他形状按比例缩放。</p>
        </div>

        <div v-if="selectedShape === 'polygon'" class="field">
          <label>多边形边数（3–12）</label>
          <input
            type="number"
            min="3"
            max="12"
            step="1"
            :value="selectedSides"
            @change="setSides($event)"
          />
        </div>
      </template>

      <div class="field">
        <label>颜色</label>
        <div class="color-row">
          <ColorPicker
            :model-value="primaryColor"
            label="填充颜色"
            @update:model-value="setNodeColorValue"
          />
          <button
            type="button"
            class="button"
            title="从屏幕任意位置取色（如底图）"
            @click="pickNodeColor"
          >
            滴管取色
          </button>
        </div>
        <p class="hint">浮层里的「系统取色 / 更多颜色」使用浏览器原生取色弹窗（Firefox / Chrome 自带滴管）；右侧按钮是 Chrome 快捷滴管。</p>
      </div>

      <div class="field">
        <label>边框</label>
        <div class="segmented" role="group" aria-label="边框显示">
          <button
            type="button"
            :class="{ active: primaryShowStroke }"
            :aria-pressed="primaryShowStroke"
            @click="setShowStroke(true)"
          >
            显示
          </button>
          <button
            type="button"
            :class="{ active: !primaryShowStroke }"
            :aria-pressed="!primaryShowStroke"
            @click="setShowStroke(false)"
          >
            隐藏
          </button>
        </div>
        <div v-if="primaryShowStroke" class="color-row border-color-row">
          <ColorPicker
            :model-value="primaryStroke"
            label="边框颜色"
            @update:model-value="setStrokeColorValue"
          />
          <button
            type="button"
            class="button"
            title="从屏幕任意位置取色"
            @click="pickStrokeColor"
          >
            滴管取色
          </button>
        </div>
        <label class="size-item cap-size">
          <span>边框粗细（地图坐标）</span>
          <input
            type="number"
            min="0"
            max="24"
            step="0.5"
            :value="primaryStrokeWidth"
            @change="setStrokeWidth"
            @focus="emit('field-focus')"
            @blur="emit('field-blur')"
          />
        </label>
      </div>

      <div class="field">
        <label>不透明度 {{ opacityPercent }}%</label>
        <input
          type="range"
          min="0"
          max="100"
          step="1"
          :value="opacityPercent"
          @input="setOpacity($event)"
          @focus="emit('field-focus')"
          @blur="emit('field-blur')"
        />
      </div>

      <dl v-if="!isMulti && !creating" class="meta">
        <div>
          <dt>稳定 ID</dt>
          <dd><code :title="primaryNode?.id">{{ primaryNode?.id }}</code></dd>
        </div>
        <div>
          <dt>地图坐标</dt>
          <dd>{{ coord(primaryNode?.x ?? 0) }}, {{ coord(primaryNode?.y ?? 0) }}</dd>
        </div>
      </dl>

      <button
        v-if="!creating"
        class="button danger block"
        type="button"
        @click="deleteSelected"
      >
        删除{{ isMulti ? ` ${selectedNodes.length} 个节点` : '节点' }}
        <template v-if="!isMulti && nodeConnectionCount">
          （连同 {{ nodeConnectionCount }} 条连接）</template
        >
      </button>
      <p v-if="!creating" class="hint center">删除后可用撤销恢复。</p>
    </template>

    <template v-else-if="selectedEdge">
      <header class="section-head">
        <div>
          <p class="eyebrow">
            连线<template v-if="creatingEdge"> · 新建</template>
            <template v-else> · {{ selectedEdge.directed ? '有向' : '无向' }}</template>
            <template v-if="!creatingEdge && edgeCount > 1"> · 多选</template>
          </p>
          <h2 v-if="creatingEdge">设置下次新建连线的默认样式</h2>
          <h2 v-else-if="edgeCount > 1">{{ edgeCount }} 条连接</h2>
          <h2 v-else>{{ selectedEdgeTitle }}</h2>
        </div>
      </header>

      <div v-if="edgeCount === 1 && !creatingEdge" class="endpoints">
        <button
          v-if="edgeFrom"
          type="button"
          class="endpoint"
          title="选中起点节点"
          @click="emit('select-node', edgeFrom.id)"
        >
          <span>{{ nodeLabel(edgeFrom) }}</span>
          <code>{{ edgeFrom.id }}</code>
        </button>
        <span class="endpoint-arrow">{{ selectedEdge.directed ? '→' : '↔' }}</span>
        <button
          v-if="edgeTo"
          type="button"
          class="endpoint"
          title="选中终点节点"
          @click="emit('select-node', edgeTo.id)"
        >
          <span>{{ nodeLabel(edgeTo) }}</span>
          <code>{{ edgeTo.id }}</code>
        </button>
      </div>

      <dl
        v-if="edgeCount === 1 && !creatingEdge && selectedEdgeBranch"
        class="meta branch-info"
      >
        <div>
          <dt>来源</dt>
          <dd>{{ selectedEdgeBranch.source }}</dd>
        </div>
        <div>
          <dt>连接点</dt>
          <dd>{{ selectedEdgeBranch.junction }}</dd>
        </div>
        <div>
          <dt>目标</dt>
          <dd>{{ selectedEdgeBranch.target }}</dd>
        </div>
      </dl>

      <p v-if="edgeCount > 1" class="hint">
        多选：下面的样式修改会应用到全部 {{ edgeCount }} 条连接。
      </p>

      <div class="field">
        <label>路线类型</label>
        <div class="segmented" role="group" aria-label="路线类型">
          <button
            v-for="type in edgeRouteTypes"
            :key="type"
            type="button"
            :class="{ active: selectedEdge.route.type === type }"
            :aria-pressed="selectedEdge.route.type === type"
            :disabled="type === 'polyline'"
            @click="setRoute('edge', type)"
          >
            {{ type === 'polyline' ? '多段线（现有）' : ROUTE_LABELS[type] }}
          </button>
        </div>
        <p v-if="selectedEdge.route.type === 'polyline'" class="hint">
          保留既有多段线路径；选择其他路线类型时才会转换。
        </p>
        <p class="hint">{{ ROUTE_HINTS[selectedEdge.route.type] }}</p>
      </div>

      <div
        v-if="
          selectedEdge.route.type === 'polyline' ||
          selectedEdge.route.type === 'orthogonal'
        "
        class="field"
      >
        <label>圆角半径 {{ Math.round(edgeCornerRadius) }}</label>
        <input
          type="range"
          min="0"
          :max="MAX_CORNER_RADIUS"
          step="1"
          :value="edgeCornerRadius"
          @input="setEdgeCornerRadius"
          @focus="emit('field-focus')"
          @blur="emit('field-blur')"
        />
      </div>

      <div class="field">
        <label>方向</label>
        <div class="segmented" role="group" aria-label="连接方向">
          <button
            type="button"
            :class="{ active: !selectedEdge.directed }"
            :aria-pressed="!selectedEdge.directed"
            @click="setEdgeDirected(false)"
          >
            无向
          </button>
          <button
            type="button"
            :class="{ active: selectedEdge.directed === true }"
            :aria-pressed="selectedEdge.directed === true"
            @click="setEdgeDirected(true)"
          >
            有向 A→B
          </button>
        </div>
        <p class="hint">有向时终点画箭头，且 A→B 与 B→A 是两条不同的线；视觉装饰仍可单独调整。</p>
      </div>

      <div class="field">
        <label>起点装饰</label>
        <LineCapPicker
          :cap="edgeStartCap"
          :arrow-style="edgeArrowStyle"
          @change="setEdgeStartCap"
        />
        <label class="cap-label">
          终点装饰
          <span v-if="selectedEdge.directed">（有向边固定为箭头）</span>
        </label>
        <LineCapPicker
          :cap="edgeEndCap"
          :arrow-style="edgeArrowStyle"
          :disabled="selectedEdge.directed === true"
          @change="setEdgeEndCap"
        />
        <label class="size-item cap-size">
          <span>装饰大小</span>
          <input
            type="number"
            min="4"
            max="64"
            step="1"
            :value="Math.round(edgeArrowSize)"
            @change="setEdgeArrowSize"
          />
        </label>
        <p class="hint">图标即效果；箭头画在节点外侧。</p>
      </div>

      <div class="field">
        <label>颜色</label>
        <div class="color-row">
          <ColorPicker
            :model-value="edgeColor"
            label="连线颜色"
            @update:model-value="setEdgeColorValue"
          />
          <button
            type="button"
            class="button"
            title="从屏幕任意位置取色"
            @click="pickEdgeColor"
          >
            滴管取色
          </button>
        </div>
      </div>

      <div class="field">
        <label>线型</label>
        <div class="segmented" role="group" aria-label="连线线型">
          <button
            v-for="dash in DASH_STYLES"
            :key="dash"
            type="button"
            :class="{ active: edgeDash === dash }"
            :aria-pressed="edgeDash === dash"
            @click="setEdgeDash(dash)"
          >
            {{ DASH_LABELS[dash] }}
          </button>
        </div>
      </div>

      <div class="field">
        <label>粗细（地图坐标）</label>
        <input
          type="number"
          min="1"
          max="24"
          step="1"
          :value="Math.round(edgeWidth)"
          @change="setEdgeWidth"
          @focus="emit('field-focus')"
          @blur="emit('field-blur')"
        />
      </div>

      <div class="field">
        <label>不透明度 {{ Math.round(edgeOpacity * 100) }}%</label>
        <input
          type="range"
          min="0"
          max="100"
          step="1"
          :value="Math.round(edgeOpacity * 100)"
          @input="setEdgeOpacity"
          @focus="emit('field-focus')"
          @blur="emit('field-blur')"
        />
      </div>

      <button
        v-if="selectedEdge.route.type !== 'straight'"
        type="button"
        class="button subtle block"
        @click="
          emit(
            'reset-route',
            'edge',
            creatingEdge ? [selectedEdge.id] : selection.edges,
          )
        "
      >
        重置路线形状（{{ selectedEdge.route.points.length }} 个控制点）
      </button>

      <dl v-if="!creatingEdge" class="meta">
        <div>
          <dt>连接 ID</dt>
          <dd><code :title="selectedEdge.id">{{ selectedEdge.id }}</code></dd>
        </div>
        <div>
          <dt>逻辑关系</dt>
          <dd>与路线形状无关，端点固定跟随节点</dd>
        </div>
      </dl>

      <button
        v-if="!creatingEdge"
        class="button danger block"
        type="button"
        @click="
          edgeCount > 1
            ? emit('delete-selection')
            : emit('delete-edge', selectedEdge.id)
        "
      >
        {{ edgeCount > 1 ? `删除全部 ${edgeCount} 条连接` : '删除连接' }}
      </button>
      <p v-if="!creatingEdge" class="hint center">删除后可用撤销恢复。</p>
    </template>

    <template v-else-if="selectedLine">
      <header class="section-head">
        <div>
          <p class="eyebrow">
            <template v-if="creatingLine">线条 · 新建</template>
            <template v-else>
              线条<template v-if="lineCount > 1"> · 多选</template>
            </template>
          </p>
          <h2 v-if="creatingLine">新建线条属性</h2>
          <h2 v-else-if="lineCount > 1">{{ lineCount }} 条线条</h2>
          <h2 v-else>线条</h2>
        </div>
      </header>

      <dl v-if="selectedLineBranch" class="meta branch-info">
        <div>
          <dt>来源</dt>
          <dd>{{ selectedLineBranch.source }}</dd>
        </div>
        <div>
          <dt>连接点</dt>
          <dd>{{ selectedLineBranch.junction }}</dd>
        </div>
        <div>
          <dt>目标</dt>
          <dd>{{ selectedLineBranch.target }}</dd>
        </div>
        <div v-if="selectedLineBranch.direction">
          <dt>方向</dt>
          <dd>{{ selectedLineBranch.direction }}</dd>
        </div>
      </dl>

      <p v-if="lineCount > 1" class="hint">
        多选：下面的样式修改会应用到全部 {{ lineCount }} 条线条。
      </p>

      <div v-if="lineCount === 1" class="field">
        <label>文字</label>
        <template v-if="selectedLine.route.type === 'polyline'">
          <p class="hint">折线按段命名：第 1 段从起点开始。</p>
          <div
            v-for="index in lineSegmentCount"
            :key="`seg-${index}`"
            class="text-line-row"
          >
            <span class="segment-tag">段 {{ index }}</span>
            <input
              :value="segmentLabelText(index - 1)"
              placeholder="（空）"
              autocomplete="off"
              @input="
                emit(
                  'update-line-segment-label',
                  selectedLine.id,
                  index - 1,
                  inputValue($event),
                )
              "
              @focus="emit('field-focus')"
              @blur="emit('field-blur')"
            />
            <input
              class="text-size-input"
              type="number"
              min="4"
              max="96"
              step="0.5"
              :value="segmentLabelSize(index - 1)"
              @change="submitTextSize('line', selectedLine.id, index - 1, $event)"
              @focus="emit('field-focus')"
              @blur="emit('field-blur')"
            />
            <button
              type="button"
              class="text-reset"
              title="复位这一段文字的位置"
              @click="resetTextPosition('line', selectedLine.id, index - 1)"
            >
              ↺
            </button>
          </div>
        </template>
        <template v-else>
          <div class="text-row">
            <input
              :value="selectedLine.label ?? ''"
              placeholder="（空）"
              autocomplete="off"
              @input="emit('update-line-label', selectedLine.id, inputValue($event))"
              @focus="emit('field-focus')"
              @blur="emit('field-blur')"
            />
            <label class="text-size" title="字号（地图坐标，随缩放变化）">
              <span>字号</span>
              <input
                class="text-size-input"
                type="number"
                min="4"
                max="96"
                step="0.5"
                :value="selectedLine.textStyle?.fontSize ?? 12"
                @change="submitTextSize('line', selectedLine.id, 'line', $event)"
                @focus="emit('field-focus')"
                @blur="emit('field-blur')"
              />
            </label>
            <button
              type="button"
              class="text-reset"
              title="复位文字位置"
              @click="resetTextPosition('line', selectedLine.id, 'line')"
            >
              ↺
            </button>
          </div>
        </template>
        <p class="hint">选中后可在画布上直接拖动文字；字号按地图坐标随缩放变化。</p>
      </div>

      <div class="field">
        <label>路线类型</label>
        <div class="segmented" role="group" aria-label="线条路线类型">
          <button
            v-for="type in lineRouteTypes"
            :key="type"
            type="button"
            :class="{ active: selectedLine.route.type === type }"
            :aria-pressed="selectedLine.route.type === type"
            :disabled="type === 'polyline'"
            @click="setRoute('line', type)"
          >
            {{ type === 'polyline' && !creatingLine ? '多段线（现有）' : ROUTE_LABELS[type] }}
          </button>
        </div>
        <p
          v-if="!creatingLine && selectedLine.route.type === 'polyline'"
          class="hint"
        >
          当前路线为多段线；选择下方类型可转换。
        </p>
        <p class="hint">{{ ROUTE_HINTS[selectedLine.route.type] }}</p>
      </div>

      <div
        v-if="
          selectedLine.route.type === 'polyline' ||
          selectedLine.route.type === 'orthogonal'
        "
        class="field"
      >
        <label>圆角半径 {{ Math.round(lineCornerRadius) }}</label>
        <input
          type="range"
          min="0"
          :max="MAX_CORNER_RADIUS"
          step="1"
          :value="lineCornerRadius"
          @input="setLineCornerRadius"
          @focus="emit('field-focus')"
          @blur="emit('field-blur')"
        />
      </div>

      <div class="field">
        <label>起点装饰</label>
        <LineCapPicker
          :cap="lineStartCap"
          :arrow-style="lineArrowStyle"
          @change="setLineStartCap"
        />
        <label class="cap-label">终点装饰</label>
        <LineCapPicker
          :cap="lineEndCap"
          :arrow-style="lineArrowStyle"
          @change="setLineEndCap"
        />
        <label class="size-item cap-size">
          <span>装饰大小</span>
          <input
            type="number"
            min="4"
            max="64"
            step="1"
            :value="Math.round(lineArrowSize)"
            @change="setLineArrowSize"
          />
        </label>
        <p class="hint">两端可独立设置；箭头方向沿线路切线向外。</p>
      </div>

      <div class="field">
        <label>线型</label>
        <div class="segmented" role="group" aria-label="线条线型">
          <button
            v-for="dash in DASH_STYLES"
            :key="dash"
            type="button"
            :class="{ active: lineDash === dash }"
            :aria-pressed="lineDash === dash"
            @click="setLineDash(dash)"
          >
            {{ DASH_LABELS[dash] }}
          </button>
        </div>
      </div>

      <div class="field">
        <label>颜色</label>
        <div class="color-row">
          <ColorPicker
            :model-value="lineColor"
            label="线条颜色"
            @update:model-value="setLineColorValue"
          />
          <button
            type="button"
            class="button"
            title="从屏幕任意位置取色"
            @click="pickLineColor"
          >
            滴管取色
          </button>
        </div>
      </div>

      <div class="field">
        <label>粗细（地图坐标）</label>
        <input
          type="number"
          min="1"
          max="24"
          step="1"
          :value="Math.round(lineWidth)"
          @change="setLineWidth"
          @focus="emit('field-focus')"
          @blur="emit('field-blur')"
        />
      </div>

      <div class="field">
        <label>不透明度 {{ Math.round(lineOpacity * 100) }}%</label>
        <input
          type="range"
          min="0"
          max="100"
          step="1"
          :value="Math.round(lineOpacity * 100)"
          @input="setLineOpacity"
          @focus="emit('field-focus')"
          @blur="emit('field-blur')"
        />
      </div>

      <button
        v-if="selectedLine.route.type !== 'straight'"
        type="button"
        class="button subtle block"
        @click="
          emit(
            'reset-route',
            'line',
            creatingLine ? [selectedLine.id] : selection.lines,
          )
        "
      >
        重置路线形状（{{ selectedLine.route.points.length }} 个控制点）
      </button>

      <dl v-if="!creatingLine" class="meta">
        <div>
          <dt>起点</dt>
          <dd v-if="selectedLinePoints">
            {{ coord(selectedLinePoints.from.x) }}, {{ coord(selectedLinePoints.from.y) }}
          </dd>
          <dd v-else>—</dd>
        </div>
        <div>
          <dt>终点</dt>
          <dd v-if="selectedLinePoints">
            {{ coord(selectedLinePoints.to.x) }}, {{ coord(selectedLinePoints.to.y) }}
          </dd>
          <dd v-else>—</dd>
        </div>
      </dl>

      <button
        v-if="!creatingLine"
        class="button danger block"
        type="button"
        @click="
          lineCount > 1
            ? emit('delete-selection')
            : emit('delete-line', selectedLine.id)
        "
      >
        {{ lineCount > 1 ? `删除全部 ${lineCount} 条线条` : '删除线条' }}
      </button>
      <p v-if="!creatingLine" class="hint center">删除后可用撤销恢复。</p>
    </template>

    <template v-else-if="selectedMeasurement">
      <header class="section-head">
        <div>
          <p class="eyebrow">
            测量<template v-if="measurementCount > 1"> · 多选</template>
          </p>
          <h2>
            {{
              measurementCount > 1
                ? `${measurementCount} 个测量`
                : selectedMeasurement.type === 'length'
                  ? '长度测量'
                  : '角度测量'
            }}
          </h2>
        </div>
      </header>

      <dl class="meta">
        <div v-for="(point, index) in selectedMeasurement.points" :key="index">
          <dt>{{ selectedMeasurement.type === 'angle' && index === 1 ? '顶点' : `点 ${index + 1}` }}</dt>
          <dd>{{ coord(point.x) }}, {{ coord(point.y) }}</dd>
        </div>
        <div>
          <dt>标签偏移</dt>
          <dd>
            {{ coord(selectedMeasurement.labelOffset.x) }},
            {{ coord(selectedMeasurement.labelOffset.y) }}
          </dd>
        </div>
      </dl>

      <p class="hint">
        数值由测量点决定：选中后可在画布上拖动端点，标签也可以直接拖动。
      </p>

      <button
        class="button danger block"
        type="button"
        @click="emit('delete-selection')"
      >
        {{ measurementCount > 1 ? `删除全部 ${measurementCount} 个测量` : '删除测量' }}
      </button>
      <p class="hint center">删除后可用撤销恢复。</p>
    </template>

    <div v-else class="empty-inspector">
      <div class="empty-icon" aria-hidden="true">↖</div>
      <h2>未选择对象</h2>
      <p>在画布上单击节点、连接、线条或测量，即可在这里查看属性。</p>
      <ul class="tips">
        <li>在画布空白处单击：新建节点（编辑模式开）</li>
        <li><kbd>C</kbd> 进入连接模式，依次点两个节点</li>
        <li><kbd>V</kbd> 返回选择模式</li>
        <li><kbd>Delete</kbd> 删除选中对象</li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.inspector {
  padding: 1rem 1rem 1.5rem;
}

.batch-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 1rem;
  padding: 0.55rem 0.7rem;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface-2);
}

.batch-bar span {
  font-size: 12px;
  color: var(--muted);
}

.section-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 1rem;
}

.eyebrow {
  margin: 0 0 0.15rem;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
}

.section-head h2 {
  margin: 0;
  font-size: 16px;
  line-height: 1.35;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.pill {
  flex: none;
  font-size: 11px;
  color: var(--muted);
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: 999px;
  padding: 0.2rem 0.55rem;
}

.field {
  margin-bottom: 1rem;
}

.field > label {
  display: block;
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-2);
  margin-bottom: 0.35rem;
}

.field > label span {
  font-weight: 400;
  color: var(--muted);
}

.field input {
  width: 100%;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: #fff;
  color: var(--ink);
  font: inherit;
  font-size: 13px;
  padding: 0.5rem 0.6rem;
  outline: none;
  transition: border-color 120ms ease, box-shadow 120ms ease;
}

.field input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px rgba(79, 70, 229, 0.12);
}

.hint {
  margin: 0.35rem 0 0;
  font-size: 11px;
  line-height: 1.5;
  color: var(--muted);
}

.hint.center {
  text-align: center;
  margin-top: 0.45rem;
}

.segmented {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 3px;
  padding: 3px;
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: 8px;
}

.segmented button {
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--ink-2);
  font: inherit;
  font-size: 12px;
  padding: 0.4rem 0.2rem;
  cursor: pointer;
}

.segmented button:hover {
  background: rgba(255, 255, 255, 0.7);
}

.segmented button.active {
  background: #fff;
  color: var(--accent);
  font-weight: 650;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.1);
}

.shape-grid {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 3px;
  padding: 3px;
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: 8px;
}

.shape-grid button {
  display: grid;
  place-items: center;
  gap: 0.2rem;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--ink-2);
  font: inherit;
  font-size: 9px;
  padding: 0.3rem 0.1rem 0.25rem;
  cursor: pointer;
}

.shape-grid button:hover {
  background: rgba(255, 255, 255, 0.7);
}

.shape-grid button.active {
  background: #fff;
  color: var(--accent);
  font-weight: 650;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.1);
}

.shape-icon {
  width: 20px;
  height: 20px;
  fill: currentColor;
  stroke: none;
}

.shape-grid button.active .shape-icon {
  stroke: currentColor;
}

.size-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.5rem;
}

/* 文字：内容 + 字号 + 复位 挤在同一行，省掉原本单独一行的字号/复位 */
.text-row {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}

.field .text-row > input {
  flex: 1;
  min-width: 0;
  width: auto;
}

.text-size {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  flex: none;
  font-size: 10px;
  color: var(--muted);
  white-space: nowrap;
}

.field .text-size-input {
  flex: none;
  width: 48px;
  padding: 0.5rem 0.3rem;
  text-align: center;
}

.text-line-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) 48px auto;
  gap: 0.35rem;
  align-items: center;
  margin-bottom: 0.35rem;
}

.segment-tag {
  font-size: 10px;
  color: var(--muted);
  white-space: nowrap;
}

.text-reset {
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 30px;
  height: 33px;
  border: 1px solid var(--line);
  background: #fff;
  color: var(--ink-2);
  border-radius: 6px;
  font: inherit;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
}

.text-reset:hover {
  border-color: #94a3b8;
  background: var(--surface-2);
}

.size-item {
  display: grid;
  gap: 0.25rem;
  font-size: 10px;
  color: var(--muted);
}

.size-item input,
.size-item select {
  width: 100%;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: #fff;
  color: var(--ink);
  font: inherit;
  font-size: 13px;
  padding: 0.5rem 0.6rem;
  outline: none;
}

.cap-label {
  display: block;
  margin: 0.55rem 0 0.3rem;
  font-size: 10px;
  font-weight: 600;
  color: var(--muted);
}

.cap-label span {
  font-weight: 400;
}

.cap-size {
  margin-top: 0.55rem;
}

.color-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.color-row .button {
  flex: 1;
}

.filter-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.4rem;
}

.filter-grid button {
  border: 1px solid var(--line);
  background: #fff;
  color: var(--ink-2);
  border-radius: 7px;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  padding: 0.55rem 0.4rem;
  cursor: pointer;
}

.filter-grid button:hover {
  border-color: var(--accent);
  color: var(--accent);
}

.border-color-row {
  margin-top: 0.5rem;
}

.endpoints {
  display: flex;
  align-items: stretch;
  gap: 0.35rem;
  margin-bottom: 1rem;
}

.endpoint {
  flex: 1;
  min-width: 0;
  text-align: left;
  border: 1px solid var(--line);
  background: #fff;
  border-radius: 7px;
  padding: 0.45rem 0.55rem;
  cursor: pointer;
  color: var(--ink);
  font: inherit;
}

.endpoint:hover {
  border-color: var(--accent);
}

.endpoint span {
  display: block;
  font-size: 13px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.endpoint code {
  display: block;
  margin-top: 0.2rem;
  font-size: 9px;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.endpoint-arrow {
  align-self: center;
  color: var(--muted);
  font-size: 14px;
}

.meta {
  margin: 1rem 0;
  padding: 0.75rem 0;
  border-top: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
  display: grid;
  gap: 0.55rem;
}

.meta div {
  display: grid;
  grid-template-columns: 70px 1fr;
  gap: 0.5rem;
  font-size: 11px;
}

.meta dt {
  color: var(--muted);
}

.meta dd {
  margin: 0;
  color: var(--ink-2);
  overflow-wrap: anywhere;
}

.meta code {
  font-size: 10px;
  color: var(--muted);
  background: var(--surface-2);
  padding: 0.1rem 0.3rem;
  border-radius: 3px;
}

.button {
  border: 1px solid var(--line);
  background: #fff;
  color: var(--ink-2);
  border-radius: 7px;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  padding: 0.5rem 0.7rem;
  cursor: pointer;
  transition: background 120ms ease, border-color 120ms ease;
}

.button:hover {
  border-color: #94a3b8;
  background: #f8fafc;
}

.button.block {
  width: 100%;
}

.button.danger {
  color: var(--danger);
  border-color: #fecaca;
}

.button.danger:hover {
  background: #fef2f2;
  border-color: #fca5a5;
}

.button.subtle {
  font-weight: 500;
  color: var(--muted);
}

.empty-inspector {
  padding: 1.5rem 0.5rem 0.5rem;
  text-align: center;
}

.empty-icon {
  width: 46px;
  height: 46px;
  margin: 0 auto 0.7rem;
  border-radius: 12px;
  background: var(--surface-2);
  color: var(--muted);
  display: grid;
  place-items: center;
  font-size: 20px;
}

.empty-inspector h2 {
  margin: 0 0 0.35rem;
  font-size: 15px;
}

.empty-inspector p {
  margin: 0;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.6;
}

.tips {
  list-style: none;
  padding: 0;
  margin: 1.2rem 0 0;
  text-align: left;
  display: grid;
  gap: 0.45rem;
}

.tips li {
  font-size: 12px;
  color: var(--ink-2);
}

.tips kbd {
  display: inline-block;
  min-width: 1.4rem;
  text-align: center;
  border: 1px solid var(--line);
  border-bottom-width: 2px;
  border-radius: 4px;
  background: #fff;
  font: inherit;
  font-size: 10px;
  padding: 0 3px;
  margin-right: 0.25rem;
  color: var(--muted);
}
</style>
