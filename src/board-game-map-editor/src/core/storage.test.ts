import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  loadStoredBackground,
  loadStoredDefaultNodeSize,
  loadStoredDefaultShape,
  saveStoredBackground,
  saveStoredDefaultNodeSize,
  saveStoredDefaultShape,
} from './storage'
import type { BackgroundImage } from '../types/ui'

const SHAPE_KEY = 'bgme.default-shape.v1'
const NODE_SIZE_KEY = 'bgme.default-node-size.v1'
const BACKGROUND_KEY = 'bgme.background.v2'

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

  it('clears the background when saving null', () => {
    saveStoredBackground(background)
    saveStoredBackground(null)
    expect(loadStoredBackground()).toBeNull()
  })

  it('rejects a malformed stored background', () => {
    storage.setItem(BACKGROUND_KEY, '{"dataUrl":"not-an-image","width":1,"height":1}')
    expect(loadStoredBackground()).toBeNull()
  })
})
