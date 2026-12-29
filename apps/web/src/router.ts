import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import { useAuth, STEP_ROUTE, type Role } from '@/stores/auth';

declare module 'vue-router' {
  interface RouteMeta {
    /** public: tanpa masuk · step: langkah masuk (perlu sesi) · user: aplikasi (perlu sesi + peran) · respondent: diperiksa API */
    area: 'public' | 'step' | 'user' | 'respondent' | 'platform';
    roles?: Role[];
    title?: string;
    /** Kode layar desain (mis. 'E7'), untuk layar Gelombang 2. */
    layar?: string;
  }
}

const ADMIN: Role[] = ['company_admin'];
const MONITOR: Role[] = ['company_admin', 'analyst', 'hr_manager'];
// Gelombang 2 (docs/G2-SPESIFIKASI.md)
const ANALIS: Role[] = ['analyst'];
const PEMBACA: Role[] = ['management', 'hr_manager'];
const HR: Role[] = ['hr_manager'];
const KEPALA: Role[] = ['unit_head'];
/** Layar G2 yang belum dibangun: pembangun mengganti `component` rute ini dengan halamannya. */
const Segera = () => import('@/pages/g2/Segera.vue');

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

  // Gelombang 2 · tim analis (E1–E6, E11, E13)
  { path: '/analisis', component: () => import('@/pages/g2/analisis/RuangAnalisis.vue'), meta: { area: 'user', roles: ANALIS, title: 'Ruang analisis', layar: 'E1' } },
  { path: '/analisis/uji-kualitas', component: () => import('@/pages/g2/analisis/UjiKualitas.vue'), meta: { area: 'user', roles: ANALIS, title: 'Uji kualitas data', layar: 'E2' } },
  { path: '/analisis/sifat-kerja', component: () => import('@/pages/g2/analisis/SifatKerja.vue'), meta: { area: 'user', roles: ANALIS, title: 'Sifat kerja tim', layar: 'E3' } },
  { path: '/analisis/peta', component: () => import('@/pages/g2/analisis/PetaPola.vue'), meta: { area: 'user', roles: ANALIS, title: 'Peta dan pola', layar: 'E4' } },
  { path: '/analisis/temuan', component: () => import('@/pages/g2/analisis/ValidasiTemuan.vue'), meta: { area: 'user', roles: ANALIS, title: 'Validasi temuan', layar: 'E5' } },
  { path: '/analisis/temuan/:kode', component: () => import('@/pages/g2/analisis/ValidasiTemuan.vue'), meta: { area: 'user', roles: ANALIS, title: 'Validasi temuan', layar: 'E5' } },
  { path: '/analisis/terbitkan', component: () => import('@/pages/g2/analisis/Terbitkan.vue'), meta: { area: 'user', roles: ANALIS, title: 'Terbitkan', layar: 'E6' } },
  { path: '/analisis/parameter', component: () => import('@/pages/g2/analisis/Parameter.vue'), meta: { area: 'user', roles: ANALIS, title: 'Parameter analisis', layar: 'E11' } },
  { path: '/analisis/triangulasi', component: () => import('@/pages/g2/analisis/Triangulasi.vue'), meta: { area: 'user', roles: ANALIS, title: 'Triangulasi data tambahan', layar: 'E13' } },

  // Gelombang 2 · pembaca hasil (E7, E9, E15 Layar 2) dan HR manager (E10, E14)
  { path: '/hasil', component: () => import('@/pages/g2/hasil/HasilSurvei.vue'), meta: { area: 'user', roles: PEMBACA, title: 'Hasil survei', layar: 'E7' } },
  { path: '/hasil/temuan/:kode', component: () => import('@/pages/g2/hasil/HasilSurvei.vue'), meta: { area: 'user', roles: PEMBACA, title: 'Hasil survei', layar: 'E7' } },
  { path: '/hasil/laporan', component: () => import('@/pages/g2/hasil/Laporan.vue'), meta: { area: 'user', roles: PEMBACA, title: 'Laporan', layar: 'E9' } },
  { path: '/hasil/perbandingan', component: () => import('@/pages/g2/perbandingan/Perbandingan.vue'), meta: { area: 'user', roles: ['management', 'hr_manager', 'unit_head'], title: 'Perbandingan antargelombang', layar: 'E15' } },
  { path: '/program', component: () => import('@/pages/g2/tindak-lanjut/Program.vue'), meta: { area: 'user', roles: ['management', 'analyst', 'hr_manager'], title: 'Program tindak lanjut', layar: 'E14' } },
  { path: '/hr/data-identitas', component: () => import('@/pages/g2/data-identitas/DataIdentitas.vue'), meta: { area: 'user', roles: HR, title: 'Data dengan identitas peserta', layar: 'E10' } },
  { path: '/hr/tindak-lanjut', component: () => import('@/pages/g2/tindak-lanjut/TindakLanjutIndividu.vue'), meta: { area: 'user', roles: HR, title: 'Tindak lanjut individu', layar: 'E14' } },

  // Gelombang 2 · kepala divisi (E3, E8, E9, E14)
  { path: '/unit/hasil', component: () => import('@/pages/g2/hasil/HasilDivisi.vue'), meta: { area: 'user', roles: KEPALA, title: 'Hasil divisi', layar: 'E8' } },
  { path: '/unit/sifat-kerja', component: () => import('@/pages/g2/sifat-kerja/UnitSifatKerja.vue'), meta: { area: 'user', roles: KEPALA, title: 'Sifat kerja divisi', layar: 'E3' } },
  { path: '/unit/laporan', component: () => import('@/pages/g2/hasil/Laporan.vue'), meta: { area: 'user', roles: KEPALA, title: 'Laporan divisi', layar: 'E9' } },
  { path: '/unit/program', component: () => import('@/pages/g2/tindak-lanjut/ProgramUnit.vue'), meta: { area: 'user', roles: KEPALA, title: 'Program tindak lanjut', layar: 'E14' } },

  // Gelombang 2 · admin perusahaan (E3, E12, E15 Layar 1)
  { path: '/admin/sifat-kerja', component: () => import('@/pages/g2/sifat-kerja/AdminSifatKerja.vue'), meta: { area: 'user', roles: ADMIN, title: 'Sifat kerja tim', layar: 'E3' } },
  { path: '/admin/riwayat-akses', component: () => import('@/pages/g2/identitas/RiwayatAkses.vue'), meta: { area: 'user', roles: ADMIN, title: 'Riwayat akses data dengan identitas peserta', layar: 'E12' } },
  { path: '/admin/ukur-ulang', component: () => import('@/pages/g2/ukur-ulang/UkurUlang.vue'), meta: { area: 'user', roles: ADMIN, title: 'Ukur ulang', layar: 'E15' } },

  // Bantuan (menu semua peran; isi belum didesain)
  { path: '/bantuan', component: Segera, meta: { area: 'user', title: 'Bantuan' } },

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
