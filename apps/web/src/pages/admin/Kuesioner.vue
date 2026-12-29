<script setup lang="ts">
/**
 * A3 · Kuesioner (desain MVP-A3 + A3b): admin melihat; tim analis memilih jaringan, mengunci, membuka kunci.
 * US-66: tim analis bisa membuat aspek, jaringan, dan pertanyaan baru (atau menyalin item bank pertanyaan standar lalu mengubahnya).
 * A3b: jenis jawaban (pilih rekan, Ya atau Tidak, pilih divisi, jawaban teks), pertanyaan lanjutan ("muncul bila … dijawab Ya"),
 * paket bank pertanyaan standar "Hambatan koordinasi", urutan, dan koreksi teks (salah ketik) oleh admin perusahaan atau tim analis.
 */
import { computed, nextTick, ref, watch } from 'vue';
import AppShell from '@/components/shell/AppShell.vue';
import LoadState from '@/components/ui/LoadState.vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import { ApiError, get, post, put } from '@/lib/api';
import { fmtDate, fmtTglJamPendek } from '@/lib/format';
import { JENIS_IKON, JENIS_LABEL, batasKoreksi, jarakKata, type JenisJawaban, type Syarat } from '@/lib/jenis';
import { useAuth } from '@/stores/auth';
import { useToast } from '@/stores/toast';
import PageHero from './_komponen/PageHero.vue';
import Notice from './_komponen/Notice.vue';
import { errMsg, useLoad } from './_komponen/useLoad';

type Item = {
  code: string; network: string; networkLabel: string; text: string; aspect?: string; custom?: boolean;
  kind?: JenisJawaban; showIf?: Syarat; maxUnits?: number; paket?: string; lanjutan?: string[];
};
type Net = { key: string; label: string; desc: string; selected: boolean; items: Item[] };
type Paket = { key: string; label: string; desc: string; selected: boolean; items: Item[] };
type Bank = {
  code: string; network: string; networkLabel: string; networkDesc: string | null; aspect: string; text: string; basedOn: string | null; used: boolean;
  kind: JenisJawaban; maxUnits: number | null;
};
type Pilihan = { key: string; label: string; custom: boolean };
type Koreksi = { code: string; lama: string; baru: string; alasan: string; oleh: string; peran: string; at: string; jawabanSebelum: number };
type Q = {
  companyName: string; waveStatus: string; locked: boolean; lockedAt: string | null; lockedBy: string | null; version: string; contentHash: string | null;
  pickLimit: number; networkLimit: number; networks: Net[]; pakets: Paket[]; items: Item[]; questions: number; networksUsed: number; minutes: number; minutesMin: number;
  pengantar: { paragraf: string[]; bawaan: boolean; nama: string | null; jabatan: string | null };
  consentText: string[]; consentVersion: string; analysts: string[]; canEdit: boolean; canUnlock: boolean; canCorrect: boolean; corrections: Koreksi[];
  /** Jumlah responden yang sudah menjawab per pertanyaan (sesudah survei dibuka). */
  jawaban: Record<string, number>;
  bank: Bank[]; networkChoices: Pilihan[]; aspects: string[];
};

const auth = useAuth();
const toast = useToast();
const isAdmin = computed(() => auth.role === 'company_admin');
const { data, loading, error, load } = useLoad(() => get<Q>('/admin/kuesioner'));

const kindOf = (i: { kind?: JenisJawaban }): JenisJawaban => i.kind ?? 'rekan';
const sel = ref<string[]>([]);
const tersimpan = () => data.value?.networks.filter((n) => n.selected).map((n) => n.key) ?? [];
watch(data, (d) => d && (sel.value = tersimpan()), { immediate: true });
const items = computed(() => data.value?.items ?? []);
const byCode = computed(() => new Map(items.value.map((i) => [i.code, i])));
const adaIsi = computed(() => items.value.length > 0);
const nNet = computed(() => data.value?.networksUsed ?? 0);
const nQ = computed(() => items.value.length);
const nDasar = computed(() => items.value.filter((i) => !i.showIf).length);
const adaLanjutan = computed(() => nDasar.value < nQ.value);
const menitTeks = computed(() => {
  const d = data.value;
  if (!d) return '';
  return d.minutesMin < d.minutes ? `±${d.minutesMin}–${d.minutes} menit` : `±${d.minutes} menit`;
});
/** "9 pertanyaan (bisa bertambah 3 sesuai jawaban)": sama dengan kalimat di layar sambutan responden. */
const jumlahTeks = computed(() => `${nDasar.value} pertanyaan${adaLanjutan.value ? ` (bisa bertambah ${nQ.value - nDasar.value} sesuai jawaban)` : ''}`);
const beban = computed(() => {
  const n = nNet.value;
  const lim = data.value?.networkLimit ?? 8;
  if (!nQ.value) return { label: 'Belum ada', cls: '', text: 'Pilih jaringan untuk melihat beban isi.' };
  if (n > lim) return { label: 'Berat', cls: 'kpi-alert', text: 'Terlalu panjang. Pindahkan sebagian jaringan ke gelombang berikutnya.' };
  if (n > 4) return { label: 'Sedang', cls: 'kpi-warn', text: 'Masih dalam batas, tetapi mulai melelahkan.' };
  return { label: 'Ringan', cls: 'kpi-good', text: 'Saat ini masih ringan.' };
});
/** Judul kelompok muncul tiap kali jaringan pertanyaan dasar berganti; lanjutan ikut kelompok induknya. */
const baris = computed(() => {
  let lalu = '';
  return items.value.map((i) => {
    const kelompok = !i.showIf && i.networkLabel !== lalu ? i.networkLabel : null;
    if (!i.showIf) lalu = i.networkLabel;
    const desc = kelompok ? (data.value?.networks.find((n) => n.key === i.network)?.desc ?? '') : '';
    return { i, kelompok, desc };
  });
});
/** Posisi blok (induk + lanjutannya) untuk tombol naik/turun. */
function bisaPindah(i: Item, arah: 'naik' | 'turun') {
  const list = items.value;
  if (i.showIf) {
    const saudara = list.filter((x) => x.showIf?.code === i.showIf!.code);
    const k = saudara.findIndex((x) => x.code === i.code);
    return arah === 'naik' ? k > 0 : k < saudara.length - 1;
  }
  const dasar = list.filter((x) => !x.showIf);
  const k = dasar.findIndex((x) => x.code === i.code);
  return arah === 'naik' ? k > 0 : k < dasar.length - 1;
}
const sumber = (i: Item) => (i.paket ? `paket ${data.value?.pakets.find((p) => p.key === i.paket)?.label ?? 'bank pertanyaan standar'}` : i.custom ? `bank soal ${data.value?.companyName ?? ''}` : 'bank pertanyaan standar');
const syaratTeks = (s: Syarat) => `Muncul bila ${s.code} dijawab ${s.jawab === 'ya' ? 'Ya' : 'Tidak'}`;

const infoOpen = ref(false);
const notice = ref('');
const lockErr = ref(false);
const actErr = ref('');

const status = computed(() => {
  const d = data.value;
  if (!d) return { text: '', cls: '', icon: '' };
  return d.locked ? { text: `Dikunci · v${d.version}`, cls: 'pill-good', icon: 'ri-lock-line' } : { text: 'Draf · belum dikunci', cls: 'pill-warn', icon: 'ri-edit-line' };
});
const analystName = computed(() => data.value?.analysts.join(', ') || 'tim analis');
const heroStatus = computed(() => {
  const d = data.value;
  if (!d) return '';
  const by = `Dikunci ${d.lockedBy ?? 'tim analis'} (tim analis), ${fmtDate(d.lockedAt)}`;
  if (isAdmin.value && d.locked) return `${by} · bank pertanyaan standar v${d.version}. Anda tidak perlu mengubah apa pun di sini.`;
  if (isAdmin.value) return `Tim analis (${analystName.value}) sedang menyusun kuesioner. Anda diberi tahu lewat email setelah dikunci.`;
  if (d.locked) return d.canUnlock ? `${by} · bank pertanyaan standar v${d.version}. Buka kunci hanya bisa sebelum survei dijadwalkan.` : `${by} · bank pertanyaan standar v${d.version}. Survei sudah dijadwalkan, kunci tidak bisa dibuka.`;
  return `Draf: ${nNet.value} jaringan, ${jumlahTeks.value}, ${menitTeks.value}. Kunci agar admin bisa menjadwalkan survei.`;
});

/** Aksi yang mengganti seluruh data kuesioner; galat ditampilkan, pilihan jaringan dikembalikan ke yang tersimpan. */
const busyKey = ref('');
async function jalankan(key: string, aksi: () => Promise<Q>, pesan?: string) {
  if (busyKey.value) return false;
  busyKey.value = key;
  actErr.value = '';
  try {
    data.value = await aksi();
    lockErr.value = false;
    if (pesan) notice.value = pesan;
    return true;
  } catch (e) {
    sel.value = tersimpan();
    actErr.value = e instanceof ApiError && e.code === 'validation' ? Object.values(e.fields)[0] ?? e.message : errMsg(e);
    return false;
  } finally {
    busyKey.value = '';
  }
}
/** Jaringan bank pertanyaan standar langsung tersimpan saat dicentang. */
function ubahJaringan() {
  if (!sel.value.length && !items.value.some((i) => i.custom || i.paket)) {
    sel.value = tersimpan();
    lockErr.value = true;
    return;
  }
  void jalankan('jaringan', () => put<Q>('/admin/kuesioner/jaringan', { networks: sel.value }));
}
async function saveDraft() {
  if (await jalankan('draf', () => put<Q>('/admin/kuesioner/jaringan', { networks: sel.value }))) notice.value = 'Draf tersimpan.';
}
async function pakaiPaket(p: Paket, on: boolean, lanjutan?: 'hapus' | 'selalu') {
  if (busyKey.value) return;
  busyKey.value = `paket-${p.key}`;
  actErr.value = '';
  try {
    data.value = await put<Q>(`/admin/kuesioner/paket/${p.key}`, lanjutan ? { pakai: on, lanjutan } : { pakai: on });
    lockErr.value = false;
    lepas.value = null;
    notice.value = on ? `Paket "${p.label}" dipakai: ${p.items.length} pertanyaan ditambahkan di akhir kuesioner.` : `Paket "${p.label}" dilepas.${pesanLanjutan(lanjutan)}`;
  } catch (e) {
    if (e instanceof ApiError && e.code === 'has_followups') lepas.value = { kode: `Paket "${p.label}"`, p, lanjutan: (e.data.lanjutan as string[]) ?? [] };
    else actErr.value = errMsg(e);
  } finally {
    busyKey.value = '';
  }
}
/** Naik/turun; fokus tetap di tombol yang sama (atau tombol arah sebaliknya bila sudah di ujung). */
async function pindah(i: Item, arah: 'naik' | 'turun') {
  if (busyKey.value) return;
  await jalankan(`pindah-${i.code}`, () => post<Q>('/admin/kuesioner/urutan', { code: i.code, arah }));
  await nextTick();
  const sama = document.getElementById(`a3-${arah}-${i.code}`) as HTMLButtonElement | null;
  const lain = document.getElementById(`a3-${arah === 'naik' ? 'turun' : 'naik'}-${i.code}`) as HTMLButtonElement | null;
  (sama && !sama.disabled ? sama : lain)?.focus();
}
const pesanLanjutan = (l?: 'hapus' | 'selalu') => (l === 'hapus' ? ' Pertanyaan lanjutannya ikut dilepas.' : l === 'selalu' ? ' Pertanyaan lanjutannya sekarang selalu muncul.' : '');

// ---------- Bank soal (US-66) ----------
/** Melepas pertanyaan bank soal atau paket yang menjadi syarat pertanyaan lain: tanya dulu. */
const lepas = ref<{ kode: string; b?: Bank; p?: Paket; lanjutan: string[] } | null>(null);
function putuskanLepas(l: 'hapus' | 'selalu') {
  const x = lepas.value;
  if (!x) return;
  if (x.b) void pakaiBank(x.b, false, l);
  else if (x.p) void pakaiPaket(x.p, false, l);
}
async function pakaiBank(b: Bank, on: boolean, lanjutan?: 'hapus' | 'selalu') {
  if (busyKey.value) return;
  busyKey.value = `bank-${b.code}`;
  actErr.value = '';
  try {
    data.value = await put<Q>(`/admin/kuesioner/bank/${b.code}`, lanjutan ? { pakai: on, lanjutan } : { pakai: on });
    lockErr.value = false;
    lepas.value = null;
    notice.value = on ? `${b.code} dipakai di kuesioner.` : `${b.code} dilepas dari kuesioner.${pesanLanjutan(lanjutan)}`;
  } catch (e) {
    if (e instanceof ApiError && e.code === 'has_followups') lepas.value = { kode: b.code, b, lanjutan: (e.data.lanjutan as string[]) ?? [] };
    else actErr.value = errMsg(e);
  } finally {
    busyKey.value = '';
  }
}

const BARU = '__baru';
const JENIS: JenisJawaban[] = ['rekan', 'ya_tidak', 'divisi', 'teks'];
const JENIS_SINGKAT: Record<JenisJawaban, string> = {
  rekan: 'Memilih nama rekan kerja',
  ya_tidak: 'Menjawab Ya atau Tidak',
  divisi: 'Memilih divisi lain',
  teks: 'Menulis jawaban singkat',
};
const JENIS_BANTU: Record<JenisJawaban, string> = {
  rekan: `Responden memilih nama rekan. Awali dengan "Siapa", "Kepada siapa", atau "Dengan siapa".`,
  ya_tidak: 'Responden menjawab Ya atau Tidak. Awali dengan "Apakah". Bisa menjadi pertanyaan syarat untuk pertanyaan lanjutan.',
  divisi: 'Responden memilih divisi lain, bukan nama orang. Sebut "divisi" atau "departemen" di pertanyaan.',
  teks: 'Responden menulis jawaban singkat (paling banyak 500 karakter). Boleh dikosongkan. Hanya tim analis yang membaca jawaban aslinya.',
};
const formOpen = ref(false);
const f = ref({ jenis: 'rekan' as JenisJawaban, jaringan: '', label: '', keterangan: '', aspek: '', teks: '', dariPustaka: '', maks: 3 as 3 | 5, muncul: '' });
const fErr = ref<Record<string, string>>({});
const fBusy = ref(false);
/** Pilihan "kapan muncul": pertanyaan Ya/Tidak yang bukan lanjutan (pertanyaan syarat). */
const pintu = computed(() => items.value.filter((i) => kindOf(i) === 'ya_tidak' && !i.showIf));
const potong = (t: string, n = 70) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
const opsiSyarat = (p: Item, jawab: 'ya' | 'tidak') => `Bila ${p.code} dijawab ${jawab === 'ya' ? 'Ya' : 'Tidak'}: ${potong(p.text)}`;
const formDirty = computed(() => {
  const v = f.value;
  return !!(v.label || v.keterangan || v.aspek || v.muncul || (v.teks && !v.dariPustaka) || (v.jaringan && !v.dariPustaka) || v.jenis !== 'rekan');
});
function bukaForm(dari?: Item) {
  f.value = dari
    ? { jenis: 'rekan', jaringan: dari.network, label: '', keterangan: '', aspek: dari.aspect ?? '', teks: dari.text, dariPustaka: dari.code, maks: 3, muncul: '' }
    : { jenis: 'rekan', jaringan: '', label: '', keterangan: '', aspek: '', teks: '', dariPustaka: '', maks: 3, muncul: '' };
  fErr.value = {};
  actErr.value = '';
  formOpen.value = true;
}
function cekForm() {
  const e: Record<string, string> = {};
  const v = f.value;
  if (v.jenis === 'rekan') {
    if (!v.jaringan) e.jaringan = 'Pilih jaringan, atau buat jaringan baru.';
    if (v.jaringan === BARU && v.label.trim().length < 3) e.label = 'Tulis nama jaringan baru, paling sedikit 3 karakter.';
    else if (v.jaringan === BARU && !/\p{L}{2,}/u.test(v.label)) e.label = 'Nama jaringan harus berupa kata, mis. "Berbagi pengetahuan".';
  }
  if (v.aspek.trim().length < 3) e.aspek = 'Tulis aspek yang diukur, paling sedikit 3 karakter.';
  const t = v.teks.trim();
  if (t.length < 15) e.teks = 'Pertanyaan terlalu pendek. Tulis paling sedikit 15 karakter.';
  else if (!t.endsWith('?')) e.teks = 'Akhiri pertanyaan dengan tanda tanya.';
  else if (v.jenis === 'rekan' && /^(apakah|apa|bagaimana|mengapa|kenapa|berapa|kapan|di ?mana)\b/i.test(t))
    e.teks = 'Pertanyaan ini dijawab ya/tidak atau dengan uraian. Ubah agar dijawab dengan memilih rekan, mis. "Siapa rekan yang …?", atau ganti jenis jawabannya.';
  else if (v.jenis === 'rekan' && !/\b(siapa|kepada siapa|dengan siapa|rekan)\b/i.test(t))
    e.teks = 'Pertanyaan harus dijawab dengan memilih nama rekan, mis. diawali "Siapa", "Kepada siapa", atau "Dengan siapa".';
  else if (v.jenis === 'ya_tidak' && !/^(apakah|adakah|pernahkah|sudahkah|bisakah)\b/i.test(t))
    e.teks = 'Pertanyaan Ya atau Tidak sebaiknya diawali "Apakah", mis. "Apakah ada divisi lain yang …?".';
  else if (v.jenis === 'divisi' && !/\b(divisi|departemen|unit|bagian)\b/i.test(t))
    e.teks = 'Pertanyaan pilih divisi harus menyebut divisi atau departemen, mis. "Divisi mana yang …?".';
  else if (v.dariPustaka && t === data.value?.networks.flatMap((n) => n.items).find((i) => i.code === v.dariPustaka)?.text) e.teks = 'Ubah dulu kalimatnya. Pertanyaan yang sama sudah ada di pustaka baku.';
  return e;
}
// Galat sebuah isian hilang begitu isian itu diubah (tidak menunggu tombol Simpan).
watch(
  () => ({ ...f.value }),
  (baru, lama) => {
    if (!lama) return;
    for (const k of Object.keys(baru) as (keyof typeof baru)[]) if (baru[k] !== lama[k] && fErr.value[k]) delete fErr.value[k];
    if (baru.jaringan !== lama.jaringan) delete fErr.value.label;
    if (baru.jenis !== lama.jenis) {
      delete fErr.value.teks;
      // Pertanyaan Ya/Tidak tidak bisa menjadi lanjutan (jalur hanya satu tingkat).
      if (baru.jenis === 'ya_tidak') f.value.muncul = '';
    }
  },
);
const keSyarat = (s: string): Syarat | null => {
  if (!s) return null;
  const [code, jawab] = s.split('|');
  return { code, jawab: jawab as 'ya' | 'tidak' };
};
async function simpanBank() {
  fErr.value = cekForm();
  if (Object.keys(fErr.value).length) {
    document.getElementById(`a3-f-${Object.keys(fErr.value)[0]}`)?.focus();
    return;
  }
  if (fBusy.value) return;
  fBusy.value = true;
  try {
    const v = f.value;
    const rekan = v.jenis === 'rekan';
    const sebelum = new Set((data.value?.bank ?? []).map((b) => b.code));
    data.value = await post<Q>('/admin/kuesioner/bank', {
      jenis: v.jenis,
      jaringan: rekan && v.jaringan !== BARU ? v.jaringan : null,
      jaringanBaru: rekan && v.jaringan === BARU ? { label: v.label.trim(), keterangan: v.keterangan.trim() || null } : null,
      aspek: v.aspek.trim(),
      teks: v.teks.trim(),
      dariPustaka: v.dariPustaka || null,
      maksPilihan: v.jenis === 'divisi' ? v.maks : null,
      syarat: keSyarat(v.muncul),
    });
    const baru = data.value?.bank.find((b) => !sebelum.has(b.code));
    formOpen.value = false;
    lockErr.value = false;
    notice.value = `Pertanyaan ${baru?.code ?? ''} tersimpan di bank soal ${data.value?.companyName ?? ''} dan dipakai di kuesioner ini.`;
    toast.show(notice.value);
  } catch (e) {
    if (e instanceof ApiError && e.code === 'validation') {
      const m: Record<string, string> = {};
      for (const [k, x] of Object.entries(e.fields)) m[k.startsWith('jaringanBaru') ? 'label' : k === 'syarat' || k.startsWith('syarat.') ? 'muncul' : k === 'maksPilihan' ? 'maks' : k] = x;
      fErr.value = Object.keys(m).length ? m : { teks: e.message };
    } else actErr.value = errMsg(e);
  } finally {
    fBusy.value = false;
  }
}

// ---------- Kapan pertanyaan muncul ----------
const jalur = ref<{ i: Item; nilai: string; err: string } | null>(null);
function bukaJalur(i: Item) {
  actErr.value = '';
  jalur.value = { i, nilai: i.showIf ? `${i.showIf.code}|${i.showIf.jawab}` : '', err: '' };
}
async function simpanJalur() {
  const j = jalur.value;
  if (!j || busyKey.value) return;
  busyKey.value = 'jalur';
  try {
    data.value = await put<Q>(`/admin/kuesioner/syarat/${j.i.code}`, { syarat: keSyarat(j.nilai) });
    const sy = keSyarat(j.nilai);
    notice.value = sy ? `${j.i.code} sekarang muncul bila ${sy.code} dijawab ${sy.jawab === 'ya' ? 'Ya' : 'Tidak'}.` : `${j.i.code} sekarang selalu muncul.`;
    jalur.value = null;
  } catch (e) {
    j.err = e instanceof ApiError && e.code === 'validation' ? Object.values(e.fields)[0] ?? e.message : errMsg(e);
  } finally {
    busyKey.value = '';
  }
}

// ---------- Koreksi teks (salah ketik) ----------
const kor = ref<{ i: Item; teks: string; alasan: string; err: Record<string, string>; general: string } | null>(null);
function bukaKoreksi(i: Item) {
  actErr.value = '';
  kor.value = { i, teks: i.text, alasan: '', err: {}, general: '' };
}
const korDirty = computed(() => !!kor.value && (kor.value.teks.trim() !== kor.value.i.text || !!kor.value.alasan.trim()));
const jalurDirty = computed(() => !!jalur.value && jalur.value.nilai !== (jalur.value.i.showIf ? `${jalur.value.i.showIf.code}|${jalur.value.i.showIf.jawab}` : ''));
const korModal = ref<InstanceType<typeof ModalDialog> | null>(null);
const jalurModal = ref<InstanceType<typeof ModalDialog> | null>(null);
const formModal = ref<InstanceType<typeof ModalDialog> | null>(null);
const kunciModal = ref<InstanceType<typeof ModalDialog> | null>(null);
const korUkur = computed(() => {
  const k = kor.value;
  if (!k) return null;
  // Diukur dari teks saat dikunci (sama dengan server), agar koreksi berulang tidak melampaui batas diam-diam.
  const asli = data.value?.corrections.find((x) => x.code === k.i.code)?.lama ?? k.i.text;
  const j = jarakKata(asli, k.teks.trim());
  return { ...j, batas: batasKoreksi(j.total), dariAsli: asli !== k.i.text };
});
async function simpanKoreksi() {
  const k = kor.value;
  if (!k || busyKey.value) return;
  const err: Record<string, string> = {};
  const t = k.teks.trim();
  if (t.length < 10) err.teks = 'Pertanyaan terlalu pendek.';
  else if (!t.endsWith('?')) err.teks = 'Akhiri pertanyaan dengan tanda tanya.';
  else if (t === k.i.text) err.teks = 'Teks belum diubah.';
  if (k.alasan.trim().length < 5) err.alasan = 'Tulis alasan koreksi, mis. "Salah ketik: kordinasi → koordinasi".';
  k.err = err;
  if (Object.keys(err).length) return;
  busyKey.value = 'koreksi';
  try {
    data.value = await post<Q>('/admin/kuesioner/koreksi', { code: k.i.code, teks: t, alasan: k.alasan.trim() });
    notice.value = `Teks ${k.i.code} dikoreksi. Responden yang membuka pertanyaan ini sesudahnya melihat teks baru.`;
    toast.show(notice.value);
    kor.value = null;
  } catch (e) {
    if (e instanceof ApiError && e.code === 'validation') k.err = { ...e.fields };
    else k.general = errMsg(e);
  } finally {
    busyKey.value = '';
  }
}
const koreksiTampil = computed(() => [...(data.value?.corrections ?? [])].reverse());

// ---------- Kunci ----------
const modal = ref<'lock' | 'unlock' | null>(null);
const confirmChk = ref(false);
const confirmErr = ref(false);
const busy = ref(false);
function openLock() {
  lockErr.value = false;
  if (!adaIsi.value) {
    lockErr.value = true;
    return;
  }
  confirmChk.value = false;
  confirmErr.value = false;
  actErr.value = '';
  modal.value = 'lock';
}
function openUnlock() {
  confirmChk.value = false;
  confirmErr.value = false;
  actErr.value = '';
  modal.value = 'unlock';
}
async function confirm() {
  if (!confirmChk.value) {
    confirmErr.value = true;
    return;
  }
  busy.value = true;
  try {
    if (modal.value === 'lock') {
      data.value = await post<Q>('/admin/kuesioner/kunci');
      notice.value = 'Kuesioner dikunci. Admin perusahaan sudah diberi tahu lewat email.';
    } else {
      data.value = await post<Q>('/admin/kuesioner/buka-kunci');
      notice.value = 'Kunci dibuka dan tercatat. Kuesioner kembali menjadi draf.';
    }
    modal.value = null;
    toast.show(notice.value);
  } catch (e) {
    actErr.value = errMsg(e);
  } finally {
    busy.value = false;
  }
}
const kartu = (on: boolean) => ({
  minHeight: '44px', padding: '10px 12px', borderRadius: '8px', cursor: 'pointer',
  border: `1px solid ${on ? 'var(--action)' : 'var(--line-grey)'}`,
  background: on ? 'var(--action-soft)' : 'var(--bg-light)',
});
</script>

<template>
  <AppShell :breadcrumb="isAdmin ? [{ label: 'Beranda', to: '/admin' }, { label: 'Kuesioner' }] : [{ label: 'Kuesioner' }]">
    <LoadState :loading="loading" :error="error" @retry="load()">
      <template v-if="data">
        <PageHero id="a3-h" eyebrow="Persiapan langkah 2 dari 5" title="Kuesioner" :status="heroStatus">
          <template #pill><span class="pill" :class="status.cls"><i :class="status.icon" aria-hidden="true"></i>{{ status.text }}</span></template>
          <template #actions>
            <template v-if="data.canEdit">
              <button class="btn btn-secondary" type="button" @click="saveDraft()">{{ busyKey === 'draf' ? 'Menyimpan…' : 'Simpan draf' }}</button>
              <button class="btn btn-primary" type="button" :disabled="!adaIsi" :aria-disabled="!adaIsi" @click="openLock"><i class="ri-lock-line" aria-hidden="true"></i>Kunci kuesioner</button>
            </template>
            <RouterLink v-else-if="isAdmin && data.locked && data.waveStatus === 'draft'" class="btn btn-primary" to="/admin/jadwal">Lanjutkan ke Jadwal &amp; akses<i class="ri-arrow-right-s-line" aria-hidden="true"></i></RouterLink>
            <button v-else-if="data.canUnlock" class="btn btn-secondary" type="button" @click="openUnlock"><i class="ri-lock-unlock-line" aria-hidden="true"></i>Buka kunci</button>
          </template>
        </PageHero>

        <Notice v-if="notice" kind="good"><span>{{ notice }}</span></Notice>
        <Notice v-if="(lockErr || !adaIsi) && data.canEdit" :kind="lockErr ? 'alert' : 'warn'"><span><span class="b2s">Pilih minimal 1 jaringan atau 1 pertanyaan dari bank soal.</span> Kuesioner kosong tidak bisa dikunci.</span></Notice>
        <Notice v-if="actErr && !modal && !formOpen" kind="alert"><span>{{ actErr }}</span></Notice>

        <div class="grid gap-6 items-start" style="grid-template-columns: repeat(auto-fit, minmax(min(420px, 100%), 1fr))">
          <section class="card flex flex-col gap-4" aria-labelledby="a3-jar">
            <div>
              <h2 id="a3-jar" class="h2">Jaringan dan pertanyaan</h2>
              <p class="b2 muted" style="margin: 4px 0 0">
                <span class="b2s">Jaringan</span> = satu jenis hubungan kerja yang dipetakan, mis. siapa bekerja sama dengan siapa. Pertanyaan pilih rekan dijawab dengan memilih
                nama rekan, paling banyak {{ data.pickLimit }} per pertanyaan.
              </p>
            </div>
            <fieldset v-if="data.canEdit" class="flex flex-col gap-2 m-0 p-0" style="border: 0" aria-describedby="a3-jar-help">
              <legend class="b3s muted" style="margin-bottom: 8px">Bank pertanyaan standar v{{ data.version }} · centang jaringan yang diukur</legend>
              <label v-for="n in data.networks" :key="n.key" :for="`a3-n-${n.key}`" class="flex items-center gap-3" :style="kartu(sel.includes(n.key))">
                <input :id="`a3-n-${n.key}`" v-model="sel" class="check" type="checkbox" :value="n.key" :disabled="!!busyKey" @change="ubahJaringan" />
                <span class="flex flex-col" style="flex: 1"><span class="b2s">{{ n.label }}</span><span class="b3 muted">{{ n.desc }}</span></span>
                <span class="b3 muted tnum">{{ n.items.length }} pertanyaan</span>
              </label>
              <p id="a3-jar-help" class="help m-0">Centangan langsung tersimpan sebagai draf.</p>
            </fieldset>
            <fieldset v-if="data.canEdit && data.pakets.length" class="flex flex-col gap-2 m-0 p-0" style="border: 0">
              <legend class="b3s muted" style="margin-bottom: 8px">Paket dari bank pertanyaan standar · bukan pilih rekan</legend>
              <label v-for="p in data.pakets" :key="p.key" :for="`a3-p-${p.key}`" class="flex items-start gap-3" :style="kartu(p.selected)">
                <input :id="`a3-p-${p.key}`" class="check" type="checkbox" :checked="p.selected" :disabled="!!busyKey" style="margin-top: 2px" @change="pakaiPaket(p, !p.selected)" />
                <span class="flex flex-col gap-1" style="flex: 1; min-width: 0">
                  <span class="b2s">{{ p.label }}</span>
                  <span class="b3 muted">{{ p.desc }}</span>
                </span>
                <span class="b3 muted tnum">{{ p.items.length }} pertanyaan</span>
              </label>
            </fieldset>
            <fieldset v-if="data.canEdit" class="flex flex-col gap-2 m-0 p-0" style="border: 0" aria-describedby="a3-bank-help">
              <legend class="b3s muted" style="margin-bottom: 8px">Bank soal {{ data.companyName }} · centang pertanyaan yang dipakai</legend>
              <label v-for="b in data.bank" :key="b.code" :for="`a3-b-${b.code}`" class="flex items-start gap-3" :style="kartu(b.used)">
                <input :id="`a3-b-${b.code}`" class="check" type="checkbox" :checked="b.used" :disabled="!!busyKey" style="margin-top: 2px" @change="($event.target as HTMLInputElement).checked = b.used; pakaiBank(b, !b.used)" />
                <span class="flex flex-col gap-1" style="flex: 1; min-width: 0">
                  <span class="b2">{{ b.text }}</span>
                  <span class="b3 muted">
                    {{ b.code }} · {{ JENIS_LABEL[b.kind] }}{{ b.kind === 'rekan' ? ` · ${b.networkLabel}` : '' }} · Aspek: {{ b.aspect }}{{ b.basedOn ? ` · disalin dari ${b.basedOn}` : '' }}
                  </span>
                </span>
              </label>
              <p v-if="!data.bank.length" class="b2 muted m-0">Belum ada pertanyaan buatan {{ data.companyName }}.</p>
              <div>
                <button class="btn btn-secondary" type="button" @click="bukaForm()"><i class="ri-add-line" aria-hidden="true"></i>Tambah pertanyaan baru</button>
              </div>
              <p id="a3-bank-help" class="help m-0">
                Pertanyaan baru tersimpan di bank soal {{ data.companyName }} dan bisa dipakai lagi di gelombang berikutnya. Perusahaan lain tidak bisa melihatnya.
              </p>
            </fieldset>

            <div class="flex flex-col gap-2" aria-labelledby="a3-urut">
              <div class="flex flex-wrap items-baseline justify-between gap-2">
                <h3 id="a3-urut" class="h3 m-0">Urutan pertanyaan yang dilihat responden</h3>
                <span class="b3 muted tnum">{{ nQ }} pertanyaan{{ adaLanjutan ? ` · ${nQ - nDasar} lanjutan` : '' }}</span>
              </div>
              <ol class="flex flex-col gap-2 m-0 p-0" style="list-style: none">
                <li v-for="{ i, kelompok, desc } in baris" :key="i.code" class="flex flex-col gap-2">
                  <div v-if="kelompok" style="margin-top: 8px"><span class="b2s">{{ kelompok }}</span> <span v-if="desc" class="b3 muted">· {{ desc }}</span></div>
                  <div
                    class="flex items-start gap-3"
                    :style="i.showIf ? { marginLeft: '20px', paddingLeft: '12px', borderLeft: '2px solid var(--action-soft-line)' } : {}"
                  >
                    <span class="b3s tnum" style="flex: none; padding: 2px 8px; border-radius: 6px; background: var(--bg-light); border: 1px solid var(--line-grey)">{{ i.code }}</span>
                    <span class="flex flex-col gap-1" style="flex: 1; min-width: 0">
                      <span v-if="i.showIf" class="b3s" style="color: var(--action)"><i class="ri-corner-down-right-line" aria-hidden="true"></i> {{ syaratTeks(i.showIf) }}</span>
                      <span class="b2">{{ i.text }}</span>
                      <span class="flex flex-wrap items-center gap-2">
                        <span class="pill" :class="kindOf(i) === 'rekan' ? 'pill-neutral' : 'pill-info'"><i :class="JENIS_IKON[kindOf(i)]" aria-hidden="true"></i>{{ JENIS_LABEL[kindOf(i)] }}{{ i.maxUnits ? ` · maks ${i.maxUnits}` : '' }}</span>
                        <span class="b3 muted">Aspek: {{ i.aspect ?? '—' }} · {{ sumber(i) }}</span>
                      </span>
                      <span v-if="i.lanjutan?.length" class="b3 muted">Punya {{ i.lanjutan.length }} pertanyaan lanjutan.</span>
                      <span v-if="data.canEdit || (data.canCorrect && data.locked)" class="flex flex-wrap gap-1" style="margin-left: -8px">
                        <template v-if="data.canEdit">
                          <button :id="`a3-naik-${i.code}`" class="btn btn-ghost btn-sm a3-panah" type="button" :disabled="!bisaPindah(i, 'naik')" :aria-label="`Naikkan ${i.code}`" @click="pindah(i, 'naik')"><i class="ri-arrow-up-line" aria-hidden="true"></i></button>
                          <button :id="`a3-turun-${i.code}`" class="btn btn-ghost btn-sm a3-panah" type="button" :disabled="!bisaPindah(i, 'turun')" :aria-label="`Turunkan ${i.code}`" @click="pindah(i, 'turun')"><i class="ri-arrow-down-line" aria-hidden="true"></i></button>
                          <button v-if="!i.paket && !i.lanjutan?.length" class="btn btn-ghost btn-sm" type="button" :aria-label="`Atur kapan ${i.code} muncul`" @click="bukaJalur(i)">
                            <i class="ri-git-branch-line" aria-hidden="true"></i>Kapan muncul
                          </button>
                          <button v-if="!i.custom && !i.paket" class="btn btn-ghost btn-sm" type="button" :aria-label="`Salin ${i.code} lalu ubah`" @click="bukaForm(i)">
                            <i class="ri-file-copy-line" aria-hidden="true"></i>Salin &amp; ubah
                          </button>
                        </template>
                        <button v-if="data.canCorrect && data.locked" class="btn btn-ghost btn-sm" type="button" :aria-label="`Koreksi teks ${i.code}`" @click="bukaKoreksi(i)">
                          <i class="ri-edit-2-line" aria-hidden="true"></i>Koreksi teks
                        </button>
                      </span>
                    </span>
                  </div>
                </li>
              </ol>
              <p v-if="!nQ" class="b2 muted m-0">Belum ada jaringan atau pertanyaan dipilih.</p>
            </div>
            <p class="help m-0">
              Pertanyaan pilih rekan: pilih paling banyak {{ data.pickLimit }} rekan, atau "Tidak ada yang sesuai". Pertanyaan lanjutan hanya muncul bila jawaban pertanyaan induknya
              sesuai.
            </p>
            <p v-if="data.canCorrect && data.locked" class="help m-0">
              Koreksi teks hanya untuk salah ketik atau ejaan. Jenis jawaban, pilihan, dan urutan tidak berubah, dan setiap koreksi tercatat.
            </p>
          </section>

          <div class="flex flex-col gap-6">
            <section class="kpi flex flex-col gap-3" :class="beban.cls" aria-labelledby="a3-beban">
              <div class="flex items-center justify-between gap-3">
                <h2 id="a3-beban" class="b2s m-0">Beban isi untuk responden</h2>
                <button class="btn btn-ghost btn-sm" type="button" :aria-expanded="infoOpen" aria-controls="a3-beban-info" @click="infoOpen = !infoOpen">
                  <i class="ri-information-line" aria-hidden="true"></i>Cara membaca
                </button>
              </div>
              <div class="flex flex-wrap items-baseline gap-3">
                <span class="h2">{{ beban.label }}</span>
                <span class="b2 tnum">{{ jumlahTeks }} · {{ menitTeks }}</span>
              </div>
              <div class="flex gap-1" aria-hidden="true">
                <span
                  v-for="i in data.networkLimit"
                  :key="i"
                  :style="{ flex: 1, height: '8px', borderRadius: '999px', background: i <= nNet ? 'var(--text-black)' : 'var(--color-monochrome-050)' }"
                ></span>
              </div>
              <span class="b2 tnum"><span class="b2s">{{ nNet }} jaringan · batas {{ data.networkLimit }} (diatur tim analis).</span> Makin banyak jaringan, makin lama mengisi dan kualitas jawaban turun. {{ beban.text }}</span>
              <span v-if="nQ && data.pakets.length && !data.pakets.some((p) => p.selected) && !items.some((i) => /hambatan|koordinasi/i.test(i.aspect ?? ''))" class="b3 flex items-start gap-1">
                <i class="ri-information-line" aria-hidden="true"></i>Tanpa pertanyaan hambatan koordinasi, bagian Hambatan antar-unit di hasil survei tidak bisa dihitung.
              </span>
              <span v-if="adaLanjutan" class="b3 muted">Waktu berupa rentang karena {{ nQ - nDasar }} pertanyaan lanjutan hanya muncul bagi sebagian responden.</span>
              <div v-if="infoOpen" id="a3-beban-info" class="section flex flex-col gap-2" style="background: var(--bg-light)">
                <span class="b2">Makin banyak jaringan, makin lama mengisi dan jawaban di akhir cenderung asal. Karena itu disarankan paling banyak {{ data.networkLimit }} jaringan.</span>
                <span class="b2">Angka {{ data.networkLimit }} adalah batas usulan, bukan aturan baku. Pertanyaan Ya/Tidak, pilih divisi, dan teks tidak dihitung sebagai jaringan.</span>
                <span class="b3 muted">Ringan sampai 4 jaringan · sedang 5–{{ data.networkLimit }} · berat lebih dari {{ data.networkLimit }}.</span>
              </div>
            </section>

            <section v-if="koreksiTampil.length" class="card flex flex-col gap-3" aria-labelledby="a3-kor">
              <h2 id="a3-kor" class="h2">Riwayat koreksi teks</h2>
              <div v-for="(k, n) in koreksiTampil" :key="n" class="section flex flex-col gap-1">
                <span class="b3s muted tnum">{{ k.code }} · {{ fmtTglJamPendek(k.at) }} · {{ k.oleh }} ({{ k.peran }})</span>
                <span class="b2"><s class="muted">{{ k.lama }}</s></span>
                <span class="b2">{{ k.baru }}</span>
                <span class="b3 muted">Alasan: {{ k.alasan }} · {{ k.jawabanSebelum }} responden sudah menjawab sebelum koreksi.</span>
              </div>
            </section>

            <section class="card flex flex-col gap-3" aria-labelledby="a3-setuju">
              <h2 id="a3-setuju" class="h2">Pemberitahuan untuk peserta</h2>
              <span class="b3s muted">Pratinjau tampilan responden · kata pengantar perusahaan, lalu teks pemberitahuan yang sama dengan layar responden</span>
              <div class="section flex flex-col gap-3" style="background: var(--bg-light)">
                <span class="h3">Halo, [nama depan]</span>
                <p v-for="(p, i) in data.pengantar.paragraf" :key="`k${i}`" class="b2 m-0" style="white-space: pre-line">{{ p }}</p>
                <p v-if="data.pengantar.nama" class="b2 m-0">
                  <span class="b2s">{{ data.pengantar.nama }}</span><br /><span class="b3 muted">{{ data.pengantar.jabatan ? `${data.pengantar.jabatan}, ${data.companyName}` : data.companyName }}</span>
                </p>
                <span class="b2 tnum">{{ jumlahTeks }}, {{ menitTeks }}.</span>
                <span class="b3 muted">
                  {{ data.pengantar.bawaan ? 'Kata pengantar masih teks bawaan.' : 'Kata pengantar ditulis perusahaan.' }}
                  <RouterLink v-if="isAdmin" class="link" to="/admin/jadwal#pengantar">Ubah di Jadwal &amp; akses → Kalimat pengantar</RouterLink>
                  <template v-else>Diatur admin perusahaan di Jadwal &amp; akses → Kalimat pengantar.</template>
                </span>
                <hr style="border: 0; border-top: 1px solid var(--line-grey); margin: 4px 0; width: 100%" />
                <p v-for="(p, i) in data.consentText" :key="i" class="b2 m-0">{{ p }}</p>
                <span class="b3 muted">Kebijakan privasi · Syarat &amp; ketentuan · {{ data.consentVersion }}</span>
                <div class="flex flex-wrap gap-2" aria-hidden="true">
                  <span class="b2s" style="padding: 8px 16px; border-radius: 8px; background: var(--bg-disabled); color: var(--text-black-secondary)">Mulai mengisi</span>
                  <span class="b2s" style="padding: 8px 16px; border-radius: 8px; border: 1px solid var(--field-stroke); color: var(--text-black-secondary)">Tidak ikut</span>
                </div>
              </div>
            </section>
          </div>
        </div>
      </template>
    </LoadState>

    <ModalDialog ref="kunciModal" :open="!!modal" :title="modal === 'lock' ? 'Kunci kuesioner?' : 'Buka kunci kuesioner?'" trap :dirty="confirmChk" initial-focus="#a3-kunci-cek" @close="modal = null">
      <p class="b2 m-0">
        {{
          modal === 'lock'
            ? 'Setelah dikunci, jaringan, pertanyaan, urutan, dan lembar persetujuan tidak bisa diubah untuk gelombang ini. Salah ketik masih bisa dikoreksi. Admin perusahaan diberi tahu agar bisa menjadwalkan survei.'
            : 'Kuesioner kembali menjadi draf dan admin tidak bisa menjadwalkan survei sampai Anda menguncinya lagi. Pembukaan kunci tercatat di riwayat perubahan.'
        }}
      </p>
      <div class="section b2s tnum">{{ nNet }} jaringan · {{ jumlahTeks }} · {{ menitTeks }} · bank pertanyaan standar v{{ data?.version }}</div>
      <div>
        <label class="b2 flex items-center gap-2" style="min-height: 44px">
          <input id="a3-kunci-cek" v-model="confirmChk" class="check" type="checkbox" :aria-invalid="confirmErr" :aria-describedby="confirmErr ? 'a3-kunci-err' : undefined" @change="confirmErr = false" />
          {{ modal === 'lock' ? 'Saya sudah memeriksa pertanyaan dan lembar persetujuan.' : 'Saya paham jadwal yang sudah disusun admin ikut tertahan.' }}
        </label>
        <div v-if="confirmErr" id="a3-kunci-err" class="error-text">Centang dulu untuk melanjutkan.</div>
      </div>
      <div v-if="actErr" class="error-summary b2" role="alert">{{ actErr }}</div>
      <template #actions>
        <button class="btn btn-secondary" type="button" @click="kunciModal?.requestClose()">Batal</button>
        <button class="btn btn-primary" type="button" @click="confirm">
          <i :class="modal === 'lock' ? 'ri-lock-line' : 'ri-lock-unlock-line'" aria-hidden="true"></i>{{ busy ? 'Menyimpan…' : modal === 'lock' ? 'Kunci kuesioner' : 'Buka kunci' }}
        </button>
      </template>
    </ModalDialog>

    <ModalDialog :open="!!lepas" title="Lepas pertanyaan yang punya lanjutan?" trap initial-focus="[data-batal]" @close="lepas = null">
      <template v-if="lepas">
        <p class="b2 m-0">
          <span class="b2s">{{ lepas.kode }}</span> menjadi pertanyaan syarat untuk {{ lepas.lanjutan.length }} pertanyaan lanjutan:
          <span class="b2s">{{ lepas.lanjutan.join(', ') }}</span>. Tanpa {{ lepas.p ? 'paket ini' : lepas.kode }}, lanjutannya tidak punya syarat lagi. Pilih yang dilakukan pada lanjutannya.
        </p>
        <ul class="b2 m-0" style="padding-left: 20px">
          <li v-for="c in lepas.lanjutan" :key="c">{{ c }} · {{ byCode.get(c)?.text }}</li>
        </ul>
      </template>
      <template #actions>
        <button class="btn btn-secondary" type="button" data-batal @click="lepas = null">Batal</button>
        <button class="btn btn-secondary" type="button" :disabled="!!busyKey" @click="putuskanLepas('selalu')">Lanjutannya selalu muncul</button>
        <button class="btn btn-primary" type="button" :disabled="!!busyKey" @click="putuskanLepas('hapus')">Lepas juga lanjutannya</button>
      </template>
    </ModalDialog>

    <ModalDialog ref="jalurModal" :open="!!jalur" title="Kapan pertanyaan ini muncul?" trap :dirty="jalurDirty" initial-focus="#a3-jalur" @close="jalur = null">
      <template v-if="jalur">
        <p class="b2 m-0"><span class="b2s">{{ jalur.i.code }}</span> · {{ jalur.i.text }}</p>
        <div class="flex flex-col gap-1">
          <label class="label" for="a3-jalur">Muncul</label>
          <select id="a3-jalur" v-model="jalur.nilai" class="field" :aria-invalid="!!jalur.err" :aria-describedby="jalur.err ? 'a3-jalur-err' : 'a3-jalur-help'" @change="jalur.err = ''">
            <option value="">Selalu muncul</option>
            <template v-for="p in pintu.filter((x) => x.code !== jalur!.i.code)" :key="p.code">
              <option :value="`${p.code}|ya`">{{ opsiSyarat(p, 'ya') }}</option>
              <option :value="`${p.code}|tidak`">{{ opsiSyarat(p, 'tidak') }}</option>
            </template>
          </select>
          <p v-if="jalur.err" id="a3-jalur-err" class="error-text m-0">{{ jalur.err }}</p>
          <p v-else id="a3-jalur-help" class="help m-0">
            {{ pintu.length ? 'Hanya pertanyaan Ya atau Tidak yang bisa menjadi pertanyaan syarat. Pertanyaan lanjutan dipindah tepat di bawah pertanyaan syaratnya.' : 'Belum ada pertanyaan Ya atau Tidak. Tambahkan dulu, lalu jadikan pertanyaan syarat.' }}
          </p>
        </div>
        <p v-if="jalur.nilai" class="b3 muted m-0">Bila responden mengubah jawaban pertanyaan syaratnya, jawaban lanjutan yang tidak berlaku lagi ikut terhapus.</p>
      </template>
      <template #actions>
        <button class="btn btn-secondary" type="button" @click="jalurModal?.requestClose()">Batal</button>
        <button class="btn btn-primary" type="button" :aria-busy="busyKey === 'jalur'" @click="simpanJalur">{{ busyKey === 'jalur' ? 'Menyimpan…' : 'Simpan' }}</button>
      </template>
    </ModalDialog>

    <ModalDialog ref="korModal" :open="!!kor" :title="kor ? `Koreksi teks ${kor.i.code}` : 'Koreksi teks'" :width="640" trap :dirty="korDirty" initial-focus="#a3-k-teks" @close="kor = null">
      <template v-if="kor">
        <div class="flex flex-wrap items-center gap-2">
          <span v-if="data && data.waveStatus === 'running'" class="pill pill-info tnum">Survei berjalan · {{ data.jawaban?.[kor.i.code] ?? 0 }} jawaban masuk</span>
          <span v-else class="pill pill-neutral">Kuesioner terkunci</span>
        </div>
        <p class="b2 m-0">Untuk salah ketik atau ejaan saja. Koreksi tercatat di riwayat perubahan dan di panduan data mentah.</p>
        <div class="section flex flex-col gap-1" style="background: var(--bg-light)">
          <span class="b3s muted">Yang tetap terkunci</span>
          <span class="b2">Jenis jawaban ({{ JENIS_LABEL[kindOf(kor.i)] }}), pilihan jawaban, kapan pertanyaan muncul, urutan, serta tambah atau hapus pertanyaan.</span>
        </div>
        <div class="section flex flex-col gap-1" style="background: var(--bg-light)">
          <span class="b3s muted">Teks sekarang</span>
          <span class="b2">{{ kor.i.text }}</span>
        </div>
        <div class="flex flex-col gap-1">
          <label class="label" for="a3-k-teks">Teks baru <span aria-hidden="true">*</span></label>
          <textarea id="a3-k-teks" v-model="kor.teks" :class="['field', kor.err.teks ? 'field-error' : '']" rows="3" maxlength="250" :aria-invalid="!!kor.err.teks" aria-required="true" aria-describedby="a3-k-teks-info" @input="kor.err.teks = ''"></textarea>
          <p v-if="kor.err.teks" id="a3-k-teks-info" class="error-text m-0">{{ kor.err.teks }}</p>
          <p v-else-if="korUkur" id="a3-k-teks-info" class="help m-0 tnum" :style="korUkur.berubah > korUkur.batas ? { color: 'var(--status-warn-text)' } : {}">
            {{ korUkur.berubah }} kata berubah dari {{ korUkur.total }}{{ korUkur.dariAsli ? ' (dihitung dari teks saat dikunci)' : '' }} · batas {{ korUkur.batas }} kata.
            {{ korUkur.berubah > korUkur.batas ? 'Ini sudah lebih dari salah ketik. Hubungi tim HCC bila perlu mengubah makna.' : '' }}
          </p>
        </div>
        <div class="flex flex-col gap-1">
          <label class="label" for="a3-k-alasan">Alasan koreksi <span aria-hidden="true">*</span></label>
          <input id="a3-k-alasan" v-model="kor.alasan" :class="['field', kor.err.alasan ? 'field-error' : '']" maxlength="200" placeholder="Contoh: Salah ketik: kordinasi → koordinasi" :aria-invalid="!!kor.err.alasan" aria-required="true" :aria-describedby="kor.err.alasan ? 'a3-k-alasan-err' : undefined" @input="kor.err.alasan = ''" />
          <p v-if="kor.err.alasan" id="a3-k-alasan-err" class="error-text m-0">{{ kor.err.alasan }}</p>
        </div>
        <p v-if="data && data.waveStatus === 'running'" class="b3 muted m-0">Jawaban yang sudah masuk tetap tercatat; jumlahnya disimpan bersama koreksi ini.</p>
        <div v-if="kor.general" class="error-summary b2" role="alert">{{ kor.general }}</div>
      </template>
      <template #actions>
        <button class="btn btn-secondary" type="button" @click="korModal?.requestClose()">Batal</button>
        <button class="btn btn-primary" type="button" :aria-busy="busyKey === 'koreksi'" @click="simpanKoreksi">{{ busyKey === 'koreksi' ? 'Menyimpan…' : 'Simpan koreksi' }}</button>
      </template>
    </ModalDialog>

    <ModalDialog ref="formModal" :open="formOpen" title="Tambah pertanyaan baru" :width="640" trap :dirty="formDirty" :initial-focus="f.dariPustaka ? '#a3-f-teks' : `#a3-f-j-${f.jenis}`" @close="formOpen = false">
      <p class="b2 m-0">
        Pertanyaan disimpan di bank soal {{ data?.companyName }} dan langsung dipakai di kuesioner ini. Tim HCC menyimpan salinannya sebagai arsip. Perusahaan lain tidak bisa melihatnya.
      </p>
      <p v-if="f.dariPustaka" class="b2 m-0 section">Disalin dari <span class="b2s">{{ f.dariPustaka }}</span>. Bank pertanyaan standar tidak berubah.</p>
      <fieldset v-if="!f.dariPustaka" class="flex flex-col gap-2 m-0 p-0" style="border: 0">
        <legend class="label" style="margin-bottom: 4px">Jenis jawaban <span aria-hidden="true">*</span></legend>
        <div class="grid gap-2" style="grid-template-columns: repeat(auto-fit, minmax(130px, 1fr))">
          <label v-for="j in JENIS" :key="j" :for="`a3-f-j-${j}`" class="flex items-start gap-2" :style="kartu(f.jenis === j)">
            <input :id="`a3-f-j-${j}`" v-model="f.jenis" class="check" type="radio" name="a3-jenis" :value="j" :aria-describedby="`a3-f-j-${j}-d`" style="margin-top: 2px" />
            <span class="flex flex-col gap-1">
              <span class="b2s"><i :class="JENIS_IKON[j]" aria-hidden="true"></i> {{ JENIS_LABEL[j] }}</span>
              <span :id="`a3-f-j-${j}-d`" class="b3 muted">{{ JENIS_SINGKAT[j] }}</span>
            </span>
          </label>
        </div>
        <p v-if="f.jenis !== 'rekan'" class="b3 muted m-0">Jenis ini tidak dipetakan sebagai jaringan dan tidak dihitung dalam batas jaringan.</p>
      </fieldset>
      <template v-if="f.jenis === 'rekan'">
        <div class="flex flex-col gap-1">
          <label class="label" for="a3-f-jaringan">Jaringan <span aria-hidden="true">*</span></label>
          <select id="a3-f-jaringan" v-model="f.jaringan" :class="['field', fErr.jaringan ? 'field-error' : '']" :aria-invalid="!!fErr.jaringan" :aria-describedby="fErr.jaringan ? 'a3-f-jaringan-err' : undefined">
            <option value="" disabled>Pilih jaringan</option>
            <option v-for="n in data?.networkChoices ?? []" :key="n.key" :value="n.key">{{ n.label }}{{ n.custom ? ' (bank soal)' : '' }}</option>
            <option :value="BARU">+ Jaringan baru…</option>
          </select>
          <p v-if="fErr.jaringan" id="a3-f-jaringan-err" class="error-text m-0">{{ fErr.jaringan }}</p>
        </div>
        <template v-if="f.jaringan === BARU">
          <div class="flex flex-col gap-1">
            <label class="label" for="a3-f-label">Nama jaringan baru <span aria-hidden="true">*</span></label>
            <input id="a3-f-label" v-model="f.label" :class="['field', fErr.label ? 'field-error' : '']" maxlength="40" placeholder="Contoh: Ide dan perbaikan" :aria-invalid="!!fErr.label" />
            <p v-if="fErr.label" class="error-text m-0">{{ fErr.label }}</p>
          </div>
          <div class="flex flex-col gap-1">
            <label class="label" for="a3-f-keterangan">Keterangan singkat</label>
            <input id="a3-f-keterangan" v-model="f.keterangan" class="field" maxlength="80" placeholder="Contoh: dengan siapa orang membahas ide baru" />
          </div>
        </template>
      </template>
      <div class="flex flex-col gap-1">
        <label class="label" for="a3-f-aspek">Aspek yang diukur <span aria-hidden="true">*</span></label>
        <input id="a3-f-aspek" v-model="f.aspek" list="a3-aspek-list" :class="['field', fErr.aspek ? 'field-error' : '']" maxlength="60" placeholder="Contoh: Ketergantungan hasil kerja" :aria-invalid="!!fErr.aspek" />
        <datalist id="a3-aspek-list"><option v-for="a in data?.aspects ?? []" :key="a" :value="a" /></datalist>
        <p v-if="fErr.aspek" class="error-text m-0">{{ fErr.aspek }}</p>
        <p v-else class="help m-0">Hal yang diukur pertanyaan ini. Pilih yang sudah ada atau tulis yang baru.</p>
      </div>
      <div class="flex flex-col gap-1">
        <label class="label" for="a3-f-teks">Pertanyaan <span aria-hidden="true">*</span></label>
        <textarea id="a3-f-teks" v-model="f.teks" :class="['field', fErr.teks ? 'field-error' : '']" rows="3" maxlength="250" :aria-invalid="!!fErr.teks" aria-required="true" :aria-describedby="fErr.teks ? 'a3-f-teks-err a3-f-teks-help' : 'a3-f-teks-help'"></textarea>
        <p v-if="fErr.teks" id="a3-f-teks-err" class="error-text m-0">{{ fErr.teks }}</p>
        <p id="a3-f-teks-help" class="help m-0">{{ JENIS_BANTU[f.jenis] }} Akhiri dengan tanda tanya.</p>
      </div>
      <div v-if="f.jenis === 'divisi'" class="flex flex-col gap-1">
        <label class="label" for="a3-f-maks">Paling banyak dipilih</label>
        <select id="a3-f-maks" v-model.number="f.maks" class="field" style="max-width: 200px">
          <option :value="3">3 divisi</option>
          <option :value="5">5 divisi</option>
        </select>
        <p class="help m-0">Pilihannya divisi lain di perusahaan ini; divisi responden sendiri tidak ditawarkan.</p>
      </div>
      <div v-if="f.jenis === 'ya_tidak'" class="section flex items-start gap-2 b2" style="background: var(--bg-light)">
        <i class="ri-information-line" aria-hidden="true"></i>
        <span>Pertanyaan Ya atau Tidak selalu muncul dan bisa menjadi pertanyaan syarat. Sesudah disimpan, atur pertanyaan lain lewat tombol "Kapan muncul" agar hanya muncul bila pertanyaan ini dijawab Ya atau Tidak.</span>
      </div>
      <div v-else class="flex flex-col gap-1">
        <label class="label" for="a3-f-muncul">Kapan pertanyaan ini muncul?</label>
        <select id="a3-f-muncul" v-model="f.muncul" :class="['field', fErr.muncul ? 'field-error' : '']" :aria-invalid="!!fErr.muncul" :aria-describedby="fErr.muncul ? 'a3-f-muncul-err' : 'a3-f-muncul-help'">
          <option value="">Selalu muncul</option>
          <template v-for="p in pintu" :key="p.code">
            <option :value="`${p.code}|ya`">{{ opsiSyarat(p, 'ya') }}</option>
            <option :value="`${p.code}|tidak`">{{ opsiSyarat(p, 'tidak') }}</option>
          </template>
        </select>
        <p v-if="fErr.muncul" id="a3-f-muncul-err" class="error-text m-0">{{ fErr.muncul }}</p>
        <p v-else id="a3-f-muncul-help" class="help m-0">{{ pintu.length ? 'Pertanyaan lanjutan ditaruh tepat di bawah pertanyaan syaratnya (pertanyaan Ya atau Tidak).' : 'Belum ada pertanyaan Ya atau Tidak di kuesioner ini untuk dijadikan pertanyaan syarat.' }}</p>
      </div>
      <div v-if="actErr" class="error-summary b2" role="alert">{{ actErr }}</div>
      <template #actions>
        <button class="btn btn-secondary" type="button" @click="formModal?.requestClose()">Batal</button>
        <button class="btn btn-primary" type="button" :aria-busy="fBusy" @click="simpanBank">{{ fBusy ? 'Menyimpan…' : 'Simpan ke bank soal' }}</button>
      </template>
    </ModalDialog>
  </AppShell>
</template>

<style scoped>
/* Panah urutan yang tidak bisa dipakai: tetap terlihat tetapi pudar, tanpa kotak abu-abu. */
.a3-panah:disabled {
  background: transparent;
  border-color: transparent;
  opacity: 0.35;
}
</style>
