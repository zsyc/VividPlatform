<script setup lang="ts">
import { computed } from 'vue'
import {
  CANDIDATE_CLASSES,
  CANDIDATE_COLORS,
  type CandidateClass,
  type ClassAliases,
  type ExtractedCandidate,
} from '../types/candidate'

const props = defineProps<{
  candidates: ExtractedCandidate[]
  extracting: boolean
  hasBackground: boolean
  backgroundName: string
  visible: boolean
  error: string
  aliases: ClassAliases
  profileHint: string
  selectedIds: string[]
  colorSegmentation: boolean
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
      <span class="count">{{ candidates.length }}</span>
    </header>

    <div class="actions">
      <button
        type="button"
        class="button primary"
        :disabled="!hasBackground || extracting"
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
            <strong>{{ label(candidate.visualClass) }}</strong>
            <span>
              {{ candidate.id }} · {{ Math.round(candidate.confidence * 100) }}%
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
