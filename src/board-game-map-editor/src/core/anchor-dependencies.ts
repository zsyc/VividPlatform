import type { BoardMap } from '../types/map'

/**
 * 锚点几何依赖环检测。
 *
 * Junction 的坐标由它所属路径（MapEdge / MapLine）的路线解析得出；
 * 而路径的路线又依赖它自己的两个端点。端点是 Junction 引用时，就形成
 * “路径 → 端点 Junction → 所属路径” 的依赖。
 *
 * 拓扑图允许成环（A→B→A 是合法走法），但**几何定位依赖必须是 DAG**，
 * 否则坐标无法确定。这里只做结构检测，不计算坐标。
 */

interface DependencyEdge {
  from: string
  to: string
  reason: string
}

function collectDependencies(map: BoardMap): DependencyEdge[] {
  const deps: DependencyEdge[] = []
  for (const edge of map.edges) {
    for (const endpoint of [edge.from, edge.to]) {
      if (endpoint.kind !== 'edge-junction') continue
      deps.push({
        from: `edge:${edge.id}`,
        to: `edge:${endpoint.edgeId}`,
        reason: `连线「${edge.id}」的端点引用了连线「${endpoint.edgeId}」的连接点「${endpoint.junctionId}」`,
      })
    }
  }
  for (const line of map.lines) {
    for (const endpoint of [line.from, line.to]) {
      if (endpoint.kind !== 'line-junction') continue
      deps.push({
        from: `line:${line.id}`,
        to: `line:${endpoint.lineId}`,
        reason: `线条「${line.id}」的端点引用了线条「${endpoint.lineId}」的连接点「${endpoint.junctionId}」`,
      })
    }
  }
  return deps
}

const WHITE = 0
const GRAY = 1
const BLACK = 2

/**
 * 若线条 lineId 的一个端点改为引用 targetLineId 上的 Junction，是否会形成依赖环。
 * 用于拖动端点时的即时拒绝，避免把线条拖成无法解析的环。
 */
export function lineReferenceWouldCycle(
  map: BoardMap,
  lineId: string,
  targetLineId: string,
): boolean {
  if (lineId === targetLineId) return true
  const deps = new Map<string, string[]>()
  for (const line of map.lines) {
    const owners: string[] = []
    for (const endpoint of [line.from, line.to]) {
      if (endpoint.kind === 'line-junction') owners.push(endpoint.lineId)
    }
    deps.set(line.id, owners)
  }
  const seen = new Set<string>()
  const stack = [targetLineId]
  while (stack.length > 0) {
    const current = stack.pop()!
    if (current === lineId) return true
    if (seen.has(current)) continue
    seen.add(current)
    for (const next of deps.get(current) ?? []) stack.push(next)
  }
  return false
}

/**
 * 返回所有锚点依赖环的可读描述；空数组表示几何依赖无环。
 * 同一个环只报告一次。
 */
export function detectAnchorCycles(map: BoardMap): string[] {
  const deps = collectDependencies(map)
  const outgoing = new Map<string, DependencyEdge[]>()
  const nodes = new Set<string>()
  for (const dep of deps) {
    nodes.add(dep.from)
    nodes.add(dep.to)
    const list = outgoing.get(dep.from)
    if (list) list.push(dep)
    else outgoing.set(dep.from, [dep])
  }

  const color = new Map<string, number>()
  const reported = new Set<string>()
  const problems: string[] = []

  for (const start of nodes) {
    if ((color.get(start) ?? WHITE) !== WHITE) continue
    // 迭代 DFS：栈里保存节点与下一个待访问的出边下标。
    const stack: Array<{ node: string; index: number }> = [{ node: start, index: 0 }]
    const path: DependencyEdge[] = []
    color.set(start, GRAY)

    while (stack.length > 0) {
      const frame = stack[stack.length - 1]
      const edges = outgoing.get(frame.node) ?? []
      if (frame.index >= edges.length) {
        color.set(frame.node, BLACK)
        stack.pop()
        path.pop()
        continue
      }
      const dep = edges[frame.index]
      frame.index += 1
      const state = color.get(dep.to) ?? WHITE
      if (state === GRAY) {
        // 找到回边：从 path 中截出环。
        const cycleStart = path.findIndex((item) => item.from === dep.to)
        const cycle = cycleStart >= 0 ? path.slice(cycleStart) : [...path]
        cycle.push(dep)
        const key = cycle
          .map((item) => item.from)
          .sort()
          .join('|')
        if (!reported.has(key)) {
          reported.add(key)
          const chain = cycle.map((item) => item.reason).join('；')
          problems.push(`连接点坐标存在循环依赖：${chain}。`)
        }
        continue
      }
      if (state === BLACK) continue
      color.set(dep.to, GRAY)
      path.push(dep)
      stack.push({ node: dep.to, index: 0 })
    }
    path.length = 0
  }

  return problems
}
