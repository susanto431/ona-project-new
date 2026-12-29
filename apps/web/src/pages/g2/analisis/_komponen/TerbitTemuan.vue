<script setup lang="ts">
/**
 * E6 · satu temuan dalam pratinjau pembaca, ditampilkan apa adanya dari salinan server (teks yang disetujui di E5).
 * `lengkap`: isi langsung terbuka (kepala divisi); selain itu isi dilipat agar daftar tetap ringkas (manajemen, HR manager).
 */
import { IKON_KATEGORI, PILL_KATEGORI } from './format';
import type { TemuanSalinan } from './TerbitTipe';

const props = defineProps<{ t: TemuanSalinan; lengkap?: boolean }>();
</script>

<template>
  <li class="section flex flex-col gap-3" style="background: var(--bg-primary)">
    <div class="flex flex-col gap-2">
      <div class="flex flex-wrap items-start gap-2">
        <span class="b2s tnum" style="flex: none">{{ props.t.kode }}</span>
        <span class="b2s" style="flex: 1 1 240px; min-width: 0">{{ props.t.judul }}</span>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <span v-if="props.t.kategori" :class="['pill', PILL_KATEGORI[props.t.kategori]]">
          <i :class="IKON_KATEGORI[props.t.kategori]" aria-hidden="true"></i>{{ props.t.labelKategori ?? props.t.kategori }}
        </span>
        <span v-else class="pill pill-neutral">Tanpa kode warna</span>
        <span class="b3">Keyakinan: <span class="b3s">{{ props.t.labelKeyakinan }}</span></span>
        <span v-if="props.t.dugaan" class="pill pill-neutral"><i class="ri-question-line" aria-hidden="true"></i>dugaan</span>
        <span v-if="props.t.area" class="b3 muted">{{ props.t.area }}</span>
      </div>
    </div>
    <component :is="props.lengkap ? 'div' : 'details'">
      <summary v-if="!props.lengkap" class="link b2" style="cursor: pointer; min-height: 44px; display: flex; align-items: center">Lihat isi temuan {{ props.t.kode }}</summary>
      <div class="flex flex-col gap-3" :class="{ 'mt-2': !props.lengkap }">
        <div class="flex flex-col gap-1"><span class="b3s muted">Apa yang terlihat</span><span class="b2">{{ props.t.apa }}</span></div>
        <div class="flex flex-col gap-1"><span class="b3s muted">Kemungkinan arti (dugaan)</span><span class="b2">{{ props.t.arti }}</span></div>
        <div v-if="props.t.pertanyaan.length" class="flex flex-col gap-1">
          <span class="b3s muted">Pertanyaan pendalaman</span>
          <ol class="b2 m-0 pl-6" style="list-style: decimal">
            <li v-for="(p, i) in props.t.pertanyaan" :key="i">{{ p }}</li>
          </ol>
        </div>
        <div class="flex flex-col gap-1"><span class="b3s muted">Status bukti dan keyakinan</span><span class="b2">Keyakinan {{ props.t.labelKeyakinan }}. {{ props.t.statusBukti }}</span></div>
      </div>
    </component>
  </li>
</template>
