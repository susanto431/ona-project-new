<script setup lang="ts">
/** Daftar antrean WhatsApp: buka WhatsApp dengan pesan siap kirim, lalu "Tandai terkirim". Tidak ada status "gagal". */
import { reactive, ref } from 'vue';
import { post, ApiError } from '@/lib/api';
import { jam, type BarisAntrean } from './tipe';

const props = defineProps<{ baris: BarisAntrean[]; batas?: number }>();
const emit = defineEmits<{ berubah: [] }>();
const dibuka = reactive<Record<string, boolean>>({});
const proses = reactive<Record<string, boolean>>({});
const lokal = reactive<Record<string, string>>({});
const error = ref('');
const semua = ref(false);

async function tandai(b: BarisAntrean) {
  proses[b.dispatchId] = true;
  error.value = '';
  try {
    const r = await post<{ ditandaiPada: string }>(`/admin/pemantauan/antrean-wa/${b.dispatchId}/tandai`);
    lokal[b.dispatchId] = r.ditandaiPada;
    emit('berubah');
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : 'Belum bisa ditandai. Coba lagi.';
  } finally {
    proses[b.dispatchId] = false;
  }
}
const statusOf = (b: BarisAntrean) => (lokal[b.dispatchId] || b.status === 'marked_sent' ? 'ditandai' : dibuka[b.dispatchId] ? 'dibuka' : 'belum');
</script>

<template>
  <div class="flex flex-col gap-2">
    <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    <div
      v-for="b in semua || !props.batas ? props.baris : props.baris.slice(0, props.batas)"
      :key="b.dispatchId"
      class="flex flex-wrap items-center justify-between gap-3 py-2"
      style="border-bottom: 1px solid var(--line-grey)"
    >
      <div class="flex flex-col" style="min-width: 0">
        <span class="b2s">{{ b.nama }}</span>
        <span class="b3 muted tnum">{{ b.kode }} · {{ b.divisi }}<template v-if="b.nomor"> · {{ b.nomor }}</template></span>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <span v-if="statusOf(b) === 'ditandai'" class="pill pill-good">Ditandai terkirim · {{ jam(lokal[b.dispatchId] || b.ditandaiPada) }}</span>
        <span v-else-if="statusOf(b) === 'dibuka'" class="pill pill-info">WhatsApp dibuka</span>
        <span v-else class="pill pill-neutral">Belum dikirim</span>
        <span v-if="b.tautanDibuka" class="pill pill-brand">Tautan sudah dibuka</span>
        <template v-if="statusOf(b) !== 'ditandai'">
          <a
            v-if="b.waUrl"
            class="btn btn-secondary btn-sm"
            :href="b.waUrl"
            target="_blank"
            rel="noopener noreferrer"
            style="min-height: 44px"
            @click="dibuka[b.dispatchId] = true"
            ><i class="ri-whatsapp-line" aria-hidden="true"></i>{{ statusOf(b) === 'dibuka' ? 'Buka WhatsApp lagi' : 'Kirim lewat WhatsApp' }}</a
          >
          <span v-else class="b3 muted">Nomor WhatsApp belum ada</span>
          <button v-if="statusOf(b) === 'dibuka'" class="btn btn-secondary btn-sm" type="button" style="min-height: 44px" @click="tandai(b)">
            <i class="ri-check-line" aria-hidden="true"></i>{{ proses[b.dispatchId] ? 'Menyimpan…' : 'Tandai terkirim' }}
          </button>
        </template>
      </div>
    </div>
    <button v-if="props.batas && !semua && props.baris.length > props.batas" class="btn btn-ghost btn-sm self-start" type="button" @click="semua = true">
      <i class="ri-arrow-down-s-line" aria-hidden="true"></i>Tampilkan {{ props.baris.length - props.batas }} lagi
    </button>
  </div>
</template>
