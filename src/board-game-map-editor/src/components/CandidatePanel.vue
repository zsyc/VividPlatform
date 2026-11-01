<script setup lang="ts">
import { computed } from 'vue'
import {
  CANDIDATE_CLASSES,
  CANDIDATE_COLORS,
  CANDIDATE_SHAPES,
  type CandidateClass,
  type CandidateFilters,
  type CandidateShape,
  type ClassAliases,
  type ExtractedCandidate,
} from '../types/candidate'

const props = defineProps<{
  candidates: ExtractedCandidate[]
  totalCount: number
  extracting: boolean
  hasBackground: boolean
  backgroundName: string
  visible: boolean
  error: string
  aliases: ClassAliases
  profileHint: string
  selectedIds: string[]
  colorSegmentation: boolean
  extractShapes: CandidateShape[]
  extractElements: boolean
  extractPaths: boolean
  filters: CandidateFilters
}>()

const emit = defineEmits<{
  run: []
  clear: []
  toggleVisible: []
  select: [id: string, additive: boolean]
  accept: [id: string]
  reject: [id: string]
  acceptAll: []
  removeAll: []
  acceptSelected: []
  rejectSelected: []
  exportProfile: []
  setAlias: [cls: CandidateClass, value: string]
  toggleColorSegmentation: []
  toggleExtractShape: [shape: CandidateShape]
  toggleExtractElements: []
  toggleExtractPaths: []
  toggleFilterShape: [shape: CandidateShape]
  toggleFilterKind: [kind: 'element' | 'path']
  updateFilters: [patch: Partial<CandidateFilters>]
}>()

const selectedCandidates = computed(() => {
  const ids = new Set(props.selectedIds)
  return props.candidates.filter((candidate) => ids.has(candidate.id))
})

const counts = computed(() => {
  const result: Record<CandidateClass, number> = {
    frame: 0,
    block: 0,
    icon: 0,
    path: 0,
    region: 0,
  }
  for (const candidate of props.candidates) result[candidate.visualClass] += 1
  return result
})

function label(value: CandidateClass): string {
  return {
    frame: '框 / 轮廓',
    block: '色块',
    icon: '小图标',
    path: '路径',
    region: '区域',
  }[value]
}

function shapeLabel(value: CandidateShape): string {
  return {
    rectangle: '矩形',
    'rounded-rectangle': '圆角矩形',
    circle: '圆',
    ellipse: '椭圆',
    semicircle: '半圆',
    polygon: '多边形',
    irregular: '不规则',
  }[value]
}

function setFilterNumber(
  field: 'minArea' | 'maxArea' | 'minAspect' | 'maxAspect',
  event: Event,
): void {
  const value = Number((event.target as HTMLInputElement).value)
  emit('updateFilters', { [field]: Number.isFinite(value) ? value : 0 })
}

function isPath(candidate: ExtractedCandidate): boolean {
  return candidate.visualClass === 'path'
}

function candidateTitle(candidate: ExtractedCandidate): string {
  return isPath(candidate)
    ? '连线 · 开放路径'
    : `${label(candidate.visualClass)} · ${shapeLabel(candidate.shape)}`
}
</script>

<template>
  <div class="candidate-panel">
    <header class="candidate-head">
      <div>
        <p class="eyebrow">OPENCV · CANDIDATE LAYER</p>
        <h2>元素候选</h2>
        <p class="hint">
          {{ hasBackground ? backgroundName : '请先导入底图或从照片校正底图' }}
        </p>
      </div>
      <span class="count">
        {{ candidates.length }}
        <small v-if="totalCount !== candidates.length">/{{ totalCount }}</small>
      </span>
    </header>

    <div class="actions">
      <button
        type="button"
        class="button primary"
        :disabled="
          !hasBackground ||
          extracting ||
          (!extractElements && !extractPaths) ||
          (extractElements && extractShapes.length === 0)
        "
        @click="emit('run')"
      >
        {{ extracting ? '识别中…' : candidates.length ? '重新提取' : '开始提取' }}
      </button>
      <button
        type="button"
        class="button"
        :disabled="candidates.length === 0"
        @click="emit('clear')"
      >
        清空
      </button>
    </div>

    <div class="kind-toggles">
      <label class="kind-toggle">
        <input
          type="checkbox"
          :checked="extractElements"
          @change="emit('toggleExtractElements')"
        />
        封闭元素
      </label>
      <label class="kind-toggle">
        <input
          type="checkbox"
          :checked="extractPaths"
          @change="emit('toggleExtractPaths')"
        />
        开放路径 / 水流
      </label>
    </div>

    <details class="shape-config" open>
      <summary>
        提取形状偏好
        <span>{{ extractShapes.length }} / {{ CANDIDATE_SHAPES.length }}</span>
      </summary>
      <div class="chip-grid" :class="{ disabled: !extractElements }">
        <button
          v-for="shape in CANDIDATE_SHAPES"
          :key="`extract-${shape}`"
          type="button"
          class="shape-chip"
          :class="{ active: extractShapes.includes(shape) }"
          :disabled="!extractElements"
          @click="emit('toggleExtractShape', shape)"
        >
          {{ shapeLabel(shape) }}
        </button>
      </div>
      <p class="config-note">
        只生成勾选形状的封闭元素；路径候选使用独立检测，不受形状勾选影响。
      </p>
    </details>

    <div class="toggles">
      <label class="toggle">
        <input
          type="checkbox"
          :checked="visible"
          @change="emit('toggleVisible')"
        />
        在画布上显示候选
      </label>
      <label class="toggle experimental-toggle">
        <input
          type="checkbox"
          :checked="colorSegmentation"
          @change="emit('toggleColorSegmentation')"
        />
        启用颜色补漏（实验）
      </label>
      <p class="experimental-note">
        默认关闭：颜色分割容易把背景纹理识别成候选，只建议用于边框严重缺失的图片。
      </p>
    </div>

    <p class="candidate-note">
      候选不能直接拖动。点击画布上的候选只会选中它；先「接受」，它才会变成
      可编辑的普通对象。候选选项卡里右键拖拽可框选多个候选，Ctrl / Shift 追加。
    </p>

    <div v-if="selectedCandidates.length > 0" class="selected-banner">
      <div class="selected-text">
        <strong>已选 {{ selectedCandidates.length }} 个候选</strong>
        <span v-if="selectedCandidates.length === 1">
          {{ selectedCandidates[0].id }} ·
          {{ label(selectedCandidates[0].visualClass) }}
        </span>
        <span v-else>右键框选或 Ctrl / Shift 点击追加</span>
      </div>
      <button
        type="button"
        class="mini accept"
        @click="emit('acceptSelected')"
      >
        接受选中
      </button>
      <button
        type="button"
        class="mini"
        @click="emit('rejectSelected')"
      >
        丢弃选中
      </button>
    </div>

    <p v-if="error" class="error">{{ error }}</p>

    <div v-if="candidates.length === 0" class="empty">
      <p v-if="!hasBackground">先导入一张棋盘底图，再运行提取。</p>
      <p v-else-if="totalCount > 0">
        当前过滤条件没有匹配候选。放宽形状、置信度、面积或长宽比即可恢复。
      </p>
      <p v-else>还没有候选。点击「开始提取」让 OpenCV 生成可审查的候选。</p>
      <p class="empty-note">
        提取结果只是候选，不会自动写入地图；接受后会变成普通节点 / 区域 / 线条，
        再用画布和右侧属性栏修正。
      </p>
    </div>

    <template v-else>
      <div class="class-counts">
        <span
          v-for="cls in CANDIDATE_CLASSES"
          :key="cls"
          class="class-count"
        >
          <i :style="{ background: CANDIDATE_COLORS[cls] }"></i>
          {{ label(cls) }} {{ counts[cls] }}
        </span>
      </div>

      <details class="filter-config" open>
        <summary>
          过滤结果
          <span>{{ candidates.length }} / {{ totalCount }}</span>
        </summary>
        <div class="chip-grid">
          <button
            type="button"
            class="shape-chip"
            :class="{ active: filters.kinds.includes('element') }"
            @click="emit('toggleFilterKind', 'element')"
          >
            封闭元素
          </button>
          <button
            type="button"
            class="shape-chip"
            :class="{ active: filters.kinds.includes('path') }"
            @click="emit('toggleFilterKind', 'path')"
          >
            连线路径
          </button>
        </div>
        <div class="chip-grid" :class="{ disabled: !filters.kinds.includes('element') }">
          <button
            v-for="shape in CANDIDATE_SHAPES"
            :key="`filter-${shape}`"
            type="button"
            class="shape-chip"
            :class="{ active: filters.shapes.includes(shape) }"
            :disabled="!filters.kinds.includes('element')"
            @click="emit('toggleFilterShape', shape)"
          >
            {{ shapeLabel(shape) }}
          </button>
        </div>
        <label class="filter-range">
          <span>最低置信度 {{ Math.round(filters.minConfidence * 100) }}%</span>
          <input
            type="range"
            min="0"
            max="100"
            step="1"
            :value="Math.round(filters.minConfidence * 100)"
            @input="
              emit('updateFilters', {
                minConfidence:
                  Number(($event.target as HTMLInputElement).value) / 100,
              })
            "
          />
        </label>
        <div class="filter-numbers">
          <label>
            面积 ≥
            <input
              type="number"
              min="0"
              :value="filters.minArea"
              @input="setFilterNumber('minArea', $event)"
            />
          </label>
          <label>
            面积 ≤
            <input
              type="number"
              min="0"
              :value="filters.maxArea"
              placeholder="0=不限"
              @input="setFilterNumber('maxArea', $event)"
            />
          </label>
        </div>
        <div class="filter-numbers">
          <label>
            长宽比 ≥
            <input
              type="number"
              min="0"
              step="0.1"
              :value="filters.minAspect"
              placeholder="0=不限"
              @input="setFilterNumber('minAspect', $event)"
            />
          </label>
          <label>
            长宽比 ≤
            <input
              type="number"
              min="0"
              step="0.1"
              :value="filters.maxAspect"
              placeholder="0=不限"
              @input="setFilterNumber('maxAspect', $event)"
            />
          </label>
        </div>
      </details>

      <div class="bulk-actions">
        <button type="button" class="button" @click="emit('acceptAll')">
          接受全部
        </button>
        <button type="button" class="button danger" @click="emit('removeAll')">
          全部丢弃
        </button>
      </div>

      <ul class="candidate-list">
        <li
          v-for="candidate in candidates"
          :key="candidate.id"
          :class="{ active: selectedIds.includes(candidate.id) }"
          @click="
            emit(
              'select',
              candidate.id,
              $event.ctrlKey || $event.metaKey || $event.shiftKey,
            )
          "
        >
          <i
            class="class-dot"
            :style="{ background: CANDIDATE_COLORS[candidate.visualClass] }"
          ></i>
          <div class="candidate-text">
            <strong>{{ candidateTitle(candidate) }}</strong>
            <span>
              {{ candidate.id }} · {{ Math.round(candidate.confidence * 100) }}%
              <template v-if="!isPath(candidate)">
                · 面积 {{ Math.round(candidate.area) }} · 比
                {{ candidate.aspect.toFixed(2) }}
              </template>
              <template v-else> · 路径</template>
            </span>
          </div>
          <button
            type="button"
            class="mini accept"
            title="接受并转成编辑器对象"
            @click.stop="emit('accept', candidate.id)"
          >
            接受
          </button>
          <button
            type="button"
            class="mini"
            title="丢弃这个候选"
            @click.stop="emit('reject', candidate.id)"
          >
            ×
          </button>
        </li>
      </ul>
    </template>

    <section class="alias-block">
      <h3>类别别名</h3>
      <p>
        把通用类别映射成本棋盘的说法。别名会写进 Profile，并在接受候选时
        记入对象的 <code>props.classAlias</code>；不会改变识别算法。
      </p>
      <p class="profile-hint">{{ profileHint }}</p>
      <div class="alias-grid">
        <label v-for="cls in CANDIDATE_CLASSES" :key="cls" class="alias-row">
          <i :style="{ background: CANDIDATE_COLORS[cls] }"></i>
          <span>{{ label(cls) }}</span>
          <input
            type="text"
            :value="aliases[cls] ?? ''"
            maxlength="32"
            placeholder="本棋盘叫法"
            @input="
              emit(
                'setAlias',
                cls,
                ($event.target as HTMLInputElement).value,
              )
            "
          />
        </label>
      </div>
      <button type="button" class="button" @click="emit('exportProfile')">
        导出 Profile（含别名与来源指纹）
      </button>
    </section>
  </div>
</template>

<style scoped>
.candidate-panel {
  padding: 1rem 1rem 1.5rem;
}
.candidate-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 0.9rem;
}
.eyebrow {
  margin: 0 0 0.2rem;
  font-size: 9px;
  letter-spacing: 0.12em;
  font-weight: 700;
  color: var(--muted);
}
.candidate-head h2 {
  margin: 0;
  font-size: 16px;
}
.hint {
  margin: 0.25rem 0 0;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.count {
  min-width: 28px;
  height: 22px;
  display: inline-grid;
  place-items: center;
  border-radius: 999px;
  background: var(--surface-2);
  color: var(--muted);
  font-size: 11px;
}
.count small {
  font-size: 9px;
  margin-left: 1px;
}
.shape-config,
.filter-config {
  margin-bottom: 0.7rem;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: #fff;
  padding: 0.45rem 0.55rem;
}
.kind-toggles {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 0.7rem;
  font-size: 11px;
  color: var(--ink-2);
}
.kind-toggle {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
}
.chip-grid.disabled {
  opacity: 0.45;
}
.shape-config summary,
.filter-config summary {
  cursor: pointer;
  font-size: 11px;
  font-weight: 600;
  color: var(--ink-2);
  display: flex;
  justify-content: space-between;
  gap: 0.5rem;
}
.shape-config summary span,
.filter-config summary span {
  color: var(--muted);
  font-weight: 400;
  font-variant-numeric: tabular-nums;
}
.chip-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 0.5rem;
}
.shape-chip {
  border: 1px solid var(--line);
  border-radius: 999px;
  background: #fff;
  color: var(--muted);
  font: inherit;
  font-size: 10px;
  padding: 0.22rem 0.45rem;
  cursor: pointer;
}
.shape-chip:hover {
  border-color: #94a3b8;
}
.shape-chip.active {
  border-color: var(--accent);
  background: #eef2ff;
  color: var(--accent-dark);
  font-weight: 600;
}
.config-note {
  margin: 0.45rem 0 0;
  color: var(--muted);
  font-size: 9px;
  line-height: 1.5;
}
.filter-range {
  display: grid;
  gap: 0.2rem;
  margin-top: 0.5rem;
  font-size: 10px;
  color: var(--muted);
}
.filter-range input[type='range'] {
  width: 100%;
}
.filter-numbers {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 6px;
  margin-top: 0.35rem;
}
.filter-numbers label {
  display: grid;
  gap: 0.15rem;
  font-size: 9px;
  color: var(--muted);
}
.filter-numbers input {
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: 4px;
  padding: 0.2rem 0.3rem;
  font: inherit;
  font-size: 10px;
  color: var(--ink);
}
.actions,
.bulk-actions {
  display: flex;
  gap: 6px;
  margin-bottom: 0.7rem;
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
.button:hover:not(:disabled) {
  border-color: #94a3b8;
  background: #f8fafc;
}
.button:disabled {
  opacity: 0.45;
  cursor: default;
}
.button.primary {
  background: var(--accent);
  border-color: var(--accent);
  color: #fff;
}
.button.primary:hover:not(:disabled) {
  background: var(--accent-dark);
}
.button.primary:disabled {
  background: var(--accent);
}
.button.danger {
  color: var(--danger);
  border-color: #fecaca;
}
.toggles {
  margin-bottom: 0.7rem;
  font-size: 11px;
  color: var(--ink-2);
}
.toggle {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
}
.candidate-note {
  margin: 0 0 0.7rem;
  padding: 0.45rem 0.55rem;
  border-radius: 6px;
  background: var(--surface-2);
  color: var(--muted);
  font-size: 10px;
  line-height: 1.55;
}
.experimental-toggle {
  margin-top: 0.35rem;
  color: #92400e;
}
.experimental-note {
  margin: 0.25rem 0 0;
  color: #a16207;
  font-size: 10px;
  line-height: 1.45;
}
.selected-banner {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 0.7rem;
  padding: 0.45rem 0.5rem;
  border: 1px solid #c7d2fe;
  border-radius: 7px;
  background: #eef2ff;
}
.selected-text {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
}
.selected-text strong {
  font-size: 11px;
  color: var(--ink);
}
.selected-text span {
  font-size: 9px;
  color: var(--muted);
}
.error {
  margin: 0 0 0.7rem;
  padding: 0.5rem;
  border: 1px solid #fecaca;
  border-radius: 6px;
  background: #fef2f2;
  color: #991b1b;
  font-size: 11px;
  line-height: 1.5;
  white-space: pre-wrap;
}
.empty {
  border: 1px dashed var(--line);
  border-radius: 8px;
  padding: 1rem;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.6;
}
.empty p {
  margin: 0 0 0.45rem;
}
.empty-note {
  margin: 0;
  padding-top: 0.5rem;
  border-top: 1px solid var(--line);
  color: #94a3b8;
}
.class-counts {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  margin-bottom: 0.7rem;
  font-size: 10px;
  color: var(--muted);
}
.class-count {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.class-count i,
.class-dot {
  width: 7px;
  height: 7px;
  border-radius: 2px;
  display: inline-block;
}
.candidate-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 4px;
  max-height: 46vh;
  overflow: auto;
}
.candidate-list li {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 0.4rem 0.45rem;
  background: #fff;
  cursor: pointer;
}
.candidate-list li:hover {
  border-color: #c7d2fe;
}
.candidate-list li.active {
  border-color: var(--accent);
  background: #eef2ff;
}
.class-dot {
  flex: none;
}
.candidate-text {
  flex: 1;
  min-width: 0;
}
.candidate-text strong {
  display: block;
  font-size: 11px;
  color: var(--ink);
}
.candidate-text span {
  display: block;
  font-size: 9px;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mini {
  flex: none;
  border: 1px solid var(--line);
  border-radius: 4px;
  background: #fff;
  color: var(--muted);
  font: inherit;
  font-size: 10px;
  padding: 0.22rem 0.35rem;
  cursor: pointer;
}
.mini:hover {
  border-color: #94a3b8;
}
.mini.accept {
  color: var(--accent);
  border-color: #c7d2fe;
}
.alias-block {
  margin-top: 0.9rem;
  padding-top: 0.8rem;
  border-top: 1px solid var(--line);
}
.alias-block h3 {
  margin: 0 0 0.25rem;
  font-size: 12px;
}
.alias-block p {
  margin: 0 0 0.55rem;
  color: var(--muted);
  font-size: 10px;
  line-height: 1.55;
}
.alias-block code {
  font-size: 10px;
  color: var(--ink-2);
}
.alias-block .profile-hint {
  margin: -0.2rem 0 0.55rem;
  color: var(--accent-dark);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.alias-grid {
  display: grid;
  gap: 4px;
  margin-bottom: 0.6rem;
}
.alias-row {
  display: grid;
  grid-template-columns: 10px 64px minmax(0, 1fr);
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: var(--ink-2);
}
.alias-row i {
  width: 7px;
  height: 7px;
  border-radius: 2px;
  display: inline-block;
}
.alias-row input {
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: 5px;
  padding: 0.28rem 0.35rem;
  font: inherit;
  font-size: 11px;
  color: var(--ink);
  background: #fff;
}
.alias-row input:focus {
  outline: 2px solid #c7d2fe;
  outline-offset: -1px;
  border-color: var(--accent);
}
</style>
