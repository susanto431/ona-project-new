/**
 * Pembangkit bilangan acak ber-seed (mulberry32). Seed yang sama selalu menghasilkan urutan yang sama,
 * sehingga uji permutasi dan sampel jackknife bisa diulang persis.
 */
export type Acak = () => number;

export function buatAcak(seed: number): Acak {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Turunkan seed baru yang stabil dari seed induk dan label (agar tiap uji punya aliran acak sendiri). */
export function turunanSeed(seed: number, label: string): number {
  let h = (seed ^ 0x9e3779b9) >>> 0;
  for (let i = 0; i < label.length; i++) {
    h = Math.imul(h ^ label.charCodeAt(i), 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Acak urutan isi array di tempat (Fisher–Yates). */
export function kocok(arr: Int32Array | number[], acak: Acak): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(acak() * (i + 1));
    const t = arr[i];
    arr[i] = arr[j];
    arr[j] = t;
  }
}

/** Ambil k indeks berbeda dari 0..n−1 secara acak, terurut naik. */
export function sampelIndeks(n: number, k: number, acak: Acak): number[] {
  if (k >= n) return Array.from({ length: n }, (_, i) => i);
  const idx = Array.from({ length: n }, (_, i) => i);
  for (let i = 0; i < k; i++) {
    const j = i + Math.floor(acak() * (n - i));
    const t = idx[i];
    idx[i] = idx[j];
    idx[j] = t;
  }
  return idx.slice(0, k).sort((a, b) => a - b);
}
