import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNull, ne, or, gt } from 'drizzle-orm';
import * as bcrypt from 'bcryptjs';
import type { Request, Response } from 'express';
import { DB, type Db } from '../../common/db.module';
import {
  accessTokens,
  answerItems,
  companies,
  consents,
  dataRequests,
  employees,
  patternLogs,
  picks,
  respondentAccounts,
  respondents,
  sessions,
  units,
  userRoles,
  users,
  type QuestionItem,
  declineReasons,
} from '../../db/schema';
import type { RespondentCtx } from '../../common/auth/context';
import { SessionService } from '../../common/auth/session.service';
import { WaveService, type Wave } from '../../common/wave.service';
import { AuditService } from '../../common/audit.service';
import { MailService, esc } from '../../common/mail.service';
import { RateLimitService } from '../../common/rate-limit.service';
import { sha256 } from '../../common/crypto';
import { AppError, badRequest, conflict, notFound, tooMany } from '../../common/errors';
import {
  CONSENT_TEXT,
  CONSENT_VERSION,
  LIBRARY_ITEMS,
  PATTERN_LIMIT_MIN_ITEMS,
  PATTERN_NONE_MIN_ITEMS,
  PRIVACY_SENTENCE,
} from '../../common/content';
import { config } from '../../config';
import { LOGIN_FAIL } from '../auth/auth.service';
import { HttpStatus } from '@nestjs/common';

const DAY = 86_400_000;
const SESSION_AFTER_CLOSE_MS = 30 * DAY;
const COLLEAGUE_MAX = 30;
const SEARCH_MAX = 20;
let DUMMY_HASH: string | undefined;

export type Person = { id: string; code: string; name: string; position: string; department: string | null; division: string | null; branch: string | null };
type Emp = Person & { alias: string | null; departmentId: string | null; divisionId: string | null };

/** PRNG deterministik (mulberry32) untuk urutan acak per responden. */
function rng(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const fmtWib = (d: Date | null) =>
  d
    ? `${new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' }).format(d)} pukul ${new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hour12: false }).format(d).replace(':', '.')}`
    : '';

const deviceOf = (ua: string) => (/Mobi|Android|iPhone|iPad|iPod/i.test(ua) ? 'mobile' : 'desktop');
const norm = (s: string) => s.toLowerCase();
const loose = (s: string) => s.toLowerCase().replace(/y/g, 'i');

/** Waktu pengisian ditutup: closedAt bila ditutup manual/tercatat; endsAt bila tutup sesuai jadwal. */
function closedAtOf(w: Wave): Date | null {
  if (w.status !== 'closed') return null;
  return w.closedAt ?? w.endsAt ?? null;
}

@Injectable()
export class RespondenService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly sessions: SessionService,
    private readonly waves: WaveService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly rl: RateLimitService,
  ) {}

  // ---------------------------------------------------------------- bantu

  private async respondent(ctx: RespondentCtx) {
    const [r] = await this.db
      .select()
      .from(respondents)
      .where(and(eq(respondents.id, ctx.respondentId), eq(respondents.companyId, ctx.companyId)))
      .limit(1);
    if (!r) throw notFound();
    return r;
  }

  private async items(waveId: string): Promise<QuestionItem[]> {
    const q = await this.waves.questionnaire(waveId);
    return q?.items?.length ? q.items : LIBRARY_ITEMS;
  }

  /** Semua tulis jawaban hanya saat gelombang berjalan (menurut jam server). */
  private assertRunning(w: Wave) {
    if (w.status === 'running') return;
    if (w.status === 'draft' || w.status === 'scheduled') {
      throw conflict('not_open', w.startsAt ? `Pengisian belum dibuka. Dibuka ${fmtWib(w.startsAt)}.` : 'Pengisian belum dibuka.');
    }
    throw conflict('closed', 'Pengisian sudah ditutup. Jawaban tidak bisa diisi atau diubah lagi.');
  }

  private async latestConsent(respondentId: string) {
    const [c] = await this.db.select().from(consents).where(eq(consents.respondentId, respondentId)).orderBy(desc(consents.createdAt)).limit(1);
    return c ?? null;
  }

  private consentState(c: Awaited<ReturnType<RespondenService['latestConsent']>>): 'none' | 'agreed' | 'declined' | 'withdrawn' {
    if (!c) return 'none';
    if (c.withdrawnAt) return 'withdrawn';
    return c.agreed ? 'agreed' : 'declined';
  }

  private async assertConsent(respondentId: string) {
    if (this.consentState(await this.latestConsent(respondentId)) !== 'agreed') {
      throw new AppError(HttpStatus.FORBIDDEN, 'consent_required', 'Setujui lembar persetujuan terlebih dahulu sebelum menjawab.');
    }
  }

  /** Pegawai aktif perusahaan + nama divisi/departemen. */
  private async employeesOf(companyId: string): Promise<Emp[]> {
    const rows = await this.db
      .select({
        id: employees.id,
        code: employees.code,
        name: employees.name,
        alias: employees.alias,
        position: employees.position,
        branch: employees.branch,
        departmentId: employees.departmentId,
        divisionId: employees.divisionId,
      })
      .from(employees)
      .where(and(eq(employees.companyId, companyId), eq(employees.isActive, true)));
    const us = await this.db.select({ id: units.id, name: units.name }).from(units).where(eq(units.companyId, companyId));
    const un = new Map(us.map((u) => [u.id, u.name]));
    return rows.map((r) => ({
      ...r,
      division: r.divisionId ? (un.get(r.divisionId) ?? null) : null,
      department: r.departmentId ? (un.get(r.departmentId) ?? null) : null,
    }));
  }

  /** Hanya field yang boleh dilihat responden (tanpa email/WhatsApp). */
  private pub(e: Emp): Person {
    return { id: e.id, code: e.code, name: e.name, position: e.position, department: e.department, division: e.division, branch: e.branch };
  }

  private async adminsOf(companyId: string) {
    return this.db
      .select({ name: users.name, email: users.email, employeeId: userRoles.employeeId })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(
        and(
          eq(userRoles.companyId, companyId),
          eq(userRoles.role, 'company_admin'),
          isNull(userRoles.deactivatedAt),
          or(isNull(userRoles.expiresAt), gt(userRoles.expiresAt, new Date())),
          eq(users.isActive, true),
        ),
      );
  }

  /** Kontak admin untuk ditampilkan ke responden (nama + departemen, tanpa email). */
  private async adminContact(companyId: string) {
    const [a] = await this.adminsOf(companyId);
    if (!a) return null;
    let department: string | null = null;
    if (a.employeeId) {
      const [e] = await this.db
        .select({ dept: units.name })
        .from(employees)
        .leftJoin(units, eq(units.id, employees.departmentId))
        .where(and(eq(employees.id, a.employeeId), eq(employees.companyId, companyId)))
        .limit(1);
      department = e?.dept ?? null;
    }
    return { name: a.name, department };
  }

  private async recomputeSteps(respondentId: string, itemCodes: string[]) {
    const rows = await this.db.select().from(answerItems).where(eq(answerItems.respondentId, respondentId));
    return rows.filter((r) => itemCodes.includes(r.itemCode) && (r.status === 'none' || r.status === 'picked')).length;
  }

  // ---------------------------------------------------------------- 1. buka tautan

  async open(token: string, req: Request, res: Response) {
    // Batas longgar per IP: satu kantor bisa membuka banyak tautan dari satu IP (NAT); token 256 bit tidak bisa ditebak.
    const ok = await this.rl.hit(`buka:ip:${req.ip ?? '-'}`, 300, 15 * 60);
    if (!ok) throw tooMany();
    const [t] = await this.db.select().from(accessTokens).where(eq(accessTokens.tokenHash, sha256(token))).limit(1);
    if (!t) return { state: 'replaced' as const };
    const company = await this.waves.company(t.companyId);
    const admin = await this.adminContact(t.companyId);
    const [r] = await this.db.select().from(respondents).where(and(eq(respondents.id, t.respondentId), eq(respondents.companyId, t.companyId))).limit(1);
    if (!t.isActive || !r) return { state: 'replaced' as const, reason: r ? ('diganti' as const) : undefined, companyName: company.name, admin, channel: r?.channel ?? null };
    const w = await this.waves.byId(r.companyId, r.waveId);
    const base = { companyName: company.name, admin, startsAt: w.startsAt, endsAt: w.endsAt, closedAt: closedAtOf(w) };
    if (w.status === 'draft' || w.status === 'scheduled') return { state: 'not_open' as const, ...base };
    if (w.status !== 'running') return { state: 'closed' as const, ...base };

    // Sesi lama di perangkat ini (bila ada) dicabut dulu.
    const old = (req as Request & { cookies?: Record<string, string> }).cookies?.['ona_rsid'];
    if (old) {
      const s = await this.sessions.find(old, 'respondent');
      if (s) await this.sessions.revoke(s.id);
    }
    const expiresAt = new Date((w.endsAt ?? new Date(Date.now() + 30 * DAY)).getTime() + SESSION_AFTER_CLOSE_MS);
    await this.sessions.createRespondentSession(res, req, { respondentId: r.id, companyId: r.companyId, accessTokenId: t.id, expiresAt });
    await this.db.update(respondents).set({ lastOpenedAt: new Date() }).where(eq(respondents.id, r.id));
    await this.audit.log({ companyId: r.companyId, ip: req.ip ?? null }, 'buka_tautan', {
      type: 'respondent',
      id: r.id,
      actorLabel: 'Responden',
      new: { ua: String(req.headers['user-agent'] ?? '').slice(0, 200) },
    });
    return { state: 'ok' as const, ...base };
  }

  // ---------------------------------------------------------------- 2. minta tautan baru / bukan saya

  async requestNewLink(token: string, reason: 'baru' | 'bukan_saya', ip: string | null) {
    const hash = sha256(token);
    const okIp = await this.rl.hit(`minta:ip:${ip ?? '-'}`, 30, 3600);
    const okTok = await this.rl.hit(`minta:tok:${hash}`, 3, 86400);
    if (!okIp || !okTok) return;
    const [t] = await this.db.select().from(accessTokens).where(eq(accessTokens.tokenHash, hash)).limit(1);
    if (!t) return;
    // Permintaan tautan baru hanya untuk tautan yang sudah tidak aktif; "bukan milik saya" boleh untuk tautan apa pun.
    if (reason === 'baru' && t.isActive) return;
    await this.notifyAdmins(t.companyId, t.respondentId, reason, ip);
  }

  async notMe(ctx: RespondentCtx, res: Response) {
    await this.notifyAdmins(ctx.companyId, ctx.respondentId, 'bukan_saya', ctx.ip);
    await this.sessions.revoke(ctx.sessionId);
    this.sessions.clearRespondentCookie(res);
    return { ok: true };
  }

  private async notifyAdmins(companyId: string, respondentId: string, reason: 'baru' | 'bukan_saya', ip: string | null) {
    const [p] = await this.db
      .select({ name: employees.name, code: employees.code })
      .from(respondents)
      .innerJoin(employees, eq(employees.id, respondents.employeeId))
      .where(and(eq(respondents.id, respondentId), eq(respondents.companyId, companyId)))
      .limit(1);
    if (!p) return;
    const subject =
      reason === 'baru' ? `${p.name} (${p.code}) meminta tautan baru` : `Tautan ${p.name} (${p.code}) dibuka orang lain`;
    const body =
      reason === 'baru'
        ? `${p.name} (${p.code}) membuka tautan lama yang sudah tidak berlaku dan meminta tautan baru.\n\nBuka ONA > Pemantauan > ${p.name}, lalu kirim ulang akses.`
        : `Seseorang yang membuka tautan pribadi ${p.name} (${p.code}) menyatakan bukan orang tersebut.\n\nPeriksa kontak ${p.name} di ONA, perbaiki bila perlu, lalu kirim ulang akses (tautan lama otomatis batal).`;
    for (const a of await this.adminsOf(companyId)) {
      await this.mail.send({
        companyId,
        to: a.email,
        subject,
        text: `Halo ${a.name},\n\n${body}\n\n${config.appUrl}/admin/pemantauan`,
        html: `<p>Halo ${esc(a.name)},</p><p>${esc(body).replace(/\n/g, '<br>')}</p><p><a href="${config.appUrl}/admin/pemantauan">Buka pemantauan</a></p>`,
      });
    }
    await this.audit.log({ companyId, ip }, reason === 'baru' ? 'minta_tautan_baru' : 'tautan_bukan_milik_saya', {
      type: 'respondent',
      id: respondentId,
      actorLabel: 'Responden',
    });
  }

  // ---------------------------------------------------------------- 3. masuk akun

  async loginAccount(dto: { p: string; username: string; password: string }, req: Request, res: Response) {
    const slug = dto.p.trim().toLowerCase();
    const uname = dto.username.trim().toLowerCase();
    const okIp = await this.rl.hit(`rakun:ip:${req.ip ?? '-'}`, 30, 15 * 60);
    const okAcc = await this.rl.hit(`rakun:acc:${slug}:${uname}`, 8, 15 * 60);
    if (!okIp || !okAcc) throw tooMany();
    const [c] = await this.db.select().from(companies).where(eq(companies.slug, slug)).limit(1);
    const [acc] = c
      ? await this.db
          .select()
          .from(respondentAccounts)
          .where(and(eq(respondentAccounts.companyId, c.id), eq(respondentAccounts.username, uname)))
          .limit(1)
      : [];
    const hash = acc?.passwordHash ?? (DUMMY_HASH ??= await bcrypt.hash('tidak-ada-akun', 10));
    const ok = await bcrypt.compare(dto.password, hash);
    if (!c || !acc || !acc.passwordHash || !ok) throw badRequest('login_failed', LOGIN_FAIL);
    if (acc.mustChangePassword && acc.initialPasswordExpiresAt && acc.initialPasswordExpiresAt < new Date()) {
      throw badRequest('initial_expired', 'Kata sandi awal Anda sudah kedaluwarsa (berlaku 7 hari). Minta kata sandi baru ke admin perusahaan.');
    }
    const [r] = await this.db.select().from(respondents).where(and(eq(respondents.id, acc.respondentId), eq(respondents.companyId, c.id))).limit(1);
    if (!r) throw badRequest('login_failed', LOGIN_FAIL);
    await this.rl.reset(`rakun:acc:${slug}:${uname}`);
    const w = await this.waves.byId(r.companyId, r.waveId);
    const old = (req as Request & { cookies?: Record<string, string> }).cookies?.['ona_rsid'];
    if (old) {
      const s = await this.sessions.find(old, 'respondent');
      if (s) await this.sessions.revoke(s.id);
    }
    const expiresAt = new Date((w.endsAt ?? new Date(Date.now() + 30 * DAY)).getTime() + SESSION_AFTER_CLOSE_MS);
    await this.sessions.createRespondentSession(res, req, { respondentId: r.id, companyId: r.companyId, accessTokenId: null, expiresAt });
    await this.db.update(respondents).set({ lastOpenedAt: new Date() }).where(eq(respondents.id, r.id));
    await this.audit.log({ companyId: r.companyId, ip: req.ip ?? null }, 'masuk_akun_responden', { type: 'respondent', id: r.id, actorLabel: 'Responden' });
    return { state: 'ok' as const, mustChangePassword: acc.mustChangePassword };
  }

  /** Lupa username/kata sandi akun responden: respons identik; username ke email terdaftar, permintaan atur ulang ke admin. */
  async forgotAccount(dto: { p: string; kontak: string }, ip: string | null) {
    const slug = dto.p.trim().toLowerCase();
    const kontak = dto.kontak.trim().toLowerCase();
    const okIp = await this.rl.hit(`rlupa:ip:${ip ?? '-'}`, 20, 3600);
    const okK = await this.rl.hit(`rlupa:k:${slug}:${kontak}`, 5, 3600);
    if (!okIp || !okK) return;
    const [c] = await this.db.select().from(companies).where(eq(companies.slug, slug)).limit(1);
    if (!c) return;
    const digits = kontak.replace(/\D/g, '').replace(/^62/, '0');
    const rows = await this.db
      .select({ name: employees.name, code: employees.code, email: employees.email, whatsapp: employees.whatsapp, username: respondentAccounts.username, respondentId: respondents.id })
      .from(respondentAccounts)
      .innerJoin(respondents, eq(respondents.id, respondentAccounts.respondentId))
      .innerJoin(employees, eq(employees.id, respondents.employeeId))
      .where(eq(respondentAccounts.companyId, c.id));
    const hit = rows.find(
      (r) => (r.email && r.email.toLowerCase() === kontak) || (digits.length >= 8 && r.whatsapp && r.whatsapp.replace(/\D/g, '').replace(/^62/, '0') === digits),
    );
    if (!hit) return;
    if (hit.email) {
      await this.mail.send({
        companyId: c.id,
        to: hit.email,
        subject: 'Username survei jaringan kerja Anda',
        text: `Halo ${hit.name},\n\nUsername Anda: ${hit.username}\nMasuk di: ${config.appUrl}/isi/masuk?p=${c.slug}\n\nKata sandi tidak bisa dikirim lewat email. Admin perusahaan sudah diberi tahu untuk membuatkan kata sandi baru dan akan memberikannya langsung kepada Anda.\n\nBila Anda tidak memintanya, abaikan email ini.`,
      });
    }
    for (const a of await this.adminsOf(c.id)) {
      await this.mail.send({
        companyId: c.id,
        to: a.email,
        subject: `${hit.name} (${hit.code}) meminta bantuan masuk akun`,
        text: `Halo ${a.name},\n\n${hit.name} (${hit.code}) lupa username atau kata sandi akun survei. Buat kata sandi awal baru di ONA > Jadwal & akses (daftar akun), lalu berikan langsung ke orangnya.\n\n${config.appUrl}/admin/jadwal`,
      });
    }
    await this.audit.log({ companyId: c.id, ip }, 'minta_bantuan_akun_responden', { type: 'respondent', id: hit.respondentId, actorLabel: 'Responden' });
  }

  async changePassword(ctx: RespondentCtx, password: string) {
    const [acc] = await this.db
      .select()
      .from(respondentAccounts)
      .where(and(eq(respondentAccounts.respondentId, ctx.respondentId), eq(respondentAccounts.companyId, ctx.companyId)))
      .limit(1);
    if (!acc) throw badRequest('no_account', 'Anda masuk lewat tautan pribadi, tidak perlu kata sandi.');
    await this.db
      .update(respondentAccounts)
      .set({ passwordHash: await bcrypt.hash(password, 12), mustChangePassword: false, initialPasswordExpiresAt: null })
      .where(eq(respondentAccounts.respondentId, acc.respondentId));
    // Cabut semua sesi responden lain milik orang ini (mis. perangkat yang dicuri); sesi saat ini tetap.
    await this.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(sessions.kind, 'respondent'),
          eq(sessions.respondentId, ctx.respondentId),
          ne(sessions.id, ctx.sessionId),
          isNull(sessions.revokedAt),
        ),
      );
    await this.audit.log(ctx, 'ganti_kata_sandi_responden', { type: 'respondent', id: ctx.respondentId, actorLabel: 'Responden' });
    return { ok: true };
  }

  // ---------------------------------------------------------------- 4. saya

  async me(ctx: RespondentCtx) {
    const r = await this.respondent(ctx);
    const w = await this.waves.byId(ctx.companyId, r.waveId);
    const q = await this.waves.questionnaire(r.waveId);
    const items = await this.items(r.waveId);
    const company = await this.waves.company(ctx.companyId);
    const [e] = (await this.employeesOf(ctx.companyId)).filter((x) => x.id === r.employeeId);
    const [emp] = await this.db.select({ email: employees.email }).from(employees).where(eq(employees.id, r.employeeId)).limit(1);
    const consent = await this.latestConsent(r.id);
    const ans = await this.db.select().from(answerItems).where(eq(answerItems.respondentId, r.id));
    const ps = await this.db.select({ itemCode: picks.itemCode }).from(picks).where(eq(picks.respondentId, r.id));
    const [acc] = await this.db.select().from(respondentAccounts).where(eq(respondentAccounts.respondentId, r.id)).limit(1);
    const name = e?.name ?? '';
    const partners = await this.db
      .select({ name: users.name })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(and(eq(userRoles.companyId, ctx.companyId), eq(userRoles.role, 'analyst'), eq(userRoles.isPartner, true), isNull(userRoles.deactivatedAt)));
    return {
      firstName: name.split(/\s+/)[0] ?? name,
      fullName: name,
      code: e?.code ?? null,
      division: e?.division ?? null,
      department: e?.department ?? null,
      branch: e?.branch ?? null,
      companyName: company.name,
      wave: { name: w.name, status: w.status, startsAt: w.startsAt, endsAt: w.endsAt, closedAt: closedAtOf(w) },
      estimatedMinutes: q?.estimatedMinutes ?? 12,
      itemCount: items.length,
      pickLimit: w.pickLimit,
      consent: this.consentState(consent),
      consentAt: consent?.createdAt ?? null,
      consentVersion: CONSENT_VERSION,
      consentText: CONSENT_TEXT,
      status: r.status,
      stepsDone: r.stepsDone,
      submittedAt: r.submittedAt,
      items: items.map((it, i) => {
        const a = ans.find((x) => x.itemCode === it.code);
        return {
          no: i + 1,
          code: it.code,
          network: it.network,
          networkLabel: it.networkLabel,
          text: it.text,
          status: a?.status ?? 'unanswered',
          count: ps.filter((p) => p.itemCode === it.code).length,
        };
      }),
      reissued: r.accessReissuedAt != null,
      privacy: PRIVACY_SENTENCE,
      admin: await this.adminContact(ctx.companyId),
      partnerAnalysts: partners.map((p) => p.name),
      channel: r.channel,
      hasEmail: !!emp?.email,
      account: acc ? { mustChangePassword: acc.mustChangePassword } : null,
    };
  }

  // ---------------------------------------------------------------- 5. persetujuan

  async consent(
    ctx: RespondentCtx,
    dto: { agree: boolean; researchOptIn?: boolean; alasan?: { kategori: 'masa_kerja_singkat' | 'cuti_panjang' | 'lainnya'; detail?: string } },
    req: Request,
  ) {
    const r = await this.respondent(ctx);
    this.assertRunning(await this.waves.byId(ctx.companyId, r.waveId));
    await this.db.insert(consents).values({
      companyId: ctx.companyId,
      respondentId: r.id,
      documentVersion: CONSENT_VERSION,
      textHash: sha256(CONSENT_TEXT.join('\n')),
      agreed: dto.agree,
      researchOptIn: dto.agree ? !!dto.researchOptIn : false,
      ip: req.ip ?? null,
      userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300),
    });
    if (dto.agree) {
      if (r.status === 'declined') {
        const steps = await this.recomputeSteps(r.id, (await this.items(r.waveId)).map((i) => i.code));
        await this.db.update(respondents).set({ status: steps > 0 ? 'partial' : 'not_started', stepsDone: steps }).where(eq(respondents.id, r.id));
      }
      await this.audit.log(ctx, 'setujui_persetujuan_peserta', { type: 'respondent', id: r.id, actorLabel: 'Responden', new: { version: CONSENT_VERSION } });
    } else {
      // Tidak ikut: keluar dari penyebut & pengingat; jawaban (bila ada) dihapus.
      await this.db.delete(picks).where(and(eq(picks.respondentId, r.id), eq(picks.companyId, ctx.companyId)));
      await this.db.delete(answerItems).where(and(eq(answerItems.respondentId, r.id), eq(answerItems.companyId, ctx.companyId)));
      await this.db.update(respondents).set({ status: 'declined', stepsDone: 0, submittedAt: null }).where(eq(respondents.id, r.id));
      await this.audit.log(ctx, 'tidak_ikut', { type: 'respondent', id: r.id, actorLabel: 'Responden' });
      // Alasan disimpan terpisah, tanpa id responden dan tanpa waktu (US-62: tidak dikaitkan dengan nama).
      if (dto.alasan)
        await this.db
          .insert(declineReasons)
          .values({ companyId: ctx.companyId, waveId: r.waveId, category: dto.alasan.kategori, reason: dto.alasan.detail ?? null });
    }
    return this.me(ctx);
  }

  // ---------------------------------------------------------------- 6. butir

  async item(ctx: RespondentCtx, code: string) {
    const r = await this.respondent(ctx);
    const items = await this.items(r.waveId);
    const idx = items.findIndex((i) => i.code === code);
    if (idx < 0) throw notFound('Pertanyaan tidak ditemukan.');
    const it = items[idx];
    const all = await this.employeesOf(ctx.companyId);
    const me = all.find((e) => e.id === r.employeeId);
    const [a] = await this.db.select().from(answerItems).where(and(eq(answerItems.respondentId, r.id), eq(answerItems.itemCode, code))).limit(1);
    const ps = await this.db
      .select({ peer: picks.peerEmployeeId, createdAt: picks.createdAt })
      .from(picks)
      .where(and(eq(picks.respondentId, r.id), eq(picks.itemCode, code)))
      .orderBy(picks.createdAt);
    const hidden = !!r.accessReissuedAt && ps.some((p) => p.createdAt < r.accessReissuedAt!);
    // Pilihan bisa memuat pegawai yang sudah dinonaktifkan: ambil langsung.
    const pickedIds = ps.map((p) => p.peer);
    let picked: Person[] = [];
    if (!hidden && pickedIds.length) {
      const byId = new Map(all.map((e) => [e.id, e]));
      picked = pickedIds.map((id) => byId.get(id)).filter((x): x is Emp => !!x).map((e) => this.pub(e));
    }
    const sameDept = me?.departmentId ? all.filter((e) => e.departmentId === me.departmentId && e.id !== me.id) : [];
    sameDept.sort((x, y) => (x.id < y.id ? -1 : 1));
    const rand = rng(r.orderSeed);
    for (let i = sameDept.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [sameDept[i], sameDept[j]] = [sameDept[j], sameDept[i]];
    }
    return {
      no: idx + 1,
      code: it.code,
      network: it.network,
      networkLabel: it.networkLabel,
      text: it.text,
      status: a?.status ?? 'unanswered',
      hidden,
      count: ps.length,
      picks: picked,
      department: me?.department ?? null,
      colleagues: sameDept.slice(0, COLLEAGUE_MAX).map((e) => this.pub(e)),
    };
  }

  // ---------------------------------------------------------------- 7. cari rekan + filter

  private applyFilter(list: Emp[], f: { divisi?: string; departemen?: string; posisi?: string; cabang?: string }) {
    return list.filter(
      (e) =>
        (!f.divisi || e.division === f.divisi) &&
        (!f.departemen || e.department === f.departemen) &&
        (!f.posisi || e.position === f.posisi) &&
        (!f.cabang || e.branch === f.cabang),
    );
  }

  private matches(e: Emp, words: string[], fn: (s: string) => string) {
    const tokens = [...e.name.split(/\s+/), ...(e.alias ? e.alias.split(/\s+/) : [])].filter(Boolean).map(fn);
    const code = e.code.toLowerCase();
    return words.every((w) => code.startsWith(w.toLowerCase()) || tokens.some((t) => t.startsWith(fn(w))));
  }

  async search(
    ctx: RespondentCtx,
    qy: { q?: string; divisi?: string; departemen?: string; posisi?: string; cabang?: string; preset?: 'divisi' | 'cabang'; mulai?: number },
  ) {
    const ok = await this.rl.hit(`rekan:${ctx.respondentId}`, 240, 60);
    if (!ok) throw tooMany('Terlalu banyak pencarian. Tunggu sebentar, lalu coba lagi.');
    const all = await this.employeesOf(ctx.companyId);
    const me = all.find((e) => e.id === ctx.employeeId);
    const others = all.filter((e) => e.id !== ctx.employeeId);
    const f = { divisi: qy.divisi, departemen: qy.departemen, posisi: qy.posisi, cabang: qy.cabang };
    if (qy.preset === 'divisi' && me?.division) f.divisi = me.division;
    if (qy.preset === 'cabang' && me?.branch) f.cabang = me.branch;
    const hasFilter = !!(f.divisi || f.departemen || f.posisi || f.cabang);
    const q = (qy.q ?? '').trim();
    const words = q.split(/\s+/).filter(Boolean);
    if (!hasFilter && q.replace(/\s/g, '').length < 2) return { items: [] as Person[], total: 0, tooShort: true, suggestions: [] as Person[] };
    const base = this.applyFilter(others, f);
    const found = words.length ? base.filter((e) => this.matches(e, words, norm)) : base;
    found.sort((x, y) => x.name.localeCompare(y.name, 'id'));
    let suggestions: Person[] = [];
    if (!found.length && words.length) {
      suggestions = base.filter((e) => this.matches(e, words, loose)).slice(0, 3).map((e) => this.pub(e));
    }
    const from = qy.mulai ?? 0;
    return { items: found.slice(from, from + SEARCH_MAX).map((e) => this.pub(e)), total: found.length, from, tooShort: false, suggestions };
  }

  async filters(ctx: RespondentCtx, f: { divisi?: string; departemen?: string; posisi?: string; cabang?: string }) {
    const everyone = await this.employeesOf(ctx.companyId);
    const all = everyone.filter((e) => e.id !== ctx.employeeId);
    const me = everyone.find((e) => e.id === ctx.employeeId);
    const group = (key: 'divisi' | 'departemen' | 'posisi' | 'cabang', field: 'division' | 'department' | 'position' | 'branch', scope: Emp[]) => {
      const values = Array.from(new Set(scope.map((e) => e[field]).filter((v): v is string => !!v))).sort((a, b) => a.localeCompare(b, 'id'));
      return values.map((v) => ({ value: v, count: this.applyFilter(all, { ...f, [key]: v }).length }));
    };
    const deptScope = f.divisi ? all.filter((e) => e.division === f.divisi) : all;
    const posScope = all.filter((e) => (!f.divisi || e.division === f.divisi) && (!f.departemen || e.department === f.departemen));
    return {
      divisi: group('divisi', 'division', all),
      departemen: group('departemen', 'department', deptScope),
      posisi: f.divisi || f.departemen ? group('posisi', 'position', posScope) : [],
      posisiPerluFilter: !(f.divisi || f.departemen),
      cabang: group('cabang', 'branch', all),
      total: this.applyFilter(all, f).length,
      mine: { divisi: me?.division ?? null, departemen: me?.department ?? null, cabang: me?.branch ?? null },
    };
  }

  // ---------------------------------------------------------------- 8. simpan jawaban

  async saveAnswer(
    ctx: RespondentCtx,
    code: string,
    dto: { mode: 'none' } | { mode: 'picks'; employeeIds: string[]; shownOrder?: Record<string, number> },
    req: Request,
  ) {
    const r = await this.respondent(ctx);
    const w = await this.waves.byId(ctx.companyId, r.waveId);
    this.assertRunning(w);
    await this.assertConsent(r.id);
    const items = await this.items(r.waveId);
    if (!items.some((i) => i.code === code)) throw notFound('Pertanyaan tidak ditemukan.');
    const ids = dto.mode === 'picks' ? dto.employeeIds : [];
    if (new Set(ids).size !== ids.length) throw badRequest('duplicate', 'Nama rekan yang sama dipilih lebih dari sekali.');
    if (ids.length > w.pickLimit) throw badRequest('limit', `Paling banyak ${w.pickLimit} rekan per pertanyaan.`);
    if (ids.includes(r.employeeId)) throw badRequest('self', 'Anda tidak bisa memilih diri sendiri.');
    if (ids.length) {
      const valid = await this.db
        .select({ id: employees.id })
        .from(employees)
        .where(and(eq(employees.companyId, ctx.companyId), inArray(employees.id, ids), eq(employees.isActive, true)));
      if (valid.length !== ids.length) throw badRequest('invalid_peer', 'Ada rekan yang tidak ditemukan. Muat ulang halaman, lalu pilih lagi.');
    }
    const q = await this.waves.questionnaire(r.waveId);
    if (!q) throw notFound('Kuesioner belum tersedia.');

    const existing = await this.db
      .select({ id: picks.id, peer: picks.peerEmployeeId, createdAt: picks.createdAt })
      .from(picks)
      .where(and(eq(picks.respondentId, r.id), eq(picks.itemCode, code)));
    const hidden = !!r.accessReissuedAt && existing.some((p) => p.createdAt < r.accessReissuedAt!);
    const keep = hidden ? [] : existing.filter((p) => ids.includes(p.peer));
    const drop = existing.filter((p) => !keep.includes(p));
    if (drop.length) await this.db.delete(picks).where(inArray(picks.id, drop.map((p) => p.id)));
    const have = new Set(keep.map((p) => p.peer));
    const ua = String(req.headers['user-agent'] ?? '');
    const add = ids.filter((id) => !have.has(id));
    if (add.length) {
      await this.db.insert(picks).values(
        add.map((id) => ({
          companyId: ctx.companyId,
          respondentId: r.id,
          questionnaireId: q.id,
          itemCode: code,
          peerEmployeeId: id,
          shownOrder: dto.mode === 'picks' && typeof dto.shownOrder?.[id] === 'number' ? dto.shownOrder[id] : null,
          sessionId: ctx.sessionId,
          device: deviceOf(ua),
        })),
      );
    }
    const status = dto.mode === 'none' ? 'none' : ids.length ? 'picked' : 'unanswered';
    const now = new Date();
    await this.db
      .insert(answerItems)
      .values({ companyId: ctx.companyId, respondentId: r.id, itemCode: code, status, updatedAt: now })
      .onConflictDoUpdate({ target: [answerItems.respondentId, answerItems.itemCode], set: { status, updatedAt: now } });
    const steps = await this.recomputeSteps(r.id, items.map((i) => i.code));
    const nextStatus = r.status === 'complete' && steps === items.length ? 'complete' : 'partial';
    await this.db
      .update(respondents)
      .set({ status: nextStatus, stepsDone: steps, startedAt: r.startedAt ?? now, submittedAt: nextStatus === 'complete' ? r.submittedAt : null })
      .where(eq(respondents.id, r.id));
    return { code, status, count: ids.length, stepsDone: steps, respondentStatus: nextStatus, savedAt: now };
  }

  // ---------------------------------------------------------------- 9. kirim

  async submit(ctx: RespondentCtx, confirmPattern: boolean) {
    const r = await this.respondent(ctx);
    const w = await this.waves.byId(ctx.companyId, r.waveId);
    this.assertRunning(w);
    await this.assertConsent(r.id);
    const items = await this.items(r.waveId);
    const ans = await this.db.select().from(answerItems).where(eq(answerItems.respondentId, r.id));
    const st = (c: string) => ans.find((a) => a.itemCode === c)?.status ?? 'unanswered';
    const missing = items.filter((i) => st(i.code) === 'unanswered').map((i) => i.code);
    if (missing.length) {
      throw conflict('incomplete', `${missing.length} pertanyaan belum dijawab.`, { items: missing });
    }
    const ps = await this.db.select({ itemCode: picks.itemCode }).from(picks).where(eq(picks.respondentId, r.id));
    const limitItems = items.filter((i) => ps.filter((p) => p.itemCode === i.code).length >= w.pickLimit).map((i) => i.code);
    const noneItems = items.filter((i) => st(i.code) === 'none').map((i) => i.code);
    const isLimit = limitItems.length >= PATTERN_LIMIT_MIN_ITEMS;
    const isNone = noneItems.length >= PATTERN_NONE_MIN_ITEMS;
    if ((isLimit || isNone) && !confirmPattern) {
      throw conflict('pattern_confirm', 'Mohon konfirmasi jawaban Anda.', { limitItems: isLimit ? limitItems : [], noneItems: isNone ? noneItems : [], pickLimit: w.pickLimit });
    }
    if (isLimit) await this.db.insert(patternLogs).values({ companyId: ctx.companyId, respondentId: r.id, kind: 'limit_reached', detail: { items: limitItems } });
    if (isNone) await this.db.insert(patternLogs).values({ companyId: ctx.companyId, respondentId: r.id, kind: 'many_none', detail: { items: noneItems } });
    const now = new Date();
    await this.db.update(respondents).set({ status: 'complete', submittedAt: now, stepsDone: items.length, startedAt: r.startedAt ?? now }).where(eq(respondents.id, r.id));
    await this.audit.log(ctx, 'kirim_jawaban', { type: 'respondent', id: r.id, actorLabel: 'Responden' });
    return { status: 'complete' as const, submittedAt: now };
  }

  // ---------------------------------------------------------------- 10. keluar

  async logout(ctx: RespondentCtx, res: Response) {
    await this.sessions.revoke(ctx.sessionId);
    this.sessions.clearRespondentCookie(res);
    return { ok: true };
  }

  // ---------------------------------------------------------------- 11. data saya

  async copy(ctx: RespondentCtx) {
    const r = await this.respondent(ctx);
    const items = await this.items(r.waveId);
    const all = await this.employeesOf(ctx.companyId);
    const byId = new Map(all.map((e) => [e.id, e]));
    const ans = await this.db.select().from(answerItems).where(eq(answerItems.respondentId, r.id));
    const ps = await this.db
      .select({ itemCode: picks.itemCode, peer: picks.peerEmployeeId, createdAt: picks.createdAt })
      .from(picks)
      .where(eq(picks.respondentId, r.id));
    const [emp] = await this.db.select({ email: employees.email, name: employees.name }).from(employees).where(eq(employees.id, r.employeeId)).limit(1);
    const consent = await this.latestConsent(r.id);
    const summary = items.map((it, i) => {
      const mine = ps.filter((p) => p.itemCode === it.code);
      const hidden = !!r.accessReissuedAt && mine.some((p) => p.createdAt < r.accessReissuedAt!);
      return {
        no: i + 1,
        code: it.code,
        text: it.text,
        status: ans.find((a) => a.itemCode === it.code)?.status ?? 'unanswered',
        count: mine.length,
        hidden,
        names: hidden ? [] : mine.map((p) => byId.get(p.peer)?.name ?? '(pegawai tidak aktif)'),
      };
    });
    const now = new Date();
    await this.db.insert(dataRequests).values({ companyId: ctx.companyId, respondentId: r.id, kind: 'copy', fulfilledAt: now });
    await this.audit.log(ctx, 'minta_salinan_data', { type: 'respondent', id: r.id, actorLabel: 'Responden' });
    // Setelah akses diterbitkan ulang, nama rekan pilihan lama TIDAK dikirim lewat saluran apa pun
    // (layar maupun email; alamat email bisa sudah diganti) — hanya jumlah (kanon §9.2).
    const statusText = (s: (typeof summary)[number]) =>
      s.status === 'none'
        ? 'Tidak ada yang sesuai'
        : s.status === 'picked'
          ? s.hidden
            ? `${s.count} rekan dipilih (nama tidak ditampilkan karena akses Anda diterbitkan ulang)`
            : s.names.join(', ')
          : 'Belum dijawab';
    if (emp?.email) {
      const consentLine = consent ? `Persetujuan: ${this.consentState(consent) === 'agreed' ? 'setuju' : this.consentState(consent) === 'withdrawn' ? 'ditarik' : 'tidak ikut'} (${CONSENT_VERSION}) pada ${fmtWib(consent.createdAt)}` : 'Persetujuan: belum ada';
      const lines = summary.map((s) => `${s.no}. ${s.text}\n   ${statusText(s)}`);
      await this.mail.send({
        companyId: ctx.companyId,
        to: emp.email,
        subject: 'Salinan jawaban survei jaringan kerja Anda',
        text: `Halo ${emp.name},\n\nBerikut salinan jawaban Anda yang tersimpan.\n${consentLine}\n\n${lines.join('\n\n')}\n\nEmail ini dikirim sistem langsung ke Anda. Admin hanya melihat bahwa ada permintaan, bukan isinya.`,
        html: `<p>Halo ${esc(emp.name)},</p><p>Berikut salinan jawaban Anda yang tersimpan.<br>${esc(consentLine)}</p><ol>${summary
          .map((s) => `<li><p>${esc(s.text)}<br><strong>${esc(statusText(s))}</strong></p></li>`)
          .join('')}</ol><p>Email ini dikirim sistem langsung ke Anda. Admin hanya melihat bahwa ada permintaan, bukan isinya.</p>`,
      });
      const [u, d] = emp.email.split('@');
      return { sent: true, to: `${u.slice(0, 2)}${'•'.repeat(Math.max(1, u.length - 2))}@${d}` };
    }
    // Tanpa email: tampilkan di layar. Setelah akses diterbitkan ulang, nama tidak ditampilkan (kanon §9.2).
    return {
      sent: false,
      summary: summary.map((s) => ({ no: s.no, code: s.code, text: s.text, status: s.status, count: s.count, names: s.names, hidden: s.hidden })),
    };
  }

  async withdraw(ctx: RespondentCtx) {
    const r = await this.respondent(ctx);
    const c = await this.latestConsent(r.id);
    const now = new Date();
    if (c && c.agreed && !c.withdrawnAt) await this.db.update(consents).set({ withdrawnAt: now }).where(eq(consents.id, c.id));
    await this.db.delete(picks).where(and(eq(picks.respondentId, r.id), eq(picks.companyId, ctx.companyId)));
    await this.db.delete(answerItems).where(and(eq(answerItems.respondentId, r.id), eq(answerItems.companyId, ctx.companyId)));
    await this.db.update(respondents).set({ status: 'declined', stepsDone: 0, submittedAt: null }).where(eq(respondents.id, r.id));
    await this.db.insert(dataRequests).values({ companyId: ctx.companyId, respondentId: r.id, kind: 'withdraw', fulfilledAt: now });
    await this.audit.log(ctx, 'tarik_persetujuan', { type: 'respondent', id: r.id, actorLabel: 'Responden' });
    return { ok: true };
  }
}
