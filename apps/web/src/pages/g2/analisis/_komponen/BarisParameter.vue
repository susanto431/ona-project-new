<script setup lang="ts">
/**
 * E11 · satu baris parameter: nama + penjelasan, nilai rekomendasi, nilai dipakai (pilihan / centang jaringan / dikunci), status.
 * Bila nilai diubah: pratinjau dampak dari API (mesin analisis) + alasan wajib bila menyimpang dari rekomendasi.
 */
import { computed } from 'vue';
import type { ButirParameter, Pratinjau } from './tipe';

const props = defineProps<{
  b: ButirParameter;
  nilai: string;
  alasan: string;
  pratinjau: Pratinjau | null;
  ro: boolean;
  dicoba: boolean;
  salahNilai?: string;
  salahAlasan?: string;
  jaringan: { kunci: string; label: string }[];
  /** Tampilkan hanya pratinjau (dipakai bagian B; kontrolnya ada di tabel 11 uji). */
  hanyaPratinjau?: boolean;
}>();
const emit = defineEmits<{ nilai: [string]; alasan: [string]; kembalikan: [] }>();

const id = computed(() => `e11-${props.b.kunci}`);
const berubah = computed(() => props.nilai !== props.b.nilai);
const perluAlasan = computed(() => berubah.value && props.nilai !== props.b.rekomendasi);
const alasanSalah = computed(() => props.salahAlasan || (props.dicoba && perluAlasan.value && props.alasan.trim().length < 10 ? 'Tulis alasan, minimal 10 karakter. Alasan ini dicantumkan di lampiran laporan.' : ''));
const pilihJaringan = computed(() => props.nilai.split(',').filter(Boolean));
function ubahJaringan(k: string) {
  const l = pilihJaringan.value;
  const baru = l.includes(k) ? l.filter((x) => x !== k) : props.jaringan.map((j) => j.kunci).filter((x) => x === k || l.includes(x));
  emit('nilai', baru.join(','));
}
const pil = computed(() => {
  const out: { cls: string; icon: string; t: string }[] = [];
  if (berubah.value) out.push({ cls: 'pill-brand', icon: 'ri-edit-line', t: 'Belum disimpan' });
  else if (props.b.menyimpang) out.push({ cls: 'pill-brand', icon: 'ri-flag-line', t: 'Menyimpang dari rekomendasi' });
  else out.push({ cls: 'pill-info', icon: 'ri-check-line', t: 'Sesuai rekomendasi' });
  if (props.b.usulan) out.push({ cls: 'pill-brand', icon: 'ri-time-line', t: 'Usulan, belum dikonfirmasi' });
  return out;
});
const judulPratinjau = computed(() => {
  const dariKe = props.pratinjau?.dariKe ?? '';
  return props.hanyaPratinjau ? `Pratinjau dampak · ${props.b.nama}: ${dariKe}` : `Pratinjau dampak · ${dariKe}`;
});
</script>

<template>
  <div :class="hanyaPratinjau ? '' : 'prow'">
    <template v-if="!hanyaPratinjau">
      <div class="flex flex-col gap-1">
        <span class="b2s">{{ b.nama }}</span>
        <span class="b3 muted">{{ b.apa }}</span>
      </div>
      <div class="b2 tnum"><span class="b3 muted sr-only">Nilai rekomendasi: </span>{{ b.rekomendasiLabel }}</div>
      <div class="flex flex-col gap-2">
        <template v-if="b.jenis === 'pilih'">
          <label class="sr-only" :for="id">{{ b.nama }}, nilai dipakai</label>
          <select :id="id" class="field" :class="{ 'field-error': salahNilai }" :value="nilai" :disabled="ro" @change="emit('nilai', ($event.target as HTMLSelectElement).value)">
            <option v-if="b.diLuarPilihan && nilai === b.nilai" :value="b.nilai">{{ b.nilaiLabel }}</option>
            <option v-for="o in b.opsi" :key="o.v" :value="o.v">{{ o.l }}</option>
          </select>
        </template>
        <fieldset v-else class="flex flex-col gap-1" style="border: 0; padding: 0; margin: 0">
          <legend class="sr-only">Jaringan yang disatukan</legend>
          <label v-for="j in jaringan" :key="j.kunci" class="b2 flex items-center gap-2" style="min-height: 44px">
            <input class="check" type="checkbox" :checked="pilihJaringan.includes(j.kunci)" :disabled="ro" @change="ubahJaringan(j.kunci)" />{{ j.label }}
          </label>
        </fieldset>
        <div v-if="salahNilai" class="error-text" role="alert">{{ salahNilai }}</div>
      </div>
      <div class="flex flex-col items-start gap-1">
        <span v-for="p in pil" :key="p.t" class="pill" :class="p.cls"><i :class="p.icon" aria-hidden="true"></i>{{ p.t }}</span>
        <span v-if="!berubah && b.menyimpang && b.alasan" class="b3 muted">Alasan: {{ b.alasan }}</span>
      </div>
    </template>

    <div v-if="berubah && !ro" class="section flex flex-col gap-3 prev" role="region" :aria-label="`Pratinjau dampak ${b.nama}`">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="h3 flex items-center gap-2"><i class="ri-eye-line" aria-hidden="true"></i>{{ judulPratinjau }}</h3>
        <button class="btn btn-ghost btn-sm" type="button" style="min-height: 44px" @click="emit('kembalikan')"><i class="ri-arrow-go-back-line" aria-hidden="true"></i>Kembalikan</button>
      </div>
      <div v-if="!pratinjau || pratinjau.memuat" class="b2 muted" role="status">Menghitung dampak dari data gelombang ini…</div>
      <div v-else-if="pratinjau.gagal" class="error-text" role="alert">{{ pratinjau.gagal }}</div>
      <ul v-else class="b2 m-0 pl-6 flex flex-col gap-1" style="list-style: disc">
        <li v-for="(d, i) in pratinjau.dampak" :key="i">{{ d }}</li>
      </ul>
      <div v-if="perluAlasan" class="flex flex-col gap-1">
        <label class="label" :for="`${id}-alasan`">Alasan perubahan (wajib, karena menyimpang dari rekomendasi)</label>
        <textarea
          :id="`${id}-alasan`"
          class="field"
          :class="{ 'field-error': alasanSalah }"
          rows="2"
          maxlength="300"
          :value="alasan"
          :aria-invalid="!!alasanSalah"
          @input="emit('alasan', ($event.target as HTMLTextAreaElement).value)"
        ></textarea>
        <div v-if="alasanSalah" class="error-text">{{ alasanSalah }}</div>
        <div class="help">Disebut di lampiran laporan bersama nilai lama dan baru.</div>
      </div>
      <span v-else class="b3 muted">Kembali ke nilai rekomendasi; alasan tidak wajib.</span>
    </div>
  </div>
</template>

<style scoped>
.prow {
  display: grid;
  grid-template-columns: minmax(0, 2.2fr) minmax(0, 1.4fr) minmax(0, 1.8fr) minmax(0, 1.3fr);
  gap: 12px 16px;
  padding: 16px 0;
  border-top: 1px solid var(--line-grey);
  align-items: start;
}
.prow > .prev {
  grid-column: 1 / -1;
}
.prev {
  background: var(--bg-light);
}
@media (max-width: 860px) {
  .prow {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
