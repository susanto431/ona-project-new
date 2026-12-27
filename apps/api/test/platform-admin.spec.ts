/**
 * Admin platform (MVP-D1/D2, US-02): masuk dengan kode email, mode platform, daftarkan perusahaan, kirim ulang,
 * ganti admin, undang/nonaktifkan admin platform, dan batas privasi "Operator tidak bisa membuka data survei".
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, desc, eq, isNull, like } from 'drizzle-orm';
import request from 'supertest';
import { testApp, type TestApp } from './helpers';
import { DEMO_PASSWORD } from '../src/db/seed';
import { auditLogs, outbox, passwordResets, platformAdmins, rateLimits, sessions, userRoles, users } from '../src/db/schema';
import { tambahAdminPlatform } from '../src/db/tambah-admin-platform';
import { config } from '../src/config';

type Agent = ReturnType<typeof request.agent>;
const ADMIN_P = 'admin.platform@hcc.co.id';
const RINA = 'rina@sinarcontoh.example';
const FAJAR = 'fajar@mitra-analis.example';

async function masuk(t: TestApp, email: string, password = DEMO_PASSWORD) {
  await t.db.delete(rateLimits).where(like(rateLimits.key, 'login:%'));
  const a = t.agent();
  const r = await a.post('/api/auth/login').send({ email, password }).expect(200);
  return { a, me: r.body };
}
async function lolosKode(a: Agent) {
  const k = await a.post('/api/auth/mfa/kirim').expect(200);
  return (await a.post('/api/auth/mfa/verify').send({ code: k.body.devCode }).expect(200)).body;
}
/** Masuk penuh sebagai admin platform (kode email → mode platform). */
async function masukPlatform(t: TestApp, email = ADMIN_P, password = DEMO_PASSWORD) {
  const { a } = await masuk(t, email, password);
  const me = await lolosKode(a);
  return { a, me };
}
const tokenDari = (tautan: string) => new URL(tautan).searchParams.get('t')!;
async function tautanTerakhir(t: TestApp, email: string) {
  const [m] = await t.db.select().from(outbox).where(eq(outbox.to, email)).orderBy(desc(outbox.createdAt)).limit(1);
  const url = m.text.match(/https?:\/\/\S+/g)!.find((u) => u.includes('atur-ulang-sandi') || u.endsWith('/masuk'))!;
  return url;
}

describe('admin platform: masuk dan batas akses', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(async () => t?.close());

  it('masuk → wajib kode email → langsung mode platform; daftar perusahaan hanya metadata', async () => {
    const { a, me } = await masuk(t, ADMIN_P);
    expect(me).toMatchObject({ next: 'mfa', mfa: { required: true, passed: false }, platform: { available: true, active: false } });
    // Tanpa kode → semua /api/platform/* ditolak
    await a.get('/api/platform/perusahaan').expect(403);
    await a.post('/api/auth/select').send({ platform: true }).expect(403);
    const after = await lolosKode(a);
    expect(after).toMatchObject({ next: 'home', home: '/platform', platform: { available: true, active: true }, active: null });
    const r = await a.get('/api/platform/perusahaan').expect(200);
    expect(r.body.items.map((i: { nama: string }) => i.nama).sort()).toEqual(['PT Contoh Nusantara', 'PT Sinar Contoh']);
    const sinar = r.body.items.find((i: { kode: string }) => i.kode === 'sinar-contoh');
    expect(sinar).toMatchObject({ survei: 'running', admin: { nama: 'Rina Wulandari', email: RINA, status: 'aktif' } });
    // Tidak ada angka pengisian, pegawai, atau jawaban
    const flat = JSON.stringify(r.body);
    expect(flat).not.toMatch(/complete|percent|persen|pegawai|employee|respond|answer|jawaban|selesai|Dedi Kurniawan/i);
    const [log] = await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'masuk_platform'));
    expect(log).toBeDefined();
  });

  it('admin platform dalam mode platform TIDAK bisa membuka /api/admin/*, pemantauan, data mentah, unit', async () => {
    const { a } = await masukPlatform(t);
    for (const p of ['/api/admin/pegawai', '/api/admin/pengguna', '/api/admin/riwayat', '/api/admin/pemantauan/ringkasan', '/api/admin/pemantauan/orang', '/api/admin/data-mentah', '/api/admin/data-mentah/unduh', '/api/unit/ringkasan']) {
      await a.get(p).expect(403);
    }
    await a.post('/api/admin/data-mentah/kode').expect(403);
    // Tidak punya peran di perusahaan mana pun → tidak bisa memilih perusahaan
    await a.post('/api/auth/select').send({ companyId: t.ids.sinarId, role: 'company_admin' }).expect(403);
    // Responden: sesi pengguna tidak berlaku
    await a.get('/api/r/saya').expect(401);
  });

  it('admin perusahaan, analis, dan tanpa sesi ditolak di /api/platform/*', async () => {
    await t.agent().get('/api/platform/perusahaan').expect(401);
    const { a: rina } = await masuk(t, RINA);
    await rina.get('/api/platform/perusahaan').expect(403);
    await rina.get('/api/platform/admin').expect(403);
    await rina.post('/api/platform/perusahaan').send({ nama: 'PT X', adminNama: 'Abc', adminEmail: 'a@b.co' }).expect(403);
    await rina.post('/api/auth/select').send({ platform: true }).expect(403);
    const { a: fajar } = await masuk(t, FAJAR);
    await lolosKode(fajar);
    await fajar.get('/api/platform/admin').expect(403);
  });

  it('admin platform yang juga punya peran perusahaan: layar pilih menawarkan keduanya; berpindah mode', async () => {
    const [u] = await t.db.select().from(users).where(eq(users.email, ADMIN_P));
    const [role] = await t.db.insert(userRoles).values({ userId: u.id, companyId: t.ids.nusaId, role: 'analyst', acceptedAt: new Date() }).returning();
    const { a, me } = await masukPlatform(t);
    expect(me).toMatchObject({ next: 'pick', platform: { available: true, active: false } });
    expect(me.choices).toHaveLength(1);
    await a.get('/api/platform/perusahaan').expect(403);
    const p = await a.post('/api/auth/select').send({ platform: true }).expect(200);
    expect(p.body).toMatchObject({ home: '/platform', next: 'home', platform: { active: true } });
    await a.get('/api/platform/perusahaan').expect(200);
    await a.post('/api/auth/select').send({ companyId: t.ids.nusaId, role: 'analyst' }).expect(200);
    await a.get('/api/platform/perusahaan').expect(403);
    await a.get('/api/admin/kuesioner').expect(200);
    await t.db.update(userRoles).set({ deactivatedAt: new Date() }).where(eq(userRoles.id, role.id));
  });
});

describe('MVP-D1 perusahaan: daftarkan, kirim ulang, ganti admin', () => {
  let t: TestApp;
  let a: Agent;
  beforeAll(async () => {
    t = await testApp();
    a = (await masukPlatform(t)).a;
  });
  afterAll(async () => t?.close());

  it('daftarkan lewat API → email tidak terkirim (tanpa Resend) → tautan dikembalikan sekali → admin membuat sandi dan masuk', async () => {
    const r = await a.post('/api/platform/perusahaan').send({ nama: 'PT Contoh Jaya', kode: 'contoh-jaya', sebutan: 'Manajer', adminNama: 'Dewi Anggraini', adminEmail: 'Dewi@ContohJaya.co.id' }).expect(201);
    expect(r.body).toMatchObject({ kode: 'contoh-jaya', email: 'dewi@contohjaya.co.id', emailTerkirim: false });
    expect(r.body.tautan).toMatch(/\/atur-ulang-sandi\?t=.+&undangan=1$/);
    const list = (await a.get('/api/platform/perusahaan').expect(200)).body.items;
    const row = list.find((i: { kode: string }) => i.kode === 'contoh-jaya');
    expect(row).toMatchObject({ survei: 'draft', dibuatOleh: 'Admin Platform Contoh', admin: { status: 'gagal', email: 'dewi@contohjaya.co.id' } });
    // Daftar tidak pernah membawa tautan
    expect(JSON.stringify(list)).not.toContain('atur-ulang-sandi');
    const [log] = await t.db.select().from(auditLogs).where(and(eq(auditLogs.action, 'daftar_perusahaan'), eq(auditLogs.companyId, row.id)));
    expect(log.actorLabel).toContain('Admin Platform Contoh');

    const b = t.agent();
    await b.post('/api/auth/reset').send({ token: tokenDari(r.body.tautan), password: 'SandiKuat#2026x' }).expect(200);
    await t.db.delete(rateLimits).where(like(rateLimits.key, 'login:%'));
    await b.post('/api/auth/login').send({ email: 'dewi@contohjaya.co.id', password: 'SandiKuat#2026x' }).expect(200);
    await b.post('/api/auth/terms').send({ terms: true, dataProcessing: true }).expect(200);
    await b.get('/api/admin/pegawai').expect(200);
    const after = (await a.get('/api/platform/perusahaan').expect(200)).body.items.find((i: { kode: string }) => i.kode === 'contoh-jaya');
    expect(after.admin.status).toBe('aktif');
  });

  it('email terkirim (Resend tiruan): tautan TIDAK dikembalikan; status Undangan terkirim', async () => {
    const asli = globalThis.fetch;
    process.env.RESEND_API_KEY = 'uji';
    process.env.MAIL_FROM = 'uji@example.com';
    globalThis.fetch = (async () => new Response('{}', { status: 200 })) as typeof fetch;
    try {
      const r = await a.post('/api/platform/perusahaan').send({ nama: 'PT Kirim Lancar', adminNama: 'Bayu Saputra', adminEmail: 'bayu@kirimlancar.co.id' }).expect(201);
      expect(r.body).toMatchObject({ kode: 'kirim-lancar', emailTerkirim: true });
      expect(r.body.tautan).toBeUndefined();
      const row = (await a.get('/api/platform/perusahaan').expect(200)).body.items.find((i: { kode: string }) => i.kode === 'kirim-lancar');
      expect(row.admin.status).toBe('terkirim');
      expect(new Date(row.admin.berlakuSampai).getTime()).toBeGreaterThan(Date.now() + 71 * 3600_000);
    } finally {
      globalThis.fetch = asli;
      delete process.env.RESEND_API_KEY;
      delete process.env.MAIL_FROM;
    }
  });

  it('isian salah → galat per isian (kode ganda, email tidak valid, kosong)', async () => {
    const r = await a.post('/api/platform/perusahaan').send({ nama: 'PT Sinar Contoh', kode: 'sinar-contoh', adminNama: '', adminEmail: 'rina@' }).expect(400);
    expect(r.body.fields).toEqual({
      kode: 'Kode ini sudah dipakai PT Sinar Contoh. Pakai kode lain, misalnya sinar-contoh-2.',
      adminNama: 'Isi nama admin perusahaan.',
      adminEmail: 'Masukkan email yang valid, contoh nama@contohjaya.co.id.',
    });
    const r2 = await a.post('/api/platform/perusahaan').send({ nama: '', kode: 'Bukan Kode!', adminNama: 'Abc Def', adminEmail: 'a@b.co' }).expect(400);
    expect(r2.body.fields).toMatchObject({ nama: 'Isi nama perusahaan.', kode: 'Pakai huruf kecil, angka, dan tanda hubung saja.' });
  });

  it('kirim ulang: tautan lama langsung tidak berlaku; klik ganda dalam 30 detik tidak membuat tautan kedua', async () => {
    const r = await a.post('/api/platform/perusahaan').send({ nama: 'PT Ulang Kirim', adminNama: 'Lina Marlina', adminEmail: 'lina@ulang.co.id' }).expect(201);
    const lama = tokenDari(r.body.tautan);
    // Tautan baru dibuat < 30 detik lalu → dianggap sudah terkirim
    const ganda = await a.post(`/api/platform/perusahaan/${r.body.id}/kirim-ulang`).expect(200);
    expect(ganda.body).toMatchObject({ sudahDikirim: true });
    expect(ganda.body.tautan).toBeUndefined();
    await t.db.update(passwordResets).set({ createdAt: new Date(Date.now() - 60_000) }).where(isNull(passwordResets.usedAt));
    const k = await a.post(`/api/platform/perusahaan/${r.body.id}/kirim-ulang`).expect(200);
    expect(k.body).toMatchObject({ sudahDikirim: false, emailTerkirim: false, email: 'lina@ulang.co.id' });
    expect(tokenDari(k.body.tautan)).not.toBe(lama);
    expect((await t.agent().post('/api/auth/reset/cek').send({ token: lama }).expect(200)).body.valid).toBe(false);
    expect((await t.agent().post('/api/auth/reset/cek').send({ token: tokenDari(k.body.tautan) }).expect(200)).body.valid).toBe(true);
    // Admin yang sudah aktif tidak perlu kirim ulang
    await a.post(`/api/platform/perusahaan/${t.ids.sinarId}/kirim-ulang`).expect(409);
    const [log] = await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'kirim_ulang_undangan_admin'));
    expect(log.companyId).toBe(r.body.id);
  });

  it('ganti admin (admin lama aktif, cabut): akses lama dicabut SETELAH admin baru menerima undangan', async () => {
    const { a: rina } = await masuk(t, RINA);
    await rina.get('/api/admin/pegawai').expect(200);
    // Email sama dengan admin sekarang ditolak
    const sama = await a.post(`/api/platform/perusahaan/${t.ids.sinarId}/ganti-admin`).send({ nama: 'Rina W', email: RINA, cabutLama: true }).expect(400);
    expect(sama.body.fields.email).toMatch(/sudah admin perusahaan ini/);
    const g = await a.post(`/api/platform/perusahaan/${t.ids.sinarId}/ganti-admin`).send({ nama: 'Agus Baru', email: 'agus.baru@sinarcontoh.example', cabutLama: true }).expect(200);
    expect(g.body).toMatchObject({ akanDicabut: 'Rina Wulandari', dibatalkan: null, emailTerkirim: false });
    // Belum diterima → Rina masih bisa bekerja
    await rina.get('/api/admin/pegawai').expect(200);
    const row = (await a.get('/api/platform/perusahaan').expect(200)).body.items.find((i: { id: string }) => i.id === t.ids.sinarId);
    expect(row.admin).toMatchObject({ nama: 'Agus Baru', status: 'gagal', menggantikan: 'Rina Wulandari' });

    const b = t.agent();
    await b.post('/api/auth/reset').send({ token: tokenDari(g.body.tautan), password: 'SandiKuat#2026x' }).expect(200);
    await t.db.delete(rateLimits).where(like(rateLimits.key, 'login:%'));
    await b.post('/api/auth/login').send({ email: 'agus.baru@sinarcontoh.example', password: 'SandiKuat#2026x' }).expect(200);
    await b.post('/api/auth/terms').send({ terms: true, dataProcessing: true }).expect(200);
    // Admin baru menerima → peran Rina nonaktif dan sesinya dicabut
    await rina.get('/api/admin/pegawai').expect(401);
    const [rr] = await t.db.select().from(userRoles).innerJoin(users, eq(users.id, userRoles.userId)).where(and(eq(users.email, RINA), eq(userRoles.companyId, t.ids.sinarId)));
    expect(rr.user_roles.deactivatedAt).not.toBeNull();
    expect((await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'cabut_admin_lama'))).length).toBe(1);
    await t.db.delete(rateLimits).where(like(rateLimits.key, 'login:%'));
    await t.agent().post('/api/auth/login').send({ email: RINA, password: DEMO_PASSWORD }).expect(400); // tidak punya peran aktif lagi
  });

  it('ganti admin saat admin lama belum menerima: undangan lama langsung dibatalkan', async () => {
    const r = await a.post('/api/platform/perusahaan').send({ nama: 'PT Belum Terima', adminNama: 'Tono Lama', adminEmail: 'tono@belum.co.id' }).expect(201);
    const lama = tokenDari(r.body.tautan);
    const g = await a.post(`/api/platform/perusahaan/${r.body.id}/ganti-admin`).send({ nama: 'Tini Baru', email: 'tini@belum.co.id' }).expect(200);
    expect(g.body).toMatchObject({ dibatalkan: 'Tono Lama', akanDicabut: null });
    expect((await t.agent().post('/api/auth/reset/cek').send({ token: lama }).expect(200)).body.valid).toBe(false);
    const row = (await a.get('/api/platform/perusahaan').expect(200)).body.items.find((i: { id: string }) => i.id === r.body.id);
    expect(row.admin.nama).toBe('Tini Baru');
    expect(row.adminLain).toBe(0);
  });
});

describe('MVP-D2 admin platform: undang, kirim ulang, batalkan, nonaktifkan', () => {
  let t: TestApp;
  let a: Agent;
  beforeAll(async () => {
    t = await testApp();
    a = (await masukPlatform(t)).a;
  });
  afterAll(async () => t?.close());

  it('hanya email @hcc.co.id; nama wajib; ganda ditolak', async () => {
    const r = await a.post('/api/platform/admin').send({ nama: 'Rizky Hidayat', email: 'rizky.hidayat@gmail.com' }).expect(400);
    expect(r.body.fields).toEqual({ email: 'Admin platform hanya untuk tim HCC. Pakai email @hcc.co.id.' });
    const r2 = await a.post('/api/platform/admin').send({ nama: '', email: 'bukan' }).expect(400);
    expect(r2.body.fields).toEqual({ nama: 'Isi nama lengkap.', email: 'Masukkan email yang valid, contoh nama@hcc.co.id.' });
    const r3 = await a.post('/api/platform/admin').send({ nama: 'Siapa Saja', email: ADMIN_P }).expect(409);
    expect(r3.body.fields.email).toBe('Admin Platform Contoh sudah menjadi admin platform.');
  });

  it('undang → admin baru membuat sandi, kode email, syarat → mode platform; tidak bisa menonaktifkan diri sendiri', async () => {
    const u = await a.post('/api/platform/admin').send({ nama: 'Dimas Pratama', email: 'Dimas.Pratama@hcc.co.id' }).expect(201);
    expect(u.body).toMatchObject({ email: 'dimas.pratama@hcc.co.id', emailTerkirim: false });
    const [mail] = await t.db.select().from(outbox).where(eq(outbox.to, 'dimas.pratama@hcc.co.id'));
    expect(mail.subject).toBe('Undangan admin platform Capture Network');
    let list = (await a.get('/api/platform/admin').expect(200)).body.items;
    expect(list.find((i: { email: string }) => i.email === 'dimas.pratama@hcc.co.id')).toMatchObject({ status: 'gagal', terakhirMasuk: null, ditambahkanOleh: 'Admin Platform Contoh' });
    expect(list.find((i: { email: string }) => i.email === ADMIN_P)).toMatchObject({ status: 'aktif', diriSendiri: true, ditambahkanOleh: null });

    const d = t.agent();
    await d.post('/api/auth/reset').send({ token: tokenDari(u.body.tautan), password: 'SandiKuat#2026x' }).expect(200);
    await t.db.delete(rateLimits).where(like(rateLimits.key, 'login:%'));
    const m = await d.post('/api/auth/login').send({ email: 'dimas.pratama@hcc.co.id', password: 'SandiKuat#2026x' }).expect(200);
    expect(m.body.next).toBe('mfa');
    const v = await lolosKode(d);
    expect(v.next).toBe('terms');
    await d.get('/api/platform/perusahaan').expect(403); // syarat belum disetujui
    const s = await d.post('/api/auth/terms').send({ terms: true, dataProcessing: true }).expect(200);
    expect(s.body).toMatchObject({ next: 'home', home: '/platform' });
    await d.get('/api/platform/perusahaan').expect(200);
    list = (await a.get('/api/platform/admin').expect(200)).body.items;
    const dimas = list.find((i: { email: string }) => i.email === 'dimas.pratama@hcc.co.id');
    expect(dimas.status).toBe('aktif');
    expect(dimas.terakhirMasuk).not.toBeNull();

    const self = list.find((i: { diriSendiri: boolean }) => i.diriSendiri);
    const e = await a.post(`/api/platform/admin/${self.id}/nonaktif`).expect(400);
    expect(e.body.code).toBe('self');

    // Nonaktifkan Dimas → sesinya langsung ditolak
    await a.post(`/api/platform/admin/${dimas.id}/nonaktif`).expect(200);
    await d.get('/api/platform/perusahaan').expect(401);
    await t.db.delete(rateLimits).where(like(rateLimits.key, 'login:%'));
    await t.agent().post('/api/auth/login').send({ email: 'dimas.pratama@hcc.co.id', password: 'SandiKuat#2026x' }).expect(400);
    expect((await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'nonaktifkan_admin_platform'))).length).toBe(1);
    list = (await a.get('/api/platform/admin').expect(200)).body.items;
    expect(list.find((i: { email: string }) => i.email === 'dimas.pratama@hcc.co.id').status).toBe('nonaktif');
    // Undang lagi dengan email yang sama boleh
    const lagi = await a.post('/api/platform/admin').send({ nama: 'Dimas Pratama', email: 'dimas.pratama@hcc.co.id' }).expect(201);
    expect(lagi.body.tautan).toMatch(/\/masuk$/); // sudah punya akun dan menyetujui syarat → tautan masuk
  });

  it('admin aktif terakhir tidak bisa dinonaktifkan; sesi admin yang dinonaktifkan langsung ditolak (cek ulang tiap permintaan)', async () => {
    const [me] = await t.db.select().from(platformAdmins).innerJoin(users, eq(users.id, platformAdmins.userId)).where(and(eq(users.email, ADMIN_P), isNull(platformAdmins.deactivatedAt)));
    // Dimas nonaktif (undangan barunya belum diterima) → ia satu-satunya admin aktif: pesan "minimal 1 admin aktif"
    const r2 = await a.post(`/api/platform/admin/${me.platform_admins.id}/nonaktif`).expect(400);
    expect(r2.body.code).toBe('last_admin');
    expect(r2.body.message).toMatch(/Minimal harus ada 1 admin platform aktif/);
    // Dinonaktifkan langsung di database (tanpa mencabut sesi) → penjaga menolak pada permintaan berikutnya
    const k = await masukPlatform(t);
    await t.db.update(platformAdmins).set({ deactivatedAt: new Date() }).where(eq(platformAdmins.id, me.platform_admins.id));
    await k.a.get('/api/platform/admin').expect(403);
    const [s] = await t.db.select().from(sessions).where(and(eq(sessions.userId, me.users.id), isNull(sessions.revokedAt))).orderBy(desc(sessions.createdAt)).limit(1);
    expect(s.platformMode).toBe(false);
    await t.db.update(platformAdmins).set({ deactivatedAt: null }).where(eq(platformAdmins.id, me.platform_admins.id));
    a = (await masukPlatform(t)).a;
  });

  it('kirim ulang dan batalkan undangan admin platform', async () => {
    const u = await a.post('/api/platform/admin').send({ nama: 'Sari Utami', email: 'sari.utami@hcc.co.id' }).expect(201);
    const lama = tokenDari(u.body.tautan);
    await t.db.update(passwordResets).set({ createdAt: new Date(Date.now() - 60_000) }).where(isNull(passwordResets.usedAt));
    const k = await a.post(`/api/platform/admin/${u.body.id}/kirim-ulang`).expect(200);
    expect(tokenDari(k.body.tautan)).not.toBe(lama);
    expect((await t.agent().post('/api/auth/reset/cek').send({ token: lama }).expect(200)).body.valid).toBe(false);
    const row = (await a.get('/api/platform/admin').expect(200)).body.items.find((i: { email: string }) => i.email === 'sari.utami@hcc.co.id');
    expect(row).toMatchObject({ status: 'gagal', dikirimUlang: true });
    await a.post(`/api/platform/admin/${u.body.id}/batalkan`).expect(200);
    expect((await t.agent().post('/api/auth/reset/cek').send({ token: tokenDari(k.body.tautan) }).expect(200)).body.valid).toBe(false);
    const list = (await a.get('/api/platform/admin').expect(200)).body.items;
    expect(list.find((i: { email: string }) => i.email === 'sari.utami@hcc.co.id')).toBeUndefined();
    expect(await tautanTerakhir(t, 'sari.utami@hcc.co.id')).toContain('atur-ulang-sandi');
  });
});

describe('perintah operator platform:admin (fungsi tambahAdminPlatform)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(async () => t?.close());

  it('membuat akun + baris admin platform + tautan 72 jam; menolak domain lain; mengikuti PLATFORM_EMAIL_DOMAIN', async () => {
    const r = await tambahAdminPlatform(t.db, { nama: 'Kartika', email: 'Kartika@HCC.co.id', alamat: 'https://ona.example.app/' });
    expect(r).toMatchObject({ email: 'kartika@hcc.co.id', akunBaru: true, emailTerkirim: false });
    expect(r.tautan).toMatch(/^https:\/\/ona\.example\.app\/atur-ulang-sandi\?t=[A-Za-z0-9_-]+&undangan=1$/);
    expect(r.berlakuSampai!.getTime()).toBeGreaterThan(Date.now() + 71 * 3600_000);
    const [row] = await t.db.select().from(platformAdmins).where(eq(platformAdmins.id, r.id));
    expect(row).toMatchObject({ createdBy: null, acceptedAt: null, deactivatedAt: null });
    const [log] = await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'undang_admin_platform'));
    expect(log.actorLabel).toBe('Operator platform (perintah)');
    await expect(tambahAdminPlatform(t.db, { nama: 'Orang Luar', email: 'orang@gmail.com', alamat: 'https://a.b' })).rejects.toThrow(/hanya untuk tim HCC/);
    await expect(tambahAdminPlatform(t.db, { nama: 'Kartika', email: 'kartika@hcc.co.id', alamat: 'https://a.b' })).rejects.toThrow(/sudah menjadi admin platform/);
    const semula = config.platformEmailDomain;
    (config as { platformEmailDomain: string }).platformEmailDomain = 'contoh-hcc.example';
    try {
      await expect(tambahAdminPlatform(t.db, { nama: 'Budi Hcc', email: 'budi@hcc.co.id', alamat: 'https://a.b' })).rejects.toThrow(/@contoh-hcc\.example/);
      await tambahAdminPlatform(t.db, { nama: 'Budi Hcc', email: 'budi@contoh-hcc.example', alamat: 'https://a.b' });
    } finally {
      (config as { platformEmailDomain: string }).platformEmailDomain = semula;
    }

    // Kartika membuat kata sandi, masuk, kode email, syarat → mode platform
    const a = t.agent();
    await a.post('/api/auth/reset').send({ token: tokenDari(r.tautan), password: 'SandiKuat#2026x' }).expect(200);
    await t.db.delete(rateLimits).where(like(rateLimits.key, 'login:%'));
    await a.post('/api/auth/login').send({ email: 'kartika@hcc.co.id', password: 'SandiKuat#2026x' }).expect(200);
    await lolosKode(a);
    const s = await a.post('/api/auth/terms').send({ terms: true, dataProcessing: true }).expect(200);
    expect(s.body.home).toBe('/platform');
    const [after] = await t.db.select().from(platformAdmins).where(eq(platformAdmins.id, r.id));
    expect(after.acceptedAt).not.toBeNull();
  });
});
