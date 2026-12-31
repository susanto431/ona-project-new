import { createDb, runMigrations } from './client';

async function main() {
  // Keputusan PO 31 Des 2026: hanya build produksi (main) yang menjalankan migrasi ke Neon.
  // Build preview Vercel (branch lain, termasuk uat) memakai environment yang sama, jadi dilewati.
  if (process.env.VERCEL_ENV === 'preview') {
    console.log('Migrasi dilewati: build preview Vercel. Migrasi hanya berjalan di build produksi (main).');
    return;
  }
  const h = await createDb();
  await runMigrations(h);
  console.log(`Migrasi selesai (${h.kind === 'pg' ? 'PostgreSQL' : 'PGlite lokal'}).`);
  await h.close();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
