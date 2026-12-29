import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, inArray, like, sql } from 'drizzle-orm';
import { issueTokenFor, testApp, type TestApp } from './helpers';
import { LaporanBukanSayaService, TUNDA_LAPORAN_MS } from '../src/common/laporan-bukan-saya.service';
import { accessTokens, auditLogs, employees, notMeReports, outbox, respondents } from '../src/db/schema';

/** MVP-B1d: "Saya bukan …" dengan konfirmasi, email ke admin ditunda 30 menit, "dibuka" dari tombol Mulai. */
describe('MVP-B1d: laporan "Saya bukan …" dan status dibuka', () => {
  let t: TestApp;
  let laporan: LaporanBukanSayaService;
  let kode: string[];
  const nanti = (menit = 31) => new Date(Date.now() + menit * 60_000);
  const emailLaporan = async () => t.db.select().from(outbox).where(like(outbox.subject, 'Perlu dicek: tautan %'));

  async function buka(code: string) {
    const tok = await issueTokenFor(t, code);
    const a = t.agent();
    expect((await a.post('/api/r/buka').send({ token: tok.token }).expect(200)).body.state).toBe('ok');
    return { a, ...tok };
  }
  const dibuka = async (id: string) => (await t.db.select({ v: respondents.lastOpenedAt }).from(respondents).where(eq(respondents.id, id)))[0].v;

  beforeAll(async () => {
    t = await testApp();
    laporan = t.app.get(LaporanBukanSayaService);
    const rows = await t.db
      .select({ code: employees.code })
      .from(respondents)
      .innerJoin(employees, eq(employees.id, respondents.employeeId))
      .where(and(eq(respondents.waveId, t.ids.waveId), eq(respondents.status, 'not_started'), inArray(respondents.channel, ['email', 'whatsapp'])))
      .orderBy(employees.code);
    kode = rows.map((r) => r.code);
    expect(kode.length).toBeGreaterThanOrEqual(6);
    // Mulai dari nol: data contoh boleh punya waktu dibuka.
    await t.db.update(respondents).set({ lastOpenedAt: null }).where(inArray(respondents.employeeId, rows.length ? (await t.db.select({ id: employees.id }).from(employees).where(inArray(employees.code, kode))).map((x) => x.id) : []));
  });
  afterAll(async () => t?.close());

  it('memuat halaman tidak dihitung dibuka; Mulai dan persetujuan dihitung', async () => {
    const s = await buka(kode[0]);
    expect(await dibuka(s.respondentId)).toBeNull();
    await s.a.post('/api/r/mulai').expect(200);
    expect(await dibuka(s.respondentId)).toBeTruthy();

    const s2 = await buka(kode[1]);
    expect(await dibuka(s2.respondentId)).toBeNull();
    await s2.a.post('/api/r/persetujuan').send({ agree: true }).expect(200);
    expect(await dibuka(s2.respondentId)).toBeTruthy();
    // /r/mulai butuh sesi responden.
    await t.agent().post('/api/r/mulai').expect(401);
  });

  it('bukan-saya tanpa centang ditolak; dengan centang: laporan menunggu, belum ada email', async () => {
    const s = await buka(kode[2]);
    await s.a.post('/api/r/bukan-saya').send({}).expect(400);
    const before = (await emailLaporan()).length;
    await s.a.post('/api/r/bukan-saya').send({ yakin: true }).expect(200);
    const rep = await t.db.select().from(notMeReports).where(eq(notMeReports.respondentId, s.respondentId));
    expect(rep).toHaveLength(1);
    expect(rep[0].status).toBe('pending');
    expect((await emailLaporan()).length).toBe(before);
    // Sesi dicabut; tautan tetap berlaku.
    await s.a.get('/api/r/saya').expect(401);
    const [tok] = await t.db.select({ aktif: accessTokens.isActive }).from(accessTokens).where(and(eq(accessTokens.respondentId, s.respondentId), eq(accessTokens.isActive, true)));
    expect(tok?.aktif).toBe(true);
    // Belum 30 menit: tidak diproses.
    expect(await laporan.proses(new Date())).toEqual({ dikirim: 0, dibatalkan: 0 });
  });

  it('lewat 30 menit tanpa tindakan pemilik: satu email per admin, tidak terkirim dua kali, tercatat di riwayat', async () => {
    const s = await buka(kode[3]);
    await s.a.post('/api/r/bukan-saya').send({ yakin: true }).expect(200);
    // Laporan kedua untuk orang yang sama (lewat tautan lain) digabung.
    const s2 = await buka(kode[3]);
    await s2.a.post('/api/r/bukan-saya').send({ yakin: true }).expect(200);
    const before = (await emailLaporan()).length;
    const h = await laporan.proses(nanti());
    expect(h.dikirim).toBeGreaterThanOrEqual(1);
    const mails = (await emailLaporan()).slice(before);
    const [emp] = await t.db.select({ name: employees.name }).from(employees).where(eq(employees.code, kode[3]));
    const untukIni = mails.filter((m) => m.subject.includes(emp.name));
    expect(untukIni).toHaveLength(1); // satu admin perusahaan di data contoh, dua laporan → satu email
    expect(untukIni[0].to).toBe('rina@sinarcontoh.example');
    expect(untukIni[0].text).toContain('pemindai keamanan email');
    expect(untukIni[0].text).toContain('masuk 2 kali');
    const rows = await t.db.select().from(notMeReports).where(eq(notMeReports.respondentId, s.respondentId));
    expect(rows.every((r) => r.status === 'sent' && r.decidedAt)).toBe(true);
    const n = (await emailLaporan()).length;
    await laporan.proses(nanti(60));
    expect((await emailLaporan()).length).toBe(n);

    const rina = await t.login('rina@sinarcontoh.example');
    const d = (await rina.get(`/api/admin/pemantauan/orang/${s.respondentId}`).expect(200)).body;
    const kej = d.riwayat.map((x: { kejadian: string }) => x.kejadian);
    expect(kej).toContain('Dilaporkan bukan pemilik tautan · email ke admin menunggu 30 menit');
    expect(kej).toContain('Laporan "bukan pemilik tautan" dikirim ke admin lewat email');
  });

  it('pemilik lalu menyetujui pemberitahuan: laporan batal, tidak ada email', async () => {
    const s = await buka(kode[4]);
    await s.a.post('/api/r/bukan-saya').send({ yakin: true }).expect(200);
    await new Promise((r) => setTimeout(r, 10));
    const owner = await buka(kode[4]);
    await owner.a.post('/api/r/persetujuan').send({ agree: true }).expect(200);
    const before = (await emailLaporan()).length;
    await laporan.proses(nanti());
    expect((await emailLaporan()).length).toBe(before);
    const [rep] = await t.db.select().from(notMeReports).where(eq(notMeReports.respondentId, s.respondentId));
    expect(rep.status).toBe('cancelled');
    expect(rep.cancelReason).toBe('menyetujui pemberitahuan');
    const [log] = await t.db.select().from(auditLogs).where(and(eq(auditLogs.action, 'laporan_bukan_saya_dibatalkan'), eq(auditLogs.objectId, s.respondentId)));
    expect(log.newValue).toMatchObject({ alasan: 'menyetujui pemberitahuan' });
  });

  it('tautan diganti: "bukan untuk saya" butuh centang, lalu ikut ditunda', async () => {
    const lama = await issueTokenFor(t, kode[5]);
    await issueTokenFor(t, kode[5]); // tautan lama jadi tidak aktif
    await t.agent().post('/api/r/minta-tautan-baru').send({ token: lama.token, alasan: 'bukan_saya' }).expect(400);
    await t.agent().post('/api/r/minta-tautan-baru').send({ token: lama.token, alasan: 'bukan_saya', yakin: true }).expect(200);
    const rep = await t.db.select().from(notMeReports).where(eq(notMeReports.respondentId, lama.respondentId));
    expect(rep.map((r) => r.status)).toEqual(['pending']);
    // "Minta tautan baru" tetap langsung mengirim email.
    const before = (await t.db.select({ n: sql<number>`count(*)::int` }).from(outbox))[0].n;
    await t.agent().post('/api/r/minta-tautan-baru').send({ token: lama.token, alasan: 'baru' }).expect(200);
    expect((await t.db.select({ n: sql<number>`count(*)::int` }).from(outbox))[0].n).toBeGreaterThan(before);
  });

  it('cron ikut memproses laporan yang sudah jatuh tempo', async () => {
    await t.db.update(notMeReports).set({ createdAt: new Date(Date.now() - TUNDA_LAPORAN_MS - 60_000) }).where(eq(notMeReports.status, 'pending'));
    const r = await t.agent().get('/api/cron/gambar-harian').set('Authorization', 'Bearer dev-cron').expect(200);
    expect(r.body.laporanBukanSaya.dikirim + r.body.laporanBukanSaya.dibatalkan).toBeGreaterThanOrEqual(1);
    const left = await t.db.select().from(notMeReports).where(eq(notMeReports.status, 'pending'));
    expect(left).toHaveLength(0);
  });

  it('peserta susulan yang tautannya hanya dimuat (dan dilaporkan) tetap bisa dihapus', async () => {
    const rina = await t.login('rina@sinarcontoh.example');
    const divs = (await rina.get('/api/admin/pemantauan/unit-pilihan').expect(200)).body;
    const divisiId = (divs.divisi ?? divs)[0].id;
    const r = await rina.post('/api/admin/pemantauan/peserta').send({ nama: 'Dimuat Pemindai', jabatan: 'Staf', divisiId, email: 'dimuat.pemindai@sinarcontoh.example' }).expect(201);
    const [emp] = await t.db.select({ code: employees.code }).from(respondents).innerJoin(employees, eq(employees.id, respondents.employeeId)).where(eq(respondents.id, r.body.id));
    const s = await buka(emp.code);
    await s.a.post('/api/r/bukan-saya').send({ yakin: true }).expect(200);
    await rina.delete(`/api/admin/pemantauan/orang/${r.body.id}`).send({ alasan: 'Salah orang atau data ganda' }).expect(200);
    expect(await t.db.select().from(notMeReports).where(eq(notMeReports.respondentId, r.body.id))).toHaveLength(0);
  });
});
