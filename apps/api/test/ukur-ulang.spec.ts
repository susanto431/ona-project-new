import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { testApp, type TestApp } from './helpers';
import { auditLogs, noticeDeliveries, outbox, questionnaires, remeasureReminders, sessions, users, waves } from '../src/db/schema';
import { CONSENT_VERSION } from '../src/common/content';
import { hariKerja, sebutanSurvei, tanggalPengingat } from '../src/modules/ukur-ulang/pengingat';
import { addDays, wibAt, wibDate } from '../src/common/time';
import { MailService } from '../src/common/mail.service';

type Agent = Awaited<ReturnType<TestApp['login']>>;

async function analis(t: TestApp): Promise<Agent> {
  const a = await t.login('fajar@mitra-analis.example');
  const [u] = await t.db.select().from(users).where(eq(users.email, 'fajar@mitra-analis.example'));
  await t.db.update(sessions).set({ mfaPassed: true }).where(eq(sessions.userId, u.id));
  await t.db.update(users).set({ termsAcceptedAt: new Date(), termsAcceptedVersion: 'v1.0 · 23 Des 2026' }).where(eq(users.id, u.id));
  await a.post('/api/auth/select').send({ companyId: t.ids.sinarId, role: 'analyst' }).expect(200);
  return a;
}

describe('E15 · tanggal pengingat (kanon: dibuka Sel 6 Jul 2027)', () => {
  it('H-1 bulan jatuh Minggu digeser ke Senin; H-2 minggu dan hari H tetap', () => {
    expect(tanggalPengingat('2027-07-06')).toEqual([
      { jenis: 'h_min_1_bulan', jatuh: '2027-06-06', kirim: '2027-06-07', digeser: true },
      { jenis: 'h_min_2_minggu', jatuh: '2027-06-22', kirim: '2027-06-22', digeser: false },
      { jenis: 'hari_h', jatuh: '2027-07-06', kirim: '2027-07-06', digeser: false },
    ]);
  });

  // Keputusan PO 31 Des (keputusan 5): pengingat yang jatuh di akhir pekan digeser ke Senin berikutnya.
  it('akhir pekan → Senin: Sabtu dan Minggu digeser, hari kerja tetap', () => {
    expect(hariKerja('2027-06-05')).toBe('2027-06-07'); // Sabtu → Senin
    expect(hariKerja('2027-06-06')).toBe('2027-06-07'); // Minggu → Senin
    expect(hariKerja('2027-06-07')).toBe('2027-06-07'); // Senin tetap
    expect(hariKerja('2027-06-11')).toBe('2027-06-11'); // Jumat tetap
    expect(new Date('2027-06-07T00:00:00Z').getUTCDay()).toBe(1);
  });
  it('H-1 bulan dan H-2 minggu jatuh Sabtu → keduanya dikirim Senin; hari H tidak digeser', () => {
    // Dibuka Sabtu 3 Jul 2027: H-1 bulan Kamis 3 Jun (tetap), H-2 minggu Sabtu 19 Jun → Senin 21 Jun, hari H tetap Sabtu.
    expect(tanggalPengingat('2027-07-03')).toEqual([
      { jenis: 'h_min_1_bulan', jatuh: '2027-06-03', kirim: '2027-06-03', digeser: false },
      { jenis: 'h_min_2_minggu', jatuh: '2027-06-19', kirim: '2027-06-21', digeser: true },
      { jenis: 'hari_h', jatuh: '2027-07-03', kirim: '2027-07-03', digeser: false },
    ]);
    // Dibuka Senin 5 Jul 2027: H-1 bulan Sabtu 5 Jun → Senin 7 Jun.
    expect(tanggalPengingat('2027-07-05')[0]).toEqual({ jenis: 'h_min_1_bulan', jatuh: '2027-06-05', kirim: '2027-06-07', digeser: true });
  });
});

describe('Sebutan gelombang (keputusan PO 31 Des)', () => {
  it('"Survei Bln Tahun" dari tanggal buka (WIB), atau tanggal tutup bila belum ada; tanpa nomor gelombang', () => {
    // Instan dibangun lewat wibAt: di vitest jam WIB digeser (common/time.ts), jadi tanggal UTC mentah
    // di dekat batas bulan hasilnya bergantung pada jam uji dijalankan.
    expect(sebutanSurvei({ startsAt: wibAt('2027-01-04', '08:00'), endsAt: wibAt('2027-01-19', '17:00') })).toBe('Survei Jan 2027');
    expect(sebutanSurvei({ startsAt: wibAt('2027-07-01', '01:00'), endsAt: null })).toBe('Survei Jul 2027');
    expect(sebutanSurvei({ startsAt: wibAt('2027-06-30', '23:00'), endsAt: null })).toBe('Survei Jun 2027');
    expect(sebutanSurvei({ startsAt: null, endsAt: wibAt('2027-07-20', '17:00') })).toBe('Survei Jul 2027');
    expect(sebutanSurvei({ startsAt: null, endsAt: null })).toBeNull();
  });
});

/** Skenario G2: gelombang pertama sudah ditutup. */
describe('E15 · ukur ulang (penjadwalan)', () => {
  let t: TestApp;
  let rina: Agent;
  const hariIni = wibDate(new Date());
  const buka = addDays(hariIni, 70);
  const tutup = addDays(buka, 14);
  const jadwal = { startDate: buka, startTime: '08:00', endDate: tutup, endTime: '17:00' };

  beforeAll(async () => {
    t = await testApp({ skenario: 'g2' });
    rina = await t.login('rina@sinarcontoh.example');
  }, 240_000);
  afterAll(async () => t?.close());

  it('hanya admin perusahaan; tim analis, manajemen, HR manager, dan kepala divisi ditolak', async () => {
    const lain = [await analis(t)];
    for (const email of ['irawan@sinarcontoh.example', 'yuni@sinarcontoh.example', 'siti@sinarcontoh.example']) lain.push(await t.login(email));
    for (const a of lain) {
      await a.get('/api/admin/ukur-ulang').expect(403);
      await a.post('/api/admin/ukur-ulang/salin-kuesioner').expect(403);
      await a.post('/api/admin/ukur-ulang').send(jadwal).expect(403);
    }
    await t.agent().get('/api/admin/ukur-ulang').expect(401);
    await t.agent().get('/api/cron/pengingat').expect(401);
  });

  it('gelombang tertutup: status belum, usulan tanggal sesudah hari ini, jadwal ditolak sebelum kuesioner disalin', async () => {
    const r = await rina.get('/api/admin/ukur-ulang').expect(200);
    expect(r.body.status).toBe('belum');
    expect(r.body.lama.id).toBe(t.ids.waveId);
    expect(r.body.baru).toBeNull();
    expect(r.body.usulan.startDate > hariIni).toBe(true);
    const e = await rina.post('/api/admin/ukur-ulang').send(jadwal).expect(400);
    expect(e.body.fields.kuesioner).toMatch(/^Salin kuesioner Survei [A-Z][a-z]{2} \d{4} dulu\.$/);
  });

  it('salin kuesioner: gelombang draf baru dari gelombang tertutup, kuesioner dengan copied_from_id dan pemberitahuan terbaru; aman diulang', async () => {
    const r = await rina.post('/api/admin/ukur-ulang/salin-kuesioner').expect(200);
    expect(r.body.status).toBe('draf');
    const [baru] = await t.db.select().from(waves).where(eq(waves.previousWaveId, t.ids.waveId));
    expect(baru.status).toBe('draft');
    expect(baru.companyId).toBe(t.ids.sinarId);
    const [qLama] = await t.db.select().from(questionnaires).where(eq(questionnaires.waveId, t.ids.waveId));
    const [qBaru] = await t.db.select().from(questionnaires).where(eq(questionnaires.waveId, baru.id));
    expect(qBaru.copiedFromId).toBe(qLama.id);
    expect(qBaru.consentVersion).toBe(CONSENT_VERSION);
    expect(qBaru.lockedAt).toBeNull();
    expect(qBaru.items.map((i) => i.text)).toEqual(qLama.items.map((i) => i.text));

    // Layar analisis tetap membaca gelombang yang sudah ditutup, bukan draf ukur ulang (WaveService.untukAnalisis).
    const fajar = await analis(t);
    const ruang = (await fajar.get('/api/analisis/ruang').expect(200)).body;
    expect(ruang.keadaan).not.toBe('belum_ditutup');
    expect(JSON.stringify(ruang)).not.toContain(baru.id);

    await rina.post('/api/admin/ukur-ulang/salin-kuesioner').expect(200);
    expect(await t.db.select().from(waves).where(eq(waves.previousWaveId, t.ids.waveId))).toHaveLength(1);
    const audit = await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'salin_kuesioner'));
    expect(audit).toHaveLength(1);
  });

  it('validasi jadwal: tanggal lewat dan tanggal tutup sebelum dibuka ditolak', async () => {
    const e1 = await rina.post('/api/admin/ukur-ulang').send({ ...jadwal, startDate: hariIni }).expect(400);
    expect(e1.body.fields.startDate).toMatch(/^Tanggal dibuka harus sesudah hari ini/);
    const e2 = await rina.post('/api/admin/ukur-ulang').send({ ...jadwal, endDate: addDays(buka, -1) }).expect(400);
    expect(e2.body.fields.endDate).toBeTruthy();
    expect(await t.db.select().from(remeasureReminders)).toHaveLength(0);
  });

  it('jadwalkan: tiga pengingat 09.00 WIB, pemberitahuan email ke penerima, tercatat di audit', async () => {
    const sebelum = (await t.db.select().from(outbox)).length;
    const r = await rina.post('/api/admin/ukur-ulang').send(jadwal).expect(200);
    expect(r.body.status).toBe('terjadwal');
    const rows = await t.db.select().from(remeasureReminders);
    expect(rows.map((x) => x.kind).sort()).toEqual(['h_min_1_bulan', 'h_min_2_minggu', 'hari_h']);
    const harapan = tanggalPengingat(buka);
    for (const x of rows) {
      expect(x.sendOn).toBe(harapan.find((h) => h.jenis === x.kind)!.kirim);
      expect(x.status).toBe('terjadwal');
    }
    const penerima = r.body.penerima.orang as number;
    expect(penerima).toBeGreaterThan(0);
    expect((await t.db.select().from(outbox)).length - sebelum).toBe(penerima);
    const surat = await t.db.select().from(noticeDeliveries).where(eq(noticeDeliveries.kind, 'jadwal_ukur_ulang'));
    expect(surat).toHaveLength(penerima);
    expect(surat.every((s) => s.status === 'terkirim')).toBe(true);
    expect(await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'jadwalkan_ukur_ulang'))).toHaveLength(1);

    // Kirim ulang jadwal yang sama tidak mengirim apa-apa lagi.
    const n = (await t.db.select().from(outbox)).length;
    await rina.post('/api/admin/ukur-ulang').send(jadwal).expect(200);
    expect((await t.db.select().from(outbox)).length).toBe(n);
  });

  it('pratinjau email: tanpa isi hasil, tautan sesuai peran', async () => {
    const r = await rina.get('/api/admin/ukur-ulang/pratinjau').query({ waktu: 'h_min_1_bulan', peran: 'unit_head' }).expect(200);
    expect(r.body.subjek).toBe('Sebulan lagi: ukur ulang survei jaringan kerja PT Sinar Contoh');
    expect(r.body.tautan?.url).toBe('/unit/program');
    const h = await rina.get('/api/admin/ukur-ulang/pratinjau').query({ waktu: 'hari_h', peran: 'unit_head' }).expect(200);
    expect(h.body.tautan).toBeNull();
    const teks = [r.body.subjek, ...r.body.paragraf].join(' ');
    expect(teks).not.toMatch(/\bAI\b|pustaka/i);
    await rina.get('/api/admin/ukur-ulang/pratinjau').query({ waktu: 'besok', peran: 'unit_head' }).expect(400);
  });

  /** Jadwal digeser (mis. lewat A4 Jadwal & akses) supaya pengingat jatuh hari ini; cron menyelaraskan tanggal sendiri. */
  async function bukaPada(ymd: string) {
    const [baru] = await t.db.select().from(waves).where(eq(waves.previousWaveId, t.ids.waveId));
    await t.db
      .update(waves)
      .set({ startsAt: wibAt(ymd, '08:00'), endsAt: wibAt(addDays(ymd, 14), '17:00') })
      .where(eq(waves.id, baru.id));
  }
  const cron = () => t.agent().get('/api/cron/pengingat').set('Authorization', 'Bearer dev-cron').expect(200);
  const pengingat = async (kind: 'h_min_1_bulan' | 'h_min_2_minggu' | 'hari_h') =>
    (await t.db.select().from(remeasureReminders).where(eq(remeasureReminders.kind, kind)))[0];

  it('cron mengirim pengingat yang jatuh hari ini sekali saja; yang sudah lewat tidak dikirim', async () => {
    await bukaPada(addDays(hariIni, 14));
    const sebelum = (await t.db.select().from(outbox)).length;

    const r1 = await cron();
    expect(r1.body.ukurUlang).toMatchObject({ dikirim: 1, gagal: 0 });
    const h14 = await pengingat('h_min_2_minggu');
    expect(h14.sendOn).toBe(hariIni);
    expect(h14.status).toBe('terkirim');
    expect(h14.sentAt).not.toBeNull();
    expect((await pengingat('h_min_1_bulan')).status).toBe('lewat');
    expect((await pengingat('hari_h')).status).toBe('terjadwal');

    const terkirim = await t.db
      .select()
      .from(noticeDeliveries)
      .where(and(eq(noticeDeliveries.kind, 'ukur_ulang_h14'), eq(noticeDeliveries.refId, h14.id)));
    expect(terkirim.length).toBeGreaterThan(0);
    expect(terkirim.every((s) => s.status === 'terkirim')).toBe(true);
    const sesudah1 = (await t.db.select().from(outbox)).length;
    expect(sesudah1 - sebelum).toBe(terkirim.length);
    const surat = (await t.db.select().from(outbox)).filter((m) => m.subject === 'Dua minggu lagi: siapkan ukur ulang');
    expect(surat).toHaveLength(terkirim.length);
    expect(surat.every((m) => !/\bAI\b|pustaka/i.test(m.text))).toBe(true);

    const r2 = await cron();
    expect(r2.body.ukurUlang.dikirim).toBe(0);
    expect((await t.db.select().from(outbox)).length).toBe(sesudah1);
    expect(await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'kirim_pengingat_ukur_ulang'))).toHaveLength(1);
  });

  it('pengingat gagal sebagian: admin diberi tahu, lalu kirim ulang ke yang gagal', async () => {
    await bukaPada(hariIni);
    const mail = t.app.get(MailService);
    const asli = mail.send.bind(mail);
    const spy = vi.spyOn(mail, 'send').mockImplementation(async (m: Parameters<MailService['send']>[0]) => {
      if (String(m.to).startsWith('budi@')) throw new Error('kotak surat penuh');
      return asli(m);
    });
    try {
      const r = await cron();
      expect(r.body.ukurUlang).toMatchObject({ dikirim: 0, gagal: 1 });
      expect((await pengingat('hari_h')).status).toBe('gagal_sebagian');
      expect(await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'pengingat_gagal'))).toHaveLength(1);
      const daftar = await rina.get('/api/admin/ukur-ulang/pengingat').expect(200);
      expect(JSON.stringify(daftar.body)).toContain('Budi');
    } finally {
      spy.mockRestore();
    }
    const hariH = await pengingat('hari_h');
    const ulang = await rina.post(`/api/admin/ukur-ulang/pengingat/${hariH.id}/kirim-ulang`).expect(200);
    expect(ulang.body.terkirim).toBe(1);
    expect((await pengingat('hari_h')).status).toBe('terkirim');
    await rina.post(`/api/admin/ukur-ulang/pengingat/${hariH.id}/kirim-ulang`).expect(409);
    await rina.post('/api/admin/ukur-ulang/pengingat/bukan-uuid/kirim-ulang').expect(404);
  });

  it('perbandingan hasil: belum tersedia sampai gelombang ukur ulang selesai; admin ditolak', async () => {
    const irawan = await t.login('irawan@sinarcontoh.example');
    const r = await irawan.get('/api/hasil/perbandingan').expect(200);
    expect(r.body.tersedia).toBe(false);
    await rina.get('/api/hasil/perbandingan').expect(403);
  });
});
