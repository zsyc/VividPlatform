import type { BoardMap, MapLine, Point } from '../types/map'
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

function sourcePoint(
  map: BoardMap,
  target: 'line' | 'edge',
  id: string,
  index: number,
): Point | null {
  const route =
    target === 'edge'
      ? map.edges.find((edge) => edge.id === id)?.route
      : map.lines.find((line) => line.id === id)?.route
  return route?.points[index] ?? null
}

function sourceOf(line: MapLine): {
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

function targetOf(line: MapLine): TopologyConnection['target'] {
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
  const end =
    props.branchToEnd === 'from' || props.branchToEnd === 'to'
      ? props.branchToEnd
      : null
  return end ? { type: 'line-end', id, end } : { type: 'unbound' }
}

/**
 * Build the logical graph implied by branch metadata. This is derived, not
 * persisted: every branch junction resolves back to its source route point.
 */
export function buildTopology(map: BoardMap): TopologyGraph {
  const junctions = new Map<string, TopologyJunction>()
  const connections: TopologyConnection[] = []
  const issues: TopologyIssue[] = []

  for (const line of map.lines) {
    if (line.role !== 'branch') continue
    const source = sourceOf(line)
    if (!source) {
      issues.push({
        code: 'branch-missing-source',
        lineId: line.id,
        message: `分支「${line.id}」缺少源连接点信息。`,
      })
      continue
    }
    const point = sourcePoint(map, source.target, source.id, source.index)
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
    const target = targetOf(line)
    if (target.type === 'node') {
      if (!map.nodes.some((node) => node.id === target.id)) {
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
      const targetLine = map.lines.find((item) => item.id === target.id)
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

  const addChain = (
    start: string,
    end: string,
    breakpoints: string[],
    prefix: string,
    kind: 'line' | 'edge',
  ): void => {
    const chain = [start, ...breakpoints, end]
    for (let index = 0; index < chain.length - 1; index += 1) {
      edges.push({
        id: `${prefix}:${index}`,
        from: chain[index],
        to: chain[index + 1],
        kind,
      })
    }
  }

  for (const line of map.lines) {
    if (line.role === 'branch') continue
    const sourceJunctions = sortByIndex(
      [...junctions.values()].filter(
        (junction) =>
          junction.source.target === 'line' && junction.source.id === line.id,
      ),
    )
    addChain(
      `line:${line.id}:from`,
      `line:${line.id}:to`,
      sourceJunctions.map((junction) => `junction:${junction.id}`),
      `line-edge:${line.id}`,
      'line',
    )
  }

  for (const edge of map.edges) {
    if (!nodes.has(`node:${edge.from}`) || !nodes.has(`node:${edge.to}`)) {
      continue
    }
    const sourceJunctions = sortByIndex(
      [...junctions.values()].filter(
        (junction) =>
          junction.source.target === 'edge' && junction.source.id === edge.id,
      ),
    )
    addChain(
      `node:${edge.from}`,
      `node:${edge.to}`,
      sourceJunctions.map((junction) => `junction:${junction.id}`),
      `graph-edge:${edge.id}`,
      'edge',
    )
  }

  for (const connection of connections) {
    const from = `junction:${connection.junctionId}`
    let to: string
    if (connection.target.type === 'node') {
      to = `node:${connection.target.id}`
    } else if (connection.target.type === 'line-end') {
      to = `line:${connection.target.id}:${connection.target.end}`
    } else {
      to = `unbound:${connection.branchId}`
      const branch = map.lines.find((line) => line.id === connection.branchId)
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
    edges.push({
      id: `branch:${connection.branchId}`,
      from,
      to,
      kind: 'branch',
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
