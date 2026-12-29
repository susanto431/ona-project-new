/**
 * E13 · Aturan usulan kaitan (berbasis kata kunci, bisa diuji, tanpa layanan pihak ketiga).
 *
 * Satu bagian berkas diusulkan berkaitan dengan temuan bila menyebut **subjek** temuan (nama divisi/departemen/cabang,
 * termasuk singkatan huruf besar seperti "TI") **dan** minimal satu **istilah** temuan (istilah jaringan + istilah jenis pola).
 * Temuan "bertumpu pada sedikit orang" butuh kedua kelompok yang dihubungkan.
 *
 * Arah diusulkan dari kata penanda: "menguatkan" (mis. jarang, sulit, lambat), "membantah" (mis. rutin, lancar, sudah ada),
 * "penjelasan lain" (mis. karena, ditunjuk resmi, belum diatur). Kata penanda yang didahului "tidak/bukan/tak" dibalik.
 * Seri atau tanpa penanda → "penjelasan lain" (tidak mengubah status). Arah hanya usulan: tim analis yang memutuskan.
 *
 * Satu usulan per (berkas, temuan, arah): bagian dengan skor tertinggi menjadi bukti, jumlah bagian lain disebut.
 * Berkas berisi identitas: tidak ada kutipan, dan baris spreadsheet diringkas per subjek; usulan hanya dibuat bila
 * minimal 5 baris cocok (ukuran kelompok minimal), supaya usulan tidak pernah menilai orang tertentu.
 */
import type { Bagian } from './baca-berkas';
import { potong } from './baca-berkas';

export type Arah = 'menguatkan' | 'membantah' | 'penjelasan_lain';
export type JenisBerkas = 'fgd' | 'wawancara' | 'struktur_jabatan' | 'penilaian_kinerja' | 'lainnya';
export type NilaiSifat = 'mandiri' | 'saling' | 'melayani';

export type Subjek = { label: string; alias: string[]; singkatan?: string[] };
export type TemuanAturan = { id: string; kode: string; jenis: string; jaringan: string | null; subjek: Subjek[]; semuaSubjek?: boolean };
export type UsulanKaitan = { findingId: string; kode: string; arah: Arah; ringkasan: string; lokasi: string; kutipan: string | null; skor: number; jumlahBagian: number };
export type DivisiAturan = { id: string; nama: string; subjek: Subjek; berlaku: string };
export type UsulanSifat = { unitId: string; divisi: string; nilai: NilaiSifat; ringkasan: string; lokasi: string; kutipan: string | null; jumlahBagian: number };

/** Kelompok minimal sebelum baris berisi identitas boleh diringkas (sama dengan parameter "Ukuran kelompok minimal"). */
export const KELOMPOK_MIN = 5;

/** Huruf kecil, tanpa tanda baca, "&" → "dan", dengan spasi di ujung supaya pencocokan per kata utuh. */
export const normal = (s: string) =>
  ` ${s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' dan ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;

const ada = (teksNormal: string, istilah: string) => teksNormal.includes(normal(istilah));

/** Alias subjek dari nama unit: nama lengkap, varian "&"/"dan", tiap sisi "&" (≥ 5 huruf), dan singkatan huruf besar. */
export function subjekDariNama(nama: string, label = nama): Subjek {
  const alias = new Set<string>([nama]);
  if (nama.includes('&')) for (const sisi of nama.split('&').map((x) => x.trim())) if (sisi.length >= 5) alias.add(sisi);
  const kata = nama.split(/\s+/).filter((k) => /^[A-Za-z]/.test(k) && k !== '&' && k.toLowerCase() !== 'dan');
  const singkatan: string[] = [];
  if (kata.length >= 2) singkatan.push(kata.map((k) => k[0].toUpperCase()).join(''));
  if (/^[A-Z]{2,5}$/.test(nama)) singkatan.push(nama);
  return { label, alias: [...alias], singkatan };
}

function cocokSubjek(teksAsli: string, teksNormal: string, s: Subjek): boolean {
  if (s.alias.some((a) => ada(teksNormal, a))) return true;
  return (s.singkatan ?? []).some((k) => new RegExp(`(^|[^A-Za-z])${k}([^A-Za-z]|$)`).test(teksAsli));
}

// ---- Kamus istilah

const ISTILAH_JARINGAN: Record<string, string[]> = {
  informasi: ['informasi', 'info', 'kabar', 'berita', 'komunikasi', 'berkomunikasi', 'pengetahuan'],
  kolaborasi: ['kerja sama', 'bekerja sama', 'kolaborasi', 'berkolaborasi', 'koordinasi', 'berkoordinasi', 'hasil kerja'],
  dukungan: ['saran', 'dukungan', 'bantuan', 'minta tolong', 'meminta saran', 'nasihat', 'belajar', 'membantu'],
};
ISTILAH_JARINGAN.gabungan = [...ISTILAH_JARINGAN.informasi, ...ISTILAH_JARINGAN.kolaborasi, ...ISTILAH_JARINGAN.dukungan];

const ISTILAH_JENIS: Record<string, string[]> = {
  antardivisi: ['divisi lain', 'lintas divisi', 'antardivisi', 'antar divisi', 'silo', 'tertutup', 'terpisah', 'di luar divisi'],
  orang_kunci: ['penghubung', 'bergantung', 'tergantung', 'sedikit orang', 'satu orang', 'dua orang', 'perantara', 'koordinasi', 'jembatan'],
  pusat_informasi: ['tempat bertanya', 'pusat', 'rujukan', 'bertanya', 'data', 'sistem'],
  antarcabang: ['cabang lain', 'antarcabang', 'antar cabang', 'kantor pusat', 'jarak', 'jauh', 'daring', 'online'],
};

type Penanda = { kuat: string[]; bantah: string[]; lain: string[] };
const PENANDA_MASALAH: Penanda = {
  kuat: ['jarang', 'sulit', 'susah', 'lambat', 'terlambat', 'baru tahu', 'baru diterima', 'baru sampai', 'baru mereka terima', 'tidak sempat', 'kurang', 'terhambat', 'tertutup', 'hanya lewat', 'hanya melalui', 'hanya tercantum', 'bergantung', 'tergantung', 'terputus', 'padat', 'menumpuk', 'sedikit'],
  bantah: ['sering', 'rutin', 'lancar', 'mudah', 'terbuka', 'cepat', 'sudah ada', 'ada sesi', 'ada jalur', 'punya jalur', 'setiap minggu', 'mingguan', 'aktif', 'banyak'],
  lain: ['karena', 'sebab', 'disebabkan', 'akibat', 'sengaja', 'disengaja', 'resmi', 'ditunjuk', 'kebijakan', 'belum diatur', 'tidak memuat', 'tidak diatur', 'aturan'],
};
const PENANDA_PUSAT: Penanda = {
  kuat: ['tempat bertanya', 'bertanya pertama', 'sering bertanya', 'rujukan', 'andalan', 'pusat', 'selalu', 'pertama'],
  bantah: ['jarang bertanya', 'bukan tempat', 'tidak bertanya', 'jarang'],
  lain: PENANDA_MASALAH.lain,
};
const penandaUntuk = (jenis: string) => (jenis === 'pusat_informasi' ? PENANDA_PUSAT : PENANDA_MASALAH);

const NEGASI = ['tidak', 'bukan', 'tak', 'belum'];

/** Hitung kata penanda pada teks; penanda yang didahului negasi masuk kelompok lawannya. */
export function hitungPenanda(teksNormal: string, p: Penanda): { kuat: string[]; bantah: string[]; lain: string[] } {
  const hasil = { kuat: [] as string[], bantah: [] as string[], lain: [] as string[] };
  const cek = (kelompok: 'kuat' | 'bantah' | 'lain', lawan: 'kuat' | 'bantah' | 'lain') => {
    for (const k of p[kelompok]) {
      const nk = normal(k);
      let i = teksNormal.indexOf(nk);
      while (i >= 0) {
        const sebelum = teksNormal.slice(0, i + 1).trim().split(' ').pop() ?? '';
        const dinegasi = NEGASI.includes(sebelum) && !NEGASI.some((n) => nk.trim().startsWith(n));
        const tujuan = dinegasi && kelompok !== 'lain' ? lawan : kelompok;
        const label = dinegasi && kelompok !== 'lain' ? `${sebelum} ${k}` : k;
        if (!hasil[tujuan].includes(label)) hasil[tujuan].push(label);
        i = teksNormal.indexOf(nk, i + nk.length - 1);
      }
    }
  };
  cek('kuat', 'bantah');
  cek('bantah', 'kuat');
  cek('lain', 'lain');
  // Penanda yang tercakup penanda lain yang lebih panjang (mis. "jarang" di dalam "jarang bertanya") tidak dihitung dua kali.
  for (const g of ['kuat', 'bantah', 'lain'] as const) {
    const semua = [...hasil.kuat, ...hasil.bantah, ...hasil.lain];
    hasil[g] = hasil[g].filter((x) => !semua.some((y) => y !== x && y.length > x.length && normal(y).includes(normal(x))));
  }
  return hasil;
}

export function pilihArah(h: { kuat: string[]; bantah: string[]; lain: string[] }): Arah {
  const k = h.kuat.length;
  const b = h.bantah.length;
  const l = h.lain.length;
  if (k > b && k > l) return 'menguatkan';
  if (b > k && b > l) return 'membantah';
  return 'penjelasan_lain';
}

/** Kalimat terbaik di bagian untuk dikutip (paling banyak cocokan), paling panjang 240 karakter. */
function kutipanTerbaik(teks: string, kata: string[]): string {
  const kalimat = teks.split(/(?<=[.!?])\s+/).filter(Boolean);
  let terbaik = kalimat[0] ?? teks;
  let skor = -1;
  for (const k of kalimat) {
    const n = normal(k);
    const s = kata.filter((x) => n.includes(normal(x))).length;
    if (s > skor) {
      skor = s;
      terbaik = k;
    }
  }
  return potong(terbaik.trim(), 240);
}

/** Ganti nama pegawai yang dikenal dengan "[nama]" sebelum kutipan disimpan. */
export function samarkanNama(teks: string, nama: string[]): string {
  let out = teks;
  for (const n of nama) {
    if (n.trim().length < 4) continue;
    const pola = n.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    out = out.replace(new RegExp(`(^|[^\\p{L}])${pola}(?=$|[^\\p{L}])`, 'giu'), '$1[nama]');
  }
  return out;
}

const SUMBER: Record<JenisBerkas, string> = {
  fgd: 'Notulen FGD',
  wawancara: 'Ringkasan wawancara',
  struktur_jabatan: 'Uraian jabatan',
  penilaian_kinerja: 'Penilaian kinerja',
  lainnya: 'Data tambahan',
};
const ARAH_FRASA: Record<Arah, string> = {
  menguatkan: 'sejalan dengan temuan ini',
  membantah: 'berlawanan dengan temuan ini',
  penjelasan_lain: 'memberi konteks atau penjelasan lain',
};
const gabung = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} dan ${xs[xs.length - 1]}`);

type Cocok = { bagian: Bagian; skor: number; subjek: string[]; istilah: string[]; penanda: { kuat: string[]; bantah: string[]; lain: string[] }; arah: Arah };

/**
 * Usulan kaitan satu berkas ke temuan. `identitas` = berkas berisi identitas pegawai (tanpa kutipan, diringkas per subjek).
 * `namaPegawai` dipakai menyamarkan nama di kutipan.
 */
export function usulkanKaitan(bagian: Bagian[], temuan: TemuanAturan[], o: { jenis: JenisBerkas; identitas: boolean; namaPegawai?: string[] }): UsulanKaitan[] {
  const out: UsulanKaitan[] = [];
  for (const t of temuan) {
    if (!t.subjek.length) continue;
    const istilah = [...new Set([...(ISTILAH_JARINGAN[t.jaringan ?? ''] ?? ISTILAH_JARINGAN.gabungan), ...(ISTILAH_JENIS[t.jenis] ?? [])])];
    const pn = penandaUntuk(t.jenis);
    const cocok: Cocok[] = [];
    for (const b of bagian) {
      const asli = b.konteks ? `${b.konteks} · ${b.teks}` : b.teks;
      const n = normal(asli);
      const subjek = t.subjek.filter((s) => cocokSubjek(asli, n, s)).map((s) => s.label);
      if (!subjek.length || (t.semuaSubjek && subjek.length < t.subjek.length)) continue;
      const kena = istilah.filter((x) => ada(n, x));
      if (!kena.length) continue;
      const penanda = hitungPenanda(normal(b.teks), pn);
      const arah = pilihArah(penanda);
      cocok.push({ bagian: b, subjek, istilah: kena, penanda, arah, skor: subjek.length + kena.length + penanda.kuat.length + penanda.bantah.length + penanda.lain.length });
    }
    if (!cocok.length) continue;

    const perArah = new Map<Arah, Cocok[]>();
    for (const c of cocok) perArah.set(c.arah, [...(perArah.get(c.arah) ?? []), c]);
    // Bagian tanpa penanda sama sekali hanya diusulkan bila tidak ada usulan berarah dari berkas ini.
    const berarah = [...perArah.keys()].some((a) => a !== 'penjelasan_lain');
    for (const [arah, xs] of perArah) {
      let daftar = xs;
      if (arah === 'penjelasan_lain' && berarah) daftar = xs.filter((c) => c.penanda.lain.length > 0);
      if (!daftar.length) continue;
      if (o.identitas && daftar.length < KELOMPOK_MIN) continue;
      daftar.sort((a, b) => b.skor - a.skor);
      const best = daftar[0];
      const subjekLabel = gabung([...new Set(daftar.flatMap((c) => c.subjek))]);
      const semuaIstilah = [...new Set(daftar.flatMap((c) => c.istilah))];
      // "meminta saran" sudah terwakili "saran": istilah yang memuat istilah lain tidak ditulis lagi.
      const topik = gabung(semuaIstilah.filter((x) => !semuaIstilah.some((y) => y !== x && normal(x).includes(normal(y)))).slice(0, 3));
      const penanda = [...new Set(daftar.flatMap((c) => (arah === 'menguatkan' ? c.penanda.kuat : arah === 'membantah' ? c.penanda.bantah : c.penanda.lain)))].slice(0, 4);
      const n = daftar.length;
      const ringkasan = o.identitas
        ? `${n} baris ${SUMBER[o.jenis].toLowerCase()} yang menyebut ${subjekLabel} memuat istilah terkait ${topik}. Isinya cenderung ${ARAH_FRASA[arah]}.`
        : `${SUMBER[o.jenis]} menyinggung ${subjekLabel} terkait ${topik} di ${n} bagian. Isinya cenderung ${ARAH_FRASA[arah]}.`;
      const lokasi = o.identitas
        ? `Diringkas per divisi · ${n} baris${penanda.length ? ` · kata penanda: ${penanda.join(', ')}` : ''}`
        : `${best.bagian.lokasi}${n > 1 ? ` · disinggung di ${n} bagian` : ''}${penanda.length ? ` · kata penanda: ${penanda.join(', ')}` : ''}`;
      const kutipan = o.identitas ? null : samarkanNama(kutipanTerbaik(best.bagian.teks, [...best.istilah, ...penanda, ...t.subjek.flatMap((s) => s.alias)]), o.namaPegawai ?? []);
      out.push({ findingId: t.id, kode: t.kode, arah, ringkasan, lokasi, kutipan, skor: best.skor, jumlahBagian: n });
    }
  }
  return out;
}

const PENANDA_SIFAT: Record<NilaiSifat, string[]> = {
  saling: ['semua divisi', 'seluruh divisi', 'divisi lain', 'lintas divisi', 'bersama kepala divisi', 'bersama divisi', 'berkoordinasi dengan', 'koordinasi dengan', 'menerima laporan', 'menyusun anggaran bersama', 'bergantung pada'],
  melayani: ['melayani', 'layanan', 'permintaan dari', 'dukungan teknis', 'membantu divisi', 'pusat layanan', 'helpdesk', 'menangani permintaan'],
  mandiri: ['mandiri', 'secara internal', 'di dalam divisi', 'tanpa melibatkan', 'internal divisi'],
};
const FRASA_SIFAT: Record<NilaiSifat, string> = {
  saling: 'tugas rutin bersama divisi lain',
  melayani: 'layanan untuk banyak divisi',
  mandiri: 'pekerjaan yang selesai di dalam divisi',
};

/** Usulan sifat kerja divisi dari uraian jabatan. Hanya bila berbeda dari sifat kerja yang berlaku sekarang. */
export function usulkanSifatKerja(bagian: Bagian[], divisi: DivisiAturan[], o: { identitas: boolean; namaPegawai?: string[] }): UsulanSifat[] {
  const out: UsulanSifat[] = [];
  for (const d of divisi) {
    const skor: Record<NilaiSifat, { n: number; penanda: Set<string>; best: Bagian | null; bestN: number }> = {
      saling: { n: 0, penanda: new Set(), best: null, bestN: 0 },
      melayani: { n: 0, penanda: new Set(), best: null, bestN: 0 },
      mandiri: { n: 0, penanda: new Set(), best: null, bestN: 0 },
    };
    for (const b of bagian) {
      const asli = b.konteks ? `${b.konteks} · ${b.teks}` : b.teks;
      if (!cocokSubjek(asli, normal(asli), d.subjek)) continue;
      const n = normal(b.teks);
      for (const nilai of ['saling', 'melayani', 'mandiri'] as NilaiSifat[]) {
        const kena = PENANDA_SIFAT[nilai].filter((k) => ada(n, k));
        if (!kena.length) continue;
        const s = skor[nilai];
        s.n++;
        kena.forEach((k) => s.penanda.add(k));
        if (kena.length > s.bestN) {
          s.best = b;
          s.bestN = kena.length;
        }
      }
    }
    const urut = (Object.keys(skor) as NilaiSifat[]).sort((a, b) => skor[b].n - skor[a].n);
    const atas = urut[0];
    if (!skor[atas].n || skor[atas].n === skor[urut[1]].n) continue;
    if (d.berlaku === atas) continue;
    const s = skor[atas];
    const penanda = [...s.penanda].slice(0, 4);
    out.push({
      unitId: d.id,
      divisi: d.nama,
      nilai: atas,
      ringkasan: `Uraian jabatan di ${d.nama} memuat ${FRASA_SIFAT[atas]} di ${s.n} bagian.`,
      lokasi: `${s.best!.lokasi}${s.n > 1 ? ` · disinggung di ${s.n} bagian` : ''} · kata penanda: ${penanda.join(', ')}`,
      kutipan: o.identitas ? null : samarkanNama(potong(s.best!.teks, 240), o.namaPegawai ?? []),
      jumlahBagian: s.n,
    });
  }
  return out;
}
