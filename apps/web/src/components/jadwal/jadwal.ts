/** MVP-A4c · tipe dan teks bersama untuk jendela Ubah jadwal dan Hapus jadwal (US-72, US-73). */
import { fmtYmd, hm } from '@/pages/admin/_komponen/useLoad';

export type AturanJadwal = { majukanTutup: boolean; hapusSaatBerjalan: boolean; emailBawaan: boolean };

export type KondisiJadwal = {
  status: 'draft' | 'scheduled' | 'running' | 'closed' | 'cancelled';
  ukurUlang: boolean;
  mulai: string | null;
  tutup: string | null;
  tutupPalingCepat: string;
  hariIni: string;
  aturan: AturanJadwal;
  aturanTerpisah: boolean;
  angka: null | {
    diundang: number;
    mulaiMengisi: number;
    selesai: number;
    belumSelesai: number;
    akun: number;
    undanganTerkirim: number;
    kanalBelumSelesai: { email: number; whatsapp: number; akun: number };
  };
  bisaUbah: boolean;
  bisaHapus: boolean;
  alasanTidakBisaHapus: null | 'sudah_diisi' | 'aturan';
  /** US-75 (MVP-A4e): hanya untuk pengumpulan yang sudah ditutup. */
  bukaKembali: null | {
    boleh: boolean;
    alasan: null | 'sudah_terbit';
    /** D1: lewat 14 hari sejak ditutup, alasan wajib. */
    perluAlasan: boolean;
    ditutupPada: string | null;
    batas: string | null;
    /** D3: tanggal tutup baru paling lama 30 hari dari hari ini. */
    tutupPalingLama: string;
    terbitPada: string | null;
  };
};

export type HasilKirimUbah = { email: number; emailGagal: number; emailBaruSaja: number; whatsapp: number; whatsappSudahHariIni: number; akun: { id: string }[] };
export type HasilUbah = { mulai: string; tutup: string; tutupLama: string; maju: boolean | null; dibukaKembali?: boolean; pemberitahuan: HasilKirimUbah | null };
export type HasilHapus = { dihapus: true; dariBerjalan: boolean; gelombangBaru: string; pemberitahuan: { email: number; emailGagal: number; whatsapp: number; akun: number } | null };

const TZ = 'Asia/Jakarta';
/** "2027-01-05" (tanggal WIB) dari sebuah instan. */
export const wibTgl = (iso: string | Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
/** "08:00" (jam WIB) dari sebuah instan. */
export const wibJam = (iso: string | Date) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
/** Instan (ms) dari tanggal + jam WIB; NaN bila belum lengkap. */
export const keInstan = (tgl: string, jam: string) => (/^\d{4}-\d{2}-\d{2}$/.test(tgl) && /^\d{2}:\d{2}$/.test(jam) ? Date.parse(`${tgl}T${jam}:00+07:00`) : NaN);
/** "Senin, 5 Jan 2027, 08.00" */
export const teksWaktu = (iso: string | Date | null | undefined) => (iso ? `${fmtYmd(wibTgl(iso))}, ${hm(wibJam(iso))}` : 'N/A');
/** Selisih hari kalender inklusif. */
export const jumlahHari = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000) + 1;

export function pesanUbah(r: HasilUbah): string {
  if (r.maju === null) return `Survei dibuka ${teksWaktu(r.mulai)} WIB. Undangan terkirim otomatis saat itu.`;
  const p = r.pemberitahuan;
  let s = r.dibukaKembali ? `Pengumpulan dibuka kembali sampai ${teksWaktu(r.tutup)} WIB.` : `Pengumpulan ditutup ${teksWaktu(r.tutup)} WIB.`;
  if (!p) return `${s} Tanpa pemberitahuan ke peserta.`;
  s += ` ${p.email} email terkirim.`;
  if (p.emailGagal) s += ` ${p.emailGagal} email gagal terkirim; coba kirim lagi nanti dari Pemantauan.`;
  if (p.emailBaruSaja) s += ` ${p.emailBaruSaja} orang tidak dikirimi email lagi karena baru menerima email dalam 2 jam terakhir.`;
  if (p.whatsapp) s += ` ${p.whatsapp} orang masuk antrean WhatsApp.`;
  if (p.akun.length) s += ` ${p.akun.length} pemilik akun perlu Anda beri tahu langsung.`;
  return s;
}

export function pesanHapus(r: HasilHapus): string {
  const tetap = 'Data pegawai, kuesioner, dan kalimat pengantar tetap tersimpan. Atur tanggal baru lalu jadwalkan lagi.';
  if (!r.dariBerjalan) return `Survei tidak dibuka dan tidak ada undangan yang terkirim. ${tetap}`;
  const p = r.pemberitahuan;
  let s = 'Survei tertutup untuk peserta.';
  if (p) {
    s = `Survei tertutup untuk peserta dan ${p.email} peserta diberi tahu lewat email bahwa survei ditunda.`;
    if (p.emailGagal) s += ` ${p.emailGagal} email gagal terkirim.`;
    if (p.whatsapp + p.akun) s += ` ${p.whatsapp + p.akun} peserta lewat WhatsApp dan akun perlu Anda beri tahu langsung.`;
  }
  return `${s} ${tetap}`;
}
