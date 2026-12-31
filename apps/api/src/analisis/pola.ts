/**
 * Aturan pola per jaringan (MVP-E4, MVP-E5, MVP-E0):
 * - Kecenderungan ke dalam / silo, 3 cara uji: (1) aturan median, (2) aturan sepertiga (tertil),
 *   (3) uji permutasi E-I, z ≤ −2 dan lolos koreksi Benjamini–Hochberg antarkelompok. Uji permutasi tidak pernah dipakai sendirian.
 * - Pusat informasi: satu divisi menerima ≥ 2 × porsi pegawainya dari sebutan lintas divisi.
 * - Keterhubungan cabang: rata-rata sebutan dari luar cabang < ½ rata-rata cabang lain → kurang terhubung.
 * - Keterasingan: porsi anggota tanpa sebutan masuk dibanding jaringan acak berkerapatan sama (uji binomial).
 * - Bertumpu pada sedikit orang: ≥ 50% hubungan antardua unit lewat ≤ 3 penjembatan batas, dan lebih terpusat daripada acak.
 */
import type { Acak } from './acak';
import type { Graf } from './graf';
import type { DistribusiPermutasi } from './permutasi';
import { ujiEI, ujiEITerkendali, ujiPorsiTerima, ujiRasioTerima } from './permutasi';
import type { ParameterAnalisis } from './parameter';
import type { RingkasanPermutasi } from './statistik';
import { benjaminiHochberg, binomialAtas, median, ringkasPermutasi } from './statistik';
import type { KategoriWarna, SifatKerja, StatusSifatKerja } from './tipe';
import type { UkuranKelompok } from './ukuran';
import { derajatMasuk, kerapatan } from './ukuran';
import { kategoriKecenderunganKeDalam } from './warna';

export interface UjiTerkoreksi {
  z: number;
  /** p satu sisi sebelum koreksi. */
  p: number;
  /** p setelah koreksi Benjamini–Hochberg (nilai q). */
  q: number;
  signifikan: boolean;
  rataAcak: number;
}

function terkoreksi(r: (RingkasanPermutasi | null)[], arah: 'bawah' | 'atas', alfa: number): (UjiTerkoreksi | null)[] {
  const idx: number[] = [];
  const ps: number[] = [];
  r.forEach((x, i) => {
    if (x) {
      idx.push(i);
      ps.push(arah === 'bawah' ? x.pBawah : x.pAtas);
    }
  });
  const bh = benjaminiHochberg(ps, alfa);
  const out: (UjiTerkoreksi | null)[] = r.map(() => null);
  idx.forEach((i, j) => {
    const x = r[i]!;
    out[i] = { z: x.z, p: ps[j], q: bh.q[j], signifikan: bh.signifikan[j], rataAcak: x.rataAcak };
  });
  return out;
}

export interface InfoKelompok {
  id: string;
  nama: string;
  sifatKerja?: SifatKerja;
  statusSifatKerja?: StatusSifatKerja;
}

export interface HasilSiloKelompok {
  kelompok: number;
  kerapatanDalam: number | null;
  keLuarPerAnggota: number | null;
  indeksEI: number | null;
  /** Kelipatan terhadap median (kolom "Pembanding" di E4). */
  kelipatanKerapatan: number | null;
  kelipatanKeLuar: number | null;
  caraMedian: boolean;
  caraTertil: boolean;
  caraPermutasi: boolean;
  jumlahCara: number;
  /** Uji E-I terhadap pola acak dengan kecenderungan ke dalam organisasi yang sama (dipakai untuk cara 3 dan warna). */
  permutasi: UjiTerkoreksi | null;
  /** Permutasi label klasik (pembanding: kelompok acak tanpa kecenderungan ke dalam). Hanya informasi untuk tim analis. */
  permutasiLabel: UjiTerkoreksi | null;
  /** E-I lebih ke dalam daripada acak setelah koreksi BH. */
  lebihKeDalam: boolean;
  /** Pola mengarah ke dalam (aturan median, atau z ≤ batas sebelum koreksi) tetapi belum lolos uji. */
  mengarah: boolean;
  /** true = sifat kerja menuntut kerja lintas divisi; null = belum diketahui. */
  sifatMenuntutLintas: boolean | null;
  sifatKerjaTervalidasi: boolean;
  sifatKerjaDiisiAnalis: boolean;
  /** Label "berpotensi silo": jumlah cara ≥ aturan, cara permutasi terpenuhi, sifat kerja tervalidasi dan saling bergantung. */
  labelSilo: boolean;
  /** Kategori warna kecenderungan ke dalam (E0). null = kelompok terlalu kecil. */
  kategori: KategoriWarna | null;
  /** Penyaring awal (T5): ke luar di bawah median. */
  keLuarDiBawahMedian: boolean;
}

export interface RingkasanSilo {
  /** Rasio odds kecenderungan ke dalam organisasi (θ) yang dipakai pola acak terkendali. */
  kecenderunganKeDalam: number;
  medianKerapatan: number | null;
  medianKeLuar: number | null;
  kelompok: HasilSiloKelompok[];
}

/** Sepertiga teratas: posisi < ⌈m/3⌉ dalam urutan, ditambah nilai yang sama dengan batasnya. */
function sepertiga(nilai: (number | null)[], arah: 'atas' | 'bawah'): boolean[] {
  const ada = nilai.map((v, i) => ({ v, i })).filter((x): x is { v: number; i: number } => x.v !== null);
  const out = nilai.map(() => false);
  if (ada.length < 3) return out;
  ada.sort((a, b) => (arah === 'atas' ? b.v - a.v : a.v - b.v));
  const t = Math.ceil(ada.length / 3);
  const batas = ada[t - 1].v;
  for (const x of ada) if (arah === 'atas' ? x.v >= batas - 1e-12 : x.v <= batas + 1e-12) out[x.i] = true;
  return out;
}

const TERVALIDASI: ReadonlySet<StatusSifatKerja> = new Set(['dikonfirmasi', 'dikoreksi_kepala', 'diisi_analis', 'direvisi_analis']);

export function analisisSilo(
  ukuran: UkuranKelompok[],
  info: InfoKelompok[],
  distribusi: DistribusiPermutasi | null,
  p: ParameterAnalisis,
  acak: Acak,
  totalTitik: number,
): RingkasanSilo {
  const dens = ukuran.map((u) => u.kerapatanDalam);
  const luar = ukuran.map((u) => u.keLuarPerAnggota);
  const densAda = dens.filter((v): v is number => v !== null);
  const luarAda = luar.filter((v): v is number => v !== null);
  const medD = densAda.length ? median(densAda) : null;
  const medL = luarAda.length ? median(luarAda) : null;
  const tertilD = sepertiga(dens, 'atas');
  const tertilL = sepertiga(luar, 'bawah');
  const terkendali = ujiEITerkendali(ukuran, totalTitik, p.jumlahPermutasi, acak);
  const uji = terkoreksi(terkendali.hasil, 'bawah', p.tingkatTemuanKeliru);
  const ujiLabel = distribusi ? terkoreksi(ujiEI(distribusi, ukuran.map((u) => u.indeksEI)), 'bawah', p.tingkatTemuanKeliru) : ukuran.map(() => null);

  const kelompok = ukuran.map((u, k): HasilSiloKelompok => {
    const d = u.kerapatanDalam;
    const l = u.keLuarPerAnggota;
    const caraMedian = d !== null && l !== null && medD !== null && medL !== null && d >= 1.5 * medD - 1e-12 && l <= (2 / 3) * medL + 1e-12 && medD > 0;
    const caraTertil = tertilD[k] && tertilL[k];
    const t = uji[k];
    const lebihKeDalam = !!t && t.signifikan;
    const caraPermutasi = !!t && t.signifikan && t.z <= p.batasZ;
    const jumlahCara = Number(caraMedian) + Number(caraTertil) + Number(caraPermutasi);
    const sk = info[k]?.sifatKerja;
    const st = info[k]?.statusSifatKerja;
    const sifatMenuntutLintas = !sk || sk === 'tidak_tahu' ? null : sk === 'saling';
    const tervalidasi = !!st && TERVALIDASI.has(st) && sifatMenuntutLintas !== null;
    const mengarah = !lebihKeDalam && (caraMedian || (!!t && t.z <= p.batasZ));
    return {
      kelompok: k,
      kerapatanDalam: d,
      keLuarPerAnggota: l,
      indeksEI: u.indeksEI,
      kelipatanKerapatan: d !== null && medD ? d / medD : null,
      kelipatanKeLuar: l !== null && medL ? l / medL : null,
      caraMedian,
      caraTertil,
      caraPermutasi,
      jumlahCara,
      permutasi: t,
      permutasiLabel: ujiLabel[k],
      lebihKeDalam,
      mengarah,
      sifatMenuntutLintas,
      sifatKerjaTervalidasi: tervalidasi,
      sifatKerjaDiisiAnalis: st === 'diisi_analis' || st === 'direvisi_analis',
      labelSilo: jumlahCara >= p.aturanSilo && caraPermutasi && tervalidasi && sifatMenuntutLintas === true,
      kategori: kategoriKecenderunganKeDalam({
        ukuranKelompok: u.pengirim,
        kelompokMinimal: p.kelompokMinimal,
        lebihKeDalam,
        aturanMedian: caraMedian,
        sifatMenuntutLintas: sifatMenuntutLintas === true && tervalidasi,
        mengarah,
      }),
      keLuarDiBawahMedian: l !== null && medL !== null && l < medL,
    };
  });
  return { kecenderunganKeDalam: terkendali.theta, medianKerapatan: medD, medianKeLuar: medL, kelompok };
}

export interface HasilPusatInformasi {
  kelompok: number;
  /** Porsi sebutan lintas kelompok yang mengarah ke kelompok ini. */
  porsiSebutan: number | null;
  /** Porsi titik graf yang menjadi anggota kelompok ini (porsi pegawai). */
  porsiPegawai: number;
  memenuhiAturan: boolean;
  permutasi: UjiTerkoreksi | null;
  /** Porsi sebutan lintas yang diterima `batasSedikitOrang` anggota teratas. */
  konsentrasiTeratas: number | null;
  /** id orang teratas (hanya tim analis). */
  orangTeratas: string[];
  /** Jumlah pengirim berbeda dari kelompok lain yang menyumbang angka utama. */
  pengirimBerbeda: number;
}

export function analisisPusatInformasi(g: Graf, kelompok: Int32Array, ukuran: UkuranKelompok[], distribusi: DistribusiPermutasi, p: ParameterAnalisis): HasilPusatInformasi[] {
  let totalLintas = 0;
  for (const u of ukuran) totalLintas += u.sebutanMasukDariLuar;
  const totalAnggota = ukuran.reduce((a, u) => a + u.anggota, 0);
  const porsi = ukuran.map((u) => (totalLintas ? u.sebutanMasukDariLuar / totalLintas : null));
  const uji = terkoreksi(ujiPorsiTerima(distribusi, porsi), 'atas', p.tingkatTemuanKeliru);
  // Sebutan lintas per orang dan pengirim berbeda per kelompok.
  const terimaOrang = new Int32Array(g.n);
  const pengirim = ukuran.map(() => new Set<number>());
  for (let u = 0; u < g.n; u++) {
    const ku = kelompok[u];
    if (ku < 0) continue;
    for (let e = g.keluarAwal[u]; e < g.keluarAwal[u + 1]; e++) {
      const v = g.keluar[e];
      const kv = kelompok[v];
      if (kv >= 0 && kv !== ku) {
        terimaOrang[v]++;
        pengirim[kv].add(u);
      }
    }
  }
  return ukuran.map((u, k) => {
    const anggota: number[] = [];
    for (let i = 0; i < g.n; i++) if (kelompok[i] === k) anggota.push(i);
    anggota.sort((a, b) => terimaOrang[b] - terimaOrang[a] || a - b);
    const atas = anggota.slice(0, p.batasSedikitOrang).filter((i) => terimaOrang[i] > 0);
    const jumlahAtas = atas.reduce((a, i) => a + terimaOrang[i], 0);
    const porsiPegawai = totalAnggota ? u.anggota / totalAnggota : 0;
    const ps = porsi[k];
    return {
      kelompok: k,
      porsiSebutan: ps,
      porsiPegawai,
      memenuhiAturan: ps !== null && porsiPegawai > 0 && ps >= p.pusatInformasiKelipatan * porsiPegawai,
      permutasi: uji[k],
      konsentrasiTeratas: u.sebutanMasukDariLuar ? jumlahAtas / u.sebutanMasukDariLuar : null,
      orangTeratas: atas.map((i) => g.ids[i]),
      pengirimBerbeda: pengirim[k].size,
    };
  });
}

export type KategoriKeterhubungan = 'rendah' | 'sedang' | 'setara';

export interface HasilKeterhubungan {
  kelompok: number;
  /** Rata-rata sebutan dari luar kelompok per anggota. */
  rataDariLuar: number;
  /** Rata-rata yang sama untuk anggota kelompok lain. */
  rataKelompokLain: number;
  rasio: number | null;
  kategori: KategoriKeterhubungan | null;
  kurangTerhubung: boolean;
  permutasi: UjiTerkoreksi | null;
}

/** Kategori keterhubungan: rendah < rasio rendah (½), sedang < 1, setara ≥ 1. Dipakai juga di uji 11. */
export function kategoriKeterhubungan(rasio: number | null, rasioRendah: number): KategoriKeterhubungan | null {
  if (rasio === null) return null;
  if (rasio < rasioRendah) return 'rendah';
  if (rasio < 1) return 'sedang';
  return 'setara';
}

export function rasioKeterhubungan(ukuran: UkuranKelompok[]): { rata: number; lain: number; rasio: number | null }[] {
  const total = ukuran.reduce((a, u) => a + u.sebutanMasukDariLuar, 0);
  const anggota = ukuran.reduce((a, u) => a + u.anggota, 0);
  return ukuran.map((u) => {
    const rata = u.anggota ? u.sebutanMasukDariLuar / u.anggota : 0;
    const al = anggota - u.anggota;
    const lain = al ? (total - u.sebutanMasukDariLuar) / al : 0;
    return { rata, lain, rasio: u.anggota && lain > 0 ? rata / lain : null };
  });
}

export function analisisKeterhubungan(ukuran: UkuranKelompok[], distribusi: DistribusiPermutasi | null, p: ParameterAnalisis): HasilKeterhubungan[] {
  const r = rasioKeterhubungan(ukuran);
  const uji = distribusi
    ? terkoreksi(
        ujiRasioTerima(
          distribusi,
          r.map((x) => x.rasio),
          ukuran.map((u) => u.anggota),
        ),
        'bawah',
        p.tingkatTemuanKeliru,
      )
    : ukuran.map(() => null);
  return r.map((x, k) => ({
    kelompok: k,
    rataDariLuar: x.rata,
    rataKelompokLain: x.lain,
    rasio: x.rasio,
    kategori: kategoriKeterhubungan(x.rasio, p.keterhubunganRasioRendah),
    kurangTerhubung: x.rasio !== null && x.rasio < p.keterhubunganRasioRendah,
    permutasi: uji[k],
  }));
}

export interface HasilKeterasingan {
  kelompok: number;
  /** Anggota yang dihitung (pegawai baru tidak dihitung). */
  anggotaDihitung: number;
  tanpaSebutan: number;
  porsiTanpaSebutan: number | null;
  /** Peluang satu orang tanpa sebutan di jaringan acak berkerapatan sama (Erdős & Rényi 1959). */
  peluangAcak: number;
  p: number | null;
  q: number | null;
  /** Lebih banyak tanpa sebutan daripada harapan setelah koreksi BH. */
  lebihTerasing: boolean;
}

export function analisisKeterasingan(
  g: Graf,
  kelompok: Int32Array,
  K: number,
  pegawaiBaru: (i: number) => boolean,
  alfa: number,
  minimalOrang: number,
): HasilKeterasingan[] {
  const masuk = derajatMasuk(g);
  let pengirim = 0;
  for (let i = 0; i < g.n; i++) pengirim += g.pengirim[i];
  const d = kerapatan(g);
  const peluang = Math.pow(1 - d, Math.max(0, pengirim - 1));
  const dihitung = new Array<number>(K).fill(0);
  const tanpa = new Array<number>(K).fill(0);
  for (let i = 0; i < g.n; i++) {
    const k = kelompok[i];
    if (k < 0 || pegawaiBaru(i)) continue;
    dihitung[k]++;
    if (masuk[i] === 0) tanpa[k]++;
  }
  const ps = dihitung.map((m, k) => (m ? binomialAtas(tanpa[k], m, peluang) : 1));
  const bh = benjaminiHochberg(ps, alfa);
  return dihitung.map((m, k) => ({
    kelompok: k,
    anggotaDihitung: m,
    tanpaSebutan: tanpa[k],
    porsiTanpaSebutan: m ? tanpa[k] / m : null,
    peluangAcak: peluang,
    p: m ? ps[k] : null,
    q: m ? bh.q[k] : null,
    lebihTerasing: m > 0 && tanpa[k] >= minimalOrang && bh.signifikan[k] && tanpa[k] / m > peluang,
  }));
}

/** Unit untuk aturan sedikit orang: divisi dan departemen. */
export interface UnitPola {
  id: string;
  nama: string;
  jenis: 'division' | 'department';
  /** id divisi induk bila departemen. */
  indukId?: string | null;
  /**
   * Urutan kanonik unit (lihat kanonkanData di mesin.ts). Menentukan arah pasangan (unit A = urutan lebih kecil)
   * dan urutan pengujian pasangan, sehingga hasil tidak bergantung pada UUID. Bila kosong, id yang dipakai.
   */
  urutan?: number;
}

export interface HasilSedikitOrang {
  unitA: string;
  unitB: string;
  /** Hubungan antara kedua unit, kedua arah. */
  hubungan: number;
  /** Porsi hubungan yang melibatkan penjembatan batas terpilih. */
  porsi: number;
  /** Jumlah penjembatan batas yang dipakai (≤ batasSedikitOrang). */
  jumlahOrang: number;
  /** id penjembatan batas (hanya tim analis). */
  orang: string[];
  permutasi: UjiTerkoreksi | null;
  /** Aturan terpenuhi dan lebih terpusat daripada acak setelah koreksi BH. */
  terpusat: boolean;
}

/** Cakupan k orang dengan sentuhan terbanyak: porsi hubungan yang melibatkan salah satunya. */
function cakupanTeratas(ujungA: Int32Array, ujungB: Int32Array, k: number, hitung: Map<number, number>): number {
  hitung.clear();
  for (let i = 0; i < ujungA.length; i++) {
    hitung.set(ujungA[i], (hitung.get(ujungA[i]) ?? 0) + 1);
    hitung.set(ujungB[i], (hitung.get(ujungB[i]) ?? 0) + 1);
  }
  const atas = [...hitung.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, k).map((x) => x[0]);
  const pilih = new Set(atas);
  let c = 0;
  for (let i = 0; i < ujungA.length; i++) if (pilih.has(ujungA[i]) || pilih.has(ujungB[i])) c++;
  return ujungA.length ? c / ujungA.length : 0;
}

export function analisisSedikitOrang(
  g: Graf,
  unitOrang: { divisi: (string | null)[]; departemen: (string | null)[] },
  unit: Map<string, UnitPola>,
  penjembatan: ReadonlySet<number>,
  p: ParameterAnalisis,
  acak: Acak,
): HasilSedikitOrang[] {
  // Kumpulkan hubungan per pasangan unit. Arah pasangan mengikuti urutan kanonik unit (A–B sama dengan B–A).
  const sebelum = (x: UnitPola, y: UnitPola) => (x.urutan !== undefined && y.urutan !== undefined ? x.urutan < y.urutan : x.id < y.id);
  const pasangan = new Map<string, { a: UnitPola; b: UnitPola; ujungA: number[]; ujungB: number[]; sisi: number[] }>();
  const tambah = (x: string | null, y: string | null, u: number, v: number, e: number) => {
    if (!x || !y || x === y) return;
    const ux = unit.get(x);
    const uy = unit.get(y);
    if (!ux || !uy) return;
    // Unit bersarang (departemen dan divisi induknya) tidak dipasangkan.
    if (ux.indukId === y || uy.indukId === x) return;
    const [a, b, ea, eb] = sebelum(ux, uy) ? [ux, uy, u, v] : [uy, ux, v, u];
    const kunci = `${a.id}\u0000${b.id}`;
    let c = pasangan.get(kunci);
    if (!c) pasangan.set(kunci, (c = { a, b, ujungA: [], ujungB: [], sisi: [] }));
    c.ujungA.push(ea);
    c.ujungB.push(eb);
    c.sisi.push(e);
  };
  for (let u = 0; u < g.n; u++) {
    for (let e = g.keluarAwal[u]; e < g.keluarAwal[u + 1]; e++) {
      const v = g.keluar[e];
      const du = unitOrang.divisi[u];
      const dv = unitOrang.divisi[v];
      const pu = unitOrang.departemen[u];
      const pv = unitOrang.departemen[v];
      if (du && dv && du !== dv) tambah(du, dv, u, v, e);
      if (pu && dv && du !== dv) tambah(pu, dv, u, v, e);
      if (du && pv && du !== dv) tambah(du, pv, u, v, e);
      if (pu && pv && pu !== pv) tambah(pu, pv, u, v, e);
    }
  }
  const anggotaUnit = new Map<string, number[]>();
  const catatAnggota = (id: string | null, i: number) => {
    if (!id) return;
    let l = anggotaUnit.get(id);
    if (!l) anggotaUnit.set(id, (l = []));
    l.push(i);
  };
  for (let i = 0; i < g.n; i++) {
    catatAnggota(unitOrang.divisi[i], i);
    catatAnggota(unitOrang.departemen[i], i);
  }

  // Urutan pengujian pasangan: urutan kanonik unit A lalu unit B (bukan urutan UUID), agar aliran bilangan acak
  // yang dipakai tiap pasangan sama di setiap run.
  const urut = (x: UnitPola) => x.urutan ?? Number.POSITIVE_INFINITY;
  const daftarPasangan = [...pasangan.values()].sort(
    (x, y) => urut(x.a) - urut(y.a) || urut(x.b) - urut(y.b) || (x.a.id < y.a.id ? -1 : x.a.id > y.a.id ? 1 : 0) || (x.b.id < y.b.id ? -1 : x.b.id > y.b.id ? 1 : 0),
  );

  // Tahap 1: aturan "≥ 50% hubungan lewat ≤ 3 penjembatan batas".
  const lolosAturan: { c: (typeof daftarPasangan)[number]; pilih: number[]; porsi: number }[] = [];
  for (const c of daftarPasangan) {
    const t = c.ujungA.length;
    if (t < p.sedikitOrangHubunganMinimal) continue;
    const sentuh = new Map<number, number>();
    for (let i = 0; i < t; i++) {
      for (const x of [c.ujungA[i], c.ujungB[i]]) if (penjembatan.has(x)) sentuh.set(x, (sentuh.get(x) ?? 0) + 1);
    }
    // Pemecah seri: indeks titik, yang mengikuti urutan kanonik orang (kode pegawai), bukan UUID.
    const pilih = [...sentuh.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, p.batasSedikitOrang).map((x) => x[0]);
    if (!pilih.length) continue;
    const set = new Set(pilih);
    let lewat = 0;
    for (let i = 0; i < t; i++) if (set.has(c.ujungA[i]) || set.has(c.ujungB[i])) lewat++;
    const porsi = lewat / t;
    if (porsi < p.sedikitOrangPorsiMinimal) continue;
    lolosAturan.push({ c, pilih, porsi });
  }

  // Tahap 2: buang pasangan ganda.
  // (a) Nama kedua unit sama di mata pembaca: departemen yang bernama sama dengan divisi induknya (mis. Keuangan, SDM,
  //     TI, Pemasaran) dibaca sebagai divisinya. Yang dipertahankan pasangan dengan lebih sedikit departemen (divisi).
  // (b) Hubungannya persis sama walau namanya beda (mis. semua hubungan divisi lewat satu departemennya).
  //     Yang dipertahankan pasangan paling rinci (lebih banyak departemen), karena angkanya sama dan unitnya lebih tepat.
  // Seri dipecah dengan urutan kanonik.
  const namaUnit = (x: UnitPola) => `${x.nama}\u0000${x.jenis === 'department' && x.indukId ? (unit.get(x.indukId)?.nama ?? x.indukId) : x.nama}`;
  const jumlahDepartemen = (i: number) => (lolosAturan[i].c.a.jenis === 'department' ? 1 : 0) + (lolosAturan[i].c.b.jenis === 'department' ? 1 : 0);
  const saring = (calon: number[], kunci: (i: number) => string, urut: (i: number, j: number) => number) => {
    const sudah = new Set<string>();
    const tetap = new Set<number>();
    for (const i of [...calon].sort((x, y) => urut(x, y) || x - y)) {
      const k = kunci(i);
      if (sudah.has(k)) continue;
      sudah.add(k);
      tetap.add(i);
    }
    return calon.filter((i) => tetap.has(i));
  };
  const semua = lolosAturan.map((_, i) => i);
  const bedaNama = saring(semua, (i) => [namaUnit(lolosAturan[i].c.a), namaUnit(lolosAturan[i].c.b)].sort().join('\u0001'), (i, j) => jumlahDepartemen(i) - jumlahDepartemen(j));
  const dipakai = new Set(saring(bedaNama, (i) => lolosAturan[i].c.sisi.join(','), (i, j) => jumlahDepartemen(j) - jumlahDepartemen(i)));

  const kandidat: Omit<HasilSedikitOrang, 'permutasi' | 'terpusat'>[] = [];
  const ringkas: RingkasanPermutasi[] = [];
  const hitung = new Map<number, number>();
  for (let k = 0; k < lolosAturan.length; k++) {
    if (!dipakai.has(k)) continue;
    const { c, pilih, porsi } = lolosAturan[k];
    const t = c.ujungA.length;
    // Uji permutasi: ujung tiap hubungan diacak di antara anggota unitnya; statistik = cakupan k orang teratas.
    const ua = Int32Array.from(c.ujungA);
    const ub = Int32Array.from(c.ujungB);
    const amatan = cakupanTeratas(ua, ub, pilih.length, hitung);
    const anggotaA = anggotaUnit.get(c.a.id) ?? [];
    const anggotaB = anggotaUnit.get(c.b.id) ?? [];
    const acakA = new Int32Array(t);
    const acakB = new Int32Array(t);
    const dist = new Float64Array(p.jumlahPermutasi);
    for (let q = 0; q < p.jumlahPermutasi; q++) {
      for (let i = 0; i < t; i++) {
        acakA[i] = anggotaA[Math.floor(acak() * anggotaA.length)];
        acakB[i] = anggotaB[Math.floor(acak() * anggotaB.length)];
      }
      dist[q] = cakupanTeratas(acakA, acakB, pilih.length, hitung);
    }
    ringkas.push(ringkasPermutasi(amatan, dist));
    kandidat.push({ unitA: c.a.id, unitB: c.b.id, hubungan: t, porsi, jumlahOrang: pilih.length, orang: pilih.map((i) => g.ids[i]) });
  }
  const bh = benjaminiHochberg(
    ringkas.map((r) => r.pAtas),
    p.tingkatTemuanKeliru,
  );
  return kandidat.map((k, i) => ({
    ...k,
    permutasi: { z: ringkas[i].z, p: ringkas[i].pAtas, q: bh.q[i], signifikan: bh.signifikan[i], rataAcak: ringkas[i].rataAcak },
    terpusat: bh.signifikan[i],
  }));
}
