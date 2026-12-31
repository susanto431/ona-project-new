<script setup lang="ts">
/**
 * E14 · "Tambah tindak lanjut" (HR manager). Dibuka dari baris orang di E10. Rencana disimpan terenkripsi.
 * Bawaan: dibagikan ke atasan langsung (keputusan PO 29 Des); HR bisa mematikan per catatan.
 */
import { computed, reactive, ref, watch } from 'vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import ErrorSummary from '@/components/ui/ErrorSummary.vue';
import { ApiError, post } from '@/lib/api';
import { useAuth } from '@/stores/auth';
import { useToast } from '@/stores/toast';
import { JENIS_INDIVIDU } from './status';

const props = defineProps<{
  open: boolean;
  peserta: { id: string; kode: string; divisi: string; nama?: string; pola?: string; atasan: string | null } | null;
}>();
const emit = defineEmits<{ close: []; saved: [] }>();
const auth = useAuth();
const toast = useToast();

const kosong = () => ({ jenis: '', rencana: '', penanggungJawab: `${auth.me?.user.name ?? ''} · HR manager`, tenggat: '', bagikanAtasan: true });
const f = reactive(kosong());
const dicoba = ref(false);
const server = ref<Record<string, string>>({});
const pesan = ref('');
const menyimpan = ref(false);
const modal = ref<InstanceType<typeof ModalDialog> | null>(null);

watch(
  () => props.open,
  (o) => {
    if (!o) return;
    Object.assign(f, kosong());
    dicoba.value = false;
    server.value = {};
    pesan.value = '';
  },
);

const salah = computed(() => {
  const e: Record<string, string> = {};
  if (!f.jenis) e.jenis = 'Pilih jenis tindak lanjut.';
  if (f.rencana.trim().length < 10) e.rencana = 'Tulis rencana minimal 10 karakter.';
  if (!f.penanggungJawab.trim()) e.penanggungJawab = 'Isi penanggung jawab.';
  if (!f.tenggat) e.tenggat = 'Isi tenggat.';
  return { ...e, ...server.value };
});
const tampilSalah = computed(() => (dicoba.value ? salah.value : {}));
const dirty = computed(() => !!(f.jenis || f.rencana.trim() || f.tenggat));

async function simpan() {
  dicoba.value = true;
  server.value = {};
  pesan.value = '';
  if (Object.keys(salah.value).length || !props.peserta || menyimpan.value) return;
  menyimpan.value = true;
  try {
    const r = await post<{ id: string; dibagikanKe: string | null; tanpaAtasan: boolean }>('/hr/tindak-lanjut', {
      employeeId: props.peserta.id,
      jenis: f.jenis,
      rencana: f.rencana.trim(),
      penanggungJawab: f.penanggungJawab.trim(),
      tenggat: f.tenggat,
      bagikanAtasan: f.bagikanAtasan,
    });
    toast.show(
      r.dibagikanKe
        ? `Tindak lanjut tersimpan. Dibagikan ke ${r.dibagikanKe} sebagai atasan langsung. Penyimpanan ini tercatat di riwayat akses.`
        : 'Tindak lanjut tersimpan. Hanya terlihat oleh HR manager. Penyimpanan ini tercatat di riwayat akses.',
    );
    emit('saved');
  } catch (e) {
    if (e instanceof ApiError) {
      server.value = e.fields;
      pesan.value = Object.keys(e.fields).length ? '' : e.message;
    } else pesan.value = 'Tindak lanjut belum tersimpan. Periksa koneksi, lalu coba lagi.';
  } finally {
    menyimpan.value = false;
  }
}
</script>

<template>
  <ModalDialog ref="modal" :open="open" title="Tambah tindak lanjut" :width="600" :dirty="dirty" @close="emit('close')">
    <p class="b2 muted m-0">Dibuka dari baris orang di data dengan identitas peserta. Untuk pengembangan, bukan penilaian kinerja.</p>
    <ErrorSummary v-if="dicoba && Object.keys(tampilSalah).length" :fields="tampilSalah" />
    <p v-if="pesan" class="error-summary b2 m-0" role="alert">{{ pesan }}</p>

    <div v-if="peserta" class="section flex flex-col gap-1">
      <span class="b3 muted">Peserta</span>
      <span class="b2s">{{ peserta.kode }} · {{ peserta.divisi }}<template v-if="peserta.nama"> · {{ peserta.nama }}</template></span>
      <span v-if="peserta.pola" class="b3 muted">{{ peserta.pola }}</span>
    </div>

    <fieldset id="f-jenis" class="flex flex-col gap-2" style="border: 0; padding: 0; margin: 0">
      <legend class="label">Jenis tindak lanjut</legend>
      <div class="grid gap-2" style="grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr))">
        <label v-for="j in JENIS_INDIVIDU" :key="j.kunci" class="pilihan b2" :class="{ 'pilihan-on': f.jenis === j.kunci }">
          <input v-model="f.jenis" type="radio" name="jenis-tl" :value="j.kunci" class="check" />{{ j.label }}
        </label>
      </div>
      <span v-if="tampilSalah.jenis" class="error-text">{{ tampilSalah.jenis }}</span>
    </fieldset>

    <div>
      <label class="label" for="f-rencana">Rencana singkat</label>
      <textarea id="f-rencana" v-model="f.rencana" class="field" :class="{ 'field-error': tampilSalah.rencana }" rows="3" maxlength="200" :aria-invalid="!!tampilSalah.rencana" aria-describedby="rencana-help"></textarea>
      <div v-if="tampilSalah.rencana" class="error-text">{{ tampilSalah.rencana }}</div>
      <div id="rencana-help" class="help flex justify-between gap-3"><span>Tulis rencana tanpa menyebut data jaringan.</span><span class="tnum">{{ f.rencana.trim().length }}/200</span></div>
    </div>

    <div class="grid gap-4" style="grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr))">
      <div>
        <label class="label" for="f-penanggungJawab">Penanggung jawab</label>
        <input id="f-penanggungJawab" v-model="f.penanggungJawab" class="field" :class="{ 'field-error': tampilSalah.penanggungJawab }" maxlength="80" :aria-invalid="!!tampilSalah.penanggungJawab" />
        <div v-if="tampilSalah.penanggungJawab" class="error-text">{{ tampilSalah.penanggungJawab }}</div>
      </div>
      <div>
        <label class="label" for="f-tenggat">Tenggat</label>
        <input id="f-tenggat" v-model="f.tenggat" type="date" class="field" :class="{ 'field-error': tampilSalah.tenggat }" :aria-invalid="!!tampilSalah.tenggat" />
        <div v-if="tampilSalah.tenggat" class="error-text">{{ tampilSalah.tenggat }}</div>
      </div>
    </div>

    <div class="section flex flex-col gap-2">
      <label class="flex items-center gap-3 b2s" style="min-height: 44px">
        <input v-model="f.bagikanAtasan" type="checkbox" role="switch" class="toggle" :disabled="!peserta?.atasan" />
        Bagikan ke atasan langsung<template v-if="peserta?.atasan"> ({{ peserta.atasan }})</template>
      </label>
      <p v-if="peserta?.atasan" class="b3 m-0">
        Bawaan menyala, supaya tindak lanjut dijalankan bersama atasan. Atasan melihat jenis, rencana, penanggung jawab, tenggat, dan status, lalu bisa memperbarui
        kemajuan. Atasan tidak melihat data jaringan, jadi jangan tulis siapa memilih siapa atau angka di rencana.
      </p>
      <p v-else class="b3 m-0">Divisi orang ini belum punya kepala divisi dengan akun di Capture Network, jadi catatan ini hanya terlihat oleh HR manager.</p>
    </div>
    <p class="b3 muted m-0">Untuk pengembangan, bukan penilaian kinerja. Tidak bisa diunduh. Penyimpanan tercatat di riwayat akses (E12).</p>

    <template #actions>
      <button type="button" class="btn btn-secondary" style="min-height: 44px" @click="modal?.requestClose()">Batal</button>
      <button type="button" class="btn btn-primary" style="min-height: 44px" :disabled="menyimpan" @click="simpan">
        <i class="ri-save-line" aria-hidden="true"></i>{{ menyimpan ? 'Menyimpan…' : 'Simpan tindak lanjut' }}
      </button>
    </template>
  </ModalDialog>
</template>

<style scoped>
.pilihan { display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 8px 12px; border: 1px solid var(--line-grey); border-radius: var(--radius-field); background: var(--bg-light); cursor: pointer; }
.pilihan-on { border-color: var(--action); background: var(--action-soft); }
</style>
