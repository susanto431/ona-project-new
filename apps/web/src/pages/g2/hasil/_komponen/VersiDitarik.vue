<script setup lang="ts">
/** State "Versi ditarik" (US-71): waktu dan alasan; hasil disembunyikan bila tidak ada versi lain yang berlaku. */
import { tglLengkap, waktuLengkap } from '@/pages/g2/analisis/_komponen/format';
import type { Ditarik } from './tipe';

const props = defineProps<{ d: Ditarik; /** true = masih ada versi lain yang tampil (hanya banner). */ adaVersiLain?: string | null }>();
</script>

<template>
  <div class="flex flex-col gap-6">
    <div role="alert" class="section flex items-start gap-3 tarik">
      <i class="ri-alert-line" style="font-size: 24px; color: var(--status-warn-text)" aria-hidden="true"></i>
      <div class="flex flex-col gap-1">
        <span class="b2s">Versi {{ props.d.versi }} ditarik tim analis pada {{ waktuLengkap(props.d.ditarikPada) }} · alasan: "{{ props.d.alasan }}"</span>
        <span v-if="props.adaVersiLain" class="b2">Halaman ini menampilkan Versi {{ props.adaVersiLain }}, versi sebelumnya yang masih berlaku.</span>
        <span v-else class="b2">Hasil akan diterbitkan ulang sebagai versi baru. Anda akan menerima email saat versi baru terbit.</span>
      </div>
    </div>
    <section v-if="!props.adaVersiLain" class="card flex flex-col gap-3" style="padding: 24px" aria-labelledby="tarik-judul">
      <h2 id="tarik-judul" class="h3">Belum ada versi lain yang bisa ditampilkan</h2>
      <p class="b2 m-0">
        <template v-if="props.d.versi === '1.0'">Versi 1.0 adalah versi pertama, jadi tidak ada versi sebelumnya untuk sementara.</template>
        <template v-else>Tidak ada versi sebelumnya yang masih berlaku untuk sementara.</template>
        Angka dan temuan Versi {{ props.d.versi }} tidak ditampilkan agar tidak dipakai saat sedang dikoreksi.
      </p>
      <p class="b2 m-0">
        <template v-if="props.d.unduhSaya">PDF yang Anda unduh pada {{ tglLengkap(props.d.unduhSaya) }} tidak berlaku lagi. </template>Pemberitahuan ini juga dikirim ke email Anda. Versi yang ditarik tetap tersimpan di
        arsip tim analis.
      </p>
    </section>
  </div>
</template>

<style scoped>
.tarik {
  background: var(--status-warn-bg);
  border-color: var(--status-warn-line);
  padding: 16px 20px;
}
</style>
