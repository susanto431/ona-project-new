<script setup lang="ts">
/**
 * MVP-E5 · Validasi temuan (tim analis, langkah 4 dari 5). Master–detail: daftar hipotesis awal di kiri, rincian lima bagian
 * di kanan (Apa yang terlihat / Kemungkinan arti / Pertanyaan pendalaman / Status bukti dan keyakinan / Tampil untuk),
 * aksi Setujui / Ubah / Tolak, turunkan keyakinan, buka lagi, bank saran (hanya-baca), dan riwayat perubahan temuan.
 * Nama orang kunci hanya di kotak "Hanya tim analis" lewat verifikasi ulang. Warna kategori dari API (warna.kategori).
 * Rute: /analisis/temuan dan /analisis/temuan/:kode.
 */
import { computed, nextTick, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import AppShell from '@/components/shell/AppShell.vue';
import CaraMembaca from '@/components/ui/CaraMembaca.vue';
import ErrorSummary from '@/components/ui/ErrorSummary.vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import TemuanBatang, { type BatangTemuan } from './_komponen/TemuanBatang.vue';
import { ApiError, get, patch, post } from '@/lib/api';
import { pastikanVerifikasiUlang } from '@/lib/verifikasi-ulang';
import { useToast } from '@/stores/toast';
import { useAuth } from '@/stores/auth';
import { IKON_KATEGORI, PILL_KATEGORI, STATUS_UJI, gabung, waktuLengkap, type Kategori } from './_komponen/format';

// ---------------------------------------------------------------- tipe respons (temuan.service.ts, rincian-temuan.ts)

type Status = 'perlu_ditinjau' | 'disetujui' | 'ditolak';
type Tingkat = 'tinggi' | 'sedang' | 'rendah' | 'bukan_temuan';
type Sumber = 'otomatis' | 'otomatis_diubah' | 'analis';
type Keadaan = 'belum_ditutup' | 'belum_dijalankan' | 'berjalan' | 'gagal_hitung' | 'siap';
type ItemTemuan = {
  kode: string;
  area: string;
  areaLengkap: string;
  judul: string;
  status: Status;
  keyakinan: Tingkat | null;
  dugaan: boolean;
  sumber: Sumber;
  diubah: boolean;
  masihMuncul: boolean;
  alasanTinjau: string | null;
};
type BarisRiwayat = { jenis: 'setujui' | 'ubah' | 'tolak' | 'turunkan' | 'buka' | 'lihat' | 'sistem'; judul: string; tambahan: string; oleh: string | null; pada: string };
type DataDaftar = {
  keadaan: Keadaan;
  gelombang: { nama: string; ditutupPada: string | null };
  run?: { id: string; selesaiPada: string | null; responden: number | null; versiAturan: string };
  ringkasan?: {
    total: number;
    perluDitinjau: number;
    disetujui: number;
    ditolak: number;
    aktif: number;
    tinggi: number;
    sedang: number;
    rendah: number;
    dugaan: string[];
    drafTersedia: boolean;
  };
  uji?: { lolos: number; perluPerhatian: number; informasi: number; gagal: number; belum: number; total: number; catatan: { no: number; nama: string; status: string }[] };
  temuan?: ItemTemuan[];
  riwayat?: BarisRiwayat[];
};
type Rincian = {
  kode: string;
  area: string;
  jaringan: string;
  status: Status;
  dugaan: boolean;
  ujiDugaan: number[];
  warna: { kategori: Kategori; label: string | null; dasar: string };
  drafTersedia: boolean;
  sumber: Sumber;
  judul: string;
  judulTerbit: string | null;
  apa: string;
  arti: string;
  pertanyaan: string[];
  draf: { judul: string; arti: string; pertanyaan: string[] };
  bagianDiubah: string[];
  perubahan: { oleh: string | null; pada: string } | null;
  batang: BatangTemuan[];
  legenda: string;
  aria: string;
  adaMedian: boolean;
  orangKunci: { jumlah: number } | null;
  keyakinan: {
    tingkat: Tingkat | null;
    label: string;
    mesin: Tingkat | null;
    diturunkan: { dari: string; alasan: string; oleh: string | null; pada: string } | null;
    teks: string;
  };
  uji: { no: number; nama: string; status: string; statusLabel: string; hasil: string }[];
  perluCatatan: boolean;
  catatanAnalis: string | null;
  tampil: { peran: string[]; catatan: string };
  saran: { kunci: string; nama: string; uraian?: string; target?: string; divisi?: string[] }[];
  asal: { k: string; v: string }[];
  aturan: string;
  keputusan: { jenis: Status; oleh: string | null; pada: string | null; dugaan: boolean; alasan: string | null } | null;
  alasanTinjau: string | null;
  masihMuncul: boolean;
};
type HasilAksi = { pesan: string; perluDitinjau: string[] };
type OrangKunci = { nama: string; jabatan: string | null; cabang: string | null; divisi: string | null };

const STAT: Record<Status, { label: string; pill: string; ikon: string }> = {
  perlu_ditinjau: { label: 'Perlu ditinjau', pill: 'pill-brand', ikon: 'ri-time-line' },
  disetujui: { label: 'Disetujui', pill: 'pill-info', ikon: 'ri-check-line' },
  ditolak: { label: 'Ditolak', pill: 'pill-neutral', ikon: 'ri-close-line' },
};
const SUMBER: Record<Sumber, { pendek: string; panjang: string; ikon: string }> = {
  otomatis: { pendek: 'Draf otomatis', panjang: 'Draf otomatis · dari angka agregat, tanpa nama', ikon: 'ri-magic-line' },
  otomatis_diubah: { pendek: 'Draf otomatis · diubah', panjang: 'Draf otomatis · diubah tim analis', ikon: 'ri-magic-line' },
  analis: { pendek: 'Ditulis tim analis', panjang: 'Ditulis tim analis dari pola otomatis', ikon: 'ri-quill-pen-line' },
};
const LABEL_TINGKAT: Record<string, string> = { tinggi: 'Tinggi', sedang: 'Sedang', rendah: 'Rendah', bukan_temuan: '—' };
const LEVEL: Record<string, number> = { tinggi: 3, sedang: 2, rendah: 1, bukan_temuan: 0 };
const IKON_RIWAYAT: Record<BarisRiwayat['jenis'], string> = {
  setujui: 'ri-checkbox-circle-line',
  ubah: 'ri-edit-line',
  tolak: 'ri-close-circle-line',
  turunkan: 'ri-arrow-down-line',
  buka: 'ri-arrow-go-back-line',
  lihat: 'ri-eye-line',
  sistem: 'ri-magic-line',
};
const DESK_TINGKAT: Record<'sedang' | 'rendah', string> = {
  sedang: 'Lolos uji tanpa catatan, tetapi hanya memenuhi sebagian cara uji, angka utamanya bergantung pada 3 orang atau kurang, atau kurang stabil di uji ketahanan.',
  rendah: 'Terkena catatan uji kualitas, datanya tipis, atau tidak stabil di uji ketahanan.',
};

const route = useRoute();
const router = useRouter();
const toast = useToast();
const auth = useAuth();
const qc = useQueryClient();
const namaSaya = computed(() => auth.me?.user.name ?? 'Anda');

// ---------------------------------------------------------------- daftar

const q = useQuery({ queryKey: ['analisis', 'temuan'], queryFn: () => get<DataDaftar>('/analisis/temuan') });
const d = computed(() => q.data.value);
const semua = computed(() => d.value?.temuan ?? []);
const rk = computed(() => d.value?.ringkasan);
const selesai = computed(() => (rk.value ? rk.value.total - rk.value.perluDitinjau : 0));
const semuaSelesai = computed(() => !!rk.value && rk.value.total > 0 && rk.value.perluDitinjau === 0);
const keadaanWaktu = computed(() => (q.dataUpdatedAt.value ? waktuLengkap(new Date(q.dataUpdatedAt.value)) : '—'));

type Saring = 'semua' | Status;
const saring = ref<Saring>('semua');
const chips = computed<{ k: Saring; label: string; n: number }[]>(() => {
  const r = rk.value;
  return [
    { k: 'semua', label: 'Semua', n: r?.total ?? 0 },
    { k: 'perlu_ditinjau', label: 'Perlu ditinjau', n: r?.perluDitinjau ?? 0 },
    { k: 'disetujui', label: 'Disetujui', n: r?.disetujui ?? 0 },
    { k: 'ditolak', label: 'Ditolak', n: r?.ditolak ?? 0 },
  ];
});
const tampil = computed(() => semua.value.filter((t) => saring.value === 'semua' || t.status === saring.value));

/** Kode terpilih: dari URL; tanpa :kode → temuan pertama yang perlu ditinjau (atau yang pertama). */
const kodeUrl = computed(() => (typeof route.params.kode === 'string' ? route.params.kode : ''));
const kode = computed(() => {
  if (kodeUrl.value) return kodeUrl.value;
  return semua.value.find((t) => t.status === 'perlu_ditinjau')?.kode ?? semua.value[0]?.kode ?? '';
});
function pilih(k: string) {
  if (k !== kodeUrl.value) router.replace(`/analisis/temuan/${encodeURIComponent(k)}`);
}

// ---------------------------------------------------------------- rincian

const siap = computed(() => d.value?.keadaan === 'siap' && semua.value.length > 0);
const qr = useQuery({
  queryKey: ['analisis', 'temuan', kode],
  queryFn: () => get<Rincian>(`/analisis/temuan/${encodeURIComponent(kode.value)}`),
  enabled: computed(() => siap.value && !!kode.value),
});
const r = computed(() => (qr.data.value?.kode === kode.value ? qr.data.value : undefined));
const perlu = computed(() => r.value?.status === 'perlu_ditinjau');
const judulAtauKode = computed(() => (r.value?.judul ? r.value.judul : `${kode.value} · ${r.value?.area ?? ''}`));
const wajibTulis = computed(() => !!r.value && perlu.value && !r.value.judul);
const judulDetail = ref<HTMLElement | null>(null);

const caraKeyakinan: [string, string][] = [
  ['Tinggi', 'Memenuhi semua cara uji yang berlaku, berbeda dari pola acak, stabil di uji ketahanan, dan tanpa catatan uji kualitas.'],
  ['Sedang', 'Lolos uji tanpa catatan, tetapi hanya memenuhi sebagian cara uji, angka utamanya bergantung pada 3 orang atau kurang, atau kurang stabil di uji ketahanan.'],
  [
    'Rendah',
    'Terkena catatan uji kualitas, datanya tipis, atau tidak stabil di uji ketahanan. Bila penyebabnya catatan uji kualitas, temuan otomatis ditandai "dugaan" dan tanda itu tidak bisa dihapus tim analis.',
  ],
  ['Status bukti', 'Daftar uji kualitas yang menyentuh temuan. "Perlu perhatian" di salah satunya membuat temuan menjadi dugaan. Bukan ukuran kinerja siapa pun.'],
];

const keputusanJudul = computed(() => {
  const k = r.value?.keputusan;
  if (!k || k.jenis === 'perlu_ditinjau') return '';
  const awal = k.jenis === 'ditolak' ? 'Ditolak' : k.dugaan || r.value?.dugaan ? 'Disetujui sebagai dugaan' : 'Disetujui';
  return `${awal} oleh ${k.oleh ?? 'tim analis'}${k.pada ? ` · ${waktuLengkap(k.pada)}` : ''}`;
});
const keputusanTeks = computed(() => {
  const k = r.value?.keputusan;
  if (!k) return '';
  if (k.jenis === 'ditolak') return `Alasan: "${k.alasan ?? ''}". Tidak ikut terbit.`;
  return 'Ikut terbit dengan kalimat di bawah, untuk peran di bagian "Tampil untuk".';
});

// ---------------------------------------------------------------- ringkasan (banner + KPI)

const bannerJudul = computed(() => (semuaSelesai.value ? 'Semua temuan sudah divalidasi' : `${rk.value?.perluDitinjau ?? 0} temuan perlu ditinjau sebelum hasil bisa diterbitkan`));
const bannerTeks = computed(() =>
  semuaSelesai.value
    ? 'Terbitkan aktif setelah langkah 1–4 selesai. Periksa pratinjau sesuai peran sebelum menerbitkan.'
    : 'Setujui, ubah, atau tolak setiap hipotesis awal. Hasil tidak bisa terbit selama masih ada temuan yang belum divalidasi.',
);
const kValidTeks = computed(() => {
  const x = rk.value;
  if (!x) return '';
  return semuaSelesai.value ? 'Semua hipotesis awal sudah disetujui atau ditolak.' : `${x.perluDitinjau} masih perlu ditinjau. Terbitkan aktif setelah ${x.total} dari ${x.total}.`;
});
const kTinggiTeks = computed(() => {
  const x = rk.value;
  if (!x) return '';
  const tanpa = x.aktif - x.tinggi - x.sedang - x.rendah;
  return `Temuan yang tidak ditolak: ${x.tinggi} Tinggi, ${x.sedang} Sedang, ${x.rendah} Rendah.${tanpa > 0 ? ` ${tanpa} tidak dinilai.` : ''}`;
});
const ujiCatatan = computed(() => (d.value?.uji?.catatan ?? []).map((u) => `uji ${u.no} (${u.nama.toLowerCase()})`));
const kDugaanTeks = computed(() => {
  const x = rk.value;
  if (!x?.dugaan.length) return 'Tidak ada temuan yang terkena catatan uji kualitas.';
  return `${gabung(x.dugaan)} terkena catatan ${ujiCatatan.value.length ? gabung(ujiCatatan.value) : 'uji kualitas'}, jadi tampil sebagai dugaan.`;
});
const caraValid = computed<[string, string][]>(() => [
  ['Apa yang diukur', `Jumlah hipotesis awal yang sudah Anda setujui atau tolak, dari ${rk.value?.total ?? 0} yang dibuat aturan pola.`],
  ['Kapan wajar atau perlu perhatian', `Terbitkan baru aktif bila ${rk.value?.total ?? 0} dari ${rk.value?.total ?? 0} sudah divalidasi dan langkah wajib lain selesai.`],
  ['Pembanding', 'Tidak ada pembanding. Ini daftar kerja, bukan skor.'],
  ['Bukan ukuran kinerja', 'Banyaknya temuan yang ditolak bukan tanda kualitas analisis atau divisi.'],
]);
const caraTinggi: [string, string][] = [
  ['Apa yang diukur', 'Seberapa kuat bukti di balik temuan: Tinggi, Sedang, atau Rendah, berdasarkan cara uji, uji ketahanan, dan catatan uji kualitas.'],
  [
    'Kapan wajar atau perlu perhatian',
    'Tinggi: memenuhi semua cara uji yang berlaku, berbeda dari acak, tanpa catatan uji kualitas. Sedang: lolos uji, tetapi hanya sebagian cara uji atau angka utamanya bergantung pada 3 orang atau kurang. Rendah: terkena catatan uji kualitas (otomatis "dugaan"), data tipis, atau tidak stabil. Aturan lengkap di Parameter analisis bagian F.',
  ],
  ['Pembanding', 'Dihitung dari temuan yang tidak ditolak.'],
  ['Bukan ukuran kinerja', 'Keyakinan menilai bukti, bukan divisi atau orang yang dibahas temuan.'],
];
const caraDugaan = computed<[string, string][]>(() => {
  const u = d.value?.uji;
  return [
    ['Apa yang diukur', 'Temuan yang tersentuh uji kualitas berstatus "Perlu perhatian" otomatis ditandai "dugaan".'],
    [
      'Kapan wajar atau perlu perhatian',
      u
        ? `Di gelombang ini: ${u.lolos} Lolos, ${u.perluPerhatian} Perlu perhatian${ujiCatatan.value.length ? ` (${gabung(ujiCatatan.value)})` : ''}, ${u.informasi} Informasi, ${u.gagal} Gagal.`
        : 'Lihat hasil uji kualitas di langkah 1.',
    ],
    ['Pembanding', `Hasil ${u?.total ?? 11} uji kualitas di langkah 1.`],
    ['Bukan ukuran kinerja', 'Dugaan berarti perlu dikonfirmasi lewat diskusi, bukan berarti salah.'],
  ];
});

function tinjauBerikutnya() {
  const xs = semua.value;
  const i = xs.findIndex((t) => t.kode === kode.value);
  const urut = [...xs.slice(i + 1), ...xs.slice(0, i + 1)];
  const nx = urut.find((t) => t.status === 'perlu_ditinjau');
  if (!nx) return;
  saring.value = 'perlu_ditinjau';
  pilih(nx.kode);
  nextTick(() => judulDetail.value?.focus());
}

// ---------------------------------------------------------------- aksi umum

const busy = ref<'' | 'setujui' | 'ubah' | 'tolak' | 'buka' | 'turun' | 'orang'>('');
const errAksi = ref('');
const errAksiFields = ref<Record<string, string>>({});
async function muatUlang() {
  await qc.invalidateQueries({ queryKey: ['analisis'] });
}
function pesanError(e: unknown, cadangan: string) {
  return e instanceof ApiError ? e.message : cadangan;
}
function ringkasSisa(x: HasilAksi) {
  return x.perluDitinjau.length ? `Tercatat. Masih ${x.perluDitinjau.length} temuan perlu ditinjau: ${x.perluDitinjau.join(', ')}.` : 'Tercatat. Semua temuan sudah divalidasi.';
}

// ---- Setujui (catatan analis wajib bila temuan terkena uji Gagal)
const catatan = ref('');
const catatanDicoba = ref(false);
const errCatatan = computed(() => {
  if (!r.value?.perluCatatan) return '';
  if (catatanDicoba.value && catatan.value.trim().length < 10) return 'Temuan ini terkena uji yang Gagal. Tulis catatan analis minimal 10 karakter sebelum menyetujui.';
  return errAksiFields.value.catatan ?? '';
});
async function setujui() {
  const x = r.value;
  if (!x || busy.value) return;
  errAksi.value = '';
  errAksiFields.value = {};
  catatanDicoba.value = true;
  if (x.perluCatatan && catatan.value.trim().length < 10) {
    await nextTick();
    document.getElementById('f-catatan')?.focus();
    return;
  }
  busy.value = 'setujui';
  try {
    const h = await post<HasilAksi>(`/analisis/temuan/${encodeURIComponent(x.kode)}/setujui`, x.perluCatatan || catatan.value.trim() ? { catatan: catatan.value.trim() } : {});
    toast.show(`${h.pesan}. ${ringkasSisa(h)}`, 6000);
    catatan.value = '';
    catatanDicoba.value = false;
    await muatUlang();
  } catch (e) {
    if (e instanceof ApiError && Object.keys(e.fields).length) errAksiFields.value = e.fields;
    errAksi.value = pesanError(e, 'Persetujuan belum tersimpan. Coba lagi.');
    if (e instanceof ApiError && e.status === 409) await muatUlang();
  } finally {
    busy.value = '';
  }
}

// ---- Buka lagi
async function bukaLagi() {
  const x = r.value;
  if (!x || busy.value) return;
  errAksi.value = '';
  busy.value = 'buka';
  try {
    await post<HasilAksi>(`/analisis/temuan/${encodeURIComponent(x.kode)}/buka-lagi`);
    toast.show(`${x.kode} dibuka lagi. Status kembali "Perlu ditinjau".`);
    await muatUlang();
  } catch (e) {
    errAksi.value = pesanError(e, 'Temuan belum bisa dibuka lagi. Coba lagi.');
  } finally {
    busy.value = '';
  }
}

// ---------------------------------------------------------------- ubah teks (inline)

const mengubah = ref(false);
const sedangUbah = computed(() => perlu.value && (mengubah.value || wajibTulis.value));
const f = ref({ judul: '', arti: '', pertanyaan1: '', pertanyaan2: '', pertanyaan3: '' });
const fDicoba = ref(false);
const fServer = ref<{ message?: string; fields: Record<string, string> }>({ fields: {} });
const PERTANYAAN = [
  { k: 'pertanyaan1', label: 'Pertanyaan 1' },
  { k: 'pertanyaan2', label: 'Pertanyaan 2' },
  { k: 'pertanyaan3', label: 'Pertanyaan 3 (opsional)' },
] as const;
const LABEL_F: Record<string, string> = { judul: 'Judul temuan', arti: 'Kemungkinan arti', pertanyaan1: 'Pertanyaan 1', pertanyaan2: 'Pertanyaan 2', pertanyaan3: 'Pertanyaan 3' };
const fErrLokal = computed<Record<string, string>>(() => {
  const e: Record<string, string> = {};
  if (f.value.judul.trim().length < 10) e.judul = 'Tulis judul minimal 10 karakter.';
  if (f.value.arti.trim().length < 20) e.arti = 'Tulis kemungkinan arti minimal 20 karakter.';
  if (!f.value.pertanyaan1.trim()) e.pertanyaan1 = 'Isi pertanyaan 1.';
  if (!f.value.pertanyaan2.trim()) e.pertanyaan2 = 'Isi pertanyaan 2. Setiap temuan butuh minimal 2 pertanyaan.';
  return e;
});
const fErr = computed<Record<string, string>>(() => (fDicoba.value ? { ...fServer.value.fields, ...fErrLokal.value } : fServer.value.fields));
const fErrPesan = computed(() => {
  const n = Object.keys(fErr.value).length;
  if (fServer.value.message && !Object.keys(fErrLokal.value).length) return fServer.value.message;
  return n ? `${n} isian perlu diperbaiki sebelum disimpan.` : fServer.value.message;
});
const judulUbah = computed(() => {
  if (!r.value) return '';
  if (!r.value.judul) return `Tulis temuan ${r.value.kode}`;
  return r.value.drafTersedia ? `Ubah draf ${r.value.kode}` : `Ubah temuan ${r.value.kode}`;
});
const bantuJudul = computed(() =>
  r.value?.drafTersedia && r.value.draf.judul
    ? `Draf awal: "${r.value.draf.judul}". Hindari jumlah orang yang mudah ditebak; misalnya "sedikit orang".`
    : 'Satu kalimat, tanpa nama orang. Angka diambil dari pola otomatis di atas.',
);

function isiForm() {
  const x = r.value;
  const p = x?.pertanyaan ?? [];
  f.value = { judul: x?.judul ?? '', arti: x?.arti ?? '', pertanyaan1: p[0] ?? '', pertanyaan2: p[1] ?? '', pertanyaan3: p[2] ?? '' };
  fDicoba.value = false;
  fServer.value = { fields: {} };
}
async function mulaiUbah() {
  isiForm();
  mengubah.value = true;
  await nextTick();
  document.getElementById('f-judul')?.focus();
}
function batalUbah() {
  mengubah.value = false;
  fDicoba.value = false;
  fServer.value = { fields: {} };
}
async function simpanUbah() {
  const x = r.value;
  if (!x || busy.value) return;
  fDicoba.value = true;
  fServer.value = { fields: {} };
  if (Object.keys(fErrLokal.value).length) {
    await nextTick();
    document.getElementById(`f-${Object.keys(fErrLokal.value)[0]}`)?.focus();
    return;
  }
  busy.value = 'ubah';
  try {
    const h = await patch<{ kode: string; bagian: string[]; ditulis: boolean }>(`/analisis/temuan/${encodeURIComponent(x.kode)}`, {
      judul: f.value.judul.trim(),
      arti: f.value.arti.trim(),
      pertanyaan1: f.value.pertanyaan1.trim(),
      pertanyaan2: f.value.pertanyaan2.trim(),
      pertanyaan3: f.value.pertanyaan3.trim() || null,
    });
    toast.show(
      h.ditulis
        ? `Tulisan ${x.kode} disimpan. Tercatat. Temuan masih perlu disetujui.`
        : h.bagian.length
          ? `Perubahan ${x.kode} disimpan. Diubah dari draf · tercatat. Temuan masih perlu disetujui.`
          : `${x.kode} disimpan tanpa perubahan isi. Temuan masih perlu disetujui.`,
      6000,
    );
    mengubah.value = false;
    fDicoba.value = false;
    await muatUlang();
  } catch (e) {
    fServer.value = e instanceof ApiError ? { message: e.message, fields: e.fields } : { message: 'Perubahan belum tersimpan. Coba lagi.', fields: {} };
    if (e instanceof ApiError && e.status === 409) await muatUlang();
    await nextTick();
    document.getElementById('ringkasan-ubah')?.focus();
  } finally {
    busy.value = '';
  }
}

// ---------------------------------------------------------------- tolak (modal, btn-danger)

const tolakBuka = ref(false);
const dlgTolak = ref<{ requestClose: () => void } | null>(null);
const alasanTolak = ref('');
const tolakDicoba = ref(false);
const tolakServer = ref<{ message?: string; fields: Record<string, string> }>({ fields: {} });
const errTolak = computed(() => {
  if (tolakDicoba.value && alasanTolak.value.trim().length < 10) return 'Tulis alasan minimal 10 karakter agar pembaca riwayat paham kenapa temuan ditolak.';
  return tolakServer.value.fields.alasan ?? '';
});
function bukaTolak() {
  alasanTolak.value = '';
  tolakDicoba.value = false;
  tolakServer.value = { fields: {} };
  tolakBuka.value = true;
}
async function konfirmasiTolak() {
  const x = r.value;
  if (!x || busy.value) return;
  tolakDicoba.value = true;
  tolakServer.value = { fields: {} };
  if (alasanTolak.value.trim().length < 10) {
    await nextTick();
    document.getElementById('f-alasan')?.focus();
    return;
  }
  busy.value = 'tolak';
  try {
    await post<HasilAksi>(`/analisis/temuan/${encodeURIComponent(x.kode)}/tolak`, { alasan: alasanTolak.value.trim() });
    tolakBuka.value = false;
    toast.show(`${x.kode} ditolak. Alasan tercatat di Riwayat perubahan temuan.`, 6000);
    await muatUlang();
  } catch (e) {
    tolakServer.value = e instanceof ApiError ? { message: e.message, fields: e.fields } : { message: 'Penolakan belum tersimpan. Coba lagi.', fields: {} };
    if (e instanceof ApiError && e.status === 409) await muatUlang();
  } finally {
    busy.value = '';
  }
}

// ---------------------------------------------------------------- turunkan keyakinan (modal, btn-danger: tidak bisa dinaikkan lagi)

const turunBuka = ref(false);
const dlgTurun = ref<{ requestClose: () => void } | null>(null);
const turunKe = ref<'' | 'sedang' | 'rendah'>('');
const alasanTurun = ref('');
const turunDicoba = ref(false);
const turunServer = ref<{ message?: string; fields: Record<string, string> }>({ fields: {} });
const pilihanTurun = computed<('sedang' | 'rendah')[]>(() => {
  const t = r.value?.keyakinan.tingkat;
  return t === 'tinggi' ? ['sedang', 'rendah'] : t === 'sedang' ? ['rendah'] : [];
});
const turunErr = computed<Record<string, string>>(() => {
  const e: Record<string, string> = { ...turunServer.value.fields };
  if (turunDicoba.value && !turunKe.value) e.keyakinan = 'Pilih tingkat keyakinan yang lebih rendah.';
  if (turunDicoba.value && alasanTurun.value.trim().length < 10) e.alasan = 'Tulis alasan minimal 10 karakter.';
  return e;
});
function bukaTurun() {
  turunKe.value = pilihanTurun.value.length === 1 ? pilihanTurun.value[0] : '';
  alasanTurun.value = '';
  turunDicoba.value = false;
  turunServer.value = { fields: {} };
  turunBuka.value = true;
}
async function konfirmasiTurun() {
  const x = r.value;
  if (!x || busy.value) return;
  turunDicoba.value = true;
  turunServer.value = { fields: {} };
  if (!turunKe.value || alasanTurun.value.trim().length < 10) {
    await nextTick();
    document.getElementById(!turunKe.value ? 'f-keyakinan' : 'f-alasan')?.focus();
    return;
  }
  busy.value = 'turun';
  try {
    await post(`/analisis/temuan/${encodeURIComponent(x.kode)}/keyakinan`, { keyakinan: turunKe.value, alasan: alasanTurun.value.trim() });
    turunBuka.value = false;
    toast.show(`Keyakinan ${x.kode} diturunkan ke ${LABEL_TINGKAT[turunKe.value]}. Tercatat di Riwayat perubahan temuan.`, 6000);
    await muatUlang();
  } catch (e) {
    turunServer.value = e instanceof ApiError ? { message: e.message, fields: e.fields } : { message: 'Keyakinan belum tersimpan. Coba lagi.', fields: {} };
    if (e instanceof ApiError && e.status === 409) await muatUlang();
  } finally {
    busy.value = '';
  }
}

// ---------------------------------------------------------------- asal angka (modal)

const asalBuka = ref(false);

// ---------------------------------------------------------------- orang kunci (verifikasi ulang, hanya tim analis)

const orang = ref<{ kode: string; daftar: OrangKunci[] } | null>(null);
const errOrang = ref('');
const orangTampil = computed(() => (orang.value?.kode === kode.value ? orang.value.daftar : null));
const teksOrang = (o: OrangKunci) => {
  const ket = [o.jabatan, o.cabang].filter(Boolean).join(', ');
  return ket ? `${o.nama} (${ket})` : o.nama;
};
async function lihatOrang() {
  const x = r.value;
  if (!x || busy.value) return;
  errOrang.value = '';
  busy.value = 'orang';
  try {
    const ok = await pastikanVerifikasiUlang();
    if (!ok) {
      errOrang.value = 'Verifikasi dibatalkan. Nama tetap tersembunyi.';
      return;
    }
    const h = await get<{ kode: string; orang: OrangKunci[] }>(`/analisis/temuan/${encodeURIComponent(x.kode)}/orang-kunci`);
    orang.value = { kode: h.kode, daftar: h.orang };
    await qc.invalidateQueries({ queryKey: ['analisis', 'temuan'], exact: true });
  } catch (e) {
    errOrang.value = pesanError(e, 'Nama orang kunci belum bisa dibuka. Coba lagi.');
  } finally {
    busy.value = '';
  }
}

// ---------------------------------------------------------------- privasi

const privBuka = ref(false);

// Ganti temuan → tutup mode ubah, bersihkan error dan nama yang terbuka.
watch(kode, () => {
  mengubah.value = false;
  fDicoba.value = false;
  fServer.value = { fields: {} };
  errAksi.value = '';
  errAksiFields.value = {};
  catatan.value = '';
  catatanDicoba.value = false;
  errOrang.value = '';
  orang.value = null;
  asalBuka.value = false;
});
// Temuan tanpa teks (draf otomatis tidak tersedia) → formulir tulis langsung terbuka.
watch(
  () => [r.value?.kode, wajibTulis.value] as const,
  ([k, w]) => {
    if (k && w && !mengubah.value) isiForm();
  },
  { immediate: true },
);
</script>

<template>
  <AppShell :breadcrumb="[{ label: d?.gelombang.nama ?? 'Survei' }, { label: 'Analisis', to: '/analisis' }, { label: 'Validasi temuan' }]">
    <!-- memuat -->
    <div v-if="q.isPending.value" class="flex flex-col gap-3" aria-busy="true" aria-live="polite">
      <span class="sr-only">Memuat hipotesis awal</span>
      <div class="skeleton" style="height: 32px; width: 40%"></div>
      <div class="skeleton" style="height: 120px"></div>
      <div class="skeleton" style="height: 360px"></div>
    </div>

    <!-- gagal memuat -->
    <section v-else-if="q.isError.value" class="card flex flex-col items-start gap-3" style="padding: 24px" role="alert">
      <h1 class="h2 flex items-center gap-2"><i class="ri-error-warning-line" aria-hidden="true" style="font-size: 24px; color: var(--text-error)"></i>Hipotesis awal belum bisa dimuat</h1>
      <p class="b2 m-0">Keputusan yang sudah Anda simpan tetap aman. Periksa koneksi, lalu coba lagi.</p>
      <button type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" @click="q.refetch()"><i class="ri-refresh-line" aria-hidden="true"></i>Coba lagi</button>
    </section>

    <div v-else-if="d" class="flex flex-col gap-6">
      <header class="flex flex-col gap-2">
        <h1 class="h1">Validasi temuan</h1>
        <p class="b2 m-0">
          Hipotesis awal berasal dari aturan pola tertulis.
          {{ rk && !rk.drafTersedia ? 'Kalimat temuan ditulis tim analis dari keluaran aturan pola.' : 'Draf kalimat dibuat dari angka agregat tanpa nama.' }}
        </p>
        <p v-if="d.run" class="b3 muted m-0 tnum">
          Keadaan {{ keadaanWaktu }} · aturan pola v{{ d.run.versiAturan }}{{ d.run.responden !== null ? ` · ${d.run.responden} responden lengkap` : '' }}
        </p>
      </header>

      <!-- kosong / belum siap -->
      <section v-if="!siap" class="card flex flex-col items-start gap-3" style="padding: 24px" aria-labelledby="kosong-judul">
        <h2 id="kosong-judul" class="h2 flex items-center gap-2"><i class="ri-inbox-line" aria-hidden="true" style="font-size: 24px"></i>Belum ada hipotesis awal</h2>
        <p class="b2 m-0">
          {{
            d.keadaan === 'siap'
              ? `Aturan pola v${d.run?.versiAturan ?? '1.0'} tidak menghasilkan hipotesis awal pada hitungan terakhir.`
              : 'Pola dihitung setelah pengumpulan ditutup. Anda akan menerima email saat hipotesis awal siap.'
          }}
        </p>
        <RouterLink to="/analisis" class="btn btn-secondary" style="min-height: 44px"><i class="ri-arrow-left-line" aria-hidden="true"></i>Kembali ke Ruang analisis</RouterLink>
      </section>

      <template v-else-if="rk">
        <!-- Banner tindakan -->
        <section class="card flex flex-wrap items-center justify-between gap-4" style="padding: 24px" aria-labelledby="banner-judul">
          <div class="flex flex-col gap-2" style="flex: 1 1 420px; min-width: 0">
            <h2 id="banner-judul" class="h2">{{ bannerJudul }}</h2>
            <p class="b2 m-0">{{ bannerTeks }}</p>
            <div class="flex flex-wrap items-center gap-3">
              <div
                class="progres"
                role="progressbar"
                aria-valuemin="0"
                :aria-valuemax="rk.total"
                :aria-valuenow="selesai"
                :aria-valuetext="`${selesai} dari ${rk.total} selesai`"
                aria-label="Temuan yang sudah divalidasi"
              >
                <span :style="{ width: `${rk.total ? Math.round((100 * selesai) / rk.total) : 0}%` }"></span>
              </div>
              <span class="b2s tnum">{{ selesai }} dari {{ rk.total }} selesai</span>
            </div>
          </div>
          <button v-if="!semuaSelesai" type="button" class="btn btn-secondary" style="min-height: 44px" @click="tinjauBerikutnya">
            <i class="ri-arrow-right-circle-line" aria-hidden="true"></i>Tinjau temuan berikutnya
          </button>
          <RouterLink v-else to="/analisis/terbitkan" class="btn btn-primary" style="min-height: 44px">Lanjut ke Terbitkan<i class="ri-arrow-right-line" aria-hidden="true"></i></RouterLink>
        </section>

        <!-- KPI -->
        <section class="kartu-3" aria-label="Ringkasan validasi">
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Sudah divalidasi</span>
            <span class="h1 tnum">{{ selesai }} dari {{ rk.total }}</span>
            <p class="b2 m-0">{{ kValidTeks }}</p>
            <CaraMembaca judul="Sudah divalidasi" :isi="caraValid" />
          </div>
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Keyakinan tinggi</span>
            <span class="h1 tnum">{{ rk.tinggi }} dari {{ rk.aktif }}</span>
            <p class="b2 m-0">{{ kTinggiTeks }}</p>
            <CaraMembaca judul="Keyakinan" :isi="caraTinggi" />
          </div>
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Ditandai dugaan</span>
            <span class="h1 tnum">{{ rk.dugaan.length }}</span>
            <p class="b2 m-0">{{ kDugaanTeks }}</p>
            <CaraMembaca judul="Status bukti dan dugaan" :isi="caraDugaan" />
          </div>
        </section>

        <!-- Master–detail -->
        <section class="md" aria-labelledby="daftar-judul">
          <div class="card flex flex-col gap-4" style="padding: 20px; min-width: 0">
            <div class="flex flex-col gap-1">
              <h2 id="daftar-judul" class="h2">Hipotesis awal</h2>
              <p class="b2 muted m-0">Dibuat otomatis dari aturan pola v{{ d.run?.versiAturan ?? '1.0' }}. Pilih satu untuk ditinjau.</p>
            </div>
            <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Saring menurut status">
              <button
                v-for="c in chips"
                :key="c.k"
                type="button"
                :class="['btn btn-sm', saring === c.k ? 'btn-secondary' : 'btn-ghost']"
                style="min-height: 44px"
                :aria-pressed="saring === c.k"
                @click="saring = c.k"
              >
                <i v-if="saring === c.k" class="ri-check-line" aria-hidden="true"></i>{{ c.label }} <span class="tnum">({{ c.n }})</span>
              </button>
            </div>
            <span class="sr-only" aria-live="polite">Menampilkan {{ tampil.length }} dari {{ rk.total }} temuan</span>
            <ul v-if="tampil.length" class="flex flex-col gap-2 m-0 p-0" style="list-style: none" aria-label="Daftar temuan">
              <li v-for="t in tampil" :key="t.kode">
                <button
                  type="button"
                  :class="['item', t.kode === kode ? 'item-aktif' : '']"
                  :aria-pressed="t.kode === kode"
                  aria-controls="detail-temuan"
                  @click="pilih(t.kode)"
                >
                  <span class="flex flex-wrap items-center justify-between gap-2">
                    <span class="b3s muted">{{ t.kode }} · {{ t.areaLengkap || t.area }}</span>
                    <span :class="['pill', STAT[t.status].pill]"><i :class="STAT[t.status].ikon" aria-hidden="true"></i>{{ STAT[t.status].label }}</span>
                  </span>
                  <span class="b2s">{{ t.judul || `Belum ditulis · ${t.areaLengkap.split(' · ')[1] ?? t.area}` }}</span>
                  <span class="flex flex-wrap items-center gap-2 b3">
                    <span>Keyakinan: <span class="b3s">{{ LABEL_TINGKAT[t.keyakinan ?? ''] ?? '—' }}</span></span>
                    <span class="muted inline-flex items-center gap-1"><i :class="SUMBER[t.sumber]?.ikon ?? 'ri-file-text-line'" aria-hidden="true"></i>{{ SUMBER[t.sumber]?.pendek ?? t.sumber }}</span>
                    <span v-if="t.dugaan" class="pill pill-neutral"><i class="ri-question-line" aria-hidden="true"></i>dugaan</span>
                    <span v-if="t.diubah" class="pill pill-neutral"><i class="ri-edit-line" aria-hidden="true"></i>Diubah</span>
                  </span>
                  <span v-if="t.alasanTinjau" class="b3 flex items-start gap-1"><i class="ri-refresh-line" aria-hidden="true"></i>{{ t.alasanTinjau }}</span>
                </button>
              </li>
            </ul>
            <p v-else class="b2 muted m-0">Tidak ada temuan dengan status ini.</p>
          </div>

          <!-- Rincian -->
          <article id="detail-temuan" class="card flex flex-col gap-5" style="padding: 24px; min-width: 0" :aria-labelledby="r ? 'detail-judul' : undefined" :aria-label="r ? undefined : 'Rincian temuan'">
            <div v-if="qr.isError.value && !r" class="flex flex-col items-start gap-3" role="alert">
              <h2 class="h2 flex items-center gap-2"><i class="ri-error-warning-line" aria-hidden="true" style="font-size: 24px; color: var(--text-error)"></i>Rincian {{ kode }} belum bisa dimuat</h2>
              <p class="b2 m-0">{{ pesanError(qr.error.value, 'Periksa koneksi, lalu coba lagi.') }}</p>
              <button type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" @click="qr.refetch()"><i class="ri-refresh-line" aria-hidden="true"></i>Coba lagi</button>
            </div>
            <div v-else-if="!r" class="flex flex-col gap-3" aria-busy="true" aria-live="polite">
              <span class="sr-only">Memuat rincian temuan {{ kode }}</span>
              <div class="skeleton" style="height: 28px; width: 60%"></div>
              <div class="skeleton" style="height: 160px"></div>
              <div class="skeleton" style="height: 240px"></div>
            </div>

            <template v-else>
              <!-- Kepala rincian -->
              <div class="flex flex-col gap-3">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="b2s">{{ r.kode }}</span>
                  <span :class="['pill', STAT[r.status].pill]"><i :class="STAT[r.status].ikon" aria-hidden="true"></i>{{ STAT[r.status].label }}</span>
                  <span v-if="r.warna.kategori && r.warna.label" :class="['pill', PILL_KATEGORI[r.warna.kategori]]">
                    <i :class="IKON_KATEGORI[r.warna.kategori]" aria-hidden="true"></i>{{ r.warna.label }}
                  </span>
                  <span v-if="r.dugaan" class="pill pill-neutral"><i class="ri-question-line" aria-hidden="true"></i>dugaan{{ r.ujiDugaan.length ? ` · terkena uji ${r.ujiDugaan.join(', ')}` : '' }}</span>
                  <span class="b3 muted">{{ r.area }}</span>
                </div>
                <h2 id="detail-judul" ref="judulDetail" class="h2" tabindex="-1">{{ r.judul || `${r.kode} · belum ditulis` }}</h2>
                <p v-if="perlu" class="b3 muted m-0">Hipotesis awal · belum diputuskan</p>
                <div class="flex flex-wrap items-center gap-3">
                  <span class="b3 inline-flex items-center gap-1"><i :class="SUMBER[r.sumber]?.ikon ?? 'ri-file-text-line'" aria-hidden="true"></i>{{ SUMBER[r.sumber]?.panjang ?? r.sumber }}</span>
                  <button type="button" class="btn btn-ghost btn-sm" style="min-height: 44px" aria-haspopup="dialog" @click="asalBuka = true">
                    <i class="ri-calculator-line" aria-hidden="true"></i>Lihat asal angka
                  </button>
                </div>
                <p v-if="r.judulTerbit" class="b3 muted m-0">Judul yang dibaca peran lain setelah terbit: "{{ r.judulTerbit }}"</p>
              </div>

              <p v-if="r.alasanTinjau" class="info flex items-start gap-2 m-0" role="status">
                <i class="ri-refresh-line" aria-hidden="true" style="font-size: 20px"></i><span><span class="b2s">Perlu ditinjau lagi:</span> {{ r.alasanTinjau }}</span>
              </p>
              <p v-if="!r.masihMuncul" class="info flex items-start gap-2 m-0">
                <i class="ri-information-line" aria-hidden="true" style="font-size: 20px"></i>Pola ini tidak muncul lagi setelah dihitung ulang. Pertimbangkan untuk menolaknya.
              </p>

              <!-- Diubah dari draf -->
              <div v-if="r.drafTersedia && r.bagianDiubah.length" class="section flex flex-col gap-1" style="background: var(--bg-light)" role="status">
                <span class="b2s flex items-center gap-2"><i class="ri-edit-line" aria-hidden="true"></i>Diubah dari draf · tercatat</span>
                <span v-if="r.perubahan" class="b3 muted">{{ r.perubahan.oleh ?? 'Tim analis' }} · {{ waktuLengkap(r.perubahan.pada) }} · tercatat di Riwayat perubahan temuan</span>
                <template v-if="r.bagianDiubah.includes('judul')">
                  <span class="b3"><span class="muted">Judul draf:</span> <s>{{ r.draf.judul }}</s></span>
                  <span class="b3"><span class="muted">Judul sekarang:</span> {{ r.judul }}</span>
                </template>
                <span class="b3">Bagian yang diubah: {{ gabung(r.bagianDiubah) }}. Draf awal tetap tersimpan di riwayat.</span>
              </div>

              <!-- Keputusan -->
              <div v-if="!perlu && keputusanJudul" class="section flex flex-wrap items-center justify-between gap-3" style="background: var(--bg-light)">
                <span class="flex items-start gap-2" style="flex: 1 1 280px; min-width: 0">
                  <i :class="r.status === 'ditolak' ? 'ri-close-circle-line' : 'ri-checkbox-circle-line'" aria-hidden="true" style="font-size: 20px"></i>
                  <span class="flex flex-col gap-1">
                    <span class="b2s">{{ keputusanJudul }}</span>
                    <span class="b2">{{ keputusanTeks }}</span>
                    <span v-if="r.catatanAnalis" class="b3">Catatan analis: "{{ r.catatanAnalis }}"</span>
                  </span>
                </span>
                <button type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" @click="bukaLagi">
                  <i class="ri-arrow-go-back-line" aria-hidden="true"></i>{{ busy === 'buka' ? 'Menyimpan…' : 'Buka lagi untuk ditinjau' }}
                </button>
              </div>
              <p v-if="!perlu && errAksi" class="error-text m-0" role="alert">{{ errAksi }}</p>

              <!-- 1. Apa yang terlihat -->
              <section class="flex flex-col gap-3" aria-labelledby="s1">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="nomor" aria-hidden="true">1</span>
                  <h3 id="s1" class="h3">Apa yang terlihat</h3>
                  <span class="b3 muted">data, tidak bisa diubah</span>
                </div>
                <p class="b2 m-0">{{ r.apa }}</p>
                <TemuanBatang v-if="r.batang.length" :batang="r.batang" :legenda="r.legenda" :aria="r.aria" :ada-median="r.adaMedian" />

                <!-- Orang kunci: hanya tim analis, lewat verifikasi ulang -->
                <div v-if="r.orangKunci && r.orangKunci.jumlah > 0" class="section flex flex-col gap-2" style="background: var(--bg-light)" role="group" aria-labelledby="orang-judul">
                  <span id="orang-judul" class="b2s flex items-center gap-2"><i class="ri-lock-line" aria-hidden="true"></i>Hanya tim analis</span>
                  <template v-if="orangTampil">
                    <p v-if="orangTampil.length" class="b2 m-0" aria-live="polite">
                      Orang kunci yang dimaksud: {{ gabung(orangTampil.map(teksOrang)) }}. Nama tidak ikut terbit dan tidak dipakai untuk membuat draf.
                    </p>
                    <p v-else class="b2 m-0" aria-live="polite">Daftar orang kunci tidak ditemukan pada hitungan terakhir.</p>
                    <button type="button" class="btn btn-ghost btn-sm self-start" style="min-height: 44px" @click="orang = null">
                      <i class="ri-eye-off-line" aria-hidden="true"></i>Sembunyikan nama
                    </button>
                  </template>
                  <template v-else>
                    <p class="b2 m-0">
                      Pola ini bertumpu pada {{ r.orangKunci.jumlah }} orang. Nama tidak ikut terbit dan tidak dipakai untuk membuat draf. Membuka nama memerlukan kode verifikasi dan tercatat di riwayat akses.
                    </p>
                    <button type="button" class="btn btn-secondary btn-sm self-start" style="min-height: 44px" @click="lihatOrang">
                      <i class="ri-shield-keyhole-line" aria-hidden="true"></i>{{ busy === 'orang' ? 'Membuka…' : 'Lihat nama orang kunci' }}
                    </button>
                  </template>
                  <p v-if="errOrang" class="error-text m-0" role="alert">{{ errOrang }}</p>
                </div>
              </section>

              <!-- Pola untuk menulis sendiri (draf otomatis tidak tersedia) -->
              <div v-if="wajibTulis" class="section flex flex-col gap-2" style="background: var(--bg-light)">
                <span class="b2s flex items-center gap-2"><i class="ri-quill-pen-line" aria-hidden="true"></i>Draf kalimat untuk {{ r.kode }} belum tersedia</span>
                <span class="b2">Pola otomatis tetap tampil. Tulis temuan sendiri dari pola otomatis berikut.</span>
                <code class="b3 aturan">{{ r.aturan }}</code>
              </div>

              <!-- Mode ubah -->
              <form v-if="sedangUbah" class="section flex flex-col gap-4" novalidate aria-labelledby="ubah-judul" @submit.prevent="simpanUbah">
                <div class="flex flex-col gap-1">
                  <h3 id="ubah-judul" class="h3">{{ judulUbah }}</h3>
                  <span class="b3 muted">Setiap perubahan dari draf tercatat atas nama {{ namaSaya }}.</span>
                </div>
                <div id="ringkasan-ubah" tabindex="-1">
                  <ErrorSummary v-if="fErrPesan || Object.keys(fErr).length" :message="fErrPesan" :fields="fErr" :labels="LABEL_F" />
                </div>
                <div class="flex flex-col gap-1">
                  <label class="label" for="f-judul">Judul temuan</label>
                  <input
                    id="f-judul"
                    v-model="f.judul"
                    type="text"
                    maxlength="140"
                    :class="['field', fErr.judul ? 'field-error' : '']"
                    :aria-invalid="!!fErr.judul"
                    :aria-describedby="fErr.judul ? 'f-judul-err f-judul-h' : 'f-judul-h'"
                    :placeholder="r.drafTersedia ? '' : 'Contoh: Gudang & Logistik bertumpu pada sedikit orang untuk berkoordinasi dengan Produksi'"
                  />
                  <p v-if="fErr.judul" id="f-judul-err" class="error-text m-0">{{ fErr.judul }}</p>
                  <p id="f-judul-h" class="help m-0">{{ bantuJudul }}</p>
                </div>
                <div class="flex flex-col gap-1">
                  <label class="label" for="f-arti">Kemungkinan arti (dugaan)</label>
                  <textarea
                    id="f-arti"
                    v-model="f.arti"
                    rows="3"
                    maxlength="400"
                    :class="['field', fErr.arti ? 'field-error' : '']"
                    :aria-invalid="!!fErr.arti"
                    :aria-describedby="fErr.arti ? 'f-arti-err f-arti-h' : 'f-arti-h'"
                    :placeholder="r.drafTersedia ? '' : 'Tulis kemungkinan arti pola di atas sebagai dugaan'"
                  ></textarea>
                  <p v-if="fErr.arti" id="f-arti-err" class="error-text m-0">{{ fErr.arti }}</p>
                  <p id="f-arti-h" class="help m-0 tnum">Tulis sebagai dugaan, bukan kesimpulan. {{ f.arti.length }} dari 400 karakter.</p>
                </div>
                <fieldset class="flex flex-col gap-3 m-0 p-0" style="border: 0; min-width: 0">
                  <legend class="b2s mb-2">Pertanyaan pendalaman (2–3)</legend>
                  <div v-for="(p, i) in PERTANYAAN" :key="p.k" class="flex flex-col gap-1">
                    <label class="label" :for="`f-${p.k}`">{{ p.label }}</label>
                    <textarea
                      :id="`f-${p.k}`"
                      v-model="f[p.k]"
                      rows="2"
                      maxlength="250"
                      :class="['field', fErr[p.k] ? 'field-error' : '']"
                      :aria-invalid="!!fErr[p.k]"
                      :aria-describedby="fErr[p.k] ? `f-${p.k}-err` : i === 2 ? 'f-pertanyaan-h' : undefined"
                    ></textarea>
                    <p v-if="fErr[p.k]" :id="`f-${p.k}-err`" class="error-text m-0">{{ fErr[p.k] }}</p>
                  </div>
                  <p id="f-pertanyaan-h" class="help m-0">Pertanyaan terbuka dan netral, tanpa menyebut nama orang.</p>
                </fieldset>
                <div class="flex flex-wrap justify-end gap-3">
                  <button v-if="!wajibTulis" type="button" class="btn btn-secondary" style="min-height: 44px" @click="batalUbah">Batal</button>
                  <button type="submit" class="btn btn-primary" style="min-height: 44px">
                    <i class="ri-save-line" aria-hidden="true"></i>{{ busy === 'ubah' ? 'Menyimpan…' : r.drafTersedia ? 'Simpan perubahan' : 'Simpan tulisan' }}
                  </button>
                </div>
              </form>

              <template v-else-if="r.judul">
                <!-- 2. Kemungkinan arti -->
                <section class="flex flex-col gap-2" aria-labelledby="s2">
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="nomor" aria-hidden="true">2</span>
                    <h3 id="s2" class="h3">Kemungkinan arti</h3>
                    <span class="pill pill-neutral"><i class="ri-question-line" aria-hidden="true"></i>dugaan</span>
                  </div>
                  <p class="b2 m-0">{{ r.arti || '—' }}</p>
                </section>
                <!-- 3. Pertanyaan pendalaman -->
                <section class="flex flex-col gap-2" aria-labelledby="s3">
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="nomor" aria-hidden="true">3</span>
                    <h3 id="s3" class="h3">Pertanyaan pendalaman</h3>
                    <span class="b3 muted">untuk wawancara atau diskusi kelompok</span>
                  </div>
                  <ol v-if="r.pertanyaan.length" class="b2 flex flex-col gap-1 m-0 pl-6" style="list-style: decimal">
                    <li v-for="p in r.pertanyaan" :key="p">{{ p }}</li>
                  </ol>
                  <p v-else class="b2 muted m-0">Belum ada pertanyaan.</p>
                </section>
              </template>

              <!-- 4. Status bukti dan keyakinan -->
              <section class="flex flex-col gap-3" aria-labelledby="s4">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="nomor" aria-hidden="true">4</span>
                  <h3 id="s4" class="h3">Status bukti dan keyakinan</h3>
                </div>
                <div class="flex flex-wrap items-center gap-3">
                  <span class="b2">Keyakinan:</span>
                  <span class="meter" aria-hidden="true">
                    <span v-for="n in 3" :key="n" :class="{ on: (LEVEL[r.keyakinan.tingkat ?? ''] ?? 0) >= n }"></span>
                  </span>
                  <span class="b2s">{{ r.keyakinan.label }}</span>
                  <button v-if="perlu && pilihanTurun.length" type="button" class="btn btn-ghost btn-sm" style="min-height: 44px" aria-haspopup="dialog" @click="bukaTurun">
                    <i class="ri-arrow-down-line" aria-hidden="true"></i>Turunkan keyakinan
                  </button>
                </div>
                <p v-if="r.keyakinan.diturunkan" class="b3 m-0">
                  Diturunkan dari {{ LABEL_TINGKAT[r.keyakinan.diturunkan.dari] ?? r.keyakinan.diturunkan.dari }} oleh {{ r.keyakinan.diturunkan.oleh ?? 'tim analis' }} ·
                  {{ waktuLengkap(r.keyakinan.diturunkan.pada) }} · alasan: "{{ r.keyakinan.diturunkan.alasan }}"
                </p>
                <p v-if="r.keyakinan.teks" class="b2 m-0">{{ r.keyakinan.teks }}</p>
                <p v-if="r.warna.dasar" class="b2 m-0">{{ r.warna.dasar }}</p>
                <ul v-if="r.uji.length" class="flex flex-col gap-2 m-0 p-0" style="list-style: none" aria-label="Uji kualitas yang menyentuh temuan ini">
                  <li v-for="u in r.uji" :key="u.no" class="flex flex-wrap items-center gap-2">
                    <span :class="['pill', STATUS_UJI[u.status]?.pill ?? 'pill-neutral']"><i :class="STATUS_UJI[u.status]?.ikon ?? 'ri-information-line'" aria-hidden="true"></i>{{ u.statusLabel }}</span>
                    <RouterLink to="/analisis/uji-kualitas" class="link b2s inline-flex items-center" style="min-height: 44px">Uji {{ u.no }} · {{ u.nama }}</RouterLink>
                    <span class="b3 muted">{{ u.hasil }}</span>
                  </li>
                </ul>
                <CaraMembaca judul="Keyakinan dan status bukti" :isi="caraKeyakinan" />
                <p class="b3 m-0">Aturan lengkap dan batasnya: <RouterLink to="/analisis/parameter" class="link">Parameter analisis, bagian F</RouterLink>.</p>
              </section>

              <!-- 5. Tampil untuk -->
              <section class="flex flex-col gap-2" aria-labelledby="s5">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="nomor" aria-hidden="true">5</span>
                  <h3 id="s5" class="h3">Tampil untuk</h3>
                  <span class="b3 muted">setelah Terbitkan</span>
                </div>
                <div v-if="r.tampil.peran.length" class="flex flex-wrap gap-2">
                  <span v-for="p in r.tampil.peran" :key="p" class="pill pill-neutral"><i class="ri-user-line" aria-hidden="true"></i>{{ p }}</span>
                </div>
                <p class="b2 m-0">{{ r.tampil.catatan }}</p>
              </section>

              <!-- Bank saran (hanya-baca) -->
              <section v-if="r.saran.length" class="flex flex-col gap-2" aria-labelledby="s-saran">
                <div class="flex flex-col gap-1">
                  <h3 id="s-saran" class="h3">Bank saran</h3>
                  <span class="b3 muted">Usulan program tindak lanjut untuk temuan ini. Hanya bisa dibaca di layar ini.</span>
                </div>
                <ul class="flex flex-col gap-2 m-0 p-0" style="list-style: none">
                  <li v-for="s in r.saran" :key="s.kunci" class="section flex flex-col gap-1">
                    <span class="b2s"><span class="muted tnum">{{ s.kunci }}</span> · {{ s.nama }}</span>
                    <span v-if="s.uraian" class="b2">{{ s.uraian }}</span>
                    <span v-if="s.target" class="b3"><span class="muted">Target:</span> {{ s.target }}</span>
                    <span v-if="s.divisi?.length" class="b3"><span class="muted">Divisi:</span> {{ gabung(s.divisi) }}</span>
                  </li>
                </ul>
              </section>

              <!-- Aksi -->
              <div v-if="perlu && !sedangUbah" class="flex flex-col gap-3" style="border-top: 1px solid var(--line-grey); padding-top: 16px">
                <div v-if="r.perluCatatan" class="flex flex-col gap-1">
                  <label class="label" for="f-catatan">Catatan analis (wajib)</label>
                  <textarea
                    id="f-catatan"
                    v-model="catatan"
                    rows="2"
                    maxlength="500"
                    :class="['field', errCatatan ? 'field-error' : '']"
                    :aria-invalid="!!errCatatan"
                    :aria-describedby="errCatatan ? 'f-catatan-err f-catatan-h' : 'f-catatan-h'"
                  ></textarea>
                  <p v-if="errCatatan" id="f-catatan-err" class="error-text m-0">{{ errCatatan }}</p>
                  <p id="f-catatan-h" class="help m-0 tnum">Temuan ini terkena uji yang Gagal. Minimal 10 karakter. {{ catatan.length }} dari 500 karakter.</p>
                </div>
                <div class="flex flex-wrap items-center gap-3">
                  <button type="button" class="btn btn-primary" style="min-height: 44px" @click="setujui">
                    <i class="ri-check-line" aria-hidden="true"></i>{{ busy === 'setujui' ? 'Menyimpan…' : r.dugaan ? 'Setujui sebagai dugaan' : 'Setujui' }}
                  </button>
                  <button type="button" class="btn btn-secondary" style="min-height: 44px" @click="mulaiUbah"><i class="ri-edit-line" aria-hidden="true"></i>Ubah</button>
                  <button type="button" class="btn btn-secondary" style="min-height: 44px" aria-haspopup="dialog" @click="bukaTolak"><i class="ri-close-line" aria-hidden="true"></i>Tolak</button>
                </div>
                <span class="b3 muted">Disetujui berarti temuan ikut terbit dengan kalimat di atas.</span>
                <p v-if="errAksi" class="error-text m-0" role="alert">{{ errAksi }}</p>
              </div>
            </template>
          </article>
        </section>

        <!-- Riwayat -->
        <section class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="riwayat-judul">
          <div class="flex flex-col gap-1">
            <h2 id="riwayat-judul" class="h2">Riwayat perubahan temuan</h2>
            <p class="b2 muted m-0">Setiap persetujuan, perubahan dari draf, dan penolakan tercatat dengan nama, waktu, dan alasan. Terbaru di atas.</p>
          </div>
          <ol v-if="d.riwayat?.length" class="flex flex-col gap-3 m-0 p-0" style="list-style: none">
            <li v-for="(l, i) in d.riwayat" :key="`${l.pada}-${i}`" class="flex items-start gap-3">
              <i :class="IKON_RIWAYAT[l.jenis] ?? 'ri-history-line'" aria-hidden="true" style="font-size: 20px"></i>
              <span class="flex flex-col">
                <span class="b2"><span class="b2s">{{ l.judul }}</span> · {{ l.oleh ?? 'Sistem' }}</span>
                <span class="b3 muted">{{ waktuLengkap(l.pada) }}{{ l.tambahan ? ` · ${l.tambahan}` : '' }}</span>
              </span>
            </li>
          </ol>
          <p v-else class="b2 muted m-0">Belum ada perubahan tercatat.</p>
        </section>
      </template>

      <!-- Privasi -->
      <div class="info flex flex-col gap-2" role="note">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="flex items-start gap-2"><i class="ri-shield-check-line" aria-hidden="true" style="font-size: 20px"></i>Draf temuan hanya terlihat oleh tim analis sampai Anda menekan Terbitkan.</span>
          <button type="button" class="btn btn-ghost btn-sm" style="min-height: 44px" aria-controls="priv-isi" :aria-expanded="privBuka" @click="privBuka = !privBuka">
            <i :class="privBuka ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'" aria-hidden="true"></i>Siapa melihat apa?
          </button>
        </div>
        <p v-if="privBuka" id="priv-isi" class="b2 m-0">
          Sampai Anda menekan Terbitkan, temuan hanya terlihat oleh tim analis. Manajemen dan kepala divisi belum melihat temuan apa pun. Admin perusahaan tidak melihat hasil (layanan dengan tim analis). Setelah terbit, setiap peran hanya melihat temuan sesuai haknya.
        </p>
      </div>
    </div>

    <!-- Asal angka -->
    <ModalDialog :open="asalBuka && !!r" :title="r ? `Asal angka · ${r.kode}` : 'Asal angka'" :width="640" @close="asalBuka = false">
      <template v-if="r">
        <p class="b2s m-0">{{ judulAtauKode }}</p>
        <dl class="flex flex-col gap-3 m-0">
          <div v-for="p in r.asal" :key="p.k" class="flex flex-col gap-1">
            <dt class="b3s muted">{{ p.k }}</dt>
            <dd class="b2 m-0" style="white-space: pre-line">{{ p.v }}</dd>
          </div>
        </dl>
        <p class="info b3 m-0">Asal angka hanya terlihat tim analis. Pembaca laporan melihat angka dan pembandingnya, tidak melihat rumus atau daftar pertanyaan sumber.</p>
      </template>
      <template #actions>
        <RouterLink to="/analisis/parameter" class="btn btn-ghost" style="min-height: 44px"><i class="ri-settings-3-line" aria-hidden="true"></i>Buka Parameter analisis</RouterLink>
        <button type="button" class="btn btn-secondary" style="min-height: 44px" @click="asalBuka = false">Tutup</button>
      </template>
    </ModalDialog>

    <!-- Tolak -->
    <ModalDialog ref="dlgTolak" :open="tolakBuka && !!r" :title="`Tolak temuan ${r?.kode ?? ''}?`" :width="560" :dirty="!!alasanTolak" @close="tolakBuka = false">
      <template v-if="r">
        <ErrorSummary v-if="tolakServer.message" :message="tolakServer.message" :fields="tolakServer.fields" :labels="{ alasan: 'Alasan penolakan' }" />
        <p class="b2s m-0">{{ judulAtauKode }}</p>
        <ul class="b2 flex flex-col gap-1 m-0 pl-6" style="list-style: disc">
          <li>Temuan ini tidak ikut terbit dan tidak tampil untuk peran mana pun.</li>
          <li>Alasan Anda tercatat di Riwayat perubahan temuan atas nama {{ namaSaya }}.</li>
          <li>Sebelum Terbitkan, temuan masih bisa dibuka lagi untuk ditinjau.</li>
        </ul>
        <div class="flex flex-col gap-1">
          <label class="label" for="f-alasan">Alasan penolakan</label>
          <textarea
            id="f-alasan"
            v-model="alasanTolak"
            rows="3"
            maxlength="300"
            :class="['field', errTolak ? 'field-error' : '']"
            :aria-invalid="!!errTolak"
            :aria-describedby="errTolak ? 'f-alasan-err f-alasan-h' : 'f-alasan-h'"
          ></textarea>
          <p v-if="errTolak" id="f-alasan-err" class="error-text m-0">{{ errTolak }}</p>
          <p id="f-alasan-h" class="help m-0 tnum">Wajib, minimal 10 karakter. {{ alasanTolak.length }} dari 300 karakter.</p>
        </div>
      </template>
      <template #actions>
        <button type="button" class="btn btn-secondary" style="min-height: 44px" :disabled="busy === 'tolak'" @click="dlgTolak?.requestClose()">Batal</button>
        <button type="button" class="btn btn-danger" style="min-height: 44px" @click="konfirmasiTolak">
          <i class="ri-close-circle-line" aria-hidden="true"></i>{{ busy === 'tolak' ? 'Menyimpan…' : 'Tolak temuan' }}
        </button>
      </template>
    </ModalDialog>

    <!-- Turunkan keyakinan -->
    <ModalDialog ref="dlgTurun" :open="turunBuka && !!r" :title="`Turunkan keyakinan ${r?.kode ?? ''}`" :width="560" :dirty="!!alasanTurun" @close="turunBuka = false">
      <template v-if="r">
        <ErrorSummary v-if="turunServer.message" :message="turunServer.message" :fields="turunServer.fields" :labels="{ keyakinan: 'Keyakinan', alasan: 'Alasan' }" />
        <p class="b2 m-0">
          Keyakinan sekarang: <span class="b2s">{{ r.keyakinan.label }}</span>. Keyakinan hanya bisa diturunkan, tidak dinaikkan melewati aturan Parameter bagian F. Perubahan tercatat di Riwayat
          perubahan temuan atas nama {{ namaSaya }}.
        </p>
        <fieldset class="flex flex-col gap-2 m-0 p-0" style="border: 0; min-width: 0" :aria-describedby="turunErr.keyakinan ? 'f-keyakinan-err' : undefined">
          <legend class="b2s mb-2">Keyakinan baru</legend>
          <label v-for="(t, i) in pilihanTurun" :key="t" class="section flex items-start gap-3" style="cursor: pointer; min-height: 44px">
            <input :id="i === 0 ? 'f-keyakinan' : undefined" v-model="turunKe" class="check" type="radio" name="keyakinan" :value="t" style="flex: none; margin-top: 2px" />
            <span class="flex flex-col gap-1">
              <span class="b2s">{{ LABEL_TINGKAT[t] }}</span>
              <span class="b3">{{ DESK_TINGKAT[t] }}</span>
            </span>
          </label>
          <p v-if="turunErr.keyakinan" id="f-keyakinan-err" class="error-text m-0">{{ turunErr.keyakinan }}</p>
        </fieldset>
        <div class="flex flex-col gap-1">
          <label class="label" for="f-alasan">Alasan (wajib)</label>
          <textarea
            id="f-alasan"
            v-model="alasanTurun"
            rows="3"
            maxlength="300"
            :class="['field', turunErr.alasan ? 'field-error' : '']"
            :aria-invalid="!!turunErr.alasan"
            :aria-describedby="turunErr.alasan ? 'f-alasan-err f-alasan-h' : 'f-alasan-h'"
          ></textarea>
          <p v-if="turunErr.alasan" id="f-alasan-err" class="error-text m-0">{{ turunErr.alasan }}</p>
          <p id="f-alasan-h" class="help m-0 tnum">Minimal 10 karakter. {{ alasanTurun.length }} dari 300 karakter.</p>
        </div>
      </template>
      <template #actions>
        <button type="button" class="btn btn-secondary" style="min-height: 44px" :disabled="busy === 'turun'" @click="dlgTurun?.requestClose()">Batal</button>
        <button type="button" class="btn btn-danger" style="min-height: 44px" @click="konfirmasiTurun">
          <i class="ri-arrow-down-line" aria-hidden="true"></i>{{ busy === 'turun' ? 'Menyimpan…' : 'Turunkan keyakinan' }}
        </button>
      </template>
    </ModalDialog>
  </AppShell>
</template>

<style scoped>
.kartu-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
}
.md {
  display: grid;
  grid-template-columns: minmax(280px, 380px) minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
.item {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
  min-height: 44px;
  padding: 12px 14px;
  text-align: left;
  border: 1px solid var(--line-grey);
  border-radius: var(--radius-cards);
  background: var(--bg-light);
  cursor: pointer;
  font: inherit;
  color: inherit;
}
.item:hover {
  border-color: var(--action);
}
.item:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
.item-aktif {
  border-color: var(--action);
  background: var(--action-soft);
  box-shadow: inset 3px 0 0 var(--action);
}
.progres {
  flex: 1 1 200px;
  max-width: 360px;
  height: 8px;
  border-radius: 4px;
  background: var(--bg-light-secondary);
  overflow: hidden;
}
.progres > span {
  display: block;
  height: 100%;
  background: var(--action);
}
.nomor {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 12px;
  background: var(--action-soft);
  color: var(--action);
  font-weight: 600;
  font-size: 13px;
  flex: none;
}
.meter {
  display: inline-flex;
  gap: 3px;
}
.meter > span {
  width: 18px;
  height: 8px;
  border-radius: 2px;
  background: var(--line-grey);
}
.meter > span.on {
  background: var(--action);
}
.aturan {
  display: block;
  white-space: pre-line;
  padding: 12px;
  border-radius: 8px;
  background: var(--bg-light-secondary);
}
@media (max-width: 1100px) {
  .md {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 900px) {
  .kartu-3 {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
