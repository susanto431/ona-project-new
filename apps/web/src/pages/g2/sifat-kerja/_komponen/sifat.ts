/** Bersama untuk layar sifat kerja sisi admin dan kepala divisi (MVP-E3) serta langkah B4e. Label pilihan: SIFAT di format analisis. */
export type Nilai = 'mandiri' | 'saling' | 'melayani' | 'tidak_tahu';
export type Nilai3 = Exclude<Nilai, 'tidak_tahu'>;
export type StatusSisi = 'dikonfirmasi' | 'dikoreksi_kepala' | 'menunggu' | 'tidak_tahu_menunggu' | 'belum_dikonfirmasi' | 'diisi_analis' | 'direvisi_analis';

/** Urutan pilihan admin (termasuk "Tidak tahu"). */
export const URUT_PILIHAN: Nilai[] = ['mandiri', 'saling', 'melayani', 'tidak_tahu'];
/** Pilihan kepala divisi dan tim analis: tanpa "Tidak tahu". */
export const PILIHAN_KEPALA: Nilai3[] = ['mandiri', 'saling', 'melayani'];

/** Pill status adalah tahap alur, bukan kategori warna (papan E3 US-58 · US-61). */
export const PILL_STATUS: Record<StatusSisi, { pill: string; ikon: string; label: string }> = {
  dikonfirmasi: { pill: 'pill-info', ikon: 'ri-checkbox-circle-line', label: 'Dikonfirmasi' },
  dikoreksi_kepala: { pill: 'pill-info', ikon: 'ri-checkbox-circle-line', label: 'Dikoreksi kepala divisi' },
  menunggu: { pill: 'pill-brand', ikon: 'ri-time-line', label: 'Menunggu kepala divisi' },
  tidak_tahu_menunggu: { pill: 'pill-neutral', ikon: 'ri-question-line', label: 'Tidak tahu · menunggu kepala divisi' },
  belum_dikonfirmasi: { pill: 'pill-neutral', ikon: 'ri-time-line', label: 'Belum dikonfirmasi · pengumpulan ditutup' },
  diisi_analis: { pill: 'pill-info', ikon: 'ri-user-star-line', label: 'Diisi analis' },
  direvisi_analis: { pill: 'pill-info', ikon: 'ri-checkbox-circle-line', label: 'Direvisi analis' },
};

const TZ = 'Asia/Jakarta';
/** "Rabu, 6 Jan" */
export const hariTgl = (d: string | Date | null | undefined) =>
  d ? new Intl.DateTimeFormat('id-ID', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'short' }).format(new Date(d)) : '—';
