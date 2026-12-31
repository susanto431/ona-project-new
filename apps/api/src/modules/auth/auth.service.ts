import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, isNotNull, isNull, ne, or } from 'drizzle-orm';
import * as bcrypt from 'bcryptjs';
import { randomInt } from 'node:crypto';
import { DB, type Db } from '../../common/db.module';
import { companies, mfaCodes, passwordResets, platformAdmins, resultVersions, sessions, units, userRoles, users, waves } from '../../db/schema';
import { effectiveStatus } from '../../common/wave.service';
import { MFA_ROLES, type Role, type UserCtx } from '../../common/auth/context';
import { newToken, sha256 } from '../../common/crypto';
import { RateLimitService } from '../../common/rate-limit.service';
import { MailService } from '../../common/mail.service';
import { AuditService } from '../../common/audit.service';
import { SessionService } from '../../common/auth/session.service';
import { badRequest, forbidden, tooMany } from '../../common/errors';
import { config } from '../../config';
import { cabutPeranAdmin } from '../platform/undangan';
import { BATAS_KODE_SALAH, izinIdentitasSampai, KUNCI_KODE_MENIT, VERIFIKASI_BARU_MENIT } from '../../common/auth/verifikasi-baru';

const PEMBACA_BANDING: Role[] = ['management', 'hr_manager', 'unit_head'];

let DUMMY_HASH: string | undefined;

export const TERMS_VERSION = 'v1.1 · 27 Des 2026';
/** Pesan gagal masuk pengguna platform: sama untuk semua peran, tidak membocorkan keberadaan akun. */
export const LOGIN_FAIL = 'Email atau kata sandi salah. Coba lagi, atau pilih Lupa kata sandi.';
/** Akun responden masuk dengan username (bukan email), jadi pesannya tetap menyebut username. */
export const LOGIN_FAIL_AKUN = 'Username atau kata sandi salah. Coba lagi atau minta bantuan admin perusahaan.';

/** Beranda per peran (kanon §8 alur masuk). */
/** "fajar@mitra-analis.example" → "fa***@mitra-analis.example" */
export function maskEmail(email: string) {
  const [local, domain] = email.split('@');
  return `${local.slice(0, 2)}***@${domain ?? ''}`;
}

export const HOME_BY_ROLE: Record<Role, string> = {
  company_admin: '/admin',
  unit_head: '/unit',
  analyst: '/admin/kuesioner',
  hr_manager: '/admin/pemantauan', // beranda HR manager di luar MVP: sementara Pemantauan (baca saja)
  operator: '/admin',
  management: '/hasil', // G2 · E7 "Hasil survei" (layar dibuat pembangun G2)
};

/** Beranda mode admin platform (MVP-D1). */
export const PLATFORM_HOME = '/platform';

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

  /** Admin platform aktif (baris platform_admins tanpa deactivated_at). */
  async isPlatformAdmin(userId: string) {
    const [pa] = await this.db
      .select({ id: platformAdmins.id })
      .from(platformAdmins)
      .where(and(eq(platformAdmins.userId, userId), isNull(platformAdmins.deactivatedAt)))
      .limit(1);
    return !!pa;
  }

  /** Verifikasi dua langkah wajib untuk peran yang membuka data dengan identitas peserta dan untuk admin platform. */
  needsMfa(choices: Choice[], platform = false) {
    return platform || choices.some((c) => MFA_ROLES.includes(c.role));
  }

  /** Langkah berikutnya setelah masuk: verifikasi → syarat → pilih perusahaan → beranda. */
  async state(ctx: UserCtx) {
    const [u] = await this.db.select().from(users).where(eq(users.id, ctx.userId)).limit(1);
    const ch = await this.choices(ctx.userId);
    const platform = await this.isPlatformAdmin(ctx.userId);
    const platformActive = platform && !!ctx.platformMode && !ctx.companyId;
    const mfaRequired = this.needsMfa(ch, platform);
    let next: 'mfa' | 'terms' | 'change_password' | 'pick' | 'home' = 'home';
    if (mfaRequired && !ctx.mfaPassed) next = 'mfa';
    else if (!u.termsAcceptedAt) next = 'terms';
    else if (u.mustChangePassword) next = 'change_password';
    else if (!platformActive && (!ctx.companyId || !ctx.role)) next = 'pick';
    const active = ctx.companyId ? ch.find((c) => c.companyId === ctx.companyId && c.role === ctx.role) ?? null : null;
    return {
      user: { id: u.id, name: u.name, email: u.email },
      mfa: { required: mfaRequired, passed: ctx.mfaPassed, email: mfaRequired ? maskEmail(u.email) : null },
      termsAccepted: !!u.termsAcceptedAt,
      termsVersion: TERMS_VERSION,
      active,
      choices: ch.map((c) => ({ ...c, needsMfa: MFA_ROLES.includes(c.role) })),
      /** Pilihan "Admin platform · HCC" (selalu butuh verifikasi dua langkah); active = sesi sedang dalam mode platform. */
      platform: { available: platform, active: platformActive },
      next,
      home: platformActive ? PLATFORM_HOME : active ? await this.beranda(active.role, active.companyId) : null,
      /** Keputusan PO 31 Des: menu "Perbandingan antargelombang" (manajemen, HR manager, kepala divisi) tampil setelah ukur ulang dijadwalkan. */
      ukurUlangTerjadwal: !platformActive && active && PEMBACA_BANDING.includes(active.role) ? await this.adaUkurUlangTerjadwal(active.companyId) : false,
    };
  }

  /** Ada gelombang ukur ulang (punya gelombang sebelumnya) yang tidak dibatalkan dan sudah punya tanggal dibuka. Satu query ringan. */
  private async adaUkurUlangTerjadwal(companyId: string): Promise<boolean> {
    const [w] = await this.db
      .select({ id: waves.id })
      .from(waves)
      .where(and(eq(waves.companyId, companyId), isNotNull(waves.previousWaveId), isNotNull(waves.startsAt), ne(waves.status, 'cancelled')))
      .limit(1);
    return !!w;
  }

  /** Bila hanya ada satu pilihan yang boleh dipakai, langsung pilih. */
  async autoSelect(ctx: UserCtx) {
    if (ctx.companyId || ctx.platformMode) return;
    if (await this.isPlatformAdmin(ctx.userId)) {
      // Admin platform tanpa peran perusahaan → langsung mode platform (setelah verifikasi). Punya keduanya → layar pilih.
      if ((await this.choices(ctx.userId)).length === 0 && ctx.mfaPassed) await this.enterPlatform(ctx);
      return;
    }
    const ch = (await this.choices(ctx.userId)).filter((c) => ctx.mfaPassed || !MFA_ROLES.includes(c.role));
    const uniqueCompanies = new Set(ch.map((c) => c.companyId));
    if (ch.length >= 1 && uniqueCompanies.size === 1) {
      // Satu perusahaan: pilih peran utama (admin > analis > kepala unit > lainnya).
      const order: Role[] = ['company_admin', 'analyst', 'hr_manager', 'management', 'unit_head', 'operator'];
      const pick = [...ch].sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role))[0];
      // Pilihan pertama setelah masuk: izin data dengan identitas dari kode email masuk (bila ada) tetap berlaku.
      await this.sessions.update(ctx.sessionId, { companyId: pick.companyId, activeRole: pick.role, downloadUntil: null, platformMode: false });
      ctx.companyId = pick.companyId;
      ctx.role = pick.role;
      await this.terimaPeran(ctx, pick.companyId, pick.role);
    }
  }

  async select(ctx: UserCtx, companyId: string, role: Role) {
    const ch = await this.choices(ctx.userId);
    const c = ch.find((x) => x.companyId === companyId && x.role === role);
    if (!c) throw forbidden('Anda tidak punya peran ini di perusahaan tersebut.');
    if (MFA_ROLES.includes(role) && !ctx.mfaPassed) throw forbidden('Selesaikan verifikasi dua langkah terlebih dahulu.');
    // Izin data dengan identitas tidak terbawa dari peran yang bisa membukanya (tim analis, HR manager) ke peran/perusahaan lain.
    // Izin dari kode email saat masuk tetap berlaku untuk pilihan pertama (atau setelah peran tanpa akses data dengan identitas).
    const kosongkanIzin = !!ctx.role && MFA_ROLES.includes(ctx.role);
    await this.sessions.update(ctx.sessionId, {
      companyId, activeRole: role, downloadUntil: null, platformMode: false,
      ...(kosongkanIzin ? { identityVerifiedAt: null, identityUsedAt: null } : {}),
    });
    ctx.platformMode = false;
    await this.terimaPeran(ctx, companyId, role);
    await this.audit.log(ctx, 'masuk_sebagai', { companyId, type: 'role', new: { role } });
    return this.beranda(role, companyId);
  }

  /**
   * G2: beranda tim analis menjadi Ruang analisis (/analisis) setelah pengumpulan gelombang terbaru ditutup.
   * HR manager → Hasil survei (/hasil) dan kepala divisi → Hasil divisi (/unit/hasil) setelah hasil gelombang yang sudah
   * ditutup terbit (ada versi berstatus terbit); sebelum itu beranda Gelombang 1.
   */
  private async beranda(role: Role, companyId: string): Promise<string> {
    if (role !== 'analyst' && role !== 'hr_manager' && role !== 'unit_head') return HOME_BY_ROLE[role];
    const rows = await this.db
      .select()
      .from(waves)
      .where(and(eq(waves.companyId, companyId), ne(waves.status, 'cancelled')))
      .orderBy(desc(waves.createdAt));
    const ditutup = rows.find((w) => effectiveStatus(w) === 'closed');
    if (role === 'analyst') {
      // Gelombang ukur ulang (E15) yang masih draf tidak memindahkan beranda: pekerjaan tim analis tetap di gelombang yang
      // sudah ditutup sampai gelombang baru dijadwalkan atau berjalan (lalu Kuesioner/G1 seperti biasa).
      const terbaru = rows[0] ? effectiveStatus(rows[0]) : null;
      return terbaru === 'closed' || (terbaru === 'draft' && !!ditutup) ? '/analisis' : HOME_BY_ROLE[role];
    }
    if (!ditutup) return HOME_BY_ROLE[role];
    const [v] = await this.db
      .select({ id: resultVersions.id })
      .from(resultVersions)
      .where(and(eq(resultVersions.companyId, companyId), eq(resultVersions.waveId, ditutup.id), eq(resultVersions.status, 'terbit')))
      .limit(1);
    return v ? (role === 'hr_manager' ? '/hasil' : '/unit/hasil') : HOME_BY_ROLE[role];
  }

  /**
   * Undangan peran dianggap diterima saat pengguna (yang sudah menyetujui syarat) pertama kali memakai peran itu.
   * Lalu jalankan penggantian admin yang tertunda (MVP-D1 "Ganti admin").
   */
  private async terimaPeran(ctx: UserCtx, companyId: string, role: Role) {
    const [u] = await this.db.select({ t: users.termsAcceptedAt }).from(users).where(eq(users.id, ctx.userId)).limit(1);
    if (!u?.t) return;
    await this.db
      .update(userRoles)
      .set({ acceptedAt: new Date() })
      .where(and(eq(userRoles.userId, ctx.userId), eq(userRoles.companyId, companyId), eq(userRoles.role, role), isNull(userRoles.acceptedAt), isNull(userRoles.deactivatedAt)));
    await this.terapkanPenggantian(ctx);
  }

  /** Admin baru sudah menerima undangan → cabut akses admin lama yang ditandai saat "Ganti admin". */
  async terapkanPenggantian(ctx: UserCtx) {
    const rows = await this.db
      .select()
      .from(userRoles)
      .where(and(eq(userRoles.userId, ctx.userId), isNull(userRoles.deactivatedAt), isNotNull(userRoles.replacesRoleId), isNotNull(userRoles.acceptedAt)));
    for (const r of rows) {
      const lama = await cabutPeranAdmin(this.db, r.replacesRoleId!);
      await this.db.update(userRoles).set({ replacesRoleId: null }).where(eq(userRoles.id, r.id));
      if (lama) {
        const [lu] = await this.db.select({ email: users.email }).from(users).where(eq(users.id, lama.userId)).limit(1);
        await this.audit.log(ctx, 'cabut_admin_lama', { companyId: r.companyId, type: 'user_role', id: lama.id, old: { email: lu?.email } });
      }
    }
  }

  /** Pilih "Admin platform · HCC": sesi tanpa perusahaan aktif, hanya membuka /api/platform/*. */
  async selectPlatform(ctx: UserCtx) {
    if (!(await this.isPlatformAdmin(ctx.userId))) throw forbidden('Anda bukan admin platform.');
    if (!ctx.mfaPassed) throw forbidden('Selesaikan verifikasi dua langkah terlebih dahulu.');
    await this.enterPlatform(ctx);
    return PLATFORM_HOME;
  }

  private async enterPlatform(ctx: UserCtx) {
    await this.sessions.update(ctx.sessionId, { platformMode: true, companyId: null, activeRole: null, downloadUntil: null, identityVerifiedAt: null, identityUsedAt: null });
    ctx.platformMode = true;
    ctx.companyId = null;
    ctx.role = null;
    // Pengguna lama (sudah menyetujui syarat sebelumnya) dianggap menerima undangan saat pertama masuk mode platform.
    const [u] = await this.db.select({ t: users.termsAcceptedAt }).from(users).where(eq(users.id, ctx.userId)).limit(1);
    if (u?.t) {
      await this.db
        .update(platformAdmins)
        .set({ acceptedAt: new Date() })
        .where(and(eq(platformAdmins.userId, ctx.userId), isNull(platformAdmins.acceptedAt), isNull(platformAdmins.deactivatedAt)));
    }
    await this.audit.log(ctx, 'masuk_platform', { type: 'user', id: ctx.userId, companyId: null });
  }

  // ---------- Verifikasi dua langkah lewat email (kode 6 angka, perangkat baru) ----------
  /** Kode uji lokal terakhir per pengguna (hanya bila devTools; tidak pernah di produksi). */
  private devCodes = new Map<string, string>();

  private codeHash(userId: string, code: string) {
    return sha256(`${config.sessionSecret}:${userId}:${code}`);
  }

  /**
   * Kirim kode baru ke email pengguna. Jeda 60 detik antar-kiriman; maks. 5 kiriman per 15 menit.
   * tujuan 'unduh' = kode sebelum mengunduh data mentah (US-65); memakai tabel yang sama, tetapi batasnya terpisah agar unduhan tidak menghabiskan jatah kode masuk.
   * tujuan 'identitas' = verifikasi ulang sebelum membuka data dengan identitas peserta (G2 · US-69), batas kiriman juga terpisah.
   */
  async mfaSend(ctx: UserCtx, untuk: 'masuk' | 'unduh' | 'identitas' = 'masuk') {
    const [u] = await this.db.select().from(users).where(eq(users.id, ctx.userId)).limit(1);
    const tujuan = maskEmail(u.email);
    const [last] = await this.db
      .select()
      .from(mfaCodes)
      .where(eq(mfaCodes.userId, u.id))
      .orderBy(desc(mfaCodes.createdAt))
      .limit(1);
    const sisa = last && !last.usedAt ? Math.ceil((last.createdAt.getTime() + 60_000 - Date.now()) / 1000) : 0;
    if (sisa > 0) return { tujuan, jedaDetik: sisa, devCode: config.devTools ? this.devCodes.get(u.id) : undefined };
    if (!(await this.rl.hit(`mfa-kirim${untuk === 'masuk' ? '' : `-${untuk}`}:${u.id}`, 5, 15 * 60))) throw tooMany('Terlalu sering meminta kode. Coba lagi 15 menit lagi.');
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    // Kode lama tidak berlaku lagi
    await this.db.update(mfaCodes).set({ usedAt: new Date() }).where(and(eq(mfaCodes.userId, u.id), isNull(mfaCodes.usedAt)));
    await this.db.insert(mfaCodes).values({ userId: u.id, codeHash: this.codeHash(u.id, code), expiresAt: new Date(Date.now() + 10 * 60_000) });
    await this.mail.send({
      to: u.email,
      subject:
        untuk === 'unduh'
          ? 'Kode untuk mengunduh data mentah Capture Network'
          : untuk === 'identitas'
            ? 'Kode untuk membuka data dengan identitas peserta Capture Network'
            : 'Kode verifikasi masuk Capture Network',
      text:
        untuk === 'unduh'
          ? `Halo ${u.name},\n\nKode verifikasi Anda: ${code}\nBerlaku 10 menit dan hanya sekali pakai, untuk mengunduh data mentah survei.\n\nBila Anda tidak sedang mengunduh data, jangan berikan kode ini kepada siapa pun dan segera ganti kata sandi Anda.`
          : untuk === 'identitas'
            ? `Halo ${u.name},\n\nKode verifikasi Anda: ${code}\nBerlaku 10 menit dan hanya sekali pakai, untuk membuka data dengan identitas peserta survei. Setelah itu kode diminta lagi bila data tidak dipakai lebih dari ${VERIFIKASI_BARU_MENIT} menit.\n\nBila Anda tidak sedang membuka data peserta, jangan berikan kode ini kepada siapa pun dan segera ganti kata sandi Anda.`
            : `Halo ${u.name},\n\nKode verifikasi Anda: ${code}\nBerlaku 10 menit dan hanya sekali pakai.\n\nBila Anda tidak sedang masuk ke Capture Network, abaikan email ini dan segera ganti kata sandi Anda.`,
    });
    if (config.devTools) this.devCodes.set(u.id, code);
    return { tujuan, jedaDetik: 60, devCode: config.devTools ? code : undefined };
  }

  async mfaVerify(ctx: UserCtx, code: string) {
    await this.consumeCode(ctx, code);
    // G2 · US-69: kode email yang baru dimasukkan di perangkat ini juga membuka izin data dengan identitas peserta
    // (60 menit sejak kode, bergeser setiap dipakai), supaya HR manager/tim analis tidak memasukkan kode kedua kali.
    // Masuk tanpa kode karena perangkat diingat tidak melewati jalur ini, jadi kode tetap diminta saat membuka data itu.
    const now = new Date();
    await this.sessions.update(ctx.sessionId, { mfaPassed: true, identityVerifiedAt: now, identityUsedAt: now });
    ctx.mfaPassed = true;
    await this.audit.log(ctx, 'verifikasi_dua_langkah', { type: 'user', id: ctx.userId });
  }

  /**
   * Cocokkan dan habiskan kode email. Salah 5 kali → dikunci 15 menit sejak kesalahan ke-5 (kode benar pun ditolak).
   * Hitungan dipakai bersama untuk masuk, unduh data mentah, dan verifikasi ulang data dengan identitas.
   */
  async consumeCode(ctx: UserCtx, code: string) {
    const key = `mfa:${ctx.userId}`;
    const pesanKunci = `Kode salah ${BATAS_KODE_SALAH} kali. Coba lagi ${KUNCI_KODE_MENIT} menit lagi.`;
    if (await this.rl.lockedUntil(key)) throw tooMany(pesanKunci);
    const salahKe = await this.rl.count(key, KUNCI_KODE_MENIT * 60);
    if (salahKe > BATAS_KODE_SALAH) {
      await this.rl.lock(key, KUNCI_KODE_MENIT * 60);
      throw tooMany(pesanKunci);
    }
    const clean = code.replace(/\s|-/g, '');
    const [c] = /^\d{6}$/.test(clean)
      ? await this.db
          .select()
          .from(mfaCodes)
          .where(
            and(
              eq(mfaCodes.userId, ctx.userId),
              eq(mfaCodes.codeHash, this.codeHash(ctx.userId, clean)),
              isNull(mfaCodes.usedAt),
              gt(mfaCodes.expiresAt, new Date()),
            ),
          )
          .limit(1)
      : [];
    if (!c) {
      if (salahKe >= BATAS_KODE_SALAH) await this.rl.lock(key, KUNCI_KODE_MENIT * 60);
      throw badRequest('mfa_wrong', 'Kode tidak cocok atau sudah kedaluwarsa. Periksa email terbaru, atau minta kode baru.', { fields: { code: 'Kode tidak cocok.' } });
    }
    await this.db.update(mfaCodes).set({ usedAt: new Date() }).where(eq(mfaCodes.id, c.id));
    await this.rl.reset(`mfa:${ctx.userId}`);
    this.devCodes.delete(ctx.userId);
  }

  // ---------- G2 · US-69: verifikasi ulang untuk data dengan identitas peserta ----------

  async identitasStatus(ctx: UserCtx) {
    const [s] = await this.db
      .select({ identityVerifiedAt: sessions.identityVerifiedAt, identityUsedAt: sessions.identityUsedAt })
      .from(sessions)
      .where(eq(sessions.id, ctx.sessionId))
      .limit(1);
    const sampai = s ? izinIdentitasSampai(s) : null;
    return { berlaku: !!sampai, sampai, menit: VERIFIKASI_BARU_MENIT };
  }

  async identitasVerify(ctx: UserCtx, code: string) {
    await this.consumeCode(ctx, code);
    const now = new Date();
    await this.sessions.update(ctx.sessionId, { identityVerifiedAt: now, identityUsedAt: now });
    await this.audit.log(ctx, 'verifikasi_ulang_identitas', { type: 'user', id: ctx.userId });
    return this.identitasStatus(ctx);
  }

  async identitasAkhiri(ctx: UserCtx) {
    await this.sessions.update(ctx.sessionId, { identityVerifiedAt: null, identityUsedAt: null });
    await this.audit.log(ctx, 'akhiri_akses_identitas', { type: 'user', id: ctx.userId });
    return this.identitasStatus(ctx);
  }

  async acceptTerms(ctx: UserCtx) {
    await this.db
      .update(users)
      .set({ termsAcceptedVersion: TERMS_VERSION, termsAcceptedAt: new Date(), dataProcessingAcceptedAt: new Date() })
      .where(eq(users.id, ctx.userId));
    // Undangan peran dianggap diterima saat pengguna pertama kali menyetujui syarat.
    await this.db.update(userRoles).set({ acceptedAt: new Date() }).where(and(eq(userRoles.userId, ctx.userId), isNull(userRoles.acceptedAt)));
    await this.db
      .update(platformAdmins)
      .set({ acceptedAt: new Date() })
      .where(and(eq(platformAdmins.userId, ctx.userId), isNull(platformAdmins.acceptedAt), isNull(platformAdmins.deactivatedAt)));
    await this.terapkanPenggantian(ctx);
    await this.audit.log(ctx, 'setujui_syarat', { type: 'user', id: ctx.userId, new: { version: TERMS_VERSION } });
  }

  async changePassword(ctx: UserCtx, current: string, next: string) {
    await this.verifyPasswordOf(ctx.userId, current);
    await this.db.update(users).set({ passwordHash: await bcrypt.hash(next, 12), mustChangePassword: false }).where(eq(users.id, ctx.userId));
    // Cabut semua sesi lain milik pengguna ini (mis. perangkat yang dicuri); sesi saat ini tetap.
    await this.sessions.revokeUserExcept(ctx.userId, ctx.sessionId);
    await this.sessions.revokeDevices(ctx.userId);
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
      subject: 'Atur ulang kata sandi Capture Network',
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
    await this.sessions.revokeDevices(r.userId);
    await this.audit.log(null, 'atur_ulang_sandi', { type: 'user', id: r.userId });
  }
}
