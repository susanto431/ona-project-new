/**
 * Salinan beku per pembaca untuk versi terbit (E6 → E7, E8, E9). Disimpan di result_versions.snapshot.
 *
 * Bentuk (format 'salinan-terbit/1'):
 * {
 *   format, kunciDraf, dibuat, runId, versiMesin, versiAturan,
 *   gelombang: { id, nama, ditutupPada },
 *   ringkasan: { respons: { persen, kategori, selesai, diundang }, uji: { lolos, perluPerhatian, informasi, gagal, belum, total },
 *                temuan, dugaan },
 *   keterbatasan, parameter, parameterDiubah: [{ kunci, nilai, alasan }],
 *   temuanTerbit: [{ kode, kunciHipotesis }],
 *   pembaca: {
 *     management: PembacaPerusahaan,      // E7, E9 manajemen
 *     hr_manager: PembacaPerusahaan,      // E7, E9 HR manager (isi agregat sama)
 *     unit_head: { [divisiId]: PembacaDivisi }  // E8, E9 kepala divisi, disaring per divisi di server
 *   }
 * }
 * - Tampilan agregat dibuat lewat `untukManajemen` / `untukKepalaDivisi` (mesin): unit < ukuran kelompok minimal digabung.
 * - Hanya temuan berstatus Disetujui yang ikut; teks = teks yang disetujui di E5, tanpa nama orang.
 *   Temuan "bertumpu pada sedikit orang" ditulis "sedikit orang" (tanpa jumlah); departemen pasangan < minimal → nama divisinya.
 * - Seluruh salinan diperiksa `pastikanTanpaIdentitas` (id, kode, dan nama lengkap pegawai) sebelum disimpan.
 */
import { untukKepalaDivisi, untukManajemen, labelKategori, pastikanTanpaIdentitas, type DataGelombang, type HasilAnalisis, type KategoriWarna, type TampilanKepalaDivisi, type TampilanManajemen } from '../../analisis';
import { conflict } from '../../common/errors';
import type { findings, Keyakinan } from '../../db/schema';
import type { UjiTersimpan } from './analisis.service';
import { rekapUji } from './analisis.service';
import { judulTerbit } from './temuan.service';
import type { InfoUnit } from './teks-temuan';
import { LABEL_KEYAKINAN, bankSaran, batangTemuan, bukti, teksBukti, warnaTemuan, type Batang, type Saran } from './rincian-temuan';

type Temuan = typeof findings.$inferSelect;

export const FORMAT_SALINAN = 'salinan-terbit/1';

export type TemuanTerbit = {
  kode: string;
  jenis: string;
  area: string;
  jaringan: string;
  labelJaringan: string;
  judul: string;
  /** Apa yang terlihat (data). */
  apa: string;
  /** Kemungkinan arti (dugaan). */
  arti: string;
  pertanyaan: string[];
  kategori: KategoriWarna | null;
  labelKategori: string | null;
  dasarWarna: string;
  keyakinan: Keyakinan | null;
  labelKeyakinan: string;
  dugaan: boolean;
  statusBukti: string;
  batang: Batang[];
  batangAria: string;
  legenda: string;
  /** Nama unit menurut aturan privasi tampilan (gabungan / divisi induk bila terlalu kecil). */
  unit: string[];
  angka: Record<string, number | null>;
  sedikitOrang: boolean;
  /** Bank saran untuk program tindak lanjut (E14). */
  saran: Saran[];
};

export type PembacaPerusahaan = { tampilan: TampilanManajemen; temuan: TemuanTerbit[] };
export type PembacaDivisi = { divisiId: string; divisi: string; tampilan: TampilanKepalaDivisi; temuan: TemuanTerbit[] };

export type SalinanTerbit = {
  format: typeof FORMAT_SALINAN;
  kunciDraf: string;
  dibuat: string;
  runId: string;
  versiMesin: string;
  versiAturan: string;
  gelombang: { id: string; nama: string; ditutupPada: string | null };
  ringkasan: {
    respons: { persen: number | null; kategori: KategoriWarna | null; labelKategori: string | null; selesai: number; diundang: number };
    uji: ReturnType<typeof rekapUji>;
    temuan: number;
    dugaan: number;
  };
  keterbatasan: string | null;
  parameter: HasilAnalisis['parameter'];
  parameterDiubah: { kunci: string; nilai: unknown; alasan: string | null }[];
  temuanTerbit: { kode: string; kunciHipotesis: string }[];
  pembaca: { management: PembacaPerusahaan; hr_manager: PembacaPerusahaan; unit_head: Record<string, PembacaDivisi> };
};

export type BahanSalinan = {
  kunciDraf: string;
  hasil: HasilAnalisis;
  data: DataGelombang;
  temuan: Temuan[];
  keyakinan: Map<string, Keyakinan | null>;
  unit: Map<string, InfoUnit>;
  divisi: { id: string; nama: string; kepalaId: string | null }[];
  pegawai: { id: string; nama: string; kode: string }[];
  /** Nama kepala divisi (kepala unit dan yang mengonfirmasi sifat kerja); di teks terbit diganti "kepala divisi". */
  namaKepala: string[];
  run: { id: string; engineVersion: string; rulesVersion: string | null; qualityTests: unknown; limitationText: string | null };
  gelombang: { id: string; nama: string; ditutupPada: Date | null };
  parameterDiubah: { kunci: string; nilai: unknown; alasan: string | null }[];
};

export function susunSalinan(b: BahanSalinan): SalinanTerbit {
  const disetujui = b.temuan.filter((f) => f.status === 'disetujui');
  // Temuan yang disetujui harus masih muncul di hasil mesin dengan tanda dugaan dan kategori yang sama.
  const hip = new Map(b.hasil.hipotesis.map((h) => [h.kunci, h]));
  for (const f of disetujui) {
    const h = hip.get(bukti(f).kunciHipotesis);
    const warna = (k: KategoriWarna | null) => (k === 'perlu_perhatian' ? 'perhatian' : k);
    if (!h || h.keyakinan.dugaan !== f.isTentative || (warna(h.kategori) ?? null) !== (f.colorCategory ?? null))
      throw conflict('hasil_berubah', `Data berubah sejak analisis terakhir (${f.code}). Jalankan ulang analisis di Uji kualitas data, lalu periksa temuan lagi sebelum terbit.`);
  }
  const kunci = disetujui.map((f) => bukti(f).kunciHipotesis);
  const namaKepala = [...new Set(b.namaKepala)].filter((n) => n.trim().length >= 3).map((nama) => ({ nama }));
  const minimal = b.hasil.parameter.kelompokMinimal;
  const nDiv = b.divisi.length;
  const semuaDivisi = b.divisi.map((d) => d.nama);

  const temuanTerbit = (f: Temuan, agregat: { unit: string[]; angka: Record<string, number | null>; sedikitOrang: boolean } | undefined): TemuanTerbit => {
    const bk = bukti(f);
    const isi = f.content;
    const warna = warnaTemuan(f, b.unit, nDiv);
    const btg = batangTemuan(f, b.unit, nDiv);
    const tingkat = b.keyakinan.get(f.id) ?? f.confidence ?? null;
    const t: TemuanTerbit = {
      kode: f.code,
      jenis: bk.jenis,
      area: bk.area,
      jaringan: bk.jaringan,
      labelJaringan: bk.labelJaringan,
      judul: judulTerbit(f),
      apa: isi.apa ?? f.draft.apa ?? '',
      arti: isi.arti ?? '',
      pertanyaan: (isi.pertanyaan ?? []).filter(Boolean),
      kategori: warna.kategori,
      labelKategori: warna.label,
      dasarWarna: warna.dasar,
      keyakinan: tingkat,
      labelKeyakinan: LABEL_KEYAKINAN[tingkat ?? ''] ?? '—',
      dugaan: f.isTentative,
      statusBukti: teksBukti(f),
      batang: btg.batang,
      batangAria: btg.aria,
      legenda: btg.legenda,
      unit: agregat?.unit ?? [],
      angka: agregat?.angka ?? {},
      sedikitOrang: bk.jenis === 'sedikit_orang',
      saran: bankSaran(f, b.unit, semuaDivisi),
    };
    return rapikanTeks(t, f, b, namaKepala, minimal);
  };

  const man = untukManajemen(b.hasil, b.data, kunci);
  const aggPer = new Map(man.temuan.map((t) => [t.kunci, t]));
  const untuk = (peran: string) => disetujui.filter((f) => (f.audience ?? []).includes(peran));
  const perusahaan: PembacaPerusahaan = {
    tampilan: man,
    temuan: untuk('management').map((f) => temuanTerbit(f, aggPer.get(bukti(f).kunciHipotesis))),
  };
  const hr: PembacaPerusahaan = { tampilan: man, temuan: untuk('hr_manager').map((f) => temuanTerbit(f, aggPer.get(bukti(f).kunciHipotesis))) };

  const kepalaDivisi: Record<string, PembacaDivisi> = {};
  for (const d of b.divisi) {
    let tampilan: TampilanKepalaDivisi;
    try {
      tampilan = untukKepalaDivisi(b.hasil, b.data, d.id, kunci);
    } catch {
      continue; // divisi tanpa pegawai diundang
    }
    const agg = new Map(tampilan.temuan.map((t) => [t.kunci, t]));
    const milik = tampilan.terlaluKecil ? [] : untuk(`unit_head:${d.id}`);
    kepalaDivisi[d.id] = { divisiId: d.id, divisi: d.nama, tampilan, temuan: milik.map((f) => temuanTerbit(f, agg.get(bukti(f).kunciHipotesis))) };
  }

  const uji = (b.run.qualityTests ?? []) as UjiTersimpan[];
  const t = b.hasil.respons.total;
  const salinan: SalinanTerbit = {
    format: FORMAT_SALINAN,
    kunciDraf: b.kunciDraf,
    dibuat: new Date().toISOString(),
    runId: b.run.id,
    versiMesin: b.run.engineVersion,
    versiAturan: b.run.rulesVersion ?? '1.0',
    gelombang: { id: b.gelombang.id, nama: b.gelombang.nama, ditutupPada: b.gelombang.ditutupPada?.toISOString() ?? null },
    ringkasan: {
      respons: { persen: t.persen, kategori: t.kategori, labelKategori: labelKategori(t.kategori), selesai: t.selesai, diundang: t.diundang },
      uji: rekapUji(uji),
      temuan: perusahaan.temuan.length,
      dugaan: perusahaan.temuan.filter((x) => x.dugaan).length,
    },
    keterbatasan: b.run.limitationText,
    parameter: b.hasil.parameter,
    parameterDiubah: b.parameterDiubah,
    temuanTerbit: disetujui.map((f) => ({ kode: f.code, kunciHipotesis: bukti(f).kunciHipotesis })),
    pembaca: { management: perusahaan, hr_manager: hr, unit_head: kepalaDivisi },
  };

  // Tanpa identitas: id, kode, dan nama lengkap pegawai.
  const identitas = [...b.data.orang.map((o) => o.id), ...b.pegawai.map((p) => p.id), ...b.pegawai.map((p) => p.kode), ...b.pegawai.map((p) => p.nama).filter((n) => n.trim().includes(' ') && n.trim().length >= 5)];
  try {
    pastikanTanpaIdentitas(salinan.pembaca, identitas);
  } catch {
    const kena = disetujui.find((f) => {
      try {
        pastikanTanpaIdentitas(temuanTerbit(f, undefined), identitas);
        return false;
      } catch {
        return true;
      }
    });
    throw conflict('nama_di_teks', kena ? `Teks temuan ${kena.code} menyebut nama atau kode orang. Ubah teksnya di Validasi temuan sebelum terbit.` : 'Salinan hasil memuat identitas orang. Periksa teks temuan sebelum terbit.');
  }
  return salinan;
}

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Teks untuk pembaca selain tim analis:
 * - nama kepala divisi (mis. "dikonfirmasi Siti Rahmawati") → "kepala divisi";
 * - temuan sedikit orang: jumlah orang → "sedikit orang";
 * - departemen pasangan dengan responden < ukuran kelompok minimal → nama divisinya (G2-7).
 */
function rapikanTeks(t: TemuanTerbit, f: Temuan, b: BahanSalinan, kepala: { nama: string }[], minimal: number): TemuanTerbit {
  const ganti: ((s: string) => string)[] = [];
  for (const k of kepala) {
    const re = new RegExp(escRe(k.nama), 'g');
    ganti.push((s) => s.replace(re, 'kepala divisi'));
  }
  if (t.sedikitOrang) {
    ganti.push((s) =>
      s
        .replace(/\b\d+ orang atau kurang\b/g, 'sedikit orang')
        .replace(/\b(lewat|melewati|pada) \d+ (orang|penjembatan)\b/g, '$1 sedikit orang')
        .replace(/\b\d+ (orang|penjembatan)\b/g, 'sedikit orang'),
    );
  }
  for (const k of bukti(f).kelompok ?? []) {
    const u = b.unit.get(k);
    if (!u || u.jenis !== 'department' || !u.indukId) continue;
    const responden = b.data.orang.filter((o) => o.departemenId === u.id && o.status === 'complete').length;
    if (responden >= minimal) continue;
    const induk = b.unit.get(u.indukId)?.nama ?? '';
    ganti.push((s) =>
      s
        .replace(new RegExp(`departemen ${escRe(u.nama)} \\(Divisi ${escRe(induk)}\\)`, 'g'), `Divisi ${induk}`)
        .replace(new RegExp(`${escRe(u.nama)} \\(${escRe(induk)}\\)`, 'g'), induk)
        .replace(new RegExp(escRe(u.nama), 'g'), induk),
    );
  }
  if (!ganti.length) return t;
  const r = (s: string) => ganti.reduce((x, g) => g(x), s);
  return {
    ...t,
    judul: r(t.judul),
    apa: r(t.apa),
    arti: r(t.arti),
    pertanyaan: t.pertanyaan.map(r),
    statusBukti: r(t.statusBukti),
    dasarWarna: r(t.dasarWarna),
    batang: t.batang.map((x) => ({ ...x, label: r(x.label), pembanding: r(x.pembanding) })),
    batangAria: r(t.batangAria),
    saran: t.saran.map((s) => ({ ...s, nama: r(s.nama), uraian: s.uraian ? r(s.uraian) : s.uraian, target: s.target ? r(s.target) : s.target })),
  };
}
