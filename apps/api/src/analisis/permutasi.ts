/**
 * Uji permutasi berbasis kelompok: label kelompok diacak di antara titik (ukuran tiap kelompok tetap),
 * lalu ukuran yang sama dihitung ulang. Dipakai untuk:
 * - cara 3 uji silo: indeks E-I kelompok dibandingkan dengan kelompok acak berukuran sama (E0, E4, E5);
 * - pusat informasi: porsi sebutan lintas kelompok yang diterima satu kelompok;
 * - keterhubungan cabang: rata-rata sebutan dari luar per anggota.
 * Hasil deterministik untuk seed yang sama.
 */
import type { Acak } from './acak';
import { kocok } from './acak';
import type { Graf } from './graf';
import type { RingkasanPermutasi } from './statistik';
import { ambilDariCdf, cdfBinomial, ringkasPermutasi } from './statistik';
import type { UkuranKelompok } from './ukuran';
import { indeksEI } from './ukuran';

export interface DistribusiPermutasi {
  jumlahPermutasi: number;
  jumlahKelompok: number;
  /** E-I per permutasi per kelompok: [p × K + k]. */
  ei: Float64Array;
  /** Sebutan lintas kelompok yang diterima per permutasi per kelompok. */
  terima: Float64Array;
  /** Total sebutan lintas kelompok per permutasi. */
  totalLintas: Float64Array;
}

/** Hitung E-I, sebutan lintas yang diterima, dan total lintas untuk satu pelabelan. */
function hitungSatu(sisiU: Int32Array, sisiV: Int32Array, label: Int32Array, dalam: Int32Array, luar: Int32Array, terima: Int32Array): number {
  dalam.fill(0);
  luar.fill(0);
  terima.fill(0);
  let lintas = 0;
  for (let e = 0; e < sisiU.length; e++) {
    const a = label[sisiU[e]];
    const b = label[sisiV[e]];
    if (a < 0) continue;
    if (b === a) dalam[a]++;
    else {
      luar[a]++;
      if (b >= 0) {
        terima[b]++;
        lintas++;
      }
    }
  }
  return lintas;
}

export function distribusiPermutasi(g: Graf, kelompok: Int32Array, K: number, jumlahPermutasi: number, acak: Acak): DistribusiPermutasi {
  const sisiU = new Int32Array(g.jumlahSisi);
  const sisiV = new Int32Array(g.jumlahSisi);
  let e = 0;
  for (let u = 0; u < g.n; u++) {
    for (let k = g.keluarAwal[u]; k < g.keluarAwal[u + 1]; k++) {
      sisiU[e] = u;
      sisiV[e] = g.keluar[k];
      e++;
    }
  }
  // Hanya titik yang punya kelompok yang labelnya diacak.
  const berlabel: number[] = [];
  for (let i = 0; i < g.n; i++) if (kelompok[i] >= 0) berlabel.push(i);
  const isiLabel = Int32Array.from(berlabel.map((i) => kelompok[i]));
  const label = Int32Array.from(kelompok);
  const dalam = new Int32Array(K);
  const luar = new Int32Array(K);
  const terima = new Int32Array(K);
  const P = jumlahPermutasi;
  const hasil: DistribusiPermutasi = {
    jumlahPermutasi: P,
    jumlahKelompok: K,
    ei: new Float64Array(P * K),
    terima: new Float64Array(P * K),
    totalLintas: new Float64Array(P),
  };
  for (let p = 0; p < P; p++) {
    kocok(isiLabel, acak);
    for (let j = 0; j < berlabel.length; j++) label[berlabel[j]] = isiLabel[j];
    hasil.totalLintas[p] = hitungSatu(sisiU, sisiV, label, dalam, luar, terima);
    for (let k = 0; k < K; k++) {
      hasil.ei[p * K + k] = dalam[k] + luar[k] ? indeksEI(luar[k], dalam[k]) : 0;
      hasil.terima[p * K + k] = terima[k];
    }
  }
  return hasil;
}

/** Ambil kolom satu kelompok dari distribusi, setelah diubah fungsi `f(p, k)`. */
export function kolom(d: DistribusiPermutasi, f: (p: number, k: number) => number, k: number): Float64Array {
  const out = new Float64Array(d.jumlahPermutasi);
  for (let p = 0; p < d.jumlahPermutasi; p++) out[p] = f(p, k);
  return out;
}

/** Ringkasan uji E-I tiap kelompok terhadap kelompok acak berukuran sama. */
export function ujiEI(d: DistribusiPermutasi, eiAmatan: (number | null)[]): (RingkasanPermutasi | null)[] {
  return eiAmatan.map((v, k) => (v === null ? null : ringkasPermutasi(v, kolom(d, (p, kk) => d.ei[p * d.jumlahKelompok + kk], k))));
}

/** Ringkasan uji porsi sebutan lintas kelompok yang diterima tiap kelompok. */
export function ujiPorsiTerima(d: DistribusiPermutasi, porsiAmatan: (number | null)[]): (RingkasanPermutasi | null)[] {
  return porsiAmatan.map((v, k) =>
    v === null
      ? null
      : ringkasPermutasi(
          v,
          kolom(d, (p, kk) => (d.totalLintas[p] ? d.terima[p * d.jumlahKelompok + kk] / d.totalLintas[p] : 0), k),
        ),
  );
}

/**
 * Ringkasan uji keterhubungan: rasio rata-rata sebutan dari luar per anggota kelompok terhadap rata-rata kelompok lain.
 * `anggota[k]` = jumlah anggota kelompok k (tetap di setiap permutasi).
 */
export function ujiRasioTerima(d: DistribusiPermutasi, rasioAmatan: (number | null)[], anggota: number[]): (RingkasanPermutasi | null)[] {
  const totalAnggota = anggota.reduce((a, b) => a + b, 0);
  const rasio = (p: number, k: number): number => {
    const K = d.jumlahKelompok;
    const tk = d.terima[p * K + k];
    const tl = d.totalLintas[p] - tk;
    const ak = anggota[k];
    const al = totalAnggota - ak;
    if (!ak || !al) return 0;
    const lain = tl / al;
    return lain > 0 ? tk / ak / lain : 0;
  };
  return rasioAmatan.map((v, k) => (v === null ? null : ringkasPermutasi(v, kolom(d, rasio, k))));
}

/**
 * Peluang satu hubungan jatuh ke dalam kelompok berukuran n bila kecenderungan ke dalam organisasi sama untuk semua kelompok:
 * π(n) = θ(n − 1) ÷ (θ(n − 1) + (N − n)), dengan θ = rasio odds kecenderungan ke dalam organisasi.
 */
export function peluangKeDalam(theta: number, anggota: number, totalTitik: number): number {
  const a = Math.max(0, anggota - 1);
  const b = Math.max(0, totalTitik - anggota);
  if (a === 0) return 0;
  if (!Number.isFinite(theta)) return 1;
  const t = theta * a;
  return t + b > 0 ? t / (t + b) : 0;
}

/**
 * Taksir θ agar jumlah hubungan ke dalam yang diharapkan sama dengan yang teramati di seluruh organisasi.
 * 0 bila tidak ada hubungan ke dalam; Infinity bila semua hubungan ke dalam.
 */
export function taksirKecenderunganKeDalam(ukuran: UkuranKelompok[], totalTitik: number): number {
  let amatan = 0;
  let total = 0;
  for (const u of ukuran) {
    amatan += u.sisiDalam;
    total += u.sisiDalam + u.sisiKeLuar;
  }
  if (total === 0 || amatan === 0) return 0;
  const harapan = (theta: number) => ukuran.reduce((a, u) => a + (u.sisiDalam + u.sisiKeLuar) * peluangKeDalam(theta, u.anggota, totalTitik), 0);
  if (harapan(1e12) <= amatan + 1e-9) return Infinity;
  let lo = Math.log(1e-9);
  let hi = Math.log(1e12);
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (harapan(Math.exp(mid)) < amatan) lo = mid;
    else hi = mid;
  }
  return Math.exp((lo + hi) / 2);
}

/**
 * Uji E-I tiap kelompok terhadap pola acak dengan kecenderungan ke dalam organisasi yang sama, disesuaikan ukuran kelompok
 * (Monte Carlo ber-seed, `jumlahPermutasi` kali). Menjawab "apakah kelompok ini lebih ke dalam daripada kelompok lain
 * berukuran sama di organisasi ini". Permutasi label biasa hampir selalu menandai semua kelompok, karena di organisasi
 * mana pun hubungan cenderung di dalam unit sendiri.
 */
export function ujiEITerkendali(ukuran: UkuranKelompok[], totalTitik: number, jumlahPermutasi: number, acak: Acak): { theta: number; hasil: (RingkasanPermutasi | null)[] } {
  const theta = taksirKecenderunganKeDalam(ukuran, totalTitik);
  const hasil = ukuran.map((u) => {
    const T = u.sisiDalam + u.sisiKeLuar;
    if (T === 0 || u.indeksEI === null) return null;
    const cdf = cdfBinomial(T, peluangKeDalam(theta, u.anggota, totalTitik));
    const sebaran = new Float64Array(jumlahPermutasi);
    for (let q = 0; q < jumlahPermutasi; q++) {
      const dalam = ambilDariCdf(cdf, acak());
      sebaran[q] = (T - 2 * dalam) / T;
    }
    return ringkasPermutasi(u.indeksEI, sebaran);
  });
  return { theta, hasil };
}
