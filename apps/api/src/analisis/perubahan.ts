/**
 * Uji perubahan antargelombang (MVP-E15 Layar 2, keputusan PO no. 10): dihitung sekali saat hasil gelombang ukur ulang
 * diterbitkan (E6), lalu disimpan di salinan terbit. Modul murni dan deterministik (tanpa database).
 *
 * Dua jenis angka per ukuran:
 * 1. Angka semua yang mengisi di tiap gelombang, dengan definisi yang sama dengan angka terbit (mesin.ts). Dipakai untuk
 *    temuan lama yang tidak terbit lagi (definisi temuan lama diterapkan ke gelombang baru) dan untuk jaringan yang
 *    pertanyaannya diubah (kedua gelombang dihitung ulang hanya dengan pertanyaan yang sama persis).
 * 2. Uji permutasi berpasangan pada orang yang mengisi lengkap di KEDUA gelombang (papan E15: pegawai baru dan yang keluar
 *    tidak dihitung sebagai perubahan). Graf dibatasi pada orang-orang itu saja. Setiap putaran, label gelombang setiap
 *    orang ditukar atau tidak secara acak (peluang ½): seluruh jawaban dan keanggotaan unitnya di gelombang lama dan baru
 *    bertukar tempat. Selisih yang lebih besar daripada hampir semua selisih hasil pengacakan = berubah nyata.
 *    - p dua sisi = (1 + putaran dengan |selisih| ≥ |selisih amatan|) ÷ (1 + putaran) (Phipson & Smyth 2010).
 *    - Koreksi Benjamini–Hochberg (tingkat temuan keliru E11): satu keluarga untuk semua temuan lama, satu keluarga per
 *      jaringan untuk divisi ("dikoreksi karena 6 divisi diuji sekaligus").
 *    - Seed tetap (parameter `seed` gelombang baru, aliran "uji-perubahan"); urutan orang menurut kode pegawai lalu id,
 *      jadi hasil sama persis untuk data yang sama dan tidak bergantung pada UUID atau urutan baris.
 * Status:
 * - `berubah_nyata`: q ≤ tingkat temuan keliru dan arahnya sama dengan arah angka semua yang mengisi;
 * - `tidak_berubah_nyata` (layar: "Belum berubah nyata"): belum lolos uji, berapa pun selisihnya;
 * - `belum_bisa_disimpulkan`: kelompok yang mengisi di kedua gelombang di bawah ukuran kelompok minimal, angka tidak bisa
 *   dihitung, atau arah pada orang yang sama berlawanan dengan arah angka semua yang mengisi;
 * - `tidak_dapat_dibandingkan`: jaringan tanpa satu pun pertanyaan yang sama persis.
 * Keluaran hanya memuat id unit (divisi, departemen, nama cabang) dan kode temuan, tanpa id orang.
 */
import { buatAcak, turunanSeed } from './acak';
import type { DasarGraf, Graf } from './graf';
import { bentukGraf, grafDariPasangan, siapkanDasar } from './graf';
import type { JenisHipotesis } from './mesin';
import { kanonkanData } from './mesin';
import type { ParameterAnalisis } from './parameter';
import { skorPenjembatan, teratas } from './peran';
import { rasioKeterhubungan } from './pola';
import { benjaminiHochberg, median } from './statistik';
import type { DataGelombang, ModeData } from './tipe';
import { derajatMasuk, kerapatan, ukuranKelompok } from './ukuran';

export const VERSI_UJI_PERUBAHAN = '1.0';
/**
 * Putaran pengacakan (papan E15: 1.000). Waktu hitung untuk 1.000 orang × 3 jaringan diukur di test/uji-perubahan.spec.ts
 * (jauh di bawah satu detik), jadi jumlah putaran tidak perlu dikurangi untuk batas 30 detik Terbitkan di Vercel.
 */
export const PUTARAN_UJI_PERUBAHAN = 1000;

export type StatusPerubahan = 'berubah_nyata' | 'tidak_berubah_nyata' | 'belum_bisa_disimpulkan' | 'tidak_dapat_dibandingkan';
export type AlasanBelumSimpul = 'orang_sedikit' | 'tidak_terhitung' | 'arah_berbeda';
export type ArahPerbaikan = 'naik' | 'turun';

export interface HasilBanding {
  status: StatusPerubahan;
  alasan: AlasanBelumSimpul | null;
  /** Angka semua yang mengisi di tiap gelombang (definisi angka terbit). */
  lama: number | null;
  baru: number | null;
  /** Pembanding ukuran (median divisi, porsi pegawai, cabang lain, pola acak). */
  pembandingLama: number | null;
  pembandingBaru: number | null;
  /** Selisih pada orang yang mengisi di kedua gelombang (baru − lama). */
  selisihUji: number | null;
  /** Putaran pengacakan dengan selisih sebesar ini atau lebih (dua sisi). */
  lebihEkstrem: number | null;
  p: number | null;
  q: number | null;
}

export interface BandingTemuanLama extends HasilBanding {
  kode: string;
  kunciHipotesis: string;
  jenis: JenisHipotesis;
  jaringan: string;
  /** id unit (divisi/departemen) atau "cabang:<nama>". */
  kelompok: string[];
  /** Arah yang memperbaiki pola temuan (mis. silo: hubungan ke luar naik). */
  arahPerbaikan: ArahPerbaikan;
}

export type StatusJaringanUji = 'sama' | 'dihitung_ulang' | 'tidak_dapat_dibandingkan';

export interface HasilUjiPerubahan {
  versi: string;
  metode: 'permutasi_berpasangan';
  putaran: number;
  seed: number;
  alfa: number;
  kelompokMinimal: number;
  /** Orang yang mengisi lengkap di kedua gelombang. */
  orangKeduaGelombang: number;
  /** Per divisi (menurut divisi di gelombang baru). */
  orangKeduaGelombangPerDivisi: Record<string, number>;
  jaringan: { kunci: string; status: StatusJaringanUji; butirSama: string[] }[];
  temuan: BandingTemuanLama[];
  divisi: { jaringan: string; baris: ({ divisiId: string } & HasilBanding)[] }[];
}

export interface MasukanUjiPerubahan {
  lama: DataGelombang;
  baru: DataGelombang;
  parameterLama: ParameterAnalisis;
  parameterBaru: ParameterAnalisis;
  /** Jaringan menurut kedua kuesioner: status dan kode butir yang sama persis (teks, jaringan, jenis). */
  jaringan: { kunci: string; status: 'sama' | 'diubah' | 'baru' | 'dihapus'; butirSama: string[] }[];
  /** Temuan yang terbit di gelombang lama (kode + kunci hipotesis dari salinan terbit). */
  temuan: { kode: string; kunciHipotesis: string }[];
  putaran?: number;
}

const MODE: Record<ParameterAnalisis['metodeDataHilang'], ModeData> = { imp: 'apa_adanya', lengkap: 'responden_lengkap', imp1: 'imputasi_timbal_balik' };
const banding = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const EPS = 1e-12;

const JENIS: Record<string, { jenis: JenisHipotesis; arah: ArahPerbaikan }> = {
  silo: { jenis: 'silo', arah: 'naik' },
  penyaring: { jenis: 'penyaring_ke_luar', arah: 'naik' },
  pusat: { jenis: 'pusat_informasi', arah: 'turun' },
  terasing: { jenis: 'keterasingan', arah: 'turun' },
  sedikit: { jenis: 'sedikit_orang', arah: 'turun' },
  cabang: { jenis: 'kurang_terhubung', arah: 'naik' },
};

/** Urai kunci hipotesis ("silo:informasi:<divisiId>", "sedikit:kolaborasi:<A>:<B>", "cabang:dukungan:<nama>"). */
export function uraiKunciHipotesis(kunci: string): { jenis: JenisHipotesis; arahPerbaikan: ArahPerbaikan; jaringan: string; kelompok: string[] } | null {
  const [awal, jaringan, ...sisa] = kunci.split(':');
  const j = JENIS[awal];
  if (!j || !jaringan || !sisa.length) return null;
  const kelompok = j.jenis === 'kurang_terhubung' ? [`cabang:${sisa.join(':')}`] : j.jenis === 'sedikit_orang' ? sisa.slice(0, 2) : [sisa[0]];
  if (j.jenis === 'sedikit_orang' && kelompok.length < 2) return null;
  return { jenis: j.jenis, arahPerbaikan: j.arah, jaringan, kelompok };
}

// ---------------------------------------------------------------- gelombang (semua yang mengisi)

interface Gelombang {
  data: DataGelombang;
  p: ParameterAnalisis;
  dasar: DasarGraf;
  graf: Map<string, Graf>;
  divisiIds: string[];
  divisiIdx: Map<string, number>;
  cabang: string[];
  cabangIdx: Map<string, number>;
  orang: Map<string, DataGelombang['orang'][number]>;
  unit: Map<string, DataGelombang['unit'][number]>;
}

function siapkanGelombang(masuk: DataGelombang, p: ParameterAnalisis, butirSama: Map<string, Set<string>>): Gelombang {
  const kanon = kanonkanData(masuk);
  const data: DataGelombang = {
    ...kanon,
    butir: kanon.butir.filter((b) => (!b.kind || b.kind === 'rekan') && butirSama.get(b.network)?.has(b.code)),
  };
  const dasar = siapkanDasar(data);
  const mode = MODE[p.metodeDataHilang];
  const graf = new Map(dasar.jaringan.map((j) => [j.kunci, bentukGraf(dasar, j.sisi, mode)]));
  const divisiIds = data.unit
    .filter((u) => u.jenis === 'division')
    .sort((a, b) => a.nama.localeCompare(b.nama, 'id'))
    .map((u) => u.id);
  const cabang = [...new Set(data.orang.map((o) => o.cabang).filter((c): c is string => !!c))].sort((a, b) => a.localeCompare(b, 'id'));
  return {
    data,
    p,
    dasar,
    graf,
    divisiIds,
    divisiIdx: new Map(divisiIds.map((id, i) => [id, i])),
    cabang,
    cabangIdx: new Map(cabang.map((c, i) => [c, i])),
    orang: new Map(data.orang.map((o) => [o.id, o])),
    unit: new Map(data.unit.map((u) => [u.id, u])),
  };
}

function kelompokDiv(w: Gelombang, g: Graf): Int32Array {
  const k = new Int32Array(g.n);
  for (let i = 0; i < g.n; i++) {
    const d = w.orang.get(g.ids[i])?.divisiId;
    k[i] = d ? (w.divisiIdx.get(d) ?? -1) : -1;
  }
  return k;
}

function kelompokCab(w: Gelombang, g: Graf): Int32Array {
  const k = new Int32Array(g.n);
  for (let i = 0; i < g.n; i++) {
    const c = w.orang.get(g.ids[i])?.cabang;
    k[i] = c ? (w.cabangIdx.get(c) ?? -1) : -1;
  }
  return k;
}

type Nilai = { nilai: number | null; pembanding: number | null };
const KOSONG: Nilai = { nilai: null, pembanding: null };

/** Hubungan ke luar per anggota satu divisi + median semua divisi (sama dengan analisisSilo). */
function nilaiKeLuar(w: Gelombang, jaringan: string, divisiId: string): Nilai {
  const g = w.graf.get(jaringan);
  const k = w.divisiIdx.get(divisiId);
  if (!g || k === undefined) return KOSONG;
  const u = ukuranKelompok(g, kelompokDiv(w, g), w.divisiIds.length);
  const ada = u.map((x) => x.keLuarPerAnggota).filter((x): x is number => x !== null);
  return { nilai: u[k].keLuarPerAnggota, pembanding: ada.length ? median(ada) : null };
}

/** Porsi sebutan lintas divisi yang mengarah ke divisi ini + porsi pegawainya (analisisPusatInformasi). */
function nilaiPusat(w: Gelombang, jaringan: string, divisiId: string): Nilai {
  const g = w.graf.get(jaringan);
  const k = w.divisiIdx.get(divisiId);
  if (!g || k === undefined) return KOSONG;
  const u = ukuranKelompok(g, kelompokDiv(w, g), w.divisiIds.length);
  const total = u.reduce((a, x) => a + x.sebutanMasukDariLuar, 0);
  const anggota = u.reduce((a, x) => a + x.anggota, 0);
  return { nilai: total ? u[k].sebutanMasukDariLuar / total : null, pembanding: anggota ? u[k].anggota / anggota : null };
}

/** Rata-rata sebutan dari luar cabang per anggota + rata-rata cabang lain (rasioKeterhubungan). */
function nilaiCabang(w: Gelombang, jaringan: string, cabang: string): Nilai {
  const g = w.graf.get(jaringan);
  const k = w.cabangIdx.get(cabang);
  if (!g || k === undefined || w.cabang.length < 2) return KOSONG;
  const r = rasioKeterhubungan(ukuranKelompok(g, kelompokCab(w, g), w.cabang.length))[k];
  return { nilai: r.rata, pembanding: r.lain };
}

/** Porsi anggota (bukan pegawai baru) tanpa sebutan masuk + peluang di pola acak (analisisKeterasingan). */
function nilaiTerasing(w: Gelombang, jaringan: string, divisiId: string): Nilai {
  const g = w.graf.get(jaringan);
  if (!g || !w.divisiIdx.has(divisiId)) return KOSONG;
  const masuk = derajatMasuk(g);
  let pengirim = 0;
  for (let i = 0; i < g.n; i++) pengirim += g.pengirim[i];
  const peluang = Math.pow(1 - kerapatan(g), Math.max(0, pengirim - 1));
  let dihitung = 0;
  let tanpa = 0;
  for (let i = 0; i < g.n; i++) {
    const o = w.orang.get(g.ids[i]);
    if (!o || o.divisiId !== divisiId || pegawaiBaru(o, w.p)) continue;
    dihitung++;
    if (masuk[i] === 0) tanpa++;
  }
  return { nilai: dihitung ? tanpa / dihitung : null, pembanding: peluang };
}

const pegawaiBaru = (o: DataGelombang['orang'][number], p: ParameterAnalisis) =>
  o.masaKerjaBulan !== null && o.masaKerjaBulan !== undefined && o.masaKerjaBulan < p.batasPegawaiBaruBulan;

/** Apakah hubungan (divisi/departemen kedua ujung) termasuk pasangan unit {A, B} menurut aturan analisisSedikitOrang. */
function masukPasangan(du: string | null, dv: string | null, pu: string | null, pv: string | null, a: string, b: string): boolean {
  const cocok = (x: string | null, y: string | null) => !!x && !!y && ((x === a && y === b) || (x === b && y === a));
  if (du && dv && du !== dv && (cocok(du, dv) || cocok(pu, dv) || cocok(du, pv))) return true;
  return !!pu && !!pv && pu !== pv && cocok(pu, pv);
}

/** Cakupan k orang dengan sentuhan terbanyak (kandidat opsional), pemecah seri indeks titik. */
function cakupan(ujungA: ArrayLike<number>, ujungB: ArrayLike<number>, m: number, k: number, hitung: Int32Array, kandidat: Uint8Array | null, sentuh: number[]): number | null {
  if (!m) return null;
  sentuh.length = 0;
  const catat = (x: number) => {
    if (kandidat && !kandidat[x]) return;
    if (hitung[x] === 0) sentuh.push(x);
    hitung[x]++;
  };
  for (let e = 0; e < m; e++) {
    catat(ujungA[e]);
    catat(ujungB[e]);
  }
  const pilih: number[] = [];
  for (let t = 0; t < k; t++) {
    let terbaik = -1;
    for (const x of sentuh) {
      if (pilih.includes(x)) continue;
      if (terbaik < 0 || hitung[x] > hitung[terbaik] || (hitung[x] === hitung[terbaik] && x < terbaik)) terbaik = x;
    }
    if (terbaik < 0) break;
    pilih.push(terbaik);
  }
  for (const x of sentuh) hitung[x] = 0;
  let lewat = 0;
  for (let e = 0; e < m; e++) if (pilih.includes(ujungA[e]) || pilih.includes(ujungB[e])) lewat++;
  return lewat / m;
}

/** Porsi hubungan antardua unit yang melewati ≤ batasSedikitOrang penjembatan batas (analisisSedikitOrang tahap 1). */
function nilaiSedikit(w: Gelombang, jaringan: string, a: string, b: string): Nilai {
  const g = w.graf.get(jaringan);
  if (!g) return KOSONG;
  const kelDiv = kelompokDiv(w, g);
  const penjembatan = new Uint8Array(g.n);
  for (const i of teratas(skorPenjembatan(g, kelDiv), w.p.batasPeran)) penjembatan[i] = 1;
  const ujungA: number[] = [];
  const ujungB: number[] = [];
  const div = g.ids.map((id) => w.orang.get(id)?.divisiId ?? null);
  const dep = g.ids.map((id) => w.orang.get(id)?.departemenId ?? null);
  for (let u = 0; u < g.n; u++) {
    for (let e = g.keluarAwal[u]; e < g.keluarAwal[u + 1]; e++) {
      const v = g.keluar[e];
      const du = div[u];
      const dv = div[v];
      const pu = dep[u];
      const pv = dep[v];
      if (!masukPasangan(du, dv, pu, pv, a, b)) continue;
      const uDiA = du === a || pu === a;
      ujungA.push(uDiA ? u : v);
      ujungB.push(uDiA ? v : u);
    }
  }
  return { nilai: cakupan(ujungA, ujungB, ujungA.length, w.p.batasSedikitOrang, new Int32Array(g.n), penjembatan, []), pembanding: null };
}

// ---------------------------------------------------------------- panel (orang yang mengisi di kedua gelombang)

interface PanelGelombang {
  graf: Map<string, Graf>;
  divisi: (string | null)[];
  departemen: (string | null)[];
  cabang: (string | null)[];
  baru: Uint8Array;
}

function panelGelombang(w: Gelombang, panel: string[]): PanelGelombang {
  const idx = new Map(panel.map((id, i) => [id, i]));
  const n = panel.length;
  const graf = new Map<string, Graf>();
  for (const j of w.dasar.jaringan) {
    const pasangan: number[] = [];
    for (let k = 0; k < j.sisi.length; k += 2) {
      const u = idx.get(w.dasar.ids[j.sisi[k]]);
      const v = idx.get(w.dasar.ids[j.sisi[k + 1]]);
      if (u === undefined || v === undefined) continue;
      pasangan.push(u, v);
    }
    graf.set(j.kunci, grafDariPasangan(n, panel, Int32Array.from(pasangan)));
  }
  const o = panel.map((id) => w.orang.get(id)!);
  return {
    graf,
    divisi: o.map((x) => x.divisiId ?? null),
    departemen: o.map((x) => x.departemenId ?? null),
    cabang: o.map((x) => x.cabang ?? null),
    baru: Uint8Array.from(o.map((x) => (pegawaiBaru(x, w.p) ? 1 : 0))),
  };
}

/** Sumbangan tiap orang ke ukuran rasio Σa ÷ Σb di satu gelombang, plus ukuran kelompok fokus. */
type Sumbangan = { a: Float64Array; b: Float64Array; fokus: number };

function sumbangan(pg: PanelGelombang, jaringan: string, jenis: JenisHipotesis | 'divisi', kelompok: string[]): Sumbangan | null {
  const g = pg.graf.get(jaringan);
  if (!g) return null;
  const n = g.n;
  const a = new Float64Array(n);
  const b = new Float64Array(n);
  let fokus = 0;
  const D = kelompok[0];
  if (jenis === 'divisi' || jenis === 'silo' || jenis === 'penyaring_ke_luar') {
    for (let u = 0; u < n; u++) {
      if (pg.divisi[u] !== D) continue;
      fokus++;
      b[u] = 1;
      for (let e = g.keluarAwal[u]; e < g.keluarAwal[u + 1]; e++) if (pg.divisi[g.keluar[e]] !== D) a[u]++;
    }
  } else if (jenis === 'pusat_informasi') {
    for (let u = 0; u < n; u++) {
      if (pg.divisi[u] === D) fokus++;
      const du = pg.divisi[u];
      if (!du) continue;
      for (let e = g.keluarAwal[u]; e < g.keluarAwal[u + 1]; e++) {
        const dv = pg.divisi[g.keluar[e]];
        if (!dv || dv === du) continue;
        b[u]++;
        if (dv === D) a[u]++;
      }
    }
  } else if (jenis === 'kurang_terhubung') {
    const C = D.slice('cabang:'.length);
    for (let u = 0; u < n; u++) {
      const cu = pg.cabang[u];
      if (cu === C) {
        fokus++;
        b[u] = 1;
        continue;
      }
      if (!cu) continue;
      for (let e = g.keluarAwal[u]; e < g.keluarAwal[u + 1]; e++) if (pg.cabang[g.keluar[e]] === C) a[u]++;
    }
  } else if (jenis === 'keterasingan') {
    const masuk = derajatMasuk(g);
    for (let u = 0; u < n; u++) {
      if (pg.divisi[u] !== D || pg.baru[u]) continue;
      fokus++;
      b[u] = 1;
      if (masuk[u] === 0) a[u] = 1;
    }
  } else return null;
  return { a, b, fokus };
}

/** Hubungan antardua unit per pengirim (ujung di unit A, ujung di unit B), untuk uji "bertumpu pada sedikit orang". */
type SisiPasangan = { awal: Int32Array; ujungA: Int32Array; ujungB: Int32Array };

function sisiPasangan(pg: PanelGelombang, jaringan: string, a: string, b: string): SisiPasangan | null {
  const g = pg.graf.get(jaringan);
  if (!g) return null;
  const awal = new Int32Array(g.n + 1);
  const ua: number[] = [];
  const ub: number[] = [];
  for (let u = 0; u < g.n; u++) {
    for (let e = g.keluarAwal[u]; e < g.keluarAwal[u + 1]; e++) {
      const v = g.keluar[e];
      if (!masukPasangan(pg.divisi[u], pg.divisi[v], pg.departemen[u], pg.departemen[v], a, b)) continue;
      const uDiA = pg.divisi[u] === a || pg.departemen[u] === a;
      ua.push(uDiA ? u : v);
      ub.push(uDiA ? v : u);
    }
    awal[u + 1] = ua.length;
  }
  return { awal, ujungA: Int32Array.from(ua), ujungB: Int32Array.from(ub) };
}

// ---------------------------------------------------------------- pengacakan

interface Pengacakan {
  n: number;
  putaran: number;
  /** tukar[r × n + i] = 1 bila label gelombang orang i ditukar di putaran r. */
  tukar: Uint8Array;
}

type Uji = { selisih: number; lebihEkstrem: number; p: number } | null;

function hitungPValue(amatan: number, sebaran: (r: number) => number | null, P: Pengacakan): Uji {
  const batas = Math.abs(amatan) - EPS * Math.max(1, Math.abs(amatan));
  let c = 0;
  for (let r = 0; r < P.putaran; r++) {
    const d = sebaran(r);
    if (d !== null && Math.abs(d) >= batas) c++;
  }
  return { selisih: amatan, lebihEkstrem: c, p: (1 + c) / (1 + P.putaran) };
}

function ujiRasio(s1: Sumbangan, s2: Sumbangan, P: Pengacakan): Uji {
  let A1 = 0;
  let B1 = 0;
  let A2 = 0;
  let B2 = 0;
  const aktif: number[] = [];
  for (let i = 0; i < P.n; i++) {
    A1 += s1.a[i];
    B1 += s1.b[i];
    A2 += s2.a[i];
    B2 += s2.b[i];
    if (s1.a[i] || s1.b[i] || s2.a[i] || s2.b[i]) aktif.push(i);
  }
  if (B1 <= 0 || B2 <= 0) return null;
  const amatan = A2 / B2 - A1 / B1;
  const da = Float64Array.from(aktif, (i) => s2.a[i] - s1.a[i]);
  const db = Float64Array.from(aktif, (i) => s2.b[i] - s1.b[i]);
  return hitungPValue(
    amatan,
    (r) => {
      const o = r * P.n;
      let dA = 0;
      let dB = 0;
      for (let k = 0; k < aktif.length; k++) {
        if (!P.tukar[o + aktif[k]]) continue;
        dA += da[k];
        dB += db[k];
      }
      const b1 = B1 + dB;
      const b2 = B2 - dB;
      if (b1 <= 0 || b2 <= 0) return null;
      return (A2 - dA) / b2 - (A1 + dA) / b1;
    },
    P,
  );
}

function ujiSedikit(s1: SisiPasangan, s2: SisiPasangan, k: number, P: Pengacakan): Uji {
  const hitung = new Int32Array(P.n);
  const sentuh: number[] = [];
  const c1 = cakupan(s1.ujungA, s1.ujungB, s1.ujungA.length, k, hitung, null, sentuh);
  const c2 = cakupan(s2.ujungA, s2.ujungB, s2.ujungA.length, k, hitung, null, sentuh);
  if (c1 === null || c2 === null) return null;
  const maks = s1.ujungA.length + s2.ujungA.length;
  const a1 = new Int32Array(maks);
  const b1 = new Int32Array(maks);
  const a2 = new Int32Array(maks);
  const b2 = new Int32Array(maks);
  return hitungPValue(
    c2 - c1,
    (r) => {
      const o = r * P.n;
      let m1 = 0;
      let m2 = 0;
      for (let i = 0; i < P.n; i++) {
        const t = P.tukar[o + i];
        const [x, y] = t ? [s2, s1] : [s1, s2];
        for (let e = x.awal[i]; e < x.awal[i + 1]; e++) {
          a1[m1] = x.ujungA[e];
          b1[m1++] = x.ujungB[e];
        }
        for (let e = y.awal[i]; e < y.awal[i + 1]; e++) {
          a2[m2] = y.ujungA[e];
          b2[m2++] = y.ujungB[e];
        }
      }
      const d1 = cakupan(a1, b1, m1, k, hitung, null, sentuh);
      const d2 = cakupan(a2, b2, m2, k, hitung, null, sentuh);
      return d1 === null || d2 === null ? null : d2 - d1;
    },
    P,
  );
}

// ---------------------------------------------------------------- utama

const tandaArah = (x: number | null) => (x === null || Math.abs(x) < 1e-9 ? 0 : Math.sign(x));

/**
 * Hitung uji perubahan untuk temuan lama dan per divisi per jaringan yang bisa dibandingkan.
 * Deterministik: masukan yang sama (dalam urutan apa pun) menghasilkan keluaran yang sama persis.
 */
export function ujiPerubahan(m: MasukanUjiPerubahan): HasilUjiPerubahan {
  const putaran = m.putaran ?? PUTARAN_UJI_PERUBAHAN;
  const pb = m.parameterBaru;
  const minimal = pb.kelompokMinimal;
  const alfa = pb.tingkatTemuanKeliru;

  // Jaringan yang bisa dibandingkan dan butir yang sama persis.
  const butirLama = new Set(m.lama.butir.map((b) => b.code));
  const butirBaru = new Set(m.baru.butir.map((b) => b.code));
  const jaringan = [...m.jaringan]
    .sort((a, b) => banding(a.kunci, b.kunci))
    .map((j) => {
      const sama = [...new Set(j.butirSama)].filter((c) => butirLama.has(c) && butirBaru.has(c)).sort(banding);
      const status: StatusJaringanUji = !sama.length || j.status === 'baru' || j.status === 'dihapus' ? 'tidak_dapat_dibandingkan' : j.status === 'sama' ? 'sama' : 'dihitung_ulang';
      return { kunci: j.kunci, status, butirSama: status === 'tidak_dapat_dibandingkan' ? [] : sama };
    });
  const bisa = new Map(jaringan.filter((j) => j.status !== 'tidak_dapat_dibandingkan').map((j) => [j.kunci, new Set(j.butirSama)]));

  const L = siapkanGelombang(m.lama, m.parameterLama, bisa);
  const B = siapkanGelombang(m.baru, pb, bisa);

  // Panel: lengkap di kedua gelombang, urut kode pegawai (gelombang baru) lalu id.
  const panel = B.data.orang
    .filter((o) => o.status === 'complete' && L.orang.get(o.id)?.status === 'complete')
    .sort((a, b) => banding(a.kode ?? '', b.kode ?? '') || banding(a.id, b.id))
    .map((o) => o.id);
  const n = panel.length;
  const pl = panelGelombang(L, panel);
  const pbg = panelGelombang(B, panel);

  const acak = buatAcak(turunanSeed(pb.seed, 'uji-perubahan'));
  const tukar = new Uint8Array(putaran * n);
  for (let i = 0; i < tukar.length; i++) tukar[i] = acak() < 0.5 ? 1 : 0;
  const P: Pengacakan = { n, putaran, tukar };

  const nilai = (w: Gelombang, jenis: JenisHipotesis | 'divisi', jar: string, kel: string[]): Nilai => {
    switch (jenis) {
      case 'divisi':
      case 'silo':
      case 'penyaring_ke_luar':
        return nilaiKeLuar(w, jar, kel[0]);
      case 'pusat_informasi':
        return nilaiPusat(w, jar, kel[0]);
      case 'keterasingan':
        return nilaiTerasing(w, jar, kel[0]);
      case 'kurang_terhubung':
        return nilaiCabang(w, jar, kel[0].slice('cabang:'.length));
      case 'sedikit_orang':
        return nilaiSedikit(w, jar, kel[0], kel[1]);
    }
  };

  type Calon = { hasil: HasilBanding; uji: Uji };
  const satu = (jenis: JenisHipotesis | 'divisi', jar: string, kel: string[]): Calon => {
    const kosong: HasilBanding = { status: 'tidak_dapat_dibandingkan', alasan: null, lama: null, baru: null, pembandingLama: null, pembandingBaru: null, selisihUji: null, lebihEkstrem: null, p: null, q: null };
    if (!bisa.has(jar)) return { hasil: kosong, uji: null };
    const nl = nilai(L, jenis, jar, kel);
    const nb = nilai(B, jenis, jar, kel);
    const hasil: HasilBanding = { ...kosong, status: 'belum_bisa_disimpulkan', lama: nl.nilai, baru: nb.nilai, pembandingLama: nl.pembanding, pembandingBaru: nb.pembanding };
    let uji: Uji = null;
    if (jenis === 'sedikit_orang') {
      const s1 = sisiPasangan(pl, jar, kel[0], kel[1]);
      const s2 = sisiPasangan(pbg, jar, kel[0], kel[1]);
      const cukup = !!s1 && !!s2 && s1.ujungA.length >= pb.sedikitOrangHubunganMinimal && s2.ujungA.length >= pb.sedikitOrangHubunganMinimal;
      if (!cukup) return { hasil: { ...hasil, alasan: 'orang_sedikit' }, uji: null };
      uji = ujiSedikit(s1!, s2!, pb.batasSedikitOrang, P);
    } else {
      const s1 = sumbangan(pl, jar, jenis, kel);
      const s2 = sumbangan(pbg, jar, jenis, kel);
      if (!s1 || !s2 || Math.min(s1.fokus, s2.fokus) < minimal) return { hasil: { ...hasil, alasan: 'orang_sedikit' }, uji: null };
      uji = ujiRasio(s1, s2, P);
    }
    if (!uji) return { hasil: { ...hasil, alasan: 'tidak_terhitung' }, uji: null };
    return { hasil: { ...hasil, selisihUji: uji.selisih, lebihEkstrem: uji.lebihEkstrem, p: uji.p }, uji };
  };

  /** Koreksi BH untuk satu keluarga, lalu status. */
  const tetapkan = (calon: Calon[]) => {
    const diuji = calon.filter((c) => c.uji);
    const bh = benjaminiHochberg(
      diuji.map((c) => c.uji!.p),
      alfa,
    );
    diuji.forEach((c, i) => {
      const h = c.hasil;
      h.q = bh.q[i];
      if (!bh.signifikan[i]) {
        h.status = 'tidak_berubah_nyata';
        return;
      }
      const semua = h.lama !== null && h.baru !== null ? h.baru - h.lama : null;
      if (semua !== null && tandaArah(semua) !== tandaArah(h.selisihUji)) {
        h.status = 'belum_bisa_disimpulkan';
        h.alasan = 'arah_berbeda';
        return;
      }
      h.status = 'berubah_nyata';
    });
  };

  // Temuan lama: satu keluarga.
  const calonTemuan = [...m.temuan]
    .sort((a, b) => banding(a.kode, b.kode))
    .map((t) => {
      const k = uraiKunciHipotesis(t.kunciHipotesis);
      return { t, k, c: k ? satu(k.jenis, k.jaringan, k.kelompok) : null };
    });
  tetapkan(calonTemuan.map((x) => x.c).filter((c): c is Calon => !!c));
  const temuan: BandingTemuanLama[] = calonTemuan
    .filter((x) => x.k && x.c)
    .map((x) => ({ kode: x.t.kode, kunciHipotesis: x.t.kunciHipotesis, jenis: x.k!.jenis, jaringan: x.k!.jaringan, kelompok: x.k!.kelompok, arahPerbaikan: x.k!.arahPerbaikan, ...x.c!.hasil }));

  // Per divisi per jaringan: satu keluarga per jaringan.
  const divisiIds = [...new Set([...B.divisiIds, ...L.divisiIds])];
  const divisi = jaringan
    .filter((j) => j.status !== 'tidak_dapat_dibandingkan')
    .map((j) => {
      const calon = divisiIds.map((id) => ({ id, c: satu('divisi', j.kunci, [id]) }));
      tetapkan(calon.map((x) => x.c));
      return { jaringan: j.kunci, baris: calon.map((x) => ({ divisiId: x.id, ...x.c.hasil })) };
    });

  const perDivisi: Record<string, number> = {};
  for (let i = 0; i < n; i++) {
    const d = pbg.divisi[i];
    if (d) perDivisi[d] = (perDivisi[d] ?? 0) + 1;
  }

  return {
    versi: VERSI_UJI_PERUBAHAN,
    metode: 'permutasi_berpasangan',
    putaran,
    seed: pb.seed,
    alfa,
    kelompokMinimal: minimal,
    orangKeduaGelombang: n,
    orangKeduaGelombangPerDivisi: perDivisi,
    jaringan,
    temuan,
    divisi,
  };
}
