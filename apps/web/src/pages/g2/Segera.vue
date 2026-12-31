<script setup lang="ts">
/**
 * Pengganti sementara untuk layar Gelombang 2 yang belum dibangun. Judul diambil dari meta rute.
 * Pembangun layar berikutnya mengganti `component` rute ini di router.ts dengan halamannya sendiri.
 */
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import AppShell from '@/components/shell/AppShell.vue';

const route = useRoute();
const judul = computed(() => route.meta.title ?? 'Layar');
</script>

<template>
  <AppShell :breadcrumb="[{ label: judul }]">
    <section class="card flex flex-col gap-2" style="padding: 24px" aria-labelledby="segera-judul">
      <h1 id="segera-judul" class="h1">{{ judul }}</h1>
      <p class="b2 muted m-0">Layar ini sedang dibangun.</p>
    </section>
  </AppShell>
</template>
