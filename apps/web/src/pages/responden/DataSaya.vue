<script setup lang="ts">
/**
 * Data saya (B2 · data-saya): siapa yang bisa melihat jawaban dan ke mana menyampaikan keberatan.
 * Tarik persetujuan, salinan, dan hapus per orang dihapus (keputusan 27 Des 2026): jawaban memuat data rekan lain.
 */
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import LoadState from '@/components/ui/LoadState.vue';
import RespFrame from './_komponen/RespFrame.vue';
import InfoLayar from './_komponen/InfoLayar.vue';
import { tanggalPendek } from './_komponen/fmt';
import { useSaya } from './_komponen/saya';
import PermintaanAkses from './_komponen/PermintaanAkses.vue';
import { ApiError, post } from '@/lib/api';

const router = useRouter();
const { saya, error, noSession, load } = useSaya();

onMounted(async () => {
  await load();
});

const daftar = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} dan ${xs[xs.length - 1]}`);
// US-64: setuju / tidak setuju atas peran yang ditambahkan sesudah mengisi.
const busy = ref<string | null>(null);
const aksesErr = ref<Record<string, string>>({});
async function putuskan(id: string, setuju: boolean) {
  if (busy.value) return;
  busy.value = id;
  aksesErr.value = {};
  try {
    await post(`/r/akses/${id}`, { setuju });
    await load();
  } catch (e) {
    aksesErr.value = { [id]: e instanceof ApiError ? e.message : 'Jawaban belum tersimpan. Coba lagi.' };
  } finally {
    busy.value = null;
  }
}
const pic = computed(() => {
  const a = saya.value?.admin;
  return a ? `${a.name}${a.department ? ` (${a.department})` : ''}` : null;
});
</script>

<template>
  <RespFrame v-if="!saya" :center="!!noSession">
    <InfoLayar v-if="noSession" icon="ri-link-unlink" tone="warn" title="Buka tautan pribadi Anda" :text="noSession" />
    <LoadState v-else :loading="!error" :error="error" @retry="load" />
  </RespFrame>

  <RespFrame v-else :company="saya.companyName">
    <div class="flex flex-col gap-2">
      <h1 class="h1">Data saya</h1>
      <p class="r-b1 muted">
        <template v-if="saya.consent === 'agreed' && saya.consentAt">Anda membaca pemberitahuan {{ saya.consentVersion.split(' · ')[0] }} pada {{ tanggalPendek(saya.consentAt) }}.</template>
        <template v-else-if="saya.consent === 'none'">Anda belum membaca pemberitahuan survei ini.</template>
        <template v-else-if="saya.consent === 'declined'">Anda memilih tidak ikut survei ini.</template>
        <template v-else>Persetujuan Anda sudah ditarik.</template>
      </p>
    </div>
    <div class="flex flex-col" style="border-top: 1px solid var(--line-grey)">
      <div class="flex flex-col gap-1" style="padding: 16px 0; border-bottom: 1px solid var(--line-grey)">
        <span class="r-b1s">Yang bisa melihat nama dan pilihan Anda</span>
        <span class="b2">{{ daftar(saya.viewers) }}, sesuai pengaturan akses {{ saya.companyName }}.</span>
      </div>
      <div v-for="p in saya.permintaanAkses ?? []" :key="p.id" class="flex flex-col gap-2" style="padding: 16px 0; border-bottom: 1px solid var(--line-grey)">
        <span class="r-b1s">Permintaan persetujuan: {{ p.peran }}</span>
        <PermintaanAkses :peran="p.peran" :alasan="p.alasan" :diajukan="p.diajukan" :keputusan="p.keputusan" :busy="busy === p.id" :err="aksesErr[p.id]" @putuskan="(s) => putuskan(p.id, s)" />
      </div>
      <div class="flex flex-col gap-1" style="padding: 16px 0; border-bottom: 1px solid var(--line-grey)">
        <span class="r-b1s">Pertanyaan atau keberatan</span>
        <span class="b2">{{ pic ? `Hubungi PIC perusahaan: ${pic}.` : 'Hubungi PIC perusahaan Anda (bagian HR).' }}</span>
      </div>
    </div>

    <template #kaki>
      <button type="button" class="btn btn-primary r-big r-full" @click="router.push('/isi')">Kembali mengisi</button>
    </template>
  </RespFrame>
</template>
