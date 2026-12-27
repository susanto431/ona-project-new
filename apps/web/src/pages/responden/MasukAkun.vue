<script setup lang="ts">
/** B1c · masuk responden dengan akun (cadangan, dibuka dari tautan masuk ?p=slug perusahaan) + pulihkan akun. */
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError, post } from '@/lib/api';
import RespFrame from './_komponen/RespFrame.vue';
import InfoLayar from './_komponen/InfoLayar.vue';
import { useSaya } from './_komponen/saya';

const route = useRoute();
const router = useRouter();
const { clear } = useSaya();
const p = computed(() => String(route.query.p ?? '').trim());
const layar = ref<'akun' | 'lupa' | 'lupa-terkirim'>('akun');

const user = ref('');
const sandi = ref('');
const lihat = ref(false);
const coba = ref(false);
const busy = ref(false);
const err = ref('');
const uK = computed(() => coba.value && user.value.trim() === '');
const pK = computed(() => coba.value && sandi.value === '');
const salah = ref(false);

async function masuk() {
  coba.value = true;
  err.value = '';
  salah.value = false;
  if (uK.value || pK.value) {
    err.value = 'Isi username dan kata sandi untuk masuk.';
    return;
  }
  if (busy.value) return;
  busy.value = true;
  try {
    await post('/r/masuk-akun', { p: p.value, username: user.value.trim(), password: sandi.value });
    try {
      localStorage.setItem('ona_p', p.value);
    } catch {
      /* penyimpanan lokal tidak wajib */
    }
    clear();
    await router.replace('/isi');
  } catch (e) {
    err.value = (e as Error).message;
    salah.value = e instanceof ApiError && e.code === 'login_failed';
    sandi.value = '';
    coba.value = false;
  } finally {
    busy.value = false;
  }
}

const kontak = ref('');
const cekK = ref(false);
const kErr = computed(() => cekK.value && kontak.value.trim() === '');
const lupaBusy = ref(false);
const lupaErr = ref('');
async function kirimLupa() {
  cekK.value = true;
  lupaErr.value = '';
  if (kErr.value || lupaBusy.value) return;
  lupaBusy.value = true;
  try {
    await post('/r/akun/lupa', { p: p.value, kontak: kontak.value.trim() });
    layar.value = 'lupa-terkirim';
  } catch (e) {
    lupaErr.value = (e as Error).message;
  } finally {
    lupaBusy.value = false;
  }
}
function keAkun() {
  layar.value = 'akun';
  cekK.value = false;
}
</script>

<template>
  <RespFrame v-if="!p" center>
    <InfoLayar
      icon="ri-link-unlink"
      tone="warn"
      title="Tautan masuk tidak lengkap"
      text="Buka tautan masuk yang dibagikan admin perusahaan Anda. Punya tautan pribadi dari email atau WhatsApp? Cukup buka tautan itu."
    />
  </RespFrame>

  <RespFrame v-else-if="layar === 'akun'">
    <div class="flex flex-col gap-2">
      <h1 class="h1">Masuk dengan akun</h1>
      <p class="r-b1 muted">Pakai cara ini hanya bila admin memberi Anda username dan kata sandi.</p>
    </div>
    <div v-if="err" role="alert" class="r-err"><i class="ri-error-warning-line" aria-hidden="true"></i><p class="b2">{{ err }}</p></div>
    <form class="flex flex-col gap-5" novalidate @submit.prevent="masuk">
      <div>
        <label class="label" for="b1-user">Username</label>
        <div class="r-pf">
          <i class="ri-user-line r-ico" aria-hidden="true"></i>
          <input id="b1-user" v-model="user" :class="['field', uK || salah ? 'field-error' : '']" type="text" autocomplete="username" autocapitalize="none" :aria-invalid="uK || salah" />
        </div>
        <p v-if="uK" class="error-text">Isi username Anda.</p>
      </div>
      <div>
        <label class="label" for="b1-pass">Kata sandi</label>
        <div class="r-pf">
          <i class="ri-lock-line r-ico" aria-hidden="true"></i>
          <input id="b1-pass" v-model="sandi" :class="['field', 'r-eyepad', pK || salah ? 'field-error' : '']" :type="lihat ? 'text' : 'password'" autocomplete="current-password" :aria-invalid="pK || salah" />
          <button type="button" class="r-eye" :aria-label="lihat ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'" :title="lihat ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'" @click="lihat = !lihat">
            <i :class="lihat ? 'ri-eye-off-line' : 'ri-eye-line'" aria-hidden="true"></i>
          </button>
        </div>
        <p v-if="pK" class="error-text">Isi kata sandi Anda.</p>
      </div>
      <button type="submit" class="sr-only" tabindex="-1">Masuk</button>
    </form>
    <div><button type="button" class="btn btn-ghost r-tap" style="padding-left: 0" @click="layar = 'lupa'">Lupa username atau kata sandi?</button></div>
    <p class="b2 muted">Punya tautan pribadi dari email atau WhatsApp? Cukup buka tautan itu, tidak perlu masuk di sini.</p>
    <template #kaki>
      <button type="button" class="btn btn-primary r-big r-full" :aria-busy="busy" @click="masuk">{{ busy ? 'Memproses…' : 'Masuk' }}</button>
    </template>
  </RespFrame>

  <RespFrame v-else-if="layar === 'lupa'">
    <div style="margin-top: -16px">
      <button type="button" class="btn btn-ghost r-tap" style="padding-left: 0" @click="keAkun"><i class="ri-arrow-left-s-line" aria-hidden="true"></i>Kembali</button>
    </div>
    <div class="flex flex-col gap-2">
      <h1 class="h1">Pulihkan akun</h1>
      <p class="r-b1 muted">Kami kirim username Anda ke email yang terdaftar dan meneruskan permintaan kata sandi baru ke admin perusahaan.</p>
    </div>
    <div v-if="kErr || lupaErr" role="alert" class="r-err">
      <i class="ri-error-warning-line" aria-hidden="true"></i><p class="b2">{{ lupaErr || 'Isi email atau nomor WhatsApp Anda.' }}</p>
    </div>
    <form novalidate @submit.prevent="kirimLupa">
      <label class="label" for="b1-kontak">Email atau nomor WhatsApp</label>
      <div class="r-pf">
        <i class="ri-mail-line r-ico" aria-hidden="true"></i>
        <input id="b1-kontak" v-model="kontak" :class="['field', kErr ? 'field-error' : '']" type="text" inputmode="email" autocomplete="email" :aria-invalid="kErr" />
      </div>
      <p class="help">Tidak punya email atau WhatsApp terdaftar? Minta admin perusahaan mengatur ulang kata sandi Anda.</p>
    </form>
    <template #kaki>
      <button type="button" class="btn btn-primary r-big r-full" :aria-busy="lupaBusy" @click="kirimLupa">{{ lupaBusy ? 'Mengirim…' : 'Kirim bantuan' }}</button>
    </template>
  </RespFrame>

  <RespFrame v-else center>
    <InfoLayar
      icon="ri-mail-line"
      tone="good"
      title="Periksa pesan Anda"
      text="Bila kontak itu terdaftar, kami sudah mengirim username Anda ke email tersebut dan meneruskan permintaan kata sandi baru ke admin perusahaan. Admin akan memberikan kata sandi baru langsung kepada Anda."
    />
    <template #kaki>
      <button type="button" class="btn btn-primary r-big r-full" @click="keAkun">Kembali ke halaman masuk</button>
    </template>
  </RespFrame>
</template>
