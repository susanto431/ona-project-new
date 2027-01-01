/**
 * E9 · isi laporan (model dokumen) dari salinan versi terbit. Fungsi murni: tidak membaca database dan tidak menghitung ulang
 * angka analisis; semua angka dan teks diambil apa adanya dari salinan (pembaca.management / hr_manager / unit_head[divisi]).
 * Model yang sama dipakai untuk pratinjau di layar dan untuk PDF (laporan-pdf.ts), sehingga isinya selalu sama.
 *
 * Privasi: tanpa nama orang, tanpa asal angka, unit < ukuran kelompok minimal sudah digabung di salinan.
 * Kepala divisi hanya menerima isi divisinya; unit lain hanya disebut di temuan lintas divisi (G2-7).
 */
import type { KategoriWarna, KelompokAgregat, Peran } from '../../analisis';
import type { PembacaDivisi, PembacaPerusahaan, SalinanTerbit, TemuanTerbit } from '../analisis/salinan-terbit';
import { desimal, gabung, persen1, persenBulat, porsi, satuDesimal, tgl, tglLengkap, tglPendek, waktuLengkap } from './format';
import { KATALOG } from '../parameter/katalog';

export type Blok =
  | { t: 'sampul'; kicker: string; judul: string; sub: string; baris: [string, string][] }
  | { t: 'h'; teks: string }
  | { t: 'p'; teks: string; kecil?: boolean; tebal?: boolean }
  | { t: 'daftar'; item: string[]; bernomor?: boolean }
  | { t: 'tabel'; kolom: string[]; baris: string[][]; lebar?: number[]; kepalaBaris?: boolean; angka?: number[] }
  | { t: 'kotak'; judul?: string; isi: string[] }
  | { t: 'stat'; item: { v: string; l: string }[] };

export type Bagian = { id: string; judul: string; blok: Blok[] };
export type Dokumen = { varian: 'manajemen' | 'divisi'; judul: string; berkas: string; bagian: Bagian[] };

export type UjiLaporan = { no: number; nama: string; hasil: string; status: string };
export type TriangulasiTemuan = { label: string; kalimat: string };

export type BahanLaporan = {
  perusahaan: string;
  gelombang: { nama: string; dibuka: Date | null; ditutup: Date | null };
  versi: { versi: string; terbitPada: Date | null; catatan: string | null };
  salinan: SalinanTerbit;
  /** Isi untuk pembaca: perusahaan (manajemen / HR manager) atau satu divisi (kepala divisi). */
  isi: { jenis: 'perusahaan'; pembaca: PembacaPerusahaan } | { jenis: 'divisi'; pembaca: PembacaDivisi };
  uji: UjiLaporan[];
  /** Status triangulasi per kode temuan (hanya kaitan yang disetujui tim analis). */
  triangulasi: Record<string, TriangulasiTemuan>;
};

/** Istilah awam untuk pembaca (dokumen SPO, keputusan PO 1 Jan 2027). Kunci peran tidak berubah. */
export const LABEL_PERAN: Record<Peran, string> = {
  penghubung_sentral: 'Paling sering dipilih rekan',
  penjembatan_batas: 'Jembatan antarkelompok',
  perantara_informasi: 'Penyambung jalur informasi',
  pinggiran: 'Sedikit terhubung',
};
const URUT_PERAN: Peran[] = ['penghubung_sentral', 'penjembatan_batas', 'perantara_informasi', 'pinggiran'];
const LABEL_STATUS_UJI: Record<string, string> = { lolos: 'Lolos', warn: 'Perlu perhatian', info: 'Informasi', gagal: 'Gagal', belum: 'Belum dicatat' };
const LABEL_WARNA: Record<string, string> = { baik: 'Baik', perlu_perhatian: 'Perlu perhatian', alert: 'Perlu perhatian utama' };

export const CARA_MEMAKNAI = [
  'Angka ini menggambarkan pola interaksi, bukan penilaian kinerja orang atau divisi.',
  'Tim wajar lebih banyak berhubungan ke dalam timnya sendiri.',
  'Setiap angka dibaca dengan pembanding, umumnya median (nilai tengah) divisi. Angka divisi yang anggotanya sedikit dibaca sebagai kecenderungan.',
  'Pola adalah dugaan awal untuk didiskusikan, bukan kesimpulan akhir.',
];

/** Jaringan utama untuk satu pembaca: jaringan temuan silo yang terbit, lalu Berbagi informasi, lalu yang pertama. */
export function jaringanUtama(jaringan: { kunci: string }[], temuan: TemuanTerbit[]): string | null {
  const silo = temuan.find((t) => t.jenis === 'silo' && jaringan.some((j) => j.kunci === t.jaringan));
  if (silo) return silo.jaringan;
  return jaringan.find((j) => j.kunci === 'informasi')?.kunci ?? jaringan.find((j) => !j.kunci.startsWith('__'))?.kunci ?? jaringan[0]?.kunci ?? null;
}

/** Temuan lintas divisi untuk kepala divisi: menyebut lebih dari satu unit. */
export const lintasDivisi = (t: TemuanTerbit) => t.unit.length >= 2;

/** Baris singkat di bawah judul temuan: jaringan · unit · angka utama dengan pembanding. */
export function metaTemuan(t: TemuanTerbit): string {
  const ada = (x: string | null | undefined) => !!x && !/^[\s\u2013\u2014-]*$/.test(x);
  const angka = t.batang.map((b) => `${b.label.charAt(0).toLowerCase()}${b.label.slice(1)} ${b.nilai}${ada(b.pembandingPendek) ? ` (${b.pembandingPendek})` : ''}`);
  return [t.labelJaringan, t.unit.length ? gabung(t.unit) : null, ...angka].filter(Boolean).join(' · ');
}

/** "Survei jaringan kerja 2027" → "survei jaringan kerja 2027" (setelah kata "Hasil"). */
export const kecilAwal = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

const kategoriTeks = (k: KategoriWarna | null, labelSilo = false) => (k ? `${LABEL_WARNA[k]}${k === 'alert' && labelSilo ? ' · cenderung tertutup ke luar kelompoknya' : ''}` : 'Tanpa kode warna');

function kalimatUji(s: SalinanTerbit): string {
  const u = s.ringkasan.uji;
  const lolos = `${u.total} uji kualitas data: ${u.lolos} Lolos · ${u.perluPerhatian} Perlu perhatian · ${u.informasi} Informasi · ${u.gagal} Gagal`;
  return u.belum ? `${lolos} · ${u.belum} belum dicatat` : lolos;
}

/** Ringkasan keandalan (kartu 1 E7 dan halaman ringkasan PDF). */
export function kalimatKeandalan(s: SalinanTerbit): { judul: string; isi: string } {
  const u = s.ringkasan.uji;
  const r = s.ringkasan.respons;
  const bagian: string[] = [];
  if (u.perluPerhatian) bagian.push(`${u.perluPerhatian} uji perlu perhatian${s.ringkasan.dugaan ? `, sehingga ${s.ringkasan.dugaan === 1 ? 'satu' : s.ringkasan.dugaan} temuan ditandai dugaan` : ''}.`);
  if (u.informasi) bagian.push(`${u.informasi} uji bersifat informasi.`);
  bagian.push(u.gagal ? `${u.gagal} uji gagal; temuan terkait dibaca dengan hati-hati.` : 'Tidak ada yang gagal.');
  return { judul: `${persen1(r.persen)} pegawai mengisi · ${u.lolos} dari ${u.total} uji kualitas lolos`, isi: bagian.join(' ') };
}

/** Judul ringkasan 10 detik E7. */
export function judulRingkasan(s: SalinanTerbit, jumlahTemuan: number): string {
  const andal = s.ringkasan.respons.kategori === 'baik' && s.ringkasan.uji.gagal === 0;
  const a = andal ? 'Data cukup andal.' : 'Data perlu dibaca dengan hati-hati.';
  const b = jumlahTemuan ? `Ada ${jumlahTemuan} temuan untuk dibahas bersama kepala divisi.` : 'Belum ada temuan yang perlu dibahas.';
  return `${a} ${b}`;
}

/** "Bahas berikutnya" (kartu 3 E7): dari unit temuan berwarna dan temuan dugaan. */
export function kalimatBahas(temuan: TemuanTerbit[]): string {
  const berwarna = temuan.filter((t) => (t.kategori === 'alert' || t.kategori === 'perlu_perhatian') && !t.dugaan);
  const unit = [...new Set(berwarna.flatMap((t) => t.unit))];
  const topik = [...new Set(berwarna.map((t) => t.labelJaringan.toLowerCase()))];
  const kal: string[] = [];
  if (unit.length) kal.push(`Bersama kepala divisi terkait (${gabung(unit)}): pola di jaringan ${gabung(topik)}.`);
  const dugaan = temuan.filter((t) => t.dugaan);
  if (dugaan.length) kal.push(`Cek ${dugaan.length === 1 ? 'pola' : 'pola-pola'} yang masih dugaan (${gabung(dugaan.map((t) => t.kode))}) lewat diskusi sebelum mengambil tindakan.`);
  if (!kal.length) kal.push(temuan.length ? 'Bahas temuan bersama kepala divisi terkait memakai pertanyaan pendalaman di setiap temuan.' : 'Tidak ada temuan yang perlu dibahas di versi ini.');
  return kal.join(' ');
}

function tabelTemuan(t: TemuanTerbit, tri: TriangulasiTemuan | undefined): Blok {
  const baris: string[][] = [
    ['Apa yang terlihat', t.apa],
    ['Kemungkinan arti (dugaan)', t.arti],
    ['Pertanyaan pendalaman', t.pertanyaan.map((q, i) => `${i + 1}. ${q}`).join('\n')],
    ['Status bukti dan keyakinan', `Keyakinan: ${t.labelKeyakinan}${t.dugaan ? ' · dugaan' : ''}. ${t.statusBukti}`],
    ['Dasar kode warna', t.dasarWarna || (t.kategori ? '' : 'Tanpa kode warna.')],
  ];
  if (tri) baris.push(['Data tambahan (triangulasi)', `${tri.label}. ${tri.kalimat}`]);
  return { t: 'tabel', kolom: [], baris: baris.filter((b) => b[1]), lebar: [0.28, 0.72], kepalaBaris: true };
}

function blokTemuan(t: TemuanTerbit, tri: TriangulasiTemuan | undefined): Blok[] {
  const kategori = t.labelKategori ?? 'Tanpa kode warna';
  return [
    { t: 'h', teks: `${t.kode} · ${t.judul}` },
    { t: 'p', teks: `${kategori}${t.dugaan ? ' · Dugaan' : ''} · Keyakinan: ${t.labelKeyakinan} · ${metaTemuan(t)}`, kecil: true },
    tabelTemuan(t, tri),
  ];
}

function sampul(b: BahanLaporan, kicker: string, judul: string, sub: string, respons: string, isi: string): Blok {
  const g = b.gelombang;
  return {
    t: 'sampul',
    kicker,
    judul,
    sub,
    baris: [
      ['Pengumpulan', g.dibuka && g.ditutup ? `${tglLengkap(g.dibuka)} s.d. ${waktuLengkap(g.ditutup)}` : g.ditutup ? `Ditutup ${waktuLengkap(g.ditutup)}` : '—'],
      ['Tingkat respons', respons],
      ['Versi', `Versi ${b.versi.versi} · terbit ${waktuLengkap(b.versi.terbitPada)} · disusun tim analis`],
      ...(b.versi.catatan ? ([['Catatan versi', b.versi.catatan]] as [string, string][]) : []),
      ['Isi', isi],
    ],
  };
}

/** Nama baris E11 dalam istilah awam untuk pembaca laporan (dokumen SPO, keputusan PO 1 Jan 2027). */
const NAMA_PEMBACA: Record<string, string> = { silo: 'Aturan label "cenderung tertutup ke luar kelompoknya"' };

/** Bagian kedua nama untuk baris katalog yang mengatur lebih dari satu kunci mesin (uji 1). */
const SUB_KUNCI: Record<string, string> = { uji1TotalMinimal: 'batas total', uji1DivisiMinimal: 'batas per divisi' };

/**
 * US-29 AC4: parameter yang diubah ditulis dengan nama dan nilai yang terbaca di lampiran (nama baris E11 dan label pilihannya),
 * bukan kunci mesin atau JSON. Menerima kunci mesin (`kelompokMinimal`) maupun kunci baris E11 (`kmin`).
 */
export function labelParameter(kunci: string, nilai: unknown, jaringan: { kunci: string; label: string }[]): { nama: string; nilai: string } {
  const butir = KATALOG.find((b) => b.kunci === kunci || (b.mesin as string[]).includes(kunci));
  const mesin = butir && (butir.mesin as string[]).includes(kunci) ? kunci : (butir?.mesin[0] as string | undefined);
  const nama = butir ? `${NAMA_PEMBACA[butir.kunci] ?? butir.nama}${butir.no ? ` (uji ${butir.no})` : ''}${butir.mesin.length > 1 && mesin && SUB_KUNCI[mesin] ? `, ${SUB_KUNCI[mesin]}` : ''}` : 'Parameter lain';
  if (butir?.jaringan) {
    const pilih = Array.isArray(nilai) ? (nilai as string[]) : [];
    const daftar = jaringan.filter((j) => !j.kunci.startsWith('__'));
    const label = pilih.length ? daftar.filter((j) => pilih.includes(j.kunci)).map((j) => j.label) : [];
    return { nama, nilai: pilih.length ? (label.length ? label.join(' + ') : `${pilih.length} jaringan`) : 'Semua jaringan' };
  }
  const opsi = butir && mesin ? butir.opsi.find((o) => JSON.stringify((o.nilai as Record<string, unknown>)[mesin]) === JSON.stringify(nilai)) : undefined;
  if (opsi) {
    // Satu pilihan E11 mengatur dua kunci (uji 1): tampilkan hanya bagian kunci ini bila labelnya bertitik tengah.
    const bagian = opsi.l.split(' · ');
    const i = butir!.mesin.indexOf(mesin as never);
    return { nama, nilai: butir!.mesin.length > 1 && bagian.length === butir!.mesin.length ? bagian[i] : opsi.l };
  }
  if (typeof nilai === 'number') return { nama, nilai: nilai.toLocaleString('id-ID') };
  if (typeof nilai === 'string' || typeof nilai === 'boolean') return { nama, nilai: String(nilai) };
  return { nama, nilai: 'Diubah dari rekomendasi' };
}

function lampiranMetode(b: BahanLaporan, divisi: { nama: string; selesai: number; diundang: number } | null): Bagian {
  const s = b.salinan;
  const p = s.parameter;
  const t = s.ringkasan.respons;
  const nDiv = s.pembaca.management.tampilan.respons.perKelompok.length;
  const belum = t.diundang - t.selesai;
  const blok: Blok[] = [
    { t: 'kotak', isi: [kalimatUji(s), s.keterbatasan ?? ''].filter(Boolean) },
    {
      t: 'kotak',
      judul: 'Data hilang',
      isi: [
        ...(divisi ? [`Divisi ${divisi.nama}: ${divisi.diundang - divisi.selesai} dari ${divisi.diundang} anggota tidak menyelesaikan survei.`] : []),
        `${divisi ? 'Seluruh perusahaan: ' : ''}${belum} dari ${t.diundang} pegawai (${persen1(t.diundang ? (100 * belum) / t.diundang : 0)}) tidak menyelesaikan survei. Jawaban sebagian tidak dipakai dalam perhitungan.`,
      ],
    },
    { t: 'h', teks: 'Pilihan analisis' },
    {
      t: 'tabel',
      kolom: [],
      kepalaBaris: true,
      lebar: [0.3, 0.7],
      baris: [
        ['Unit analisis', `Divisi (${nDiv} kelompok). Unit dengan kurang dari ${p.kelompokMinimal} orang digabung.`],
        [
          'Peran dalam jaringan',
          `Paling sering dipilih rekan, jembatan antarkelompok, penyambung jalur informasi: ${porsi(p.batasPeran)} teratas per jaringan, ditetapkan sebelum melihat data, diuji ketahanannya. Sedikit terhubung: paling banyak ${p.batasPinggiran} rekan di jaringan itu.`,
        ],
        [
          'Label "cenderung tertutup ke luar kelompoknya"',
          `Label hanya bila ${p.aturanSilo} dari 3 cara uji terpenuhi dan sifat kerja tim "saling bergantung dengan divisi lain" sudah dikonfirmasi. Pembandingnya porsi yang akan terjadi bila pegawai memilih rekan secara asal.`,
        ],
        ['Hubungan berlapis', `Minimal ${p.batasBerlapis} jaringan.`],
        ['Ukuran kelompok minimal', `${p.kelompokMinimal} orang.`],
        ['Versi aturan', `v${s.versiAturan}`],
      ],
    },
    { t: 'h', teks: 'Parameter yang diubah dari rekomendasi' },
    s.parameterDiubah.length
      ? {
          t: 'tabel',
          kolom: ['Parameter', 'Nilai dipakai', 'Alasan'],
          lebar: [0.3, 0.25, 0.45],
          baris: s.parameterDiubah.map((x) => {
            const l = labelParameter(x.kunci, x.nilai, s.pembaca.management.tampilan.jaringan);
            return [l.nama, l.nilai, x.alasan ?? '—'];
          }),
        }
      : { t: 'p', teks: 'Tidak ada. Semua parameter memakai nilai rekomendasi library metode Capture Network versi 1.0.' },
    { t: 'h', teks: 'Keterbatasan' },
    {
      t: 'daftar',
      item: [
        b.gelombang.dibuka && b.gelombang.ditutup ? `Gambaran satu waktu: ${tglPendek(b.gelombang.dibuka)} s.d. ${tgl(b.gelombang.ditutup)}.` : 'Gambaran satu waktu.',
        'Bergantung pada jawaban pegawai; hubungan di luar perusahaan tidak terekam.',
        'Menunjukkan pola, tidak menjelaskan sebab. Sebab digali lewat diskusi.',
      ],
    },
  ];
  return { id: 'metode', judul: 'Lampiran: metode dan keterbatasan', blok };
}

function lampiranUji(b: BahanLaporan, judul: string): Bagian {
  return {
    id: 'uji',
    judul,
    blok: b.uji.length
      ? [
          { t: 'p', teks: kalimatUji(b.salinan) },
          { t: 'tabel', kolom: ['No', 'Uji', 'Hasil', 'Status'], lebar: [0.07, 0.3, 0.45, 0.18], angka: [0], baris: b.uji.map((u) => [String(u.no), u.nama, u.hasil, LABEL_STATUS_UJI[u.status] ?? u.status]) },
        ]
      : [{ t: 'p', teks: kalimatUji(b.salinan) }],
  };
}

function tabelPeran(kelompok: KelompokAgregat[]): Blok {
  const jumlah = (r: Peran) => String(kelompok.reduce((a, k) => a + k.peran[r], 0));
  return {
    t: 'tabel',
    kolom: ['Divisi', 'Responden', ...URUT_PERAN.map((r) => LABEL_PERAN[r])],
    lebar: [0.24, 0.12, 0.16, 0.16, 0.16, 0.16],
    angka: [1, 2, 3, 4, 5],
    baris: [
      ...kelompok.map((k) => [k.nama, String(k.responden), ...URUT_PERAN.map((r) => String(k.peran[r]))]),
      ['Jumlah', String(kelompok.reduce((a, k) => a + k.responden, 0)), ...URUT_PERAN.map(jumlah)],
    ],
  };
}

// ======================================================================= manajemen / HR manager

function laporanPerusahaan(b: BahanLaporan, pb: PembacaPerusahaan): Dokumen {
  const s = b.salinan;
  const tm = pb.tampilan;
  const t = s.ringkasan.respons;
  const temuan = pb.temuan;
  const nDiv = tm.respons.perKelompok.length;
  const gab = tm.jaringan.find((j) => j.kunci.startsWith('__')) ?? tm.jaringan[0];
  const utama = jaringanUtama(tm.jaringan, temuan);
  const jU = tm.jaringan.find((j) => j.kunci === utama);
  const kunciTemuan = temuan.length ? `${temuan[0].kode}–${temuan[temuan.length - 1].kode}` : '';
  const kean = kalimatKeandalan(s);

  const bagian: Bagian[] = [
    {
      id: 'sampul',
      judul: 'Sampul dan cara memaknai hasil',
      blok: [
        sampul(
          b,
          'LAPORAN MANAJEMEN',
          `Hasil ${kecilAwal(b.gelombang.nama)}`,
          'Untuk manajemen perusahaan dan HR manager. Agregat seluruh perusahaan dan per divisi, tanpa nama.',
          `${t.selesai} dari ${t.diundang} pegawai (${persen1(t.persen)})`,
          `Gambaran besar, ${temuan.length} temuan, perbandingan ${nDiv} divisi, peran dalam jaringan, lampiran metode`,
        ),
        { t: 'kotak', judul: 'Cara memaknai hasil', isi: CARA_MEMAKNAI.map((x, i) => `${i + 1}. ${x}`) },
      ],
    },
    {
      id: 'ringkasan',
      judul: 'Ringkasan untuk pimpinan',
      blok: [
        { t: 'p', teks: judulRingkasan(s, temuan.length), tebal: true },
        { t: 'h', teks: '1 · Keandalan data' },
        { t: 'p', teks: `${kean.judul}. ${kean.isi}` },
        { t: 'h', teks: '2 · Temuan utama' },
        temuan.length ? { t: 'daftar', item: temuan.map((x) => `${x.kode} · ${x.judul}${x.dugaan ? ' (dugaan)' : ''}`) } : { t: 'p', teks: 'Belum ada temuan di versi ini.' },
        { t: 'h', teks: '3 · Bahas berikutnya' },
        { t: 'p', teks: kalimatBahas(temuan) },
      ],
    },
    {
      id: 'gambaran',
      judul: 'Gambaran besar',
      blok: [
        {
          t: 'p',
          teks: [
            `${t.selesai} dari ${t.diundang} pegawai (${persen1(t.persen)}) mengisi survei${t.labelKategori ? `, kategori ${t.labelKategori}` : ''}.`,
            gab?.porsiLintasDivisi !== null && gab?.porsiLintasDivisi !== undefined
              ? `Di jaringan ${gab.label.toLowerCase()}, ${porsi(gab.porsiLintasDivisi)} hubungan terjadi lintas divisi${gab.acuanAcakLintasDivisi !== null ? ` (bila acak, sekitar ${porsi(gab.acuanAcakLintasDivisi)})` : ''}; tim wajar lebih banyak berhubungan ke dalam.`
              : '',
            tm.berlapis.porsi !== null
              ? `${porsi(tm.berlapis.porsi)} pasangan rekan terhubung di minimal dua jaringan. Angka ini tidak dipakai untuk memeringkat divisi.`
              : '',
          ]
            .filter(Boolean)
            .join(' '),
        },
        {
          t: 'stat',
          item: [
            { v: persen1(t.persen), l: 'tingkat respons' },
            { v: `${t.selesai} dari ${t.diundang}`, l: 'pegawai mengisi' },
            { v: porsi(gab?.porsiLintasDivisi), l: 'hubungan lintas divisi' },
            { v: porsi(tm.berlapis.porsi), l: 'hubungan berlapis' },
          ],
        },
        { t: 'h', teks: 'Tingkat respons per divisi' },
        {
          t: 'tabel',
          kolom: ['Divisi', 'Tingkat respons', 'Kategori'],
          lebar: [0.45, 0.25, 0.3],
          angka: [1],
          baris: tm.respons.perKelompok.map((k) => [k.nama, persenBulat(k.persen), k.digabung ? 'Digabung, tanpa warna' : kategoriTeks(k.kategori)]),
        },
        { t: 'p', kecil: true, teks: 'Baik 80% atau lebih, Perlu perhatian 60–79%, Perlu perhatian utama di bawah 60%, sama untuk perusahaan dan per divisi. Angka ini menunjukkan kelengkapan data, bukan kinerja.' },
      ],
    },
    {
      id: 'temuan',
      judul: `Temuan utama${kunciTemuan ? ` (${kunciTemuan})` : ''}`,
      blok: temuan.length
        ? [
            { t: 'p', teks: 'Setiap temuan adalah dugaan awal untuk didiskusikan, bukan penilaian orang atau divisi. Keyakinan = kekuatan bukti: konsistensi antaruji, ketahanan hasil, dan catatan uji kualitas. Label "Dugaan" berarti temuan perlu dikonfirmasi lewat diskusi, bukan berarti salah.', kecil: true },
            ...temuan.flatMap((x) => blokTemuan(x, b.triangulasi[x.kode])),
          ]
        : [{ t: 'p', teks: 'Belum ada temuan di versi ini.' }],
    },
    {
      id: 'perbandingan',
      judul: 'Perbandingan antardivisi',
      blok: [
        { t: 'p', teks: `Seberapa banyak setiap divisi berhubungan dengan divisi lain, dibandingkan dengan median ${nDiv} divisi. Angka tinggi tidak berarti lebih baik.`, kecil: true },
        ...tm.jaringan.flatMap((j): Blok[] => [
          { t: 'h', teks: j.label },
          {
            t: 'tabel',
            kolom: ['Divisi', 'Responden', 'Kerapatan interaksi dalam', 'Ke luar per anggota', 'Kecenderungan ke dalam'],
            lebar: [0.26, 0.13, 0.17, 0.17, 0.27],
            angka: [1, 2, 3],
            baris: [
              ...[...j.kelompok]
                .sort((a, c) => (c.keLuarPerAnggota ?? -1) - (a.keLuarPerAnggota ?? -1))
                .map((k) => [k.nama, String(k.responden), desimal(k.kerapatanDalam), satuDesimal(k.keLuarPerAnggota), k.digabung ? 'Digabung, tanpa warna' : kategoriTeks(k.kategoriKecenderungan, k.labelSilo)]),
              [`Median ${nDiv} divisi`, String(j.kelompok.reduce((a, k) => a + k.responden, 0)), desimal(j.medianKerapatan), satuDesimal(j.medianKeLuar), ''],
            ],
          },
        ]),
        {
          t: 'p',
          kecil: true,
          teks: 'Label "cenderung tertutup ke luar kelompoknya" hanya muncul bila hubungan divisi ke luar jauh lebih sedikit daripada porsi yang akan terjadi bila pegawai memilih rekan secara asal, memenuhi aturan labelnya, dan sifat kerja divisi sudah dikonfirmasi. Kerapatan interaksi dalam: seberapa banyak anggota saling menyebut sebagai rekan, dibanding semua kemungkinan, dari 0 (tidak ada) sampai 1 (semua saling menyebut).',
        },
      ],
    },
    {
      id: 'peran',
      judul: 'Peran dalam jaringan',
      blok: [
        { t: 'p', kecil: true, teks: `Jumlah orang per peran, tanpa nama; daftar jumlah, bukan peringkat. Sedikit terhubung berarti terhubung dengan paling banyak ${s.parameter.batasPinggiran} rekan di jaringan itu; tidak otomatis negatif.` },
        ...(jU ? [jU, ...tm.jaringan.filter((j) => j !== jU)] : tm.jaringan).flatMap((j): Blok[] => [{ t: 'h', teks: j.label }, tabelPeran(j.kelompok)]),
      ],
    },
    {
      id: 'diskusi',
      judul: 'Bahan diskusi lanjutan',
      blok: temuan.length
        ? temuan.flatMap((x): Blok[] => [{ t: 'h', teks: `${x.kode} · ${x.judul}` }, { t: 'daftar', bernomor: true, item: x.pertanyaan }])
        : [{ t: 'p', teks: 'Belum ada temuan di versi ini.' }],
    },
    lampiranMetode(b, null),
    lampiranUji(b, `Lampiran: hasil ${b.uji.length || s.ringkasan.uji.total} uji kualitas`),
  ];
  return { varian: 'manajemen', judul: 'Laporan hasil survei', berkas: `Laporan-hasil-survei-Versi-${b.versi.versi}.pdf`, bagian };
}

// ======================================================================= kepala divisi

function laporanDivisi(b: BahanLaporan, pd: PembacaDivisi): Dokumen {
  const tm = pd.tampilan;
  const nama = tm.divisi;
  const r = tm.respons;
  const nDiv = b.salinan.pembaca.management.tampilan.respons.perKelompok.length;
  const sendiri = pd.temuan.filter((t) => !lintasDivisi(t));
  const lintas = pd.temuan.filter(lintasDivisi);
  const utama = jaringanUtama(tm.jaringan, pd.temuan);
  const jU = tm.jaringan.find((j) => j.kunci === utama) ?? null;
  const d = jU?.divisi ?? null;
  const responsTeks = `${r.selesai} dari ${r.diundang} anggota Divisi ${nama} (${persenBulat(r.persen)})`;

  const bagian: Bagian[] = [
    {
      id: 'sampul',
      judul: 'Sampul dan cara memaknai hasil',
      blok: [
        sampul(b, 'LAPORAN DIVISI', `Hasil ${kecilAwal(b.gelombang.nama)} · Divisi ${nama}`, `Untuk kepala Divisi ${nama}. Hanya data Divisi ${nama}, tanpa nama.`, responsTeks, 'Gambaran divisi, temuan, peran dalam jaringan, bahan diskusi, lampiran metode'),
        { t: 'kotak', judul: 'Cara memaknai hasil', isi: CARA_MEMAKNAI.map((x, i) => `${i + 1}. ${x}`) },
      ],
    },
  ];

  if (tm.terlaluKecil) {
    bagian.push({
      id: 'gambaran',
      judul: `Gambaran Divisi ${nama}`,
      blok: [
        { t: 'p', teks: `${responsTeks} mengisi survei.` },
        { t: 'p', teks: `Divisi Anda kurang dari ${b.salinan.parameter.kelompokMinimal} orang. Hasil digabung dengan unit lain agar tidak bisa ditebak siapa menjawab apa. Angka divisi sendiri tidak ditampilkan.` },
      ],
    });
  } else {
    bagian.push({
      id: 'gambaran',
      judul: `Gambaran Divisi ${nama}`,
      blok: [
        {
          t: 'p',
          teks: [
            `${responsTeks} mengisi survei${r.kategori ? `, kategori ${LABEL_WARNA[r.kategori]}` : ''}.`,
            d && jU
              ? `Di jaringan ${jU.label}, setiap anggota rata-rata punya ${satuDesimal(d.keLuarPerAnggota)} hubungan ke divisi lain (median ${nDiv} divisi ${satuDesimal(jU.medianKeLuar)}), sementara kerapatan interaksi di dalam divisi ${desimal(d.kerapatanDalam)} (median ${desimal(jU.medianKerapatan)}).`
              : '',
            tm.digabung ? 'Divisi ini digabung dengan unit lain karena kurang dari ukuran kelompok minimal.' : '',
          ]
            .filter(Boolean)
            .join(' '),
        },
        {
          t: 'stat',
          item: [
            { v: persenBulat(r.persen), l: 'tingkat respons divisi' },
            { v: `${r.selesai} dari ${r.diundang}`, l: 'anggota mengisi' },
            { v: satuDesimal(d?.keLuarPerAnggota), l: `ke luar per anggota (median ${satuDesimal(jU?.medianKeLuar)})` },
            { v: desimal(d?.kerapatanDalam), l: `kerapatan interaksi dalam (median ${desimal(jU?.medianKerapatan)})` },
          ],
        },
        ...(d
          ? ([
              { t: 'h', teks: `Divisi ${nama} dibandingkan median ${nDiv} divisi` },
              {
                t: 'tabel',
                kolom: ['Jaringan', 'Ke luar per anggota', 'Median', 'Kerapatan interaksi dalam', 'Median', 'Kecenderungan ke dalam'],
                lebar: [0.22, 0.14, 0.1, 0.14, 0.1, 0.3],
                angka: [1, 2, 3, 4],
                baris: tm.jaringan
                  .filter((j) => j.divisi)
                  .map((j) => [j.label, satuDesimal(j.divisi!.keLuarPerAnggota), satuDesimal(j.medianKeLuar), desimal(j.divisi!.kerapatanDalam), desimal(j.medianKerapatan), kategoriTeks(j.divisi!.kategoriKecenderungan, j.divisi!.labelSilo)]),
              },
              { t: 'p', kecil: true, teks: `Angka divisi lain tidak ditampilkan; hanya median ${nDiv} divisi.` },
            ] as Blok[])
          : []),
      ],
    });
    bagian.push({
      id: 'temuan',
      judul: `Temuan untuk divisi Anda${sendiri.length ? ` (${sendiri.map((x) => x.kode).join(', ')})` : ''}`,
      blok: sendiri.length ? sendiri.flatMap((x) => blokTemuan(x, b.triangulasi[x.kode])) : [{ t: 'p', teks: 'Tidak ada temuan khusus untuk divisi Anda di versi ini.' }],
    });
    if (lintas.length) {
      bagian.push({
        id: 'lintas',
        judul: `Temuan lintas divisi (${lintas.map((x) => `${x.kode}: ${gabung(x.unit)}`).join('; ')})`,
        blok: [
          { t: 'p', kecil: true, teks: 'Nama unit pasangan dan angka hubungan kedua unit boleh tampil. Angka internal unit pasangan dan nama orang tidak ditampilkan.' },
          ...lintas.flatMap((x) => blokTemuan(x, b.triangulasi[x.kode])),
        ],
      });
    }
    bagian.push({
      id: 'peran',
      judul: 'Peran dalam jaringan',
      blok: [
        { t: 'p', kecil: true, teks: `Jumlah orang di Divisi ${nama} per peran, tanpa nama. Sedikit terhubung berarti terhubung dengan paling banyak ${b.salinan.parameter.batasPinggiran} rekan di jaringan itu; bukan berarti negatif.` },
        {
          t: 'tabel',
          kolom: ['Jaringan', 'Responden', ...URUT_PERAN.map((x) => LABEL_PERAN[x])],
          lebar: [0.24, 0.12, 0.16, 0.16, 0.16, 0.16],
          angka: [1, 2, 3, 4, 5],
          baris: tm.jaringan.filter((j) => j.divisi).map((j) => [j.label, String(j.divisi!.responden), ...URUT_PERAN.map((x) => String(j.divisi!.peran[x]))]),
        },
      ],
    });
    bagian.push({
      id: 'diskusi',
      judul: 'Bahan diskusi tim',
      blok: pd.temuan.length
        ? [
            { t: 'p', kecil: true, teks: 'Pertanyaan untuk rapat tim. Pertanyaan tidak menyebut nama siapa pun.' },
            ...pd.temuan.flatMap((x): Blok[] => [{ t: 'h', teks: `${x.kode} · ${x.judul}` }, { t: 'daftar', bernomor: true, item: x.pertanyaan }]),
          ]
        : [{ t: 'p', teks: 'Belum ada pertanyaan pendalaman untuk divisi Anda di versi ini.' }],
    });
  }
  bagian.push(lampiranMetode(b, { nama, selesai: r.selesai, diundang: r.diundang }));
  bagian.push(lampiranUji(b, 'Lampiran: ringkasan uji kualitas'));
  return { varian: 'divisi', judul: `Laporan Divisi ${nama}`, berkas: `Laporan-Divisi-${nama.replace(/[^A-Za-z0-9]+/g, '-')}-Versi-${b.versi.versi}.pdf`, bagian };
}

export function susunLaporan(b: BahanLaporan): Dokumen {
  return b.isi.jenis === 'perusahaan' ? laporanPerusahaan(b, b.isi.pembaca) : laporanDivisi(b, b.isi.pembaca);
}

/** Watermark setiap halaman PDF (G2-3), dengan peran dan waktu WIB. */
export function teksWatermark(x: { nama: string; peran: string; pada: Date; versi: string }) {
  const baris1 = `Diunduh oleh ${x.nama} · ${x.peran}`;
  const baris2 = `${tgl(x.pada)} pukul ${new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hour12: false }).format(x.pada).replace(':', '.')} WIB · Versi ${x.versi} · Rahasia perusahaan`;
  return { baris1, baris2, satuBaris: `${baris1} · ${baris2}` };
}

/** Kaki halaman: "Versi 1.0 · terbit 25 Jan 2027 · halaman x dari N". */
export const teksKaki = (versi: string, terbit: Date | null, x: number, n: number) => `Versi ${versi} · terbit ${tgl(terbit)} · halaman ${x} dari ${n}`;
