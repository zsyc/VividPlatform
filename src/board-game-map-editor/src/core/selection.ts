import type { Selection } from '../types/map'
import { emptySelection, isSelectionEmpty } from '../types/map'

export type SelectKind = 'node' | 'edge' | 'line' | 'measurement'

/** 单选：用单个对象替换整个选择状态。 */
export function selectSingle(kind: SelectKind, id: string): Selection {
  switch (kind) {
    case 'node':
      return { nodes: [id], edges: [], lines: [], measurements: [] }
    case 'edge':
      return { nodes: [], edges: [id], lines: [], measurements: [] }
    case 'line':
      return { nodes: [], edges: [], lines: [id], measurements: [] }
    case 'measurement':
      return { nodes: [], edges: [], lines: [], measurements: [id] }
  }
}

/** Ctrl+点击节点：从多选中切换加入/移出，保留其它类型的选中。 */
export function toggleNode(current: Selection, id: string): Selection {
  const nodes = [...current.nodes]
  const index = nodes.indexOf(id)
  if (index >= 0) nodes.splice(index, 1)
  else nodes.push(id)
  const next: Selection = {
    nodes,
    edges: current.edges,
    lines: current.lines,
    measurements: current.measurements,
  }
  return isSelectionEmpty(next) ? emptySelection() : next
}

/**
 * 框选混合合并。
 * additive：把框内对象并入现有选择；否则用框内对象整体替换。
 */
export function mergeMixed(
  current: Selection,
  nodes: string[],
  lines: string[],
  edges: string[],
  measurements: string[],
  additive: boolean,
): Selection {
  if (additive) {
    const next: Selection = {
      nodes: [...new Set([...current.nodes, ...nodes])],
      edges: [...new Set([...current.edges, ...edges])],
      lines: [...new Set([...current.lines, ...lines])],
      measurements: [...new Set([...current.measurements, ...measurements])],
    }
    return isSelectionEmpty(next) ? emptySelection() : next
  }
  const next: Selection = { nodes, edges, lines, measurements }
  return isSelectionEmpty(next) ? emptySelection() : next
}

/**
 * 删除对象后从选择状态中移除已不存在的 id。
 * exists 由调用方提供（根据对象是否还在文档里）。
 */
export function filterSelection(
  current: Selection,
  exists: (kind: SelectKind, id: string) => boolean,
): Selection {
  const next: Selection = {
    nodes: current.nodes.filter((id) => exists('node', id)),
    edges: current.edges.filter((id) => exists('edge', id)),
    lines: current.lines.filter((id) => exists('line', id)),
    measurements: current.measurements.filter((id) => exists('measurement', id)),
  }
  return isSelectionEmpty(next) ? emptySelection() : next
}

/** 只保留某一类对象的选择（用于混选时按类别批量编辑）。 */
export function restrictToKind(current: Selection, kind: SelectKind): Selection {
  const next = emptySelection()
  if (kind === 'node') next.nodes = [...current.nodes]
  else if (kind === 'edge') next.edges = [...current.edges]
  else if (kind === 'line') next.lines = [...current.lines]
  else next.measurements = [...current.measurements]
  return next
}
