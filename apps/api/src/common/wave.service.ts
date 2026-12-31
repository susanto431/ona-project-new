import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, ne } from 'drizzle-orm';
import { DB, type Db } from './db.module';
import { companies, questionnaires, waves } from '../db/schema';
import { notFound } from './errors';

export type Wave = typeof waves.$inferSelect;
export type EffectiveStatus = 'draft' | 'scheduled' | 'running' | 'closed' | 'cancelled';

/** Status menurut jam server: terjadwal → berjalan saat mulai, berjalan → ditutup saat tutup. */
export function effectiveStatus(w: Wave, now = new Date()): EffectiveStatus {
  if (w.status === 'cancelled' || w.status === 'closed' || w.status === 'draft') return w.status;
  if (w.endsAt && now >= w.endsAt) return 'closed';
  if (w.startsAt && now >= w.startsAt) return 'running';
  return 'scheduled';
}

@Injectable()
export class WaveService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Gelombang aktif perusahaan (MVP: satu gelombang terbaru yang tidak dibatalkan). Status disegarkan menurut jam server. */
  async current(companyId: string): Promise<Wave> {
    const [w] = await this.db
      .select()
      .from(waves)
      .where(and(eq(waves.companyId, companyId), ne(waves.status, 'cancelled')))
      .orderBy(desc(waves.createdAt))
      .limit(1);
    if (!w) throw notFound('Belum ada gelombang survei untuk perusahaan ini.');
    return this.refresh(w);
  }

  /**
   * Gelombang yang dianalisis (G2): gelombang tertutup terbaru. Setelah ukur ulang dijadwalkan (E15), `current()`
   * menunjuk gelombang draf baru, padahal layar analisis dan hasil harus tetap membaca gelombang yang sudah ditutup.
   * Bila belum ada yang tertutup, sama dengan `current()` (layar menampilkan "belum ditutup").
   */
  async untukAnalisis(companyId: string): Promise<Wave> {
    const rows = await this.db
      .select()
      .from(waves)
      .where(and(eq(waves.companyId, companyId), ne(waves.status, 'cancelled')))
      .orderBy(desc(waves.createdAt));
    if (!rows.length) throw notFound('Belum ada gelombang survei untuk perusahaan ini.');
    for (const r of rows) {
      const w = await this.refresh(r);
      if (w.status === 'closed') return w;
    }
    return this.refresh(rows[0]);
  }

  async byId(companyId: string, waveId: string): Promise<Wave> {
    const [w] = await this.db.select().from(waves).where(and(eq(waves.id, waveId), eq(waves.companyId, companyId))).limit(1);
    if (!w) throw notFound();
    return this.refresh(w);
  }

  async refresh(w: Wave): Promise<Wave> {
    const eff = effectiveStatus(w);
    if (eff !== w.status) {
      const patch: Partial<Wave> = { status: eff };
      if (eff === 'closed' && !w.closedAt) patch.closedAt = w.endsAt ?? new Date();
      await this.db.update(waves).set(patch).where(eq(waves.id, w.id));
      return { ...w, ...patch };
    }
    return w;
  }

  async questionnaire(waveId: string) {
    const [q] = await this.db.select().from(questionnaires).where(eq(questionnaires.waveId, waveId)).limit(1);
    return q ?? null;
  }

  async company(companyId: string) {
    const [c] = await this.db.select().from(companies).where(eq(companies.id, companyId)).limit(1);
    if (!c) throw notFound();
    return c;
  }
}
