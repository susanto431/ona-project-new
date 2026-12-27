/** Kosongkan database (hapus semua tabel ONA) lalu jalankan migrasi. Tidak berjalan di produksi. */
import { sql } from 'drizzle-orm';
import { config } from '../config';
import { createDb, runMigrations } from './client';

async function main() {
  if (config.isProd) throw new Error('db:reset tidak boleh dijalankan di produksi.');
  const h = await createDb();
  await h.db.execute(sql`drop schema if exists public cascade`);
  await h.db.execute(sql`drop schema if exists drizzle cascade`);
  await h.db.execute(sql`create schema public`);
  await runMigrations(h);
  console.log('Database dikosongkan dan dimigrasi ulang. Lanjutkan dengan "npm run db:seed".');
  await h.close();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
