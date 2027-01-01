/**
 * Kategori warna per angka (MVP-E0 "Dasar kode warna per angka", keputusan PO 29 Des 2026).
 * Warna hanya dipakai bila batasnya punya dasar. Angka tanpa batas baku mengembalikan `null` (netral).
 * Unit kurang dari ukuran kelompok minimal tidak diberi warna sendiri.
 */
import type { KategoriWarna, StatusUji } from './tipe';

export const BATAS_RESPONS_BAWAAN = { baik: 80, alert: 60 } as const;

/**
 * Tingkat respons (%): Baik ≥ 80, Perlu perhatian 60–79, Alert < 60. Sama untuk perusahaan dan divisi.
 * Dasar: ukuran posisi mulai tidak andal bila data hilang melewati 20–30% (Costenbader & Valente 2003; Borgatti, Carley & Krackhardt 2006).
 * Dibandingkan dengan nilai persen apa adanya (79,9 → Perlu perhatian; 80 → Baik).
 */
export function kategoriTingkatRespons(persen: number | null, batas: { baik: number; alert: number } = BATAS_RESPONS_BAWAAN): KategoriWarna | null {
  if (persen === null || !Number.isFinite(persen)) return null;
  if (persen >= batas.baik) return 'baik';
  if (persen >= batas.alert) return 'perlu_perhatian';
  return 'alert';
}

/**
 * Kecenderungan ke dalam unit (berpotensi silo):
 * - Alert: lebih ke dalam daripada acak (uji permutasi + BH), aturan median terpenuhi, dan sifat kerja menuntut kerja lintas unit.
 * - Perlu perhatian: lebih ke dalam tetapi sifat kerja tidak menuntut kerja lintas unit (atau aturan median belum terpenuhi),
 *   atau pola mengarah ke sana tetapi belum lolos uji (ditulis "dugaan").
 * - Baik: tidak lebih ke dalam daripada acak.
 */
export function kategoriKecenderunganKeDalam(x: {
  ukuranKelompok: number;
  kelompokMinimal: number;
  lebihKeDalam: boolean;
  aturanMedian: boolean;
  sifatMenuntutLintas: boolean;
  mengarah: boolean;
}): KategoriWarna | null {
  if (x.ukuranKelompok < x.kelompokMinimal) return null;
  if (x.lebihKeDalam && x.aturanMedian && x.sifatMenuntutLintas) return 'alert';
  if (x.lebihKeDalam || x.mengarah) return 'perlu_perhatian';
  return 'baik';
}

/**
 * Kategori yang dihitung dari banyaknya jaringan tempat pola muncul:
 * ketergantungan pada sedikit orang dan keterasingan. 0 → Baik, 1 → Perlu perhatian, ≥ 2 → Alert.
 */
export function kategoriMenurutJumlahJaringan(jumlahJaringan: number): KategoriWarna {
  if (jumlahJaringan >= 2) return 'alert';
  if (jumlahJaringan === 1) return 'perlu_perhatian';
  return 'baik';
}

/** Status uji kualitas → warna (E2): Lolos hijau, Perlu perhatian kuning, Gagal merah muda, Informasi netral. */
export function kategoriUjiKualitas(status: StatusUji): KategoriWarna | null {
  if (status === 'lolos') return 'baik';
  if (status === 'perlu_perhatian') return 'perlu_perhatian';
  if (status === 'gagal') return 'alert';
  return null;
}

/** Angka yang selalu netral (E0 "Tetap netral"): kerapatan, lintas divisi, berlapis, timbal balik, konsentrasi, Gini, jumlah mentah. */
export function kategoriNetral(): null {
  return null;
}

/** Label teks pendamping warna (warna tidak pernah tampil tanpa label). Skala: Baik / Perlu perhatian / Perlu perhatian utama (keputusan PO 1 Jan 2027). */
export function labelKategori(k: KategoriWarna | null): string | null {
  if (k === 'baik') return 'Baik';
  if (k === 'perlu_perhatian') return 'Perlu perhatian';
  if (k === 'alert') return 'Perlu perhatian utama';
  return null;
}
