<script setup lang="ts">
/** B6 · setujui syarat & ketentuan + pemrosesan data (dua centang wajib, terpisah). */
import { computed, nextTick, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { post } from '@/lib/api';
import { useAuth, type Me } from '@/stores/auth';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import AuthLayout from './_komponen/AuthLayout.vue';
import { arahBerikut, lanjutAman } from './_komponen/arah';

const auth = useAuth();
const route = useRoute();
const router = useRouter();
const lanjut = computed(() => lanjutAman(route.query.lanjut));
const versi = computed(() => auth.me?.termsVersion ?? 'v1.1 · 27 Des 2026');

const c1 = ref(false);
const c2 = ref(false);
const cek = ref(false);
const busy = ref(false);
const err = ref('');
const errBox = ref<HTMLElement | null>(null);
const dok = ref<null | 'sk' | 'kp' | 'pd'>(null);

const DOKS = {
  sk: {
    judul: 'Syarat & ketentuan',
    isi: [
      'Capture Network dipakai untuk menyiapkan, menjalankan, dan memantau survei jaringan kerja di perusahaan Anda.',
      'Akun bersifat pribadi. Jangan bagikan kata sandi atau kode verifikasi kepada siapa pun.',
      'Gunakan data hanya untuk keperluan pekerjaan sesuai peran Anda. Setiap perubahan penting tercatat di riwayat perubahan.',
    ],
  },
  kp: {
    judul: 'Kebijakan privasi',
    isi: [
      'Kami menyimpan nama, email, peran, dan riwayat masuk Anda untuk menjalankan layanan ini.',
      'Nama dan pilihan responden hanya dibuka oleh tim analis dan HR manager untuk keperluan analisis. Admin hanya melihat status pengisian; kepala divisi hanya melihat persentase divisinya.',
      'Data disimpan di penyedia hosting platform.',
    ],
  },
  pd: {
    judul: 'Persetujuan pemrosesan data pribadi',
    isi: [
      'Data pribadi Anda diproses untuk menjalankan layanan Capture Network sesuai UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi.',
      'Anda dapat meminta salinan, perbaikan, atau penghapusan data melalui admin perusahaan Anda.',
    ],
  },
} as const;

async function setuju() {
  cek.value = true;
  err.value = '';
  if (!(c1.value && c2.value)) {
    err.value = 'Centang dua persetujuan wajib untuk melanjutkan.';
    await nextTick();
    errBox.value?.focus();
    return;
  }
  if (busy.value) return;
  busy.value = true;
  try {
    const me = await post<Me>('/auth/terms', { terms: true, dataProcessing: true });
    auth.set(me);
    await router.push(await arahBerikut(me, lanjut.value, auth.target));
  } catch (e) {
    err.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
const cls = (on: boolean) => ['a-cek', cek.value && !on ? 'a-cek-err' : ''];
</script>

<template>
  <AuthLayout>
    <div class="flex flex-col gap-2">
      <h1 class="h2">Sebelum mulai</h1>
      <p class="b2 muted">Setujui dokumen berikut. Ini diminta saat pertama masuk dan setiap kali dokumennya berubah.</p>
    </div>
    <div style="border-top: 1px solid var(--line-grey)">
      <div v-for="(d, k) in DOKS" :key="k" class="a-dok">
        <i class="ri-file-list-3-line" aria-hidden="true" style="font-size: 20px; color: var(--text-black-secondary)"></i>
        <span class="flex flex-col" style="flex: 1; min-width: 0">
          <span class="b2s">{{ d.judul }}</span>
          <span class="b3 muted">{{ versi }}{{ k === 'pd' ? ' · UU No. 27/2022' : '' }}</span>
        </span>
        <button type="button" class="a-linkbtn" @click="dok = k">Baca</button>
      </div>
    </div>
    <div v-if="err" ref="errBox" role="alert" tabindex="-1" class="error-summary flex gap-2 items-start">
      <i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--text-error); flex: none"></i>
      <p class="b2">{{ err }}</p>
    </div>
    <label :class="cls(c1)">
      <input v-model="c1" type="checkbox" class="check" />
      <span class="flex flex-col"><span class="b2s">Saya menyetujui Syarat &amp; ketentuan dan Kebijakan privasi</span><span :class="cek && !c1 ? 'error-text' : 'b3 muted'" style="margin: 0">Wajib</span></span>
    </label>
    <label :class="cls(c2)">
      <input v-model="c2" type="checkbox" class="check" />
      <span class="flex flex-col"><span class="b2s">Saya setuju data pribadi saya diproses untuk menjalankan layanan ini</span><span :class="cek && !c2 ? 'error-text' : 'b3 muted'" style="margin: 0">Wajib</span></span>
    </label>
    <button type="button" class="btn btn-primary a-utama" :aria-busy="busy" @click="setuju">{{ busy ? 'Menyimpan…' : 'Setuju dan lanjut' }}</button>

    <ModalDialog :open="dok !== null" :title="dok ? DOKS[dok].judul : ''" @close="dok = null">
      <p class="b3 muted" style="margin: 0">Versi {{ versi }}</p>
      <p v-for="(t, i) in dok ? DOKS[dok].isi : []" :key="i" class="b2" style="margin: 0">{{ t }}</p>
      <template #actions><button type="button" class="btn btn-primary" @click="dok = null">Tutup</button></template>
    </ModalDialog>
  </AuthLayout>
</template>
