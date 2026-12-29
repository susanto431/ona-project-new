/** Bentuk data E11 · Parameter analisis (GET/PUT /analisis/parameter). */
export type ButirParameter = {
  kunci: string;
  bagian: 'A' | 'B' | 'C' | 'D' | 'F';
  no: number | null;
  nama: string;
  apa: string;
  usulan: boolean;
  jenis: 'pilih' | 'jaringan';
  opsi: { v: string; l: string }[];
  rekomendasi: string;
  rekomendasiLabel: string;
  nilai: string;
  nilaiLabel: string;
  diLuarPilihan: boolean;
  menyimpang: boolean;
  alasan: string | null;
  diubahOleh: string | null;
  diubahPada: string | null;
};

export type DataParameter = {
  gelombang: { id: string; nama: string; status: string; ditutupPada: string | null };
  sekarang: string;
  sumber: string;
  terkunci: boolean;
  versi: { nomor: string; terbitPada: string | null } | null;
  bisaPratinjau: boolean;
  hitungUlangOtomatis: boolean;
  jaringan: { kunci: string; label: string }[];
  butir: ButirParameter[];
  ekstrem: { teks: string; dikunciPada: string | null };
  uji: { no: number; nama: string; batas: string; kunci: string | null; hasil: string | null; status: string | null }[];
  ujiDihitungPada: string | null;
  keyakinan: { kode: string; tingkat: string; dasar: string; ditolak: boolean }[];
  parameterMesin: Record<string, unknown> & { kelompokMinimal?: number };
  riwayat: { waktu: string; oleh: string; parameter: string; dariKe: string; alasan: string }[];
};

export type HasilSimpan = DataParameter & { tersimpan: number; hitungUlang: 'dijalankan' | 'menunggu' | 'gagal' | 'tidak_perlu' };

export type Pratinjau = { nilai: string; memuat: boolean; gagal: string; dariKe: string; dampak: string[] };
