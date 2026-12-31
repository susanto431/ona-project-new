<script setup lang="ts">
/**
 * Satu temuan untuk pembaca hasil (E7, E8), empat lapis: apa yang terlihat → kemungkinan arti (dugaan) → pertanyaan pendalaman
 * → status bukti dan keyakinan. Teks apa adanya dari salinan versi terbit (sama kata per kata dengan E5).
 * Kategori warna hanya T1 Alert, T2/T3 Perlu perhatian, T4 netral (dari server), selalu bertulisan; keyakinan = pill netral.
 */
import { computed, ref, watch } from 'vue';
import { IKON_KATEGORI, PILL_KATEGORI } from '@/pages/g2/analisis/_komponen/format';
import type { Temuan } from './tipe';

const props = defineProps<{ t: Temuan; terbuka?: boolean; lengkap?: boolean; tautanDiskusi?: string }>();
const buka = ref(!!props.terbuka || !!props.lengkap);
watch(
  () => props.terbuka,
  (v) => {
    if (v) buka.value = true;
  },
);
const id = computed(() => `temuan-${props.t.kode}`);
</script>

<template>
  <article :id="id" class="section flex flex-col gap-3" style="padding: 16px 20px" :aria-labelledby="`${id}-h`">
    <div class="flex items-start gap-4">
      <span class="idx b2s" aria-hidden="true">{{ props.t.kode }}</span>
      <div class="flex flex-col gap-2" style="flex: 1 1 auto; min-width: 0">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <h3 :id="`${id}-h`" class="h3" style="flex: 1 1 420px; min-width: 0"><span class="sr-only">Temuan {{ props.t.kode }}: </span>{{ props.t.judul }}</h3>
          <div class="flex flex-wrap gap-2">
            <span v-if="props.t.kategori" :class="['pill', PILL_KATEGORI[props.t.kategori]]" style="white-space: normal; max-width: 100%"><i :class="IKON_KATEGORI[props.t.kategori]" aria-hidden="true"></i>{{ props.t.labelKategori }}</span>
            <span v-if="props.t.dugaan" class="pill pill-neutral garis-putus"><i class="ri-question-line" aria-hidden="true"></i>Dugaan</span>
            <span v-if="props.t.keyakinan" class="pill pill-neutral">Keyakinan: {{ props.t.labelKeyakinan }}</span>
          </div>
        </div>
        <p class="b2 tnum m-0"><span class="b2s">Apa yang terlihat:</span> {{ props.t.apa }}</p>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="b3 muted tnum">{{ props.t.meta }}</span>
          <button
            v-if="!props.lengkap"
            class="btn btn-ghost btn-sm"
            style="min-height: 44px; margin-left: auto"
            type="button"
            :aria-expanded="buka"
            :aria-controls="`${id}-rinci`"
            @click="buka = !buka"
          >
            <i :class="buka ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'" aria-hidden="true"></i>{{ buka ? 'Sembunyikan rincian' : 'Lihat rincian' }}
          </button>
        </div>
      </div>
    </div>
    <div v-if="buka" :id="`${id}-rinci`" class="rinci">
      <div class="card flex flex-col gap-2" style="padding: 16px">
        <span class="b2s">Kemungkinan arti (dugaan)</span>
        <span class="b2">{{ props.t.arti }}</span>
      </div>
      <div class="card flex flex-col gap-2" style="padding: 16px">
        <span class="b2s">Pertanyaan pendalaman</span>
        <ol class="b2 m-0 flex flex-col gap-2" style="padding-left: 18px; list-style: decimal">
          <li v-for="(q, i) in props.t.pertanyaan" :key="i">{{ q }}</li>
        </ol>
        <a v-if="props.tautanDiskusi" class="link b2" :href="props.tautanDiskusi" style="min-height: 44px; display: inline-flex; align-items: center">Salin lewat Bahan diskusi tim</a>
      </div>
      <div class="card flex flex-col gap-2" style="padding: 16px">
        <span class="b2s">Status bukti dan keyakinan</span>
        <span v-if="props.t.keyakinan" class="b2s">Keyakinan: {{ props.t.labelKeyakinan }}</span>
        <span class="b2">{{ props.t.statusBukti }}</span>
        <span class="b3 muted">{{ props.t.dasarWarna }}</span>
      </div>
    </div>
  </article>
</template>

<style scoped>
.idx {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--action-soft);
  color: var(--action);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}
.garis-putus {
  border: 1px dashed var(--text-black-secondary);
}
.rinci {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
  padding-left: 48px;
}
@media (max-width: 960px) {
  .rinci {
    grid-template-columns: minmax(0, 1fr);
    padding-left: 0;
  }
}
</style>
