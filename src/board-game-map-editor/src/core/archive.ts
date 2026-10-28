import JSZip from 'jszip'

/** data URL → Blob（用于把底图放进 zip）。 */
export function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',')
  const head = comma >= 0 ? dataUrl.slice(0, comma) : ''
  const body = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl
  const mime = head.match(/^data:([^;]+)/)?.[1] ?? 'application/octet-stream'
  const binary = atob(body)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new Blob([bytes], { type: mime })
}

/** 根据文件名或 MIME 推断图片扩展名。 */
export function imageExtension(name: string, mime: string): string {
  const fromName = name.match(/\.(png|jpe?g|webp|gif|bmp|svg)$/i)?.[0].toLowerCase()
  if (fromName) return fromName
  if (mime === 'image/png') return '.png'
  if (mime === 'image/webp') return '.webp'
  if (mime === 'image/gif') return '.gif'
  if (mime === 'image/svg+xml') return '.svg'
  return '.jpg'
}

/**
 * 导出「地图 + 底图」为单一 zip 文件：内含 map.json 与 background.<ext>。
 * 没有底图时走原有单 JSON 导出，不需要本函数。
 */
export async function exportZip(
  mapJson: string,
  background: { dataUrl: string; name: string },
): Promise<Blob> {
  const zip = new JSZip()
  zip.file('map.json', mapJson)
  const blob = dataUrlToBlob(background.dataUrl)
  zip.file(`background${imageExtension(background.name, blob.type)}`, blob)
  return zip.generateAsync({ type: 'blob' })
}
