/**
 * Kalimat pengantar survei (MVP-A4 langkah 3, disetujui 28 Des 2026): ditulis admin perusahaan per gelombang.
 * Kosong = teks bawaan. Bagian keamanan/privasi (sapaan, tautan pribadi, batas waktu, kalimat privasi) selalu
 * ditambahkan otomatis oleh pembuat pesan dan tidak bisa diubah admin.
 */
import { adaTautan } from '../modules/pemantauan/hitung';

/** Batas karakter per isian; null = tanpa batas (pesan pembuka undangan & pengingat, keputusan PO 28 Des 2026). */
export const BATAS_PENGANTAR: Record<'undangan' | 'pengingat' | 'halaman' | 'nama' | 'jabatan', number | null> = { undangan: null, pengingat: null, halaman: 1000, nama: 80, jabatan: 80 };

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
    .replace(/[\p{Cf}\u00AD]/gu, '')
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

/** Huruf Kiril/Yunani yang tampak sama dengan huruf Latin (untuk pemeriksaan kata terlarang). */
const MIRIP: Record<string, string> = { а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', ј: 'j', ѕ: 's', н: 'h', м: 'm', т: 't', к: 'k', в: 'b', ο: 'o', ν: 'v', α: 'a', ι: 'i', ε: 'e', μ: 'm', η: 'n' };
/** Teks untuk pemeriksaan: NFKC, tanpa karakter format tak terlihat (soft hyphen, zero-width), huruf mirip diganti Latin. */
export const polos = (v: string) =>
  v
    .normalize('NFKC')
    .replace(/[\p{Cf}\u00AD]/gu, '')
    .toLowerCase()
    .replace(/./gu, (c) => MIRIP[c] ?? c);

/** Galat isi kalimat pengantar, atau null bila boleh. */
export function salahPengantar(v: string | null): string | null {
  if (!v) return null;
  if (adaTautan(v.normalize('NFKC').replace(/[\p{Cf}\u00AD]/gu, ''))) return PESAN_PENGANTAR_TAUTAN;
  if (/anonim|anonym/i.test(polos(v))) return PESAN_PENGANTAR_ANONIM;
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
