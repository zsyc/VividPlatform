import { describe, expect, it } from 'vitest'
import { createEmptyMap } from './document'
import {
  createProfile,
  parseProfileJson,
  profileFilename,
  serializeProfile,
} from './profile'
import type { BoardProfile, PhotoRegistration } from '../types/candidate'

function registration(): PhotoRegistration {
  return {
    sourceName: 'day.jpg',
    sourceWidth: 2906,
    sourceHeight: 3718,
    corners: [
      { x: 100, y: 120 },
      { x: 2800, y: 140 },
      { x: 2780, y: 3600 },
      { x: 120, y: 3580 },
    ],
    worldWidth: 2655,
    worldHeight: 3145,
    createdAt: '2026-10-01T00:00:00.000Z',
  }
}

function profile(): BoardProfile {
  const map = createEmptyMap('海藻地图')
  map.nodes = [
    {
      id: 'node-1',
      label: '12',
      x: 640.5,
      y: 812.25,
      role: 'block-space',
      props: { classAlias: '地块', visualClass: 'block' },
      status: 'accepted',
      confidence: 0.71,
      source: { method: 'cv' },
    },
  ]
  map.lines = [
    {
      id: 'line-1',
      from: { x: 10, y: 20 },
      to: { x: 200, y: 320 },
      route: { type: 'polyline', points: [{ x: 90, y: 120 }] },
      role: 'route',
      props: { classAlias: '航道' },
    },
    {
      id: 'branch-1',
      from: { x: 90, y: 120 },
      to: { x: 640.5, y: 812.25 },
      route: { type: 'straight', points: [] },
      role: 'branch',
      props: {
        branchFrom: 'line-1',
        branchTarget: 'line',
        branchIndex: 0,
        branchToType: 'node',
        branchToId: 'node-1',
      },
    },
  ]
  return createProfile(
    map,
    registration(),
    {
      name: 'day.jpg',
      width: 2906,
      height: 3718,
      bytes: 2_400_000,
      sha256: 'a'.repeat(64),
    },
    { block: '地块', path: '航道' },
    '海藻地图',
  )
}

describe('profile JSON v2', () => {
  it('round-trips registration, fingerprint, aliases and world coordinates', () => {
    const source = profile()
    const result = parseProfileJson(serializeProfile(source))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.profile.name).toBe('海藻地图')
    expect(result.profile.registration).toEqual(source.registration)
    expect(result.profile.sourceFingerprint).toEqual(source.sourceFingerprint)
    expect(result.profile.classAliases).toEqual({
      block: '地块',
      path: '航道',
    })
    expect(result.profile.topology).toEqual(source.topology)
    expect(result.profile.topology.junctions).toHaveLength(1)
    expect(result.profile.topology.connections).toEqual([
      {
        branchId: 'branch-1',
        junctionId: 'line:line-1:0',
        target: { type: 'node', id: 'node-1' },
      },
    ])
    expect(result.profile.map.nodes).toEqual(source.map.nodes)
    expect(result.profile.map.lines).toEqual(source.map.lines)
  })

  it('rejects an unknown profile version without touching map parsing', () => {
    const result = parseProfileJson(
      JSON.stringify({ profileVersion: 3, map: { schemaVersion: 5 } }),
    )
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors[0]).toContain('profileVersion')
  })

  it('rejects a profile whose map fails schema validation', () => {
    const source = JSON.parse(serializeProfile(profile())) as Record<string, unknown>
    source.map = { schemaVersion: 3 }
    const result = parseProfileJson(JSON.stringify(source))
    expect(result.ok).toBe(false)
  })

  it('drops unknown and non-string aliases, and trims long aliases', () => {
    const source = JSON.parse(serializeProfile(profile())) as Record<string, unknown>
    source.classAliases = {
      block: '  地块  ',
      frame: 42,
      unknown: '忽略',
      icon: 'x'.repeat(80),
    }
    const result = parseProfileJson(JSON.stringify(source))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.profile.classAliases).toEqual({
      block: '地块',
      icon: 'x'.repeat(32),
    })
  })

  it('keeps a valid registration but degrades a broken one to null', () => {
    const good = JSON.parse(serializeProfile(profile())) as Record<string, unknown>
    const bad = JSON.parse(serializeProfile(profile())) as Record<string, unknown>
    const brokenRegistration = bad.registration as Record<string, unknown>
    brokenRegistration.corners = [{ x: 0, y: 0 }]
    bad.sourceFingerprint = { name: 'night.jpg', width: 1, height: 1, sha256: 'nope' }

    const goodResult = parseProfileJson(JSON.stringify(good))
    const badResult = parseProfileJson(JSON.stringify(bad))
    expect(goodResult.ok && goodResult.profile.registration?.worldWidth).toBe(2655)
    expect(badResult.ok).toBe(true)
    if (!badResult.ok) return
    expect(badResult.profile.registration).toBeNull()
    expect(badResult.profile.sourceFingerprint).toEqual({
      name: 'night.jpg',
      width: 1,
      height: 1,
    })
  })

  it('falls back to the map title when the profile name is blank', () => {
    const source = JSON.parse(serializeProfile(profile())) as Record<string, unknown>
    source.name = '   '
    const result = parseProfileJson(JSON.stringify(source))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.profile.name).toBe(result.profile.map.title)
  })

  it('builds a safe download filename', () => {
    expect(profileFilename('海藻/地图:v1')).toBe('海藻-地图-v1.profile.json')
    expect(profileFilename('   ')).toBe('board-game-map.profile.json')
  })
})

describe('profile topology with edge junctions', () => {
  it('round-trips derived junction nodes and directed segments', () => {
    const map = createEmptyMap('junction profile')
    map.nodes = [
      { id: 'a', label: 'A', x: 0, y: 0 },
      { id: 'b', label: 'B', x: 400, y: 0 },
      { id: 'c', label: 'C', x: 200, y: 200 },
    ]
    map.edges = [
      {
        id: 'ab',
        from: 'a',
        to: 'b',
        directed: true,
        route: { type: 'polyline', points: [{ x: 200, y: 0 }] },
        junctions: [
          {
            id: 'j1',
            pointIdx: 0,
            branches: [
              {
                lineId: 'to-c',
                target: { type: 'node', id: 'c' },
                direction: 'both',
              },
            ],
          },
        ],
      },
    ]
    map.lines = [
      {
        id: 'to-c',
        from: { x: 200, y: 0 },
        to: { x: 200, y: 200 },
        route: { type: 'straight', points: [] },
      },
    ]
    const source = createProfile(map, null, null, {})
    const result = parseProfileJson(serializeProfile(source))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.profile.topology.junctions).toHaveLength(1)
    expect(result.profile.topology.junctions[0]).toMatchObject({
      id: 'edge:ab:j1',
      point: { x: 200, y: 0 },
      source: { target: 'edge', id: 'ab', index: 0 },
      branchIds: ['to-c'],
    })
    expect(
      result.profile.topology.edges.some(
        (edge) => edge.kind === 'edge' && edge.directed,
      ),
    ).toBe(true)
    expect(
      result.profile.topology.edges.find((edge) => edge.id === 'branch:to-c'),
    ).toMatchObject({
      from: 'junction:edge:ab:j1',
      to: 'node:c',
      directed: false,
    })
  })
})
