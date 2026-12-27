<script setup lang="ts">
/**
 * Tanda logo Capture Network: tiga simpul terhubung (papan merek MVP-B6v2-MerekCapture).
 * `varian="terang"` (bawaan) = kotak teal aksi untuk permukaan terang;
 * `varian="teal"` = kotak 16% terang di atas panel teal halaman masuk. Dekoratif saja.
 */
import { computed } from 'vue';

const props = withDefaults(defineProps<{ size?: number; varian?: 'terang' | 'teal' }>(), {
  size: 36,
  varian: 'terang',
});

// Ukuran sesuai papan merek: kotak 16→ikon 12, 28→18, 32/36→22, 96→60; sudut 4/8/8/9/24.
const ikon = computed(() => (props.size <= 16 ? 12 : props.size <= 28 ? 18 : props.size <= 36 ? 22 : Math.round(props.size * 0.625)));
const radius = computed(() => (props.size <= 16 ? 4 : props.size <= 32 ? 8 : Math.round(props.size / 4)));
</script>

<template>
  <div
    aria-hidden="true"
    class="logo-capture"
    :class="varian === 'teal' ? 'logo-capture-teal' : 'logo-capture-terang'"
    :style="{ width: `${size}px`, height: `${size}px`, borderRadius: `${radius}px` }"
  >
    <svg :width="ikon" :height="ikon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M6 16.5 L12 6 L18 15.5 Z" fill="none" stroke="#F9FAFB" stroke-opacity="0.7" stroke-width="1.5" stroke-linejoin="round" />
      <circle cx="6" cy="16.5" r="3.2" fill="#F9FAFB" />
      <circle cx="12" cy="6" r="2.6" fill="#CCF5F1" />
      <circle cx="18" cy="15.5" r="3.6" fill="#F5D57E" />
    </svg>
  </div>
</template>

<style>
.logo-capture { display: flex; align-items: center; justify-content: center; flex: none; }
.logo-capture svg { display: block; }
.logo-capture-terang { background: var(--action); }
.logo-capture-teal { background: color-mix(in srgb, var(--text-light) 16%, transparent); }
</style>
