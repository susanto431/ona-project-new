/** Bentuk data E6 · Terbitkan (GET /analisis/terbit, GET /analisis/terbit/pratinjau). Sumber: terbit.service.ts dan salinan-terbit.ts. */
import type { Kategori } from './format';

export type PeranPembaca = 'management' | 'unit_head' | 'hr_manager' | 'company_admin';

export type LangkahTerbit = { no: number; judul: string; selesai: boolean; rincian: string; oleh: string; ke: string; belum?: string[] };

export type PenerimaTerbit = { nama: string; peran: PeranPembaca; peranLabel: string; unit: string | null; jabatan: string | null; tanpaIsi: boolean };

export type Pemberitahuan = { total: number; gagal: number };

export type VersiTerbit = {
  versi: string;
  status: 'terbit' | 'ditarik';
  terbitPada: string | null;
  oleh: string | null;
  catatan: string | null;
  ditarikPada: string | null;
  ditarikOleh: string | null;
  alasanTarik: string | null;
  pemberitahuan: { terbit: Pemberitahuan; tarik: Pemberitahuan };
  unduhan: { nama: string; jenis: string; unit: string | null; pada: string }[];
};

export type StatusTerbit = {
  keadaan: 'belum_ditutup' | 'belum_dijalankan' | 'berjalan' | 'gagal_hitung' | 'siap';
  gelombang: { nama: string; tutup?: string | null; ditutupPada?: string | null };
  siap?: boolean;
  alasanBelum?: string | null;
  langkah?: LangkahTerbit[];
  ringkasan?: {
    temuanTerbit: number;
    temuanTotal: number;
    ditolak: string[];
    dugaan: string[];
    respons: { persen: number | null; selesai: number; diundang: number; kategori: Kategori; label: string | null; batas: number };
  };
  penerima?: PenerimaTerbit[];
  berikut?: string;
  adaPerubahan?: boolean;
  draf?: { catatan: string | null; sudahDilihat: PeranPembaca[] };
  berlaku?: { versi: string; terbitPada: string | null; oleh: string | null; catatan: string | null } | null;
  versi?: VersiTerbit[];
};

/** Satu temuan dalam salinan pembaca (TemuanTerbit di salinan-terbit.ts). */
export type TemuanSalinan = {
  kode: string;
  judul: string;
  apa: string;
  arti: string;
  pertanyaan: string[];
  kategori: Kategori;
  labelKategori: string | null;
  keyakinan: string | null;
  labelKeyakinan: string;
  dugaan: boolean;
  statusBukti: string;
  labelJaringan: string;
  area: string;
};

export type KelompokAgregat = {
  nama: string;
  digabung: boolean;
  responden: number;
  kerapatanDalam: number | null;
  keLuarPerAnggota: number | null;
  labelSilo: boolean;
};

export type TampilanManajemen = {
  respons: { persen: number | null; kategori: Kategori; selesai: number; diundang: number; perKelompok: { nama: string; digabung: boolean; persen: number | null; kategori: Kategori }[] };
  jaringan: { kunci: string; label: string; jumlahHubungan: number; porsiLintasDivisi: number | null; timbalBalik: number | null; medianKerapatan: number | null; medianKeLuar: number | null }[];
  berlapis: { porsi: number | null; perJumlahJaringan: number[] };
};

export type TampilanKepalaDivisi = {
  divisi: string;
  digabung: boolean;
  terlaluKecil: boolean;
  respons: { persen: number | null; kategori: Kategori; selesai: number; diundang: number };
  jaringan: { kunci: string; label: string; medianKerapatan: number | null; medianKeLuar: number | null; divisi: KelompokAgregat | null }[];
};

export type LabelVersi = { versi: string; status: 'pratinjau' | 'terbit'; terbitPada: string | null };
export type RingkasanSalinan = {
  respons: { persen: number | null; kategori: Kategori; labelKategori: string | null; selesai: number; diundang: number };
  temuan: number;
  dugaan: number;
};

export type PratinjauPerusahaan = {
  peran: 'management' | 'hr_manager';
  versi: LabelVersi;
  isi: { tampilan: TampilanManajemen; temuan: TemuanSalinan[] };
  ringkasan: RingkasanSalinan;
  persetujuan?: { terdampak: number; setuju: number; tidakSetuju: number; belum: number; disembunyikan: number; pada: string };
};
export type PratinjauDivisi = {
  peran: 'unit_head';
  versi: LabelVersi;
  divisi: { id: string; nama: string; kepala: string | null }[];
  isi: { divisiId: string; divisi: string; tampilan: TampilanKepalaDivisi; temuan: TemuanSalinan[] } | null;
};
export type PratinjauAdmin = { peran: 'company_admin'; versi: LabelVersi; tidakMelihatHasil: true; email: { subjek: string; isi: string[] } };
export type Pratinjau = PratinjauPerusahaan | PratinjauDivisi | PratinjauAdmin;
