<script setup lang="ts">
/** Dikeluarkan dari survei (A2 dan A4): daftar + keluarkan pegawai + undang kembali. */
import { computed, onMounted, ref } from 'vue';
import { del, get, post } from '@/lib/api';
import { fmtDateShort } from '@/lib/format';
import { useToast } from '@/stores/toast';
import { errFields, errMsg } from './useLoad';

type Emp = { id: string; code: string; name: string; division: string };
type Item = { employeeId: string; code: string; name: string; division: string; reasonLabel: string; reason: string; note: string | null; by: string | null; at: string };

const props = withDefaults(defineProps<{ employees: Emp[]; idPrefix: string; headingLevel?: 'h2' | 'h3'; showHeader?: boolean }>(), { headingLevel: 'h2', showHeader: true });
const emit = defineEmits<{ changed: [] }>();
const toast = useToast();

const items = ref<Item[]>([]);
const editable = ref(false);
const loadErr = ref<string | null>(null);
async function load() {
  loadErr.value = null;
  try {
    const r = await get<{ editable: boolean; items: Item[] }>('/admin/jadwal/dikeluarkan');
    items.value = r.items;
    editable.value = r.editable;
  } catch (e) {
    loadErr.value = errMsg(e);
  }
}
onMounted(load);

const open = ref(false);
const q = ref('');
const pick = ref<Emp | null>(null);
const reason = ref('');
const note = ref('');
const tried = ref(false);
const saving = ref(false);
const serverErr = ref<Record<string, string>>({});
const formErr = ref('');

const words = (t: string) => t.toLowerCase().split(/[\s.\-_/]+/).filter(Boolean);
const sug = computed(() => {
  const qs = words(q.value);
  if (!qs.length) return [];
  const ex = new Set(items.value.map((x) => x.employeeId));
  return props.employees
    .filter((p) => !ex.has(p.id))
    .filter((p) => {
      const ws = [...words(p.name), ...words(p.code)];
      return qs.every((w) => ws.some((x) => x.startsWith(w)));
    })
    .slice(0, 6);
});
const needNote = computed(() => reason.value === 'other' && !note.value.trim());
const errs = computed(() => ({
  employee: (tried.value && !pick.value ? 'Pilih pegawai dari daftar.' : '') || serverErr.value.employeeId || '',
  reason: (tried.value && !reason.value ? 'Alasan wajib dipilih.' : '') || serverErr.value.reason || '',
  note: (tried.value && needNote.value ? 'Keterangan wajib untuk "Lainnya".' : '') || serverErr.value.note || '',
}));

function start() {
  open.value = true;
  q.value = '';
  pick.value = null;
  reason.value = '';
  note.value = '';
  tried.value = false;
  serverErr.value = {};
  formErr.value = '';
}
async function submit() {
  tried.value = true;
  serverErr.value = {};
  formErr.value = '';
  if (!pick.value || !reason.value || needNote.value) return;
  saving.value = true;
  try {
    const r = await post<{ editable: boolean; items: Item[] }>('/admin/jadwal/dikeluarkan', {
      employeeId: pick.value.id,
      reason: reason.value,
      note: reason.value === 'other' ? note.value.trim() : null,
    });
    items.value = r.items;
    toast.show(`${pick.value.name} dikeluarkan dari survei. Tetap bisa dipilih sebagai rekan.`);
    open.value = false;
    emit('changed');
  } catch (e) {
    serverErr.value = errFields(e);
    formErr.value = errMsg(e);
  } finally {
    saving.value = false;
  }
}
const busy = ref<string | null>(null);
async function include(x: Item) {
  busy.value = x.employeeId;
  try {
    const r = await del<{ editable: boolean; items: Item[] }>(`/admin/jadwal/dikeluarkan/${x.employeeId}`);
    items.value = r.items;
    toast.show(`${x.name} diundang kembali.`);
    emit('changed');
  } catch (e) {
    toast.show(errMsg(e));
  } finally {
    busy.value = null;
  }
}
defineExpose({ load });
</script>

<template>
  <div class="flex flex-col gap-4">
    <div v-if="showHeader !== false" class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <component :is="headingLevel ?? 'h2'" :class="headingLevel === 'h3' ? 'h3' : 'h2'">Dikeluarkan dari survei <span class="tnum">({{ items.length }})</span></component>
        <span class="b3 muted">Tidak diundang, tetap bisa dipilih sebagai rekan.</span>
      </div>
      <button v-if="editable && !open" class="btn btn-secondary btn-sm" type="button" @click="start"><i class="ri-add-line" aria-hidden="true"></i>Keluarkan pegawai</button>
    </div>
    <div v-if="loadErr" class="b2 flex items-center gap-3" role="alert">
      <span>{{ loadErr }}</span><button class="btn btn-secondary btn-sm" type="button" @click="load"><i class="ri-refresh-line" aria-hidden="true"></i>Coba lagi</button>
    </div>
    <div v-else-if="items.length" class="table-scroll relative">
      <table class="t">
        <thead>
          <tr>
            <th scope="col">Pegawai</th>
            <th scope="col">Alasan</th>
            <th scope="col">Dicatat</th>
            <th v-if="editable" scope="col"><span class="sr-only">Aksi</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="x in items" :key="x.employeeId">
            <td><div class="b2s">{{ x.name }}</div><div class="b3 muted">{{ x.code }} · {{ x.division }}</div></td>
            <td>{{ x.reason === 'other' ? `Lainnya: ${x.note ?? ''}` : x.note || x.reasonLabel }}</td>
            <td class="b3 muted tnum">{{ x.by ?? '—' }} · {{ fmtDateShort(x.at) }}</td>
            <td v-if="editable">
              <button class="btn btn-ghost btn-sm" type="button" :aria-label="`Undang kembali ${x.name}`" :disabled="busy === x.employeeId" @click="include(x)">
                {{ busy === x.employeeId ? 'Menyimpan…' : 'Undang kembali' }}
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else class="b2 muted m-0">Belum ada yang dikeluarkan. Semua pegawai akan diundang.</p>

    <div v-if="open" class="section flex flex-col gap-4">
      <span class="h3">Keluarkan pegawai dari survei</span>
      <div v-if="formErr && !Object.keys(serverErr).length" class="error-summary b2" role="alert">{{ formErr }}</div>
      <div class="grid gap-4" style="grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr))">
        <div class="relative">
          <label class="label" :for="`${idPrefix}-x-q`">Pegawai</label>
          <template v-if="!pick">
            <input
              :id="`${idPrefix}-x-q`"
              v-model="q"
              class="field"
              :class="{ 'field-error': errs.employee }"
              type="search"
              autocomplete="off"
              :placeholder="`Ketik nama atau ID dari ${employees.length} pegawai`"
            />
            <ul
              v-if="sug.length"
              aria-label="Saran pegawai"
              class="flex flex-col m-0 p-1"
              style="list-style: none; border: 1px solid var(--line-grey); border-radius: 8px; background: var(--bg-light); margin-top: 4px"
            >
              <li v-for="g in sug" :key="g.id">
                <button
                  type="button"
                  class="w-full text-left"
                  style="min-height: 44px; padding: 8px 12px; border: 0; background: transparent; cursor: pointer; border-radius: 6px"
                  @click="
                    pick = g;
                    q = '';
                  "
                >
                  <span class="b2s">{{ g.name }}</span> <span class="b3 muted">{{ g.code }} · {{ g.division }}</span>
                </button>
              </li>
            </ul>
            <div v-else-if="q.trim()" class="help">Tidak ada pegawai yang cocok.</div>
          </template>
          <div v-else class="field flex items-center justify-between gap-2" style="padding-top: 4px; padding-bottom: 4px">
            <span class="b2s">{{ pick.name }} · {{ pick.code }} · {{ pick.division }}</span>
            <button class="btn btn-ghost btn-sm" type="button" @click="pick = null">Ganti</button>
          </div>
          <div v-if="errs.employee" class="error-text">{{ errs.employee }}</div>
        </div>
        <div>
          <label class="label" :for="`${idPrefix}-x-alasan`">Alasan</label>
          <select :id="`${idPrefix}-x-alasan`" v-model="reason" class="field" :class="{ 'field-error': errs.reason }" :aria-describedby="`${idPrefix}-x-help`">
            <option value="">Pilih alasan</option>
            <option value="long_leave">Cuti panjang</option>
            <option value="leaving">Proses keluar</option>
            <option value="new_joiner">Baru bergabung kurang dari 3 bulan</option>
            <option value="other">Lainnya</option>
          </select>
          <div v-if="errs.reason" class="error-text">{{ errs.reason }}</div>
          <div :id="`${idPrefix}-x-help`" class="help">Jangan tulis alasan kesehatan.</div>
        </div>
        <div v-if="reason === 'other'">
          <label class="label" :for="`${idPrefix}-x-ket`">Keterangan</label>
          <input :id="`${idPrefix}-x-ket`" v-model="note" class="field" :class="{ 'field-error': errs.note }" type="text" maxlength="80" />
          <div v-if="errs.note" class="error-text">{{ errs.note }}</div>
        </div>
      </div>
      <p class="help m-0">Laporan hanya memuat jumlah per alasan. Nama dan alasan per orang hanya dilihat tim analis.</p>
      <div class="flex flex-wrap gap-3">
        <button class="btn btn-secondary btn-sm" type="button" @click="submit">{{ saving ? 'Menyimpan…' : 'Keluarkan dari survei' }}</button>
        <button class="btn btn-ghost btn-sm" type="button" @click="open = false">Batal</button>
      </div>
    </div>
  </div>
</template>
