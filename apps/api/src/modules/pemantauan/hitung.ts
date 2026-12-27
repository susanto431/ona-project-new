/** Hitungan murni pemantauan (tanpa database) supaya mudah diuji dan dipakai ulang. */
import { addDays, wibAt, wibDate, wibWeekday } from '../../common/time';
import type { Wave } from '../../common/wave.service';

/** Persen 1 desimal (69,3). */
/** US-62: alasan tidak ikut baru dirinci bila minimal sebanyak ini, agar tidak bisa dicocokkan dengan nama berstatus "Tidak ikut". */
export const MIN_ALASAN = 5;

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
  if (percent >= threshold - 10) return 'perhatian'; // US-61: organisasi 80 / 70–79 / <70; per tim 70 / 60–69 / <60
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

/**
 * Catatan admin tidak boleh berisi tautan (tautan pribadi ditambahkan otomatis).
 * Pola umum, bukan daftar TLD: skema, www., wa.me, alamat IPv4, dan bentuk kata.kata
 * dengan akhiran huruf 2–24. Akhiran diperiksa peka huruf (semua kecil atau semua besar)
 * agar salah ketik kalimat seperti "Terima kasih.Mohon" tetap lolos; angka seperti
 * "1.500", "09.00", "Rp10.000" dan singkatan "s.d." tidak tertangkap.
 */
const POLA_TAUTAN: RegExp[] = [
  // skema: http://, https://, ftp:// (juga "http:" tanpa garis miring)
  /(?<![\p{L}\p{N}])(?:https?|ftp)s?:/iu,
  /(?<![\p{L}\p{N}])www\d*\./iu,
  /(?<![\p{L}\p{N}])wa\.me(?![\p{L}\p{N}])/iu,
  // IPv4, opsional :port / path
  /(?<![\p{L}\p{N}.])(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?!\.?\d)/u,
  // kata.kata dengan akhiran huruf kecil 2–24: sinar-hr.ai, ona-survei.dev/masuk, s.id/x
  /(?<![\p{L}\p{N}_-])[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.[a-z]{2,24}(?![\p{L}\p{N}_-])/u,
  // KATA.KATA serba kapital: SINAR-HR.AI, WA.ME
  /(?<![\p{L}\p{N}_-])[\p{Lu}\p{N}-]+(?:\.[\p{Lu}\p{N}-]+)*\.[A-Z]{2,24}(?![\p{L}\p{N}_-])/u,
  // akhiran huruf apa pun bila diikuti path: Sinar-Hr.Ai/masuk
  /(?<![\p{L}\p{N}_-])[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,24}\/\S/u,
];

export function adaTautan(v: string): boolean {
  return POLA_TAUTAN.some((re) => re.test(v));
}

export const PESAN_TAUTAN =
  'Catatan tidak boleh berisi tautan. Tautan pribadi sudah ditambahkan otomatis. Bila bukan tautan, beri spasi setelah titik.';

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
