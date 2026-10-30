<script setup lang="ts">
import { computed } from 'vue'
import type { MeasurementType, Point } from '../types/map'

const props = defineProps<{
  type: MeasurementType
  pending: Point[]
  canDelete: boolean
  /** 当前框选/点选到的测量数量。 */
  selectedCount: number
}>()

const emit = defineEmits<{
  'set-type': [type: MeasurementType]
  'clear-pending': []
  'delete-selected': []
}>()

const needed = computed(() => (props.type === 'length' ? 2 : 3))
</script>

<template>
  <div class="measure-panel">
    <header class="measure-head">
      <div>
        <p class="eyebrow">测量</p>
        <h2>记录到地图上</h2>
      </div>
    </header>

    <div class="field">
      <label>测量类型（先选择，再在画布上测量）</label>
      <div class="type-grid" role="group" aria-label="测量类型">
        <button
          type="button"
          :class="{ active: type === 'length' }"
          :aria-pressed="type === 'length'"
          @click="emit('set-type', 'length')"
        >
          长度
        </button>
        <button
          type="button"
          :class="{ active: type === 'angle' }"
          :aria-pressed="type === 'angle'"
          @click="emit('set-type', 'angle')"
        >
          角度
        </button>
      </div>
      <p class="hint">
        {{ type === 'length' ? '点 2 个点测长度' : '点 3 个点测角度（第 2 个为顶点）' }}
        · 完成后自动进入下一次测量（可连续测量）。
      </p>
    </div>

    <div class="pending">
      <span>已点 {{ pending.length }}/{{ needed }} 个点</span>
      <button
        type="button"
        class="clear-button"
        :disabled="pending.length === 0"
        @click="emit('clear-pending')"
      >
        清除
      </button>
    </div>

    <button
      type="button"
      class="delete-button"
      :disabled="!canDelete"
      title="删除画布上当前选中的测量"
      @click="emit('delete-selected')"
    >
      删除选中的测量<template v-if="selectedCount > 1">（{{ selectedCount }} 个）</template>
    </button>

    <p class="hint">
      数值直接显示在画布上（长度在线段旁、角度在内角内）。
      测量界面里按住右键拖出框，可批量选中测量并删除；编辑模式下点击测量可拖动端点，
      角度还可在角平分线外侧拖动圆形标记整体旋转。
    </p>
  </div>
</template>

<style scoped>
.measure-panel {
  padding: 1rem 1rem 1.5rem;
}

.measure-head {
  margin-bottom: 0.9rem;
}

.eyebrow {
  margin: 0 0 0.15rem;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
}

.measure-head h2 {
  margin: 0;
  font-size: 16px;
  line-height: 1.35;
  color: var(--ink);
}

.field {
  margin-bottom: 1rem;
}

.field > label {
  display: block;
  font-size: 12px;
  font-weight: 600;
  color: var(--ink-2);
  margin-bottom: 0.35rem;
}

.type-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 3px;
  padding: 3px;
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: 8px;
}

.type-grid button {
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--ink-2);
  font: inherit;
  font-size: 12px;
  padding: 0.4rem 0.2rem;
  cursor: pointer;
}

.type-grid button:hover {
  background: rgba(255, 255, 255, 0.7);
}

.type-grid button.active {
  background: #fff;
  color: var(--accent);
  font-weight: 650;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.1);
}

.hint {
  margin: 0.35rem 0 0;
  font-size: 11px;
  line-height: 1.6;
  color: var(--muted);
}

.hint kbd {
  display: inline-block;
  min-width: 1.4rem;
  text-align: center;
  border: 1px solid var(--line);
  border-bottom-width: 2px;
  border-radius: 4px;
  background: #fff;
  font: inherit;
  font-size: 10px;
  padding: 0 3px;
  color: var(--muted);
}

.pending {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-bottom: 1rem;
  font-size: 12px;
  color: var(--ink-2);
  border: 1px solid var(--line);
  border-radius: 7px;
  padding: 0.5rem 0.6rem;
}

.clear-button {
  border: 1px solid var(--line);
  background: #fff;
  color: var(--ink-2);
  border-radius: 6px;
  font: inherit;
  font-size: 11px;
  padding: 0.25rem 0.5rem;
  cursor: pointer;
}

.clear-button:disabled {
  opacity: 0.4;
  cursor: default;
}

.delete-button {
  width: 100%;
  border: 1px solid #fecaca;
  background: #fff;
  color: var(--danger);
  border-radius: 7px;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  padding: 0.5rem 0.7rem;
  margin-bottom: 1rem;
  cursor: pointer;
}

.delete-button:hover:not(:disabled) {
  background: #fef2f2;
  border-color: #fca5a5;
}

.delete-button:disabled {
  opacity: 0.4;
  cursor: default;
}
</style>
