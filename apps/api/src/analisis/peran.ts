/**
 * Peran per jaringan (MVP-E4) dan uji ketahanan jackknife (MVP-E2 uji 8).
 *
 * - Penghubung sentral: paling banyak dipilih (derajat masuk).
 * - Penjembatan batas: paling banyak rekan di divisi lain (masuk atau keluar).
 * - Perantara informasi: paling sering di jalur terpendek (betweenness berarah, Freeman 1977).
 * - Ketiganya = porsi teratas per jaringan (bawaan 10%), ditetapkan sebelum melihat data. Nilai 0 tidak pernah diberi peran.
 *   Bila nilai di batas sama, semua yang sama ikut masuk daftar (daftar, bukan peringkat).
 * - Pinggiran: paling banyak 2 rekan; hanya untuk yang mengisi dan bukan pegawai baru.
 * - Orang kunci (keputusan PO 29 Des 2026): betweenness 10% teratas per jaringan, diuji jackknife.
 * - Peran utama satu orang mengikuti urutan: penghubung sentral, penjembatan batas, perantara informasi, pinggiran.
 */
import type { Acak } from './acak';
import { sampelIndeks } from './acak';
import type { DasarGraf, Graf } from './graf';
import { bentukGraf, grafDariPasangan } from './graf';
import type { ModeData, Peran } from './tipe';
import { BATAS_INKREMENTAL, BetweennessInkremental, betweenness, derajatMasuk, rekanBerbeda } from './ukuran';

/** Indeks titik dengan nilai teratas: k = ⌈porsi × n⌉, ditambah yang nilainya sama dengan nilai ke-k. Nilai ≤ 0 dibuang. */
export function teratas(nilai: ArrayLike<number>, porsi: number): number[] {
  const n = nilai.length;
  if (!n) return [];
  const k = Math.max(1, Math.ceil(porsi * n - 1e-9));
  const urut = Array.from({ length: n }, (_, i) => i).sort((a, b) => nilai[b] - nilai[a] || a - b);
  const batas = nilai[urut[Math.min(k, n) - 1]];
  const eps = 1e-12;
  return urut.filter((i, pos) => nilai[i] > eps && (pos < k || Math.abs(nilai[i] - batas) <= eps));
}

/** Jumlah rekan berbeda di kelompok lain (masuk atau keluar). Titik tanpa kelompok tidak dihitung. */
export function skorPenjembatan(g: Graf, kelompok: Int32Array): Int32Array {
  const hasil = new Int32Array(g.n);
  const tanda = new Int32Array(g.n).fill(-1);
  for (let u = 0; u < g.n; u++) {
    const ku = kelompok[u];
    if (ku < 0) continue;
    let c = 0;
    const cek = (v: number) => {
      const kv = kelompok[v];
      if (kv >= 0 && kv !== ku && tanda[v] !== u) {
        tanda[v] = u;
        c++;
      }
    };
    for (let k = g.keluarAwal[u]; k < g.keluarAwal[u + 1]; k++) cek(g.keluar[k]);
    for (let k = g.masukAwal[u]; k < g.masukAwal[u + 1]; k++) cek(g.masuk[k]);
    hasil[u] = c;
  }
  return hasil;
}

export interface DaftarPeran {
  penghubungSentral: number[];
  penjembatanBatas: number[];
  perantaraInformasi: number[];
  pinggiran: number[];
  /** Sama dengan daftar perantara informasi sebelum peran utama ditetapkan. */
  orangKunci: number[];
  /** Peran utama per titik (null = tanpa peran). */
  peranUtama: (Peran | null)[];
}

export interface NilaiPeran {
  derajatMasuk: Int32Array;
  penjembatan: Int32Array;
  betweenness: Float64Array;
  rekan: Int32Array;
}

export function nilaiPeran(g: Graf, kelompok: Int32Array): NilaiPeran {
  return { derajatMasuk: derajatMasuk(g), penjembatan: skorPenjembatan(g, kelompok), betweenness: betweenness(g, { berarah: true }), rekan: rekanBerbeda(g) };
}

export function tetapkanPeran(g: Graf, nilai: NilaiPeran, porsi: number, opsi: { batasPinggiran: number; pegawaiBaru: (i: number) => boolean }): DaftarPeran {
  const S = teratas(nilai.derajatMasuk, porsi);
  const B = teratas(nilai.penjembatan, porsi);
  const P = teratas(nilai.betweenness, porsi);
  const peranUtama: (Peran | null)[] = new Array(g.n).fill(null);
  for (const i of P) peranUtama[i] = 'perantara_informasi';
  for (const i of B) peranUtama[i] = 'penjembatan_batas';
  for (const i of S) peranUtama[i] = 'penghubung_sentral';
  const G: number[] = [];
  for (let i = 0; i < g.n; i++) {
    if (peranUtama[i] || !g.pengirim[i] || opsi.pegawaiBaru(i)) continue;
    if (nilai.rekan[i] <= opsi.batasPinggiran) {
      peranUtama[i] = 'pinggiran';
      G.push(i);
    }
  }
  return { penghubungSentral: S, penjembatanBatas: B, perantaraInformasi: P, pinggiran: G, orangKunci: P, peranUtama };
}

/**
 * Jumlah putaran jackknife: semua responden, dibatasi `maksPutaran` (0 = tanpa batas) dan anggaran kerja
 * (`ukuranGraf` = titik × hubungan), minimal 30 putaran agar porsi bertahan tetap bermakna.
 */
export function jumlahPutaranJackknife(responden: number, maksPutaran: number, anggaranKerja: number, ukuranGraf: number): number {
  let maks = maksPutaran > 0 ? maksPutaran : responden;
  if (anggaranKerja > 0 && ukuranGraf > 0) maks = Math.min(maks, Math.max(30, Math.floor(anggaranKerja / ukuranGraf)));
  return Math.min(responden, maks);
}

export interface HasilJackknife {
  putaran: number;
  /** true bila putaran diambil sebagai sampel (responden lebih banyak dari batas putaran). */
  sampel: boolean;
  /** Porsi putaran (0–1) tiap orang tetap di daftar, per daftar. Kunci = id orang. */
  orangKunci: Map<string, number>;
  penghubungSentral: Map<string, number>;
  penjembatanBatas: Map<string, number>;
}

/** Graf dasar dengan semua sisi yang menyentuh titik `i` dibuang (titik tetap ada, indeks tidak berubah). */
function isolasi(g: Graf, i: number): Graf {
  const pasangan: number[] = [];
  for (let u = 0; u < g.n; u++) {
    if (u === i) continue;
    for (let k = g.keluarAwal[u]; k < g.keluarAwal[u + 1]; k++) if (g.keluar[k] !== i) pasangan.push(u, g.keluar[k]);
  }
  return grafDariPasangan(g.n, g.ids, Int32Array.from(pasangan), g.pengirim);
}

/** `teratas` tanpa satu indeks (titik yang dikeluarkan pada mode responden lengkap). */
function teratasKecuali(nilai: ArrayLike<number>, porsi: number, kecuali: number): number[] {
  if (kecuali < 0) return teratas(nilai, porsi);
  const peta: number[] = [];
  const isi: number[] = [];
  for (let i = 0; i < nilai.length; i++) {
    if (i === kecuali) continue;
    peta.push(i);
    isi.push(nilai[i]);
  }
  return teratas(isi, porsi).map((j) => peta[j]);
}

/**
 * Jackknife: hitung ulang daftar tanpa satu responden (jawabannya dianggap tidak ada; pada mode responden lengkap
 * orangnya ikut keluar), lalu catat berapa porsi putaran setiap nama di daftar asal tetap bertahan.
 * Betweenness dihitung inkremental bila graf cukup kecil; hasilnya sama dengan menghitung ulang penuh.
 */
export function jackknife(
  dasar: DasarGraf,
  sisi: Int32Array,
  mode: ModeData,
  gDasar: Graf,
  kelompokUntuk: (g: Graf) => Int32Array,
  dasarPeran: { orangKunci: string[]; penghubungSentral: string[]; penjembatanBatas: string[] },
  porsi: number,
  batas: { maksPutaran: number; anggaranKerja: number },
  acak: Acak,
): HasilJackknife {
  const responden: number[] = [];
  for (let i = 0; i < dasar.ids.length; i++) if (dasar.lengkap[i]) responden.push(i);
  const maks = jumlahPutaranJackknife(responden.length, batas.maksPutaran, batas.anggaranKerja, gDasar.n * Math.max(1, gDasar.jumlahSisi));
  const pilih = maks < responden.length ? sampelIndeks(responden.length, maks, acak).map((k) => responden[k]) : responden;
  const hitung = {
    orangKunci: new Map<string, number>(dasarPeran.orangKunci.map((id) => [id, 0])),
    penghubungSentral: new Map<string, number>(dasarPeran.penghubungSentral.map((id) => [id, 0])),
    penjembatanBatas: new Map<string, number>(dasarPeran.penjembatanBatas.map((id) => [id, 0])),
  };
  const catat = (peta: Map<string, number>, g: Graf, daftar: number[]) => {
    for (const i of daftar) {
      const id = g.ids[i];
      const c = peta.get(id);
      if (c !== undefined) peta.set(id, c + 1);
    }
  };
  const indeksDasar = new Map(gDasar.ids.map((id, i) => [id, i]));
  const inkremental = pilih.length && gDasar.n <= BATAS_INKREMENTAL ? new BetweennessInkremental(gDasar) : null;
  for (const r of pilih) {
    const pusat = indeksDasar.get(dasar.ids[r]) ?? -1;
    // Responden lengkap: orangnya keluar dari graf; diganti titik terisolasi agar indeks tetap sama.
    const g = mode === 'responden_lengkap' ? (pusat >= 0 ? isolasi(gDasar, pusat) : gDasar) : bentukGraf(dasar, sisi, mode, new Set([r]));
    const kecuali = mode === 'responden_lengkap' ? pusat : -1;
    const kel = kelompokUntuk(g);
    const bet = inkremental && pusat >= 0 ? inkremental.mentahVarian(g, pusat).nilai : betweenness(g, { berarah: true, normalisasi: false });
    catat(hitung.orangKunci, g, teratasKecuali(bet, porsi, kecuali));
    catat(hitung.penghubungSentral, g, teratasKecuali(derajatMasuk(g), porsi, kecuali));
    catat(hitung.penjembatanBatas, g, teratasKecuali(skorPenjembatan(g, kel), porsi, kecuali));
  }
  const t = pilih.length;
  const bagi = (m: Map<string, number>) => new Map([...m].map(([id, c]) => [id, t ? c / t : 1]));
  return {
    putaran: t,
    sampel: pilih.length < responden.length,
    orangKunci: bagi(hitung.orangKunci),
    penghubungSentral: bagi(hitung.penghubungSentral),
    penjembatanBatas: bagi(hitung.penjembatanBatas),
  };
}
