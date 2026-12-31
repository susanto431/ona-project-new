/**
 * Tingkat keyakinan temuan (MVP-E11 bagian F, MVP-E5 bagian 4).
 * Urutan penilaian: bukan temuan → Rendah → Sedang → Tinggi; tingkat terendah yang berlaku menang.
 * Tanda "dugaan" hanya muncul dari uji kualitas berstatus Perlu perhatian dan tidak bisa dihapus tim analis.
 */
import type { ParameterAnalisis } from './parameter';
import type { TingkatKeyakinan } from './tipe';

export interface BuktiTemuan {
  /** Hasil uji permutasi pola ini; null = tidak ada uji permutasi untuk pola ini. */
  lolosPermutasi: boolean | null;
  /** Cara uji yang terpenuhi dan yang berlaku (mis. 3 dari 3 untuk silo). */
  caraTerpenuhi: number;
  caraBerlaku: number;
  /** Nomor uji kualitas berstatus Perlu perhatian yang menyentuh temuan. */
  ujiPerluPerhatian: number[];
  /** Nomor uji kualitas berstatus Gagal yang menyentuh temuan. */
  ujiGagal: number[];
  /** Tingkat respons kelompok yang dibahas (%), null bila tidak berlaku. */
  tingkatResponsKelompok: number | null;
  /** Jumlah responden kelompok yang dibahas, null bila tidak berlaku. */
  ukuranKelompok: number | null;
  /** Porsi putaran jackknife terendah dari orang kunci yang disebut temuan (0–1); null bila tidak menyebut orang kunci. */
  ketahanan: number | null;
  /** Banyaknya orang yang menentukan angka utama; null bila tidak berlaku. */
  orangPenentu: number | null;
}

export interface PenilaianKeyakinan {
  tingkat: TingkatKeyakinan;
  dugaan: boolean;
  /** Temuan tidak bisa disetujui tanpa catatan analis (ada uji Gagal). */
  perluCatatanAnalis: boolean;
  /** Alasan singkat yang menentukan tingkat, untuk bagian "Status bukti dan keyakinan". */
  alasan: string[];
}

export function nilaiKeyakinan(b: BuktiTemuan, p: ParameterAnalisis): PenilaianKeyakinan {
  const dugaan = b.ujiPerluPerhatian.length > 0;
  const perluCatatanAnalis = b.ujiGagal.length > 0;
  if (b.lolosPermutasi === false) {
    return { tingkat: 'bukan_temuan', dugaan, perluCatatanAnalis, alasan: ['Tidak berbeda dari pola acak di uji permutasi (uji 9).'] };
  }

  const rendah: string[] = [];
  if (b.ujiPerluPerhatian.length) rendah.push(`Terkena uji kualitas berstatus Perlu perhatian (uji ${b.ujiPerluPerhatian.join(', ')}).`);
  if (b.ujiGagal.length) rendah.push(`Terkena uji kualitas berstatus Gagal (uji ${b.ujiGagal.join(', ')}).`);
  if (b.tingkatResponsKelompok !== null && b.tingkatResponsKelompok < p.batasDataTipis)
    rendah.push(`Data tipis: tingkat respons kelompok di bawah ${p.batasDataTipis}%.`);
  if (b.ukuranKelompok !== null && b.ukuranKelompok < p.kelompokMinimal) rendah.push(`Data tipis: kelompok kurang dari ${p.kelompokMinimal} orang.`);
  if (b.ketahanan !== null && b.ketahanan < p.batasKetahananRendah)
    rendah.push(`Daftar orang kunci bertahan di kurang dari ${Math.round(p.batasKetahananRendah * 100)}% putaran uji ketahanan (uji 8).`);
  if (rendah.length) return { tingkat: 'rendah', dugaan, perluCatatanAnalis, alasan: rendah };

  const sedang: string[] = [];
  if (b.caraTerpenuhi < b.caraBerlaku) sedang.push(`Hanya memenuhi ${b.caraTerpenuhi} dari ${b.caraBerlaku} cara uji.`);
  if (b.orangPenentu !== null && b.orangPenentu <= p.batasSedikitOrang) sedang.push(`Angka utama bergantung pada ${b.orangPenentu} orang atau kurang.`);
  if (b.ketahanan !== null && b.ketahanan < p.uji8Bertahan)
    sedang.push(`Daftar orang kunci bertahan di ${Math.round(p.batasKetahananRendah * 100)}–${Math.round(p.uji8Bertahan * 100) - 1}% putaran.`);
  if (sedang.length) return { tingkat: 'sedang', dugaan, perluCatatanAnalis, alasan: sedang };

  return {
    tingkat: 'tinggi',
    dugaan,
    perluCatatanAnalis,
    alasan: ['Memenuhi semua cara uji yang berlaku, berbeda dari pola acak, stabil di uji ketahanan, dan tanpa catatan uji kualitas.'],
  };
}
