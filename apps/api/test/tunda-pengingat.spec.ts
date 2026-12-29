import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { testApp, type TestApp } from './helpers';
import { addDays, wibDate } from '../src/common/time';
import { auditLogs, dispatches, employees, respondents, waves } from '../src/db/schema';
import { tundaPengingat } from '../src/db/tunda-pengingat';

const CRON = 'Bearer dev-cron';

describe('tunda pengingat otomatis per cabang (operator)', () => {
  let t: TestApp;
  let surabaya: string[];
  let lain: string[];
  beforeAll(async () => {
    t = await testApp();
    // Semua undangan dianggap sudah lama, supaya hanya penundaan yang menentukan siapa dilewati.
    await t.db.update(dispatches).set({ createdAt: new Date(Date.now() - 48 * 3600_000) }).where(eq(dispatches.kind, 'invitation'));
    const belum = await t.db
      .select({ id: respondents.id, branch: employees.branch })
      .from(respondents)
      .innerJoin(employees, eq(employees.id, respondents.employeeId))
      .where(and(eq(respondents.waveId, t.ids.waveId), eq(respondents.channel, 'email'), inArray(respondents.status, ['not_started', 'partial'])));
    surabaya = belum.filter((r) => r.branch === 'Surabaya').map((r) => r.id);
    lain = belum.filter((r) => r.branch !== 'Surabaya').map((r) => r.id);
  });
  afterAll(async () => t?.close());

  const jalankanCron = async () => {
    await t.db.update(waves).set({ reminderDays: [0, 1, 2, 3, 4, 5, 6, 7], reminderTime: '00:00', lastReminderRunAt: null }).where(eq(waves.id, t.ids.waveId));
    await new Promise((r) => setTimeout(r, 20));
    const since = new Date();
    await t.agent().get('/api/cron/pengingat').set('Authorization', CRON).expect(200);
    const sent = await t.db
      .select({ id: dispatches.respondentId })
      .from(dispatches)
      .where(and(eq(dispatches.waveId, t.ids.waveId), eq(dispatches.kind, 'reminder'), gte(dispatches.createdAt, since)));
    return new Set(sent.map((d) => d.id));
  };

  it('data contoh punya peserta email belum selesai di Surabaya dan di cabang lain', () => {
    expect(surabaya.length).toBeGreaterThan(0);
    expect(lain.length).toBeGreaterThan(0);
  });

  it('pratinjau (tanpa --terapkan) tidak mengubah apa pun', async () => {
    const r = await tundaPengingat(t.db, { perusahaan: 'sinar-contoh', cabang: 'surabaya', sampai: wibDate(new Date()), terapkan: false });
    expect(r.diterapkan).toBe(false);
    expect(r.peserta.length).toBeGreaterThanOrEqual(surabaya.length);
    const n = await t.db.select({ n: sql<number>`count(*)::int` }).from(respondents).where(sql`${respondents.remindersPausedUntil} is not null`);
    expect(n[0].n).toBe(0);
  });

  it('ditunda sampai hari ini: cabang itu dilewati, cabang lain tetap diingatkan, tercatat di riwayat', async () => {
    const today = wibDate(new Date());
    const r = await tundaPengingat(t.db, { perusahaan: 'sinar-contoh', cabang: ' Surabaya ', sampai: today, terapkan: true });
    expect(r.diterapkan).toBe(true);
    const sent = await jalankanCron();
    for (const id of surabaya) expect(sent.has(id)).toBe(false);
    for (const id of lain) expect(sent.has(id)).toBe(true);
    const [log] = await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'tunda_pengingat_otomatis'));
    expect(log.companyId).toBeTruthy();
    expect(log.newValue).toMatchObject({ cabang: 'Surabaya', sampai: today });
  });

  it('sehari setelah tanggal tunda: ikut diingatkan lagi', async () => {
    await t.db.update(respondents).set({ remindersPausedUntil: addDays(wibDate(new Date()), -1) }).where(inArray(respondents.id, surabaya));
    const sent = await jalankanCron();
    for (const id of surabaya) expect(sent.has(id)).toBe(true);
  });

  it('--hapus mengosongkan penundaan', async () => {
    await tundaPengingat(t.db, { perusahaan: 'sinar-contoh', cabang: 'Surabaya', sampai: null, terapkan: true });
    const rows = await t.db.select({ p: respondents.remindersPausedUntil }).from(respondents).where(inArray(respondents.id, surabaya));
    expect(rows.every((x) => x.p === null)).toBe(true);
  });

  it('isian salah ditolak', async () => {
    const base = { perusahaan: 'sinar-contoh', cabang: 'Surabaya', sampai: '2099-01-10', terapkan: false };
    await expect(tundaPengingat(t.db, { ...base, sampai: '10-01-2027' })).rejects.toThrow(/tidak valid/);
    await expect(tundaPengingat(t.db, { ...base, sampai: '2020-01-01' })).rejects.toThrow(/sudah lewat/);
    await expect(tundaPengingat(t.db, { ...base, perusahaan: 'tidak-ada' })).rejects.toThrow(/tidak ditemukan/);
    await expect(tundaPengingat(t.db, { ...base, cabang: 'Cabang Tidak Ada' })).rejects.toThrow(/Tidak ada peserta/);
  });
});
