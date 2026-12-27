<script setup lang="ts">
/** B6 · atur ulang kata sandi dari tautan email (juga undangan pengguna baru: ?undangan=1 → "Buat kata sandi"). */
import { computed, nextTick, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ApiError, post } from '@/lib/api';
import AuthLayout from './_komponen/AuthLayout.vue';

const route = useRoute();
const token = computed(() => String(route.query.t ?? ''));
const undangan = computed(() => route.query.undangan === '1');
const judul = computed(() => (undangan.value ? 'Buat kata sandi' : 'Atur ulang kata sandi'));

const password = ref('');
const lihat = ref(false);
const cek = ref(false);
const busy = ref(false);
const err = ref('');
const invalid = ref(false);
const selesai = ref(false);
const errBox = ref<HTMLElement | null>(null);
const pjg = computed(() => password.value.length >= 10);
const campur = computed(() => /[A-Za-z]/.test(password.value) && /\d/.test(password.value));
const fieldErr = computed(() => cek.value && !(pjg.value && campur.value));

// Cek tautan saat halaman dibuka: tautan lama (mis. undangan yang sudah dikirim ulang) langsung dinyatakan tidak berlaku.
const sudahTidakBerlaku = ref(false);
onMounted(async () => {
  if (!token.value) return;
  try {
    const r = await post<{ valid: boolean }>('/auth/reset/cek', { token: token.value });
    sudahTidakBerlaku.value = !r.valid;
  } catch (e) {
    sudahTidakBerlaku.value = e instanceof ApiError && e.code === 'validation';
  }
});

async function simpan() {
  cek.value = true;
  err.value = '';
  if (fieldErr.value) {
    err.value = 'Kata sandi belum memenuhi syarat di bawah.';
    await nextTick();
    errBox.value?.focus();
    return;
  }
  if (busy.value) return;
  busy.value = true;
  try {
    await post('/auth/reset', { token: token.value, password: password.value });
    selesai.value = true;
  } catch (e) {
    err.value = (e as Error).message;
    invalid.value = e instanceof ApiError && (e.code === 'reset_invalid' || (e.code === 'validation' && !!e.fields.token));
    if (invalid.value) err.value = 'Tautan ini sudah tidak berlaku. Minta tautan baru.';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AuthLayout>
    <template v-if="!token">
      <div class="flex flex-col gap-2">
        <h1 class="h2">{{ judul }}</h1>
        <p class="b2">Tautan tidak lengkap. Buka lagi tautan dari email Anda, atau minta tautan baru.</p>
      </div>
      <RouterLink to="/lupa-sandi" class="btn btn-primary a-utama">Minta tautan baru</RouterLink>
    </template>
    <template v-else-if="sudahTidakBerlaku && !selesai">
      <div class="flex flex-col gap-2" role="alert">
        <h1 class="h2">Tautan ini sudah tidak berlaku</h1>
        <p class="b2">
          {{
            undangan
              ? 'Tautan undangan ini sudah diganti atau kedaluwarsa. Minta admin perusahaan mengirim ulang undangan, atau minta tautan atur ulang kata sandi.'
              : 'Tautan atur ulang hanya berlaku 15 menit dan sekali pakai. Minta tautan baru.'
          }}
        </p>
      </div>
      <RouterLink to="/lupa-sandi" class="btn btn-primary a-utama">Minta tautan baru</RouterLink>
    </template>
    <template v-else-if="selesai">
      <div class="a-round"><i class="ri-checkbox-circle-line" aria-hidden="true"></i></div>
      <div class="flex flex-col gap-2" role="status">
        <h1 class="h2">Kata sandi tersimpan</h1>
        <p class="b2">Kata sandi baru Anda sudah tersimpan. Silakan masuk.</p>
      </div>
      <RouterLink to="/masuk" class="btn btn-primary a-utama">Masuk</RouterLink>
    </template>
    <template v-else>
      <div class="flex flex-col gap-2">
        <h1 class="h2">{{ judul }}</h1>
        <p class="b2 muted">{{ undangan ? 'Anda diundang ke Capture Network. Buat kata sandi untuk akun Anda.' : 'Buat kata sandi baru untuk akun Anda.' }}</p>
      </div>
      <div v-if="err" ref="errBox" role="alert" tabindex="-1" class="error-summary flex flex-col gap-2 items-start">
        <p class="b2 flex gap-2 items-start"><i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--text-error); flex: none"></i>{{ err }}</p>
        <RouterLink v-if="invalid" to="/lupa-sandi" class="link b2">Minta tautan baru</RouterLink>
      </div>
      <form class="flex flex-col gap-5" novalidate @submit.prevent="simpan">
        <div>
          <label class="label" for="f-password">Kata sandi baru</label>
          <div class="a-ff">
            <i class="ri-lock-password-line a-ico" aria-hidden="true"></i>
            <input
              id="f-password"
              v-model="password"
              :class="['field', 'a-eyepad', fieldErr ? 'field-error' : '']"
              :type="lihat ? 'text' : 'password'"
              autocomplete="new-password"
              aria-describedby="syarat-sandi"
              :aria-invalid="fieldErr"
            />
            <button type="button" class="a-eye" :aria-label="lihat ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'" @click="lihat = !lihat">
              <i :class="lihat ? 'ri-eye-off-line' : 'ri-eye-line'" aria-hidden="true"></i>
            </button>
          </div>
          <p v-if="fieldErr" class="error-text">Kata sandi belum memenuhi syarat di bawah.</p>
        </div>
        <ul id="syarat-sandi" class="flex flex-col gap-2" style="list-style: none; margin: 0; padding: 0" aria-label="Syarat kata sandi">
          <li v-for="r in [{ ok: pjg, t: 'Minimal 10 karakter' }, { ok: campur, t: 'Ada huruf dan angka' }]" :key="r.t" class="flex gap-2 items-center">
            <i :class="r.ok ? 'ri-checkbox-circle-line' : 'ri-checkbox-blank-circle-line'" aria-hidden="true" :style="{ fontSize: '20px', color: r.ok ? 'var(--status-good-text)' : 'var(--text-black-secondary)' }"></i>
            <span class="b2">{{ r.t }}</span>
          </li>
        </ul>
        <button type="submit" class="btn btn-primary a-utama" :aria-busy="busy">{{ busy ? 'Menyimpan…' : 'Simpan kata sandi' }}</button>
      </form>
    </template>
  </AuthLayout>
</template>
