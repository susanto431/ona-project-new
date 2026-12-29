/**
 * G2 · US-69: verifikasi ulang sebelum membuka data dengan identitas peserta (keputusan PO 29 Des 2026).
 * - Kode email diminta lagi bila data dengan identitas tidak dipakai lebih dari 60 menit (bukan 15 menit).
 * - 5 kode salah → kunci 15 menit (sama dengan kode masuk; hitungan dipakai bersama).
 */
export const VERIFIKASI_BARU_MENIT = 60;
export const KUNCI_KODE_MENIT = 15;
export const BATAS_KODE_SALAH = 5;

type SesiIdentitas = { identityVerifiedAt: Date | null; identityUsedAt: Date | null };

/** Waktu berakhirnya izin membuka data dengan identitas di sesi ini (null = belum/tidak berlaku lagi). */
export function izinIdentitasSampai(s: SesiIdentitas, now = new Date()): Date | null {
  if (!s.identityVerifiedAt) return null;
  const terakhir = Math.max(s.identityVerifiedAt.getTime(), s.identityUsedAt?.getTime() ?? 0);
  const sampai = new Date(terakhir + VERIFIKASI_BARU_MENIT * 60_000);
  return sampai > now ? sampai : null;
}
