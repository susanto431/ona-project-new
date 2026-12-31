<script setup lang="ts">
/**
 * B3 (ponsel) / B5 (laptop ≥ 1024 px) · isi satu pertanyaan jaringan.
 * Rekan departemen (urutan acak per responden), cari per kata (awalan, di tengah kata) + "Nama yang mirip"
 * (bunyi mirip/salah ketik, dari `suggestions`), filter preset + filter lain,
 * "Tidak ada yang sesuai", batas pilihan, simpan otomatis (debounce) dengan indikator + banner gagal simpan.
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router';
import { ApiError, get, put } from '@/lib/api';
import { fmtTime } from '@/lib/format';
import Lembar from './Lembar.vue';
import { useToast } from '@/stores/toast';
import { answeredCount, berikut, lastSaved, posisi, sebelum, statusButir, tandaiStatus, terlihat, totalWajib, useSaya, type AnswerStatus, type Person, type Saya } from './saya';
import './responden.css';
import KerangkaLaptop from './KerangkaLaptop.vue';
import PitaUbah from './PitaUbah.vue';
import LembarKosong from './LembarKosong.vue';

const props = defineProps<{ saya: Saya; no: number }>();
const emit = defineEmits<{ keluar: [kind: 'dulu' | 'perangkat'] }>();
const router = useRouter();
const route = useRoute();
/** Datang dari layar periksa (?dari=periksa): tombol utama kembali ke periksa. */
const dariPeriksa = computed(() => route.query.dari === 'periksa');
const { load: reloadSaya } = useSaya();

type ItemRes = {
  no: number;
  code: string;
  networkLabel: string;
  text: string;
  status: AnswerStatus;
  hidden: boolean;
  count: number;
  picks: Person[];
  department: string | null;
  colleagues: Person[];
};
type SearchRes = { items: Person[]; total: number; tooShort: boolean; suggestions: Person[] };
type Opt = { value: string; count: number };
type FilterRes = { divisi: Opt[]; departemen: Opt[]; posisi: Opt[]; posisiPerluFilter: boolean; cabang: Opt[]; total: number };
type FKey = 'divisi' | 'departemen' | 'posisi' | 'cabang';

// ------------------------------------------------------------ tata letak
const mq = window.matchMedia('(min-width: 1024px)');
const desktop = ref(mq.matches);
const onMq = (e: MediaQueryListEvent) => (desktop.value = e.matches);

// ------------------------------------------------------------ data butir
const butir = computed(() => props.saya.items[props.no - 1]);
/** A3b: hanya pertanyaan yang tampil (lanjutan yang tidak berlaku dilewati). */
const tampil = computed(() => terlihat(props.saya));
const pos = computed(() => posisi(props.saya, props.no));
const total = computed(() => pos.value.dari);
const prevItem = computed(() => sebelum(props.saya, props.no));
const nextItem = computed(() => berikut(props.saya, props.no));
const limit = computed(() => props.saya.pickLimit);
const item = ref<ItemRes | null>(null);
const loadErr = ref('');
const sel = ref<Person[]>([]);
const none = ref(false);
const shown: Record<string, number> = {};

async function loadItem() {
  loadErr.value = '';
  item.value = null;
  try {
    const r = await get<ItemRes>(`/r/butir/${encodeURIComponent(butir.value.code)}`);
    item.value = r;
    sel.value = r.hidden ? [] : [...r.picks];
    none.value = r.status === 'none';
  } catch (e) {
    loadErr.value = (e as Error).message;
  }
}

// ------------------------------------------------------------ simpan otomatis
const save = reactive({ state: 'idle' as 'idle' | 'saving' | 'saved' | 'error', msg: '' });
const savedAt = lastSaved;
let timer = 0;
let dirty = false;
let chain: Promise<boolean> = Promise.resolve(true);

function schedule() {
  dirty = true;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void run(), 600);
}
function run(): Promise<boolean> {
  window.clearTimeout(timer);
  timer = 0;
  chain = chain.then(doSave);
  return chain;
}
async function doSave(): Promise<boolean> {
  if (!dirty) return save.state !== 'error';
  dirty = false;
  save.state = 'saving';
  const ids = sel.value.map((p) => p.id);
  const body = none.value
    ? { mode: 'none' }
    : { mode: 'picks', employeeIds: ids, shownOrder: Object.fromEntries(ids.filter((id) => id in shown).map((id) => [id, shown[id]])) };
  try {
    const r = await put<{ status: AnswerStatus; count: number; stepsDone: number; respondentStatus: Saya['status']; savedAt: string; answersChangedAt: string | null }>(
      `/r/jawaban/${encodeURIComponent(butir.value.code)}`,
      body,
    );
    save.state = 'saved';
    save.msg = '';
    savedAt.value = new Date(r.savedAt);
    butir.value.status = r.status;
    butir.value.count = r.count;
    props.saya.stepsDone = r.stepsDone;
    tandaiStatus(props.saya, r.respondentStatus, r.answersChangedAt);
    if (item.value && r.status !== 'unanswered') item.value.hidden = false;
    return true;
  } catch (e) {
    dirty = true;
    save.state = 'error';
    // Sesi berakhir / pengisian ditutup / persetujuan ditarik di perangkat lain → muat ulang keadaan (layar berganti).
    if (e instanceof ApiError && (e.status === 401 || ['closed', 'not_open', 'consent_required'].includes(e.code))) void reloadSaya();
    save.msg =
      e instanceof ApiError && e.status !== 0 && e.status < 500 ? e.message : desktop.value ? 'Pilihan terakhir belum tersimpan. Periksa koneksi internet Anda.' : 'Pilihan terakhir belum tersimpan. Periksa sinyal.';
    return false;
  }
}
async function flush(): Promise<boolean> {
  if (timer || dirty) return run();
  await chain;
  return save.state !== 'error';
}

const saveText = computed(() =>
  save.state === 'error' ? 'Belum tersimpan' : save.state === 'saving' ? 'Menyimpan…' : savedAt.value ? `Tersimpan ${fmtTime(savedAt.value)}` : '',
);

// ------------------------------------------------------------ pilih
const penuh = computed(() => sel.value.length >= limit.value);
const isOn = (p: Person) => sel.value.some((x) => x.id === p.id);
function toggle(p: Person, idx: number, ev?: Event) {
  const i = sel.value.findIndex((x) => x.id === p.id);
  if (i >= 0) {
    const ditahan = jagaKosong(sel.value.length - 1, () => {
      sel.value.splice(i, 1);
      none.value = false;
      schedule();
    }, p.name);
    // Kotak centang bawaan sudah berubah di layar; kembalikan selama lembar peringatan menunggu.
    if (ditahan && ev?.target instanceof HTMLInputElement) ev.target.checked = true;
    return;
  } else {
    if (penuh.value) return;
    sel.value.push(p);
    shown[p.id] = idx;
  }
  none.value = false;
  schedule();
}
function remove(p: Person) {
  jagaKosong(sel.value.length - 1, () => {
    sel.value = sel.value.filter((x) => x.id !== p.id);
    schedule();
  }, p.name);
}
function toggleNone(ev?: Event) {
  if (none.value) {
    const ditahan = jagaKosong(sel.value.length, () => {
      none.value = false;
      schedule();
    }, '“Tidak ada yang sesuai”', false);
    if (ditahan && ev?.target instanceof HTMLInputElement) ev.target.checked = true;
    return;
  }
  none.value = true;
  sel.value = [];
  schedule();
}

// ------------------------------------------------------------ MVP-B4f mengubah jawaban yang sudah terkirim
const modeUbah = computed(() => props.saya.status === 'complete');
/** Lembar peringatan: tindakan yang menunggu keputusan dan nama yang akan dilepas. */
const tanya = ref<{ terapkan: () => void; nama: string; tidakAda: boolean } | null>(null);
/** Pertanyaan wajib yang akan kosong saat jawaban sudah terkirim: tanya dulu sebelum simpan otomatis berjalan. */
function jagaKosong(sisaPilihan: number, terapkan: () => void, nama: string, tidakAda = true): boolean {
  if (modeUbah.value && butir.value.wajib !== false && sisaPilihan <= 0) {
    sheet.value = null;
    tanya.value = { terapkan, nama, tidakAda };
    return true;
  }
  terapkan();
  return false;
}
function lembarTidakAda() {
  tanya.value = null;
  sel.value = [];
  none.value = true;
  schedule();
}
function lembarKosongkan() {
  const t = tanya.value;
  tanya.value = null;
  t?.terapkan();
}
/** Pertanyaan ini kosong setelah jawaban pernah terkirim (status kembali Sebagian). */
const kosongSetelahKirim = computed(
  () => !modeUbah.value && !!props.saya.pernahTerkirimAt && butir.value.wajib !== false && !!item.value && !sel.value.length && !none.value && !hiddenPrev.value,
);

// ------------------------------------------------------------ cari + filter
const q = ref('');
const f = reactive<Record<FKey, string>>({ divisi: '', departemen: '', posisi: '', cabang: '' });
const nF = computed(() => (Object.keys(f) as FKey[]).filter((k) => f[k]).length);
const filtered = computed(() => q.value.trim() !== '' || nF.value > 0);
const res = ref<SearchRes | null>(null);
const searching = ref(false);
const searchErr = ref('');
let reqId = 0;
let sTimer = 0;

async function search() {
  const my = ++reqId;
  if (!filtered.value) {
    res.value = null;
    searching.value = false;
    return;
  }
  searching.value = true;
  searchErr.value = '';
  const p = new URLSearchParams();
  if (q.value.trim()) p.set('q', q.value.trim());
  for (const k of Object.keys(f) as FKey[]) if (f[k]) p.set(k, f[k]);
  try {
    const r = await get<SearchRes>(`/r/rekan?${p.toString()}`);
    if (my === reqId) res.value = r;
  } catch (e) {
    if (my === reqId) searchErr.value = (e as Error).message;
  } finally {
    if (my === reqId) searching.value = false;
  }
}
/** "Tampilkan lagi": ambil 20 orang berikutnya dan tambahkan ke daftar. */
const lagiBusy = ref(false);
async function tampilkanLagi() {
  if (!res.value || lagiBusy.value) return;
  const my = reqId;
  lagiBusy.value = true;
  const p = new URLSearchParams();
  if (q.value.trim()) p.set('q', q.value.trim());
  for (const k of Object.keys(f) as FKey[]) if (f[k]) p.set(k, f[k]);
  p.set('mulai', String(res.value.items.length));
  try {
    const r = await get<SearchRes>(`/r/rekan?${p.toString()}`);
    if (my === reqId && res.value) {
      const ada = new Set(res.value.items.map((x) => x.id));
      res.value = { ...r, items: [...res.value.items, ...r.items.filter((x) => !ada.has(x.id))] };
    }
  } catch (e) {
    useToast().show((e as Error).message);
  } finally {
    lagiBusy.value = false;
  }
}
watch(q, () => {
  window.clearTimeout(sTimer);
  sTimer = window.setTimeout(() => void search(), 250);
});
watch(f, () => {
  void search();
  if (sheet.value === 'filter' || panel.value) void loadFilters();
});

const fopts = ref<FilterRes | null>(null);
async function loadFilters() {
  const p = new URLSearchParams();
  for (const k of Object.keys(f) as FKey[]) if (f[k]) p.set(k, f[k]);
  try {
    fopts.value = await get<FilterRes>(`/r/filter?${p.toString()}`);
  } catch {
    /* opsi filter tidak wajib */
  }
}
const groups = computed(() =>
  fopts.value
    ? ([
        { key: 'divisi', judul: 'Divisi', opsi: fopts.value.divisi, kosong: false },
        { key: 'departemen', judul: 'Departemen', opsi: fopts.value.departemen, kosong: false },
        { key: 'posisi', judul: 'Posisi', opsi: fopts.value.posisi, kosong: fopts.value.posisiPerluFilter },
        { key: 'cabang', judul: 'Kantor cabang', opsi: fopts.value.cabang, kosong: false },
      ] as { key: FKey; judul: string; opsi: Opt[]; kosong: boolean }[])
    : [],
);
function pickF(key: FKey, v: string) {
  f[key] = f[key] === v ? '' : v;
  if (key === 'divisi') {
    f.departemen = '';
    f.posisi = '';
  }
  if (key === 'departemen') f.posisi = '';
}
function clearF() {
  f.divisi = '';
  f.departemen = '';
  f.posisi = '';
  f.cabang = '';
}
function resetCari() {
  q.value = '';
  clearF();
}
const onDivisi = computed(() => !!props.saya.division && f.divisi === props.saya.division);
const onCabang = computed(() => !!props.saya.branch && f.cabang === props.saya.branch);
function toggleDivisiSaya() {
  if (!props.saya.division) return;
  const on = onDivisi.value;
  f.divisi = on ? '' : props.saya.division;
  f.departemen = '';
  f.posisi = '';
}
function toggleCabangSaya() {
  if (!props.saya.branch) return;
  f.cabang = onCabang.value ? '' : props.saya.branch;
}

const list = computed<Person[]>(() => (filtered.value ? (res.value?.items ?? []) : (item.value?.colleagues ?? [])));
/** "Nama yang mirip" (bunyi mirip, salah ketik): di bawah hasil utama, tanpa duplikat. */
const mirip = computed<Person[]>(() => {
  if (!filtered.value || !res.value || res.value.tooShort) return [];
  const ada = new Set(list.value.map((p) => p.id));
  return (res.value.suggestions ?? []).filter((p) => !ada.has(p.id));
});
/** Hasil utama kosong tetapi ada nama yang mirip: saran menjadi isi utama. */
const hanyaMirip = computed(() => !!res.value && res.value.total === 0 && mirip.value.length > 0);
/** Kelompok baris: hasil utama, lalu nama yang mirip (indeks tampil berlanjut untuk urutan tampil). */
const bagian = computed(() =>
  [
    { key: 'utama', judul: '', orang: list.value, mulai: 0 },
    { key: 'mirip', judul: list.value.length ? 'Nama yang mirip' : '', orang: mirip.value, mulai: list.value.length },
  ].filter((b) => b.orang.length),
);
const listTotal = computed(() => (filtered.value ? (res.value?.total ?? 0) : list.value.length));
const memuat = computed(() => !item.value || (filtered.value && searching.value && !res.value));
const qTampil = computed(() => q.value.trim());
const judulHasil = computed(() => {
  if (memuat.value) return 'Memuat daftar rekan…';
  if (!filtered.value) return `Rekan di departemen Anda${item.value?.department ? ` · ${item.value.department}` : ''}`;
  if (res.value?.tooShort) return 'Ketik minimal 2 huruf untuk mencari';
  if (hanyaMirip.value) return 'Tidak ada yang persis. Mungkin yang Anda maksud:';
  return qTampil.value ? `Hasil untuk “${qTampil.value}” · ${listTotal.value} orang` : `${listTotal.value} orang sesuai filter`;
});
const kosong = computed(() => !memuat.value && filtered.value && !!res.value && !res.value.tooShort && res.value.total === 0 && !mirip.value.length);
const kosongAwal = computed(() => !memuat.value && !filtered.value && list.value.length === 0);
const terpotong = computed(() => filtered.value && !!res.value && res.value.total > res.value.items.length);

/** Sorot bagian nama yang cocok dengan kata pertama pencarian: awalan kata, atau di tengah kata (≥ 3 huruf). */
function parts(name: string) {
  const w = qTampil.value.toLowerCase().split(/\s+/)[0];
  if (!w) return { pre: name, hit: '', post: '' };
  let pos = 0;
  for (const word of name.split(' ')) {
    if (word.toLowerCase().startsWith(w)) return { pre: name.slice(0, pos), hit: name.slice(pos, pos + w.length), post: name.slice(pos + w.length) };
    pos += word.length + 1;
  }
  const i = w.length >= 3 ? name.toLowerCase().indexOf(w) : -1;
  if (i >= 0 && name.length === name.toLowerCase().length) return { pre: name.slice(0, i), hit: name.slice(i, i + w.length), post: name.slice(i + w.length) };
  return { pre: name, hit: '', post: '' };
}

// ------------------------------------------------------------ teks bilah dipilih
const hiddenPrev = computed(() => !!item.value?.hidden && sel.value.length === 0 && !none.value);
const hitungTeks = computed(() => {
  if (penuh.value) return `Batas ${limit.value} rekan tercapai`;
  if (none.value) return 'Tidak ada yang sesuai';
  if (hiddenPrev.value) return `${item.value!.count} rekan dipilih sebelumnya`;
  return `Dipilih ${sel.value.length} dari maks. ${limit.value}`;
});
const namaDipilih = computed(() => {
  if (penuh.value) return 'Hapus satu nama untuk memilih yang lain.';
  if (hiddenPrev.value) return 'Nama tidak ditampilkan lagi. Pilih ulang untuk mengganti.';
  if (none.value) return 'Tidak ada rekan yang cocok untuk pertanyaan ini.';
  return sel.value.length ? sel.value.map((p) => p.name).join(', ') : 'Belum ada rekan yang dipilih';
});

// ------------------------------------------------------------ navigasi
const sheet = ref<null | 'filter' | 'dipilih' | 'menu'>(null);
const panel = ref(false);
const answered = computed(() => answeredCount(props.saya));
const wajib = computed(() => totalWajib(props.saya));
function statusOf(i: Saya['items'][number]) {
  if (i.no === props.no) {
    if (sel.value.length) return { text: `${sel.value.length} rekan`, pill: 'pill pill-brand' };
    if (none.value) return { text: 'Tidak ada', pill: 'pill pill-brand' };
    if (hiddenPrev.value) return { text: `${item.value!.count} rekan`, pill: 'pill pill-brand' };
    return { text: 'Sedang diisi', pill: 'pill pill-brand' };
  }
  return statusButir(i);
}
async function go(path: string) {
  sheet.value = null;
  await router.push(path);
}
const toNo = (n: number) => go(`/isi/pertanyaan/${n}`);
const kembali = () => (prevItem.value ? toNo(prevItem.value.no) : go('/isi'));
const lanjut = () => (dariPeriksa.value || !nextItem.value ? go('/isi/periksa') : toNo(nextItem.value.no));
async function keluar(kind: 'dulu' | 'perangkat') {
  sheet.value = null;
  if (!(await flush())) return;
  emit('keluar', kind);
}
function openFilter() {
  if (desktop.value) panel.value = !panel.value;
  else sheet.value = 'filter';
  void loadFilters();
}

// Simpan dulu sebelum pindah halaman/pertanyaan; bila gagal, tetap di sini (banner tampil).
onBeforeRouteUpdate(async () => (await flush()) || false);
onBeforeRouteLeave(async () => (await flush()) || false);
function beforeUnload(e: BeforeUnloadEvent) {
  if (timer || dirty) {
    void run();
    e.preventDefault();
  }
}

onMounted(() => {
  mq.addEventListener('change', onMq);
  window.addEventListener('beforeunload', beforeUnload);
  void loadItem();
});
onBeforeUnmount(() => {
  mq.removeEventListener('change', onMq);
  window.removeEventListener('beforeunload', beforeUnload);
  window.clearTimeout(sTimer);
});
</script>

<template>
  <!-- =============================== LAPTOP (B5) =============================== -->
  <KerangkaLaptop
    v-if="desktop"
    :saya="saya"
    :no="no"
    :save-state="save.state"
    :save-text="saveText"
    :save-msg="save.msg"
    :status-of="statusOf"
    @keluar="keluar('perangkat')"
    @pilih="toNo"
    @ulang="run()"
  >
        <!-- Tengah: pertanyaan -->
        <section aria-labelledby="b5-tanya" class="card flex flex-col" style="flex: 999 1 560px; min-width: 0; gap: 20px; padding-bottom: 0">
          <div class="flex flex-col gap-2 items-start">
            <span class="b3s muted">Pertanyaan {{ pos.ke }} dari {{ total }} · {{ butir.networkLabel }}</span>
            <h1 id="b5-tanya" class="h1">{{ butir.text }}</h1>
            <p class="b2 muted" style="margin: 0">Pilih paling banyak {{ limit }} rekan.</p>
          </div>
          <PitaUbah v-if="modeUbah" />
          <div v-if="kosongSetelahKirim" class="r-warnbox flex flex-col gap-1" role="status">
            <span class="b2s flex gap-2 items-center"><i class="ri-error-warning-line" aria-hidden="true"></i>Pertanyaan ini kosong</span>
            <span class="b2">Jawaban Anda belum terkirim lagi. Pilih rekan atau “Tidak ada yang sesuai”, lalu kirim dari layar Periksa.</span>
          </div>
          <div v-if="loadErr" role="alert" class="r-err">
            <i class="ri-error-warning-line" aria-hidden="true"></i>
            <p class="b2" style="flex: 1">{{ loadErr }}</p>
            <button type="button" class="btn btn-secondary btn-sm" @click="loadItem">Coba lagi</button>
          </div>
          <div v-if="item?.hidden && !none" class="info flex gap-2 items-start">
            <i class="ri-information-line" aria-hidden="true" style="font-size: 20px; flex: none"></i>
            <span>Tautan Anda baru diterbitkan ulang. Demi keamanan, nama rekan yang sudah dipilih ({{ item.count }} rekan) tidak ditampilkan lagi. Jawaban tetap tersimpan; memilih ulang akan menggantinya.</span>
          </div>

          <div class="flex flex-col gap-3">
            <div class="flex flex-wrap items-end gap-3">
              <div style="flex: 1 1 280px">
                <label class="label" for="b5-cari">Cari nama atau ID</label>
                <div class="r-cari">
                  <i class="ri-search-line r-ico" aria-hidden="true"></i>
                  <input id="b5-cari" v-model="q" class="field" type="search" placeholder="Contoh: Andi atau SC-0218" autocomplete="off" />
                  <button v-if="q" type="button" class="r-hapus" aria-label="Hapus pencarian" @click="q = ''"><i class="ri-close-line" aria-hidden="true" style="font-size: 20px"></i></button>
                </div>
              </div>
              <div class="flex flex-wrap gap-2">
                <button v-if="saya.division" type="button" :class="['r-chip', onDivisi ? 'r-chip-on' : '']" :aria-pressed="onDivisi" @click="toggleDivisiSaya">Divisi saya</button>
                <button v-if="saya.branch" type="button" :class="['r-chip', onCabang ? 'r-chip-on' : '']" :aria-pressed="onCabang" @click="toggleCabangSaya">Cabang saya</button>
                <button type="button" :class="['r-chip', nF ? 'r-chip-on' : '']" :aria-expanded="panel" aria-controls="b5-panel" @click="openFilter">
                  <i class="ri-filter-3-line" aria-hidden="true"></i>{{ nF ? `Filter (${nF})` : 'Filter lain' }}
                </button>
              </div>
            </div>
            <div v-if="panel" id="b5-panel" class="section" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr)); gap: 16px; padding: 16px">
              <fieldset v-for="g in groups" :key="g.key" style="border: 0; margin: 0; padding: 0; min-width: 0">
                <legend class="label">{{ g.judul }}</legend>
                <div class="flex flex-wrap" style="gap: 6px">
                  <button
                    v-for="o in g.opsi"
                    :key="o.value"
                    type="button"
                    :class="['r-chip', f[g.key] === o.value ? 'r-chip-on' : '']"
                    :aria-pressed="f[g.key] === o.value"
                    :disabled="o.count === 0 && f[g.key] !== o.value"
                    @click="pickF(g.key, o.value)"
                  >
                    {{ o.value }}<span class="muted tnum"> {{ o.count }}</span>
                  </button>
                </div>
                <p v-if="g.kosong" class="b2 muted" style="margin: 0">Pilih divisi atau departemen dulu.</p>
              </fieldset>
              <p v-if="!groups.length" class="b2 muted" style="margin: 0">Memuat pilihan filter…</p>
            </div>
          </div>

          <div class="flex flex-col gap-2">
            <div class="flex flex-wrap items-baseline justify-between gap-3">
              <h2 class="b2s tnum" style="margin: 0" aria-live="polite">{{ judulHasil }}</h2>
              <button v-if="filtered" type="button" class="btn btn-ghost btn-sm" style="min-height: 40px" @click="resetCari">Hapus pencarian dan filter</button>
            </div>
            <div v-if="searchErr" role="alert" class="r-err"><i class="ri-error-warning-line" aria-hidden="true"></i><p class="b2" style="flex: 1">{{ searchErr }}</p><button type="button" class="btn btn-secondary btn-sm" @click="search">Coba lagi</button></div>
            <div v-if="memuat" style="overflow-x: auto" aria-busy="true">
              <div v-for="k in 5" :key="k" class="flex gap-3 items-center" style="min-height: 48px; border-bottom: 1px solid var(--line-grey); padding: 0 8px">
                <div class="r-skel" style="width: 18px; height: 18px"></div>
                <div class="r-skel" :style="{ height: '14px', width: `${30 + ((k * 13) % 35)}%` }"></div>
              </div>
            </div>
            <template v-else>
            <template v-for="b in bagian" :key="b.key">
            <h3 v-if="b.judul" class="b2s" style="margin: 12px 0 0">{{ b.judul }}</h3>
            <div style="overflow-x: auto">
              <table class="t" style="width: 100%; min-width: 560px">
                <thead>
                  <tr>
                    <th scope="col" style="width: 6%"><span class="sr-only">Pilih</span></th>
                    <th scope="col" style="width: 26%">Nama</th>
                    <th scope="col" style="width: 12%">ID</th>
                    <th scope="col" style="width: 22%">Posisi</th>
                    <th scope="col" style="width: 20%">Departemen</th>
                    <th scope="col" style="width: 14%">Cabang</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(p, idx) in b.orang" :key="p.id" :class="{ on: isOn(p), off: penuh && !isOn(p) }">
                    <td><input :id="`r5-${p.id}`" class="r-cb" type="checkbox" :checked="isOn(p)" :disabled="penuh && !isOn(p)" @change="toggle(p, b.mulai + idx, $event)" /></td>
                    <th scope="row">
                      <label :for="`r5-${p.id}`" style="cursor: pointer">{{ parts(p.name).pre }}<mark v-if="parts(p.name).hit">{{ parts(p.name).hit }}</mark>{{ parts(p.name).post }}</label>
                    </th>
                    <td class="tnum" style="white-space: nowrap">{{ p.code }}</td>
                    <td>{{ p.position }}</td>
                    <td>{{ p.department ?? '—' }}</td>
                    <td>{{ p.branch ?? '—' }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div v-if="b.key === 'utama' && terpotong" class="flex flex-col items-start gap-2">
              <p class="b3 muted" style="margin: 0">Menampilkan {{ res!.items.length }} dari {{ res!.total }} orang.</p>
              <button type="button" class="btn btn-secondary btn-sm r-tap" :aria-busy="lagiBusy" @click="tampilkanLagi">{{ lagiBusy ? 'Memuat…' : 'Tampilkan lagi' }}</button>
            </div>
            </template>
            </template>
            <div v-if="kosong" class="section flex flex-col gap-2 items-start" style="padding: 20px">
              <p class="b2s" style="margin: 0">{{ qTampil ? `Tidak ada rekan dengan nama “${qTampil}”` : 'Tidak ada rekan dengan filter ini' }}</p>
              <p class="b2 muted" style="margin: 0">Periksa ejaan, ketik sebagian nama saja, atau hapus filter.</p>
            </div>
            <p v-if="kosongAwal" class="b2 muted" style="margin: 0">Belum ada rekan lain di departemen Anda. Cari nama atau pakai filter.</p>
          </div>

          <label
            class="flex gap-3 items-start"
            :style="{
              padding: '12px 16px',
              border: `1px solid ${none ? 'var(--action)' : 'var(--field-stroke)'}`,
              background: none ? 'var(--action-soft)' : 'var(--bg-light)',
              borderRadius: '8px',
              cursor: 'pointer',
            }"
          >
            <input type="checkbox" class="check" :checked="none" style="margin: 2px 0 0" @change="toggleNone($event)" />
            <span class="flex flex-col"><span class="b2s">Tidak ada yang sesuai</span><span class="b3 muted">Pilih ini bila tidak ada rekan yang cocok untuk pertanyaan ini.</span></span>
          </label>

          <div
            class="flex flex-wrap items-center justify-between gap-3"
            style="position: sticky; bottom: 0; z-index: 1; margin: 0 -20px; padding: 12px 20px; background: var(--bg-light); border-top: 1px solid var(--line-grey); border-radius: 0 0 12px 12px"
          >
            <button type="button" class="btn btn-secondary" @click="kembali"><i class="ri-arrow-left-s-line" aria-hidden="true"></i>{{ prevItem ? 'Pertanyaan sebelumnya' : 'Kembali' }}</button>
            <button type="button" class="btn btn-primary" @click="lanjut">
              {{ dariPeriksa ? 'Kembali ke periksa' : nextItem ? 'Pertanyaan berikutnya' : 'Periksa dan kirim' }}<i class="ri-arrow-right-s-line" aria-hidden="true"></i>
            </button>
          </div>
        </section>

        <!-- Kanan: dipilih + privasi -->
      <template #kanan>
        <aside aria-labelledby="b5-dipilih" class="flex flex-col gap-4" style="flex: 1 1 300px; max-width: 100%">
          <div class="card flex flex-col gap-3">
            <h2 id="b5-dipilih" class="h3 tnum">{{ hitungTeks }}</h2>
            <p v-if="penuh" class="b2" style="margin: 0; padding: 8px 12px; border-radius: 8px; background: var(--status-warn-bg); color: var(--status-warn-text)">
              Batas tercapai. Hapus satu nama untuk memilih yang lain.
            </p>
            <ul v-if="sel.length" class="flex flex-col" style="list-style: none; margin: 0; padding: 0">
              <li v-for="p in sel" :key="p.id" class="flex items-center gap-2" style="padding: 6px 0; border-bottom: 1px solid var(--line-grey)">
                <span class="flex flex-col" style="flex: 1; min-width: 0"><span class="b2s">{{ p.name }}</span><span class="b3 muted">{{ p.position }}{{ p.branch ? ` · ${p.branch}` : '' }}</span></span>
                <button type="button" class="btn btn-ghost btn-sm" style="min-height: 40px" :aria-label="`Hapus ${p.name}`" @click="remove(p)">Hapus</button>
              </li>
            </ul>
            <p v-else class="b2 muted" style="margin: 0">
              {{ none ? 'Anda memilih “Tidak ada yang sesuai” untuk pertanyaan ini.' : hiddenPrev ? 'Nama tidak ditampilkan lagi. Pilih ulang untuk mengganti.' : 'Belum ada rekan yang dipilih. Centang nama di daftar.' }}
            </p>
          </div>
          <div class="section flex flex-col gap-2" style="padding: 16px">
            <h2 class="b2s flex items-center gap-2" style="margin: 0"><i class="ri-shield-check-line" aria-hidden="true" style="font-size: 20px; color: var(--action)"></i>Siapa yang melihat jawaban Anda</h2>
            <p class="b3" style="margin: 0">{{ saya.privacy }}</p>
          </div>
        </aside>
      </template>
  </KerangkaLaptop>

  <!-- =============================== PONSEL (B3) =============================== -->
  <div v-else class="r-app">
    <div class="r-frame">
      <header class="flex flex-col" style="flex: none; padding: 8px 8px 10px 20px; border-bottom: 1px solid var(--line-grey); gap: 6px">
        <div class="flex items-center gap-2">
          <span class="r-b1s tnum" style="flex: 1">Pertanyaan {{ pos.ke }} dari {{ total }}</span>
          <span
            class="b3s flex items-center gap-1"
            role="status"
            :style="{ color: save.state === 'error' ? 'var(--status-alert-text)' : save.state === 'saving' ? 'var(--text-black-secondary)' : 'var(--status-good-text)' }"
          >
            <template v-if="saveText"><i :class="save.state === 'error' ? 'ri-error-warning-line' : 'ri-checkbox-circle-line'" aria-hidden="true" style="font-size: 16px"></i>{{ saveText }}</template>
          </span>
          <button type="button" class="btn btn-ghost btn-icon r-tap" style="width: 44px" aria-label="Menu" @click="sheet = 'menu'"><i class="ri-more-2-line" aria-hidden="true"></i></button>
        </div>
        <div class="flex" style="gap: 4px; padding-right: 12px" role="img" :aria-label="`${answered} dari ${wajib} pertanyaan wajib sudah dijawab`">
          <span v-for="(i, k) in tampil" :key="i.code" :class="['r-seg', i.no === no ? 'r-seg-cur' : i.status !== 'unanswered' ? 'r-seg-done' : '']"></span>
        </div>
      </header>
      <div
        v-if="save.state === 'error'"
        role="alert"
        class="flex items-center gap-2"
        style="flex: none; padding: 8px 12px 8px 20px; background: var(--status-alert-bg); border-bottom: 1px solid var(--status-alert-line)"
      >
        <i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--text-error)"></i>
        <p class="b2" style="margin: 0; flex: 1; color: var(--status-alert-text)">{{ save.msg }}</p>
        <button type="button" class="btn btn-secondary btn-sm r-tap" @click="run()">Coba lagi</button>
      </div>

      <main id="konten" class="flex flex-col gap-4" style="flex: 1; min-height: 0; overflow-y: auto; padding: 20px 20px 24px">
        <div class="flex flex-col gap-2 items-start">
          <span class="b3s muted">{{ butir.networkLabel }}</span>
          <h1 class="h2">{{ butir.text }}</h1>
          <p class="b2 muted" style="margin: 0">Pilih paling banyak {{ limit }} rekan.</p>
        </div>
        <PitaUbah v-if="modeUbah" />
        <div v-if="kosongSetelahKirim" class="r-warnbox flex flex-col gap-1" role="status">
          <span class="b2s flex gap-2 items-center"><i class="ri-error-warning-line" aria-hidden="true"></i>Pertanyaan ini kosong</span>
          <span class="b2">Jawaban Anda belum terkirim lagi. Pilih rekan atau “Tidak ada yang sesuai”, lalu kirim dari layar Periksa.</span>
        </div>
        <div v-if="loadErr" role="alert" class="r-err">
          <i class="ri-error-warning-line" aria-hidden="true"></i>
          <p class="b2" style="flex: 1">{{ loadErr }}</p>
          <button type="button" class="btn btn-secondary btn-sm r-tap" @click="loadItem">Coba lagi</button>
        </div>
        <div v-if="item?.hidden && !none" class="info flex gap-2 items-start">
          <i class="ri-information-line" aria-hidden="true" style="font-size: 20px; flex: none"></i>
          <span>Tautan Anda baru diterbitkan ulang. Demi keamanan, nama rekan yang sudah dipilih ({{ item.count }} rekan) tidak ditampilkan lagi. Jawaban tetap tersimpan; memilih ulang akan menggantinya.</span>
        </div>

        <div class="flex flex-col gap-2">
          <div class="r-cari">
            <i class="ri-search-line r-ico" aria-hidden="true"></i>
            <label for="b3-cari" class="sr-only">Cari nama atau ID rekan</label>
            <input id="b3-cari" v-model="q" class="field" type="search" placeholder="Ketik nama atau ID rekan" autocomplete="off" />
            <button v-if="q" type="button" class="r-hapus" aria-label="Hapus pencarian" @click="q = ''"><i class="ri-close-line" aria-hidden="true" style="font-size: 20px"></i></button>
          </div>
          <div class="flex gap-2" style="overflow-x: auto; padding-bottom: 2px">
            <button v-if="saya.division" type="button" :class="['r-chip', onDivisi ? 'r-chip-on' : '']" :aria-pressed="onDivisi" @click="toggleDivisiSaya">Divisi saya</button>
            <button v-if="saya.branch" type="button" :class="['r-chip', onCabang ? 'r-chip-on' : '']" :aria-pressed="onCabang" @click="toggleCabangSaya">Cabang saya</button>
            <button type="button" :class="['r-chip', nF ? 'r-chip-on' : '']" @click="openFilter"><i class="ri-filter-3-line" aria-hidden="true"></i>{{ nF ? `Filter (${nF})` : 'Filter lain' }}</button>
          </div>
        </div>

        <section aria-labelledby="b3-hasil" class="flex flex-col gap-2">
          <h2 id="b3-hasil" class="b2s muted tnum" style="margin: 0" aria-live="polite">{{ judulHasil }}</h2>
          <div v-if="searchErr" role="alert" class="r-err"><i class="ri-error-warning-line" aria-hidden="true"></i><p class="b2" style="flex: 1">{{ searchErr }}</p><button type="button" class="btn btn-secondary btn-sm r-tap" @click="search">Coba lagi</button></div>
          <div v-if="memuat" aria-busy="true" class="flex flex-col" style="border-top: 1px solid var(--line-grey)">
            <div v-for="k in 5" :key="k" class="flex gap-3 items-center" style="min-height: 64px; padding: 8px 12px; border-bottom: 1px solid var(--line-grey)">
              <div class="r-skel" style="width: 24px; height: 24px"></div>
              <div class="flex flex-col gap-2" style="flex: 1">
                <div class="r-skel" :style="{ height: '16px', width: `${40 + ((k * 13) % 35)}%` }"></div>
                <div class="r-skel" :style="{ height: '12px', width: `${55 + ((k * 7) % 30)}%` }"></div>
              </div>
            </div>
          </div>
          <template v-for="b in memuat ? [] : bagian" :key="b.key">
          <h3 v-if="b.judul" class="b2s" style="margin: 12px 0 0">{{ b.judul }}</h3>
          <div class="flex flex-col" style="border-top: 1px solid var(--line-grey)">
            <label v-for="(p, idx) in b.orang" :key="p.id" :class="['r-baris', isOn(p) ? 'r-baris-on' : '', penuh && !isOn(p) ? 'r-baris-off' : '']">
              <input type="checkbox" :checked="isOn(p)" :disabled="penuh && !isOn(p)" @change="toggle(p, b.mulai + idx, $event)" />
              <span class="flex flex-col" style="min-width: 0">
                <span class="r-b1s">{{ parts(p.name).pre }}<mark v-if="parts(p.name).hit">{{ parts(p.name).hit }}</mark>{{ parts(p.name).post }}</span>
                <span class="b2 muted">{{ p.position }}{{ p.branch ? ` · ${p.branch}` : '' }}{{ filtered && p.department ? ` · ${p.department}` : '' }}</span>
              </span>
            </label>
          </div>
          <div v-if="b.key === 'utama' && terpotong" class="flex flex-col items-start gap-2">
            <p class="b3 muted" style="margin: 0">Menampilkan {{ res!.items.length }} dari {{ res!.total }} orang.</p>
            <button type="button" class="btn btn-secondary btn-sm r-tap" :aria-busy="lagiBusy" @click="tampilkanLagi">{{ lagiBusy ? 'Memuat…' : 'Tampilkan lagi' }}</button>
          </div>
          </template>
          <div v-if="kosong" class="section flex flex-col gap-2 items-start" style="padding: 16px">
            <p class="r-b1s" style="margin: 0">{{ qTampil ? `Tidak ada rekan dengan nama “${qTampil}”` : 'Tidak ada rekan dengan filter ini' }}</p>
            <p class="b2 muted" style="margin: 0">Periksa ejaan, ketik sebagian nama saja, atau hapus filter.</p>
            <button type="button" class="btn btn-ghost btn-sm r-tap" style="padding-left: 0" @click="resetCari">Hapus pencarian dan filter</button>
          </div>
          <p v-if="kosongAwal" class="b2 muted" style="margin: 0">Belum ada rekan lain di departemen Anda. Cari nama atau pakai filter.</p>
        </section>

        <label class="r-baris" :style="{ border: `1px solid ${none ? 'var(--action)' : 'var(--field-stroke)'}`, borderRadius: '8px', background: none ? 'var(--action-soft)' : undefined }">
          <input type="checkbox" :checked="none" @change="toggleNone($event)" />
          <span class="flex flex-col"><span class="r-b1s">Tidak ada yang sesuai</span><span class="b2 muted">Pilih ini bila tidak ada rekan yang cocok.</span></span>
        </label>
      </main>

      <div
        class="flex items-center gap-2"
        :style="{ flex: 'none', padding: '8px 8px 8px 20px', borderTop: '1px solid var(--line-grey)', background: penuh ? 'var(--status-warn-bg)' : 'var(--bg-light-secondary)' }"
      >
        <div class="flex flex-col" style="flex: 1; min-width: 0" aria-live="polite">
          <span class="b2s tnum">{{ hitungTeks }}</span>
          <span class="b3 muted" style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis">{{ namaDipilih }}</span>
        </div>
        <button v-if="sel.length" type="button" class="btn btn-ghost r-tap" @click="sheet = 'dipilih'">Lihat</button>
      </div>
      <footer class="flex gap-2" style="flex: none; padding: 8px 20px 16px; background: var(--bg-light)">
        <button type="button" class="btn btn-secondary r-big" style="flex: 1" @click="kembali"><i class="ri-arrow-left-s-line" aria-hidden="true"></i>Kembali</button>
        <button type="button" class="btn btn-primary r-big" style="flex: 2" @click="lanjut">
          <template v-if="dariPeriksa">Kembali ke periksa</template>
          <template v-else-if="nextItem">Lanjut<i class="ri-arrow-right-s-line" aria-hidden="true"></i></template>
          <template v-else>Periksa dan kirim</template>
        </button>
      </footer>
    </div>

    <!-- Lembar: filter lain -->
    <Lembar :open="sheet === 'filter'" title="Saring rekan" @close="sheet = null">
      <fieldset v-for="g in groups" :key="g.key" style="border: 0; margin: 0; padding: 0">
        <legend class="r-b1s" style="margin-bottom: 8px">{{ g.judul }}</legend>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="o in g.opsi"
            :key="o.value"
            type="button"
            :class="['r-chip', f[g.key] === o.value ? 'r-chip-on' : '']"
            :aria-pressed="f[g.key] === o.value"
            :disabled="o.count === 0 && f[g.key] !== o.value"
            @click="pickF(g.key, o.value)"
          >
            {{ o.value }}<span class="muted tnum"> {{ o.count }}</span>
          </button>
        </div>
        <p v-if="g.kosong" class="b2 muted" style="margin: 0">Pilih divisi atau departemen dulu.</p>
      </fieldset>
      <p v-if="!groups.length" class="b2 muted" style="margin: 0">Memuat pilihan filter…</p>
      <p class="b3 muted" style="margin: 0">Kantor cabang hanya muncul bila perusahaan mengisi datanya.</p>
      <template #kaki>
        <button type="button" class="btn btn-secondary r-big" style="flex: 1" @click="clearF">Hapus</button>
        <button type="button" class="btn btn-primary r-big" style="flex: 2" @click="sheet = null">
          Tampilkan {{ filtered ? listTotal : (fopts?.total ?? '') }} orang
        </button>
      </template>
    </Lembar>

    <!-- Lembar: daftar dipilih -->
    <Lembar :open="sheet === 'dipilih'" :title="hitungTeks" @close="sheet = null">
      <ul class="flex flex-col" style="list-style: none; margin: 0; padding: 0">
        <li v-for="p in sel" :key="p.id" class="flex items-center gap-2" style="min-height: 56px; border-bottom: 1px solid var(--line-grey)">
          <span class="flex flex-col" style="flex: 1; min-width: 0"><span class="r-b1s">{{ p.name }}</span><span class="b3 muted">{{ p.position }}{{ p.branch ? ` · ${p.branch}` : '' }}</span></span>
          <button type="button" class="btn btn-ghost r-tap" :aria-label="`Hapus ${p.name}`" @click="remove(p)">Hapus</button>
        </li>
      </ul>
      <p v-if="!sel.length" class="b2 muted" style="margin: 0">Belum ada rekan yang dipilih.</p>
      <template #kaki>
        <button type="button" class="btn btn-primary r-big r-full" @click="sheet = null">Selesai</button>
      </template>
    </Lembar>

    <!-- Lembar: menu -->
    <Lembar :open="sheet === 'menu'" title="Menu" @close="sheet = null">
      <div class="flex flex-col" style="gap: 4px">
        <h3 class="b2s muted" style="margin: 0">Pertanyaan</h3>
        <ol style="list-style: none; margin: 0; padding: 0">
          <li v-for="(i, k) in tampil" :key="i.code">
            <button type="button" class="r-menu-item" @click="toNo(i.no)">
              <span class="b2s tnum" style="width: 20px">{{ k + 1 }}</span>
              <span class="b2" style="flex: 1; min-width: 0">{{ i.networkLabel }}</span>
              <span :class="statusOf(i).pill">{{ statusOf(i).text }}</span>
            </button>
          </li>
        </ol>
        <h3 class="b2s muted" style="margin: 12px 0 0">Lainnya</h3>
        <button type="button" class="r-menu-item" @click="go('/isi/periksa')"><i class="ri-list-check-2" aria-hidden="true"></i>Periksa dan kirim</button>
        <button type="button" class="r-menu-item" @click="keluar('dulu')"><i class="ri-time-line" aria-hidden="true"></i>Keluar dulu, jawaban aman</button>
        <button type="button" class="r-menu-item" @click="go('/isi/data-saya')"><i class="ri-shield-check-line" aria-hidden="true"></i>Data saya dan persetujuan</button>
        <button type="button" class="r-menu-item" @click="keluar('perangkat')"><i class="ri-logout-box-r-line" aria-hidden="true"></i>Keluar dari perangkat ini</button>
      </div>
    </Lembar>
  </div>
  <LembarKosong :open="!!tanya" :nama="tanya?.nama ?? ''" :bisa-tidak-ada="tanya?.tidakAda ?? true" @batal="tanya = null" @tidak-ada="lembarTidakAda" @kosongkan="lembarKosongkan" />
</template>
