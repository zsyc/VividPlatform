import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import {
  BACKGROUND_META_FILE,
  MAP_FILE,
  dataUrlToBlob,
  exportZip,
  imageExtension,
  parseBackgroundMeta,
  readArchive,
} from './archive'
import type { BackgroundImage } from '../types/ui'

const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

const MAP_JSON = JSON.stringify({ schemaVersion: 2, nodes: [], edges: [] })

function sampleBackground(): BackgroundImage {
  return {
    dataUrl: TINY_PNG,
    name: 'board.png',
    x: 120,
    y: 80,
    width: 900,
    height: 600,
    opacity: 0.7,
    saturation: 80,
    rotation: 3.5,
  }
}

describe('dataUrlToBlob', () => {
  it('decodes a data URL into a blob with the right mime type', () => {
    const blob = dataUrlToBlob(TINY_PNG)
    expect(blob.type).toBe('image/png')
    expect(blob.size).toBeGreaterThan(0)
  })

  it('falls back to a generic mime type for unknown data URLs', () => {
    const blob = dataUrlToBlob('data:application/octet-stream;base64,AA==')
    expect(blob.type).toBe('application/octet-stream')
  })
})

describe('imageExtension', () => {
  it('prefers the extension in the file name', () => {
    expect(imageExtension('board.png', 'image/jpeg')).toBe('.png')
    expect(imageExtension('photo.jpg', 'image/png')).toBe('.jpg')
  })

  it('falls back to the mime type', () => {
    expect(imageExtension('noext', 'image/webp')).toBe('.webp')
    expect(imageExtension('noext', 'image/gif')).toBe('.gif')
    expect(imageExtension('noext', 'image/svg+xml')).toBe('.svg')
    expect(imageExtension('noext', 'image/bmp')).toBe('.bmp')
    expect(imageExtension('noext', 'image/png')).toBe('.png')
  })

  it('uses png when neither name nor mime is known', () => {
    expect(imageExtension('noext', 'text/plain')).toBe('.png')
  })
})

describe('exportZip', () => {
  it('bundles map, image and background metadata', async () => {
    const blob = await exportZip(MAP_JSON, sampleBackground())
    const zip = await JSZip.loadAsync(blob)

    expect(await zip.file(MAP_FILE)?.async('string')).toBe(MAP_JSON)
    expect(zip.file('background.png')).not.toBeNull()

    const metaRaw = await zip.file(BACKGROUND_META_FILE)?.async('string')
    const meta = JSON.parse(metaRaw ?? '{}')
    expect(meta).toMatchObject({
      file: 'background.png',
      x: 120,
      y: 80,
      width: 900,
      height: 600,
      opacity: 0.7,
      saturation: 80,
      rotation: 3.5,
      name: 'board.png',
    })
  })

  it('keeps a bmp background as bmp', async () => {
    const blob = await exportZip(MAP_JSON, {
      ...sampleBackground(),
      name: 'scan.bmp',
    })
    const zip = await JSZip.loadAsync(blob)
    expect(zip.file('background.bmp')).not.toBeNull()
  })

  it('keeps the original background bytes without recompression', async () => {
    const blob = await exportZip(MAP_JSON, sampleBackground())
    const zip = await JSZip.loadAsync(blob)
    const entry = zip.file('background.png')
    expect(entry).not.toBeNull()
    if (!entry) return
    const stored = await entry.async('uint8array')
    const original = new Uint8Array(
      await dataUrlToBlob(TINY_PNG).arrayBuffer(),
    )
    expect(stored).toEqual(original)
  })

  it('carries the pixelated flag through a zip round-trip', async () => {
    const blob = await exportZip(MAP_JSON, {
      ...sampleBackground(),
      pixelated: true,
    })
    const contents = await readArchive(blob)
    expect(contents.background?.meta?.pixelated).toBe(true)
  })

  it('does not store pixelated when it is off', async () => {
    const blob = await exportZip(MAP_JSON, sampleBackground())
    const contents = await readArchive(blob)
    expect(contents.background?.meta?.pixelated).toBeUndefined()
  })
})

describe('readArchive', () => {
  it('restores map text, image and metadata', async () => {
    const blob = await exportZip(MAP_JSON, sampleBackground())
    const contents = await readArchive(blob)

    expect(contents.mapText).toBe(MAP_JSON)
    expect(contents.warnings).toEqual([])
    expect(contents.background?.meta).toMatchObject({
      x: 120,
      y: 80,
      width: 900,
      height: 600,
      opacity: 0.7,
      saturation: 80,
      rotation: 3.5,
    })
    expect(contents.background?.dataUrl.startsWith('data:image/png;base64,')).toBe(
      true,
    )
  })

  it('accepts a zip with only a map', async () => {
    const zip = new JSZip()
    zip.file(MAP_FILE, MAP_JSON)
    const contents = await readArchive(await zip.generateAsync({ type: 'blob' }))
    expect(contents.background).toBeNull()
  })

  it('falls back to default placement when metadata is missing', async () => {
    const zip = new JSZip()
    zip.file(MAP_FILE, MAP_JSON)
    zip.file('background.png', dataUrlToBlob(TINY_PNG))
    const contents = await readArchive(await zip.generateAsync({ type: 'blob' }))
    expect(contents.background?.meta).toBeNull()
    expect(contents.background?.dataUrl).toContain('image/png')
  })

  it('warns instead of failing when metadata points at a missing file', async () => {
    const zip = new JSZip()
    zip.file(MAP_FILE, MAP_JSON)
    zip.file('background.png', dataUrlToBlob(TINY_PNG))
    zip.file(
      BACKGROUND_META_FILE,
      JSON.stringify({ file: 'ghost.png', width: 10, height: 10 }),
    )
    const contents = await readArchive(await zip.generateAsync({ type: 'blob' }))
    expect(contents.background?.fileName).toBe('background.png')
    expect(contents.warnings.join()).toContain('ghost.png')
  })

  it('picks deterministically when several images exist', async () => {
    const zip = new JSZip()
    zip.file(MAP_FILE, MAP_JSON)
    zip.file('b.png', dataUrlToBlob(TINY_PNG))
    zip.file('a.png', dataUrlToBlob(TINY_PNG))
    const contents = await readArchive(await zip.generateAsync({ type: 'blob' }))
    expect(contents.background?.fileName).toBe('a.png')
    expect(contents.warnings.join()).toContain('2 张图片')
  })

  it('rejects a zip without map.json', async () => {
    const zip = new JSZip()
    zip.file('readme.txt', 'hi')
    await expect(
      readArchive(await zip.generateAsync({ type: 'blob' })),
    ).rejects.toThrow(MAP_FILE)
  })
})

describe('parseBackgroundMeta', () => {
  it('rejects invalid width/height', () => {
    expect(parseBackgroundMeta({ file: 'a.png', width: 0, height: 10 }).ok).toBe(
      false,
    )
    expect(parseBackgroundMeta({ file: 'a.png' }).ok).toBe(false)
    expect(parseBackgroundMeta(null).ok).toBe(false)
  })

  it('clamps out-of-range visual values', () => {
    const result = parseBackgroundMeta({
      file: 'a.png',
      width: 10,
      height: 10,
      opacity: 5,
      saturation: -20,
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.meta.opacity).toBe(1)
      expect(result.meta.saturation).toBe(0)
    }
  })
})
