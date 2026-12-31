/**
 * E15 · tanggal dan teks pengingat ukur ulang (papan MVP-E15 bagian 4). Fungsi murni, tanpa basis data.
 * - H-1 bulan = tanggal yang sama sebulan sebelum dibuka; H-2 minggu = 14 hari sebelumnya. Sabtu/Minggu → hari kerja berikutnya.
 * - Hari H = tanggal dibuka (tidak digeser). Semua pukul 09.00 WIB, email saja.
 * - Isi berbeda per waktu dan per peran; tanpa isi hasil. Admin perusahaan tidak mendapat tautan program.
 */
import { addDays, wibDate } from '../../common/time';
import type { Role } from '../../common/auth/context';

export type JenisPengingat = 'h_min_1_bulan' | 'h_min_2_minggu' | 'hari_h';
export const JENIS: JenisPengingat[] = ['h_min_1_bulan', 'h_min_2_minggu', 'hari_h'];
export const JAM_PENGINGAT = '09:00';

export const INFO_JENIS: Record<JenisPengingat, { label: string; tujuan: string; kirim: string }> = {
  h_min_1_bulan: { label: 'H-1 bulan', tujuan: 'Jalankan dan pantau program menjelang monitoring dan evaluasi', kirim: 'ukur_ulang_h30' },
  h_min_2_minggu: { label: 'H-2 minggu', tujuan: 'Siapkan data pegawai terbaru dan kuesioner', kirim: 'ukur_ulang_h14' },
  hari_h: { label: 'Hari H', tujuan: 'Pengumpulan dibuka', kirim: 'ukur_ulang_hari_h' },
};

const hariMinggu = (ymd: string) => new Date(`${ymd}T00:00:00Z`).getUTCDay();

/** Sabtu/Minggu → Senin berikutnya. */
export function hariKerja(ymd: string): string {
  let d = ymd;
  while (hariMinggu(d) === 0 || hariMinggu(d) === 6) d = addDays(d, 1);
  return d;
}

/** Tanggal yang sama sebulan sebelumnya (dipotong ke hari terakhir bulan itu, mis. 31 Mar → 28/29 Feb). */
export function sebulanSebelum(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const akhir = new Date(Date.UTC(y, m - 1, 0)).getUTCDate();
  const t = new Date(Date.UTC(y, m - 2, Math.min(d, akhir)));
  return t.toISOString().slice(0, 10);
}

export type TanggalPengingat = { jenis: JenisPengingat; jatuh: string; kirim: string; digeser: boolean };

export function tanggalPengingat(dibuka: string): TanggalPengingat[] {
  const jatuh: Record<JenisPengingat, string> = { h_min_1_bulan: sebulanSebelum(dibuka), h_min_2_minggu: addDays(dibuka, -14), hari_h: dibuka };
  return JENIS.map((jenis) => {
    const kirim = jenis === 'hari_h' ? jatuh[jenis] : hariKerja(jatuh[jenis]);
    return { jenis, jatuh: jatuh[jenis], kirim, digeser: kirim !== jatuh[jenis] };
  });
}

// ---------------------------------------------------------------- teks

const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
/** "Selasa, 6 Jul 2027" */
export function fmtTanggal(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return `${HARI[hariMinggu(ymd)]}, ${d} ${BULAN[m - 1]} ${y}`;
}
/** "Jan 2027" */
export function fmtBulan(ymd: string): string {
  const [y, m] = ymd.split('-').map(Number);
  return `${BULAN[m - 1]} ${y}`;
}
/**
 * Sebutan gelombang untuk pengguna (keputusan PO 31 Des): "Survei Jan 2027", dari bulan tanggal buka
 * (atau tanggal tutup bila tanggal buka belum ada). Null bila gelombang belum punya tanggal.
 * Nomor urut gelombang ("gelombang 1/2") tidak pernah ditampilkan.
 */
export function sebutanSurvei(w: { startsAt: Date | null; endsAt?: Date | null }): string | null {
  const d = w.startsAt ?? w.endsAt ?? null;
  return d ? `Survei ${fmtBulan(wibDate(d))}` : null;
}
const jam = (hhmm: string) => hhmm.replace(':', '.');

/** Kode peran di papan: ad admin, mp manajemen, kd kepala divisi, hr HR manager, ta tim analis. */
export type PeranPenerima = 'company_admin' | 'management' | 'unit_head' | 'hr_manager' | 'analyst';
export const PERAN_PENERIMA: PeranPenerima[] = ['company_admin', 'management', 'unit_head', 'hr_manager', 'analyst'];
export const LABEL_PERAN: Record<PeranPenerima, string> = {
  company_admin: 'Admin perusahaan',
  management: 'Manajemen perusahaan',
  unit_head: 'Kepala divisi',
  hr_manager: 'HR manager',
  analyst: 'Tim analis',
};
export const isPeranPenerima = (r: Role | string): r is PeranPenerima => (PERAN_PENERIMA as string[]).includes(r);

export type IsiEmail = { subjek: string; paragraf: string[]; tautan: { label: string; path: string } | null; peranLabel: string };

export type DasarTeks = {
  perusahaan: string;
  /** "Survei Jan 2027" */
  gelombangLama: string;
  dibuka: string;
  jamDibuka: string;
  ditutup: string;
  jamDitutup: string;
};

/** Isi email pengingat per waktu dan peran (papan MVP-E15, konstanta MSG). */
export function isiPengingat(jenis: JenisPengingat, peran: PeranPenerima, d: DasarTeks): IsiEmail {
  const mulai = fmtTanggal(d.dibuka);
  const PROGRAM = peran === 'unit_head' ? '/unit/program' : '/program';
  const T: Record<JenisPengingat, { subjek: string; isi: string; peran: Record<PeranPenerima, [string, string, string]> }> = {
    h_min_1_bulan: {
      subjek: `Sebulan lagi: ukur ulang survei jaringan kerja ${d.perusahaan}`,
      isi: `Ukur ulang survei jaringan kerja dimulai sebulan lagi, ${mulai}. Hasilnya akan dibandingkan dengan ${d.gelombangLama} dalam monitoring dan evaluasi.`,
      peran: {
        company_admin: ['Belum ada yang perlu Anda siapkan bulan ini. Dua minggu sebelum dimulai, Anda akan diminta memperbarui data pegawai.', '', ''],
        management: ['Pastikan program tindak lanjut berjalan dan kemajuannya sudah diperbarui, agar perbandingan nanti bisa dibaca bersama program.', 'Cek kemajuan program', PROGRAM],
        unit_head: ['Pastikan program di divisi Anda berjalan dan kemajuannya sudah diperbarui.', 'Cek kemajuan program divisi Anda', PROGRAM],
        hr_manager: ['Cek program yang Anda pegang, dan perbarui catatan tindak lanjut individu bila ada.', 'Cek kemajuan program', PROGRAM],
        analyst: ['Cek program yang perlu dibantu, dan siapkan pemeriksaan kuesioner yang sudah disalin.', 'Cek kemajuan program', PROGRAM],
      },
    },
    h_min_2_minggu: {
      subjek: 'Dua minggu lagi: siapkan ukur ulang',
      isi: `Ukur ulang dimulai dua minggu lagi, ${mulai}. Siapkan data pegawai terbaru dan kuesioner.`,
      peran: {
        company_admin: ['Unggah data pegawai terbaru, lalu periksa jadwal dan cara masuk responden.', 'Perbarui data pegawai', '/admin/pegawai'],
        management: ['Sampaikan ke tim bahwa survei akan dibuka, dan jawaban tidak dipakai untuk menilai kinerja.', '', ''],
        unit_head: ['Sampaikan ke tim Anda bahwa survei akan dibuka, dan jawaban tidak dipakai untuk menilai kinerja.', '', ''],
        hr_manager: ['Pastikan pegawai baru dan yang sudah keluar sudah dikabarkan ke admin perusahaan.', '', ''],
        analyst: ['Periksa kuesioner yang disalin, lalu kunci sebelum pengumpulan dibuka.', 'Periksa kuesioner', '/admin/kuesioner'],
      },
    },
    hari_h: {
      subjek: 'Hari ini: ukur ulang dibuka',
      isi: `Pengumpulan ukur ulang dibuka hari ini pukul ${jam(d.jamDibuka)} WIB sampai ${fmtTanggal(d.ditutup)} pukul ${jam(d.jamDitutup)} WIB. Responden menerima tautan pribadi masing-masing.`,
      peran: {
        company_admin: ['Pantau kelengkapan pengisian setiap hari.', 'Buka Pemantauan', '/admin/pemantauan'],
        management: ['Ajak tim mengisi. Bila Anda juga peserta, tautan pribadi Anda dikirim terpisah.', '', ''],
        unit_head: ['Ajak tim Anda mengisi. Bila Anda juga peserta, tautan pribadi Anda dikirim terpisah.', '', ''],
        hr_manager: ['Ajak pegawai mengisi. Bila Anda juga peserta, tautan pribadi Anda dikirim terpisah.', '', ''],
        analyst: ['Uji kualitas data berjalan otomatis setelah pengumpulan ditutup.', '', ''],
      },
    },
  };
  const t = T[jenis];
  const [baris, label, path] = t.peran[peran];
  return { subjek: t.subjek, paragraf: [t.isi, baris], tautan: label ? { label, path } : null, peranLabel: LABEL_PERAN[peran] };
}

/** Email ringkas saat ukur ulang dijadwalkan atau jadwalnya berubah. Tanpa tautan dan tanpa isi hasil. */
export function isiPemberitahuanJadwal(peran: PeranPenerima, d: DasarTeks, berubah: boolean): IsiEmail {
  return {
    subjek: berubah ? `Jadwal ukur ulang berubah: survei jaringan kerja ${d.perusahaan}` : `Ukur ulang dijadwalkan: survei jaringan kerja ${d.perusahaan}`,
    paragraf: [
      `Ukur ulang survei jaringan kerja ${berubah ? 'kini dijadwalkan' : 'dijadwalkan'} ${fmtTanggal(d.dibuka)} pukul ${jam(d.jamDibuka)} WIB sampai ${fmtTanggal(d.ditutup)} pukul ${jam(d.jamDitutup)} WIB. Hasilnya akan dibandingkan dengan ${d.gelombangLama}.`,
      'Anda akan menerima pengingat sebulan sebelumnya, dua minggu sebelumnya, dan pada hari pengumpulan dibuka.',
    ],
    tautan: null,
    peranLabel: LABEL_PERAN[peran],
  };
}

/** Email ke admin saat pengingat gagal terkirim setelah 3 kali dicoba. */
export function isiPengingatGagal(label: string, tanggal: string, gagal: { nama: string; peran: string }[]): Omit<IsiEmail, 'peranLabel'> {
  return {
    subjek: `Pengingat ukur ulang ${label} gagal terkirim ke ${gagal.length} orang`,
    paragraf: [
      `Pengingat ${label} (${fmtTanggal(tanggal)}) gagal terkirim ke ${gagal.map((g) => `${g.nama} (${g.peran})`).join(', ')}. Sistem sudah mencoba 3 kali.`,
      'Periksa alamat email penerima di Pengguna & peran, lalu tekan Kirim ulang di halaman Ukur ulang.',
    ],
    tautan: { label: 'Buka Ukur ulang', path: '/admin/ukur-ulang' },
  };
}

/** Susun teks polos dan HTML gaya email G1 (sapaan, paragraf, tautan, penutup peran). */
export function susunEmail(nama: string, perusahaan: string, isi: IsiEmail | Omit<IsiEmail, 'peranLabel'>, appUrl: string, escHtml: (s: string) => string) {
  const depan = nama.split(/\s+/)[0] || nama;
  const tautan = isi.tautan ? `${appUrl}${isi.tautan.path}` : null;
  const penutup = 'peranLabel' in isi ? `Anda menerima email ini sebagai ${isi.peranLabel.toLowerCase()} ${perusahaan} di Capture Network.` : `Email ini dikirim otomatis oleh Capture Network untuk ${perusahaan}.`;
  const bagian = [`Halo ${depan},`, ...isi.paragraf, ...(tautan ? [`${isi.tautan!.label}:\n${tautan}`] : []), penutup];
  const text = bagian.join('\n\n');
  const html = bagian
    .map((p) => {
      const h = escHtml(p).replace(/\n/g, '<br>');
      return `<p>${tautan ? h.replace(escHtml(tautan), `<a href="${escHtml(tautan)}">${escHtml(tautan)}</a>`) : h}</p>`;
    })
    .join('');
  return { subjek: isi.subjek, text, html };
}
