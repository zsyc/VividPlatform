import type { BoardMap, MapEdge, MapLine, Point } from '../types/map'
import type {
  TopologyConnection,
  TopologyEdge,
  TopologyGraph,
  TopologyIssue,
  TopologyJunction,
  TopologyNode,
} from '../types/topology'

export type {
  TopologyConnection,
  TopologyGraph,
  TopologyIssue,
  TopologyIssueCode,
  TopologyJunction,
  TopologySnapshot,
} from '../types/topology'

/** 连接点在拓扑图里的稳定 key：所属连线 + 连线内部的 Junction ID。 */
function junctionKey(edgeId: string, junctionId: string): string {
  return `edge:${edgeId}:${junctionId}`
}

function legacySourcePoint(
  lineById: Map<string, MapLine>,
  edgeById: Map<string, MapEdge>,
  target: 'line' | 'edge',
  id: string,
  index: number,
): Point | null {
  const route =
    target === 'edge'
      ? edgeById.get(id)?.route
      : lineById.get(id)?.route
  return route?.points[index] ?? null
}

function legacySourceOf(line: MapLine): {
  target: 'line' | 'edge'
  id: string
  index: number
} | null {
  const props = line.props
  if (!props) return null
  const target =
    props.branchTarget === 'line' || props.branchTarget === 'edge'
      ? props.branchTarget
      : null
  const id = typeof props.branchFrom === 'string' ? props.branchFrom : null
  const index =
    typeof props.branchIndex === 'number' ? props.branchIndex : null
  if (!target || !id || index === null) return null
  return { target, id, index }
}

function legacyTargetOf(line: MapLine): TopologyConnection['target'] {
  const props = line.props
  if (!props) return { type: 'unbound' }
  const type =
    props.branchToType === 'node' || props.branchToType === 'line'
      ? props.branchToType
      : null
  const id =
    typeof props.branchToId === 'string' ? props.branchToId : null
  if (!type || !id) return { type: 'unbound' }
  if (type === 'node') return { type: 'node', id }
  const index =
    typeof props.branchToIndex === 'number' ? props.branchToIndex : null
  if (index !== null) return { type: 'line-point', id, index }
  const end =
    props.branchToEnd === 'from' || props.branchToEnd === 'to'
      ? props.branchToEnd
      : null
  return end ? { type: 'line-end', id, end } : { type: 'unbound' }
}

/**
 * Build the logical graph implied by map geometry.
 *
 * Two sources are supported:
 * - structured MapEdge junctions (schema v5): owner edge + stable junction id;
 * - legacy MapLine branches stored in `props` (source object + route point index).
 *
 * The graph is always derived; `map` remains the single source of truth.
 */
export function buildTopology(map: BoardMap): TopologyGraph {
  const junctions = new Map<string, TopologyJunction>()
  const connections: TopologyConnection[] = []
  const issues: TopologyIssue[] = []
  const branchLineIds = new Set<string>()
  const nodeIds = new Set(map.nodes.map((node) => node.id))
  const lineById = new Map(map.lines.map((line) => [line.id, line]))
  const edgeById = new Map(map.edges.map((edge) => [edge.id, edge]))

  // 1) 先登记所有结构化连接点，后续才能解析 junction → junction 目标。
  for (const edge of map.edges) {
    for (const junction of edge.junctions ?? []) {
      const key = junctionKey(edge.id, junction.id)
      const point = edge.route.points[junction.pointIdx]
      if (!point) {
        issues.push({
          code: 'branch-source-missing',
          lineId: junction.branches[0]?.lineId ?? '',
          message: `连线「${edge.id}」的连接点「${junction.id}」指向的路线点已不存在。`,
        })
        continue
      }
      junctions.set(key, {
        id: key,
        point: { x: point.x, y: point.y },
        source: { target: 'edge', id: edge.id, index: junction.pointIdx },
        branchIds: junction.branches.map((branch) => branch.lineId),
      })
      for (const branch of junction.branches) branchLineIds.add(branch.lineId)
    }
  }

  // 2) 结构化分支关系。
  for (const edge of map.edges) {
    for (const junction of edge.junctions ?? []) {
      const fromKey = junctionKey(edge.id, junction.id)
      if (!junctions.has(fromKey)) continue
      for (const branch of junction.branches) {
        const line = lineById.get(branch.lineId)
        if (!line) {
          issues.push({
            code: 'branch-line-missing',
            lineId: branch.lineId,
            message: `分支线条「${branch.lineId}」不存在。`,
          })
          continue
        }
        if (branch.target.type === 'node') {
          if (!nodeIds.has(branch.target.id)) {
            issues.push({
              code: 'branch-target-missing',
              lineId: branch.lineId,
              message: `分支「${branch.lineId}」绑定的节点「${branch.target.id}」已不存在。`,
            })
            connections.push({
              branchId: branch.lineId,
              junctionId: fromKey,
              target: { type: 'unbound' },
              direction: branch.direction,
            })
          } else {
            connections.push({
              branchId: branch.lineId,
              junctionId: fromKey,
              target: { type: 'node', id: branch.target.id },
              direction: branch.direction,
            })
          }
          continue
        }
        const targetEdgeId = branch.target.edgeId ?? ''
        const targetKey = junctionKey(targetEdgeId, branch.target.id)
        if (!junctions.has(targetKey)) {
          issues.push({
            code: 'branch-target-missing',
            lineId: branch.lineId,
            message: `分支「${branch.lineId}」绑定的连接点已不存在。`,
          })
          connections.push({
            branchId: branch.lineId,
            junctionId: fromKey,
            target: { type: 'unbound' },
            direction: branch.direction,
          })
          continue
        }
        connections.push({
          branchId: branch.lineId,
          junctionId: fromKey,
          target: {
            type: 'junction',
            edgeId: targetEdgeId,
            id: branch.target.id,
          },
          direction: branch.direction,
        })
      }
    }
  }

  // 3) 旧式 MapLine 分支（props 记录源对象 + 路线点下标）。
  for (const line of map.lines) {
    if (line.role !== 'branch') continue
    const source = legacySourceOf(line)
    if (!source) {
      issues.push({
        code: 'branch-missing-source',
        lineId: line.id,
        message: `分支「${line.id}」缺少源连接点信息。`,
      })
      continue
    }
    const point = legacySourcePoint(
      lineById,
      edgeById,
      source.target,
      source.id,
      source.index,
    )
    if (!point) {
      issues.push({
        code: 'branch-source-missing',
        lineId: line.id,
        message: `分支「${line.id}」的源连接点已不存在。`,
      })
      continue
    }
    const junctionId = `${source.target}:${source.id}:${source.index}`
    const junction = junctions.get(junctionId)
    if (junction) {
      junction.branchIds.push(line.id)
    } else {
      junctions.set(junctionId, {
        id: junctionId,
        point: { x: point.x, y: point.y },
        source,
        branchIds: [line.id],
      })
    }
    const target = legacyTargetOf(line)
    if (target.type === 'node') {
      if (!nodeIds.has(target.id)) {
        issues.push({
          code: 'branch-target-missing',
          lineId: line.id,
          message: `分支「${line.id}」绑定的节点已不存在。`,
        })
        connections.push({
          branchId: line.id,
          junctionId,
          target: { type: 'unbound' },
        })
      } else {
        connections.push({ branchId: line.id, junctionId, target })
      }
    } else if (target.type === 'line-end') {
      const targetLine = lineById.get(target.id)
      if (!targetLine) {
        issues.push({
          code: 'branch-target-missing',
          lineId: line.id,
          message: `分支「${line.id}」绑定的线条已不存在。`,
        })
        connections.push({
          branchId: line.id,
          junctionId,
          target: { type: 'unbound' },
        })
      } else {
        connections.push({ branchId: line.id, junctionId, target })
      }
    } else if (target.type === 'line-point') {
      const targetLine = lineById.get(target.id)
      const targetPoint = targetLine?.route.points[target.index]
      if (!targetLine || !targetPoint) {
        issues.push({
          code: 'branch-target-missing',
          lineId: line.id,
          message: `分支「${line.id}」绑定的线条角点已不存在。`,
        })
        connections.push({
          branchId: line.id,
          junctionId,
          target: { type: 'unbound' },
        })
      } else {
        const targetJunctionId = `line:${target.id}:${target.index}`
        const targetJunction = junctions.get(targetJunctionId)
        if (targetJunction) {
          targetJunction.branchIds.push(line.id)
        } else {
          junctions.set(targetJunctionId, {
            id: targetJunctionId,
            point: { x: targetPoint.x, y: targetPoint.y },
            source: {
              target: 'line',
              id: target.id,
              index: target.index,
            },
            branchIds: [line.id],
          })
        }
        connections.push({ branchId: line.id, junctionId, target })
      }
    } else {
      connections.push({ branchId: line.id, junctionId, target })
    }
  }

  const nodes = new Map<string, TopologyNode>()
  const edges: TopologyEdge[] = []
  const addNode = (node: TopologyNode): void => {
    if (!nodes.has(node.id)) nodes.set(node.id, node)
  }
  for (const node of map.nodes) {
    addNode({
      id: `node:${node.id}`,
      type: 'node',
      x: node.x,
      y: node.y,
      label: node.name || node.label || node.id,
    })
  }
  for (const line of map.lines) {
    if (line.role === 'branch' || branchLineIds.has(line.id)) continue
    addNode({
      id: `line:${line.id}:from`,
      type: 'line-end',
      x: line.from.x,
      y: line.from.y,
      label: `${line.label || line.id} 起点`,
    })
    addNode({
      id: `line:${line.id}:to`,
      type: 'line-end',
      x: line.to.x,
      y: line.to.y,
      label: `${line.label || line.id} 终点`,
    })
  }
  for (const junction of junctions.values()) {
    addNode({
      id: `junction:${junction.id}`,
      type: 'junction',
      x: junction.point.x,
      y: junction.point.y,
      label: '连接点',
    })
  }

  const sortByIndex = (items: TopologyJunction[]) =>
    [...items].sort((a, b) => a.source.index - b.source.index)

  // 按所属对象分桶，避免每条线 / 边都扫描全部连接点。
  const lineJunctions = new Map<string, TopologyJunction[]>()
  const edgeJunctions = new Map<string, TopologyJunction[]>()
  for (const junction of junctions.values()) {
    const bucket =
      junction.source.target === 'line' ? lineJunctions : edgeJunctions
    const list = bucket.get(junction.source.id)
    if (list) list.push(junction)
    else bucket.set(junction.source.id, [junction])
  }

  const addChain = (
    start: string,
    end: string,
    breakpoints: string[],
    prefix: string,
    kind: 'line' | 'edge',
    directed: boolean,
  ): void => {
    const chain = [start, ...breakpoints, end]
    for (let index = 0; index < chain.length - 1; index += 1) {
      edges.push({
        id: `${prefix}:${index}`,
        from: chain[index],
        to: chain[index + 1],
        kind,
        directed,
      })
    }
  }

  for (const line of map.lines) {
    if (line.role === 'branch' || branchLineIds.has(line.id)) continue
    const sourceJunctions = sortByIndex(lineJunctions.get(line.id) ?? [])
    addChain(
      `line:${line.id}:from`,
      `line:${line.id}:to`,
      sourceJunctions.map((junction) => `junction:${junction.id}`),
      `line-edge:${line.id}`,
      'line',
      false,
    )
  }

  for (const edge of map.edges) {
    if (!nodes.has(`node:${edge.from}`) || !nodes.has(`node:${edge.to}`)) {
      continue
    }
    const sourceJunctions = sortByIndex(edgeJunctions.get(edge.id) ?? [])
    addChain(
      `node:${edge.from}`,
      `node:${edge.to}`,
      sourceJunctions.map((junction) => `junction:${junction.id}`),
      `graph-edge:${edge.id}`,
      'edge',
      edge.directed === true,
    )
  }

  for (const connection of connections) {
    let from = `junction:${connection.junctionId}`
    let to: string
    if (connection.target.type === 'node') {
      to = `node:${connection.target.id}`
    } else if (connection.target.type === 'line-end') {
      to = `line:${connection.target.id}:${connection.target.end}`
    } else if (connection.target.type === 'line-point') {
      to = `junction:line:${connection.target.id}:${connection.target.index}`
    } else if (connection.target.type === 'junction') {
      to = `junction:${junctionKey(connection.target.edgeId, connection.target.id)}`
    } else {
      to = `unbound:${connection.branchId}`
      const branch = lineById.get(connection.branchId)
      if (branch) {
        addNode({
          id: to,
          type: 'unbound',
          x: branch.to.x,
          y: branch.to.y,
          label: '未绑定分支',
        })
      }
    }
    if (!nodes.has(from) || !nodes.has(to)) continue
    const directed =
      connection.direction === 'forward' || connection.direction === 'reverse'
    if (connection.direction === 'reverse') {
      const swapped = from
      from = to
      to = swapped
    }
    edges.push({
      id: `branch:${connection.branchId}`,
      from,
      to,
      kind: 'branch',
      directed,
    })
  }

  return {
    junctions: [...junctions.values()],
    connections,
    nodes: [...nodes.values()],
    edges,
    issues,
  }
}
