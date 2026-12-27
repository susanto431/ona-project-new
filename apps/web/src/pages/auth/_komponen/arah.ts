/** Arah setelah langkah masuk: langkah berikutnya (membawa ?lanjut) atau tujuan "lanjut" bila sudah selesai, selain itu beranda peran. */
import type { RouteLocationRaw } from 'vue-router';
import { STEP_ROUTE, type Me } from '@/stores/auth';

/** Hanya jalur internal aplikasi (bukan URL luar, bukan halaman masuk). */
export function lanjutAman(v: unknown): string | null {
  const s = typeof v === 'string' ? v : Array.isArray(v) && typeof v[0] === 'string' ? v[0] : '';
  if (!s.startsWith('/') || s.startsWith('//') || s.includes('\\')) return null;
  if (s.startsWith('/masuk') || s.startsWith('/lupa-sandi') || s.startsWith('/atur-ulang-sandi')) return null;
  return s;
}

export function arahBerikut(me: Me, lanjut: string | null, fallback: string): RouteLocationRaw {
  if (me.next !== 'home') return { path: STEP_ROUTE[me.next], query: lanjut ? { lanjut } : {} };
  return lanjut ?? me.home ?? fallback;
}
