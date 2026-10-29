<script setup lang="ts">
import { computed } from 'vue'
import type { ArrowStyle, LineCap } from '../types/map'

/**
 * 单个线路端点装饰。
 * 坐标是该装饰的「尖 / 中心」，本地 +x 为装饰朝向；
 * 箭头与竖线都向 -x 方向展开，因此尖始终贴在线路端点上。
 */
const props = withDefaults(
  defineProps<{
    cap: LineCap
    x: number
    y: number
    /** 装饰朝向（度）。 */
    angle: number
    /** 屏幕像素尺寸。 */
    size: number
    color: string
    arrowStyle?: ArrowStyle
    /** 线路屏幕描边宽度，用于空心描边。 */
    strokeWidth?: number
  }>(),
  {
    arrowStyle: 'triangle',
    strokeWidth: 2,
  },
)

const isArrow = computed(
  () => props.cap === 'arrow' || props.cap === 'hollow-arrow',
)
const hollow = computed(
  () =>
    props.cap === 'hollow-arrow' ||
    props.cap === 'hollow-dot' ||
    props.cap === 'hollow-bar',
)
const size = computed(() => Math.max(props.size, 7))
const stroke = computed(() => Math.max(1.1, props.strokeWidth * 0.65))

const trianglePoints = computed(() => {
  const s = size.value
  return `0,0 ${-s},${-s * 0.45} ${-s},${s * 0.45}`
})

const openPath = computed(() => {
  const s = size.value
  return `M ${-s} ${-s * 0.45} L 0 0 L ${-s} ${s * 0.45}`
})

const barPath = computed(() => {
  const s = size.value
  return `M 0 ${-s * 0.5} L 0 ${s * 0.5}`
})
</script>

<template>
  <g
    v-if="cap !== 'none'"
    class="line-cap"
    :transform="`translate(${x} ${y}) rotate(${angle})`"
  >
    <template v-if="isArrow">
      <template v-if="arrowStyle === 'open'">
        <path
          :d="openPath"
          fill="none"
          :stroke="color"
          :stroke-width="stroke"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </template>
      <template v-else-if="arrowStyle === 'bar'">
        <path
          :d="barPath"
          fill="none"
          :stroke="color"
          :stroke-width="stroke"
          stroke-linecap="round"
        />
      </template>
      <polygon
        v-else
        :points="trianglePoints"
        :fill="hollow ? 'none' : color"
        :stroke="hollow ? color : 'none'"
        :stroke-width="hollow ? stroke : 0"
        stroke-linejoin="round"
      />
    </template>

    <circle
      v-else-if="cap === 'dot' || cap === 'hollow-dot'"
      cx="0"
      cy="0"
      :r="size * 0.32"
      :fill="hollow ? 'none' : color"
      :stroke="hollow ? color : 'none'"
      :stroke-width="hollow ? stroke : 0"
    />

    <path
      v-else-if="cap === 'bar' || cap === 'hollow-bar'"
      :d="barPath"
      fill="none"
      :stroke="color"
      :stroke-width="cap === 'hollow-bar' ? stroke * 1.6 : stroke"
      stroke-linecap="round"
    />
  </g>
</template>

<style scoped>
.line-cap {
  pointer-events: none;
}
</style>
