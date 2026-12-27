<script setup lang="ts">
/**
 * US-64 · satu permintaan persetujuan akses (dipakai di /akses/:token dan Data saya).
 * Peran yang ditambahkan sesudah peserta mengisi hanya melihat data peserta yang menjawab "Setuju".
 */
import { tanggalPendek } from './fmt';

export type Keputusan = 'setuju' | 'tolak' | null;
/** pic: tampilkan petunjuk menghubungi PIC (halaman /akses; di Data saya sudah ada baris tersendiri). */
const props = defineProps<{ peran: string; alasan: string; diajukan: string; keputusan: Keputusan; busy?: boolean; err?: string; pic?: boolean }>();
const emit = defineEmits<{ putuskan: [setuju: boolean] }>();
</script>

<template>
  <div class="flex flex-col gap-3">
    <p class="b2 m-0">
      Saat Anda mengisi, perusahaan belum punya {{ props.peran }}. Pada {{ tanggalPendek(props.diajukan) }} perusahaan menambahkan {{ props.peran }}, yang biasanya bisa melihat nama dan pilihan peserta.
      {{ props.peran }} hanya akan melihat data Anda jika Anda setuju.
    </p>
    <div class="section flex flex-col gap-1">
      <span class="b3 muted">Alasan dari perusahaan</span>
      <span class="b2">“{{ props.alasan }}”</span>
    </div>
    <div v-if="props.keputusan" class="flex items-center gap-2" role="status">
      <span class="pill" :class="props.keputusan === 'setuju' ? 'pill-good' : 'pill-neutral'">{{ props.keputusan === 'setuju' ? 'Anda setuju' : 'Anda tidak setuju' }}</span>
      <span class="b3 muted">{{ props.keputusan === 'setuju' ? `${props.peran} bisa melihat data Anda.` : `Data Anda tetap tersembunyi dari ${props.peran}.` }}</span>
    </div>
    <!-- Dua pilihan berbobot sama (tidak mendorong ke "Setuju"): gaya sama, lebar penuh, bertumpuk. -->
    <div class="flex flex-col gap-2">
      <button v-if="props.keputusan !== 'setuju'" type="button" class="btn btn-secondary r-big r-full" :disabled="props.busy" @click="emit('putuskan', true)">
        {{ props.keputusan === 'tolak' ? 'Ubah menjadi setuju' : 'Setuju' }}
      </button>
      <button v-if="props.keputusan !== 'tolak'" type="button" class="btn btn-secondary r-big r-full" :disabled="props.busy" @click="emit('putuskan', false)">
        {{ props.keputusan === 'setuju' ? 'Ubah menjadi tidak setuju' : 'Tidak setuju' }}
      </button>
    </div>
    <div v-if="props.err" class="error-text" role="alert">{{ props.err }}</div>
    <p class="b3 muted m-0">
      <template v-if="!props.keputusan">Selama Anda belum menjawab, data Anda tetap tersembunyi dari {{ props.peran }}. </template>Anda bisa mengubah jawaban kapan saja.<template v-if="props.pic"> Bila ada pertanyaan atau keberatan, hubungi PIC perusahaan (bagian HR).</template>
    </p>
  </div>
</template>
