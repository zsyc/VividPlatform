/** 地图文件版本。结构变化时递增，并在导入时明确拒绝未知版本。 */
export const SCHEMA_VERSION = 1 as const

export const ROUTE_TYPES = ['straight', 'polyline', 'bezier'] as const
export type RouteType = (typeof ROUTE_TYPES)[number]

/** 节点形状。缺省为 circle（兼容旧存档）。 */
export const NODE_SHAPES = ['circle', 'rect', 'ellipse', 'triangle', 'polygon'] as const
export type NodeShape = (typeof NODE_SHAPES)[number]

export interface Point {
  x: number
  y: number
}

/**
 * 地图节点。
 * id 只用于程序引用，永不随显示编号变化；label 才是棋盘上的编号/名称。
 * shape/width/height/sides 都是可选字段，缺省分别按 circle / 40×40 / 5 处理，
 * 因此旧版本导出的地图（没有这些字段）仍能原样导入。
 */
export interface MapNode extends Point {
  id: string
  label: string
  name?: string
  region?: string
  /** 形状：circle | rect | ellipse | triangle | polygon */
  shape?: NodeShape
  /** 外接矩形宽度（地图坐标）；circle 用 width=height 表示直径 */
  width?: number
  /** 外接矩形高度（地图坐标） */
  height?: number
  /** 仅 polygon：正多边形边数（3–12） */
  sides?: number
  /** 填充颜色（#rrggbb）；缺省用默认白色，覆盖选中高亮也保留 */
  color?: string
  /** 不透明度（0–1），缺省 1 */
  opacity?: number
  /** 边框（描边）颜色（#rrggbb），缺省用默认深灰 #475569 */
  stroke?: string
  /** 是否显示边框；缺省 true */
  showStroke?: boolean
  /** 绕节点中心的旋转角（度），缺省 0 */
  rotation?: number
}

/**
 * 路线的视觉形状。points 只保存控制点，且始终是地图坐标。
 * 端点不存进 points —— 它们永远是 from/to 节点本身。
 */
export interface RouteShape {
  type: RouteType
  points: Point[]
}

/** 无向连接：from/to 的书写顺序不代表方向；directed=true 时 from→to 画箭头。 */
export interface MapEdge {
  id: string
  from: string
  to: string
  route: RouteShape
  /** 描边颜色（#rrggbb），缺省用默认灰色 */
  color?: string
  /** 有向：true 时 from→to 画箭头，且与反向连接视为不同连接；缺省 false = 无向 */
  directed?: boolean
}

/** 裸线条的端点装饰类型。 */
export const LINE_CAPS = ['none', 'arrow', 'dot', 'hollow-dot', 'hollow-arrow'] as const
export type LineCap = (typeof LINE_CAPS)[number]

/**
 * 独立线条（不是节点之间的连接）：
 * 两个世界坐标端点 + 颜色 + 粗细 + 端点类型（两端一致）。
 */
export interface MapLine {
  id: string
  from: Point
  to: Point
  /** 线条颜色（#rrggbb），缺省深灰 */
  color?: string
  /** 粗细（地图坐标），渲染时随缩放放大；缺省 3 */
  width?: number
  /** 端点类型（箭头 / 圆点 / 空心圆点 / 空心箭头），两端一致；缺省 none */
  cap?: LineCap
  /** 线型：true = 虚线，缺省 false = 实线 */
  dashed?: boolean
}

/** 测量标注类型。 */
export const MEASUREMENT_TYPES = ['length', 'angle'] as const
export type MeasurementType = (typeof MEASUREMENT_TYPES)[number]

/**
 * 记录在地图上的测量标注：
 * length 用 2 个点（距离），angle 用 3 个点（第 2 个为顶点）。
 * labelOffset 是数值标签相对默认位置（长度=线段中垂线、角度=内角平分线）的偏移。
 */
export interface MapMeasurement {
  id: string
  type: MeasurementType
  points: Point[]
  labelOffset: Point
}

export interface BoardMap {
  schemaVersion: typeof SCHEMA_VERSION
  title: string
  createdAt: string
  updatedAt: string
  nodes: MapNode[]
  edges: MapEdge[]
  lines: MapLine[]
  measurements: MapMeasurement[]
}

export interface Viewport {
  /** 地图原点在屏幕上的 x 偏移（CSS 像素） */
  x: number
  /** 地图原点在屏幕上的 y 偏移（CSS 像素） */
  y: number
  /** 缩放倍率 */
  k: number
}

export type EditorMode = 'select' | 'connect' | 'line' | 'measure'

/** 选择状态：节点可多选，连线/线条也可与节点同时被选中（框选混合）；测量单选用 ID。 */
export interface Selection {
  nodes: string[]
  edges: string[]
  lines: string[]
  measurements: string[]
}

export function emptySelection(): Selection {
  return { nodes: [], edges: [], lines: [], measurements: [] }
}

export function isSelectionEmpty(selection: Selection): boolean {
  return (
    selection.nodes.length === 0 &&
    selection.edges.length === 0 &&
    selection.lines.length === 0 &&
    selection.measurements.length === 0
  )
}
