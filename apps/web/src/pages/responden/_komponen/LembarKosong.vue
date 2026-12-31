<script setup lang="ts">
/**
 * MVP-B4f · peringatan sebelum mengosongkan pertanyaan wajib setelah jawaban terkirim.
 * Muncul sebelum simpan otomatis berjalan. Menutup lembar (Esc, ketuk di luar) sama dengan Batal.
 */
import Lembar from './Lembar.vue';

defineProps<{ open: boolean; nama: string; bisaTidakAda: boolean }>();
const emit = defineEmits<{ batal: []; tidakAda: []; kosongkan: [] }>();
</script>

<template>
  <Lembar :open="open" title="Pertanyaan ini jadi kosong" plain @close="emit('batal')">
    <p class="r-b1 r-p0">
      Jawaban Anda sudah terkirim. Bila pertanyaan wajib ini dikosongkan, jawaban Anda belum terkirim lagi dan belum dihitung sampai Anda menjawabnya dan menekan Kirim jawaban.
    </p>
    <p v-if="bisaTidakAda" class="b2 muted r-p0">Bila memang tidak ada rekan yang cocok, pilih “Tidak ada yang sesuai”. Jawaban Anda tetap terhitung terkirim.</p>
    <div class="flex flex-col gap-2">
      <button type="button" class="btn btn-primary r-big" autofocus @click="emit('batal')">{{ nama ? `Batal, tetap pilih ${nama}` : 'Batal' }}</button>
      <button v-if="bisaTidakAda" type="button" class="btn btn-secondary r-big" @click="emit('tidakAda')">Pilih “Tidak ada yang sesuai”</button>
      <button type="button" class="btn btn-ghost r-tap" @click="emit('kosongkan')">Tetap kosongkan</button>
    </div>
  </Lembar>
</template>
