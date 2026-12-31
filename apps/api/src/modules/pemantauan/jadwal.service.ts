import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, isNull, lt, notExists, or, sql } from 'drizzle-orm';
import { DB, type Db } from '../../common/db.module';
import { auditLogs, dispatches, employees, respondents, unitDailySnapshots, units, userRoles, users, waveDailyProgress, waves } from '../../db/schema';
import { WaveService, type Wave } from '../../common/wave.service';
import { NotifyService } from '../../common/notify.service';
import { AccessService } from '../../common/access.service';
import { AuditService } from '../../common/audit.service';
import { MailService } from '../../common/mail.service';
import type { UserCtx } from '../../common/auth/context';
import { forbidden, notFound, tooMany } from '../../common/errors';
import { daysBetween, wibAt, wibDate } from '../../common/time';
import { config } from '../../config';
import { InvitationService } from '../persiapan/invitation.service';
import { isWeekend, nextReminder, pct0, perlu, reminderDue } from './hitung';

const fmtTutup = (d: Date | null) =>
  d
    ? `${new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' }).format(d)} pukul ${new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hour12: false }).format(d).replace(':', '.')} WIB`
    : '';

/** Tugas terjadwal (Vercel Cron) dan beranda kepala unit (C5). */
@Injectable()
export class JadwalService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly waves: WaveService,
    private readonly notify: NotifyService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly invitations: InvitationService,
  ) {}

  // ---------------------------------------------------------------- cron

  private async activeWaves(companyId?: string) {
    const rows = await this.db
      .select()
      .from(waves)
      .where(companyId ? and(eq(waves.companyId, companyId), inArray(waves.status, ['scheduled', 'running'])) : inArray(waves.status, ['scheduled', 'running']));
    const out: Wave[] = [];
    for (const w of rows) out.push(await this.waves.refresh(w));
    return out;
  }

  /**
   * Pengingat harian (idempoten): segarkan status, kirim undangan yang jatuh tempo, lalu pada hari & jam kirim
   * kirim pengingat ke yang belum selesai (email otomatis, WhatsApp ke antrean, akun dilewati).
   * `paksa` (alat uji lokal) mengabaikan hari/jam/sudah-dijalankan.
   */
  async cronPengingat(opts: { companyId?: string; paksa?: boolean } = {}) {
    const now = new Date();
    const today = wibDate(now);
    const hasil = [];
    for (const w of await this.activeWaves(opts.companyId)) {
      const r = { waveId: w.id, status: w.status, undangan: 0, email: 0, emailGagal: 0, whatsapp: 0, akunDilewati: 0, pengingatDijalankan: false };
      if (w.status !== 'running') {
        hasil.push(r);
        continue;
      }
      // 1) Undangan yang jatuh tempo: lewat pengirim bersama (berkunci, sama dengan pemicu saat halaman dibuka),
      //    sehingga cron dan pemicu malas tidak pernah mengirim undangan ganda.
      try {
        const sent = await this.invitations.sendDueInvitations(w.id);
        r.undangan = sent.email + sent.whatsapp;
      } catch {
        /* lanjutkan ke pengingat */
      }
      // 2) Pengingat harian
      if (opts.paksa || reminderDue(w, now)) {
        // Klaim dulu (mencegah dua pemanggilan bersamaan mengirim ganda).
        const claimed = await this.db
          .update(waves)
          .set({ lastReminderRunAt: now })
          .where(
            and(
              eq(waves.id, w.id),
              opts.paksa ? sql`true` : sql`(${waves.lastReminderRunAt} is null or ${waves.lastReminderRunAt} < ${wibAt(today, '00:00')})`,
            ),
          )
          .returning({ id: waves.id });
        if (claimed.length) {
          r.pengingatDijalankan = true;
          const dayStart = wibAt(today, '00:00');
          const list = await this.db
            .select({ id: respondents.id, channel: respondents.channel })
            .from(respondents)
            .where(
              and(
                eq(respondents.waveId, w.id),
                eq(respondents.companyId, w.companyId),
                inArray(respondents.status, ['not_started', 'partial']),
                // Ditunda operator sampai tanggal tertentu (termasuk), mis. rekan pabrik yang sedang libur.
                or(isNull(respondents.remindersPausedUntil), lt(respondents.remindersPausedUntil, today)),
                notExists(
                  this.db
                    .select({ x: sql`1` })
                    .from(dispatches)
                    .where(
                      and(
                        eq(dispatches.respondentId, respondents.id),
                        eq(dispatches.mode, 'manual'),
                        sql`${dispatches.actorUserId} is not null`,
                        inArray(dispatches.kind, ['reminder', 'reissue']),
                        gte(dispatches.createdAt, dayStart),
                      ),
                    ),
                ),
                // Baru diundang (hari ini WIB atau dalam 12 jam terakhir): pengingat pertama menunggu hari kirim berikutnya.
                notExists(
                  this.db
                    .select({ x: sql`1` })
                    .from(dispatches)
                    .where(
                      and(
                        eq(dispatches.respondentId, respondents.id),
                        eq(dispatches.kind, 'invitation'),
                        gte(dispatches.createdAt, new Date(Math.min(dayStart.getTime(), now.getTime() - 12 * 3600_000))),
                      ),
                    ),
                ),
              ),
            );
          for (const p of list) {
            if (p.channel === 'account') {
              r.akunDilewati++;
              continue;
            }
            try {
              const s = await this.notify.send(p.id, 'reminder', null);
              if (s.status === 'email_failed') r.emailGagal++;
              else if (s.channel === 'email') r.email++;
              else if (s.channel === 'whatsapp') r.whatsapp++;
            } catch {
              /* lanjut */
            }
          }
          if (r.whatsapp > 0) {
            const company = await this.waves.company(w.companyId);
            const admins = await this.db
              .select({ name: users.name, email: users.email })
              .from(userRoles)
              .innerJoin(users, eq(users.id, userRoles.userId))
              .where(and(eq(userRoles.companyId, w.companyId), eq(userRoles.role, 'company_admin'), isNull(userRoles.deactivatedAt)));
            for (const a of admins) {
              await this.mail.send({
                companyId: w.companyId,
                to: a.email,
                subject: `Antrean WhatsApp hari ini: ${r.whatsapp} orang`,
                text: `Halo ${a.name},\n\nPengingat otomatis ${company.name} sudah berjalan: ${r.email} email terkirim.${r.emailGagal ? ` ${r.emailGagal} email gagal terkirim karena ditolak layanan pengiriman email; kirim ulang dari Pemantauan.` : ''}\n\nAntrean WhatsApp hari ini: ${r.whatsapp} orang. Buka Pemantauan untuk mengirim pesan lewat WhatsApp Anda, lalu tandai terkirim.\n${config.appUrl}/admin/pemantauan\n\n${r.akunDilewati ? `${r.akunDilewati} pemilik akun tidak bisa diingatkan otomatis; berikan langsung ke orangnya.\n\n` : ''}Pesan ini dikirim otomatis oleh Capture Network.`,
              });
            }
          }
        }
      }
      hasil.push(r);
    }
    return { dijalankan: now, gelombang: hasil };
  }

  /** Gambar keadaan harian (idempoten, upsert untuk tanggal WIB hari ini). */
  async cronGambarHarian(opts: { companyId?: string } = {}) {
    const now = new Date();
    const today = wibDate(now);
    const rows = await this.db
      .select()
      .from(waves)
      .where(opts.companyId ? and(eq(waves.companyId, opts.companyId), inArray(waves.status, ['running', 'closed'])) : inArray(waves.status, ['running', 'closed']));
    const hasil = [];
    for (const w0 of rows) {
      const w = await this.waves.refresh(w0);
      // Gelombang yang sudah ditutup sebelum hari ini tidak berubah lagi.
      if (w.status === 'closed' && w.closedAt && wibDate(w.closedAt) < today) continue;
      if (w.status !== 'running' && w.status !== 'closed') continue;
      const counts = (await this.db
        .select({ divisionId: employees.divisionId, status: respondents.status, n: sql<number>`count(*)::int` })
        .from(respondents)
        .innerJoin(employees, eq(employees.id, respondents.employeeId))
        .where(and(eq(respondents.waveId, w.id), eq(respondents.companyId, w.companyId)))
        .groupBy(employees.divisionId, respondents.status)) as { divisionId: string | null; status: string; n: number }[];
      const inv = counts.filter((c) => c.status !== 'declined').reduce((a, c) => a + c.n, 0);
      const done = counts.filter((c) => c.status === 'complete').reduce((a, c) => a + c.n, 0);
      await this.db
        .insert(waveDailyProgress)
        .values({ companyId: w.companyId, waveId: w.id, day: today, invited: inv, complete: done })
        .onConflictDoUpdate({ target: [waveDailyProgress.waveId, waveDailyProgress.day], set: { invited: inv, complete: done } });
      const divs = await this.db.select({ id: units.id }).from(units).where(and(eq(units.companyId, w.companyId), eq(units.kind, 'division')));
      for (const d of divs) {
        const i = counts.filter((c) => c.divisionId === d.id && c.status !== 'declined').reduce((a, c) => a + c.n, 0);
        const c = counts.filter((x) => x.divisionId === d.id && x.status === 'complete').reduce((a, x) => a + x.n, 0);
        await this.db
          .insert(unitDailySnapshots)
          .values({ companyId: w.companyId, waveId: w.id, unitId: d.id, day: today, invited: i, complete: c, percent: pct0(c, i) })
          .onConflictDoUpdate({
            target: [unitDailySnapshots.waveId, unitDailySnapshots.unitId, unitDailySnapshots.day],
            set: { invited: i, complete: c, percent: pct0(c, i), createdAt: now },
          });
      }
      hasil.push({ waveId: w.id, hari: today, diundang: inv, selesai: done, divisi: divs.length });
    }
    return { dijalankan: now, gelombang: hasil };
  }

  // ---------------------------------------------------------------- C5 kepala unit

  async ringkasanUnit(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    if (!ctx.unitId) throw forbidden('Peran kepala divisi Anda belum terhubung ke divisi.');
    const [unit] = await this.db.select().from(units).where(and(eq(units.id, ctx.unitId), eq(units.companyId, companyId))).limit(1);
    if (!unit) throw notFound('Unit tidak ditemukan.');
    const w = await this.waves.current(companyId);
    const company = await this.waves.company(companyId);
    const snaps = await this.db
      .select({ day: unitDailySnapshots.day, invited: unitDailySnapshots.invited, complete: unitDailySnapshots.complete, percent: unitDailySnapshots.percent })
      .from(unitDailySnapshots)
      .where(and(eq(unitDailySnapshots.companyId, companyId), eq(unitDailySnapshots.waveId, w.id), eq(unitDailySnapshots.unitId, unit.id)))
      .orderBy(asc(unitDailySnapshots.day));
    const last = snaps[snaps.length - 1] ?? null;
    const today = wibDate(new Date());
    const [admin] = await this.db
      .select({ name: users.name })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(and(eq(userRoles.companyId, companyId), eq(userRoles.role, 'company_admin'), isNull(userRoles.deactivatedAt)))
      .limit(1);

    // Pengisian milik kepala unit sendiri (hanya miliknya).
    let anda: { status: 'selesai' | 'belum'; selesaiPada: Date | null; tautan: string | null } | null = null;
    if (ctx.employeeId) {
      const [me] = await this.db
        .select({ id: respondents.id, status: respondents.status, submittedAt: respondents.submittedAt, channel: respondents.channel })
        .from(respondents)
        .where(and(eq(respondents.companyId, companyId), eq(respondents.waveId, w.id), eq(respondents.employeeId, ctx.employeeId)))
        .limit(1);
      if (me) {
        const link =
          me.channel === 'account' ? `${config.appUrl}/isi/masuk?p=${company.slug}` : w.status === 'running' ? await this.access.currentLink(me.id) : null;
        anda = { status: me.status === 'complete' ? 'selesai' : 'belum', selesaiPada: me.status === 'complete' ? me.submittedAt : null, tautan: link };
      }
    }
    const pesanAjakan = `Rekan-rekan Divisi ${unit.name},\nsurvei jaringan kerja ${company.name} dibuka sampai ${fmtTutup(w.endsAt)}. Mohon diisi, sekitar 12 menit, lewat tautan pribadi masing-masing. Jawaban Anda tidak dilihat atasan.\nTerima kasih, ${ctx.userName}`;
    const base = {
      unit: unit.name,
      perusahaan: company.name,
      gelombang: { status: w.status, mulai: w.startsAt, tutup: w.endsAt, ditutupPada: w.closedAt, sisaHari: w.endsAt && w.status === 'running' ? Math.max(0, daysBetween(today, wibDate(w.endsAt))) : 0 },
      ambang: w.thresholdUnit,
      admin: admin?.name ?? null,
      pengingatBerikutnya: nextReminder(w, w.status),
      anda,
      pesanAjakan,
    };
    if (!last) return { ...base, terlaluKecil: false, keadaan: null, seri: [] };
    if (last.invited < 5) return { ...base, terlaluKecil: true, keadaan: null, seri: [] };
    return {
      ...base,
      terlaluKecil: false,
      keadaan: {
        hari: last.day,
        pukul: '18.00',
        persen: last.percent,
        diundang: last.invited,
        selesai: last.complete,
        perlu: perlu(last.invited, last.complete, w.thresholdUnit),
        tercapai: perlu(last.invited, last.complete, w.thresholdUnit) === 0,
      },
      seri: snaps.map((s) => ({ hari: s.day, persen: s.percent, akhirPekan: isWeekend(s.day) })),
    };
  }

  async mintaPengingat(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    if (!ctx.unitId) throw forbidden('Peran kepala divisi Anda belum terhubung ke divisi.');
    const [unit] = await this.db.select().from(units).where(and(eq(units.id, ctx.unitId), eq(units.companyId, companyId))).limit(1);
    if (!unit) throw notFound('Unit tidak ditemukan.');
    const since = wibAt(wibDate(new Date()), '00:00');
    const [prev] = await this.db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(and(eq(auditLogs.companyId, companyId), eq(auditLogs.actorUserId, ctx.userId), eq(auditLogs.action, 'minta_pengingat'), gte(auditLogs.createdAt, since)))
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);
    if (prev) throw tooMany('Anda sudah meminta pengingat hari ini. Permintaan berikutnya bisa dikirim besok.');
    const company = await this.waves.company(companyId);
    const title = company.unitHeadTitle || 'Kepala divisi';
    const admins = await this.db
      .select({ name: users.name, email: users.email })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(and(eq(userRoles.companyId, companyId), eq(userRoles.role, 'company_admin'), isNull(userRoles.deactivatedAt), eq(users.isActive, true)));
    for (const a of admins) {
      await this.mail.send({
        companyId,
        to: a.email,
        subject: `${title} ${unit.name} meminta pengingat untuk unitnya`,
        text: `Halo ${a.name},\n\n${title} ${unit.name}, ${ctx.userName}, meminta Anda mengirim pengingat survei jaringan kerja ke anggota divisinya yang belum selesai.\n\nBuka Pemantauan, lalu pilih "Siapkan pengingat" di baris ${unit.name}:\n${config.appUrl}/admin/pemantauan\n\nPesan ini dikirim otomatis oleh Capture Network.`,
      });
    }
    await this.audit.log(ctx, 'minta_pengingat', { type: 'unit', id: unit.id });
    return { admin: admins.map((a) => a.name) };
  }
}
