/** E14 · pill status (US-61): selalu teks + ikon. Hanya Terlambat memakai alert. */
export type StatusProgram = 'rencana' | 'berjalan' | 'selesai' | 'terlambat' | 'draf';
export type StatusIndividu = 'rencana' | 'berjalan' | 'selesai';
export type Keikutsertaan = 'penyelenggara' | 'ikut' | 'tidak_ikut' | 'belum_menjawab';

export const PILL_PROGRAM: Record<StatusProgram, [string, string, string]> = {
  rencana: ['pill-neutral', 'ri-time-line', 'Belum mulai'],
  berjalan: ['pill-brand', 'ri-play-circle-line', 'Berjalan'],
  selesai: ['pill-info', 'ri-checkbox-circle-line', 'Selesai'],
  terlambat: ['pill-alert', 'ri-alarm-warning-line', 'Terlambat'],
  draf: ['pill-neutral pill-garis', 'ri-draft-line', 'Draf tim analis'],
};
export const PILL_INDIVIDU: Record<StatusIndividu, [string, string, string]> = {
  rencana: ['pill-neutral', 'ri-calendar-line', 'Rencana'],
  berjalan: ['pill-brand', 'ri-play-circle-line', 'Berjalan'],
  selesai: ['pill-info', 'ri-checkbox-circle-line', 'Selesai'],
};
export const PILL_IKUT: Record<Keikutsertaan, [string, string, string]> = {
  ikut: ['pill-info', 'ri-check-line', 'Ikut'],
  penyelenggara: ['pill-brand', 'ri-user-star-line', 'Penyelenggara'],
  belum_menjawab: ['pill-neutral', 'ri-time-line', 'Belum menjawab'],
  tidak_ikut: ['pill-neutral', 'ri-close-circle-line', 'Tidak ikut'],
};
export const JENIS_INDIVIDU = [
  { kunci: 'mentoring', label: 'Mentoring' },
  { kunci: 'kaderisasi', label: 'Kaderisasi atau suksesi' },
  { kunci: 'pemerataan_beban', label: 'Pemerataan beban' },
  { kunci: 'rotasi', label: 'Rotasi' },
] as const;

const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
/** "2027-03-31" → "Rabu, 31 Mar 2027". Kosong → "Belum ditentukan". */
export function fmtTenggat(iso: string | null | undefined) {
  if (!iso) return 'Belum ditentukan';
  const d = new Date(`${iso}T00:00:00Z`);
  return `${HARI[d.getUTCDay()]}, ${d.getUTCDate()} ${BULAN[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** Formulir program organisasi. */
export type Saran = { kunci: string; nama: string; uraian: string; target?: string; divisi?: string[]; dipakai: boolean; divisiId: string[] };
export type TemuanPilihan = { kode: string; judul: string; keyakinan: string; dugaan: boolean; angka: string; saran: Saran[] };
export type DrafProgram = { id: string; nama: string; target: string; saran: string | null; temuan: { kode: string } | null; meta: string; keikutsertaan: { unitId: string }[] };
