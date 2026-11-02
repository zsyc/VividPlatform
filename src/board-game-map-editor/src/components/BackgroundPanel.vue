<script setup lang="ts">
import type { BackgroundImage } from '../types/ui'

defineProps<{
  background: BackgroundImage | null
  editable: boolean
}>()

const emit = defineEmits<{
  'import-background': []
  recalibrate: []
  remove: []
  'toggle-editable': []
  opacity: [value: number]
  saturation: [value: number]
  'toggle-pixelated': []
  'restore-aspect': []
  save: []
}>()

function onNumber(
  event: Event,
  type: 'opacity' | 'saturation',
): void {
  const value = Number((event.target as HTMLInputElement).value)
  if (type === 'opacity') emit('opacity', value)
  else emit('saturation', value)
}
</script>

<template>
  <div class="background-panel">
    <header class="panel-head">
      <div>
        <p class="eyebrow">BACKGROUND</p>
        <h2>底图</h2>
        <p class="panel-hint">
          底图固定在最底层。校正后的图片会直接落在世界坐标，透明度和饱和度只影响显示。
        </p>
      </div>
    </header>

    <div v-if="!background" class="background-empty">
      <p>还没有底图。</p>
      <p class="empty-note">
        导入图片会先打开四角校正；已经校正过的图片可以在对话框里选择「直接使用原图」。
      </p>
      <button
        type="button"
        class="button primary block"
        @click="emit('import-background')"
      >
        导入底图 / 照片
      </button>
    </div>

    <template v-else>
      <div class="bg-indicator">
        <span class="bg-dot" aria-hidden="true"></span>
        <span class="bg-name" :title="background.name">
          {{ background.name }}
        </span>
        <button
          type="button"
          class="bg-recalibrate"
          title="重新选择图片并按四角校正"
          @click="emit('recalibrate')"
        >
          校正
        </button>
        <button
          type="button"
          class="bg-recalibrate"
          title="更换底图图片"
          @click="emit('import-background')"
        >
          更换
        </button>
        <button
          type="button"
          class="bg-remove"
          title="移除底图"
          @click="emit('remove')"
        >
          ×
        </button>
      </div>

      <button
        type="button"
        class="bg-move-toggle"
        :class="{ active: editable }"
        :aria-pressed="editable"
        :title="
          editable
            ? '底图可编辑：在画布上拖动底图移动、拖 8 个手柄缩放、拖上边中点外侧的圆形标记旋转（再点一次锁定）'
            : '底图已锁定：不会被误拖动；透明度 / 饱和度仍可调（点一下解锁）'
        "
        @click="emit('toggle-editable')"
      >
        <span>移动/缩放</span>
        <span class="snap-switch" aria-hidden="true"><i></i></span>
      </button>

      <label class="bg-opacity">
        <span>透明度 {{ Math.round((background.opacity ?? 1) * 100) }}%</span>
        <input
          type="range"
          min="0"
          max="100"
          step="1"
          :value="Math.round((background.opacity ?? 1) * 100)"
          @input="onNumber($event, 'opacity')"
          @change="emit('save')"
        />
      </label>
      <label class="bg-opacity">
        <span>饱和度 {{ Math.round(background.saturation ?? 100) }}%</span>
        <input
          type="range"
          min="0"
          max="200"
          step="1"
          :value="Math.round(background.saturation ?? 100)"
          @input="onNumber($event, 'saturation')"
          @change="emit('save')"
        />
      </label>

      <div class="bg-tools">
        <button
          type="button"
          class="bg-tool"
          :class="{ active: background.pixelated }"
          :aria-pressed="!!background.pixelated"
          title="像素风：放大或单向拉伸时保持方块硬边，不做模糊插值。适合低分辨率像素棋盘；关闭后按浏览器默认平滑缩放。"
          @click="emit('toggle-pixelated')"
        >
          <span class="bg-tool-badge" aria-hidden="true">!</span>
          <span>像素风</span>
          <span class="snap-switch" aria-hidden="true"><i></i></span>
        </button>
        <button
          type="button"
          class="bg-tool"
          title="宽度不变，按原图宽高比重算高度，中心保持不动"
          @click="emit('restore-aspect')"
        >
          恢复原比例
        </button>
      </div>

      <p class="bg-tool-note">
        <span class="bg-tool-badge" aria-hidden="true">!</span>
        <span>
          像素风开启后，放大或单向拉伸都不会被插值糊掉（保留方块边缘）；关闭则使用浏览器默认的平滑缩放。误拉伸了图，用「恢复原比例」一键拉回。
        </span>
      </p>
      <p class="bg-hint">
        底图固定在最底层。开关打开后：拖底图本体可移动、拖 8 个手柄缩放（四角等比、四边单向伸缩，按住 Shift 保持原比例）、拖上边中点外侧的圆形标记旋转；关闭后底图锁定，点击会穿透到画布（透明度 / 饱和度始终可调）。
      </p>
      <button
        type="button"
        class="bg-delete block"
        title="删除底图"
        @click="emit('remove')"
      >
        删除底图
      </button>
    </template>
  </div>
</template>

<style scoped>
.background-panel {
  padding: 1rem 1rem 1.5rem;
  display: grid;
  gap: 0.5rem;
  min-width: 0;
}
.panel-head {
  margin-bottom: 0.2rem;
}
.eyebrow {
  margin: 0 0 0.2rem;
  font-size: 9px;
  letter-spacing: 0.12em;
  font-weight: 700;
  color: var(--muted);
}
.panel-head h2 {
  margin: 0;
  font-size: 16px;
}
.panel-hint {
  margin: 0.25rem 0 0;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.5;
}
.background-empty {
  border: 1px dashed var(--line);
  border-radius: 8px;
  padding: 1rem;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.6;
}
.background-empty p {
  margin: 0 0 0.45rem;
}
.empty-note {
  color: #94a3b8;
}
.button {
  border: 1px solid var(--line);
  border-radius: 7px;
  background: #fff;
  color: var(--ink-2);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  padding: 0.5rem 0.7rem;
  cursor: pointer;
}
.button.primary {
  background: var(--accent);
  border-color: var(--accent);
  color: #fff;
}
.button.primary:hover {
  background: var(--accent-dark);
}
.block {
  width: 100%;
}
.bg-indicator {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  min-width: 0;
  font-size: 11px;
  color: var(--ink-2);
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 0.3rem 0.5rem;
}
.bg-dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #6366f1;
}
.bg-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bg-remove {
  flex: none;
  border: 0;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 14px;
  line-height: 1;
  padding: 0 0.2rem;
  cursor: pointer;
}
.bg-remove:hover {
  color: var(--danger);
}
.bg-recalibrate {
  flex: none;
  border: 1px solid var(--line);
  border-radius: 4px;
  background: #fff;
  color: var(--muted);
  font: inherit;
  font-size: 10px;
  padding: 0.15rem 0.3rem;
  cursor: pointer;
}
.bg-recalibrate:hover {
  border-color: var(--accent);
  color: var(--accent-dark);
}
.bg-move-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.3rem;
  border: 1px solid var(--line);
  background: #fff;
  color: var(--muted);
  border-radius: 6px;
  font: inherit;
  font-size: 10px;
  padding: 0.3rem 0.4rem;
  cursor: pointer;
}
.bg-move-toggle:hover {
  border-color: #94a3b8;
}
.bg-move-toggle.active {
  color: var(--accent);
  border-color: rgba(79, 70, 229, 0.4);
  background: #eef2ff;
}
.snap-switch {
  position: relative;
  flex: none;
  width: 26px;
  height: 14px;
  border-radius: 999px;
  background: #cbd5e1;
  transition: background 120ms ease;
}
.snap-switch i {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.25);
  transition: transform 120ms ease;
}
.bg-move-toggle .snap-switch {
  width: 22px;
  height: 12px;
}
.bg-move-toggle .snap-switch i {
  width: 8px;
  height: 8px;
}
.bg-move-toggle.active .snap-switch,
.bg-tool.active .snap-switch {
  background: var(--accent);
}
.bg-move-toggle.active .snap-switch i {
  transform: translateX(10px);
}
.bg-opacity {
  display: grid;
  gap: 0.2rem;
  min-width: 0;
  font-size: 10px;
  color: var(--muted);
}
.bg-opacity input[type='range'] {
  width: 100%;
}
.bg-tools {
  display: flex;
  gap: 0.4rem;
  align-items: stretch;
  min-width: 0;
}
.bg-tool {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.3rem;
  flex: 1;
  min-width: 0;
  border: 1px solid var(--line);
  background: #fff;
  color: var(--ink-2);
  border-radius: 6px;
  font: inherit;
  font-size: 11px;
  padding: 0.42rem 0.4rem;
  cursor: pointer;
  white-space: nowrap;
}
.bg-tool:hover {
  border-color: #94a3b8;
}
.bg-tool.active {
  color: var(--accent);
  border-color: rgba(79, 70, 229, 0.4);
  background: #eef2ff;
}
.bg-tool .snap-switch {
  width: 22px;
  height: 12px;
}
.bg-tool .snap-switch i {
  width: 8px;
  height: 8px;
}
.bg-tool.active .snap-switch i {
  transform: translateX(10px);
}
.bg-tool-badge {
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 13px;
  height: 13px;
  border-radius: 50%;
  border: 1px solid #fbbf24;
  background: #fffbeb;
  color: #b45309;
  font-size: 9px;
  font-weight: 700;
  line-height: 1;
}
.bg-tool-note {
  display: flex;
  align-items: flex-start;
  gap: 0.35rem;
  margin: 0;
  font-size: 10px;
  line-height: 1.5;
  color: var(--muted);
}
.bg-tool-note .bg-tool-badge {
  margin-top: 1px;
}
.bg-hint {
  margin: 0;
  font-size: 10px;
  line-height: 1.5;
  color: var(--muted);
}
.bg-delete {
  border: 1px solid #fecaca;
  background: #fff;
  color: var(--danger);
  border-radius: 7px;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  padding: 0.45rem 0.6rem;
  cursor: pointer;
}
.bg-delete:hover {
  background: #fef2f2;
  border-color: #fca5a5;
}
</style>
