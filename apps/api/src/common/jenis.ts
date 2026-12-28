/**
 * A3b · jenis jawaban dan pertanyaan lanjutan (disetujui 28 Des 2026, Gelombang 1).
 * Satu sumber aturan untuk A3 (penyusun), B3/B5 (responden), pemantauan, dan data mentah.
 */
import type { JenisJawaban, QuestionItem, Syarat } from '../db/schema';

export const JENIS: JenisJawaban[] = ['rekan', 'ya_tidak', 'divisi', 'teks'];
export const JENIS_LABEL: Record<JenisJawaban, string> = {
  rekan: 'Pilih rekan',
  ya_tidak: 'Ya atau Tidak',
  divisi: 'Pilih divisi',
  teks: 'Jawaban teks',
};
export const TEKS_MAKS = 500;
export const DIVISI_MAKS_PILIHAN = [3, 5];

export const jenisOf = (i: Pick<QuestionItem, 'kind'>): JenisJawaban => i.kind ?? 'rekan';
/** Jawaban teks selalu boleh dikosongkan; jenis lain wajib dijawab. */
export const wajib = (i: Pick<QuestionItem, 'kind' | 'opsional'>) => !i.opsional && jenisOf(i) !== 'teks';
/** Pertanyaan pilih rekan saja yang dihitung ke jaringan dan batas jaringan. */
export const isRekan = (i: Pick<QuestionItem, 'kind'>) => jenisOf(i) === 'rekan';

/** Perkiraan menit per jenis (pilih rekan 2, Ya/Tidak ½, pilih divisi 1, teks 1½). */
const BOBOT: Record<JenisJawaban, number> = { rekan: 2, ya_tidak: 0.5, divisi: 1, teks: 1.5 };
const menit = (xs: QuestionItem[]) => Math.max(1, Math.floor(xs.reduce((a, i) => a + BOBOT[jenisOf(i)], 0)));
/** Rentang menit: paling singkat bila semua lanjutan terlewati, paling lama bila semua muncul. */
export function rentangMenit(items: QuestionItem[]) {
  return { min: menit(items.filter((i) => !i.showIf)), max: menit(items) };
}
/** Menit yang disimpan di kuesioner (dipakai undangan dan halaman sambutan): perkiraan terlama. */
export const menitKuesioner = (items: QuestionItem[]) => rentangMenit(items).max;

/** Pertanyaan yang tampil untuk responden ini, menurut jawaban Ya/Tidak-nya. */
export function terlihat<T extends QuestionItem>(items: T[], yaTidak: Map<string, boolean | null | undefined>): T[] {
  return items.filter((i) => !i.showIf || yaTidak.get(i.showIf.code) === (i.showIf.jawab === 'ya'));
}

/** Pertanyaan dasar (bukan lanjutan) yang wajib: dasar hitungan "langkah" di pemantauan. */
export const langkahDasar = (items: QuestionItem[]) => items.filter((i) => !i.showIf && wajib(i));

/** Salinan pertanyaan tanpa syarat muncul (jadi selalu muncul). */
export const tanpaSyarat = (i: QuestionItem): QuestionItem => {
  const { showIf: _s, ...rest } = i;
  return rest;
};

/** Lanjutan dari pertanyaan `code`. */
export const lanjutanDari = (items: QuestionItem[], code: string) => items.filter((i) => i.showIf?.code === code);

/**
 * Rapikan urutan: setiap lanjutan tepat di bawah pertanyaan syaratnya (beserta lanjutan lain), urutan relatif tetap.
 * Syarat yang tidak sah (pertanyaan tidak ada, bukan Ya/Tidak, atau sendiri lanjutan) dihapus.
 */
export function rapikanUrutan(items: QuestionItem[]): QuestionItem[] {
  const byCode = new Map(items.map((i) => [i.code, i]));
  const sah = (s: Syarat | undefined) => {
    if (!s) return false;
    const p = byCode.get(s.code);
    return !!p && jenisOf(p) === 'ya_tidak' && !p.showIf;
  };
  // Dua lapis: pertama hapus syarat ke induk yang sendiri lanjutan, lalu syarat yang tidak sah.
  const bersih: QuestionItem[] = items.map((i) => (i.showIf && !sah(i.showIf) ? tanpaSyarat(i) : i));
  const dasar = bersih.filter((i) => !i.showIf);
  const out: QuestionItem[] = [];
  for (const d of dasar) {
    out.push(d);
    for (const l of bersih) if (l.showIf?.code === d.code) out.push(l);
  }
  return out;
}

/** Blok = pertanyaan dasar + lanjutannya. Naik/turun memindahkan blok utuh; lanjutan bergerak di dalam bloknya. */
export function pindah(items: QuestionItem[], code: string, arah: 'naik' | 'turun'): QuestionItem[] {
  const xs = rapikanUrutan(items);
  const it = xs.find((i) => i.code === code);
  if (!it) return xs;
  if (it.showIf) {
    const sib = xs.filter((i) => i.showIf?.code === it.showIf!.code);
    const k = sib.findIndex((i) => i.code === code);
    const j = arah === 'naik' ? k - 1 : k + 1;
    if (j < 0 || j >= sib.length) return xs;
    [sib[k], sib[j]] = [sib[j], sib[k]];
    const rest = xs.filter((i) => i.showIf?.code !== it.showIf!.code);
    return rapikanUrutan([...rest, ...sib]);
  }
  const blok = xs.filter((i) => !i.showIf);
  const k = blok.findIndex((i) => i.code === code);
  const j = arah === 'naik' ? k - 1 : k + 1;
  if (j < 0 || j >= blok.length) return xs;
  [blok[k], blok[j]] = [blok[j], blok[k]];
  return rapikanUrutan([...blok, ...xs.filter((i) => i.showIf)]);
}

/** Paket "Hambatan koordinasi" di pustaka baku (keputusan 28 Des: ya). */
export const PAKET_HAMBATAN: QuestionItem[] = [
  {
    code: 'HK-1', network: 'hambatan', networkLabel: 'Hambatan koordinasi', kind: 'ya_tidak', paket: 'hambatan', aspect: 'Hambatan koordinasi',
    text: 'Apakah ada divisi atau departemen lain yang penting untuk pekerjaan Anda, tetapi koordinasinya belum lancar?',
  },
  {
    code: 'HK-2', network: 'hambatan', networkLabel: 'Hambatan koordinasi', kind: 'divisi', maxUnits: 3, paket: 'hambatan', aspect: 'Hambatan koordinasi',
    showIf: { code: 'HK-1', jawab: 'ya' }, text: 'Divisi atau departemen mana yang koordinasinya belum lancar?',
  },
  {
    code: 'HK-3', network: 'hambatan', networkLabel: 'Kendala koordinasi', kind: 'teks', paket: 'hambatan', aspect: 'Kendala koordinasi',
    showIf: { code: 'HK-1', jawab: 'ya' }, text: 'Apa kendala utama dalam koordinasi tersebut?',
  },
  {
    code: 'HK-4', network: 'hambatan', networkLabel: 'Masukan terbuka', kind: 'teks', paket: 'hambatan', aspect: 'Masukan terbuka',
    text: 'Apakah ada hal lain tentang komunikasi atau kerja sama di tempat kerja yang menurut Anda perlu diperbaiki?',
  },
];
export const PAKET = [{ key: 'hambatan', label: 'Hambatan koordinasi', desc: 'Ya/Tidak, pilih divisi yang koordinasinya belum lancar, kendalanya, dan masukan terbuka.', items: PAKET_HAMBATAN }];

// ---------- Koreksi teks (A3b 4b) ----------
const kata = (s: string) => s.toLocaleLowerCase('id').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
/** Jarak per kata (Levenshtein): berapa kata yang diganti, ditambah, atau dihapus. */
export function jarakKata(a: string, b: string) {
  const x = kata(a);
  const y = kata(b);
  const d = Array.from({ length: x.length + 1 }, (_, i) => [i, ...Array<number>(y.length).fill(0)]);
  for (let j = 1; j <= y.length; j++) d[0][j] = j;
  for (let i = 1; i <= x.length; i++)
    for (let j = 1; j <= y.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
  return { berubah: d[x.length][y.length], total: Math.max(x.length, y.length) };
}
/** Batas koreksi kecil: paling banyak 20% kata, minimal 1 kata. */
export const batasKoreksi = (totalKata: number) => Math.max(1, Math.floor(totalKata * 0.2));
