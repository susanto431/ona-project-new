<script setup lang="ts">
/** E14 · "Perbarui kemajuan" program (penanggung jawab, kepala divisi untuk program divisinya, manajemen). */
import { computed, reactive, ref, watch } from 'vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import ErrorSummary from '@/components/ui/ErrorSummary.vue';
import { ApiError, post } from '@/lib/api';
import { useToast } from '@/stores/toast';
import { fmtTenggat } from './status';

const props = defineProps<{
  open: boolean;
  program: { id: string; nama: string; status: 'rencana' | 'berjalan' | 'selesai'; persen: number; tenggat: string | null; kemajuan: string } | null;
}>();
const emit = defineEmits<{ close: []; saved: [] }>();
const toast = useToast();
const modal = ref<InstanceType<typeof ModalDialog> | null>(null);

const f = reactive({ status: 'rencana' as 'rencana' | 'berjalan' | 'selesai', kemajuan: '', persen: '' as string | number, tenggat: '', alasan: '' });
const dicoba = ref(false);
const server = ref<Record<string, string>>({});
const pesan = ref('');
const menyimpan = ref(false);

watch(
  () => props.open,
  (o) => {
    if (!o || !props.program) return;
    Object.assign(f, { status: props.program.status, kemajuan: '', persen: props.program.persen || '', tenggat: '', alasan: '' });
    dicoba.value = false;
    server.value = {};
    pesan.value = '';
  },
);
const ubahTenggat = computed(() => !!f.tenggat && f.tenggat !== props.program?.tenggat);
const salah = computed(() => {
  const e: Record<string, string> = {};
  if (!f.kemajuan.trim()) e.kemajuan = 'Tulis kemajuan singkat.';
  const p = f.persen === '' ? null : Number(f.persen);
  if (p !== null && (!Number.isInteger(p) || p < 0 || p > 100)) e.persen = 'Isi angka 0–100.';
  if (ubahTenggat.value && f.alasan.trim().length < 10) e.alasan = 'Wajib bila tenggat diubah, minimal 10 karakter.';
  return { ...e, ...server.value };
});
const tampil = computed(() => (dicoba.value ? salah.value : {}));
const dirty = computed(() => !!(f.kemajuan.trim() || f.tenggat || f.alasan.trim()));

const STATUS = [
  { k: 'rencana', l: 'Belum mulai' },
  { k: 'berjalan', l: 'Berjalan' },
  { k: 'selesai', l: 'Selesai' },
] as const;

async function simpan() {
  dicoba.value = true;
  server.value = {};
  pesan.value = '';
  if (Object.keys(salah.value).length || !props.program || menyimpan.value) return;
  menyimpan.value = true;
  try {
    await post(`/program/${props.program.id}/kemajuan`, {
      status: f.status,
      kemajuan: f.kemajuan.trim(),
      persen: f.persen === '' ? null : Number(f.persen),
      tenggat: ubahTenggat.value ? f.tenggat : null,
      alasan: ubahTenggat.value ? f.alasan.trim() : null,
    });
    toast.show('Kemajuan tersimpan. Terlihat oleh manajemen dan tim analis.');
    emit('saved');
  } catch (e) {
    if (e instanceof ApiError) {
      server.value = e.fields;
      pesan.value = Object.keys(e.fields).length ? '' : e.message;
    } else pesan.value = 'Kemajuan belum tersimpan. Periksa koneksi, lalu coba lagi.';
  } finally {
    menyimpan.value = false;
  }
}
</script>

<template>
  <ModalDialog ref="modal" :open="open" title="Perbarui kemajuan" :width="560" :dirty="dirty" @close="emit('close')">
    <p v-if="program" class="b2s m-0">{{ program.nama }}</p>
    <ErrorSummary v-if="dicoba && Object.keys(tampil).length" :fields="tampil" />
    <p v-if="pesan" class="error-summary b2 m-0" role="alert">{{ pesan }}</p>

    <fieldset class="flex flex-col gap-2" style="border: 0; padding: 0; margin: 0">
      <legend class="label">Status</legend>
      <div class="flex flex-wrap gap-2">
        <label v-for="s in STATUS" :key="s.k" class="pilihan b2" :class="{ 'pilihan-on': f.status === s.k }">
          <input v-model="f.status" type="radio" name="status-program" :value="s.k" class="check" />{{ s.l }}
        </label>
      </div>
      <span class="help">"Terlambat" diberikan otomatis bila tenggat lewat dan belum Selesai.</span>
    </fieldset>

    <div>
      <label class="label" for="f-kemajuan">Kemajuan</label>
      <input id="f-kemajuan" v-model="f.kemajuan" class="field" :class="{ 'field-error': tampil.kemajuan }" maxlength="90" :aria-invalid="!!tampil.kemajuan" placeholder="Contoh: Forum 2 dari 5 terlaksana" />
      <div v-if="tampil.kemajuan" class="error-text">{{ tampil.kemajuan }}</div>
      <div v-if="program?.kemajuan" class="help">Sebelumnya: {{ program.kemajuan }}</div>
    </div>
    <div>
      <label class="label" for="f-persen">Perkiraan kemajuan (%), boleh dikosongkan</label>
      <input id="f-persen" v-model="f.persen" type="number" min="0" max="100" step="1" inputmode="numeric" class="field" style="max-width: 160px" :class="{ 'field-error': tampil.persen }" :aria-invalid="!!tampil.persen" />
      <div v-if="tampil.persen" class="error-text">{{ tampil.persen }}</div>
    </div>
    <div class="grid gap-4" style="grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr))">
      <div>
        <label class="label" for="f-tenggat-baru">Tenggat baru (bila perlu)</label>
        <input id="f-tenggat-baru" v-model="f.tenggat" type="date" class="field" />
        <div class="help">Sekarang: {{ fmtTenggat(program?.tenggat) }}</div>
      </div>
      <div v-if="ubahTenggat">
        <label class="label" for="f-alasan">Alasan ubah tenggat</label>
        <input id="f-alasan" v-model="f.alasan" class="field" :class="{ 'field-error': tampil.alasan }" maxlength="160" :aria-invalid="!!tampil.alasan" />
        <div v-if="tampil.alasan" class="error-text">{{ tampil.alasan }}</div>
      </div>
    </div>
    <p class="b3 muted m-0">Pembaruan terlihat oleh manajemen dan tim analis, dan tercatat dengan nama Anda.</p>

    <template #actions>
      <button type="button" class="btn btn-secondary" style="min-height: 44px" @click="modal?.requestClose()">Batal</button>
      <button type="button" class="btn btn-primary" style="min-height: 44px" :disabled="menyimpan" @click="simpan">
        <i class="ri-save-line" aria-hidden="true"></i>{{ menyimpan ? 'Menyimpan…' : 'Simpan kemajuan' }}
      </button>
    </template>
  </ModalDialog>
</template>

<style scoped>
.pilihan { display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 8px 12px; border: 1px solid var(--line-grey); border-radius: var(--radius-field); background: var(--bg-light); cursor: pointer; }
.pilihan-on { border-color: var(--action); background: var(--action-soft); }
</style>
