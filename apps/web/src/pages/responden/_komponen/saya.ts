/** Data responden yang sedang mengisi (GET /api/r/saya), dibagi antarhalaman responden. */
import { ref } from 'vue';
import { ApiError, get } from '@/lib/api';

export type AnswerStatus = 'unanswered' | 'none' | 'picked';
export type Jenis = 'rekan' | 'ya_tidak' | 'divisi' | 'teks';
export type Butir = {
  no: number; code: string; network: string; networkLabel: string; text: string; status: AnswerStatus; count: number;
  /** A3b: jenis jawaban; lanjutan membawa syarat munculnya; teks tidak wajib. */
  kind: Jenis; showIf: { code: string; jawab: 'ya' | 'tidak' } | null; wajib: boolean; nilai: 'ya' | 'tidak' | null;
};
export type Person = { id: string; code: string; name: string; position: string; department: string | null; division: string | null; branch: string | null };
export type Saya = {
  firstName: string;
  fullName: string;
  code: string | null;
  division: string | null;
  department: string | null;
  branch: string | null;
  companyName: string;
  wave: { name: string; status: 'draft' | 'scheduled' | 'running' | 'closed' | 'cancelled'; startsAt: string | null; endsAt: string | null; closedAt: string | null };
  estimatedMinutes: number;
  /** Perkiraan tanpa pertanyaan lanjutan (bila semua lanjutan dilewati). */
  estimatedMinutesMin?: number;
  /** Kata pengantar dari admin perusahaan; paragraf kosong = kalimat bawaan. */
  pengantar: { paragraf: string[]; nama: string | null; jabatan: string | null };
  itemCount: number;
  pickLimit: number;
  consent: 'none' | 'agreed' | 'declined' | 'withdrawn';
  consentAt: string | null;
  consentVersion: string;
  consentText: string[];
  status: 'not_started' | 'partial' | 'complete' | 'declined';
  stepsDone: number;
  submittedAt: string | null;
  /** MVP-B4f: perubahan terakhir setelah kirim; waktu kirim terakhir bila status turun lagi ke Sebagian. */
  answersChangedAt: string | null;
  pernahTerkirimAt: string | null;
  items: Butir[];
  reissued: boolean;
  privacy: string;
  /** Peran yang boleh membuka data dengan identitas peserta, dari pengaturan akses perusahaan. */
  viewers: string[];
  admin: { name: string; department: string | null } | null;
  partnerAnalysts: string[];
  channel: 'email' | 'whatsapp' | 'account';
  hasEmail: boolean;
  account: { mustChangePassword: boolean } | null;
  /** US-64: peran yang ditambahkan sesudah Anda mengisi dan meminta persetujuan. */
  permintaanAkses: { id: string; peran: string; alasan: string; keputusan: 'setuju' | 'tolak' | null; diajukan: string }[];
};

const saya = ref<Saya | null>(null);
/** Waktu simpan otomatis terakhir (tetap tampil saat pindah pertanyaan). */
export const lastSaved = ref<Date | null>(null);
const loading = ref(false);
const error = ref<string | null>(null);
/** 401: sesi pengisian tidak ada / berakhir / tautan diganti. */
const noSession = ref<string | null>(null);

export function useSaya() {
  async function load() {
    loading.value = true;
    error.value = null;
    try {
      saya.value = await get<Saya>('/r/saya');
      noSession.value = null;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        saya.value = null;
        noSession.value = e.message;
      } else error.value = (e as Error).message;
    } finally {
      loading.value = false;
    }
    return saya.value;
  }
  function clear() {
    saya.value = null;
  }
  return { saya, loading, error, noSession, load, clear };
}

/** Butir yang tampil bagi responden: pertanyaan lanjutan hanya bila jawaban pintunya sesuai. */
export function terlihat(s: Saya) {
  const nilai = new Map(s.items.map((i) => [i.code, i.nilai]));
  return s.items.filter((i) => !i.showIf || nilai.get(i.showIf.code) === i.showIf.jawab);
}
const wajibTerlihat = (s: Saya) => terlihat(s).filter((i) => i.wajib !== false);
/** Butir wajib pertama yang belum dijawab (nomor urut kuesioner); 0 bila semua sudah dijawab. */
export const firstUnanswered = (s: Saya) => wajibTerlihat(s).find((i) => i.status === 'unanswered')?.no ?? 0;
export const answeredCount = (s: Saya) => wajibTerlihat(s).filter((i) => i.status !== 'unanswered').length;
export const totalWajib = (s: Saya) => wajibTerlihat(s).length;
/**
 * Kalimat beban yang sama di sambutan responden dan pratinjau admin:
 * "9 pertanyaan (bisa bertambah 3 sesuai jawaban), ±8–12 menit".
 */
export function ringkasBeban(s: Saya) {
  const tambah = s.items.length - s.itemCount;
  const min = Math.min(s.estimatedMinutesMin ?? s.estimatedMinutes, s.estimatedMinutes);
  const menit = min < s.estimatedMinutes ? `±${min}–${s.estimatedMinutes} menit` : `±${s.estimatedMinutes} menit`;
  return `${s.itemCount} pertanyaan${tambah > 0 ? ` (bisa bertambah ${tambah} sesuai jawaban)` : ''}, ${menit}`;
}
/** Nomor tampil (1-based) dan jumlah pertanyaan yang tampil, untuk "Pertanyaan x dari y". */
export function posisi(s: Saya, no: number) {
  const t = terlihat(s);
  return { ke: Math.max(1, t.findIndex((i) => i.no === no) + 1), dari: t.length };
}
/** Butir tampil sesudah/sebelum nomor `no`; null bila tidak ada. */
export const berikut = (s: Saya, no: number) => terlihat(s).find((i) => i.no > no) ?? null;
export const sebelum = (s: Saya, no: number) => [...terlihat(s)].reverse().find((i) => i.no < no) ?? null;

/** Label status singkat di menu dan daftar periksa, sesuai jenis jawaban. */
export function statusButir(i: Butir): { text: string; pill: string } {
  const kind = i.kind ?? 'rekan';
  if (kind === 'ya_tidak') return i.nilai ? { text: i.nilai === 'ya' ? 'Ya' : 'Tidak', pill: 'pill pill-neutral' } : { text: 'Belum', pill: 'pill pill-warn' };
  if (kind === 'divisi') {
    if (i.status === 'picked') return { text: `${i.count} divisi`, pill: 'pill pill-neutral' };
    if (i.status === 'none') return { text: 'Tidak ada', pill: 'pill pill-neutral' };
    return i.wajib === false ? { text: 'Boleh kosong', pill: 'pill pill-neutral' } : { text: 'Belum', pill: 'pill pill-warn' };
  }
  if (kind === 'teks') {
    if (i.status === 'picked') return { text: 'Terisi', pill: 'pill pill-neutral' };
    return { text: i.status === 'none' ? 'Dilewati' : 'Boleh kosong', pill: 'pill pill-neutral' };
  }
  if (i.status === 'picked') return { text: `${i.count} rekan`, pill: 'pill pill-neutral' };
  if (i.status === 'none') return { text: 'Tidak ada', pill: 'pill pill-neutral' };
  return { text: 'Belum', pill: 'pill pill-warn' };
}

/**
 * MVP-B4f: perbarui status setelah simpan jawaban. Bila jawaban yang sudah terkirim jadi tidak lengkap,
 * status kembali Sebagian dan waktu kirimnya diingat untuk kotak "belum terkirim lagi".
 */
export function tandaiStatus(s: Saya, next: Saya['status'], changedAt?: string | null) {
  if (s.status === 'complete' && next !== 'complete') {
    s.pernahTerkirimAt = s.submittedAt;
    s.submittedAt = null;
  }
  if (next === 'complete') s.pernahTerkirimAt = null;
  if (changedAt !== undefined) s.answersChangedAt = changedAt;
  s.status = next;
}
