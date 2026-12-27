import * as path from 'node:path';
import * as fs from 'node:fs';
import { config as loadEnv } from 'dotenv';

/** Akar repo (dua tingkat di atas apps/api). */
export const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

// .env.local di akar repo (tidak pernah di-commit). Variabel yang sudah ada di lingkungan tidak ditimpa.
// Tes (vitest) tidak membaca .env.local: selalu terisolasi dari database dan rahasia lokal.
if (!process.env.VITEST) for (const f of ['.env.local', '.env']) {
  const p = path.join(REPO_ROOT, f);
  if (fs.existsSync(p)) loadEnv({ path: p, override: false, quiet: true } as never);
}

const isProd = process.env.NODE_ENV === 'production';

export const config = {
  isProd,
  isTest: process.env.NODE_ENV === 'test' || !!process.env.VITEST,
  port: Number(process.env.PORT ?? 3000),
  appUrl: (process.env.APP_URL ?? 'http://localhost:5173').replace(/\/$/, ''),
  databaseUrl: process.env.DATABASE_URL ?? '',
  /** Bila DATABASE_URL kosong, pakai PGlite (Postgres dalam proses) di folder ini. */
  pgliteDir: process.env.PGLITE_DIR ?? path.join(REPO_ROOT, '.data', 'pglite'),
  sessionSecret: process.env.SESSION_SECRET ?? (isProd ? '' : 'dev-only-session-secret-ganti-di-produksi'),
  cronSecret: process.env.CRON_SECRET ?? (isProd ? '' : 'dev-cron'),
  timezone: 'Asia/Jakarta',
  /** Hanya email berdomain ini yang boleh menjadi admin platform (MVP-D2). */
  platformEmailDomain: (process.env.PLATFORM_EMAIL_DOMAIN ?? 'hcc.co.id').trim().toLowerCase().replace(/^@/, ''),
  /** Fitur pengembang (kotak surat, kode 2FA bantu) hanya di luar produksi. */
  devTools: !isProd && process.env.ONA_DEV_TOOLS !== '0',
};

if (isProd && (!config.sessionSecret || !config.cronSecret || !config.databaseUrl)) {
  throw new Error('SESSION_SECRET, CRON_SECRET, dan DATABASE_URL wajib diisi di produksi.');
}
