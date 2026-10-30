import { describe, expect, it } from 'vitest'
import { emptySelection } from '../types/map'
import {
  filterSelection,
  mergeMixed,
  restrictToKind,
  selectSingle,
  toggleNode,
} from './selection'
import type { Selection } from '../types/map'

describe('selectSingle', () => {
  it('selects a node and clears the rest', () => {
    expect(selectSingle('node', 'n1')).toEqual({
      nodes: ['n1'],
      edges: [],
      lines: [],
      measurements: [],
    })
  })

  it('selects an edge / line / measurement alone', () => {
    expect(selectSingle('edge', 'e1').edges).toEqual(['e1'])
    expect(selectSingle('line', 'l1').lines).toEqual(['l1'])
    expect(selectSingle('measurement', 'm1').measurements).toEqual(['m1'])
  })
})

describe('toggleNode', () => {
  it('adds a node to the selection', () => {
    const next = toggleNode(emptySelection(), 'n1')
    expect(next.nodes).toEqual(['n1'])
  })

  it('removes a node already selected', () => {
    const current: Selection = { nodes: ['n1', 'n2'], edges: [], lines: [], measurements: [] }
    expect(toggleNode(current, 'n1').nodes).toEqual(['n2'])
  })

  it('keeps non-node selections untouched', () => {
    const current: Selection = {
      nodes: ['n1'],
      edges: ['e1'],
      lines: ['l1'],
      measurements: ['m1'],
    }
    const next = toggleNode(current, 'n2')
    expect(next.edges).toEqual(['e1'])
    expect(next.lines).toEqual(['l1'])
    expect(next.measurements).toEqual(['m1'])
  })

  it('empties selection when the last node is removed', () => {
    const current: Selection = { nodes: ['n1'], edges: [], lines: [], measurements: [] }
    expect(toggleNode(current, 'n1')).toEqual(emptySelection())
  })
})

describe('mergeMixed', () => {
  const current: Selection = {
    nodes: ['n1', 'n2'],
    edges: ['e1'],
    lines: [],
    measurements: ['m1'],
  }

  it('replaces everything with the box contents when not additive', () => {
    const next = mergeMixed(current, ['n3'], ['l1'], [], [], false)
    expect(next.nodes).toEqual(['n3'])
    expect(next.lines).toEqual(['l1'])
    expect(next.edges).toEqual([])
    expect(next.measurements).toEqual([])
  })

  it('merges without duplicates when additive', () => {
    const next = mergeMixed(current, ['n2', 'n3'], ['l1'], [], ['m2'], true)
    expect(next.nodes).toEqual(['n1', 'n2', 'n3'])
    expect(next.lines).toEqual(['l1'])
    expect(next.edges).toEqual(['e1'])
    expect(next.measurements).toEqual(['m1', 'm2'])
  })

  it('keeps the current selection when an additive box is empty', () => {
    const next = mergeMixed(current, [], [], [], [], true)
    expect(next.nodes).toEqual(['n1', 'n2'])
    expect(next.measurements).toEqual(['m1'])
  })

  it('returns empty selection when a non-additive box is empty', () => {
    expect(mergeMixed(current, [], [], [], [], false)).toEqual(emptySelection())
  })
})

describe('filterSelection', () => {
  it('drops ids that no longer exist', () => {
    const current: Selection = {
      nodes: ['n1', 'gone'],
      edges: ['e1', 'gone-e'],
      lines: ['l1'],
      measurements: ['gone-m'],
    }
    const next = filterSelection(current, (kind, id) => {
      if (kind === 'node') return id === 'n1'
      if (kind === 'edge') return id === 'e1'
      if (kind === 'line') return id === 'l1'
      return false
    })
    expect(next).toEqual({
      nodes: ['n1'],
      edges: ['e1'],
      lines: ['l1'],
      measurements: [],
    })
  })
})

describe('restrictToKind', () => {
  const mixed: Selection = {
    nodes: ['n1', 'n2'],
    edges: ['e1'],
    lines: ['l1'],
    measurements: ['m1'],
  }

  it('keeps only nodes / edges / lines', () => {
    expect(restrictToKind(mixed, 'node')).toEqual({
      nodes: ['n1', 'n2'],
      edges: [],
      lines: [],
      measurements: [],
    })
    expect(restrictToKind(mixed, 'line')).toEqual({
      nodes: [],
      edges: [],
      lines: ['l1'],
      measurements: [],
    })
    expect(restrictToKind(mixed, 'edge').edges).toEqual(['e1'])
  })
})
