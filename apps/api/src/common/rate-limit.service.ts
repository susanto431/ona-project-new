import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DB, type Db } from './db.module';
import { rateLimits } from '../db/schema';

/** Batas laju berbasis database (tetap berlaku di serverless). */
@Injectable()
export class RateLimitService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Tambah hitungan; kembalikan false bila melewati batas dalam jendela waktu. */
  async hit(key: string, limit: number, windowSec: number): Promise<boolean> {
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
    return row.count <= limit;
  }

  async reset(key: string) {
    await this.db.delete(rateLimits).where(eq(rateLimits.key, key));
  }
}
