<script setup lang="ts">
/** Layar informasi sederhana (ikon bulat + judul + teks), dipakai B1/B1b/B2/B3/B4. */
defineProps<{ icon: string; tone?: 'good' | 'warn' | 'netral'; title: string; text?: string }>();
</script>

<template>
  <div :class="['r-round', `r-round-${tone ?? 'netral'}`]"><i :class="icon" aria-hidden="true"></i></div>
  <div class="flex flex-col gap-2">
    <h1 class="h1">{{ title }}</h1>
    <p v-if="text" class="r-b1">{{ text }}</p>
  </div>
  <slot />
</template>
