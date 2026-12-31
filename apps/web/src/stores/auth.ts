import { defineStore } from 'pinia';
import { ApiError, get, post } from '@/lib/api';

/** `management` = Manajemen perusahaan (G2): pembaca hasil agregat tanpa nama, tanpa verifikasi dua langkah. */
export type Role = 'company_admin' | 'unit_head' | 'analyst' | 'hr_manager' | 'operator' | 'management';
export type Choice = { companyId: string; companyName: string; role: Role; unitName: string | null; isPartner: boolean; expiresAt: string | null; needsMfa: boolean };
export type Me = {
  user: { id: string; name: string; email: string };
  mfa: { required: boolean; passed: boolean; email: string | null };
  termsAccepted: boolean;
  termsVersion: string;
  active: Choice | null;
  choices: Choice[];
  /** Admin platform (tim HCC, MVP-D1/D2): available = punya akses; active = sesi sedang dalam mode platform. */
  platform: { available: boolean; active: boolean };
  next: 'mfa' | 'terms' | 'change_password' | 'pick' | 'home';
  home: string | null;
  /** Keputusan PO 31 Des: menu "Perbandingan antargelombang" tampil setelah ukur ulang dijadwalkan. */
  ukurUlangTerjadwal?: boolean;
};

/** Rute untuk setiap langkah masuk yang belum selesai. */
export const STEP_ROUTE: Record<Me['next'], string> = {
  mfa: '/masuk/verifikasi',
  terms: '/masuk/syarat',
  change_password: '/masuk/ganti-sandi',
  pick: '/masuk/pilih-perusahaan',
  home: '/',
};

export const useAuth = defineStore('auth', {
  state: () => ({ me: null as Me | null, loaded: false }),
  getters: {
    role: (s) => s.me?.active?.role ?? null,
    /** Sesi sedang dalam mode admin platform. */
    platformMode: (s) => !!s.me?.platform?.active,
    companyName: (s) => s.me?.active?.companyName ?? '',
    /** Rute tujuan berikutnya (langkah masuk atau beranda peran). */
    target: (s): string => {
      if (!s.me) return '/masuk';
      if (s.me.next !== 'home') return STEP_ROUTE[s.me.next];
      return s.me.home ?? '/masuk/pilih-perusahaan';
    },
  },
  actions: {
    async load(force = false) {
      if (this.loaded && !force) return this.me;
      try {
        const r = await get<Me | { anonymous: true }>('/auth/me');
        this.me = 'anonymous' in r ? null : r;
      } catch (e) {
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) this.me = null;
        else throw e;
      }
      this.loaded = true;
      return this.me;
    },
    set(me: Me) {
      this.me = me;
      this.loaded = true;
    },
    async login(email: string, password: string) {
      this.set(await post<Me>('/auth/login', { email, password }));
      return this.me!;
    },
    async select(companyId: string, role: Role) {
      this.set(await post<Me>('/auth/select', { companyId, role }));
      return this.me!;
    },
    async selectPlatform() {
      this.set(await post<Me>('/auth/select', { platform: true }));
      return this.me!;
    },
    async logout() {
      try {
        await post('/auth/logout');
      } finally {
        this.me = null;
        this.loaded = true;
      }
    },
  },
});
