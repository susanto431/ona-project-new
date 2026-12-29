/**
 * E4 · Peta jaringan: tipe orang di peta, label peran, bentuk titik per peran, dan warna dari token CSS.
 * Peran dibedakan bentuk + warna (lingkaran = penghubung sentral, kotak = penjembatan batas,
 * belah ketupat = perantara informasi, lingkaran berongga = pinggiran, abu-abu kecil = tanpa peran).
 */
export type Peran = 'penghubung_sentral' | 'penjembatan_batas' | 'perantara_informasi' | 'pinggiran' | 'tanpa_peran';

/** Satu orang di GET /analisis/jaringan/peta. `i` = indeks yang dipakai `garis`. */
export type OrangPeta = {
  i: number;
  nama: string;
  kode: string;
  jabatan: string;
  divisiId: string | null;
  divisi: string;
  departemen: string | null;
  cabang: string | null;
  responden: boolean;
  pegawaiBaru: boolean;
  peran: Record<string, string>;
  orangKunci: boolean;
  rekan: number;
  rekanLuar: number;
  masuk: number;
  persentil: number | null;
};

export const PERAN_URUT: Exclude<Peran, 'tanpa_peran'>[] = ['penghubung_sentral', 'penjembatan_batas', 'perantara_informasi', 'pinggiran'];

export const LABEL_PERAN: Record<string, string> = {
  penghubung_sentral: 'Penghubung sentral',
  penjembatan_batas: 'Penjembatan batas',
  perantara_informasi: 'Perantara informasi',
  pinggiran: 'Pinggiran',
  tanpa_peran: 'Tanpa peran',
};
export const labelPeran = (p: string | null | undefined) => LABEL_PERAN[p ?? ''] ?? 'Tanpa peran';

/** Warna titik dari token yang sudah ada (tanpa hex). */
export const GAYA_PERAN: Record<string, { fill: string; stroke: string; strokeWidth: number }> = {
  penghubung_sentral: { fill: 'var(--action)', stroke: 'var(--bg-light)', strokeWidth: 1.5 },
  penjembatan_batas: { fill: 'var(--color-accent-yellow-900)', stroke: 'var(--bg-light)', strokeWidth: 1.5 },
  perantara_informasi: { fill: 'var(--color-additional-blue-800)', stroke: 'var(--bg-light)', strokeWidth: 1.5 },
  pinggiran: { fill: 'var(--bg-light)', stroke: 'var(--color-monochrome-800)', strokeWidth: 2 },
  tanpa_peran: { fill: 'var(--color-monochrome-400)', stroke: 'var(--bg-light)', strokeWidth: 1 },
};
export const gayaPeran = (p: string | null | undefined) => GAYA_PERAN[p ?? ''] ?? GAYA_PERAN.tanpa_peran;

const r1 = (n: number) => Math.round(n * 10) / 10;
const lingkaran = (x: number, y: number, r: number) => `M${r1(x - r)} ${r1(y)}a${r1(r)} ${r1(r)} 0 1 0 ${r1(2 * r)} 0a${r1(r)} ${r1(r)} 0 1 0 ${r1(-2 * r)} 0Z`;

/** Path SVG titik untuk satu peran di (x, y); k = skala. */
export function bentukPeran(peran: string | null | undefined, x: number, y: number, k = 1): string {
  switch (peran) {
    case 'penghubung_sentral':
      return lingkaran(x, y, 6.5 * k);
    case 'penjembatan_batas': {
      const h = 5.5 * k;
      return `M${r1(x - h)} ${r1(y - h)}h${r1(2 * h)}v${r1(2 * h)}h${r1(-2 * h)}Z`;
    }
    case 'perantara_informasi': {
      const h = 7.5 * k;
      return `M${r1(x)} ${r1(y - h)}L${r1(x + h)} ${r1(y)}L${r1(x)} ${r1(y + h)}L${r1(x - h)} ${r1(y)}Z`;
    }
    case 'pinggiran':
      return lingkaran(x, y, 4.5 * k);
    default:
      return lingkaran(x, y, 3.5 * k);
  }
}
