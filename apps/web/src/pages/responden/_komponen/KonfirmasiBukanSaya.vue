<script setup lang="ts">
/**
 * MVP-B1d: konfirmasi sebelum melapor "Saya bukan …". Pemindai keamanan email ikut memuat tautan dan kadang menekan
 * tombol, jadi laporan baru dikirim setelah orangnya mencentang pernyataan dan menekan "Laporkan ke admin".
 * Dipakai di B1 (sambutan, `nama` diisi) dan B1b (tautan diganti, `nama` kosong).
 */
import { ref } from 'vue';
import RespFrame from './RespFrame.vue';

const props = defineProps<{ company?: string; nama?: string | null; wa?: boolean; busy?: boolean; error?: string }>();
const emit = defineEmits<{ laporkan: []; kembali: [] }>();
const yakin = ref(false);

function laporkan() {
  if (!yakin.value || props.busy) return;
  emit('laporkan');
}
</script>

<template>
  <RespFrame :company="company">
    <div class="flex flex-col gap-2">
      <h1 class="h1">{{ wa ? 'Nomor ini bukan milik Anda?' : 'Tautan ini bukan untuk Anda?' }}</h1>
      <p v-if="nama" class="r-b1">
        Tautan ini dikirim untuk <span class="r-b1s">{{ nama }}</span>. Bila Anda bukan orang tersebut, beri tahu admin {{ company ?? 'perusahaan' }} agar kontaknya
        diperbaiki.
      </p>
      <p v-else class="r-b1">Bila tautan ini sampai ke Anda karena salah kirim, beri tahu admin {{ company ?? 'perusahaan' }} agar kontaknya diperbaiki.</p>
    </div>
    <label :class="['r-cek', yakin ? 'r-cek-on' : '']">
      <input id="b1d-yakin" v-model="yakin" type="checkbox" />
      <span class="r-b1">{{ nama ? `Saya bukan ${nama}, dan tautan ini sampai ke saya karena salah kirim.` : wa ? 'Nomor ini bukan milik saya, dan pesan ini sampai ke saya karena salah kirim.' : 'Tautan ini bukan untuk saya, dan sampai ke saya karena salah kirim.' }}</span>
    </label>
    <p class="b2 muted">{{ nama ? `Bila Anda ${nama}, tekan Kembali lalu Mulai. Tautan Anda tetap berlaku.` : 'Bila tautan ini memang untuk Anda, tekan Kembali.' }}</p>
    <div v-if="error" role="alert" class="r-err"><i class="ri-error-warning-line" aria-hidden="true"></i><p class="b2">{{ error }}</p></div>
    <template #kaki>
      <button type="button" class="btn btn-primary r-big r-full" :disabled="!yakin || busy" :aria-busy="busy" @click="laporkan">
        {{ busy ? 'Mengirim…' : 'Laporkan ke admin' }}
      </button>
      <button type="button" class="btn btn-ghost r-tap" @click="emit('kembali')">Kembali</button>
    </template>
  </RespFrame>
</template>
