/** Bentuk data pembaca hasil (GET /hasil, /unit/hasil, /hasil/laporan). Sumber: apps/api/src/modules/hasil/hasil.service.ts. */
import type { Kategori } from '@/pages/g2/analisis/_komponen/format';

export type Peran = 'penghubung_sentral' | 'penjembatan_batas' | 'perantara_informasi' | 'pinggiran';
/** Istilah awam untuk pembaca (dokumen SPO, keputusan PO 1 Jan 2027). Kunci peran tidak berubah. */
export const LABEL_PERAN: Record<Peran, string> = {
  penghubung_sentral: 'Paling sering dipilih rekan',
  penjembatan_batas: 'Jembatan antarkelompok',
  perantara_informasi: 'Penyambung jalur informasi',
  pinggiran: 'Sedikit terhubung',
};
/** Label kategori warna untuk pembaca: Baik / Perlu perhatian / Perlu perhatian utama. */
export const LABEL_KATEGORI: Record<'baik' | 'perlu_perhatian' | 'alert', string> = { baik: 'Baik', perlu_perhatian: 'Perlu perhatian', alert: 'Perlu perhatian utama' };
/** Label kecenderungan ke dalam yang memenuhi aturan label (dulu "berpotensi silo"). */
export const LABEL_TERTUTUP = 'cenderung tertutup ke luar kelompoknya';
export const URUT_PERAN: Peran[] = ['penghubung_sentral', 'penjembatan_batas', 'perantara_informasi', 'pinggiran'];

export type Versi = { versi: string; terbitPada: string | null; catatan: string | null };
export type Ditarik = { versi: string; terbitPada: string | null; catatan: string | null; ditarikPada: string | null; alasan: string | null; unduhSaya: string | null };
export type Tahap = { kunci: string; judul: string; keterangan: string; status: 'selesai' | 'berjalan' | 'terkunci' };
export type ResponsBelum = { persen: number | null; selesai: number; diundang: number; kategori: Kategori; labelKategori: string | null; batas: number };

export type Kelompok = {
  nama: string;
  digabung: boolean;
  responden: number;
  kerapatanDalam: number | null;
  keLuarPerAnggota: number | null;
  indeksEI: number | null;
  kategoriKecenderungan: Kategori;
  labelSilo: boolean;
  peran: Record<Peran, number>;
};
export type JaringanPerusahaan = {
  kunci: string;
  label: string;
  jumlahHubungan: number;
  porsiLintasDivisi: number | null;
  acuanAcakLintasDivisi: number | null;
  medianKerapatan: number | null;
  medianKeLuar: number | null;
  konsentrasi10: number;
  konsentrasi10TanpaKepala: number | null;
  kelompok: Kelompok[];
};
export type JaringanDivisi = { kunci: string; label: string; medianKerapatan: number | null; medianKeLuar: number | null; divisi: Kelompok | null };

export type Batang = { label: string; nilai: string; pembanding: string; pembandingPendek: string; lebarNilai: number; lebarPembanding: number };
export type Temuan = {
  kode: string;
  jenis: string;
  area: string;
  jaringan: string;
  labelJaringan: string;
  judul: string;
  apa: string;
  arti: string;
  pertanyaan: string[];
  kategori: Kategori;
  labelKategori: string | null;
  dasarWarna: string;
  keyakinan: string | null;
  labelKeyakinan: string;
  dugaan: boolean;
  statusBukti: string;
  batang: Batang[];
  batangAria: string;
  legenda: string;
  unit: string[];
  sedikitOrang: boolean;
  meta: string;
};

export type HasilPerusahaan = {
  peran: 'management' | 'hr_manager';
  keadaan: 'terbit' | 'belum_terbit' | 'ditarik';
  perusahaan: string;
  gelombang: { nama: string };
  kalimatBelum: string;
  versi: Versi | null;
  ditarik: Ditarik | null;
  pengantarDisembunyikan: boolean;
  persetujuan: { terdampak: number; setuju: number } | null;
  belum: { tahap: Tahap[]; respons: ResponsBelum } | null;
  unduhTerakhir?: { pada: string; versi: string } | null;
  halamanPdf?: number | null;
  hasil: null | {
    ringkasan: { judul: string; keandalan: { judul: string; isi: string }; bahas: string };
    respons: ResponsBelum & { batasDivisi: number; semuaDivisiDiAtasBatas: boolean; perKelompok: { nama: string; digabung: boolean; persen: number | null; kategori: Kategori }[] };
    uji: { lolos: number; perluPerhatian: number; informasi: number; gagal: number; belum: number; total: number };
    jaringan: JaringanPerusahaan[];
    jaringanUtama: string | null;
    berlapis: { porsi: number | null; perJumlahJaringan: number[] };
    jumlahDivisi: number;
    kelompokMinimal: number;
    /** Batas "sedikit terhubung": paling banyak sekian rekan (parameter analisis versi ini). */
    batasPinggiran?: number;
    adaDigabung: boolean;
    temuan: Temuan[];
  };
};

export type HasilDivisi = {
  peran: 'unit_head';
  keadaan: 'terbit' | 'belum_terbit' | 'ditarik';
  perusahaan: string;
  gelombang: { nama: string };
  divisi: { nama: string };
  kalimatBelum: string;
  versi: Versi | null;
  ditarik: Ditarik | null;
  belum: { tahap: Tahap[]; respons: ResponsBelum } | null;
  unduhTerakhir?: { pada: string; versi: string } | null;
  halamanPdf?: number | null;
  hasil: null | {
    terlaluKecil: boolean;
    digabung: boolean;
    kelompokMinimal: number;
    /** Batas "sedikit terhubung": paling banyak sekian rekan (parameter analisis versi ini). */
    batasPinggiran?: number;
    respons: ResponsBelum;
    jaringan: JaringanDivisi[];
    jaringanUtama: string | null;
    jumlahDivisi: number;
    temuanSendiri: Temuan[];
    temuanLintas: Temuan[];
  };
};

export type Blok =
  | { t: 'sampul'; kicker: string; judul: string; sub: string; baris: [string, string][] }
  | { t: 'h'; teks: string }
  | { t: 'p'; teks: string; kecil?: boolean; tebal?: boolean }
  | { t: 'daftar'; item: string[]; bernomor?: boolean }
  | { t: 'tabel'; kolom: string[]; baris: string[][]; lebar?: number[]; kepalaBaris?: boolean; angka?: number[] }
  | { t: 'kotak'; judul?: string; isi: string[] }
  | { t: 'stat'; item: { v: string; l: string }[] };
export type Bagian = { id: string; judul: string; blok: Blok[]; halaman: [number, number] | null };

export type Laporan = {
  peran: 'management' | 'hr_manager' | 'unit_head';
  varian: 'manajemen' | 'divisi';
  keadaan: 'terbit' | 'belum_terbit' | 'ditarik';
  perusahaan: string;
  gelombang: { nama: string };
  divisi: { nama: string } | null;
  kalimatBelum: string;
  versi: Versi | null;
  ditarik: Ditarik | null;
  unduhan: { pada: string; versi: string; berkas: string; halaman: number | null; ditarik: boolean }[];
  belum: { respons: ResponsBelum } | null;
  halaman: number | null;
  watermark: { baris1: string; baris2: string } | null;
  dokumen: { judul: string; bagian: Bagian[] } | null;
};

/** "Survei jaringan kerja 2027" → "Hasil survei jaringan kerja 2027". */
export const judulHasil = (nama: string) => `Hasil ${/^[A-Z][a-z]/.test(nama) ? nama.charAt(0).toLowerCase() + nama.slice(1) : nama}`;
