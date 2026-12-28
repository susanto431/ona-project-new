/** A3b: jenis jawaban dan aturan koreksi teks; sama dengan apps/api/src/common/jenis.ts. */
export type JenisJawaban = 'rekan' | 'ya_tidak' | 'divisi' | 'teks';
export type Syarat = { code: string; jawab: 'ya' | 'tidak' };

export const JENIS_LABEL: Record<JenisJawaban, string> = {
  rekan: 'Pilih rekan',
  ya_tidak: 'Ya atau Tidak',
  divisi: 'Pilih divisi',
  teks: 'Jawaban teks',
};
export const JENIS_IKON: Record<JenisJawaban, string> = {
  rekan: 'ri-user-search-line',
  ya_tidak: 'ri-checkbox-circle-line',
  divisi: 'ri-building-line',
  teks: 'ri-chat-3-line',
};
export const TEKS_MAKS = 500;

const kata = (s: string) => s.toLocaleLowerCase('id').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
/** Jarak per kata: berapa kata yang diganti, ditambah, atau dihapus. */
export function jarakKata(a: string, b: string) {
  const x = kata(a);
  const y = kata(b);
  const d = Array.from({ length: x.length + 1 }, (_, i) => [i, ...Array<number>(y.length).fill(0)]);
  for (let j = 1; j <= y.length; j++) d[0][j] = j;
  for (let i = 1; i <= x.length; i++)
    for (let j = 1; j <= y.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
  return { berubah: d[x.length][y.length], total: Math.max(x.length, y.length) };
}
export const batasKoreksi = (totalKata: number) => Math.max(1, Math.floor(totalKata * 0.2));
