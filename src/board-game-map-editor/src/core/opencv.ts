/** Load the local OpenCV.js build once and return the initialized module. */

let cvPromise: Promise<unknown> | null = null

type CvModule = {
  Mat: unknown
  imread: (image: HTMLImageElement) => unknown
  imshow: (canvas: HTMLCanvasElement, mat: unknown) => void
  matFromImageData: (data: ImageData) => unknown
  matFromArray: (...args: unknown[]) => unknown
  getPerspectiveTransform: (src: unknown, dst: unknown) => unknown
  warpPerspective: (...args: unknown[]) => void
  [key: string]: unknown
}

function waitForModule(module: unknown): Promise<CvModule> {
  return new Promise((resolve, reject) => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      resolve(module as CvModule)
    }
    const cv = module as Record<string, unknown>
    if (typeof cv.Mat === 'function') {
      done()
      return
    }
    cv.onRuntimeInitialized = done
    const timer = window.setInterval(() => {
      if (typeof cv.Mat === 'function') {
        window.clearInterval(timer)
        done()
      }
    }, 50)
    window.setTimeout(() => {
      window.clearInterval(timer)
      if (!settled) reject(new Error('OpenCV.js 初始化超时（30 秒）'))
    }, 30000)
  })
}

async function loadScript(url: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = url
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => reject(new Error(`加载 OpenCV.js 失败：${url}`))
    document.head.appendChild(script)
  })
}

/**
 * OpenCV 5 UMD puts a Promise on globalThis.cv; OpenCV 4 puts the module
 * directly. Normalize both cases and write the initialized module back.
 */
export function loadOpenCv(): Promise<CvModule> {
  if (cvPromise) return cvPromise as Promise<CvModule>
  cvPromise = (async () => {
    const path = import.meta.env.DEV ? '/vendor/opencv.js' : './opencv.js'
    if (typeof (globalThis as { cv?: unknown }).cv === 'undefined') {
      await loadScript(path)
    }
    let module = (globalThis as { cv?: unknown }).cv
    if (typeof module === 'undefined') {
      throw new Error('OpenCV.js 没有定义全局 cv')
    }
    if (
      (module as { then?: unknown }).then &&
      typeof (module as { then: unknown }).then === 'function'
    ) {
      module = await Promise.race([
        Promise.resolve(module),
        new Promise((_, reject) =>
          window.setTimeout(
            () => reject(new Error('OpenCV.js Promise 初始化超时（30 秒）')),
            30000,
          ),
        ),
      ])
    }
    const initialized = await waitForModule(module)
    ;(globalThis as { cv?: unknown }).cv = initialized
    return initialized
  })()
  return cvPromise as Promise<CvModule>
}
