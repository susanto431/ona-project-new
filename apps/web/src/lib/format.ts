/** Format tampilan Indonesia, zona WIB. */
const TZ = 'Asia/Jakarta';

export const fmtNum = (n: number) => new Intl.NumberFormat('id-ID').format(n);
export const fmtPct = (n: number, digits = 1) =>
  `${new Intl.NumberFormat('id-ID', { minimumFractionDigits: Number.isInteger(n) ? 0 : digits, maximumFractionDigits: digits }).format(n)}%`;

/** "Sel, 12 Jan 2027" */
export const fmtDate = (d: string | Date | null | undefined) =>
  d ? new Intl.DateTimeFormat('id-ID', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(d)) : '—';
/** "12 Jan 2027" */
export const fmtDateShort = (d: string | Date | null | undefined) =>
  d ? new Intl.DateTimeFormat('id-ID', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(d)) : '—';
/** "10.12" */
export const fmtTime = (d: string | Date | null | undefined) =>
  d ? new Intl.DateTimeFormat('id-ID', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(d)).replace(':', '.') : '—';
/** "12 Jan 2027 10.12" */
export const fmtDateTime = (d: string | Date | null | undefined) => (d ? `${fmtDateShort(d)} ${fmtTime(d)}` : '—');

export const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');

export const ROLE_LABEL: Record<string, string> = {
  company_admin: 'Admin perusahaan',
  unit_head: 'Kepala divisi',
  analyst: 'Tim analis',
  hr_manager: 'HR manager',
  operator: 'Operator platform',
  management: 'Manajemen perusahaan',
};
export const STATUS_LABEL: Record<string, string> = {
  not_started: 'Belum mulai',
  partial: 'Sebagian',
  complete: 'Selesai',
  declined: 'Tidak ikut',
};
export const CHANNEL_LABEL: Record<string, string> = { email: 'Email', whatsapp: 'WhatsApp', account: 'Akun' };

/** "30 Des" */
export const fmtTglPendek = (d: string | Date | null | undefined) =>
  d ? new Intl.DateTimeFormat('id-ID', { timeZone: TZ, day: 'numeric', month: 'short' }).format(new Date(d)) : '—';
/** "27 Des 2026, 23.10" (WIB) */
export const fmtTglJam = (d: string | Date | null | undefined) => (d ? `${fmtDateShort(d)}, ${fmtTime(d)}` : '—');
/** "30 Des, 23.40" (WIB) */
export const fmtTglJamPendek = (d: string | Date | null | undefined) => (d ? `${fmtTglPendek(d)}, ${fmtTime(d)}` : '—');
/** "Rabu, 27 Jan 2027 pukul 09.59 WIB" */
export const fmtWaktuLengkap = (d: string | Date | null | undefined) =>
  d
    ? `${new Intl.DateTimeFormat('id-ID', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(d))} pukul ${fmtTime(d)} WIB`
    : '—';
/** "27 Jan 09.59" */
export const fmtTglJamRingkas = (d: string | Date | null | undefined) => (d ? `${fmtTglPendek(d)} ${fmtTime(d)}` : '—');
