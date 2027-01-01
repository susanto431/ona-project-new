/**
 * MVP-A4c · US-72 ubah jadwal, US-73 hapus jadwal, US-74 aturan ukur ulang (keputusan PO 31 Des 2026: K1–K5, A1–A3).
 * MVP-A4e · US-75 ubah jadwal setelah ditutup = buka kembali pengumpulan (keputusan B1, B2).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, desc, eq, inArray, like } from 'drizzle-orm';
import { testApp, type TestApp } from './helpers';
import { accessTokens, analysisRuns, auditLogs, outbox, remeasureReminders, respondentAccounts, respondents, resultVersions, waves } from '../src/db/schema';
import { addDays, wibAt, wibDate } from '../src/common/time';

type Agent = Awaited<ReturnType<TestApp['login']>>;
const hari = (n: number) => addDays(wibDate(new Date()), n);

async function gelombang(t: TestApp, companyId: string) {
  return t.db.select().from(waves).where(eq(waves.companyId, companyId)).orderBy(desc(waves.createdAt));
}

/** Data uji: belum ada yang mulai mengisi di gelombang ini. */
async function kosongkanIsian(t: TestApp, waveId: string) {
  await t.db.update(respondents).set({ status: 'not_started', stepsDone: 0, submittedAt: null }).where(eq(respondents.waveId, waveId));
}

describe('US-72 ubah jadwal · survei berjalan (PT Sinar Contoh, hari ke-8, 97 selesai)', () => {
  let t: TestApp;
  let rina: Agent;
  beforeAll(async () => {
    t = await testApp();
    rina = await t.login('rina@sinarcontoh.example');
  });
  afterAll(async () => t?.close());

  it('kondisi: bisa diubah, tidak bisa dihapus karena sudah diisi', async () => {
    const k = (await rina.get('/api/admin/jadwal/kondisi').expect(200)).body;
    expect(k).toMatchObject({ status: 'running', ukurUlang: false, bisaUbah: true, bisaHapus: false, alasanTidakBisaHapus: 'sudah_diisi', aturanTerpisah: false });
    expect(k.aturan).toEqual({ majukanTutup: true, hapusSaatBerjalan: true, emailBawaan: true });
    expect(k.angka).toMatchObject({ diundang: 140, selesai: 97, belumSelesai: 43, kanalBelumSelesai: { email: 14, whatsapp: 23, akun: 6 } });
    expect(k.angka.mulaiMengisi).toBeGreaterThanOrEqual(115);
  });

  it('tanggal dibuka terkunci; tutup paling cepat besok 17.00; rentang paling lama 60 hari', async () => {
    const [w] = await gelombang(t, t.ids.sinarId);
    const buka = wibDate(w.startsAt!);
    const geser = await rina.post('/api/admin/jadwal/ubah').send({ startDate: addDays(buka, 1), startTime: '08:00', endDate: hari(3), endTime: '17:00' }).expect(400);
    expect(geser.body.fields.startDate).toBe('Tanggal dibuka tidak bisa diubah karena survei sudah dibuka.');
    const hariIni = await rina.post('/api/admin/jadwal/ubah').send({ endDate: hari(0), endTime: '23:00' }).expect(400);
    expect(hariIni.body.fields.endDate).toMatch(/^Paling cepat besok, .* pukul \d{2}\.\d{2} WIB\. Untuk menutup hari ini, pakai Tutup pengumpulan di Pemantauan\.$/);
    const besokPagi = await rina.post('/api/admin/jadwal/ubah').send({ endDate: hari(1), endTime: '09:00' }).expect(400);
    expect(besokPagi.body.fields.endDate).toMatch(/^Paling cepat besok/);
    const panjang = await rina.post('/api/admin/jadwal/ubah').send({ endDate: addDays(buka, 60), endTime: '17:00' }).expect(400);
    expect(panjang.body.fields.endDate).toBe('Rentang pengumpulan paling lama 60 hari.');
  });

  it('memajukan tanggal tutup (K3) dengan pemberitahuan ke yang belum selesai, tercatat di riwayat', async () => {
    const [w] = await gelombang(t, t.ids.sinarId);
    const r = (await rina.post('/api/admin/jadwal/ubah').send({ endDate: hari(1), endTime: '17:00', beriTahu: true }).expect(200)).body;
    expect(r.maju).toBe(true);
    expect(new Date(r.tutup).getTime()).toBe(wibAt(hari(1), '17:00').getTime());
    expect(r.pemberitahuan.email + r.pemberitahuan.emailBaruSaja + r.pemberitahuan.emailGagal).toBe(14);
    expect(r.pemberitahuan.akun.length).toBe(6);
    const [w2] = await t.db.select().from(waves).where(eq(waves.id, w.id));
    expect(w2.endsAt!.getTime()).toBe(wibAt(hari(1), '17:00').getTime());
    expect(w2.startsAt!.getTime()).toBe(w.startsAt!.getTime());
    const [log] = await t.db.select().from(auditLogs).where(and(eq(auditLogs.companyId, t.ids.sinarId), eq(auditLogs.action, 'ubah_jadwal')));
    expect(log.objectId).toBe(w.id);
    const surat = await t.db.select().from(outbox).where(like(outbox.subject, 'Jadwal pengumpulan PT Sinar Contoh diubah'));
    expect(surat.length).toBeGreaterThanOrEqual(1);
    // Tanggal yang sama ditolak.
    await rina.post('/api/admin/jadwal/ubah').send({ endDate: hari(1), endTime: '17:00' }).expect(400);
    // Dimundurkan lagi, tanpa pemberitahuan.
    const m = (await rina.post('/api/admin/jadwal/ubah').send({ endDate: hari(10), endTime: '17:00', beriTahu: false }).expect(200)).body;
    expect(m.maju).toBe(false);
    expect(m.pemberitahuan).toBeNull();
  });

  it('aturan ukur ulang terpisah yang melarang memajukan tutup ditolak dengan pesan aturan', async () => {
    const [w] = await gelombang(t, t.ids.sinarId);
    await t.db.update(waves).set({ scheduleRules: { majukanTutup: false, hapusSaatBerjalan: true, emailBawaan: true } }).where(eq(waves.id, w.id));
    const r = await rina.post('/api/admin/jadwal/ubah').send({ endDate: hari(5), endTime: '17:00' }).expect(400);
    expect(r.body.fields.endDate).toBe('Aturan ukur ulang ini tidak mengizinkan tanggal tutup dimajukan.');
    await rina.post('/api/admin/jadwal/ubah').send({ endDate: hari(12), endTime: '17:00' }).expect(200);
    await t.db.update(waves).set({ scheduleRules: null }).where(eq(waves.id, w.id));
  });

  it('US-73: hapus ditolak bila sudah ada yang mengisi; alasan wajib; hanya admin perusahaan', async () => {
    const kosong = await rina.post('/api/admin/jadwal/hapus').send({ alasan: '   ' }).expect(400);
    expect(kosong.body.fields.alasan).toBe('Alasan menghapus wajib diisi.');
    const panjang = await rina.post('/api/admin/jadwal/hapus').send({ alasan: 'x'.repeat(301) }).expect(400);
    expect(panjang.body.fields.alasan).toBe('Alasan paling banyak 300 karakter.');
    const tolak = await rina.post('/api/admin/jadwal/hapus').send({ alasan: 'Bentrok rapat kerja' }).expect(409);
    expect(tolak.body.code).toBe('sudah_diisi');
    expect(tolak.body.message).toMatch(/sudah mulai mengisi dan 97 sudah mengirim jawaban/);
    const [w] = await gelombang(t, t.ids.sinarId);
    expect(w.status).toBe('running');
    const budi = await t.login('budi@sinarcontoh.example');
    await budi.post('/api/admin/jadwal/hapus').send({ alasan: 'x' }).expect(403);
    await budi.post('/api/admin/jadwal/ubah').send({ endDate: hari(3), endTime: '17:00' }).expect(403);
    await budi.get('/api/admin/jadwal/kondisi').expect(403);
  });
});

describe('US-73 hapus jadwal · survei berjalan tanpa isian (K2, A1)', () => {
  let t: TestApp;
  let rina: Agent;
  beforeAll(async () => {
    t = await testApp();
    rina = await t.login('rina@sinarcontoh.example');
    const [w] = await gelombang(t, t.ids.sinarId);
    await kosongkanIsian(t, w.id);
  });
  afterAll(async () => t?.close());

  it('aturan ukur ulang yang melarang hapus saat berjalan dihormati', async () => {
    const [w] = await gelombang(t, t.ids.sinarId);
    await t.db.update(waves).set({ scheduleRules: { majukanTutup: true, hapusSaatBerjalan: false, emailBawaan: true } }).where(eq(waves.id, w.id));
    const k = (await rina.get('/api/admin/jadwal/kondisi').expect(200)).body;
    expect(k).toMatchObject({ bisaHapus: false, alasanTidakBisaHapus: 'aturan', aturanTerpisah: true });
    const r = await rina.post('/api/admin/jadwal/hapus').send({ alasan: 'Bentrok rapat kerja' }).expect(409);
    expect(r.body.code).toBe('aturan');
    await t.db.update(waves).set({ scheduleRules: null }).where(eq(waves.id, w.id));
  });

  it('hapus: survei kembali ke draf tanpa tanggal, akses dicabut, email "survei ditunda" ke yang sudah diundang', async () => {
    const [w] = await gelombang(t, t.ids.sinarId);
    const rs = (await t.db.select({ id: respondents.id }).from(respondents).where(eq(respondents.waveId, w.id))).map((r) => r.id);
    expect((await rina.get('/api/admin/jadwal/kondisi').expect(200)).body.bisaHapus).toBe(true);
    const r = (await rina.post('/api/admin/jadwal/hapus').send({ alasan: '  Bentrok dengan rapat kerja tahunan  ', beriTahu: true }).expect(200)).body;
    expect(r).toMatchObject({ dihapus: true, dariBerjalan: true });
    expect(r.pemberitahuan.email).toBeGreaterThan(0);
    const ditunda = await t.db.select().from(outbox).where(like(outbox.subject, 'Survei jaringan kerja PT Sinar Contoh ditunda'));
    expect(ditunda.length).toBe(r.pemberitahuan.email);
    expect(ditunda[0].text).toContain('Tautan pribadi di undangan sebelumnya tidak berlaku lagi.');

    const [lama] = await t.db.select().from(waves).where(eq(waves.id, w.id));
    expect(lama).toMatchObject({ status: 'cancelled', cancelNote: 'Bentrok dengan rapat kerja tahunan' });
    expect(lama.cancelledBy).toBeTruthy();
    const [baru] = await gelombang(t, t.ids.sinarId);
    expect(baru.id).toBe(r.gelombangBaru);
    expect(baru).toMatchObject({ status: 'draft', startsAt: null, endsAt: null, scheduleSavedAt: null, thresholdTotal: lama.thresholdTotal });
    const tok = await t.db.select().from(accessTokens).where(inArray(accessTokens.respondentId, rs));
    expect(tok.every((x) => !x.isActive)).toBe(true);
    expect((await t.db.select().from(respondentAccounts).where(eq(respondentAccounts.companyId, t.ids.sinarId))).length).toBe(0);
    const [log] = await t.db.select().from(auditLogs).where(and(eq(auditLogs.companyId, t.ids.sinarId), eq(auditLogs.action, 'hapus_jadwal')));
    expect((log.newValue as { alasan: string }).alasan).toBe('Bentrok dengan rapat kerja tahunan');

    // Data lain tetap: kuesioner terkunci ikut, halaman jadwal kembali ke formulir draf.
    const b = (await rina.get('/api/admin/beranda').expect(200)).body;
    expect(b.wave.status).toBe('draft');
    expect(b.questionnaire.locked).toBe(true);
    const j = (await rina.get('/api/admin/jadwal').expect(200)).body;
    expect(j).toMatchObject({ status: 'draft', editable: true, saved: false });
    // Tidak ada jadwal lagi yang bisa diubah atau dihapus.
    await rina.post('/api/admin/jadwal/hapus').send({ alasan: 'lagi' }).expect(409);
    await rina.post('/api/admin/jadwal/ubah').send({ endDate: hari(5), endTime: '17:00' }).expect(409);
  });
});

describe('US-72/73 · survei terjadwal (belum dibuka)', () => {
  let t: TestApp;
  let rina: Agent;
  beforeAll(async () => {
    t = await testApp();
    rina = await t.login('rina@sinarcontoh.example');
    const [w] = await gelombang(t, t.ids.sinarId);
    await kosongkanIsian(t, w.id);
    await t.db
      .update(waves)
      .set({ status: 'scheduled', startsAt: wibAt(hari(5), '08:00'), endsAt: wibAt(hari(19), '17:00') })
      .where(eq(waves.id, w.id));
  });
  afterAll(async () => t?.close());

  it('ubah tanggal dibuka dan ditutup langsung, tanpa batalkan dulu', async () => {
    const lalu = await rina.post('/api/admin/jadwal/ubah').send({ startDate: hari(-1), startTime: '08:00', endDate: hari(10), endTime: '17:00' }).expect(400);
    expect(lalu.body.fields.startDate).toMatch(/^Waktu dibuka tidak boleh sebelum sekarang/);
    const tanpaBuka = await rina.post('/api/admin/jadwal/ubah').send({ endDate: hari(10), endTime: '17:00' }).expect(400);
    expect(tanpaBuka.body.fields.startDate).toBe('Isi tanggal dibuka.');
    const r = (await rina.post('/api/admin/jadwal/ubah').send({ startDate: hari(7), startTime: '09:00', endDate: hari(21), endTime: '16:00' }).expect(200)).body;
    expect(r.maju).toBeNull();
    const [w] = await gelombang(t, t.ids.sinarId);
    expect(w.status).toBe('scheduled');
    expect(w.startsAt!.getTime()).toBe(wibAt(hari(7), '09:00').getTime());
    expect(w.endsAt!.getTime()).toBe(wibAt(hari(21), '16:00').getTime());
    // Akun responden tetap berlaku.
    expect((await t.db.select().from(respondentAccounts).where(eq(respondentAccounts.companyId, t.ids.sinarId))).length).toBe(8);
  });

  it('hapus dengan alasan: kembali ke draf, tanpa email ke peserta', async () => {
    const before = (await t.db.select().from(outbox).where(like(outbox.subject, '%ditunda%'))).length;
    const r = (await rina.post('/api/admin/jadwal/hapus').send({ alasan: 'Direksi minta diundur', beriTahu: true }).expect(200)).body;
    expect(r).toMatchObject({ dihapus: true, dariBerjalan: false, pemberitahuan: null });
    expect((await t.db.select().from(outbox).where(like(outbox.subject, '%ditunda%'))).length).toBe(before);
    const [baru] = await gelombang(t, t.ids.sinarId);
    expect(baru).toMatchObject({ status: 'draft', startsAt: null });
  });
});

describe('US-74 · aturan jadwal ukur ulang dan hapus jadwal ukur ulang', () => {
  let t: TestApp;
  let rina: Agent;
  beforeAll(async () => {
    t = await testApp({ skenario: 'g2' });
    rina = await t.login('rina@sinarcontoh.example');
  });
  afterAll(async () => t?.close());

  it('bawaan sama dengan survei pertama; atur terpisah tersimpan dan bisa dikembalikan', async () => {
    await rina.post('/api/admin/ukur-ulang/aturan-jadwal').send({ terpisah: true }).expect(409);
    await rina.post('/api/admin/ukur-ulang/salin-kuesioner').expect(200);
    const awal = (await rina.get('/api/admin/ukur-ulang').expect(200)).body;
    expect(awal.baru.aturanJadwal).toEqual({ terpisah: false, majukanTutup: true, hapusSaatBerjalan: true, emailBawaan: true, bisaDiatur: true });
    const p = (await rina.post('/api/admin/ukur-ulang/aturan-jadwal').send({ terpisah: true, majukanTutup: false, hapusSaatBerjalan: false, emailBawaan: true }).expect(200)).body;
    expect(p.baru.aturanJadwal).toMatchObject({ terpisah: true, majukanTutup: false, hapusSaatBerjalan: false, emailBawaan: true });
    const [log] = await t.db.select().from(auditLogs).where(and(eq(auditLogs.companyId, t.ids.sinarId), eq(auditLogs.action, 'atur_aturan_jadwal')));
    expect(log).toBeTruthy();
    const k = (await rina.get('/api/admin/jadwal/kondisi').expect(200)).body;
    expect(k).toMatchObject({ ukurUlang: true, aturanTerpisah: true, aturan: { majukanTutup: false, hapusSaatBerjalan: false } });
  });

  it('jadwal ukur ulang yang dihapus tetap ukur ulang: tautan ke survei sebelumnya, aturan, dan kuesioner salinan ikut', async () => {
    await rina.post('/api/admin/ukur-ulang').send({ startDate: hari(40), startTime: '08:00', endDate: hari(54), endTime: '17:00' }).expect(200);
    const [w] = await gelombang(t, t.ids.sinarId);
    expect(w.previousWaveId).toBeTruthy();
    // Seolah sudah dijadwalkan di Tinjau.
    await t.db.update(waves).set({ status: 'scheduled' }).where(eq(waves.id, w.id));
    const r = (await rina.post('/api/admin/jadwal/hapus').send({ alasan: 'Tanggal bentrok audit' }).expect(200)).body;
    const [baru] = await gelombang(t, t.ids.sinarId);
    expect(baru.id).toBe(r.gelombangBaru);
    expect(baru).toMatchObject({ status: 'draft', previousWaveId: w.previousWaveId, scheduleRules: { majukanTutup: false, hapusSaatBerjalan: false, emailBawaan: true } });
    const pengingatLama = await t.db.select().from(remeasureReminders).where(eq(remeasureReminders.waveId, w.id));
    expect(pengingatLama.length).toBe(3);
    expect(pengingatLama.every((x) => x.status === 'batal' || x.status === 'terkirim')).toBe(true);
    const e = (await rina.get('/api/admin/ukur-ulang').expect(200)).body;
    expect(e.baru.id).toBe(baru.id);
    expect(e.status).toBe('draf');
    expect(e.kuesioner).toBeTruthy();
  });
});

describe('US-75 ubah jadwal setelah ditutup · buka kembali pengumpulan (B1, B2)', () => {
  let t: TestApp;
  let rina: Agent;
  beforeAll(async () => {
    t = await testApp();
    rina = await t.login('rina@sinarcontoh.example');
  });
  afterAll(async () => t?.close());

  it('ditutup manual: kondisi boleh dibuka kembali, tidak bisa dihapus; tanggal tutup paling cepat besok 17.00', async () => {
    await rina.post('/api/admin/pemantauan/tutup').send({ alasan: 'Analisis harus mulai minggu ini.', konfirmasi: true }).expect(200);
    const k = (await rina.get('/api/admin/jadwal/kondisi').expect(200)).body;
    expect(k).toMatchObject({ status: 'closed', bisaUbah: true, bisaHapus: false });
    expect(k.bukaKembali).toMatchObject({ boleh: true, alasan: null, terbitPada: null });
    expect(k.angka).toMatchObject({ diundang: 140, selesai: 97, belumSelesai: 43 });
    const hariIni = await rina.post('/api/admin/jadwal/ubah').send({ endDate: hari(0), endTime: '23:00' }).expect(400);
    expect(hariIni.body.fields.endDate).toMatch(/^Paling cepat besok/);
    await rina.post('/api/admin/jadwal/hapus').send({ alasan: 'Coba hapus' }).expect(409);
  });

  it('menyimpan tanggal tutup baru membuka kembali: berjalan lagi, email ke yang belum selesai, tercatat, analisis diantre ulang saat ditutup lagi', async () => {
    const [w] = await gelombang(t, t.ids.sinarId);
    // Hitungan dari penutupan pertama sudah selesai dihitung kemarin.
    await t.db.update(analysisRuns).set({ status: 'selesai', createdAt: new Date(Date.now() - 86400_000) }).where(eq(analysisRuns.waveId, w.id));
    const outboxSebelum = (await t.db.select().from(outbox)).length;
    // Ditutup manual lebih awal: tanggal tutup lama (hari ke-7) boleh dipilih lagi untuk membuka kembali.
    const r = (await rina.post('/api/admin/jadwal/ubah').send({ endDate: hari(7), endTime: '17:00', beriTahu: true }).expect(200)).body;
    expect(r).toMatchObject({ dibukaKembali: true, maju: false });
    expect(r.pemberitahuan.email + r.pemberitahuan.emailBaruSaja + r.pemberitahuan.emailGagal).toBe(14);
    const [w2] = await t.db.select().from(waves).where(eq(waves.id, w.id));
    expect(w2).toMatchObject({ status: 'running', closedAt: null, closedBy: null, closeNote: null });
    expect(w2.endsAt!.getTime()).toBe(wibAt(hari(7), '17:00').getTime());
    const surat = (await t.db.select().from(outbox)).slice(outboxSebelum);
    expect(surat.some((m) => /dibuka kembali sampai/.test(m.text))).toBe(true);
    expect(surat.some((m) => m.subject === 'Pengumpulan PT Sinar Contoh dibuka kembali')).toBe(true);
    const [log] = await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'buka_kembali_pengumpulan'));
    expect(log).toBeTruthy();
    expect((await rina.get('/api/admin/jadwal/kondisi').expect(200)).body).toMatchObject({ status: 'running', bukaKembali: null });

    await rina.post('/api/admin/pemantauan/tutup').send({ alasan: 'Analisis harus mulai minggu ini.', konfirmasi: true }).expect(200);
    const runs = await t.db.select().from(analysisRuns).where(eq(analysisRuns.waveId, w.id));
    expect(runs).toHaveLength(2);
    expect(runs.filter((x) => x.status === 'antre')).toHaveLength(1);
  });

  it('ditolak bila hasil sudah diterbitkan ke manajemen', async () => {
    const [w] = await gelombang(t, t.ids.sinarId);
    await t.db.insert(resultVersions).values({ companyId: t.ids.sinarId, waveId: w.id, version: '1.0', major: 1, minor: 0, status: 'terbit', publishedAt: new Date() } as typeof resultVersions.$inferInsert);
    const k = (await rina.get('/api/admin/jadwal/kondisi').expect(200)).body;
    expect(k).toMatchObject({ status: 'closed', bisaUbah: false, bukaKembali: { boleh: false, alasan: 'sudah_terbit' } });
    const res = await rina.post('/api/admin/jadwal/ubah').send({ endDate: hari(7), endTime: '17:00' }).expect(409);
    expect(res.body.code).toBe('sudah_terbit');
    await t.db.delete(resultVersions).where(eq(resultVersions.waveId, w.id));
  });

  it('D1/D3: lewat 14 hari tetap bisa dibuka kembali dengan alasan wajib; tanggal tutup paling lama 30 hari dari hari ini', async () => {
    const [w] = await gelombang(t, t.ids.sinarId);
    await t.db.update(waves).set({ closedAt: new Date(Date.now() - 15 * 86400_000) }).where(eq(waves.id, w.id));
    const k = (await rina.get('/api/admin/jadwal/kondisi').expect(200)).body;
    expect(k).toMatchObject({ status: 'closed', bisaUbah: true, bukaKembali: { boleh: true, alasan: null, perluAlasan: true } });
    const tanpa = await rina.post('/api/admin/jadwal/ubah').send({ endDate: hari(7), endTime: '17:00' }).expect(400);
    expect(tanpa.body.fields.alasan).toBe('Alasan wajib diisi karena pengumpulan sudah ditutup lebih dari 14 hari.');
    const kosong = await rina.post('/api/admin/jadwal/ubah').send({ endDate: hari(7), endTime: '17:00', alasan: '   ' }).expect(400);
    expect(kosong.body.fields.alasan).toBeTruthy();
    const jauh = await rina.post('/api/admin/jadwal/ubah').send({ endDate: hari(31), endTime: '17:00', alasan: 'Divisi Produksi baru kembali' }).expect(400);
    expect(jauh.body.fields.endDate).toMatch(/^Saat membuka kembali, tanggal tutup paling lama 30 hari dari hari ini, sampai /);
    const r = (await rina.post('/api/admin/jadwal/ubah').send({ endDate: hari(30), endTime: '17:00', alasan: 'Divisi Produksi baru kembali dari lapangan' }).expect(200)).body;
    expect(r.dibukaKembali).toBe(true);
    const logs = await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'buka_kembali_pengumpulan')).orderBy(desc(auditLogs.createdAt));
    expect(JSON.stringify(logs[0])).toContain('Divisi Produksi baru kembali dari lapangan');
  });
});
