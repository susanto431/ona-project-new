/**
 * Mesin analisis Gelombang 2: satu panggilan per gelombang setelah pengumpulan ditutup.
 * Hasilnya disimpan (oleh modul lain) lalu dibaca layar E1–E9. Fungsi ini murni dan deterministik untuk seed yang sama,
 * dan tidak bergantung pada id acak (UUID) atau urutan baris masukan: data diurutkan dulu secara kanonik (kanonkanData).
 */
import { buatAcak, turunanSeed } from './acak';
import type { DasarGraf, Graf } from './graf';
import { bentukGraf, kunciSisi, satukanSisi, siapkanDasar } from './graf';
import type { HasilUjiKualitas, PerubahanLabel } from './kualitas';
import {
  uji10Informan,
  uji11KepekaanDataHilang,
  uji1TingkatRespons,
  uji2PosisiBelumMengisi,
  uji3PolaEkstrem,
  uji4KesepakatanDuaPihak,
  uji5KemiripanJaringan,
  uji6TumpangTindihFormal,
  uji7KepekaanBatasPilihan,
  uji8Jackknife,
  uji9Permutasi,
} from './kualitas';
import type { PenilaianKeyakinan } from './keyakinan';
import { nilaiKeyakinan } from './keyakinan';
import type { ParameterAnalisis } from './parameter';
import { siapkanParameter } from './parameter';
import type { DaftarPeran, HasilJackknife } from './peran';
import { jackknife, nilaiPeran, skorPenjembatan, tetapkanPeran } from './peran';
import type { DistribusiPermutasi } from './permutasi';
import { distribusiPermutasi } from './permutasi';
import type { HasilKeterasingan, HasilKeterhubungan, HasilPusatInformasi, HasilSedikitOrang, HasilSiloKelompok, InfoKelompok, UnitPola } from './pola';
import { analisisKeterasingan, analisisKeterhubungan, analisisPusatInformasi, analisisSedikitOrang, analisisSilo } from './pola';
import { gini, konsentrasiTeratas } from './statistik';
import type { DataGelombang, KategoriWarna, ModeData, Peran, TingkatKeyakinan } from './tipe';
import type { HasilBerlapis, UkuranKelompok } from './ukuran';
import {
  betweenness,
  derajatKeluar,
  derajatMasuk,
  hubunganBerlapis,
  kemiripanJaringan,
  kerapatan,
  porsiLintasKelompok,
  rekanBerbeda,
  sentralisasiBetweenness,
  sentralisasiDerajatMasuk,
  timbalBalik,
  ukuranKelompok,
} from './ukuran';
import { kategoriMenurutJumlahJaringan, kategoriTingkatRespons } from './warna';

export const VERSI_MESIN = '1.0';
/** Kunci jaringan Gabungan di keluaran. */
export const KUNCI_GABUNGAN = '__gabungan';
/** Batas pola ekstrem, sama dengan kanon §3 (content.ts). */
const POLA_BATAS_MIN_BUTIR = 3;
const POLA_TIDAK_ADA_MIN_BUTIR = 4;

// ---------------------------------------------------------------- tipe keluaran

export interface Respons {
  diundang: number;
  selesai: number;
  sebagian: number;
  belumMulai: number;
  tidakIkut: number;
  persen: number | null;
  kategori: KategoriWarna | null;
}

export interface OrangDiJaringan {
  /** id orang: hanya untuk tim analis (dan HR manager untuk peserta yang menyetujui). */
  id: string;
  derajatMasuk: number;
  derajatKeluar: number;
  rekan: number;
  rekanLuarDivisi: number;
  betweenness: number;
  betweennessTakBerarah: number;
  peranUtama: Peran | null;
}

export interface DivisiDiJaringan {
  divisiId: string;
  anggota: number;
  responden: number;
  ukuran: UkuranKelompok;
  silo: HasilSiloKelompok;
  pusatInformasi: HasilPusatInformasi;
  keterasingan: HasilKeterasingan;
  /** Jumlah orang per peran utama (tanpa nama). */
  peran: Record<Peran, number>;
}

export interface CabangDiJaringan {
  cabang: string;
  keterhubungan: HasilKeterhubungan;
}

export interface RingkasJackknife {
  putaran: number;
  sampel: boolean;
  orangKunci: { id: string; bertahan: number }[];
  penghubungSentral: { id: string; bertahan: number }[];
  penjembatanBatas: { id: string; bertahan: number }[];
}

export interface HasilJaringan {
  kunci: string;
  label: string;
  gabungan: boolean;
  jumlahTitik: number;
  jumlahHubungan: number;
  kerapatan: number;
  porsiLintasDivisi: number | null;
  /** Porsi lintas divisi bila pilihan acak menurut ukuran divisi (acuan, bukan target). */
  acuanAcakLintasDivisi: number | null;
  timbalBalik: number | null;
  /** Hanya pasangan yang kedua pihaknya mengisi (uji 4). */
  kesepakatanDuaPihak: number | null;
  konsentrasi10: number;
  konsentrasi10TanpaKepala: number | null;
  gini: number;
  sentralisasiDerajatMasuk: number;
  sentralisasiBetweenness: number;
  medianKerapatan: number | null;
  medianKeLuar: number | null;
  perDivisi: DivisiDiJaringan[];
  perCabang: CabangDiJaringan[];
  sedikitOrang: HasilSedikitOrang[];
  /** Daftar peran (id orang, hanya tim analis). Daftar, bukan peringkat. */
  peran: { penghubungSentral: string[]; penjembatanBatas: string[]; perantaraInformasi: string[]; pinggiran: string[]; orangKunci: string[] };
  orang: OrangDiJaringan[];
  jackknife: RingkasJackknife | null;
}

export type JenisHipotesis = 'silo' | 'penyaring_ke_luar' | 'sedikit_orang' | 'pusat_informasi' | 'kurang_terhubung' | 'keterasingan';

export interface HipotesisAwal {
  kunci: string;
  jenis: JenisHipotesis;
  jaringan: string;
  labelJaringan: string;
  /** id unit (divisi/departemen) atau "cabang:<nama>". */
  kelompok: string[];
  angka: Record<string, number | null>;
  caraTerpenuhi: number;
  caraBerlaku: number;
  lolosPermutasi: boolean | null;
  p: number | null;
  q: number | null;
  /** id orang kunci (hanya tim analis, tidak ikut terbit). */
  orangKunci: string[];
  ketahanan: number | null;
  orangPenentu: number | null;
  ujiPerluPerhatian: number[];
  ujiGagal: number[];
  keyakinan: PenilaianKeyakinan;
  kategori: KategoriWarna | null;
  sifatKerjaDiisiAnalis: boolean;
}

export interface HasilAnalisis {
  versiMesin: string;
  parameter: ParameterAnalisis;
  modeUtama: ModeData;
  respons: {
    total: Respons;
    perDivisi: ({ divisiId: string } & Respons)[];
    perCabang: ({ cabang: string } & Respons)[];
  };
  jaringan: HasilJaringan[];
  berlapis: HasilBerlapis & { jaringan: string[] };
  ujiKualitas: HasilUjiKualitas[];
  hipotesis: HipotesisAwal[];
  catatan: string[];
}

// ---------------------------------------------------------------- konteks

interface Konteks {
  data: DataGelombang;
  p: ParameterAnalisis;
  dasar: DasarGraf;
  modeUtama: ModeData;
  divisi: InfoKelompok[];
  divisiOrang: Map<string, number>;
  cabang: string[];
  cabangOrang: Map<string, number>;
  unitPola: Map<string, UnitPola>;
  divisiIdOrang: Map<string, string | null>;
  departemenIdOrang: Map<string, string | null>;
  pegawaiBaru: Set<string>;
  kepala: Set<string>;
}

/** Pembanding string per titik kode (tidak bergantung locale), untuk urutan yang sama di semua mesin. */
const banding = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Urutan masukan yang stabil dan tidak bergantung pada id acak (UUID) maupun urutan baris dari database:
 * - orang menurut kode pegawai, lalu id (indeks titik graf, pemecah seri peran, dan aliran bilangan acak mengikuti urutan ini);
 * - unit: departemen lebih dulu, lalu nama, nama induk, kode kepala unit, dan terakhir id.
 * Urutan unit juga menentukan arah pasangan "sedikit orang" (unit pertama menjadi subjek judul).
 */
export function kanonkanData(data: DataGelombang): DataGelombang {
  const kodeOrang = new Map(data.orang.map((o) => [o.id, o.kode ?? '']));
  const orang = [...data.orang].sort((a, b) => banding(a.kode ?? '', b.kode ?? '') || banding(a.id, b.id));
  const namaUnit = new Map(data.unit.map((u) => [u.id, u.nama]));
  const kunciUnit = (u: DataGelombang['unit'][number]) => [
    u.jenis === 'department' ? '0' : '1',
    u.nama,
    u.indukId ? (namaUnit.get(u.indukId) ?? '') : '',
    u.kepalaId ? (kodeOrang.get(u.kepalaId) ?? '') : '',
  ];
  const unit = [...data.unit].sort((a, b) => {
    const ka = kunciUnit(a);
    const kb = kunciUnit(b);
    for (let i = 0; i < ka.length; i++) {
      const c = banding(ka[i], kb[i]);
      if (c) return c;
    }
    return banding(a.id, b.id);
  });
  return { ...data, orang, unit };
}

const MODE_UTAMA: Record<ParameterAnalisis['metodeDataHilang'], ModeData> = {
  imp: 'apa_adanya',
  lengkap: 'responden_lengkap',
  imp1: 'imputasi_timbal_balik',
};

function buatKonteks(data: DataGelombang, p: ParameterAnalisis): Konteks {
  const dasar = siapkanDasar(data);
  // data.unit sudah berurutan kanonik (kanonkanData); sort stabil, jadi nama yang sama tetap mengikuti urutan itu.
  const urutanUnit = new Map(data.unit.map((u, i) => [u.id, i]));
  const divisiUnit = data.unit.filter((u) => u.jenis === 'division').sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
  const divisiIndeks = new Map(divisiUnit.map((u, i) => [u.id, i]));
  const divisiOrang = new Map<string, number>();
  const cabangNama = [...new Set(data.orang.map((o) => o.cabang).filter((c): c is string => !!c))].sort((a, b) => a.localeCompare(b, 'id'));
  const cabangIndeks = new Map(cabangNama.map((c, i) => [c, i]));
  const cabangOrang = new Map<string, number>();
  const divisiIdOrang = new Map<string, string | null>();
  const departemenIdOrang = new Map<string, string | null>();
  const pegawaiBaru = new Set<string>();
  for (const o of data.orang) {
    const k = o.divisiId ? divisiIndeks.get(o.divisiId) : undefined;
    if (k !== undefined) divisiOrang.set(o.id, k);
    if (o.cabang) cabangOrang.set(o.id, cabangIndeks.get(o.cabang)!);
    divisiIdOrang.set(o.id, o.divisiId ?? null);
    departemenIdOrang.set(o.id, o.departemenId ?? null);
    if (o.masaKerjaBulan !== null && o.masaKerjaBulan !== undefined && o.masaKerjaBulan < p.batasPegawaiBaruBulan) pegawaiBaru.add(o.id);
  }
  const unitPola = new Map<string, UnitPola>(data.unit.map((u) => [u.id, { id: u.id, nama: u.nama, jenis: u.jenis, indukId: u.indukId ?? null, urutan: urutanUnit.get(u.id)! }]));
  const kepala = new Set(data.unit.map((u) => u.kepalaId).filter((x): x is string => !!x));
  return {
    data,
    p,
    dasar,
    modeUtama: MODE_UTAMA[p.metodeDataHilang],
    divisi: divisiUnit.map((u) => ({ id: u.id, nama: u.nama, sifatKerja: u.sifatKerja, statusSifatKerja: u.statusSifatKerja })),
    divisiOrang,
    cabang: cabangNama,
    cabangOrang,
    unitPola,
    divisiIdOrang,
    departemenIdOrang,
    pegawaiBaru,
    kepala,
  };
}

function kelompokDari(g: Graf, peta: Map<string, number>): Int32Array {
  const k = new Int32Array(g.n);
  for (let i = 0; i < g.n; i++) k[i] = peta.get(g.ids[i]) ?? -1;
  return k;
}

const acakUntuk = (p: ParameterAnalisis, label: string) => buatAcak(turunanSeed(p.seed, label));

// ---------------------------------------------------------------- inti per graf

interface Inti {
  kelDiv: Int32Array;
  ukuranDiv: UkuranKelompok[];
  silo: ReturnType<typeof analisisSilo>;
  kelCab: Int32Array;
  ukuranCab: UkuranKelompok[];
}

/**
 * Bagian yang dipakai juga oleh uji 7 dan uji 11: ukuran per divisi, uji silo, ukuran per cabang.
 * `distribusiDiv` (permutasi label) hanya dihitung untuk hasil utama.
 */
function hitungInti(g: Graf, ctx: Konteks, kunci: string, distribusiDiv: DistribusiPermutasi | null): Inti {
  const K = ctx.divisi.length;
  const kelDiv = kelompokDari(g, ctx.divisiOrang);
  const ukuranDiv = ukuranKelompok(g, kelDiv, K);
  const silo = analisisSilo(ukuranDiv, ctx.divisi, distribusiDiv, ctx.p, acakUntuk(ctx.p, `acak-terkendali:div:${kunci}`), g.n);
  const kelCab = kelompokDari(g, ctx.cabangOrang);
  const ukuranCab = ukuranKelompok(g, kelCab, ctx.cabang.length);
  return { kelDiv, ukuranDiv, silo, kelCab, ukuranCab };
}

/** Label yang dibandingkan uji 7 dan uji 11: kategori kecenderungan ke dalam + label silo per divisi, kategori keterhubungan per cabang. */
function labelPembanding(inti: Inti, ctx: Konteks, jaringan: string): Map<string, string> {
  const m = new Map<string, string>();
  inti.silo.kelompok.forEach((s, k) => {
    m.set(`${jaringan}|${ctx.divisi[k].id}`, `${s.kategori ?? 'netral'}${s.labelSilo ? ' · berpotensi silo' : ''}`);
  });
  if (ctx.cabang.length >= 2) {
    const kh = analisisKeterhubungan(inti.ukuranCab, null, ctx.p);
    kh.forEach((h, k) => m.set(`${jaringan}|cabang:${ctx.cabang[k]}`, h.kategori ?? 'netral'));
  }
  return m;
}

function bandingkanLabel(dasar: Map<string, string>, lain: Map<string, string>): PerubahanLabel[] {
  const out: PerubahanLabel[] = [];
  for (const [k, v] of dasar) {
    const w = lain.get(k) ?? 'netral';
    if (w !== v) {
      const [jaringan, kelompok] = k.split('|');
      out.push({ jaringan, kelompok, sebelum: v, sesudah: w });
    }
  }
  return out;
}

function hitungJaringan(g: Graf, ctx: Konteks, kunci: string, label: string, gabungan: boolean): { hasil: HasilJaringan; inti: Inti; daftar: DaftarPeran } {
  const p = ctx.p;
  const K = ctx.divisi.length;
  const kelDivAwal = kelompokDari(g, ctx.divisiOrang);
  const distribusiDiv = distribusiPermutasi(g, kelDivAwal, K, p.jumlahPermutasi, acakUntuk(p, `perm:div:${kunci}`));
  const inti = hitungInti(g, ctx, kunci, distribusiDiv);
  const { kelDiv, ukuranDiv, silo, kelCab, ukuranCab } = inti;
  const baru = (i: number) => ctx.pegawaiBaru.has(g.ids[i]);

  const pusat = analisisPusatInformasi(g, kelDiv, ukuranDiv, distribusiDiv, p);
  const terasing = analisisKeterasingan(g, kelDiv, K, baru, p.tingkatTemuanKeliru, p.keterasinganMinimalOrang);
  const keterhubungan =
    ctx.cabang.length >= 2
      ? analisisKeterhubungan(ukuranCab, distribusiPermutasi(g, kelCab, ctx.cabang.length, p.jumlahPermutasi, acakUntuk(p, `perm:cab:${kunci}`)), p)
      : [];

  const nilai = nilaiPeran(g, kelDiv);
  const daftar = tetapkanPeran(g, nilai, p.batasPeran, { batasPinggiran: p.batasPinggiran, pegawaiBaru: baru });
  const bTak = betweenness(g, { berarah: false });
  const keluar = derajatKeluar(g);
  const rekan = rekanBerbeda(g);
  const luarDiv = skorPenjembatan(g, kelDiv);

  const sedikit = gabungan
    ? []
    : analisisSedikitOrang(
        g,
        { divisi: g.ids.map((id) => ctx.divisiIdOrang.get(id) ?? null), departemen: g.ids.map((id) => ctx.departemenIdOrang.get(id) ?? null) },
        ctx.unitPola,
        new Set(daftar.penjembatanBatas),
        p,
        acakUntuk(p, `perm:sedikit:${kunci}`),
      );

  const masuk = nilai.derajatMasuk;
  const tanpaKepala: number[] = [];
  for (let i = 0; i < g.n; i++) if (!ctx.kepala.has(g.ids[i])) tanpaKepala.push(masuk[i]);
  const lintas = porsiLintasKelompok(g, kelDiv, K);

  const perDivisi: DivisiDiJaringan[] = ctx.divisi.map((d, k) => {
    const peran: Record<Peran, number> = { penghubung_sentral: 0, penjembatan_batas: 0, perantara_informasi: 0, pinggiran: 0 };
    for (let i = 0; i < g.n; i++) if (kelDiv[i] === k && daftar.peranUtama[i]) peran[daftar.peranUtama[i]!]++;
    return {
      divisiId: d.id,
      anggota: ukuranDiv[k].anggota,
      responden: ukuranDiv[k].pengirim,
      ukuran: ukuranDiv[k],
      silo: silo.kelompok[k],
      pusatInformasi: pusat[k],
      keterasingan: terasing[k],
      peran,
    };
  });

  const ids = (xs: number[]) => xs.map((i) => g.ids[i]);
  const hasil: HasilJaringan = {
    kunci,
    label,
    gabungan,
    jumlahTitik: g.n,
    jumlahHubungan: g.jumlahSisi,
    kerapatan: kerapatan(g),
    porsiLintasDivisi: lintas.porsi,
    acuanAcakLintasDivisi: lintas.acuanAcak,
    timbalBalik: timbalBalik(g).porsi,
    kesepakatanDuaPihak: timbalBalik(g, true).porsi,
    konsentrasi10: konsentrasiTeratas(masuk, p.batasPeran),
    konsentrasi10TanpaKepala: ctx.kepala.size ? konsentrasiTeratas(tanpaKepala, p.batasPeran) : null,
    gini: gini(masuk),
    sentralisasiDerajatMasuk: sentralisasiDerajatMasuk(g),
    sentralisasiBetweenness: sentralisasiBetweenness(nilai.betweenness),
    medianKerapatan: silo.medianKerapatan,
    medianKeLuar: silo.medianKeLuar,
    perDivisi,
    perCabang: keterhubungan.map((h, k) => ({ cabang: ctx.cabang[k], keterhubungan: h })),
    sedikitOrang: sedikit,
    peran: {
      penghubungSentral: ids(daftar.penghubungSentral),
      penjembatanBatas: ids(daftar.penjembatanBatas),
      perantaraInformasi: ids(daftar.perantaraInformasi),
      pinggiran: ids(daftar.pinggiran),
      orangKunci: ids(daftar.orangKunci),
    },
    orang: g.ids.map((id, i) => ({
      id,
      derajatMasuk: masuk[i],
      derajatKeluar: keluar[i],
      rekan: rekan[i],
      rekanLuarDivisi: luarDiv[i],
      betweenness: nilai.betweenness[i],
      betweennessTakBerarah: bTak[i],
      peranUtama: daftar.peranUtama[i],
    })),
    jackknife: null,
  };
  return { hasil, inti, daftar };
}

function ringkasJackknife(j: HasilJackknife): RingkasJackknife {
  const ke = (m: Map<string, number>) => [...m].map(([id, bertahan]) => ({ id, bertahan }));
  return { putaran: j.putaran, sampel: j.sampel, orangKunci: ke(j.orangKunci), penghubungSentral: ke(j.penghubungSentral), penjembatanBatas: ke(j.penjembatanBatas) };
}

// ---------------------------------------------------------------- respons

function hitungRespons(orang: DataGelombang['orang']): Respons {
  const r = { diundang: 0, selesai: 0, sebagian: 0, belumMulai: 0, tidakIkut: 0 };
  for (const o of orang) {
    if (!o.diundang) continue;
    r.diundang++;
    if (o.status === 'complete') r.selesai++;
    else if (o.status === 'partial') r.sebagian++;
    else if (o.status === 'declined') r.tidakIkut++;
    else r.belumMulai++;
  }
  const persen = r.diundang ? (100 * r.selesai) / r.diundang : null;
  return { ...r, persen, kategori: kategoriTingkatRespons(persen) };
}

// ---------------------------------------------------------------- utama

/**
 * Hitung semua angka analisis satu gelombang.
 * @param data data gelombang (lihat tipe.ts)
 * @param ubahParameter nilai parameter yang diubah tim analis; selebihnya nilai rekomendasi
 */
export function analisisGelombang(dataMasuk: DataGelombang, ubahParameter: Partial<ParameterAnalisis> = {}): HasilAnalisis {
  const p = siapkanParameter(ubahParameter);
  const data = kanonkanData(dataMasuk);
  const ctx = buatKonteks(data, p);
  const { dasar, modeUtama } = ctx;
  const catatan: string[] = [];
  if (dasar.pilihanDibuang) catatan.push(`${dasar.pilihanDibuang} pilihan dibuang karena rekan tidak dikenal atau memilih diri sendiri.`);

  // ---- respons
  const respons = {
    total: hitungRespons(data.orang),
    perDivisi: ctx.divisi.map((d) => ({ divisiId: d.id, ...hitungRespons(data.orang.filter((o) => o.divisiId === d.id)) })),
    perCabang: ctx.cabang.map((c) => ({ cabang: c, ...hitungRespons(data.orang.filter((o) => o.cabang === c)) })),
  };
  const responsUnit = new Map<string, Respons>();
  for (const u of data.unit) responsUnit.set(u.id, hitungRespons(data.orang.filter((o) => o.divisiId === u.id || o.departemenId === u.id)));
  for (const c of respons.perCabang) responsUnit.set(`cabang:${c.cabang}`, c);

  // ---- jaringan
  const kunciGabungan = p.jaringanGabungan.length ? p.jaringanGabungan : dasar.jaringan.map((j) => j.kunci);
  const sisiGabungan = satukanSisi(
    dasar.jaringan.filter((j) => kunciGabungan.includes(j.kunci)).map((j) => j.sisi),
    dasar.ids.length,
  );
  const graf = new Map<string, Graf>();
  const hasilJaringan: HasilJaringan[] = [];
  const intiUtama = new Map<string, Inti>();
  for (const j of dasar.jaringan) {
    const g = bentukGraf(dasar, j.sisi, modeUtama);
    graf.set(j.kunci, g);
    const { hasil, inti } = hitungJaringan(g, ctx, j.kunci, j.label, false);
    intiUtama.set(j.kunci, inti);
    // Jackknife daftar orang kunci, penghubung sentral, penjembatan batas.
    const jk = jackknife(
      dasar,
      j.sisi,
      modeUtama,
      g,
      (gg) => kelompokDari(gg, ctx.divisiOrang),
      { orangKunci: hasil.peran.orangKunci, penghubungSentral: hasil.peran.penghubungSentral, penjembatanBatas: hasil.peran.penjembatanBatas },
      p.batasPeran,
      { maksPutaran: p.jackknifeMaksPutaran, anggaranKerja: p.jackknifeAnggaranKerja },
      acakUntuk(p, `jackknife:${j.kunci}`),
    );
    hasil.jackknife = ringkasJackknife(jk);
    if (jk.sampel) catatan.push(`Jackknife ${j.label}: ${jk.putaran} putaran sampel dari ${dasar.lengkap.reduce((a, b) => a + b, 0)} responden.`);
    hasilJaringan.push(hasil);
  }
  if (dasar.jaringan.length >= 2) {
    const g = bentukGraf(dasar, sisiGabungan, modeUtama);
    graf.set(KUNCI_GABUNGAN, g);
    hasilJaringan.push(hitungJaringan(g, ctx, KUNCI_GABUNGAN, 'Gabungan', true).hasil);
  }
  const grafJaringan = dasar.jaringan.filter((j) => kunciGabungan.includes(j.kunci)).map((j) => graf.get(j.kunci)!);
  const berlapis = { ...hubunganBerlapis(grafJaringan, p.batasBerlapis), jaringan: kunciGabungan };

  // ---- uji kualitas
  const uji = hitungUjiKualitas(ctx, graf, hasilJaringan, intiUtama, sisiGabungan, respons);

  // ---- hipotesis awal
  const hipotesis = susunHipotesis(ctx, hasilJaringan, uji, responsUnit);

  return { versiMesin: VERSI_MESIN, parameter: p, modeUtama, respons, jaringan: hasilJaringan, berlapis, ujiKualitas: uji, hipotesis, catatan };
}

function hitungUjiKualitas(
  ctx: Konteks,
  graf: Map<string, Graf>,
  hasilJaringan: HasilJaringan[],
  intiUtama: Map<string, Inti>,
  sisiGabungan: Int32Array,
  respons: HasilAnalisis['respons'],
): HasilUjiKualitas[] {
  const { p, dasar, data, modeUtama } = ctx;
  const jaringan = dasar.jaringan;
  const namaDivisi = new Map(ctx.divisi.map((d) => [d.id, d.nama]));

  // Uji 1
  const u1 = uji1TingkatRespons(
    { selesai: respons.total.selesai, diundang: respons.total.diundang },
    respons.perDivisi.map((d) => ({ id: d.divisiId, nama: namaDivisi.get(d.divisiId) ?? d.divisiId, selesai: d.selesai, diundang: d.diundang })),
    p,
  );

  // Uji 2: sebutan (pemilih berbeda) di Gabungan apa adanya, untuk peserta yang diundang.
  const gAda = bentukGraf(dasar, sisiGabungan, 'apa_adanya');
  const masukAda = derajatMasuk(gAda);
  const diundang = new Map(data.orang.map((o) => [o.id, o.diundang]));
  const sebutanSemua: number[] = [];
  const sebutanBelum: number[] = [];
  for (let i = 0; i < gAda.n; i++) {
    if (!diundang.get(gAda.ids[i])) continue;
    sebutanSemua.push(masukAda[i]);
    if (!gAda.pengirim[i]) sebutanBelum.push(masukAda[i]);
  }
  const u2 = uji2PosisiBelumMengisi({ sebutanBelumMengisi: sebutanBelum, sebutanSemua }, p);

  // Uji 3 dan responden yang menyentuh batas (uji 7).
  const butirRekan = new Set(data.butir.filter((b) => !b.kind || b.kind === 'rekan').map((b) => b.code));
  const jumlahPilih = new Map<string, number>();
  for (const x of data.pilihan) if (butirRekan.has(x.itemCode)) jumlahPilih.set(`${x.pemilihId}|${x.itemCode}`, (jumlahPilih.get(`${x.pemilihId}|${x.itemCode}`) ?? 0) + 1);
  const butirPenuh = new Map<string, number>();
  for (const [k, c] of jumlahPilih) if (c >= data.batasPilihan) butirPenuh.set(k.split('|')[0], (butirPenuh.get(k.split('|')[0]) ?? 0) + 1);
  const butirTidakAda = new Map<string, number>();
  for (const s of data.statusButir ?? []) if (s.status === 'none' && butirRekan.has(s.itemCode)) butirTidakAda.set(s.pemilihId, (butirTidakAda.get(s.pemilihId) ?? 0) + 1);
  const lengkap = data.orang.filter((o) => o.status === 'complete');
  const menyentuhBatas = new Set(lengkap.filter((o) => (butirPenuh.get(o.id) ?? 0) >= POLA_BATAS_MIN_BUTIR).map((o) => o.id));
  const banyakTidakAda = new Set(lengkap.filter((o) => (butirTidakAda.get(o.id) ?? 0) >= POLA_TIDAK_ADA_MIN_BUTIR).map((o) => o.id));
  const u3 = uji3PolaEkstrem(
    {
      perDivisi: ctx.divisi.map((d) => {
        const r = lengkap.filter((o) => o.divisiId === d.id);
        return { id: d.id, nama: d.nama, responden: r.length, ekstrem: r.filter((o) => menyentuhBatas.has(o.id) || banyakTidakAda.has(o.id)).length };
      }),
      batasPenuh: menyentuhBatas.size,
      tidakAdaSesuai: banyakTidakAda.size,
    },
    p,
  );

  // Uji 4: selalu dari data apa adanya (imputasi membuat pasangan timbal balik dengan sendirinya).
  const u4 = uji4KesepakatanDuaPihak(
    jaringan.map((j) => {
      const g = modeUtama === 'apa_adanya' ? graf.get(j.kunci)! : bentukGraf(dasar, j.sisi, 'apa_adanya');
      return { kunci: j.kunci, label: j.label, porsi: timbalBalik(g, true).porsi };
    }),
  );

  // Uji 5
  const kunciPerJaringan = jaringan.map((j) => kunciSisi(graf.get(j.kunci)!));
  const pasangan: Parameters<typeof uji5KemiripanJaringan>[0] = [];
  for (let a = 0; a < jaringan.length; a++)
    for (let b = a + 1; b < jaringan.length; b++)
      pasangan.push({ a: jaringan[a].kunci, b: jaringan[b].kunci, labelA: jaringan[a].label, labelB: jaringan[b].label, kemiripan: kemiripanJaringan(kunciPerJaringan[a], kunciPerJaringan[b]) });
  const u5 = uji5KemiripanJaringan(pasangan, p);

  // Uji 6
  const u6 = uji6TumpangTindihFormal(
    hasilJaringan.filter((h) => !h.gabungan).map((h) => ({ kunci: h.kunci, label: h.label, porsiDalamDivisi: h.porsiLintasDivisi === null ? null : 1 - h.porsiLintasDivisi })),
  );

  // Label dasar untuk uji 7 dan 11.
  const labelUtama = new Map<string, string>();
  for (const j of jaringan) for (const [k, v] of labelPembanding(intiUtama.get(j.kunci)!, ctx, j.kunci)) labelUtama.set(k, v);

  // Uji 7: tanpa responden yang menyentuh batas pilihan di ≥ 3 pertanyaan.
  let perubahan7: PerubahanLabel[] = [];
  if (menyentuhBatas.size) {
    const tanpa = new Set([...menyentuhBatas].map((id) => dasar.indeks.get(id)!));
    const lain = new Map<string, string>();
    for (const j of jaringan) for (const [k, v] of labelPembanding(hitungInti(bentukGraf(dasar, j.sisi, modeUtama, tanpa), ctx, j.kunci, null), ctx, j.kunci)) lain.set(k, v);
    perubahan7 = bandingkanLabel(labelUtama, lain);
  }
  const u7 = uji7KepekaanBatasPilihan({ responden: menyentuhBatas.size, perubahan: perubahan7 });

  // Uji 8
  let nama = 0;
  let bertahan = 0;
  let putaranMin = Infinity;
  let sampel = false;
  for (const h of hasilJaringan) {
    if (!h.jackknife) continue;
    nama += h.jackknife.orangKunci.length;
    bertahan += h.jackknife.orangKunci.filter((x) => x.bertahan >= p.uji8Bertahan - 1e-12).length;
    putaranMin = Math.min(putaranMin, h.jackknife.putaran);
    sampel ||= h.jackknife.sampel;
  }
  const u8 = uji8Jackknife({ nama, bertahan, putaranMin: Number.isFinite(putaranMin) ? putaranMin : 0, sampel }, p);

  // Uji 9
  const berbeda: { jaringan: string; kelompok: string }[] = [];
  const tidakBerbeda: { jaringan: string; kelompok: string }[] = [];
  for (const h of hasilJaringan) {
    if (h.gabungan) continue;
    for (const d of h.perDivisi) {
      if (!d.silo.permutasi) continue;
      (d.silo.lebihKeDalam ? berbeda : tidakBerbeda).push({ jaringan: h.kunci, kelompok: d.divisiId });
    }
  }
  const u9 = uji9Permutasi({ berbeda, tidakBerbeda, jumlahPermutasi: p.jumlahPermutasi });

  // Uji 10
  const u10 = uji10Informan(data.informan);

  // Uji 11: bandingkan data apa adanya dengan imputasi timbal balik dan hanya responden lengkap.
  let perubahan11: PerubahanLabel[] = [];
  const jalan11 = p.metodeDataHilang === 'imp';
  if (jalan11) {
    for (const mode of ['imputasi_timbal_balik', 'responden_lengkap'] as const) {
      const lain = new Map<string, string>();
      for (const j of jaringan) for (const [k, v] of labelPembanding(hitungInti(bentukGraf(dasar, j.sisi, mode), ctx, j.kunci, null), ctx, j.kunci)) lain.set(k, v);
      for (const c of bandingkanLabel(labelUtama, lain)) {
        if (!perubahan11.some((x) => x.jaringan === c.jaringan && x.kelompok === c.kelompok)) perubahan11.push(c);
      }
    }
    const kunciKelompok = (k: string) => {
      const u = ctx.unitPola.get(k);
      return u ? `u${String(u.urutan).padStart(6, '0')}` : k;
    };
    perubahan11 = perubahan11.sort((a, b) => banding(a.jaringan, b.jaringan) || banding(kunciKelompok(a.kelompok), kunciKelompok(b.kelompok)));
  }
  const u11 = uji11KepekaanDataHilang({
    dijalankan: jalan11,
    perubahan: perubahan11,
    belumMengisi: respons.total.diundang - respons.total.selesai,
    diundang: respons.total.diundang,
  });

  return [u1, u2, u3, u4, u5, u6, u7, u8, u9, u10, u11];
}

// ---------------------------------------------------------------- hipotesis

function susunHipotesis(ctx: Konteks, hasilJaringan: HasilJaringan[], uji: HasilUjiKualitas[], responsUnit: Map<string, Respons>): HipotesisAwal[] {
  const p = ctx.p;
  const out: HipotesisAwal[] = [];
  const induk = (id: string) => ctx.unitPola.get(id)?.indukId ?? null;
  const jaringanBiasa = hasilJaringan.filter((h) => !h.gabungan);

  // Hitung jaringan tempat pola muncul (untuk kategori ketergantungan dan keterasingan).
  const jumlahTerpusat = new Map<string, number>();
  const jumlahTerasing = new Map<string, number>();
  for (const h of jaringanBiasa) {
    for (const s of h.sedikitOrang) if (s.terpusat) jumlahTerpusat.set(`${s.unitA}|${s.unitB}`, (jumlahTerpusat.get(`${s.unitA}|${s.unitB}`) ?? 0) + 1);
    for (const d of h.perDivisi) if (d.keterasingan.lebihTerasing) jumlahTerasing.set(d.divisiId, (jumlahTerasing.get(d.divisiId) ?? 0) + 1);
  }

  const ujiTerkait = (jaringan: string, kelompok: string[], adaOrangKunci: boolean) => {
    const kel = new Set(kelompok.flatMap((k) => [k, induk(k)].filter((x): x is string => !!x)));
    const kena = uji.filter(
      (u) =>
        u.terdampak.semua ||
        u.terdampak.jaringan.includes(jaringan) ||
        u.terdampak.kelompok.some((k) => (k.jaringan === null || k.jaringan === jaringan) && kel.has(k.kelompok)) ||
        (u.terdampak.temuanOrangKunci && adaOrangKunci),
    );
    return { perlu: kena.filter((u) => u.status === 'perlu_perhatian').map((u) => u.no), gagal: kena.filter((u) => u.status === 'gagal').map((u) => u.no) };
  };
  const tipis = (kelompok: string[]) => {
    const rs = kelompok.map((k) => responsUnit.get(k)).filter((r): r is Respons => !!r);
    if (!rs.length) return { persen: null, ukuran: null };
    const ps = rs.map((r) => r.persen).filter((x): x is number => x !== null);
    return { persen: ps.length ? Math.min(...ps) : null, ukuran: Math.min(...rs.map((r) => r.selesai)) };
  };
  const tambah = (h: Omit<HipotesisAwal, 'keyakinan' | 'ujiPerluPerhatian' | 'ujiGagal'>) => {
    const t = ujiTerkait(h.jaringan, h.kelompok, h.orangKunci.length > 0);
    const dt = tipis(h.kelompok);
    const keyakinan = nilaiKeyakinan(
      {
        lolosPermutasi: h.lolosPermutasi,
        caraTerpenuhi: h.caraTerpenuhi,
        caraBerlaku: h.caraBerlaku,
        ujiPerluPerhatian: t.perlu,
        ujiGagal: t.gagal,
        tingkatResponsKelompok: dt.persen,
        ukuranKelompok: dt.ukuran,
        ketahanan: h.ketahanan,
        orangPenentu: h.orangPenentu,
      },
      p,
    );
    out.push({ ...h, ujiPerluPerhatian: t.perlu, ujiGagal: t.gagal, keyakinan });
  };

  for (const h of jaringanBiasa) {
    const jk = h.jackknife;
    /** Porsi bertahan terendah dari orang yang disebut, di daftar mana pun mereka berada; null bila tidak ada di daftar. */
    const bertahan = (daftar: ({ id: string; bertahan: number }[] | undefined)[], ids: string[]) => {
      const cari = new Set(ids);
      const v = daftar.flatMap((d) => (d ?? []).filter((x) => cari.has(x.id)).map((x) => x.bertahan));
      return v.length ? Math.min(...v) : null;
    };
    for (const d of h.perDivisi) {
      const s = d.silo;
      // Silo: minimal satu cara terpenuhi.
      if (s.caraMedian || s.caraTertil || s.caraPermutasi) {
        tambah({
          kunci: `silo:${h.kunci}:${d.divisiId}`,
          jenis: 'silo',
          jaringan: h.kunci,
          labelJaringan: h.label,
          kelompok: [d.divisiId],
          angka: { kerapatanDalam: s.kerapatanDalam, medianKerapatan: h.medianKerapatan, keLuarPerAnggota: s.keLuarPerAnggota, medianKeLuar: h.medianKeLuar, indeksEI: s.indeksEI, z: s.permutasi?.z ?? null },
          caraTerpenuhi: s.jumlahCara,
          caraBerlaku: 3,
          lolosPermutasi: s.permutasi ? s.lebihKeDalam : null,
          p: s.permutasi?.p ?? null,
          q: s.permutasi?.q ?? null,
          orangKunci: [],
          ketahanan: null,
          orangPenentu: null,
          kategori: s.kategori,
          sifatKerjaDiisiAnalis: s.sifatKerjaDiisiAnalis,
        });
      } else if (s.keLuarDiBawahMedian && s.keLuarPerAnggota !== null && h.medianKeLuar !== null && s.keLuarPerAnggota <= (2 / 3) * h.medianKeLuar + 1e-12) {
        // Penyaring awal: ke luar jauh di bawah median tanpa cara uji silo yang terpenuhi (contoh T5).
        tambah({
          kunci: `penyaring:${h.kunci}:${d.divisiId}`,
          jenis: 'penyaring_ke_luar',
          jaringan: h.kunci,
          labelJaringan: h.label,
          kelompok: [d.divisiId],
          angka: { keLuarPerAnggota: s.keLuarPerAnggota, medianKeLuar: h.medianKeLuar, kerapatanDalam: s.kerapatanDalam, medianKerapatan: h.medianKerapatan, indeksEI: s.indeksEI },
          caraTerpenuhi: 0,
          caraBerlaku: 3,
          lolosPermutasi: s.permutasi ? s.lebihKeDalam : null,
          p: s.permutasi?.p ?? null,
          q: s.permutasi?.q ?? null,
          orangKunci: [],
          ketahanan: null,
          orangPenentu: null,
          kategori: s.kategori,
          sifatKerjaDiisiAnalis: s.sifatKerjaDiisiAnalis,
        });
      }
      const pi = d.pusatInformasi;
      if (pi.memenuhiAturan) {
        tambah({
          kunci: `pusat:${h.kunci}:${d.divisiId}`,
          jenis: 'pusat_informasi',
          jaringan: h.kunci,
          labelJaringan: h.label,
          kelompok: [d.divisiId],
          angka: { porsiSebutan: pi.porsiSebutan, porsiPegawai: pi.porsiPegawai, konsentrasiTeratas: pi.konsentrasiTeratas, jumlahTeratas: pi.orangTeratas.length },
          caraTerpenuhi: 1,
          caraBerlaku: 1,
          lolosPermutasi: pi.permutasi ? pi.permutasi.signifikan : null,
          p: pi.permutasi?.p ?? null,
          q: pi.permutasi?.q ?? null,
          orangKunci: pi.orangTeratas,
          ketahanan: bertahan([jk?.penghubungSentral, jk?.orangKunci], pi.orangTeratas),
          orangPenentu: pi.pengirimBerbeda,
          kategori: null,
          sifatKerjaDiisiAnalis: false,
        });
      }
      const kt = d.keterasingan;
      if (kt.lebihTerasing) {
        tambah({
          kunci: `terasing:${h.kunci}:${d.divisiId}`,
          jenis: 'keterasingan',
          jaringan: h.kunci,
          labelJaringan: h.label,
          kelompok: [d.divisiId],
          angka: { porsiTanpaSebutan: kt.porsiTanpaSebutan, peluangAcak: kt.peluangAcak, tanpaSebutan: kt.tanpaSebutan, anggotaDihitung: kt.anggotaDihitung },
          caraTerpenuhi: 1,
          caraBerlaku: 1,
          lolosPermutasi: true,
          p: kt.p,
          q: kt.q,
          orangKunci: [],
          ketahanan: null,
          orangPenentu: kt.tanpaSebutan,
          kategori: kategoriMenurutJumlahJaringan(jumlahTerasing.get(d.divisiId) ?? 0),
          sifatKerjaDiisiAnalis: false,
        });
      }
    }
    for (const s of h.sedikitOrang) {
      tambah({
        kunci: `sedikit:${h.kunci}:${s.unitA}:${s.unitB}`,
        jenis: 'sedikit_orang',
        jaringan: h.kunci,
        labelJaringan: h.label,
        kelompok: [s.unitA, s.unitB],
        angka: { porsi: s.porsi, jumlahOrang: s.jumlahOrang, hubungan: s.hubungan },
        caraTerpenuhi: 1,
        caraBerlaku: 1,
        lolosPermutasi: s.permutasi ? s.permutasi.signifikan : null,
        p: s.permutasi?.p ?? null,
        q: s.permutasi?.q ?? null,
        orangKunci: s.orang,
        ketahanan: bertahan([jk?.penjembatanBatas], s.orang),
        orangPenentu: s.jumlahOrang,
        kategori: s.terpusat ? kategoriMenurutJumlahJaringan(jumlahTerpusat.get(`${s.unitA}|${s.unitB}`) ?? 0) : 'baik',
        sifatKerjaDiisiAnalis: false,
      });
    }
    for (const c of h.perCabang) {
      const kh = c.keterhubungan;
      if (!kh.kurangTerhubung) continue;
      tambah({
        kunci: `cabang:${h.kunci}:${c.cabang}`,
        jenis: 'kurang_terhubung',
        jaringan: h.kunci,
        labelJaringan: h.label,
        kelompok: [`cabang:${c.cabang}`],
        angka: { rataDariLuar: kh.rataDariLuar, rataCabangLain: kh.rataKelompokLain, rasio: kh.rasio },
        caraTerpenuhi: 1,
        caraBerlaku: 1,
        lolosPermutasi: kh.permutasi ? kh.permutasi.signifikan : null,
        p: kh.permutasi?.p ?? null,
        q: kh.permutasi?.q ?? null,
        orangKunci: [],
        ketahanan: null,
        orangPenentu: null,
        kategori: kh.permutasi?.signifikan ? 'perlu_perhatian' : null,
        sifatKerjaDiisiAnalis: false,
      });
    }
  }
  // Kunci urut = kunci hipotesis dengan id unit diganti urutan kanonik unit, agar seri tidak dipecah oleh UUID.
  const kunciUrut = new Map(
    out.map((h) => [
      h,
      h.kunci
        .split(':')
        .map((x) => {
          const u = ctx.unitPola.get(x);
          return u ? `u${String(u.urutan).padStart(6, '0')}` : x;
        })
        .join(':'),
    ]),
  );
  return out.sort((a, b) => bandingkanHipotesis(a, b) || banding(kunciUrut.get(a)!, kunciUrut.get(b)!));
}

/**
 * Urutan hipotesis (dan urutan penomoran T draf baru), kanon §12.5:
 * bukan temuan paling akhir; lalu kategori Alert > Perlu perhatian > Baik > netral; lalu keyakinan Tinggi > Sedang > Rendah.
 * Seri berikutnya dipecah dengan kunci (lihat susunHipotesis).
 */
export function bandingkanHipotesis(a: Pick<HipotesisAwal, 'keyakinan' | 'kategori'>, b: Pick<HipotesisAwal, 'keyakinan' | 'kategori'>): number {
  const bukanA = a.keyakinan.tingkat === 'bukan_temuan' ? 1 : 0;
  const bukanB = b.keyakinan.tingkat === 'bukan_temuan' ? 1 : 0;
  return bukanA - bukanB || urutanKategori(b.kategori) - urutanKategori(a.kategori) || urutanKeyakinan(b.keyakinan.tingkat) - urutanKeyakinan(a.keyakinan.tingkat);
}

function urutanKategori(k: KategoriWarna | null): number {
  return k === null ? 0 : { alert: 3, perlu_perhatian: 2, baik: 1 }[k];
}

function urutanKeyakinan(t: TingkatKeyakinan): number {
  return { tinggi: 3, sedang: 2, rendah: 1, bukan_temuan: 0 }[t];
}
