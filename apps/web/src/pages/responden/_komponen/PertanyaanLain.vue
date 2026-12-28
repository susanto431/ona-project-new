<script setup lang="ts">
/**
 * A3b · isi pertanyaan selain pilih rekan: Ya atau Tidak, pilih divisi, jawaban teks.
 * Simpan otomatis (Ya/Tidak langsung, divisi dan teks setelah jeda), pertanyaan lanjutan muncul sesuai jawaban.
 * Satu kolom untuk ponsel dan laptop (pertanyaannya pendek, tidak perlu daftar rekan).
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router';
import { ApiError, get, put } from '@/lib/api';
import { fmtTime } from '@/lib/format';
import RespFrame from './RespFrame.vue';
import { berikut, lastSaved, posisi, sebelum, terlihat, useSaya, type AnswerStatus, type Saya } from './saya';
import './responden.css';

const TEKS_MAKS = 500;
const props = defineProps<{ saya: Saya; no: number }>();
const emit = defineEmits<{ keluar: [kind: 'dulu' | 'perangkat'] }>();
const router = useRouter();
const route = useRoute();
const dariPeriksa = computed(() => route.query.dari === 'periksa');
const { load: reloadSaya } = useSaya();

type ItemRes = {
  code: string; kind: 'ya_tidak' | 'divisi' | 'teks'; networkLabel: string; text: string; status: AnswerStatus; maxUnits: number;
  showIf: { code: string; jawab: 'ya' | 'tidak' } | null; syaratTeks: string | null; berlaku: boolean;
  pilihan: { id: string; name: string }[];
  jawaban: { nilai: 'ya' | 'tidak' | null; unitIds: string[]; teks: string };
};

const butir = computed(() => props.saya.items[props.no - 1]);
const tampil = computed(() => terlihat(props.saya));
const pos = computed(() => posisi(props.saya, props.no));
const prevItem = computed(() => sebelum(props.saya, props.no));
const nextItem = computed(() => berikut(props.saya, props.no));
const answered = computed(() => tampil.value.filter((i) => i.status !== 'unanswered').length);

const item = ref<ItemRes | null>(null);
const loadErr = ref('');
const nilai = ref<'ya' | 'tidak' | null>(null);
const units = ref<string[]>([]);
const teks = ref('');
const dihapusInfo = ref('');

async function loadItem() {
  loadErr.value = '';
  try {
    const r = await get<ItemRes>(`/r/butir/${encodeURIComponent(butir.value.code)}`);
    item.value = r;
    nilai.value = r.jawaban.nilai;
    units.value = [...r.jawaban.unitIds];
    teks.value = r.jawaban.teks;
  } catch (e) {
    loadErr.value = (e as Error).message;
  }
}

// ------------------------------------------------------------ simpan otomatis
const save = reactive({ state: 'idle' as 'idle' | 'saving' | 'saved' | 'error', msg: '' });
let timer = 0;
let dirty = false;
let chain: Promise<boolean> = Promise.resolve(true);
function schedule(ms = 700) {
  dirty = true;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void run(), ms);
}
function run(): Promise<boolean> {
  window.clearTimeout(timer);
  timer = 0;
  chain = chain.then(doSave);
  return chain;
}
const flush = () => (timer || dirty ? run() : chain);
function body() {
  const k = item.value!.kind;
  if (k === 'ya_tidak') return { mode: 'ya_tidak', nilai: nilai.value };
  if (k === 'divisi') return { mode: 'divisi', unitIds: units.value };
  return { mode: 'teks', teks: teks.value };
}
async function doSave(): Promise<boolean> {
  if (!dirty || !item.value) return save.state !== 'error';
  if (item.value.kind === 'ya_tidak' && !nilai.value) return true;
  dirty = false;
  save.state = 'saving';
  try {
    const r = await put<{ status: AnswerStatus; count: number; stepsDone: number; respondentStatus: Saya['status']; savedAt: string; dihapus: number }>(
      `/r/jawaban/${encodeURIComponent(butir.value.code)}`,
      body(),
    );
    save.state = 'saved';
    save.msg = '';
    lastSaved.value = new Date(r.savedAt);
    butir.value.status = r.status;
    butir.value.count = r.count;
    if (item.value.kind === 'ya_tidak') {
      butir.value.nilai = nilai.value;
      // Lanjutan yang tidak berlaku lagi: jawabannya dihapus server, kosongkan juga di layar.
      for (const i of props.saya.items)
        if (i.showIf?.code === butir.value.code && i.showIf.jawab !== nilai.value) Object.assign(i, { status: 'unanswered', count: 0, nilai: null });
      dihapusInfo.value = r.dihapus ? `Jawaban di ${r.dihapus} pertanyaan lanjutan dihapus karena tidak berlaku lagi.` : '';
    }
    props.saya.stepsDone = r.stepsDone;
    props.saya.status = r.respondentStatus;
    return true;
  } catch (e) {
    dirty = true;
    save.state = 'error';
    if (e instanceof ApiError && (e.status === 401 || ['closed', 'not_open', 'consent_required', 'not_applicable'].includes(e.code))) void reloadSaya();
    save.msg = e instanceof ApiError && e.status !== 0 && e.status < 500 ? e.message : 'Jawaban terakhir belum tersimpan. Periksa koneksi internet Anda.';
    return false;
  }
}

function pilihYaTidak(v: 'ya' | 'tidak') {
  if (nilai.value === v) return;
  nilai.value = v;
  dirty = true;
  void run();
}
const penuh = computed(() => !!item.value && units.value.length >= item.value.maxUnits);
function toggleUnit(id: string) {
  if (units.value.includes(id)) units.value = units.value.filter((x) => x !== id);
  else if (!penuh.value) units.value = [...units.value, id];
  else return;
  schedule(500);
}
function ketik() {
  if (teks.value.length > TEKS_MAKS) teks.value = teks.value.slice(0, TEKS_MAKS);
  schedule(900);
}

const saveText = computed(() => {
  if (save.state === 'saving') return 'Menyimpan…';
  if (save.state === 'error') return 'Belum tersimpan';
  if (lastSaved.value) return `Tersimpan ${fmtTime(lastSaved.value)}`;
  return '';
});

// ------------------------------------------------------------ navigasi
async function go(path: string) {
  await router.push(path);
}
const toNo = (n: number) => go(`/isi/pertanyaan/${n}`);
const kembali = () => (prevItem.value ? toNo(prevItem.value.no) : go('/isi'));
async function lanjut() {
  if (!(await flush())) return;
  // Pertanyaan berikutnya dihitung sesudah jawaban tersimpan (lanjutan bisa muncul atau hilang).
  const n = berikut(props.saya, props.no);
  if (dariPeriksa.value || !n) return go('/isi/periksa');
  return toNo(n.no);
}
async function keluar(kind: 'dulu' | 'perangkat') {
  if (!(await flush())) return;
  emit('keluar', kind);
}
onBeforeRouteUpdate(async () => (await flush()) || false);
onBeforeRouteLeave(async () => (await flush()) || false);
function beforeUnload(e: BeforeUnloadEvent) {
  if (timer || dirty) {
    void run();
    e.preventDefault();
  }
}
onMounted(() => {
  window.addEventListener('beforeunload', beforeUnload);
  void loadItem();
});
onBeforeUnmount(() => window.removeEventListener('beforeunload', beforeUnload));

const sisaKarakter = computed(() => TEKS_MAKS - teks.value.length);
const namaUnit = (id: string) => item.value?.pilihan.find((p) => p.id === id)?.name ?? '';
</script>

<template>
  <RespFrame :company="saya.companyName">
    <div class="flex flex-col gap-2">
      <div class="flex items-center justify-between gap-3">
        <span class="b3s muted tnum">Pertanyaan {{ pos.ke }} dari {{ pos.dari }} · {{ butir.networkLabel }}</span>
        <span
          v-if="saveText"
          class="b3s flex items-center gap-1"
          role="status"
          :style="{ color: save.state === 'error' ? 'var(--status-alert-text)' : save.state === 'saving' ? 'var(--text-black-secondary)' : 'var(--status-good-text)' }"
        >
          <i :class="save.state === 'error' ? 'ri-error-warning-line' : 'ri-checkbox-circle-line'" aria-hidden="true" style="font-size: 16px"></i>{{ saveText }}
        </span>
      </div>
      <div class="flex" style="gap: 4px" role="img" :aria-label="`${answered} dari ${pos.dari} pertanyaan sudah dijawab`">
        <span v-for="i in tampil" :key="i.code" :class="['r-seg', i.no === no ? 'r-seg-cur' : i.status !== 'unanswered' ? 'r-seg-done' : '']"></span>
      </div>
    </div>

    <div v-if="save.state === 'error'" role="alert" class="r-err">
      <i class="ri-error-warning-line" aria-hidden="true"></i>
      <p class="b2" style="flex: 1">{{ save.msg }}</p>
      <button type="button" class="btn btn-secondary btn-sm" @click="run()">Coba lagi</button>
    </div>

    <div v-if="loadErr" role="alert" class="r-err">
      <i class="ri-error-warning-line" aria-hidden="true"></i>
      <p class="b2" style="flex: 1">{{ loadErr }}</p>
      <button type="button" class="btn btn-secondary btn-sm" @click="loadItem">Coba lagi</button>
    </div>

    <template v-else-if="item">
      <div class="flex flex-col gap-2">
        <span v-if="item.showIf" class="b3s flex items-center gap-1" style="color: var(--action)">
          <i class="ri-corner-down-right-line" aria-hidden="true"></i>Karena Anda menjawab {{ item.showIf.jawab === 'ya' ? 'Ya' : 'Tidak' }} di pertanyaan sebelumnya
        </span>
        <h1 id="pl-tanya" class="h2" style="margin: 0">{{ item.text }}</h1>
        <p v-if="item.kind === 'divisi'" class="b2 muted" style="margin: 0">Pilih paling banyak {{ item.maxUnits }}. Divisi Anda sendiri tidak ditampilkan.</p>
        <p v-else-if="item.kind === 'teks'" class="b2 muted" style="margin: 0">Boleh dikosongkan. Tulis singkat dengan kata-kata Anda sendiri.</p>
      </div>

      <!-- Ya atau Tidak -->
      <div v-if="item.kind === 'ya_tidak'" role="radiogroup" aria-labelledby="pl-tanya" class="flex flex-col gap-2">
        <button
          v-for="v in (['ya', 'tidak'] as const)"
          :key="v"
          type="button"
          role="radio"
          :aria-checked="nilai === v"
          :class="['r-cek', nilai === v ? 'r-cek-on' : '']"
          style="align-items: center; text-align: left; width: 100%"
          @click="pilihYaTidak(v)"
        >
          <i :class="nilai === v ? 'ri-radio-button-line' : 'ri-checkbox-blank-circle-line'" aria-hidden="true" style="font-size: 22px; color: var(--action)"></i>
          <span class="r-b1s">{{ v === 'ya' ? 'Ya' : 'Tidak' }}</span>
        </button>
        <p v-if="dihapusInfo" class="b2" role="status" style="margin: 0; color: var(--status-warn-text)">
          <i class="ri-information-line" aria-hidden="true"></i> {{ dihapusInfo }}
        </p>
      </div>

      <!-- Pilih divisi -->
      <div v-else-if="item.kind === 'divisi'" class="flex flex-col gap-3">
        <div class="flex flex-wrap gap-2" role="group" aria-labelledby="pl-tanya">
          <button
            v-for="u in item.pilihan"
            :key="u.id"
            type="button"
            :class="['r-chip', units.includes(u.id) ? 'r-chip-on' : '']"
            :aria-pressed="units.includes(u.id)"
            :disabled="penuh && !units.includes(u.id)"
            @click="toggleUnit(u.id)"
          >
            <i :class="units.includes(u.id) ? 'ri-check-line' : 'ri-add-line'" aria-hidden="true"></i>{{ u.name }}
          </button>
        </div>
        <p class="b2 tnum" role="status" style="margin: 0">
          <template v-if="penuh">Batas {{ item.maxUnits }} divisi tercapai. Hapus satu untuk memilih yang lain.</template>
          <template v-else-if="units.length">Dipilih {{ units.length }} dari maks. {{ item.maxUnits }}: {{ units.map(namaUnit).join(', ') }}</template>
          <template v-else>Belum ada divisi yang dipilih.</template>
        </p>
      </div>

      <!-- Jawaban teks -->
      <div v-else class="flex flex-col gap-1">
        <label class="label" for="pl-teks">Jawaban Anda</label>
        <textarea id="pl-teks" v-model="teks" class="field" rows="6" :maxlength="TEKS_MAKS" aria-describedby="pl-teks-info" @input="ketik"></textarea>
        <div id="pl-teks-info" class="flex justify-between gap-3">
          <span class="b3 muted">Jawaban teks hanya dibaca tim analis. Bila dikutip di laporan, kalimatnya ditulis ulang tanpa menyebut Anda.</span>
          <span class="b3 muted tnum" style="flex: none">{{ sisaKarakter }} karakter lagi</span>
        </div>
      </div>
    </template>
    <p v-else class="b2 muted">Memuat pertanyaan…</p>

    <template #kaki>
      <button type="button" class="btn btn-primary r-big r-full" :disabled="!item" @click="lanjut">
        {{ dariPeriksa ? 'Kembali ke periksa' : nextItem ? 'Lanjut' : 'Periksa dan kirim' }}<i class="ri-arrow-right-s-line" aria-hidden="true"></i>
      </button>
      <div class="flex gap-2">
        <button type="button" class="btn btn-secondary r-tap" style="flex: 1" @click="kembali"><i class="ri-arrow-left-s-line" aria-hidden="true"></i>{{ prevItem ? 'Sebelumnya' : 'Kembali' }}</button>
        <button type="button" class="btn btn-ghost r-tap" style="flex: 1" @click="keluar('dulu')">Keluar dulu</button>
      </div>
    </template>
  </RespFrame>
</template>
