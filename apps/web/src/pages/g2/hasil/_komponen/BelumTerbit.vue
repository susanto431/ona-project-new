<script setup lang="ts">
/**
 * State "Belum terbit" (US-50) di E7, E8: tahap survei + tingkat respons akhir + kalimat baku, tanpa angka analisis.
 * Warna hanya pada tingkat respons (Baik ≥ 80%, Perlu perhatian 60–79%, Alert < 60%), selalu dengan label.
 */
import CaraMembaca from '@/components/ui/CaraMembaca.vue';
import { IKON_KATEGORI, KPI_KATEGORI, PILL_KATEGORI } from '@/pages/g2/analisis/_komponen/format';
import { persenTampil } from './format';
import type { ResponsBelum, Tahap } from './tipe';

const props = defineProps<{
  judul: string;
  kalimat: string;
  tahap: Tahap[];
  respons: ResponsBelum;
  labelRespons: string;
  keteranganRespons: string;
  cara: [string, string][];
  bulat?: boolean;
}>();

const IKON: Record<Tahap['status'], string> = { selesai: 'ri-check-line', berjalan: 'ri-loader-4-line', terkunci: 'ri-lock-line' };
</script>

<template>
  <div class="flex flex-col gap-6">
    <section class="card flex flex-col gap-2" style="padding: 24px" aria-labelledby="belum-judul">
      <h2 id="belum-judul" class="h2">{{ props.judul }}</h2>
      <p class="b2 m-0">{{ props.kalimat }} Anda akan menerima email saat hasil terbit.</p>
    </section>
    <div class="flex flex-wrap items-start gap-6">
      <section class="card flex flex-col gap-4" style="flex: 3 1 480px; min-width: 0; padding: 24px" aria-labelledby="tahap-judul">
        <h2 id="tahap-judul" class="h3">Tahap survei</h2>
        <ol class="flex flex-col gap-3 m-0 p-0" style="list-style: none">
          <li v-for="s in props.tahap" :key="s.kunci" class="flex items-start gap-3">
            <span :class="['titik', `titik-${s.status}`]" aria-hidden="true"><i :class="IKON[s.status]"></i></span>
            <span class="flex flex-col">
              <span :class="s.status === 'terkunci' ? 'b2' : 'b2s'">{{ s.judul }}<span class="sr-only">, {{ s.status === 'selesai' ? 'selesai' : s.status === 'berjalan' ? 'sedang berjalan' : 'belum' }}</span></span>
              <span class="b3 muted">{{ s.keterangan }}</span>
            </span>
          </li>
        </ol>
      </section>
      <div :class="['kpi flex flex-col gap-2', props.respons.kategori ? KPI_KATEGORI[props.respons.kategori] : '']" style="flex: 2 1 320px; min-width: 0">
        <span class="b2s">{{ props.labelRespons }}</span>
        <div class="flex flex-wrap items-center gap-2">
          <span class="h1 tnum">{{ persenTampil(props.respons.persen, props.bulat) }}</span>
          <span v-if="props.respons.kategori" :class="['pill', PILL_KATEGORI[props.respons.kategori]]">
            <i :class="IKON_KATEGORI[props.respons.kategori]" aria-hidden="true"></i>{{ props.respons.labelKategori }}
          </span>
        </div>
        <p class="b2 tnum m-0">{{ props.keteranganRespons }}</p>
        <CaraMembaca :judul="props.labelRespons" :isi="props.cara" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.titik {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  border: 1px solid var(--line-grey);
  background: var(--bg-light);
  font-size: 16px;
}
.titik-selesai {
  background: var(--action);
  border-color: var(--action);
  color: var(--text-light);
}
.titik-berjalan {
  border-color: var(--action);
  color: var(--action);
}
</style>
