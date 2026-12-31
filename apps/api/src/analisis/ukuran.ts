/**
 * Ukuran dasar jaringan: derajat, betweenness, ukuran per kelompok (kerapatan dalam, ke luar per anggota, E-I),
 * hubungan lintas kelompok, timbal balik, sentralisasi, hubungan berlapis, dan kemiripan antarjaringan.
 */
import type { Graf } from './graf';
import { takBerarah } from './graf';

export function derajatMasuk(g: Graf): Int32Array {
  const d = new Int32Array(g.n);
  for (let i = 0; i < g.n; i++) d[i] = g.masukAwal[i + 1] - g.masukAwal[i];
  return d;
}

export function derajatKeluar(g: Graf): Int32Array {
  const d = new Int32Array(g.n);
  for (let i = 0; i < g.n; i++) d[i] = g.keluarAwal[i + 1] - g.keluarAwal[i];
  return d;
}

/** Jumlah rekan berbeda yang terhubung (masuk atau keluar). Dipakai untuk aturan pinggiran. */
export function rekanBerbeda(g: Graf): Int32Array {
  const hasil = new Int32Array(g.n);
  const tanda = new Int32Array(g.n).fill(-1);
  for (let u = 0; u < g.n; u++) {
    let c = 0;
    for (let k = g.keluarAwal[u]; k < g.keluarAwal[u + 1]; k++) {
      const v = g.keluar[k];
      if (tanda[v] !== u) {
        tanda[v] = u;
        c++;
      }
    }
    for (let k = g.masukAwal[u]; k < g.masukAwal[u + 1]; k++) {
      const v = g.masuk[k];
      if (tanda[v] !== u) {
        tanda[v] = u;
        c++;
      }
    }
    hasil[u] = c;
  }
  return hasil;
}

/**
 * Betweenness (Freeman 1977) dengan algoritma Brandes (2001), tanpa bobot.
 * Berarah: dinormalisasi dengan (n − 1)(n − 2). Tak berarah: setiap pasangan dihitung sekali,
 * dinormalisasi dengan (n − 1)(n − 2) ÷ 2. Hasil 0–1.
 */
export function betweenness(g: Graf, opsi: { berarah: boolean; normalisasi?: boolean } = { berarah: true }): Float64Array {
  const graf = opsi.berarah ? g : takBerarah(g);
  const n = graf.n;
  const cb = new Float64Array(n);
  const kerja = ruangKerjaBrandes(n, graf.jumlahSisi);
  for (let s = 0; s < n; s++) brandesSatuSumber(graf, s, kerja, cb);
  return normalisasiBetweenness(cb, n, opsi.berarah, opsi.normalisasi ?? true);
}

/** Bagi dua untuk tak berarah, lalu normalisasi Freeman. Mengubah dan mengembalikan larik yang sama. */
export function normalisasiBetweenness(cb: Float64Array, n: number, berarah: boolean, normalisasi = true): Float64Array {
  if (!berarah) for (let i = 0; i < n; i++) cb[i] /= 2;
  if (normalisasi && n > 2) {
    const pembagi = berarah ? (n - 1) * (n - 2) : ((n - 1) * (n - 2)) / 2;
    for (let i = 0; i < n; i++) cb[i] /= pembagi;
  }
  return cb;
}

/** Larik kerja Brandes yang dipakai ulang antar-sumber (dan antar-putaran jackknife bila ukurannya cukup). */
export interface RuangKerjaBrandes {
  sigma: Float64Array;
  delta: Float64Array;
  jarak: Int32Array;
  tumpuk: Int32Array;
  dagV: Int32Array;
  dagW: Int32Array;
}

export function ruangKerjaBrandes(n: number, m: number): RuangKerjaBrandes {
  return {
    sigma: new Float64Array(n),
    delta: new Float64Array(n),
    jarak: new Int32Array(n).fill(-1),
    tumpuk: new Int32Array(n),
    dagV: new Int32Array(Math.max(1, m)),
    dagW: new Int32Array(Math.max(1, m)),
  };
}

/**
 * Satu sumber Brandes: tambahkan ketergantungan δₛ(v) ke `keluaran[v]` untuk v ≠ s.
 * Sisi jalur terpendek (DAG) dicatat saat BFS, lalu diakumulasi dari belakang:
 * δ(v) += σ(v) ÷ σ(w) × (1 + δ(w)) untuk setiap sisi DAG v → w.
 */
export function brandesSatuSumber(
  graf: Graf,
  s: number,
  kerja: RuangKerjaBrandes,
  keluaran: Float64Array,
  catat?: { jarak: Int16Array; kontribusi: Float64Array },
): void {
  const awal = graf.keluarAwal;
  if (catat) {
    catat.jarak.fill(-1);
    catat.jarak[s] = 0;
  }
  if (awal[s + 1] === awal[s]) return; // tanpa hubungan keluar: tidak menyumbang jalur
  const adj = graf.keluar;
  const { sigma, delta, jarak, tumpuk, dagV, dagW } = kerja;
  let kepala = 0;
  let ekor = 0;
  let nd = 0;
  tumpuk[ekor++] = s;
  jarak[s] = 0;
  sigma[s] = 1;
  while (kepala < ekor) {
    const v = tumpuk[kepala++];
    const dv = jarak[v] + 1;
    const sv = sigma[v];
    for (let k = awal[v]; k < awal[v + 1]; k++) {
      const w = adj[k];
      const jw = jarak[w];
      if (jw < 0) {
        jarak[w] = dv;
        tumpuk[ekor++] = w;
        sigma[w] = sv;
        dagV[nd] = v;
        dagW[nd++] = w;
      } else if (jw === dv) {
        sigma[w] += sv;
        dagV[nd] = v;
        dagW[nd++] = w;
      }
    }
  }
  // Sisi dicatat menurut urutan kunjungan, jadi urutan terbalik menjamin δ(w) sudah final saat sisi v → w diproses.
  for (let i = nd - 1; i >= 0; i--) {
    const v = dagV[i];
    const w = dagW[i];
    delta[v] += (sigma[v] / sigma[w]) * (1 + delta[w]);
  }
  for (let i = 0; i < ekor; i++) {
    const v = tumpuk[i];
    if (v !== s) keluaran[v] += delta[v];
    if (catat) {
      catat.jarak[v] = jarak[v];
      if (v !== s) catat.kontribusi[v] = delta[v];
    }
    jarak[v] = -1;
    sigma[v] = 0;
    delta[v] = 0;
  }
}

/**
 * Betweenness berarah untuk banyak varian graf yang hanya berbeda pada sisi di sekitar satu titik (jackknife).
 * Jarak dan ketergantungan setiap sumber pada graf dasar disimpan; pada varian, hanya sumber yang DAG jalur
 * terpendeknya tersentuh perubahan yang dihitung ulang. Hasil sama persis dengan menghitung ulang semuanya.
 * Memori: n² × 10 byte, jadi hanya dipakai untuk n ≤ `BATAS_INKREMENTAL`.
 */
export const BATAS_INKREMENTAL = 2500;

export class BetweennessInkremental {
  private readonly n: number;
  private readonly jarak: Int16Array;
  private readonly kontribusi: Float64Array;
  private readonly dasar: Float64Array;

  constructor(private readonly g: Graf) {
    const n = g.n;
    this.n = n;
    this.jarak = new Int16Array(n * n);
    this.kontribusi = new Float64Array(n * n);
    this.dasar = new Float64Array(n);
    const kerja = ruangKerjaBrandes(n, g.jumlahSisi);
    for (let s = 0; s < n; s++) {
      brandesSatuSumber(g, s, kerja, this.dasar, { jarak: this.jarak.subarray(s * n, (s + 1) * n), kontribusi: this.kontribusi.subarray(s * n, (s + 1) * n) });
    }
  }

  /** Betweenness mentah graf dasar (belum dinormalisasi). */
  mentahDasar(): Float64Array {
    return Float64Array.from(this.dasar);
  }

  /**
   * Betweenness mentah untuk varian `v` (indeks titik sama dengan graf dasar). Semua sisi yang berbeda harus menyentuh titik `pusat`.
   */
  mentahVarian(v: Graf, pusat: number): { nilai: Float64Array; sumberDihitung: number } {
    const n = this.n;
    const g = this.g;
    if (v.n !== n) throw new Error('Varian harus memakai indeks titik yang sama.');
    // Sisi yang hilang dan yang bertambah di sekitar titik pusat.
    const hilang: number[] = [];
    const tambah: number[] = [];
    const bandingkan = (awalA: Int32Array, adjA: Int32Array, awalB: Int32Array, adjB: Int32Array, keluar: boolean) => {
      const a = new Set<number>();
      for (let k = awalA[pusat]; k < awalA[pusat + 1]; k++) a.add(adjA[k]);
      const b = new Set<number>();
      for (let k = awalB[pusat]; k < awalB[pusat + 1]; k++) b.add(adjB[k]);
      for (const x of a) if (!b.has(x)) keluar ? hilang.push(pusat, x) : hilang.push(x, pusat);
      for (const x of b) if (!a.has(x)) keluar ? tambah.push(pusat, x) : tambah.push(x, pusat);
    };
    bandingkan(g.keluarAwal, g.keluar, v.keluarAwal, v.keluar, true);
    bandingkan(g.masukAwal, g.masuk, v.masukAwal, v.masuk, false);
    const nilai = Float64Array.from(this.dasar);
    const kerja = ruangKerjaBrandes(n, v.jumlahSisi);
    let dihitung = 0;
    for (let s = 0; s < n; s++) {
      const o = s * n;
      let kena = false;
      for (let i = 0; i < hilang.length && !kena; i += 2) {
        const dx = this.jarak[o + hilang[i]];
        if (dx >= 0 && this.jarak[o + hilang[i + 1]] === dx + 1) kena = true;
      }
      for (let i = 0; i < tambah.length && !kena; i += 2) {
        const dx = this.jarak[o + tambah[i]];
        const dy = this.jarak[o + tambah[i + 1]];
        if (dx >= 0 && (dy < 0 || dy >= dx + 1)) kena = true;
      }
      if (!kena) continue;
      dihitung++;
      for (let t = 0; t < n; t++) nilai[t] -= this.kontribusi[o + t];
      brandesSatuSumber(v, s, kerja, nilai);
    }
    return { nilai, sumberDihitung: dihitung };
  }
}

export interface UkuranKelompok {
  kelompok: number;
  /** Semua anggota yang menjadi titik di graf. */
  anggota: number;
  /** Anggota yang hubungan keluarnya diketahui (responden). */
  pengirim: number;
  sisiDalam: number;
  sisiKeLuar: number;
  /** Sebutan dari kelompok lain yang diterima anggota kelompok ini. */
  sebutanMasukDariLuar: number;
  /** Hubungan antaranggota ÷ (pengirim × (anggota − 1)). Sama dengan n(n − 1) bila semua anggota mengisi. */
  kerapatanDalam: number | null;
  /** Hubungan dari anggota ke kelompok lain ÷ pengirim. */
  keLuarPerAnggota: number | null;
  /** Indeks E-I Krackhardt & Stern (1988) dari hubungan yang dikirim anggota: (E − I) ÷ (E + I). */
  indeksEI: number | null;
}

/**
 * Ukuran per kelompok. `kelompok[i]` = indeks kelompok titik i, atau −1 bila tanpa kelompok
 * (hubungan ke titik tanpa kelompok dihitung ke luar).
 */
export function ukuranKelompok(g: Graf, kelompok: Int32Array, jumlahKelompok: number): UkuranKelompok[] {
  const anggota = new Int32Array(jumlahKelompok);
  const pengirim = new Int32Array(jumlahKelompok);
  const dalam = new Int32Array(jumlahKelompok);
  const luar = new Int32Array(jumlahKelompok);
  const masukLuar = new Int32Array(jumlahKelompok);
  for (let i = 0; i < g.n; i++) {
    const k = kelompok[i];
    if (k < 0) continue;
    anggota[k]++;
    if (g.pengirim[i]) pengirim[k]++;
  }
  for (let u = 0; u < g.n; u++) {
    const ku = kelompok[u];
    for (let e = g.keluarAwal[u]; e < g.keluarAwal[u + 1]; e++) {
      const kv = kelompok[g.keluar[e]];
      if (ku >= 0) {
        if (kv === ku) dalam[ku]++;
        else luar[ku]++;
      }
      if (ku >= 0 && kv >= 0 && kv !== ku) masukLuar[kv]++;
    }
  }
  const hasil: UkuranKelompok[] = [];
  for (let k = 0; k < jumlahKelompok; k++) {
    const mungkin = pengirim[k] * (anggota[k] - 1);
    const total = dalam[k] + luar[k];
    hasil.push({
      kelompok: k,
      anggota: anggota[k],
      pengirim: pengirim[k],
      sisiDalam: dalam[k],
      sisiKeLuar: luar[k],
      sebutanMasukDariLuar: masukLuar[k],
      kerapatanDalam: mungkin > 0 ? dalam[k] / mungkin : null,
      keLuarPerAnggota: pengirim[k] > 0 ? luar[k] / pengirim[k] : null,
      indeksEI: total > 0 ? indeksEI(luar[k], dalam[k]) : null,
    });
  }
  return hasil;
}

/** Indeks E-I Krackhardt & Stern (1988): (E − I) ÷ (E + I), −1 semua ke dalam, +1 semua ke luar. */
export function indeksEI(keLuar: number, keDalam: number): number {
  const t = keLuar + keDalam;
  return t ? (keLuar - keDalam) / t : 0;
}

/** Kerapatan keseluruhan: hubungan ÷ (pengirim × (n − 1)). */
export function kerapatan(g: Graf): number {
  let s = 0;
  for (let i = 0; i < g.n; i++) s += g.pengirim[i];
  const mungkin = s * (g.n - 1);
  return mungkin > 0 ? g.jumlahSisi / mungkin : 0;
}

/**
 * Porsi hubungan yang menghubungkan dua kelompok berbeda (hanya titik yang punya kelompok),
 * dengan acuan acak menurut ukuran kelompok: 1 − Σ nₖ(nₖ − 1) ÷ (N(N − 1)).
 */
export function porsiLintasKelompok(g: Graf, kelompok: Int32Array, jumlahKelompok: number): { porsi: number | null; acuanAcak: number | null; lintas: number; total: number } {
  let lintas = 0;
  let total = 0;
  for (let u = 0; u < g.n; u++) {
    const ku = kelompok[u];
    if (ku < 0) continue;
    for (let e = g.keluarAwal[u]; e < g.keluarAwal[u + 1]; e++) {
      const kv = kelompok[g.keluar[e]];
      if (kv < 0) continue;
      total++;
      if (kv !== ku) lintas++;
    }
  }
  const ukuran = new Array<number>(jumlahKelompok).fill(0);
  let N = 0;
  for (let i = 0; i < g.n; i++)
    if (kelompok[i] >= 0) {
      ukuran[kelompok[i]]++;
      N++;
    }
  const sama = ukuran.reduce((a, nk) => a + nk * (nk - 1), 0);
  return { porsi: total ? lintas / total : null, acuanAcak: N > 1 ? 1 - sama / (N * (N - 1)) : null, lintas, total };
}

/**
 * Timbal balik berbasis pasangan: pasangan yang saling menyebut ÷ pasangan yang terhubung.
 * `hanyaPengirim` = hanya pasangan yang kedua pihaknya mengisi (uji 4, kesepakatan dua pihak).
 */
export function timbalBalik(g: Graf, hanyaPengirim = false): { terhubung: number; saling: number; porsi: number | null } {
  const kunci = new Set<number>();
  for (let u = 0; u < g.n; u++) for (let e = g.keluarAwal[u]; e < g.keluarAwal[u + 1]; e++) kunci.add(u * g.n + g.keluar[e]);
  let terhubung = 0;
  let saling = 0;
  for (let u = 0; u < g.n; u++) {
    for (let e = g.keluarAwal[u]; e < g.keluarAwal[u + 1]; e++) {
      const v = g.keluar[e];
      if (hanyaPengirim && !(g.pengirim[u] && g.pengirim[v])) continue;
      const balik = kunci.has(v * g.n + u);
      if (balik) {
        if (u < v) {
          terhubung++;
          saling++;
        }
      } else terhubung++;
    }
  }
  return { terhubung, saling, porsi: terhubung ? saling / terhubung : null };
}

/** Sentralisasi Freeman dari derajat masuk: Σ(maks − xᵢ) ÷ (n − 1)². 0 = merata, 1 = bintang. */
export function sentralisasiDerajatMasuk(g: Graf): number {
  if (g.n < 2) return 0;
  const d = derajatMasuk(g);
  let maks = 0;
  for (let i = 0; i < g.n; i++) maks = Math.max(maks, d[i]);
  let s = 0;
  for (let i = 0; i < g.n; i++) s += maks - d[i];
  return s / ((g.n - 1) * (g.n - 1));
}

/** Sentralisasi Freeman dari betweenness ternormalisasi: Σ(maks − bᵢ) ÷ (n − 1). */
export function sentralisasiBetweenness(bNorm: ArrayLike<number>): number {
  const n = bNorm.length;
  if (n < 3) return 0;
  let maks = 0;
  for (let i = 0; i < n; i++) maks = Math.max(maks, bNorm[i]);
  let s = 0;
  for (let i = 0; i < n; i++) s += maks - bNorm[i];
  return s / (n - 1);
}

export interface HasilBerlapis {
  /** Pasangan berarah di Gabungan. */
  pasanganGabungan: number;
  /** Pasangan yang muncul di ≥ batas jaringan. */
  pasanganBerlapis: number;
  porsiBerlapis: number | null;
  /** Rincian: jumlah pasangan per banyaknya jaringan (indeks = jumlah jaringan). */
  perJumlahJaringan: number[];
}

/**
 * Hubungan berlapis (multipleksitas): pasangan Gabungan yang muncul di minimal `batas` jaringan.
 * Semua graf harus memakai ruang id yang sama.
 */
export function hubunganBerlapis(grafs: Graf[], batas: number): HasilBerlapis {
  const hitung = new Map<string, number>();
  for (const g of grafs) {
    for (let u = 0; u < g.n; u++) {
      for (let e = g.keluarAwal[u]; e < g.keluarAwal[u + 1]; e++) {
        const k = `${g.ids[u]}\u0000${g.ids[g.keluar[e]]}`;
        hitung.set(k, (hitung.get(k) ?? 0) + 1);
      }
    }
  }
  const per = new Array<number>(grafs.length + 1).fill(0);
  let berlapis = 0;
  for (const c of hitung.values()) {
    per[c]++;
    if (c >= batas) berlapis++;
  }
  return { pasanganGabungan: hitung.size, pasanganBerlapis: berlapis, porsiBerlapis: hitung.size ? berlapis / hitung.size : null, perJumlahJaringan: per };
}

/** Kemiripan dua jaringan (Jaccard atas pasangan berarah): 0 = tidak mirip, 1 = sama persis (uji 5). */
export function kemiripanJaringan(a: Set<string>, b: Set<string>): number {
  if (!a.size && !b.size) return 0;
  let irisan = 0;
  const [kecil, besar] = a.size <= b.size ? [a, b] : [b, a];
  for (const k of kecil) if (besar.has(k)) irisan++;
  return irisan / (a.size + b.size - irisan);
}
