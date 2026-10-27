import { connectionKey, nodeLabel } from './document'
import { ROUTE_TYPES, type BoardMap, type MapEdge, type MapNode } from '../types/map'

export type IssueSeverity = 'error' | 'warning'

export interface ValidationIssue {
  id: string
  code: string
  severity: IssueSeverity
  message: string
  nodeId?: string
  edgeId?: string
}

export interface ValidationResult {
  errors: ValidationIssue[]
  warnings: ValidationIssue[]
  issues: ValidationIssue[]
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

export function validateMap(map: BoardMap): ValidationResult {
  const errors: ValidationIssue[] = []
  const warnings: ValidationIssue[] = []
  let sequence = 0

  const add = (
    severity: IssueSeverity,
    code: string,
    message: string,
    target: { nodeId?: string; edgeId?: string } = {},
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

    const key = connectionKey(String(edge.from), String(edge.to))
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

    const route = edge.route
    if (!route || !ROUTE_TYPES.includes(route.type)) {
      add('error', 'invalid-route-type', `连接 ${edge.id} 的路线类型无效。`, {
        edgeId: edge.id,
      })
      continue
    }
    if (!Array.isArray(route.points)) {
      add('error', 'invalid-route-points', `连接 ${edge.id} 的控制点不是数组。`, {
        edgeId: edge.id,
      })
      continue
    }
    const invalidPoint = route.points.some(
      (point) => !point || !isFiniteNumber(point.x) || !isFiniteNumber(point.y),
    )
    if (invalidPoint) {
      add(
        'error',
        'invalid-route-point',
        `连接 ${edge.id} 的控制点包含无效数值。`,
        { edgeId: edge.id },
      )
    }

    if (route.type === 'straight' && route.points.length > 0) {
      add(
        'warning',
        'unused-route-points',
        `连接 ${edge.id} 是直线，但带有 ${route.points.length} 个不会显示的控制点。`,
        { edgeId: edge.id },
      )
    }
    if (route.type === 'polyline' && route.points.length === 0) {
      add(
        'warning',
        'polyline-without-points',
        `连接 ${edge.id} 是折线，但没有控制点，将按直线显示。`,
        { edgeId: edge.id },
      )
    }
    if (route.type === 'bezier' && route.points.length !== 2) {
      add(
        'error',
        'bezier-point-count',
        `连接 ${edge.id} 的贝塞尔曲线需要 2 个控制点（当前 ${route.points.length} 个）。`,
        { edgeId: edge.id },
      )
    }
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

  return {
    errors,
    warnings,
    issues: [...errors, ...warnings],
  }
}
