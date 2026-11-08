import JSZip from 'jszip'
import type { BackgroundImage } from '../types/ui'
import {
  imageTypeFromMime,
  imageTypeFromName,
  isImageFileName,
  resolveImageType,
} from './image'
import { clamp } from './geometry'

/** zip 内的固定文件名：地图与底图元数据。 */
export const MAP_FILE = 'map.json'
export const BACKGROUND_META_FILE = 'background.json'
/** 项目包版本（与地图 schemaVersion 独立）。 */
export const ARCHIVE_VERSION = 1

/** 底图元数据：让 zip 能完整还原编辑现场，而不只是「一张图」。 */
export interface BackgroundMeta {
  version: number
  /** zip 内的图片文件名。 */
  file: string
  /** 用户看到的原始文件名。 */
  name: string
  x: number
  y: number
  width: number
  height: number
  opacity: number
  saturation: number
  rotation: number
  /** 像素风渲染开关。 */
  pixelated?: boolean
}

/** 从 zip 解出的底图：meta 可能缺失（只有图片的旧包）。 */
export interface ArchiveBackgroundEntry {
  dataUrl: string
  fileName: string
  meta: BackgroundMeta | null
}

export interface ArchiveContents {
  mapText: string
  background: ArchiveBackgroundEntry | null
  /** 不致命、但用户应该知道的问题（如元数据损坏时退回默认值）。 */
  warnings: string[]
}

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

/** 根据文件名或 MIME 推断图片扩展名（含点）；都不认识时按 PNG。 */
export function imageExtension(name: string, mime: string): string {
  const type = resolveImageType(name, mime)
  return type ? `.${type.ext}` : '.png'
}

function backgroundMetaOf(
  background: BackgroundImage,
  file: string,
): BackgroundMeta {
  const meta: BackgroundMeta = {
    version: ARCHIVE_VERSION,
    file,
    name: background.name,
    x: background.x ?? 0,
    y: background.y ?? 0,
    width: background.width,
    height: background.height,
    opacity: background.opacity ?? 1,
    saturation: background.saturation ?? 100,
    rotation: background.rotation ?? 0,
  }
  if (background.pixelated === true) meta.pixelated = true
  return meta
}

/**
 * 导出「地图 + 底图 + 底图元数据」为单一 zip。
 * 没有底图时走单 JSON 导出，不需要本函数。
 */
export async function exportZip(
  mapJson: string,
  background: BackgroundImage,
): Promise<Blob> {
  const blob = dataUrlToBlob(background.dataUrl)
  const type =
    resolveImageType(background.name, blob.type) ??
    imageTypeFromMime(blob.type) ?? { ext: 'png', mime: 'image/png' }
  const fileName = `background.${type.ext}`

  const zip = new JSZip()
  zip.file(MAP_FILE, mapJson)
  zip.file(fileName, blob)
  zip.file(BACKGROUND_META_FILE, JSON.stringify(backgroundMetaOf(background, fileName), null, 2))
  // 底图已经是压缩格式：zip 只做容器，绝不再二次压缩原始字节。
  return zip.generateAsync({ type: 'blob', compression: 'STORE' })
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/**
 * 校验并归一化底图元数据。
 * 不信任文件内容：任何一个必填数值坏了就整份作废，由调用方退回「只有图片」。
 */
export function parseBackgroundMeta(
  value: unknown,
): { ok: true; meta: BackgroundMeta } | { ok: false; reason: string } {
  if (!isRecord(value)) return { ok: false, reason: 'background.json 不是对象' }
  if (typeof value.file !== 'string' || value.file.trim() === '') {
    return { ok: false, reason: 'background.json 缺少 file' }
  }
  if (
    !isFiniteNumber(value.width) ||
    value.width <= 0 ||
    !isFiniteNumber(value.height) ||
    value.height <= 0
  ) {
    return { ok: false, reason: 'background.json 的宽高无效' }
  }
  return {
    ok: true,
    meta: {
      version: isFiniteNumber(value.version) ? value.version : ARCHIVE_VERSION,
      file: value.file,
      name: typeof value.name === 'string' && value.name ? value.name : value.file,
      x: isFiniteNumber(value.x) ? value.x : 0,
      y: isFiniteNumber(value.y) ? value.y : 0,
      width: value.width,
      height: value.height,
      opacity: isFiniteNumber(value.opacity) ? clamp(value.opacity, 0, 1) : 1,
      saturation: isFiniteNumber(value.saturation)
        ? clamp(value.saturation, 0, 200)
        : 100,
      rotation: isFiniteNumber(value.rotation) ? value.rotation : 0,
      ...(value.pixelated === true ? { pixelated: true } : {}),
    },
  }
}

/** 在 zip 里挑一张图：优先元数据指定的文件，否则按名称排序取第一张。 */
function pickImageEntry(
  zip: JSZip,
  meta: BackgroundMeta | null,
  warnings: string[],
): JSZip.JSZipObject | null {
  const files = Object.values(zip.files).filter(
    (entry) => entry.dir === false,
  )
  if (meta) {
    const exact = files.find((entry) => entry.name === meta.file)
    if (exact) return exact
    warnings.push(`zip 里找不到 background.json 指向的「${meta.file}」`)
  }
  const images = files
    .filter(
      (entry) =>
        entry.name !== MAP_FILE &&
        entry.name !== BACKGROUND_META_FILE &&
        isImageFileName(entry.name),
    )
    .sort((a, b) => a.name.localeCompare(b.name))
  if (images.length > 1) {
    warnings.push(`zip 里有 ${images.length} 张图片，已使用「${images[0].name}」`)
  }
  return images[0] ?? null
}

/**
 * 解出 zip 内容：地图文本 + 底图（data URL + 元数据）。
 * 只做读取与轻量校验，图片解码留给调用方（需要 DOM）。
 */
export async function readArchive(file: Blob): Promise<ArchiveContents> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(file)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(`不是有效的 zip：${detail}`)
  }

  const mapEntry = zip.file(MAP_FILE)
  if (!mapEntry) throw new Error(`zip 里没有 ${MAP_FILE}`)
  const mapText = await mapEntry.async('string')

  const warnings: string[] = []
  let meta: BackgroundMeta | null = null
  const metaEntry = zip.file(BACKGROUND_META_FILE)
  if (metaEntry) {
    const raw = await metaEntry.async('string')
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      warnings.push('background.json 不是有效 JSON，已按默认位置摆放底图')
      parsed = null
    }
    if (parsed !== null) {
      const result = parseBackgroundMeta(parsed)
      if (result.ok) meta = result.meta
      else warnings.push(`${result.reason}，已按默认位置摆放底图`)
    }
  }

  const imageEntry = pickImageEntry(zip, meta, warnings)
  if (!imageEntry) return { mapText, background: null, warnings }

  const type = imageTypeFromName(imageEntry.name)
  if (!type) {
    warnings.push(`「${imageEntry.name}」不是支持的图片格式，底图未导入`)
    return { mapText, background: null, warnings }
  }
  const base64 = await imageEntry.async('base64')
  return {
    mapText,
    background: {
      dataUrl: `data:${type.mime};base64,${base64}`,
      fileName: imageEntry.name,
      meta,
    },
    warnings,
  }
}
