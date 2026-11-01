import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'

const rootDir = fileURLToPath(new URL('.', import.meta.url))
const openCvPath = path.join(rootDir, 'vendor/opencv.js')

/**
 * Serve the local OpenCV.js copy without Vite's JS transform/source-map pass.
 * Without this, Vite turns the 13MB file into a >100MB dev response.
 */
function serveLocalOpenCv(): Plugin {
  return {
    name: 'serve-local-opencv',
    configureServer(server) {
      server.middlewares.use('/vendor/opencv.js', (request, response) => {
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          response.statusCode = 405
          response.end('method not allowed')
          return
        }
        if (!fs.existsSync(openCvPath)) {
          response.statusCode = 404
          response.setHeader('Content-Type', 'text/plain; charset=utf-8')
          response.end('vendor/opencv.js is missing. Run: npm run prepare:opencv')
          return
        }
        response.setHeader('Content-Type', 'text/javascript; charset=utf-8')
        response.setHeader('Cache-Control', 'no-cache')
        if (request.method === 'HEAD') {
          response.setHeader('Content-Length', fs.statSync(openCvPath).size)
          response.end()
          return
        }
        fs.createReadStream(openCvPath).pipe(response)
      })
    },
  }
}

/** Copy the same local OpenCV.js next to the built index.html for production. */
function copyOpenCvToDist(): Plugin {
  let outDir = ''
  return {
    name: 'copy-opencv-to-dist',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(rootDir, config.build.outDir)
    },
    closeBundle() {
      if (!fs.existsSync(openCvPath)) return
      fs.mkdirSync(outDir, { recursive: true })
      fs.copyFileSync(openCvPath, path.join(outDir, 'opencv.js'))
    },
  }
}

// 这是 VividPlatform 的内容源：构建产物直接落到 sites/tool/board-game-map-editor/，
// 发布流水线仍然只做整目录拷贝，不需要在 CI 里安装 Node 依赖。
export default defineConfig({
  base: './',
  // The editor has no client-side routes. Without this Vite's SPA fallback
  // answers every unknown URL (even deleted /spikes/... paths) with index.html.
  appType: 'mpa',
  plugins: [vue(), serveLocalOpenCv(), copyOpenCvToDist()],
  build: {
    outDir: '../../sites/tool/board-game-map-editor',
    emptyOutDir: true,
  },
})
