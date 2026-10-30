<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

/**
 * 颜色选择器：色板 + 十六进制输入。
 * 用自定义浮层替代浏览器原生颜色弹窗——原生弹窗无法控制关闭行为，
 * 这里可以双击浮层任意位置关闭，也提供足够大的「关闭」按钮。
 */
const props = defineProps<{
  modelValue: string
  /** 无障碍名称，例如「填充颜色」。 */
  label: string
}>()

const emit = defineEmits<{
  'update:modelValue': [color: string]
}>()

const PALETTE = [
  // 灰阶
  '#ffffff',
  '#f2f2f2',
  '#cccccc',
  '#999999',
  '#666666',
  '#000000',
  // 纯色 / 高饱和
  '#ff0000',
  '#ff8000',
  '#ffff00',
  '#80ff00',
  '#00ff00',
  '#00ff80',
  '#00ffff',
  '#0080ff',
  '#0000ff',
  '#8000ff',
  '#ff00ff',
  '#ff0080',
  // 常用柔和色
  '#fca5a5',
  '#fdba74',
  '#fde047',
  '#bef264',
  '#86efac',
  '#7dd3fc',
]

const open = ref(false)
const rootRef = ref<HTMLDivElement | null>(null)
const popoverRef = ref<HTMLDivElement | null>(null)
const position = ref({ top: 0, left: 0 })
const hexDraft = ref(props.modelValue)

const normalized = computed(() => normalizeHex(props.modelValue))

function normalizeHex(value: string): string {
  const text = value.trim().toLowerCase()
  return /^#[0-9a-f]{6}$/.test(text) ? text : '#ffffff'
}

function toggle(): void {
  open.value = !open.value
  if (open.value) {
    hexDraft.value = normalized.value
    positionPopover()
  }
}

function close(): void {
  open.value = false
}

function pick(color: string): void {
  hexDraft.value = color
  if (color !== normalized.value) emit('update:modelValue', color)
}

function commitHex(): void {
  const text = hexDraft.value.trim()
  const withHash = text.startsWith('#') ? text : `#${text}`
  if (!/^#[0-9a-f]{6}$/i.test(withHash)) {
    hexDraft.value = normalized.value
    return
  }
  pick(withHash.toLowerCase())
}

/** 系统颜色弹窗：Firefox / Chrome 都自带滴管，比 EyeDropper API 兼容性更广。 */
function onNativeInput(event: Event): void {
  const value = (event.target as HTMLInputElement).value
  if (/^#[0-9a-f]{6}$/i.test(value)) pick(value.toLowerCase())
}

function onNativeChange(event: Event): void {
  onNativeInput(event)
  close()
}

function positionPopover(): void {
  const anchor = rootRef.value?.getBoundingClientRect()
  if (!anchor) return
  const width = 248
  const margin = 8
  const left = Math.min(
    Math.max(margin, anchor.left),
    Math.max(margin, window.innerWidth - width - margin),
  )
  position.value = { top: anchor.bottom + 6, left }
}

function onDocumentPointerDown(event: PointerEvent): void {
  if (!open.value) return
  const target = event.target as Node | null
  if (rootRef.value?.contains(target)) return
  if (popoverRef.value?.contains(target)) return
  close()
}

function onKeyDown(event: KeyboardEvent): void {
  if (open.value && event.key === 'Escape') close()
}

function onViewportChange(): void {
  if (open.value) positionPopover()
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocumentPointerDown)
  document.addEventListener('keydown', onKeyDown)
  window.addEventListener('resize', onViewportChange)
  window.addEventListener('scroll', onViewportChange, true)
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown)
  document.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('resize', onViewportChange)
  window.removeEventListener('scroll', onViewportChange, true)
})
</script>

<template>
  <div ref="rootRef" class="color-picker">
    <button
      type="button"
      class="color-swatch"
      :style="{ '--swatch-color': normalized }"
      :aria-label="label"
      :title="`${label}：${normalized}`"
      @click="toggle"
    >
      <span class="swatch-value">{{ normalized.toUpperCase() }}</span>
    </button>

    <div
      v-if="open"
      ref="popoverRef"
      class="color-popover"
      :style="{ top: `${position.top}px`, left: `${position.left}px` }"
      @dblclick.stop.prevent="close"
    >
      <header class="popover-head">
        <span>{{ label }}</span>
        <button type="button" class="close-button" @click="close">关闭</button>
      </header>

      <div class="palette" role="group" :aria-label="`${label}色板`">
        <button
          v-for="color in PALETTE"
          :key="color"
          type="button"
          class="palette-color"
          :class="{ active: color === normalized }"
          :style="{ background: color }"
          :title="color"
          :aria-label="color"
          @click="pick(color)"
        />
      </div>

      <label class="hex-row">
        <span>自定义</span>
        <input
          v-model="hexDraft"
          type="text"
          inputmode="text"
          maxlength="7"
          placeholder="#336699"
          spellcheck="false"
          @change="commitHex"
          @keydown.enter.prevent="commitHex"
        />
      </label>

      <div class="system-pick">
        <span class="system-pick-label">
          系统取色 / 更多颜色
          <small>Firefox / Chrome 原生弹窗，自带滴管</small>
        </span>
        <input
          class="native-color"
          type="color"
          :value="normalized"
          aria-label="系统取色 / 更多颜色"
          @input="onNativeInput"
          @change="onNativeChange"
        />
      </div>

      <p class="popover-hint">双击浮层任意位置即可关闭</p>
    </div>
  </div>
</template>

<style scoped>
.color-picker {
  flex: 1;
  min-width: 0;
}

.color-swatch {
  width: 100%;
  height: 32px;
  display: flex;
  align-items: center;
  gap: 0.45rem;
  padding: 3px 0.5rem 3px 4px;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: #fff;
  color: var(--ink-2);
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  text-align: left;
}

.color-swatch::before {
  content: '';
  flex: none;
  width: 22px;
  height: 22px;
  border-radius: 5px;
  border: 1px solid rgba(15, 23, 42, 0.16);
  background: var(--swatch-color, #fff);
}

.color-swatch:hover {
  border-color: #94a3b8;
}

.color-swatch .swatch-value {
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.02em;
}

.swatch-value {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.color-popover {
  position: fixed;
  z-index: 120;
  width: 248px;
  padding: 0.6rem;
  background: #fff;
  border: 1px solid var(--line);
  border-radius: 10px;
  box-shadow: 0 16px 40px rgba(15, 23, 42, 0.2);
  display: grid;
  gap: 0.55rem;
  user-select: none;
}

.popover-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  font-size: 11px;
  font-weight: 700;
  color: var(--ink-2);
}

.close-button {
  border: 1px solid var(--line);
  background: var(--surface-2);
  color: var(--ink-2);
  border-radius: 6px;
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  padding: 0.25rem 0.7rem;
  cursor: pointer;
}

.close-button:hover {
  border-color: var(--accent);
  color: var(--accent);
}

.palette {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 4px;
}

.palette-color {
  height: 26px;
  border: 1px solid rgba(15, 23, 42, 0.14);
  border-radius: 5px;
  cursor: pointer;
  padding: 0;
}

.palette-color:hover {
  transform: scale(1.06);
}

.palette-color.active {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.hex-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 11px;
  color: var(--muted);
}

.hex-row input {
  flex: 1;
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 0.35rem 0.45rem;
  font: inherit;
  font-size: 12px;
  color: var(--ink);
  outline: none;
  text-transform: uppercase;
}

.hex-row input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px rgba(79, 70, 229, 0.12);
}

.system-pick {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.4rem 0.5rem;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: var(--surface-2);
  color: var(--ink-2);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.system-pick:hover {
  border-color: var(--accent);
  color: var(--accent);
}

.system-pick:focus-within {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.system-pick-label {
  display: grid;
  gap: 0.1rem;
  pointer-events: none;
}

.system-pick-label small {
  font-size: 9px;
  font-weight: 400;
  color: var(--muted);
}

/* 原生取色 input 直接铺满整行：Firefox 必须由真实用户点击才会打开系统弹窗，
   程序化 click() 不一定可靠，所以让它可点击，而不是隐藏后再触发。 */
.native-color {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  border: 0;
  padding: 0;
  cursor: pointer;
}

.popover-hint {
  margin: 0;
  font-size: 10px;
  color: var(--muted);
  text-align: right;
}
</style>
