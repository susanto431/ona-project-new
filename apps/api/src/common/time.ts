/** Utilitas waktu WIB (Asia/Jakarta, UTC+7, tanpa DST). */
export const WIB_OFFSET_MS = 7 * 3600 * 1000;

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
