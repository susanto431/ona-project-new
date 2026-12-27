<script setup lang="ts">
/** Kartu judul layar: penanda langkah, judul, kalimat status, satu tombol utama (slot actions). */
defineProps<{ eyebrow?: string; title: string; status?: string; id?: string }>();
</script>

<template>
  <section class="card flex flex-wrap items-center justify-between gap-4" style="padding: 24px" :aria-labelledby="id ?? 'judul'">
    <div class="flex flex-col gap-2" style="flex: 1 1 480px; min-width: 0">
      <span v-if="eyebrow" class="b3s muted">{{ eyebrow }}</span>
      <div class="flex flex-wrap items-center gap-3">
        <h1 :id="id ?? 'judul'" class="h1">{{ title }}</h1>
        <slot name="pill" />
      </div>
      <p v-if="status" class="b2 tnum m-0" style="max-width: 760px">{{ status }}</p>
      <slot name="extra" />
    </div>
    <div v-if="$slots.actions" class="flex flex-wrap items-center gap-3"><slot name="actions" /></div>
  </section>
</template>
