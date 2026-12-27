/** Ringkasan isi database (untuk memeriksa seed): npx tsx src/db/ringkas.ts */
import { sql } from 'drizzle-orm';
import { createDb } from './client';

(async () => {
  const h = await createDb();
  const q = async (label: string, s: string) => console.log(label, JSON.stringify((await h.db.execute(sql.raw(s))).rows));
  await q('status×kanal', `select status, channel, count(*)::int n from respondents group by 1,2 order by 1,2`);
  await q('per divisi', `select u.name, r.status, count(*)::int n from respondents r join employees e on e.id=r.employee_id join units u on u.id=e.division_id group by 1,2 order by 1,2`);
  await h.close();
})();
