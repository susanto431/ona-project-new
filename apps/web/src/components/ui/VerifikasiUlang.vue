<script setup lang="ts">
/**
 * G2 · US-69 (papan MVP-E10 langkah 1): dialog kode email sebelum membuka data dengan identitas peserta.
 * Dipasang sekali di App.vue; dibuka otomatis oleh `api()` saat server menjawab 403 perlu_verifikasi_ulang
 * (lihat lib/verifikasi-ulang.ts). Kode dikirim saat dialog terbuka; kode benar → permintaan semula diulang.
 * Kode berlaku 10 menit, kirim ulang setelah 60 detik, 5 kali salah → dikunci 15 menit (aturan di server).
 */
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import ModalDialog from './ModalDialog.vue';
import { ApiError, api } from '@/lib/api';
import { fmtTime } from '@/lib/format';
import { tutupVerifikasiUlang, verifikasiUlang } from '@/lib/verifikasi-ulang';

type Kirim = { tujuan: string; jedaDetik: number; devCode?: string };

const tujuan = ref('');
const dikirimPukul = ref<Date | null>(null);
const devCode = ref('');
const kode = ref('');
const kodeErr = ref('');
const err = ref('');
const dikirimUlang = ref(false);
const sibuk = ref(false);
const mengirim = ref(false);
const jeda = ref(0);
let timer: number | undefined;

function mulaiJeda(d: number) {
  jeda.value = d;
  window.clearInterval(timer);
  timer = window.setInterval(() => {
    jeda.value = Math.max(0, jeda.value - 1);
    if (!jeda.value) window.clearInterval(timer);
  }, 1000);
}
onBeforeUnmount(() => window.clearInterval(timer));

async function kirim(ulang: boolean) {
  if (mengirim.value) return;
  err.value = '';
  dikirimUlang.value = false;
  if (ulang && jeda.value) {
    err.value = `Kirim ulang berikutnya bisa setelah ${jeda.value} detik.`;
    return;
  }
  mengirim.value = true;
  try {
    const r = await api<Kirim>('/auth/verifikasi-ulang/kirim', { method: 'POST', body: {}, tanpaVerifikasiUlang: true });
    tujuan.value = r.tujuan;
    devCode.value = r.devCode ?? '';
    // jedaDetik < 60 = kode sebelumnya masih berlaku (dikirim kurang dari 60 detik lalu).
    dikirimPukul.value = new Date(Date.now() - (60 - Math.min(60, r.jedaDetik)) * 1000);
    mulaiJeda(r.jedaDetik);
    if (ulang) {
      if (r.jedaDetik < 60) err.value = `Kirim ulang berikutnya bisa setelah ${r.jedaDetik} detik.`;
      else {
        dikirimUlang.value = true;
        kode.value = '';
        kodeErr.value = '';
      }
    }
    await nextTick();
    document.getElementById('vu-kode')?.focus();
  } catch (e) {
    err.value = e instanceof ApiError ? e.message : 'Kode belum bisa dikirim. Periksa koneksi, lalu coba lagi.';
  } finally {
    mengirim.value = false;
  }
}

async function verifikasi() {
  if (sibuk.value) return;
  err.value = '';
  const c = kode.value.replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) {
    kodeErr.value = 'Masukkan 6 angka dari email, tanpa spasi atau huruf.';
    document.getElementById('vu-kode')?.focus();
    return;
  }
  kodeErr.value = '';
  sibuk.value = true;
  try {
    await api('/auth/verifikasi-ulang/cek', { method: 'POST', body: { code: c }, tanpaVerifikasiUlang: true });
    tutupVerifikasiUlang(true);
  } catch (e) {
    if (e instanceof ApiError && (e.code === 'mfa_wrong' || e.code === 'validation')) kodeErr.value = 'Kode tidak cocok. Coba lagi.';
    else if (e instanceof ApiError && e.status === 429) kodeErr.value = e.message;
    else err.value = e instanceof ApiError ? e.message : 'Kode belum bisa diperiksa. Periksa koneksi, lalu coba lagi.';
    document.getElementById('vu-kode')?.focus();
  } finally {
    sibuk.value = false;
  }
}

watch(
  () => verifikasiUlang.open,
  (o) => {
    if (!o) return;
    tujuan.value = '';
    kode.value = '';
    kodeErr.value = '';
    err.value = '';
    devCode.value = '';
    dikirimUlang.value = false;
    dikirimPukul.value = null;
    kirim(false);
  },
  { immediate: true },
);
</script>

<template>
  <ModalDialog :open="verifikasiUlang.open" title="Verifikasi lewat email" :width="560" trap initial-focus="#vu-kode" @close="tutupVerifikasiUlang(false)">
    <div class="flex items-start gap-3">
      <i class="ri-mail-lock-line" style="font-size: 24px; color: var(--action)" aria-hidden="true"></i>
      <div class="flex flex-col gap-1">
        <h3 class="h3 m-0">Masukkan kode yang kami kirim ke email Anda</h3>
        <p v-if="tujuan" class="b2 muted tnum m-0">
          Kode 6 angka dikirim ke {{ tujuan }} pukul {{ fmtTime(dikirimPukul) }}. Di ponsel, kode biasanya muncul di atas keyboard; ketuk untuk mengisinya otomatis.
        </p>
        <p v-else-if="mengirim" class="b2 muted m-0" role="status">Mengirim kode ke email Anda…</p>
      </div>
    </div>
    <form novalidate class="flex flex-col gap-2" style="max-width: 420px" @submit.prevent="verifikasi">
      <label class="label m-0" for="vu-kode">Kode dari email</label>
      <input
        id="vu-kode"
        v-model="kode"
        class="field tnum"
        :class="{ 'field-error': kodeErr }"
        type="text"
        inputmode="numeric"
        autocomplete="one-time-code"
        maxlength="6"
        placeholder="6 angka"
        :aria-invalid="!!kodeErr"
        aria-describedby="vu-kode-h vu-kode-e"
        style="max-width: 200px; letter-spacing: 4px; font-size: 16px"
      />
      <div v-if="kodeErr" id="vu-kode-e" class="error-text flex items-start gap-1" role="alert">
        <i class="ri-error-warning-line" style="font-size: 16px" aria-hidden="true"></i>{{ kodeErr }}
      </div>
      <div id="vu-kode-h" class="help">Kode berlaku 10 menit. Setelah 5 kali salah, verifikasi dikunci 15 menit.</div>
      <p v-if="devCode" class="b3 muted m-0">Mode lokal: kode {{ devCode }}</p>
      <div>
        <button class="btn btn-ghost btn-sm" type="button" style="min-height: 44px" @click="kirim(true)">
          <i class="ri-mail-send-line" aria-hidden="true"></i>{{ mengirim ? 'Mengirim…' : 'Kirim ulang kode' }}
        </button>
      </div>
      <span v-if="dikirimUlang" class="b3s flex items-center gap-1" role="status" style="color: var(--status-good-text)">
        <i class="ri-check-line" style="font-size: 16px" aria-hidden="true"></i>Kode baru dikirim. Kode sebelumnya tidak berlaku lagi. Kirim ulang berikutnya bisa setelah 60 detik.
      </span>
      <!-- Enter di isian mengirim formulir; tombol utama ada di kaki dialog. -->
      <button type="submit" class="sr-only" tabindex="-1">Verifikasi dan lanjut</button>
    </form>
    <div v-if="err" class="error-summary b2" role="alert">{{ err }}</div>
    <div class="section flex items-start gap-3" role="note">
      <i class="ri-information-line" style="font-size: 20px; color: var(--status-info-text)" aria-hidden="true"></i>
      <span class="b2">Kode diminta saat Anda membuka data dengan identitas peserta setelah lebih dari 60 menit tidak dipakai, dan saat masuk dari perangkat baru. Tidak perlu memasang aplikasi apa pun.</span>
    </div>
    <template #actions>
      <button class="btn btn-secondary" type="button" @click="tutupVerifikasiUlang(false)">Batal</button>
      <button class="btn btn-primary" type="button" :aria-busy="sibuk" @click="verifikasi">
        <i class="ri-shield-check-line" aria-hidden="true"></i>{{ sibuk ? 'Memeriksa…' : 'Verifikasi dan lanjut' }}
      </button>
    </template>
  </ModalDialog>
</template>
