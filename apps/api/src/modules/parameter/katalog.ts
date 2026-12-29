/**
 * Katalog parameter E11 (papan MVP-E11): baris yang tampil di layar, pilihan nilainya, dan pemetaan ke kunci mesin
 * (`ParameterAnalisis`). Nilai rekomendasi = `PARAMETER_BAWAAN` (library metode Capture Network versi 1.0).
 * Satu baris layar bisa memetakan beberapa kunci mesin (uji 1: batas total dan per divisi).
 * Pilihan nilai berstatus usulan desain (catatan desain "Usulan").
 */
import { PARAMETER_BAWAAN, type ParameterAnalisis } from '../../analisis';

export type Bagian = 'A' | 'B' | 'C' | 'D' | 'F';
export type KunciMesin = keyof ParameterAnalisis;

export type Opsi = { v: string; l: string; nilai: Partial<ParameterAnalisis> };

export type Butir = {
  kunci: string;
  bagian: Bagian;
  nama: string;
  apa: string;
  /** Nomor uji kualitas (bagian B). */
  no?: number;
  /** Berstatus "Usulan, belum dikonfirmasi". */
  usulan?: boolean;
  /** Kunci mesin yang diatur baris ini. */
  mesin: KunciMesin[];
  /** Pilihan tetap. Kosong untuk "Jaringan yang disatukan" (kotak centang per jaringan kuesioner). */
  opsi: Opsi[];
  jaringan?: true;
};

const persen = (x: number) => Math.round(x * 100);

export const KATALOG: Butir[] = [
  {
    kunci: 'kmin',
    bagian: 'A',
    nama: 'Ukuran kelompok minimal',
    apa: 'Unit di bawah batas ini digabung di tampilan agregat agar orang tidak bisa ditebak.',
    mesin: ['kelompokMinimal'],
    opsi: [5, 8, 10, 15].map((n) => ({ v: String(n), l: `${n} orang`, nilai: { kelompokMinimal: n } })),
  },
  {
    kunci: 'baru',
    bagian: 'A',
    nama: 'Batas pegawai baru',
    apa: 'Masa kerja di bawah batas ini ditandai "Pegawai baru": tidak diberi label pinggiran, jumlahnya dicatat di uji kualitas.',
    usulan: true,
    mesin: ['batasPegawaiBaruBulan'],
    opsi: [1, 3, 6].map((n) => ({ v: String(n), l: `${n} bulan`, nilai: { batasPegawaiBaruBulan: n } })),
  },
  {
    kunci: 'hilang',
    bagian: 'A',
    nama: 'Metode data hilang',
    apa: 'Cara memperlakukan orang yang belum selesai mengisi saat menghitung metrik.',
    mesin: ['metodeDataHilang'],
    opsi: [
      { v: 'imp', l: 'Imputasi timbal balik + bandingkan dengan responden lengkap', nilai: { metodeDataHilang: 'imp' } },
      { v: 'lengkap', l: 'Hanya responden lengkap', nilai: { metodeDataHilang: 'lengkap' } },
      { v: 'imp1', l: 'Imputasi timbal balik saja', nilai: { metodeDataHilang: 'imp1' } },
    ],
  },
  {
    kunci: 'q1',
    bagian: 'B',
    no: 1,
    nama: 'Tingkat respons',
    apa: 'Batas waspada uji 1.',
    mesin: ['uji1TotalMinimal', 'uji1DivisiMinimal'],
    opsi: [
      [75, 65],
      [80, 70],
      [85, 75],
    ].map(([t, d]) => ({ v: String(t), l: `< ${t}% total · < ${d}% per divisi`, nilai: { uji1TotalMinimal: t, uji1DivisiMinimal: d } })),
  },
  {
    kunci: 'q5',
    bagian: 'B',
    no: 5,
    nama: 'Kemiripan antarjaringan',
    apa: 'Batas waspada uji 5.',
    mesin: ['uji5KemiripanMaks'],
    opsi: [0.7, 0.8, 0.9].map((x) => ({ v: String(x), l: `Di atas ${String(x).replace('.', ',')}`, nilai: { uji5KemiripanMaks: x } })),
  },
  {
    kunci: 'q8',
    bagian: 'B',
    no: 8,
    nama: 'Ketahanan daftar orang kunci',
    apa: 'Batas waspada uji 8.',
    mesin: ['uji8Bertahan'],
    opsi: [0.9, 0.95].map((x) => ({ v: String(persen(x)), l: `Bertahan di < ${persen(x)}% putaran`, nilai: { uji8Bertahan: x } })),
  },
  {
    kunci: 'peran',
    bagian: 'C',
    nama: 'Batas peran',
    apa: 'Porsi teratas per jaringan yang diberi peran. Ditetapkan sebelum melihat data, diuji jackknife.',
    mesin: ['batasPeran'],
    opsi: [0.05, 0.1, 0.15].map((x) => ({ v: String(persen(x)), l: `${persen(x)}% teratas per jaringan`, nilai: { batasPeran: x } })),
  },
  {
    kunci: 'silo',
    bagian: 'C',
    nama: 'Aturan label silo',
    apa: '3 cara uji: aturan median, aturan tertil, uji permutasi. Label hanya bila sifat kerja tervalidasi.',
    mesin: ['aturanSilo'],
    opsi: [
      { v: '3', l: '3 dari 3 cara + sifat kerja tervalidasi', nilai: { aturanSilo: 3 } },
      { v: '2', l: '2 dari 3 cara + sifat kerja tervalidasi', nilai: { aturanSilo: 2 } },
    ],
  },
  {
    kunci: 'nets',
    bagian: 'D',
    nama: 'Jaringan yang disatukan',
    apa: 'Jaringan untuk tab Gabungan dan skor hubungan berlapis. Satu pasangan dihitung satu hubungan. Minimal 2.',
    mesin: ['jaringanGabungan'],
    opsi: [],
    jaringan: true,
  },
  {
    kunci: 'lapis',
    bagian: 'D',
    nama: 'Batas hubungan berlapis',
    apa: 'Jumlah jaringan minimal agar satu hubungan dihitung berlapis. Tidak dipakai memeringkat unit.',
    mesin: ['batasBerlapis'],
    opsi: [
      { v: '2', l: 'Minimal 2 jaringan', nilai: { batasBerlapis: 2 } },
      { v: '3', l: 'Ketiga jaringan', nilai: { batasBerlapis: 3 } },
    ],
  },
  {
    kunci: 'fTipis',
    bagian: 'F',
    nama: 'Batas data tipis',
    apa: 'Kelompok dengan tingkat respons di bawah batas ini, atau kurang dari ukuran kelompok minimal, membuat temuannya Rendah.',
    usulan: true,
    mesin: ['batasDataTipis'],
    opsi: [60, 70, 80].map((n) => ({ v: String(n), l: `Respons kelompok < ${n}% atau < 5 orang`, nilai: { batasDataTipis: n } })),
  },
  {
    kunci: 'fRendah',
    bagian: 'F',
    nama: 'Batas ketahanan untuk Rendah',
    apa: 'Temuan yang daftar orang kuncinya bertahan di bawah batas ini (uji 8) menjadi Rendah. Batas untuk Tinggi mengikuti uji 8 di bagian B.',
    usulan: true,
    mesin: ['batasKetahananRendah'],
    opsi: [0.7, 0.8, 0.9].map((x) => ({ v: String(persen(x)), l: `Bertahan di < ${persen(x)}% putaran`, nilai: { batasKetahananRendah: x } })),
  },
  {
    kunci: 'fSedikit',
    bagian: 'F',
    nama: 'Bertumpu pada sedikit orang',
    apa: 'Bila angka utama temuan bergantung pada sejumlah orang ini atau kurang, keyakinan paling tinggi Sedang.',
    usulan: true,
    mesin: ['batasSedikitOrang'],
    opsi: [2, 3, 5].map((n) => ({ v: String(n), l: `${n} orang atau kurang`, nilai: { batasSedikitOrang: n } })),
  },
];

export const BUTIR = new Map(KATALOG.map((b) => [b.kunci, b]));

export type Jaringan = { kunci: string; label: string };

/** Kunci jaringan terpilih → nilai mesin (semua jaringan = [] yang berarti "semua"). */
export function nilaiJaringan(pilih: string[], semua: Jaringan[]): string[] {
  const urut = semua.map((j) => j.kunci).filter((k) => pilih.includes(k));
  return urut.length === semua.length ? [] : urut;
}

/** Nilai mesin jaringanGabungan → daftar kunci terpilih (kosong = semua). */
export function pilihanJaringan(nilai: unknown, semua: Jaringan[]): string[] {
  const arr = Array.isArray(nilai) ? (nilai as string[]) : [];
  if (!arr.length) return semua.map((j) => j.kunci);
  return semua.map((j) => j.kunci).filter((k) => arr.includes(k));
}

export function labelJaringan(pilih: string[], semua: Jaringan[]): string {
  if (pilih.length === semua.length && semua.length === 3) return 'Ketiga jaringan';
  if (pilih.length === semua.length && semua.length > 0) return 'Semua jaringan';
  const l = semua.filter((j) => pilih.includes(j.kunci)).map((j) => j.label);
  return l.length ? l.join(' + ') : 'Tidak ada';
}

const sama = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Nilai layar (string) untuk sebuah baris dari parameter mesin lengkap. `null` = nilai di luar pilihan. */
export function nilaiLayar(b: Butir, p: ParameterAnalisis, semua: Jaringan[]): string | null {
  if (b.jaringan) return pilihanJaringan(p.jaringanGabungan, semua).join(',');
  const o = b.opsi.find((x) => Object.entries(x.nilai).every(([k, v]) => sama(p[k as KunciMesin], v)));
  return o ? o.v : null;
}

/** Nilai rekomendasi layar. */
export function rekomendasi(b: Butir, semua: Jaringan[]): string {
  return nilaiLayar(b, PARAMETER_BAWAAN as ParameterAnalisis, semua) ?? '';
}

export function labelNilai(b: Butir, v: string | null, semua: Jaringan[], p?: ParameterAnalisis): string {
  if (b.jaringan) return labelJaringan((v ?? '').split(',').filter(Boolean), semua);
  if (b.kunci === 'lapis' && v === '3' && semua.length !== 3) return 'Minimal 3 jaringan';
  const o = b.opsi.find((x) => x.v === v);
  if (o) return o.l;
  // Nilai di luar pilihan (mis. diatur lewat basis data): tampilkan angka mentahnya.
  return p ? b.mesin.map((k) => String(p[k])).join(' · ') : (v ?? '—');
}

/** Nilai layar → nilai mesin untuk baris ini. */
export function keMesin(b: Butir, v: string, semua: Jaringan[]): Partial<ParameterAnalisis> | null {
  if (b.jaringan) {
    const pilih = v.split(',').filter(Boolean);
    if (pilih.some((k) => !semua.some((j) => j.kunci === k))) return null;
    return { jaringanGabungan: nilaiJaringan(pilih, semua) };
  }
  const o = b.opsi.find((x) => x.v === v);
  return o ? o.nilai : null;
}
