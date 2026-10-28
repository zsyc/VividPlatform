import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { dataUrlToBlob, exportZip, imageExtension } from './archive'

const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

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
    expect(imageExtension('noext', 'image/png')).toBe('.png')
    expect(imageExtension('noext', 'text/plain')).toBe('.jpg')
  })
})

describe('exportZip', () => {
  it('bundles map.json and the background image into one zip', async () => {
    const mapJson = JSON.stringify({ schemaVersion: 1, nodes: [], edges: [] })
    const blob = await exportZip(mapJson, { dataUrl: TINY_PNG, name: 'board.png' })
    const zip = await JSZip.loadAsync(blob)
    const mapText = await zip.file('map.json')?.async('string')
    expect(mapText).toBe(mapJson)
    const bg = zip.file('background.png')
    expect(bg).not.toBeNull()
    const base64 = await bg?.async('base64')
    expect(base64).toBe(TINY_PNG.split(',')[1])
  })
})
