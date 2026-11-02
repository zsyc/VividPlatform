<script setup lang="ts">
import type { ToastTone, ToastMessage } from '../types/ui'

const props = defineProps<{
  toasts: ToastMessage[]
}>()

const emit = defineEmits<{
  dismiss: [id: number]
}>()

const ICONS: Record<ToastTone, string> = {
  info: 'i',
  success: '✓',
  warning: '!',
  error: '×',
}
</script>

<template>
  <div class="toast-stack" aria-live="polite" aria-atomic="false">
    <TransitionGroup name="toast">
      <div
        v-for="toast in props.toasts"
        :key="toast.id"
        class="toast"
        :class="toast.tone"
        role="status"
      >
        <span class="toast-icon" aria-hidden="true">{{ ICONS[toast.tone] }}</span>
        <span class="toast-text">{{ toast.text }}</span>
        <button
          class="toast-close"
          type="button"
          aria-label="关闭提示"
          @click="emit('dismiss', toast.id)"
        >
          ×
        </button>
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.toast-stack {
  position: absolute;
  left: 50%;
  top: 64px;
  transform: translateX(-50%);
  z-index: 60;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.4rem;
  pointer-events: none;
  width: min(92%, 500px);
}

.toast {
  pointer-events: none;
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
  max-width: 100%;
  padding: 0.55rem 0.65rem;
  border-radius: 8px;
  background: #1f2937;
  color: #f8fafc;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.24);
  font-size: 12px;
  line-height: 1.45;
}

.toast.success {
  background: #14532d;
}
.toast.warning {
  background: #78350f;
}
.toast.error {
  background: #7f1d1d;
}

.toast-icon {
  flex: none;
  width: 17px;
  height: 17px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  font-size: 11px;
  font-weight: 700;
  background: rgba(255, 255, 255, 0.16);
  margin-top: 1px;
}

.toast-text {
  flex: 1;
  overflow-wrap: anywhere;
}

.toast-close {
  pointer-events: auto;
  flex: none;
  border: 0;
  background: transparent;
  color: inherit;
  opacity: 0.65;
  font-size: 16px;
  line-height: 1;
  padding: 0 2px;
  cursor: pointer;
}

.toast-close:hover {
  opacity: 1;
}

.toast-enter-active,
.toast-leave-active {
  transition: opacity 160ms ease, transform 160ms ease;
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}
</style>
