<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { Point } from '../types/map'
import type { SourceFingerprint } from '../types/candidate'
import { loadOpenCv } from '../core/opencv'

interface ApplyPayload {
  dataUrl: string
  width: number
  height: number
  name: string
  sourceDataUrl: string
  fingerprint: SourceFingerprint
  registration: {
    sourceName: string
    sourceWidth: number
    sourceHeight: number
    corners: Point[]
    worldWidth: number
    worldHeight: number
    createdAt: string
  }
}

const props = defineProps<{
  /** Imported-profile world size: the new photo is rectified into that coordinate space. */
  canonicalSize?: { width: number; height: number } | null
  /** Session copy of the last photo, so corners can be adjusted without re-picking. */
  initialPhoto?: {
    dataUrl: string
    name: string
    width: number
    height: number
  } | null
  initialCorners?: Point[] | null
}>()

interface RawPayload {
  dataUrl: string
  width: number
  height: number
  name: string
  sourceDataUrl: string
  fingerprint: SourceFingerprint
}

const emit = defineEmits<{
  close: []
  apply: [payload: ApplyPayload]
  'apply-raw': [payload: RawPayload]
}>()

const fileInput = ref<HTMLInputElement | null>(null)
const stageRef = ref<HTMLDivElement | null>(null)
const overlayRef = ref<SVGSVGElement | null>(null)
const previewRef = ref<HTMLCanvasElement | null>(null)

const cvModule = ref<any>(null)
const cvError = ref('')
const loadingCv = ref(true)
const busy = ref(false)
const sourceDataUrl = ref('')
const sourceName = ref('')
const fingerprint = ref<SourceFingerprint | null>(null)
const imageWidth = ref(0)
const imageHeight = ref(0)
const points = ref<Point[]>([])
const activeIndex = ref(0)
const errorText = ref('')
const dragIndex = ref<number | null>(null)
let previewTimer: number | undefined
let previewScale = 1

const ready = computed(
  () => !!cvModule.value && !!sourceDataUrl.value && points.value.length === 4,
)

/**
 * 全画幅时可以直接用原图字节，但仅限没有 Profile 世界坐标、
 * 且不是重新校正已有配准照片的场景；否则会丢失配准信息。
 */
const canPassThroughOriginal = computed(
  () =>
    !props.canonicalSize &&
    !(props.initialCorners && props.initialCorners.length === 4),
)

const worldSize = computed(() => {
  const canonical = props.canonicalSize
  if (canonical && canonical.width > 0 && canonical.height > 0) {
    return { width: canonical.width, height: canonical.height }
  }
  if (points.value.length !== 4) return { width: 0, height: 0 }
  const [tl, tr, br, bl] = points.value
  const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
  return {
    width: Math.max(
      1,
      Math.round((distance(tl, tr) + distance(bl, br)) / 2),
    ),
    height: Math.max(
      1,
      Math.round((distance(tl, bl) + distance(tr, br)) / 2),
    ),
  }
})

const usesCanonical = computed(() => Boolean(props.canonicalSize))

const stageStyle = computed(() => {
  if (!imageWidth.value || !imageHeight.value) return {}
  return { aspectRatio: `${imageWidth.value} / ${imageHeight.value}` }
})

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}

function readImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('无法解码图片'))
    image.src = dataUrl
  })
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string | null> {
  try {
    if (!globalThis.crypto?.subtle) return null
    const digest = await globalThis.crypto.subtle.digest('SHA-256', buffer)
    return Array.from(new Uint8Array(digest))
      .map((value) => value.toString(16).padStart(2, '0'))
      .join('')
  } catch {
    return null
  }
}

function defaultPoints(width: number, height: number): Point[] {
  return [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ]
}

function schedulePreview(delay: number): void {
  if (previewTimer !== undefined) window.clearTimeout(previewTimer)
  previewTimer = window.setTimeout(() => void updatePreview(), delay)
}

function useExistingPhoto(): void {
  const photo = props.initialPhoto
  if (!photo || !photo.dataUrl || !photo.width || !photo.height) return
  sourceDataUrl.value = photo.dataUrl
  sourceName.value = photo.name
  imageWidth.value = photo.width
  imageHeight.value = photo.height
  const corners = props.initialCorners
  points.value =
    corners && corners.length === 4
      ? corners.map((point) => ({ ...point }))
      : defaultPoints(photo.width, photo.height)
  activeIndex.value = 0
  void ensureFingerprint()
  if (cvModule.value) schedulePreview(120)
}

async function ensureFingerprint(): Promise<void> {
  if (fingerprint.value || !sourceDataUrl.value) return
  try {
    const buffer = await (await fetch(sourceDataUrl.value)).arrayBuffer()
    const sha256 = await sha256Hex(buffer)
    fingerprint.value = {
      name: sourceName.value,
      width: imageWidth.value,
      height: imageHeight.value,
      bytes: buffer.byteLength,
      ...(sha256 ? { sha256 } : {}),
    }
  } catch {
    // A fingerprint is optional; metadata still identifies the photo.
  }
}

async function onFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  errorText.value = ''
  try {
    const dataUrl = await readFileAsDataUrl(file)
    const image = await readImage(dataUrl)
    const sha256 = await sha256Hex(await file.arrayBuffer())
    sourceDataUrl.value = dataUrl
    sourceName.value = file.name
    fingerprint.value = {
      name: file.name,
      width: image.naturalWidth,
      height: image.naturalHeight,
      bytes: file.size,
      ...(sha256 ? { sha256 } : {}),
    }
    imageWidth.value = image.naturalWidth
    imageHeight.value = image.naturalHeight
    points.value = defaultPoints(imageWidth.value, imageHeight.value)
    activeIndex.value = 0
    if (previewTimer !== undefined) window.clearTimeout(previewTimer)
    previewTimer = window.setTimeout(() => void updatePreview(), 100)
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  }
}

function pointerToImage(event: PointerEvent): Point | null {
  const rect = overlayRef.value?.getBoundingClientRect()
  if (!rect || !imageWidth.value || !imageHeight.value) return null
  return {
    x: ((event.clientX - rect.left) / rect.width) * imageWidth.value,
    y: ((event.clientY - rect.top) / rect.height) * imageHeight.value,
  }
}

function setPoint(index: number, point: Point): void {
  const current = points.value[index]
  if (!current) return
  current.x = Math.max(0, Math.min(imageWidth.value, point.x))
  current.y = Math.max(0, Math.min(imageHeight.value, point.y))
  activeIndex.value = index
  if (previewTimer !== undefined) window.clearTimeout(previewTimer)
  previewTimer = window.setTimeout(() => void updatePreview(), 350)
}

function onHandleDown(event: PointerEvent, index: number): void {
  if (event.button !== 0) return
  event.stopPropagation()
  event.preventDefault()
  dragIndex.value = index
  activeIndex.value = index
  overlayRef.value?.setPointerCapture?.(event.pointerId)
}

function onPointerMove(event: PointerEvent): void {
  if (dragIndex.value === null) return
  const point = pointerToImage(event)
  if (point) setPoint(dragIndex.value, point)
}

function onPointerUp(event: PointerEvent): void {
  if (dragIndex.value === null) return
  dragIndex.value = null
  overlayRef.value?.releasePointerCapture?.(event.pointerId)
  if (previewTimer !== undefined) window.clearTimeout(previewTimer)
  previewTimer = window.setTimeout(() => void updatePreview(), 120)
}

function srcPointMat(cv: any, source: Point[], scale: number) {
  const values: number[] = []
  for (const point of source) values.push(point.x * scale, point.y * scale)
  return cv.matFromArray(4, 1, cv.CV_32FC2, values)
}

function destPointMat(cv: any, width: number, height: number, scale: number) {
  return cv.matFromArray(4, 1, cv.CV_32FC2, [
    0,
    0,
    width * scale,
    0,
    width * scale,
    height * scale,
    0,
    height * scale,
  ])
}

function warp(
  cv: any,
  image: HTMLImageElement,
  source: Point[],
  width: number,
  height: number,
  scale: number,
): HTMLCanvasElement {
  const src = cv.imread(image)
  const srcPts = srcPointMat(cv, source, 1)
  const dstPts = destPointMat(cv, width, height, scale)
  const matrix = cv.getPerspectiveTransform(srcPts, dstPts)
  const output = new cv.Mat()
  const canvas = document.createElement('canvas')
  try {
    cv.warpPerspective(
      src,
      output,
      matrix,
      new cv.Size(
        Math.max(1, Math.round(width * scale)),
        Math.max(1, Math.round(height * scale)),
      ),
      cv.INTER_LINEAR,
      cv.BORDER_CONSTANT,
      new cv.Scalar(12, 16, 24, 255),
    )
    cv.imshow(canvas, output)
    return canvas
  } finally {
    src.delete()
    srcPts.delete()
    dstPts.delete()
    matrix.delete()
    output.delete()
  }
}

async function updatePreview(): Promise<void> {
  if (!cvModule.value || !sourceDataUrl.value || points.value.length !== 4) return
  const image = await readImage(sourceDataUrl.value)
  const canvas = previewRef.value
  if (!canvas) return
  const { width, height } = worldSize.value
  previewScale = Math.min(1, 900 / Math.max(width, height))
  const warped = warp(
    cvModule.value,
    image,
    points.value,
    width,
    height,
    previewScale,
  )
  const context = canvas.getContext('2d')
  if (!context) return
  canvas.width = warped.width
  canvas.height = warped.height
  context.drawImage(warped, 0, 0)
}

function onApplyRaw(): void {
  if (!sourceDataUrl.value || !imageWidth.value || !imageHeight.value) return
  emit('apply-raw', {
    dataUrl: sourceDataUrl.value,
    width: imageWidth.value,
    height: imageHeight.value,
    name: sourceName.value,
    sourceDataUrl: sourceDataUrl.value,
    fingerprint: fingerprint.value ?? {
      name: sourceName.value,
      width: imageWidth.value,
      height: imageHeight.value,
    },
  })
}

/** 四角是否仍贴着原图边缘：是的话完全不需要重采样。 */
function isFullFrame(): boolean {
  if (points.value.length !== 4) return false
  const width = imageWidth.value
  const height = imageHeight.value
  if (!width || !height) return false
  const expected = [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ]
  return points.value.every((point, index) => {
    const target = expected[index]
    return (
      Math.abs(point.x - target.x) <= 0.5 &&
      Math.abs(point.y - target.y) <= 0.5
    )
  })
}

async function onApply(): Promise<void> {
  if (busy.value) return
  // 没有调整四个角时直接使用原始文件字节，避免任何重编码/裁剪。
  if (isFullFrame() && canPassThroughOriginal.value) {
    onApplyRaw()
    return
  }
  if (!ready.value) return
  busy.value = true
  errorText.value = ''
  try {
    const cv = cvModule.value
    const image = await readImage(sourceDataUrl.value)
    const { width, height } = worldSize.value
    const warped = warp(cv, image, points.value, width, height, 1)
    // 校正结果必须无损：PNG 不会像 JPEG 那样在导出/zip 中再次损失细节。
    const dataUrl = warped.toDataURL('image/png')
    emit('apply', {
      dataUrl,
      width,
      height,
      name: `${sourceName.value.replace(/\.[^.]+$/, '')}-校正.png`,
      sourceDataUrl: sourceDataUrl.value,
      fingerprint: fingerprint.value ?? {
        name: sourceName.value,
        width: imageWidth.value,
        height: imageHeight.value,
      },
      registration: {
        sourceName: sourceName.value,
        sourceWidth: imageWidth.value,
        sourceHeight: imageHeight.value,
        corners: points.value.map((point) => ({ ...point })),
        worldWidth: width,
        worldHeight: height,
        createdAt: new Date().toISOString(),
      },
    })
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape') emit('close')
}

onMounted(() => {
  window.addEventListener('keydown', onKeyDown)
  useExistingPhoto()
  void loadOpenCv()
    .then((cv) => {
      cvModule.value = cv
      loadingCv.value = false
      if (sourceDataUrl.value) schedulePreview(60)
    })
    .catch((error) => {
      cvError.value = error instanceof Error ? error.message : String(error)
      loadingCv.value = false
    })
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown)
  if (previewTimer !== undefined) window.clearTimeout(previewTimer)
})
</script>

<template>
  <Teleport to="body">
    <div class="photo-backdrop" @pointerdown.self="emit('close')">
      <section class="photo-dialog" aria-modal="true" role="dialog" aria-label="导入底图（四角校正）">
        <header class="photo-head">
          <div>
            <p class="photo-eyebrow">PHOTO → MAP</p>
            <h2>导入底图 / 照片校正</h2>
            <p>默认按四角校正：依次拖动左上 → 右上 → 右下 → 左下。应用后底图会被校正到地图坐标；已经校正过的图片可以点「直接使用原图」。</p>
          </div>
          <button type="button" class="photo-close" aria-label="关闭" @click="emit('close')">×</button>
        </header>

        <div v-if="cvError" class="photo-error">{{ cvError }}</div>
        <div v-else-if="loadingCv" class="photo-loading">正在加载本地 OpenCV.js…</div>

        <div class="photo-grid">
          <div class="photo-card">
            <div class="photo-card-head">
              <span>原图</span>
              <label class="photo-file">
                <input ref="fileInput" type="file" accept="image/*" @change="onFileChange" />
                选择照片
              </label>
            </div>
            <div
              ref="stageRef"
              class="photo-stage"
              :style="stageStyle"
            >
              <img v-if="sourceDataUrl" :src="sourceDataUrl" alt="" />
              <svg
                v-if="sourceDataUrl"
                ref="overlayRef"
                class="photo-overlay"
                :viewBox="`0 0 ${imageWidth} ${imageHeight}`"
                @pointermove="onPointerMove"
                @pointerup="onPointerUp"
                @pointercancel="onPointerUp"
              >
                <polygon
                  v-if="points.length === 4"
                  :points="points.map((p) => `${p.x},${p.y}`).join(' ')"
                />
                <g v-for="(point, index) in points" :key="index">
                  <circle
                    class="photo-handle-hit"
                    :cx="point.x"
                    :cy="point.y"
                    :r="Math.max(22, Math.max(imageWidth, imageHeight) / 90)"
                    @pointerdown="onHandleDown($event, index)"
                  />
                  <circle
                    class="photo-handle"
                    :class="{ active: index === activeIndex }"
                    :cx="point.x"
                    :cy="point.y"
                    :r="Math.max(10, Math.max(imageWidth, imageHeight) / 180)"
                    @pointerdown="onHandleDown($event, index)"
                  />
                  <text
                    class="photo-handle-label"
                    :x="point.x + Math.max(16, imageWidth / 90)"
                    :y="point.y - Math.max(14, imageHeight / 100)"
                  >{{ index + 1 }}</text>
                </g>
              </svg>
              <div v-if="!sourceDataUrl" class="photo-empty">
                选择一张棋盘照片开始
              </div>
            </div>
            <p class="photo-hint">
              四个点必须对应棋盘空间里的真矩形；照片裁掉板边时，选内部特征点也可以。
            </p>
          </div>

          <div class="photo-card">
            <div class="photo-card-head">
              <span>校正预览</span>
              <span v-if="worldSize.width" class="photo-size">
                {{ worldSize.width }} × {{ worldSize.height }}
                <em v-if="usesCanonical">Profile 坐标系</em>
              </span>
            </div>
            <div class="photo-preview">
              <canvas ref="previewRef" />
              <div v-if="!sourceDataUrl" class="photo-empty">尚未选择照片</div>
            </div>
            <p class="photo-hint">
              预览按降采样生成；点击应用时按全分辨率重新校正。原图不会被修改。
              <template v-if="usesCanonical">
                已导入 Profile，校正输出会直接映射到 Profile 的世界坐标系，
                现有地图对象无需重新定位。
              </template>
            </p>
          </div>
        </div>

        <div v-if="errorText" class="photo-error">{{ errorText }}</div>

        <footer class="photo-actions">
          <span class="photo-status">
            {{ loadingCv ? 'OpenCV 加载中…' : cvModule ? 'OpenCV 本地包已就绪' : 'OpenCV 不可用' }}
          </span>
          <button
            type="button"
            class="photo-ghost"
            :disabled="!sourceDataUrl"
            title="不校正，直接按原图尺寸作为底图"
            @click="onApplyRaw"
          >
            直接使用原图
          </button>
          <button type="button" class="photo-secondary" @click="emit('close')">取消</button>
          <button
            type="button"
            class="photo-primary"
            :disabled="!ready || busy"
            @click="onApply"
          >
            {{ busy ? '校正中…' : '应用为底图' }}
          </button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.photo-backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
  background: rgba(10, 16, 28, 0.72);
  display: grid;
  place-items: center;
  padding: 18px;
  backdrop-filter: blur(3px);
}
.photo-dialog {
  width: min(1120px, 96vw);
  max-height: 92vh;
  overflow: auto;
  border: 1px solid #263449;
  border-radius: 12px;
  background: #101827;
  color: #e2e8f0;
  box-shadow: 0 28px 80px rgba(0, 0, 0, 0.45);
}
.photo-head {
  display: flex;
  justify-content: space-between;
  gap: 18px;
  padding: 18px 20px 12px;
}
.photo-eyebrow {
  margin: 0 0 4px;
  font-size: 10px;
  letter-spacing: 0.12em;
  color: #818cf8;
  font-weight: 700;
}
.photo-head h2 {
  margin: 0 0 4px;
  font-size: 20px;
}
.photo-head p {
  margin: 0;
  color: #94a3b8;
  font-size: 12px;
}
.photo-close {
  border: 0;
  background: transparent;
  color: #94a3b8;
  font-size: 26px;
  cursor: pointer;
  line-height: 1;
}
.photo-grid {
  display: grid;
  grid-template-columns: 1.1fr 1fr;
  gap: 14px;
  padding: 0 20px 10px;
}
.photo-card {
  border: 1px solid #263449;
  border-radius: 9px;
  background: #0b1220;
  padding: 10px;
  min-width: 0;
}
.photo-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 8px;
  font-size: 12px;
  color: #cbd5e1;
}
.photo-file {
  display: inline-flex;
  align-items: center;
  border: 1px solid #374151;
  border-radius: 6px;
  padding: 4px 8px;
  color: #c7d2fe;
  font-size: 11px;
  cursor: pointer;
}
.photo-file input {
  display: none;
}
.photo-stage {
  position: relative;
  overflow: hidden;
  border-radius: 7px;
  background: #020617;
  line-height: 0;
  min-height: 180px;
}
.photo-stage img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.photo-overlay {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  touch-action: none;
}
.photo-overlay polygon {
  fill: rgba(99, 102, 241, 0.12);
  stroke: #fbbf24;
  stroke-width: 2;
  vector-effect: non-scaling-stroke;
}
.photo-handle-hit {
  fill: transparent;
  pointer-events: all;
  cursor: grab;
}
.photo-handle {
  fill: #f97316;
  stroke: #fff;
  stroke-width: 2;
  cursor: grab;
  vector-effect: non-scaling-stroke;
}
.photo-handle.active {
  fill: #facc15;
  stroke: #111827;
}
.photo-handle-label {
  fill: #fff;
  font-size: 16px;
  font-weight: 700;
  paint-order: stroke;
  stroke: rgba(0, 0, 0, 0.7);
  stroke-width: 4px;
  pointer-events: none;
}
.photo-preview {
  position: relative;
  min-height: 180px;
  border-radius: 7px;
  background: #020617;
  display: grid;
  place-items: center;
  overflow: hidden;
}
.photo-preview canvas {
  display: block;
  max-width: 100%;
  max-height: 460px;
  width: auto;
  height: auto;
}
.photo-empty {
  display: grid;
  place-items: center;
  min-height: 160px;
  color: #64748b;
  font-size: 12px;
}
.photo-hint {
  margin: 8px 0 0;
  color: #64748b;
  font-size: 11px;
  line-height: 1.55;
}
.photo-size {
  color: #818cf8;
  font-variant-numeric: tabular-nums;
}
.photo-size em {
  margin-left: 4px;
  font-style: normal;
  font-size: 10px;
  color: #64748b;
}
.photo-error {
  margin: 0 20px 8px;
  padding: 8px 10px;
  border: 1px solid rgba(239, 68, 68, 0.5);
  border-radius: 7px;
  background: rgba(127, 29, 29, 0.22);
  color: #fecaca;
  font-size: 12px;
  white-space: pre-wrap;
}
.photo-loading {
  margin: 0 20px 8px;
  color: #94a3b8;
  font-size: 12px;
}
.photo-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 20px 18px;
  border-top: 1px solid #1f2937;
}
.photo-status {
  margin-right: auto;
  color: #64748b;
  font-size: 11px;
}
.photo-secondary,
.photo-primary {
  border-radius: 6px;
  padding: 7px 14px;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.photo-ghost {
  border: 1px dashed #475569;
  border-radius: 6px;
  background: transparent;
  color: #94a3b8;
  font: inherit;
  font-size: 12px;
  padding: 7px 12px;
  cursor: pointer;
}
.photo-ghost:hover:not(:disabled) {
  border-color: #818cf8;
  color: #c7d2fe;
}
.photo-ghost:disabled {
  opacity: 0.4;
  cursor: default;
}
.photo-secondary {
  border: 1px solid #374151;
  background: transparent;
  color: #cbd5e1;
}
.photo-primary {
  border: 1px solid #6366f1;
  background: #6366f1;
  color: #fff;
}
.photo-primary:disabled {
  opacity: 0.45;
  cursor: default;
}
@media (max-width: 820px) {
  .photo-grid {
    grid-template-columns: 1fr;
  }
}
</style>
