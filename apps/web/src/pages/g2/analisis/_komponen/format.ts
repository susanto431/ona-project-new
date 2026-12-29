/** Format tampilan layar analisis (WIB). Kode warna datang dari API (warna.ts mesin); di sini hanya pemetaan ke kelas HCC. */
const TZ = 'Asia/Jakarta';
type D = string | Date | null | undefined;

/** "Selasa, 19 Jan 2027" */
export const tglLengkap = (d: D) =>
  d ? new Intl.DateTimeFormat('id-ID', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(d)) : '—';
/** "19 Jan" */
export const tglPendek = (d: D) => (d ? new Intl.DateTimeFormat('id-ID', { timeZone: TZ, day: 'numeric', month: 'short' }).format(new Date(d)) : '—');
/** "31 Mar 2027" */
export const tglTahun = (d: D) => (d ? new Intl.DateTimeFormat('id-ID', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(d)) : '—');
/** "17.00" */
export const jam = (d: D) =>
  d ? new Intl.DateTimeFormat('id-ID', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(d)).replace(':', '.') : '—';
/** "Selasa, 19 Jan 2027 pukul 17.00 WIB" */
export const waktuLengkap = (d: D) => (d ? `${tglLengkap(d)} pukul ${jam(d)} WIB` : '—');
/** "Kam 21 Jan · 09.45" */
export const waktuPendek = (d: D) =>
  d ? `${new Intl.DateTimeFormat('id-ID', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(d))} · ${jam(d)}` : '—';
/** "19 Jan 17.20" */
export const tglJam = (d: D) => (d ? `${tglPendek(d)} ${jam(d)}` : '—');
/** 83,6 */
export const angka1 = (n: number | null | undefined) => (n === null || n === undefined ? '–' : new Intl.NumberFormat('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(n));
export const angka = (n: number | null | undefined, d = 2) => (n === null || n === undefined ? '–' : new Intl.NumberFormat('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d }).format(n));
export const persen = (x: number | null | undefined) => (x === null || x === undefined ? '–' : `${Math.round(x * 100)}%`);
/** "A, B dan C" */
/** Daftar ala papan: "A dan B", "A, B, dan C" (koma sebelum "dan" untuk tiga atau lebih). */
export const gabung = (xs: string[]) =>
  xs.length <= 1 ? xs.join('') : xs.length === 2 ? `${xs[0]} dan ${xs[1]}` : `${xs.slice(0, -1).join(', ')}, dan ${xs[xs.length - 1]}`;

export type Kategori = 'baik' | 'perlu_perhatian' | 'alert' | null;
export const PILL_KATEGORI: Record<string, string> = { baik: 'pill-good', perlu_perhatian: 'pill-warn', alert: 'pill-alert' };
export const KPI_KATEGORI: Record<string, string> = { baik: 'kpi-good', perlu_perhatian: 'kpi-warn', alert: 'kpi-alert' };
export const IKON_KATEGORI: Record<string, string> = { baik: 'ri-checkbox-circle-line', perlu_perhatian: 'ri-error-warning-line', alert: 'ri-alert-line' };

/** Status uji (E2): ikon + kelas pill. Warna hanya untuk uji yang punya batas. */
export const STATUS_UJI: Record<string, { pill: string; ikon: string }> = {
  lolos: { pill: 'pill-good', ikon: 'ri-checkbox-circle-line' },
  warn: { pill: 'pill-warn', ikon: 'ri-error-warning-line' },
  gagal: { pill: 'pill-alert', ikon: 'ri-close-circle-line' },
  info: { pill: 'pill-neutral', ikon: 'ri-information-line' },
  belum: { pill: 'pill-neutral', ikon: 'ri-time-line' },
};

/** Arti pilihan sifat kerja (papan MVP-E3). */
export const SIFAT: Record<string, { label: string; desc: string; eff: string }> = {
  mandiri: {
    label: 'Sebagian besar kerja mandiri di dalam divisi',
    desc: 'Pekerjaan utama selesai di dalam divisi; hubungan ke divisi lain hanya sesekali.',
    eff: 'Label "berpotensi silo" tidak dipakai: hubungan rapat di dalam divisi dianggap wajar.',
  },
  saling: {
    label: 'Saling bergantung dengan divisi lain',
    desc: 'Divisi ini rutin membutuhkan hasil kerja divisi lain, atau hasil kerjanya rutin dibutuhkan divisi lain.',
    eff: 'Label "berpotensi silo" boleh dipakai bila pola memenuhi 3 dari 3 cara uji.',
  },
  melayani: {
    label: 'Melayani banyak divisi',
    desc: 'Divisi pendukung yang menerima permintaan dari banyak divisi, misalnya layanan teknologi atau SDM.',
    eff: 'Label "berpotensi silo" tidak dipakai: divisi dibaca sebagai pusat layanan.',
  },
  tidak_tahu: { label: 'Tidak tahu', desc: 'Pilih bila Anda tidak yakin. Kepala divisi yang mengisinya saat konfirmasi.', eff: 'Label menunggu jawaban kepala divisi.' },
};
