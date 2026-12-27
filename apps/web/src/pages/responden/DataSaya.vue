<script setup lang="ts">
/** Data saya (B2 · hak data): salinan jawaban dikirim langsung ke responden, tarik persetujuan sendiri. */
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { post } from '@/lib/api';
import LoadState from '@/components/ui/LoadState.vue';
import RespFrame from './_komponen/RespFrame.vue';
import InfoLayar from './_komponen/InfoLayar.vue';
import Lembar from './_komponen/Lembar.vue';
import { tanggalPendek } from './_komponen/fmt';
import { useSaya } from './_komponen/saya';

type Ringkas = { no: number; code: string; text: string; status: 'unanswered' | 'none' | 'picked'; count: number; names: string[]; hidden: boolean };
const router = useRouter();
const { saya, error, noSession, load } = useSaya();
const salinan = ref<{ sent: boolean; to?: string; summary?: Ringkas[] } | null>(null);
const busy = ref<'' | 'salinan' | 'tarik'>('');
const err = ref('');
const tarikOpen = ref(false);
const ditarik = ref(false);

onMounted(async () => {
  await load();
});

async function minta() {
  if (busy.value) return;
  busy.value = 'salinan';
  err.value = '';
  try {
    salinan.value = await post('/r/data/salinan');
  } catch (e) {
    err.value = (e as Error).message;
  } finally {
    busy.value = '';
  }
}
async function tarik() {
  if (busy.value) return;
  busy.value = 'tarik';
  err.value = '';
  try {
    await post('/r/data/tarik', { confirm: true });
    tarikOpen.value = false;
    ditarik.value = true;
    await load();
  } catch (e) {
    err.value = (e as Error).message;
    tarikOpen.value = false;
  } finally {
    busy.value = '';
  }
}
const jawabText = (r: Ringkas) =>
  r.status === 'unanswered' ? 'Belum dijawab' : r.status === 'none' ? 'Tidak ada yang sesuai' : r.hidden ? `${r.count} rekan dipilih` : r.names.join(', ');
</script>

<template>
  <RespFrame v-if="!saya" :center="!!noSession">
    <InfoLayar v-if="noSession" icon="ri-link-unlink" tone="warn" title="Buka tautan pribadi Anda" :text="noSession" />
    <LoadState v-else :loading="!error" :error="error" @retry="load" />
  </RespFrame>

  <RespFrame v-else-if="ditarik" :company="saya.companyName" center>
    <InfoLayar
      icon="ri-checkbox-circle-line"
      title="Persetujuan Anda sudah ditarik"
      text="Jawaban Anda sudah dihapus dan tidak dipakai dalam analisis. Anda tidak akan menerima pengingat lagi. Anda boleh menutup halaman ini."
    />
  </RespFrame>

  <RespFrame v-else :company="saya.companyName">
    <div class="flex flex-col gap-2">
      <h1 class="h1">Data saya</h1>
      <p class="r-b1 muted">
        <template v-if="saya.consent === 'agreed' && saya.consentAt">Anda menyetujui lembar {{ saya.consentVersion.split(' · ')[0] }} pada {{ tanggalPendek(saya.consentAt) }}.</template>
        <template v-else-if="saya.consent === 'none'">Anda belum menyetujui lembar persetujuan.</template>
        <template v-else-if="saya.consent === 'declined'">Anda memilih tidak ikut survei ini.</template>
        <template v-else>Persetujuan Anda sudah ditarik.</template>
      </p>
    </div>
    <div v-if="err" role="alert" class="r-err"><i class="ri-error-warning-line" aria-hidden="true"></i><p class="b2">{{ err }}</p></div>
    <div class="flex flex-col" style="border-top: 1px solid var(--line-grey)">
      <div class="flex items-center gap-3" style="padding: 16px 0; border-bottom: 1px solid var(--line-grey)">
        <div class="flex flex-col gap-1" style="flex: 1">
          <span class="r-b1s">Minta salinan jawaban</span>
          <span class="b2 muted">{{ saya.hasEmail ? 'Dikirim sistem langsung ke email Anda.' : 'Ditampilkan di layar ini.' }}</span>
        </div>
        <button type="button" class="btn btn-secondary r-tap" :aria-busy="busy === 'salinan'" @click="minta">{{ busy === 'salinan' ? 'Memproses…' : 'Minta' }}</button>
      </div>
      <div v-if="saya.consent === 'agreed'" class="flex items-center gap-3" style="padding: 16px 0; border-bottom: 1px solid var(--line-grey)">
        <div class="flex flex-col gap-1" style="flex: 1">
          <span class="r-b1s">Tarik persetujuan</span>
          <span class="b2 muted">Jawaban Anda dihapus dan tidak dipakai dalam analisis.</span>
        </div>
        <button type="button" class="btn btn-secondary r-tap" style="color: var(--status-alert-text)" @click="tarikOpen = true">Tarik</button>
      </div>
    </div>

    <div v-if="salinan?.sent" role="status" class="section flex gap-2 items-start" style="padding: 12px 16px">
      <i class="ri-checkbox-circle-line" aria-hidden="true" style="font-size: 20px; color: var(--status-good-text)"></i>
      <p class="b2">Salinan sudah dikirim ke email Anda ({{ salinan.to }}).</p>
    </div>
    <section v-else-if="salinan?.summary" class="flex flex-col gap-2" aria-labelledby="ds-salinan">
      <h2 id="ds-salinan" class="r-b1s r-p0">Salinan jawaban Anda</h2>
      <ol style="list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--line-grey)">
        <li v-for="r in salinan.summary" :key="r.code" class="flex flex-col gap-1" style="padding: 12px 0; border-bottom: 1px solid var(--line-grey)">
          <span class="b3 muted">Pertanyaan {{ r.no }}</span>
          <span class="b2">{{ r.text }}</span>
          <span class="b2s">{{ jawabText(r) }}</span>
        </li>
      </ol>
    </section>

    <p class="b2 muted">Admin hanya melihat bahwa ada permintaan, bukan isinya.</p>

    <template #kaki>
      <button type="button" class="btn btn-primary r-big r-full" @click="router.push('/isi')">Kembali mengisi</button>
    </template>
  </RespFrame>

  <Lembar :open="tarikOpen" title="Tarik persetujuan?" plain @close="tarikOpen = false">
    <p class="r-b1 r-p0">Semua jawaban Anda dihapus dan tidak bisa dikembalikan. Anda tidak menerima pengingat lagi.</p>
    <div class="flex flex-col gap-2">
      <button type="button" class="btn btn-danger r-big" :aria-busy="busy === 'tarik'" @click="tarik">{{ busy === 'tarik' ? 'Memproses…' : 'Tarik dan hapus jawaban' }}</button>
      <button type="button" class="btn btn-secondary r-big" @click="tarikOpen = false">Batal</button>
    </div>
  </Lembar>
</template>
