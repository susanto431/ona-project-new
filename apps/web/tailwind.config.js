/** Tailwind HANYA untuk tata letak (flex, grid, gap, padding, lebar). Warna, tipografi, dan komponen memakai
 *  token & kelas HCC di src/styles/hcc-ona.css (.btn, .card, .t, .pill, .h1 …). Jangan pakai warna Tailwind. */
export default {
  content: ['./index.html', './src/**/*.{vue,ts}'],
  theme: { extend: { maxWidth: { page: '1360px' } } },
  corePlugins: { preflight: true },
  plugins: [],
};
