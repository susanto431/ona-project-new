<script setup lang="ts">
/** B6 · pilih perusahaan dan peran (kartu per perusahaan/peran; peran yang butuh verifikasi dua langkah ditandai). */
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuth, type Choice } from '@/stores/auth';
import { ROLE_LABEL, fmtDateShort } from '@/lib/format';
import AuthLayout from './_komponen/AuthLayout.vue';
import { beranda, lanjutAman } from './_komponen/arah';

const auth = useAuth();
const route = useRoute();
const router = useRouter();
const lanjut = computed(() => lanjutAman(route.query.lanjut));
const choices = computed(() => auth.me?.choices ?? []);
const key = (c: Choice) => `${c.companyId}:${c.role}`;
const pilih = ref<string>(auth.me?.active ? key(auth.me.active) : choices.value[0] ? key(choices.value[0]) : '');
const terpilih = computed(() => choices.value.find((c) => key(c) === pilih.value) ?? null);
const busy = ref(false);
const err = ref('');
const firstName = computed(() => (auth.me?.user.name ?? '').split(/\s+/)[0]);

const info = (c: Choice) =>
  [
    `${ROLE_LABEL[c.role]}${c.isPartner ? ' (mitra)' : ''}`,
    c.unitName,
    c.expiresAt ? `akses berakhir ${fmtDateShort(c.expiresAt)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

async function buka() {
  const c = terpilih.value;
  err.value = '';
  if (!c) {
    err.value = 'Pilih salah satu perusahaan.';
    return;
  }
  if (busy.value) return;
  if (c.needsMfa && !auth.me?.mfa.passed) {
    await router.push({ path: '/masuk/verifikasi', query: lanjut.value ? { lanjut: lanjut.value } : {} });
    return;
  }
  busy.value = true;
  try {
    const me = await auth.select(c.companyId, c.role);
    await router.push(lanjut.value ?? (await beranda(me)) ?? '/');
  } catch (e) {
    err.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AuthLayout>
    <div class="flex flex-col gap-2">
      <h1 class="h2">Pilih perusahaan</h1>
      <p class="b2 muted">Halo, {{ firstName }}. Data tiap perusahaan terpisah. Anda bisa berpindah lewat menu di bagian atas.</p>
    </div>
    <div v-if="err" role="alert" class="error-summary flex gap-2 items-start">
      <i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--text-error); flex: none"></i>
      <p class="b2">{{ err }}</p>
    </div>
    <div role="radiogroup" aria-label="Perusahaan dan peran" class="flex flex-col gap-2">
      <button
        v-for="c in choices"
        :key="key(c)"
        type="button"
        role="radio"
        :aria-checked="pilih === key(c)"
        :class="['a-pt', pilih === key(c) ? 'a-pt-on' : '']"
        @click="pilih = key(c)"
      >
        <i class="ri-building-2-line" aria-hidden="true" style="font-size: 24px; color: var(--text-black-secondary)"></i>
        <span class="flex flex-col gap-1" style="flex: 1; min-width: 0">
          <span class="b2s">{{ c.companyName }}</span>
          <span class="b3 muted">{{ info(c) }}</span>
          <span v-if="c.needsMfa" class="pill pill-info" style="align-self: flex-start"><i class="ri-shield-keyhole-line" aria-hidden="true"></i>Dilindungi verifikasi dua langkah</span>
        </span>
        <i v-if="pilih === key(c)" class="ri-checkbox-circle-fill" aria-hidden="true" style="font-size: 20px; color: var(--action)"></i>
      </button>
      <p v-if="!choices.length" class="b2 muted">Akun Anda belum punya peran aktif. Hubungi admin perusahaan.</p>
    </div>
    <button type="button" class="btn btn-primary a-utama" :aria-busy="busy" @click="buka">
      {{ busy ? 'Membuka…' : terpilih ? `Buka ${terpilih.companyName}` : 'Buka' }}
    </button>
  </AuthLayout>
</template>
