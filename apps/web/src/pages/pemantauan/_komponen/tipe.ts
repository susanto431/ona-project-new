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
  /** total = orang WhatsApp yang belum selesai; ditandai = di antaranya ditandai terkirim hari ini; belum = masih di antrean; belumAntre = sisanya. */
  antreanWa: {
    total: number;
    ditandai: number;
    belum: number;
    belumAntre: number;
    hariPengingat: boolean;
    akhirPekan: boolean;
    pengingatTerakhir: string | null;
  };
  emailTerakhir: { waktu: string; mode: 'auto' | 'manual' } | null;
  otomatis: { aktif: boolean; jam: string; hari: number[]; terakhir: { waktu: string; email: number } | null; berikutnya: string | null };
  perluDicek: { id: string; nama: string; kali: number; sejak: string | null }[];
  pesanUmum: string;
  analis: string[];
  /** Hanya untuk tim analis (US-62); admin menerima null. Tanpa nama dan tanpa urutan waktu. */
  alasanTidakIkut: {
    total: number;
    /** Rincian ditahan (perKategori null, isian kosong) bila kurang dari `minimal` orang ('jumlah') atau pengumpulan belum ditutup ('berjalan'). */
    ditahan: boolean;
    sebab: 'jumlah' | 'berjalan' | null;
    minimal: number;
    perKategori: { masa_kerja_singkat: number; cuti_panjang: number; lainnya: number } | null;
    isian: { kategori: 'masa_kerja_singkat' | 'lainnya'; isi: string }[];
  } | null;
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
  /** MVP-C6: waktu ditambahkan sebagai peserta susulan; null untuk peserta awal. */
  susulan: string | null;
};
export type DaftarOrang = { total: number; halaman: number; perHalaman: number; jumlahHalaman: number; langkahTotal: number; mulai: string | null; baris: BarisOrang[]; /** US-64: khusus HR manager. */ disembunyikan?: number };

export type HasilKirim = {
  jumlah: number;
  email: number;
  /** Email ditolak layanan pengiriman email (mis. kuota habis). */
  emailGagal: number;
  emailDilewati: number;
  emailBaruSaja: number;
  whatsapp: number;
  whatsappSudahHariIni: number;
  akun: { id: string; nama: string; username: string | null }[];
  pesanUmum: string;
};

export type BarisAntrean = {
  dispatchId: string;
  respondentId: string;
  nama: string;
  kode: string;
  divisiId: string | null;
  divisi: string;
  nomor: string | null;
  status: 'queued' | 'marked_sent';
  ditandaiPada: string | null;
  tautanDibuka: boolean;
  waUrl: string | null;
};
export type Antrean = { baris: BarisAntrean[]; orang: number; ditandai: number; belum: number; belumAntre: number };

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
export const LABEL_TINGKAT: Record<Tingkat, string> = { baik: 'Baik', perhatian: 'Perlu perhatian', alert: 'Perlu perhatian utama' };
/** US-61: Baik bila mencapai ambang, Perlu perhatian bila kurang hingga 10 poin, Alert bila lebih dari 10 poin di bawahnya. Sama dengan hitung.tingkat di API. */
export function tingkatDari(persen: number, ambang: number): Tingkat {
  if (persen >= ambang) return 'baik';
  if (persen >= ambang - 10) return 'perhatian';
  return 'alert';
}
export const CATATAN_RILIS = 'Analisis hasil baru akan dirilis setelah survei ditutup dan diperiksa tim analis.';
export const IKON_TINGKAT: Record<Tingkat, string> = { baik: 'ri-checkbox-circle-line', perhatian: 'ri-error-warning-line', alert: 'ri-alert-line' };

export function labelStatus(b: { status: StatusOrang; langkah: number; selesaiPada: string | null }, total = 6) {
  if (b.status === 'complete') return `Selesai · ${tglPendek(b.selesaiPada)}`;
  if (b.status === 'partial') return `Sebagian · ${b.langkah} dari ${total}`;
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

/**
 * Catatan admin tidak boleh berisi tautan (tautan pribadi ditambahkan otomatis).
 * Pola umum, bukan daftar TLD: skema, www., wa.me, alamat IPv4, dan bentuk kata.kata
 * dengan akhiran huruf 2–24. Akhiran diperiksa peka huruf (semua kecil atau semua besar)
 * agar salah ketik kalimat seperti "Terima kasih.Mohon" tetap lolos; angka seperti
 * "1.500", "09.00", "Rp10.000" dan singkatan "s.d." tidak tertangkap.
 */
const POLA_TAUTAN: RegExp[] = [
  // skema: http://, https://, ftp:// (juga "http:" tanpa garis miring)
  /(?<![\p{L}\p{N}])(?:https?|ftp)s?:/iu,
  /(?<![\p{L}\p{N}])www\d*\./iu,
  /(?<![\p{L}\p{N}])wa\.me(?![\p{L}\p{N}])/iu,
  // IPv4, opsional :port / path
  /(?<![\p{L}\p{N}.])(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?!\.?\d)/u,
  // kata.kata dengan akhiran huruf kecil 2–24: sinar-hr.ai, ona-survei.dev/masuk, s.id/x
  /(?<![\p{L}\p{N}_-])[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.[a-z]{2,24}(?![\p{L}\p{N}_-])/u,
  // KATA.KATA serba kapital: SINAR-HR.AI, WA.ME
  /(?<![\p{L}\p{N}_-])[\p{Lu}\p{N}-]+(?:\.[\p{Lu}\p{N}-]+)*\.[A-Z]{2,24}(?![\p{L}\p{N}_-])/u,
  // akhiran huruf apa pun bila diikuti path: Sinar-Hr.Ai/masuk
  /(?<![\p{L}\p{N}_-])[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,24}\/\S/u,
];

export function adaTautan(v: string): boolean {
  return POLA_TAUTAN.some((re) => re.test(v));
}

export const PESAN_TAUTAN =
  'Catatan tidak boleh berisi tautan. Tautan pribadi sudah ditambahkan otomatis. Bila bukan tautan, beri spasi setelah titik.';
