import { onMounted, ref, type Ref } from 'vue';
import { ApiError } from '@/lib/api';

/** Muat data satu layar: state memuat / gagal (dengan coba lagi) / data. */
export function useLoad<T>(fn: () => Promise<T>) {
  const data = ref<T | null>(null) as Ref<T | null>;
  const loading = ref(true);
  const error = ref<string | null>(null);
  async function load(silent = false) {
    if (!silent) loading.value = true;
    error.value = null;
    try {
      data.value = await fn();
    } catch (e) {
      console.error(e);
      error.value = e instanceof ApiError ? e.message : 'Data belum bisa dimuat. Coba lagi.';
    } finally {
      loading.value = false;
    }
  }
  onMounted(() => load());
  return { data, loading, error, load };
}

export const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : 'Terjadi gangguan. Coba lagi.');
export const errFields = (e: unknown) => (e instanceof ApiError ? e.fields : {});

/** "Rabu, 30 Des 2026" untuk tanggal YYYY-MM-DD (tanpa geser zona). */
const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
export function fmtYmd(ymd: string | null | undefined, withDay = true) {
  if (!ymd) return '—';
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (isNaN(dt.getTime())) return '—';
  const s = `${d} ${BULAN[m - 1]} ${y}`;
  return withDay ? `${HARI[dt.getUTCDay()]}, ${s}` : s;
}
export const hm = (t: string | null | undefined) => (t ? t.replace(':', '.') : '—');

export const STATUS_WAVE: Record<string, { label: string; cls: string; icon: string }> = {
  draft: { label: 'Persiapan', cls: 'pill-warn', icon: 'ri-edit-line' },
  scheduled: { label: 'Terjadwal', cls: 'pill-good', icon: 'ri-calendar-line' },
  running: { label: 'Berjalan', cls: 'pill-info', icon: 'ri-play-circle-line' },
  closed: { label: 'Ditutup', cls: 'pill-neutral', icon: 'ri-lock-line' },
  cancelled: { label: 'Dibatalkan', cls: 'pill-neutral', icon: 'ri-close-circle-line' },
};

export const CHANNEL_ICON: Record<string, string> = { email: 'ri-mail-line', whatsapp: 'ri-whatsapp-line', account: 'ri-key-2-line' };

const DAY_NAMES = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
/** Label hari pengingat: [1..5] → "Senin–Jumat", tujuh hari → "Setiap hari", selain itu daftar nama hari. */
export function daysLabel(days: number[] | null | undefined): string {
  const d = [...new Set(days ?? [])].sort((a, b) => a - b);
  if (d.length === 7) return 'Setiap hari';
  if (d.join() === '1,2,3,4,5') return 'Senin–Jumat';
  if (!d.length) return 'Senin–Jumat';
  return d.map((x) => DAY_NAMES[x]).join(', ');
}
