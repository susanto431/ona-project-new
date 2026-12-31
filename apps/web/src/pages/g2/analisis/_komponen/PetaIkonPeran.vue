<script setup lang="ts">
/** Ikon kecil bentuk peran (legenda, tabel, panel orang). Dekoratif: teks peran selalu ditulis di sampingnya. */
import { computed } from 'vue';
import { bentukPeran, gayaPeran } from './PetaBentuk';

const props = withDefaults(defineProps<{ peran: string | null | undefined; ukuran?: number }>(), { ukuran: 18 });
const d = computed(() => bentukPeran(props.peran, 9, 9, 1.15));
const g = computed(() => gayaPeran(props.peran));
</script>

<template>
  <svg :width="props.ukuran" :height="props.ukuran" viewBox="0 0 18 18" aria-hidden="true" focusable="false" style="flex: none">
    <path :d="d" :style="{ fill: g.fill, stroke: g.stroke === 'var(--bg-light)' ? 'none' : g.stroke, strokeWidth: g.strokeWidth }" />
  </svg>
</template>
