<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import type { DialogOptions } from '../types/ui'

const props = defineProps<{
  dialog: DialogOptions
}>()

const emit = defineEmits<{
  confirm: []
  cancel: []
}>()

const confirmRef = ref<HTMLButtonElement | null>(null)

function cancel(): void {
  emit('cancel')
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    cancel()
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeyDown)
  void nextTick(() => confirmRef.value?.focus())
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown)
})
</script>

<template>
  <Teleport to="body">
    <div class="dialog-backdrop" @pointerdown.self="cancel">
      <div
        class="dialog"
        role="dialog"
        aria-modal="true"
        :aria-label="props.dialog.title"
      >
        <h2>{{ props.dialog.title }}</h2>
        <p v-if="props.dialog.message" class="dialog-message">
          {{ props.dialog.message }}
        </p>
        <ul v-if="props.dialog.details?.length" class="dialog-details">
          <li v-for="(detail, index) in props.dialog.details" :key="index">
            {{ detail }}
          </li>
        </ul>
        <div class="dialog-actions">
          <button
            v-if="props.dialog.cancelText !== null"
            type="button"
            class="button"
            @click="cancel"
          >
            {{ props.dialog.cancelText ?? '取消' }}
          </button>
          <button
            ref="confirmRef"
            type="button"
            class="button primary"
            :class="{ danger: props.dialog.tone === 'danger' }"
            @click="emit('confirm')"
          >
            {{ props.dialog.confirmText ?? '确定' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.dialog-backdrop {
  position: fixed;
  inset: 0;
  z-index: 80;
  background: rgba(15, 23, 42, 0.42);
  display: grid;
  place-items: center;
  padding: 1.2rem;
  backdrop-filter: blur(2px);
}

.dialog {
  width: min(520px, 100%);
  max-height: min(70vh, 640px);
  overflow: auto;
  background: #fff;
  border-radius: 12px;
  box-shadow: 0 24px 64px rgba(15, 23, 42, 0.3);
  padding: 1.2rem 1.3rem 1.1rem;
}

.dialog h2 {
  margin: 0;
  font-size: 17px;
  color: var(--ink);
}

.dialog-message {
  margin: 0.6rem 0 0;
  color: var(--ink-2);
  font-size: 13px;
  line-height: 1.65;
}

.dialog-details {
  margin: 0.8rem 0 0;
  padding: 0.6rem 0.7rem 0.6rem 1.7rem;
  border: 1px solid #fecaca;
  background: #fef2f2;
  border-radius: 7px;
  color: #991b1b;
  font-size: 11.5px;
  line-height: 1.6;
  max-height: 240px;
  overflow: auto;
}

.dialog-details li + li {
  margin-top: 0.25rem;
}

.dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
  margin-top: 1.1rem;
}

.button {
  border: 1px solid var(--line);
  background: #fff;
  color: var(--ink-2);
  border-radius: 7px;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  padding: 0.5rem 0.9rem;
  cursor: pointer;
}

.button:hover {
  border-color: #94a3b8;
  background: #f8fafc;
}

.button.primary {
  background: var(--accent);
  border-color: var(--accent);
  color: #fff;
}

.button.primary:hover {
  background: var(--accent-dark);
  border-color: var(--accent-dark);
}

.button.primary.danger {
  background: var(--danger);
  border-color: var(--danger);
}

.button.primary.danger:hover {
  background: #991b1b;
  border-color: #991b1b;
}
</style>
