<script setup lang="ts">
/** B6 · verifikasi dua langkah: pasang aplikasi pembuat kode (QR + kunci manual) → kode cadangan sekali tampil; atau masukkan kode. */
import { computed, nextTick, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError, post } from '@/lib/api';
import { useAuth, type Me } from '@/stores/auth';
import AuthLayout from './_komponen/AuthLayout.vue';
import { arahBerikut, lanjutAman } from './_komponen/arah';

const auth = useAuth();
const route = useRoute();
const router = useRouter();
const lanjut = computed(() => lanjutAman(route.query.lanjut));

const mode = computed<'setup' | 'verify'>(() => (auth.me?.next === 'mfa_setup' ? 'setup' : 'verify'));
const layar = ref<'kode' | 'cadangan'>('kode');
const setup = ref<{ qr: string; manualKey: string; devCode?: string } | null>(null);
const setupErr = ref('');
const kode = ref('');
const pakaiCadangan = ref(false);
const err = ref('');
const terkunci = ref(false);
const busy = ref(false);
const codes = ref<string[]>([]);
const after = ref<Me | null>(null);
const errBox = ref<HTMLElement | null>(null);
const panjang = computed(() => (pakaiCadangan.value ? 8 : 6));
/** Batas ketik dilonggarkan agar kode yang ditempel dengan tanda hubung/spasi ("2535-6238") tidak terpotong; onKode membuang selain angka. */
const batasKetik = computed(() => panjang.value + 4);
/** Kode uji lokal saat masuk ulang (hanya bila alat pengembang aktif di server). */
const devCodeVerify = computed(() => (auth.me?.mfa as { devCode?: string } | undefined)?.devCode ?? null);

async function loadSetup() {
  setupErr.value = '';
  try {
    setup.value = await post('/auth/mfa/setup');
  } catch (e) {
    setupErr.value = (e as Error).message;
  }
}
onMounted(() => {
  if (mode.value === 'setup') void loadSetup();
});

function onKode(e: Event) {
  const v = (e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, panjang.value);
  kode.value = v;
  (e.target as HTMLInputElement).value = v;
}

async function kirim() {
  err.value = '';
  if (kode.value.length !== panjang.value) {
    err.value = pakaiCadangan.value ? 'Isi 8 angka kode cadangan.' : 'Isi 6 angka dari aplikasi pembuat kode.';
    await nextTick();
    errBox.value?.focus();
    return;
  }
  if (busy.value) return;
  busy.value = true;
  try {
    const r = await post<Me & { backupCodes?: string[] }>('/auth/mfa/verify', { code: kode.value });
    const { backupCodes, ...me } = r;
    if (backupCodes?.length) {
      codes.value = backupCodes;
      after.value = me as Me;
      layar.value = 'cadangan';
      return;
    }
    auth.set(me as Me);
    await router.push(await arahBerikut(me as Me, lanjut.value, auth.target));
  } catch (e) {
    terkunci.value = e instanceof ApiError && e.status === 429;
    err.value = terkunci.value ? 'Terlalu banyak percobaan. Coba lagi dalam 15 menit, atau pakai kode cadangan.' : (e as Error).message;
    kode.value = '';
    await nextTick();
    errBox.value?.focus();
  } finally {
    busy.value = false;
  }
}

const fmtCode = (c: string) => `${c.slice(0, 4)}-${c.slice(4)}`;
function unduh() {
  const text = `Kode cadangan ONA (${auth.me?.user.email ?? ''})\nSetiap kode hanya bisa dipakai sekali.\n\n${codes.value.map(fmtCode).join('\n')}\n`;
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'kode-cadangan-ona.txt';
  a.click();
  URL.revokeObjectURL(url);
}
async function selesai() {
  const me = after.value!;
  auth.set(me);
  await router.push(await arahBerikut(me, lanjut.value, auth.target));
}
function gantiCadangan() {
  pakaiCadangan.value = !pakaiCadangan.value;
  kode.value = '';
  err.value = '';
}
async function akunLain() {
  await auth.logout();
  await router.push('/masuk');
}
</script>

<template>
  <AuthLayout>
    <!-- Kode cadangan (sekali tampil) -->
    <template v-if="layar === 'cadangan'">
      <div class="flex flex-col gap-2">
        <span class="b3s muted">Langkah 2 dari 2</span>
        <h1 class="h2">Simpan kode cadangan</h1>
        <p class="b2 muted">Pakai salah satu kode ini bila ponsel Anda hilang. Setiap kode hanya bisa dipakai sekali. Kode ini hanya ditampilkan sekarang.</p>
      </div>
      <div class="section" style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 24px; padding: 16px">
        <span v-for="c in codes" :key="c" class="b2s tnum">{{ fmtCode(c) }}</span>
      </div>
      <button type="button" class="btn btn-secondary" style="min-height: 44px" @click="unduh"><i class="ri-download-2-line" aria-hidden="true"></i>Unduh kode (.txt)</button>
      <button type="button" class="btn btn-primary a-utama" @click="selesai">Saya sudah menyimpan kode</button>
    </template>

    <!-- Pasang (pertama kali) -->
    <template v-else-if="mode === 'setup'">
      <div class="flex flex-col gap-2">
        <span class="b3s muted">Langkah 1 dari 2</span>
        <h1 class="h2">Pasang verifikasi dua langkah</h1>
        <p class="b2 muted">Akun ini perlu kode kedua dari ponsel setiap kali masuk. Pakai aplikasi pembuat kode (autentikator), misalnya Google Authenticator.</p>
      </div>
      <div v-if="setupErr" role="alert" class="error-summary flex flex-col gap-2 items-start">
        <p class="b2">{{ setupErr }}</p>
        <button type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" @click="loadSetup">Coba lagi</button>
      </div>
      <div class="flex items-center gap-4">
        <img v-if="setup" :src="setup.qr" alt="Kode QR untuk dipindai aplikasi pembuat kode" width="132" height="132" style="flex: none; border: 1px solid var(--line-grey); border-radius: 8px" />
        <div v-else class="skeleton" style="width: 132px; height: 132px; flex: none" aria-hidden="true"></div>
        <ol class="b2 flex flex-col" style="margin: 0; padding-left: 20px; gap: 6px; list-style: decimal">
          <li>Buka aplikasi di ponsel</li>
          <li>Pindai kode QR ini</li>
          <li>Ketik 6 angka yang muncul</li>
        </ol>
      </div>
      <p v-if="setup" class="b3 muted">
        Tidak bisa memindai? Ketik kunci ini di aplikasi:
        <span class="b3s" style="color: var(--text-black); letter-spacing: 1px; word-break: break-all">{{ setup.manualKey }}</span>
      </p>
      <p v-if="setup?.devCode" class="b3 pill pill-info" style="align-self: flex-start">Kode uji lokal: {{ setup.devCode }}</p>
      <div v-if="err" ref="errBox" role="alert" tabindex="-1" class="error-summary flex gap-2 items-start">
        <i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--text-error); flex: none"></i>
        <p class="b2">{{ err }}</p>
      </div>
      <form class="flex flex-col gap-5" novalidate @submit.prevent="kirim">
        <div>
          <label class="label" for="f-code">Kode 6 angka</label>
          <input id="f-code" :value="kode" :class="['field', 'a-kode', err ? 'field-error' : '']" type="text" inputmode="numeric" autocomplete="one-time-code" :maxlength="batasKetik" :aria-invalid="!!err" @input="onKode" />
        </div>
        <button type="submit" class="btn btn-primary a-utama" :aria-busy="busy">{{ busy ? 'Memeriksa…' : 'Lanjut' }}</button>
      </form>
    </template>

    <!-- Verifikasi (masuk berikutnya) -->
    <template v-else>
      <div class="flex flex-col gap-2">
        <h1 class="h2">Masukkan kode verifikasi</h1>
        <p class="b2 muted">
          {{ pakaiCadangan ? 'Ketik salah satu kode cadangan 8 angka yang Anda simpan.' : 'Buka aplikasi pembuat kode di ponsel Anda, lalu ketik 6 angka yang tampil.' }}
        </p>
      </div>
      <p v-if="devCodeVerify && !pakaiCadangan" class="b3 pill pill-info" style="align-self: flex-start">Kode uji lokal: {{ devCodeVerify }}</p>
      <div v-if="err" ref="errBox" role="alert" tabindex="-1" class="error-summary flex gap-2 items-start">
        <i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--text-error); flex: none"></i>
        <p class="b2">{{ err }}</p>
      </div>
      <form class="flex flex-col gap-5" novalidate @submit.prevent="kirim">
        <div>
          <label class="label" for="f-code">{{ pakaiCadangan ? 'Kode cadangan (8 angka)' : 'Kode 6 angka' }}</label>
          <input
            id="f-code"
            :value="kode"
            :class="['field', 'a-kode', err && !terkunci ? 'field-error' : '']"
            type="text"
            inputmode="numeric"
            autocomplete="one-time-code"
            :maxlength="batasKetik"
            :aria-invalid="!!err"
            @input="onKode"
          />
          <p v-if="!pakaiCadangan" class="help">Kode berganti setiap 30 detik.</p>
        </div>
        <button type="submit" class="btn btn-primary a-utama" :aria-busy="busy">{{ busy ? 'Memeriksa…' : 'Verifikasi' }}</button>
      </form>
      <div class="flex flex-wrap gap-4">
        <button type="button" class="a-linkbtn" @click="gantiCadangan">{{ pakaiCadangan ? 'Pakai kode dari aplikasi' : 'Pakai kode cadangan' }}</button>
        <button type="button" class="a-linkbtn" @click="akunLain">Masuk dengan akun lain</button>
      </div>
    </template>
  </AuthLayout>
</template>
