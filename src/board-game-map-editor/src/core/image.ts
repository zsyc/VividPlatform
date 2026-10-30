/**
 * 位图/矢量图的扩展名与 MIME 单一真源。
 * 导入、导出、zip 打包都必须走这里，避免「正则认了 bmp、MIME 表没认」这类漂移。
 */

export const IMAGE_TYPES = [
  { ext: 'png', mime: 'image/png' },
  { ext: 'jpg', mime: 'image/jpeg' },
  { ext: 'jpeg', mime: 'image/jpeg' },
  { ext: 'webp', mime: 'image/webp' },
  { ext: 'gif', mime: 'image/gif' },
  { ext: 'bmp', mime: 'image/bmp' },
  { ext: 'svg', mime: 'image/svg+xml' },
] as const

export type ImageExtension = (typeof IMAGE_TYPES)[number]['ext']

export interface ImageType {
  ext: ImageExtension
  mime: string
}

const FALLBACK: ImageType = { ext: 'png', mime: 'image/png' }

/** 取出文件名的扩展名（小写、不含点）；不是已知图片类型时返回 null。 */
export function imageTypeFromName(name: string): ImageType | null {
  const match = name.toLowerCase().match(/\.([a-z0-9]+)$/)
  if (!match) return null
  const ext = match[1]
  return IMAGE_TYPES.find((item) => item.ext === ext) ?? null
}

/** 按 MIME 反查类型；`image/jpg` 这类非标准写法也认。 */
export function imageTypeFromMime(mime: string): ImageType | null {
  const normalized = mime.trim().toLowerCase()
  if (normalized === 'image/jpg') return { ext: 'jpg', mime: 'image/jpeg' }
  return IMAGE_TYPES.find((item) => item.mime === normalized) ?? null
}

/**
 * 解析一个图片条目的类型：优先文件名的扩展名，其次 MIME。
 * 两者都不认识时返回 null（调用方应明确报错，而不是悄悄当成 jpeg）。
 */
export function resolveImageType(
  name: string,
  mime?: string,
): ImageType | null {
  const byName = imageTypeFromName(name)
  if (byName) return byName
  return mime ? imageTypeFromMime(mime) : null
}

/** 文件名是否带已知图片扩展名（用于 zip 里挑图）。 */
export function isImageFileName(name: string): boolean {
  return imageTypeFromName(name) !== null
}

/** data URL 的 MIME（没有就按 PNG 处理，保证导出可用）。 */
export function mimeFromDataUrl(dataUrl: string): string {
  const match = dataUrl.match(/^data:([^;,]+)/)
  return match?.[1]?.trim().toLowerCase() ?? FALLBACK.mime
}

/** 给 data URL 补上正确的 MIME 前缀（有的来源只有 base64 没有头）。 */
export function ensureDataUrl(dataUrl: string, fallbackMime: string): string {
  if (dataUrl.startsWith('data:')) return dataUrl
  return `data:${fallbackMime};base64,${dataUrl}`
}
