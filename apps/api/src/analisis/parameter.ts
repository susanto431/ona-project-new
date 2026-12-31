/**
 * Parameter analisis (MVP-E11) dengan nilai rekomendasi sebagai bawaan.
 * Setiap angka di sini bisa diubah tim analis; perubahan dicatat di luar modul ini.
 */

export type MetodeDataHilang =
  /** Rekomendasi: hitung dari data apa adanya, bandingkan dengan imputasi timbal balik dan responden lengkap (uji 11). */
  | 'imp'
  /** Hanya responden lengkap; uji 11 tidak dijalankan. */
  | 'lengkap'
  /** Imputasi timbal balik saja; uji 11 tidak dijalankan. */
  | 'imp1';

export interface ParameterAnalisis {
  // A. Data dan responden
  /** Ukuran kelompok minimal (orang). Unit di bawahnya digabung di tampilan agregat. */
  kelompokMinimal: number;
  /** Batas pegawai baru (bulan). Masa kerja di bawahnya tidak diberi label pinggiran dan tidak dihitung terasing. */
  batasPegawaiBaruBulan: number;
  metodeDataHilang: MetodeDataHilang;

  // C. Pola dan peran
  /** Porsi teratas per jaringan yang diberi peran (0,10 = 10%). Ditetapkan sebelum melihat data. */
  batasPeran: number;
  /** Jumlah cara uji silo yang harus terpenuhi (3 atau 2). Uji permutasi tidak pernah dipakai sendirian. */
  aturanSilo: 2 | 3;
  /** Pinggiran: paling banyak sekian rekan (masuk atau keluar). */
  batasPinggiran: number;

  // D. Gabungan dan multipleksitas
  /** Kunci jaringan yang disatukan. Kosong = semua jaringan. */
  jaringanGabungan: string[];
  /** Minimal jumlah jaringan agar satu pasangan dihitung berlapis. */
  batasBerlapis: number;

  // B. Uji kualitas (batas waspada)
  /** Uji 1: tingkat respons total minimal (%). */
  uji1TotalMinimal: number;
  /** Uji 1: tingkat respons per divisi minimal (%). */
  uji1DivisiMinimal: number;
  /** Uji 2: median sebutan orang yang belum mengisi dianggap "jauh di atas" bila ≥ rasio × median organisasi. */
  uji2RasioMedian: number;
  /** Uji 3: satu divisi dianggap punya "banyak pola ekstrem" bila porsinya ≥ batas ini dan minimal 3 orang. */
  uji3PorsiDivisi: number;
  /** Uji 5: kemiripan antarjaringan di atas batas ini = pertanyaan kemungkinan tercampur. */
  uji5KemiripanMaks: number;
  /** Uji 8: nama dianggap bertahan bila ada di daftar pada ≥ batas ini dari putaran jackknife (0,95). */
  uji8Bertahan: number;
  /** Uji 8: status Perlu perhatian bila porsi nama yang bertahan di bawah batas ini. */
  uji8PorsiNamaMinimal: number;

  // F. Tingkat keyakinan
  /** Data tipis: tingkat respons kelompok di bawah batas ini (%) atau kelompok < kelompokMinimal → Rendah. */
  batasDataTipis: number;
  /** Ketahanan untuk Rendah: daftar orang kunci bertahan di < batas ini dari putaran → Rendah. */
  batasKetahananRendah: number;
  /** Angka utama bergantung pada sekian orang atau kurang → paling tinggi Sedang. */
  batasSedikitOrang: number;

  // Statistik
  /** Jumlah permutasi (kelompok acak) per uji. */
  jumlahPermutasi: number;
  /** Tingkat temuan keliru Benjamini–Hochberg. */
  tingkatTemuanKeliru: number;
  /** Batas z uji permutasi untuk cara 3 silo (z ≤ −2). */
  batasZ: number;
  /** Seed RNG agar hasil bisa diulang persis. */
  seed: number;
  /**
   * Batas putaran jackknife per jaringan. Bila responden lebih banyak, putaran diambil sebagai sampel ber-seed.
   * 0 = semua responden.
   */
  jackknifeMaksPutaran: number;
  /**
   * Anggaran kerja jackknife per jaringan, dalam satuan titik × hubungan × putaran (biaya Brandes).
   * Membatasi putaran untuk organisasi besar secara deterministik (tidak bergantung jam). Minimal 30 putaran.
   */
  jackknifeAnggaranKerja: number;

  // Aturan pola (hipotesis awal)
  /** Aturan "bertumpu pada sedikit orang": porsi hubungan antardua unit minimal (0,5 = 50%). */
  sedikitOrangPorsiMinimal: number;
  /** Minimal hubungan antardua unit agar aturan sedikit orang diperiksa. */
  sedikitOrangHubunganMinimal: number;
  /** Aturan pusat informasi: porsi sebutan lintas divisi ≥ kelipatan × porsi pegawai. */
  pusatInformasiKelipatan: number;
  /** Aturan keterhubungan cabang: kurang dari rasio × rata-rata cabang lain = kurang terhubung. */
  keterhubunganRasioRendah: number;
  /** Keterasingan baru dihitung pola bila minimal sekian anggota tanpa sebutan (menghindari temuan tentang satu orang). */
  keterasinganMinimalOrang: number;
}

export const PARAMETER_BAWAAN: Readonly<ParameterAnalisis> = Object.freeze({
  kelompokMinimal: 5,
  batasPegawaiBaruBulan: 3,
  metodeDataHilang: 'imp',
  batasPeran: 0.1,
  aturanSilo: 3,
  batasPinggiran: 2,
  jaringanGabungan: [],
  batasBerlapis: 2,
  uji1TotalMinimal: 80,
  uji1DivisiMinimal: 70,
  uji2RasioMedian: 1.5,
  uji3PorsiDivisi: 0.25,
  uji5KemiripanMaks: 0.9,
  uji8Bertahan: 0.95,
  uji8PorsiNamaMinimal: 0.5,
  batasDataTipis: 70,
  batasKetahananRendah: 0.8,
  batasSedikitOrang: 3,
  jumlahPermutasi: 2000,
  tingkatTemuanKeliru: 0.05,
  batasZ: -2,
  seed: 20270119,
  jackknifeMaksPutaran: 150,
  jackknifeAnggaranKerja: 2.4e8,
  sedikitOrangPorsiMinimal: 0.5,
  sedikitOrangHubunganMinimal: 5,
  pusatInformasiKelipatan: 2,
  keterhubunganRasioRendah: 0.5,
  keterasinganMinimalOrang: 2,
} satisfies ParameterAnalisis);

/** Gabungkan parameter bawaan dengan nilai yang diubah tim analis, lalu periksa rentangnya. */
export function siapkanParameter(ubah: Partial<ParameterAnalisis> = {}): ParameterAnalisis {
  const p: ParameterAnalisis = { ...PARAMETER_BAWAAN, jaringanGabungan: [...PARAMETER_BAWAAN.jaringanGabungan], ...ubah };
  const salah: string[] = [];
  if (!(p.kelompokMinimal >= 1)) salah.push('kelompokMinimal minimal 1');
  if (!(p.batasPeran > 0 && p.batasPeran < 1)) salah.push('batasPeran harus di antara 0 dan 1');
  if (p.aturanSilo !== 2 && p.aturanSilo !== 3) salah.push('aturanSilo hanya 2 atau 3');
  if (!(p.batasBerlapis >= 2)) salah.push('batasBerlapis minimal 2');
  if (!(Number.isInteger(p.jumlahPermutasi) && p.jumlahPermutasi >= 1)) salah.push('jumlahPermutasi harus bilangan bulat ≥ 1');
  if (!(p.tingkatTemuanKeliru > 0 && p.tingkatTemuanKeliru < 1)) salah.push('tingkatTemuanKeliru harus di antara 0 dan 1');
  if (!(p.uji8Bertahan > 0 && p.uji8Bertahan <= 1)) salah.push('uji8Bertahan harus di antara 0 dan 1');
  if (!(p.batasKetahananRendah > 0 && p.batasKetahananRendah <= p.uji8Bertahan)) salah.push('batasKetahananRendah harus ≤ uji8Bertahan');
  if (!(Number.isInteger(p.jackknifeMaksPutaran) && p.jackknifeMaksPutaran >= 0)) salah.push('jackknifeMaksPutaran harus bilangan bulat ≥ 0');
  if (!(p.jackknifeAnggaranKerja >= 0)) salah.push('jackknifeAnggaranKerja harus ≥ 0');
  if (salah.length) throw new Error(`Parameter analisis tidak sah: ${salah.join('; ')}.`);
  return p;
}
