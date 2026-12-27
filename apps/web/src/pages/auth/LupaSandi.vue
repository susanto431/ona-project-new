<script setup lang="ts">
/** B6 · lupa kata sandi (respons identik apa pun emailnya). */
import { computed, ref } from 'vue';
import { post } from '@/lib/api';
import AuthLayout from './_komponen/AuthLayout.vue';

const email = ref('');
const cek = ref(false);
const busy = ref(false);
const err = ref('');
const terkirim = ref(false);
const kosong = computed(() => cek.value && email.value.trim() === '');

async function kirim() {
  cek.value = true;
  err.value = '';
  if (kosong.value || busy.value) return;
  busy.value = true;
  try {
    await post('/auth/forgot', { email: email.value.trim() });
    terkirim.value = true;
  } catch (e) {
    err.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AuthLayout>
    <template v-if="!terkirim">
      <div>
        <RouterLink to="/masuk" class="btn btn-ghost btn-sm" style="padding-left: 0; min-height: 44px"><i class="ri-arrow-left-s-line" aria-hidden="true"></i>Kembali ke halaman masuk</RouterLink>
      </div>
      <div class="flex flex-col gap-2">
        <h1 class="h2">Lupa kata sandi</h1>
        <p class="b2 muted">Kami kirim tautan untuk membuat kata sandi baru ke email akun Anda.</p>
      </div>
      <div v-if="kosong || err" role="alert" class="error-summary flex gap-2 items-start">
        <i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--text-error); flex: none"></i>
        <p class="b2">{{ err || 'Isi email akun Anda.' }}</p>
      </div>
      <form class="flex flex-col gap-5" novalidate @submit.prevent="kirim">
        <div>
          <label class="label" for="f-email">Email</label>
          <div class="a-ff">
            <i class="ri-mail-line a-ico" aria-hidden="true"></i>
            <input id="f-email" v-model="email" :class="['field', kosong ? 'field-error' : '']" type="email" autocomplete="username" :aria-invalid="kosong" />
          </div>
          <p v-if="kosong" class="error-text">Isi email akun Anda.</p>
        </div>
        <button type="submit" class="btn btn-primary a-utama" :aria-busy="busy">{{ busy ? 'Mengirim…' : 'Kirim tautan' }}</button>
      </form>
    </template>
    <template v-else>
      <div class="a-round"><i class="ri-mail-line" aria-hidden="true"></i></div>
      <div class="flex flex-col gap-2" role="status">
        <h1 class="h2">Periksa email Anda</h1>
        <p class="b2">Bila email itu terdaftar, kami sudah mengirim tautan untuk membuat kata sandi baru. Tautan berlaku 15 menit dan hanya bisa dipakai sekali.</p>
      </div>
      <RouterLink to="/masuk" class="btn btn-primary a-utama">Kembali ke halaman masuk</RouterLink>
    </template>
  </AuthLayout>
</template>
