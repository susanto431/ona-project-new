<script setup lang="ts">
/** Kerangka layar responden ponsel (B1–B4): kepala ONA + nama perusahaan, isi bergulir, kaki menempel. */
import './responden.css';
defineProps<{ company?: string; center?: boolean }>();
</script>

<template>
  <div class="r-app">
    <div class="r-frame">
      <header class="r-head">
        <div class="flex items-center gap-2">
          <div class="r-logo" aria-hidden="true"><i class="ri-git-merge-line"></i></div>
          <span class="b2s">ONA</span>
        </div>
        <span v-if="company" class="b3 muted">{{ company }}</span>
      </header>
      <main id="konten" class="r-isi" :class="{ 'r-isi-tengah': center }">
        <slot />
      </main>
      <footer v-if="$slots.kaki" class="r-kaki">
        <slot name="kaki" />
      </footer>
    </div>
  </div>
</template>
