import { Inject, Injectable } from '@nestjs/common';
import { DB, type Db } from './db.module';
import { auditLogs } from '../db/schema';
import type { Ctx } from './auth/context';

/** Riwayat perubahan (append-only). Jangan pernah menyimpan isi jawaban di sini. */
@Injectable()
export class AuditService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async log(
    ctx: Partial<Ctx> | null,
    action: string,
    obj: { type?: string; id?: string; old?: unknown; new?: unknown; companyId?: string | null; actorLabel?: string } = {},
  ) {
    const c = ctx as Record<string, unknown> | null;
    await this.db.insert(auditLogs).values({
      companyId: (obj.companyId ?? (c?.companyId as string | undefined)) ?? null,
      actorUserId: (c?.userId as string | undefined) ?? null,
      actorLabel: obj.actorLabel ?? ((c?.userName as string | undefined) ?? null),
      action,
      objectType: obj.type ?? null,
      objectId: obj.id ?? null,
      oldValue: (obj.old ?? null) as never,
      newValue: (obj.new ?? null) as never,
      ip: (c?.ip as string | undefined) ?? null,
    });
  }
}
