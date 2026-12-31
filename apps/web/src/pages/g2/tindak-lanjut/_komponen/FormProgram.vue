<script setup lang="ts">
/**
 * E14 · formulir program organisasi (US-38, US-33). Mulai dari temuan dasar, lalu bank saran temuan itu, rincian, dan
 * "Bagikan ke divisi". Manajemen: "Tetapkan dan bagikan" (juga untuk meninjau draf). Tim analis: "Kirim draf ke manajemen".
 */
import { computed, reactive, ref, watch } from 'vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import ErrorSummary from '@/components/ui/ErrorSummary.vue';
import { ApiError, post } from '@/lib/api';
import { useToast } from '@/stores/toast';
import type { DrafProgram, TemuanPilihan } from './status';


const props = defineProps<{
  open: boolean;
  mode: 'tetapkan' | 'draf';
  temuan: TemuanPilihan[];
  divisi: { id: string; nama: string }[];
  pjPilihan: { id: string; nama: string; jabatan: string | null }[];
  draf?: DrafProgram | null;
}>();
const emit = defineEmits<{ close: []; saved: [] }>();
const toast = useToast();
const modal = ref<InstanceType<typeof ModalDialog> | null>(null);

const f = reactive({ temuan: '', saran: '', nama: '', pjEmployeeId: '', tenggat: '', target: '', divisi: [] as string[] });
const dicoba = ref(false);
const server = ref<Record<string, string>>({});
const pesan = ref('');
const menyimpan = ref(false);
const awal = ref('');

const t = computed(() => props.temuan.find((x) => x.kode === f.temuan) ?? null);

function isiDariSaran(kunci: string) {
  const s = t.value?.saran.find((x) => x.kunci === kunci);
  f.saran = kunci;
  if (!s) return;
  f.nama = s.nama;
  f.target = s.target ?? '';
  f.divisi = s.divisiId.length ? [...s.divisiId] : props.divisi.map((d) => d.id);
}
function pilihTemuan(kode: string) {
  f.temuan = kode;
  const tm = props.temuan.find((x) => x.kode === kode);
  const s = tm?.saran.find((x) => !x.dipakai) ?? tm?.saran[0];
  if (s) isiDariSaran(s.kunci);
  else Object.assign(f, { saran: '', nama: '', target: '', divisi: props.divisi.map((d) => d.id) });
}

watch(
  () => props.open,
  (o) => {
    if (!o) return;
    dicoba.value = false;
    server.value = {};
    pesan.value = '';
    Object.assign(f, { temuan: '', saran: '', nama: '', pjEmployeeId: '', tenggat: '', target: '', divisi: [] });
    if (props.draf) {
      Object.assign(f, {
        temuan: props.draf.temuan?.kode ?? '',
        saran: props.draf.saran ?? '',
        nama: props.draf.nama,
        target: props.draf.target,
        divisi: props.draf.keikutsertaan.map((k) => k.unitId),
      });
    } else if (props.temuan[0]) pilihTemuan(props.temuan[0].kode);
    awal.value = JSON.stringify(f);
  },
);
const dirty = computed(() => JSON.stringify(f) !== awal.value);
const wajibLengkap = computed(() => props.mode === 'tetapkan');

const salah = computed(() => {
  const e: Record<string, string> = {};
  if (!f.temuan) e.temuan = 'Pilih temuan dasar.';
  if (f.nama.trim().length < 5) e.nama = 'Tulis nama program minimal 5 karakter.';
  if (wajibLengkap.value && !f.pjEmployeeId) e.pjEmployeeId = 'Pilih penanggung jawab.';
  if (wajibLengkap.value && !f.tenggat) e.tenggat = 'Isi tenggat program.';
  if (f.target.trim().length < 10) e.target = 'Tulis target minimal 10 karakter.';
  if (!f.divisi.length) e.divisi = 'Pilih minimal satu divisi.';
  return { ...e, ...server.value };
});
const tampil = computed(() => (dicoba.value ? salah.value : {}));
const LABEL = { temuan: 'Temuan dasar', nama: 'Nama program', pjEmployeeId: 'Penanggung jawab', tenggat: 'Tenggat', target: 'Target', divisi: 'Bagikan ke divisi', saran: 'Bank saran' };

const judul = computed(() => (props.mode === 'draf' ? 'Susun draf program organisasi' : 'Tetapkan program organisasi'));
const sub = computed(() =>
  props.mode === 'draf' ? 'Manajemen yang menetapkan. Draf belum terlihat oleh kepala divisi.' : props.draf ? props.draf.meta + '. Periksa, ubah bila perlu, lalu tetapkan.' : 'Mulai dari temuan, lalu pilih dari bank saran.',
);
const divHelp = computed(() =>
  props.mode === 'draf'
    ? 'Usulan divisi. Manajemen bisa mengubahnya saat menetapkan.'
    : `Divisi yang dipilih menerima tawaran: ikut, atau tidak ikut dengan alasan. Terpilih ${f.divisi.length} dari ${props.divisi.length}.`,
);
const foot = computed(() =>
  props.mode === 'draf'
    ? 'Draf tersimpan dengan nama Anda dan tampil di daftar manajemen sebagai "Draf tim analis".'
    : 'Penanggung jawab dan kepala divisi yang dipilih menerima email. Target dinilai pada ukur ulang.',
);

async function kirim() {
  dicoba.value = true;
  server.value = {};
  pesan.value = '';
  if (Object.keys(salah.value).length || menyimpan.value) return;
  menyimpan.value = true;
  const body = {
    temuan: f.temuan,
    saran: f.saran || null,
    nama: f.nama.trim(),
    pjEmployeeId: f.pjEmployeeId || null,
    target: f.target.trim(),
    tenggat: f.tenggat || null,
    divisi: f.divisi,
  };
  try {
    if (props.draf) await post(`/program/${props.draf.id}/tetapkan`, body);
    else await post('/program', body);
    toast.show(
      props.mode === 'draf'
        ? 'Draf terkirim ke manajemen. Draf belum terlihat oleh kepala divisi.'
        : `Program ditetapkan dan dibagikan. ${f.divisi.length} divisi menerima tawaran untuk ikut. Penanggung jawab menerima email.`,
    );
    emit('saved');
  } catch (e) {
    if (e instanceof ApiError) {
      server.value = e.fields;
      pesan.value = Object.keys(e.fields).length ? '' : e.message;
    } else pesan.value = 'Program belum tersimpan. Periksa koneksi, lalu coba lagi.';
  } finally {
    menyimpan.value = false;
  }
}
</script>

<template>
  <ModalDialog ref="modal" :open="open" :title="judul" :width="720" :dirty="dirty" @close="emit('close')">
    <p class="b2 muted m-0">{{ sub }}</p>
    <ErrorSummary v-if="dicoba && Object.keys(tampil).length" :fields="tampil" :labels="LABEL" />
    <p v-if="pesan" class="error-summary b2 m-0" role="alert">{{ pesan }}</p>

    <fieldset id="f-temuan" class="flex flex-col gap-2" style="border: 0; padding: 0; margin: 0">
      <legend class="h3 mb-2">1 · Temuan dasar</legend>
      <label v-for="o in temuan" :key="o.kode" class="pilihan" :class="{ 'pilihan-on': f.temuan === o.kode }">
        <input type="radio" name="temuan-program" class="check" :checked="f.temuan === o.kode" @change="pilihTemuan(o.kode)" />
        <span class="flex flex-col gap-1">
          <span class="b2s">{{ o.kode }} · {{ o.judul }}</span>
          <span class="b3 muted">Keyakinan: {{ o.keyakinan }}{{ o.dugaan ? ' · dugaan' : '' }}</span>
        </span>
      </label>
      <span v-if="tampil.temuan" class="error-text">{{ tampil.temuan }}</span>
      <div v-if="t?.dugaan" class="info flex gap-2" role="note">
        <i class="ri-information-line" aria-hidden="true" style="font-size: 20px"></i>Temuan ini dugaan. Sebaiknya dikonfirmasi lewat diskusi dengan tim terkait sebelum program ditetapkan.
      </div>
      <div v-if="t?.angka" class="section flex flex-col gap-1">
        <span class="b3 muted">Angka saat ini · hanya terlihat oleh manajemen dan tim analis di formulir ini</span>
        <span class="b2">{{ t.angka }}</span>
      </div>
    </fieldset>

    <fieldset v-if="t" id="f-saran" class="flex flex-col gap-2" style="border: 0; padding: 0; margin: 0">
      <legend class="h3 mb-2">2 · Pilih dari bank saran</legend>
      <p v-if="!t.saran.length" class="b2 muted m-0">Bank saran untuk temuan ini kosong. Tulis program Anda sendiri di bawah.</p>
      <label v-for="s in t.saran" :key="s.kunci" class="pilihan" :class="{ 'pilihan-on': f.saran === s.kunci }">
        <input type="radio" name="saran-program" class="check" :checked="f.saran === s.kunci" @change="isiDariSaran(s.kunci)" />
        <span class="flex flex-col gap-1">
          <span class="b2s flex flex-wrap items-center gap-2">{{ s.nama }}<span v-if="s.dipakai" class="pill pill-neutral"><i class="ri-check-double-line" aria-hidden="true"></i>Sudah dipakai</span></span>
          <span class="b3 muted">{{ s.uraian }}</span>
        </span>
      </label>
      <span class="help">Saran bisa diubah. Nama dan target di bawah terisi dari saran yang dipilih.</span>
    </fieldset>

    <fieldset class="flex flex-col gap-4" style="border: 0; padding: 0; margin: 0">
      <legend class="h3 mb-2">3 · Rincian program</legend>
      <div>
        <label class="label" for="f-nama">Nama program</label>
        <input id="f-nama" v-model="f.nama" class="field" :class="{ 'field-error': tampil.nama }" maxlength="90" :aria-invalid="!!tampil.nama" />
        <div v-if="tampil.nama" class="error-text">{{ tampil.nama }}</div>
      </div>
      <div class="grid gap-4" style="grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr))">
        <div>
          <label class="label" for="f-pjEmployeeId">Penanggung jawab{{ mode === 'draf' ? ' (boleh dikosongkan)' : '' }}</label>
          <select id="f-pjEmployeeId" v-model="f.pjEmployeeId" class="field" :class="{ 'field-error': tampil.pjEmployeeId }" :aria-invalid="!!tampil.pjEmployeeId">
            <option value="">Pilih penanggung jawab</option>
            <option v-for="p in pjPilihan" :key="p.id" :value="p.id">{{ p.nama }}{{ p.jabatan ? ` · ${p.jabatan}` : '' }}</option>
          </select>
          <div v-if="tampil.pjEmployeeId" class="error-text">{{ tampil.pjEmployeeId }}</div>
          <div class="help">Pemegang jabatan dari data pegawai.</div>
        </div>
        <div>
          <label class="label" for="f-tenggat">Tenggat{{ mode === 'draf' ? ' (boleh dikosongkan)' : '' }}</label>
          <input id="f-tenggat" v-model="f.tenggat" type="date" class="field" :class="{ 'field-error': tampil.tenggat }" :aria-invalid="!!tampil.tenggat" />
          <div v-if="tampil.tenggat" class="error-text">{{ tampil.tenggat }}</div>
          <div class="help">Sebaiknya sebelum ukur ulang.</div>
        </div>
      </div>
      <div>
        <label class="label" for="f-target">Target</label>
        <textarea id="f-target" v-model="f.target" class="field" rows="2" maxlength="240" :class="{ 'field-error': tampil.target }" :aria-invalid="!!tampil.target"></textarea>
        <div v-if="tampil.target" class="error-text">{{ tampil.target }}</div>
        <div class="help flex justify-between gap-3">
          <span>Tulis yang bisa diukur ulang. Hindari angka internal satu divisi bila dibagikan ke divisi lain.</span><span class="tnum">{{ f.target.trim().length }}/240</span>
        </div>
      </div>
    </fieldset>

    <fieldset id="f-divisi" class="flex flex-col gap-2" style="border: 0; padding: 0; margin: 0">
      <legend class="h3 mb-2">4 · Bagikan ke divisi</legend>
      <div class="grid gap-2" style="grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr))">
        <label v-for="d in divisi" :key="d.id" class="pilihan b2" :class="{ 'pilihan-on': f.divisi.includes(d.id) }">
          <input v-model="f.divisi" type="checkbox" class="check" :value="d.id" />{{ d.nama }}
        </label>
      </div>
      <span v-if="tampil.divisi" class="error-text">{{ tampil.divisi }}</span>
      <span class="help">{{ divHelp }}</span>
    </fieldset>
    <p class="b3 muted m-0">{{ foot }}</p>

    <template #actions>
      <button type="button" class="btn btn-secondary" style="min-height: 44px" @click="modal?.requestClose()">Batal</button>
      <button type="button" class="btn btn-primary" style="min-height: 44px" :disabled="menyimpan" @click="kirim">
        <i :class="mode === 'draf' ? 'ri-send-plane-line' : 'ri-check-line'" aria-hidden="true"></i>{{ menyimpan ? 'Menyimpan…' : mode === 'draf' ? 'Kirim draf ke manajemen' : 'Tetapkan dan bagikan' }}
      </button>
    </template>
  </ModalDialog>
</template>

<style scoped>
.pilihan { display: flex; align-items: flex-start; gap: 10px; min-height: 44px; padding: 10px 12px; border: 1px solid var(--line-grey); border-radius: var(--radius-field); background: var(--bg-light); cursor: pointer; }
.pilihan .check { margin-top: 2px; flex: none; }
.pilihan-on { border-color: var(--action); background: var(--action-soft); }
</style>
