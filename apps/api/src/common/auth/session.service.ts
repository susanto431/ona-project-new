import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, isNull, ne } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { DB, type Db } from '../db.module';
import { sessions, trustedDevices } from '../../db/schema';
import { newToken, sha256 } from '../crypto';
import { config } from '../../config';
import type { Role } from './context';

export const USER_COOKIE = 'ona_sid';
export const RESP_COOKIE = 'ona_rsid';
export const DEVICE_COOKIE = 'ona_dev';
const DEVICE_TTL_D = 30;
const USER_TTL_H = 12;

@Injectable()
export class SessionService {
  constructor(@Inject(DB) private readonly db: Db) {}

  private cookieOpts(maxAgeMs: number) {
    return { httpOnly: true, secure: config.isProd, sameSite: 'lax' as const, path: '/', maxAge: maxAgeMs };
  }

  async createUserSession(
    res: Response,
    req: Request,
    v: { userId: string; companyId?: string | null; role?: Role | null; mfaPassed: boolean },
  ) {
    const raw = newToken();
    const expiresAt = new Date(Date.now() + USER_TTL_H * 3600_000);
    await this.db.insert(sessions).values({
      id: sha256(raw),
      kind: 'user',
      userId: v.userId,
      companyId: v.companyId ?? null,
      activeRole: v.role ?? null,
      mfaPassed: v.mfaPassed,
      expiresAt,
      ip: req.ip ?? null,
      userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300),
    });
    res.cookie(USER_COOKIE, raw, this.cookieOpts(USER_TTL_H * 3600_000));
    return sha256(raw);
  }

  async createRespondentSession(
    res: Response,
    req: Request,
    v: { respondentId: string; companyId: string; accessTokenId: string | null; expiresAt: Date },
  ) {
    const raw = newToken();
    await this.db.insert(sessions).values({
      id: sha256(raw),
      kind: 'respondent',
      respondentId: v.respondentId,
      companyId: v.companyId,
      accessTokenId: v.accessTokenId,
      mfaPassed: true,
      expiresAt: v.expiresAt,
      ip: req.ip ?? null,
      userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300),
    });
    res.cookie(RESP_COOKIE, raw, this.cookieOpts(Math.max(60_000, v.expiresAt.getTime() - Date.now())));
  }

  async find(raw: string | undefined, kind: 'user' | 'respondent') {
    if (!raw) return null;
    const [s] = await this.db
      .select()
      .from(sessions)
      .where(and(eq(sessions.id, sha256(raw)), eq(sessions.kind, kind), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())))
      .limit(1);
    return s ?? null;
  }

  async update(
    id: string,
    v: Partial<{
      companyId: string | null;
      activeRole: Role | null;
      mfaPassed: boolean;
      downloadUntil: Date | null;
      platformMode: boolean;
      identityVerifiedAt: Date | null;
      identityUsedAt: Date | null;
    }>,
  ) {
    await this.db.update(sessions).set(v).where(eq(sessions.id, id));
  }

  async revoke(id: string) {
    await this.db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, id));
  }

  /** Cabut semua sesi turunan sebuah token akses (dipakai saat akses dikirim ulang). */
  async revokeByAccessToken(accessTokenId: string) {
    await this.db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.accessTokenId, accessTokenId), isNull(sessions.revokedAt)));
  }

  async revokeRespondent(respondentId: string) {
    await this.db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.respondentId, respondentId), isNull(sessions.revokedAt)));
  }

  async revokeUserExcept(userId: string, keepSessionId: string) {
    await this.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.userId, userId), ne(sessions.id, keepSessionId), isNull(sessions.revokedAt)));
  }

  /** Perangkat tepercaya (verifikasi dua langkah tidak diminta lagi selama 30 hari di perangkat ini). */
  async trustDevice(res: Response, req: Request, userId: string) {
    const raw = newToken();
    await this.db.insert(trustedDevices).values({
      id: sha256(raw),
      userId,
      expiresAt: new Date(Date.now() + DEVICE_TTL_D * 86400_000),
      userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300),
    });
    res.cookie(DEVICE_COOKIE, raw, this.cookieOpts(DEVICE_TTL_D * 86400_000));
  }

  async isTrustedDevice(raw: string | undefined, userId: string) {
    if (!raw) return false;
    const [d] = await this.db
      .select({ id: trustedDevices.id })
      .from(trustedDevices)
      .where(and(eq(trustedDevices.id, sha256(raw)), eq(trustedDevices.userId, userId), isNull(trustedDevices.revokedAt), gt(trustedDevices.expiresAt, new Date())))
      .limit(1);
    return !!d;
  }

  async revokeDevices(userId: string) {
    await this.db.update(trustedDevices).set({ revokedAt: new Date() }).where(and(eq(trustedDevices.userId, userId), isNull(trustedDevices.revokedAt)));
  }

  /** Cabut semua sesi mode platform milik pengguna ini (admin platform dinonaktifkan). */
  async revokePlatform(userId: string) {
    await this.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.userId, userId), eq(sessions.platformMode, true), isNull(sessions.revokedAt)));
  }

  async revokeUser(userId: string) {
    await this.db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
  }

  clearUserCookie(res: Response) {
    res.clearCookie(USER_COOKIE, { path: '/' });
  }
  clearRespondentCookie(res: Response) {
    res.clearCookie(RESP_COOKIE, { path: '/' });
  }
}
