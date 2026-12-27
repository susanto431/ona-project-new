import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as bcrypt from 'bcryptjs';
import { and, eq, isNull, ne } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { issueTokenFor, testApp, type TestApp } from './helpers';
import { accessApprovals, auditLogs, consents, employees, outbox, respondents, users } from '../src/db/schema';
import { DEMO_PASSWORD } from '../src/db/seed';

/** US-64: HR manager ditambahkan sesudah survei dibuka → peserta diminta persetujuan; tanpa persetujuan, data tersembunyi. */
describe('perubahan akses sesudah survei dibuka (US-64)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(async () => t?.close());

  const bin = (res: { on: (e: string, f: (c?: Buffer) => void) => void }, cb: (e: Error | null, b: Buffer) => void) => {
    const parts: Buffer[] = [];
    res.on('data', (c?: Buffer) => parts.push(c!));
    res.on('end', () => cb(null, Buffer.concat(parts)));
  };

  it('alur lengkap: alasan wajib, email ke peserta, keputusan lewat tautan dan Data saya, data HR manager tersaring', async () => {
    const rina = await t.login('rina@sinarcontoh.example');
    const daftar = await rina.get('/api/admin/pengguna').expect(200);
    expect(daftar.body.hrPerluPersetujuan).toBe(true);

    const undang = { email: 'hr.baru@sinarcontoh.example', name: 'Hana Rahma', role: 'hr_manager' };
    const tanpa = await rina.post('/api/admin/pengguna/undang').send(undang).expect(400);
    expect(tanpa.body.fields.alasan).toMatch(/alasan/i);
    const ok = await rina
      .post('/api/admin/pengguna/undang')
      .send({ ...undang, alasan: 'Menyusun program pengembangan pemimpin berdasarkan peta jaringan.' })
      .expect(200);
    const p = ok.body.permintaanAkses;
    // Peserta terdampak = yang sudah menyetujui pemberitahuan dan tidak memilih tidak ikut
    const terdampak = await t.db
      .selectDistinct({ id: respondents.id })
      .from(respondents)
      .innerJoin(consents, and(eq(consents.respondentId, respondents.id), eq(consents.agreed, true)))
      .where(and(eq(respondents.waveId, t.ids.waveId), ne(respondents.status, 'declined')));
    expect(p.peserta).toBe(terdampak.length);
    expect(p.peserta).toBeGreaterThan(2);
    expect(p.email + p.tanpaEmail).toBe(p.peserta);

    const surat = (await t.db.select().from(outbox)).filter((m) => m.subject.startsWith('Permintaan persetujuan'));
    expect(surat).toHaveLength(p.email);
    expect(surat[0].text).toContain('Menyusun program pengembangan pemimpin');
    const undangan = (await t.db.select().from(outbox)).find((m) => m.to === undang.email)!;
    expect(undangan.text).toMatch(/sebagian data akan tersembunyi/);
    // Peran sudah ada → menambah HR manager kedua tidak memicu permintaan baru
    expect((await rina.get('/api/admin/pengguna').expect(200)).body.hrPerluPersetujuan).toBe(false);

    // 1) Setuju lewat tautan email (tanpa masuk)
    const token = /\/akses\/([A-Za-z0-9_-]+)/.exec(surat[0].text)![1];
    const lihat = await t.agent().get(`/api/akses/${token}`).expect(200);
    expect(lihat.body).toMatchObject({ peran: 'HR manager', keputusan: null, alasan: expect.stringContaining('program pengembangan') });
    await t.agent().post(`/api/akses/${token}`).send({ setuju: true }).expect(200);
    expect((await t.agent().get(`/api/akses/${token}`).expect(200)).body.keputusan).toBe('setuju');
    await t.agent().get('/api/akses/tidak-ada-token-seperti-ini-123').expect(404);

    // 2) Tolak lewat "Data saya" (sesi responden)
    const [lain] = await t.db
      .select({ code: employees.code, rid: respondents.id })
      .from(accessApprovals)
      .innerJoin(respondents, eq(respondents.id, accessApprovals.respondentId))
      .innerJoin(employees, eq(employees.id, respondents.employeeId))
      .where(isNull(accessApprovals.decision))
      .limit(1);
    const tok = await issueTokenFor(t, lain.code);
    const a = t.agent();
    await a.post('/api/r/buka').send({ token: tok.token }).expect(200);
    const saya = await a.get('/api/r/saya').expect(200);
    expect(saya.body.permintaanAkses).toHaveLength(1);
    expect(saya.body.permintaanAkses[0]).toMatchObject({ peran: 'HR manager', keputusan: null });
    // Belum menjawab = HR manager belum termasuk yang melihat
    expect(saya.body.viewers).toEqual(['Tim analis']);
    await a.post(`/api/r/akses/${saya.body.permintaanAkses[0].id}`).send({ setuju: false }).expect(200);
    expect((await a.get('/api/r/saya').expect(200)).body.permintaanAkses[0].keputusan).toBe('tolak');
    // Tidak bisa memutuskan permintaan orang lain
    const [punyaLain] = await t.db.select().from(accessApprovals).where(ne(accessApprovals.respondentId, lain.rid)).limit(1);
    await a.post(`/api/r/akses/${punyaLain.id}`).send({ setuju: true }).expect(404);
    await a.post('/api/r/akses/bukan-uuid').send({ setuju: true }).expect(404);

    // Riwayat tanpa identitas peserta
    const log = await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'keputusan_akses_peserta'));
    expect(log).toHaveLength(2);
    expect(JSON.stringify(log)).not.toContain(lain.rid);

    // A6: ringkasan persetujuan per HR manager
    const a6 = await rina.get('/api/admin/pengguna').expect(200);
    const hr = a6.body.items.find((i: { email: string }) => i.email === undang.email);
    expect(hr.persetujuanPeserta).toEqual({ setuju: 1, tolak: 1, belum: p.peserta - 2 });

    // HR manager: data mentah tanpa peserta yang belum/tidak setuju
    const hash = await bcrypt.hash(DEMO_PASSWORD, 4);
    await t.db.update(users).set({ passwordHash: hash }).where(eq(users.email, undang.email));
    const h = t.agent();
    await h.post('/api/auth/login').send({ email: undang.email, password: DEMO_PASSWORD }).expect(200);
    const k = await h.post('/api/auth/mfa/kirim').expect(200);
    await h.post('/api/auth/mfa/verify').send({ code: k.body.devCode }).expect(200);
    await h.post('/api/auth/terms').send({ terms: true, dataProcessing: true }).expect(200);
    await h.post('/api/auth/select').send({ companyId: t.ids.sinarId, role: 'hr_manager' }).expect(200);
    // C1 Per orang: peserta yang belum/tidak setuju tidak tampil untuk HR manager
    const orangHr = (await h.get('/api/admin/pemantauan/orang').expect(200)).body;
    const orangAdmin = (await rina.get('/api/admin/pemantauan/orang').expect(200)).body;
    expect(orangHr.disembunyikan).toBe(p.peserta - 1);
    expect(orangHr.total).toBe(orangAdmin.total - (p.peserta - 1));
    expect(orangAdmin.disembunyikan).toBe(0);
    const st = await h.get('/api/admin/data-mentah').expect(200);
    expect(st.body.disembunyikan).toBe(p.peserta - 1);
    const kode = await h.post('/api/admin/data-mentah/kode').expect(200);
    await h.post('/api/admin/data-mentah/verifikasi').send({ kode: kode.body.devCode }).expect(200);
    const x = await h.get('/api/admin/data-mentah/unduh?format=xlsx').buffer(true).parse(bin).expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(x.body);
    const semua = (await t.db.select().from(respondents).where(eq(respondents.waveId, t.ids.waveId))).length;
    expect(wb.getWorksheet('Responden')!.rowCount - 1).toBe(semua - (p.peserta - 1));
    const panduan = JSON.stringify(wb.getWorksheet('Panduan kolom')!.getSheetValues());
    expect(panduan).toContain(`${p.peserta - 1} peserta tidak ditampilkan`);
  });
});
