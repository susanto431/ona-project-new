import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { DB, type Db } from '../../common/db.module';
import { analysisRuns, dispatches, employees, respondents, resultVersions, waves } from '../../db/schema';
import { aturanDari } from '../../common/aturan-jadwal';
import { WaveService, effectiveStatus, type Wave } from '../../common/wave.service';
import { AuditService } from '../../common/audit.service';
import { MailService } from '../../common/mail.service';
import type { UserCtx } from '../../common/auth/context';
import { badRequest, conflict } from '../../common/errors';
import { addDays, daysBetween, wibAt, wibDate } from '../../common/time';
import { InvitationService } from '../persiapan/invitation.service';
import { PemantauanService, fmtTutup } from './pemantauan.service';


/** Batas waktu dibuka yang sedikit lewat (sama dengan A4): mengetik jam yang baru saja lewat masih diterima. */
const TENGGANG_MULAI_MENIT = 15;
const JAM_TUTUP_PALING_CEPAT = '17:00';
const MAKS_HARI = 60;
/** Keputusan D1 (1 Jan 2027): lewat 14 hari sejak ditutup tetap bisa dibuka kembali, tetapi alasan tertulis wajib. */
const BUKA_KEMBALI_HARI = 14;
/** Keputusan D3 (1 Jan 2027): saat membuka kembali, tanggal tutup baru paling lama 30 hari dari hari ini. */
const BUKA_KEMBALI_MAKS_HARI = 30;

export type UbahJadwalInput = { startDate?: string; startTime?: string; endDate: string; endTime: string; beriTahu?: boolean; alasan?: string };
export type HapusJadwalInput = { alasan: string; beriTahu?: boolean };

const salah = (fields: Record<string, string>) => badRequest('validation', 'Periksa isian yang ditandai.', { fields });

/**
 * US-72 ubah jadwal dan US-73 hapus jadwal oleh admin perusahaan (MVP-A4c, keputusan PO 31 Des 2026 K1–K5, A1–A3).
 * Draf tetap diubah lewat formulir A4 (PUT admin/jadwal). Di sini: survei terjadwal dan berjalan.
 */
@Injectable()
export class UbahJadwalService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly waves: WaveService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly invitations: InvitationService,
    private readonly pemantauan: PemantauanService,
  ) {}

  private async angka(companyId: string, waveId: string) {
    const rows = (await this.db
      .select({ status: respondents.status, kanal: respondents.channel, mulai: sql<number>`count(*) filter (where ${respondents.stepsDone} > 0)::int`, n: sql<number>`count(*)::int` })
      .from(respondents)
      .where(and(eq(respondents.companyId, companyId), eq(respondents.waveId, waveId)))
      .groupBy(respondents.status, respondents.channel)) as { status: string; kanal: 'email' | 'whatsapp' | 'account'; mulai: number; n: number }[];
    const jumlah = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).reduce((a, r) => a + r.n, 0);
    const belum = (r: (typeof rows)[number]) => r.status === 'not_started' || r.status === 'partial';
    const [u] = (await this.db
      .select({ n: sql<number>`count(distinct ${dispatches.respondentId})::int` })
      .from(dispatches)
      .where(and(eq(dispatches.companyId, companyId), eq(dispatches.waveId, waveId), eq(dispatches.kind, 'invitation'), inArray(dispatches.status, ['sent', 'marked_sent'])))) as {
      n: number;
    }[];
    return {
      diundang: jumlah((r) => r.status !== 'declined'),
      mulaiMengisi: jumlah((r) => r.status === 'partial' || r.status === 'complete') + rows.filter((r) => r.status === 'not_started' || r.status === 'declined').reduce((a, r) => a + r.mulai, 0),
      selesai: jumlah((r) => r.status === 'complete'),
      belumSelesai: jumlah(belum),
      akun: jumlah((r) => r.kanal === 'account'),
      undanganTerkirim: u?.n ?? 0,
      kanalBelumSelesai: {
        email: jumlah((r) => belum(r) && r.kanal === 'email'),
        whatsapp: jumlah((r) => belum(r) && r.kanal === 'whatsapp'),
        akun: jumlah((r) => belum(r) && r.kanal === 'account'),
      },
    };
  }

  /** Paling cepat besok pukul 17.00 WIB (K3). Menutup hari ini lewat Tutup pengumpulan di Pemantauan. */
  private palingCepat(now = new Date()) {
    return wibAt(addDays(wibDate(now), 1), JAM_TUTUP_PALING_CEPAT);
  }

  /**
   * US-75 (MVP-A4e, keputusan B1, D1–D3): pengumpulan yang sudah ditutup boleh dibuka kembali lewat Ubah jadwal selama
   * hasilnya belum diterbitkan ke manajemen (ada versi terbit yang belum ditarik; D2). Lewat 14 hari sejak ditutup tetap
   * boleh, tetapi admin wajib menulis alasan (D1). Tanggal tutup baru paling lama 30 hari dari hari ini (D3).
   */
  private async bukaKembali(companyId: string, w: Wave, now = new Date()) {
    if (w.status !== 'closed') return null;
    const ditutupPada = w.closedAt ?? w.endsAt ?? null;
    const batas = ditutupPada ? new Date(ditutupPada.getTime() + BUKA_KEMBALI_HARI * 86400_000) : null;
    const [v] = await this.db
      .select({ terbitPada: resultVersions.publishedAt })
      .from(resultVersions)
      .where(and(eq(resultVersions.companyId, companyId), eq(resultVersions.waveId, w.id), isNotNull(resultVersions.publishedAt), isNull(resultVersions.withdrawnAt)))
      .orderBy(asc(resultVersions.publishedAt))
      .limit(1);
    const alasan: 'sudah_terbit' | null = v ? 'sudah_terbit' : null;
    const perluAlasan = !batas || now > batas;
    const tutupPalingLama = wibAt(addDays(wibDate(now), BUKA_KEMBALI_MAKS_HARI), '23:59');
    return { boleh: !alasan, alasan, perluAlasan, ditutupPada, batas, tutupPalingLama, terbitPada: v?.terbitPada ?? null };
  }

  // ---------------------------------------------------------------- GET kondisi

  async kondisi(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const w = await this.waves.current(companyId);
    const aturan = aturanDari(w);
    const a = w.status === 'scheduled' || w.status === 'running' || w.status === 'closed' ? await this.angka(companyId, w.id) : null;
    const bk = await this.bukaKembali(companyId, w);
    let alasanTidakBisaHapus: string | null = null;
    if (w.status === 'running' && a) {
      if (a.mulaiMengisi > 0) alasanTidakBisaHapus = 'sudah_diisi';
      else if (!aturan.hapusSaatBerjalan) alasanTidakBisaHapus = 'aturan';
    }
    return {
      status: w.status,
      ukurUlang: !!w.previousWaveId,
      mulai: w.startsAt,
      tutup: w.endsAt,
      tutupPalingCepat: this.palingCepat(),
      hariIni: wibDate(new Date()),
      aturan,
      aturanTerpisah: !!w.scheduleRules,
      angka: a,
      bisaUbah: w.status === 'scheduled' || w.status === 'running' || !!bk?.boleh,
      bisaHapus: w.status === 'scheduled' || (w.status === 'running' && !alasanTidakBisaHapus),
      alasanTidakBisaHapus,
      bukaKembali: bk,
    };
  }

  // ---------------------------------------------------------------- US-72 ubah

  async ubah(ctx: UserCtx, input: UbahJadwalInput) {
    const companyId = ctx.companyId!;
    const w = await this.waves.current(companyId);
    if (w.status === 'draft') throw conflict('not_scheduled', 'Survei belum dijadwalkan. Ubah tanggalnya di bagian Jadwal lalu simpan.');
    if (w.status !== 'scheduled' && w.status !== 'running' && w.status !== 'closed') throw conflict('wave_closed', 'Pengumpulan sudah ditutup. Jadwal tidak bisa diubah.');
    const now = new Date();
    // US-75: menyimpan tanggal tutup baru untuk pengumpulan yang sudah ditutup membuka kembali pengumpulan.
    const ditutup = w.status === 'closed';
    const bk = ditutup ? (await this.bukaKembali(companyId, w, now))! : null;
    if (bk?.alasan === 'sudah_terbit')
      throw conflict('sudah_terbit', 'Hasil survei ini sudah diterbitkan ke manajemen, jadi pengumpulan tidak bisa dibuka kembali. Tim analis perlu menarik versinya dulu, atau gunakan Ukur ulang.');
    const alasanBuka = bk?.perluAlasan ? input.alasan?.trim() || '' : null;
    const aturan = aturanDari(w);
    // Tanggal dibuka terkunci saat berjalan maupun sesudah ditutup.
    const berjalan = w.status === 'running' || ditutup;
    const endsAt = wibAt(input.endDate, input.endTime);
    const fields: Record<string, string> = {};
    let startsAt = w.startsAt!;
    if (!berjalan) {
      if (!input.startDate || !input.startTime) fields.startDate = 'Isi tanggal dibuka.';
      else {
        startsAt = wibAt(input.startDate, input.startTime);
        if (isNaN(startsAt.getTime())) fields.startDate = 'Isi tanggal dibuka.';
        else if (startsAt.getTime() < now.getTime() - TENGGANG_MULAI_MENIT * 60_000) fields.startDate = `Waktu dibuka tidak boleh sebelum sekarang (${wibDate(now)}).`;
      }
    } else if (input.startDate && input.startTime && wibAt(input.startDate, input.startTime).getTime() !== startsAt.getTime()) {
      fields.startDate = 'Tanggal dibuka tidak bisa diubah karena survei sudah dibuka.';
    }
    if (isNaN(endsAt.getTime())) fields.endDate = 'Isi tanggal ditutup.';
    else if (!fields.startDate) {
      const tutupLama = w.endsAt!;
      if (endsAt <= startsAt) fields.endDate = 'Tanggal tutup harus sesudah tanggal dibuka.';
      else if (bk && endsAt > bk.tutupPalingLama)
        fields.endDate = `Saat membuka kembali, tanggal tutup paling lama ${BUKA_KEMBALI_MAKS_HARI} hari dari hari ini, sampai ${fmtTutup(bk.tutupPalingLama).split(' pukul')[0]}.`;
      else if (!bk && daysBetween(wibDate(startsAt), input.endDate) + 1 > MAKS_HARI) fields.endDate = `Rentang pengumpulan paling lama ${MAKS_HARI} hari.`;
      else if (berjalan && !ditutup && endsAt < tutupLama && !aturan.majukanTutup) fields.endDate = 'Aturan ukur ulang ini tidak mengizinkan tanggal tutup dimajukan.';
      else if (berjalan && endsAt < this.palingCepat(now)) {
        fields.endDate = `Paling cepat besok, ${fmtTutup(this.palingCepat(now))}. Untuk menutup hari ini, pakai Tutup pengumpulan di Pemantauan.`;
      }
    }
    if (alasanBuka === '') fields.alasan = `Alasan wajib diisi karena pengumpulan sudah ditutup lebih dari ${BUKA_KEMBALI_HARI} hari.`;
    if (Object.keys(fields).length) throw salah(fields);
    const lama = { mulai: w.startsAt, tutup: w.endsAt };
    // Sudah ditutup (mis. ditutup manual lebih awal): memilih tanggal tutup lama tetap membuka kembali, jadi bukan "belum berubah".
    if (!ditutup && lama.mulai?.getTime() === startsAt.getTime() && lama.tutup?.getTime() === endsAt.getTime()) {
      throw salah({ endDate: 'Tanggal belum berubah.' });
    }

    await this.db.transaction(async (tx) => {
      const [cur] = await tx.select().from(waves).where(and(eq(waves.id, w.id), eq(waves.companyId, companyId))).for('update');
      const eff = cur ? effectiveStatus(cur) : null;
      // Status berubah sejak diperiksa (mis. survei baru saja dibuka): minta admin memuat ulang.
      if (eff !== w.status) throw conflict('status_berubah', 'Status survei baru saja berubah. Muat ulang halaman lalu coba lagi.');
      await tx
        .update(waves)
        .set(ditutup ? { status: 'running', endsAt, closedAt: null, closedBy: null, closeNote: null } : berjalan ? { endsAt } : { startsAt, endsAt, scheduleSavedAt: now })
        .where(eq(waves.id, w.id));
      // Dibuka kembali: hitungan yang masih antre memakai data yang belum lengkap, jadi dibuang. Hitungan baru masuk antrean saat ditutup lagi.
      if (ditutup) await tx.delete(analysisRuns).where(and(eq(analysisRuns.waveId, w.id), eq(analysisRuns.companyId, companyId), eq(analysisRuns.status, 'antre')));
    });
    const maju = ditutup ? false : berjalan ? endsAt < lama.tutup! : null;
    await this.audit.log(ctx, ditutup ? 'buka_kembali_pengumpulan' : 'ubah_jadwal', {
      type: 'wave',
      id: w.id,
      old: ditutup ? { mulai: lama.mulai, tutup: lama.tutup, status: 'closed', ditutupPada: w.closedAt, ditutupOleh: w.closedBy, catatanTutup: w.closeNote } : { mulai: lama.mulai, tutup: lama.tutup },
      new: { mulai: startsAt, tutup: endsAt, status: w.status, beriTahu: berjalan ? !!input.beriTahu : null, ...(alasanBuka ? { alasan: alasanBuka } : {}) },
    });

    // Survei terjadwal yang tanggal dibukanya kini sudah tiba: kirim undangannya sekarang.
    if (!berjalan && startsAt.getTime() <= Date.now()) await this.invitations.sendDueInvitations(w.id).catch(() => null);

    let pemberitahuan: Awaited<ReturnType<PemantauanService['sendMany']>> | null = null;
    if (berjalan && input.beriTahu) {
      const list = await this.db
        .select({ id: respondents.id, nama: employees.name, kanal: respondents.channel })
        .from(respondents)
        .innerJoin(employees, eq(employees.id, respondents.employeeId))
        .where(and(eq(respondents.companyId, companyId), eq(respondents.waveId, w.id), inArray(respondents.status, ['not_started', 'partial'])))
        .orderBy(asc(employees.name));
      const catatan = ditutup
        ? `Pengumpulan dibuka kembali sampai ${fmtTutup(endsAt)}.`
        : maju
          ? `Pengumpulan ditutup lebih awal, pada ${fmtTutup(endsAt)}.`
          : `Pengumpulan diperpanjang sampai ${fmtTutup(endsAt)}.`;
      pemberitahuan = await this.pemantauan.sendMany(list, 'reminder', ctx.userId, catatan, true, { emailSejak: new Date(Date.now() - 2 * 3600_000) });
    }
    const company = await this.waves.company(companyId);
    const teksLama = berjalan ? fmtTutup(lama.tutup) : `${fmtTutup(lama.mulai)} sampai ${fmtTutup(lama.tutup)}`;
    const teksBaru = berjalan ? fmtTutup(endsAt) : `${fmtTutup(startsAt)} sampai ${fmtTutup(endsAt)}`;
    for (const a of await this.pemantauan.analysts(companyId)) {
      await this.mail
        .send({
          companyId,
          to: a.email,
          subject: ditutup ? `Pengumpulan ${company.name} dibuka kembali` : `Jadwal pengumpulan ${company.name} diubah`,
          text: ditutup
            ? `Halo ${a.name},\n\n${ctx.userName} membuka kembali pengumpulan survei jaringan kerja ${company.name} yang ditutup ${fmtTutup(w.closedAt ?? lama.tutup)}. Pengumpulan kini ditutup ${teksBaru}.${alasanBuka ? `\n\nAlasan: "${alasanBuka}"` : ''}\n\nUji kualitas dan perhitungan dijalankan ulang setelah pengumpulan ditutup lagi.\n\nPesan ini dikirim otomatis oleh Capture Network.`
            : `Halo ${a.name},\n\n${ctx.userName} mengubah jadwal ${berjalan ? 'tutup ' : ''}pengumpulan survei jaringan kerja ${company.name} dari ${teksLama} menjadi ${teksBaru}.\n\nPesan ini dikirim otomatis oleh Capture Network.`,
        })
        .catch(() => null);
    }
    return { mulai: startsAt, tutup: endsAt, tutupLama: lama.tutup, maju, dibukaKembali: ditutup, pemberitahuan };
  }

  // ---------------------------------------------------------------- US-73 hapus

  async hapus(ctx: UserCtx, input: HapusJadwalInput) {
    const companyId = ctx.companyId!;
    const alasan = input.alasan.trim();
    if (!alasan) throw salah({ alasan: 'Alasan menghapus wajib diisi.' });
    const w = await this.waves.current(companyId);
    if (w.status === 'draft') throw conflict('not_scheduled', 'Survei belum dijadwalkan. Tidak ada jadwal yang bisa dihapus.');
    if (w.status !== 'scheduled' && w.status !== 'running') throw conflict('wave_closed', 'Pengumpulan sudah ditutup. Jadwal tidak bisa dihapus.');
    const aturan = aturanDari(w);
    const berjalan = w.status === 'running';
    if (berjalan) {
      const a = await this.angka(companyId, w.id);
      if (a.mulaiMengisi > 0) {
        throw conflict('sudah_diisi', `${a.mulaiMengisi} peserta sudah mulai mengisi dan ${a.selesai} sudah mengirim jawaban. Jadwal yang sudah diisi peserta tidak bisa dihapus agar jawaban mereka tidak hilang.`, {
          mulaiMengisi: a.mulaiMengisi,
          selesai: a.selesai,
        });
      }
      if (!aturan.hapusSaatBerjalan) throw conflict('aturan', 'Aturan ukur ulang ini tidak mengizinkan jadwal dihapus saat survei berjalan.');
    }

    // Penerima email "survei ditunda" (A1): yang undangannya sudah sampai. Dicatat sebelum akses dicabut.
    const sudahDiundang = berjalan
      ? await this.db
          .selectDistinct({ id: respondents.id, nama: employees.name, email: employees.email, kanal: respondents.channel })
          .from(dispatches)
          .innerJoin(respondents, eq(respondents.id, dispatches.respondentId))
          .innerJoin(employees, eq(employees.id, respondents.employeeId))
          .where(and(eq(dispatches.companyId, companyId), eq(dispatches.waveId, w.id), eq(dispatches.kind, 'invitation'), inArray(dispatches.status, ['sent', 'marked_sent'])))
      : [];

    const gelombangBaru = await this.invitations.kembaliKeDraf(ctx, w, {
      boleh: aturan.hapusSaatBerjalan ? ['scheduled', 'running'] : ['scheduled'],
      kosongkanTanggal: true,
      alasan,
    });

    const company = await this.waves.company(companyId);
    const pemberitahuan = { email: 0, emailGagal: 0, whatsapp: 0, akun: 0 };
    if (berjalan && input.beriTahu) {
      for (const p of sudahDiundang) {
        if (p.kanal !== 'email' || !p.email) {
          if (p.kanal === 'whatsapp') pemberitahuan.whatsapp++;
          else pemberitahuan.akun++;
          continue;
        }
        const m = await this.mail
          .send({
            companyId,
            to: p.email,
            subject: `Survei jaringan kerja ${company.name} ditunda`,
            text: `Halo ${p.nama},\n\nSurvei jaringan kerja ${company.name} yang dibuka ${fmtTutup(w.startsAt)} ditunda. Tautan pribadi di undangan sebelumnya tidak berlaku lagi.\n\nAnda akan menerima undangan baru bila survei dijadwalkan lagi.\n\nPesan ini dikirim otomatis oleh Capture Network.`,
          })
          .catch(() => ({ failed: true }));
        if (m.failed) pemberitahuan.emailGagal++;
        else pemberitahuan.email++;
      }
    }
    await this.audit.log(ctx, 'hapus_jadwal', {
      type: 'wave',
      id: w.id,
      old: { status: w.status, mulai: w.startsAt, tutup: w.endsAt },
      new: { alasan, gelombangBaru, beriTahu: berjalan ? !!input.beriTahu : null, emailDitunda: pemberitahuan.email },
    });
    for (const a of await this.pemantauan.analysts(companyId)) {
      await this.mail
        .send({
          companyId,
          to: a.email,
          subject: `Jadwal pengumpulan ${company.name} dihapus`,
          text: `Halo ${a.name},\n\n${ctx.userName} menghapus jadwal pengumpulan survei jaringan kerja ${company.name} (${fmtTutup(w.startsAt)} sampai ${fmtTutup(w.endsAt)}). Survei kembali ke draf sampai dijadwalkan lagi.\n\nAlasan: "${alasan}"\n\nPesan ini dikirim otomatis oleh Capture Network.`,
        })
        .catch(() => null);
    }
    return { dihapus: true, dariBerjalan: berjalan, gelombangBaru, pemberitahuan: berjalan && input.beriTahu ? pemberitahuan : null };
  }
}
