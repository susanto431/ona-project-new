import { createDb, runMigrations } from './client';

async function main() {
  const h = await createDb();
  await runMigrations(h);
  console.log(`Migrasi selesai (${h.kind === 'pg' ? 'PostgreSQL' : 'PGlite lokal'}).`);
  await h.close();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
