import type { BackgroundImage } from '../types/ui'
import type { Point } from '../types/map'
import {
  CANDIDATE_SHAPES,
  type CandidateClass,
  type CandidateShape,
  type ExtractedCandidate,
} from '../types/candidate'
import { rotatePoint } from './geometry'

type CvLike = Record<string, any>

const DETECTION_MAX_SIDE = 2200

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('无法读取底图'))
    image.src = dataUrl
  })
}

function canvasForImage(image: HTMLImageElement): {
  canvas: HTMLCanvasElement
  scale: number
} {
  const scale = Math.min(
    1,
    DETECTION_MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight),
  )
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('浏览器无法创建 2D 画布')
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return { canvas, scale }
}

/** Convert a source-image pixel to the background's world coordinates. */
export function sourcePointToWorld(
  point: Point,
  sourceWidth: number,
  sourceHeight: number,
  background: BackgroundImage,
): Point {
  const local = {
    x: (point.x / sourceWidth) * background.width,
    y: (point.y / sourceHeight) * background.height,
  }
  const center = {
    x: background.width / 2,
    y: background.height / 2,
  }
  const rotated = rotatePoint(local, center, background.rotation ?? 0)
  return {
    x: rotated.x + (background.x ?? 0),
    y: rotated.y + (background.y ?? 0),
  }
}

function colorAt(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  point: Point,
): string {
  const x = Math.max(0, Math.min(width - 1, Math.round(point.x)))
  const y = Math.max(0, Math.min(height - 1, Math.round(point.y)))
  const offset = (y * width + x) * 4
  return `#${[data[offset], data[offset + 1], data[offset + 2]]
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')}`
}

/**
 * Dominant colour of the element interior. Sampling an inset rectangle avoids
 * the ring/border and avoids letting a number glyph or a few highlights decide
 * the colour of a whole tile.
 */
function sampleDominantColor(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  rect: { x: number; y: number; width: number; height: number },
): string {
  const fallback = colorAt(data, width, height, {
    x: rect.x + rect.width / 2,
    y: rect.y + rect.height / 2,
  })
  const insetX = rect.width * 0.16
  const insetY = rect.height * 0.16
  const x0 = Math.max(0, Math.round(rect.x + insetX))
  const y0 = Math.max(0, Math.round(rect.y + insetY))
  const x1 = Math.min(width - 1, Math.round(rect.x + rect.width - insetX))
  const y1 = Math.min(height - 1, Math.round(rect.y + rect.height - insetY))
  if (x1 <= x0 || y1 <= y0) return fallback
  const stepX = Math.max(1, Math.floor((x1 - x0) / 16))
  const stepY = Math.max(1, Math.floor((y1 - y0) / 16))
  const buckets = new Map<
    number,
    { count: number; r: number; g: number; b: number }
  >()
  for (let y = y0; y <= y1; y += stepY) {
    for (let x = x0; x <= x1; x += stepX) {
      const offset = (y * width + x) * 4
      const r = data[offset]
      const g = data[offset + 1]
      const b = data[offset + 2]
      const bucket = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5)
      const entry = buckets.get(bucket)
      if (entry) {
        entry.count += 1
        entry.r += r
        entry.g += g
        entry.b += b
      } else {
        buckets.set(bucket, { count: 1, r, g, b })
      }
    }
  }
  let best: { count: number; r: number; g: number; b: number } | null = null
  for (const entry of buckets.values()) {
    if (!best || entry.count > best.count) best = entry
  }
  if (!best || best.count === 0) return fallback
  return `#${[best.r / best.count, best.g / best.count, best.b / best.count]
    .map((value) =>
      Math.max(0, Math.min(255, Math.round(value)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}

function boundsOf(points: Point[]): { x: number; y: number; w: number; h: number } {
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const point of points) {
    minX = Math.min(minX, point.x)
    minY = Math.min(minY, point.y)
    maxX = Math.max(maxX, point.x)
    maxY = Math.max(maxY, point.y)
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
}

function cross(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
}

function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const abC = cross(a, b, c)
  const abD = cross(a, b, d)
  const cdA = cross(c, d, a)
  const cdB = cross(c, d, b)
  return abC * abD < 0 && cdA * cdB < 0
}

function convexHull(points: Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y)
  const unique = sorted.filter(
    (point, index) =>
      index === 0 ||
      point.x !== sorted[index - 1].x ||
      point.y !== sorted[index - 1].y,
  )
  if (unique.length < 3) return unique
  const lower: Point[] = []
  for (const point of unique) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) {
      lower.pop()
    }
    lower.push(point)
  }
  const upper: Point[] = []
  for (const point of [...unique].reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) {
      upper.pop()
    }
    upper.push(point)
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1))
}

/** Keep polygon points unique and simple. A rare self-crossing contour falls
 * back to its convex hull rather than entering the editor as invalid geometry. */
function sanitizePolygon(points: Point[]): Point[] {
  const clean: Point[] = []
  for (const point of points) {
    const previous = clean[clean.length - 1]
    if (!previous || previous.x !== point.x || previous.y !== point.y) {
      clean.push(point)
    }
  }
  if (clean.length > 1) {
    const first = clean[0]
    const last = clean[clean.length - 1]
    if (first.x === last.x && first.y === last.y) clean.pop()
  }
  if (clean.length < 3) return clean
  for (let i = 0; i < clean.length; i += 1) {
    const a = clean[i]
    const b = clean[(i + 1) % clean.length]
    for (let j = i + 1; j < clean.length; j += 1) {
      if (Math.abs(i - j) <= 1 || (i === 0 && j === clean.length - 1)) continue
      const c = clean[j]
      const d = clean[(j + 1) % clean.length]
      if (segmentsCross(a, b, c, d)) return convexHull(clean)
    }
  }
  return clean
}

function polygonAreaOf(points: Point[]): number {
  let sum = 0
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index]
    const next = points[(index + 1) % points.length]
    sum += current.x * next.y - next.x * current.y
  }
  return Math.abs(sum) / 2
}

/**
 * Heuristic family classification from contour geometry. Shapes are hints, not
 * a guarantee; the panel exposes them as editable filters.
 */
function classifyShape(
  vertices: number,
  extent: number,
  circularity: number,
  aspect: number,
): CandidateShape {
  if (aspect >= 0.8 && aspect <= 1.25 && circularity >= 0.86) {
    return 'circle'
  }
  if (
    aspect >= 1.15 &&
    aspect <= 3 &&
    circularity >= 0.78 &&
    extent >= 0.6
  ) {
    return 'ellipse'
  }
  if (
    aspect >= 1.35 &&
    aspect <= 2.6 &&
    extent >= 0.5 &&
    extent <= 0.74 &&
    circularity >= 0.55 &&
    circularity <= 0.84 &&
    vertices <= 6
  ) {
    return 'semicircle'
  }
  if (vertices <= 5 && extent >= 0.86) {
    return 'rectangle'
  }
  if (vertices >= 6 && extent >= 0.62 && extent < 0.84) {
    return 'polygon'
  }
  if (extent >= 0.72 && vertices <= 10) {
    return 'rounded-rectangle'
  }
  if (extent >= 0.62) {
    return 'polygon'
  }
  return 'irregular'
}

function pointDistance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function pointSegmentDistance(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSq = dx * dx + dy * dy
  if (lengthSq === 0) return pointDistance(point, a)
  const t = Math.max(
    0,
    Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq),
  )
  return pointDistance(point, { x: a.x + dx * t, y: a.y + dy * t })
}

function simplifyPolyline(points: Point[], epsilon: number): Point[] {
  if (points.length <= 2) return points
  let maxDistance = 0
  let index = 0
  const first = points[0]
  const last = points[points.length - 1]
  for (let i = 1; i < points.length - 1; i += 1) {
    const distance = pointSegmentDistance(points[i], first, last)
    if (distance > maxDistance) {
      maxDistance = distance
      index = i
    }
  }
  if (maxDistance <= epsilon) return [first, last]
  const left = simplifyPolyline(points.slice(0, index + 1), epsilon)
  const right = simplifyPolyline(points.slice(index), epsilon)
  return [...left.slice(0, -1), ...right]
}

/**
 * Share of the bounding box covered by its most common coarse colour.
 * Filled areas score high; outlines and printed line art score low.
 */
function dominantFillRatio(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  rect: { x: number; y: number; width: number; height: number },
): number {
  const x0 = Math.max(0, Math.round(rect.x))
  const y0 = Math.max(0, Math.round(rect.y))
  const x1 = Math.min(width - 1, Math.round(rect.x + rect.width))
  const y1 = Math.min(height - 1, Math.round(rect.y + rect.height))
  if (x1 <= x0 || y1 <= y0) return 0
  const stepX = Math.max(1, Math.floor((x1 - x0) / 18))
  const stepY = Math.max(1, Math.floor((y1 - y0) / 18))
  const buckets = new Map<number, number>()
  let samples = 0
  for (let y = y0; y <= y1; y += stepY) {
    for (let x = x0; x <= x1; x += stepX) {
      const offset = (y * width + x) * 4
      const bucket =
        ((data[offset] >> 5) << 6) |
        ((data[offset + 1] >> 5) << 3) |
        (data[offset + 2] >> 5)
      buckets.set(bucket, (buckets.get(bucket) ?? 0) + 1)
      samples += 1
    }
  }
  if (samples === 0) return 0
  return Math.max(...buckets.values()) / samples
}

function iou(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): number {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  const intersection = ix * iy
  if (intersection <= 0) return 0
  return intersection / (a.w * a.h + b.w * b.h - intersection)
}

/** Intersection divided by the smaller box area: 1 means one box swallows the other. */
function containment(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): number {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  const intersection = ix * iy
  const smaller = Math.min(a.w * a.h, b.w * b.h)
  return smaller > 0 ? intersection / smaller : 0
}

/**
 * Generic B-layer proposal engine. It intentionally does not use board-specific
 * coordinates or templates: it proposes connected edge contours and dark/light
 * regions, then asks the user to review them. Classification is only a hint.
 */
export async function detectCandidates(
  imageSource: string,
  background: BackgroundImage,
  cv: CvLike,
  enableColorSegmentation = false,
  enabledShapes: CandidateShape[] = [...CANDIDATE_SHAPES],
  includeElements = true,
  includePaths = false,
): Promise<ExtractedCandidate[]> {
  const image = await loadImage(imageSource)
  const { canvas, scale } = canvasForImage(image)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('浏览器无法创建 2D 画布')
  const imageData = context.getImageData(0, 0, canvas.width, canvas.height)
  const src = cv.matFromImageData(imageData)
  const gray = new cv.Mat()
  const edges = new cv.Mat()
  const adaptive = new cv.Mat()
  const hsv = new cv.Mat()
  const colorMask = new cv.Mat()
  const raw: ExtractedCandidate[] = []
  const imageArea = canvas.width * canvas.height

  const collect = (
    binary: unknown,
    pass: 'edge' | 'region' | 'color',
  ): void => {
    const contours = new cv.MatVector()
    const hierarchy = new cv.Mat()
    const minArea =
      pass === 'edge'
        ? Math.max(500, imageArea * 0.00012)
        : pass === 'region'
          ? Math.max(800, imageArea * 0.0012)
          : Math.max(600, imageArea * 0.0009)
    const maxArea = imageArea * 0.25
    try {
      cv.findContours(
        binary,
        contours,
        hierarchy,
        cv.RETR_LIST,
        cv.CHAIN_APPROX_SIMPLE,
      )
      for (let index = 0; index < contours.size(); index += 1) {
        const contour = contours.get(index)
        try {
          const area = cv.contourArea(contour)
          if (area < minArea || area > maxArea) continue
          const rect = cv.boundingRect(contour)
          if (rect.width < 22 || rect.height < 22) continue
          if (
            rect.width > canvas.width * 0.85 ||
            rect.height > canvas.height * 0.85
          ) {
            continue
          }
          const perimeter = cv.arcLength(contour, true)
          const approx = new cv.Mat()
          try {
            cv.approxPolyDP(contour, approx, perimeter * 0.018, true)
            const count = approx.rows
            if (count < 4 || count > 14) continue
            const points: Point[] = []
            for (let i = 0; i < count; i += 1) {
              points.push({
                x: approx.data32S[i * 2] / scale,
                y: approx.data32S[i * 2 + 1] / scale,
              })
            }
            const extent = area / (rect.width * rect.height)
            if (extent < 0.55) continue
            const boxArea = rect.width * rect.height
            if (pass !== 'edge' && boxArea < imageArea * 0.0012) continue
            const maxSide = Math.max(rect.width, rect.height)
            const minSide = Math.min(rect.width, rect.height)
            const shortSide = Math.min(canvas.width, canvas.height)
            const iconLimit = Math.max(18, shortSide * 0.032)
            const aspect = maxSide / Math.max(1, minSide)
            if (pass === 'color') {
              if (
                boxArea > imageArea * 0.09 ||
                maxSide > shortSide * 0.45 ||
                aspect > 3.2 ||
                extent < 0.62
              ) {
                continue
              }
            }
            const circularity =
              perimeter > 0
                ? (4 * Math.PI * area) / (perimeter * perimeter)
                : 0
            const shape = classifyShape(
              count,
              extent,
              circularity,
              aspect,
            )
            if (!enabledShapes.includes(shape)) continue
            const fillRatio = dominantFillRatio(
              imageData.data,
              canvas.width,
              canvas.height,
              rect,
            )
            let visualClass: CandidateClass
            if (pass === 'color') {
              visualClass =
                extent > 0.7 && fillRatio > 0.5 && aspect < 2.4
                  ? 'block'
                  : 'frame'
            } else if (pass === 'region') {
              visualClass =
                boxArea > imageArea * 0.08 ? 'region' : 'frame'
            } else if (boxArea > imageArea * 0.08) {
              visualClass = 'region'
            } else if (maxSide < iconLimit && aspect < 1.9) {
              // Foliage blobs are irregular; only keep compact icon-like shapes.
              if (extent < 0.66) continue
              visualClass = 'icon'
            } else if (extent > 0.72 && fillRatio > 0.5 && aspect < 2.4) {
              visualClass = 'block'
            } else {
              visualClass = 'frame'
            }
            const safePoints = sanitizePolygon(points)
            if (safePoints.length < 3) continue
            const worldPoints = safePoints.map((point) =>
              sourcePointToWorld(
                point,
                image.naturalWidth,
                image.naturalHeight,
                background,
              ),
            )
            raw.push({
              id: '',
              visualClass,
              worldPoints,
              confidence: Math.min(
                0.92,
                (pass === 'edge' ? 0.28 : pass === 'region' ? 0.34 : 0.2) +
                  extent * 0.38 +
                  fillRatio * 0.16,
              ),
              color: sampleDominantColor(
                imageData.data,
                canvas.width,
                canvas.height,
                rect,
              ),
              shape,
              area: polygonAreaOf(worldPoints),
              aspect,
            })
          } finally {
            approx.delete()
          }
        } finally {
          contour.delete()
        }
      }
    } finally {
      contours.delete()
      hierarchy.delete()
    }
  }

  try {
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY)
    cv.GaussianBlur(gray, gray, new cv.Size(3, 3), 0)

    const collectPaths = (): void => {
      const shortSide = Math.min(canvas.width, canvas.height)
      const pathSource = new cv.Mat()
      const labels = new cv.Mat()
      const stats = new cv.Mat()
      const centroids = new cv.Mat()
      try {
        const topHatKernel = cv.getStructuringElement(
          cv.MORPH_ELLIPSE,
          new cv.Size(15, 15),
        )
        cv.morphologyEx(gray, pathSource, cv.MORPH_TOPHAT, topHatKernel)
        topHatKernel.delete()
        cv.threshold(pathSource, pathSource, 18, 255, cv.THRESH_BINARY)
        const pathKernel = cv.getStructuringElement(
          cv.MORPH_ELLIPSE,
          new cv.Size(3, 3),
        )
        cv.morphologyEx(pathSource, pathSource, cv.MORPH_CLOSE, pathKernel)
        pathKernel.delete()
        cv.connectedComponentsWithStats(
          pathSource,
          labels,
          stats,
          centroids,
          8,
          cv.CV_32S,
        )
        const components: Array<{
          label: number
          x: number
          y: number
          width: number
          height: number
          area: number
          aspect: number
        }> = []
        for (let label = 1; label < stats.rows; label += 1) {
          const offset = label * 5
          const x = stats.data32S[offset]
          const y = stats.data32S[offset + 1]
          const width = stats.data32S[offset + 2]
          const height = stats.data32S[offset + 3]
          const area = stats.data32S[offset + 4]
          if (
            area < Math.max(250, imageArea * 0.00012) ||
            area > imageArea * 0.08 ||
            width < 18 ||
            height < 18
          ) {
            continue
          }
          const aspect =
            Math.max(width, height) / Math.max(1, Math.min(width, height))
          if (aspect < 1.8 || Math.max(width, height) < shortSide * 0.1) {
            continue
          }
          components.push({ label, x, y, width, height, area, aspect })
        }
        components.sort((a, b) => b.area - a.area)
        const candidates = components.slice(0, 24)
        const minPathLength = shortSide * 0.09
        let pathIndex = 0
        for (const component of candidates) {
          const chain: Point[] = []
          const steps = 30
          if (component.width >= component.height) {
            for (let step = 0; step <= steps; step += 1) {
              const x = Math.min(
                component.x + component.width - 1,
                component.x + Math.round((step * (component.width - 1)) / steps),
              )
              let sum = 0
              let count = 0
              for (let y = component.y; y < component.y + component.height; y += 1) {
                if (labels.data32S[y * labels.cols + x] === component.label) {
                  sum += y
                  count += 1
                }
              }
              if (count > 0) chain.push({ x, y: sum / count })
            }
          } else {
            for (let step = 0; step <= steps; step += 1) {
              const y = Math.min(
                component.y + component.height - 1,
                component.y +
                  Math.round((step * (component.height - 1)) / steps),
              )
              let sum = 0
              let count = 0
              for (let x = component.x; x < component.x + component.width; x += 1) {
                if (labels.data32S[y * labels.cols + x] === component.label) {
                  sum += x
                  count += 1
                }
              }
              if (count > 0) chain.push({ x: sum / count, y })
            }
          }
          const simplified = simplifyPolyline(chain, 2.5)
          if (simplified.length < 2) continue
          const length = simplified.reduce(
            (sum, point, index) =>
              index === 0 ? sum : sum + pointDistance(point, simplified[index - 1]),
            0,
          )
          if (length < minPathLength) continue
          const worldPoints = simplified.map((point) =>
            sourcePointToWorld(
              { x: point.x / scale, y: point.y / scale },
              image.naturalWidth,
              image.naturalHeight,
              background,
            ),
          )
          const first = simplified[0]
          const last = simplified[simplified.length - 1]
          const mid = {
            x: (first.x + last.x) / 2,
            y: (first.y + last.y) / 2,
          }
          const aspect =
            Math.max(component.width, component.height) /
            Math.max(1, Math.min(component.width, component.height))
          raw.push({
            id: '',
            visualClass: 'path',
            worldPoints,
            confidence: Math.min(
              0.72,
              0.22 + Math.min(1, length / (shortSide / 2)) * 0.42,
            ),
            color: colorAt(
              imageData.data,
              canvas.width,
              canvas.height,
              mid,
            ),
            shape: 'irregular',
            area: polygonAreaOf(worldPoints),
            aspect,
          })
          pathIndex += 1
          if (pathIndex >= 24) break
        }
      } finally {
        pathSource.delete()
        labels.delete()
        stats.delete()
        centroids.delete()
      }
    }

    // Pass 1: outlines. Closing reconnects broken printed borders.
    cv.Canny(gray, edges, 40, 110)
    const edgeKernel = cv.getStructuringElement(
      cv.MORPH_ELLIPSE,
      new cv.Size(3, 3),
    )
    cv.morphologyEx(edges, edges, cv.MORPH_CLOSE, edgeKernel)
    edgeKernel.delete()
    if (includeElements) collect(edges, 'edge')

    // Pass 2: dark/light regions. This finds large containers whose border is
    // too broken for edge tracing, without assuming where they are.
    if (includeElements) {
      cv.adaptiveThreshold(
        gray,
        adaptive,
        255,
        cv.ADAPTIVE_THRESH_GAUSSIAN_C,
        cv.THRESH_BINARY_INV,
        31,
        7,
      )
      const regionKernel = cv.getStructuringElement(
        cv.MORPH_ELLIPSE,
        new cv.Size(5, 5),
      )
      cv.morphologyEx(adaptive, adaptive, cv.MORPH_CLOSE, regionKernel)
      regionKernel.delete()
      collect(adaptive, 'region')
    }

    // Pass 3: colour segmentation in hue bands. It is a supplement for
    // containers whose border is too faint for the first two passes.
    if (enableColorSegmentation && includeElements) {
      cv.cvtColor(src, hsv, cv.COLOR_RGBA2HSV)
      for (let hue = 0; hue < 180; hue += 20) {
      const low = new cv.Mat(
        hsv.rows,
        hsv.cols,
        hsv.type(),
        new cv.Scalar(hue, 70, 50, 0),
      )
      const high = new cv.Mat(
        hsv.rows,
        hsv.cols,
        hsv.type(),
        new cv.Scalar(Math.min(180, hue + 20), 255, 255, 0),
      )
      try {
        cv.inRange(hsv, low, high, colorMask)
        const colorKernel = cv.getStructuringElement(
          cv.MORPH_ELLIPSE,
          new cv.Size(5, 5),
        )
        cv.morphologyEx(colorMask, colorMask, cv.MORPH_CLOSE, colorKernel)
        colorKernel.delete()
        collect(colorMask, 'color')
      } finally {
        low.delete()
        high.delete()
      }
      }

    // Neutral dark regions too: many slots are almost grey/green-black.
      const neutralLow = new cv.Mat(
      hsv.rows,
      hsv.cols,
      hsv.type(),
      new cv.Scalar(0, 0, 30, 0),
    )
      const neutralHigh = new cv.Mat(
      hsv.rows,
      hsv.cols,
      hsv.type(),
      new cv.Scalar(180, 70, 200, 0),
    )
      try {
      cv.inRange(hsv, neutralLow, neutralHigh, colorMask)
      const neutralKernel = cv.getStructuringElement(
        cv.MORPH_ELLIPSE,
        new cv.Size(5, 5),
      )
      cv.morphologyEx(colorMask, colorMask, cv.MORPH_CLOSE, neutralKernel)
      neutralKernel.delete()
      collect(colorMask, 'color')
      } finally {
        neutralLow.delete()
        neutralHigh.delete()
      }
    }
    if (includePaths) collectPaths()
  } finally {
    src.delete()
    gray.delete()
    edges.delete()
    adaptive.delete()
    hsv.delete()
    colorMask.delete()
  }

  const kept: ExtractedCandidate[] = []
  raw.sort((a, b) => b.confidence - a.confidence)
  for (const candidate of raw) {
    const box = boundsOf(candidate.worldPoints)
    const candidateArea = Math.max(1, box.w * box.h)
    if (
      kept.some((other) => {
        if (other.visualClass !== candidate.visualClass) return false
        const otherBox = boundsOf(other.worldPoints)
        const otherArea = Math.max(1, otherBox.w * otherBox.h)
        const sizeRatio =
          Math.min(candidateArea, otherArea) /
          Math.max(candidateArea, otherArea)
        // Nested containers are legitimate (a slot inside a board frame), so
        // only merge boxes of comparable size.
        return (
          (iou(box, otherBox) > 0.45 && sizeRatio > 0.5) ||
          (containment(box, otherBox) > 0.86 && sizeRatio > 0.45)
        )
      })
    ) {
      continue
    }
    kept.push(candidate)
  }

  return kept.slice(0, 240).map((candidate, index) => ({
    ...candidate,
    id: `candidate-${String(index + 1).padStart(3, '0')}`,
  }))
}
