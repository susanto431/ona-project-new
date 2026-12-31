<script setup lang="ts">
/**
 * E14 · Perbarui catatan tindak lanjut individu: status + catatan kemajuan (terenkripsi).
 * HR manager juga bisa menyalakan/mematikan "Bagikan ke atasan langsung". Atasan langsung hanya status + komentar.
 */
import { computed, reactive, ref, watch } from 'vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import ErrorSummary from '@/components/ui/ErrorSummary.vue';
import { ApiError, patch } from '@/lib/api';
import { useToast } from '@/stores/toast';
import { fmtTenggat, type StatusIndividu } from './status';

const props = defineProps<{
  open: boolean;
  sebagai: 'hr' | 'atasan';
  catatan: { id: string; label: string; jenisLabel: string; rencana: string; tenggat: string | null; status: StatusIndividu; bagikanAtasan?: boolean; atasan?: string | null } | null;
}>();
const emit = defineEmits<{ close: []; saved: [] }>();
const toast = useToast();
const modal = ref<InstanceType<typeof ModalDialog> | null>(null);
const f = reactive({ status: 'rencana' as StatusIndividu, kemajuan: '', bagikanAtasan: true });
const server = ref<Record<string, string>>({});
const pesan = ref('');
const menyimpan = ref(false);

watch(
  () => props.open,
  (o) => {
    if (!o || !props.catatan) return;
    Object.assign(f, { status: props.catatan.status, kemajuan: '', bagikanAtasan: !!props.catatan.bagikanAtasan });
    server.value = {};
    pesan.value = '';
  },
);
const dirty = computed(() => !!f.kemajuan.trim());
const STATUS = [
  { k: 'rencana', l: 'Rencana' },
  { k: 'berjalan', l: 'Berjalan' },
  { k: 'selesai', l: 'Selesai' },
] as const;

async function simpan() {
  if (!props.catatan || menyimpan.value) return;
  menyimpan.value = true;
  server.value = {};
  pesan.value = '';
  try {
    if (props.sebagai === 'hr') {
      await patch(`/hr/tindak-lanjut/${props.catatan.id}`, { status: f.status, kemajuan: f.kemajuan.trim() || null, bagikanAtasan: f.bagikanAtasan });
      const berubah = f.bagikanAtasan !== !!props.catatan.bagikanAtasan;
      toast.show(
        berubah
          ? f.bagikanAtasan
            ? `Tersimpan. Catatan ini sekarang dibagikan ke ${props.catatan.atasan ?? 'atasan langsung'}.`
            : 'Tersimpan. Catatan ini tidak lagi dibagikan ke atasan langsung.'
          : 'Tindak lanjut diperbarui. Penyimpanan ini tercatat di riwayat akses.',
      );
    } else {
      await patch(`/unit/tindak-lanjut-anggota/${props.catatan.id}`, { status: f.status, kemajuan: f.kemajuan.trim() || null });
      toast.show('Kemajuan tersimpan. Terlihat oleh HR manager dan tercatat di riwayat.');
    }
    emit('saved');
  } catch (e) {
    if (e instanceof ApiError) {
      server.value = e.fields;
      pesan.value = Object.keys(e.fields).length ? '' : e.message;
    } else pesan.value = 'Perubahan belum tersimpan. Periksa koneksi, lalu coba lagi.';
  } finally {
    menyimpan.value = false;
  }
}
</script>

<template>
  <ModalDialog ref="modal" :open="open" title="Perbarui kemajuan" :width="560" :dirty="dirty" @close="emit('close')">
    <div v-if="catatan" class="section flex flex-col gap-1">
      <span class="b2s">{{ catatan.label }} · {{ catatan.jenisLabel }}</span>
      <span class="b2">{{ catatan.rencana }}</span>
      <span class="b3 muted">Tenggat {{ fmtTenggat(catatan.tenggat) }}</span>
    </div>
    <ErrorSummary v-if="Object.keys(server).length" :fields="server" />
    <p v-if="pesan" class="error-summary b2 m-0" role="alert">{{ pesan }}</p>

    <fieldset class="flex flex-col gap-2" style="border: 0; padding: 0; margin: 0">
      <legend class="label">Status</legend>
      <div class="flex flex-wrap gap-2">
        <label v-for="s in STATUS" :key="s.k" class="pilihan b2" :class="{ 'pilihan-on': f.status === s.k }">
          <input v-model="f.status" type="radio" name="status-individu" :value="s.k" class="check" />{{ s.l }}
        </label>
      </div>
    </fieldset>
    <div>
      <label class="label" for="f-kemajuan-individu">{{ sebagai === 'atasan' ? 'Komentar atau kemajuan (boleh dikosongkan)' : 'Catatan kemajuan (boleh dikosongkan)' }}</label>
      <textarea id="f-kemajuan-individu" v-model="f.kemajuan" class="field" rows="3" maxlength="300"></textarea>
      <div class="help flex justify-between gap-3"><span>Tulis tanpa menyebut data jaringan.</span><span class="tnum">{{ f.kemajuan.trim().length }}/300</span></div>
    </div>
    <div v-if="sebagai === 'hr'" class="section flex flex-col gap-2">
      <label class="flex items-center gap-3 b2s" style="min-height: 44px">
        <input v-model="f.bagikanAtasan" type="checkbox" role="switch" class="toggle" :disabled="!catatan?.atasan" />
        Bagikan ke atasan langsung<template v-if="catatan?.atasan"> ({{ catatan.atasan }})</template>
      </label>
      <p class="b3 m-0">
        {{ catatan?.atasan ? 'Bila dimatikan, atasan tidak lagi melihat catatan ini.' : 'Divisi orang ini belum punya kepala divisi dengan akun, jadi catatan hanya terlihat oleh HR manager.' }}
      </p>
    </div>
    <p class="b3 muted m-0">
      {{ sebagai === 'atasan' ? 'Kemajuan dan komentar Anda terlihat oleh HR manager dan tercatat di riwayat. Untuk pengembangan, bukan penilaian kinerja.' : 'Penyimpanan tercatat di riwayat akses (E12).' }}
    </p>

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
