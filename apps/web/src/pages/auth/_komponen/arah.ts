/** Arah setelah langkah masuk: langkah berikutnya (membawa ?lanjut) atau tujuan "lanjut" bila sudah selesai, selain itu beranda peran. */
import type { RouteLocationRaw } from 'vue-router';
import { STEP_ROUTE, type Me } from '@/stores/auth';
import { get } from '@/lib/api';

/** Hanya jalur internal aplikasi (bukan URL luar, bukan halaman masuk). */
export function lanjutAman(v: unknown): string | null {
  const s = typeof v === 'string' ? v : Array.isArray(v) && typeof v[0] === 'string' ? v[0] : '';
  if (!s.startsWith('/') || s.startsWith('//') || s.includes('\\')) return null;
  if (s.startsWith('/masuk') || s.startsWith('/lupa-sandi') || s.startsWith('/atur-ulang-sandi')) return null;
  return s;
}

export async function arahBerikut(me: Me, lanjut: string | null, fallback: string): Promise<RouteLocationRaw> {
  if (me.next !== 'home') return { path: STEP_ROUTE[me.next], query: lanjut ? { lanjut } : {} };
  return lanjut ?? (await beranda(me)) ?? fallback;
}

/**
 * Beranda peran. Analis: bila gelombang sedang berjalan, langsung ke Pemantauan
 * (beranda bawaan /admin/kuesioner baru berguna saat persiapan).
 */
export async function beranda(me: Me): Promise<string | null> {
  if (me.active?.role === 'analyst') {
    try {
      const r = await get<{ gelombang?: { status?: string } }>('/admin/pemantauan/ringkasan');
      if (r.gelombang?.status === 'running') return '/admin/pemantauan';
    } catch {
      /* belum ada gelombang / tidak berhak → beranda bawaan */
    }
  }
  return me.home;
}
