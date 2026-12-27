/** Tipe respons API pemantauan + format kecil khusus modul ini. */
export type Tingkat = 'baik' | 'perhatian' | 'alert';
export type Kanal = 'email' | 'whatsapp' | 'account';
export type StatusOrang = 'not_started' | 'partial' | 'complete';

export type Divisi = {
  id: string | null;
  nama: string;
  kepala: string | null;
  diundang: number;
  selesai: number;
  sebagian: number;
  belumMulai: number;
  belumSelesai: number;
  persen: number;
  persenTepat: number;
  tercapai: boolean;
  perlu: number;
  tingkat: Tingkat;
  digabung: boolean;
  kanalBelumSelesai: { email: number; whatsapp: number; akun: number };
};

export type Ringkasan = {
  gelombang: {
    id: string;
    nama: string;
    status: 'draft' | 'scheduled' | 'running' | 'closed' | 'cancelled';
    mulai: string | null;
    tutup: string | null;
    ditutupPada: string | null;
    catatanTutup: string | null;
    hariKe: number | null;
    totalHari: number | null;
    sisaHari: number;
    dataPer: string;
  };
  perusahaan: string;
  bisaKirim: boolean;
  angka: { pegawai: number; dikeluarkan: number; tidakIkut: number; diundang: number; selesai: number; sebagian: number; belumMulai: number; belumSelesai: number; persen: number };
  ambang: { total: number; unit: number; targetTotal: number; perlu: number; tingkat: Tingkat; divisiDiBawah: string[] };
  kesiapan: string;
  perDivisi: Divisi[];
  harian: { hari: string; persen: number; selesai: number; diundang: number; akhirPekan: boolean; hariIni: boolean }[];
  kanalBelumSelesai: { email: number; whatsapp: number; akun: number };
  antreanWa: { total: number; ditandai: number; belum: number };
  otomatis: { aktif: boolean; jam: string; hari: number[]; terakhir: { waktu: string; email: number } | null; berikutnya: string | null };
  perluDicek: { id: string; nama: string; kali: number; sejak: string | null }[];
  pesanUmum: string;
  analis: string[];
};

export type BarisOrang = {
  id: string;
  status: StatusOrang;
  langkah: number;
  kanal: Kanal;
  dibukaTerakhir: string | null;
  selesaiPada: string | null;
  nama: string;
  kode: string;
  posisi: string;
  cabang: string | null;
  divisiId: string | null;
  divisi: string;
  departemen: string | null;
  pengingatTerakhir: { jenis: string; kanal: Kanal; status: 'queued' | 'sent' | 'marked_sent' | 'email_failed'; waktu: string } | null;
  kaliTerkirim: number;
  perluDicek: boolean;
};
export type DaftarOrang = { total: number; halaman: number; perHalaman: number; jumlahHalaman: number; mulai: string | null; baris: BarisOrang[] };

export type HasilKirim = {
  jumlah: number;
  email: number;
  emailDilewati: number;
  whatsapp: number;
  akun: { id: string; nama: string; username: string | null }[];
  pesanUmum: string;
};

export type BarisAntrean = {
  dispatchId: string;
  respondentId: string;
  nama: string;
  kode: string;
  divisi: string;
  nomor: string | null;
  status: 'queued' | 'marked_sent';
  ditandaiPada: string | null;
  tautanDibuka: boolean;
  waUrl: string | null;
};
export type Antrean = { baris: BarisAntrean[]; ditandai: number; belum: number };

const TZ = 'Asia/Jakarta';
const dayKey = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

/** "Selasa, 19 Jan 2027" */
export const tglPanjang = (d: string | Date | null | undefined) =>
  d ? new Intl.DateTimeFormat('id-ID', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(d)) : '—';
/** "17.00" */
export const jam = (d: string | Date | null | undefined) =>
  d ? new Intl.DateTimeFormat('id-ID', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(d)).replace(':', '.') : '—';
/** "12 Jan" */
export const tglPendek = (d: string | Date | null | undefined) =>
  d ? new Intl.DateTimeFormat('id-ID', { timeZone: TZ, day: 'numeric', month: 'short' }).format(new Date(d)) : '—';
/** "hari ini 09.10" atau "5 Jan" */
export function kapan(d: string | Date | null | undefined, denganJam = true) {
  if (!d) return '—';
  const x = new Date(d);
  if (dayKey(x) === dayKey(new Date())) return denganJam ? `hari ini ${jam(x)}` : 'hari ini';
  return denganJam ? `${tglPendek(x)} ${jam(x)}` : tglPendek(x);
}
/** Label hari dari "YYYY-MM-DD": "Sel 5" */
export function labelHari(day: string) {
  const d = new Date(`${day}T00:00:00Z`);
  const H = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
  return `${H[d.getUTCDay()]} ${d.getUTCDate()}`;
}
/** "Rab, 13 Jan" */
export const hariTglPendek = (d: string | Date | null | undefined) =>
  d ? new Intl.DateTimeFormat('id-ID', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(d)) : '—';
/** Tanggal "YYYY-MM-DD" (WIB) untuk input date. */
export const isoHari = (d: string | Date) => dayKey(new Date(d));

/** 69,3 */
export const angka1 = (n: number) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 }).format(n);

export const KANAL: Record<Kanal, { ikon: string; label: string }> = {
  email: { ikon: 'ri-mail-line', label: 'Email' },
  whatsapp: { ikon: 'ri-whatsapp-line', label: 'WhatsApp' },
  account: { ikon: 'ri-key-2-line', label: 'Akun' },
};

export const PILL_TINGKAT: Record<Tingkat, string> = { baik: 'pill-good', perhatian: 'pill-warn', alert: 'pill-alert' };
export const KPI_TINGKAT: Record<Tingkat, string> = { baik: 'kpi-good', perhatian: 'kpi-warn', alert: 'kpi-alert' };
export const LABEL_TINGKAT: Record<Tingkat, string> = { baik: 'Baik', perhatian: 'Perlu perhatian', alert: 'Alert' };
export const IKON_TINGKAT: Record<Tingkat, string> = { baik: 'ri-checkbox-circle-line', perhatian: 'ri-error-warning-line', alert: 'ri-alert-line' };

export function labelStatus(b: { status: StatusOrang; langkah: number; selesaiPada: string | null }) {
  if (b.status === 'complete') return `Selesai · ${tglPendek(b.selesaiPada)}`;
  if (b.status === 'partial') return `Sebagian · ${b.langkah} dari 6`;
  return 'Belum mulai';
}
export const pillStatus = (s: StatusOrang) => (s === 'complete' ? 'pill-good' : s === 'partial' ? 'pill-info' : 'pill-neutral');

/** Gabungkan nama: "A", "A dan B", "A, B, dan C" */
export function gabungNama(xs: string[]) {
  if (xs.length <= 1) return xs.join('');
  if (xs.length === 2) return `${xs[0]} dan ${xs[1]}`;
  return `${xs.slice(0, -1).join(', ')}, dan ${xs[xs.length - 1]}`;
}

/** Salin ke papan klip (dengan cadangan untuk konteks tidak aman). */
export async function salin(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

export const LINK_RE = /(https?:|www\.|\b[a-z0-9-]+\.(com|id|co|net|org|io|me|info|biz|xyz|ly|link|app|site)\b)/i;
