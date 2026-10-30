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

  it('migrates the legacy single-key background', () => {
    storage.setItem(
      'bgme.background.v2',
      JSON.stringify({
        dataUrl: 'data:image/png;base64,LEGACY',
        width: 300,
        height: 200,
        name: 'old.png',
        x: 5,
        y: 6,
        opacity: 0.5,
        saturation: 120,
        rotation: 15,
      }),
    )
    const loaded = loadStoredBackground()
    expect(loaded).toEqual({
      dataUrl: 'data:image/png;base64,LEGACY',
      width: 300,
      height: 200,
      name: 'old.png',
      x: 5,
      y: 6,
      opacity: 0.5,
      saturation: 120,
      rotation: 15,
    })
    // 旧 key 用完即删，新 key 就位。
    expect(storage.getItem('bgme.background.v2')).toBeNull()
    expect(storage.getItem(BACKGROUND_IMAGE_KEY)).toBe(
      'data:image/png;base64,LEGACY',
    )
  })
})
