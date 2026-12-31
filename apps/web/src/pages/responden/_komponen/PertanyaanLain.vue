<script setup lang="ts">
/**
 * A3b · isi pertanyaan selain pilih rekan: Ya atau Tidak, pilih divisi, jawaban teks.
 * Simpan otomatis (Ya/Tidak langsung, divisi dan teks setelah jeda), pertanyaan lanjutan muncul sesuai jawaban.
 * Ponsel: satu kolom (B3). Laptop ≥ 1024 px: kerangka B5 yang sama dengan pertanyaan pilih rekan
 * (kepala, menu pertanyaan di kiri, kartu di tengah, privasi di kanan).
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router';
import { ApiError, get, put } from '@/lib/api';
import { fmtTime } from '@/lib/format';
import RespFrame from './RespFrame.vue';
import KerangkaLaptop from './KerangkaLaptop.vue';
import PitaUbah from './PitaUbah.vue';
import LembarKosong from './LembarKosong.vue';
import { answeredCount, berikut, lastSaved, posisi, sebelum, statusButir, tandaiStatus, terlihat, totalWajib, useSaya, type AnswerStatus, type Saya } from './saya';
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
  /** Tautan diterbitkan ulang sesudah jawaban ini disimpan: isinya tidak ditampilkan lagi (tetap tersimpan). */
  hidden?: boolean;
  pilihan: { id: string; name: string }[];
  jawaban: { nilai: 'ya' | 'tidak' | null; unitIds: string[]; teks: string };
};

const butir = computed(() => props.saya.items[props.no - 1]);
const tampil = computed(() => terlihat(props.saya));
const pos = computed(() => posisi(props.saya, props.no));
const prevItem = computed(() => sebelum(props.saya, props.no));
const nextItem = computed(() => berikut(props.saya, props.no));
const answered = computed(() => answeredCount(props.saya));
const wajib = computed(() => totalWajib(props.saya));

// ------------------------------------------------------------ tata letak
const mq = window.matchMedia('(min-width: 1024px)');
const desktop = ref(mq.matches);
const onMq = (e: MediaQueryListEvent) => (desktop.value = e.matches);

const item = ref<ItemRes | null>(null);
const loadErr = ref('');
const nilai = ref<'ya' | 'tidak' | null>(null);
const units = ref<string[]>([]);
const teks = ref('');
const dihapusInfo = ref('');
const disembunyikan = ref(false);

async function loadItem() {
  loadErr.value = '';
  try {
    const r = await get<ItemRes>(`/r/butir/${encodeURIComponent(butir.value.code)}`);
    item.value = r;
    nilai.value = r.jawaban.nilai;
    units.value = [...r.jawaban.unitIds];
    teks.value = r.jawaban.teks;
    disembunyikan.value = !!r.hidden;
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
    const r = await put<{ status: AnswerStatus; count: number; stepsDone: number; respondentStatus: Saya['status']; savedAt: string; dihapus: number; answersChangedAt: string | null }>(
      `/r/jawaban/${encodeURIComponent(butir.value.code)}`,
      body(),
    );
    save.state = 'saved';
    save.msg = '';
    lastSaved.value = new Date(r.savedAt);
    butir.value.status = r.status;
    butir.value.count = r.count;
    disembunyikan.value = false;
    if (item.value.kind === 'ya_tidak') {
      butir.value.nilai = nilai.value;
      // Lanjutan yang tidak berlaku lagi: jawabannya dihapus server, kosongkan juga di layar.
      for (const i of props.saya.items)
        if (i.showIf?.code === butir.value.code && i.showIf.jawab !== nilai.value) Object.assign(i, { status: 'unanswered', count: 0, nilai: null });
      dihapusInfo.value = r.dihapus ? `Jawaban di ${r.dihapus} pertanyaan lanjutan dihapus karena tidak berlaku lagi.` : '';
    }
    props.saya.stepsDone = r.stepsDone;
    tandaiStatus(props.saya, r.respondentStatus, r.answersChangedAt);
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
/** Grup radio Ya/Tidak: panah memindah pilihan dan fokus (tabindex bergulir, pola WAI-ARIA). */
const YT = ['ya', 'tidak'] as const;
const fokusYT = computed(() => nilai.value ?? 'ya');
async function ytKey(e: KeyboardEvent, v: 'ya' | 'tidak') {
  const k = YT.indexOf(v);
  const j = ['ArrowDown', 'ArrowRight'].includes(e.key) ? (k + 1) % 2 : ['ArrowUp', 'ArrowLeft'].includes(e.key) ? (k + 1) % 2 : e.key === ' ' || e.key === 'Enter' ? k : -1;
  if (j < 0) return;
  e.preventDefault();
  pilihYaTidak(YT[j]);
  await nextTick();
  document.getElementById(`pl-yt-${YT[j]}`)?.focus();
}
/** Lanjutan dari pertanyaan Ya/Tidak ini: yang dilewati dan yang akan muncul, sesuai jawaban sekarang. */
const lanjutan = computed(() => props.saya.items.filter((i) => i.showIf?.code === butir.value.code));
const infoLanjutan = computed(() => {
  if (item.value?.kind !== 'ya_tidak' || !nilai.value || !lanjutan.value.length) return '';
  const jawab = nilai.value === 'ya' ? 'Ya' : 'Tidak';
  const muncul = lanjutan.value.filter((i) => i.showIf!.jawab === nilai.value).length;
  const lewat = lanjutan.value.length - muncul;
  if (muncul && lewat) return `Karena Anda menjawab ${jawab}, ${muncul} pertanyaan lanjutan muncul berikutnya dan ${lewat} dilewati.`;
  if (muncul) return `Karena Anda menjawab ${jawab}, ${muncul} pertanyaan lanjutan muncul berikutnya.`;
  return `Pertanyaan lanjutan dilewati karena Anda menjawab ${jawab}.`;
});
/** Status di menu laptop; butir yang sedang dibuka memakai isian di layar. */
function statusOf(i: Saya['items'][number]) {
  if (i.no !== props.no || !item.value) return statusButir(i);
  if (item.value.kind === 'ya_tidak') return { text: nilai.value ? (nilai.value === 'ya' ? 'Ya' : 'Tidak') : 'Sedang diisi', pill: 'pill pill-brand' };
  if (item.value.kind === 'divisi') return { text: units.value.length ? `${units.value.length} divisi` : 'Sedang diisi', pill: 'pill pill-brand' };
  return { text: teks.value.trim() ? 'Terisi' : 'Sedang diisi', pill: 'pill pill-brand' };
}
const penuh = computed(() => !!item.value && units.value.length >= item.value.maxUnits);
function toggleUnit(id: string) {
  if (units.value.includes(id)) {
    const lepas = () => {
      units.value = units.value.filter((x) => x !== id);
      schedule(500);
    };
    // MVP-B4f: melepas divisi terakhir di pertanyaan wajib setelah jawaban terkirim → tanya dulu.
    if (modeUbah.value && butir.value.wajib !== false && units.value.length === 1) tanya.value = { terapkan: lepas, nama: namaUnit(id) };
    else lepas();
    return;
  }
  if (penuh.value) return;
  units.value = [...units.value, id];
  schedule(500);
}

// ------------------------------------------------------------ MVP-B4f mengubah jawaban yang sudah terkirim
const modeUbah = computed(() => props.saya.status === 'complete');
const tanya = ref<{ terapkan: () => void; nama: string } | null>(null);
function lembarKosongkan() {
  const t = tanya.value;
  tanya.value = null;
  t?.terapkan();
}
/** Pilih divisi wajib yang kosong setelah jawaban pernah terkirim (status kembali Sebagian). */
const kosongSetelahKirim = computed(
  () => !modeUbah.value && !!props.saya.pernahTerkirimAt && item.value?.kind === 'divisi' && butir.value.wajib !== false && !units.value.length && !disembunyikan.value,
);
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
  mq.addEventListener('change', onMq);
  window.addEventListener('beforeunload', beforeUnload);
  void loadItem();
});
onBeforeUnmount(() => {
  mq.removeEventListener('change', onMq);
  window.removeEventListener('beforeunload', beforeUnload);
});

const sisaKarakter = computed(() => TEKS_MAKS - teks.value.length);
const namaUnit = (id: string) => item.value?.pilihan.find((p) => p.id === id)?.name ?? '';
</script>

<template>
  <component
    :is="desktop ? KerangkaLaptop : RespFrame"
    v-bind="desktop ? { saya, no, saveState: save.state, saveText, saveMsg: save.msg, statusOf } : { company: saya.companyName }"
    @keluar="keluar('perangkat')"
    @pilih="toNo"
    @ulang="run()"
  >
    <section
      :class="desktop ? 'card flex flex-col' : 'pl-isi'"
      :style="desktop ? { flex: '999 1 560px', minWidth: 0, gap: '20px', paddingBottom: 0 } : {}"
      aria-labelledby="pl-tanya"
    >
      <!-- Ponsel: nomor, status simpan, dan bilah kemajuan di atas pertanyaan. -->
      <div v-if="!desktop" class="flex flex-col gap-2">
        <div class="flex items-center justify-between gap-3">
          <span class="b3s muted tnum">Pertanyaan {{ pos.ke }} dari {{ pos.dari }} · {{ butir.networkLabel }}</span>
          <span
            class="b3s flex items-center gap-1"
            role="status"
            :style="{ color: save.state === 'error' ? 'var(--status-alert-text)' : save.state === 'saving' ? 'var(--text-black-secondary)' : 'var(--status-good-text)' }"
          >
            <template v-if="saveText"><i :class="save.state === 'error' ? 'ri-error-warning-line' : 'ri-checkbox-circle-line'" aria-hidden="true" style="font-size: 16px"></i>{{ saveText }}</template>
          </span>
        </div>
        <div class="flex" style="gap: 4px" role="img" :aria-label="`${answered} dari ${wajib} pertanyaan wajib sudah dijawab`">
          <span v-for="i in tampil" :key="i.code" :class="['r-seg', i.no === no ? 'r-seg-cur' : i.status !== 'unanswered' ? 'r-seg-done' : '']"></span>
        </div>
      </div>
      <span v-else class="b3s muted tnum">Pertanyaan {{ pos.ke }} dari {{ pos.dari }} · {{ butir.networkLabel }}</span>

      <div v-if="!desktop && save.state === 'error'" role="alert" class="r-err">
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
          <h1 id="pl-tanya" :class="desktop ? 'h1' : 'h2'" style="margin: 0">{{ item.text }}</h1>
          <p v-if="item.kind === 'divisi' && item.pilihan.length" class="b2 muted" style="margin: 0">Pilih paling banyak {{ item.maxUnits }}. Divisi Anda sendiri tidak ditampilkan.</p>
          <p v-else-if="item.kind === 'teks'" class="b2 muted" style="margin: 0">Boleh dikosongkan. Tulis singkat dengan kata-kata Anda sendiri.</p>
        </div>
        <PitaUbah v-if="modeUbah" />
        <div v-if="kosongSetelahKirim" class="r-warnbox flex flex-col gap-1" role="status">
          <span class="b2s flex gap-2 items-center"><i class="ri-error-warning-line" aria-hidden="true"></i>Pertanyaan ini kosong</span>
          <span class="b2">Jawaban Anda belum terkirim lagi. Pilih divisi, lalu kirim dari layar Periksa.</span>
        </div>

        <div v-if="disembunyikan" class="info flex gap-2 items-start">
          <i class="ri-information-line" aria-hidden="true" style="font-size: 20px; flex: none"></i>
          <span>Tautan Anda baru diterbitkan ulang. Demi keamanan, jawaban yang sudah Anda isi di pertanyaan ini tidak ditampilkan lagi. Jawaban tetap tersimpan; mengisi ulang akan menggantinya.</span>
        </div>

        <!-- Ya atau Tidak -->
        <div v-if="item.kind === 'ya_tidak'" class="flex flex-col gap-2">
          <div role="radiogroup" aria-labelledby="pl-tanya" class="flex flex-col gap-2">
            <button
              v-for="v in YT"
              :id="`pl-yt-${v}`"
              :key="v"
              type="button"
              role="radio"
              :aria-checked="nilai === v"
              :tabindex="fokusYT === v ? 0 : -1"
              :class="['r-cek', nilai === v ? 'r-cek-on' : '']"
              style="align-items: center; text-align: left; width: 100%"
              @click="pilihYaTidak(v)"
              @keydown="ytKey($event, v)"
            >
              <i :class="nilai === v ? 'ri-radio-button-line' : 'ri-checkbox-blank-circle-line'" aria-hidden="true" style="font-size: 22px; color: var(--action)"></i>
              <span class="r-b1s">{{ v === 'ya' ? 'Ya' : 'Tidak' }}</span>
            </button>
          </div>
          <div role="status" class="flex flex-col gap-2">
            <p v-if="dihapusInfo" class="r-warn b2">
              <i class="ri-error-warning-line" aria-hidden="true"></i><span>{{ dihapusInfo }}</span>
            </p>
            <p v-if="infoLanjutan" class="b2 muted flex items-start gap-1" style="margin: 0">
              <i class="ri-corner-down-right-line" aria-hidden="true"></i><span>{{ infoLanjutan }}</span>
            </p>
          </div>
        </div>

        <!-- Pilih divisi -->
        <div v-else-if="item.kind === 'divisi'" class="flex flex-col gap-3">
          <p v-if="!item.pilihan.length" class="info flex gap-2 items-start" style="margin: 0">
            <i class="ri-information-line" aria-hidden="true" style="font-size: 20px; flex: none"></i>
            <span>Tidak ada divisi lain yang bisa dipilih untuk Anda. Pertanyaan ini boleh dilewati.</span>
          </p>
          <template v-else>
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
              <template v-else-if="disembunyikan">Pilih ulang bila ingin mengganti jawaban sebelumnya.</template>
              <template v-else>Belum ada divisi yang dipilih.</template>
            </p>
          </template>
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

      <!-- Laptop: tombol di kaki kartu, sama dengan pertanyaan pilih rekan. -->
      <div
        v-if="desktop"
        class="flex flex-wrap items-center justify-between gap-3"
        style="position: sticky; bottom: 0; z-index: 1; margin: 0 -20px; padding: 12px 20px; background: var(--bg-light); border-top: 1px solid var(--line-grey); border-radius: 0 0 12px 12px"
      >
        <button type="button" class="btn btn-secondary" @click="kembali"><i class="ri-arrow-left-s-line" aria-hidden="true"></i>{{ prevItem ? 'Pertanyaan sebelumnya' : 'Kembali' }}</button>
        <button type="button" class="btn btn-primary" :disabled="!item" @click="lanjut">
          {{ dariPeriksa ? 'Kembali ke periksa' : nextItem ? 'Pertanyaan berikutnya' : 'Periksa dan kirim' }}<i class="ri-arrow-right-s-line" aria-hidden="true"></i>
        </button>
      </div>
    </section>

    <template v-if="!desktop" #kaki>
      <button type="button" class="btn btn-primary r-big r-full" :disabled="!item" @click="lanjut">
        {{ dariPeriksa ? 'Kembali ke periksa' : nextItem ? 'Lanjut' : 'Periksa dan kirim' }}<i class="ri-arrow-right-s-line" aria-hidden="true"></i>
      </button>
      <div class="flex gap-2">
        <button type="button" class="btn btn-secondary r-tap" style="flex: 1" @click="kembali"><i class="ri-arrow-left-s-line" aria-hidden="true"></i>{{ prevItem ? 'Sebelumnya' : 'Kembali' }}</button>
        <button type="button" class="btn btn-ghost r-tap" style="flex: 1" @click="keluar('dulu')">Keluar dulu</button>
      </div>
    </template>
  </component>
  <LembarKosong :open="!!tanya" :nama="tanya?.nama ?? ''" :bisa-tidak-ada="false" @batal="tanya = null" @tidak-ada="tanya = null" @kosongkan="lembarKosongkan" />
</template>

<style scoped>
/* Ponsel: bagian isi mengikuti susunan kolom RespFrame. */
.pl-isi { display: contents; }
</style>
