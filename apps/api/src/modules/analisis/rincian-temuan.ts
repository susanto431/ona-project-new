/**
 * Rincian temuan untuk E5 (tim analis) dan teks terbit E6–E9: batang nilai vs pembanding, kategori warna + dasarnya,
 * status bukti dan uji terkait, "Tampil untuk", asal angka, dan bank saran. Semua dari angka agregat di findings.evidence,
 * tanpa nama orang. Pola kalimat mengikuti papan MVP-E5 dan MVP-E14 (bank saran).
 */
import type { IsiTemuan, Keyakinan } from '../../db/schema';
import type { JenisHipotesis, KategoriWarna } from '../../analisis';
import type { UjiTersimpan } from './analisis.service';
import type { InfoUnit } from './teks-temuan';

/** Isi findings.evidence (lihat buktiTemuan di analisis.service.ts). */
export type Bukti = {
  kunciHipotesis: string;
  jenis: JenisHipotesis;
  area: string;
  jaringan: string;
  labelJaringan: string;
  kelompok: string[];
  angka: Record<string, number | null>;
  caraTerpenuhi: number;
  caraBerlaku: number;
  lolosPermutasi: boolean | null;
  p: number | null;
  q: number | null;
  ketahanan: number | null;
  orangPenentu: number | null;
  jumlahOrangKunci: number;
  ujiPerluPerhatian: number[];
  ujiGagal: number[];
  alasanKeyakinan: string[];
  perluCatatanAnalis: boolean;
  sifatKerjaDiisiAnalis: boolean;
  versiAturan: string;
  versiMesin: string;
  masihMuncul: boolean;
};

type BarisTemuan = {
  code: string;
  kind: string;
  network: string | null;
  confidence: Keyakinan | null;
  isTentative: boolean;
  colorCategory: string | null;
  draft: IsiTemuan;
  content: IsiTemuan;
  evidence: unknown;
  audience: string[] | null;
};

const desimal = (x: number | null | undefined, d = 1) =>
  x === null || x === undefined || !Number.isFinite(x) ? '–' : x.toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d });
const persen = (x: number | null | undefined) => (x === null || x === undefined || !Number.isFinite(x) ? '–' : `${Math.round(x * 100)}%`);
const gabung = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} dan ${xs[xs.length - 1]}`);

export const bukti = (f: { evidence: unknown }): Bukti => (f.evidence ?? {}) as Bukti;

/** findings.color_category ('perhatian') → kategori mesin ('perlu_perhatian'). */
export const kategoriTemuan = (c: string | null): KategoriWarna | null => (c === 'perhatian' ? 'perlu_perhatian' : (c as KategoriWarna | null) ?? null);

export const LABEL_KEYAKINAN: Record<string, string> = { tinggi: 'Tinggi', sedang: 'Sedang', rendah: 'Rendah', bukan_temuan: '—' };
export const URUT_KEYAKINAN: Keyakinan[] = ['bukan_temuan', 'rendah', 'sedang', 'tinggi'];

export function namaUnit(unit: Map<string, InfoUnit>, id: string): string {
  if (id.startsWith('cabang:')) return id.slice(7);
  return unit.get(id)?.nama ?? id;
}

/** Divisi (bukan departemen) yang disebut temuan. */
export function divisiTemuan(b: Bukti, unit: Map<string, InfoUnit>): string[] {
  const out = new Set<string>();
  for (const k of b.kelompok ?? []) {
    const u = unit.get(k);
    if (!u) continue;
    out.add(u.jenis === 'department' && u.indukId ? u.indukId : u.id);
  }
  return [...out];
}

// ---------------------------------------------------------------- kategori warna

const LABEL_POLA: Partial<Record<JenisHipotesis, Record<string, string>>> = {
  silo: { alert: 'cenderung tertutup ke luar kelompoknya', perlu_perhatian: 'lebih ke dalam', baik: 'tidak lebih ke dalam' },
  penyaring_ke_luar: { alert: 'cenderung tertutup ke luar kelompoknya', perlu_perhatian: 'lebih ke dalam', baik: 'tidak lebih ke dalam' },
  sedikit_orang: { alert: 'bertumpu pada sedikit orang', perlu_perhatian: 'bertumpu pada sedikit orang', baik: 'tidak lebih terpusat' },
  kurang_terhubung: { alert: 'kurang terhubung', perlu_perhatian: 'kurang terhubung', baik: 'terhubung setara' },
  keterasingan: { alert: 'jarang disebut rekan', perlu_perhatian: 'jarang disebut rekan', baik: 'tidak lebih terasing' },
};
/** Skala warna: Baik / Perlu perhatian / Perlu perhatian utama (keputusan PO 1 Jan 2027). Kunci 'alert' tidak berubah. */
const LABEL_WARNA: Record<string, string> = { alert: 'Perlu perhatian utama', perlu_perhatian: 'Perlu perhatian', baik: 'Baik' };

/** Label pill kategori temuan: "<warna> · <pola>", mis. "Perlu perhatian utama · cenderung tertutup ke luar kelompoknya". */
export function labelWarnaTemuan(jenis: string, k: KategoriWarna | null): string | null {
  return k ? `${LABEL_WARNA[k]} · ${LABEL_POLA[jenis as JenisHipotesis]?.[k] ?? ''}`.replace(/ · $/, '') : null;
}

/**
 * Dasar kode warna untuk pembaca (manajemen, HR manager, kepala divisi): tanpa angka indeks E-I dan tanpa istilah teknis
 * (istilah awam dokumen SPO, keputusan PO 1 Jan 2027). Tim analis tetap melihat `dasar` dengan indeks E-I di E5.
 * `dasarAnalis` dipakai untuk jenis lain; hanya label warnanya yang disesuaikan.
 */
export function dasarWarnaPembaca(jenis: string, k: KategoriWarna | null, unit: string | null, jumlahDivisi: number, dasarAnalis: string): string {
  const U = unit || 'Divisi ini';
  if ((jenis === 'silo' || jenis === 'penyaring_ke_luar') && k) {
    const acak = 'porsi yang akan terjadi bila pegawai memilih rekan secara asal';
    if (k === 'alert')
      return `Kode warna Perlu perhatian utama (cenderung tertutup ke luar kelompoknya): ${U} terbatas ke luar. Porsi hubungannya ke divisi lain jauh lebih kecil daripada ${acak}, juga setelah dikoreksi karena ${jumlahDivisi} divisi diuji sekaligus. Kerapatan interaksi di dalam divisi jauh di atas median, hubungan ke luar jauh di bawah median, dan sifat kerjanya menuntut kerja lintas divisi.`;
    if (k === 'perlu_perhatian')
      return `Kode warna Perlu perhatian: ${U} lebih terbatas ke luar daripada ${acak}, tetapi sifat kerjanya tidak menuntut kerja lintas divisi, selisihnya dengan median belum cukup besar, atau polanya belum lolos uji.`;
    return `Kode warna Baik: ${U} terbuka ke luar. Porsi hubungannya ke divisi lain tidak lebih kecil daripada ${acak}, setelah dikoreksi karena ${jumlahDivisi} divisi diuji sekaligus.`;
  }
  return dasarAnalis.replace(/\bAlert\b/g, 'Perlu perhatian utama');
}

/** Pill kategori (selalu dengan label teks) dan dasarnya dalam satu kalimat (bagian 4 E5). */
export function warnaTemuan(f: BarisTemuan, unit: Map<string, InfoUnit>, jumlahDivisi: number) {
  const b = bukti(f);
  const k = kategoriTemuan(f.colorCategory);
  const U = namaUnit(unit, b.kelompok?.[0] ?? '');
  const a = b.angka ?? {};
  const label = labelWarnaTemuan(b.jenis, k);
  let dasar = '';
  switch (b.jenis) {
    case 'silo':
    case 'penyaring_ke_luar':
      if (k === 'alert')
        dasar = `Kode warna Perlu perhatian utama (kecenderungan ke dalam): indeks E-I ${U} ${tanda(a.indeksEI)}, lebih ke dalam daripada pola acak setelah koreksi untuk ${jumlahDivisi} divisi, aturan median terpenuhi, dan sifat kerja menuntut kerja lintas divisi.`;
      else if (k === 'perlu_perhatian')
        dasar = `Kode warna Perlu perhatian (kecenderungan ke dalam): indeks E-I ${U} ${tanda(a.indeksEI)} lebih ke dalam daripada pola acak, tetapi sifat kerja tidak menuntut kerja lintas divisi, aturan median belum terpenuhi, atau pola belum lolos uji.`;
      else if (k === 'baik')
        dasar = `Kode warna Baik: indeks E-I ${U} ${tanda(a.indeksEI)}, tidak lebih ke dalam daripada pola acak setelah koreksi untuk ${jumlahDivisi} divisi.`;
      break;
    case 'sedikit_orang':
      dasar =
        k === 'alert'
          ? `Kode warna Perlu perhatian utama (ketergantungan pada sedikit orang): hubungan lintas unit lebih terpusat pada sedikit orang daripada pola acak, di 2 jaringan atau lebih.`
          : `Kode warna Perlu perhatian (ketergantungan pada sedikit orang): hubungan lintas unit lebih terpusat pada sedikit orang daripada pola acak, di 1 jaringan (${b.labelJaringan}). Menjadi Perlu perhatian utama bila terjadi di 2 jaringan atau lebih.`;
      break;
    case 'kurang_terhubung':
      dasar = f.isTentative
        ? `Kode warna ${LABEL_WARNA[k ?? 'perlu_perhatian']}: pola mengarah ke kurang terhubung dengan cabang lain, tetapi terkena catatan uji kualitas, jadi ditulis sebagai dugaan.`
        : `Kode warna ${LABEL_WARNA[k ?? 'perlu_perhatian']}: sebutan dari luar cabang kurang dari setengah rata-rata cabang lain dan berbeda dari pola acak.`;
      break;
    case 'pusat_informasi':
      dasar = 'Tanpa warna: tidak ada batas baku untuk porsi sebutan ke satu divisi, jadi angka ini dibandingkan dengan porsi pegawainya.';
      break;
    case 'keterasingan':
      dasar = `Kode warna ${LABEL_WARNA[k ?? 'perlu_perhatian']} (keterasingan): porsi anggota tanpa sebutan lebih banyak daripada harapan pola acak setelah koreksi. Pegawai baru tidak dihitung.`;
      break;
  }
  return { kategori: k, label, dasar };
}

const tanda = (x: number | null | undefined) => (x === null || x === undefined ? '–' : `${x > 0 ? '+' : x < 0 ? '−' : ''}${desimal(Math.abs(x), 2)}`);

// ---------------------------------------------------------------- batang nilai vs pembanding

export type Batang = { label: string; nilai: string; pembanding: string; pembandingPendek: string; lebarNilai: number; lebarPembanding: number };

/** Bagian 1 "Apa yang terlihat": batang nilai vs pembanding (juga dibaca sebagai tabel). Lebar dalam persen 0–100. */
export function batangTemuan(f: BarisTemuan, unit: Map<string, InfoUnit>, jumlahDivisi: number): { batang: Batang[]; legenda: string; aria: string; adaMedian: boolean } {
  const b = bukti(f);
  const a = b.angka ?? {};
  const U = namaUnit(unit, b.kelompok?.[0] ?? '');
  const J = b.labelJaringan;
  const med = `median ${jumlahDivisi} divisi`;
  const skala = (v: number | null | undefined, maks: number) => (v === null || v === undefined || !maks ? 0 : Math.max(2, Math.min(100, Math.round((100 * v) / maks))));
  const dua = (x: number | null | undefined, y: number | null | undefined) => Math.max(x ?? 0, y ?? 0) * 1.25 || 1;
  switch (b.jenis) {
    case 'silo':
    case 'penyaring_ke_luar': {
      const kr = { label: 'Kerapatan interaksi dalam divisi', v: a.kerapatanDalam, c: a.medianKerapatan, d: 2 };
      const kl = { label: 'Hubungan ke luar per anggota', v: a.keLuarPerAnggota, c: a.medianKeLuar, d: 1 };
      const urut = b.jenis === 'silo' ? [kr, kl] : [kl, kr];
      return {
        batang: urut.map((x) => {
          const m = dua(x.v, x.c);
          return { label: x.label, nilai: desimal(x.v, x.d), pembanding: `${med} ${desimal(x.c, x.d)}`, pembandingPendek: desimal(x.c, x.d), lebarNilai: skala(x.v, m), lebarPembanding: skala(x.c, m) };
        }),
        legenda: `Median ${jumlahDivisi} divisi`,
        aria: `${U}, jaringan ${J}: kerapatan interaksi dalam divisi ${desimal(a.kerapatanDalam, 2)} dibanding ${med} ${desimal(a.medianKerapatan, 2)}; hubungan ke luar ${desimal(a.keLuarPerAnggota)} per anggota dibanding median ${desimal(a.medianKeLuar)}.`,
        adaMedian: true,
      };
    }
    case 'sedikit_orang': {
      const [ua, ub] = b.kelompok ?? [];
      const p = a.porsi ?? null;
      const sisa = p === null ? null : 1 - p;
      const n = a.jumlahOrang ?? b.jumlahOrangKunci;
      return {
        batang: [
          {
            label: `Hubungan ${namaUnit(unit, ua)}–${namaUnit(unit, ub)} lewat ${n} orang`,
            nilai: persen(p),
            pembanding: `Sisanya lewat orang lain: ${persen(sisa)}`,
            pembandingPendek: persen(sisa),
            lebarNilai: skala(p, 1),
            lebarPembanding: skala(sisa, 1),
          },
        ],
        legenda: 'Lewat orang lain',
        aria: `Hubungan ${J} ${namaUnit(unit, ua)} dengan ${namaUnit(unit, ub)}: ${persen(p)} lewat ${n} orang, ${persen(sisa)} lewat orang lain.`,
        adaMedian: false,
      };
    }
    case 'pusat_informasi': {
      const n = a.jumlahTeratas ?? b.jumlahOrangKunci;
      return {
        batang: [
          { label: `Porsi sebutan lintas divisi ke ${U}`, nilai: persen(a.porsiSebutan), pembanding: `porsi pegawai ${U} ${persen(a.porsiPegawai)}`, pembandingPendek: persen(a.porsiPegawai), lebarNilai: skala(a.porsiSebutan, 1), lebarPembanding: skala(a.porsiPegawai, 1) },
          { label: `Porsi yang diterima ${n} orang di ${U}`, nilai: persen(a.konsentrasiTeratas), pembanding: 'Tidak ada pembanding', pembandingPendek: '—', lebarNilai: skala(a.konsentrasiTeratas, 1), lebarPembanding: 0 },
        ],
        legenda: 'Pembanding',
        aria: `${J}: ${persen(a.porsiSebutan)} sebutan lintas divisi mengarah ke ${U}, dibanding porsi pegawai ${U} ${persen(a.porsiPegawai)}. ${n} orang di ${U} menerima ${persen(a.konsentrasiTeratas)} dari sebutan itu.`,
        adaMedian: false,
      };
    }
    case 'kurang_terhubung': {
      const m = dua(a.rataDariLuar, a.rataCabangLain);
      return {
        batang: [
          { label: `Sebutan ${J} dari luar cabang, per pegawai`, nilai: desimal(a.rataDariLuar), pembanding: `cabang lain ${desimal(a.rataCabangLain)}`, pembandingPendek: desimal(a.rataCabangLain), lebarNilai: skala(a.rataDariLuar, m), lebarPembanding: skala(a.rataCabangLain, m) },
        ],
        legenda: 'Cabang lain',
        aria: `Jaringan ${J}: pegawai Cabang ${U} menerima ${desimal(a.rataDariLuar)} sebutan dari luar cabang, cabang lain ${desimal(a.rataCabangLain)}.`,
        adaMedian: false,
      };
    }
    case 'keterasingan':
      return {
        batang: [
          { label: 'Anggota yang tidak disebut rekan', nilai: persen(a.porsiTanpaSebutan), pembanding: `pola acak ${persen(a.peluangAcak)}`, pembandingPendek: persen(a.peluangAcak), lebarNilai: skala(a.porsiTanpaSebutan, 1), lebarPembanding: skala(a.peluangAcak, 1) },
        ],
        legenda: 'Pola acak',
        aria: `${U}, jaringan ${J}: ${persen(a.porsiTanpaSebutan)} anggota tidak disebut rekan, pola acak ${persen(a.peluangAcak)}.`,
        adaMedian: false,
      };
  }
  return { batang: [], legenda: '', aria: '', adaMedian: false };
}

// ---------------------------------------------------------------- status bukti

/** Uji kualitas yang biasanya menyentuh tiap jenis pola (papan MVP-E5). Uji berstatus Perlu perhatian/Gagal selalu ikut. */
const UJI_TERKAIT: Record<JenisHipotesis, number[]> = {
  silo: [9, 7, 10],
  penyaring_ke_luar: [9],
  sedikit_orang: [8, 4],
  pusat_informasi: [9, 8, 10],
  kurang_terhubung: [11, 1],
  keterasingan: [9, 1],
};
const STATUS_UJI_LABEL: Record<string, string> = { lolos: 'Lolos', warn: 'Perlu perhatian', info: 'Informasi', gagal: 'Gagal', belum: 'Belum dicatat' };

export function ujiTerkait(f: BarisTemuan, uji: UjiTersimpan[]) {
  const b = bukti(f);
  const no = [...new Set([...(b.ujiPerluPerhatian ?? []), ...(b.ujiGagal ?? []), ...(UJI_TERKAIT[b.jenis] ?? [])])];
  return no
    .map((n) => uji.find((u) => u.no === n))
    .filter((u): u is UjiTersimpan => !!u)
    .map((u) => ({ no: u.no, nama: u.nama, status: u.status, statusLabel: STATUS_UJI_LABEL[u.status] ?? u.status, hasil: u.hasil }));
}

/** Kalimat status bukti (bagian 4). Dari alasan keyakinan mesin; untuk "bukan temuan" ditulis sebagai tidak dinilai. */
export function teksBukti(f: BarisTemuan): string {
  const b = bukti(f);
  if (b.jenis === 'penyaring_ke_luar' && (f.confidence === 'bukan_temuan' || !f.confidence))
    return `Tidak dinilai: ${b.caraTerpenuhi ?? 0} dari ${b.caraBerlaku ?? 3} cara uji silo. Hipotesis awal muncul dari aturan penyaring awal (ke luar di bawah median).`;
  const alasan = (b.alasanKeyakinan ?? []).join(' ');
  const tambahan: string[] = [];
  if (b.jenis === 'silo' && b.caraTerpenuhi) tambahan.push(`Muncul di ${b.caraTerpenuhi} dari ${b.caraBerlaku} cara uji silo.`);
  if (b.sifatKerjaDiisiAnalis) tambahan.push('Sifat kerja divisi ini diisi tim analis.');
  return [alasan, ...tambahan].filter(Boolean).join(' ');
}

// ---------------------------------------------------------------- tampil untuk

export function tampilUntuk(f: BarisTemuan, unit: Map<string, InfoUnit>): { peran: string[]; catatan: string } {
  const b = bukti(f);
  const aud = f.audience ?? [];
  const peran: string[] = [];
  if (aud.includes('management')) peran.push('Manajemen');
  for (const a of aud) if (a.startsWith('unit_head:')) peran.push(`Kepala divisi ${namaUnit(unit, a.slice(10))}`);
  if (aud.includes('hr_manager')) peran.push('HR manager');
  const catatan: Record<JenisHipotesis, string> = {
    silo: 'Tampil sebagai profil divisi, tanpa nama. Kepala divisi melihatnya dengan pembanding median, tanpa angka internal divisi lain.',
    penyaring_ke_luar: 'Tampil sebagai profil divisi, tanpa nama.',
    sedikit_orang: 'Tanpa nama di semua tampilan peran. Gunakan "sedikit orang", bukan jumlah orang, agar tidak mudah ditebak siapa yang dimaksud.',
    pusat_informasi: 'Tanpa nama. Ditulis sebagai risiko beban, bukan penilaian kinerja.',
    kurang_terhubung: `Kepala divisi tidak melihat temuan ini karena berlaku per cabang, lintas divisi.${f.isTentative ? ' Tampil dengan label "dugaan" dan tanpa nama.' : ' Tampil tanpa nama.'}`,
    keterasingan: 'Tampil sebagai profil divisi, tanpa nama dan tanpa daftar orang.',
  };
  return { peran, catatan: catatan[b.jenis] ?? 'Tanpa nama.' };
}

// ---------------------------------------------------------------- asal angka

export function asalAngka(
  f: BarisTemuan,
  unit: Map<string, InfoUnit>,
  ctx: { pertanyaan: { code: string; text: string }[]; responden: number; diundang: number; persen: number | null; sebagian: number; dihitung: Date | null; otomatis: boolean },
): { k: string; v: string }[] {
  const b = bukti(f);
  const a = b.angka ?? {};
  const U = namaUnit(unit, b.kelompok?.[0] ?? '');
  const tanya = ctx.pertanyaan.map((q) => `${q.code} "${q.text}"`).join('\n');
  const out: { k: string; v: string }[] = [{ k: 'Jaringan dan pertanyaan sumber', v: `${b.labelJaringan}${tanya ? `\n${tanya}` : ''}` }];
  switch (b.jenis) {
    case 'silo':
      out.push(
        { k: 'Rumus', v: `Kerapatan dalam = hubungan antaranggota ${U} ÷ pasangan yang mungkin, n × (n − 1).\nKe luar per anggota = hubungan dari anggota ${U} ke divisi lain ÷ responden ${U}.` },
        { k: 'Ambang aturan', v: 'Silo 3 cara: (1) kerapatan ≥ 1,5 × median dan ke luar ≤ ⅔ × median; (2) aturan sepertiga (tertil); (3) uji permutasi 2.000 kelompok, z ≤ −2 (tidak pernah dipakai sendiri). Label hanya bila semua cara yang dipersyaratkan terpenuhi dan sifat kerja "saling bergantung dengan divisi lain" dikonfirmasi.' },
        { k: 'Hasil', v: `${b.caraTerpenuhi} dari ${b.caraBerlaku} cara uji · kerapatan ${desimal(a.kerapatanDalam, 2)} (median ${desimal(a.medianKerapatan, 2)}) · ke luar ${desimal(a.keLuarPerAnggota)} (median ${desimal(a.medianKeLuar)})` },
      );
      break;
    case 'penyaring_ke_luar':
      out.push(
        { k: 'Rumus', v: `Ke luar per anggota = hubungan dari anggota ${U} ke divisi lain ÷ responden ${U}.` },
        { k: 'Ambang aturan', v: 'Penyaring awal: ke luar di bawah median → hipotesis awal. Label silo butuh semua cara uji yang dipersyaratkan.' },
        { k: 'Hasil', v: `${desimal(a.keLuarPerAnggota)} (median ${desimal(a.medianKeLuar)}) · ${b.caraTerpenuhi} dari ${b.caraBerlaku} cara uji${b.lolosPermutasi === false ? ' · tidak berbeda dari acak' : ''}` },
      );
      break;
    case 'sedikit_orang':
      out.push(
        { k: 'Rumus', v: 'Porsi = hubungan antara kedua unit (kedua arah) yang melibatkan salah satu penjembatan batas ÷ semua hubungan antara kedua unit.' },
        { k: 'Ambang aturan', v: 'Aturan "bertumpu pada sedikit orang": ≥ 50% hubungan antara dua kelompok lewat ≤ 3 orang. Penjembatan batas = 10% teratas per jaringan, ditetapkan sebelum melihat data, diuji jackknife.' },
        { k: 'Hasil', v: `${persen(a.porsi)} lewat ${a.jumlahOrang ?? b.jumlahOrangKunci} orang (ambang ≥ 50% lewat ≤ 3 orang) · ${a.hubungan ?? '–'} hubungan` },
      );
      break;
    case 'pusat_informasi':
      out.push(
        { k: 'Rumus', v: `Porsi = sebutan ${b.labelJaringan} lintas divisi yang mengarah ke ${U} ÷ semua sebutan lintas divisi.\nKonsentrasi = sebutan yang diterima orang teratas di ${U} ÷ sebutan lintas divisi ke ${U}.` },
        { k: 'Ambang aturan', v: 'Aturan pusat informasi: satu divisi menerima ≥ 2 × porsi jumlah pegawainya.' },
        { k: 'Hasil', v: `${persen(a.porsiSebutan)} (porsi pegawai ${persen(a.porsiPegawai)}) · ${a.jumlahTeratas ?? b.jumlahOrangKunci} orang menerima ${persen(a.konsentrasiTeratas)}` },
      );
      break;
    case 'kurang_terhubung':
      out.push(
        { k: 'Rumus', v: `Rata-rata sebutan ${b.labelJaringan} yang diterima pegawai ${U} dari pegawai di luar Cabang ${U}, dibanding rata-rata yang sama untuk cabang lain.` },
        { k: 'Ambang aturan', v: 'Aturan keterhubungan cabang: kurang dari setengah rata-rata cabang lain → hipotesis awal "kurang terhubung". Terkena "Perlu perhatian" di uji kualitas → otomatis "dugaan".' },
        { k: 'Hasil', v: `${desimal(a.rataDariLuar)} dibanding ${desimal(a.rataCabangLain)}${(b.ujiPerluPerhatian ?? []).length ? ` · terkena uji ${b.ujiPerluPerhatian.join(', ')}` : ''}` },
      );
      break;
    case 'keterasingan':
      out.push(
        { k: 'Rumus', v: `Porsi anggota ${U} yang tidak disebut rekan mana pun di ${b.labelJaringan}, dibanding peluang pada jaringan acak berkerapatan sama. Pegawai baru tidak dihitung.` },
        { k: 'Ambang aturan', v: 'Uji binomial terhadap jaringan acak berkerapatan sama, p < 0,05 setelah koreksi Benjamini–Hochberg.' },
        { k: 'Hasil', v: `${a.tanpaSebutan ?? '–'} dari ${a.anggotaDihitung ?? '–'} anggota (${persen(a.porsiTanpaSebutan)}), pola acak ${persen(a.peluangAcak)}` },
      );
      break;
  }
  const pct = ctx.persen === null ? '–' : ctx.persen.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  out.push(
    { k: 'Jumlah responden', v: `${ctx.responden} responden lengkap dari ${ctx.diundang} diundang (${pct}%). ${ctx.sebagian} jawaban sebagian dihitung sebagai tidak menjawab.` },
    { k: 'Versi aturan', v: `Aturan pola v${b.versiAturan ?? '1.0'} · mesin hitung v${b.versiMesin ?? '1.0'}` },
  );
  if (ctx.dihitung) out.push({ k: 'Dihitung', v: `${waktuWib(ctx.dihitung)}${ctx.otomatis ? ', otomatis setelah pengumpulan ditutup' : ''}` });
  return out;
}

export function waktuWib(d: Date): string {
  const tgl = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' }).format(d);
  const jam = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hour12: false }).format(d).replace(':', '.');
  return `${tgl} pukul ${jam} WIB`;
}

// ---------------------------------------------------------------- bank saran (E14)

export type Saran = NonNullable<IsiTemuan['saran']>[number];

/**
 * Bank saran per temuan untuk program tindak lanjut (E14). Kunci = kode temuan + huruf (T1a, T1b, …).
 * Bila tim analis sudah menyimpan saran di content.saran, itu yang dipakai. `divisi` = nama divisi yang bawaannya ikut.
 */
export function bankSaran(f: BarisTemuan, unit: Map<string, InfoUnit>, semuaDivisi: string[]): Saran[] {
  if (f.content.saran?.length) return f.content.saran;
  const b = bukti(f);
  const U = namaUnit(unit, b.kelompok?.[0] ?? '');
  const J = b.labelJaringan;
  const semua = semuaDivisi;
  const pasangan = divisiTemuan(b, unit).map((d) => namaUnit(unit, d));
  const daftar: Omit<Saran, 'kunci'>[] = (() => {
    switch (b.jenis) {
      case 'silo':
        return [
          { nama: `Forum berbagi informasi bulanan ${U} dengan divisi lain`, uraian: `Satu jam setiap bulan. ${U} dan divisi lain saling menyampaikan jadwal, kendala, dan kebutuhan informasi.`, target: `Hubungan ke luar ${U} di ${J} naik ke median divisi pada ukur ulang.`, divisi: semua },
          { nama: `Penghubung informasi di setiap tim ${U}`, uraian: 'Satu orang per tim menjadi tempat bertanya divisi lain, bergantian setiap 3 bulan.', target: `Setiap tim punya penghubung aktif. Hubungan ke luar ${U} naik ke median divisi pada ukur ulang.`, divisi: semua },
          { nama: `Ringkasan informasi ${U} mingguan`, uraian: 'Satu halaman setiap Jumat: jadwal, perubahan, dan kebutuhan dari divisi lain.', target: `Ringkasan terbit setiap minggu. Hubungan ke luar ${U} naik pada ukur ulang.`, divisi: semua },
        ];
      case 'sedikit_orang': {
        const [ua, ub] = b.kelompok ?? [];
        const A = namaUnit(unit, ua);
        const B = namaUnit(unit, ub);
        return [
          { nama: `Penanggung jawab cadangan untuk koordinasi ${A}–${B}`, uraian: `Setiap shift punya orang cadangan yang paham alur koordinasi ${A}–${B}.`, target: `Porsi hubungan ${A}–${B} yang melewati sedikit orang turun ke di bawah 50% pada ukur ulang.`, divisi: pasangan },
          { nama: 'Prosedur tertulis serah terima koordinasi', uraian: 'Langkah koordinasi ditulis agar siapa pun di shift bisa menjalankannya.', target: 'Prosedur dipakai di semua shift. Porsi hubungan yang melewati sedikit orang turun pada ukur ulang.', divisi: pasangan },
        ];
      }
      case 'kurang_terhubung':
        return [
          { nama: 'Sesi berbagi saran antarcabang setiap bulan', uraian: `Pegawai ${U} dan cabang lain membahas satu masalah kerja bersama lewat panggilan video.`, target: `Sebutan ${J} dari luar cabang untuk pegawai ${U} naik mendekati cabang lain pada ukur ulang.`, divisi: semua },
          { nama: 'Pasangan rekan lintas cabang', uraian: `Setiap pegawai ${U} punya satu rekan di cabang lain untuk bertanya.`, target: `Sebutan ${J} dari luar cabang untuk pegawai ${U} naik pada ukur ulang.`, divisi: semua },
        ];
      case 'pusat_informasi':
        return [
          { nama: `Dokumentasi tanya jawab ${U} yang bisa dicari divisi lain`, uraian: `Pertanyaan yang sering masuk ke ${U} ditulis sebagai tanya jawab di satu tempat.`, target: `Minimal 30 tanya jawab tersedia. Pada ukur ulang, sebutan ke ${U} lebih merata di dalam ${U}.`, divisi: semua },
          { nama: `Giliran layanan informasi di ${U}`, uraian: 'Permintaan informasi dari divisi lain dijawab bergiliran, tidak selalu ke orang yang sama.', target: `Pada ukur ulang, sebutan ke ${U} lebih merata di dalam ${U}.`, divisi: semua },
        ];
      case 'keterasingan':
        return [
          { nama: `Pendamping rekan untuk anggota ${U}`, uraian: 'Setiap anggota yang jarang bersinggungan dengan rekan punya satu pendamping untuk bertanya.', target: `Porsi anggota ${U} yang tidak disebut rekan turun pada ukur ulang.`, divisi: pasangan },
        ];
      default:
        return [];
    }
  })();
  return daftar.map((s, i) => ({ kunci: `${f.code}${String.fromCharCode(97 + i)}`, ...s }));
}

export { gabung as gabungNama };
