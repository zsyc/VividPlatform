/** 地图文件版本。结构变化时递增，并在导入时明确拒绝未知版本。 */
export const SCHEMA_VERSION = 1 as const

export const ROUTE_TYPES = ['straight', 'polyline', 'bezier'] as const
export type RouteType = (typeof ROUTE_TYPES)[number]

export interface Point {
  x: number
  y: number
}

/**
 * 地图节点。
 * id 只用于程序引用，永不随显示编号变化；label 才是棋盘上的编号/名称。
 */
export interface MapNode extends Point {
  id: string
  label: string
  name?: string
  region?: string
}

/**
 * 路线的视觉形状。points 只保存控制点，且始终是地图坐标。
 * 端点不存进 points —— 它们永远是 from/to 节点本身。
 */
export interface RouteShape {
  type: RouteType
  points: Point[]
}

/** 无向连接：from/to 的书写顺序不代表方向。 */
export interface MapEdge {
  id: string
  from: string
  to: string
  route: RouteShape
}

export interface BoardMap {
  schemaVersion: typeof SCHEMA_VERSION
  title: string
  createdAt: string
  updatedAt: string
  nodes: MapNode[]
  edges: MapEdge[]
}

export interface Viewport {
  /** 地图原点在屏幕上的 x 偏移（CSS 像素） */
  x: number
  /** 地图原点在屏幕上的 y 偏移（CSS 像素） */
  y: number
  /** 缩放倍率 */
  k: number
}

export type EditorMode = 'select' | 'add' | 'connect'

export type Selection =
  | { kind: 'none' }
  | { kind: 'node'; id: string }
  | { kind: 'edge'; id: string }
