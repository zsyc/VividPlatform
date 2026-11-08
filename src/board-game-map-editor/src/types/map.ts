/** 地图文件版本。结构变化时递增，并在导入时明确拒绝未知版本。 */
export const SCHEMA_VERSION = 7 as const

export const ROUTE_TYPES = ['straight', 'polyline', 'bezier', 'orthogonal'] as const
export type RouteType = (typeof ROUTE_TYPES)[number]

/** 通用图元。area = 闭合填充面；spot = 有位置的命中点（原有全部节点形状）。 */
export const PRIMITIVES = ['spot', 'area'] as const
export type Primitive = (typeof PRIMITIVES)[number]

/** 对象来源状态。accepted = 人工确认；candidate = 自动提取待确认。 */
export const OBJECT_STATUSES = [
  'accepted',
  'candidate',
  'unsupported',
  'ignored',
] as const
export type ObjectStatus = (typeof OBJECT_STATUSES)[number]

export type PropValue = string | number | boolean

/** 提取来源：原始图片像素坐标留档，便于重新配准。 */
export interface ObjectSource {
  imageId?: string
  /** 原图中的像素点（不参与渲染） */
  pixelPoints?: Point[]
  method?: 'manual' | 'cv' | 'ai'
}

/** 四类对象共用的语义字段（全部可选）。 */
export interface ObjectSemantics {
  /** 仅节点使用；缺省 'spot' */
  primitive?: Primitive
  /** 自由角色名，如 'block-space'；本阶段只校验格式，不解释含义 */
  role?: string
  /** 归属对象 id（如 area 的 id），用于将来分组 */
  groupId?: string
  props?: Record<string, PropValue>
  /** 缺省 'accepted' */
  status?: ObjectStatus
  /** 0–1，仅 candidate 有意义 */
  confidence?: number
  source?: ObjectSource
}

/**
 * 文字的排版属性（几何与线条共用）：
 * 字号与偏移都用**地图坐标**，所以缩放时文字随图形一起变大变小。
 */
export interface TextStyle {
  /** 字号（地图坐标）；缺省按文字类型取默认值 */
  fontSize?: number
  /** 相对默认锚点的偏移（地图坐标） */
  offset?: Point
}

/** 节点三类文字各自的排版。 */
export interface NodeTextStyles {
  label?: TextStyle
  name?: TextStyle
  region?: TextStyle
}

/** 线条的分段文字：折线每段一个；直线/贝塞尔/正交只有 index 0 一个。 */
export interface SegmentLabel extends TextStyle {
  text: string
}

/** 节点文字类型。 */
export const NODE_TEXT_KEYS = ['label', 'name', 'region'] as const
export type NodeTextKey = (typeof NODE_TEXT_KEYS)[number]

/** 节点形状。缺省为 circle。 */
export const NODE_SHAPES = ['circle', 'rect', 'ellipse', 'triangle', 'polygon'] as const
export type NodeShape = (typeof NODE_SHAPES)[number]

/** 线型：实线 / 虚线 / 点线。 */
export const DASH_STYLES = ['solid', 'dashed', 'dotted'] as const
export type DashStyle = (typeof DASH_STYLES)[number]

/** 线条端点装饰。 */
export const LINE_CAPS = [
  'none',
  'arrow',
  'dot',
  'hollow-dot',
  'hollow-arrow',
  'bar',
  'hollow-bar',
] as const
export type LineCap = (typeof LINE_CAPS)[number]

/** 箭头外观。 */
export const ARROW_STYLES = ['triangle', 'open', 'bar'] as const
export type ArrowStyle = (typeof ARROW_STYLES)[number]

export interface Point {
  x: number
  y: number
}

/**
 * 地图节点。
 * id 只用于程序引用，永不随显示编号变化；label 才是棋盘上的编号/名称。
 * shape/width/height/sides 都是可选字段，缺省分别按 circle / 50×50 / 5 处理。
 */
export interface MapNode extends Point, ObjectSemantics {
  id: string
  label: string
  name?: string
  region?: string
  /** 形状：circle | rect | ellipse | triangle | polygon；area 上无意义 */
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
  /** 边框粗细（地图坐标），缺省 2 */
  strokeWidth?: number
  /** 是否显示边框；缺省 true */
  showStroke?: boolean
  /** 绕节点中心的旋转角（度），缺省 0；area 上无意义 */
  rotation?: number
  /** 仅 primitive==='area'：闭合面顶点（地图坐标），首尾不重复 */
  points?: Point[]
  /** 三类文字（编号 / 名称 / 区域）的字号与偏移 */
  textStyles?: NodeTextStyles
}

/**
 * 连线端点。只保存引用，不复制目标坐标：
 * - node：地图节点；
 * - edge-junction：某条连线路线上的 Junction，必须带 owner edgeId。
 */
export type MapEdgeEndpoint =
  | { kind: 'node'; nodeId: string }
  | { kind: 'edge-junction'; edgeId: string; junctionId: string }

/**
 * 线条端点：
 * - free：自由世界坐标（独立线条）；
 * - node：视觉锚定到节点，随节点移动，但**不构成游戏拓扑**；
 * - line-junction：同一线条域内另一条 MapLine 路线上的 Junction。
 */
export type MapLineEndpoint =
  | { kind: 'free'; point: Point }
  | { kind: 'node'; nodeId: string }
  | { kind: 'line-junction'; lineId: string; junctionId: string }

/**
 * 连线路线上的连接点（拓扑锚点）。归属于它所在的 MapEdge。
 * id 才是稳定身份；pointIdx 指向该边 route.points 的下标。
 */
export interface MapEdgeJunction {
  id: string
  pointIdx: number
  /**
   * 贝塞尔曲线上的参数（0–1）。存在时表示锚点不在控制点上，
   * 而在这条贝塞尔曲线的 t 处；pointIdx 仅用于排序与校验。
   */
  t?: number
}

/**
 * 线条路线上的连接点（仅线条域）。归属于它所在的 MapLine，
 * 供其它 MapLine 作为分支起点共享；不参与游戏拓扑。
 */
export interface MapLineJunction {
  id: string
  pointIdx: number
  /** 贝塞尔曲线上的参数（0–1），含义同 MapEdgeJunction.t。 */
  t?: number
}

/**
 * 路线的视觉形状。points 只保存中间控制点 / waypoint，且始终是地图坐标。
 * 端点不存进 points —— 连线由 from/to 节点决定，独立线条由 from/to 坐标决定。
 */
export interface RouteShape {
  type: RouteType
  points: Point[]
  /** 仅 polyline / orthogonal：拐角圆角半径（地图坐标），缺省 0 = 尖角。 */
  cornerRadius?: number
}

/** 路径（连线 / 线条）共用的视觉属性。 */
export interface PathStyle {
  /** 描边颜色（#rrggbb） */
  color?: string
  /** 描边粗细（地图坐标） */
  width?: number
  /** 线型，缺省 solid */
  dash?: DashStyle
  /** 不透明度（0–1），缺省 1 */
  opacity?: number
  /** 起点装饰，缺省 none */
  startCap?: LineCap
  /** 终点装饰；有向连线缺省 arrow */
  endCap?: LineCap
  /** 箭头外观，缺省 triangle */
  arrowStyle?: ArrowStyle
  /** 箭头大小（地图坐标），缺省 14 */
  arrowSize?: number
}

/** 路径（连线 / 线条）共用的文字。折线每段一个标签，其他路线类型只用 index 0。 */
export interface PathText {
  /** 显示名称（缺省空） */
  label?: string
  /** 整条路径名称的字号与偏移 */
  textStyle?: TextStyle
  labels?: SegmentLabel[]
}

/**
 * 游戏拓扑中的一条连接。端点引用 MapNode 或本连线上的 Junction；
 * 从 Junction 出发的分支同样是 MapEdge。
 */
export interface MapEdge extends PathStyle, PathText, Pick<ObjectSemantics, 'role' | 'props'> {
  id: string
  from: MapEdgeEndpoint
  to: MapEdgeEndpoint
  route: RouteShape
  /** 路线上的连接点（拓扑锚点）；被同域连线共享。 */
  junctions?: MapEdgeJunction[]
  /** 有向：true 时 from→to，且与反向连接视为不同连接；缺省 false = 无向 */
  directed?: boolean
}

/**
 * 视觉线条：两个端点（自由坐标 / 节点视觉锚定 / 同域 Junction）
 * + 路线形状 + 线型 + 两端装饰。不参与游戏拓扑。
 */
export interface MapLine extends PathStyle, PathText, Pick<ObjectSemantics, 'role' | 'props'> {
  id: string
  from: MapLineEndpoint
  to: MapLineEndpoint
  route: RouteShape
  /** 路线上的连接点，供同域线条分支共享；不参与游戏拓扑。 */
  junctions?: MapLineJunction[]
}

/** 测量标注类型。 */
export const MEASUREMENT_TYPES = ['length', 'angle'] as const
export type MeasurementType = (typeof MEASUREMENT_TYPES)[number]

/**
 * 记录在地图上的测量标注：
 * length 用 2 个点（距离），angle 用 3 个点（第 2 个为顶点）。
 * labelOffset 是数值标签相对默认位置（长度=线段中垂线、角度=内角平分线）的偏移。
 */
export interface MapMeasurement extends Pick<ObjectSemantics, 'role' | 'props'> {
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

export type EditorMode = 'select' | 'connect' | 'line' | 'area' | 'measure'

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
