import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { testApp, type TestApp } from './helpers';
import { daftarPerusahaan, buatSlug } from '../src/db/daftar-perusahaan';
import { auditLogs, companies, outbox, questionnaires, userRoles, users, waves } from '../src/db/schema';

/** Alat pemilik platform: daftarkan perusahaan + admin pertama, lalu admin membuat kata sandi dan masuk. */
describe('daftar perusahaan (pemilik platform)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(async () => t?.close());

  it('membuat perusahaan, gelombang draf, kuesioner baku, admin; undangan bisa dipakai untuk masuk', async () => {
    const r = await daftarPerusahaan(t.db, { perusahaan: 'PT Maju  Bersama', adminNama: 'Dewi Admin', adminEmail: ' Dewi@MajuBersama.co.id ', alamat: 'https://ona.example.app/' });
    expect(r).toMatchObject({ slug: 'maju-bersama', akunBaru: true, emailTerkirim: false });
    expect(r.tautan).toMatch(/^https:\/\/ona\.example\.app\/atur-ulang-sandi\?t=[A-Za-z0-9_-]+&undangan=1$/);
    const [c] = await t.db.select().from(companies).where(eq(companies.id, r.companyId));
    expect(c).toMatchObject({ name: 'PT Maju Bersama', unitHeadTitle: 'Kepala divisi' });
    const [w] = await t.db.select().from(waves).where(eq(waves.companyId, r.companyId));
    expect(w.status).toBe('draft');
    const [q] = await t.db.select().from(questionnaires).where(eq(questionnaires.waveId, w.id));
    expect(q.items.length).toBeGreaterThan(0);
    const [role] = await t.db.select().from(userRoles).where(eq(userRoles.companyId, r.companyId));
    expect(role.role).toBe('company_admin');
    const [mail] = await t.db.select().from(outbox).where(eq(outbox.to, 'dewi@majubersama.co.id'));
    expect(mail.text).toContain(r.tautan);
    const [log] = await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'daftar_perusahaan'));
    expect(log.actorLabel).toBe('Pemilik platform');

    // Admin membuat kata sandi dari tautan undangan, lalu masuk ke perusahaannya
    const token = new URL(r.tautan).searchParams.get('t')!;
    const a = t.agent();
    await a.post('/api/auth/reset').send({ token, password: 'SandiKuat#2026x' }).expect(200);
    await a.post('/api/auth/login').send({ email: 'dewi@majubersama.co.id', password: 'SandiKuat#2026x' }).expect(200);
    await a.post('/api/auth/terms').send({ terms: true, dataProcessing: true }).expect(200);
    await a.post('/api/auth/select').send({ companyId: r.companyId, role: 'company_admin' }).expect(200);
    const pg = (await a.get('/api/admin/pegawai').expect(200)).body;
    expect(pg.employees).toHaveLength(0);
    // Tidak melihat perusahaan lain
    await a.post('/api/auth/select').send({ companyId: t.ids.sinarId, role: 'company_admin' }).expect(403);
  });

  it('menolak slug ganda dan masukan tidak valid; email yang sudah terdaftar dipakai ulang', async () => {
    await expect(daftarPerusahaan(t.db, { perusahaan: 'PT Maju Bersama', adminNama: 'X Y Z', adminEmail: 'x@y.co', alamat: 'https://a.b' })).rejects.toThrow(/sudah dipakai/);
    await expect(daftarPerusahaan(t.db, { perusahaan: 'PT Baru', adminNama: 'X Y Z', adminEmail: 'bukan-email', alamat: 'https://a.b' })).rejects.toThrow(/Email admin/);
    const r = await daftarPerusahaan(t.db, { perusahaan: 'CV Kedua', adminNama: 'Dewi Admin', adminEmail: 'dewi@majubersama.co.id', alamat: 'https://a.b' });
    expect(r.akunBaru).toBe(false);
    expect(r.tautan).toBe('https://a.b/masuk'); // sudah punya kata sandi & menyetujui syarat
    expect((await t.db.select().from(users).where(eq(users.email, 'dewi@majubersama.co.id'))).length).toBe(1);
    expect(buatSlug('PT. Sinar Abadi Tbk')).toBe('sinar-abadi-tbk');
  });
});
