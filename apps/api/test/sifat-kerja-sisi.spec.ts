import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { issueTokenFor, testApp, type TestApp } from './helpers';
import { auditLogs, employees, outbox, respondents, sessions, units, unitWorkNatures, users, waves } from '../src/db/schema';

type Agent = Awaited<ReturnType<TestApp['login']>>;

const divisiId = async (t: TestApp, nama: string) =>
  (await t.db.select().from(units).where(and(eq(units.companyId, t.ids.sinarId), eq(units.name, nama), eq(units.kind, 'division'))))[0].id;
const baris = async (t: TestApp, unitId: string) =>
  (await t.db.select().from(unitWorkNatures).where(and(eq(unitWorkNatures.waveId, t.ids.waveId), eq(unitWorkNatures.unitId, unitId))))[0];
const log = async (t: TestApp, action: string) => t.db.select().from(auditLogs).where(and(eq(auditLogs.companyId, t.ids.sinarId), eq(auditLogs.action, action)));

/** Akun kepala divisi yang di seed belum aktif (Hendra, Maya): beri kata sandi contoh yang sama dengan Budi. */
async function aktifkan(t: TestApp, email: string) {
  const [budi] = await t.db.select().from(users).where(eq(users.email, 'budi@sinarcontoh.example'));
  await t.db
    .update(users)
    .set({ passwordHash: budi.passwordHash, termsAcceptedAt: budi.termsAcceptedAt, termsAcceptedVersion: budi.termsAcceptedVersion, dataProcessingAcceptedAt: budi.dataProcessingAcceptedAt })
    .where(eq(users.email, email));
}

async function analis(t: TestApp): Promise<Agent> {
  const a = await t.login('fajar@mitra-analis.example');
  const [u] = await t.db.select().from(users).where(eq(users.email, 'fajar@mitra-analis.example'));
  await t.db.update(sessions).set({ mfaPassed: true }).where(eq(sessions.userId, u.id));
  await t.db.update(users).set({ termsAcceptedAt: new Date(), termsAcceptedVersion: 'v1.0 · 23 Des 2026' }).where(eq(users.id, u.id));
  await a.post('/api/auth/select').send({ companyId: t.ids.sinarId, role: 'analyst' }).expect(200);
  return a;
}

describe('Sifat kerja · sisi admin dan kepala divisi (seed G2)', () => {
  let t: TestApp;
  let rina: Agent;
  let keu: string;
  let ops: string;

  beforeAll(async () => {
    t = await testApp({ skenario: 'g2' });
    rina = await t.login('rina@sinarcontoh.example');
    keu = await divisiId(t, 'Keuangan');
    ops = await divisiId(t, 'Operasional');
  }, 240_000);
  afterAll(async () => t?.close());

  it('admin melihat keenam divisi setelah ditutup: 5 dari 6 dijawab, Keuangan belum, hanya baca', async () => {
    const r = await rina.get('/api/admin/sifat-kerja').expect(200);
    expect(r.body.gelombang.status).toBe('closed');
    expect(r.body.bisaDiubah).toBe(false);
    expect(r.body.kartu).toMatchObject({ total: 6, dijawab: 5, dikoreksi: 1, tidakTahu: 1, belum: 1 });
    const d = (n: string) => r.body.divisi.find((x: { nama: string }) => x.nama === n);
    expect(d('Keuangan')).toMatchObject({ status: 'belum_dikonfirmasi', admin: { nilai: 'tidak_tahu' }, kepalaDivisi: null, bisaUbah: false, bisaIngatkan: false });
    expect(d('Keuangan').kepala).toMatchObject({ nama: 'Hendra Gunawan', pengisiSurvei: true, survei: { status: 'partial' } });
    expect(d('SDM')).toMatchObject({ status: 'dikoreksi_kepala', admin: { nilai: 'melayani' }, kepalaDivisi: { nilai: 'saling', nama: 'Maya Puspita', sumber: 'survei' } });
    // Tidak ada isi jawaban survei di layar ini.
    expect(JSON.stringify(r.body)).not.toMatch(/peerEmployeeId|picks|answer/i);
    await rina.put(`/api/admin/sifat-kerja/${keu}`).send({ nilai: 'saling' }).expect(409);
  });

  describe('selama pengumpulan berjalan', () => {
    beforeAll(async () => {
      await t.db.update(waves).set({ status: 'running', closedAt: null, endsAt: new Date(Date.now() + 7 * 86400_000) }).where(eq(waves.id, t.ids.waveId));
    });

    it('admin mengisi divisi yang belum dijawab; tercatat di riwayat; yang sudah dijawab terkunci', async () => {
      const r = await rina.put(`/api/admin/sifat-kerja/${keu}`).send({ nilai: 'melayani' }).expect(200);
      expect(r.body).toMatchObject({ divisi: 'Keuangan', nilai: 'melayani', kepala: 'Hendra Gunawan' });
      expect(await baris(t, keu)).toMatchObject({ adminValue: 'melayani', headValue: null });
      const l = await log(t, 'isi_sifat_kerja_admin');
      expect(l).toHaveLength(1);
      expect(l[0]).toMatchObject({ actorLabel: 'Rina Wulandari', objectId: keu, oldValue: { nilai: 'tidak_tahu' }, newValue: { divisi: 'Keuangan', nilai: 'melayani' } });

      const sama = await rina.put(`/api/admin/sifat-kerja/${keu}`).send({ nilai: 'melayani' }).expect(400);
      expect(sama.body.fields.nilai).toBe('Pilihan ini sama dengan yang sekarang. Pilih yang berbeda.');
      const salah = await rina.put(`/api/admin/sifat-kerja/${keu}`).send({ nilai: 'campur' }).expect(400);
      expect(salah.body.fields.nilai).toBe('Pilih satu sifat kerja.');
      const kunci = await rina.put(`/api/admin/sifat-kerja/${ops}`).send({ nilai: 'mandiri' }).expect(409);
      expect(kunci.body.code).toBe('terkunci');
      await rina.put('/api/admin/sifat-kerja/00000000-0000-0000-0000-000000000000').send({ nilai: 'mandiri' }).expect(404);

      const d = await rina.get('/api/admin/sifat-kerja').expect(200);
      const k = d.body.divisi.find((x: { nama: string }) => x.nama === 'Keuangan');
      expect(k).toMatchObject({ status: 'menunggu', bisaUbah: true, bisaIngatkan: true });
      expect(d.body.divisi.find((x: { nama: string }) => x.nama === 'Operasional')).toMatchObject({ status: 'dikonfirmasi', bisaUbah: false, bisaIngatkan: false });
    });

    it('ingatkan mengirim email ke kepala divisi, sekali per hari', async () => {
      const sebelum = (await t.db.select().from(outbox)).length;
      const r = await rina.post(`/api/admin/sifat-kerja/${keu}/ingatkan`).expect(200);
      expect(r.body).toMatchObject({ kepala: 'Hendra Gunawan', email: 'hendra@sinarcontoh.example' });
      const surat = (await t.db.select().from(outbox)).filter((m) => m.subject === 'Mohon konfirmasi sifat kerja Divisi Keuangan');
      expect(surat).toHaveLength(1);
      expect(surat[0].to).toBe('hendra@sinarcontoh.example');
      expect(surat[0].text).toContain('Halo Hendra Gunawan');
      expect(surat[0].text).not.toMatch(/\bAI\b/);

      const lagi = await rina.post(`/api/admin/sifat-kerja/${keu}/ingatkan`).expect(409);
      expect(lagi.body.code).toBe('sudah_diingatkan');
      expect((await t.db.select().from(outbox)).length).toBe(sebelum + 1);
      expect((await log(t, 'ingatkan_sifat_kerja')).length).toBe(1);

      // Besok boleh lagi.
      await t.db.update(unitWorkNatures).set({ headRemindedAt: new Date(Date.now() - 86400_000) }).where(and(eq(unitWorkNatures.waveId, t.ids.waveId), eq(unitWorkNatures.unitId, keu)));
      await rina.post(`/api/admin/sifat-kerja/${keu}/ingatkan`).expect(200);
      expect((await t.db.select().from(outbox)).length).toBe(sebelum + 2);

      const sudah = await rina.post(`/api/admin/sifat-kerja/${ops}/ingatkan`).expect(409);
      expect(sudah.body.code).toBe('sudah_dijawab');
    });

    it('kepala divisi hanya melihat dan menjawab divisinya; divisi lain ditolak', async () => {
      const budi = await t.login('budi@sinarcontoh.example');
      const r = await budi.get('/api/unit/sifat-kerja').expect(200);
      expect(r.body).toMatchObject({ keadaan: 'siap', divisi: { nama: 'Operasional' }, bisaJawab: false, jawaban: { nilai: 'saling', keputusan: 'sesuai' } });
      expect(JSON.stringify(r.body)).not.toContain('Keuangan');
      // Sudah dijawab sekali.
      expect((await budi.put('/api/unit/sifat-kerja').send({ keputusan: 'pilih', nilai: 'mandiri' }).expect(409)).body.code).toBe('sudah_dijawab');
      // Divisi tidak bisa dipilih lewat body atau lewat endpoint admin.
      await budi.put('/api/unit/sifat-kerja').send({ keputusan: 'pilih', nilai: 'mandiri', unitId: keu }).expect(400);
      await budi.put(`/api/admin/sifat-kerja/${keu}`).send({ nilai: 'mandiri' }).expect(403);
      await budi.get('/api/admin/sifat-kerja').expect(403);
      expect(await baris(t, keu)).toMatchObject({ adminValue: 'melayani', headValue: null });

      await aktifkan(t, 'hendra@sinarcontoh.example');
      const hendra = await t.login('hendra@sinarcontoh.example');
      const h = await hendra.get('/api/unit/sifat-kerja').expect(200);
      expect(h.body).toMatchObject({ divisi: { nama: 'Keuangan' }, bisaJawab: true, jawaban: null, admin: { nilai: 'melayani' }, pengisiSurvei: true });
      const kosong = await hendra.put('/api/unit/sifat-kerja').send({}).expect(400);
      expect(kosong.body.fields.keputusan).toBeTruthy();
      await hendra.put('/api/unit/sifat-kerja').send({ keputusan: 'pilih', nilai: 'tidak_tahu' }).expect(400);
      const kirim = await hendra
        .put('/api/unit/sifat-kerja')
        .send({ keputusan: 'pilih', nilai: 'saling', alasan: 'Laporan bulanan menunggu data dari semua divisi.' })
        .expect(200);
      expect(kirim.body).toMatchObject({ divisi: 'Keuangan', nama: 'Hendra Gunawan', keputusan: 'koreksi', nilai: 'saling', admins: ['Rina Wulandari'], timAnalis: ['Fajar Nugroho'] });
      const [hendraUser] = await t.db.select().from(users).where(eq(users.email, 'hendra@sinarcontoh.example'));
      const [hendraEmp] = await t.db.select().from(employees).where(and(eq(employees.companyId, t.ids.sinarId), eq(employees.code, 'SC-0105')));
      expect(await baris(t, keu)).toMatchObject({
        adminValue: 'melayani',
        headDecision: 'koreksi',
        headValue: 'saling',
        headReason: 'Laporan bulanan menunggu data dari semua divisi.',
        headEmployeeId: hendraEmp.id,
        headUserId: hendraUser.id,
      });
      const l = (await log(t, 'konfirmasi_sifat_kerja')).find((x) => x.objectId === keu)!;
      expect(l).toMatchObject({ actorLabel: 'Hendra Gunawan', newValue: { divisi: 'Keuangan', kepala: 'Hendra Gunawan', keputusan: 'koreksi', nilai: 'saling', sumber: 'halaman' } });
      // Admin dan tim analis diberi tahu.
      const tahu = (await t.db.select().from(outbox)).filter((m) => m.subject === 'Sifat kerja Divisi Keuangan sudah dijawab').map((m) => m.to);
      expect(tahu.sort()).toEqual(['fajar@mitra-analis.example', 'rina@sinarcontoh.example']);

      expect((await hendra.put('/api/unit/sifat-kerja').send({ keputusan: 'sesuai' }).expect(409)).body.code).toBe('sudah_dijawab');
      // Admin kini terkunci untuk Keuangan.
      await rina.put(`/api/admin/sifat-kerja/${keu}`).send({ nilai: 'mandiri' }).expect(409);
      const a = await rina.get('/api/admin/sifat-kerja').expect(200);
      expect(a.body.divisi.find((x: { nama: string }) => x.nama === 'Keuangan')).toMatchObject({ status: 'dikoreksi_kepala', kepalaDivisi: { sumber: 'halaman', nama: 'Hendra Gunawan' }, bisaUbah: false });
      expect(a.body.kartu.dijawab).toBe(6);
    });

    afterAll(async () => {
      await t.db.update(waves).set({ status: 'closed', closedAt: new Date(Date.now() - 3600_000), endsAt: new Date(Date.now() - 3600_000) }).where(eq(waves.id, t.ids.waveId));
    });
  });

  it('E3 tim analis melihat jawaban kepala divisi yang baru sebagai sumber', async () => {
    const fajar = await analis(t);
    const r = await fajar.get('/api/analisis/sifat-kerja').expect(200);
    const k = r.body.divisi.find((x: { nama: string }) => x.nama === 'Keuangan');
    expect(k).toMatchObject({
      status: 'dikoreksi_kepala',
      admin: { nilai: 'melayani', oleh: 'Rina Wulandari' },
      kepalaDivisi: { keputusan: 'koreksi', nilai: 'saling', nama: 'Hendra Gunawan' },
      berlaku: { nilai: 'saling', sumber: 'kepala' },
      bisaIsi: false,
    });
    expect(r.body.kartu.dikonfirmasi).toBe(6);
    expect(r.body.lengkap).toBe(true);
  });

  it('setelah ditutup kepala divisi hanya membaca', async () => {
    const siti = await t.login('siti@sinarcontoh.example');
    const r = await siti.get('/api/unit/sifat-kerja').expect(200);
    expect(r.body).toMatchObject({ divisi: { nama: 'Produksi' }, bisaJawab: false, gelombang: { status: 'closed' } });
    expect((await siti.put('/api/unit/sifat-kerja').send({ keputusan: 'sesuai' }).expect(409)).body.code).toBe('tidak_berjalan');
  });

  it('peran lain ditolak', async () => {
    const fajar = await analis(t);
    const irawan = await t.login('irawan@sinarcontoh.example');
    for (const a of [fajar, irawan]) {
      await a.get('/api/admin/sifat-kerja').expect(403);
      await a.put(`/api/admin/sifat-kerja/${keu}`).send({ nilai: 'mandiri' }).expect(403);
      await a.post(`/api/admin/sifat-kerja/${keu}/ingatkan`).expect(403);
      await a.get('/api/unit/sifat-kerja').expect(403);
      await a.put('/api/unit/sifat-kerja').send({ keputusan: 'sesuai' }).expect(403);
    }
    await rina.get('/api/unit/sifat-kerja').expect(403);
    await rina.put('/api/unit/sifat-kerja').send({ keputusan: 'sesuai' }).expect(403);
    const anon = t.agent();
    await anon.get('/api/admin/sifat-kerja').expect(401);
    await anon.get('/api/unit/sifat-kerja').expect(401);
    await anon.get('/api/r/sifat-kerja').expect(401);
    // Sesi pengguna bukan sesi responden.
    expect([401, 403]).toContain((await rina.get('/api/r/sifat-kerja')).status);
  });
});

describe('Sifat kerja · B4e di akhir survei (seed G1, pengumpulan berjalan)', () => {
  let t: TestApp;
  let ops: string;
  let keu: string;

  async function buka(code: string) {
    const tok = await issueTokenFor(t, code);
    const a = t.agent();
    const r = await a.post('/api/r/buka').send({ token: tok.token }).expect(200);
    expect(r.body.state).toBe('ok');
    return a;
  }

  beforeAll(async () => {
    t = await testApp();
    ops = await divisiId(t, 'Operasional');
    keu = await divisiId(t, 'Keuangan');
    const rina = await t.login('rina@sinarcontoh.example');
    await rina.put(`/api/admin/sifat-kerja/${ops}`).send({ nilai: 'saling' }).expect(200);
  }, 120_000);
  afterAll(async () => t?.close());

  it('kepala divisi pengisi survei menyetujui isian admin; tersimpan sebagai jawaban kepala divisi, terpisah dari jawaban survei', async () => {
    const budi = await buka('SC-0101');
    const [sebelum] = await t.db.select().from(respondents).where(and(eq(respondents.waveId, t.ids.waveId), eq(respondents.employeeId, t.ids.empId['SC-0101'])));
    const g = await budi.get('/api/r/sifat-kerja').expect(200);
    expect(g.body).toMatchObject({ tampil: true, divisi: 'Operasional', nama: 'Budi Santoso', admin: { nilai: 'saling' }, jawaban: null });

    const s = await budi.put('/api/r/sifat-kerja').send({ keputusan: 'sesuai' }).expect(200);
    expect(s.body).toMatchObject({ divisi: 'Operasional', nama: 'Budi Santoso', keputusan: 'sesuai', nilai: 'saling' });
    const [budiUser] = await t.db.select().from(users).where(eq(users.email, 'budi@sinarcontoh.example'));
    expect(await baris(t, ops)).toMatchObject({ headDecision: 'sesuai', headValue: 'saling', headEmployeeId: t.ids.empId['SC-0101'], headUserId: budiUser.id });
    const l = (await log(t, 'konfirmasi_sifat_kerja')).find((x) => x.objectId === ops)!;
    expect(l).toMatchObject({ actorLabel: 'Budi Santoso', newValue: { sumber: 'survei', keputusan: 'sesuai', nilai: 'saling' } });
    // Status dan jawaban survei tidak berubah.
    const [sesudah] = await t.db.select().from(respondents).where(eq(respondents.id, sebelum.id));
    expect(sesudah).toMatchObject({ status: sebelum.status, stepsDone: sebelum.stepsDone, submittedAt: sebelum.submittedAt });

    expect((await budi.get('/api/r/sifat-kerja').expect(200)).body).toMatchObject({ tampil: false, jawaban: { nilai: 'saling' } });
    expect((await budi.put('/api/r/sifat-kerja').send({ keputusan: 'pilih', nilai: 'mandiri' }).expect(409)).body.code).toBe('sudah_dijawab');
    await budi.get('/api/r/saya').expect(200);

    const rina = await t.login('rina@sinarcontoh.example');
    const a = await rina.get('/api/admin/sifat-kerja').expect(200);
    expect(a.body.gelombang.status).toBe('running');
    expect(a.body.divisi.find((x: { nama: string }) => x.nama === 'Operasional')).toMatchObject({ status: 'dikonfirmasi', kepalaDivisi: { sumber: 'survei', nama: 'Budi Santoso' } });
  });

  it('isian admin "Tidak tahu": kepala divisi memilih langsung (tanpa "Tidak tahu"), dihitung dikonfirmasi', async () => {
    const hendra = await buka('SC-0105');
    expect((await hendra.get('/api/r/sifat-kerja').expect(200)).body).toMatchObject({ tampil: true, divisi: 'Keuangan', admin: { nilai: 'tidak_tahu' } });
    const s = await hendra.put('/api/r/sifat-kerja').send({ keputusan: 'sesuai' }).expect(400);
    expect(s.body.fields.nilai).toBe('Admin belum mengisi sifat kerja divisi ini. Pilih salah satu sifat kerja.');
    await hendra.put('/api/r/sifat-kerja').send({ keputusan: 'pilih', nilai: 'tidak_tahu' }).expect(400);
    await hendra.put('/api/r/sifat-kerja').send({ keputusan: 'pilih', nilai: 'saling', divisi: 'Operasional' }).expect(400);
    const ok = await hendra.put('/api/r/sifat-kerja').send({ keputusan: 'pilih', nilai: 'saling' }).expect(200);
    expect(ok.body).toMatchObject({ divisi: 'Keuangan', keputusan: 'sesuai', nilai: 'saling' });
    expect(await baris(t, keu)).toMatchObject({ adminValue: null, headDecision: 'sesuai', headValue: 'saling' });
  });

  it('responden yang bukan kepala divisi tidak melihat langkah ini', async () => {
    const dedi = await buka('SC-0217');
    expect((await dedi.get('/api/r/sifat-kerja').expect(200)).body).toEqual({ tampil: false });
    await dedi.put('/api/r/sifat-kerja').send({ keputusan: 'pilih', nilai: 'mandiri' }).expect(404);
  });
});

describe('Sifat kerja · lembar "Divisi" saat unggah data pegawai (A2, seed G1, Nusantara draf)', () => {
  let t: TestApp;
  let sari: Agent;

  async function xlsx(lembar: Record<string, (string | number)[][]>): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    for (const [nama, rows] of Object.entries(lembar)) {
      const ws = wb.addWorksheet(nama);
      rows.forEach((r) => ws.addRow(r));
    }
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
  const PEGAWAI = [
    ['No', 'Name', 'Email', 'Position', 'Division', 'Department'],
    [1, 'Agus Wibowo', 'agus@nusantara.example', 'Kepala Divisi Operasional', 'Operasional', 'Operasional'],
    [2, 'Bunga Lestari', 'bunga@nusantara.example', 'Staf', 'Operasional', 'Operasional'],
    [3, 'Candra Putra', 'candra@nusantara.example', 'Kepala Divisi Keuangan', 'Keuangan', 'Keuangan'],
    [4, 'Dian Sari', 'dian@nusantara.example', 'Staf', 'Pemasaran', 'Pemasaran'],
  ];

  beforeAll(async () => {
    t = await testApp();
    sari = await t.login('sari@contohnusantara.example');
  }, 120_000);
  afterAll(async () => t?.close());

  it('templat .xlsx punya lembar "Pegawai" dan "Divisi" dengan daftar pilihan', async () => {
    const r = await sari.get('/api/admin/pegawai/templat.xlsx').buffer(true).parse((res, cb) => {
      const b: Buffer[] = [];
      res.on('data', (c: Buffer) => b.push(c));
      res.on('end', () => cb(null, Buffer.concat(b)));
    }).expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.body as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Pegawai', 'Divisi']);
    const div = wb.getWorksheet('Divisi')!;
    expect([div.getCell('A1').value, div.getCell('B1').value]).toEqual(['Divisi', 'Sifat kerja']);
    expect(div.getCell('B2').dataValidation?.formulae?.[0]).toContain('Saling bergantung dengan divisi lain');
    await (await t.login('budi@sinarcontoh.example')).get('/api/admin/pegawai/templat.xlsx').expect(403);
  });

  it('pratinjau membaca lembar "Divisi"; sel kosong/tidak dikenal = "Tidak tahu"; tanpa lembar = null', async () => {
    const buf = await xlsx({
      Pegawai: PEGAWAI,
      Divisi: [
        ['Divisi', 'Sifat kerja'],
        ['Operasional', 'Saling bergantung dengan divisi lain'],
        ['Keuangan', ''],
        ['Pemasaran', 'entah'],
      ],
    });
    const r = await sari.post('/api/admin/pegawai/pratinjau').attach('file', buf, 'pegawai.xlsx').expect(200);
    expect(r.body.total).toBe(4);
    expect(r.body.sifatKerja).toEqual([
      { divisi: 'Operasional', nilai: 'saling' },
      { divisi: 'Keuangan', nilai: 'tidak_tahu' },
      { divisi: 'Pemasaran', nilai: 'tidak_tahu' },
    ]);
    const tanpa = await sari.post('/api/admin/pegawai/pratinjau').attach('file', await xlsx({ Pegawai: PEGAWAI }), 'pegawai.xlsx').expect(200);
    expect(tanpa.body.sifatKerja).toBeNull();
  });

  it('simpan data pegawai menyimpan isian admin per divisi untuk gelombang draf; tampil di layar admin', async () => {
    const rows = PEGAWAI.slice(1).map((r) => ({ name: String(r[1]), email: String(r[2]), position: String(r[3]), division: String(r[4]), department: String(r[5]) }));
    const ok = await sari
      .post('/api/admin/pegawai/terapkan')
      .send({ rows, allowNewDivisions: ['Operasional', 'Keuangan', 'Pemasaran'], sifatKerja: [{ divisi: 'Operasional', nilai: 'saling' }, { divisi: 'Pemasaran', nilai: 'melayani' }] })
      .expect(200);
    expect(ok.body.sifatKerja).toBe(3);
    const isi = await t.db.select({ unit: units.name, v: unitWorkNatures.adminValue }).from(unitWorkNatures).innerJoin(units, eq(units.id, unitWorkNatures.unitId)).where(eq(unitWorkNatures.waveId, t.ids.draftWaveId));
    expect(Object.fromEntries(isi.map((x) => [x.unit, x.v]))).toEqual({ Operasional: 'saling', Pemasaran: 'melayani', Keuangan: 'tidak_tahu' });
    const l = (await t.db.select().from(auditLogs).where(and(eq(auditLogs.companyId, t.ids.nusaId), eq(auditLogs.action, 'isi_sifat_kerja_admin'))))[0];
    expect(l.newValue).toMatchObject({ sumber: 'unggah', divisi: { Operasional: 'saling', Keuangan: 'tidak_tahu', Pemasaran: 'melayani' } });

    const a = await sari.get('/api/admin/sifat-kerja').expect(200);
    expect(a.body.gelombang.status).toBe('draft');
    expect(a.body.bisaDiubah).toBe(true);
    expect(a.body.kartu).toMatchObject({ total: 3, dijawab: 0, tidakTahu: 1 });
    const keu = a.body.divisi.find((x: { nama: string }) => x.nama === 'Keuangan');
    expect(keu).toMatchObject({ status: 'tidak_tahu_menunggu', bisaUbah: true, bisaIngatkan: false });
    // Pengingat hanya selama pengumpulan berjalan.
    expect((await sari.post(`/api/admin/sifat-kerja/${keu.unitId}/ingatkan`).expect(409)).body.code).toBe('tidak_berjalan');
    await sari.put(`/api/admin/sifat-kerja/${keu.unitId}`).send({ nilai: 'saling' }).expect(200);
    // Tanpa sifatKerja di body: isian tidak diubah.
    await sari.post('/api/admin/pegawai/terapkan').send({ rows, allowNewDivisions: [] }).expect(200);
    expect((await t.db.select().from(unitWorkNatures).where(and(eq(unitWorkNatures.waveId, t.ids.draftWaveId), eq(unitWorkNatures.unitId, keu.unitId))))[0].adminValue).toBe('saling');
  });
});
