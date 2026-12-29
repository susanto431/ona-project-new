import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, sql } from 'drizzle-orm';
import { DB, type Db } from './db.module';
import { rateLimits } from '../db/schema';

/** Batas laju berbasis database (tetap berlaku di serverless). */
@Injectable()
export class RateLimitService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Tambah hitungan; kembalikan false bila melewati batas dalam jendela waktu. */
  async hit(key: string, limit: number, windowSec: number): Promise<boolean> {
    return (await this.count(key, windowSec)) <= limit;
  }

  /** Tambah hitungan dan kembalikan jumlah dalam jendela waktu (termasuk yang ini). */
  async count(key: string, windowSec: number): Promise<number> {
    const now = new Date();
    const windowStartMin = new Date(now.getTime() - windowSec * 1000);
    const [row] = await this.db
      .insert(rateLimits)
      .values({ key, count: 1, windowStart: now })
      .onConflictDoUpdate({
        target: rateLimits.key,
        set: {
          count: sql`case when ${rateLimits.windowStart} < ${windowStartMin.toISOString()}::timestamptz then 1 else ${rateLimits.count} + 1 end`,
          windowStart: sql`case when ${rateLimits.windowStart} < ${windowStartMin.toISOString()}::timestamptz then ${now.toISOString()}::timestamptz else ${rateLimits.windowStart} end`,
        },
      })
      .returning({ count: rateLimits.count });
    return row.count;
  }

  /** Kunci sampai `sec` detik dari sekarang (mis. 5 kode salah → 15 menit). Dihapus oleh reset(). */
  async lock(key: string, sec: number) {
    const until = new Date(Date.now() + sec * 1000);
    await this.db
      .insert(rateLimits)
      .values({ key, count: 0, windowStart: new Date(), lockedUntil: until })
      .onConflictDoUpdate({ target: rateLimits.key, set: { lockedUntil: until } });
  }

  /** Waktu akhir kunci bila masih terkunci; null bila tidak. */
  async lockedUntil(key: string): Promise<Date | null> {
    const [r] = await this.db
      .select({ u: rateLimits.lockedUntil })
      .from(rateLimits)
      .where(and(eq(rateLimits.key, key), gt(rateLimits.lockedUntil, new Date())))
      .limit(1);
    return r?.u ?? null;
  }

  async reset(key: string) {
    await this.db.delete(rateLimits).where(eq(rateLimits.key, key));
  }
}
