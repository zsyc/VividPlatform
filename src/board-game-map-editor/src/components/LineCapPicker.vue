<script setup lang="ts">
import { computed } from 'vue'
import type { ArrowStyle, LineCap } from '../types/map'
import LineCapMark from './LineCapMark.vue'

/**
 * 端点装饰图示选择器。
 * 把「装饰类型」和「箭头外观」合并成一组小图：用户看到什么就选什么，
 * 不需要在「箭头样式 / 圆点 / 空心点」之间做文字翻译。
 */
interface CapOption {
  key: string
  cap: LineCap
  arrowStyle?: ArrowStyle
  label: string
}

const OPTIONS: CapOption[] = [
  { key: 'none', cap: 'none', label: '无装饰' },
  { key: 'arrow', cap: 'arrow', arrowStyle: 'triangle', label: '实心箭头' },
  {
    key: 'hollow-arrow',
    cap: 'hollow-arrow',
    arrowStyle: 'triangle',
    label: '空心箭头',
  },
  { key: 'open-arrow', cap: 'arrow', arrowStyle: 'open', label: '开口箭头' },
  { key: 'bar-arrow', cap: 'arrow', arrowStyle: 'bar', label: '横杠箭头' },
  { key: 'dot', cap: 'dot', label: '实心圆点' },
  { key: 'hollow-dot', cap: 'hollow-dot', label: '空心圆点' },
  { key: 'bar', cap: 'bar', label: '短竖线' },
  { key: 'hollow-bar', cap: 'hollow-bar', label: '双线竖杠' },
]

const props = withDefaults(
  defineProps<{
    cap: LineCap
    arrowStyle: ArrowStyle
    disabled?: boolean
  }>(),
  { disabled: false },
)

const emit = defineEmits<{
  change: [cap: LineCap, arrowStyle: ArrowStyle | undefined]
}>()

const activeKey = computed(() => {
  if (props.arrowStyle === 'open') return 'open-arrow'
  if (props.arrowStyle === 'bar') return 'bar-arrow'
  if (props.cap === 'arrow') return 'arrow'
  if (props.cap === 'hollow-arrow') return 'hollow-arrow'
  return props.cap
})

function pick(option: CapOption): void {
  if (props.disabled) return
  emit('change', option.cap, option.arrowStyle)
}
</script>

<template>
  <div class="cap-picker" :class="{ disabled }" role="group">
    <button
      v-for="option in OPTIONS"
      :key="option.key"
      type="button"
      class="cap-option"
      :class="{ active: activeKey === option.key }"
      :disabled="disabled"
      :aria-pressed="activeKey === option.key"
      :aria-label="option.label"
      :title="option.label"
      @click="pick(option)"
    >
      <svg viewBox="0 0 32 20" class="cap-icon" aria-hidden="true">
        <line x1="4" y1="10" x2="27" y2="10" stroke="currentColor" stroke-width="1.4" />
        <LineCapMark
          :cap="option.cap"
          :x="27"
          :y="10"
          :angle="0"
          :size="7"
          color="currentColor"
          :arrow-style="option.arrowStyle ?? 'triangle'"
          :stroke-width="1.4"
        />
      </svg>
    </button>
  </div>
</template>

<style scoped>
.cap-picker {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 3px;
  padding: 3px;
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: 8px;
}

.cap-picker.disabled {
  opacity: 0.5;
}

.cap-option {
  display: grid;
  place-items: center;
  height: 34px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--ink-2);
  cursor: pointer;
  padding: 0;
}

.cap-option:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.75);
}

.cap-option.active {
  background: #fff;
  color: var(--accent);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.12);
}

.cap-option:disabled {
  cursor: default;
}

.cap-icon {
  width: 32px;
  height: 20px;
  overflow: visible;
}

.cap-icon :deep(.line-cap) {
  pointer-events: none;
}
</style>
