import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import { useAuth, STEP_ROUTE, type Role } from '@/stores/auth';

declare module 'vue-router' {
  interface RouteMeta {
    /** public: tanpa masuk · step: langkah masuk (perlu sesi) · user: aplikasi (perlu sesi + peran) · respondent: diperiksa API */
    area: 'public' | 'step' | 'user' | 'respondent' | 'platform';
    roles?: Role[];
    title?: string;
  }
}

const ADMIN: Role[] = ['company_admin'];
const MONITOR: Role[] = ['company_admin', 'analyst', 'hr_manager'];

const routes: RouteRecordRaw[] = [
  { path: '/', redirect: () => '/mulai', meta: { area: 'public' } },
  { path: '/mulai', component: { render: () => null }, meta: { area: 'user' } },

  // Masuk pengguna platform (B6)
  { path: '/masuk', component: () => import('@/pages/auth/Masuk.vue'), meta: { area: 'public', title: 'Masuk' } },
  { path: '/masuk/verifikasi', component: () => import('@/pages/auth/Verifikasi.vue'), meta: { area: 'step', title: 'Verifikasi dua langkah' } },
  { path: '/masuk/syarat', component: () => import('@/pages/auth/Syarat.vue'), meta: { area: 'step', title: 'Syarat dan ketentuan' } },
  { path: '/masuk/ganti-sandi', component: () => import('@/pages/auth/GantiSandi.vue'), meta: { area: 'step', title: 'Ganti kata sandi' } },
  { path: '/masuk/pilih-perusahaan', component: () => import('@/pages/auth/PilihPerusahaan.vue'), meta: { area: 'step', title: 'Pilih perusahaan' } },
  { path: '/lupa-sandi', component: () => import('@/pages/auth/LupaSandi.vue'), meta: { area: 'public', title: 'Lupa kata sandi' } },
  { path: '/atur-ulang-sandi', component: () => import('@/pages/auth/AturUlangSandi.vue'), meta: { area: 'public', title: 'Atur ulang kata sandi' } },

  // Persiapan (A1–A6)
  { path: '/admin', component: () => import('@/pages/admin/Beranda.vue'), meta: { area: 'user', roles: ADMIN, title: 'Beranda' } },
  { path: '/admin/pegawai', component: () => import('@/pages/admin/Pegawai.vue'), meta: { area: 'user', roles: ADMIN, title: 'Data pegawai' } },
  { path: '/admin/kuesioner', component: () => import('@/pages/admin/Kuesioner.vue'), meta: { area: 'user', roles: ['company_admin', 'analyst'], title: 'Kuesioner' } },
  { path: '/admin/jadwal', component: () => import('@/pages/admin/Jadwal.vue'), meta: { area: 'user', roles: ADMIN, title: 'Jadwal & akses' } },
  { path: '/admin/tinjau', component: () => import('@/pages/admin/Tinjau.vue'), meta: { area: 'user', roles: ADMIN, title: 'Tinjau dan jadwalkan' } },
  { path: '/admin/pengguna', component: () => import('@/pages/admin/Pengguna.vue'), meta: { area: 'user', roles: ADMIN, title: 'Pengguna & peran' } },
  { path: '/admin/riwayat', component: () => import('@/pages/admin/Riwayat.vue'), meta: { area: 'user', roles: ADMIN, title: 'Riwayat perubahan' } },

  // Pemantauan (C1–C5)
  { path: '/admin/pemantauan', component: () => import('@/pages/pemantauan/Pemantauan.vue'), meta: { area: 'user', roles: MONITOR, title: 'Pemantauan' } },
  { path: '/admin/pemantauan/orang/:id', component: () => import('@/pages/pemantauan/DetailResponden.vue'), meta: { area: 'user', roles: ADMIN, title: 'Detail responden' } },
  { path: '/unit', component: () => import('@/pages/unit/BerandaUnit.vue'), meta: { area: 'user', roles: ['unit_head'], title: 'Beranda unit' } },

  // Admin platform (MVP-D1/D2): hanya sesi dalam mode platform
  { path: '/platform', component: () => import('@/pages/platform/Perusahaan.vue'), meta: { area: 'platform', title: 'Perusahaan' } },
  { path: '/platform/admin', component: () => import('@/pages/platform/AdminPlatform.vue'), meta: { area: 'platform', title: 'Admin platform' } },

  // Responden (B1–B5)
  { path: '/akses/:token', component: () => import('@/pages/akses/Akses.vue'), meta: { area: 'public', title: 'Permintaan persetujuan' } },
  { path: '/r/:token', component: () => import('@/pages/responden/Tautan.vue'), meta: { area: 'respondent', title: 'Survei jaringan kerja' } },
  { path: '/isi/masuk', component: () => import('@/pages/responden/MasukAkun.vue'), meta: { area: 'respondent', title: 'Masuk dengan akun' } },
  { path: '/isi/data-saya', component: () => import('@/pages/responden/DataSaya.vue'), meta: { area: 'respondent', title: 'Data saya' } },
  { path: '/isi/:langkah(.*)*', component: () => import('@/pages/responden/Isi.vue'), meta: { area: 'respondent', title: 'Survei jaringan kerja' } },

  // Alat pengembang (lokal saja)
  { path: '/dev/kotak-surat', component: () => import('@/pages/dev/KotakSurat.vue'), meta: { area: 'public', title: 'Kotak surat lokal' } },

  { path: '/:rest(.*)*', component: () => import('@/pages/TidakDitemukan.vue'), meta: { area: 'public', title: 'Halaman tidak ditemukan' } },
];

export const router = createRouter({ history: createWebHistory(), routes, scrollBehavior: () => ({ top: 0 }) });

router.beforeEach(async (to) => {
  document.title = to.meta.title ? `${to.meta.title} · Capture Network` : 'Capture Network';
  if (to.meta.area === 'public' || to.meta.area === 'respondent') return true;
  const auth = useAuth();
  const me = await auth.load();
  if (!me) return { path: '/masuk', query: to.fullPath !== '/mulai' ? { lanjut: to.fullPath } : {} };
  if (to.meta.area === 'step') {
    // Pilih perusahaan boleh dibuka lagi kapan saja setelah langkah wajib selesai.
    if (me.next === 'home' && to.path === '/masuk/pilih-perusahaan') return true;
    if (me.next !== 'home' && STEP_ROUTE[me.next] !== to.path) return STEP_ROUTE[me.next];
    return me.next === 'home' ? (me.home ?? '/') : true;
  }
  if (me.next !== 'home') return STEP_ROUTE[me.next];
  if (to.path === '/mulai') return me.home ?? '/masuk/pilih-perusahaan';
  if (to.meta.area === 'platform') {
    if (me.platform?.active) return true;
    return me.home && me.home !== to.path ? me.home : '/masuk/pilih-perusahaan';
  }
  if (to.meta.roles && (!auth.role || !to.meta.roles.includes(auth.role))) {
    // Cegah putaran: bila beranda peran itu sendiri tidak boleh dibuka, kembali ke pilih perusahaan.
    return me.home && me.home !== to.path ? me.home : '/masuk/pilih-perusahaan';
  }
  return true;
});
