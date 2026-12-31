import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, inArray } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { testApp, type TestApp } from './helpers';
import { accessTokens, auditLogs, dispatches, employees, globalQuestionItems, outbox, questionBank, respondentAccounts, respondents, sessions, units, users, waves } from '../src/db/schema';
import { newToken, sha256 } from '../src/common/crypto';
import { wibAt, wibDate } from '../src/common/time';
import { isNewHire, wibTime } from '../src/modules/persiapan/util';
import { InvitationService } from '../src/modules/persiapan/invitation.service';

const CSV = fs.readFileSync(path.resolve(__dirname, '../../../docs/contoh/pegawai-contoh-nusantara.csv'));
type Agent = Awaited<ReturnType<TestApp['login']>>;

/** Tim analis: masuk, lalu tandai sesi lolos 2FA + syarat disetujui (setara verifikasi kode), lalu pilih perusahaan. */
async function analystAgent(t: TestApp, companyId: string): Promise<Agent> {
  const a = await t.login('fajar@mitra-analis.example');
  const [u] = await t.db.select().from(users).where(eq(users.email, 'fajar@mitra-analis.example'));
  await t.db.update(sessions).set({ mfaPassed: true }).where(eq(sessions.userId, u.id));
  await t.db.update(users).set({ termsAcceptedAt: new Date(), termsAcceptedVersion: 'v1.0 · 23 Des 2026' }).where(eq(users.id, u.id));
  await a.post('/api/auth/select').send({ companyId, role: 'analyst' }).expect(200);
  return a;
}

const ymd = (d: Date) => wibDate(d);

describe('Persiapan A1–A6 · alur Sari (PT Contoh Nusantara)', () => {
  let t: TestApp;
  let sari: Agent;
  let fajar: Agent;
  let preview: { total: number; errorRows: number; rows: Record<string, unknown>[] & { name: string; issues: { field: string; level: string; message: string }[] }[] };

  beforeAll(async () => {
    t = await testApp();
    sari = await t.login('sari@contohnusantara.example');
    fajar = await analystAgent(t, t.ids.nusaId);
  });
  afterAll(async () => t?.close());

  it('A1 beranda draf tanpa pegawai: langkah belum selesai', async () => {
    const r = await sari.get('/api/admin/beranda').expect(200);
    expect(r.body.wave.status).toBe('draft');
    expect(r.body.summary.employees).toBe(0);
    expect(r.body.checks.every((c: { done: boolean }) => !c.done)).toBe(true);
  });

  it('A2 pratinjau CSV contoh menandai email ganda dan divisi tak dikenal, tanpa menyimpan', async () => {
    const r = await sari.post('/api/admin/pegawai/pratinjau').attach('file', CSV, 'pegawai-contoh-nusantara.csv').expect(200);
    preview = r.body;
    expect(r.body.total).toBe(25);
    expect(r.body.errorRows).toBe(2);
    const dup = r.body.rows.find((x: { name: string }) => x.name === 'Indah Permata');
    expect(dup.issues[0].message).toMatch(/Email sama dengan pegawai lain \(baris 7, Wulan Sari\)/);
    // Tanpa email dan WhatsApp: hanya peringatan (diundang lewat akun), bukan galat
    const darsono = r.body.rows.find((x: { name: string }) => x.name === 'Darsono');
    expect(darsono.issues).toEqual([expect.objectContaining({ field: 'email', level: 'warning' })]);
    expect(darsono.section).toBe('Lini A');
    expect(darsono).not.toHaveProperty('code');
    const timur = r.body.rows.find((x: { name: string }) => x.name === 'Eko Prasetyo');
    expect(timur.issues[0].message).toMatch(/Produksi Timur/);
    const n = await t.db.select().from(employees).where(eq(employees.companyId, t.ids.nusaId));
    expect(n.length).toBe(0);
  });

  it('A2 menolak .xlsm dan berkas tanpa kolom wajib', async () => {
    const x = await sari.post('/api/admin/pegawai/pratinjau').attach('file', Buffer.from('PK...'), 'data.xlsm').expect(400);
    expect(x.body.message).toMatch(/xlsm/);
    const y = await sari.post('/api/admin/pegawai/pratinjau').attach('file', Buffer.from('ID,Nama,Posisi\nA1,Budi,Staf\n'), 'a.csv').expect(400);
    expect(y.body.message).toBe('Kolom "Email" tidak ditemukan. Pakai templat.');
    // Semua kolom wajib yang hilang disebut sekaligus
    const z = await sari.post('/api/admin/pegawai/pratinjau').attach('file', Buffer.from('ID,Nama\nA1,Budi\n'), 'a.csv').expect(400);
    expect(z.body.message).toBe('Kolom "Email" dan "Position" tidak ditemukan. Pakai templat.');
  });

  it('A2 pratinjau: nomor baris = baris berkas sebenarnya (judul = 1, baris kosong ikut dihitung)', async () => {
    const csv = 'Nama,Email,Posisi,Divisi\nAni,ani@contoh.example,Staf,SDM\n\n\nBudi,ani@contoh.example,Staf,SDM\n';
    const r = await sari.post('/api/admin/pegawai/pratinjau').attach('file', Buffer.from(csv), 'b.csv').expect(200);
    expect(r.body.rows.map((x: { row: number }) => x.row)).toEqual([2, 5]);
    expect(r.body.rows[1].issues[0].message).toMatch(/baris 2/);
  });

  it('A2 terapkan ditolak selama masih ada masalah, lalu tersimpan setelah diperbaiki', async () => {
    const rows = preview.rows.map(({ row: _r, issues: _i, ...rest }) => rest as Record<string, string>);
    const bad = await sari.post('/api/admin/pegawai/terapkan').send({ rows }).expect(400);
    expect(bad.body.code).toBe('rows_invalid');
    const fixed = rows.map((r) => (r.name === 'Indah Permata' ? { ...r, email: '' } : r.name === 'Eko Prasetyo' ? { ...r, division: 'Produksi' } : r));
    const ok = await sari.post('/api/admin/pegawai/terapkan').send({ rows: fixed }).expect(200);
    expect(ok.body.saved).toBe(25);
    expect(ok.body.autoHeads.length).toBe(4);
    const list = await sari.get('/api/admin/pegawai').expect(200);
    expect(list.body.employees.length).toBe(25);
    expect(list.body.missingHeads).toEqual(['Pemasaran']);
    expect(list.body.employees.find((e: { name: string }) => e.name === 'Darsono').channel).toBe('account');
    // ID pegawai dibuat aplikasi sesuai urutan baris: P-0001, P-0002, …
    const codes = list.body.employees.map((e: { code: string }) => e.code);
    expect(new Set(codes).size).toBe(25);
    expect(codes.every((c: string) => /^P-\d{4}$/.test(c))).toBe(true);
    expect(list.body.employees.find((e: { name: string }) => e.name === 'Sari Anggraini').code).toBe('P-0001');
    expect(list.body.employees.find((e: { name: string }) => e.name === 'Wulan Sari')).toMatchObject({ code: 'P-0006', section: 'Penerimaan barang' });
  });

  it('A2 tetapkan kepala divisi: kepala lama dicabut seketika + sesinya', async () => {
    const list = (await sari.get('/api/admin/pegawai').expect(200)).body;
    const pem = list.divisions.find((d: { name: string }) => d.name === 'Pemasaran');
    const bayu = list.employees.find((e: { name: string }) => e.name === 'Bayu Nugraha');
    const citra = list.employees.find((e: { name: string }) => e.name === 'Citra Dewi');
    await sari.put(`/api/admin/unit/${pem.id}/kepala`).send({ employeeId: bayu.id }).expect(200);
    // Bayu punya akun kepala unit; simulasikan sesi aktif lalu ganti ke Citra.
    const [bu] = await t.db.select().from(users).where(eq(users.email, 'bayu.nugraha@contohnusantara.example'));
    await t.db.insert(sessions).values({ id: sha256(newToken()), kind: 'user', userId: bu.id, companyId: t.ids.nusaId, activeRole: 'unit_head', expiresAt: new Date(Date.now() + 3600_000) });
    await sari.put(`/api/admin/unit/${pem.id}/kepala`).send({ employeeId: citra.id }).expect(200);
    const s = await t.db.select().from(sessions).where(eq(sessions.userId, bu.id));
    expect(s.every((x) => x.revokedAt)).toBe(true);
    const after = (await sari.get('/api/admin/pegawai').expect(200)).body;
    expect(after.missingHeads).toEqual([]);
    expect(after.divisions.find((d: { name: string }) => d.name === 'Pemasaran').head.name).toBe('Citra Dewi');
    const pg = (await sari.get('/api/admin/pengguna').expect(200)).body;
    const heads = pg.items.filter((i: { role: string; status: string }) => i.role === 'unit_head');
    expect(heads.map((h: { name: string }) => h.name)).toContain('Citra Dewi');
    expect(heads.map((h: { name: string }) => h.name)).not.toContain('Bayu Nugraha');
  });

  it('A3 admin hanya melihat; tim analis mengunci (perlu 2FA)', async () => {
    const k = await sari.get('/api/admin/kuesioner').expect(200);
    expect(k.body.items.length).toBe(6);
    expect(k.body.pickLimit).toBe(10);
    expect(k.body.networkLimit).toBe(8);
    expect(k.body.consentText.length).toBeGreaterThan(3);
    // Pratinjau: kata pengantar perusahaan (kosong = teks bawaan layar sambutan)
    expect(k.body.pengantar).toMatchObject({ bawaan: true, nama: null });
    expect(k.body.pengantar.paragraf[0]).toContain('mengajak Anda mengisi survei singkat');
    expect(k.body.canEdit).toBe(false);
    await sari.post('/api/admin/kuesioner/kunci').expect(403);
    await sari.put('/api/admin/kuesioner/jaringan').send({ networks: ['kolaborasi'] }).expect(403);
    // Analis tanpa 2FA ditolak
    const noMfa = await t.login('fajar@mitra-analis.example');
    await noMfa.post('/api/admin/kuesioner/kunci').expect(403);
    await fajar.put('/api/admin/kuesioner/jaringan').send({ networks: [] }).expect(400);
    const two = await fajar.put('/api/admin/kuesioner/jaringan').send({ networks: ['kolaborasi', 'informasi'] }).expect(200);
    expect(two.body.items.length).toBe(4);
    await fajar.put('/api/admin/kuesioner/jaringan').send({ networks: ['kolaborasi', 'informasi', 'dukungan'] }).expect(200);
    const l = await fajar.post('/api/admin/kuesioner/kunci').expect(200);
    expect(l.body.locked).toBe(true);
    expect(l.body.lockedBy).toBe('Fajar Nugroho');
    expect(l.body.contentHash).toMatch(/^[a-f0-9]{64}$/);
    await fajar.put('/api/admin/kuesioner/jaringan').send({ networks: ['kolaborasi'] }).expect(409);
    // Buka kunci lalu kunci lagi (sebelum dijadwalkan boleh)
    await fajar.post('/api/admin/kuesioner/buka-kunci').expect(200);
    const opened = await t.db.select().from(outbox).where(eq(outbox.to, 'sari@contohnusantara.example'));
    const reopen = opened.find((m) => /dibuka kembali/.test(m.subject));
    expect(reopen?.text).toMatch(/dibuka kembali oleh Fajar Nugroho \(tim analis\); penjadwalan tertahan sampai dikunci lagi/);
    await fajar.post('/api/admin/kuesioner/kunci').expect(200);
    const mails = await t.db.select().from(outbox).where(eq(outbox.to, 'sari@contohnusantara.example'));
    expect(mails.some((m) => /dikunci/.test(m.subject))).toBe(true);
  });

  it('A3 bank soal (US-66): buat pertanyaan, jaringan, dan aspek baru; tercatat global; tidak bocor ke perusahaan lain', async () => {
    const fajar = await analystAgent(t, t.ids.nusaId);
    await fajar.post('/api/admin/kuesioner/buka-kunci').expect(200);
    const base = { jaringan: null, jaringanBaru: { label: 'Ide dan perbaikan', keterangan: 'dengan siapa orang membahas ide baru' }, aspek: 'Membahas ide baru' };
    // Pagar penulisan
    const v1 = await fajar.post('/api/admin/kuesioner/bank').send({ ...base, teks: 'Ide perbaikan apa yang Anda punya' }).expect(400);
    expect(v1.body.fields.teks).toBeTruthy();
    const v2 = await fajar.post('/api/admin/kuesioner/bank').send({ ...base, jaringanBaru: null, teks: 'Dengan siapa Anda membahas ide baru?' }).expect(400);
    expect(v2.body.fields.jaringan).toBeTruthy();
    await fajar.post('/api/admin/kuesioner/bank').send({ ...base, teks: 'Siapa yang biasanya datang kepada Anda untuk meminta informasi terkait pekerjaan?' }).expect(400);
    // Pertanyaan ya/tidak ditolak walau memuat kata "rekan"; nama jaringan harus berupa kata
    const yaTidak = await fajar.post('/api/admin/kuesioner/bank').send({ ...base, teks: 'Apakah rekan kerja Anda ramah dan sopan?' }).expect(400);
    expect(yaTidak.body.fields.teks).toMatch(/ya\/tidak/);
    const simbol = await fajar.post('/api/admin/kuesioner/bank').send({ ...base, jaringanBaru: { label: '!!!' }, teks: 'Dengan siapa Anda membahas ide baru untuk tim?' }).expect(400);
    expect(Object.keys(simbol.body.fields).join()).toMatch(/jaringanBaru/);
    // Admin hanya melihat
    await sari.post('/api/admin/kuesioner/bank').send({ ...base, teks: 'Dengan siapa Anda membahas ide baru untuk memperbaiki cara kerja?' }).expect(403);

    const k = await fajar.post('/api/admin/kuesioner/bank').send({ ...base, teks: 'Dengan siapa Anda membahas ide baru untuk memperbaiki cara kerja?' }).expect(200);
    const b1 = k.body.bank.find((b: any) => b.code === 'KHS-1');
    expect(b1).toMatchObject({ networkLabel: 'Ide dan perbaikan', aspect: 'Membahas ide baru', used: true });
    expect(k.body.items.find((i: any) => i.code === 'KHS-1')).toMatchObject({ custom: true, aspect: 'Membahas ide baru' });
    expect(k.body.networkChoices.some((n: any) => n.label === 'Ide dan perbaikan' && n.custom)).toBe(true);
    expect(k.body.aspects).toContain('Membahas ide baru');
    // Salin dari pustaka lalu ubah, ke jaringan baru yang sama (dipakai ulang, bukan dobel)
    const k2 = await fajar
      .post('/api/admin/kuesioner/bank')
      .send({ jaringan: b1.network, jaringanBaru: null, aspek: 'Menjalankan ide', teks: 'Ide siapa yang pernah Anda bantu jalankan dalam 6 bulan terakhir?', dariPustaka: 'KOL-2' })
      .expect(200);
    expect(k2.body.bank.map((b: any) => b.code)).toEqual(['KHS-1', 'KHS-2']);
    expect(new Set(k2.body.bank.map((b: any) => b.network)).size).toBe(1);
    // Jaringan pustaka tidak menghapus pertanyaan bank
    const k3 = await fajar.put('/api/admin/kuesioner/jaringan').send({ networks: ['kolaborasi'] }).expect(200);
    expect(k3.body.items.map((i: any) => i.code)).toEqual(['KOL-1', 'KOL-2', 'KHS-1', 'KHS-2']);
    // Pilihan jaringan tidak dobel: KHS-2 memakai jaringan bank, KOL-2 asalnya pustaka — pustaka cukup muncul sekali
    const keys = k3.body.networkChoices.map((n: any) => n.key);
    expect(new Set(keys).size).toBe(keys.length);
    // Lepas lalu pakai lagi
    const off = await fajar.put('/api/admin/kuesioner/bank/KHS-2').send({ pakai: false }).expect(200);
    expect(off.body.items.some((i: any) => i.code === 'KHS-2')).toBe(false);
    expect(off.body.bank.find((b: any) => b.code === 'KHS-2').used).toBe(false);
    await fajar.put('/api/admin/kuesioner/bank/KHS-9').send({ pakai: true }).expect(404);
    await fajar.put('/api/admin/kuesioner/bank/KHS-2').send({ pakai: true }).expect(200);
    // Database global: tercatat dengan asal perusahaan, status arsip
    const g = await t.db.select().from(globalQuestionItems).where(eq(globalQuestionItems.sourceCompanyId, t.ids.nusaId));
    expect(g).toHaveLength(2);
    expect(g.every((x) => x.status === 'arsip')).toBe(true);
    // Perusahaan lain tidak melihat bank soal ini, dan tidak bisa memakainya
    const rina = await t.login('rina@sinarcontoh.example');
    const sinar = await rina.get('/api/admin/kuesioner').expect(200);
    expect(sinar.body.bank).toEqual([]);
    expect(JSON.stringify(sinar.body)).not.toContain('Ide dan perbaikan');
    const fajarSinar = await analystAgent(t, t.ids.sinarId);
    await fajarSinar.put('/api/admin/kuesioner/bank/KHS-1').send({ pakai: true }).expect(409); // Sinar terkunci
    expect((await fajarSinar.get('/api/admin/kuesioner').expect(200)).body.bank).toEqual([]);
    // Terkunci: tidak bisa menambah
    await fajar.put('/api/admin/kuesioner/jaringan').send({ networks: ['kolaborasi', 'informasi', 'dukungan'] }).expect(200);
    await fajar.post('/api/admin/kuesioner/kunci').expect(200);
    await fajar.post('/api/admin/kuesioner/bank').send({ ...base, teks: 'Siapa yang paling sering Anda ajak berdiskusi soal ide?' }).expect(409);
    const final = (await fajar.get('/api/admin/kuesioner').expect(200)).body;
    expect(final.questions).toBe(8);
    expect(await t.db.select().from(questionBank).where(eq(questionBank.companyId, t.ids.sinarId))).toHaveLength(0);
  });

  it('A4 validasi jadwal + dikeluarkan', async () => {
    const g = await sari.get('/api/admin/jadwal').expect(200);
    expect(g.body.editable).toBe(true);
    expect(g.body.reminderTime).toBe('09:00');
    expect(g.body.reminderDays).toEqual([1, 2, 3, 4, 5]);
    expect(g.body.channels).toEqual({ email: 13, whatsapp: 9, account: 3 });
    const base = { remindersEnabled: true, reminderTime: '09:00', thresholdTotal: 80, thresholdUnit: 70 };
    const bad = await sari.put('/api/admin/jadwal').send({ ...base, startDate: '2020-01-01', startTime: '08:00', endDate: '2019-12-01', endTime: '17:00' }).expect(400);
    expect(bad.body.fields.startDate).toMatch(/tidak boleh sebelum/);
    const tomorrow = new Date(Date.now() + 86400_000);
    const far = new Date(Date.now() + 70 * 86400_000);
    const tooLong = await sari.put('/api/admin/jadwal').send({ ...base, startDate: ymd(tomorrow), startTime: '08:00', endDate: ymd(far), endTime: '17:00' }).expect(400);
    expect(tooLong.body.fields.endDate).toMatch(/60 hari/);
    const amb = await sari.put('/api/admin/jadwal').send({ ...base, thresholdTotal: 40, startDate: ymd(tomorrow), startTime: '08:00', endDate: ymd(new Date(Date.now() + 15 * 86400_000)), endTime: '17:00' }).expect(400);
    expect(amb.body.fields.thresholdTotal).toBe('Isi angka 50 sampai 100.');
    const ok = await sari
      .put('/api/admin/jadwal')
      .send({ ...base, startDate: ymd(tomorrow), startTime: '08:00', endDate: ymd(new Date(Date.now() + 15 * 86400_000)), endTime: '17:00' })
      .expect(200);
    expect(ok.body.saved).toBe(true);

    const emp = (await sari.get('/api/admin/pegawai').expect(200)).body.employees.find((e: { name: string }) => e.name === 'Slamet Riyanto');
    const noNote = await sari.post('/api/admin/jadwal/dikeluarkan').send({ employeeId: emp.id, reason: 'other' }).expect(400);
    expect(noNote.body.fields.note).toMatch(/Lainnya/);
    const x = await sari.post('/api/admin/jadwal/dikeluarkan').send({ employeeId: emp.id, reason: 'long_leave' }).expect(200);
    expect(x.body.items.length).toBe(1);
    expect(x.body.items[0].reasonLabel).toBe('Cuti panjang');
    const after = (await sari.get('/api/admin/jadwal').expect(200)).body;
    expect(after.invited).toBe(24);
    expect(after.channels.account).toBe(2);
  });

  it('A5 jadwalkan (mulai besok) → responden, token, akun; unduh akun butuh kata sandi; batalkan → draf baru', async () => {
    const tj = await sari.get('/api/admin/tinjau').expect(200);
    expect(tj.body.ready).toBe(true);
    expect(tj.body.checks.length).toBe(6);
    expect(tj.body.invitationsSent).toEqual({ email: 0, whatsapp: 0, at: null });
    const s = await sari.post('/api/admin/tinjau/jadwalkan').expect(200);
    expect(s.body.counts).toEqual({ email: 13, whatsapp: 9, account: 2 });
    expect(s.body.sentNow).toEqual({ email: 0, whatsapp: 0 });
    await sari.post('/api/admin/tinjau/jadwalkan').expect(409);
    const [w] = await t.db.select().from(waves).where(and(eq(waves.companyId, t.ids.nusaId), eq(waves.status, 'scheduled')));
    const rs = await t.db.select().from(respondents).where(eq(respondents.waveId, w.id));
    expect(rs.length).toBe(24);
    const tok = await t.db.select().from(accessTokens).where(inArray(accessTokens.respondentId, rs.map((r) => r.id)));
    expect(tok.length).toBe(24);
    const acc = await t.db.select().from(respondentAccounts).where(eq(respondentAccounts.companyId, t.ids.nusaId));
    expect(acc.map((a) => a.username).sort()).toEqual(['darsono', 'sumarni']);
    expect(acc.every((a) => a.passwordHash === null)).toBe(true);
    // Data pegawai & jadwal terkunci setelah dijadwalkan
    await sari.put('/api/admin/jadwal').send({ startDate: ymd(new Date(Date.now() + 2 * 86400_000)), startTime: '08:00', endDate: ymd(new Date(Date.now() + 9 * 86400_000)), endTime: '17:00', thresholdTotal: 80, thresholdUnit: 70 }).expect(409);
    const ter = await sari.post('/api/admin/pegawai/terapkan').send({ rows: [{ code: 'X', name: 'X', division: 'SDM' }] }).expect(409);
    expect(ter.body.message).toMatch(/sudah dijadwalkan/);
    await fajar.post('/api/admin/kuesioner/buka-kunci').expect(409);

    // Unduh daftar akun
    await sari.post('/api/admin/akun/unduh').send({ password: 'salah' }).expect(400);
    const dl = await sari
      .post('/api/admin/akun/unduh')
      .send({ password: 'OnaDemo2026' })
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(dl.headers['content-type']).toMatch(/spreadsheetml/);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(dl.body as ArrayBuffer);
    const ws = wb.worksheets[0];
    expect(ws.rowCount).toBe(3);
    expect(String(ws.getRow(2).getCell(5).value)).toMatch(/^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{3}$/);
    expect(String(ws.getRow(2).getCell(7).value)).toMatch(/\/isi\/masuk\?p=contoh-nusantara$/);
    const acc2 = await t.db.select().from(respondentAccounts).where(eq(respondentAccounts.companyId, t.ids.nusaId));
    expect(acc2.every((a) => a.passwordHash && a.mustChangePassword && a.initialPasswordExpiresAt)).toBe(true);

    // Batalkan: kalimat pengantar ikut ke gelombang draf yang baru
    const pg = { undangan: 'Pesan undangan Nusa.', pengingat: '', halaman: 'Kata pengantar Nusa.', nama: 'Sari', jabatan: 'Direktur SDM' };
    await sari.put('/api/admin/pengantar').send(pg).expect(200);
    const c = await sari.post('/api/admin/tinjau/batalkan').expect(200);
    expect((await sari.get('/api/admin/pengantar').expect(200)).body).toMatchObject({ ...pg, kunci: { undangan: false, pengingat: false } });
    const tok2 = await t.db.select().from(accessTokens).where(inArray(accessTokens.respondentId, rs.map((r) => r.id)));
    expect(tok2.every((x) => !x.isActive)).toBe(true);
    expect((await t.db.select().from(respondentAccounts).where(eq(respondentAccounts.companyId, t.ids.nusaId))).length).toBe(0);
    const b = await sari.get('/api/admin/beranda').expect(200);
    expect(b.body.wave.id).toBe(c.body.waveId);
    expect(b.body.wave.status).toBe('draft');
    expect(b.body.questionnaire.locked).toBe(true);
    expect(b.body.summary.excluded).toBe(1);
  });

  it('A5 jadwalkan dengan mulai ≤ sekarang → undangan email langsung di outbox, WhatsApp di antrean', async () => {
    const start = new Date(Date.now() - 5 * 60_000);
    await sari
      .put('/api/admin/jadwal')
      .send({ startDate: ymd(start), startTime: wibTime(start), endDate: ymd(new Date(Date.now() + 14 * 86400_000)), endTime: '17:00', remindersEnabled: true, reminderTime: '09:00', thresholdTotal: 80, thresholdUnit: 70 })
      .expect(200);
    const before = (await t.db.select().from(outbox)).length;
    const s = await sari.post('/api/admin/tinjau/jadwalkan').expect(200);
    expect(s.body.sentNow).toEqual({ email: 13, whatsapp: 9 });
    const mails = (await t.db.select().from(outbox)).slice(before);
    expect(mails.filter((m) => /Undangan survei jaringan kerja PT Contoh Nusantara/.test(m.subject)).length).toBe(13);
    expect(mails.some((m) => /\/r\/[A-Za-z0-9_-]{20,}/.test(m.text))).toBe(true);
    const b = await sari.get('/api/admin/beranda').expect(200);
    expect(b.body.wave.status).toBe('running');
    expect(b.body.progress.invited).toBe(24);
    expect(b.body.progress.need).toBe(20);
    // Kirim ulang tidak menggandakan
    const inv = t.app.get(InvitationService);
    expect(await inv.sendDueInvitations(b.body.wave.id)).toEqual({ email: 0, whatsapp: 0 });
    const tj = await sari.get('/api/admin/tinjau').expect(200);
    expect(tj.body.invitationsSent.email).toBe(13);
    expect(tj.body.invitationsSent.whatsapp).toBe(9);
    expect(tj.body.invitationsSent.at).toBeTruthy();

    // Pemicu malas: undangan yang belum terkirim (mis. cron belum jalan) dikirim saat admin membuka beranda/tinjau,
    // dan pemanggilan bersamaan tidak menggandakan kiriman.
    const wid = b.body.wave.id as string;
    const invCount = async () =>
      (await t.db.select().from(dispatches).where(and(eq(dispatches.waveId, wid), eq(dispatches.kind, 'invitation')))).map((d) => d.respondentId);
    await t.db.delete(dispatches).where(and(eq(dispatches.waveId, wid), eq(dispatches.kind, 'invitation')));
    await Promise.all([sari.get('/api/admin/beranda').expect(200), sari.get('/api/admin/tinjau').expect(200), sari.get('/api/admin/beranda').expect(200), inv.sendDueInvitations(wid)]);
    const after = await invCount();
    expect(after.length).toBe(22);
    expect(new Set(after).size).toBe(22);
    // Responden membuka halaman (tanpa sesi pun) juga memicu kiriman yang jatuh tempo
    await t.db.delete(dispatches).where(and(eq(dispatches.waveId, wid), eq(dispatches.kind, 'invitation')));
    await t.agent().get('/api/r/saya');
    expect((await invCount()).length).toBe(22);
    // Batalkan tidak bisa setelah dibuka
    await sari.post('/api/admin/tinjau/batalkan').expect(409);
  });

  it('A6 undang pengguna: mitra wajib tanggal berakhir, peran ganda perlu konfirmasi, tidak bisa menonaktifkan diri sendiri', async () => {
    const m = await sari.post('/api/admin/pengguna/undang').send({ email: 'mitra@analis.example', name: 'Mitra Baru', role: 'analyst', isPartner: true }).expect(400);
    expect(m.body.fields.expiresAt).toBeTruthy();
    const ok = await sari
      .post('/api/admin/pengguna/undang')
      .send({ email: 'mitra@analis.example', name: 'Mitra Baru', role: 'analyst', isPartner: true, expiresAt: '2099-03-31' })
      .expect(200);
    const mail = (await t.db.select().from(outbox).where(eq(outbox.to, 'mitra@analis.example')))[0];
    expect(mail.text).toMatch(/atur-ulang-sandi\?t=[^&\s]+&undangan=1/);
    const dual = await sari.post('/api/admin/pengguna/undang').send({ email: 'bambang.hidayat@contohnusantara.example', name: 'Bambang Hidayat', role: 'hr_manager' }).expect(409);
    expect(dual.body.code).toBe('dual_role');
    // Survei Nusa sudah berjalan tanpa HR manager → alasan untuk peserta wajib (US-64)
    const bambang = { email: 'bambang.hidayat@contohnusantara.example', name: 'Bambang Hidayat', role: 'hr_manager', confirmDual: true };
    const tanpaAlasan = await sari.post('/api/admin/pengguna/undang').send(bambang).expect(400);
    expect(tanpaAlasan.body.fields.alasan).toBeTruthy();
    const hr = await sari.post('/api/admin/pengguna/undang').send({ ...bambang, alasan: 'Membaca peta jaringan untuk program mentoring.' }).expect(200);
    expect(hr.body.permintaanAkses).toMatchObject({ peserta: expect.any(Number) });
    await sari.post(`/api/admin/pengguna/${ok.body.roleId}/kirim-ulang`).expect(200);
    await sari.post(`/api/admin/pengguna/${ok.body.roleId}/nonaktifkan`).expect(200);
    const list = (await sari.get('/api/admin/pengguna').expect(200)).body;
    expect(list.hr.used).toBe(1);
    const self = list.items.find((i: { isSelf: boolean }) => i.isSelf);
    const r = await sari.post(`/api/admin/pengguna/${self.roleId}/nonaktifkan`).expect(400);
    expect(r.body.message).toMatch(/sendiri/);
  });

  it('Riwayat perubahan: terbaru dulu, label Indonesia', async () => {
    const r = await sari.get('/api/admin/riwayat?page=1').expect(200);
    expect(r.body.items[0].label).toBeTruthy();
    expect(r.body.items.map((i: { action: string }) => i.action)).toContain('nonaktifkan_pengguna');
    // Label dan nilai manusiawi: tanpa uuid, user-agent, null, atau kunci mentah
    const text = JSON.stringify(r.body.items);
    expect(text).not.toMatch(/: [0-9a-f]{8}-[0-9a-f]{4}-/i);
    expect(text).not.toMatch(/ua: |: null|berlakuSampai|role: analyst/);
    // Aktivitas responden sendiri tidak ditampilkan ke admin
    const [anyResp] = await t.db.select().from(respondents).where(eq(respondents.companyId, t.ids.nusaId)).limit(1);
    await t.db.insert(auditLogs).values({ companyId: t.ids.nusaId, actorLabel: 'Responden', action: 'buka_tautan', objectType: 'respondent', objectId: anyResp.id, newValue: { ua: 'Mozilla/5.0' } });
    const r2 = await sari.get('/api/admin/riwayat?page=1').expect(200);
    expect(r2.body.items.some((i: { action: string }) => ['buka_tautan', 'masuk_akun_responden', 'setujui_persetujuan_peserta'].includes(i.action))).toBe(false);
    const all = await t.db.select().from(auditLogs).where(eq(auditLogs.companyId, t.ids.sinarId));
    expect(r.body.items.some((i: { id: string }) => all.some((a) => a.id === i.id))).toBe(false);
  });
});

describe('Persiapan · hak akses dan pemisahan perusahaan', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(async () => t?.close());

  it('kepala unit, responden, dan tanpa sesi ditolak', async () => {
    const budi = await t.login('budi@sinarcontoh.example');
    for (const p of ['/api/admin/beranda', '/api/admin/pegawai', '/api/admin/jadwal', '/api/admin/tinjau', '/api/admin/pengguna', '/api/admin/riwayat', '/api/admin/kuesioner']) {
      await budi.get(p).expect(403);
    }
    await budi.post('/api/admin/tinjau/jadwalkan').expect(403);
    const raw = newToken();
    const [r] = await t.db.select().from(respondents).where(eq(respondents.waveId, t.ids.waveId)).limit(1);
    await t.db.insert(sessions).values({ id: sha256(raw), kind: 'respondent', respondentId: r.id, companyId: t.ids.sinarId, mfaPassed: true, expiresAt: new Date(Date.now() + 3600_000) });
    await t.agent().get('/api/admin/beranda').set('Cookie', `ona_rsid=${raw}`).expect(401);
    await t.agent().get('/api/admin/pegawai').expect(401);
  });

  it('admin PT Contoh Nusantara tidak bisa melihat/mengubah data PT Sinar Contoh', async () => {
    const sari = await t.login('sari@contohnusantara.example');
    const list = await sari.get('/api/admin/pegawai').expect(200);
    expect(list.body.employees.length).toBe(0);
    const [sinarEmp] = await t.db.select().from(employees).where(eq(employees.companyId, t.ids.sinarId)).limit(1);
    const [sinarUnit] = await t.db.select().from(units).where(and(eq(units.companyId, t.ids.sinarId), eq(units.kind, 'division'))).limit(1);
    await sari.patch(`/api/admin/pegawai/${sinarEmp.id}`).send({ name: 'Diretas' }).expect(404);
    await sari.put(`/api/admin/unit/${sinarUnit.id}/kepala`).send({ employeeId: sinarEmp.id }).expect(404);
    await sari.post('/api/admin/jadwal/dikeluarkan').send({ employeeId: sinarEmp.id, reason: 'long_leave' }).expect(400);
    const roles = (await t.login('rina@sinarcontoh.example').then((a) => a.get('/api/admin/pengguna'))).body.items;
    await sari.post(`/api/admin/pengguna/${roles[0].roleId}/nonaktifkan`).expect(404);
    const pg = (await sari.get('/api/admin/pengguna').expect(200)).body;
    expect(pg.items.some((i: { email: string }) => i.email.endsWith('@sinarcontoh.example'))).toBe(false);
    const [e2] = await t.db.select().from(employees).where(eq(employees.id, sinarEmp.id));
    expect(e2.name).not.toBe('Diretas');
  });

  it('PT Sinar Contoh (berjalan): layar A menampilkan keadaan terkunci, bukan error', async () => {
    const rina = await t.login('rina@sinarcontoh.example');
    const b = (await rina.get('/api/admin/beranda').expect(200)).body;
    expect(b.wave.status).toBe('running');
    expect(b.summary.invited).toBe(140);
    expect(b.summary.excluded).toBe(2);
    expect(b.summary.channels).toEqual({ email: 94, whatsapp: 38, account: 8 });
    expect(b.progress.complete).toBe(97);
    expect(b.progress.need).toBe(15);
    const j = (await rina.get('/api/admin/jadwal').expect(200)).body;
    expect(j.editable).toBe(false);
    expect(j.excluded.length).toBe(2);
    await rina.put('/api/admin/jadwal').send({ startDate: '2030-01-01', startTime: '08:00', endDate: '2030-01-10', endTime: '17:00', thresholdTotal: 80, thresholdUnit: 70 }).expect(409);
    const p = (await rina.get('/api/admin/pegawai').expect(200)).body;
    expect(p.employees.length).toBe(142);
    expect(p.canReplace).toBe(false);
    expect(p.missingHeads).toEqual([]);
    const tj = (await rina.get('/api/admin/tinjau').expect(200)).body;
    expect(tj.status).toBe('running');
    expect(tj.accounts.length).toBe(8);
    expect(tj.canCancel).toBe(false);
    const k = (await rina.get('/api/admin/kuesioner').expect(200)).body;
    expect(k.locked).toBe(true);
    const u = (await rina.get('/api/admin/pengguna').expect(200)).body;
    expect(u.items.filter((i: { role: string }) => i.role === 'unit_head').length).toBe(6);
    const rw = (await rina.get('/api/admin/riwayat').expect(200)).body;
    expect(rw.items.length).toBeGreaterThan(0);
  });
});

describe('pegawai baru (US-63)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(async () => t?.close());

  it('aturan 3 bulan dari tanggal acuan', () => {
    // Instan dibuat dengan wibAt: di vitest jam WIB "virtual" (common/time.ts), jadi instan UTC tetap bergantung jam uji dijalankan.
    const acuan = wibAt('2026-12-20', '08:00');
    expect(isNewHire('2026-10-01', acuan)).toBe(true);
    expect(isNewHire('2026-09-21', acuan)).toBe(true);
    expect(isNewHire('2026-09-20', acuan)).toBe(false);
    expect(isNewHire('2020-01-01', acuan)).toBe(false);
    // Batas per tanggal WIB: dini hari WIB (masih tanggal sebelumnya di UTC) tepat 3 bulan → bukan pegawai baru
    const diniHari = wibAt('2026-12-20', '01:30'); // 20 Des 2026 pukul 01.30 WIB
    expect(isNewHire('2026-09-20', diniHari)).toBe(false);
    expect(isNewHire('2026-09-21', diniHari)).toBe(true);
    // Akhir bulan tidak meluap: masuk 30 Nov 2026 → bukan pegawai baru lagi sejak 28 Feb 2027
    expect(isNewHire('2026-11-30', wibAt('2027-02-28', '10:00'))).toBe(false);
    expect(isNewHire('2026-11-30', wibAt('2027-02-27', '10:00'))).toBe(true);
    expect(isNewHire(null, acuan)).toBe(false);
    expect(isNewHire('15/01/2026', acuan)).toBe(false);
  });

  it('A2 menandai pegawai baru dari tanggal survei dibuka; Tinjau menyebut jumlahnya', async () => {
    const rina = await t.login('rina@sinarcontoh.example');
    const [w] = await t.db.select().from(waves).where(eq(waves.companyId, t.ids.sinarId));
    const mulai = wibDate(w.startsAt!);
    const [y, m] = mulai.split('-').map(Number);
    const sebulanSebelum = `${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, '0')}-01`;
    const [e] = await t.db.select().from(employees).where(and(eq(employees.companyId, t.ids.sinarId), eq(employees.code, 'SC-0105')));
    await t.db.update(employees).set({ joinedAt: sebulanSebelum }).where(eq(employees.id, e.id));
    const r = await rina.get('/api/admin/pegawai').expect(200);
    expect(r.body.pegawaiBaru).toMatchObject({ batasBulan: 3, acuanJadwal: true });
    expect(r.body.pegawaiBaru.jumlah).toBeGreaterThanOrEqual(1);
    expect(r.body.employees.find((x: { code: string }) => x.code === 'SC-0105').pegawaiBaru).toBe(true);
    expect(r.body.employees.filter((x: { pegawaiBaru: boolean }) => x.pegawaiBaru)).toHaveLength(r.body.pegawaiBaru.jumlah);
    const tj = await rina.get('/api/admin/tinjau').expect(200);
    expect(tj.body.checks.find((c: { key: string }) => c.key === 'data').detail).toMatch(/pegawai baru \(masa kerja < 3 bulan\)/);
    expect(tj.body.checks.find((c: { key: string }) => c.key === 'persetujuan').title).toBe('Pemberitahuan untuk peserta');
  });
});
