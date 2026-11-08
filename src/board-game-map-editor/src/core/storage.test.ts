import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  loadStoredBackground,
  loadStoredMap,
  saveStoredMap,
  startupNotices,
  loadStoredDefaultNodeSize,
  loadStoredDefaultShape,
  loadStoredNewDefaults,
  saveStoredBackground,
  saveStoredDefaultNodeSize,
  saveStoredDefaultShape,
  saveStoredNewDefaults,
} from './storage'
import { createEmptyMap } from './document'
import type { BackgroundImage } from '../types/ui'

const SHAPE_KEY = 'bgme.default-shape.v1'
const NODE_SIZE_KEY = 'bgme.default-node-size.v2'
const BACKGROUND_META_KEY = 'bgme.background.meta.v1'
const BACKGROUND_IMAGE_KEY = 'bgme.background.image.v1'

function createLocalStorageMock(): Storage {
  const store = new Map<string, string>()
  return {
    get length() {
      return store.size
    },
    clear: () => store.clear(),
    getItem: (key) => store.get(key) ?? null,
    key: (index) => [...store.keys()][index] ?? null,
    removeItem: (key) => {
      store.delete(key)
    },
    setItem: (key, value) => {
      store.set(key, String(value))
    },
  } as Storage
}

let originalWindow: unknown
let storage: Storage

beforeEach(() => {
  originalWindow = (globalThis as unknown as Record<string, unknown>).window
  storage = createLocalStorageMock()
  ;(globalThis as unknown as Record<string, unknown>).window = {
    localStorage: storage,
  }
})

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as unknown as Record<string, unknown>).window
  } else {
    ;(globalThis as unknown as Record<string, unknown>).window = originalWindow
  }
})

describe('default shape memory', () => {
  it('round-trips a saved default shape', () => {
    expect(loadStoredDefaultShape()).toBeNull()
    saveStoredDefaultShape('polygon')
    expect(loadStoredDefaultShape()).toBe('polygon')
  })

  it('ignores an invalid stored shape', () => {
    storage.setItem(SHAPE_KEY, 'hexagon')
    expect(loadStoredDefaultShape()).toBeNull()
  })
})

describe('default node size memory', () => {
  it('round-trips a saved node size', () => {
    expect(loadStoredDefaultNodeSize()).toBeNull()
    saveStoredDefaultNodeSize({ width: 120, height: 80 })
    expect(loadStoredDefaultNodeSize()).toEqual({ width: 120, height: 80 })
  })

  it('ignores invalid sizes', () => {
    storage.setItem(NODE_SIZE_KEY, '{"width":0,"height":40}')
    expect(loadStoredDefaultNodeSize()).toBeNull()
    storage.setItem(NODE_SIZE_KEY, '{"width":40,"height":"big"}')
    expect(loadStoredDefaultNodeSize()).toBeNull()
  })
})

describe('new object defaults memory', () => {
  it('round-trips non-text defaults for node, area and line', () => {
    expect(loadStoredNewDefaults()).toBeNull()
    saveStoredNewDefaults({
      node: {
        shape: 'polygon',
        width: 120,
        height: 80,
        sides: 6,
        color: '#ff0000',
        opacity: 0.7,
        stroke: '#00ff00',
        strokeWidth: 4,
        showStroke: false,
      },
      area: {
        color: '#ffffff',
        opacity: 0.4,
        stroke: '#112233',
        strokeWidth: 3,
        showStroke: true,
      },
      line: {
        route: { type: 'polyline', points: [{ x: 1, y: 2 }], cornerRadius: 6 },
        color: '#0000ff',
        width: 7,
        opacity: 0.5,
        dash: 'dashed',
        startCap: 'dot',
        endCap: 'arrow',
        arrowStyle: 'open',
        arrowSize: 20,
      },
    })
    expect(loadStoredNewDefaults()).toEqual({
      node: {
        shape: 'polygon',
        width: 120,
        height: 80,
        sides: 6,
        color: '#ff0000',
        opacity: 0.7,
        stroke: '#00ff00',
        strokeWidth: 4,
        showStroke: false,
      },
      area: {
        color: '#ffffff',
        opacity: 0.4,
        stroke: '#112233',
        strokeWidth: 3,
        showStroke: true,
      },
      line: {
        route: { type: 'polyline', points: [{ x: 1, y: 2 }], cornerRadius: 6 },
        color: '#0000ff',
        width: 7,
        opacity: 0.5,
        dash: 'dashed',
        startCap: 'dot',
        endCap: 'arrow',
        arrowStyle: 'open',
        arrowSize: 20,
      },
    })
  })

  it('round-trips connection defaults without control points', () => {
    saveStoredNewDefaults({
      edge: {
        routeType: 'orthogonal',
        cornerRadius: 8,
        color: '#123456',
        width: 6,
        opacity: 0.65,
        dash: 'dotted',
        directed: true,
        startCap: 'dot',
        endCap: 'hollow-arrow',
        arrowStyle: 'bar',
        arrowSize: 22,
      },
    })
    expect(loadStoredNewDefaults()).toEqual({
      edge: {
        routeType: 'orthogonal',
        cornerRadius: 8,
        color: '#123456',
        width: 6,
        opacity: 0.65,
        dash: 'dotted',
        directed: true,
        startCap: 'dot',
        endCap: 'hollow-arrow',
        arrowStyle: 'bar',
        arrowSize: 22,
      },
    })
  })

  it('drops invalid colors, sizes and route shapes', () => {    storage.setItem(
      'bgme.new-object-defaults.v1',
      JSON.stringify({
        node: { shape: 'hexagon', width: -1, color: 'red', opacity: 2 },
        area: { color: '#zzzzzz' },
        line: { route: { type: 'bezier', points: [] }, width: 99 },
      }),
    )
    expect(loadStoredNewDefaults()).toBeNull()
  })
})

describe('background storage', () => {
  const background: BackgroundImage = {
    dataUrl: 'data:image/png;base64,AAAA',
    width: 100,
    height: 80,
    name: 'board.png',
  }

  it('round-trips a saved background', () => {
    expect(loadStoredBackground()).toBeNull()
    saveStoredBackground(background)
    expect(loadStoredBackground()).toEqual(background)
  })

  it('round-trips background opacity, saturation and rotation', () => {
    const withProps: BackgroundImage = {
      ...background,
      x: 12,
      y: -8,
      opacity: 0.4,
      saturation: 160,
      rotation: 30,
    }
    saveStoredBackground(withProps)
    const loaded = loadStoredBackground()
    expect(loaded?.x).toBe(12)
    expect(loaded?.y).toBe(-8)
    expect(loaded?.opacity).toBe(0.4)
    expect(loaded?.saturation).toBe(160)
    expect(loaded?.rotation).toBe(30)
  })

  it('round-trips the pixelated flag', () => {
    saveStoredBackground({ ...background, pixelated: true })
    expect(loadStoredBackground()?.pixelated).toBe(true)

    saveStoredBackground({ ...background, pixelated: false })
    expect(loadStoredBackground()?.pixelated).toBeUndefined()
  })

  it('clears the background when saving null', () => {
    saveStoredBackground(background)
    saveStoredBackground(null)
    expect(loadStoredBackground()).toBeNull()
    expect(storage.getItem(BACKGROUND_IMAGE_KEY)).toBeNull()
    expect(storage.getItem(BACKGROUND_META_KEY)).toBeNull()
  })

  it('does not rewrite the image bytes when only dragging', () => {
    saveStoredBackground(background)
    const writes: string[] = []
    const originalSetItem = storage.setItem.bind(storage)
    storage.setItem = (key: string, value: string) => {
      writes.push(key)
      originalSetItem(key, value)
    }

    saveStoredBackground({ ...background, x: 30, y: 40 })
    saveStoredBackground({ ...background, x: 60, y: 70 })

    // 图片本体只写过一次（首次），后续拖动只写元数据。
    expect(writes).toEqual([BACKGROUND_META_KEY, BACKGROUND_META_KEY])
    expect(loadStoredBackground()?.x).toBe(60)
  })

  it('stops retrying and reporting when the image is too large', () => {
    const huge: BackgroundImage = {
      ...background,
      dataUrl: 'data:image/png;base64,TOO-LARGE',
    }
    const originalSetItem = storage.setItem.bind(storage)
    let imageAttempts = 0
    storage.setItem = (key: string, value: string) => {
      if (key === BACKGROUND_IMAGE_KEY) {
        imageAttempts += 1
        throw new Error('QuotaExceededError')
      }
      originalSetItem(key, value)
    }

    expect(saveStoredBackground(huge)).toContain('超出浏览器本地存储上限')
    expect(saveStoredBackground({ ...huge, x: 10 })).toContain(
      '超出浏览器本地存储上限',
    )
    // 同一张图只尝试写一次，之后直接给出同样的错误。
    expect(imageAttempts).toBe(1)
    expect(loadStoredBackground()).toBeNull()
  })

  it('rejects a malformed stored background', () => {
    storage.setItem(BACKGROUND_IMAGE_KEY, 'not-an-image')
    storage.setItem(BACKGROUND_META_KEY, '{"width":1,"height":1}')
    expect(loadStoredBackground()).toBeNull()
  })

  it('treats a half-written background as absent', () => {
    storage.setItem(BACKGROUND_META_KEY, '{"width":1,"height":1}')
    expect(loadStoredBackground()).toBeNull()
    expect(storage.getItem(BACKGROUND_META_KEY)).toBeNull()
  })

})

describe('map storage keys', () => {
  const MAP_KEY = 'bgme.map.v7'
  const LEGACY_MAP_KEY = 'bgme.map.v4'

  function legacyDoc(title: string): string {
    return JSON.stringify({
      schemaVersion: 3,
      title,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      nodes: [{ id: 'a', label: '1', x: 1, y: 2 }],
      edges: [],
      lines: [],
      measurements: [],
    })
  }

  it('writes v7 with schemaVersion 7 and reads it back', () => {
    const map = createEmptyMap('新图')
    map.nodes = [{ id: 'a', label: '1', x: 1, y: 2 }]
    expect(saveStoredMap(map)).toBeNull()

    expect(JSON.parse(storage.getItem(MAP_KEY) ?? '{}').schemaVersion).toBe(7)
    const loaded = loadStoredMap()
    expect(loaded.error).toBeUndefined()
    expect(loaded.map?.title).toBe('新图')
    expect(loaded.map?.nodes[0]).toMatchObject({ id: 'a', x: 1, y: 2 })
  })

  it('ignores the legacy save without deleting or rewriting it', () => {
    const raw = legacyDoc('旧图')
    storage.setItem(LEGACY_MAP_KEY, raw)

    const loaded = loadStoredMap()
    expect(loaded.map).toBeNull()
    expect(loaded.error).toBeUndefined()

    // 旧 key 既不删除也不改写，只是不再读取
    expect(storage.getItem(LEGACY_MAP_KEY)).toBe(raw)
    expect(storage.getItem(MAP_KEY)).toBeNull()
  })

  it('keeps a corrupt save untouched and opens a blank map', () => {
    const corrupt = '{"schemaVersion":5,"nodes":'
    storage.setItem(MAP_KEY, corrupt)

    const loaded = loadStoredMap()
    expect(loaded.map).toBeNull()
    expect(loaded.error).toContain('损坏')
    // 关键：损坏的原始存档既不删除，也不被改写
    expect(storage.getItem(MAP_KEY)).toBe(corrupt)
  })

  it('does not touch the corrupt payload across repeated loads', () => {
    const corrupt = 'null'
    storage.setItem(MAP_KEY, corrupt)

    loadStoredMap()
    loadStoredMap()
    loadStoredMap()

    expect(storage.getItem(MAP_KEY)).toBe(corrupt)
  })

  it('never overwrites a corrupt save just by loading', () => {
    const corrupt = '{"schemaVersion":5,"nodes":[{"id":1}]}'
    storage.setItem(MAP_KEY, corrupt)

    for (let attempt = 0; attempt < 3; attempt += 1) {
      loadStoredMap()
    }

    expect(storage.getItem(MAP_KEY)).toBe(corrupt)
    expect(JSON.parse(corrupt)).toBeTypeOf('object')
  })
})

describe('startup notices', () => {
  it('reports nothing for an empty load', () => {
    expect(startupNotices({ map: null })).toEqual([])
  })

  it('reports exactly one warning for a failed load', () => {
    const notices = startupNotices({ map: null, error: '存档坏了' })
    expect(notices).toHaveLength(1)
    expect(notices[0]).toEqual({ tone: 'warning', text: '存档坏了' })
  })

  it('reports exactly one info for a restored map', () => {
    const notices = startupNotices({ map: createEmptyMap() })
    expect(notices).toHaveLength(1)
    expect(notices[0].tone).toBe('info')
  })

  it('prefers the error and never stacks two notices', () => {
    const notices = startupNotices({
      map: createEmptyMap(),
      error: '存档坏了',
    })
    expect(notices).toHaveLength(1)
    expect(notices[0].tone).toBe('warning')
  })
})
