<script setup lang="ts">
/**
 * MVP-E13 · Triangulasi data tambahan (tim analis, opsional, tidak menahan Terbitkan · G2-10).
 * Lapis 1 (data jaringan) dan Lapis 2 (data tambahan) selalu dua blok terpisah. Usulan sistem diputuskan tim analis
 * (setujui / tolak dengan alasan / batalkan). Berkas berisi identitas dibuka dengan kode email dan tercatat di riwayat akses.
 * Pil warna hanya untuk status triangulasi (Dikuatkan / Dibantah / Belum ada data); arah kaitan netral dengan ikon.
 */
import { computed, nextTick, ref, watch } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import AppShell from '@/components/shell/AppShell.vue';
import CaraMembaca from '@/components/ui/CaraMembaca.vue';
import ModalDialog from '@/components/ui/ModalDialog.vue';
import ErrorSummary from '@/components/ui/ErrorSummary.vue';
import { ApiError, del, get, post, put } from '@/lib/api';
import { mintaVerifikasiUlang, pastikanVerifikasiUlang } from '@/lib/verifikasi-ulang';
import { useToast } from '@/stores/toast';
import { SIFAT, gabung, waktuLengkap, waktuPendek } from './_komponen/format';

type Jenis = 'fgd' | 'wawancara' | 'struktur_jabatan' | 'penilaian_kinerja' | 'lainnya';
type Arah = 'menguatkan' | 'membantah' | 'penjelasan_lain';
type StatusTri = 'dikuatkan' | 'dibantah' | 'belum_ada_data';
type Kaitan = {
  id: string;
  berkasId: string;
  berkasNama: string;
  jenis: Jenis;
  jenisLabel: string;
  identitas: boolean;
  arah: Arah;
  ringkasan: string;
  lokasi: string | null;
  kutipan: string | null;
  status: 'menunggu' | 'disetujui' | 'ditolak';
  alasanTolak: { kode: string; label: string; catatan: string | null } | null;
  diputuskanOleh: string | null;
  diputuskanPada: string | null;
};
type Temuan = {
  id: string;
  kode: string;
  judul: string;
  area: string;
  apa: string;
  keyakinan: string | null;
  dugaan: boolean;
  validasi: { status: 'perlu_ditinjau' | 'disetujui' | 'ditolak'; teksSumber: string; pada: string | null };
  triangulasi: StatusTri;
  triangulasiLabel: string;
  kaitan: Kaitan[];
  laporan: { jenisData: string[]; kalimat: string; butir: { arah: Arah; teks: string }[] };
};
type Berkas = {
  id: string;
  nama: string;
  format: string | null;
  jenis: Jenis;
  jenisLabel: string;
  ukuran: number;
  keterangan: string | null;
  asal: string | null;
  tingkat: string | null;
  identitas: boolean;
  status: 'selesai' | 'perlu_ringkasan' | 'dibaca' | 'gagal';
  catatanBaca: string | null;
  ringkasanAnalis: string | null;
  diunggahOleh: string | null;
  diunggahPada: string;
  usulan: { total: number; menunggu: number; sifatKerja: number };
};
type Data = {
  keadaan: 'belum_ditutup' | 'siap';
  gelombang: { nama: string; tutup: string | null; ditutupPada: string | null };
  batas: { ukuranMaks: number; ukuranLabel: string; format: string[] };
  terbit?: { versi: string; pada: string } | null;
  bisaHapus?: boolean;
  kartu?: { berkas: number; jenis: string[]; usulan: { total: number; disetujui: number; ditolak: number; menunggu: number }; temuan: { total: number; dikuatkan: string[]; dibantah: string[]; belum: string[] } };
  berkas?: Berkas[];
  temuan?: Temuan[];
  sifatKerja?: { id: string; unitId: string; divisi: string; nilai: string; ringkasan: string; lokasi: string | null; berkasNama: string; berlaku: string; sesuai: boolean }[];
  siapa?: { peran: string; siapa: string; sub: string; berkas: string; bisa: boolean; melihat: string }[];
  riwayat?: { id: string; pada: string; ikon: string; teks: string; sub: string }[];
};

// Konstanta papan MVP-E13
const JENIS: { k: Jenis; label: string; desc: string }[] = [
  { k: 'fgd', label: 'FGD', desc: 'Notulen atau transkrip diskusi kelompok' },
  { k: 'wawancara', label: 'Wawancara', desc: 'Ringkasan atau transkrip. Samarkan nama narasumber.' },
  { k: 'struktur_jabatan', label: 'Struktur organisasi dan uraian jabatan', desc: 'Bagan organisasi, daftar jabatan, uraian tugas' },
  { k: 'penilaian_kinerja', label: 'Penilaian kinerja', desc: 'Berisi identitas pegawai. Hanya dibuka tim analis.' },
  { k: 'lainnya', label: 'Data lain', desc: 'Misalnya survei keterikatan, data perputaran pegawai, catatan kunjungan' },
];
const IKON_JENIS: Record<Jenis, string> = { fgd: 'ri-group-line', wawancara: 'ri-chat-3-line', struktur_jabatan: 'ri-organization-chart', penilaian_kinerja: 'ri-lock-line', lainnya: 'ri-file-text-line' };
const IKON_FORMAT: Record<string, string> = { docx: 'ri-file-word-line', pdf: 'ri-file-pdf-2-line', xlsx: 'ri-file-excel-2-line', csv: 'ri-file-excel-2-line', txt: 'ri-file-text-line' };
const ARAH: Record<Arah, { label: string; ikon: string }> = {
  menguatkan: { label: 'Menguatkan', ikon: 'ri-arrow-up-circle-line' },
  membantah: { label: 'Membantah', ikon: 'ri-arrow-down-circle-line' },
  penjelasan_lain: { label: 'Penjelasan lain', ikon: 'ri-lightbulb-line' },
};
const TS: Record<StatusTri, { pill: string; ikon: string }> = {
  dikuatkan: { pill: 'pill-good', ikon: 'ri-checkbox-circle-line' },
  dibantah: { pill: 'pill-alert', ikon: 'ri-close-circle-line' },
  belum_ada_data: { pill: 'pill-neutral', ikon: 'ri-subtract-line' },
};
const REJ: { k: string; label: string }[] = [
  { k: 'tidak_berkaitan', label: 'Tidak berkaitan dengan temuan ini' },
  { k: 'ringkasan_tidak_sesuai', label: 'Ringkasan tidak sesuai isi berkas' },
  { k: 'data_per_orang', label: 'Memakai data per orang untuk menjelaskan pola' },
  { k: 'lainnya', label: 'Lainnya' },
];

const toast = useToast();
const qc = useQueryClient();
const q = useQuery({ queryKey: ['analisis', 'triangulasi'], queryFn: () => get<Data>('/analisis/triangulasi') });
const d = computed(() => q.data.value);
const temuan = computed(() => d.value?.temuan ?? []);
const berkas = computed(() => d.value?.berkas ?? []);
const k = computed(() => d.value?.kartu);
const nMenunggu = computed(() => k.value?.usulan.menunggu ?? 0);
const muatUlang = () => qc.invalidateQueries({ queryKey: ['analisis'] });

// ---- temuan terpilih
const pilih = ref<string | null>(null);
watch(
  temuan,
  (ts) => {
    if (pilih.value && ts.some((t) => t.kode === pilih.value)) return;
    pilih.value = (ts.find((t) => t.kaitan.some((x) => x.status === 'menunggu')) ?? ts[0])?.kode ?? null;
  },
  { immediate: true },
);
const det = computed(() => temuan.value.find((t) => t.kode === pilih.value) ?? null);
const hitung = (t: Temuan) => {
  const ok = t.kaitan.filter((x) => x.status === 'disetujui').length;
  const p = t.kaitan.filter((x) => x.status === 'menunggu').length;
  return { ok, p, teks: `${ok} disetujui · ${p} menunggu` };
};
async function usulanBerikutnya() {
  const ts = temuan.value;
  const i = ts.findIndex((t) => t.kode === pilih.value);
  const urut = [...ts.slice(i + 1), ...ts.slice(0, i + 1)];
  const nx = urut.find((t) => t.kaitan.some((x) => x.status === 'menunggu'));
  if (nx) pilih.value = nx.kode;
  await nextTick();
  const el = document.getElementById('e13-detail');
  el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  (el?.querySelector('[data-usulan-menunggu]') as HTMLElement | null)?.focus();
}

function teksValidasi(t: Temuan) {
  const v = t.validasi;
  if (v.status !== 'disetujui') return 'Belum divalidasi di Validasi temuan';
  const pada = v.pada ? ` · ${waktuPendek(v.pada)}` : '';
  if (t.dugaan) return `Disetujui sebagai dugaan di Validasi temuan${pada}`;
  if (v.teksSumber === 'otomatis_diubah') return `Diubah lalu disetujui di Validasi temuan${pada}`;
  return `Disetujui di Validasi temuan${pada}`;
}

// ---- kartu
const kartuBerkas = computed(() => (k.value?.jenis.length ? `${k.value.jenis.join(', ')}.` : 'Belum ada data tambahan.'));
const kartuUsulan = computed(() => (k.value ? `${k.value.usulan.disetujui} disetujui, ${k.value.usulan.ditolak} ditolak, ${k.value.usulan.menunggu} menunggu.` : ''));
const kartuTemuan = computed(() => {
  const t = k.value?.temuan;
  if (!t) return '';
  const b = (n: string[]) => (n.length ? ` (${n.join(', ')})` : '');
  return `Dikuatkan ${t.dikuatkan.length}${b(t.dikuatkan)} · dibantah ${t.dibantah.length}${b(t.dibantah)} · belum ada data ${t.belum.length}${b(t.belum)}.`;
});
const CARA_DATA: [string, string][] = [
  ['Apa yang diukur', 'Jumlah berkas data tambahan yang sudah diunggah untuk survei ini.'],
  ['Kapan wajar atau perlu perhatian', 'Tidak ada jumlah minimal. Triangulasi tidak wajib sebelum Terbitkan. Satu berkas yang tepat sudah bisa menguatkan atau membantah temuan.'],
  ['Pembanding', 'Tanpa pembanding dan tanpa warna, karena tidak ada batas baku.'],
  ['Bukan ukuran kinerja', 'Banyaknya berkas tidak menilai perusahaan, divisi, atau orang.'],
];
const CARA_USUL: [string, string][] = [
  ['Apa yang diukur', 'Usulan kaitan dari sistem yang sudah Anda setujui atau tolak, dari semua usulan.'],
  ['Kapan wajar atau perlu perhatian', 'Usulan yang belum diputuskan saat Terbitkan tidak ikut ke laporan. Terbitkan tetap bisa ditekan.'],
  ['Pembanding', 'Tidak ada pembanding. Ini daftar kerja, bukan skor.'],
  ['Bukan ukuran kinerja', 'Usulan yang ditolak bukan tanda data tambahan buruk.'],
];
const CARA_STATUS: [string, string][] = [
  ['Apa yang diukur', 'Kecocokan temuan dari data jaringan dengan data tambahan, dihitung hanya dari kaitan yang sudah Anda setujui.'],
  [
    'Arti status',
    'Dikuatkan: ada kaitan yang menguatkan dan tidak ada yang membantah. Dibantah: ada kaitan yang membantah, walau ada yang menguatkan, supaya diperiksa ulang. Belum ada data: belum ada kaitan yang disetujui. Penjelasan lain menambah konteks tanpa mengubah status.',
  ],
  ['Pembanding', 'Lapis jaringan tidak berubah. Status triangulasi ditulis terpisah di samping temuan.'],
  ['Bukan ukuran kinerja', 'Status menilai kecocokan bukti, bukan divisi atau orang yang dibahas temuan.'],
];

// ---- riwayat
const semuaRiwayat = ref(false);
const riwayat = computed(() => (semuaRiwayat.value ? (d.value?.riwayat ?? []) : (d.value?.riwayat ?? []).slice(0, 5)));

// ---- keputusan
const sibuk = ref<string | null>(null);
async function setujui(x: Kaitan) {
  if (sibuk.value) return;
  sibuk.value = x.id;
  try {
    const r = await post<{ kode: string; statusLabel: string; menunggu: number }>(`/analisis/triangulasi/kaitan/${x.id}/setujui`);
    toast.show(`Kaitan disetujui. Status ${r.kode} sekarang ${r.statusLabel.toLowerCase()}. ${r.menunggu ? `Masih ${r.menunggu} usulan menunggu.` : 'Semua usulan sudah diputuskan.'}`, 7000);
    await muatUlang();
  } catch (e) {
    toast.show(e instanceof ApiError ? e.message : 'Keputusan belum tersimpan. Coba lagi.', 7000);
  } finally {
    sibuk.value = null;
  }
}
async function batalkan(x: Kaitan) {
  if (sibuk.value) return;
  sibuk.value = x.id;
  try {
    await post(`/analisis/triangulasi/kaitan/${x.id}/batalkan`);
    toast.show('Keputusan dibatalkan. Usulan kembali menunggu keputusan Anda.');
    await muatUlang();
  } catch (e) {
    toast.show(e instanceof ApiError ? e.message : 'Keputusan belum dibatalkan. Coba lagi.', 7000);
  } finally {
    sibuk.value = null;
  }
}

const tolakX = ref<{ x: Kaitan; kode: string } | null>(null);
const tolakDlg = ref<{ requestClose: () => void } | null>(null);
const alasan = ref('');
const catatan = ref('');
const tolakCoba = ref(false);
const tolakBusy = ref(false);
const tolakErr = ref<{ message?: string; fields: Record<string, string> }>({ fields: {} });
const errAlasan = computed(() => (!alasan.value ? 'Pilih alasan penolakan.' : ''));
const errCatatan = computed(() => (alasan.value === 'lainnya' && catatan.value.trim().length < 10 ? 'Tulis alasan minimal 10 karakter.' : ''));
function bukaTolak(x: Kaitan, kode: string) {
  tolakX.value = { x, kode };
  alasan.value = '';
  catatan.value = '';
  tolakCoba.value = false;
  tolakErr.value = { fields: {} };
}
async function kirimTolak() {
  const t = tolakX.value;
  if (!t || tolakBusy.value) return;
  tolakCoba.value = true;
  tolakErr.value = { fields: {} };
  if (errAlasan.value || errCatatan.value) {
    await nextTick();
    document.getElementById(errAlasan.value ? 'f-alasan-err' : 'f-catatan')?.focus();
    return;
  }
  tolakBusy.value = true;
  try {
    const r = await post<{ kode: string; statusLabel: string }>(`/analisis/triangulasi/kaitan/${t.x.id}/tolak`, { alasan: alasan.value, catatan: alasan.value === 'lainnya' ? catatan.value.trim() : null });
    tolakX.value = null;
    toast.show(`Usulan ditolak. Alasan tercatat. Status ${r.kode}: ${r.statusLabel.toLowerCase()}.`, 7000);
    await muatUlang();
  } catch (e) {
    tolakErr.value = e instanceof ApiError ? { message: e.message, fields: e.fields } : { message: 'Penolakan belum tersimpan. Coba lagi.', fields: {} };
  } finally {
    tolakBusy.value = false;
  }
}

// ---- unggah
const unggahBuka = ref(false);
const unggahDlg = ref<{ requestClose: () => void } | null>(null);
const uJenis = ref<Jenis | ''>('');
const uFile = ref<File | null>(null);
const uAsal = ref('');
const uIdn = ref(false);
const uCoba = ref(false);
const uProses = ref<null | { dikirim: number; total: number; tahap: 'unggah' | 'baca' }>(null);
const uErr = ref<{ message?: string; fields: Record<string, string> }>({ fields: {} });
const inputFile = ref<HTMLInputElement | null>(null);
const uIsPk = computed(() => uJenis.value === 'penilaian_kinerja');
const FORMAT_OK = ['docx', 'pdf', 'txt', 'xlsx', 'csv'];
const ukuranLabel = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toLocaleString('id-ID', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const errJenis = computed(() => (!uJenis.value ? 'Pilih jenis data.' : ''));
const errFile = computed(() => {
  const f = uFile.value;
  if (!f) return 'Pilih berkas yang akan diunggah.';
  const ext = /\.([a-z0-9]+)$/i.exec(f.name)?.[1]?.toLowerCase() ?? '';
  if (!FORMAT_OK.includes(ext))
    return /^(jpe?g|png|gif|heic|webp|bmp|tiff?)$/.test(ext)
      ? `${f.name}: format gambar belum bisa dibaca. Unggah sebagai .pdf atau .docx.`
      : `${f.name}: format ini belum bisa dibaca. Unggah sebagai .docx, .pdf, .txt, .xlsx, atau .csv.`;
  const maks = d.value?.batas.ukuranMaks ?? 4 * 1024 * 1024;
  if (f.size > maks) return `${f.name}: ${ukuranLabel(f.size)}, melebihi batas ${ukuranLabel(maks)}. Pecah menjadi beberapa berkas, lalu unggah lagi.`;
  if (!f.size) return `${f.name}: berkas kosong.`;
  return '';
});
const nErrUnggah = computed(() => (uCoba.value ? (errJenis.value ? 1 : 0) + (errFile.value ? 1 : 0) : 0));
const unggahKotor = computed(() => !!uJenis.value || !!uFile.value || !!uAsal.value);
const batasLabel = computed(() => d.value?.batas.ukuranLabel ?? '4 MB');
function bukaUnggah() {
  unggahBuka.value = true;
  uJenis.value = '';
  uFile.value = null;
  uAsal.value = '';
  uIdn.value = false;
  uCoba.value = false;
  uErr.value = { fields: {} };
  uProses.value = null;
}
function pilihJenis(j: Jenis) {
  uJenis.value = j;
  if (j === 'penilaian_kinerja') uIdn.value = true;
}
function onFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0] ?? null;
  uFile.value = f;
  uErr.value = { fields: {} };
}
function onDrop(e: DragEvent) {
  const f = e.dataTransfer?.files?.[0];
  if (f) uFile.value = f;
}

/** Kunci isian dari server → id elemen di modal (tautan ErrorSummary menuju #f-<kunci>). */
const petaGalat = (f: Record<string, string>) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k === 'file' ? 'berkas' : k === 'jenis' ? 'jenis-err' : k, v]));

/** XHR supaya kemajuan unggah bisa ditampilkan (papan: "118 dari 184 KB · 64%"). */
function kirimBerkas(fd: FormData): Promise<{ id: string; nama: string; terbaca: boolean; usulan: { temuan: number; sifatKerja: number } }> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', '/api/analisis/triangulasi/berkas');
    x.withCredentials = true;
    x.upload.onprogress = (e) => {
      if (e.lengthComputable && uProses.value) uProses.value = { dikirim: e.loaded, total: e.total, tahap: e.loaded >= e.total ? 'baca' : 'unggah' };
    };
    x.onload = () => {
      let data: Record<string, unknown> = {};
      try {
        data = x.responseText ? JSON.parse(x.responseText) : {};
      } catch {
        /* bukan JSON */
      }
      if (x.status >= 200 && x.status < 300) resolve(data as never);
      else {
        const msg = typeof data.message === 'string' ? data.message : x.status === 413 ? 'Berkas belum bisa diunggah.' : 'Berkas belum bisa diunggah. Coba lagi.';
        const fields = (data.fields as Record<string, string>) ?? (x.status === 413 ? { file: `Berkas melebihi batas ${batasLabel.value}. Pecah menjadi beberapa berkas, lalu unggah lagi.` } : {});
        reject(new ApiError(x.status, String(data.code ?? x.status), msg, fields, data));
      }
    };
    x.onerror = () => reject(new ApiError(0, 'network', 'Tidak tersambung ke server. Periksa koneksi internet Anda, lalu coba lagi.'));
    x.send(fd);
  });
}

async function kirimUnggah() {
  if (uProses.value) return;
  uCoba.value = true;
  uErr.value = { fields: {} };
  if (errJenis.value || errFile.value) {
    await nextTick();
    document.getElementById(errJenis.value ? 'f-jenis-err' : 'f-berkas')?.focus();
    return;
  }
  const f = uFile.value!;
  const fd = new FormData();
  fd.append('jenis', uJenis.value);
  if (uAsal.value.trim()) fd.append('asal', uAsal.value.trim());
  fd.append('identitas', String(uIsPk.value || uIdn.value));
  fd.append('file', f, f.name);
  uProses.value = { dikirim: 0, total: f.size, tahap: 'unggah' };
  try {
    const r = await kirimBerkas(fd);
    unggahBuka.value = false;
    const n = r.usulan.temuan + r.usulan.sifatKerja;
    toast.show(
      r.terbaca
        ? `Berkas diunggah. Sistem sudah membaca isinya: ${n ? `${n} usulan kaitan baru menunggu keputusan Anda.` : 'belum ada bagian yang cocok dengan temuan.'}`
        : 'Berkas diunggah. Teks berkas ini tidak bisa dibaca sistem. Tulis ringkasan isinya agar sistem bisa mengusulkan kaitan.',
      8000,
    );
    await muatUlang();
  } catch (e) {
    uErr.value = e instanceof ApiError ? { message: e.message, fields: e.fields } : { message: 'Berkas belum bisa diunggah. Coba lagi.', fields: {} };
  } finally {
    uProses.value = null;
  }
}

// ---- buka berkas
const membuka = ref<string | null>(null);
async function bukaBerkas(b: Berkas) {
  if (membuka.value) return;
  membuka.value = b.id;
  try {
    if (b.identitas && !(await pastikanVerifikasiUlang())) return;
    const url = `/api/analisis/triangulasi/berkas/${b.id}/${b.identitas ? 'isi-identitas' : 'isi'}`;
    let res = await fetch(url, { credentials: 'same-origin' });
    if (res.status === 403 && b.identitas) {
      const j = await res.json().catch(() => ({}));
      if (j.code === 'perlu_verifikasi_ulang' && (await mintaVerifikasiUlang(j.message ?? ''))) res = await fetch(url, { credentials: 'same-origin' });
    }
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      toast.show(typeof j.message === 'string' ? j.message : 'Berkas belum bisa dibuka. Coba lagi.', 7000);
      return;
    }
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = b.nama;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
    if (b.identitas) toast.show('Berkas dibuka. Pembukaan ini tercatat di riwayat akses.');
  } catch {
    toast.show('Tidak tersambung ke server. Periksa koneksi internet Anda, lalu coba lagi.', 7000);
  } finally {
    membuka.value = null;
  }
}

// ---- baca ulang
async function bacaUlang(b: Berkas) {
  if (sibuk.value) return;
  sibuk.value = b.id;
  try {
    const r = await post<{ usulan: { temuan: number; sifatKerja: number } }>(`/analisis/triangulasi/berkas/${b.id}/baca-ulang`);
    toast.show(`${b.nama} dibaca ulang: ${r.usulan.temuan + r.usulan.sifatKerja} usulan menunggu keputusan Anda. Keputusan yang sudah ada tetap.`, 7000);
    await muatUlang();
  } catch (e) {
    toast.show(e instanceof ApiError ? e.message : 'Berkas belum bisa dibaca ulang. Coba lagi.', 7000);
  } finally {
    sibuk.value = null;
  }
}

// ---- ringkasan tim analis (PDF yang tidak terbaca)
const ringX = ref<Berkas | null>(null);
const ringDlg = ref<{ requestClose: () => void } | null>(null);
const ringTeks = ref('');
const ringCoba = ref(false);
const ringBusy = ref(false);
const ringErr = ref<{ message?: string; fields: Record<string, string> }>({ fields: {} });
const errRing = computed(() => (ringTeks.value.trim().length < 20 ? `Tulis ringkasan minimal 20 karakter (sekarang ${ringTeks.value.trim().length}).` : ''));
function bukaRingkasan(b: Berkas) {
  ringX.value = b;
  ringTeks.value = b.ringkasanAnalis ?? '';
  ringCoba.value = false;
  ringErr.value = { fields: {} };
}
async function kirimRingkasan() {
  const b = ringX.value;
  if (!b || ringBusy.value) return;
  ringCoba.value = true;
  ringErr.value = { fields: {} };
  if (errRing.value) {
    await nextTick();
    document.getElementById('f-ringkasan')?.focus();
    return;
  }
  ringBusy.value = true;
  try {
    const r = await put<{ usulan: { temuan: number; sifatKerja: number } }>(`/analisis/triangulasi/berkas/${b.id}/ringkasan`, { ringkasan: ringTeks.value.trim() });
    ringX.value = null;
    toast.show(`Ringkasan tersimpan. Sistem membaca ringkasan itu: ${r.usulan.temuan + r.usulan.sifatKerja} usulan kaitan menunggu keputusan Anda.`, 7000);
    await muatUlang();
  } catch (e) {
    ringErr.value = e instanceof ApiError ? { message: e.message, fields: e.fields } : { message: 'Ringkasan belum tersimpan. Coba lagi.', fields: {} };
  } finally {
    ringBusy.value = false;
  }
}

// ---- hapus berkas
const hapusX = ref<Berkas | null>(null);
const hapusBusy = ref(false);
const hapusErr = ref('');
async function kirimHapus() {
  const b = hapusX.value;
  if (!b || hapusBusy.value) return;
  hapusBusy.value = true;
  hapusErr.value = '';
  try {
    const r = await del<{ usulanDihapus: number }>(`/analisis/triangulasi/berkas/${b.id}`);
    hapusX.value = null;
    toast.show(`${b.nama} dihapus${r.usulanDihapus ? ` bersama ${r.usulanDihapus} usulan kaitannya` : ''}. Tercatat di riwayat perubahan.`, 7000);
    await muatUlang();
  } catch (e) {
    hapusErr.value = e instanceof ApiError ? e.message : 'Berkas belum terhapus. Coba lagi.';
  } finally {
    hapusBusy.value = false;
  }
}

const L = (n: string) => SIFAT[n]?.label ?? n;
</script>

<template>
  <AppShell :breadcrumb="[{ label: d?.gelombang.nama ?? 'Survei' }, { label: 'Analisis', to: '/analisis' }, { label: 'Triangulasi data tambahan' }]">
    <!-- memuat -->
    <div v-if="q.isPending.value" class="flex flex-col gap-3" aria-busy="true" aria-live="polite">
      <span class="sr-only">Memuat data tambahan</span>
      <div class="skeleton" style="height: 40px; width: 50%"></div>
      <div class="skeleton" style="height: 120px"></div>
      <div class="kartu-3"><div class="skeleton" style="height: 120px"></div><div class="skeleton" style="height: 120px"></div><div class="skeleton" style="height: 120px"></div></div>
      <div class="skeleton" style="height: 280px"></div>
    </div>

    <!-- gagal memuat -->
    <section v-else-if="q.isError.value" class="card flex flex-col items-start gap-3" style="padding: 24px" role="alert">
      <h1 class="h2 flex items-center gap-2"><i class="ri-error-warning-line" aria-hidden="true" style="font-size: 24px; color: var(--status-alert-text)"></i>Data tambahan belum bisa dimuat</h1>
      <p class="b2 m-0">Periksa koneksi Anda, lalu coba lagi. Berkas dan keputusan Anda tetap tersimpan.</p>
      <button type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" @click="q.refetch()"><i class="ri-refresh-line" aria-hidden="true"></i>Coba lagi</button>
    </section>

    <div v-else-if="d" class="flex flex-col gap-6">
      <header class="flex flex-col gap-1">
        <div class="flex flex-wrap items-center gap-3">
          <h1 class="h1">Triangulasi data tambahan</h1>
          <span class="pill pill-neutral"><i class="ri-information-line" aria-hidden="true"></i>Opsional · tidak wajib sebelum Terbitkan</span>
        </div>
        <p class="b2 muted m-0" style="max-width: 900px">
          Bandingkan temuan dari data jaringan dengan data lain milik perusahaan: FGD, wawancara, struktur organisasi dan uraian jabatan, penilaian kinerja. Data jaringan dan data tambahan selalu ditampilkan terpisah.
        </p>
        <p v-if="k" class="b3 muted tnum m-0">
          {{ k.berkas }} berkas data tambahan · {{ k.temuan.total }} temuan{{ d.terbit ? ` · Versi ${d.terbit.versi} sudah terbit` : '' }}
        </p>
      </header>

      <!-- belum ditutup -->
      <section v-if="d.keadaan === 'belum_ditutup'" class="card flex flex-col items-start gap-3" style="padding: 24px">
        <h2 class="h2 flex items-center gap-2"><i class="ri-time-line" aria-hidden="true" style="font-size: 24px"></i>Pengumpulan belum ditutup</h2>
        <p class="b2 m-0">Triangulasi bisa dipakai setelah pengumpulan ditutup {{ waktuLengkap(d.gelombang.tutup) }} dan temuan dari data jaringan tersedia.</p>
        <RouterLink to="/analisis" class="btn btn-secondary" style="min-height: 44px"><i class="ri-dashboard-line" aria-hidden="true"></i>Buka Ruang analisis</RouterLink>
      </section>

      <template v-else-if="k">
        <!-- Banner tindakan -->
        <section class="card flex flex-wrap items-center justify-between gap-6" style="padding: 24px" aria-labelledby="e13-banner">
          <div class="flex flex-col gap-2" style="flex: 1 1 460px; min-width: 0">
            <span class="b3s muted">Langkah berikutnya</span>
            <h2 id="e13-banner" class="h2 tnum">
              {{ !k.berkas ? 'Belum ada data tambahan' : nMenunggu ? `${nMenunggu} usulan kaitan menunggu keputusan Anda` : 'Semua usulan kaitan sudah diputuskan' }}
            </h2>
            <p class="b2 m-0">
              {{
                !k.berkas
                  ? 'Unggah notulen FGD, ringkasan wawancara, struktur organisasi, atau penilaian kinerja untuk menguji temuan. Langkah ini tidak wajib. Hasil tetap bisa diterbitkan tanpa data tambahan.'
                  : nMenunggu
                    ? 'Sistem membaca data tambahan dan mengusulkan kaitannya dengan temuan. Setujui yang tepat, tolak yang tidak. Langkah ini tidak wajib.'
                    : 'Status triangulasi siap ikut ke laporan saat Anda menekan Terbitkan. Anda masih bisa mengunggah data baru atau membatalkan keputusan.'
              }}
            </p>
            <p class="b3 muted m-0 flex items-start gap-1">
              <i class="ri-send-plane-line" aria-hidden="true" style="font-size: 16px"></i>Terbitkan tidak menunggu triangulasi (keputusan G2-10, disetujui 29 Des 2026). Usulan yang belum diputuskan saat terbit tidak ikut ke laporan.
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button type="button" :class="['btn', k.berkas ? 'btn-secondary' : 'btn-primary']" style="min-height: 44px" aria-haspopup="dialog" @click="bukaUnggah">
              <i class="ri-upload-2-line" aria-hidden="true"></i>Unggah data tambahan
            </button>
            <button v-if="nMenunggu" type="button" class="btn btn-primary" style="min-height: 44px" aria-controls="e13-detail" @click="usulanBerikutnya">
              <i class="ri-arrow-right-line" aria-hidden="true"></i>Tinjau usulan berikutnya
            </button>
            <RouterLink v-else-if="k.berkas" to="/analisis" class="btn btn-primary" style="min-height: 44px"><i class="ri-dashboard-line" aria-hidden="true"></i>Kembali ke Ruang analisis</RouterLink>
          </div>
        </section>

        <!-- Kartu -->
        <section class="kartu-3" aria-label="Ringkasan triangulasi">
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Data tambahan</span>
            <span class="h1 tnum">{{ k.berkas }} berkas</span>
            <p class="b2 m-0">{{ kartuBerkas }}</p>
            <CaraMembaca judul="Data tambahan" :isi="CARA_DATA" />
          </div>
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Usulan kaitan diputuskan</span>
            <span class="h1 tnum">{{ k.usulan.disetujui + k.usulan.ditolak }} dari {{ k.usulan.total }}</span>
            <p class="b2 tnum m-0">{{ kartuUsulan }}</p>
            <CaraMembaca judul="Usulan kaitan diputuskan" :isi="CARA_USUL" />
          </div>
          <div class="kpi flex flex-col gap-2" style="min-width: 0">
            <span class="b2s">Temuan yang punya data tambahan</span>
            <span class="h1 tnum">{{ k.temuan.dikuatkan.length + k.temuan.dibantah.length }} dari {{ k.temuan.total }}</span>
            <p class="b2 tnum m-0">{{ kartuTemuan }}</p>
            <CaraMembaca judul="Status triangulasi" :isi="CARA_STATUS" />
          </div>
        </section>

        <!-- Daftar data tambahan -->
        <section class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="e13-data-h">
          <div class="flex flex-wrap items-end justify-between gap-2">
            <div class="flex flex-col gap-1">
              <h2 id="e13-data-h" class="h2">Data tambahan yang sudah diunggah</h2>
              <p class="b2 muted m-0">Sistem membaca setiap berkas, lalu mengusulkan kaitannya dengan temuan. Berkas hanya terbuka untuk tim analis.</p>
            </div>
            <button v-if="berkas.length" type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" aria-haspopup="dialog" @click="bukaUnggah">
              <i class="ri-upload-2-line" aria-hidden="true"></i>Unggah data tambahan
            </button>
          </div>

          <!-- kosong -->
          <div v-if="!berkas.length" class="section flex flex-col items-start gap-2" role="group" aria-label="Belum ada data tambahan">
            <span class="b2s flex items-center gap-2"><i class="ri-inbox-line" aria-hidden="true" style="font-size: 20px"></i>Belum ada data tambahan</span>
            <span class="b2">Unggah notulen FGD, ringkasan wawancara, struktur organisasi, atau penilaian kinerja untuk menguji temuan. Langkah ini tidak wajib. Hasil tetap bisa diterbitkan tanpa data tambahan.</span>
            <span class="b3 muted">Semua temuan berstatus "Belum ada data" sampai ada kaitan yang disetujui.</span>
          </div>

          <div v-else class="table-scroll" style="position: relative">
            <table class="t" style="min-width: 1000px">
              <thead>
                <tr>
                  <th scope="col" style="width: 24%">Berkas</th>
                  <th scope="col" style="width: 14%">Jenis</th>
                  <th scope="col" style="width: 20%">Sumber</th>
                  <th scope="col" style="width: 11%">Diunggah</th>
                  <th scope="col" style="width: 13%">Usulan kaitan</th>
                  <th scope="col" style="width: 18%">Status</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="b in berkas" :key="b.id">
                  <td style="vertical-align: top">
                    <div class="b2s flex items-start gap-2">
                      <i :class="IKON_FORMAT[b.format ?? ''] ?? 'ri-file-line'" aria-hidden="true" style="font-size: 20px; color: var(--text-black-secondary)"></i><span style="word-break: break-word">{{ b.nama }}</span>
                    </div>
                    <div class="b3 muted tnum" style="padding-left: 28px">{{ b.keterangan }}</div>
                    <div v-if="b.identitas" class="b3 flex items-center gap-1" style="padding-left: 28px; margin-top: 4px">
                      <i class="ri-lock-line" aria-hidden="true" style="font-size: 16px"></i>Berisi identitas pegawai · hanya tim analis
                    </div>
                  </td>
                  <td class="b2" style="vertical-align: top">{{ b.jenisLabel }}</td>
                  <td class="b2" style="vertical-align: top">
                    {{ b.asal || 'Asal belum diisi' }}
                    <div class="b3 muted">{{ b.tingkat }}</div>
                  </td>
                  <td class="b2 tnum" style="vertical-align: top">
                    {{ waktuPendek(b.diunggahPada) }}
                    <div class="b3 muted">{{ b.diunggahOleh }}</div>
                  </td>
                  <td class="b2 tnum" style="vertical-align: top">
                    <template v-if="b.status === 'perlu_ringkasan'">Menunggu ringkasan</template>
                    <template v-else>{{ b.usulan.total }} usulan · {{ b.usulan.menunggu }} menunggu</template>
                    <div v-if="b.usulan.sifatKerja" class="b3 muted">+ {{ b.usulan.sifatKerja }} usulan sifat kerja</div>
                  </td>
                  <td style="vertical-align: top">
                    <div class="flex flex-col items-start gap-1">
                      <span v-if="b.status === 'perlu_ringkasan'" class="pill pill-neutral"><i class="ri-edit-line" aria-hidden="true"></i>Perlu ringkasan tim analis</span>
                      <span v-else class="pill pill-info"><i class="ri-check-line" aria-hidden="true"></i>Dibaca sistem</span>
                      <span v-if="b.catatanBaca" class="b3 muted">{{ b.catatanBaca }}</span>
                      <button v-if="b.status === 'perlu_ringkasan'" type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" aria-haspopup="dialog" @click="bukaRingkasan(b)">
                        <i class="ri-edit-line" aria-hidden="true"></i>Tulis ringkasan<span class="sr-only"> {{ b.nama }}</span>
                      </button>
                      <div class="flex flex-wrap items-center gap-x-3">
                      <button type="button" class="btn btn-ghost btn-sm" style="min-height: 44px; padding-left: 0" :disabled="membuka === b.id" @click="bukaBerkas(b)">
                        <i :class="b.identitas ? 'ri-shield-keyhole-line' : 'ri-eye-line'" aria-hidden="true"></i>{{ membuka === b.id ? 'Membuka…' : b.identitas ? 'Buka dengan kode email' : 'Buka' }}<span class="sr-only"> {{ b.nama }}</span>
                      </button>
                      <button v-if="b.status === 'selesai'" type="button" class="btn btn-ghost btn-sm" style="min-height: 44px; padding-left: 0" :disabled="sibuk === b.id" @click="bacaUlang(b)">
                        <i class="ri-refresh-line" aria-hidden="true"></i>{{ sibuk === b.id ? 'Membaca…' : 'Baca ulang' }}<span class="sr-only"> {{ b.nama }}</span>
                      </button>
                      <button v-if="d.bisaHapus" type="button" class="btn btn-ghost btn-sm" style="min-height: 44px; padding-left: 0; color: var(--status-alert-text)" aria-haspopup="dialog" @click="((hapusX = b), (hapusErr = ''))">
                        <i class="ri-delete-bin-line" aria-hidden="true"></i>Hapus<span class="sr-only"> {{ b.nama }}</span>
                      </button>
                      </div>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="b3 muted m-0 flex items-start gap-1">
            <i class="ri-shield-keyhole-line" aria-hidden="true" style="font-size: 16px"></i>Berkas yang berisi identitas pegawai dibuka dengan kode 6 angka dari email, dan setiap pembukaan tercatat di riwayat akses.
          </p>
          <p v-if="d.terbit" class="b3 muted m-0 flex items-start gap-1">
            <i class="ri-information-line" aria-hidden="true" style="font-size: 16px"></i>Versi {{ d.terbit.versi }} sudah terbit, jadi berkas tidak bisa dihapus lagi. Masa simpannya mengikuti masa simpan jawaban di perjanjian kerja sama.
          </p>
        </section>

        <!-- Per temuan -->
        <section class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="e13-tem-h">
          <div class="flex flex-wrap items-end justify-between gap-2">
            <div class="flex flex-col gap-1">
              <h2 id="e13-tem-h" class="h2">Triangulasi per temuan</h2>
              <p class="b2 muted m-0">Pilih temuan. Status dihitung hanya dari kaitan yang sudah Anda setujui. Temuan yang ditolak di Validasi temuan tidak ditriangulasi.</p>
            </div>
            <div class="b3 flex flex-wrap items-center gap-2">
              <span class="muted">Status:</span>
              <span class="pill pill-good"><i class="ri-checkbox-circle-line" aria-hidden="true"></i>Dikuatkan</span>
              <span class="pill pill-alert"><i class="ri-close-circle-line" aria-hidden="true"></i>Dibantah</span>
              <span class="pill pill-neutral"><i class="ri-subtract-line" aria-hidden="true"></i>Belum ada data</span>
            </div>
          </div>

          <p v-if="!temuan.length" class="section b2 m-0">
            Belum ada temuan dari data jaringan. Jalankan analisis di <RouterLink to="/analisis" class="link">Ruang analisis</RouterLink>, lalu kembali ke sini.
          </p>

          <template v-else>
            <ul class="tsel" aria-label="Pilih temuan">
              <li v-for="t in temuan" :key="t.id">
                <button
                  type="button"
                  :class="['fi', pilih === t.kode ? 'fi-on' : '']"
                  :aria-pressed="pilih === t.kode"
                  aria-controls="e13-detail"
                  @click="pilih = t.kode"
                >
                  <span class="flex flex-wrap items-center justify-between gap-2" style="width: 100%">
                    <span class="b3s muted">{{ t.kode }}</span>
                    <span :class="['pill', TS[t.triangulasi].pill]"><i :class="TS[t.triangulasi].ikon" aria-hidden="true"></i>{{ t.triangulasiLabel }}</span>
                  </span>
                  <span class="b2s">{{ t.judul }}</span>
                  <span class="b3 muted tnum" style="margin-top: auto">{{ hitung(t).teks }}</span>
                </button>
              </li>
            </ul>

            <article v-if="det" id="e13-detail" class="flex flex-col gap-4" style="padding-top: 16px; border-top: 1px solid var(--line-grey)" aria-labelledby="e13-d-title" tabindex="-1">
              <div class="flex flex-col gap-2">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="b2s muted">{{ det.kode }}</span>
                  <span :class="['pill', TS[det.triangulasi].pill]"><i :class="TS[det.triangulasi].ikon" aria-hidden="true"></i>Triangulasi: {{ det.triangulasiLabel }}</span>
                  <span class="b3 muted">{{ det.area }}</span>
                </div>
                <h3 id="e13-d-title" class="h2">{{ det.judul }}</h3>
              </div>

              <div v-if="det.triangulasi === 'dibantah'" role="status" class="section flex flex-wrap items-center justify-between gap-2" style="background: var(--status-alert-bg); border-color: var(--status-alert-line)">
                <span class="b2 flex items-start gap-2" style="flex: 1 1 420px">
                  <i class="ri-error-warning-line" aria-hidden="true" style="font-size: 20px; color: var(--status-alert-text)"></i>
                  <span
                    ><span class="b2s">Data tambahan membantah temuan ini.</span> Lapis jaringan tidak berubah: angka dan kalimat temuan tetap seperti di Validasi temuan. Pertimbangkan membuka lagi {{ det.kode }} untuk ditinjau. Bila tetap
                    terbit, laporan menampilkan keduanya berdampingan.</span
                  >
                </span>
                <RouterLink :to="`/analisis/temuan/${det.kode}`" class="btn btn-secondary btn-sm" style="min-height: 44px"><i class="ri-arrow-go-back-line" aria-hidden="true"></i>Buka {{ det.kode }} di Validasi temuan</RouterLink>
              </div>

              <div class="layers">
                <!-- Lapis 1 -->
                <section class="section flex flex-col gap-3" aria-labelledby="e13-l1">
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="lyr lyr-1"><i class="ri-share-circle-line" aria-hidden="true"></i>Lapis 1</span>
                    <h4 id="e13-l1" class="h3">Data jaringan</h4>
                  </div>
                  <p class="b3 muted m-0">Dari jawaban survei. Tidak berubah oleh data tambahan.</p>
                  <p class="b2 m-0">{{ det.apa }}</p>
                  <div class="b3 flex flex-wrap items-center gap-3">
                    <span v-if="det.keyakinan">Keyakinan: <span class="b3s">{{ det.keyakinan }}</span></span>
                    <span v-if="det.dugaan" class="dg"><i class="ri-question-line" aria-hidden="true"></i>dugaan</span>
                  </div>
                  <span class="b3 flex items-center gap-1"><i class="ri-checkbox-circle-line" aria-hidden="true" style="font-size: 16px"></i>{{ teksValidasi(det) }}</span>
                  <RouterLink :to="`/analisis/temuan/${det.kode}`" class="link b3s flex items-center gap-1" style="min-height: 44px">Lihat di Validasi temuan<i class="ri-arrow-right-line" aria-hidden="true"></i></RouterLink>
                </section>

                <!-- Lapis 2 -->
                <section class="lapis-2 flex flex-col gap-3" aria-labelledby="e13-l2">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <span class="flex flex-wrap items-center gap-2"><span class="lyr lyr-2"><i class="ri-stack-line" aria-hidden="true"></i>Lapis 2</span><h4 id="e13-l2" class="h3">Data tambahan</h4></span>
                    <span class="b3 muted tnum">{{ det.kaitan.length }} usulan · {{ hitung(det).ok }} disetujui · {{ hitung(det).p }} menunggu</span>
                  </div>
                  <p class="b3 muted m-0">Ringkasan ditulis ulang oleh sistem dari isi berkas, tanpa nama dan tanpa kutipan langsung. Anda menyetujui setiap usulan sebelum dipakai.</p>
                  <ul v-if="det.kaitan.length" class="flex flex-col gap-3 m-0 p-0" style="list-style: none" aria-label="Kaitan data tambahan untuk temuan ini">
                    <li v-for="x in det.kaitan" :key="x.id" :class="['kt', x.status === 'menunggu' ? 'kt-pend' : x.status === 'ditolak' ? 'kt-rej' : '']">
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <span class="b3s flex items-center gap-1"><i :class="x.identitas ? 'ri-lock-line' : IKON_JENIS[x.jenis]" aria-hidden="true" style="font-size: 16px"></i>{{ x.jenisLabel }} · {{ x.berkasNama }}</span>
                        <span class="dir"><i :class="ARAH[x.arah].ikon" aria-hidden="true"></i>{{ ARAH[x.arah].label }}</span>
                      </div>
                      <p class="b2 m-0">{{ x.ringkasan }}</p>
                      <span class="b3 muted">Ringkasan diparafrase · {{ x.lokasi }}</span>
                      <details v-if="x.kutipan" class="b3">
                        <summary style="cursor: pointer; min-height: 44px; display: flex; align-items: center">Lihat bukti dari berkas (hanya tim analis, tidak masuk laporan)</summary>
                        <blockquote class="section b3 m-0" style="background: var(--bg-light)">"{{ x.kutipan }}"</blockquote>
                      </details>
                      <span v-else-if="x.identitas" class="b3 muted flex items-center gap-1"><i class="ri-lock-line" aria-hidden="true" style="font-size: 16px"></i>Berkas berisi identitas: tanpa kutipan. Buka berkas dengan kode email bila perlu memeriksa.</span>

                      <div v-if="x.status === 'menunggu'" class="flex flex-wrap items-center gap-2" style="padding-top: 8px; border-top: 1px solid var(--line-grey)">
                        <span class="b3s flex items-center gap-1" style="flex: 1 1 160px"><i class="ri-time-line" aria-hidden="true" style="font-size: 16px"></i>Usulan sistem · menunggu keputusan Anda</span>
                        <button type="button" class="btn btn-secondary btn-sm" style="min-height: 44px" data-usulan-menunggu :disabled="sibuk === x.id" @click="setujui(x)">
                          <i class="ri-check-line" aria-hidden="true"></i>{{ sibuk === x.id ? 'Menyimpan…' : 'Setujui' }}<span class="sr-only"> usulan {{ x.jenisLabel }} untuk {{ det.kode }}</span>
                        </button>
                        <button type="button" class="btn btn-ghost btn-sm" style="min-height: 44px; color: var(--status-alert-text)" aria-haspopup="dialog" @click="bukaTolak(x, det.kode)">
                          <i class="ri-close-line" aria-hidden="true"></i>Tolak<span class="sr-only"> usulan {{ x.jenisLabel }} untuk {{ det.kode }}</span>
                        </button>
                      </div>
                      <div v-else class="flex flex-wrap items-center gap-2" style="padding-top: 8px; border-top: 1px solid var(--line-grey)">
                        <span class="b3 flex items-start gap-1" style="flex: 1 1 220px">
                          <i :class="x.status === 'disetujui' ? 'ri-checkbox-circle-line' : 'ri-close-circle-line'" aria-hidden="true" style="font-size: 16px"></i>
                          <span v-if="x.status === 'disetujui'"><span class="b3s">Disetujui {{ x.diputuskanOleh ?? 'tim analis' }} · {{ waktuPendek(x.diputuskanPada) }}</span></span>
                          <span v-else
                            ><span class="b3s">Ditolak {{ x.diputuskanOleh ?? 'tim analis' }} · {{ waktuPendek(x.diputuskanPada) }}.</span> Alasan:
                            {{ (x.alasanTolak?.kode === 'lainnya' ? x.alasanTolak?.catatan : x.alasanTolak?.label)?.toLowerCase() }}{{ x.alasanTolak?.kode !== 'lainnya' && x.alasanTolak?.catatan ? ` (${x.alasanTolak.catatan})` : '' }}.</span
                          >
                        </span>
                        <button type="button" class="btn btn-ghost btn-sm" style="min-height: 44px" :disabled="sibuk === x.id" @click="batalkan(x)">
                          <i class="ri-arrow-go-back-line" aria-hidden="true"></i>{{ sibuk === x.id ? 'Menyimpan…' : x.status === 'disetujui' ? 'Batalkan persetujuan' : 'Batalkan penolakan' }}
                        </button>
                      </div>
                    </li>
                  </ul>
                  <p v-else class="b2 section m-0" style="background: var(--bg-light)">Belum ada data tambahan yang berkaitan dengan temuan ini.</p>
                </section>
              </div>

              <div class="section flex flex-col gap-2" role="note" aria-labelledby="e13-rep-h" style="border-style: dashed">
                <span id="e13-rep-h" class="b2s flex items-center gap-2"><i class="ri-file-text-line" aria-hidden="true" style="font-size: 20px"></i>Pratinjau di laporan · setelah Terbitkan</span>
                <span class="b2">{{ det.laporan.kalimat }}</span>
                <ul v-if="det.laporan.butir.length" class="b2 m-0 flex flex-col gap-1" style="padding-left: 20px; list-style: disc">
                  <li v-for="(r, i) in det.laporan.butir" :key="i">{{ r.teks }}</li>
                </ul>
                <span class="b3 muted">Tampil terpisah dari angka jaringan, di bawah judul "Data tambahan". Tanpa nama, tanpa berkas, tanpa kutipan langsung.</span>
              </div>
            </article>
          </template>
        </section>

        <!-- Akses + samping -->
        <div class="flex flex-wrap items-start gap-6">
          <section class="card flex flex-col gap-4" style="flex: 3 1 560px; min-width: 0; padding: 24px" aria-labelledby="e13-akses">
            <div class="flex flex-col gap-1">
              <h2 id="e13-akses" class="h2">Siapa melihat apa</h2>
              <p class="b2 muted m-0">Berkas data tambahan tidak pernah dibagikan. Pembaca hasil hanya melihat status dan ringkasan yang diparafrase, setelah Terbitkan.</p>
            </div>
            <div class="table-scroll" style="position: relative">
              <table class="t" style="min-width: 600px">
                <thead>
                  <tr>
                    <th scope="col" style="width: 22%">Peran</th>
                    <th scope="col" style="width: 22%">Siapa</th>
                    <th scope="col" style="width: 20%">Berkas</th>
                    <th scope="col" style="width: 36%">Yang terlihat</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="a in d.siapa" :key="a.peran">
                    <td class="b2s" style="vertical-align: top">{{ a.peran }}</td>
                    <td style="vertical-align: top">
                      <div class="b2">{{ a.siapa }}</div>
                      <div class="b3 muted">{{ a.sub }}</div>
                    </td>
                    <td style="vertical-align: top">
                      <span :class="['pill', a.bisa ? 'pill-brand' : 'pill-neutral']"><i :class="a.bisa ? 'ri-eye-line' : 'ri-eye-off-line'" aria-hidden="true"></i>{{ a.berkas }}</span>
                    </td>
                    <td class="b2" style="vertical-align: top">{{ a.melihat }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <div class="flex flex-col gap-6" style="flex: 2 1 360px; min-width: 0">
            <section v-for="s in d.sifatKerja" :key="s.id" class="card flex flex-col gap-3" style="padding: 24px" :aria-labelledby="`e13-sk-${s.id}`">
              <div class="flex flex-col gap-1">
                <span class="b3s muted">Usulan sistem dari data tambahan</span>
                <h2 :id="`e13-sk-${s.id}`" class="h3">Sifat kerja {{ s.divisi }}</h2>
              </div>
              <p class="b2 m-0">{{ s.ringkasan }}</p>
              <p class="b2 m-0">Usulan: <span class="b2s">{{ L(s.nilai).toLowerCase() }}</span>.</p>
              <p v-if="s.sesuai" class="b3 m-0 flex items-center gap-1"><i class="ri-checkbox-circle-line" aria-hidden="true" style="font-size: 16px"></i>Sudah sama dengan sifat kerja yang dipakai sekarang.</p>
              <p class="b3 muted m-0">Dari {{ s.berkasNama }}{{ s.lokasi ? ` · ${s.lokasi}` : '' }}. Keputusan tetap di tangan Anda, di langkah Sifat kerja tim, dan label diberi tanda "sifat kerja diisi analis".</p>
              <RouterLink to="/analisis/sifat-kerja" class="btn btn-secondary btn-sm" style="align-self: flex-start; min-height: 44px"><i class="ri-team-line" aria-hidden="true"></i>Buka Sifat kerja tim</RouterLink>
            </section>

            <section class="card flex flex-col gap-4" style="padding: 24px" aria-labelledby="e13-log">
              <div class="flex flex-col gap-1">
                <h2 id="e13-log" class="h3">Riwayat triangulasi</h2>
                <p class="b2 muted m-0">Unggahan, usulan sistem, dan keputusan Anda. Terbaru di atas.</p>
              </div>
              <p v-if="!d.riwayat?.length" class="b2 muted m-0">Belum ada kegiatan.</p>
              <ol v-else id="e13-logl" class="flex flex-col gap-4 m-0 p-0" style="list-style: none">
                <li v-for="ev in riwayat" :key="ev.id" class="tl">
                  <span class="b3 muted tnum">{{ waktuPendek(ev.pada) }}</span>
                  <i :class="ev.ikon" aria-hidden="true" style="font-size: 20px; color: var(--action)"></i>
                  <span class="flex flex-col gap-1"><span class="b2">{{ ev.teks }}</span><span class="b3 muted">{{ ev.sub }}</span></span>
                </li>
              </ol>
              <button v-if="(d.riwayat?.length ?? 0) > 5" type="button" class="btn btn-ghost btn-sm" style="align-self: flex-start; padding-left: 0; min-height: 44px" :aria-expanded="semuaRiwayat" aria-controls="e13-logl" @click="semuaRiwayat = !semuaRiwayat">
                <i :class="semuaRiwayat ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'" aria-hidden="true"></i>{{ semuaRiwayat ? 'Tampilkan lebih sedikit' : `Tampilkan semua (${d.riwayat?.length})` }}
              </button>
            </section>
          </div>
        </div>

        <p class="info flex items-start gap-2 m-0" role="note">
          <i class="ri-shield-check-line" aria-hidden="true" style="font-size: 20px"></i>
          Berkas data tambahan hanya terbuka untuk tim analis. Penilaian kinerja berisi identitas pegawai, jadi hanya tim analis yang membukanya, dengan kode email dan tercatat. Laporan hanya memuat status triangulasi, angka per divisi, dan
          ringkasan yang diparafrase. Usulan sistem tidak pernah memakai nilai kinerja untuk menilai orang tertentu.
        </p>
      </template>
    </div>

    <!-- Modal unggah -->
    <ModalDialog ref="unggahDlg" :open="unggahBuka" title="Unggah data tambahan" :width="640" :dirty="unggahKotor && !uProses" :persistent="!!uProses" @close="unggahBuka = false">
      <span class="b3 muted">Pilih jenis data dulu, lalu berkasnya.</span>
      <ErrorSummary
        v-if="nErrUnggah || uErr.message"
        :message="uErr.message ?? `${nErrUnggah} isian perlu dilengkapi sebelum mengunggah.`"
        :fields="uErr.message ? petaGalat(uErr.fields) : { ...(errJenis ? { 'jenis-err': errJenis } : {}), ...(errFile ? { berkas: errFile } : {}) }"
        :labels="{ 'jenis-err': 'Jenis data', berkas: 'Berkas', asal: 'Asal data' }"
      />
      <fieldset class="flex flex-col gap-2 m-0 p-0" style="border: 0; min-width: 0" :aria-describedby="uCoba && errJenis ? 'f-jenis-err' : undefined">
        <legend class="label" style="padding: 0">Jenis data</legend>
        <label v-for="j in JENIS" :key="j.k" :class="['opt', uJenis === j.k ? 'opt-on' : '']">
          <input class="check" type="radio" name="e13-jenis" :value="j.k" :checked="uJenis === j.k" :disabled="!!uProses" @change="pilihJenis(j.k)" />
          <span class="flex flex-col gap-1"><span class="b2s">{{ j.label }}</span><span class="b3 muted">{{ j.desc }}</span></span>
        </label>
        <p v-if="uCoba && errJenis" id="f-jenis-err" class="error-text m-0" tabindex="-1">Pilih jenis data.</p>
      </fieldset>
      <div class="flex flex-col gap-2">
        <span id="f-berkas-l" class="label">Berkas</span>
        <input ref="inputFile" type="file" class="sr-only" tabindex="-1" aria-hidden="true" accept=".docx,.pdf,.txt,.xlsx,.csv" @change="onFile" />
        <button
          id="f-berkas"
          type="button"
          class="dz"
          :class="{ 'dz-err': uCoba && errFile, 'dz-on': !!uFile && !errFile }"
          aria-labelledby="f-berkas-l f-berkas-v"
          aria-describedby="f-berkas-h"
          :disabled="!!uProses"
          @click="inputFile?.click()"
          @dragover.prevent
          @drop.prevent="onDrop"
        >
          <i :class="uFile ? 'ri-file-check-line' : 'ri-upload-cloud-2-line'" aria-hidden="true" style="font-size: 24px; color: var(--action)"></i>
          <span id="f-berkas-v" class="b2s">{{ uFile ? uFile.name : 'Pilih berkas atau tarik ke sini' }}</span>
          <span class="b3 muted">{{ uFile ? `${ukuranLabel(uFile.size)} · klik untuk mengganti` : uJenis ? 'Satu berkas per unggahan' : 'Pilih jenis data dulu agar sistem tahu cara membacanya' }}</span>
        </button>
        <p v-if="(uCoba && errFile) || uErr.fields.file" class="error-text m-0">{{ uErr.fields.file ?? errFile }}</p>
        <div id="f-berkas-h" class="help">Dokumen (.docx, .pdf), teks (.txt), atau spreadsheet (.xlsx, .csv). Maksimal {{ batasLabel }} per berkas.</div>
      </div>
      <div>
        <label class="label" for="f-asal">Asal data (opsional)</label>
        <input id="f-asal" v-model="uAsal" class="field" type="text" maxlength="160" aria-describedby="f-asal-h" placeholder="Contoh: FGD 8 pegawai Produksi, Senin 18 Jan 2027" :disabled="!!uProses" />
        <div id="f-asal-h" class="help">Siapa yang terlibat dan kapan. Jangan tulis nama narasumber.</div>
      </div>
      <div v-if="uIsPk" class="section flex items-start gap-2" role="note">
        <i class="ri-lock-line" aria-hidden="true" style="font-size: 20px"></i>
        <span class="b2">Penilaian kinerja berisi identitas pegawai. Hanya tim analis yang bisa membukanya, dengan kode email, dan setiap pembukaan tercatat. Laporan hanya memuat ringkasan per divisi.</span>
      </div>
      <label class="b2 flex items-start gap-2" style="min-height: 44px">
        <input v-model="uIdn" class="check" type="checkbox" :disabled="uIsPk || !!uProses" style="margin-top: 2px; flex: none" />
        <span
          >Berkas berisi nama atau identitas pegawai<br /><span class="b3 muted">{{
            uIsPk ? 'Selalu aktif untuk penilaian kinerja.' : 'Bila dicentang, berkas hanya dibuka dengan kode email dan laporan memakai ringkasan per divisi.'
          }}</span></span
        >
      </label>
      <div v-if="uProses" class="flex flex-col gap-2" aria-live="polite">
        <span class="b2s flex items-center gap-2"><i class="ri-upload-cloud-2-line" aria-hidden="true" style="font-size: 20px"></i>Mengunggah {{ uFile?.name }}</span>
        <div class="bar" role="progressbar" aria-label="Kemajuan unggah" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="Math.round((uProses.dikirim / Math.max(1, uProses.total)) * 100)">
          <span :style="{ width: `${Math.round((uProses.dikirim / Math.max(1, uProses.total)) * 100)}%` }"></span>
        </div>
        <span class="b3 muted tnum">{{ ukuranLabel(uProses.dikirim) }} dari {{ ukuranLabel(uProses.total) }} · {{ Math.round((uProses.dikirim / Math.max(1, uProses.total)) * 100) }}%</span>
        <span v-if="uProses.tahap === 'baca'" class="b2 flex items-start gap-2"><i class="ri-loader-4-line" aria-hidden="true" style="font-size: 20px"></i>Sistem sedang membaca isi berkas dan menyusun usulan kaitan.</span>
      </div>
      <template #actions>
        <button type="button" class="btn btn-secondary" style="min-height: 44px" :disabled="!!uProses" @click="unggahDlg?.requestClose()">Batal</button>
        <button type="button" class="btn btn-primary" style="min-height: 44px" @click="kirimUnggah"><i class="ri-upload-2-line" aria-hidden="true"></i>{{ uProses ? 'Mengunggah…' : 'Unggah' }}</button>
      </template>
    </ModalDialog>

    <!-- Modal tolak usulan -->
    <ModalDialog ref="tolakDlg" :open="!!tolakX" :title="tolakX ? `Tolak usulan kaitan untuk ${tolakX.kode}?` : ''" :dirty="!!alasan || !!catatan" @close="tolakX = null">
      <template v-if="tolakX">
        <ErrorSummary v-if="tolakErr.message" :message="tolakErr.message" :fields="tolakErr.fields" :labels="{ alasan: 'Alasan', catatan: 'Alasan' }" />
        <div class="section flex flex-col gap-1">
          <span class="b3s muted">{{ tolakX.x.jenisLabel }} · {{ ARAH[tolakX.x.arah].label }}</span>
          <span class="b2">{{ tolakX.x.ringkasan }}</span>
        </div>
        <p class="b2 m-0">Usulan yang ditolak tidak dipakai untuk status dan tidak masuk laporan. Anda masih bisa membatalkannya sebelum Terbitkan.</p>
        <fieldset class="flex flex-col gap-1 m-0 p-0" style="border: 0; min-width: 0">
          <legend class="label" style="padding: 0">Alasan</legend>
          <label v-for="o in REJ" :key="o.k" class="b2 flex items-center gap-2" style="min-height: 44px">
            <input v-model="alasan" class="check" type="radio" name="e13-rej" :value="o.k" />{{ o.label }}
          </label>
          <p v-if="tolakCoba && errAlasan" id="f-alasan-err" class="error-text m-0" role="alert" tabindex="-1">Pilih alasan penolakan.</p>
        </fieldset>
        <div v-if="alasan === 'lainnya'">
          <label class="label" for="f-catatan">Tulis alasannya</label>
          <textarea
            id="f-catatan"
            v-model="catatan"
            :class="['field', tolakCoba && errCatatan ? 'field-error' : '']"
            rows="2"
            maxlength="200"
            :aria-invalid="tolakCoba && !!errCatatan"
            aria-describedby="f-catatan-h"
          ></textarea>
          <p v-if="tolakCoba && errCatatan" class="error-text m-0" role="alert">Tulis alasan minimal 10 karakter.</p>
          <div id="f-catatan-h" class="help tnum">Minimal 10 karakter. {{ catatan.length }} dari 200 karakter.</div>
        </div>
      </template>
      <template #actions>
        <button type="button" class="btn btn-secondary" style="min-height: 44px" :disabled="tolakBusy" @click="tolakDlg?.requestClose()">Batal</button>
        <button type="button" class="btn btn-danger" style="min-height: 44px" :disabled="tolakBusy" @click="kirimTolak"><i class="ri-close-circle-line" aria-hidden="true"></i>{{ tolakBusy ? 'Menyimpan…' : 'Tolak usulan' }}</button>
      </template>
    </ModalDialog>

    <!-- Modal ringkasan tim analis -->
    <ModalDialog ref="ringDlg" :open="!!ringX" :title="ringX ? `Tulis ringkasan ${ringX.nama}` : ''" :width="640" :dirty="ringTeks !== (ringX?.ringkasanAnalis ?? '')" @close="ringX = null">
      <template v-if="ringX">
        <ErrorSummary v-if="ringErr.message" :message="ringErr.message" :fields="ringErr.fields" :labels="{ ringkasan: 'Ringkasan' }" />
        <p class="b2 m-0">{{ ringX.catatanBaca }}</p>
        <div>
          <label class="label" for="f-ringkasan">Ringkasan isi berkas</label>
          <textarea
            id="f-ringkasan"
            v-model="ringTeks"
            :class="['field', ringCoba && errRing ? 'field-error' : '']"
            rows="8"
            maxlength="3000"
            :aria-invalid="ringCoba && !!errRing"
            aria-describedby="f-ringkasan-h"
          ></textarea>
          <p v-if="ringCoba && errRing" class="error-text m-0">{{ errRing }}</p>
          <div id="f-ringkasan-h" class="help flex justify-between gap-3">
            <span>Tulis pokok isinya per paragraf: divisi atau cabang yang dibahas dan apa yang disampaikan. Jangan tulis nama narasumber.</span>
            <span class="tnum">{{ ringTeks.length }}/3000</span>
          </div>
        </div>
      </template>
      <template #actions>
        <button type="button" class="btn btn-secondary" style="min-height: 44px" :disabled="ringBusy" @click="ringDlg?.requestClose()">Batal</button>
        <button type="button" class="btn btn-primary" style="min-height: 44px" :disabled="ringBusy" @click="kirimRingkasan"><i class="ri-save-line" aria-hidden="true"></i>{{ ringBusy ? 'Menyimpan…' : 'Simpan ringkasan' }}</button>
      </template>
    </ModalDialog>

    <!-- Modal hapus berkas -->
    <ModalDialog :open="!!hapusX" :title="hapusX ? `Hapus ${hapusX.nama}?` : ''" alert describedby="hapus-isi" initial-focus="[data-batal]" @close="hapusX = null">
      <template v-if="hapusX">
        <p id="hapus-isi" class="b2 m-0">
          Berkas dan {{ hapusX.usulan.total + hapusX.usulan.sifatKerja }} usulan kaitannya dihapus, termasuk yang sudah disetujui, sehingga status temuan dihitung ulang. Tindakan ini tidak bisa dibatalkan dan tercatat di riwayat
          perubahan. Berkas hanya bisa dihapus sebelum Terbitkan.
        </p>
        <p v-if="hapusErr" class="error-text m-0" role="alert">{{ hapusErr }}</p>
      </template>
      <template #actions>
        <button type="button" class="btn btn-secondary" style="min-height: 44px" data-batal :disabled="hapusBusy" @click="hapusX = null">Batal</button>
        <button type="button" class="btn btn-danger" style="min-height: 44px" :disabled="hapusBusy" @click="kirimHapus"><i class="ri-delete-bin-line" aria-hidden="true"></i>{{ hapusBusy ? 'Menghapus…' : 'Hapus berkas' }}</button>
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
.tsel {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(220px, 100%), 1fr));
  gap: 12px;
}
.fi {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  height: 100%;
  padding: 12px 14px;
  border: 1px solid var(--line-grey);
  border-radius: 12px;
  background: var(--bg-light);
  color: var(--text-black);
  text-align: left;
  cursor: pointer;
  font: inherit;
  min-height: 44px;
}
.fi:hover {
  border-color: var(--action-soft-line);
}
.fi-on {
  border-color: var(--action);
  background: var(--action-soft);
  box-shadow: inset 3px 0 0 var(--action);
}
.fi:focus-visible,
.dz:focus-visible {
  outline: 2px solid var(--action);
  outline-offset: 2px;
}
.layers {
  display: grid;
  grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);
  gap: 16px;
  align-items: start;
}
.lapis-2 {
  padding: 16px;
  border: 1px solid var(--line-grey);
  border-radius: 12px;
  background: var(--bg-light-secondary);
}
.lyr {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  border-radius: 6px;
  font-size: 12px;
  line-height: 16px;
  font-weight: 600;
  white-space: nowrap;
}
.lyr-1 {
  background: var(--action-soft);
  color: var(--action);
}
.lyr-2 {
  background: var(--status-info-bg);
  color: var(--status-info-text);
}
.dir {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 10px;
  border-radius: 999px;
  border: 1px solid var(--field-stroke);
  background: var(--bg-light);
  color: var(--text-black);
  font-size: 12px;
  line-height: 16px;
  font-weight: 600;
  white-space: nowrap;
}
.dir i {
  font-size: 16px;
}
.dg {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 10px;
  border-radius: 999px;
  border: 1px dashed var(--status-warn-text);
  color: var(--status-warn-text);
  background: var(--bg-light);
  font-size: 12px;
  line-height: 16px;
  font-weight: 600;
  white-space: nowrap;
}
.kt {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border: 1px solid var(--line-grey);
  border-radius: 12px;
  background: var(--bg-light);
}
.kt-pend {
  border-color: var(--action-soft-line);
  box-shadow: inset 3px 0 0 var(--action);
}
.kt-rej {
  background: var(--bg-light-secondary);
  border-style: dashed;
}
.opt {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px;
  border: 1px solid var(--line-grey);
  border-radius: 8px;
  cursor: pointer;
  min-height: 44px;
}
.opt input {
  margin-top: 2px;
  flex: none;
}
.opt-on {
  border-color: var(--action);
  background: var(--action-soft);
}
.dz {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: 100%;
  min-height: 112px;
  padding: 16px;
  border: 1px dashed var(--field-stroke);
  border-radius: 12px;
  background: var(--bg-light-secondary);
  color: var(--text-black);
  cursor: pointer;
  font: inherit;
  text-align: center;
}
.dz:hover,
.dz-on {
  border-color: var(--action);
}
.dz-err {
  border-color: var(--status-alert-text);
}
.tl {
  display: grid;
  grid-template-columns: 104px 20px minmax(0, 1fr);
  gap: 12px;
  align-items: start;
}
@media (max-width: 900px) {
  .kartu-3,
  .layers {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
