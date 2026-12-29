<script setup lang="ts">
/** B1 · buka tautan pribadi /r/:token → sesi responden → /isi (token tidak tertinggal di riwayat). B1b bila tautan diganti. */
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError, post } from '@/lib/api';
import RespFrame from './_komponen/RespFrame.vue';
import InfoLayar from './_komponen/InfoLayar.vue';
import KonfirmasiBukanSaya from './_komponen/KonfirmasiBukanSaya.vue';
import { tanggalPanjang } from './_komponen/fmt';
import { useSaya } from './_komponen/saya';

type Admin = { name: string; department: string | null } | null;
type Buka = {
  state: 'ok' | 'replaced' | 'not_open' | 'closed';
  companyName?: string;
  admin?: Admin;
  channel?: 'email' | 'whatsapp' | 'account' | null;
  startsAt?: string | null;
  endsAt?: string | null;
  closedAt?: string | null;
  reason?: 'diganti';
};

const route = useRoute();
const router = useRouter();
const { clear } = useSaya();
const token = String(route.params.token ?? '');
const res = ref<Buka | null>(null);
const error = ref('');
const layar = ref<'memuat' | 'replaced' | 'not_open' | 'closed' | 'diminta' | 'konfirmasi' | 'bukan' | 'gagal'>('memuat');
const sending = ref(false);
const sendErr = ref('');

const adminText = computed(() => {
  const a = res.value?.admin;
  return a ? `${a.name}${a.department ? ` · ${a.department}` : ''}` : 'Admin perusahaan Anda';
});
const wa = computed(() => res.value?.channel === 'whatsapp');

async function buka() {
  layar.value = 'memuat';
  error.value = '';
  try {
    const r = await post<Buka>('/r/buka', { token });
    res.value = r;
    if (r.state === 'ok') {
      clear();
      await router.replace('/isi');
      return;
    }
    layar.value = r.state;
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : 'Tautan belum bisa dibuka. Coba lagi.';
    layar.value = 'gagal';
  }
}

/** MVP-B1d: "bukan untuk saya" membuka layar konfirmasi dulu (pemindai email ikut menekan tombol). */
function bukaKonfirmasi() {
  sendErr.value = '';
  layar.value = 'konfirmasi';
}

async function minta(alasan: 'baru' | 'bukan_saya') {
  if (sending.value) return;
  sending.value = true;
  sendErr.value = '';
  try {
    await post('/r/minta-tautan-baru', alasan === 'bukan_saya' ? { token, alasan, yakin: true } : { token, alasan });
    layar.value = alasan === 'baru' ? 'diminta' : 'bukan';
  } catch (e) {
    sendErr.value = (e as Error).message;
  } finally {
    sending.value = false;
  }
}

onMounted(buka);
</script>

<template>
  <KonfirmasiBukanSaya
    v-if="layar === 'konfirmasi'"
    :company="res?.companyName"
    :wa="wa"
    :busy="sending"
    :error="sendErr"
    @laporkan="minta('bukan_saya')"
    @kembali="layar = 'replaced'"
  />
  <RespFrame v-else :company="res?.companyName" :center="layar !== 'memuat'">
    <div v-if="layar === 'memuat'" class="flex flex-col gap-3" aria-busy="true" aria-live="polite">
      <p class="r-b1">Membuka tautan pribadi Anda…</p>
      <div class="r-skel" style="height: 32px; width: 60%"></div>
      <div class="r-skel" style="height: 96px"></div>
    </div>

    <template v-else-if="layar === 'gagal'">
      <InfoLayar icon="ri-error-warning-line" tone="warn" title="Tautan belum bisa dibuka" :text="error" />
    </template>

    <template v-else-if="layar === 'replaced'">
      <InfoLayar
        icon="ri-error-warning-line"
        tone="warn"
        :title="res?.reason === 'diganti' ? 'Tautan ini sudah diganti dengan yang lebih baru' : 'Tautan ini sudah tidak berlaku'"
        :text="
          res?.reason === 'diganti'
            ? 'Admin sudah mengirim tautan baru untuk Anda. Pakai tautan di pesan paling baru. Jawaban yang sudah tersimpan tidak hilang.'
            : 'Admin sudah mengirim tautan yang lebih baru, atau masa pengisian sudah lewat. Jawaban yang sudah tersimpan tidak hilang.'
        "
      />
      <div class="section flex flex-col gap-1" style="padding: 16px">
        <p class="b2s">Cari pesan terbaru dari admin</p>
        <p class="b2">
          {{ wa ? 'Buka WhatsApp' : res?.channel === 'email' ? 'Buka email Anda' : 'Buka email atau WhatsApp Anda' }}, lalu ketuk tautan di pesan paling baru dari
          {{ res?.companyName ?? 'perusahaan Anda' }}.
        </p>
      </div>
      <div class="flex flex-col gap-1">
        <p class="b2s">Admin perusahaan</p>
        <p class="b2">{{ adminText }}</p>
      </div>
      <div v-if="sendErr" role="alert" class="r-err"><i class="ri-error-warning-line" aria-hidden="true"></i><p class="b2">{{ sendErr }}</p></div>
    </template>

    <template v-else-if="layar === 'diminta' || layar === 'bukan'">
      <InfoLayar
        icon="ri-checkbox-circle-line"
        tone="good"
        :title="layar === 'bukan' ? 'Terima kasih' : 'Permintaan sudah dikirim'"
        :text="
          layar === 'bukan'
            ? `Admin ${res?.companyName ?? 'perusahaan'} akan memeriksa kontak pemilik tautan ini. Mohon jangan isi survei ini.`
            : `${res?.admin ? `${res.admin.name} (admin perusahaan)` : 'Admin perusahaan'} menerima permintaan Anda dan akan mengirim tautan baru${wa ? ' lewat WhatsApp' : ''}.`
        "
      />
      <p class="b2 muted">Anda boleh menutup halaman ini.</p>
    </template>

    <template v-else-if="layar === 'not_open' || layar === 'closed'">
      <InfoLayar
        :icon="layar === 'closed' ? 'ri-lock-line' : 'ri-time-line'"
        :title="layar === 'closed' ? 'Pengisian sudah ditutup' : 'Survei belum dibuka'"
        :text="
          layar === 'closed'
            ? `Pengisian ditutup${res?.closedAt ?? res?.endsAt ? ` ${tanggalPanjang((res?.closedAt ?? res?.endsAt)!)}` : ''}. Jawaban tidak bisa diisi atau diubah lagi. Terima kasih atas waktu Anda.`
            : `Pengisian dibuka${res?.startsAt ? ` ${tanggalPanjang(res.startsAt)}` : ' sesuai jadwal dari admin'}. Buka lagi tautan ini mulai saat itu.`
        "
      />
      <p v-if="res?.admin" class="b2 muted">
        Ada pertanyaan? Hubungi {{ res.admin.name }}, admin perusahaan{{ res.admin.department ? ` (${res.admin.department})` : '' }}.
      </p>
    </template>

    <template v-if="layar === 'replaced' || layar === 'gagal'" #kaki>
      <template v-if="layar === 'replaced'">
        <button type="button" class="btn btn-primary r-big r-full" :aria-busy="sending" @click="minta('baru')">
          {{ sending ? 'Mengirim…' : 'Minta tautan baru ke admin' }}
        </button>
        <button type="button" class="btn btn-ghost r-tap" @click="bukaKonfirmasi">
          {{ wa ? 'Nomor ini bukan milik saya' : 'Tautan ini bukan untuk saya' }}
        </button>
      </template>
      <button v-else-if="layar === 'gagal'" type="button" class="btn btn-primary r-big r-full" @click="buka">
        <i class="ri-refresh-line" aria-hidden="true"></i>Coba lagi
      </button>
    </template>
  </RespFrame>
</template>
