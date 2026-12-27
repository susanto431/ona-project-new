/** Kosakata status undangan yang sama untuk D1 (admin perusahaan) dan D2 (admin platform). */
import { ApiError } from '@/lib/api';
import { fmtDateShort, fmtTglJam, fmtTglJamPendek, fmtTglPendek } from '@/lib/format';

export type StatusUndangan = 'aktif' | 'terkirim' | 'kedaluwarsa' | 'gagal' | 'nonaktif';
export type InfoUndangan = {
  status: StatusUndangan;
  diterimaPada: string | null;
  dikirimPada: string | null;
  dikirimUlang: boolean;
  berlakuSampai: string | null;
  berakhirPada: string | null;
  sandiDibuat: boolean;
};
/** Hasil kirim undangan dari API; `tautan` hanya ada bila email gagal terkirim. */
export type HasilKirim = { email: string; nama: string; berlakuSampai: string | null; emailTerkirim: boolean; sudahDikirim: boolean; tautan?: string };

export const LABEL_STATUS: Record<StatusUndangan, { label: string; cls: string }> = {
  aktif: { label: 'Aktif', cls: 'pill-good' },
  terkirim: { label: 'Undangan terkirim', cls: 'pill-info' },
  kedaluwarsa: { label: 'Kedaluwarsa', cls: 'pill-warn' },
  gagal: { label: 'Email gagal terkirim', cls: 'pill-alert' },
  nonaktif: { label: 'Nonaktif', cls: 'pill-neutral' },
};

/** Baris kedua di bawah status, mis. "berlaku sampai 30 Des, 23.40". */
export function subStatus(i: InfoUndangan, nonaktifPada?: string | null, tampilDiterima = true): string {
  switch (i.status) {
    case 'aktif':
      return tampilDiterima && i.diterimaPada ? `diterima ${fmtDateShort(i.diterimaPada)}` : '';
    case 'gagal':
      return 'Kirim ulang untuk membuat tautan baru';
    case 'kedaluwarsa':
      return `berakhir ${fmtTglJamPendek(i.berakhirPada)}`;
    case 'nonaktif':
      return nonaktifPada ? `dinonaktifkan ${fmtTglJam(nonaktifPada)}` : '';
    default:
      if (i.sandiDibuat) return 'kata sandi sudah dibuat, belum masuk';
      if (!i.berlakuSampai) return `dikirim ${fmtTglPendek(i.dikirimPada)} · menunggu masuk pertama`;
      return `${i.dikirimUlang ? `dikirim ulang ${fmtTglPendek(i.dikirimPada)} · ` : ''}berlaku sampai ${fmtTglJamPendek(i.berlakuSampai)}`;
  }
}

export const LABEL_SURVEI: Record<string, string> = {
  draft: 'Draf',
  scheduled: 'Terjadwal',
  running: 'Berjalan',
  closed: 'Ditutup',
  cancelled: 'Dibatalkan',
};

export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : 'Terjadi gangguan. Coba lagi.');

/** Pesan setelah kirim/kirim ulang undangan; email gagal → tautan untuk disalin (hanya sekali, tidak disimpan). */
export function pesanKirim(h: HasilKirim, awal: string): Pemberitahuan {
  if (h.sudahDikirim) return { kind: 'good', text: `Undangan ke ${h.email} baru saja dikirim. Tunggu sebentar sebelum mengirim ulang.` };
  if (!h.emailTerkirim) {
    return {
      kind: 'warn',
      text: `${awal}, tetapi email undangan ke ${h.email} gagal terkirim. Salin tautan undangan dan kirim lewat email atau WhatsApp Anda.${h.berlakuSampai ? ` Tautan berlaku sampai ${fmtTglJamPendek(h.berlakuSampai)}.` : ''}`,
      tautan: h.tautan,
    };
  }
  return { kind: 'good', text: `${awal}. Undangan terkirim ke ${h.email}${h.berlakuSampai ? `, berlaku sampai ${fmtTglJamPendek(h.berlakuSampai)}` : ''}.` };
}

export type Pemberitahuan = { kind: 'good' | 'warn'; text: string; tautan?: string };

/** Slug dari nama perusahaan: "PT Contoh Jaya" → "contoh-jaya" (sama dengan server). */
export const buatSlug = (nama: string) =>
  nama
    .toLocaleLowerCase('id')
    .normalize('NFKD')
    .replace(/^(pt|cv|tbk)\.?\s+/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '');
