import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { and, eq, gt, isNull, or } from 'drizzle-orm';
import type { Request } from 'express';
import { DB, type Db } from '../db.module';
import { accessTokens, platformAdmins, respondents, userRoles, users } from '../../db/schema';
import { ACCESS_KEY, VERIFIKASI_BARU_KEY, type Access } from './decorators';
import { izinIdentitasSampai, VERIFIKASI_BARU_MENIT } from './verifikasi-baru';
import { MFA_ROLES, type RespondentCtx, type UserCtx } from './context';
import { RESP_COOKIE, SessionService, USER_COOKIE } from './session.service';
import { config } from '../../config';
import { AppError, forbidden, unauthorized } from '../errors';
import { HttpStatus } from '@nestjs/common';
import { safeEqual } from '../crypto';

/**
 * Penjaga global (deny by default): setiap handler WAJIB menyatakan @Public, @Roles, @AnyUser,
 * @RespondentOnly, @PlatformOnly, atau @CronOnly. company_id dan peran SELALU dari sesi, tidak pernah dari klien.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    @Inject(DB) private readonly db: Db,
  ) {}

  async canActivate(ec: ExecutionContext): Promise<boolean> {
    const access = this.reflector.getAllAndOverride<Access | undefined>(ACCESS_KEY, [ec.getHandler(), ec.getClass()]);
    const req = ec.switchToHttp().getRequest<Request & { ona?: unknown; cookies?: Record<string, string> }>();
    if (!access) throw forbidden('Endpoint ini belum menyatakan hak akses.');
    if (access.type === 'public') return true;

    if (access.type === 'cron') {
      const h = String(req.headers.authorization ?? '');
      if (!config.cronSecret || !safeEqual(h, `Bearer ${config.cronSecret}`)) throw unauthorized();
      return true;
    }

    if (access.type === 'respondent') {
      const s = await this.sessions.find(req.cookies?.[RESP_COOKIE], 'respondent');
      if (!s || !s.respondentId || !s.companyId) throw unauthorized('Sesi pengisian berakhir. Buka lagi tautan pribadi Anda.');
      if (s.accessTokenId) {
        const [tok] = await this.db.select({ a: accessTokens.isActive }).from(accessTokens).where(eq(accessTokens.id, s.accessTokenId)).limit(1);
        if (!tok?.a) throw unauthorized('Tautan ini sudah diganti. Gunakan tautan terbaru dari admin perusahaan.');
      }
      const [r] = await this.db
        .select({ id: respondents.id, waveId: respondents.waveId, employeeId: respondents.employeeId, companyId: respondents.companyId })
        .from(respondents)
        .where(and(eq(respondents.id, s.respondentId), eq(respondents.companyId, s.companyId)))
        .limit(1);
      if (!r) throw unauthorized();
      const ctx: RespondentCtx = {
        kind: 'respondent',
        sessionId: s.id,
        respondentId: r.id,
        companyId: r.companyId,
        waveId: r.waveId,
        employeeId: r.employeeId,
        accessTokenId: s.accessTokenId,
        ip: req.ip ?? null,
      };
      req.ona = ctx;
      return true;
    }

    // Pengguna platform
    const optional = access.type === 'user' && access.optional === true;
    const s = await this.sessions.find(req.cookies?.[USER_COOKIE], 'user');
    if (!s || !s.userId) {
      if (optional) return true;
      throw unauthorized();
    }
    const [u] = await this.db.select().from(users).where(eq(users.id, s.userId)).limit(1);
    if (!u || !u.isActive) {
      if (optional) return true;
      throw unauthorized();
    }

    let unitId: string | null = null;
    let employeeId: string | null = null;
    if (s.companyId && s.activeRole) {
      // Peran diperiksa ulang setiap permintaan: peran yang dicabut/kedaluwarsa langsung tidak berlaku.
      const now = new Date();
      const [ur] = await this.db
        .select()
        .from(userRoles)
        .where(
          and(
            eq(userRoles.userId, u.id),
            eq(userRoles.companyId, s.companyId),
            eq(userRoles.role, s.activeRole),
            isNull(userRoles.deactivatedAt),
            or(isNull(userRoles.expiresAt), gt(userRoles.expiresAt, now)),
          ),
        )
        .limit(1);
      if (!ur) {
        await this.sessions.update(s.id, { companyId: null, activeRole: null, downloadUntil: null, identityVerifiedAt: null, identityUsedAt: null });
        throw forbidden('Peran Anda di perusahaan ini sudah tidak aktif.');
      }
      unitId = ur.unitId;
      employeeId = ur.employeeId;
    }

    const ctx: UserCtx = {
      kind: 'user',
      sessionId: s.id,
      userId: u.id,
      userName: u.name,
      email: u.email,
      companyId: s.companyId,
      role: s.activeRole,
      unitId,
      employeeId,
      mfaPassed: s.mfaPassed,
      platformMode: s.platformMode,
      ip: req.ip ?? null,
    };
    req.ona = ctx;

    if (access.type === 'platform') {
      // Admin platform diperiksa ulang setiap permintaan: yang dinonaktifkan langsung tidak berlaku.
      const [pa] = await this.db
        .select({ id: platformAdmins.id })
        .from(platformAdmins)
        .where(and(eq(platformAdmins.userId, u.id), isNull(platformAdmins.deactivatedAt)))
        .limit(1);
      if (!pa) {
        if (s.platformMode) await this.sessions.update(s.id, { platformMode: false });
        throw forbidden('Anda bukan admin platform.');
      }
      if (!s.mfaPassed) throw forbidden('Selesaikan verifikasi dua langkah terlebih dahulu.');
      if (!u.termsAcceptedAt) throw forbidden('Setujui syarat dan ketentuan terlebih dahulu.');
      if (!s.platformMode || s.companyId) throw forbidden('Pilih "Admin platform" terlebih dahulu.');
      return true;
    }

    const perluVerifikasiBaru = this.reflector.getAllAndOverride<boolean | undefined>(VERIFIKASI_BARU_KEY, [ec.getHandler(), ec.getClass()]);
    if (access.roles === 'any' && !perluVerifikasiBaru) return true;
    if (!ctx.companyId || !ctx.role) throw forbidden('Pilih perusahaan terlebih dahulu.');
    if (access.roles !== 'any' && !access.roles.includes(ctx.role)) throw forbidden();
    if (MFA_ROLES.includes(ctx.role) && !ctx.mfaPassed) throw forbidden('Selesaikan verifikasi dua langkah terlebih dahulu.');
    if (!u.termsAcceptedAt) throw forbidden('Setujui syarat dan ketentuan terlebih dahulu.');
    if (perluVerifikasiBaru) {
      // Data dengan identitas peserta hanya untuk peran yang wajib verifikasi dua langkah (tim analis, HR manager).
      if (!MFA_ROLES.includes(ctx.role)) throw forbidden();
      const now = new Date();
      if (!izinIdentitasSampai(s, now)) {
        throw new AppError(
          HttpStatus.FORBIDDEN,
          'perlu_verifikasi_ulang',
          `Masukkan kode verifikasi dari email untuk membuka data dengan identitas peserta. Kode diminta lagi bila data tidak dipakai lebih dari ${VERIFIKASI_BARU_MENIT} menit.`,
        );
      }
      await this.sessions.update(s.id, { identityUsedAt: now });
    }
    return true;
  }
}
