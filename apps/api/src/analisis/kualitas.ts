/**
 * Sebelas uji kualitas data (MVP-E2) dengan batas waspada dari Parameter (MVP-E11 bagian B).
 * Setiap fungsi menerima angka yang sudah dihitung mesin dan mengembalikan status + angka + siapa yang terdampak.
 * Status Perlu perhatian membuat temuan yang terdampak otomatis bertanda "dugaan".
 */
import type { ParameterAnalisis } from './parameter';
import type { StatusUji } from './tipe';

/** Kunci yang dipakai untuk mencocokkan uji dengan temuan: jaringan dan kelompok (id divisi atau "cabang:<nama>"). */
export interface KunciKelompok {
  jaringan: string | null;
  kelompok: string;
}

export interface Terdampak {
  semua: boolean;
  kelompok: KunciKelompok[];
  jaringan: string[];
  /** Hanya temuan yang menyebut orang kunci. */
  temuanOrangKunci: boolean;
}

export interface HasilUjiKualitas {
  no: number;
  nama: string;
  status: StatusUji;
  /** Batas waspada yang dipakai, sebagai teks pendek untuk tim analis. */
  batas: string;
  /** Ringkasan hasil untuk tim analis (tanpa nama orang). */
  ringkasan: string;
  angka: Record<string, unknown>;
  terdampak: Terdampak;
}

const TIDAK_ADA: Terdampak = { semua: false, kelompok: [], jaringan: [], temuanOrangKunci: false };
const fmt = (x: number, d = 1) => x.toLocaleString('id-ID', { minimumFractionDigits: 0, maximumFractionDigits: d });

export function uji1TingkatRespons(
  total: { selesai: number; diundang: number },
  perDivisi: { id: string; nama: string; selesai: number; diundang: number }[],
  p: ParameterAnalisis,
): HasilUjiKualitas {
  const persen = (s: number, d: number) => (d ? (100 * s) / d : null);
  const tot = persen(total.selesai, total.diundang);
  const div = perDivisi.map((d) => ({ ...d, persen: persen(d.selesai, d.diundang) }));
  const rendah = div.filter((d) => d.persen !== null && d.persen < p.uji1DivisiMinimal);
  const totRendah = tot !== null && tot < p.uji1TotalMinimal;
  const terendah = div.filter((d) => d.persen !== null).sort((a, b) => a.persen! - b.persen!)[0];
  return {
    no: 1,
    nama: 'Tingkat respons',
    status: totRendah || rendah.length ? 'perlu_perhatian' : 'lolos',
    batas: `< ${p.uji1TotalMinimal}% total atau < ${p.uji1DivisiMinimal}% per divisi`,
    ringkasan:
      tot === null
        ? 'Belum ada peserta yang diundang.'
        : `${fmt(tot)}% total` + (terendah ? `; terendah ${terendah.nama} ${fmt(terendah.persen!, 0)}% (${terendah.selesai} dari ${terendah.diundang})` : ''),
    angka: { totalPersen: tot, perDivisi: div.map((d) => ({ id: d.id, persen: d.persen, selesai: d.selesai, diundang: d.diundang })) },
    terdampak: totRendah ? { ...TIDAK_ADA, semua: true } : { ...TIDAK_ADA, kelompok: rendah.map((d) => ({ jaringan: null, kelompok: d.id })) },
  };
}

export function uji2PosisiBelumMengisi(x: { sebutanBelumMengisi: number[]; sebutanSemua: number[] }, p: ParameterAnalisis): HasilUjiKualitas {
  const med = (a: number[]) => {
    if (!a.length) return 0;
    const s = [...a].sort((u, v) => u - v);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const mb = med(x.sebutanBelumMengisi);
  const mo = med(x.sebutanSemua);
  const diAtas = x.sebutanBelumMengisi.filter((v) => v > mo).length;
  const perlu = x.sebutanBelumMengisi.length > 0 && mo > 0 && mb >= p.uji2RasioMedian * mo;
  return {
    no: 2,
    nama: 'Posisi yang belum mengisi',
    status: perlu ? 'perlu_perhatian' : 'lolos',
    batas: `Median sebutan yang belum mengisi ≥ ${fmt(p.uji2RasioMedian)} × median organisasi`,
    ringkasan: `${x.sebutanBelumMengisi.length} belum selesai; median dipilih ${fmt(mb)} rekan, organisasi ${fmt(mo)}; ${diAtas} orang di atas median`,
    angka: { belumMengisi: x.sebutanBelumMengisi.length, medianBelumMengisi: mb, medianOrganisasi: mo, diAtasMedian: diAtas },
    terdampak: perlu ? { ...TIDAK_ADA, semua: true } : TIDAK_ADA,
  };
}

export function uji3PolaEkstrem(
  x: { perDivisi: { id: string; nama: string; responden: number; ekstrem: number }[]; batasPenuh: number; tidakAdaSesuai: number },
  p: ParameterAnalisis,
): HasilUjiKualitas {
  const menumpuk = x.perDivisi.filter((d) => d.responden > 0 && d.ekstrem >= 3 && d.ekstrem / d.responden >= p.uji3PorsiDivisi);
  return {
    no: 3,
    nama: 'Pola jawaban ekstrem',
    status: menumpuk.length ? 'perlu_perhatian' : 'lolos',
    batas: `Pola ekstrem ≥ ${fmt(p.uji3PorsiDivisi * 100, 0)}% responden satu divisi (minimal 3 orang)`,
    ringkasan: `${x.batasPenuh} responden memakai semua pilihan di ≥ 3 pertanyaan; ${x.tidakAdaSesuai} responden "Tidak ada yang sesuai" di ≥ 4 pertanyaan`,
    angka: { batasPenuh: x.batasPenuh, tidakAdaSesuai: x.tidakAdaSesuai, perDivisi: x.perDivisi.map((d) => ({ id: d.id, responden: d.responden, ekstrem: d.ekstrem })) },
    terdampak: { ...TIDAK_ADA, kelompok: menumpuk.map((d) => ({ jaringan: null, kelompok: d.id })) },
  };
}

export function uji4KesepakatanDuaPihak(perJaringan: { kunci: string; label: string; porsi: number | null }[]): HasilUjiKualitas {
  return {
    no: 4,
    nama: 'Kesepakatan dua pihak',
    status: 'lolos',
    batas: 'Dibaca bersama timbal balik',
    ringkasan: perJaringan.map((j) => `${j.label} ${j.porsi === null ? '–' : fmt(j.porsi * 100, 0) + '%'}`).join('; '),
    angka: { perJaringan },
    terdampak: TIDAK_ADA,
  };
}

export function uji5KemiripanJaringan(pasangan: { a: string; b: string; labelA: string; labelB: string; kemiripan: number }[], p: ParameterAnalisis): HasilUjiKualitas {
  const lewat = pasangan.filter((x) => x.kemiripan > p.uji5KemiripanMaks);
  return {
    no: 5,
    nama: 'Kemiripan antarjaringan',
    status: lewat.length ? 'perlu_perhatian' : 'lolos',
    batas: `Di atas ${fmt(p.uji5KemiripanMaks, 2)}: pertanyaan kemungkinan tercampur`,
    ringkasan: pasangan.map((x) => `${x.labelA}–${x.labelB} ${fmt(x.kemiripan, 2)}`).join('; ') || 'Hanya satu jaringan.',
    angka: { pasangan },
    terdampak: { ...TIDAK_ADA, jaringan: [...new Set(lewat.flatMap((x) => [x.a, x.b]))] },
  };
}

export function uji6TumpangTindihFormal(perJaringan: { kunci: string; label: string; porsiDalamDivisi: number | null }[]): HasilUjiKualitas {
  return {
    no: 6,
    nama: 'Tumpang tindih dengan struktur formal',
    status: 'informasi',
    batas: 'Informasi, bukan batas',
    ringkasan: perJaringan.map((j) => `${j.label} ${j.porsiDalamDivisi === null ? '–' : fmt(j.porsiDalamDivisi * 100, 0) + '%'} di dalam divisi yang sama`).join('; '),
    angka: { perJaringan },
    terdampak: TIDAK_ADA,
  };
}

export interface PerubahanLabel {
  jaringan: string;
  kelompok: string;
  sebelum: string;
  sesudah: string;
}

export function uji7KepekaanBatasPilihan(x: { responden: number; perubahan: PerubahanLabel[] }): HasilUjiKualitas {
  return {
    no: 7,
    nama: 'Kepekaan batas pilihan',
    status: x.perubahan.length ? 'perlu_perhatian' : 'lolos',
    batas: 'Label berubah',
    ringkasan: x.responden
      ? `Dihitung ulang tanpa ${x.responden} responden yang menyentuh batas: ${x.perubahan.length ? `${x.perubahan.length} label berubah` : 'tidak ada label yang berubah'}`
      : 'Tidak ada responden yang menyentuh batas pilihan di ≥ 3 pertanyaan.',
    angka: { responden: x.responden, perubahan: x.perubahan },
    terdampak: { ...TIDAK_ADA, kelompok: x.perubahan.map((c) => ({ jaringan: c.jaringan, kelompok: c.kelompok })) },
  };
}

export function uji8Jackknife(x: { nama: number; bertahan: number; putaranMin: number; sampel: boolean }, p: ParameterAnalisis): HasilUjiKualitas {
  const porsi = x.nama ? x.bertahan / x.nama : 1;
  const perlu = x.nama > 0 && porsi < p.uji8PorsiNamaMinimal;
  return {
    no: 8,
    nama: 'Ketahanan daftar orang kunci (jackknife)',
    status: perlu ? 'perlu_perhatian' : 'lolos',
    batas: `Peringkat sering bertukar (bertahan di < ${fmt(p.uji8Bertahan * 100, 0)}% putaran): laporkan daftar, bukan peringkat`,
    ringkasan: `${x.bertahan} dari ${x.nama} nama bertahan di ≥ ${fmt(p.uji8Bertahan * 100, 0)}% putaran` + (x.sampel ? ` (sampel ${x.putaranMin} putaran atau lebih per jaringan)` : ''),
    angka: { nama: x.nama, bertahan: x.bertahan, porsi, putaranMin: x.putaranMin, sampel: x.sampel },
    terdampak: perlu ? { ...TIDAK_ADA, temuanOrangKunci: true } : TIDAK_ADA,
  };
}

export function uji9Permutasi(x: { berbeda: { jaringan: string; kelompok: string }[]; tidakBerbeda: { jaringan: string; kelompok: string }[]; jumlahPermutasi: number }): HasilUjiKualitas {
  return {
    no: 9,
    nama: 'Uji permutasi',
    status: 'lolos',
    batas: 'Tidak berbeda dari acak: jangan disebut pola',
    ringkasan: `${x.berbeda.length} pola kelompok berbeda dari acak; ${x.tidakBerbeda.length} tidak berbeda (${x.jumlahPermutasi.toLocaleString('id-ID')} kelompok acak)`,
    angka: x,
    terdampak: TIDAK_ADA,
  };
}

export function uji10Informan(x: { mengenali: number; jumlahInforman: number } | null | undefined): HasilUjiKualitas {
  if (!x || !x.jumlahInforman) {
    return { no: 10, nama: 'Uji tampang dengan informan', status: 'belum_dijalankan', batas: 'Dicatat analis', ringkasan: 'Belum dicatat tim analis.', angka: {}, terdampak: TIDAK_ADA };
  }
  const cukup = x.mengenali * 2 >= x.jumlahInforman;
  return {
    no: 10,
    nama: 'Uji tampang dengan informan',
    status: cukup ? 'lolos' : 'perlu_perhatian',
    batas: 'Dicatat analis',
    ringkasan: `${x.mengenali} dari ${x.jumlahInforman} informan mengenali pola utama`,
    angka: { ...x },
    terdampak: cukup ? TIDAK_ADA : { ...TIDAK_ADA, semua: true },
  };
}

export function uji11KepekaanDataHilang(x: { dijalankan: boolean; perubahan: PerubahanLabel[]; belumMengisi: number; diundang: number }): HasilUjiKualitas {
  if (!x.dijalankan) {
    return {
      no: 11,
      nama: 'Kepekaan data hilang',
      status: 'belum_dijalankan',
      batas: 'Kategori atau label berubah',
      ringkasan: 'Tidak dijalankan karena metode data hilang tidak membandingkan tiga cara.',
      angka: { belumMengisi: x.belumMengisi, diundang: x.diundang },
      terdampak: TIDAK_ADA,
    };
  }
  return {
    no: 11,
    nama: 'Kepekaan data hilang',
    status: x.perubahan.length ? 'perlu_perhatian' : 'lolos',
    batas: 'Kategori atau label berubah',
    ringkasan: x.perubahan.length
      ? `${x.perubahan.length} kategori atau label berubah setelah imputasi timbal balik atau hanya responden lengkap`
      : 'Kategori sama di ketiga cara: hasil stabil',
    angka: { belumMengisi: x.belumMengisi, diundang: x.diundang, perubahan: x.perubahan },
    terdampak: { ...TIDAK_ADA, kelompok: x.perubahan.map((c) => ({ jaringan: c.jaringan, kelompok: c.kelompok })) },
  };
}
