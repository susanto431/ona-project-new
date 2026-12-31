/**
 * Pencarian nama rekan: awalan, di tengah kata, bunyi mirip (ejaan Indonesia), dan salah ketik.
 * Fungsi murni tanpa database supaya bisa diuji dan cepat (perusahaan 2.000 pegawai < 50 ms).
 *
 * Tingkat (makin kecil makin kuat):
 *   0 sama persis · 1 awalan · 2 di tengah kata (≥ 3 huruf) · 3 bunyi mirip · 4 salah ketik.
 * Tingkat 0–2 = hasil utama; 3–4 = "Nama yang mirip".
 * Ketikan beberapa kata: setiap kata harus cocok dengan salah satu token nama/alias (atau awalan kode pegawai),
 * tingkat orang itu = tingkat kata yang paling lemah.
 */

export const TINGKAT = { SAMA: 0, AWALAN: 1, TENGAH: 2, BUNYI: 3, SALAH_KETIK: 4 } as const;
export type Tingkat = (typeof TINGKAT)[keyof typeof TINGKAT];
/** Batas tingkat hasil utama (≤ TENGAH). */
export const BATAS_UTAMA: Tingkat = TINGKAT.TENGAH;
export const MIRIP_MAKS = 8;
const TENGAH_MIN = 3;

export type Calon = { id: string; code: string; name: string; alias: string | null };

const kolator = new Intl.Collator('id', { sensitivity: 'base' });
export const urutNama = (a: { name: string }, b: { name: string }) => kolator.compare(a.name, b.name);

/** Huruf kecil, tanpa diakritik, hanya a-z dan 0-9. */
export function bersih(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Kunci bunyi menurut ejaan Indonesia (lama dan baru). Masukan sudah `bersih`.
 * Urutan aturan penting:
 *  1. oe→u (Soekarno/Sukarno); dj→j, tj→c (ejaan lama).
 *  2. ch→kh→h (Achmad/Akhmad/Ahmad, Chairul/Khairul/Hairul, Mochammad→Mohamad).
 *  3. ph→f, v→f, p di akhir→f (Yusup/Yusuf, Arip/Arif).
 *  4. ck→k, q→k, x→ks, c sebelum konsonan atau di akhir→k (Ricky→Riki, Taufiq→Taufik).
 *  5. j→y: ejaan lama "j" = "y" sekarang (Jusuf/Yusuf); karena dj sudah jadi j, Djoko dan Joko ikut sama.
 *  6. sy/sh→s (Syahrul/Sahrul), konsonan+h→konsonan (Dhani/Dani, Thomas/Tomas).
 *  7. y yang tidak diikuti vokal→i (Rizky/Rizki, Dedy/Dedi, Andy/Andi); y sebelum vokal tetap (Yusuf, Wahyu).
 *  8. z→s (Rizki/Riski).
 *  9. huruf ganda dipadatkan (Muhammad/Muhamad), h di akhir dibuang (Fatimah/Fatima).
 */
export function kunciBunyi(b: string): string {
  let s = b;
  s = s.replace(/oe/g, 'u').replace(/dj/g, 'j').replace(/tj/g, 'c');
  s = s.replace(/ch/g, 'kh').replace(/kh/g, 'h');
  s = s.replace(/ph/g, 'f').replace(/v/g, 'f').replace(/p$/, 'f');
  s = s.replace(/ck/g, 'k').replace(/q/g, 'k').replace(/x/g, 'ks').replace(/c(?=[^aeiou]|$)/g, 'k');
  s = s.replace(/j/g, 'y');
  s = s.replace(/s[yh]/g, 's').replace(/([bcdfgjklmnpqrstvwxz])h/g, '$1');
  s = s.replace(/y(?![aeiou])/g, 'i');
  s = s.replace(/z/g, 's');
  s = s.replace(/(.)\1+/g, '$1').replace(/h$/, '');
  return s;
}

/**
 * Jarak Damerau-Levenshtein (versi optimal string alignment) dengan batas:
 * mengembalikan nilai > maks secepatnya bila sudah pasti melewati batas.
 */
export function jarak(a: string, b: string, maks: number): number {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maks) return maks + 1;
  let prev2 = new Array<number>(lb + 1).fill(0);
  let prev = Array.from({ length: lb + 1 }, (_, j) => j);
  let cur = new Array<number>(lb + 1).fill(0);
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    let minBaris = cur[0];
    for (let j = 1; j <= lb; j++) {
      const biaya = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + biaya);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      if (v < minBaris) minBaris = v;
    }
    if (minBaris > maks) return maks + 1;
    [prev2, prev, cur] = [prev, cur, prev2];
  }
  return prev[lb];
}

/** Batas salah ketik menurut panjang kata yang diketik. */
export const batasSalahKetik = (n: number) => (n >= 7 ? 2 : n >= 4 ? 1 : 0);

type Token = { b: string; k: string };

// Cache sederhana: token per teks nama/alias (kunci bunyi dihitung sekali per nama, lintas pencarian).
const CACHE_MAKS = 50_000;
const cacheToken = new Map<string, Token[]>();
function tokensOf(teks: string): Token[] {
  let t = cacheToken.get(teks);
  if (t) return t;
  const out: Token[] = [];
  for (const kata of teks.split(/\s+/)) {
    const bagian = kata.includes('-') ? [kata, ...kata.split('-')] : [kata];
    for (const p of bagian) {
      const b = bersih(p);
      if (b && !out.some((x) => x.b === b)) out.push({ b, k: kunciBunyi(b) });
    }
  }
  if (cacheToken.size >= CACHE_MAKS) cacheToken.clear();
  cacheToken.set(teks, out);
  t = out;
  return t;
}

type Kata = { mentah: string; b: string; k: string; maks: number; maksK: number };

function tingkatToken(w: Kata, t: Token): Tingkat | null {
  if (t.b === w.b) return TINGKAT.SAMA;
  if (t.b.startsWith(w.b)) return TINGKAT.AWALAN;
  if (w.b.length >= TENGAH_MIN && t.b.includes(w.b)) return TINGKAT.TENGAH;
  if (w.k.length >= 2 && (t.k === w.k || (w.k.length >= 3 && t.k.startsWith(w.k)))) return TINGKAT.BUNYI;
  if (w.maks && jarak(w.b, t.b, w.maks) <= w.maks) return TINGKAT.SALAH_KETIK;
  if (w.maksK && jarak(w.k, t.k, w.maksK) <= w.maksK) return TINGKAT.SALAH_KETIK;
  return null;
}

/** Tingkat kecocokan satu orang terhadap kata-kata ketikan; null bila ada kata yang tidak cocok. */
function tingkatOrang(e: Calon, kata: Kata[]): Tingkat | null {
  const toks = tokensOf(e.alias ? `${e.name} ${e.alias}` : e.name);
  const kode = e.code.toLowerCase();
  let terlemah: Tingkat = TINGKAT.SAMA;
  for (const w of kata) {
    let terbaik: Tingkat | null = kode === w.mentah ? TINGKAT.SAMA : kode.startsWith(w.mentah) ? TINGKAT.AWALAN : null;
    if (terbaik !== TINGKAT.SAMA && w.b) {
      for (const t of toks) {
        const v = tingkatToken(w, t);
        if (v !== null && (terbaik === null || v < terbaik)) terbaik = v;
        if (terbaik === TINGKAT.SAMA) break;
      }
    }
    if (terbaik === null) return null;
    if (terbaik > terlemah) terlemah = terbaik;
  }
  return terlemah;
}

export function kataCari(q: string): Kata[] {
  return q
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((m) => {
      const b = bersih(m);
      const k = b ? kunciBunyi(b) : '';
      // Batas salah ketik mengikuti panjang masing-masing: kata yang diketik dan kunci bunyinya.
      return { mentah: m.toLowerCase(), b, k, maks: batasSalahKetik(b.length), maksK: batasSalahKetik(k.length) };
    });
}

/**
 * Cari di daftar (sudah disaring filter dan tanpa diri sendiri).
 * `utama`: tingkat 0–2, urut tingkat lalu nama (semua, untuk halaman "Tampilkan lagi").
 * `mirip`: tingkat 3–4, urut tingkat lalu nama, paling banyak `maksMirip`.
 */
export function cariNama<T extends Calon>(daftar: readonly T[], q: string, maksMirip = MIRIP_MAKS) {
  const kata = kataCari(q);
  const tingkat = new Map<string, Tingkat>();
  const utama: T[] = [];
  const mirip: T[] = [];
  if (!kata.length) return { utama: [...daftar].sort(urutNama), mirip, tingkat };
  for (const e of daftar) {
    const v = tingkatOrang(e, kata);
    if (v === null) continue;
    tingkat.set(e.id, v);
    (v <= BATAS_UTAMA ? utama : mirip).push(e);
  }
  const urut = (a: T, b: T) => tingkat.get(a.id)! - tingkat.get(b.id)! || urutNama(a, b);
  utama.sort(urut);
  mirip.sort(urut);
  return { utama, mirip: mirip.slice(0, maksMirip), tingkat };
}
