import { WIB_OFFSET_MS, wibDate } from '../../common/time';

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

/**
 * US-63: masa kerja minimal sebelum jaringan kerja dianggap terbentuk. Usulan 3 bulan (belum dikonfirmasi);
 * nanti menjadi parameter "Masa kerja minimal" (S-09).
 */
export const MASA_KERJA_MIN_BULAN = 3;

/** Pegawai baru = tanggal mulai bekerja + MASA_KERJA_MIN_BULAN bulan masih sesudah tanggal acuan (tanggal survei dibuka, atau hari ini). */
export function isNewHire(joinedAt: string | null | undefined, ref: Date, months = MASA_KERJA_MIN_BULAN): boolean {
  if (!joinedAt || !/^\d{4}-\d{2}-\d{2}$/.test(joinedAt)) return false;
  const [y, m, d] = joinedAt.split('-').map(Number);
  // Bandingkan per tanggal kalender WIB (bukan jam): tepat 3 bulan pada hari acuan = sudah bukan pegawai baru.
  // Akhir bulan: 30 Nov + 3 bulan = 28/29 Feb (bukan meluap ke Maret).
  const hariTerakhir = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  const batas = new Date(Date.UTC(y, m - 1 + months, Math.min(d, hariTerakhir))).toISOString().slice(0, 10);
  return batas > wibDate(ref);
}

/** Label aksi riwayat perubahan (Bahasa Indonesia). */
export const ACTION_LABEL: Record<string, string> = {
  masuk: 'Masuk ke Capture Network',
  keluar: 'Keluar dari Capture Network',
  masuk_sebagai: 'Memilih peran',
  setujui_syarat: 'Menyetujui syarat dan ketentuan',
  ganti_kata_sandi: 'Mengganti kata sandi',
  atur_ulang_sandi: 'Mengatur ulang kata sandi',
  minta_atur_ulang_sandi: 'Meminta atur ulang kata sandi',
  aktifkan_verifikasi_dua_langkah: 'Mengaktifkan verifikasi dua langkah',
  pakai_kode_cadangan: 'Memakai kode cadangan',
  terapkan_data_pegawai: 'Menyimpan data pegawai dari berkas',
  ubah_pegawai: 'Mengubah data pegawai',
  tetapkan_kepala_unit: 'Menetapkan kepala divisi',
  ubah_sebutan_pimpinan: 'Mengubah sebutan pimpinan unit',
  ubah_jaringan_kuesioner: 'Mengubah jaringan kuesioner',
  kunci_kuesioner: 'Mengunci kuesioner',
  buka_kunci_kuesioner: 'Membuka kunci kuesioner',
  unduh_data_mentah: 'Mengunduh data mentah',
  ajukan_perubahan_akses: 'Mengajukan perubahan akses',
  daftar_perusahaan: 'Perusahaan didaftarkan di Capture Network',
  kirim_ulang_undangan_admin: 'Admin platform mengirim ulang undangan admin perusahaan',
  ganti_admin_perusahaan: 'Admin platform mengganti admin perusahaan',
  tambah_admin_perusahaan: 'Admin platform menambah admin perusahaan',
  cabut_admin_perusahaan: 'Admin platform mencabut akses admin perusahaan',
  batalkan_undangan_admin: 'Admin platform membatalkan undangan admin perusahaan',
  cabut_admin_lama: 'Akses admin perusahaan lama dicabut (admin baru menerima undangan)',
  undang_admin_platform: 'Mengundang admin platform',
  kirim_ulang_undangan_admin_platform: 'Mengirim ulang undangan admin platform',
  batalkan_undangan_admin_platform: 'Membatalkan undangan admin platform',
  nonaktifkan_admin_platform: 'Menonaktifkan admin platform',
  masuk_platform: 'Masuk sebagai admin platform',
  keputusan_akses_peserta: 'Peserta memberi keputusan akses data',
  verifikasi_unduh_data_mentah: 'Verifikasi kode untuk unduh data mentah',
  verifikasi_ulang_identitas: 'Verifikasi kode untuk membuka data dengan identitas peserta',
  akhiri_akses_identitas: 'Mengakhiri akses data dengan identitas peserta',
  unduh_riwayat_akses: 'Mengunduh riwayat akses data dengan identitas peserta (.csv)',
  tambah_pertanyaan_bank: 'Menambah pertanyaan ke bank soal',
  pakai_pertanyaan_bank: 'Memakai pertanyaan dari bank soal',
  lepas_pertanyaan_bank: 'Melepas pertanyaan bank soal dari kuesioner',
  pakai_paket_pustaka: 'Memakai paket dari bank pertanyaan standar',
  lepas_paket_pustaka: 'Melepas paket dari bank pertanyaan standar',
  ubah_jalur_pertanyaan: 'Mengubah kapan pertanyaan muncul',
  koreksi_teks_pertanyaan: 'Mengoreksi teks pertanyaan',
  simpan_jadwal: 'Menyimpan jadwal dan akses',
  ubah_ambang: 'Mengubah batas minimal pengisian',
  ubah_kalimat_pengantar: 'Mengubah kalimat pengantar survei',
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
  minta_pengingat: 'Kepala divisi meminta pengingat',
  perpanjang_jadwal: 'Memperpanjang pengumpulan',
  ubah_pengingat_otomatis: 'Mengubah pengingat otomatis',
  tautan_bukan_milik_saya: 'Pembuka tautan menyatakan bukan pemiliknya',
  laporan_bukan_saya_dikirim: 'Mengirim laporan "bukan pemilik tautan" ke admin',
  laporan_bukan_saya_dibatalkan: 'Membatalkan laporan "bukan pemilik tautan" (pemilik melanjutkan)',
  tunda_pengingat_otomatis: 'Menunda pengingat otomatis untuk sebagian peserta',
  tandai_whatsapp_terkirim: 'Menandai WhatsApp terkirim',
  atur_ulang_sandi_akun: 'Mengatur ulang kata sandi akun responden',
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

// ---------- Riwayat: label manusiawi ----------
const KEY_LABEL: Record<string, string> = {
  akun: 'Akun', berlakuSampai: 'Berlaku sampai', divisi: 'Divisi', kepala: 'Kepala', email: 'Email', peran: 'Peran', role: 'Peran', unit: 'Unit',
  mitra: 'Mitra', berakhir: 'Akses berakhir', peranGanda: 'Peran ganda', jaringan: 'Jaringan', kanal: 'Kanal', mulai: 'Dibuka', tutup: 'Ditutup',
  pengingat: 'Pengingat', diundang: 'Diundang', whatsapp: 'WhatsApp', pegawai: 'Pegawai', sasaran: 'Sasaran', jumlah: 'Jumlah', catatan: 'Catatan',
  sebutan: 'Sebutan', status: 'Status', ditutupPada: 'Ditutup pada', diBawahAmbang: 'Di bawah batas minimal', alasan: 'Alasan', persen: 'Persentase',
  total: 'Batas total', beriTahu: 'Beri tahu responden', versi: 'Versi', pertanyaan: 'Pertanyaan', version: 'Versi', aktif: 'Pengingat otomatis',
  undangan: 'Pesan undangan', halaman: 'Kata pengantar halaman survei', jabatan: 'Jabatan', diubah: 'Bagian yang diubah',
  jam: 'Jam', hari: 'Hari', dikunci: 'Dikunci', kode: 'ID', nama: 'Nama', posisi: 'Posisi', cabang: 'Cabang', jenis: 'Jenis',
  syarat: 'Muncul bila', lanjutan: 'Pertanyaan lanjutan', paket: 'Paket', jawabanSebelum: 'Jawaban masuk sebelum koreksi', aspek: 'Aspek', dariPustaka: 'Disalin dari',
};
/** Kunci per tindakan yang artinya berbeda dari umum. */
const KEY_BY_ACTION: Record<string, Record<string, string>> = {
  ubah_ambang: { unit: 'Batas per divisi' },
  terapkan_data_pegawai: { pegawai: 'Jumlah pegawai', divisi: 'Jumlah divisi' },
};
const ROLE_VALUE: Record<string, string> = {
  company_admin: 'Admin perusahaan', analyst: 'Tim analis', hr_manager: 'HR manager', unit_head: 'Kepala divisi', super_admin: 'Admin platform', management: 'Manajemen perusahaan',
};
const VALUE_LABEL: Record<string, string> = {
  email: 'Email', whatsapp: 'WhatsApp', account: 'Akun', invitation: 'Undangan', reminder: 'Pengingat', reissue: 'Akses baru', closed: 'Ditutup',
  running: 'Berjalan', mati: 'Mati', ya: 'Ya', dikonfirmasi: 'Dikonfirmasi', selalu: 'Selalu muncul', hapus: 'Ikut dihapus',
};
const HIDDEN_KEY = /hash|token|password|sandi|^ua$|^ip$|id$|^gelombangBaru$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function wibStamp(d: Date) {
  const ymd = new Date(d.getTime() + WIB_OFFSET_MS).toISOString().slice(0, 10);
  return `${idDate(ymd)}, ${wibTime(d).replace(':', '.')} WIB`;
}

function auditValue(key: string, x: unknown): string | null {
  if (x == null || x === '') return null;
  if (x instanceof Date) return wibStamp(x);
  if (typeof x === 'boolean') return x ? 'ya' : 'tidak';
  if (Array.isArray(x)) {
    if (key === 'hari') return daysLabel(x as number[]);
    const items = x.map((v) => auditValue(key, v)).filter(Boolean);
    return items.length ? items.join(', ') : null;
  }
  if (typeof x === 'object') return null;
  const s = String(x);
  if (UUID_RE.test(s)) return null;
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const d = new Date(s);
    return isNaN(d.getTime()) ? s : wibStamp(d);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return idDate(s);
  if (key === 'role' || key === 'peran') return ROLE_VALUE[s] ?? s;
  if (key === 'total' || (key === 'unit' && /^\d+$/.test(s)) || key === 'persen') return `${s}%`;
  return VALUE_LABEL[s] ?? s;
}

/** Ringkas nilai riwayat jadi teks pendek berlabel. Kata sandi/token, uuid, user-agent, dan nilai kosong tidak ditampilkan. */
export function describeAudit(action: string, v: unknown): string | null {
  if (v == null) return null;
  if (typeof v !== 'object') return auditValue('', v);
  const parts: string[] = [];
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (HIDDEN_KEY.test(k)) continue;
    const val = auditValue(k, x);
    if (val == null) continue;
    const label = KEY_BY_ACTION[action]?.[k] ?? KEY_LABEL[k] ?? k.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
    parts.push(`${label}: ${val}`);
  }
  return parts.length ? parts.join(' · ') : null;
}
