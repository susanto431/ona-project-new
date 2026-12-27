/** Kosongkan database (hapus semua tabel ONA) lalu jalankan migrasi. Tidak berjalan di produksi. */
import { sql } from 'drizzle-orm';
import { config } from '../config';
import { createDb, runMigrations } from './client';

async function main() {
  if (config.isProd) throw new Error('db:reset tidak boleh dijalankan di produksi.');
  const h = await createDb();
  // PostgreSQL (mis. NeonDB produksi) hanya dikosongkan dengan pernyataan tegas; PGlite lokal bebas.
  if (h.kind === 'pg' && !process.argv.includes('--ya-kosongkan-produksi')) {
    await h.close();
    throw new Error('DATABASE_URL menunjuk PostgreSQL. Untuk mengosongkannya jalankan "npm run platform:kosongkan" (memakai .env.produksi).');
  }
  await h.db.execute(sql`drop schema if exists public cascade`);
  await h.db.execute(sql`drop schema if exists drizzle cascade`);
  await h.db.execute(sql`create schema public`);
  await runMigrations(h);
  console.log(
    h.kind === 'pg'
      ? 'Database produksi dikosongkan dan dimigrasi ulang. Daftarkan perusahaan dengan "npm run platform:daftar".'
      : 'Database dikosongkan dan dimigrasi ulang. Lanjutkan dengan "npm run db:seed".',
  );
  await h.close();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
