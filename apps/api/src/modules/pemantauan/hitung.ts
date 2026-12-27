/** Hitungan murni pemantauan (tanpa database) supaya mudah diuji dan dipakai ulang. */
import { addDays, wibAt, wibDate, wibWeekday } from '../../common/time';
import type { Wave } from '../../common/wave.service';

/** Persen 1 desimal (69,3). */
export const pct1 = (num: number, den: number) => (den > 0 ? Math.round((num * 1000) / den) / 10 : 0);
/** Persen bilangan bulat (65). */
export const pct0 = (num: number, den: number) => (den > 0 ? Math.round((num * 100) / den) : 0);
/** Orang minimal untuk mencapai ambang. */
export const target = (invited: number, threshold: number) => Math.ceil((invited * threshold) / 100 - 1e-9);
/** Kurang berapa orang lagi (0 bila tercapai). */
export const perlu = (invited: number, complete: number, threshold: number) => Math.max(0, target(invited, threshold) - complete);

/** Tingkat warna: baik bila mencapai ambang, perhatian bila kurang ≤ 20 poin, alert bila lebih. */
export function tingkat(percent: number, threshold: number): 'baik' | 'perhatian' | 'alert' {
  if (percent >= threshold) return 'baik';
  if (percent >= threshold - 20) return 'perhatian';
  return 'alert';
}

/** Hari dalam pengaturan reminderDays (1 Senin … 7 Minggu; 0 juga dianggap Minggu). */
export function isReminderDay(days: number[], day: string): boolean {
  const wd = new Date(`${day}T00:00:00Z`).getUTCDay();
  return days.includes(wd) || (wd === 0 && days.includes(7));
}

export const isWeekend = (day: string) => {
  const wd = new Date(`${day}T00:00:00Z`).getUTCDay();
  return wd === 0 || wd === 6;
};

/** Pengingat otomatis berikutnya (null bila nonaktif, belum/tidak berjalan, atau melewati tanggal tutup). */
export function nextReminder(w: Wave, status: string, now = new Date()): Date | null {
  if (!w.remindersEnabled) return null;
  if (status !== 'running' && status !== 'scheduled') return null;
  const today = wibDate(now);
  const ranToday = !!w.lastReminderRunAt && wibDate(w.lastReminderRunAt) === today;
  for (let i = 0; i < 21; i++) {
    const day = addDays(today, i);
    if (!isReminderDay(w.reminderDays, day)) continue;
    const at = wibAt(day, w.reminderTime);
    if (at <= now) continue;
    if (i === 0 && ranToday) continue;
    if (w.startsAt && at < w.startsAt) continue;
    if (w.endsAt && at >= w.endsAt) return null;
    return at;
  }
  return null;
}

/** Apakah cron pengingat harus berjalan sekarang (hari kirim, sudah lewat jam kirim, belum dijalankan hari ini). */
export function reminderDue(w: Wave, now = new Date()): boolean {
  if (!w.remindersEnabled) return false;
  const today = wibDate(now);
  if (!isReminderDay(w.reminderDays, today)) return false;
  if (now < wibAt(today, w.reminderTime)) return false;
  if (w.lastReminderRunAt && wibDate(w.lastReminderRunAt) === today) return false;
  if (w.endsAt && now >= w.endsAt) return false;
  return true;
}

export { wibWeekday };

/** Catatan admin tidak boleh berisi tautan (tautan pribadi ditambahkan otomatis). */
export const LINK_RE = /(https?:|www\.|\b[a-z0-9-]+\.(com|id|co|net|org|io|me|info|biz|xyz|ly|link|app|site)\b)/i;

/** Nomor WhatsApp → bentuk tampilan "0812-3456-4417". */
export function normalizePhone(v: string): string {
  let d = v.replace(/\D/g, '');
  if (d.startsWith('62')) d = `0${d.slice(2)}`;
  return [d.slice(0, 4), d.slice(4, 8), d.slice(8)].filter(Boolean).join('-');
}
export const phoneDigits = (v: string | null | undefined) => {
  let d = (v ?? '').replace(/\D/g, '');
  if (d.startsWith('62')) d = `0${d.slice(2)}`;
  return d;
};
/** Nomor disamarkan sebagian untuk daftar: "0812-••••-4471". */
export function maskPhone(v: string | null | undefined): string | null {
  const d = phoneDigits(v);
  if (!d) return null;
  return `${d.slice(0, 4)}-••••-${d.slice(-4)}`;
}
