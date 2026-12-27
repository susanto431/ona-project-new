import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { desc } from 'drizzle-orm';
import { testApp, type TestApp } from './helpers';
import { outbox } from '../src/db/schema';

describe('masuk dan hak akses dasar', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(async () => t?.close());

  it('admin masuk langsung ke beranda admin tanpa verifikasi dua langkah', async () => {
    const a = t.agent();
    const r = await a.post('/api/auth/login').send({ email: 'rina@sinarcontoh.example', password: 'OnaDemo2026' }).expect(200);
    expect(r.body.next).toBe('home');
    expect(r.body.home).toBe('/admin');
    expect(r.body.mfa.required).toBe(false);
  });

  it('pesan gagal identik untuk akun ada dan tidak ada', async () => {
    const a = await t.agent().post('/api/auth/login').send({ email: 'rina@sinarcontoh.example', password: 'salah' }).expect(400);
    const b = await t.agent().post('/api/auth/login').send({ email: 'tidakada@contoh.example', password: 'salah' }).expect(400);
    expect(a.body.message).toBe(b.body.message);
    expect(a.body.message).not.toMatch(/sisa/i);
  });

  it('tim analis wajib verifikasi dua langkah sebelum memilih perusahaan', async () => {
    const a = t.agent();
    const r = await a.post('/api/auth/login').send({ email: 'fajar@mitra-analis.example', password: 'OnaDemo2026' }).expect(200);
    expect(r.body.next).toBe('mfa_setup');
    await a.post('/api/auth/select').send({ companyId: t.ids.sinarId, role: 'analyst' }).expect(403);
  });

  it('kepala unit diarahkan ke beranda unit', async () => {
    const r = await t.agent().post('/api/auth/login').send({ email: 'budi@sinarcontoh.example', password: 'OnaDemo2026' }).expect(200);
    expect(r.body.home).toBe('/unit');
  });

  it('tanpa sesi: /auth/me menjawab anonim, endpoint pengguna lain ditolak', async () => {
    const r = await t.agent().get('/api/auth/me').expect(200);
    expect(r.body).toEqual({ anonymous: true });
    await t.agent().post('/api/auth/select').send({ companyId: t.ids.sinarId, role: 'company_admin' }).expect(401);
  });

  it('cek tautan atur ulang tanpa memakainya: berlaku → valid; sesudah dipakai → tidak berlaku', async () => {
    await t.agent().post('/api/auth/forgot').send({ email: 'budi@sinarcontoh.example' }).expect(200);
    const [m] = await t.db.select().from(outbox).orderBy(desc(outbox.createdAt)).limit(1);
    const token = /[?&]t=([A-Za-z0-9_-]+)/.exec(m.text ?? '')![1];
    expect((await t.agent().post('/api/auth/reset/cek').send({ token }).expect(200)).body).toEqual({ valid: true });
    // Cek tidak memakai token: masih bisa dipakai sekali
    await t.agent().post('/api/auth/reset').send({ token, password: 'SandiBaru2027q' }).expect(200);
    expect((await t.agent().post('/api/auth/reset/cek').send({ token }).expect(200)).body).toEqual({ valid: false });
    expect((await t.agent().post('/api/auth/reset/cek').send({ token: 'x'.repeat(43) }).expect(200)).body).toEqual({ valid: false });
  });
});
