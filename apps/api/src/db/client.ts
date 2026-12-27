import * as fs from 'node:fs';
import * as path from 'node:path';
import type { PgDatabase } from 'drizzle-orm/pg-core';
import { config } from '../config';
import * as schema from './schema';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Db = PgDatabase<any, typeof schema>;
export type DbHandle = { db: Db; kind: 'pg' | 'pglite'; close: () => Promise<void> };

/** SSL diatur lewat opsi `ssl` di bawah; parameter sslmode/channel_binding di URL dibuang agar tidak bentrok. */
function stripSslParams(url: string) {
  const u = new URL(url);
  u.searchParams.delete('sslmode');
  u.searchParams.delete('channel_binding');
  return u.toString();
}

export const MIGRATIONS_DIR = path.join(__dirname, 'migrations');

export async function createDb(opts: { url?: string; memory?: boolean } = {}): Promise<DbHandle> {
  const url = opts.memory ? '' : (opts.url ?? config.databaseUrl);
  if (url) {
    const { Pool } = await import('pg');
    const { drizzle } = await import('drizzle-orm/node-postgres');
    const needsSsl = /sslmode=require|neon\.tech/.test(url);
    const pool = new Pool({
      connectionString: stripSslParams(url),
      ssl: needsSsl ? { rejectUnauthorized: true } : undefined,
      max: config.isProd ? 3 : 5,
    });
    const db = drizzle(pool, { schema }) as unknown as Db;
    return { db, kind: 'pg', close: () => pool.end() };
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  let client;
  if (opts.memory) {
    client = new PGlite();
  } else {
    fs.mkdirSync(config.pgliteDir, { recursive: true });
    client = new PGlite(config.pgliteDir);
  }
  const db = drizzle(client, { schema }) as unknown as Db;
  return { db, kind: 'pglite', close: () => client.close() };
}

export async function runMigrations(h: DbHandle): Promise<void> {
  if (h.kind === 'pg') {
    const { migrate } = await import('drizzle-orm/node-postgres/migrator');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await migrate(h.db as any, { migrationsFolder: MIGRATIONS_DIR });
  } else {
    const { migrate } = await import('drizzle-orm/pglite/migrator');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await migrate(h.db as any, { migrationsFolder: MIGRATIONS_DIR });
  }
}
