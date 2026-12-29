/**
 * Alat statistik: koreksi Benjamini–Hochberg, ringkasan uji permutasi, uji binomial, median, Gini.
 */

/**
 * Koreksi Benjamini–Hochberg (1995). Mengembalikan nilai q (p yang disesuaikan) dengan urutan sama seperti masukan,
 * dan tanda signifikan pada tingkat temuan keliru `alfa`.
 */
export function benjaminiHochberg(p: readonly number[], alfa = 0.05): { q: number[]; signifikan: boolean[] } {
  const m = p.length;
  const q = new Array<number>(m).fill(1);
  if (m === 0) return { q, signifikan: [] };
  const urut = p.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v || a.i - b.i);
  let minSejauhIni = 1;
  for (let r = m - 1; r >= 0; r--) {
    const nilai = Math.min(1, (urut[r].v * m) / (r + 1));
    minSejauhIni = Math.min(minSejauhIni, nilai);
    q[urut[r].i] = minSejauhIni;
  }
  return { q, signifikan: q.map((v) => v <= alfa) };
}

export interface RingkasanPermutasi {
  amatan: number;
  rataAcak: number;
  sdAcak: number;
  /** (amatan − rata acak) ÷ simpangan baku acak; 0 bila acak tidak bervariasi. */
  z: number;
  /** p satu sisi: arah ke bawah (amatan lebih kecil dari acak). */
  pBawah: number;
  /** p satu sisi: arah ke atas (amatan lebih besar dari acak). */
  pAtas: number;
}

/**
 * Ringkas hasil permutasi. p = (1 + jumlah acak yang sama ekstrem) ÷ (1 + jumlah permutasi),
 * sehingga p tidak pernah 0 (Phipson & Smyth 2010).
 */
export function ringkasPermutasi(amatan: number, acak: ArrayLike<number>): RingkasanPermutasi {
  const k = acak.length;
  let jumlah = 0;
  let bawah = 0;
  let atas = 0;
  const eps = 1e-12;
  for (let i = 0; i < k; i++) {
    const v = acak[i];
    jumlah += v;
    if (v <= amatan + eps) bawah++;
    if (v >= amatan - eps) atas++;
  }
  const rata = k ? jumlah / k : amatan;
  let ss = 0;
  for (let i = 0; i < k; i++) ss += (acak[i] - rata) ** 2;
  const sd = k > 1 ? Math.sqrt(ss / (k - 1)) : 0;
  const z = sd > 0 ? (amatan - rata) / sd : 0;
  return { amatan, rataAcak: rata, sdAcak: sd, z, pBawah: (1 + bawah) / (1 + k), pAtas: (1 + atas) / (1 + k) };
}

/** log Γ(x) (Lanczos), untuk peluang binomial. */
export function logGamma(x: number): number {
  const g = 7;
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61503916999185, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  x -= 1;
  let a = c[0];
  const t = x + g + 0.5;
  for (let i = 1; i < g + 2; i++) a += c[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

const TABEL_LN_FAKTORIAL: number[] = [0];
/** ln(k!) — tepat (penjumlahan log) sampai 4.096, selebihnya lewat log Γ. */
export function lnFaktorial(k: number): number {
  if (k < 4096) {
    for (let i = TABEL_LN_FAKTORIAL.length; i <= k; i++) TABEL_LN_FAKTORIAL[i] = TABEL_LN_FAKTORIAL[i - 1] + Math.log(i);
    return TABEL_LN_FAKTORIAL[k];
  }
  return logGamma(k + 1);
}

/** P(X ≥ k) untuk X ~ Binomial(n, p). */
export function binomialAtas(k: number, n: number, p: number): number {
  if (k <= 0) return 1;
  if (k > n) return 0;
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  const lnC = (j: number) => lnFaktorial(n) - lnFaktorial(j) - lnFaktorial(n - j);
  let total = 0;
  for (let j = k; j <= n; j++) total += Math.exp(lnC(j) + j * Math.log(p) + (n - j) * Math.log1p(-p));
  return Math.min(1, total);
}

/** Fungsi sebaran kumulatif Binomial(n, p): cdf[k] = P(X ≤ k). */
export function cdfBinomial(n: number, p: number): Float64Array {
  const cdf = new Float64Array(n + 1);
  if (p <= 0) {
    cdf.fill(1);
    return cdf;
  }
  if (p >= 1) {
    cdf[n] = 1;
    return cdf;
  }
  const lnN = lnFaktorial(n);
  let jumlah = 0;
  for (let k = 0; k <= n; k++) {
    jumlah += Math.exp(lnN - lnFaktorial(k) - lnFaktorial(n - k) + k * Math.log(p) + (n - k) * Math.log1p(-p));
    cdf[k] = Math.min(1, jumlah);
  }
  cdf[n] = 1;
  return cdf;
}

/** Ambil satu nilai dari sebaran diskret lewat cdf (pencarian biner). */
export function ambilDariCdf(cdf: Float64Array, u: number): number {
  let lo = 0;
  let hi = cdf.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cdf[mid] >= u) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

export function median(xs: readonly number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * Indeks Gini sebaran sebutan, dikoreksi n ÷ (n − 1) agar 0 = merata dan 1 = semua sebutan ke satu orang (papan E4).
 */
export function gini(xs: ArrayLike<number>): number {
  const n = xs.length;
  if (n < 2) return 0;
  const s = Array.from(xs).sort((a, b) => a - b);
  let total = 0;
  let berbobot = 0;
  for (let i = 0; i < n; i++) {
    total += s[i];
    berbobot += (i + 1) * s[i];
  }
  if (total === 0) return 0;
  const g = (2 * berbobot) / (n * total) - (n + 1) / n;
  return Math.max(0, Math.min(1, (g * n) / (n - 1)));
}

/**
 * Porsi sebutan yang diterima `porsiTeratas` orang teratas (mis. 10%). Jumlah orang = pembulatan ke atas, minimal 1.
 */
export function konsentrasiTeratas(xs: ArrayLike<number>, porsiTeratas: number): number {
  const n = xs.length;
  if (!n) return 0;
  const s = Array.from(xs).sort((a, b) => b - a);
  const k = Math.max(1, Math.ceil(porsiTeratas * n - 1e-9));
  let atas = 0;
  let total = 0;
  for (let i = 0; i < n; i++) {
    total += s[i];
    if (i < k) atas += s[i];
  }
  return total ? atas / total : 0;
}
