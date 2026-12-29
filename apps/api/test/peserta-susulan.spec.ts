import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { testApp, type TestApp } from './helpers';
import { auditLogs, dispatches, employees, respondentAccounts, respondents, waveEmployeeSnapshots, waves } from '../src/db/schema';

type Divisi = { id: string; nama: string; departemen: { id: string; nama: string }[] };

describe('MVP-C6 · peserta susulan: tambah, pindah divisi, hapus', () => {
  let t: TestApp;
  let rina: Awaited<ReturnType<TestApp['login']>>;
  let divisi: Divisi[];
  const div = (nama: string) => divisi.find((d) => d.nama === nama)!;
  beforeAll(async () => {
    t = await testApp();
    rina = await t.login('rina@sinarcontoh.example');
    divisi = (await rina.get('/api/admin/pemantauan/unit-pilihan').expect(200)).body.divisi;
  });
  afterAll(async () => t?.close());

  it('pilihan unit: divisi yang ada beserta departemennya', () => {
    expect(divisi.map((d) => d.nama)).toContain('Produksi');
    expect(divisi.every((d) => Array.isArray(d.departemen))).toBe(true);
  });

  it('tambah lewat email saat berjalan: pegawai + snapshot + responden susulan, undangan langsung terkirim, tercatat', async () => {
    const prod = div('Produksi');
    const r = await rina
      .post('/api/admin/pemantauan/peserta')
      .send({ nama: 'Andi Susulan', jabatan: 'Supervisor', divisiId: prod.id, departemenId: prod.departemen[0]?.id ?? null, section: 'Lini 2', email: 'Andi.Susulan@SinarContoh.example' })
      .expect(201);
    expect(r.body).toMatchObject({ nama: 'Andi Susulan', kanal: 'email', dijadwalkan: false, kirim: { status: 'sent' }, akun: null });
    expect(r.body.kode).toMatch(/^P-\d{4}$/);
    const [resp] = await t.db.select().from(respondents).where(eq(respondents.id, r.body.id));
    expect(resp.addedLateAt).toBeTruthy();
    const [e] = await t.db.select().from(employees).where(eq(employees.id, resp.employeeId));
    expect(e).toMatchObject({ email: 'andi.susulan@sinarcontoh.example', section: 'Lini 2', divisionId: prod.id, isActive: true });
    const [snap] = await t.db.select().from(waveEmployeeSnapshots).where(and(eq(waveEmployeeSnapshots.waveId, resp.waveId), eq(waveEmployeeSnapshots.employeeId, e.id)));
    expect(snap).toMatchObject({ division: 'Produksi', invited: true, section: 'Lini 2' });
    const ds = await t.db.select().from(dispatches).where(eq(dispatches.respondentId, r.body.id));
    expect(ds.map((d) => [d.kind, d.status])).toEqual([['invitation', 'sent']]);
    const [log] = await t.db.select().from(auditLogs).where(and(eq(auditLogs.action, 'tambah_peserta_susulan'), eq(auditLogs.objectId, r.body.id)));
    expect(log).toBeTruthy();

    const d = (await rina.get(`/api/admin/pemantauan/orang/${r.body.id}`).expect(200)).body;
    expect(d.susulan).toBeTruthy();
    expect(d.bisaUbahPeserta).toBe(true);
    expect(d.alasanTidakBisaHapus).toBeNull();
    expect(d.riwayat.map((x: { kejadian: string }) => x.kejadian)).toContain('Ditambahkan sebagai peserta susulan');
  });

  it('validasi: email/WhatsApp sudah dipakai, divisi tidak ada, departemen di luar divisinya', async () => {
    const [ada] = await t.db.select().from(employees).where(eq(employees.email, 'andi.susulan@sinarcontoh.example'));
    const dup = await rina.post('/api/admin/pemantauan/peserta').send({ nama: 'X', jabatan: 'Staf', divisiId: div('Produksi').id, email: 'andi.susulan@sinarcontoh.example' }).expect(400);
    expect(dup.body.details?.fields?.email ?? dup.body.fields?.email).toContain(ada.code);
    const lain = divisi.find((x) => x.nama !== 'Produksi' && x.departemen.length)!;
    const salahDept = await rina
      .post('/api/admin/pemantauan/peserta')
      .send({ nama: 'Y', jabatan: 'Staf', divisiId: div('Produksi').id, departemenId: lain.departemen[0].id, email: 'y@sinarcontoh.example' })
      .expect(400);
    expect(JSON.stringify(salahDept.body)).toContain('Departemen ini tidak ada');
    await rina.post('/api/admin/pemantauan/peserta').send({ nama: 'Z', jabatan: 'Staf', divisiId: '00000000-0000-4000-8000-000000000000', email: 'z@sinarcontoh.example' }).expect(400);
    await rina.post('/api/admin/pemantauan/peserta').send({ nama: '', jabatan: 'Staf', divisiId: div('Produksi').id }).expect(400);
  });

  it('tanpa email dan WhatsApp: akun dibuat, kata sandi awal dikembalikan sekali', async () => {
    const r = await rina.post('/api/admin/pemantauan/peserta').send({ nama: 'Sutrisno Akun', jabatan: 'Operator', divisiId: div('Produksi').id }).expect(201);
    expect(r.body.kanal).toBe('account');
    expect(r.body.akun).toMatchObject({ username: 'sutrisno.akun' });
    expect(r.body.akun.kataSandi.length).toBeGreaterThan(6);
    expect(r.body.akun.tautanMasuk).toContain('/isi/masuk?p=sinar-contoh');
    const [acc] = await t.db.select().from(respondentAccounts).where(eq(respondentAccounts.respondentId, r.body.id));
    expect(acc).toMatchObject({ username: 'sutrisno.akun', mustChangePassword: true });
    const ok = await t.agent().post('/api/r/masuk-akun').send({ p: 'sinar-contoh', username: 'sutrisno.akun', password: r.body.akun.kataSandi });
    expect(ok.status).toBe(200);
  });

  it('pindah divisi: data pegawai, snapshot, dan riwayat ikut berubah; juga untuk peserta awal', async () => {
    const [awal] = await t.db.select({ id: respondents.id, employeeId: respondents.employeeId }).from(respondents).where(eq(respondents.waveId, t.ids.waveId)).limit(1);
    const tujuan = divisi.find((x) => x.departemen.length)!;
    const r = await rina.post(`/api/admin/pemantauan/orang/${awal.id}/pindah-unit`).send({ divisiId: tujuan.id, departemenId: tujuan.departemen[0].id }).expect(200);
    expect(r.body).toMatchObject({ divisi: tujuan.nama, departemen: tujuan.departemen[0].nama, berubah: true });
    const [e] = await t.db.select().from(employees).where(eq(employees.id, awal.employeeId));
    expect(e.divisionId).toBe(tujuan.id);
    const [snap] = await t.db.select().from(waveEmployeeSnapshots).where(and(eq(waveEmployeeSnapshots.waveId, t.ids.waveId), eq(waveEmployeeSnapshots.employeeId, awal.employeeId)));
    if (snap) expect(snap.division).toBe(tujuan.nama);
    const d = (await rina.get(`/api/admin/pemantauan/orang/${awal.id}`).expect(200)).body;
    expect(d.divisiId).toBe(tujuan.id);
    expect(d.riwayat.map((x: { kejadian: string }) => x.kejadian)).toContain('Dipindahkan ke unit lain');
    // Peserta awal tidak bisa dihapus.
    expect(d.alasanTidakBisaHapus).toContain('Hanya peserta susulan');
    await rina.delete(`/api/admin/pemantauan/orang/${awal.id}`).send({ alasan: 'Salah orang' }).expect(409);
  });

  it('hapus peserta susulan: hanya bila tautan belum dibuka; pegawainya ikut hilang', async () => {
    const r = await rina.post('/api/admin/pemantauan/peserta').send({ nama: 'Salah Tambah', jabatan: 'Staf', divisiId: div('Produksi').id, email: 'salah.tambah@sinarcontoh.example' }).expect(201);
    const [resp] = await t.db.select().from(respondents).where(eq(respondents.id, r.body.id));
    await rina.delete(`/api/admin/pemantauan/orang/${r.body.id}`).send({ alasan: 'Salah orang atau data ganda' }).expect(200);
    expect(await t.db.select().from(respondents).where(eq(respondents.id, r.body.id))).toHaveLength(0);
    expect(await t.db.select().from(employees).where(eq(employees.id, resp.employeeId))).toHaveLength(0);
    const [log] = await t.db.select().from(auditLogs).where(and(eq(auditLogs.action, 'hapus_peserta_susulan'), eq(auditLogs.objectId, r.body.id)));
    expect(log.newValue).toMatchObject({ alasan: 'Salah orang atau data ganda' });

    // Sudah membuka tautan → ditolak.
    const r2 = await rina.post('/api/admin/pemantauan/peserta').send({ nama: 'Sudah Buka', jabatan: 'Staf', divisiId: div('Produksi').id, email: 'sudah.buka@sinarcontoh.example' }).expect(201);
    await t.db.update(respondents).set({ lastOpenedAt: new Date() }).where(eq(respondents.id, r2.body.id));
    const tolak = await rina.delete(`/api/admin/pemantauan/orang/${r2.body.id}`).send({ alasan: 'Salah orang' }).expect(409);
    expect(tolak.body.message).toContain('sudah membuka tautannya');
  });

  it('hanya admin perusahaan; tidak bisa setelah pengumpulan ditutup', async () => {
    const budi = await t.login('budi@sinarcontoh.example');
    await budi.post('/api/admin/pemantauan/peserta').send({ nama: 'Q', jabatan: 'Staf', divisiId: div('Produksi').id }).expect(403);
    await t.db.update(waves).set({ status: 'closed', closedAt: new Date() }).where(eq(waves.id, t.ids.waveId));
    const c = await rina.post('/api/admin/pemantauan/peserta').send({ nama: 'Q', jabatan: 'Staf', divisiId: div('Produksi').id }).expect(409);
    expect(c.body.message).toContain('ditutup');
  });
});
