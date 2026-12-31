/**
 * E15 Layar 2 · Perbandingan antargelombang dari dua SALINAN TERBIT (result_versions.snapshot, format salinan-terbit/1).
 *
 * Aturan:
 * - Angka tidak pernah dihitung ulang dari jawaban: gelombang lama dan baru dibaca dari bagian salinan untuk peran pembaca
 *   (manajemen / HR manager = agregat perusahaan; kepala divisi = divisinya saja). Selisih = angka baru − angka lama.
 * - Hanya jaringan yang pertanyaannya sama persis (kode, teks, jenis) di kedua kuesioner yang dibandingkan. Jaringan dengan
 *   pertanyaan diubah, ditambah, atau dihapus tampil tanpa perbandingan (hitung ulang gelombang lama dengan pertanyaan yang
 *   tetap sama butuh data jawaban; belum tersedia).
 * - Uji perubahan (permutasi/bootstrap 1.000 putaran pada orang yang mengisi di kedua gelombang) belum ada di salinan, jadi
 *   tidak ada kode warna perubahan: semua selisih netral dan tidak disebut "berubah nyata".
 * - Kelompok yang digabung (di bawah ukuran kelompok minimal) di salah satu gelombang tidak diberi angka di kedua gelombang.
 * - Keluaran tanpa id, kode, atau nama pegawai (salinan sudah diperiksa saat terbit; diperiksa lagi oleh pemanggil).
 */
import type { KelompokAgregat, TemuanAgregat, TampilanKepalaDivisi, TampilanManajemen } from '../../analisis';
import { KUNCI_GABUNGAN } from '../../analisis';
import type { QuestionItem } from '../../db/schema';
import type { SalinanTerbit, TemuanTerbit } from '../analisis/salinan-terbit';

export type PeranBanding = 'management' | 'hr_manager' | 'unit_head';

// ------------------------------------------------------------------ format angka (id-ID)

const angka = (x: number | null | undefined, d = 1) =>
  x === null || x === undefined || !Number.isFinite(x) ? '–' : x.toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d });
const persen = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? '–' : `${Math.round(x * 100)}%`);
const persenRespons = (x: number | null | undefined) =>
  x === null || x === undefined || !Number.isFinite(x) ? '–' : `${x.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

export type Satuan = 'angka' | 'persen';
export const fmtNilai = (x: number | null | undefined, s: Satuan) => (s === 'persen' ? persen(x) : angka(x));

export type Arah = 'naik' | 'turun' | 'tetap';
/** Selisih dan kalimatnya: "Naik 0,9", "Turun 13 poin", "Tidak berubah". Netral, tanpa penilaian baik/buruk. */
export function selisih(lama: number | null, baru: number | null, s: Satuan): { nilai: number | null; arah: Arah | null; teks: string } {
  if (lama === null || baru === null || !Number.isFinite(lama) || !Number.isFinite(baru)) return { nilai: null, arah: null, teks: 'Tidak bisa dihitung' };
  if (s === 'persen') {
    const poin = Math.round(baru * 100) - Math.round(lama * 100);
    if (poin === 0) return { nilai: 0, arah: 'tetap', teks: 'Tidak berubah' };
    return { nilai: poin / 100, arah: poin > 0 ? 'naik' : 'turun', teks: `${poin > 0 ? 'Naik' : 'Turun'} ${Math.abs(poin)} poin` };
  }
  const d = Math.round((baru - lama) * 10) / 10;
  if (d === 0) return { nilai: 0, arah: 'tetap', teks: 'Tidak berubah' };
  return { nilai: d, arah: d > 0 ? 'naik' : 'turun', teks: `${d > 0 ? 'Naik' : 'Turun'} ${angka(Math.abs(d))}` };
}

// ------------------------------------------------------------------ kuesioner: jaringan yang bisa dibandingkan

export type StatusJaringan = {
  kunci: string;
  label: string;
  /** sama = semua pertanyaan jaringan ini sama persis; diubah = ada yang diubah/ditambah/dihapus; baru / dihapus = hanya di satu gelombang. */
  status: 'sama' | 'diubah' | 'baru' | 'dihapus';
  bisaDibandingkan: boolean;
  pertanyaanSama: number;
  pertanyaanTidak: number;
};

const rekan = (it: QuestionItem[]) => it.filter((i) => !i.kind || i.kind === 'rekan');
const samaPersis = (a: QuestionItem, b: QuestionItem) => a.text.trim() === b.text.trim() && a.network === b.network && (a.kind ?? 'rekan') === (b.kind ?? 'rekan');

export function bandingJaringan(itemsLama: QuestionItem[], itemsBaru: QuestionItem[]): StatusJaringan[] {
  const lama = rekan(itemsLama);
  const baru = rekan(itemsBaru);
  const lamaPerKode = new Map(lama.map((i) => [i.code, i]));
  const kunci = [...new Set([...baru.map((i) => i.network), ...lama.map((i) => i.network)])];
  return kunci.map((k) => {
    const b = baru.filter((i) => i.network === k);
    const l = lama.filter((i) => i.network === k);
    const label = (b[0] ?? l[0])?.networkLabel ?? k;
    if (!l.length) return { kunci: k, label, status: 'baru' as const, bisaDibandingkan: false, pertanyaanSama: 0, pertanyaanTidak: b.length };
    if (!b.length) return { kunci: k, label, status: 'dihapus' as const, bisaDibandingkan: false, pertanyaanSama: 0, pertanyaanTidak: l.length };
    const sama = b.filter((i) => {
      const x = lamaPerKode.get(i.code);
      return !!x && samaPersis(x, i);
    }).length;
    const kodeBaru = new Set(b.map((i) => i.code));
    const dihapus = l.filter((i) => !kodeBaru.has(i.code)).length;
    const tidak = b.length - sama + dihapus;
    return { kunci: k, label, status: tidak ? ('diubah' as const) : ('sama' as const), bisaDibandingkan: !tidak, pertanyaanSama: sama, pertanyaanTidak: tidak };
  });
}

// ------------------------------------------------------------------ bagian salinan per peran

export type Bagian =
  | { jenis: 'perusahaan'; tampilan: TampilanManajemen; temuan: TemuanTerbit[] }
  | { jenis: 'divisi'; tampilan: TampilanKepalaDivisi; temuan: TemuanTerbit[] };

/** Bagian salinan untuk pembaca ini. Kepala divisi: hanya divisinya (null bila divisi tidak ada di salinan). */
export function bagianSalinan(s: SalinanTerbit, peran: PeranBanding, unitId: string | null): Bagian | null {
  if (peran === 'unit_head') {
    const d = unitId ? s.pembaca.unit_head[unitId] : undefined;
    return d ? { jenis: 'divisi', tampilan: d.tampilan, temuan: d.temuan } : null;
  }
  const p = s.pembaca[peran];
  return { jenis: 'perusahaan', tampilan: p.tampilan, temuan: p.temuan };
}

// ------------------------------------------------------------------ ukuran per jenis temuan

type DefUkuran = { kunciAngka: string; satuan: Satuan; label: (unit: string[]) => string; pembanding?: { kunciAngka: string; label: string } };
const DEF_UKURAN: Record<string, DefUkuran> = {
  silo: { kunciAngka: 'keLuarPerAnggota', satuan: 'angka', label: (u) => `Hubungan ke luar per anggota, Divisi ${u[0] ?? ''}`.trim(), pembanding: { kunciAngka: 'medianKeLuar', label: 'Median divisi' } },
  penyaring_ke_luar: { kunciAngka: 'keLuarPerAnggota', satuan: 'angka', label: (u) => `Hubungan ke luar per anggota, Divisi ${u[0] ?? ''}`.trim(), pembanding: { kunciAngka: 'medianKeLuar', label: 'Median divisi' } },
  sedikit_orang: { kunciAngka: 'porsi', satuan: 'persen', label: (u) => `Porsi hubungan ${u.join('–')} yang melewati sedikit orang` },
  pusat_informasi: { kunciAngka: 'porsiSebutan', satuan: 'persen', label: (u) => `Porsi sebutan dari divisi lain yang mengarah ke ${u[0] ?? ''}`.trim(), pembanding: { kunciAngka: 'porsiPegawai', label: 'Porsi pegawai' } },
  kurang_terhubung: { kunciAngka: 'rataDariLuar', satuan: 'angka', label: (u) => `Sebutan dari rekan di luar cabang, per pegawai Cabang ${u[0] ?? ''}`.trim(), pembanding: { kunciAngka: 'rataCabangLain', label: 'Cabang lain' } },
  keterasingan: { kunciAngka: 'porsiTanpaSebutan', satuan: 'persen', label: (u) => `Porsi anggota tanpa sebutan masuk, ${u[0] ?? ''}`.trim(), pembanding: { kunciAngka: 'peluangAcak', label: 'Pola acak' } },
};

const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

/** Kelompok (divisi) di jaringan tertentu dari bagian salinan; null bila digabung atau tidak ada. */
function kelompokDi(b: Bagian, jaringan: string, nama: string): { kelompok: KelompokAgregat | null; medianKeLuar: number | null } {
  if (b.jenis === 'perusahaan') {
    const j = b.tampilan.jaringan.find((x) => x.kunci === jaringan);
    const k = j?.kelompok.find((x) => x.nama === nama) ?? null;
    return { kelompok: k && !k.digabung ? k : null, medianKeLuar: j?.medianKeLuar ?? null };
  }
  const j = b.tampilan.jaringan.find((x) => x.kunci === jaringan);
  const k = j?.divisi && j.divisi.nama === nama && !j.divisi.digabung ? j.divisi : null;
  return { kelompok: k, medianKeLuar: j?.medianKeLuar ?? null };
}

export type BandingTemuan = {
  kode: string;
  judul: string;
  jaringan: string;
  labelJaringan: string;
  ukuran: string;
  satuan: Satuan;
  bisaDibandingkan: boolean;
  /** Kalimat mengapa tidak dibandingkan / angka gelombang baru tidak ada. */
  catatan: string | null;
  lama: { nilai: number | null; teks: string; kategori: string | null; labelKategori: string | null; dugaan: boolean };
  baru: { nilai: number | null; teks: string; kategori: string | null; labelKategori: string | null; dugaan: boolean; terbitLagi: boolean; kode: string | null } | null;
  selisih: { nilai: number | null; arah: Arah | null; teks: string } | null;
  pembanding: { label: string; lama: string; baru: string } | null;
};

/**
 * Bandingkan setiap temuan yang terbit di gelombang lama (untuk pembaca ini) dengan salinan gelombang baru.
 * Angka baru diambil dari temuan yang sama (kunci hipotesis sama) bila terbit lagi; untuk temuan kecenderungan ke dalam
 * (silo, penyaring) dari angka divisi di salinan baru.
 */
export function bandingTemuan(sLama: SalinanTerbit, bLama: Bagian, sBaru: SalinanTerbit, bBaru: Bagian, jaringan: Map<string, StatusJaringan>): BandingTemuan[] {
  const kunciLama = new Map(sLama.temuanTerbit.map((t) => [t.kode, t.kunciHipotesis]));
  const kodeBaru = new Map(sBaru.temuanTerbit.map((t) => [t.kunciHipotesis, t.kode]));
  const aggLama = new Map<string, TemuanAgregat>(bLama.tampilan.temuan.map((t) => [t.kunci, t]));
  const aggBaru = new Map<string, TemuanAgregat>(bBaru.tampilan.temuan.map((t) => [t.kunci, t]));
  const terbitBaru = new Map(bBaru.temuan.map((t) => [t.kode, t]));

  return bLama.temuan.map((t) => {
    const kunci = kunciLama.get(t.kode) ?? '';
    const jenis = aggLama.get(kunci)?.jenis ?? kunci.split(':')[0];
    const def = DEF_UKURAN[jenis] ?? DEF_UKURAN.silo;
    const angkaLama = { ...(aggLama.get(kunci)?.angka ?? {}), ...t.angka };
    const nilaiLama = num(angkaLama[def.kunciAngka]);
    const dasar = {
      kode: t.kode,
      judul: t.judul,
      jaringan: t.jaringan,
      labelJaringan: t.labelJaringan,
      ukuran: def.label(t.unit),
      satuan: def.satuan,
      lama: { nilai: nilaiLama, teks: fmtNilai(nilaiLama, def.satuan), kategori: t.kategori, labelKategori: t.labelKategori, dugaan: t.dugaan },
    };
    const sj = jaringan.get(t.jaringan);
    if (!sj || !sj.bisaDibandingkan) {
      return {
        ...dasar,
        bisaDibandingkan: false,
        catatan: `Pertanyaan jaringan ${t.labelJaringan} tidak sama dengan gelombang sebelumnya, jadi temuan ini tampil tanpa perbandingan.`,
        baru: null,
        selisih: null,
        pembanding: null,
      };
    }

    const kBaru = kodeBaru.get(kunci) ?? null;
    const tBaru = kBaru ? (terbitBaru.get(kBaru) ?? null) : null;
    const agg = aggBaru.get(kunci);
    let nilaiBaru: number | null = null;
    let pembBaru: number | null = null;
    if (agg || tBaru) {
      const a = { ...(agg?.angka ?? {}), ...(tBaru?.angka ?? {}) };
      nilaiBaru = num(a[def.kunciAngka]);
      pembBaru = def.pembanding ? num(a[def.pembanding.kunciAngka]) : null;
    }
    if (nilaiBaru === null && (jenis === 'silo' || jenis === 'penyaring_ke_luar') && t.unit[0]) {
      const k = kelompokDi(bBaru, t.jaringan, t.unit[0]);
      nilaiBaru = k.kelompok?.keLuarPerAnggota ?? null;
      pembBaru = k.medianKeLuar;
    }
    const pembLama = def.pembanding ? num(angkaLama[def.pembanding.kunciAngka]) : null;
    const terbitLagi = !!tBaru;
    const catatan =
      nilaiBaru === null
        ? 'Pola ini tidak terbit sebagai temuan di gelombang baru, sehingga angkanya tidak ada di hasil terbit. Tanyakan ke tim analis bila perlu angka pastinya.'
        : !terbitLagi
          ? 'Pola ini tidak lagi terbit sebagai temuan di gelombang baru. Angka diambil dari hasil divisi yang terbit.'
          : null;
    return {
      ...dasar,
      bisaDibandingkan: true,
      catatan,
      baru: {
        nilai: nilaiBaru,
        teks: fmtNilai(nilaiBaru, def.satuan),
        kategori: tBaru?.kategori ?? null,
        labelKategori: tBaru?.labelKategori ?? null,
        dugaan: tBaru?.dugaan ?? false,
        terbitLagi,
        kode: tBaru?.kode ?? null,
      },
      selisih: nilaiBaru === null ? null : selisih(nilaiLama, nilaiBaru, def.satuan),
      pembanding:
        def.pembanding && (pembLama !== null || pembBaru !== null)
          ? { label: def.pembanding.label, lama: fmtNilai(pembLama, def.satuan), baru: fmtNilai(pembBaru, def.satuan) }
          : null,
    };
  });
}

// ------------------------------------------------------------------ per divisi

export type BarisDivisi = {
  nama: string;
  /** Digabung di salah satu gelombang (di bawah ukuran kelompok minimal): tanpa angka di kedua gelombang. */
  digabung: boolean;
  respons: { lama: string; baru: string };
  lama: number | null;
  baru: number | null;
  lamaTeks: string;
  baruTeks: string;
  selisih: { nilai: number | null; arah: Arah | null; teks: string };
};
export type BandingDivisiJaringan = {
  kunci: string;
  label: string;
  bisaDibandingkan: boolean;
  baris: BarisDivisi[];
  median: { lama: string; baru: string; selisih: string };
};

function responsKelompok(b: Bagian, nama: string): number | null {
  if (b.jenis === 'perusahaan') return b.tampilan.respons.perKelompok.find((k) => k.nama === nama)?.persen ?? null;
  return b.tampilan.divisi === nama ? b.tampilan.respons.persen : null;
}

function kelompokSemua(b: Bagian, jaringan: string): KelompokAgregat[] {
  if (b.jenis === 'perusahaan') return b.tampilan.jaringan.find((x) => x.kunci === jaringan)?.kelompok ?? [];
  const d = b.tampilan.jaringan.find((x) => x.kunci === jaringan)?.divisi;
  return d ? [d] : [];
}

/** Hubungan ke luar per anggota per divisi, per jaringan yang ada di kedua salinan (tanpa jaringan gabungan). */
export function bandingDivisi(bLama: Bagian, bBaru: Bagian, jaringan: Map<string, StatusJaringan>): BandingDivisiJaringan[] {
  const kunci = bBaru.tampilan.jaringan.map((j) => j.kunci).filter((k) => k !== KUNCI_GABUNGAN && bLama.tampilan.jaringan.some((x) => x.kunci === k));
  return kunci.map((k) => {
    const jl = bLama.tampilan.jaringan.find((x) => x.kunci === k)!;
    const jb = bBaru.tampilan.jaringan.find((x) => x.kunci === k)!;
    const sj = jaringan.get(k);
    const bisa = !!sj?.bisaDibandingkan;
    const kl = kelompokSemua(bLama, k);
    const kb = kelompokSemua(bBaru, k);
    const nama = [...new Set([...kl.map((x) => x.nama), ...kb.map((x) => x.nama)])];
    const baris: BarisDivisi[] = nama.map((n) => {
      const a = kl.find((x) => x.nama === n);
      const b = kb.find((x) => x.nama === n);
      const digabung = !a || !b || a.digabung || b.digabung;
      const lama = digabung || !bisa ? null : (a!.keLuarPerAnggota ?? null);
      const baru = digabung || !bisa ? null : (b!.keLuarPerAnggota ?? null);
      return {
        nama: n,
        digabung,
        respons: { lama: persenRespons(responsKelompok(bLama, n)), baru: persenRespons(responsKelompok(bBaru, n)) },
        lama,
        baru,
        lamaTeks: angka(lama),
        baruTeks: angka(baru),
        selisih: bisa && !digabung ? selisih(lama, baru, 'angka') : { nilai: null, arah: null, teks: digabung ? 'Digabung' : 'Tidak dibandingkan' },
      };
    });
    const ml = bisa ? jl.medianKeLuar : null;
    const mb = bisa ? jb.medianKeLuar : null;
    return {
      kunci: k,
      label: jb.label,
      bisaDibandingkan: bisa,
      baris,
      median: { lama: angka(ml), baru: angka(mb), selisih: bisa ? selisih(ml, mb, 'angka').teks : 'Tidak dibandingkan' },
    };
  });
}

// ------------------------------------------------------------------ respons

export type RingkasRespons = { persen: number | null; teks: string; selesai: number; diundang: number; kategori: string | null; labelKategori: string | null };

const LABEL_KATEGORI: Record<string, string> = { baik: 'Baik', perlu_perhatian: 'Perlu perhatian', alert: 'Alert' };

export function responsBagian(s: SalinanTerbit, b: Bagian): RingkasRespons {
  if (b.jenis === 'perusahaan') {
    const r = s.ringkasan.respons;
    return { persen: r.persen, teks: persenRespons(r.persen), selesai: r.selesai, diundang: r.diundang, kategori: r.kategori, labelKategori: r.labelKategori };
  }
  const r = b.tampilan.respons;
  return { persen: r.persen, teks: persenRespons(r.persen), selesai: r.selesai, diundang: r.diundang, kategori: r.kategori, labelKategori: r.kategori ? (LABEL_KATEGORI[r.kategori] ?? null) : null };
}
