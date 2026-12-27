<script setup lang="ts">
/** State bersama: memuat / gagal memuat (dengan tombol coba lagi) / kosong. */
defineProps<{ loading?: boolean; error?: string | null; empty?: boolean; emptyText?: string }>();
const emit = defineEmits<{ retry: [] }>();
</script>

<template>
  <div v-if="loading" class="flex flex-col gap-3" aria-busy="true" aria-live="polite">
    <span class="sr-only">Memuat…</span>
    <div class="skeleton" style="height: 32px; width: 40%"></div>
    <div class="skeleton" style="height: 96px"></div>
    <div class="skeleton" style="height: 240px"></div>
  </div>
  <div v-else-if="error" class="card flex flex-col items-start gap-3" role="alert">
    <div class="h3 flex items-center gap-2"><i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--text-error)"></i>Data belum bisa dimuat</div>
    <p class="b2 muted m-0">{{ error }}</p>
    <button type="button" class="btn btn-secondary" @click="emit('retry')"><i class="ri-refresh-line" aria-hidden="true"></i>Coba lagi</button>
  </div>
  <div v-else-if="empty" class="card b2 muted">{{ emptyText ?? 'Belum ada data.' }}</div>
  <slot v-else />
</template>
