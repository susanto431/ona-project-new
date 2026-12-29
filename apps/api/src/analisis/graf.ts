/**
 * Pembentukan graf dari pilihan rekan.
 *
 * - Satu jaringan = gabungan semua butir "rekan" dengan `network` yang sama (mis. KOL-1 + KOL-2).
 * - Hubungan = pasangan berarah unik "A memilih B" (papan E4); pilihan diri sendiri dibuang.
 * - Hanya jawaban responden berstatus `complete` yang dipakai. Jawaban sebagian diperlakukan sebagai tidak mengisi (E2).
 * - Tiga cara memperlakukan yang belum mengisi (E2 uji 11, E11 bagian A):
 *   `apa_adanya` (semua peserta jadi titik, hanya responden lengkap yang punya hubungan keluar),
 *   `imputasi_timbal_balik` (hubungan yang disebut pihak lain dianggap ada untuk yang belum mengisi),
 *   `responden_lengkap` (hanya responden lengkap dan hubungan di antara mereka).
 */
import type { DataGelombang, ModeData } from './tipe';

/** Graf berarah dalam bentuk CSR (larik awal + larik tetangga) agar cepat dan hemat memori. */
export interface Graf {
  n: number;
  /** id orang per indeks titik. */
  ids: string[];
  keluarAwal: Int32Array;
  keluar: Int32Array;
  masukAwal: Int32Array;
  masuk: Int32Array;
  /** 1 bila hubungan keluar titik ini diketahui (responden lengkap, atau semua titik setelah imputasi). */
  pengirim: Uint8Array;
  jumlahSisi: number;
}

export interface DasarJaringan {
  kunci: string;
  label: string;
  /** Pasangan berarah (u, v) berurutan di ruang indeks semua peserta. Sudah unik. */
  sisi: Int32Array;
}

/** Data yang sudah diindeks, dipakai ulang untuk semua mode dan putaran jackknife. */
export interface DasarGraf {
  ids: string[];
  indeks: Map<string, number>;
  /** 1 bila responden berstatus complete. */
  lengkap: Uint8Array;
  jaringan: DasarJaringan[];
  /** Jumlah pilihan yang dibuang karena rekan tidak dikenal atau memilih diri sendiri. */
  pilihanDibuang: number;
}

export function siapkanDasar(data: DataGelombang): DasarGraf {
  const ids = data.orang.map((o) => o.id);
  const indeks = new Map<string, number>();
  ids.forEach((id, i) => {
    if (indeks.has(id)) throw new Error(`Orang ganda di data gelombang: ${id}`);
    indeks.set(id, i);
  });
  const n = ids.length;
  const lengkap = new Uint8Array(n);
  data.orang.forEach((o, i) => {
    if (o.status === 'complete') lengkap[i] = 1;
  });

  const butirKeJaringan = new Map<string, { kunci: string; balik: boolean }>();
  const urutanJaringan: { kunci: string; label: string }[] = [];
  for (const b of data.butir) {
    if (b.kind && b.kind !== 'rekan') continue;
    butirKeJaringan.set(b.code, { kunci: b.network, balik: !!b.balikArah });
    if (!urutanJaringan.some((j) => j.kunci === b.network)) urutanJaringan.push({ kunci: b.network, label: b.networkLabel });
  }

  const himpunan = new Map<string, Set<number>>(urutanJaringan.map((j) => [j.kunci, new Set<number>()]));
  let dibuang = 0;
  for (const p of data.pilihan) {
    const jar = butirKeJaringan.get(p.itemCode);
    if (!jar) continue;
    const a = indeks.get(p.pemilihId);
    const b = indeks.get(p.rekanId);
    if (a === undefined || b === undefined || a === b) {
      dibuang++;
      continue;
    }
    if (!lengkap[a]) continue;
    const [u, v] = jar.balik ? [b, a] : [a, b];
    himpunan.get(jar.kunci)!.add(u * n + v);
  }

  const jaringan = urutanJaringan.map((j) => ({ kunci: j.kunci, label: j.label, sisi: kunciKeSisi(himpunan.get(j.kunci)!, n) }));
  return { ids, indeks, lengkap, jaringan, pilihanDibuang: dibuang };
}

function kunciKeSisi(kunci: Iterable<number>, n: number): Int32Array {
  const arr = Float64Array.from(kunci).sort();
  const sisi = new Int32Array(arr.length * 2);
  for (let i = 0; i < arr.length; i++) {
    sisi[2 * i] = Math.floor(arr[i] / n);
    sisi[2 * i + 1] = arr[i] % n;
  }
  return sisi;
}

/** Satukan beberapa jaringan menjadi satu (Gabungan): satu pasangan berarah dihitung satu hubungan. */
export function satukanSisi(daftar: Int32Array[], n: number): Int32Array {
  const kunci = new Set<number>();
  for (const s of daftar) for (let i = 0; i < s.length; i += 2) kunci.add(s[i] * n + s[i + 1]);
  return kunciKeSisi(kunci, n);
}

/**
 * Bentuk graf untuk satu jaringan dan satu mode data.
 * `tanpa` = indeks peserta (di ruang dasar) yang diperlakukan seolah tidak mengisi, dipakai jackknife dan uji 7.
 */
export function bentukGraf(dasar: DasarGraf, sisi: Int32Array, mode: ModeData, tanpa?: ReadonlySet<number>): Graf {
  const N = dasar.ids.length;
  const isi = new Uint8Array(N);
  for (let i = 0; i < N; i++) isi[i] = dasar.lengkap[i] && !(tanpa && tanpa.has(i)) ? 1 : 0;

  // Peta indeks dasar → indeks graf.
  const peta = new Int32Array(N).fill(-1);
  const asal: number[] = [];
  const ids: string[] = [];
  for (let i = 0; i < N; i++) {
    if (mode === 'responden_lengkap' && !isi[i]) continue;
    peta[i] = ids.length;
    asal.push(i);
    ids.push(dasar.ids[i]);
  }
  const n = ids.length;

  const pasangan: number[] = [];
  const ada = new Set<number>();
  for (let k = 0; k < sisi.length; k += 2) {
    const u0 = sisi[k];
    const v0 = sisi[k + 1];
    if (!isi[u0]) continue;
    const u = peta[u0];
    const v = peta[v0];
    if (u < 0 || v < 0) continue;
    pasangan.push(u, v);
    ada.add(u * n + v);
  }
  if (mode === 'imputasi_timbal_balik') {
    // Untuk yang belum mengisi: hubungan yang disebut pihak lain dianggap ada ke arah sebaliknya.
    const awal = pasangan.length;
    for (let k = 0; k < awal; k += 2) {
      const u = pasangan[k];
      const v = pasangan[k + 1];
      if (isi[asal[v]]) continue;
      const kunci = v * n + u;
      if (ada.has(kunci)) continue;
      ada.add(kunci);
      pasangan.push(v, u);
    }
  }

  const pengirim = new Uint8Array(n);
  for (let i = 0; i < n; i++) pengirim[i] = mode === 'apa_adanya' ? isi[asal[i]] : 1;
  return grafDariPasangan(n, ids, Int32Array.from(pasangan), pengirim);
}

/** Bangun CSR dari daftar pasangan (u, v) yang sudah unik. */
export function grafDariPasangan(n: number, ids: string[], pasangan: Int32Array, pengirim?: Uint8Array): Graf {
  const m = pasangan.length >> 1;
  const keluarAwal = new Int32Array(n + 1);
  const masukAwal = new Int32Array(n + 1);
  for (let k = 0; k < m; k++) {
    keluarAwal[pasangan[2 * k] + 1]++;
    masukAwal[pasangan[2 * k + 1] + 1]++;
  }
  for (let i = 0; i < n; i++) {
    keluarAwal[i + 1] += keluarAwal[i];
    masukAwal[i + 1] += masukAwal[i];
  }
  const keluar = new Int32Array(m);
  const masuk = new Int32Array(m);
  const posK = keluarAwal.slice(0, n);
  const posM = masukAwal.slice(0, n);
  for (let k = 0; k < m; k++) {
    const u = pasangan[2 * k];
    const v = pasangan[2 * k + 1];
    keluar[posK[u]++] = v;
    masuk[posM[v]++] = u;
  }
  return { n, ids, keluarAwal, keluar, masukAwal, masuk, pengirim: pengirim ?? new Uint8Array(n).fill(1), jumlahSisi: m };
}

/** Graf tak berarah: A–B terhubung bila A → B atau B → A. Disimpan sebagai graf berarah simetris. */
export function takBerarah(g: Graf): Graf {
  const n = g.n;
  const kunci = new Set<number>();
  const pasangan: number[] = [];
  for (let u = 0; u < n; u++) {
    for (let k = g.keluarAwal[u]; k < g.keluarAwal[u + 1]; k++) {
      const v = g.keluar[k];
      const a = Math.min(u, v);
      const b = Math.max(u, v);
      const kk = a * n + b;
      if (kunci.has(kk)) continue;
      kunci.add(kk);
      pasangan.push(a, b, b, a);
    }
  }
  return grafDariPasangan(n, g.ids, Int32Array.from(pasangan), g.pengirim);
}

/** Kunci pasangan berarah unik di ruang id (untuk membandingkan graf beda mode/jaringan). */
export function kunciSisi(g: Graf): Set<string> {
  const s = new Set<string>();
  for (let u = 0; u < g.n; u++) for (let k = g.keluarAwal[u]; k < g.keluarAwal[u + 1]; k++) s.add(`${g.ids[u]}\u0000${g.ids[g.keluar[k]]}`);
  return s;
}
