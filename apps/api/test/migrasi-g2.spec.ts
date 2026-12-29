import { afterAll, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { sql } from 'drizzle-orm';
import { MIGRATIONS_DIR, createDb, runMigrations } from '../src/db/client';

/**
 * Migrasi G2 (0017) harus aman untuk database yang sudah berisi data (produksi berhenti di 0016):
 * hanya menambah, nilai enum `management` bisa ditambahkan di dalam transaksi migrator, dan data lama utuh.
 */
describe('migrasi G2: hanya menambah, aman dari 0016', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ona-migrasi-'));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it('isi 0017 tidak mengubah atau menghapus data', () => {
    const f = fs.readdirSync(MIGRATIONS_DIR).find((x) => x.startsWith('0017_'))!;
    const isi = fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8').replace(/^--.*$/gm, '').replace(/ON (DELETE|UPDATE) no action/g, '');
    expect(isi).not.toMatch(/\b(DROP|DELETE|UPDATE|TRUNCATE|RENAME)\b/i);
    expect(isi).not.toMatch(/ALTER COLUMN/i);
    // Kolom baru di tabel lama selalu boleh kosong (tanpa NOT NULL tanpa default).
    for (const m of isi.matchAll(/ALTER TABLE "[^"]+" ADD COLUMN ([^;]+);/g)) {
      if (/NOT NULL/i.test(m[1])) expect(m[1]).toMatch(/DEFAULT/i);
    }
    // Nilai enum baru tidak dipakai di migrasi yang sama.
    expect(isi.match(/'management'/g)).toHaveLength(1);
  });

  it('database di 0016 berisi data → 0017 berjalan, data utuh, peran management bisa dipakai', async () => {
    // Salin migrasi 0000–0016 ke folder sementara (keadaan produksi sebelum G2).
    const lama = path.join(tmp, 'lama');
    fs.mkdirSync(path.join(lama, 'meta'), { recursive: true });
    const journal = JSON.parse(fs.readFileSync(path.join(MIGRATIONS_DIR, 'meta', '_journal.json'), 'utf8'));
    const entri = journal.entries.filter((e: { idx: number }) => e.idx <= 16);
    for (const e of entri) fs.copyFileSync(path.join(MIGRATIONS_DIR, `${e.tag}.sql`), path.join(lama, `${e.tag}.sql`));
    fs.writeFileSync(path.join(lama, 'meta', '_journal.json'), JSON.stringify({ ...journal, entries: entri }));

    const h = await createDb({ memory: true });
    const { migrate } = await import('drizzle-orm/pglite/migrator');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await migrate(h.db as any, { migrationsFolder: lama });
    await h.db.execute(sql`insert into companies (name, slug) values ('PT Lama', 'pt-lama')`);
    await h.db.execute(sql`insert into users (email, name, password_hash) values ('lama@contoh.example', 'Lama', 'x')`);
    await h.db.execute(sql`insert into user_roles (user_id, company_id, role) select u.id, c.id, 'hr_manager' from users u, companies c`);

    await runMigrations(h);
    const peran = (await h.db.execute(sql`select unnest(enum_range(null::role))::text as v`)).rows.map((r) => (r as { v: string }).v);
    expect(peran).toContain('management');
    const [{ n }] = (await h.db.execute(sql`select count(*)::int as n from user_roles where role = 'hr_manager'`)).rows as { n: number }[];
    expect(n).toBe(1);
    await h.db.execute(sql`insert into user_roles (user_id, company_id, role) select u.id, c.id, 'management' from users u, companies c`);
    await h.db.execute(sql`select identity_verified_at, identity_used_at from sessions limit 1`);
    // Dijalankan lagi: tidak ada yang diulang.
    await runMigrations(h);
    await h.close();
  });
});
