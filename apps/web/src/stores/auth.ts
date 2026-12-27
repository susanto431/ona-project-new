import { defineStore } from 'pinia';
import { ApiError, get, post } from '@/lib/api';

export type Role = 'company_admin' | 'unit_head' | 'analyst' | 'hr_manager' | 'operator';
export type Choice = { companyId: string; companyName: string; role: Role; unitName: string | null; isPartner: boolean; expiresAt: string | null; needsMfa: boolean };
export type Me = {
  user: { id: string; name: string; email: string };
  mfa: { required: boolean; enabled: boolean; passed: boolean; devCode?: string };
  termsAccepted: boolean;
  termsVersion: string;
  active: Choice | null;
  choices: Choice[];
  next: 'mfa_setup' | 'mfa' | 'terms' | 'change_password' | 'pick' | 'home';
  home: string | null;
  backupCodes?: string[];
};

/** Rute untuk setiap langkah masuk yang belum selesai. */
export const STEP_ROUTE: Record<Me['next'], string> = {
  mfa_setup: '/masuk/verifikasi',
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
