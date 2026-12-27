<script setup lang="ts">
/**
 * US-65 · Unduh data mentah (C1): hanya tim analis dan HR manager. Kode email dulu (berlaku 10 menit),
 * lalu .xlsx (semua lembar) atau .csv per lembar. Setiap unduhan tercatat di riwayat perubahan.
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import { ApiError, get, post } from '@/lib/api';
import { jam } from './tipe';

type Status = { tersedia: boolean; statusGelombang: string; izinSampai: string | null; /** US-64: peserta yang belum/tidak setuju dilihat HR manager. */ disembunyikan?: number };

const open = ref(false);
const st = ref<Status | null>(null);
const tujuan = ref('');
const jeda = ref(0);
const kode = ref('');
const kodeErr = ref('');
const err = ref('');
const busy = ref(false);
const format = ref<'xlsx' | 'csv'>('xlsx');
const lembar = ref<'responden' | 'ikatan' | 'alasan' | 'panduan'>('responden');
const devCode = ref('');
let timer: number | undefined;

/** Jam berjalan agar tombol unduh hilang sendiri saat izin 10 menit habis. */
const sekarang = ref(Date.now());
let jamTimer: number | undefined;
watch(open, (o) => {
  window.clearInterval(jamTimer);
  sekarang.value = Date.now();
  if (o) jamTimer = window.setInterval(() => (sekarang.value = Date.now()), 5000);
});
onBeforeUnmount(() => window.clearInterval(jamTimer));
const izinAktif = computed(() => !!st.value?.izinSampai && new Date(st.value.izinSampai).getTime() > sekarang.value);
// Izin 10 menit habis: kode lama sudah terpakai, jadi minta kode baru (jangan tampilkan kode lama).
watch(izinAktif, (aktif, tadi) => {
  if (tadi && !aktif) {
    tujuan.value = '';
    kode.value = '';
    devCode.value = '';
    err.value = 'Izin unduh 10 menit sudah habis. Kirim kode baru untuk mengunduh lagi.';
  }
});
const href = computed(() => `/api/admin/data-mentah/unduh?format=${format.value}${format.value === 'csv' ? `&lembar=${lembar.value}` : ''}`);

function mulaiJeda(d: number) {
  jeda.value = d;
  window.clearInterval(timer);
  timer = window.setInterval(() => {
    jeda.value = Math.max(0, jeda.value - 1);
    if (!jeda.value) window.clearInterval(timer);
  }, 1000);
}
onBeforeUnmount(() => window.clearInterval(timer));

async function buka() {
  open.value = true;
  err.value = '';
  kode.value = '';
  kodeErr.value = '';
  try {
    st.value = await get<Status>('/admin/data-mentah');
  } catch (e) {
    err.value = (e as Error).message;
  }
}

async function kirimKode() {
  if (busy.value || jeda.value) return;
  busy.value = true;
  err.value = '';
  try {
    const r = await post<{ tujuan: string; jedaDetik: number; devCode?: string }>('/admin/data-mentah/kode');
    tujuan.value = r.tujuan;
    devCode.value = r.devCode ?? '';
    mulaiJeda(r.jedaDetik);
    await nextTick();
    document.getElementById('dm-kode')?.focus();
  } catch (e) {
    err.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

async function verifikasi() {
  if (busy.value) return;
  kodeErr.value = /^\d{6}$/.test(kode.value.replace(/\s|-/g, '')) ? '' : 'Masukkan kode 6 angka dari email.';
  if (kodeErr.value) {
    document.getElementById('dm-kode')?.focus();
    return;
  }
  busy.value = true;
  err.value = '';
  try {
    const r = await post<{ izinSampai: string }>('/admin/data-mentah/verifikasi', { kode: kode.value });
    st.value = { ...(st.value as Status), izinSampai: r.izinSampai };
  } catch (e) {
    if (e instanceof ApiError && (e.code === 'mfa_wrong' || e.code === 'validation')) kodeErr.value = e.fields.code ?? e.fields.kode ?? e.message;
    else err.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <button class="btn btn-secondary" type="button" @click="buka"><i class="ri-download-2-line" aria-hidden="true"></i>Unduh data mentah</button>

  <ModalDialog :open="open" title="Unduh data mentah" :width="600" @close="open = false">
    <template v-if="st && !st.tersedia">
      <p class="b2 m-0">Data mentah tersedia setelah pengumpulan dibuka.</p>
    </template>
    <template v-else-if="st">
      <p class="b2 m-0">
        Berisi data dengan identitas peserta: daftar responden dan statusnya, siapa memilih siapa per jaringan, alasan tidak ikut tanpa nama, dan panduan kolom.
        {{ st.statusGelombang === 'running' ? 'Pengumpulan masih berjalan, jadi angkanya bisa berubah.' : '' }}
      </p>
      <div class="section flex items-start gap-2">
        <i class="ri-shield-keyhole-line" aria-hidden="true" style="font-size: 20px"></i>
        <span class="b2">Hanya tim analis dan HR manager yang bisa mengunduh. Setiap unduhan tercatat di riwayat perubahan. Simpan berkas sesuai perjanjian kerja sama dan jangan dibagikan.</span>
      </div>
      <div v-if="st.disembunyikan" class="section flex items-start gap-2" style="background: var(--status-warn-bg); border-color: var(--status-warn-line)">
        <i class="ri-eye-off-line" aria-hidden="true" style="font-size: 20px; color: var(--status-warn-text)"></i>
        <span class="b2">{{ st.disembunyikan }} peserta tidak ada di berkas. Mereka mengisi sebelum HR manager ditambahkan dan belum atau tidak menyetujui HR manager melihat datanya.</span>
      </div>

      <!-- Langkah 1: kode email -->
      <template v-if="!izinAktif">
        <div class="flex flex-col gap-2">
          <span class="b2s">Verifikasi dengan kode dari email</span>
          <p v-if="tujuan" class="b2 m-0">Kode 6 angka sudah dikirim ke <span class="b2s">{{ tujuan }}</span>. Berlaku 10 menit.</p>
          <p v-if="devCode" class="b3 muted m-0">Mode lokal: kode {{ devCode }}</p>
          <div v-if="tujuan" class="flex flex-col gap-1">
            <label class="label" for="dm-kode">Kode verifikasi</label>
            <input
              id="dm-kode"
              v-model="kode"
              :class="['field', kodeErr ? 'field-error' : '']"
              inputmode="numeric"
              autocomplete="one-time-code"
              maxlength="7"
              style="max-width: 200px; letter-spacing: 4px"
              :aria-invalid="!!kodeErr"
              :aria-describedby="kodeErr ? 'dm-kode-err' : undefined"
              @keydown.enter.prevent="verifikasi"
            />
            <p v-if="kodeErr" id="dm-kode-err" class="error-text m-0">{{ kodeErr }}</p>
          </div>
          <div class="flex flex-wrap gap-2">
            <button v-if="tujuan" class="btn btn-primary" type="button" :aria-busy="busy" @click="verifikasi">{{ busy ? 'Memeriksa…' : 'Verifikasi' }}</button>
            <button :class="['btn', tujuan ? 'btn-ghost' : 'btn-primary']" type="button" :disabled="!!jeda || busy" @click="kirimKode">
              <i class="ri-mail-send-line" aria-hidden="true"></i>{{ tujuan ? (jeda ? `Kirim ulang dalam ${jeda} detik` : 'Kirim ulang kode') : 'Kirim kode ke email saya' }}
            </button>
          </div>
        </div>
      </template>

      <!-- Langkah 2: pilih format lalu unduh -->
      <template v-else>
        <span class="b2s">Pilih format lalu unduh</span>
        <p class="b2 m-0 flex items-center gap-2" role="status">
          <i class="ri-checkbox-circle-line" aria-hidden="true" style="font-size: 20px; color: var(--status-good-text)"></i>Terverifikasi. Izin unduh berlaku sampai pukul {{ jam(st.izinSampai!) }} WIB.
        </p>
        <fieldset class="flex flex-col gap-2 m-0 p-0" style="border: 0">
          <legend class="label" style="margin-bottom: 4px">Format</legend>
          <label class="b2 flex items-center gap-3" style="min-height: 44px; cursor: pointer">
            <input v-model="format" class="check" type="radio" name="dm-format" value="xlsx" />Excel (.xlsx) · semua lembar dalam satu berkas
          </label>
          <label class="b2 flex items-center gap-3" style="min-height: 44px; cursor: pointer">
            <input v-model="format" class="check" type="radio" name="dm-format" value="csv" />CSV (.csv) · satu lembar per berkas
          </label>
        </fieldset>
        <div v-if="format === 'csv'" class="flex flex-col gap-1">
          <label class="label" for="dm-lembar">Lembar</label>
          <select id="dm-lembar" v-model="lembar" class="field" style="max-width: 320px">
            <option value="responden">Responden</option>
            <option value="ikatan">Ikatan per jaringan</option>
            <option value="alasan">Alasan tidak ikut</option>
            <option value="panduan">Panduan kolom</option>
          </select>
        </div>
      </template>

      <div v-if="err" class="error-summary b2" role="alert">{{ err }}</div>
    </template>
    <p v-else-if="err" class="error-summary b2" role="alert">{{ err }}</p>

    <template #actions>
      <button class="btn btn-secondary" type="button" @click="open = false">Tutup</button>
      <a v-if="st?.tersedia && izinAktif" class="btn btn-primary" :href="href" download><i class="ri-download-2-line" aria-hidden="true"></i>Unduh</a>
    </template>
  </ModalDialog>
</template>
