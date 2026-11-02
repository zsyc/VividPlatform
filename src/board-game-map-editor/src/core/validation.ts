import { connectionIdentity, nodeLabel } from './document'
import { isValidHexColor } from './color'
import { FORBIDDEN_PROP_KEYS, ROLE_PATTERN } from './io'
import {
  ARROW_STYLES,
  DASH_STYLES,
  LINE_CAPS,
  MEASUREMENT_TYPES,
  NODE_SHAPES,
  NODE_TEXT_KEYS,
  OBJECT_STATUSES,
  PRIMITIVES,
  ROUTE_TYPES,
  type BoardMap,
  type MapEdge,
  type MapLine,
  type MapMeasurement,
  type MapNode,
  type NodeTextKey,
  type ObjectSemantics,
  type ObjectStatus,
  type Primitive,
  type PropValue,
  type RouteShape,
} from '../types/map'
import { MAX_CORNER_RADIUS } from './geometry'
import { TEXT_SIZE_MAX, TEXT_SIZE_MIN } from './text'
import { buildTopology } from './topology'

export type IssueSeverity = 'error' | 'warning'

export interface ValidationIssue {
  id: string
  code: string
  severity: IssueSeverity
  message: string
  nodeId?: string
  edgeId?: string
  lineId?: string
}

export interface ValidationResult {
  errors: ValidationIssue[]
  warnings: ValidationIssue[]
  issues: ValidationIssue[]
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

type AddIssue = (
  severity: IssueSeverity,
  code: string,
  message: string,
  target?: { nodeId?: string; edgeId?: string; lineId?: string },
) => void

/** 文字样式（字号 + 偏移）的合法性。 */
function validateTextStyle(
  style: unknown,
  subject: string,
  where: string,
  target: { nodeId?: string; edgeId?: string },
  add: AddIssue,
): void {
  if (style === undefined) return
  if (!isRecord(style)) {
    add('error', 'invalid-text-style', `${subject}的 ${where} 不是对象。`, target)
    return
  }
  for (const key of Object.keys(style)) {
    if (key !== 'fontSize' && key !== 'offset') {
      add(
        'error',
        'invalid-text-style',
        `${subject}的 ${where} 含未知字段「${key}」。`,
        target,
      )
      return
    }
  }
  if (style.fontSize !== undefined) {
    if (
      !isFiniteNumber(style.fontSize) ||
      style.fontSize < TEXT_SIZE_MIN ||
      style.fontSize > TEXT_SIZE_MAX
    ) {
      add(
        'error',
        'invalid-font-size',
        `${subject}的 ${where}.fontSize 必须是 ${TEXT_SIZE_MIN}–${TEXT_SIZE_MAX} 的数值。`,
        target,
      )
    }
  }
  if (style.offset !== undefined) {
    const offset = style.offset
    if (
      !isRecord(offset) ||
      !isFiniteNumber(offset.x) ||
      !isFiniteNumber(offset.y)
    ) {
      add(
        'error',
        'invalid-text-offset',
        `${subject}的 ${where}.offset 不是有效坐标。`,
        target,
      )
    }
  }
}

/** 节点三类文字样式。 */
function validateNodeTextStyles(
  node: MapNode,
  subject: string,
  add: AddIssue,
): void {
  if (node.textStyles === undefined) return
  const target = { nodeId: node.id }
  if (!isRecord(node.textStyles)) {
    add(
      'error',
      'invalid-text-style',
      `${subject}的 textStyles 必须是对象。`,
      target,
    )
    return
  }
  for (const key of Object.keys(node.textStyles)) {
    if (!NODE_TEXT_KEYS.includes(key as NodeTextKey)) {
      add(
        'error',
        'invalid-text-style',
        `${subject}的 textStyles 含未知文字类型「${key}」。`,
        target,
      )
      continue
    }
    validateTextStyle(
      node.textStyles[key as NodeTextKey],
      subject,
      `textStyles.${key}`,
      target,
      add,
    )
  }
}

/** 线条的文字：整条名称 / 分段文字。 */
function validateLineText(line: MapLine, subject: string, add: AddIssue): void {
  if (line.label !== undefined && typeof line.label !== 'string') {
    add('error', 'invalid-line-label', `${subject}的 label 必须是字符串。`)
  }
  validateTextStyle(line.textStyle, subject, 'textStyle', {}, add)
  if (line.labels === undefined) return
  if (!Array.isArray(line.labels)) {
    add('error', 'invalid-segment-label', `${subject}的 labels 必须是数组。`)
    return
  }
  line.labels.forEach((entry, index) => {
    if (!isRecord(entry)) {
      add(
        'error',
        'invalid-segment-label',
        `${subject}的 labels[${index}] 不是对象。`,
      )
      return
    }
    if (typeof entry.text !== 'string') {
      add(
        'error',
        'invalid-segment-label',
        `${subject}的 labels[${index}].text 必须是字符串。`,
      )
      return
    }
    for (const key of Object.keys(entry)) {
      if (key !== 'text' && key !== 'fontSize' && key !== 'offset') {
        add(
          'error',
          'invalid-segment-label',
          `${subject}的 labels[${index}] 含未知字段「${key}」。`,
        )
        return
      }
    }
    validateTextStyle(
      { fontSize: entry.fontSize, offset: entry.offset },
      subject,
      `labels[${index}]`,
      {},
      add,
    )
  })
}

/** 四类对象共用的 role / props 校验。 */
function validateRoleProps(
  value: ObjectSemantics,
  subject: string,
  target: { nodeId?: string; edgeId?: string },
  add: AddIssue,
): void {
  if (value.role !== undefined) {
    if (typeof value.role !== 'string' || !ROLE_PATTERN.test(value.role)) {
      add(
        'error',
        'invalid-role',
        `${subject}的 role 不是合法格式（应匹配 ^[a-z0-9][a-z0-9:_-]{0,63}$）。`,
        target,
      )
    }
  }
  if (value.props === undefined) return
  if (!isRecord(value.props)) {
    add('error', 'invalid-props', `${subject}的 props 必须是对象。`, target)
    return
  }
  for (const [key, item] of Object.entries(value.props)) {
    if (FORBIDDEN_PROP_KEYS.includes(key)) {
      add(
        'error',
        'forbidden-prop-key',
        `${subject}的 props 含不允许的键「${key}」。`,
        target,
      )
      continue
    }
    const valid: PropValue | null =
      typeof item === 'string' || typeof item === 'boolean'
        ? item
        : typeof item === 'number' && Number.isFinite(item)
          ? item
          : null
    if (valid === null) {
      add(
        'error',
        'invalid-props',
        `${subject}的 props.${key} 只能是字符串、有限数值或布尔值。`,
        target,
      )
    }
  }
}

/** 节点独有的 primitive / area 几何 / 状态 / 来源校验。 */
function validateNodeSemantics(
  node: MapNode,
  subject: string,
  add: AddIssue,
): void {
  const target = { nodeId: node.id }
  if (
    node.primitive !== undefined &&
    !PRIMITIVES.includes(node.primitive as Primitive)
  ) {
    add(
      'error',
      'invalid-primitive',
      `${subject}的 primitive 必须是 spot 或 area。`,
      target,
    )
  }
  const isArea = node.primitive === 'area'
  if (!isArea && node.points !== undefined) {
    add(
      'error',
      'points-on-non-area',
      `${subject}不是 area，却设置了 points。`,
      target,
    )
  }
  if (isArea) {
    if (!Array.isArray(node.points) || node.points.length < 3) {
      add(
        'error',
        'area-points-count',
        `${subject}是 area，points 必须是至少 3 个顶点的数组。`,
        target,
      )
    } else {
      const invalid = node.points.some(
        (point) =>
          !point || !isFiniteNumber(point.x) || !isFiniteNumber(point.y),
      )
      if (invalid) {
        add(
          'error',
          'area-point-invalid',
          `${subject}的 area 顶点包含无效数值。`,
          target,
        )
      }
    }
    if (node.shape !== undefined || node.sides !== undefined) {
      add(
        'error',
        'area-shape-conflict',
        `${subject}是 area，不能再设置 shape / sides。`,
        target,
      )
    }
    if (node.width !== undefined || node.height !== undefined) {
      add(
        'warning',
        'area-size-ignored',
        `${subject}是 area，width / height 会被忽略。`,
        target,
      )
    }
    if (node.rotation !== undefined && node.rotation !== 0) {
      add(
        'warning',
        'area-rotation-ignored',
        `${subject}是 area，rotation 会被忽略。`,
        target,
      )
    }
  }

  if (
    node.status !== undefined &&
    (typeof node.status !== 'string' ||
      !OBJECT_STATUSES.includes(node.status as ObjectStatus))
  ) {
    add(
      'error',
      'invalid-status',
      `${subject}的 status 必须是 ${OBJECT_STATUSES.join(' / ')}。`,
      target,
    )
  }
  if (
    node.confidence !== undefined &&
    (!isFiniteNumber(node.confidence) ||
      node.confidence < 0 ||
      node.confidence > 1)
  ) {
    add(
      'error',
      'invalid-confidence',
      `${subject}的 confidence 必须是 0–1 的数值。`,
      target,
    )
  }
  if (node.source !== undefined) {
    const source = node.source as unknown
    if (!isRecord(source)) {
      add('error', 'invalid-source', `${subject}的 source 必须是对象。`, target)
    } else {
      if (source.imageId !== undefined && typeof source.imageId !== 'string') {
        add(
          'error',
          'invalid-source',
          `${subject}的 source.imageId 必须是字符串。`,
          target,
        )
      }
      if (source.pixelPoints !== undefined) {
        if (!Array.isArray(source.pixelPoints)) {
          add(
            'error',
            'invalid-source',
            `${subject}的 source.pixelPoints 必须是数组。`,
            target,
          )
        } else if (
          source.pixelPoints.some(
            (point) =>
              !isRecord(point) ||
              !isFiniteNumber(point.x) ||
              !isFiniteNumber(point.y),
          )
        ) {
          add(
            'error',
            'invalid-source',
            `${subject}的 source.pixelPoints 含无效坐标。`,
            target,
          )
        }
      }
      if (
        source.method !== undefined &&
        source.method !== 'manual' &&
        source.method !== 'cv' &&
        source.method !== 'ai'
      ) {
        add(
          'error',
          'invalid-source',
          `${subject}的 source.method 必须是 manual / cv / ai。`,
          target,
        )
      }
    }
  }
}

/** 连线和独立线条共用的路线校验。 */
function validateRouteShape(
  route: RouteShape | undefined,
  subject: string,
  target: { edgeId?: string },
  add: AddIssue,
): boolean {
  if (!route || !ROUTE_TYPES.includes(route.type)) {
    add('error', 'invalid-route-type', `${subject}的路线类型无效。`, target)
    return false
  }
  if (!Array.isArray(route.points)) {
    add('error', 'invalid-route-points', `${subject}的控制点不是数组。`, target)
    return false
  }
  const invalidPoint = route.points.some(
    (point) => !point || !isFiniteNumber(point.x) || !isFiniteNumber(point.y),
  )
  if (invalidPoint) {
    add('error', 'invalid-route-point', `${subject}的控制点包含无效数值。`, target)
    return false
  }

  if (route.type === 'straight' && route.points.length > 0) {
    add(
      'error',
      'unused-route-points',
      `${subject}是直线，但带有 ${route.points.length} 个不会显示的控制点。`,
      target,
    )
  }
  if (route.type === 'polyline' && route.points.length === 0) {
    add(
      'error',
      'polyline-without-points',
      `${subject}是折线，但没有控制点；请改用直线或至少添加 1 个控制点。`,
      target,
    )
  }
  if (route.type === 'bezier' && route.points.length !== 2) {
    add(
      'error',
      'bezier-point-count',
      `${subject}的贝塞尔曲线需要 2 个控制点（当前 ${route.points.length} 个）。`,
      target,
    )
  }
  if (route.cornerRadius !== undefined) {
    if (
      route.type !== 'polyline' &&
      route.type !== 'orthogonal'
    ) {
      add(
        'error',
        'invalid-corner-radius',
        `${subject}的圆角只支持折线和正交路线。`,
        target,
      )
    } else if (
      !isFiniteNumber(route.cornerRadius) ||
      route.cornerRadius < 0 ||
      route.cornerRadius > MAX_CORNER_RADIUS
    ) {
      add(
        'error',
        'invalid-corner-radius',
        `${subject}的圆角半径必须是 0–${MAX_CORNER_RADIUS} 的数值。`,
        target,
      )
    }
  }
  return true
}

export function validateMap(map: BoardMap): ValidationResult {
  const errors: ValidationIssue[] = []
  const warnings: ValidationIssue[] = []
  let sequence = 0

  const add = (
    severity: IssueSeverity,
    code: string,
    message: string,
    target: { nodeId?: string; edgeId?: string; lineId?: string } = {},
  ): void => {
    const issue: ValidationIssue = {
      id: `issue-${(sequence += 1)}`,
      code,
      severity,
      message,
      ...target,
    }
    if (severity === 'error') errors.push(issue)
    else warnings.push(issue)
  }

  const nodeById = new Map<string, MapNode>()
  const labelGroups = new Map<string, MapNode[]>()

  for (const node of map.nodes as MapNode[]) {
    if (typeof node.id !== 'string' || node.id.trim() === '') {
      add('error', 'invalid-node-id', '存在缺少稳定 ID 的节点。')
    } else if (nodeById.has(node.id)) {
      add('error', 'duplicate-node-id', `节点 ID「${node.id}」重复。`, {
        nodeId: node.id,
      })
    } else {
      nodeById.set(node.id, node)
    }

    if (!isFiniteNumber(node.x) || !isFiniteNumber(node.y)) {
      add(
        'error',
        'invalid-node-coordinate',
        `节点「${nodeLabel(node)}」的坐标不是有效数值。`,
        { nodeId: node.id },
      )
    }

    if (typeof node.label !== 'string' || node.label.trim() === '') {
      add('warning', 'missing-label', `节点 ${node.id} 没有显示编号/名称。`, {
        nodeId: node.id,
      })
    } else {
      const key = node.label.trim()
      const group = labelGroups.get(key)
      if (group) group.push(node)
      else labelGroups.set(key, [node])
    }

    if (node.shape !== undefined && !NODE_SHAPES.includes(node.shape)) {
      add(
        'error',
        'invalid-node-shape',
        `节点「${nodeLabel(node)}」的形状无效（应为 circle/rect/ellipse/triangle/polygon）。`,
        { nodeId: node.id },
      )
    }
    if (
      node.width !== undefined &&
      (!isFiniteNumber(node.width) || node.width <= 0)
    ) {
      add(
        'error',
        'invalid-node-size',
        `节点「${nodeLabel(node)}」的宽度不是大于 0 的有效数值。`,
        { nodeId: node.id },
      )
    }
    if (
      node.height !== undefined &&
      (!isFiniteNumber(node.height) || node.height <= 0)
    ) {
      add(
        'error',
        'invalid-node-size',
        `节点「${nodeLabel(node)}」的高度不是大于 0 的有效数值。`,
        { nodeId: node.id },
      )
    }
    if (
      node.sides !== undefined &&
      (!Number.isInteger(node.sides) || node.sides < 3 || node.sides > 12)
    ) {
      add(
        'error',
        'invalid-node-sides',
        `节点「${nodeLabel(node)}」的多边形边数必须是 3–12 的整数。`,
        { nodeId: node.id },
      )
    }
    if (
      node.color !== undefined &&
      (typeof node.color !== 'string' || !isValidHexColor(node.color))
    ) {
      add(
        'error',
        'invalid-node-color',
        `节点「${nodeLabel(node)}」的填充色不是 #rrggbb 形式。`,
        { nodeId: node.id },
      )
    }
    if (
      node.opacity !== undefined &&
      (!isFiniteNumber(node.opacity) || node.opacity < 0 || node.opacity > 1)
    ) {
      add(
        'error',
        'invalid-node-opacity',
        `节点「${nodeLabel(node)}」的不透明度必须是 0–1 的数值。`,
        { nodeId: node.id },
      )
    }
    if (
      node.stroke !== undefined &&
      (typeof node.stroke !== 'string' || !isValidHexColor(node.stroke))
    ) {
      add(
        'error',
        'invalid-node-stroke',
        `节点「${nodeLabel(node)}」的边框色不是 #rrggbb 形式。`,
        { nodeId: node.id },
      )
    }
    if (node.showStroke !== undefined && typeof node.showStroke !== 'boolean') {
      add(
        'error',
        'invalid-node-show-stroke',
        `节点「${nodeLabel(node)}」的 showStroke 必须是布尔值。`,
        { nodeId: node.id },
      )
    }
    if (
      node.rotation !== undefined &&
      !isFiniteNumber(node.rotation)
    ) {
      add(
        'error',
        'invalid-node-rotation',
        `节点「${nodeLabel(node)}」的旋转角不是有效数值。`,
        { nodeId: node.id },
      )
    }

    // ---- schema v3：图元 / 语义字段 ----
    const subject = `节点「${nodeLabel(node)}」`
    validateNodeSemantics(node, subject, add)
    validateNodeTextStyles(node, subject, add)
    validateRoleProps(node, subject, { nodeId: node.id }, add)
  }

  for (const [label, nodes] of labelGroups) {
    if (nodes.length > 1) {
      add(
        'warning',
        'duplicate-label',
        `显示编号「${label}」重复（${nodes.length} 个节点）。`,
        { nodeId: nodes[0].id },
      )
    }
  }

  const connectedNodeIds = new Set<string>()
  const edgeIds = new Set<string>()
  const connectionKeys = new Map<string, MapEdge>()

  for (const edge of map.edges as MapEdge[]) {
    if (typeof edge.id !== 'string' || edge.id.trim() === '') {
      add('error', 'invalid-edge-id', '存在缺少稳定 ID 的连接。')
    } else if (edgeIds.has(edge.id)) {
      add('error', 'duplicate-edge-id', `连接 ID「${edge.id}」重复。`, {
        edgeId: edge.id,
      })
    } else {
      edgeIds.add(edge.id)
    }

    const from = nodeById.get(edge.from)
    const to = nodeById.get(edge.to)
    if (!from) {
      add(
        'error',
        'missing-endpoint',
        `连接 ${edge.id} 引用了不存在的起点节点「${String(edge.from)}」。`,
        { edgeId: edge.id },
      )
    }
    if (!to) {
      add(
        'error',
        'missing-endpoint',
        `连接 ${edge.id} 引用了不存在的终点节点「${String(edge.to)}」。`,
        { edgeId: edge.id },
      )
    }
    if (from) connectedNodeIds.add(from.id)
    if (to) connectedNodeIds.add(to.id)

    if (edge.from === edge.to && from) {
      add(
        'warning',
        'self-loop',
        `连接「${nodeLabel(from)}」到自身的自环。`,
        { edgeId: edge.id },
      )
    }

    const key = connectionIdentity(edge)
    const previous = connectionKeys.get(key)
    if (previous) {
      const fromName = nodeLabel(nodeById.get(edge.from))
      const toName = nodeLabel(nodeById.get(edge.to))
      add(
        'warning',
        'duplicate-connection',
        `「${fromName}」与「${toName}」之间存在重复连接。`,
        { edgeId: edge.id },
      )
    } else {
      connectionKeys.set(key, edge)
    }

    if (
      edge.color !== undefined &&
      (typeof edge.color !== 'string' || !isValidHexColor(edge.color))
    ) {
      add(
        'error',
        'invalid-edge-color',
        `连接 ${edge.id} 的描边色不是 #rrggbb 形式。`,
        { edgeId: edge.id },
      )
    }
    if (edge.directed !== undefined && typeof edge.directed !== 'boolean') {
      add(
        'error',
        'invalid-edge-directed',
        `连接 ${edge.id} 的 directed 必须是布尔值。`,
        { edgeId: edge.id },
      )
    }
    if (
      edge.width !== undefined &&
      (!isFiniteNumber(edge.width) || edge.width < 1 || edge.width > 24)
    ) {
      add(
        'error',
        'invalid-edge-width',
        `连接 ${edge.id} 的粗细必须是 1–24 的数值。`,
        { edgeId: edge.id },
      )
    }
    if (
      edge.dash !== undefined &&
      !DASH_STYLES.includes(edge.dash)
    ) {
      add(
        'error',
        'invalid-edge-dash',
        `连接 ${edge.id} 的线型必须是 solid / dashed / dotted。`,
        { edgeId: edge.id },
      )
    }
    if (
      edge.opacity !== undefined &&
      (!isFiniteNumber(edge.opacity) || edge.opacity < 0 || edge.opacity > 1)
    ) {
      add(
        'error',
        'invalid-edge-opacity',
        `连接 ${edge.id} 的不透明度必须是 0–1。`,
        { edgeId: edge.id },
      )
    }
    if (edge.startCap !== undefined && !LINE_CAPS.includes(edge.startCap)) {
      add(
        'error',
        'invalid-edge-cap',
        `连接 ${edge.id} 的起点装饰无效。`,
        { edgeId: edge.id },
      )
    }
    if (edge.endCap !== undefined && !LINE_CAPS.includes(edge.endCap)) {
      add(
        'error',
        'invalid-edge-cap',
        `连接 ${edge.id} 的终点装饰无效。`,
        { edgeId: edge.id },
      )
    }
    if (edge.arrowStyle !== undefined && !ARROW_STYLES.includes(edge.arrowStyle)) {
      add(
        'error',
        'invalid-edge-arrow-style',
        `连接 ${edge.id} 的箭头样式无效。`,
        { edgeId: edge.id },
      )
    }
    if (
      edge.arrowSize !== undefined &&
      (!isFiniteNumber(edge.arrowSize) ||
        edge.arrowSize < 4 ||
        edge.arrowSize > 64)
    ) {
      add(
        'error',
        'invalid-edge-arrow-size',
        `连接 ${edge.id} 的箭头大小必须是 4–64。`,
        { edgeId: edge.id },
      )
    }
    if (
      edge.directed === true &&
      edge.endCap !== undefined &&
      edge.endCap !== 'arrow' &&
      edge.endCap !== 'hollow-arrow'
    ) {
      add(
        'warning',
        'directed-without-arrow',
        `连接 ${edge.id} 是有向的，但终点不是箭头。`,
        { edgeId: edge.id },
      )
    }

    validateRouteShape(edge.route, `连接 ${edge.id} `, { edgeId: edge.id }, add)
    validateRoleProps(edge, `连接 ${edge.id} `, { edgeId: edge.id }, add)
  }

  const lineIds = new Set<string>()
  for (const line of map.lines as MapLine[]) {
    if (typeof line.id !== 'string' || line.id.trim() === '') {
      add('error', 'invalid-line-id', '存在缺少稳定 ID 的线条。')
    } else if (lineIds.has(line.id)) {
      add('error', 'duplicate-line-id', `线条 ID「${line.id}」重复。`)
    } else {
      lineIds.add(line.id)
    }

    if (
      !line.from ||
      !isFiniteNumber(line.from.x) ||
      !isFiniteNumber(line.from.y)
    ) {
      add('error', 'invalid-line-point', `线条 ${line.id} 的起点不是有效坐标。`)
    }
    if (!line.to || !isFiniteNumber(line.to.x) || !isFiniteNumber(line.to.y)) {
      add('error', 'invalid-line-point', `线条 ${line.id} 的终点不是有效坐标。`)
    }
    if (
      line.from &&
      line.to &&
      isFiniteNumber(line.from.x) &&
      isFiniteNumber(line.from.y) &&
      isFiniteNumber(line.to.x) &&
      isFiniteNumber(line.to.y) &&
      line.from.x === line.to.x &&
      line.from.y === line.to.y &&
      line.route.points.length === 0
    ) {
      add('warning', 'zero-length-line', `线条 ${line.id} 的两个端点重合。`)
    }
    if (
      line.color !== undefined &&
      (typeof line.color !== 'string' || !isValidHexColor(line.color))
    ) {
      add('error', 'invalid-line-color', `线条 ${line.id} 的颜色不是 #rrggbb 形式。`)
    }
    if (
      line.width !== undefined &&
      (!isFiniteNumber(line.width) || line.width < 1 || line.width > 24)
    ) {
      add('error', 'invalid-line-width', `线条 ${line.id} 的粗细必须是 1–24 的数值。`)
    }
    if (line.dash !== undefined && !DASH_STYLES.includes(line.dash)) {
      add(
        'error',
        'invalid-line-dash',
        `线条 ${line.id} 的线型必须是 solid / dashed / dotted。`,
      )
    }
    if (
      line.opacity !== undefined &&
      (!isFiniteNumber(line.opacity) || line.opacity < 0 || line.opacity > 1)
    ) {
      add('error', 'invalid-line-opacity', `线条 ${line.id} 的不透明度必须是 0–1。`)
    }
    if (line.startCap !== undefined && !LINE_CAPS.includes(line.startCap)) {
      add('error', 'invalid-line-cap', `线条 ${line.id} 的起点装饰无效。`)
    }
    if (line.endCap !== undefined && !LINE_CAPS.includes(line.endCap)) {
      add('error', 'invalid-line-cap', `线条 ${line.id} 的终点装饰无效。`)
    }
    if (line.arrowStyle !== undefined && !ARROW_STYLES.includes(line.arrowStyle)) {
      add('error', 'invalid-line-arrow-style', `线条 ${line.id} 的箭头样式无效。`)
    }
    if (
      line.arrowSize !== undefined &&
      (!isFiniteNumber(line.arrowSize) ||
        line.arrowSize < 4 ||
        line.arrowSize > 64)
    ) {
      add('error', 'invalid-line-arrow-size', `线条 ${line.id} 的箭头大小必须是 4–64。`)
    }

    validateRouteShape(line.route, `线条 ${line.id} `, {}, add)
    validateLineText(line, `线条 ${line.id} `, add)
    validateRoleProps(line, `线条 ${line.id} `, {}, add)
  }

  const measurementIds = new Set<string>()
  for (const measurement of map.measurements as MapMeasurement[]) {
    if (typeof measurement.id !== 'string' || measurement.id.trim() === '') {
      add('error', 'invalid-measurement-id', '存在缺少稳定 ID 的测量。')
    } else if (measurementIds.has(measurement.id)) {
      add('error', 'duplicate-measurement-id', `测量 ID「${measurement.id}」重复。`)
    } else {
      measurementIds.add(measurement.id)
    }

    if (!MEASUREMENT_TYPES.includes(measurement.type)) {
      add('error', 'invalid-measurement-type', `测量 ${measurement.id} 的类型无效。`)
    }
    const expected = measurement.type === 'length' ? 2 : 3
    if (
      !Array.isArray(measurement.points) ||
      measurement.points.length !== expected
    ) {
      add(
        'error',
        'invalid-measurement-points',
        `测量 ${measurement.id} 需要 ${expected} 个点。`,
      )
    }
    const invalidPoint = measurement.points.some(
      (point) => !point || !isFiniteNumber(point.x) || !isFiniteNumber(point.y),
    )
    if (invalidPoint) {
      add('error', 'invalid-measurement-points', `测量 ${measurement.id} 的点包含无效坐标。`)
    }
    if (
      !measurement.labelOffset ||
      !isFiniteNumber(measurement.labelOffset.x) ||
      !isFiniteNumber(measurement.labelOffset.y)
    ) {
      add('error', 'invalid-measurement-offset', `测量 ${measurement.id} 的标签偏移无效。`)
    }

    validateRoleProps(measurement, `测量 ${measurement.id} `, {}, add)
  }

  for (const node of map.nodes) {
    if (!connectedNodeIds.has(node.id)) {
      add(
        'warning',
        'isolated-node',
        `节点「${nodeLabel(node)}」没有连接（孤立节点）。`,
        { nodeId: node.id },
      )
    }
  }

  for (const issue of buildTopology(map).issues) {
    add('warning', issue.code, issue.message, { lineId: issue.lineId })
  }

  return {
    errors,
    warnings,
    issues: [...errors, ...warnings],
  }
}
