<script setup lang="ts">
/** Kerangka layar responden ponsel (B1–B4): kepala Capture Network + nama perusahaan, isi bergulir, kaki menempel. */
import './responden.css';
import LogoCapture from '@/components/LogoCapture.vue';
defineProps<{ company?: string; center?: boolean }>();
</script>

<template>
  <div class="r-app">
    <div class="r-frame">
      <header class="r-head">
        <div class="r-merek">
          <LogoCapture :size="28" />
          <div class="r-merek-teks">
            <span class="b2s">Capture Network</span>
            <span v-if="company" class="b3 muted r-merek-pt" :title="company">{{ company }}</span>
          </div>
        </div>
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
