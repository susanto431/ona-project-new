<script setup lang="ts">
/**
 * B6 · verifikasi dua langkah lewat email (keputusan pemilik produk 27 Des 2026):
 * kode 6 angka dikirim ke email saat masuk dari perangkat baru, berlaku 10 menit; perangkat bisa diingat 30 hari.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError, post } from '@/lib/api';
import { useAuth, type Me } from '@/stores/auth';
import AuthLayout from './_komponen/AuthLayout.vue';
import { arahBerikut, lanjutAman } from './_komponen/arah';

const auth = useAuth();
const route = useRoute();
const router = useRouter();
const lanjut = computed(() => lanjutAman(route.query.lanjut));

const tujuan = ref(auth.me?.mfa.email ?? '');
const devCode = ref<string | null>(null);
const jeda = ref(0);
const kirimErr = ref('');
const kode = ref('');
/** Alasan verifikasi: admin platform (mengelola akun perusahaan) atau peran yang membuka data dengan identitas peserta. */
const alasanPlatform = computed(() => !!auth.me?.platform?.available && !(auth.me?.choices ?? []).some((c) => c.needsMfa));
// Admin platform: "ingat perangkat" tidak dicentang otomatis (akun ini mengelola akun perusahaan klien).
const ingat = ref(!auth.me?.platform?.available);
const err = ref('');
const terkunci = ref(false);
const busy = ref(false);
const mengirim = ref(false);
const errBox = ref<HTMLElement | null>(null);
let timer = 0;
let buka = 0;

function mulaiJeda(detik: number) {
  jeda.value = detik;
  window.clearInterval(timer);
  timer = window.setInterval(() => {
    jeda.value = Math.max(0, jeda.value - 1);
    if (jeda.value === 0) window.clearInterval(timer);
  }, 1000);
}

async function kirimKode() {
  if (mengirim.value || jeda.value > 0) return;
  mengirim.value = true;
  kirimErr.value = '';
  try {
    const r = await post<{ tujuan: string; jedaDetik: number; devCode?: string }>('/auth/mfa/kirim');
    tujuan.value = r.tujuan;
    devCode.value = r.devCode ?? null;
    mulaiJeda(r.jedaDetik);
    // Kode baru terkirim: tampilkan lagi formulirnya. Bila server masih mengunci, percobaan berikutnya mengunci lagi.
    if (terkunci.value) {
      terkunci.value = false;
      err.value = '';
    }
  } catch (e) {
    kirimErr.value = (e as Error).message;
  } finally {
    mengirim.value = false;
  }
}
onMounted(() => void kirimKode());
onBeforeUnmount(() => {
  window.clearInterval(timer);
  window.clearTimeout(buka);
});

/** Buang selain angka (kode yang ditempel dengan spasi/tanda hubung tetap terbaca). */
function onKode(e: Event) {
  const v = (e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 6);
  kode.value = v;
  (e.target as HTMLInputElement).value = v;
}

async function verifikasi() {
  err.value = '';
  if (kode.value.length !== 6) {
    err.value = 'Isi 6 angka dari email.';
    await nextTick();
    errBox.value?.focus();
    return;
  }
  if (busy.value) return;
  busy.value = true;
  try {
    const me = await post<Me>('/auth/mfa/verify', { code: kode.value, ingat: ingat.value });
    auth.set(me);
    await router.push(await arahBerikut(me, lanjut.value, auth.target));
  } catch (e) {
    terkunci.value = e instanceof ApiError && e.status === 429;
    if (terkunci.value) {
      window.clearTimeout(buka);
      buka = window.setTimeout(() => { terkunci.value = false; err.value = ''; }, 15 * 60_000);
    }
    err.value = terkunci.value ? 'Kode salah 5 kali. Coba lagi 15 menit lagi.' : (e as Error).message;
    kode.value = '';
    await nextTick();
    errBox.value?.focus();
  } finally {
    busy.value = false;
  }
}

async function akunLain() {
  await auth.logout();
  await router.push('/masuk');
}
</script>

<template>
  <AuthLayout>
    <div class="flex flex-col gap-2">
      <h1 class="h2">Masukkan kode verifikasi</h1>
      <p class="b2 muted">
        Kami mengirim kode 6 angka ke <strong>{{ tujuan || 'email Anda' }}</strong>. Kode berlaku 10 menit. {{
          alasanPlatform
            ? 'Langkah ini diminta saat Anda masuk dari perangkat baru, karena akun Anda mengelola akun banyak perusahaan.'
            : 'Langkah ini diminta saat Anda masuk dari perangkat baru, karena peran Anda bisa membuka data dengan identitas peserta.'
        }}
      </p>
    </div>
    <p v-if="devCode" class="b3 pill pill-info" style="align-self: flex-start">Kode uji lokal: {{ devCode }}</p>
    <div v-if="kirimErr" role="alert" class="error-summary flex gap-2 items-start">
      <i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--text-error); flex: none"></i>
      <p class="b2">{{ kirimErr }}</p>
    </div>
    <div v-if="err" ref="errBox" role="alert" tabindex="-1" class="error-summary flex gap-2 items-start">
      <i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--text-error); flex: none"></i>
      <p class="b2">{{ err }}</p>
    </div>
    <!-- Terkunci (5 kode salah): isian dan tombol disembunyikan sampai jeda 15 menit selesai. -->
    <form v-if="!terkunci" class="flex flex-col gap-5" novalidate @submit.prevent="verifikasi">
      <div>
        <label class="label" for="f-code">Kode 6 angka</label>
        <input
          id="f-code"
          :value="kode"
          :class="['field', 'a-kode', err && !terkunci ? 'field-error' : '']"
          type="text"
          inputmode="numeric"
          autocomplete="one-time-code"
          maxlength="12"
          :aria-invalid="!!err"
          aria-describedby="f-code-h"
          @input="onKode"
        />
        <div id="f-code-h" class="help">Tidak ada di kotak masuk? Periksa folder spam.</div>
      </div>
      <div>
        <label class="b2 flex items-center gap-2" style="min-height: 44px; cursor: pointer">
          <input v-model="ingat" class="check" type="checkbox" aria-describedby="f-ingat-h" />
          Ingat perangkat ini selama 30 hari
        </label>
        <div id="f-ingat-h" class="help" style="margin-top: 0">Jangan centang di komputer bersama.</div>
      </div>
      <button type="submit" class="btn btn-primary a-utama" :aria-busy="busy">{{ busy ? 'Memeriksa…' : 'Verifikasi' }}</button>
    </form>
    <div class="flex flex-wrap gap-4">
      <button type="button" class="a-linkbtn" :disabled="jeda > 0 || mengirim" @click="kirimKode">
        {{ mengirim ? 'Mengirim…' : jeda > 0 ? `Kirim ulang kode (${jeda} detik)` : 'Kirim ulang kode' }}
      </button>
      <button type="button" class="a-linkbtn" @click="akunLain">Masuk dengan akun lain</button>
    </div>
  </AuthLayout>
</template>
