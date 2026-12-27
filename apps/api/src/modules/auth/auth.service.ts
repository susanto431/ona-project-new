import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, isNull, or } from 'drizzle-orm';
import * as bcrypt from 'bcryptjs';
import { randomInt } from 'node:crypto';
import { authenticator } from 'otplib';
import * as QRCode from 'qrcode';
import { DB, type Db } from '../../common/db.module';
import { companies, passwordResets, units, userRoles, users } from '../../db/schema';
import { MFA_ROLES, type Role, type UserCtx } from '../../common/auth/context';
import { newToken, sha256 } from '../../common/crypto';
import { RateLimitService } from '../../common/rate-limit.service';
import { MailService } from '../../common/mail.service';
import { AuditService } from '../../common/audit.service';
import { SessionService } from '../../common/auth/session.service';
import { badRequest, forbidden, tooMany } from '../../common/errors';
import { config } from '../../config';

let DUMMY_HASH: string | undefined;

export const TERMS_VERSION = 'v1.1 · 27 Des 2026';
export const LOGIN_FAIL = 'Username atau kata sandi salah. Coba lagi atau minta bantuan admin perusahaan.';

/** Beranda per peran (kanon §8 alur masuk). */
export const HOME_BY_ROLE: Record<Role, string> = {
  company_admin: '/admin',
  unit_head: '/unit',
  analyst: '/admin/kuesioner',
  hr_manager: '/admin/pemantauan', // beranda HR manager di luar MVP: sementara Pemantauan (baca saja)
  operator: '/admin',
};

export type Choice = { companyId: string; companyName: string; role: Role; unitName: string | null; isPartner: boolean; expiresAt: Date | null };

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly rl: RateLimitService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    private readonly sessions: SessionService,
  ) {}

  async checkPassword(email: string, password: string, ip: string | null) {
    const key = email.trim().toLowerCase();
    const okIp = await this.rl.hit(`login:ip:${ip ?? '-'}`, 30, 15 * 60);
    const okAcc = await this.rl.hit(`login:acc:${key}`, 8, 15 * 60);
    const okAll = await this.rl.hit('login:global', 600, 60);
    if (!okIp || !okAcc || !okAll) throw tooMany();
    const [u] = await this.db.select().from(users).where(eq(users.email, key)).limit(1);
    // bcrypt tetap dijalankan walau akun tidak ada, supaya waktu respons tidak membocorkan keberadaan akun.
    const hash = u?.passwordHash ?? (DUMMY_HASH ??= await bcrypt.hash('tidak-ada-akun', 12));
    const ok = await bcrypt.compare(password, hash);
    if (!u || !ok || !u.isActive) throw badRequest('login_failed', LOGIN_FAIL);
    await this.rl.reset(`login:acc:${key}`);
    return u;
  }

  async verifyPasswordOf(userId: string, password: string) {
    const ok = await this.rl.hit(`reauth:${userId}`, 5, 15 * 60);
    if (!ok) throw tooMany();
    const [u] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!u || !(await bcrypt.compare(password, u.passwordHash))) {
      throw badRequest('reauth_failed', 'Kata sandi Anda salah.', { fields: { password: 'Kata sandi Anda salah.' } });
    }
  }

  async choices(userId: string): Promise<Choice[]> {
    const now = new Date();
    const rows = await this.db
      .select({
        companyId: userRoles.companyId,
        companyName: companies.name,
        role: userRoles.role,
        unitName: units.name,
        isPartner: userRoles.isPartner,
        expiresAt: userRoles.expiresAt,
      })
      .from(userRoles)
      .innerJoin(companies, eq(companies.id, userRoles.companyId))
      .leftJoin(units, eq(units.id, userRoles.unitId))
      .where(and(eq(userRoles.userId, userId), isNull(userRoles.deactivatedAt), or(isNull(userRoles.expiresAt), gt(userRoles.expiresAt, now))));
    return rows.filter((r) => r.companyId).map((r) => ({ ...r, companyId: r.companyId as string }));
  }

  needsMfa(choices: Choice[]) {
    return choices.some((c) => MFA_ROLES.includes(c.role));
  }

  /** Langkah berikutnya setelah masuk: verifikasi → syarat → pilih perusahaan → beranda. */
  async state(ctx: UserCtx) {
    const [u] = await this.db.select().from(users).where(eq(users.id, ctx.userId)).limit(1);
    const ch = await this.choices(ctx.userId);
    const mfaRequired = this.needsMfa(ch);
    let next: 'mfa_setup' | 'mfa' | 'terms' | 'change_password' | 'pick' | 'home' = 'home';
    if (mfaRequired && !ctx.mfaPassed) next = u.totpEnabledAt ? 'mfa' : 'mfa_setup';
    else if (!u.termsAcceptedAt) next = 'terms';
    else if (u.mustChangePassword) next = 'change_password';
    else if (!ctx.companyId || !ctx.role) next = 'pick';
    const active = ctx.companyId ? ch.find((c) => c.companyId === ctx.companyId && c.role === ctx.role) ?? null : null;
    return {
      user: { id: u.id, name: u.name, email: u.email },
      mfa: {
        required: mfaRequired,
        enabled: !!u.totpEnabledAt,
        passed: ctx.mfaPassed,
        // Alat uji lokal saja (tidak pernah di produksi): kode 6 angka saat ini untuk masuk ulang.
        devCode: config.devTools && next === 'mfa' && u.totpSecret ? authenticator.generate(u.totpSecret) : undefined,
      },
      termsAccepted: !!u.termsAcceptedAt,
      termsVersion: TERMS_VERSION,
      active,
      choices: ch.map((c) => ({ ...c, needsMfa: MFA_ROLES.includes(c.role) })),
      next,
      home: active ? HOME_BY_ROLE[active.role] : null,
    };
  }

  /** Bila hanya ada satu pilihan yang boleh dipakai, langsung pilih. */
  async autoSelect(ctx: UserCtx) {
    if (ctx.companyId) return;
    const ch = (await this.choices(ctx.userId)).filter((c) => ctx.mfaPassed || !MFA_ROLES.includes(c.role));
    const uniqueCompanies = new Set(ch.map((c) => c.companyId));
    if (ch.length >= 1 && uniqueCompanies.size === 1) {
      // Satu perusahaan: pilih peran utama (admin > analis > kepala unit > lainnya).
      const order: Role[] = ['company_admin', 'analyst', 'hr_manager', 'unit_head', 'operator'];
      const pick = [...ch].sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role))[0];
      await this.sessions.update(ctx.sessionId, { companyId: pick.companyId, activeRole: pick.role });
      ctx.companyId = pick.companyId;
      ctx.role = pick.role;
    }
  }

  async select(ctx: UserCtx, companyId: string, role: Role) {
    const ch = await this.choices(ctx.userId);
    const c = ch.find((x) => x.companyId === companyId && x.role === role);
    if (!c) throw forbidden('Anda tidak punya peran ini di perusahaan tersebut.');
    if (MFA_ROLES.includes(role) && !ctx.mfaPassed) throw forbidden('Selesaikan verifikasi dua langkah terlebih dahulu.');
    await this.sessions.update(ctx.sessionId, { companyId, activeRole: role });
    await this.audit.log(ctx, 'masuk_sebagai', { companyId, type: 'role', new: { role } });
    return HOME_BY_ROLE[role];
  }

  // ---------- Verifikasi dua langkah (TOTP) ----------
  async mfaSetup(ctx: UserCtx) {
    const [u] = await this.db.select().from(users).where(eq(users.id, ctx.userId)).limit(1);
    if (u.totpEnabledAt) throw badRequest('mfa_enabled', 'Verifikasi dua langkah sudah aktif.');
    const secret = u.totpSecret ?? authenticator.generateSecret();
    if (!u.totpSecret) await this.db.update(users).set({ totpSecret: secret }).where(eq(users.id, u.id));
    const uri = authenticator.keyuri(u.email, 'ONA', secret);
    const qr = await QRCode.toDataURL(uri, { margin: 1, width: 192 });
    return { manualKey: secret.match(/.{1,4}/g)?.join(' ') ?? secret, qr, devCode: config.devTools ? authenticator.generate(secret) : undefined };
  }

  async mfaVerify(ctx: UserCtx, code: string) {
    const ok = await this.rl.hit(`mfa:${ctx.userId}`, 5, 15 * 60);
    if (!ok) throw tooMany('Kode salah 5 kali. Coba lagi 15 menit lagi.');
    const [u] = await this.db.select().from(users).where(eq(users.id, ctx.userId)).limit(1);
    if (!u.totpSecret) throw badRequest('mfa_not_setup', 'Pasang aplikasi pembuat kode terlebih dahulu.');
    const clean = code.replace(/\s|-/g, '');
    let valid = /^\d{6}$/.test(clean) && authenticator.check(clean, u.totpSecret);
    let backupUsed = false;
    if (!valid && /^\d{8}$/.test(clean) && u.backupCodeHashes?.length) {
      const h = sha256(clean);
      if (u.backupCodeHashes.includes(h)) {
        valid = true;
        backupUsed = true;
        await this.db.update(users).set({ backupCodeHashes: u.backupCodeHashes.filter((x) => x !== h) }).where(eq(users.id, u.id));
      }
    }
    if (!valid) throw badRequest('mfa_wrong', 'Kode tidak cocok. Periksa jam di ponsel Anda, lalu coba kode terbaru.', { fields: { code: 'Kode tidak cocok.' } });
    await this.rl.reset(`mfa:${ctx.userId}`);
    let backupCodes: string[] | undefined;
    if (!u.totpEnabledAt) {
      backupCodes = Array.from({ length: 8 }, () => String(randomInt(10_000_000, 100_000_000)));
      await this.db
        .update(users)
        .set({ totpEnabledAt: new Date(), backupCodeHashes: backupCodes.map(sha256) })
        .where(eq(users.id, u.id));
      await this.audit.log(ctx, 'aktifkan_verifikasi_dua_langkah', { type: 'user', id: u.id });
    }
    await this.sessions.update(ctx.sessionId, { mfaPassed: true });
    ctx.mfaPassed = true;
    if (backupUsed) await this.audit.log(ctx, 'pakai_kode_cadangan', { type: 'user', id: u.id });
    return { backupCodes };
  }

  async acceptTerms(ctx: UserCtx) {
    await this.db
      .update(users)
      .set({ termsAcceptedVersion: TERMS_VERSION, termsAcceptedAt: new Date(), dataProcessingAcceptedAt: new Date() })
      .where(eq(users.id, ctx.userId));
    // Undangan peran dianggap diterima saat pengguna pertama kali menyetujui syarat.
    await this.db.update(userRoles).set({ acceptedAt: new Date() }).where(and(eq(userRoles.userId, ctx.userId), isNull(userRoles.acceptedAt)));
    await this.audit.log(ctx, 'setujui_syarat', { type: 'user', id: ctx.userId, new: { version: TERMS_VERSION } });
  }

  async changePassword(ctx: UserCtx, current: string, next: string) {
    await this.verifyPasswordOf(ctx.userId, current);
    await this.db.update(users).set({ passwordHash: await bcrypt.hash(next, 12), mustChangePassword: false }).where(eq(users.id, ctx.userId));
    // Cabut semua sesi lain milik pengguna ini (mis. perangkat yang dicuri); sesi saat ini tetap.
    await this.sessions.revokeUserExcept(ctx.userId, ctx.sessionId);
    await this.audit.log(ctx, 'ganti_kata_sandi', { type: 'user', id: ctx.userId });
  }

  // ---------- Lupa kata sandi (respons identik apa pun masukannya) ----------
  async forgot(email: string, ip: string | null) {
    const key = email.trim().toLowerCase();
    const okA = await this.rl.hit(`forgot:acc:${key}`, 5, 3600);
    const okB = await this.rl.hit(`forgot:ip:${ip ?? '-'}`, 20, 3600);
    if (!okA || !okB) return;
    const [u] = await this.db.select().from(users).where(eq(users.email, key)).limit(1);
    if (!u || !u.isActive) return;
    const raw = newToken();
    await this.db.insert(passwordResets).values({ userId: u.id, tokenHash: sha256(raw), expiresAt: new Date(Date.now() + 15 * 60_000) });
    const link = `${config.appUrl}/atur-ulang-sandi?t=${raw}`;
    await this.mail.send({
      to: u.email,
      subject: 'Atur ulang kata sandi ONA',
      text: `Halo ${u.name},\n\nBuka tautan ini dalam 15 menit untuk membuat kata sandi baru:\n${link}\n\nBila Anda tidak memintanya, abaikan email ini.`,
    });
    await this.audit.log(null, 'minta_atur_ulang_sandi', { type: 'user', id: u.id, actorLabel: u.name });
  }

  /** Cek tautan atur ulang/undangan tanpa memakainya (agar halaman bisa langsung menyatakan "tidak berlaku"). */
  async resetValid(token: string, ip: string | null) {
    if (!(await this.rl.hit(`reset-cek:${ip ?? '-'}`, 30, 600))) throw tooMany('Terlalu banyak percobaan. Coba lagi beberapa menit lagi.');
    const [r] = await this.db
      .select({ id: passwordResets.id })
      .from(passwordResets)
      .where(and(eq(passwordResets.tokenHash, sha256(token)), isNull(passwordResets.usedAt), gt(passwordResets.expiresAt, new Date())))
      .limit(1);
    return { valid: !!r };
  }

  async reset(token: string, password: string) {
    const [r] = await this.db
      .select()
      .from(passwordResets)
      .where(and(eq(passwordResets.tokenHash, sha256(token)), isNull(passwordResets.usedAt), gt(passwordResets.expiresAt, new Date())))
      .limit(1);
    if (!r) throw badRequest('reset_invalid', 'Tautan atur ulang sudah tidak berlaku. Minta tautan baru.');
    await this.db.update(passwordResets).set({ usedAt: new Date() }).where(eq(passwordResets.id, r.id));
    await this.db.update(users).set({ passwordHash: await bcrypt.hash(password, 12), mustChangePassword: false }).where(eq(users.id, r.userId));
    await this.sessions.revokeUser(r.userId);
    await this.audit.log(null, 'atur_ulang_sandi', { type: 'user', id: r.userId });
  }
}
