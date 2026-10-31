/* OpenCV.js 配准 Spike —— 独立页面，不依赖编辑器源码。 */
/* global cv */

const CV_CDN = 'https://docs.opencv.org/4.13.0/opencv.js'

/** 预设图片与默认控制点（按图片尺寸的比例给出，顺序：左上 / 右上 / 右下 / 左下）。 */
const PRESETS = {
  daily: {
    label: 'daily.jpeg（正视）',
    url: '../../docs/daily.jpeg',
    ratios: [
      [0.0465, 0.0498],
      [0.9601, 0.0498],
      [0.9601, 0.8956],
      [0.0465, 0.8956],
    ],
  },
  nightly: {
    label: 'nightly.jpeg（手机实拍）',
    url: '../../docs/nightly.jpeg',
    ratios: [
      [0.042, 0.0509],
      [0.894, 0.0509],
      [0.894, 0.7306],
      [0.042, 0.7306],
    ],
  },
  tilted: {
    label: '合成斜拍（把 daily 映射成梯形）',
    url: '../../docs/daily.jpeg',
    ratios: null,
  },
  'nightly-tilted': {
    label: '合成斜拍（把手机实拍 nightly 映射成梯形）',
    url: '../../docs/nightly.jpeg',
    ratios: null,
  },
}

const PREVIEW_MAX_SIDE = 900
const FULL_WARP_DELAY = 320

const state = {
  cvReady: false,
  cvError: null,
  cvLoadMs: null,
  cvScriptMs: null,
  cvInitMs: null,
  cvBytes: null,
  preset: 'daily',
  image: null,
  imageWidth: 0,
  imageHeight: 0,
  points: [],
  activeIndex: 0,
  srcMat: null,
  srcSmall: null,
  smallScale: 1,
  world: { width: 0, height: 0 },
  H: null,
  lastClick: null,
  errors: [],
  timings: {
    decodeMs: 0,
    imreadMs: 0,
    matrixMs: 0,
    previewMs: 0,
    fullMs: 0,
    totalMs: 0,
  },
  warpCount: { preview: 0, full: 0 },
}

const el = {
  cvStatus: document.getElementById('cvStatus'),
  cvStatusText: document.getElementById('cvStatusText'),
  errorBox: document.getElementById('errorBox'),
  stage: document.getElementById('stage'),
  sourceImage: document.getElementById('sourceImage'),
  overlay: document.getElementById('overlay'),
  stageHint: document.getElementById('stageHint'),
  resultWrap: document.getElementById('resultWrap'),
  resultCanvas: document.getElementById('resultCanvas'),
  resultEmpty: document.getElementById('resultEmpty'),
  pointTable: document.getElementById('pointTable'),
  clickOut: document.getElementById('clickOut'),
  inverseOut: document.getElementById('inverseOut'),
  worldOut: document.getElementById('worldOut'),
  tCv: document.getElementById('tCv'),
  cvBytes: document.getElementById('cvBytes'),
  tDecode: document.getElementById('tDecode'),
  tImread: document.getElementById('tImread'),
  tMatrix: document.getElementById('tMatrix'),
  tWarpPreview: document.getElementById('tWarpPreview'),
  tWarpFull: document.getElementById('tWarpFull'),
  tTotal: document.getElementById('tTotal'),
  envOut: document.getElementById('envOut'),
  matrixOut: document.getElementById('matrixOut'),
  resetPoints: document.getElementById('resetPoints'),
  fileInput: document.getElementById('fileInput'),
  movePointBtn: document.getElementById('movePointBtn'),
}

const SVG_NS = 'http://www.w3.org/2000/svg'

/* ---------- 小工具 ---------- */

function setCvStatus(kind, text) {
  el.cvStatus.className = 'chip ' + kind
  el.cvStatusText.textContent = text
}

function showError(message) {
  state.errors.push(message)
  el.errorBox.hidden = false
  el.errorBox.textContent = state.errors.join('\n\n')
}

function loadScript(url) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = url
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => reject(new Error('脚本加载失败：' + url))
    document.head.appendChild(script)
  })
}

/** 4.x 的 wasm 构建：`cv.then` 不是标准 Promise，必须用 onRuntimeInitialized + 轮询兜底。 */
function waitForCv() {
  return new Promise((resolve, reject) => {
    const started = performance.now()
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      resolve(performance.now() - started)
    }
    if (typeof cv === 'undefined') {
      reject(new Error('opencv.js 没有定义全局 cv'))
      return
    }
    if (cv.Mat) {
      done()
      return
    }
    cv['onRuntimeInitialized'] = done
    if (typeof cv.then === 'function') {
      try {
        const maybe = cv.then(done)
        if (maybe && typeof maybe.catch === 'function') maybe.catch(() => {})
      } catch {
        // 交给轮询兜底
      }
    }
    const timer = setInterval(() => {
      if (cv.Mat) {
        clearInterval(timer)
        done()
      }
    }, 50)
    setTimeout(() => {
      clearInterval(timer)
      if (!settled) reject(new Error('opencv.js 初始化超时（30s）'))
    }, 30000)
  })
}

function applyH(H, x, y) {
  const w = H[6] * x + H[7] * y + H[8]
  return {
    x: (H[0] * x + H[1] * y + H[2]) / w,
    y: (H[3] * x + H[4] * y + H[5]) / w,
  }
}

function invert3x3(H) {
  const [a, b, c, d, e, f, g, h, i] = H
  const A = e * i - f * h
  const B = -(d * i - f * g)
  const C = d * h - e * g
  const det = a * A + b * B + c * C
  if (Math.abs(det) < 1e-12) return null
  return [
    A / det,
    -(b * i - c * h) / det,
    (b * f - c * e) / det,
    B / det,
    (a * i - c * g) / det,
    -(a * f - c * d) / det,
    C / det,
    -(a * h - b * g) / det,
    (a * e - b * d) / det,
  ]
}

function multiply3x3(A, B) {
  const out = new Array(9).fill(0)
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      let sum = 0
      for (let k = 0; k < 3; k += 1) sum += A[row * 3 + k] * B[k * 3 + col]
      out[row * 3 + col] = sum
    }
  }
  return out
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('图片加载失败：' + src))
    img.src = src
  })
}

const fmt = (value, digits = 1) =>
  typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : '—'

/* ---------- 世界坐标 ---------- */

/** 世界矩形：宽高取四边形两条对边的平均值（1 世界单位 ≈ 1 照片像素）。 */
function computeWorld(points) {
  const [tl, tr, br, bl] = points
  const width = Math.round((dist(tl, tr) + dist(bl, br)) / 2)
  const height = Math.round((dist(tl, bl) + dist(tr, br)) / 2)
  return { width: Math.max(1, width), height: Math.max(1, height) }
}

function computeH() {
  // 共线 / 重合的四边形退化：OpenCV 会给出无意义（甚至 NaN）的矩阵，直接跳过
  let area = 0
  for (let i = 0; i < state.points.length; i += 1) {
    const a = state.points[i]
    const b = state.points[(i + 1) % state.points.length]
    area += a.x * b.y - b.x * a.y
  }
  if (Math.abs(area) / 2 < 500) {
    state.H = null
    el.matrixOut.textContent = '—（控制点退化，已暂停重算）'
    el.pointTable.innerHTML = ''
    el.stageHint.textContent = '控制点几乎共线或重合，已暂停重算；请把点拉开成四边形。'
    return
  }

  const t = performance.now()
  const { width, height } = computeWorld(state.points)
  state.world = { width, height }
  const src = cv.matFromArray(
    4,
    1,
    cv.CV_32FC2,
    state.points.flatMap((p) => [p.x, p.y]),
  )
  const dst = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, width, 0, width, height, 0, height])
  const M = cv.getPerspectiveTransform(src, dst)
  state.H = Array.from(M.data64F, (v) => v)
  const degenerate = state.H.some((v) => !Number.isFinite(v))
  if (degenerate) {
    state.H = null
    el.stageHint.textContent = '控制点构成的四边形不可逆，已暂停重算；请调整控制点。'
  }
  state.timings.matrixMs = performance.now() - t
  src.delete()
  dst.delete()
  M.delete()
  if (degenerate) return
  updateMatrixText()
  updatePointTable()
  el.worldOut.textContent = `0..${width} × 0..${height}`
  if (state.lastClick) reportClick(state.lastClick.x, state.lastClick.y)
}

function updateMatrixText() {
  if (!state.H) {
    el.matrixOut.textContent = '—'
    return
  }
  el.matrixOut.textContent = state.H.map((v) => v.toFixed(8)).join(', ')
}

/* ---------- 校正 ---------- */

function warpOnce(kind) {
  if (!state.cvReady || !state.srcMat || state.points.length !== 4) return
  const H = state.H
  if (!H) return
  const world = state.world
  const small = kind === 'preview' && state.srcSmall && state.smallScale < 1
  const scale = small ? state.smallScale : 1
  const mat = small ? state.srcSmall : state.srcMat
  const Hs = small ? multiply3x3(H, [scale, 0, 0, 0, scale, 0, 0, 0, 1]) : H
  const outW = Math.max(1, Math.round(world.width * scale))
  const outH = Math.max(1, Math.round(world.height * scale))

  const M = cv.matFromArray(3, 3, cv.CV_64F, Array.from(Hs))
  const out = new cv.Mat()
  const started = performance.now()
  cv.warpPerspective(
    mat,
    out,
    M,
    new cv.Size(outW, outH),
    cv.INTER_LINEAR,
    cv.BORDER_CONSTANT,
    new cv.Scalar(12, 16, 24, 255),
  )
  const elapsed = performance.now() - started
  state.timings[kind === 'preview' ? 'previewMs' : 'fullMs'] = elapsed
  state.warpCount[kind] += 1

  el.resultEmpty.hidden = true
  el.resultCanvas.hidden = false
  cv.imshow(el.resultCanvas, out)

  out.delete()
  M.delete()

  el.tWarpPreview.textContent =
    kind === 'preview'
      ? `${fmt(state.timings.previewMs)} ms（${outW}×${outH}，${state.warpCount.preview} 次）`
      : el.tWarpPreview.textContent
  el.tWarpFull.textContent =
    kind === 'full'
      ? `${fmt(state.timings.fullMs)} ms（${outW}×${outH}，${state.warpCount.full} 次）`
      : el.tWarpFull.textContent
}

let previewFrame = null
let fullTimer = null

function scheduleRecompute() {
  if (previewFrame !== null) cancelAnimationFrame(previewFrame)
  previewFrame = requestAnimationFrame(() => {
    previewFrame = null
    const started = performance.now()
    computeH()
    warpOnce('preview')
    state.timings.totalMs = performance.now() - started
    updateTimingText()
  })
  if (fullTimer !== null) clearTimeout(fullTimer)
  fullTimer = setTimeout(() => {
    fullTimer = null
    const started = performance.now()
    computeH()
    warpOnce('full')
    state.timings.totalMs = performance.now() - started
    updateTimingText()
  }, FULL_WARP_DELAY)
}

function updateTimingText() {
  el.tDecode.textContent = `${fmt(state.timings.decodeMs)} ms`
  el.tImread.textContent = `${fmt(state.timings.imreadMs)} ms（${state.imageWidth}×${state.imageHeight}）`
  el.tMatrix.textContent = `${fmt(state.timings.matrixMs)} ms`
  el.tTotal.textContent = `${fmt(state.timings.totalMs)} ms`
  if (!el.tWarpPreview.textContent) el.tWarpPreview.textContent = '—'
  if (!el.tWarpFull.textContent) el.tWarpFull.textContent = '—'
}

/* ---------- 图片与坐标点 ---------- */

function releaseMats() {
  if (state.srcMat) {
    state.srcMat.delete()
    state.srcMat = null
  }
  if (state.srcSmall) {
    state.srcSmall.delete()
    state.srcSmall = null
  }
}

async function setImage(url, points) {
  const decodeStart = performance.now()
  const img = await loadImage(url)
  state.timings.decodeMs = performance.now() - decodeStart

  state.image = img
  state.imageWidth = img.naturalWidth
  state.imageHeight = img.naturalHeight
  state.points = points
  state.activeIndex = 0
  state.lastClick = null
  el.clickOut.textContent = '—'
  el.inverseOut.textContent = '—'

  el.sourceImage.src = url
  el.overlay.setAttribute('viewBox', `0 0 ${state.imageWidth} ${state.imageHeight}`)

  releaseMats()
  const imreadStart = performance.now()
  state.srcMat = cv.imread(img)
  state.timings.imreadMs = performance.now() - imreadStart

  const longest = Math.max(state.imageWidth, state.imageHeight)
  state.smallScale = Math.min(1, PREVIEW_MAX_SIDE / longest)
  if (state.smallScale < 1) {
    const small = new cv.Mat()
    cv.resize(
      state.srcMat,
      small,
      new cv.Size(
        Math.round(state.imageWidth * state.smallScale),
        Math.round(state.imageHeight * state.smallScale),
      ),
      0,
      0,
      cv.INTER_AREA,
    )
    state.srcSmall = small
  }

  state.world = computeWorld(state.points)
  el.worldOut.textContent = `0..${state.world.width} × 0..${state.world.height}`
  el.tWarpPreview.textContent = '—'
  el.tWarpFull.textContent = '—'
  el.tDecode.textContent = `${fmt(state.timings.decodeMs)} ms`
  el.tImread.textContent = `${fmt(state.timings.imreadMs)} ms`
  el.stageHint.textContent =
    `拖动带编号的控制点可以微调（当前 #${state.activeIndex + 1}）；` +
    '点击空白处只读取坐标，不会移动控制点。顺序：左上 → 右上 → 右下 → 左下。'

  renderOverlay()
  scheduleRecompute()
}

function pointsFromRatios(ratios) {
  return ratios.map(([rx, ry]) => ({
    x: Math.round(rx * state.imageWidth),
    y: Math.round(ry * state.imageHeight),
  }))
}

/** 自定义图片的默认四点（图内 5% 边距）。 */
function defaultPointsFor(width, height) {
  return [
    { x: width * 0.05, y: height * 0.05 },
    { x: width * 0.95, y: height * 0.05 },
    { x: width * 0.95, y: height * 0.95 },
    { x: width * 0.05, y: height * 0.95 },
  ]
}

/* ---------- 覆盖层（SVG） ---------- */

/** 图片像素 → 屏幕像素的比例，用来保证手柄在任何缩放下的尺寸一致。 */
function displayScale() {
  const rect = el.overlay.getBoundingClientRect()
  if (!rect.width || !state.imageWidth) return 1
  return state.imageWidth / rect.width
}

function renderOverlay() {
  const svg = el.overlay
  while (svg.firstChild) svg.removeChild(svg.firstChild)
  const scale = displayScale()

  if (state.points.length === 4) {
    const polygon = document.createElementNS(SVG_NS, 'polygon')
    polygon.setAttribute(
      'points',
      state.points.map((p) => `${p.x},${p.y}`).join(' '),
    )
    polygon.setAttribute('class', 'quad')
    svg.appendChild(polygon)
  }

  if (state.lastClick) {
    const mark = document.createElementNS(SVG_NS, 'circle')
    mark.setAttribute('cx', String(state.lastClick.x))
    mark.setAttribute('cy', String(state.lastClick.y))
    mark.setAttribute('r', String(9 * scale))
    mark.setAttribute('class', 'click-mark')
    svg.appendChild(mark)
  }

  state.points.forEach((point, index) => {
    const g = document.createElementNS(SVG_NS, 'g')

    // 透明的大号命中区：屏幕 22px 半径，方便在小窗口里抓住
    const hit = document.createElementNS(SVG_NS, 'circle')
    hit.setAttribute('cx', String(point.x))
    hit.setAttribute('cy', String(point.y))
    hit.setAttribute('r', String(22 * scale))
    hit.setAttribute('fill', 'transparent')
    hit.style.pointerEvents = 'all'
    hit.dataset.index = String(index)
    g.appendChild(hit)

    const handle = document.createElementNS(SVG_NS, 'circle')
    handle.setAttribute('cx', String(point.x))
    handle.setAttribute('cy', String(point.y))
    handle.setAttribute('r', String(10 * scale))
    handle.setAttribute('class', 'handle' + (index === state.activeIndex ? ' active' : ''))
    handle.dataset.index = String(index)
    g.appendChild(handle)

    const label = document.createElementNS(SVG_NS, 'text')
    label.setAttribute('x', String(point.x + 14 * scale))
    label.setAttribute('y', String(point.y - 12 * scale))
    label.setAttribute('class', 'handle-label')
    label.style.fontSize = `${15 * scale}px`
    label.textContent = String(index + 1)
    g.appendChild(label)
    svg.appendChild(g)
  })
}

/* ---------- 指针交互 ---------- */

let dragIndex = null

function pointerToImage(event) {
  const rect = el.overlay.getBoundingClientRect()
  if (!rect.width || !rect.height) return null
  return {
    x: ((event.clientX - rect.left) / rect.width) * state.imageWidth,
    y: ((event.clientY - rect.top) / rect.height) * state.imageHeight,
  }
}

function setPoint(index, x, y, options = {}) {
  const point = state.points[index]
  if (!point) return
  point.x = Math.max(0, Math.min(state.imageWidth, x))
  point.y = Math.max(0, Math.min(state.imageHeight, y))
  state.activeIndex = index
  renderOverlay()
  if (options.immediate) {
    computeH()
    warpOnce('preview')
    updateTimingText()
  }
  if (options.recompute !== false) scheduleRecompute()
}

function onPointerDown(event) {
  if (!state.image) return
  const target = event.target
  const fromHandle =
    target instanceof SVGElement && target.dataset && target.dataset.index !== undefined
  // 空白处不移动控制点：留给 click 事件读坐标，避免"读一次坐标就毁掉一个点"
  if (!fromHandle) return
  const index = Number(target.dataset.index)
  const position = pointerToImage(event)
  if (!position) return

  event.preventDefault()
  state.activeIndex = index
  renderOverlay()
  dragIndex = index
  el.stage.setPointerCapture?.(event.pointerId)
  el.stageHint.textContent = `正在调整 #${index + 1}…拖动结束后会自动重算。`
}

function onPointerMove(event) {
  if (dragIndex === null) return
  const position = pointerToImage(event)
  if (!position) return
  setPoint(dragIndex, position.x, position.y)
}

function onPointerUp(event) {
  if (dragIndex === null) return
  const index = dragIndex
  dragIndex = null
  el.stage.releasePointerCapture?.(event.pointerId)
  el.stageHint.textContent = `#${index + 1} 已更新；点击/拖动可以继续微调。`
  scheduleRecompute()
}

/* ---------- 坐标读数 ---------- */

function updatePointTable() {
  if (!state.H) {
    el.pointTable.innerHTML = ''
    return
  }
  const targets = [
    { x: 0, y: 0 },
    { x: state.world.width, y: 0 },
    { x: state.world.width, y: state.world.height },
    { x: 0, y: state.world.height },
  ]
  el.pointTable.innerHTML = state.points
    .map((point, index) => {
      const mapped = applyH(state.H, point.x, point.y)
      const target = targets[index]
      const error = Math.hypot(mapped.x - target.x, mapped.y - target.y)
      return (
        `<tr><td>${index + 1}</td>` +
        `<td>${point.x.toFixed(1)}, ${point.y.toFixed(1)}</td>` +
        `<td>${mapped.x.toFixed(2)}, ${mapped.y.toFixed(2)}</td>` +
        `<td>${error < 1e-3 ? error.toExponential(1) : error.toFixed(3)}</td></tr>`
      )
    })
    .join('')
}

function reportClick(x, y) {
  if (!state.H) return
  state.lastClick = { x, y }
  const world = applyH(state.H, x, y)
  el.clickOut.textContent =
    `pixel(${x.toFixed(1)}, ${y.toFixed(1)}) → world(${world.x.toFixed(2)}, ${world.y.toFixed(2)})`
  const inverse = invert3x3(state.H)
  if (inverse) {
    const back = applyH(inverse, world.x, world.y)
    el.inverseOut.textContent =
      `world(${world.x.toFixed(2)}, ${world.y.toFixed(2)}) → pixel(${back.x.toFixed(2)}, ${back.y.toFixed(2)})`
  }
  el.movePointBtn.hidden = false
  el.movePointBtn.textContent = `把 #${state.activeIndex + 1} 移到这里`
  renderOverlay()
}

el.movePointBtn.addEventListener('click', () => {
  if (!state.lastClick) return
  const { x, y } = state.lastClick
  setPoint(state.activeIndex, x, y)
  el.stageHint.textContent = `#${state.activeIndex + 1} 已移到点击位置，正在重算…`
})

/* ---------- 预设 ---------- */

let tiltedCache = new Map()

async function buildTilted(sourceUrl) {
  if (tiltedCache.has(sourceUrl)) return tiltedCache.get(sourceUrl)
  const img = await loadImage(sourceUrl)
  const width = img.naturalWidth
  const height = img.naturalHeight
  const quad = [
    [width * 0.06, height * 0.03],
    [width * 0.93, height * 0.06],
    [width * 0.97, height * 0.95],
    [width * 0.03, height * 0.92],
  ]
  const source = cv.imread(img)
  const srcPts = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, width, 0, width, height, 0, height])
  const dstPts = cv.matFromArray(4, 1, cv.CV_32FC2, quad.flat())
  const M = cv.getPerspectiveTransform(srcPts, dstPts)
  const out = new cv.Mat()
  cv.warpPerspective(
    source,
    out,
    M,
    new cv.Size(width, height),
    cv.INTER_LINEAR,
    cv.BORDER_CONSTANT,
    new cv.Scalar(18, 22, 28, 255),
  )
  const canvas = document.createElement('canvas')
  cv.imshow(canvas, out)
  const url = canvas.toDataURL('image/jpeg', 0.92)
  source.delete()
  srcPts.delete()
  dstPts.delete()
  M.delete()
  out.delete()
  tiltedCache.set(sourceUrl, { url, points: quad.map(([x, y]) => ({ x, y })) })
  return tiltedCache.get(sourceUrl)
}

async function selectPreset(name) {
  state.preset = name
  for (const button of document.querySelectorAll('[data-preset]')) {
    button.classList.toggle('active', button.dataset.preset === name)
  }
  const preset = PRESETS[name]
  if (!preset) return
  if (!preset.ratios) {
    // ratios === null：把原图整体映射成梯形，作为"已知角点"的斜拍用例
    const tilted = await buildTilted(preset.url)
    await setImage(tilted.url, tilted.points.map((p) => ({ ...p })))
    return
  }
  const probe = await loadImage(preset.url)
  state.imageWidth = probe.naturalWidth
  state.imageHeight = probe.naturalHeight
  const points = pointsFromRatios(preset.ratios)
  await setImage(preset.url, points)
}

/* ---------- 初始化 ---------- */

async function boot() {
  setCvStatus('busy', '加载 OpenCV.js…')
  const loadStart = performance.now()
  try {
    await loadScript(CV_CDN)
    state.cvScriptMs = performance.now() - loadStart
    const initMs = await waitForCv()
    state.cvInitMs = initMs
    state.cvReady = true
    state.cvLoadMs = performance.now() - loadStart
    const entry = performance.getEntriesByName(CV_CDN)[0]
    const bytes = entry
      ? entry.decodedBodySize || entry.encodedBodySize || entry.transferSize || 0
      : 0
    state.cvBytes = bytes || null
  } catch (error) {
    state.cvError = error instanceof Error ? error.message : String(error)
    setCvStatus('bad', 'OpenCV.js 加载失败')
    showError(
      `OpenCV.js 加载失败：${state.cvError}\n` +
        '这个 spike 通过 CDN 加载 opencv.js（允许联网时使用）。',
    )
    return
  }

  setCvStatus('ok', `OpenCV.js 已加载（4.13.0）· 就绪 ${fmt(state.cvLoadMs)} ms`)
  el.tCv.textContent = `${fmt(state.cvLoadMs)} ms（脚本 ${fmt(state.cvScriptMs)} + 初始化 ${fmt(
    state.cvInitMs,
  )}）`
  el.cvBytes.textContent = state.cvBytes
    ? `${(state.cvBytes / 1048576).toFixed(1)} MiB（单文件，wasm 以 data URI 内嵌）`
    : '跨域计时受限（CDN 未返回 Timing-Allow-Origin）；实测 10.5 MiB，见 README'
  el.envOut.textContent = `cv=${typeof cv.Mat === 'function' ? 'ok' : '?'} · wasm=${
    typeof WebAssembly === 'object' ? 'yes' : 'no'
  } · cores=${navigator.hardwareConcurrency ?? '?'} · 单线程`

  await selectPreset('daily')
}

el.stage.addEventListener('pointerdown', onPointerDown)
el.stage.addEventListener('pointermove', onPointerMove)
el.stage.addEventListener('pointerup', onPointerUp)
el.stage.addEventListener('pointercancel', onPointerUp)
// 点击只更新读数，不移动控制点（点空白已经用于放控制点）
el.stage.addEventListener('click', (event) => {
  if (!state.image) return
  const position = pointerToImage(event)
  if (position) reportClick(position.x, position.y)
})

el.resetPoints.addEventListener('click', async () => {
  const preset = PRESETS[state.preset]
  if (!preset) {
    // 自定义图片：回到 5% 边距的默认四点
    setImage(el.sourceImage.src, defaultPointsFor(state.imageWidth, state.imageHeight))
    return
  }
  await selectPreset(state.preset)
})

for (const button of document.querySelectorAll('[data-preset]')) {
  button.addEventListener('click', () => {
    selectPreset(button.dataset.preset).catch((error) => {
      showError('切换预设失败：' + (error instanceof Error ? error.message : String(error)))
    })
  })
}

el.fileInput.addEventListener('change', async (event) => {
  const file = event.target.files && event.target.files[0]
  if (!file) return
  const url = URL.createObjectURL(file)
  const img = await loadImage(url)
  const points = defaultPointsFor(img.naturalWidth, img.naturalHeight)
  state.preset = 'custom'
  for (const button of document.querySelectorAll('[data-preset]')) {
    button.classList.remove('active')
  }
  await setImage(url, points)
})

/* ---------- 测试用接口（headless 验证） ---------- */

window.__spike = {
  ready: () => state.cvReady,
  errors: () => state.errors.slice(),
  selectPreset,
  setPoint: (index, x, y) => setPoint(index, x, y),
  clickAt: (x, y) => reportClick(x, y),
  convert: (x, y) => (state.H ? applyH(state.H, x, y) : null),
  getState: () => ({
    cvReady: state.cvReady,
    cvError: state.cvError,
    cvLoadMs: state.cvLoadMs,
    cvScriptMs: state.cvScriptMs,
    cvInitMs: state.cvInitMs,
    cvBytes: state.cvBytes,
    preset: state.preset,
    image: { width: state.imageWidth, height: state.imageHeight },
    points: state.points.map((p) => ({ x: +p.x.toFixed(2), y: +p.y.toFixed(2) })),
    world: state.world,
    matrix: state.H,
    lastClick: state.lastClick,
    clickText: el.clickOut.textContent,
    inverseText: el.inverseOut.textContent,
    timings: { ...state.timings },
    warpCount: { ...state.warpCount },
    resultCanvas: { width: el.resultCanvas.width, height: el.resultCanvas.height },
    errors: state.errors.slice(),
  }),
}

boot().catch((error) => {
  const message = error instanceof Error ? error.message : String(error)
  showError('启动失败：' + message)
  setCvStatus('bad', '启动失败')
})
