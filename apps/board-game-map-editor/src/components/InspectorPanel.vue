<script setup lang="ts">
import { computed } from 'vue'
import type {
  BoardMap,
  MapEdge,
  MapNode,
  RouteType,
  Selection,
} from '../types/map'
import { ROUTE_TYPES } from '../types/map'
import { nodeLabel } from '../core/document'

const props = defineProps<{
  doc: BoardMap
  selection: Selection
}>()

const emit = defineEmits<{
  'field-focus': []
  'field-blur': []
  'update-node-field': [id: string, field: 'label' | 'name' | 'region', value: string]
  'delete-node': [id: string]
  'delete-edge': [id: string]
  'select-node': [id: string]
  'set-route-type': [edgeId: string, type: RouteType]
  'reset-route': [edgeId: string]
}>()

const selectedNode = computed<MapNode | undefined>(() => {
  if (props.selection.kind !== 'node') return undefined
  const id = props.selection.id
  return props.doc.nodes.find((node) => node.id === id)
})

const selectedEdge = computed<MapEdge | undefined>(() => {
  if (props.selection.kind !== 'edge') return undefined
  const id = props.selection.id
  return props.doc.edges.find((edge) => edge.id === id)
})

const edgeFrom = computed(() =>
  selectedEdge.value
    ? props.doc.nodes.find((node) => node.id === selectedEdge.value?.from)
    : undefined,
)

const edgeTo = computed(() =>
  selectedEdge.value
    ? props.doc.nodes.find((node) => node.id === selectedEdge.value?.to)
    : undefined,
)

const nodeConnectionCount = computed(() => {
  if (!selectedNode.value) return 0
  return props.doc.edges.filter(
    (edge) =>
      edge.from === selectedNode.value?.id || edge.to === selectedNode.value?.id,
  ).length
})

const ROUTE_LABELS: Record<RouteType, string> = {
  straight: '直线',
  polyline: '折线',
  bezier: '贝塞尔曲线',
}

const ROUTE_HINTS: Record<RouteType, string> = {
  straight: '端点直接相连，不保存控制点。',
  polyline: '拖动橙色方形控制点，路线按顺序折向它们。',
  bezier: '拖动两个橙色圆形控制点调整曲率，虚线是控制臂。',
}

function inputValue(event: Event): string {
  return (event.target as HTMLInputElement).value
}

function updateNode(
  field: 'label' | 'name' | 'region',
  event: Event,
): void {
  if (!selectedNode.value) return
  emit('update-node-field', selectedNode.value.id, field, inputValue(event))
}

function setRoute(type: RouteType): void {
  if (!selectedEdge.value) return
  if (selectedEdge.value.route.type === type) return
  emit('set-route-type', selectedEdge.value.id, type)
}

function coord(value: number): string {
  return Number(value.toFixed(2)).toString()
}
</script>

<template>
  <div class="inspector">
    <template v-if="selectedNode">
      <header class="section-head">
        <div>
          <p class="eyebrow">节点</p>
          <h2>{{ nodeLabel(selectedNode) }}</h2>
        </div>
        <span class="pill">{{ nodeConnectionCount }} 条连接</span>
      </header>

      <div class="field">
        <label for="node-label">显示编号 / 名称</label>
        <input
          id="node-label"
          :value="selectedNode.label"
          placeholder="例如 12"
          autocomplete="off"
          @input="updateNode('label', $event)"
          @focus="emit('field-focus')"
          @blur="emit('field-blur')"
        />
        <p class="hint">画在节点圆圈里的内容。允许重复，校验会提示。</p>
      </div>

      <div class="field">
        <label for="node-name">备注名称 <span>可选</span></label>
        <input
          id="node-name"
          :value="selectedNode.name ?? ''"
          placeholder="例如 起点 / 港口"
          autocomplete="off"
          @input="updateNode('name', $event)"
          @focus="emit('field-focus')"
          @blur="emit('field-blur')"
        />
      </div>

      <div class="field">
        <label for="node-region">区域 <span>可选</span></label>
        <input
          id="node-region"
          :value="selectedNode.region ?? ''"
          placeholder="例如 北境"
          autocomplete="off"
          @input="updateNode('region', $event)"
          @focus="emit('field-focus')"
          @blur="emit('field-blur')"
        />
      </div>

      <dl class="meta">
        <div>
          <dt>稳定 ID</dt>
          <dd><code :title="selectedNode.id">{{ selectedNode.id }}</code></dd>
        </div>
        <div>
          <dt>地图坐标</dt>
          <dd>{{ coord(selectedNode.x) }}, {{ coord(selectedNode.y) }}</dd>
        </div>
      </dl>

      <button
        class="button danger block"
        type="button"
        @click="emit('delete-node', selectedNode.id)"
      >
        删除节点<template v-if="nodeConnectionCount">
          （连同 {{ nodeConnectionCount }} 条连接）</template
        >
      </button>
      <p class="hint center">删除后可用撤销恢复。</p>
    </template>

    <template v-else-if="selectedEdge">
      <header class="section-head">
        <div>
          <p class="eyebrow">连接 · 无向</p>
          <h2>{{ nodeLabel(edgeFrom) }} — {{ nodeLabel(edgeTo) }}</h2>
        </div>
      </header>

      <div class="endpoints">
        <button
          v-if="edgeFrom"
          type="button"
          class="endpoint"
          title="选中起点节点"
          @click="emit('select-node', edgeFrom.id)"
        >
          <span>{{ nodeLabel(edgeFrom) }}</span>
          <code>{{ edgeFrom.id }}</code>
        </button>
        <span class="endpoint-arrow">↔</span>
        <button
          v-if="edgeTo"
          type="button"
          class="endpoint"
          title="选中终点节点"
          @click="emit('select-node', edgeTo.id)"
        >
          <span>{{ nodeLabel(edgeTo) }}</span>
          <code>{{ edgeTo.id }}</code>
        </button>
      </div>

      <div class="field">
        <label>路线类型</label>
        <div class="segmented" role="group" aria-label="路线类型">
          <button
            v-for="type in ROUTE_TYPES"
            :key="type"
            type="button"
            :class="{ active: selectedEdge.route.type === type }"
            :aria-pressed="selectedEdge.route.type === type"
            @click="setRoute(type)"
          >
            {{ ROUTE_LABELS[type] }}
          </button>
        </div>
        <p class="hint">{{ ROUTE_HINTS[selectedEdge.route.type] }}</p>
      </div>

      <button
        v-if="selectedEdge.route.type !== 'straight'"
        type="button"
        class="button subtle block"
        @click="emit('reset-route', selectedEdge.id)"
      >
        重置路线形状（{{ selectedEdge.route.points.length }} 个控制点）
      </button>

      <dl class="meta">
        <div>
          <dt>连接 ID</dt>
          <dd><code :title="selectedEdge.id">{{ selectedEdge.id }}</code></dd>
        </div>
        <div>
          <dt>逻辑关系</dt>
          <dd>与路线形状无关，端点固定跟随节点</dd>
        </div>
      </dl>

      <button
        class="button danger block"
        type="button"
        @click="emit('delete-edge', selectedEdge.id)"
      >
        删除连接
      </button>
      <p class="hint center">删除后可用撤销恢复。</p>
    </template>

    <div v-else class="empty-inspector">
      <div class="empty-icon" aria-hidden="true">↖</div>
      <h2>未选择对象</h2>
      <p>在画布上单击节点或连接，即可在这里编辑属性。</p>
      <ul class="tips">
        <li><kbd>N</kbd> 新建节点，再单击画布放置</li>
        <li><kbd>C</kbd> 进入连接模式，依次点两个节点</li>
        <li><kbd>V</kbd> 返回选择模式</li>
        <li><kbd>Delete</kbd> 删除选中对象</li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.inspector {
  padding: 1rem 1rem 1.5rem;
}

.section-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 1rem;
}

.eyebrow {
  margin: 0 0 0.15rem;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
}

.section-head h2 {
  margin: 0;
  font-size: 16px;
  line-height: 1.35;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.pill {
  flex: none;
  font-size: 11px;
  color: var(--muted);
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: 999px;
  padding: 0.2rem 0.55rem;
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

.field > label span {
  font-weight: 400;
  color: var(--muted);
}

.field input {
  width: 100%;
  border: 1px solid var(--line);
  border-radius: 7px;
  background: #fff;
  color: var(--ink);
  font: inherit;
  font-size: 13px;
  padding: 0.5rem 0.6rem;
  outline: none;
  transition: border-color 120ms ease, box-shadow 120ms ease;
}

.field input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px rgba(79, 70, 229, 0.12);
}

.hint {
  margin: 0.35rem 0 0;
  font-size: 11px;
  line-height: 1.5;
  color: var(--muted);
}

.hint.center {
  text-align: center;
  margin-top: 0.45rem;
}

.segmented {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 3px;
  padding: 3px;
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: 8px;
}

.segmented button {
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--ink-2);
  font: inherit;
  font-size: 12px;
  padding: 0.4rem 0.2rem;
  cursor: pointer;
}

.segmented button:hover {
  background: rgba(255, 255, 255, 0.7);
}

.segmented button.active {
  background: #fff;
  color: var(--accent);
  font-weight: 650;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.1);
}

.endpoints {
  display: flex;
  align-items: stretch;
  gap: 0.35rem;
  margin-bottom: 1rem;
}

.endpoint {
  flex: 1;
  min-width: 0;
  text-align: left;
  border: 1px solid var(--line);
  background: #fff;
  border-radius: 7px;
  padding: 0.45rem 0.55rem;
  cursor: pointer;
  color: var(--ink);
  font: inherit;
}

.endpoint:hover {
  border-color: var(--accent);
}

.endpoint span {
  display: block;
  font-size: 13px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.endpoint code {
  display: block;
  margin-top: 0.2rem;
  font-size: 9px;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.endpoint-arrow {
  align-self: center;
  color: var(--muted);
  font-size: 14px;
}

.meta {
  margin: 1rem 0;
  padding: 0.75rem 0;
  border-top: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
  display: grid;
  gap: 0.55rem;
}

.meta div {
  display: grid;
  grid-template-columns: 70px 1fr;
  gap: 0.5rem;
  font-size: 11px;
}

.meta dt {
  color: var(--muted);
}

.meta dd {
  margin: 0;
  color: var(--ink-2);
  overflow-wrap: anywhere;
}

.meta code {
  font-size: 10px;
  color: var(--muted);
  background: var(--surface-2);
  padding: 0.1rem 0.3rem;
  border-radius: 3px;
}

.button {
  border: 1px solid var(--line);
  background: #fff;
  color: var(--ink-2);
  border-radius: 7px;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  padding: 0.5rem 0.7rem;
  cursor: pointer;
  transition: background 120ms ease, border-color 120ms ease;
}

.button:hover {
  border-color: #94a3b8;
  background: #f8fafc;
}

.button.block {
  width: 100%;
}

.button.danger {
  color: var(--danger);
  border-color: #fecaca;
}

.button.danger:hover {
  background: #fef2f2;
  border-color: #fca5a5;
}

.button.subtle {
  font-weight: 500;
  color: var(--muted);
}

.empty-inspector {
  padding: 1.5rem 0.5rem 0.5rem;
  text-align: center;
}

.empty-icon {
  width: 46px;
  height: 46px;
  margin: 0 auto 0.7rem;
  border-radius: 12px;
  background: var(--surface-2);
  color: var(--muted);
  display: grid;
  place-items: center;
  font-size: 20px;
}

.empty-inspector h2 {
  margin: 0 0 0.35rem;
  font-size: 15px;
}

.empty-inspector p {
  margin: 0;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.6;
}

.tips {
  list-style: none;
  padding: 0;
  margin: 1.2rem 0 0;
  text-align: left;
  display: grid;
  gap: 0.45rem;
}

.tips li {
  font-size: 12px;
  color: var(--ink-2);
}

.tips kbd {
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
  margin-right: 0.25rem;
  color: var(--muted);
}
</style>
