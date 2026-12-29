/**
 * Keluaran agregat untuk manajemen (E7, E9) dan kepala divisi (E8, E9).
 * - Tanpa identitas orang: tidak ada id, daftar peran, atau orang kunci. Jumlah orang pada temuan "sedikit orang" tidak ditulis.
 * - Divisi dengan responden di bawah ukuran kelompok minimal digabung dan tidak diberi warna sendiri.
 * - Kepala divisi hanya melihat divisinya, pembanding median, dan temuan lintas divisi yang menyebut divisinya
 *   (nama unit pasangan boleh tampil; departemen pasangan < minimal hanya ditulis nama divisinya; keputusan G2-7).
 * Setiap keluaran diperiksa `pastikanTanpaIdentitas` sebelum dikembalikan.
 */
import type { HasilAnalisis, HasilJaringan, HipotesisAwal, JenisHipotesis } from './mesin';
import { gabungKelompokKecil, pastikanTanpaIdentitas } from './privasi';
import type { DataGelombang, KategoriWarna, Peran, TingkatKeyakinan } from './tipe';

export interface KelompokAgregat {
  nama: string;
  digabung: boolean;
  responden: number;
  kerapatanDalam: number | null;
  keLuarPerAnggota: number | null;
  indeksEI: number | null;
  kategoriKecenderungan: KategoriWarna | null;
  labelSilo: boolean;
  peran: Record<Peran, number>;
}

export interface JaringanAgregat {
  kunci: string;
  label: string;
  jumlahHubungan: number;
  porsiLintasDivisi: number | null;
  acuanAcakLintasDivisi: number | null;
  timbalBalik: number | null;
  konsentrasi10: number;
  konsentrasi10TanpaKepala: number | null;
  gini: number;
  medianKerapatan: number | null;
  medianKeLuar: number | null;
  kelompok: KelompokAgregat[];
}

export interface TemuanAgregat {
  kunci: string;
  jenis: JenisHipotesis;
  jaringan: string;
  labelJaringan: string;
  /** Nama unit (atau gabungan / divisi induk bila unit terlalu kecil). */
  unit: string[];
  angka: Record<string, number | null>;
  /** true pada temuan yang bertumpu pada sedikit orang: tulis "sedikit orang", bukan jumlahnya. */
  sedikitOrang: boolean;
  keyakinan: TingkatKeyakinan;
  dugaan: boolean;
  kategori: KategoriWarna | null;
}

export interface TampilanManajemen {
  versiMesin: string;
  respons: { persen: number | null; kategori: KategoriWarna | null; selesai: number; diundang: number; perKelompok: { nama: string; digabung: boolean; persen: number | null; kategori: KategoriWarna | null }[] };
  jaringan: JaringanAgregat[];
  berlapis: { porsi: number | null; perJumlahJaringan: number[] };
  temuan: TemuanAgregat[];
}

export interface TampilanKepalaDivisi {
  versiMesin: string;
  divisi: string;
  digabung: boolean;
  /** Divisi (gabungan) tetap di bawah ukuran minimal: hanya angka respons yang tampil. */
  terlaluKecil: boolean;
  respons: { persen: number | null; kategori: KategoriWarna | null; selesai: number; diundang: number };
  jaringan: { kunci: string; label: string; medianKerapatan: number | null; medianKeLuar: number | null; divisi: KelompokAgregat | null }[];
  temuan: TemuanAgregat[];
}

const PERAN_KOSONG = (): Record<Peran, number> => ({ penghubung_sentral: 0, penjembatan_batas: 0, perantara_informasi: 0, pinggiran: 0 });

function identitas(data: DataGelombang): string[] {
  return data.orang.map((o) => o.id);
}

function petaGabung(hasil: HasilAnalisis, data: DataGelombang) {
  const nama = new Map(data.unit.map((u) => [u.id, u.nama]));
  const g = gabungKelompokKecil(
    hasil.respons.perDivisi.map((d) => ({ id: d.divisiId, nama: nama.get(d.divisiId) ?? d.divisiId, ukuran: d.selesai })),
    hasil.parameter.kelompokMinimal,
  );
  return { ...g, nama };
}

function kelompokJaringan(h: HasilJaringan, gab: ReturnType<typeof petaGabung>): KelompokAgregat[] {
  return gab.gabungan.map((k) => {
    const anggota = h.perDivisi.filter((d) => k.anggota.includes(d.divisiId));
    const peran = PERAN_KOSONG();
    for (const d of anggota) for (const r of Object.keys(peran) as Peran[]) peran[r] += d.peran[r];
    const satu = !k.digabung && anggota.length === 1 ? anggota[0] : null;
    return {
      nama: k.nama,
      digabung: k.digabung,
      responden: anggota.reduce((a, d) => a + d.responden, 0),
      kerapatanDalam: satu?.ukuran.kerapatanDalam ?? null,
      keLuarPerAnggota: satu?.ukuran.keLuarPerAnggota ?? null,
      indeksEI: satu?.ukuran.indeksEI ?? null,
      kategoriKecenderungan: satu ? satu.silo.kategori : null,
      labelSilo: satu ? satu.silo.labelSilo : false,
      peran,
    };
  });
}

function namaUnit(id: string, hasil: HasilAnalisis, data: DataGelombang, gab: ReturnType<typeof petaGabung>): string {
  if (id.startsWith('cabang:')) return id.slice('cabang:'.length);
  const unit = data.unit.find((u) => u.id === id);
  if (!unit) return id;
  if (unit.jenis === 'department') {
    const responden = data.orang.filter((o) => o.departemenId === id && o.status === 'complete').length;
    if (responden < hasil.parameter.kelompokMinimal && unit.indukId) return namaUnit(unit.indukId, hasil, data, gab);
    return unit.nama;
  }
  const ke = gab.petaKe.get(id);
  const g = ke ? gab.gabungan.find((x) => x.id === ke) : undefined;
  return g ? g.nama : unit.nama;
}

function temuanAgregat(h: HipotesisAwal, hasil: HasilAnalisis, data: DataGelombang, gab: ReturnType<typeof petaGabung>): TemuanAgregat {
  const angka = { ...h.angka };
  const sedikit = h.jenis === 'sedikit_orang';
  if (sedikit) delete angka.jumlahOrang;
  if (h.jenis === 'pusat_informasi') delete angka.jumlahTeratas;
  return {
    kunci: h.kunci,
    jenis: h.jenis,
    jaringan: h.jaringan,
    labelJaringan: h.labelJaringan,
    unit: [...new Set(h.kelompok.map((k) => namaUnit(k, hasil, data, gab)))],
    angka,
    sedikitOrang: sedikit,
    keyakinan: h.keyakinan.tingkat,
    dugaan: h.keyakinan.dugaan,
    kategori: h.kategori,
  };
}

/**
 * Tampilan manajemen dan HR manager (agregat, tanpa nama).
 * @param temuanTerbit kunci hipotesis yang disetujui tim analis di E5. Kosong = semua yang bukan "bukan temuan".
 */
export function untukManajemen(hasil: HasilAnalisis, data: DataGelombang, temuanTerbit?: readonly string[]): TampilanManajemen {
  const gab = petaGabung(hasil, data);
  const respKel = gab.gabungan.map((k) => {
    const rs = hasil.respons.perDivisi.filter((d) => k.anggota.includes(d.divisiId));
    const selesai = rs.reduce((a, r) => a + r.selesai, 0);
    const diundang = rs.reduce((a, r) => a + r.diundang, 0);
    const satu = !k.digabung && rs.length === 1 ? rs[0] : null;
    return { nama: k.nama, digabung: k.digabung, persen: diundang ? (100 * selesai) / diundang : null, kategori: satu ? satu.kategori : null };
  });
  const pilih = (h: HipotesisAwal) => (temuanTerbit ? temuanTerbit.includes(h.kunci) : h.keyakinan.tingkat !== 'bukan_temuan');
  const tampilan: TampilanManajemen = {
    versiMesin: hasil.versiMesin,
    respons: { persen: hasil.respons.total.persen, kategori: hasil.respons.total.kategori, selesai: hasil.respons.total.selesai, diundang: hasil.respons.total.diundang, perKelompok: respKel },
    jaringan: hasil.jaringan.map((h) => ({
      kunci: h.kunci,
      label: h.label,
      jumlahHubungan: h.jumlahHubungan,
      porsiLintasDivisi: h.porsiLintasDivisi,
      acuanAcakLintasDivisi: h.acuanAcakLintasDivisi,
      timbalBalik: h.timbalBalik,
      konsentrasi10: h.konsentrasi10,
      konsentrasi10TanpaKepala: h.konsentrasi10TanpaKepala,
      gini: h.gini,
      medianKerapatan: h.medianKerapatan,
      medianKeLuar: h.medianKeLuar,
      kelompok: kelompokJaringan(h, gab),
    })),
    berlapis: { porsi: hasil.berlapis.porsiBerlapis, perJumlahJaringan: hasil.berlapis.perJumlahJaringan },
    temuan: hasil.hipotesis.filter(pilih).map((h) => temuanAgregat(h, hasil, data, gab)),
  };
  return pastikanTanpaIdentitas(tampilan, identitas(data));
}

/**
 * Tampilan kepala divisi: hanya divisinya (atau gabungannya), pembanding median, dan temuan yang menyebut divisinya.
 */
export function untukKepalaDivisi(hasil: HasilAnalisis, data: DataGelombang, divisiId: string, temuanTerbit?: readonly string[]): TampilanKepalaDivisi {
  const gab = petaGabung(hasil, data);
  const keId = gab.petaKe.get(divisiId);
  const kel = gab.gabungan.find((g) => g.id === keId);
  if (!kel) throw new Error('Divisi tidak dikenal di hasil analisis.');
  const rs = hasil.respons.perDivisi.filter((d) => kel.anggota.includes(d.divisiId));
  const selesai = rs.reduce((a, r) => a + r.selesai, 0);
  const diundang = rs.reduce((a, r) => a + r.diundang, 0);
  const persen = diundang ? (100 * selesai) / diundang : null;
  const departemen = new Set(data.unit.filter((u) => u.indukId && kel.anggota.includes(u.indukId)).map((u) => u.id));
  const milikSendiri = (k: string) => kel.anggota.includes(k) || departemen.has(k);
  const pilih = (h: HipotesisAwal) =>
    (temuanTerbit ? temuanTerbit.includes(h.kunci) : h.keyakinan.tingkat !== 'bukan_temuan') && h.kelompok.some(milikSendiri);
  const tampilan: TampilanKepalaDivisi = {
    versiMesin: hasil.versiMesin,
    divisi: kel.nama,
    digabung: kel.digabung,
    terlaluKecil: kel.tetapTerlaluKecil,
    respons: { persen, kategori: kel.digabung ? null : (rs[0]?.kategori ?? null), selesai, diundang },
    jaringan: hasil.jaringan.map((h) => ({
      kunci: h.kunci,
      label: h.label,
      medianKerapatan: h.medianKerapatan,
      medianKeLuar: h.medianKeLuar,
      divisi: kel.tetapTerlaluKecil ? null : (kelompokJaringan(h, gab).find((k) => k.nama === kel.nama) ?? null),
    })),
    temuan: kel.tetapTerlaluKecil ? [] : hasil.hipotesis.filter(pilih).map((h) => temuanAgregat(h, hasil, data, gab)),
  };
  return pastikanTanpaIdentitas(tampilan, identitas(data));
}
