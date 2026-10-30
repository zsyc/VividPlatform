import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// 这是 VividPlatform 的内容源：构建产物直接落到 sites/tool/board-game-map-editor/，
// 发布流水线仍然只做整目录拷贝，不需要在 CI 里安装 Node 依赖。
export default defineConfig({
  base: './',
  plugins: [vue()],
  build: {
    outDir: '../../sites/tool/board-game-map-editor',
    emptyOutDir: true,
  },
})
