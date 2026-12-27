<script setup lang="ts">
/** B6 · ganti kata sandi (wajib saat kata sandi awal / diatur admin). */
import { computed, nextTick, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError, post } from '@/lib/api';
import { useAuth, type Me } from '@/stores/auth';
import ErrorSummary from '@/components/ui/ErrorSummary.vue';
import AuthLayout from './_komponen/AuthLayout.vue';
import { arahBerikut, lanjutAman } from './_komponen/arah';

const auth = useAuth();
const route = useRoute();
const router = useRouter();
const lanjut = computed(() => lanjutAman(route.query.lanjut));

const current = ref('');
const password = ref('');
const lihat = ref(false);
const busy = ref(false);
const msg = ref('');
const fields = ref<Record<string, string>>({});
const pjg = computed(() => password.value.length >= 10);
const campur = computed(() => /[A-Za-z]/.test(password.value) && /\d/.test(password.value));
const LABELS = { current: 'Kata sandi saat ini', password: 'Kata sandi baru' };

async function simpan() {
  const f: Record<string, string> = {};
  if (!current.value) f.current = 'Isi kata sandi saat ini.';
  if (!pjg.value || !campur.value) f.password = 'Minimal 10 karakter, ada huruf dan angka.';
  fields.value = f;
  msg.value = '';
  if (Object.keys(f).length) {
    msg.value = 'Periksa isian yang ditandai.';
    await nextTick();
    (document.querySelector('.error-summary') as HTMLElement | null)?.focus();
    return;
  }
  if (busy.value) return;
  busy.value = true;
  try {
    const me = await post<Me>('/auth/password', { current: current.value, password: password.value });
    auth.set(me);
    await router.push(await arahBerikut(me, lanjut.value, auth.target));
  } catch (e) {
    msg.value = (e as Error).message;
    if (e instanceof ApiError) {
      fields.value = e.code === 'reauth_failed' ? { current: 'Kata sandi saat ini salah.' } : e.fields;
    }
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AuthLayout>
    <div class="flex flex-col gap-2">
      <h1 class="h2">Ganti kata sandi</h1>
      <p class="b2 muted">Kata sandi Anda perlu diganti sebelum melanjutkan. Pilih kata sandi yang hanya Anda ketahui.</p>
    </div>
    <ErrorSummary :message="msg" :fields="fields" :labels="LABELS" />
    <form class="flex flex-col gap-5" novalidate @submit.prevent="simpan">
      <div>
        <label class="label" for="f-current">Kata sandi saat ini</label>
        <div class="a-ff">
          <i class="ri-lock-line a-ico" aria-hidden="true"></i>
          <input id="f-current" v-model="current" :class="['field', fields.current ? 'field-error' : '']" type="password" autocomplete="current-password" :aria-invalid="!!fields.current" />
        </div>
        <p v-if="fields.current" class="error-text">{{ fields.current }}</p>
      </div>
      <div>
        <label class="label" for="f-password">Kata sandi baru</label>
        <div class="a-ff">
          <i class="ri-lock-password-line a-ico" aria-hidden="true"></i>
          <input
            id="f-password"
            v-model="password"
            :class="['field', 'a-eyepad', fields.password ? 'field-error' : '']"
            :type="lihat ? 'text' : 'password'"
            autocomplete="new-password"
            aria-describedby="syarat-sandi"
            :aria-invalid="!!fields.password"
          />
          <button type="button" class="a-eye" :aria-label="lihat ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'" @click="lihat = !lihat">
            <i :class="lihat ? 'ri-eye-off-line' : 'ri-eye-line'" aria-hidden="true"></i>
          </button>
        </div>
        <p v-if="fields.password" class="error-text">{{ fields.password }}</p>
      </div>
      <ul id="syarat-sandi" class="flex flex-col gap-2" style="list-style: none; margin: 0; padding: 0" aria-label="Syarat kata sandi">
        <li v-for="r in [{ ok: pjg, t: 'Minimal 10 karakter' }, { ok: campur, t: 'Ada huruf dan angka' }]" :key="r.t" class="flex gap-2 items-center">
          <i :class="r.ok ? 'ri-checkbox-circle-line' : 'ri-checkbox-blank-circle-line'" aria-hidden="true" :style="{ fontSize: '20px', color: r.ok ? 'var(--status-good-text)' : 'var(--text-black-secondary)' }"></i>
          <span class="b2">{{ r.t }}</span>
        </li>
      </ul>
      <button type="submit" class="btn btn-primary a-utama" :aria-busy="busy">{{ busy ? 'Menyimpan…' : 'Simpan dan lanjut' }}</button>
    </form>
  </AuthLayout>
</template>
