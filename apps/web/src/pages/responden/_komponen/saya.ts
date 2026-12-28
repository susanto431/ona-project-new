/** Data responden yang sedang mengisi (GET /api/r/saya), dibagi antarhalaman responden. */
import { ref } from 'vue';
import { ApiError, get } from '@/lib/api';

export type AnswerStatus = 'unanswered' | 'none' | 'picked';
export type Butir = { no: number; code: string; network: string; networkLabel: string; text: string; status: AnswerStatus; count: number };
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

/** Butir pertama yang belum dijawab (1-based); 0 bila semua sudah dijawab. */
export const firstUnanswered = (s: Saya) => s.items.find((i) => i.status === 'unanswered')?.no ?? 0;
export const answeredCount = (s: Saya) => s.items.filter((i) => i.status !== 'unanswered').length;
