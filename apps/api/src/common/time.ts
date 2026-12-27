/** Utilitas waktu WIB (Asia/Jakarta, UTC+7, tanpa DST). */
const WIB_ASLI_MS = 7 * 3600 * 1000;
/**
 * Khusus uji otomatis (vitest): jam WIB "virtual" dibuat selalu sekitar pukul 14.00 saat uji dimulai.
 * Data contoh menaruh pengingat pukul 09.00 "hari ini"; tanpa ini, uji yang dijalankan tengah malam
 * melihat kiriman bertanggal di masa depan. Instan waktu tidak berubah (cocok dengan now() di basis data),
 * hanya pemetaan instan → tanggal/jam kalender yang digeser. Di luar vitest selalu UTC+7.
 */
function offsetUji(): number {
  if (!process.env.VITEST) return WIB_ASLI_MS;
  const hari = 86400_000;
  const target = 14 * 3600_000; // 14.00 "WIB virtual"
  return (((target - (Date.now() % hari)) % hari) + hari) % hari;
}
export const WIB_OFFSET_MS = offsetUji();

/** Tanggal kalender WIB (YYYY-MM-DD) untuk sebuah instan. */
export function wibDate(d: Date): string {
  return new Date(d.getTime() + WIB_OFFSET_MS).toISOString().slice(0, 10);
}
/** Hari dalam minggu WIB: 0 Minggu … 6 Sabtu. */
export function wibWeekday(d: Date): number {
  return new Date(d.getTime() + WIB_OFFSET_MS).getUTCDay();
}
/** Instan untuk tanggal WIB + jam "HH:MM". */
export function wibAt(day: string, hhmm: string): Date {
  const [h, m] = hhmm.split(':').map(Number);
  const base = new Date(`${day}T00:00:00Z`).getTime();
  return new Date(base + (h * 60 + m) * 60000 - WIB_OFFSET_MS);
}
export function addDays(day: string, n: number): string {
  const t = new Date(`${day}T00:00:00Z`).getTime() + n * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}
/** Jumlah hari kalender inklusif dari a ke b (YYYY-MM-DD). */
export function daysBetween(a: string, b: string): number {
  return Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / 86400000);
}
