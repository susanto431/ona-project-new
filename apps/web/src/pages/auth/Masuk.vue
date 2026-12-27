<script setup lang="ts">
/** B6 · masuk pengguna platform (admin, kepala divisi, tim analis, HR manager). */
import { computed, nextTick, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuth } from '@/stores/auth';
import AuthLayout from './_komponen/AuthLayout.vue';
import { arahBerikut, lanjutAman } from './_komponen/arah';

const auth = useAuth();
const route = useRoute();
const router = useRouter();
const lanjut = computed(() => lanjutAman(route.query.lanjut));

const email = ref('');
const sandi = ref('');
const lihat = ref(false);
const ingat = ref(false);
const coba = ref(false);
const busy = ref(false);
const err = ref('');
const errBox = ref<HTMLElement | null>(null);
const eK = computed(() => coba.value && email.value.trim() === '');
const pK = computed(() => coba.value && sandi.value === '');
const gagal = ref(false);

async function masuk() {
  coba.value = true;
  err.value = '';
  gagal.value = false;
  if (eK.value || pK.value) {
    err.value = 'Isi email dan kata sandi untuk masuk.';
    await nextTick();
    errBox.value?.focus();
    return;
  }
  if (busy.value) return;
  busy.value = true;
  try {
    const me = await auth.login(email.value.trim(), sandi.value);
    await router.push(await arahBerikut(me, lanjut.value, auth.target));
  } catch (e) {
    err.value = (e as Error).message;
    gagal.value = true;
    sandi.value = '';
    coba.value = false;
    await nextTick();
    errBox.value?.focus();
  } finally {
    busy.value = false;
  }
}

onMounted(async () => {
  // Sudah masuk? Langsung ke langkah/beranda berikutnya.
  try {
    const me = await auth.load(true);
    if (me) await router.replace(await arahBerikut(me, lanjut.value, auth.target));
  } catch {
    /* tetap tampilkan formulir */
  }
});
</script>

<template>
  <AuthLayout>
    <div class="flex flex-col gap-2">
      <h1 class="h2">Masuk ke akun Anda</h1>
      <p class="b2 muted">Untuk admin, kepala divisi, tim analis, dan HR manager.</p>
    </div>
    <div v-if="err" ref="errBox" role="alert" tabindex="-1" class="error-summary flex gap-2 items-start">
      <i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--text-error); flex: none"></i>
      <p class="b2">{{ err }}</p>
    </div>
    <form class="flex flex-col gap-5" novalidate @submit.prevent="masuk">
      <div>
        <label class="label" for="f-email">Email</label>
        <div class="a-ff">
          <i class="ri-mail-line a-ico" aria-hidden="true"></i>
          <input
            id="f-email"
            v-model="email"
            :class="['field', eK || gagal ? 'field-error' : '']"
            type="email"
            autocomplete="username"
            placeholder="nama@perusahaan.co.id"
            :aria-invalid="eK || gagal"
            :aria-describedby="eK ? 'e-email' : undefined"
          />
        </div>
        <p v-if="eK" id="e-email" class="error-text">Isi email Anda.</p>
      </div>
      <div>
        <label class="label" for="f-password">Kata sandi</label>
        <div class="a-ff">
          <i class="ri-lock-line a-ico" aria-hidden="true"></i>
          <input
            id="f-password"
            v-model="sandi"
            :class="['field', 'a-eyepad', pK || gagal ? 'field-error' : '']"
            :type="lihat ? 'text' : 'password'"
            autocomplete="current-password"
            :aria-invalid="pK || gagal"
            :aria-describedby="pK ? 'e-password' : undefined"
          />
          <button type="button" class="a-eye" :aria-label="lihat ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'" :title="lihat ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'" @click="lihat = !lihat">
            <i :class="lihat ? 'ri-eye-off-line' : 'ri-eye-line'" aria-hidden="true"></i>
          </button>
        </div>
        <p v-if="pK" id="e-password" class="error-text">Isi kata sandi Anda.</p>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <label class="a-cek b2" style="align-items: center"><input v-model="ingat" type="checkbox" class="check" style="margin: 0" />Ingat saya di perangkat ini</label>
        <RouterLink to="/lupa-sandi" class="a-linkbtn">Lupa kata sandi?</RouterLink>
      </div>
      <button type="submit" class="btn btn-primary a-utama" :aria-busy="busy">{{ busy ? 'Memproses…' : 'Masuk' }}</button>
    </form>
    <div class="section flex gap-3 items-start">
      <i class="ri-information-line" aria-hidden="true" style="font-size: 20px; color: var(--text-black-secondary)"></i>
      <p class="b2">Mengisi survei? Buka tautan pribadi dari email atau WhatsApp Anda, juga bila Anda kepala divisi atau admin. Jawaban survei tidak diisi dari akun ini.</p>
    </div>
  </AuthLayout>
</template>
