<script setup lang="ts">
/**
 * MVP-A4c · US-74 aturan ubah dan hapus jadwal untuk ukur ulang (keputusan K5 dan A2, 31 Des 2026).
 * Bawaan: sama dengan survei pertama. "Atur terpisah" hanya bisa memperketat; aturan "selalu berlaku" tidak bisa dilonggarkan.
 */
import { computed, reactive, ref, watch } from 'vue';
import { ApiError, post } from '@/lib/api';
import Notice from '@/pages/admin/_komponen/Notice.vue';
import type { AturanJadwal } from './jadwal';

export type AturanUkurUlang = AturanJadwal & { terpisah: boolean; bisaDiatur: boolean };

const props = defineProps<{ aturan: AturanUkurUlang; sebutan: string }>();
const emit = defineEmits<{ tersimpan: [data: unknown] }>();

const f = reactive({ terpisah: false, majukanTutup: true, hapusSaatBerjalan: true, emailBawaan: true });
const pesan = ref('');
const tersimpan = ref('');
const proses = ref(false);
watch(
  () => props.aturan,
  (a) => Object.assign(f, { terpisah: a.terpisah, majukanTutup: a.majukanTutup, hapusSaatBerjalan: a.hapusSaatBerjalan, emailBawaan: a.emailBawaan }),
  { immediate: true },
);
watch(f, () => {
  tersimpan.value = '';
  pesan.value = '';
});
const berubah = computed(
  () =>
    f.terpisah !== props.aturan.terpisah ||
    (f.terpisah && (f.majukanTutup !== props.aturan.majukanTutup || f.hapusSaatBerjalan !== props.aturan.hapusSaatBerjalan || f.emailBawaan !== props.aturan.emailBawaan)),
);

async function simpan() {
  pesan.value = '';
  proses.value = true;
  try {
    const terpisah = f.terpisah;
    const r = await post('/admin/ukur-ulang/aturan-jadwal', terpisah ? { ...f } : { terpisah: false });
    emit('tersimpan', r);
    tersimpan.value = terpisah ? 'Ukur ulang memakai aturan terpisah.' : 'Ukur ulang memakai aturan survei pertama.';
  } catch (e) {
    pesan.value = e instanceof ApiError ? e.message : 'Aturan belum tersimpan. Coba lagi.';
  } finally {
    proses.value = false;
  }
}
</script>

<template>
  <section id="e15-aturan" class="card flex flex-col gap-4" aria-labelledby="e15-aturan-h">
    <h2 id="e15-aturan-h" class="h2">Aturan ubah dan hapus jadwal</h2>
    <Notice v-if="tersimpan" kind="good"><span><span class="b2s">Aturan tersimpan.</span> {{ tersimpan }} Tercatat di riwayat perubahan.</span></Notice>
    <Notice v-if="pesan" kind="alert"><span>{{ pesan }}</span></Notice>
    <fieldset class="m-0 p-0 flex flex-col gap-2" style="border: 0" :disabled="!aturan.bisaDiatur">
      <legend class="b2s" style="padding: 0; margin-bottom: 8px">Aturan untuk {{ sebutan }}</legend>
      <label class="section flex items-start gap-3" style="cursor: pointer" :style="!f.terpisah ? 'border-color: var(--action); background: var(--action-soft)' : ''">
        <input v-model="f.terpisah" class="check" type="radio" name="e15-aturan" :value="false" style="margin-top: 2px; flex: none" />
        <span class="flex flex-col gap-1">
          <span class="b2s">Sama dengan survei pertama (bawaan)</span>
          <span class="b3 muted">Saat berjalan, tanggal tutup bisa dimajukan atau dimundurkan. Jadwal bisa dihapus selama belum ada peserta yang mulai mengisi.</span>
        </span>
      </label>
      <label class="section flex items-start gap-3" style="cursor: pointer" :style="f.terpisah ? 'border-color: var(--action); background: var(--action-soft)' : ''">
        <input v-model="f.terpisah" class="check" type="radio" name="e15-aturan" :value="true" style="margin-top: 2px; flex: none" />
        <span class="b2s">Atur terpisah untuk ukur ulang ini</span>
      </label>
      <div v-if="f.terpisah" class="section flex flex-col gap-3">
        <label class="b2 flex items-start gap-3">
          <input v-model="f.majukanTutup" class="check" type="checkbox" style="margin-top: 2px; flex: none" />
          <span>Tanggal tutup boleh dimajukan saat survei berjalan</span>
        </label>
        <label class="b2 flex items-start gap-3">
          <input v-model="f.hapusSaatBerjalan" class="check" type="checkbox" style="margin-top: 2px; flex: none" />
          <span>Jadwal boleh dihapus saat berjalan bila belum ada peserta yang mulai mengisi</span>
        </label>
        <label class="b2 flex items-start gap-3">
          <input v-model="f.emailBawaan" class="check" type="checkbox" style="margin-top: 2px; flex: none" />
          <span>Email pemberitahuan ke peserta tercentang di jendela Ubah dan Hapus</span>
        </label>
        <p class="help m-0">
          Selalu berlaku: tanggal dibuka terkunci setelah survei dibuka, jadwal yang sudah diisi peserta tidak bisa dihapus, dan jadwal yang sudah ditutup tidak bisa diubah.
        </p>
      </div>
    </fieldset>
    <div v-if="aturan.bisaDiatur" class="flex justify-end">
      <button class="btn btn-secondary" type="button" :aria-disabled="!berubah" @click="berubah && simpan()">
        <i class="ri-check-line" aria-hidden="true"></i>{{ proses ? 'Menyimpan…' : 'Simpan aturan' }}
      </button>
    </div>
    <p v-else class="b3 muted m-0">Pengumpulan ukur ulang sudah ditutup. Aturan tidak bisa diubah lagi.</p>
  </section>
</template>
