import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, gte, inArray, isNull, lte, ne, notExists, or, sql } from 'drizzle-orm';
import * as bcrypt from 'bcryptjs';
import ExcelJS from 'exceljs';
import { DB, type Db } from '../../common/db.module';
import {
  accessTokens, dispatches, employees, questionnaires, remeasureReminders, respondentAccounts, respondents, sessions, units, waveEmployeeSnapshots, waveExclusions, waves,
} from '../../db/schema';
import type { UserCtx } from '../../common/auth/context';
import { AuditService } from '../../common/audit.service';
import { NotifyService } from '../../common/notify.service';
import { WaveService, effectiveStatus } from '../../common/wave.service';
import { badRequest, conflict } from '../../common/errors';
import { encrypt, newToken, randomPassword, randomSeed, sha256 } from '../../common/crypto';
import { addDays, wibDate } from '../../common/time';
import { config } from '../../config';
import { AuthService } from '../auth/auth.service';
import { PersiapanService } from './persiapan.service';
import { channelOf, safeCell } from './util';

/** Username nama.depan (huruf kecil, tanpa tanda), unik per perusahaan. */
export function baseUsername(name: string) {
  const s = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z ]/g, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .join('.');
  return s || 'responden';
}

function tenureMonths(joinedAt: string | null, at: Date): number | null {
  if (!joinedAt) return null;
  const j = new Date(`${joinedAt}T00:00:00Z`);
  if (isNaN(j.getTime())) return null;
  const m = (at.getUTCFullYear() - j.getUTCFullYear()) * 12 + (at.getUTCMonth() - j.getUTCMonth());
  return Math.max(0, m);
}

/** Jeda sebelum undangan email yang gagal (mis. kuota penyedia email habis) dicoba lagi. */
export const COBA_ULANG_EMAIL_MS = 10 * 60_000;

@Injectable()
export class InvitationService {
  private readonly log = new Logger('Undangan');
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
    private readonly waves: WaveService,
    private readonly notify: NotifyService,
    private readonly auth: AuthService,
    private readonly persiapan: PersiapanService,
  ) {}

  /** A5: validasi semua syarat, lalu dalam satu transaksi buat snapshot, responden, token, akun; status 'scheduled'. */
  async schedule(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const t = await this.persiapan.tinjau(ctx);
    if (t.status !== 'draft') throw conflict('already_scheduled', 'Pengumpulan sudah dijadwalkan.');
    if (!t.ready) {
      const bad = t.checks.filter((c) => !c.ok);
      throw conflict('not_ready', `Belum bisa dijadwalkan: ${bad.map((c) => c.title.toLowerCase()).join(', ')}.`, { checks: bad.map((c) => ({ key: c.key, title: c.title, detail: c.detail })) });
    }
    const wave = await this.waves.current(companyId);
    const now = new Date();
    const counts = { email: 0, whatsapp: 0, account: 0 };
    await this.db.transaction(async (tx) => {
      // Kunci baris gelombang agar dua klik bersamaan tidak membuat responden ganda.
      const [w] = await tx.select().from(waves).where(and(eq(waves.id, wave.id), eq(waves.companyId, companyId))).for('update');
      if (!w || w.status !== 'draft') throw conflict('already_scheduled', 'Pengumpulan sudah dijadwalkan.');
      const [q] = await tx.select().from(questionnaires).where(eq(questionnaires.waveId, w.id)).limit(1);
      if (!q?.lockedAt) throw conflict('not_ready', 'Belum bisa dijadwalkan: kuesioner belum dikunci.');
      const emps = await tx
        .select({ e: employees, div: units.name })
        .from(employees)
        .leftJoin(units, eq(units.id, employees.divisionId))
        .where(and(eq(employees.companyId, companyId), eq(employees.isActive, true)));
      const depts = new Map((await tx.select({ id: units.id, name: units.name }).from(units).where(eq(units.companyId, companyId))).map((u) => [u.id, u.name]));
      const ex = new Set((await tx.select({ id: waveExclusions.employeeId }).from(waveExclusions).where(eq(waveExclusions.waveId, w.id))).map((x) => x.id));
      const taken = new Set((await tx.select({ u: respondentAccounts.username }).from(respondentAccounts).where(eq(respondentAccounts.companyId, companyId))).map((x) => x.u));
      // Snapshot bisa tersisa dari jadwal yang dibatalkan pada gelombang yang sama? Tidak: pembatalan membuat gelombang baru.
      for (const { e, div } of emps) {
        const invited = !ex.has(e.id);
        await tx.insert(waveEmployeeSnapshots).values({
          waveId: w.id, companyId, employeeId: e.id, code: e.code, name: e.name, position: e.position, level: e.level,
          division: div, department: e.departmentId ? depts.get(e.departmentId) ?? null : null, section: e.section, branch: e.branch,
          tenureMonths: tenureMonths(e.joinedAt, now), invited,
        });
        if (!invited) continue;
        const channel = channelOf(e);
        counts[channel]++;
        const [r] = await tx
          .insert(respondents)
          .values({ companyId, waveId: w.id, employeeId: e.id, channel, orderSeed: randomSeed() })
          .returning({ id: respondents.id });
        // Token pertama (setara AccessService.issue untuk responden baru: belum ada token lama).
        const raw = newToken();
        await tx.insert(accessTokens).values({ companyId, respondentId: r.id, tokenHash: sha256(raw), tokenEnc: encrypt(raw), createdBy: ctx.userId });
        if (channel === 'account') {
          const base = baseUsername(e.name);
          let username = base;
          for (let i = 2; taken.has(username); i++) username = `${base}${i}`;
          taken.add(username);
          await tx.insert(respondentAccounts).values({ respondentId: r.id, companyId, username, passwordHash: null, mustChangePassword: true });
        }
      }
      await tx.update(waves).set({ status: 'scheduled', scheduledAt: now, scheduledBy: ctx.userId }).where(eq(waves.id, w.id));
    });
    await this.audit.log(ctx, 'jadwalkan_pengumpulan', {
      type: 'wave', id: wave.id,
      new: { mulai: wave.startsAt, tutup: wave.endsAt, diundang: counts.email + counts.whatsapp + counts.account, email: counts.email, whatsapp: counts.whatsapp, akun: counts.account },
    });
    let sent = { email: 0, whatsapp: 0 };
    if (wave.startsAt && wave.startsAt.getTime() <= Date.now()) sent = await this.sendDueInvitations(wave.id);
    return { scheduled: true, counts, sentNow: sent };
  }

  /** Satu kiriman per gelombang di proses ini; pemanggil bersamaan menunggu kiriman yang sama. */
  private readonly inflight = new Map<string, Promise<{ email: number; whatsapp: number }>>();
  private lastSweep = 0;

  /**
   * Kirim undangan yang jatuh tempo (idempoten). Dipanggil saat menjadwalkan, oleh cron, dan "malas" saat admin/analis
   * membuka beranda, tinjau, pemantauan, atau responden membuka tautan, agar undangan tidak menunggu cron harian.
   * Pencegah kiriman ganda: (1) single-flight per gelombang di proses ini; (2) di PostgreSQL, kunci advisory transaksi
   * `pg_try_advisory_xact_lock`: proses lain yang sedang mengirim untuk gelombang yang sama membuat panggilan ini dilewati.
   * Daftar penerima dihitung setelah kunci didapat (responden yang sudah punya dispatch undangan tidak dikirimi lagi).
   */
  sendDueInvitations(waveId: string): Promise<{ email: number; whatsapp: number }> {
    const running = this.inflight.get(waveId);
    if (running) return running.then(() => ({ email: 0, whatsapp: 0 }));
    const p = this.sendDueLocked(waveId).finally(() => this.inflight.delete(waveId));
    this.inflight.set(waveId, p);
    return p;
  }

  /** Pemicu malas untuk satu perusahaan (gelombang aktif yang waktu bukanya sudah tiba). Tidak pernah melempar galat. */
  async sendDueForCompany(companyId: string | null | undefined) {
    if (!companyId) return;
    try {
      const rows = await this.db
        .select({ id: waves.id })
        .from(waves)
        .where(and(eq(waves.companyId, companyId), inArray(waves.status, ['scheduled', 'running']), lte(waves.startsAt, new Date())));
      for (const w of rows) await this.sendDueInvitations(w.id);
    } catch (e) {
      this.log.warn(`Pemicu undangan gagal: ${(e as Error).message}`);
    }
  }

  /** Pemicu malas untuk semua perusahaan (saat responden membuka tautan). Dibatasi sekali per 30 detik per proses. */
  async sendDueAll() {
    const now = Date.now();
    if (now - this.lastSweep < 30_000) return;
    this.lastSweep = now;
    try {
      const rows = await this.db
        .select({ id: waves.id })
        .from(waves)
        .where(and(inArray(waves.status, ['scheduled', 'running']), lte(waves.startsAt, new Date())));
      for (const w of rows) await this.sendDueInvitations(w.id);
    } catch (e) {
      this.log.warn(`Pemicu undangan gagal: ${(e as Error).message}`);
    }
  }

  private async sendDueLocked(waveId: string) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const isPg = (this.db as any).session?.constructor?.name === 'NodePgSession';
    if (!isPg) return this.sendDueNow(waveId); // PGlite: satu proses, single-flight di atas sudah cukup.
    return this.db.transaction(async (tx) => {
      const r = (await tx.execute(sql`select pg_try_advisory_xact_lock(hashtext(${`ona:undangan:${waveId}`})) as ok`)) as unknown as { rows: { ok: boolean }[] };
      if (!r.rows?.[0]?.ok) return { email: 0, whatsapp: 0 };
      // Dispatch ditulis lewat koneksi lain (autocommit), jadi pemegang kunci berikutnya langsung melihatnya.
      return this.sendDueNow(waveId);
    });
  }

  private async sendDueNow(waveId: string): Promise<{ email: number; whatsapp: number }> {
    const [w] = await this.db.select().from(waves).where(eq(waves.id, waveId)).limit(1);
    const res = { email: 0, whatsapp: 0, emailGagal: 0 };
    if (!w) return res;
    const eff = effectiveStatus(w);
    if (eff !== 'running') return res;
    if (w.status !== eff) await this.waves.refresh(w);
    const due = await this.db
      .select({ id: respondents.id })
      .from(respondents)
      .where(
        and(
          eq(respondents.waveId, waveId),
          ne(respondents.channel, 'account'),
          ne(respondents.status, 'declined'),
          // Belum punya undangan, atau undangan email terakhir gagal dan sudah lewat jeda coba ulang.
          notExists(
            this.db
              .select({ x: dispatches.id })
              .from(dispatches)
              .where(
                and(
                  eq(dispatches.respondentId, respondents.id),
                  eq(dispatches.kind, 'invitation'),
                  or(ne(dispatches.status, 'email_failed'), gte(dispatches.createdAt, new Date(Date.now() - COBA_ULANG_EMAIL_MS))),
                ),
              ),
          ),
        ),
      );
    for (const r of due) {
      try {
        const out = await this.notify.send(r.id, 'invitation', null);
        if (out.status === 'email_failed') res.emailGagal++;
        else if (out.channel === 'email') res.email++;
        else if (out.channel === 'whatsapp') res.whatsapp++;
      } catch (e) {
        this.log.warn(`Undangan gagal untuk ${r.id}: ${(e as Error).message}`);
      }
    }
    if (res.emailGagal) this.log.warn(`${res.emailGagal} undangan email gagal terkirim; dicoba lagi otomatis.`);
    if (res.email || res.whatsapp) {
      await this.audit.log(null, 'kirim_undangan_responden', { companyId: w.companyId, type: 'wave', id: w.id, actorLabel: 'Sistem', new: res });
    }
    return { email: res.email, whatsapp: res.whatsapp };
  }

  /** Batalkan jadwal (hanya sebelum survei dibuka). Token & akun dicabut; gelombang draf baru dibuat agar bisa diulang. */
  async cancel(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const w = await this.waves.current(companyId);
    if (w.status === 'draft') throw conflict('not_scheduled', 'Pengumpulan belum dijadwalkan.');
    if (w.status !== 'scheduled') throw conflict('already_started', 'Jadwal tidak bisa dibatalkan karena survei sudah dibuka. Tutup pengumpulan dari Pemantauan bila perlu.');
    const newWaveId = await this.kembaliKeDraf(ctx, w, { boleh: ['scheduled'], kosongkanTanggal: false, alasan: null });
    await this.audit.log(ctx, 'batalkan_jadwal', { type: 'wave', id: w.id, old: { mulai: w.startsAt, tutup: w.endsAt }, new: { gelombangBaru: newWaveId } });
    return { cancelled: true, waveId: newWaveId };
  }

  /**
   * Kembalikan survei ke draf (A5 Batalkan jadwal, US-73 Hapus jadwal). Gelombang lama ditandai dibatalkan beserta
   * catatannya (riwayat tetap utuh), token, sesi, dan akun responden dicabut, antrean WhatsApp dihapus, lalu gelombang
   * draf baru dibuat dengan kuesioner, peserta dikeluarkan, kalimat pengantar, tautan ukur ulang, dan aturan jadwal yang sama.
   * `kosongkanTanggal`: jadwal dihapus, jadi tanggal dibuka/ditutup dikosongkan dan pengingat ukur ulang dibatalkan.
   * Pemeriksaan "belum ada yang mulai mengisi" dilakukan ulang di dalam transaksi berkunci.
   */
  async kembaliKeDraf(
    ctx: UserCtx,
    w: { id: string },
    opts: { boleh: ('scheduled' | 'running')[]; kosongkanTanggal: boolean; alasan: string | null },
  ): Promise<string> {
    const companyId = ctx.companyId!;
    let newWaveId = '';
    await this.db.transaction(async (tx) => {
      const [cur] = await tx.select().from(waves).where(and(eq(waves.id, w.id), eq(waves.companyId, companyId))).for('update');
      const eff = cur ? effectiveStatus(cur) : null;
      if (!cur || !eff || !(opts.boleh as string[]).includes(eff)) {
        throw conflict('already_started', eff === 'closed' ? 'Pengumpulan sudah ditutup.' : 'Jadwal tidak bisa dibatalkan karena survei sudah dibuka.');
      }
      const rs = (await tx.select({ id: respondents.id, status: respondents.status, steps: respondents.stepsDone }).from(respondents).where(eq(respondents.waveId, cur.id)));
      if (rs.some((r) => r.status === 'partial' || r.status === 'complete' || r.steps > 0)) {
        throw conflict('sudah_diisi', 'Jadwal tidak bisa dihapus karena sudah ada peserta yang mulai mengisi.');
      }
      const ids = rs.map((r) => r.id);
      if (ids.length) {
        await tx.update(accessTokens).set({ isActive: false, revokedAt: new Date() }).where(and(inArray(accessTokens.respondentId, ids), eq(accessTokens.isActive, true)));
        await tx.update(sessions).set({ revokedAt: new Date() }).where(and(inArray(sessions.respondentId, ids), isNull(sessions.revokedAt)));
        await tx.delete(respondentAccounts).where(inArray(respondentAccounts.respondentId, ids));
      }
      await tx.delete(dispatches).where(and(eq(dispatches.waveId, cur.id), eq(dispatches.companyId, companyId), eq(dispatches.status, 'queued')));
      await tx
        .update(waves)
        .set({ status: 'cancelled', cancelledAt: new Date(), cancelledBy: ctx.userId, cancelNote: opts.alasan })
        .where(eq(waves.id, cur.id));
      const kosong = opts.kosongkanTanggal;
      const [nw] = await tx
        .insert(waves)
        .values({
          companyId, name: cur.name, status: 'draft',
          startsAt: kosong ? null : cur.startsAt, endsAt: kosong ? null : cur.endsAt, scheduleSavedAt: kosong ? null : cur.scheduleSavedAt,
          reminderDays: cur.reminderDays, reminderTime: cur.reminderTime,
          remindersEnabled: cur.remindersEnabled, thresholdTotal: cur.thresholdTotal, thresholdUnit: cur.thresholdUnit, networkLimit: cur.networkLimit,
          pickLimit: cur.pickLimit, defaultChannel: cur.defaultChannel,
          inviteIntro: cur.inviteIntro, reminderIntro: cur.reminderIntro, surveyIntro: cur.surveyIntro, signerName: cur.signerName, signerTitle: cur.signerTitle,
          // Ukur ulang tetap ukur ulang setelah jadwalnya dibatalkan atau dihapus.
          previousWaveId: cur.previousWaveId, scheduleRules: cur.scheduleRules,
        })
        .returning({ id: waves.id });
      newWaveId = nw.id;
      // Pengingat ukur ulang yang belum terkirim: ikut pindah bila tanggal tetap, dibatalkan bila jadwal dihapus.
      const pending = and(eq(remeasureReminders.waveId, cur.id), inArray(remeasureReminders.status, ['terjadwal', 'lewat']));
      if (kosong) await tx.update(remeasureReminders).set({ status: 'batal' }).where(pending);
      else await tx.update(remeasureReminders).set({ waveId: nw.id }).where(pending);
      const [q] = await tx.select().from(questionnaires).where(eq(questionnaires.waveId, cur.id)).limit(1);
      if (q) {
        await tx.insert(questionnaires).values({
          companyId, waveId: nw.id, libraryVersion: q.libraryVersion, items: q.items, consentVersion: q.consentVersion, contentHash: q.contentHash,
          estimatedMinutes: q.estimatedMinutes, lockedAt: q.lockedAt, lockedBy: q.lockedBy,
          corrections: q.corrections, copiedFromId: q.copiedFromId, copiedAt: q.copiedAt,
        });
      }
      const ex = await tx.select().from(waveExclusions).where(eq(waveExclusions.waveId, cur.id));
      for (const x of ex) {
        await tx.insert(waveExclusions).values({ waveId: nw.id, companyId, employeeId: x.employeeId, reason: x.reason, note: x.note, createdBy: x.createdBy, createdAt: x.createdAt });
      }
    });
    return newWaveId;
  }

  /** Buat ulang kata sandi awal untuk SEMUA akun responden gelombang ini lalu kembalikan .xlsx. */
  async downloadAccounts(ctx: UserCtx, password: string): Promise<{ buffer: Buffer; fileName: string; count: number }> {
    await this.auth.verifyPasswordOf(ctx.userId, password);
    const companyId = ctx.companyId!;
    const w = await this.waves.current(companyId);
    if (w.status === 'draft') throw conflict('not_scheduled', 'Akun dibuat saat pengumpulan dijadwalkan.');
    if (w.status === 'closed') throw conflict('closed', 'Pengumpulan sudah ditutup.');
    const company = await this.waves.company(companyId);
    const rows = await this.db
      .select({ a: respondentAccounts, e: employees, div: units.name })
      .from(respondentAccounts)
      .innerJoin(respondents, eq(respondents.id, respondentAccounts.respondentId))
      .innerJoin(employees, eq(employees.id, respondents.employeeId))
      .leftJoin(units, eq(units.id, employees.divisionId))
      .where(and(eq(respondents.waveId, w.id), eq(respondentAccounts.companyId, companyId)))
      .orderBy(employees.name);
    if (!rows.length) throw badRequest('no_accounts', 'Tidak ada responden yang masuk dengan akun di gelombang ini.');
    const expires = new Date(Date.now() + 7 * 86400_000);
    const link = `${config.appUrl}/isi/masuk?p=${company.slug}`;
    const out: { name: string; code: string; div: string; username: string; pw: string }[] = [];
    for (const r of rows) {
      const pw = randomPassword();
      await this.db
        .update(respondentAccounts)
        .set({ passwordHash: await bcrypt.hash(pw, 10), mustChangePassword: true, initialPasswordExpiresAt: expires })
        .where(eq(respondentAccounts.respondentId, r.a.respondentId));
      // Sesi akun lama ikut dicabut (kata sandi lama tidak berlaku).
      await this.db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.respondentId, r.a.respondentId), isNull(sessions.accessTokenId), isNull(sessions.revokedAt)));
      out.push({ name: r.e.name, code: r.e.code, div: r.div ?? '', username: r.a.username, pw });
    }
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Capture Network';
    const ws = wb.addWorksheet('Akun responden');
    ws.columns = [
      { header: 'Nama', key: 'name', width: 28 },
      { header: 'ID', key: 'code', width: 12 },
      { header: 'Divisi', key: 'div', width: 20 },
      { header: 'Username', key: 'username', width: 22 },
      { header: 'Kata sandi awal', key: 'pw', width: 18 },
      { header: 'Berlaku sampai', key: 'until', width: 22 },
      { header: 'Tautan masuk', key: 'link', width: 48 },
    ];
    const until = `${wibDate(expires)} (wajib diganti saat pertama masuk)`;
    for (const o of out) {
      ws.addRow({ name: safeCell(o.name), code: safeCell(o.code), div: safeCell(o.div), username: safeCell(o.username), pw: safeCell(o.pw), until, link: safeCell(link) });
    }
    ws.getRow(1).font = { bold: true };
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    await this.audit.log(ctx, 'unduh_daftar_akun', { type: 'wave', id: w.id, new: { akun: out.length, berlakuSampai: addDays(wibDate(expires), 0) } });
    return { buffer, fileName: `akun-responden-${company.slug}.xlsx`, count: out.length };
  }
}
