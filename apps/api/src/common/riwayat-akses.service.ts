import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gte, isNull } from 'drizzle-orm';
import { DB, type Db } from './db.module';
import { identityAccessEvents, identityAccessSessions, sessions, type TujuanAkses } from '../db/schema';
import type { UserCtx } from './auth/context';
import { notFound } from './errors';
import { wibAt, wibDate } from './time';

/**
 * Jenis kejadian di riwayat akses (E12). Kategori layar:
 * - Membuka data dengan identitas peserta: 'buka', 'buka_berkas', 'buka_catatan'
 * - Membuka tindak lanjut individu (kepala divisi membuka catatan anggota tim, paling banyak sekali sehari per orang): 'buka_tindak_lanjut'
 * - Menyimpan catatan: 'simpan_catatan'
 * - Mengunduh: 'unduh' · Mengekspor: 'ekspor' · Sistem: 'sistem'
 * (Keputusan PO 31 Des: pembukaan tindak lanjut oleh atasan dan penyimpanan catatan punya jenis tersendiri.)
 * (Perubahan akses dan unduh data mentah G1 dibaca dari access_requests/audit_logs oleh modul identitas.)
 */
export type JenisAkses = 'buka' | 'unduh' | 'ekspor' | 'buka_berkas' | 'buka_catatan' | 'buka_tindak_lanjut' | 'simpan_catatan';

export type CatatAkses = {
  jenis: JenisAkses;
  /** Kalimat kejadian untuk admin, tanpa isi data. Contoh: "Membuka data dengan identitas peserta Divisi Produksi". */
  kejadian: string;
  /** Yang dibuka, mis. 'peta', 'daftar_hr', 'berkas:<id>', 'catatan:<id>'. */
  objek?: string;
  /** Lingkup untuk admin, contoh "Divisi Produksi · hanya peserta yang menyetujui" atau "Divisi Produksi · 12 orang". */
  lingkup: string;
  /** Alasan yang ditulis pengguna (null untuk unduhan tanpa alasan → "—" di layar). */
  alasan?: string | null;
  /** Jumlah orang di ekspor/unduhan. */
  jumlahOrang?: number | null;
  /** Teks watermark berkas, mis. "Diekspor oleh Yuni Astuti · 26 Jan 2027 · Rahasia". */
  watermark?: string | null;
  /** Sesi akses (dari bukaSesi) bila kejadian terjadi di dalam sesi. */
  sesiId?: string | null;
  waveId?: string | null;
  /** Rincian tambahan untuk "Lihat rincian", pasangan label → nilai, tanpa isi data. Contoh { Berkas: '.xlsx · 12 baris' }. */
  rincian?: Record<string, string>;
};

/** "Mozilla/5.0 (Macintosh…) Chrome/120…" → "Chrome · macOS". Lokasi tidak dicatat. */
export function labelPerangkat(ua: string | null | undefined): string | null {
  if (!ua) return null;
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : null;
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : null;
  const s = [browser, os].filter(Boolean).join(' · ');
  return s || 'Perangkat lain';
}

/**
 * Penulis riwayat akses data dengan identitas peserta (E12, append-only: database menolak UPDATE/DELETE).
 * Dipakai layar yang membuka data itu (E4 peta, E10 HR, E13 berkas, E14 catatan individu, ekspor/unduhan).
 * companyId, peran, pengguna, IP, perangkat, dan waktu kode email terakhir selalu diambil dari sesi.
 *
 * Contoh (E10, setelah @Roles('hr_manager') @PerluVerifikasiBaru()):
 *   const sesi = await this.riwayat.bukaSesi(ctx, { waveId, lingkup: 'divisi', unitId, tujuan: 'mentoring', alasan,
 *     kejadian: 'Membuka data dengan identitas peserta Divisi Produksi', lingkupLabel: 'Divisi Produksi · hanya peserta yang menyetujui' });
 *   await this.riwayat.catat(ctx, { jenis: 'ekspor', sesiId: sesi.id, kejadian: 'Mengekspor daftar dengan identitas peserta (12 orang, dengan watermark)',
 *     lingkup: 'Divisi Produksi · 12 orang', alasan, jumlahOrang: 12, watermark, rincian: { Berkas: '.xlsx · watermark "…"' } });
 */
@Injectable()
export class RiwayatAksesService {
  constructor(@Inject(DB) private readonly db: Db) {}

  private async sesiLogin(ctx: UserCtx) {
    const [s] = await this.db
      .select({ verifiedAt: sessions.identityVerifiedAt, ua: sessions.userAgent })
      .from(sessions)
      .where(eq(sessions.id, ctx.sessionId))
      .limit(1);
    return s ?? { verifiedAt: null, ua: null };
  }

  /** Tulis satu kejadian. Mengembalikan id baris. */
  async catat(ctx: UserCtx, a: CatatAkses) {
    const s = await this.sesiLogin(ctx);
    const [row] = await this.db
      .insert(identityAccessEvents)
      .values({
        companyId: ctx.companyId!,
        waveId: a.waveId ?? null,
        userId: ctx.userId,
        actorLabel: ctx.userName,
        role: ctx.role,
        accessSessionId: a.sesiId ?? null,
        kind: a.jenis,
        object: a.objek ?? null,
        scopeLabel: a.lingkup,
        reason: a.alasan ?? null,
        rowCount: a.jumlahOrang ?? null,
        watermark: a.watermark ?? null,
        detail: {
          kejadian: a.kejadian,
          verifikasi: 'kode_email',
          kodePada: s.verifiedAt?.toISOString() ?? null,
          perangkat: labelPerangkat(s.ua),
          rincian: a.rincian ?? {},
        },
        ip: ctx.ip,
      })
      .returning({ id: identityAccessEvents.id });
    return row.id;
  }

  /**
   * Catat paling banyak sekali per hari (WIB) per pengguna untuk jenis ini di perusahaan aktif. Dicek sebelum insert,
   * jadi tabel tetap append-only (tidak ada UPDATE/DELETE). Mengembalikan id baris baru, atau null bila hari ini sudah tercatat.
   */
  async catatSekaliSehari(ctx: UserCtx, a: CatatAkses, now = new Date()) {
    const [ada] = await this.db
      .select({ id: identityAccessEvents.id })
      .from(identityAccessEvents)
      .where(
        and(
          eq(identityAccessEvents.companyId, ctx.companyId!),
          eq(identityAccessEvents.userId, ctx.userId),
          eq(identityAccessEvents.kind, a.jenis),
          gte(identityAccessEvents.createdAt, wibAt(wibDate(now), '00:00')),
        ),
      )
      .limit(1);
    if (ada) return null;
    return this.catat(ctx, a);
  }

  /** Kejadian oleh sistem (mis. hitung ulang yang membaca data per orang). Tanpa pengguna. */
  async catatSistem(companyId: string, a: { kejadian: string; lingkup: string; waveId?: string | null; rincian?: Record<string, string> }) {
    const [row] = await this.db
      .insert(identityAccessEvents)
      .values({ companyId, waveId: a.waveId ?? null, actorLabel: 'Sistem', kind: 'sistem', scopeLabel: a.lingkup, detail: { kejadian: a.kejadian, rincian: a.rincian ?? {} } })
      .returning({ id: identityAccessEvents.id });
    return row.id;
  }

  /**
   * Buka sesi akses (E10 langkah 2, E4 "isi keperluan"): simpan lingkup, tujuan, alasan, lalu catat kejadian 'buka'.
   * Sesi lain milik pengguna ini yang masih terbuka diakhiri dulu (satu sesi aktif per pengguna).
   */
  async bukaSesi(
    ctx: UserCtx,
    a: { waveId: string; lingkup: 'perusahaan' | 'divisi'; unitId?: string | null; tujuan: TujuanAkses; alasan: string; kejadian: string; lingkupLabel: string; objek?: string; rincian?: Record<string, string> },
  ) {
    await this.akhiriSemua(ctx, 'diakhiri');
    const s = await this.sesiLogin(ctx);
    const now = new Date();
    const [sesi] = await this.db
      .insert(identityAccessSessions)
      .values({
        companyId: ctx.companyId!, waveId: a.waveId, userId: ctx.userId, role: ctx.role!, sessionId: ctx.sessionId,
        scope: a.lingkup, unitId: a.unitId ?? null, purpose: a.tujuan, reason: a.alasan, verifiedAt: s.verifiedAt ?? now, openedAt: now, lastUsedAt: now, ip: ctx.ip,
      })
      .returning();
    await this.catat(ctx, { jenis: 'buka', sesiId: sesi.id, waveId: a.waveId, kejadian: a.kejadian, lingkup: a.lingkupLabel, alasan: a.alasan, objek: a.objek, rincian: a.rincian });
    return sesi;
  }

  /** Sesi akses yang masih terbuka di sesi masuk ini (null bila tidak ada). Tidak memeriksa 60 menit: itu tugas @PerluVerifikasiBaru. */
  async sesiAktif(ctx: UserCtx) {
    const [s] = await this.db
      .select()
      .from(identityAccessSessions)
      .where(and(eq(identityAccessSessions.companyId, ctx.companyId!), eq(identityAccessSessions.userId, ctx.userId), eq(identityAccessSessions.sessionId, ctx.sessionId), isNull(identityAccessSessions.endedAt)))
      .limit(1);
    return s ?? null;
  }

  /** Tandai sesi akses dipakai (untuk "berakhir otomatis setelah 60 menit tanpa aktivitas"). */
  async sentuhSesi(ctx: UserCtx, sesiId: string) {
    await this.db
      .update(identityAccessSessions)
      .set({ lastUsedAt: new Date() })
      .where(and(eq(identityAccessSessions.id, sesiId), eq(identityAccessSessions.companyId, ctx.companyId!), eq(identityAccessSessions.userId, ctx.userId), isNull(identityAccessSessions.endedAt)));
  }

  /** "Akhiri sesi" (E10) atau berakhir otomatis. Izin kode email 60 menit tidak ikut dicabut. */
  async akhiriSesi(ctx: UserCtx, sesiId: string, cara: 'diakhiri' | 'otomatis' = 'diakhiri') {
    const r = await this.db
      .update(identityAccessSessions)
      .set({ endedAt: new Date(), endKind: cara })
      .where(and(eq(identityAccessSessions.id, sesiId), eq(identityAccessSessions.companyId, ctx.companyId!), eq(identityAccessSessions.userId, ctx.userId), isNull(identityAccessSessions.endedAt)))
      .returning({ id: identityAccessSessions.id });
    if (!r.length) throw notFound('Sesi data dengan identitas peserta tidak ditemukan atau sudah berakhir.');
  }

  private async akhiriSemua(ctx: UserCtx, cara: 'diakhiri' | 'otomatis') {
    await this.db
      .update(identityAccessSessions)
      .set({ endedAt: new Date(), endKind: cara })
      .where(and(eq(identityAccessSessions.companyId, ctx.companyId!), eq(identityAccessSessions.userId, ctx.userId), isNull(identityAccessSessions.endedAt)));
  }
}
