<script setup lang="ts">
/** US-64 · halaman publik dari email "Permintaan persetujuan": peserta setuju / tidak setuju tanpa masuk. */
import { onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ApiError, get, post } from '@/lib/api';
import LoadState from '@/components/ui/LoadState.vue';
import RespFrame from '@/pages/responden/_komponen/RespFrame.vue';
import InfoLayar from '@/pages/responden/_komponen/InfoLayar.vue';
import PermintaanAkses, { type Keputusan } from '@/pages/responden/_komponen/PermintaanAkses.vue';

type Info = { perusahaan: string; peran: string; alasan: string; keputusan: Keputusan; diajukan: string };
const route = useRoute();
const token = String(route.params.token ?? '');
const info = ref<Info | null>(null);
const error = ref<string | null>(null);
const tidakBerlaku = ref(false);
const busy = ref(false);
const err = ref('');

async function load() {
  error.value = null;
  try {
    info.value = await get<Info>(`/akses/${encodeURIComponent(token)}`);
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 400)) tidakBerlaku.value = true;
    else error.value = (e as Error).message;
  }
}
async function putuskan(setuju: boolean) {
  if (!info.value || busy.value) return;
  busy.value = true;
  err.value = '';
  try {
    const r = await post<{ keputusan: Keputusan }>(`/akses/${encodeURIComponent(token)}`, { setuju });
    info.value.keputusan = r.keputusan;
  } catch (e) {
    err.value = e instanceof ApiError ? e.message : 'Jawaban belum tersimpan. Coba lagi.';
  } finally {
    busy.value = false;
  }
}
onMounted(load);
</script>

<template>
  <RespFrame v-if="tidakBerlaku" center>
    <InfoLayar icon="ri-link-unlink" tone="warn" title="Tautan ini tidak berlaku" text="Periksa kembali tautan di email Anda, atau hubungi PIC perusahaan (bagian HR)." />
  </RespFrame>
  <RespFrame v-else-if="!info">
    <LoadState :loading="!error" :error="error" @retry="load" />
  </RespFrame>
  <RespFrame v-else :company="info.perusahaan">
    <div class="flex flex-col gap-2">
      <h1 class="h1">Permintaan persetujuan</h1>
      <p class="r-b1 muted m-0">{{ info.perusahaan }} meminta izin agar {{ info.peran }} bisa melihat data survei jaringan kerja Anda.</p>
    </div>
    <PermintaanAkses :peran="info.peran" :alasan="info.alasan" :diajukan="info.diajukan" :keputusan="info.keputusan" :busy="busy" :err="err" pic @putuskan="putuskan" />
  </RespFrame>
</template>
