<script setup lang="ts">
/**
 * US-58: tombol (i) "Cara membaca" di samping judul grafik/tabel, membuka panel penjelasan berbahasa awam dengan tombol Tutup.
 * isi: pasangan [judul kecil, kalimat].
 */
import { ref, useId } from 'vue';

const props = defineProps<{ judul: string; isi: [string, string][] }>();
const open = ref(false);
const id = `cara-${useId()}`;
</script>

<template>
  <div class="flex flex-col gap-3">
    <button class="btn btn-ghost btn-sm self-start" style="padding-left: 0; min-height: 44px" type="button" :aria-expanded="open" :aria-controls="id" @click="open = !open">
      <i class="ri-information-line" aria-hidden="true"></i>Cara membaca
    </button>
    <div v-if="open" :id="id" class="section flex flex-col gap-3" role="region" :aria-label="`Cara membaca: ${props.judul}`" style="background: var(--bg-light)">
      <div class="flex items-center justify-between gap-3">
        <span class="b2s flex items-center gap-2"><i class="ri-information-line" aria-hidden="true" style="font-size: 20px; color: var(--action)"></i>Cara membaca: {{ props.judul }}</span>
        <button class="btn btn-ghost btn-icon btn-sm" type="button" aria-label="Tutup penjelasan" style="min-height: 44px; width: 44px" @click="open = false">
          <i class="ri-close-line" aria-hidden="true"></i>
        </button>
      </div>
      <div class="grid gap-3" style="grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr))">
        <div v-for="it in props.isi" :key="it[0]" class="flex flex-col gap-1"><span class="b2s">{{ it[0] }}</span><span class="b2">{{ it[1] }}</span></div>
      </div>
    </div>
  </div>
</template>
