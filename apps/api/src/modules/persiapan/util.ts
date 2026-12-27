import { WIB_OFFSET_MS } from '../../common/time';

export type Channel = 'email' | 'whatsapp' | 'account';

/** Kanal bawaan per orang: punya email → email, else WhatsApp → whatsapp, else akun. */
export const channelOf = (e: { email: string | null; whatsapp: string | null }): Channel =>
  e.email ? 'email' : e.whatsapp ? 'whatsapp' : 'account';

export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Nomor WhatsApp Indonesia yang wajar: 08xx / +628xx / 628xx, 10–15 digit setelah dinormalkan. */
export function waValid(raw: string): boolean {
  const t = raw.trim();
  if (!/^[+\d][\d\s().-]*$/.test(t)) return false;
  const d = t.replace(/\D/g, '');
  const n = d.startsWith('62') ? d : d.startsWith('0') ? `62${d.slice(1)}` : '';
  return /^628\d{7,12}$/.test(n);
}

/** Jam WIB "HH:MM" dari sebuah instan. */
export const wibTime = (d: Date) => new Date(d.getTime() + WIB_OFFSET_MS).toISOString().slice(11, 16);

export const EXCLUSION_LABEL: Record<string, string> = {
  long_leave: 'Cuti panjang',
  leaving: 'Proses keluar',
  new_joiner: 'Baru bergabung kurang dari 3 bulan',
  other: 'Lainnya',
};

export const NETWORK_DESC: Record<string, string> = {
  kolaborasi: 'siapa bekerja sama dengan siapa',
  informasi: 'ke mana orang mencari informasi kerja',
  dukungan: 'kepada siapa orang meminta saran',
};

/** Sel yang diawali = + - @ (atau tab/CR) bisa dijalankan sebagai rumus di Excel: beri awalan petik. */
export const safeCell = (v: unknown): string => {
  const s = v == null ? '' : String(v);
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
};

/** Label aksi riwayat perubahan (Bahasa Indonesia). */
export const ACTION_LABEL: Record<string, string> = {
  masuk_sebagai: 'Masuk sebagai peran',
  setujui_syarat: 'Menyetujui syarat dan ketentuan',
  ganti_kata_sandi: 'Mengganti kata sandi',
  atur_ulang_sandi: 'Mengatur ulang kata sandi',
  minta_atur_ulang_sandi: 'Meminta atur ulang kata sandi',
  aktifkan_verifikasi_dua_langkah: 'Mengaktifkan verifikasi dua langkah',
  pakai_kode_cadangan: 'Memakai kode cadangan',
  terapkan_data_pegawai: 'Menyimpan data pegawai dari berkas',
  ubah_pegawai: 'Mengubah data pegawai',
  tetapkan_kepala_unit: 'Menetapkan kepala unit',
  ubah_sebutan_pimpinan: 'Mengubah sebutan pimpinan unit',
  ubah_jaringan_kuesioner: 'Mengubah jaringan kuesioner',
  kunci_kuesioner: 'Mengunci kuesioner',
  buka_kunci_kuesioner: 'Membuka kunci kuesioner',
  simpan_jadwal: 'Menyimpan jadwal dan akses',
  ubah_ambang: 'Mengubah batas minimal pengisian',
  keluarkan_pegawai: 'Mengeluarkan pegawai dari survei',
  undang_kembali_pegawai: 'Mengundang kembali pegawai',
  jadwalkan_pengumpulan: 'Menjadwalkan pengumpulan',
  batalkan_jadwal: 'Membatalkan jadwal',
  kirim_undangan_responden: 'Mengirim undangan responden',
  unduh_daftar_akun: 'Mengunduh daftar akun (kata sandi awal baru)',
  undang_pengguna: 'Mengundang pengguna',
  kirim_ulang_undangan: 'Mengirim ulang undangan pengguna',
  nonaktifkan_pengguna: 'Menonaktifkan pengguna',
  perpanjang_pengumpulan: 'Memperpanjang pengumpulan',
  tutup_pengumpulan: 'Menutup pengumpulan',
  kirim_ulang_akses: 'Mengirim ulang akses responden',
  ubah_kontak: 'Mengubah kontak responden',
  kirim_pengingat: 'Mengirim pengingat',
  tandai_terkirim: 'Menandai WhatsApp terkirim',
};

const HARI = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
/** "Sel 5 Jan 2027" dari YYYY-MM-DD. */
export function idDate(ymd: string) {
  const [y, m, d] = ymd.split('-').map(Number);
  return `${HARI[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} ${BULAN[m - 1]} ${y}`;
}

const DAY_NAMES = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
/** Label hari pengingat: [1..5] → "Senin–Jumat", tujuh hari → "Setiap hari", selain itu daftar nama hari. */
export function daysLabel(days: number[] | null | undefined): string {
  const d = [...new Set(days ?? [])].sort((a, b) => a - b);
  if (d.length === 7) return 'Setiap hari';
  if (d.join() === '1,2,3,4,5') return 'Senin–Jumat';
  if (!d.length) return 'Senin–Jumat';
  return d.map((x) => DAY_NAMES[x]).join(', ');
}
