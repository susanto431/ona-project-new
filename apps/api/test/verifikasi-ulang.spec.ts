import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as bcrypt from 'bcryptjs';
import { eq, like } from 'drizzle-orm';
import { testApp, type TestApp } from './helpers';
import { auditLogs, outbox, rateLimits, sessions, userRoles, users } from '../src/db/schema';
import { DEMO_PASSWORD } from '../src/db/seed';

const FAJAR = 'fajar@mitra-analis.example';
const RINA = 'rina@sinarcontoh.example';
const menitLalu = (m: number) => new Date(Date.now() - m * 60_000);

const kodeTerakhir = async (t: TestApp, to: string) => {
  const rows = (await t.db.select().from(outbox)).filter((m) => m.to === to && /Kode verifikasi Anda: \d{6}/.test(m.text ?? ''));
  rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  return /Kode verifikasi Anda: (\d{6})/.exec(rows[rows.length - 1].text ?? '')![1];
};

/** Tim analis masuk dari perangkat baru (kode email) lalu memilih PT Sinar Contoh. */
async function masukFajar(t: TestApp) {
  const a = t.agent();
  await a.post('/api/auth/login').send({ email: FAJAR, password: DEMO_PASSWORD }).expect(200);
  await a.post('/api/auth/mfa/kirim').expect(200);
  await a.post('/api/auth/mfa/verify').send({ code: await kodeTerakhir(t, FAJAR) }).expect(200);
  await a.post('/api/auth/terms').send({ terms: true, dataProcessing: true }).expect(200);
  await a.post('/api/auth/select').send({ companyId: t.ids.sinarId, role: 'analyst' }).expect(200);
  return a;
}

async function geserWaktuIdentitas(t: TestApp, email: string, m: number) {
  const [u] = await t.db.select().from(users).where(eq(users.email, email));
  await t.db.update(sessions).set({ identityVerifiedAt: menitLalu(m), identityUsedAt: menitLalu(m) }).where(eq(sessions.userId, u.id));
}

describe('G2 · verifikasi ulang 60 menit untuk data dengan identitas peserta', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(async () => t?.close());

  it('kode email saat masuk di perangkat baru sudah membuka izin: HR manager/tim analis tidak memasukkan kode kedua kali', async () => {
    const a = await masukFajar(t);
    const st = (await a.get('/api/auth/verifikasi-ulang/akses').expect(200)).body;
    expect(st.berlaku).toBe(true);
    expect(new Date(st.sampai).getTime()).toBeGreaterThan(Date.now() + 59 * 60_000);
    // Tetap tunduk pada aturan 60 menit tanpa dipakai.
    await geserWaktuIdentitas(t, FAJAR, 61);
    expect((await a.get('/api/auth/verifikasi-ulang/akses').expect(403)).body.code).toBe('perlu_verifikasi_ulang');
  });

  it('masuk tanpa kode karena perangkat diingat → kode tetap diminta saat membuka data dengan identitas', async () => {
    await t.db.delete(rateLimits);
    const a = t.agent();
    await a.post('/api/auth/login').send({ email: FAJAR, password: DEMO_PASSWORD }).expect(200);
    await a.post('/api/auth/mfa/kirim').expect(200);
    await a.post('/api/auth/mfa/verify').send({ code: await kodeTerakhir(t, FAJAR), ingat: true }).expect(200);
    // Masuk lagi di perangkat yang sama (cookie perangkat tepercaya ikut): tanpa kode.
    const r = await a.post('/api/auth/login').send({ email: FAJAR, password: DEMO_PASSWORD }).expect(200);
    expect(r.body.mfa.passed).toBe(true);
    await a.post('/api/auth/select').send({ companyId: t.ids.sinarId, role: 'analyst' }).expect(200);
    expect((await a.get('/api/auth/verifikasi-ulang/akses').expect(403)).body.code).toBe('perlu_verifikasi_ulang');
    expect((await a.get('/api/auth/verifikasi-ulang').expect(200)).body.berlaku).toBe(false);
  });

  it('memilih ulang perusahaan/peran dari peran tim analis mengosongkan izin; kode email memulihkannya', async () => {
    const a = await masukFajar(t);
    await a.get('/api/auth/verifikasi-ulang/akses').expect(200);
    // Pilih peran ulang = izin dikosongkan (data dengan identitas tidak terbawa antarperan/perusahaan).
    await a.post('/api/auth/select').send({ companyId: t.ids.sinarId, role: 'analyst' }).expect(200);
    const r = await a.get('/api/auth/verifikasi-ulang/akses').expect(403);
    expect(r.body.code).toBe('perlu_verifikasi_ulang');
    expect(r.body.message).toMatch(/60 menit/);
    expect((await a.get('/api/auth/verifikasi-ulang').expect(200)).body).toMatchObject({ berlaku: false, sampai: null, menit: 60 });
    const k = await a.post('/api/auth/verifikasi-ulang/kirim').expect(200);
    expect(k.body.tujuan).toMatch(/^fa\*\*\*@/);
    const [m] = (await t.db.select().from(outbox)).filter((x) => x.to === FAJAR).sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime());
    expect(m.subject).toBe('Kode untuk membuka data dengan identitas peserta Capture Network');
    const v = await a.post('/api/auth/verifikasi-ulang/cek').send({ code: await kodeTerakhir(t, FAJAR) }).expect(200);
    expect(v.body.berlaku).toBe(true);
    await a.get('/api/auth/verifikasi-ulang/akses').expect(200);
    const log = await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'verifikasi_ulang_identitas'));
    expect(log.length).toBeGreaterThanOrEqual(1);
  });

  it('di bawah 60 menit tidak dipakai → lolos dan jendela bergeser; lewat 60 menit → kode diminta lagi', async () => {
    const a = await masukFajar(t);
    await a.post('/api/auth/verifikasi-ulang/kirim').expect(200);
    await a.post('/api/auth/verifikasi-ulang/cek').send({ code: await kodeTerakhir(t, FAJAR) }).expect(200);

    await geserWaktuIdentitas(t, FAJAR, 59);
    await a.get('/api/auth/verifikasi-ulang/akses').expect(200);
    // Dipakai barusan → jendela 60 menit dihitung dari sekarang.
    const st = (await a.get('/api/auth/verifikasi-ulang').expect(200)).body;
    expect(new Date(st.sampai).getTime()).toBeGreaterThan(Date.now() + 59 * 60_000);

    await geserWaktuIdentitas(t, FAJAR, 61);
    const r = await a.get('/api/auth/verifikasi-ulang/akses').expect(403);
    expect(r.body.code).toBe('perlu_verifikasi_ulang');
  });

  it('Akhiri menutup izin sebelum 60 menit', async () => {
    const a = await masukFajar(t);
    await a.post('/api/auth/verifikasi-ulang/kirim').expect(200);
    await a.post('/api/auth/verifikasi-ulang/cek').send({ code: await kodeTerakhir(t, FAJAR) }).expect(200);
    await a.post('/api/auth/verifikasi-ulang/akhiri').expect(200);
    await a.get('/api/auth/verifikasi-ulang/akses').expect(403);
  });

  it('5 kode salah → dikunci 15 menit sejak kesalahan ke-5, kode benar pun ditolak', async () => {
    await t.db.delete(rateLimits);
    const a = await masukFajar(t);
    await a.post('/api/auth/verifikasi-ulang/kirim').expect(200);
    const benar = await kodeTerakhir(t, FAJAR);
    const salah = benar === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await a.post('/api/auth/verifikasi-ulang/cek').send({ code: salah }).expect(400);
    const r = await a.post('/api/auth/verifikasi-ulang/cek').send({ code: benar }).expect(429);
    expect(r.body.message).toMatch(/15 menit/);
    const [rl] = await t.db.select().from(rateLimits).where(like(rateLimits.key, 'mfa:%'));
    const sisa = rl.lockedUntil!.getTime() - Date.now();
    expect(sisa).toBeGreaterThan(14 * 60_000);
    expect(sisa).toBeLessThanOrEqual(15 * 60_000);
    // Jendela hitungan sudah lewat, tetapi kunci 15 menit masih berlaku.
    await t.db.update(rateLimits).set({ windowStart: menitLalu(16) }).where(eq(rateLimits.key, rl.key));
    await a.post('/api/auth/verifikasi-ulang/cek').send({ code: benar }).expect(429);
    // 15 menit kemudian: kode benar diterima.
    await t.db.update(rateLimits).set({ lockedUntil: menitLalu(0.1) }).where(eq(rateLimits.key, rl.key));
    await a.post('/api/auth/verifikasi-ulang/cek').send({ code: benar }).expect(200);
    await a.get('/api/auth/verifikasi-ulang/akses').expect(200);
  });

  it('peran tanpa akses data dengan identitas (admin perusahaan) ditolak, bukan diminta kode', async () => {
    const rina = await t.login(RINA);
    const r = await rina.get('/api/auth/verifikasi-ulang/akses').expect(403);
    expect(r.body.code).toBe('forbidden');
    await rina.post('/api/auth/verifikasi-ulang/kirim').expect(403);
  });
});

describe('G2 · peran management (Manajemen perusahaan)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(async () => t?.close());

  it('masuk tanpa verifikasi dua langkah, beranda /hasil, bisa dipilih lewat /auth/select', async () => {
    const [u] = await t.db
      .insert(users)
      .values({ email: 'irawan@sinarcontoh.example', name: 'Irawan Setiadi', passwordHash: await bcrypt.hash(DEMO_PASSWORD, 4), termsAcceptedAt: new Date(), termsAcceptedVersion: 'v1.1' })
      .returning();
    await t.db.insert(userRoles).values({ userId: u.id, companyId: t.ids.sinarId, role: 'management', acceptedAt: new Date() });
    const a = t.agent();
    const r = await a.post('/api/auth/login').send({ email: 'irawan@sinarcontoh.example', password: DEMO_PASSWORD }).expect(200);
    expect(r.body.mfa.required).toBe(false);
    expect(r.body.next).toBe('home');
    expect(r.body.home).toBe('/hasil');
    expect(r.body.active).toMatchObject({ role: 'management' });
    const s = await a.post('/api/auth/select').send({ companyId: t.ids.sinarId, role: 'management' }).expect(200);
    expect(s.body.home).toBe('/hasil');
    // Tidak membuka data G1 milik peran lain (pemantauan, data mentah, verifikasi ulang).
    await a.get('/api/admin/pemantauan/ringkasan').expect(403);
    await a.get('/api/auth/verifikasi-ulang/akses').expect(403);
  });
});
