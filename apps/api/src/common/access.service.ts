import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DB, type Db } from './db.module';
import { accessTokens } from '../db/schema';
import { decrypt, encrypt, newToken, sha256 } from './crypto';
import { SessionService } from './auth/session.service';
import { config } from '../config';

export const personalLink = (raw: string) => `${config.appUrl}/r/${raw}`;

/** Nomor Indonesia → format wa.me (62…). */
export function waNumber(phone: string): string {
  const d = phone.replace(/\D/g, '');
  if (d.startsWith('62')) return d;
  if (d.startsWith('0')) return `62${d.slice(1)}`;
  return d;
}
export const waLink = (phone: string, text: string) => `https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(text)}`;

@Injectable()
export class AccessService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly sessions: SessionService,
  ) {}

  /** Terbitkan token pertama atau ganti token: token lama dan SEMUA sesinya dicabut. */
  async issue(companyId: string, respondentId: string, actorUserId: string | null): Promise<string> {
    const old = await this.db
      .select({ id: accessTokens.id })
      .from(accessTokens)
      .where(and(eq(accessTokens.respondentId, respondentId), eq(accessTokens.isActive, true)));
    for (const o of old) {
      await this.db.update(accessTokens).set({ isActive: false, revokedAt: new Date() }).where(eq(accessTokens.id, o.id));
      await this.sessions.revokeByAccessToken(o.id);
    }
    const raw = newToken();
    await this.db.insert(accessTokens).values({ companyId, respondentId, tokenHash: sha256(raw), tokenEnc: encrypt(raw), createdBy: actorUserId });
    return raw;
  }

  /** Tautan aktif saat ini (untuk email/WhatsApp pengingat). Null bila belum pernah diterbitkan. */
  async currentLink(respondentId: string): Promise<string | null> {
    const [t] = await this.db
      .select({ enc: accessTokens.tokenEnc })
      .from(accessTokens)
      .where(and(eq(accessTokens.respondentId, respondentId), eq(accessTokens.isActive, true)))
      .limit(1);
    return t ? personalLink(decrypt(t.enc)) : null;
  }
}
