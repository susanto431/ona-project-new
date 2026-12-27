/**
 * Kalimat pengantar survei (MVP-A4 langkah 3, disetujui 28 Des 2026): ditulis admin perusahaan per gelombang.
 * Kosong = teks bawaan. Bagian keamanan/privasi (sapaan, tautan pribadi, batas waktu, kalimat privasi) selalu
 * ditambahkan otomatis oleh pembuat pesan dan tidak bisa diubah admin.
 */
import { adaTautan } from '../modules/pemantauan/hitung';

export const BATAS_PENGANTAR = { undangan: 600, pengingat: 600, halaman: 1000, nama: 80, jabatan: 80 } as const;

export const pembukaUndanganBawaan = (perusahaan: string) =>
  `${perusahaan} mengajak Anda mengisi survei singkat tentang dengan siapa Anda bekerja sama, berbagi informasi, dan meminta saran.`;
export const pembukaPengingatBawaan = (perusahaan: string) => `Survei jaringan kerja ${perusahaan} belum selesai Anda isi.`;
export const pengantarHalamanBawaan = (perusahaan: string) =>
  `${perusahaan} mengajak Anda mengisi survei singkat tentang siapa rekan kerja Anda sehari-hari.`;

/** Isian pengantar sebuah gelombang (kolom tabel waves). */
export type Pengantar = {
  endsAt: Date | null;
  inviteIntro?: string | null;
  reminderIntro?: string | null;
  surveyIntro?: string | null;
  signerName?: string | null;
  signerTitle?: string | null;
  /** Perkiraan waktu isi dari kuesioner (menit). */
  menit?: number | null;
};

/** Teks polos rapi: tanpa karakter kontrol, spasi di ujung baris dibuang, paling banyak satu baris kosong berturut-turut. */
export function rapikanPengantar(v: string | null | undefined): string | null {
  const t = (v ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁠-⁤﻿]/g, '')
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return t || null;
}

/** Paragraf (dipisah baris kosong). */
export const paragrafPengantar = (v: string | null | undefined) =>
  (v ?? '')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

export const PESAN_PENGANTAR_TAUTAN = 'Hapus tautan atau alamat web. Tautan pribadi responden sudah ditambahkan otomatis. Bila bukan tautan, beri spasi setelah titik.';
export const PESAN_PENGANTAR_ANONIM =
  'Survei ini tidak anonim: tim analis melihat nama. Ganti misalnya dengan "nama Anda tidak tampil di laporan untuk manajemen".';

/** Galat isi kalimat pengantar, atau null bila boleh. */
export function salahPengantar(v: string | null): string | null {
  if (!v) return null;
  if (adaTautan(v)) return PESAN_PENGANTAR_TAUTAN;
  if (/anonim/i.test(v)) return PESAN_PENGANTAR_ANONIM;
  return null;
}

/** Baris penanda tangan untuk email ("Salam,\nNama\nJabatan, Perusahaan") atau null. */
export function salamEmail(p: Pengantar, perusahaan: string) {
  const nama = p.signerName?.trim();
  if (!nama) return null;
  const jabatan = p.signerTitle?.trim();
  return `Salam,\n${nama}\n${jabatan ? `${jabatan}, ${perusahaan}` : perusahaan}`;
}
/** Penanda tangan satu baris untuk WhatsApp. */
export function salamWa(p: Pengantar) {
  const nama = p.signerName?.trim();
  if (!nama) return null;
  const jabatan = p.signerTitle?.trim();
  return jabatan ? `${nama}, ${jabatan}` : nama;
}
