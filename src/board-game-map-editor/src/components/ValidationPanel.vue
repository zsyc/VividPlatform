<script setup lang="ts">
import { computed } from 'vue'
import type { BoardMap } from '../types/map'
import type { ValidationIssue, ValidationResult } from '../core/validation'
import { buildTopology } from '../core/topology'

const props = defineProps<{
  doc: BoardMap
  validation: ValidationResult
}>()

const emit = defineEmits<{
  'select-node': [id: string]
  'select-edge': [id: string]
  'select-line': [id: string]
}>()

const topology = computed(() => buildTopology(props.doc))

function locate(issue: ValidationIssue): void {
  if (issue.nodeId) emit('select-node', issue.nodeId)
  else if (issue.edgeId) emit('select-edge', issue.edgeId)
  else if (issue.lineId) emit('select-line', issue.lineId)
}
</script>

<template>
  <div class="validation">
    <header class="summary">
      <div class="counts">
        <div class="count error">
          <strong>{{ validation.errors.length }}</strong>
          <span>错误</span>
        </div>
        <div class="count warning">
          <strong>{{ validation.warnings.length }}</strong>
          <span>警告</span>
        </div>
      </div>
      <p v-if="validation.issues.length === 0" class="all-good">
        结构校验通过：没有发现错误或警告。
      </p>
      <p v-else-if="validation.errors.length > 0" class="summary-note">
        结构错误通常来自异常导入数据；建议先修复。导出仍会保留当前内容。
      </p>
      <p v-else class="summary-note">
        只有警告。警告不会阻止编辑或导出。
      </p>
    </header>

    <section v-if="topology.junctions.length > 0" class="topology-summary">
      <h3 class="group-title">分支拓扑</h3>
      <p>
        {{ topology.junctions.length }} 个连接点 ·
        {{ topology.connections.length }} 条分支关系
      </p>
      <p class="topology-note">
        游戏逻辑图：{{ topology.nodes.length }} 个图节点 ·
        {{ topology.edges.length }} 条图边（由分支元数据实时推导）
      </p>
    </section>

    <section v-if="validation.errors.length" class="group">
      <h3 class="group-title error">错误</h3>
      <ul class="issue-list">
        <li
          v-for="issue in validation.errors"
          :key="issue.id"
          class="issue error"
          :class="{ clickable: issue.nodeId || issue.edgeId }"
          @click="locate(issue)"
        >
          <span class="mark" aria-hidden="true">×</span>
          <div>
            <p>{{ issue.message }}</p>
            <button
              v-if="issue.nodeId || issue.edgeId"
              type="button"
              class="locate"
            >
              定位
            </button>
          </div>
        </li>
      </ul>
    </section>

    <section v-if="validation.warnings.length" class="group">
      <h3 class="group-title warning">警告</h3>
      <ul class="issue-list">
        <li
          v-for="issue in validation.warnings"
          :key="issue.id"
          class="issue warning"
          :class="{ clickable: issue.nodeId || issue.edgeId }"
          @click="locate(issue)"
        >
          <span class="mark" aria-hidden="true">!</span>
          <div>
            <p>{{ issue.message }}</p>
            <button
              v-if="issue.nodeId || issue.edgeId"
              type="button"
              class="locate"
            >
              定位
            </button>
          </div>
        </li>
      </ul>
    </section>

    <section v-if="validation.issues.length === 0" class="checks">
      <h3>已检查</h3>
      <ul>
        <li>连接是否引用不存在的节点</li>
        <li>是否存在孤立节点</li>
        <li>是否存在重复连接</li>
        <li>显示编号是否重复或缺失</li>
        <li>坐标与控制点是否为有效数值</li>
      </ul>
      <p class="checks-meta">
        当前地图：{{ doc.nodes.length }} 个节点 · {{ doc.edges.length }} 条连接
      </p>
    </section>
  </div>
</template>

<style scoped>
.validation {
  padding: 0.9rem 1rem 1.5rem;
}

.summary {
  border: 1px solid var(--line);
  background: #fff;
  border-radius: 9px;
  padding: 0.8rem;
  margin-bottom: 1rem;
}

.topology-summary {
  margin-bottom: 0.8rem;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: #f8fafc;
  padding: 0.6rem 0.7rem;
  font-size: 11px;
  color: var(--ink-2);
}
.topology-summary p {
  margin: 0.2rem 0 0;
}
.topology-summary .topology-note {
  color: var(--muted);
  font-size: 10px;
  line-height: 1.5;
}

.counts {
  display: flex;
  gap: 0.5rem;
}

.count {
  flex: 1;
  border-radius: 7px;
  padding: 0.45rem 0.55rem;
  display: flex;
  align-items: baseline;
  gap: 0.35rem;
}

.count.error {
  background: #fef2f2;
  color: #b91c1c;
}

.count.warning {
  background: #fffbeb;
  color: #b45309;
}

.count strong {
  font-size: 18px;
  line-height: 1;
}

.count span {
  font-size: 11px;
}

.summary-note,
.all-good {
  margin: 0.6rem 0 0;
  font-size: 11px;
  line-height: 1.55;
  color: var(--muted);
}

.all-good {
  color: #15803d;
  font-weight: 600;
}

.group {
  margin-bottom: 1rem;
}

.group-title {
  margin: 0 0 0.4rem;
  font-size: 10px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.group-title.error {
  color: #b91c1c;
}

.group-title.warning {
  color: #b45309;
}

.issue-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 0.35rem;
}

.issue {
  display: flex;
  gap: 0.45rem;
  border: 1px solid var(--line);
  border-radius: 7px;
  padding: 0.5rem 0.55rem;
  background: #fff;
}

.issue.clickable {
  cursor: pointer;
}

.issue.clickable:hover {
  border-color: #94a3b8;
  background: #f8fafc;
}

.issue.error {
  border-left: 3px solid #ef4444;
}

.issue.warning {
  border-left: 3px solid #f59e0b;
}

.mark {
  flex: none;
  width: 17px;
  height: 17px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  font-size: 12px;
  font-weight: 700;
  margin-top: 1px;
}

.issue.error .mark {
  background: #fee2e2;
  color: #b91c1c;
}

.issue.warning .mark {
  background: #fef3c7;
  color: #b45309;
}

.issue p {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--ink-2);
}

.locate {
  border: 0;
  background: none;
  padding: 0;
  margin-top: 0.15rem;
  color: var(--accent);
  font: inherit;
  font-size: 10px;
  font-weight: 600;
  cursor: pointer;
}

.locate:hover {
  text-decoration: underline;
}

.checks {
  border-top: 1px solid var(--line);
  padding-top: 0.9rem;
}

.checks h3 {
  margin: 0 0 0.4rem;
  font-size: 11px;
  color: var(--muted);
  text-transform: uppercase;
  letter-spacing: 0.07em;
}

.checks ul {
  margin: 0;
  padding-left: 1rem;
  color: var(--ink-2);
  font-size: 11px;
  line-height: 1.7;
}

.checks-meta {
  margin: 0.65rem 0 0;
  font-size: 10px;
  color: var(--muted);
}
</style>
