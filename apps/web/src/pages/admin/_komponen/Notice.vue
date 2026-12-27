<script setup lang="ts">
/** Pesan di bawah judul: sukses / info / perhatian / gagal. */
import { computed } from 'vue';
const props = withDefaults(defineProps<{ kind?: 'good' | 'info' | 'warn' | 'alert' }>(), { kind: 'good' });
const look = computed(
  () =>
    ({
      good: { bg: 'var(--status-good-bg)', line: 'var(--status-good-line)', fg: 'var(--status-good-text)', icon: 'ri-checkbox-circle-line', role: 'status' },
      info: { bg: 'var(--status-info-bg)', line: 'var(--line-grey)', fg: 'var(--status-info-text)', icon: 'ri-information-line', role: 'status' },
      warn: { bg: 'var(--status-warn-bg)', line: 'var(--status-warn-line)', fg: 'var(--status-warn-text)', icon: 'ri-error-warning-line', role: 'status' },
      alert: { bg: 'var(--status-alert-bg)', line: 'var(--status-alert-line)', fg: 'var(--status-alert-text)', icon: 'ri-error-warning-line', role: 'alert' },
    })[props.kind],
);
</script>

<template>
  <div class="section flex items-start gap-3" :role="look.role" :style="{ background: look.bg, borderColor: look.line }">
    <i :class="look.icon" aria-hidden="true" :style="{ fontSize: '20px', color: look.fg, lineHeight: '20px' }"></i>
    <div class="b2 flex flex-wrap items-center gap-x-3 gap-y-1" style="flex: 1; min-width: 0"><slot /></div>
  </div>
</template>
