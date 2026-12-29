import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testApp, type TestApp } from './helpers';
import { outbox } from '../src/db/schema';

const RINA = 'rina@sinarcontoh.example';
const SITI = 'siti@sinarcontoh.example'; // kepala divisi

/** A6 · G2: admin perusahaan mengundang peran Manajemen perusahaan (kanon §12.13: maks. 5 orang per perusahaan). */
describe('A6 · undang Manajemen perusahaan', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(async () => t?.close());

  const undang = (a: Awaited<ReturnType<TestApp['login']>>, i: number) =>
    a.post('/api/admin/pengguna/undang').send({ email: `direksi${i}@sinarcontoh.example`, name: `Direksi ${i}`, role: 'management' });

  it('alur undangan sama dengan peran lain: email undangan, tercatat, tampil di daftar dengan batas 5', async () => {
    const rina = await t.login(RINA);
    const r = await rina.post('/api/admin/pengguna/undang').send({ email: 'Irawan@SinarContoh.example', name: 'Irawan Setiadi', role: 'management' }).expect(200);
    expect(r.body.roleId).toBeTruthy();
    expect(r.body.permintaanAkses).toBeNull();

    const mail = (await t.db.select().from(outbox)).filter((m) => m.to === 'irawan@sinarcontoh.example');
    expect(mail).toHaveLength(1);
    expect(mail[0].subject).toBe('Undangan Capture Network · PT Sinar Contoh');
    expect(mail[0].text).toMatch(/sebagai Manajemen perusahaan\./);
    expect(mail[0].text).not.toMatch(/kode 6 angka/);

    const list = (await rina.get('/api/admin/pengguna').expect(200)).body;
    const irawan = list.items.find((i: { email: string }) => i.email === 'irawan@sinarcontoh.example');
    expect(irawan).toMatchObject({ role: 'management', roleLabel: 'Manajemen perusahaan', status: 'invited', mfa: 'Tidak wajib' });
    expect(list.management).toEqual({ used: 1, max: 5 });

    // Peran yang sama dua kali ditolak.
    const dup = await rina.post('/api/admin/pengguna/undang').send({ email: 'irawan@sinarcontoh.example', name: 'Irawan Setiadi', role: 'management' }).expect(409);
    expect(dup.body.code).toBe('already');

    const riwayat = (await rina.get('/api/admin/riwayat').expect(200)).body.items;
    expect(riwayat.some((x: { action: string; detail: string | null }) => x.action === 'undang_pengguna' && /Manajemen perusahaan/.test(x.detail ?? ''))).toBe(true);
  });

  it('orang ke-6 ditolak; setelah satu dinonaktifkan, slot terbuka lagi', async () => {
    const rina = await t.login(RINA);
    for (let i = 1; i <= 4; i++) await undang(rina, i).expect(200);
    const ke6 = await undang(rina, 6).expect(409);
    expect(ke6.body.code).toBe('management_limit');
    expect(ke6.body.message).toBe('Manajemen perusahaan sudah 5 orang (maksimal). Nonaktifkan salah satu dulu.');
    expect(ke6.body.fields.role).toMatch(/maksimal 5 orang/);

    const list = (await rina.get('/api/admin/pengguna').expect(200)).body;
    expect(list.management).toEqual({ used: 5, max: 5 });
    const satu = list.items.find((i: { email: string }) => i.email === 'direksi1@sinarcontoh.example');
    await rina.post(`/api/admin/pengguna/${satu.roleId}/nonaktifkan`).expect(200);
    await undang(rina, 6).expect(200);
  });

  it('hanya admin perusahaan yang bisa mengundang; nilai peran tetap divalidasi', async () => {
    const rina = await t.login(RINA);
    const bad = await rina.post('/api/admin/pengguna/undang').send({ email: 'x@sinarcontoh.example', name: 'X', role: 'operator' }).expect(400);
    expect(bad.body.fields.role).toBe('Pilih satu peran.');
    const siti = await t.login(SITI);
    await siti.post('/api/admin/pengguna/undang').send({ email: 'y@sinarcontoh.example', name: 'Y', role: 'management' }).expect(403);
  });

  it('undangan diterima: buat kata sandi lewat tautan, masuk tanpa kode email, beranda Hasil survei', async () => {
    const mail = (await t.db.select().from(outbox)).filter((m) => m.to === 'direksi6@sinarcontoh.example').pop()!;
    const token = /atur-ulang-sandi\?t=([A-Za-z0-9_-]+)/.exec(mail.text ?? '')![1];
    await t.agent().post('/api/auth/reset').send({ token, password: 'RahasiaBaru2027' }).expect(200);
    const a = t.agent();
    const r = await a.post('/api/auth/login').send({ email: 'direksi6@sinarcontoh.example', password: 'RahasiaBaru2027' }).expect(200);
    expect(r.body.mfa.required).toBe(false);
    await a.post('/api/auth/terms').send({ terms: true, dataProcessing: true }).expect(200);
    const me = (await a.get('/api/auth/me').expect(200)).body;
    expect(me.active).toMatchObject({ role: 'management' });
    expect(me.home).toBe('/hasil');
    // Manajemen tidak membuka layar admin.
    await a.get('/api/admin/pengguna').expect(403);
  });
});
