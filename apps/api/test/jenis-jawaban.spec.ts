import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, isNull, ne } from 'drizzle-orm';
import { issueTokenFor, testApp, type TestApp } from './helpers';
import { answerValues, auditLogs, dispatches, employees, questionnaires, rateLimits, respondents, sessions, units, users, waves } from '../src/db/schema';
import type { QuestionItem } from '../src/db/schema';
import { PAKET_HAMBATAN, batasKoreksi, jarakKata, langkahDasar, pindah, rapikanUrutan, rentangMenit, terlihat } from '../src/common/jenis';
import { DataMentahService } from '../src/modules/pemantauan/data-mentah.service';
import { like } from 'drizzle-orm';

type Agent = Awaited<ReturnType<TestApp['login']>>;

async function analystAgent(t: TestApp, companyId: string): Promise<Agent> {
  const a = await t.login('fajar@mitra-analis.example');
  const [u] = await t.db.select().from(users).where(eq(users.email, 'fajar@mitra-analis.example'));
  await t.db.update(sessions).set({ mfaPassed: true }).where(eq(sessions.userId, u.id));
  await t.db.update(users).set({ termsAcceptedAt: new Date(), termsAcceptedVersion: 'v1.0 · 23 Des 2026' }).where(eq(users.id, u.id));
  await a.post('/api/auth/select').send({ companyId, role: 'analyst' }).expect(200);
  return a;
}

const it_ = (code: string, extra: Partial<QuestionItem> = {}): QuestionItem => ({ code, network: 'n', networkLabel: 'N', text: `${code}?`, ...extra });

describe('A3b · aturan dasar (jenis.ts)', () => {
  it('menit: rentang tanpa/dengan lanjutan; minimal 1', () => {
    expect(rentangMenit(PAKET_HAMBATAN)).toEqual({ min: 2, max: 4 }); // 0,5 + 1,5 = 2 ; + 1 + 1,5 = 4,5 → 4
    expect(rentangMenit([it_('A-1', { kind: 'ya_tidak' })]).min).toBe(1);
  });

  it('lanjutan selalu tepat di bawah induknya; syarat yang tidak sah dibuang', () => {
    const r = rapikanUrutan([
      it_('B-2', { kind: 'teks', showIf: { code: 'B-1', jawab: 'ya' } }),
      it_('X-1'),
      it_('B-1', { kind: 'ya_tidak' }),
      it_('C-1', { kind: 'teks', showIf: { code: 'X-1', jawab: 'ya' } }), // induk bukan Ya/Tidak
    ]);
    expect(r.map((i) => i.code)).toEqual(['X-1', 'B-1', 'B-2', 'C-1']);
    expect(r[3].showIf).toBeUndefined();
  });

  it('pindah memindahkan satu blok; terlihat & langkah dasar mengikuti jawaban', () => {
    const items = rapikanUrutan([it_('X-1'), ...PAKET_HAMBATAN]);
    expect(pindah(items, 'HK-1', 'naik').map((i) => i.code)).toEqual(['HK-1', 'HK-2', 'HK-3', 'X-1', 'HK-4']);
    expect(pindah(items, 'HK-3', 'naik').map((i) => i.code)).toEqual(['X-1', 'HK-1', 'HK-3', 'HK-2', 'HK-4']);
    expect(terlihat(items, new Map()).map((i) => i.code)).toEqual(['X-1', 'HK-1', 'HK-4']);
    expect(terlihat(items, new Map([['HK-1', true]])).map((i) => i.code)).toEqual(['X-1', 'HK-1', 'HK-2', 'HK-3', 'HK-4']);
    expect(langkahDasar(items).map((i) => i.code)).toEqual(['X-1', 'HK-1']); // teks tidak wajib
  });

  it('jarak kata dan batas koreksi 20%', () => {
    expect(jarakKata('Dengan siapa Anda berkordinasi?', 'Dengan siapa Anda berkoordinasi?')).toEqual({ berubah: 1, total: 4 });
    expect(batasKoreksi(4)).toBe(1);
    expect(batasKoreksi(15)).toBe(3);
  });
});

describe('A3b · menyusun kuesioner (PT Contoh Nusantara, draf)', () => {
  let t: TestApp;
  let sari: Agent;
  let fajar: Agent;
  const codes = (b: { items: QuestionItem[] }) => b.items.map((i) => i.code);
  const base = { jaringan: null, jaringanBaru: null };

  beforeAll(async () => {
    t = await testApp();
    sari = await t.login('sari@contohnusantara.example');
    fajar = await analystAgent(t, t.ids.nusaId);
  });
  afterAll(async () => t?.close());

  it('paket Hambatan koordinasi: pasang dan lepas; hanya tim analis', async () => {
    await sari.put('/api/admin/kuesioner/paket/hambatan').send({ pakai: true }).expect(403);
    const on = await fajar.put('/api/admin/kuesioner/paket/hambatan').send({ pakai: true }).expect(200);
    expect(codes(on.body).slice(-4)).toEqual(['HK-1', 'HK-2', 'HK-3', 'HK-4']);
    expect(on.body.pakets[0]).toMatchObject({ key: 'hambatan', selected: true });
    expect(on.body.items.find((i: any) => i.code === 'HK-1').lanjutan).toEqual(['HK-2', 'HK-3']);
    expect(on.body.networksUsed).toBe(3); // jaringan hanya menghitung pertanyaan pilih rekan
    expect(on.body.minutesMin).toBeLessThan(on.body.minutes);
    const [q] = await t.db.select().from(questionnaires).where(eq(questionnaires.waveId, await nusaWave(t)));
    expect(q.estimatedMinutes).toBe(on.body.minutes);
    const off = await fajar.put('/api/admin/kuesioner/paket/hambatan').send({ pakai: false }).expect(200);
    expect(codes(off.body).some((c) => c.startsWith('HK-'))).toBe(false);
    await fajar.put('/api/admin/kuesioner/paket/lain').send({ pakai: true }).expect(400);
  });

  let induk = '';
  it('pertanyaan baru tiap jenis: validasi per jenis, syarat muncul, lanjutan di bawah induknya', async () => {
    // Ya/Tidak harus diawali "Apakah …"
    const v = await fajar.post('/api/admin/kuesioner/bank').send({ ...base, jenis: 'ya_tidak', aspek: 'Kendala alat', teks: 'Seberapa sering alat kerja Anda rusak?' }).expect(400);
    expect(JSON.stringify(v.body)).toMatch(/Apakah/);
    // Pilih divisi harus menyebut divisi/departemen
    await fajar.post('/api/admin/kuesioner/bank').send({ ...base, jenis: 'divisi', aspek: 'Kendala alat', teks: 'Siapa yang paling sering menunda pekerjaan Anda?' }).expect(400);
    // Pertanyaan pilih rekan tetap menolak "Apakah …" dan menawarkan ganti jenis
    const r0 = await fajar.post('/api/admin/kuesioner/bank').send({ ...base, jaringanBaru: { label: 'Alat kerja' }, aspek: 'Kendala alat', teks: 'Apakah alat kerja Anda sering rusak?' }).expect(400);
    expect(JSON.stringify(r0.body)).toMatch(/ganti jenis jawabannya/);

    const a = await fajar.post('/api/admin/kuesioner/bank').send({ ...base, jenis: 'ya_tidak', aspek: 'Kendala alat', teks: 'Apakah alat kerja Anda pernah menghambat pekerjaan bulan ini?' }).expect(200);
    const yt = a.body.bank.find((b: any) => b.kind === 'ya_tidak');
    induk = yt.code;
    expect(yt.used).toBe(true);
    const b = await fajar
      .post('/api/admin/kuesioner/bank')
      .send({ ...base, jenis: 'divisi', maksPilihan: 3, aspek: 'Kendala alat', teks: 'Divisi mana yang paling terdampak oleh kendala alat itu?', syarat: { code: induk, jawab: 'ya' } })
      .expect(200);
    const dv = b.body.bank.find((x: any) => x.kind === 'divisi');
    expect(dv.maxUnits).toBe(3);
    const c = await fajar.post('/api/admin/kuesioner/bank').send({ ...base, jenis: 'teks', aspek: 'Kendala alat', teks: 'Ceritakan singkat kendala alat yang paling mengganggu?' }).expect(200);
    const tk = c.body.bank.find((x: any) => x.kind === 'teks');
    const items: any[] = c.body.items;
    const iI = items.findIndex((i) => i.code === induk);
    expect(items[iI + 1]).toMatchObject({ code: dv.code, kind: 'divisi', showIf: { code: induk, jawab: 'ya' } });
    expect(items.at(-1)).toMatchObject({ code: tk.code, kind: 'teks' });
    expect(items.at(-1).showIf).toBeUndefined();
    // Syarat pada butir yang tidak ada → 400
    await fajar.post('/api/admin/kuesioner/bank').send({ ...base, jenis: 'teks', aspek: 'Kendala alat', teks: 'Apa yang perlu diperbaiki dari alat kerja Anda?', syarat: { code: 'ZZ-9', jawab: 'ya' } }).expect(400);
  });

  it('atur kapan muncul: hanya mengikuti pertanyaan Ya/Tidak yang bukan lanjutan', async () => {
    const q = (await fajar.get('/api/admin/kuesioner').expect(200)).body;
    const teks = q.items.find((i: any) => i.kind === 'teks' && !i.showIf).code;
    const dv = q.items.find((i: any) => i.kind === 'divisi').code;
    await fajar.put(`/api/admin/kuesioner/syarat/${teks}`).send({ syarat: { code: 'KOL-1', jawab: 'ya' } }).expect(400); // induk bukan Ya/Tidak
    await fajar.put(`/api/admin/kuesioner/syarat/${teks}`).send({ syarat: { code: dv, jawab: 'ya' } }).expect(400);
    await fajar.put(`/api/admin/kuesioner/syarat/${induk}`).send({ syarat: { code: induk, jawab: 'ya' } }).expect(400); // diri sendiri
    const r = await fajar.put(`/api/admin/kuesioner/syarat/${teks}`).send({ syarat: { code: induk, jawab: 'tidak' } }).expect(200);
    const iI = r.body.items.findIndex((i: any) => i.code === induk);
    expect(r.body.items.slice(iI + 1, iI + 3).map((i: any) => i.code)).toEqual([dv, teks]);
    expect(r.body.items.find((i: any) => i.code === induk).lanjutan).toEqual([dv, teks]);
    const [log] = await t.db.select().from(auditLogs).where(and(eq(auditLogs.companyId, t.ids.nusaId), eq(auditLogs.action, 'ubah_jalur_pertanyaan')));
    expect(log).toBeTruthy();
    // Kembali ke "selalu"
    const s = await fajar.put(`/api/admin/kuesioner/syarat/${teks}`).send({ syarat: null }).expect(200);
    expect(s.body.items.find((i: any) => i.code === teks).showIf).toBeUndefined();
    await sari.put(`/api/admin/kuesioner/syarat/${teks}`).send({ syarat: null }).expect(403);
  });

  it('urutan: naik/turun memindahkan induk bersama lanjutannya', async () => {
    const q = (await fajar.get('/api/admin/kuesioner').expect(200)).body;
    const sebelum = codes(q);
    const iI = sebelum.indexOf(induk);
    const r = await fajar.post('/api/admin/kuesioner/urutan').send({ code: induk, arah: 'naik' }).expect(200);
    const sesudah = codes(r.body);
    expect(sesudah.indexOf(induk)).toBe(iI - 1);
    expect(sesudah[sesudah.indexOf(induk) + 1]).toBe(sebelum[iI + 1]); // lanjutan ikut
    await fajar.post('/api/admin/kuesioner/urutan').send({ code: 'ZZ-1', arah: 'naik' }).expect(404);
  });

  it('melepas induk yang punya lanjutan: tanya dulu (409), lalu hapus atau jadikan selalu muncul', async () => {
    const x = await fajar.put(`/api/admin/kuesioner/bank/${induk}`).send({ pakai: false }).expect(409);
    expect(x.body.code).toBe('has_followups');
    expect(x.body.lanjutan.length).toBe(1);
    const dv = x.body.lanjutan[0].code ?? x.body.lanjutan[0];
    const r = await fajar.put(`/api/admin/kuesioner/bank/${induk}`).send({ pakai: false, lanjutan: 'selalu' }).expect(200);
    expect(codes(r.body)).not.toContain(induk);
    expect(r.body.items.find((i: any) => i.code === dv).showIf).toBeUndefined();
  });
});

async function nusaWave(t: TestApp) {
  const [w] = await t.db.select().from(waves).where(eq(waves.companyId, t.ids.nusaId));
  return w.id;
}

describe('A3b · responden menjawab jenis lain (PT Sinar Contoh, berjalan)', () => {
  let t: TestApp;
  let divisi: { id: string; name: string }[] = [];
  let divDedi = '';

  async function masuk(code: string) {
    const tok = await issueTokenFor(t, code);
    const a = t.agent();
    await a.post('/api/r/buka').send({ token: tok.token }).expect(200);
    await a.post('/api/r/persetujuan').send({ agree: true, researchOptIn: false }).expect(200);
    return { a, ...tok };
  }

  beforeAll(async () => {
    t = await testApp();
    // Pasang paket hambatan ke kuesioner gelombang berjalan (setara kuesioner yang dikunci dengan paket ini).
    const [q] = await t.db.select().from(questionnaires).where(eq(questionnaires.waveId, t.ids.waveId));
    await t.db.update(questionnaires).set({ items: rapikanUrutan([...q.items, ...PAKET_HAMBATAN]) }).where(eq(questionnaires.id, q.id));
    divisi = await t.db.select({ id: units.id, name: units.name }).from(units).where(and(eq(units.companyId, t.ids.sinarId), isNull(units.parentId)));
    const [e] = await t.db.select().from(employees).where(eq(employees.code, 'SC-0217'));
    divDedi = e.divisionId!;
  });
  afterAll(async () => t?.close());

  it('saya: jumlah pertanyaan = pertanyaan dasar; lanjutan membawa syaratnya', async () => {
    const { a } = await masuk('SC-0217');
    const me = (await a.get('/api/r/saya').expect(200)).body;
    expect(me.itemCount).toBe(8);
    const hk2 = me.items.find((i: any) => i.code === 'HK-2');
    expect(hk2).toMatchObject({ kind: 'divisi', showIf: { code: 'HK-1', jawab: 'ya' }, wajib: true, nilai: null });
    expect(me.items.find((i: any) => i.code === 'HK-4').wajib).toBe(false);
  });

  it('alur Ya → lanjutan; pilihan divisi dibatasi; Tidak menghapus jawaban lanjutan', async () => {
    const { a, respondentId } = await masuk('SC-0219');
    await a.put('/api/r/jawaban/HK-2').send({ mode: 'divisi', unitIds: [divisi[0].id] }).expect(409); // belum berlaku
    const w = await a.put('/api/r/jawaban/KOL-1').send({ mode: 'ya_tidak', nilai: 'ya' }).expect(400);
    expect(w.body.code).toBe('wrong_kind');
    await a.put('/api/r/jawaban/HK-1').send({ mode: 'ya_tidak', nilai: 'ya' }).expect(200);

    const butir = (await a.get('/api/r/butir/HK-2').expect(200)).body;
    expect(butir).toMatchObject({ kind: 'divisi', maxUnits: 3, berlaku: true });
    expect(butir.pilihan.map((p: any) => p.id)).not.toContain(divDedi); // divisi sendiri tidak ditawarkan
    const lain = butir.pilihan.map((p: any) => p.id);
    expect(lain.length).toBeGreaterThan(0);
    await a.put('/api/r/jawaban/HK-2').send({ mode: 'divisi', unitIds: [divDedi] }).expect(400);
    if (lain.length > 3) await a.put('/api/r/jawaban/HK-2').send({ mode: 'divisi', unitIds: lain.slice(0, 4) }).expect(400);
    await a.put('/api/r/jawaban/HK-2').send({ mode: 'divisi', unitIds: lain.slice(0, 1) }).expect(200);
    await a.put('/api/r/jawaban/HK-3').send({ mode: 'teks', teks: '  Jadwal  rapat sering   bentrok. ' }).expect(200);
    const t3 = (await a.get('/api/r/butir/HK-3').expect(200)).body;
    expect(t3.jawaban.teks).toBe('Jadwal rapat sering bentrok.');
    await a.put('/api/r/jawaban/HK-3').send({ mode: 'teks', teks: 'x'.repeat(501) }).expect(400);

    const r = await a.put('/api/r/jawaban/HK-1').send({ mode: 'ya_tidak', nilai: 'tidak' }).expect(200);
    expect(r.body.dihapus).toBe(2);
    const sisa = await t.db.select().from(answerValues).where(eq(answerValues.respondentId, respondentId));
    expect(sisa.map((s) => s.itemCode)).toEqual(['HK-1']);
    expect(sisa[0].yesNo).toBe(false);
  });

  it('kirim: yang kurang hanya pertanyaan wajib yang terlihat; jawaban teks boleh kosong', async () => {
    const { a } = await masuk('SC-0105');
    const x = await a.post('/api/r/kirim').send({}).expect(409);
    const kurang = JSON.stringify(x.body);
    expect(kurang).toMatch(/HK-1/);
    expect(kurang).not.toMatch(/HK-2|HK-3|HK-4/);
    await a.put('/api/r/jawaban/HK-4').send({ mode: 'teks', teks: '' }).expect(200);
    const me = (await a.get('/api/r/saya').expect(200)).body;
    expect(me.items.find((i: any) => i.code === 'HK-4').status).toBe('none');
  });

  it('pemantauan: total langkah = pertanyaan dasar wajib', async () => {
    const rina = await t.login('rina@sinarcontoh.example');
    const r = await rina.get('/api/admin/pemantauan/orang').expect(200);
    expect(JSON.stringify(r.body)).toMatch(/"langkahTotal":7/);
  });

  it('data mentah: lembar "Jawaban lain"; teks hanya untuk tim analis', async () => {
    const svc = t.app.get(DataMentahService) as any;
    const ctxA = { companyId: t.ids.sinarId, role: 'analyst', userId: 'x', sessionId: 'x' };
    const ctxH = { ...ctxA, role: 'hr_manager' };
    const { a } = await masuk('SC-0218');
    await a.put('/api/r/jawaban/HK-1').send({ mode: 'ya_tidak', nilai: 'ya' }).expect(200);
    await a.put('/api/r/jawaban/HK-3').send({ mode: 'teks', teks: 'Persetujuan anggaran lama.' }).expect(200);
    const ana = await svc.isi(ctxA, t.ids.waveId, new Date(), 'running');
    expect(ana.jawaban.map((j: any) => [j.kodeP, j.jenis, j.jawaban])).toEqual(
      expect.arrayContaining([['HK-1', 'Ya atau Tidak', 'Ya'], ['HK-3', 'Jawaban teks', 'Persetujuan anggaran lama.']]),
    );
    const hr = await svc.isi(ctxH, t.ids.waveId, new Date(), 'running');
    expect(hr.jawaban.some((j: any) => j.kodeP === 'HK-3')).toBe(false);
    expect(hr.teksDisembunyikan).toBe(true);
  });
});

describe('A3b · koreksi teks (salah ketik)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(async () => t?.close());

  it('admin perusahaan: perubahan kecil boleh, tercatat, sidik kuesioner diperbarui; perubahan makna ditolak', async () => {
    const rina = await t.login('rina@sinarcontoh.example');
    const awal = (await rina.get('/api/admin/kuesioner').expect(200)).body;
    expect(awal.canCorrect).toBe(true);
    const kol1 = awal.items.find((i: any) => i.code === 'KOL-1');
    const salah = kol1.text.replace(/\?$/, ' ya?');
    // Perubahan kecil (1 kata) dari teks asli
    const r = await rina.post('/api/admin/kuesioner/koreksi').send({ code: 'KOL-1', teks: salah, alasan: 'Uji koreksi salah ketik' }).expect(200);
    expect(r.body.items.find((i: any) => i.code === 'KOL-1').text).toBe(salah);
    expect(r.body.contentHash).not.toBe(awal.contentHash);
    expect(r.body.corrections).toHaveLength(1);
    expect(r.body.corrections[0]).toMatchObject({ code: 'KOL-1', lama: kol1.text, baru: salah, peran: 'admin perusahaan' });
    expect(r.body.corrections[0].jawabanSebelum).toBeGreaterThan(0);
    const [log] = await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'koreksi_teks_pertanyaan'));
    expect(log.companyId).toBe(t.ids.sinarId);

    const beda = await rina.post('/api/admin/kuesioner/koreksi').send({ code: 'KOL-1', teks: 'Kepada siapa Anda biasanya melapor setiap akhir minggu soal penjualan?', alasan: 'Ganti pertanyaan' }).expect(400);
    expect(JSON.stringify(beda.body)).toMatch(/mengubah makna/);
    await rina.post('/api/admin/kuesioner/koreksi').send({ code: 'KOL-1', teks: salah, alasan: 'Tidak berubah' }).expect(400);
    await rina.post('/api/admin/kuesioner/koreksi').send({ code: 'KOL-1', teks: 'Teks tanpa tanda tanya di akhir', alasan: 'Salah ketik' }).expect(400);
    await rina.post('/api/admin/kuesioner/koreksi').send({ code: 'ZZZ-1', teks: salah, alasan: 'Salah ketik' }).expect(404);
    const budi = await t.login('budi@sinarcontoh.example');
    await budi.post('/api/admin/kuesioner/koreksi').send({ code: 'KOL-1', teks: kol1.text, alasan: 'Salah ketik' }).expect(403);
  });

  it('admin HCC boleh mengubah lebih dari salah ketik; survei yang ditutup tidak bisa dikoreksi', async () => {
    await t.db.delete(rateLimits).where(like(rateLimits.key, 'login:%'));
    const a = t.agent();
    await a.post('/api/auth/login').send({ email: 'admin.platform@hcc.co.id', password: 'OnaDemo2026' }).expect(200);
    const k = await a.post('/api/auth/mfa/kirim').expect(200);
    await a.post('/api/auth/mfa/verify').send({ code: k.body.devCode }).expect(200);
    const d = (await a.get(`/api/platform/perusahaan/${t.ids.sinarId}/kuesioner`).expect(200)).body;
    expect(d.perusahaan).toBe('PT Sinar Contoh');
    expect(d.items.length).toBeGreaterThan(0);
    const baru = 'Kepada siapa Anda biasanya melapor setiap akhir minggu soal penjualan?';
    const r = await a.post(`/api/platform/perusahaan/${t.ids.sinarId}/kuesioner/koreksi`).send({ code: 'KOL-2', teks: baru, alasan: 'Permintaan klien lewat HCC' }).expect(200);
    expect(r.body.items.find((i: any) => i.code === 'KOL-2').text).toBe(baru);
    expect(r.body.corrections.at(-1)).toMatchObject({ peran: 'admin HCC' });

    await t.db.update(waves).set({ status: 'closed' }).where(eq(waves.id, t.ids.waveId));
    await a.post(`/api/platform/perusahaan/${t.ids.sinarId}/kuesioner/koreksi`).send({ code: 'KOL-2', teks: baru.replace('setiap', 'tiap'), alasan: 'Salah ketik' }).expect(409);
  });
});

describe('A3b · perbaikan temuan Penguji (28 Des 2026)', () => {
  let t: TestApp;
  async function masuk(code: string) {
    const tok = await issueTokenFor(t, code);
    const a = t.agent();
    await a.post('/api/r/buka').send({ token: tok.token }).expect(200);
    await a.post('/api/r/persetujuan').send({ agree: true, researchOptIn: false }).expect(200);
    return { a, ...tok };
  }
  beforeAll(async () => {
    t = await testApp();
    const [q] = await t.db.select().from(questionnaires).where(eq(questionnaires.waveId, t.ids.waveId));
    await t.db.update(questionnaires).set({ items: rapikanUrutan([...q.items, ...PAKET_HAMBATAN]) }).where(eq(questionnaires.id, q.id));
  });
  afterAll(async () => t?.close());

  it('P1: setelah tautan diterbitkan ulang, jawaban teks dan divisi lama tidak ditampilkan; Ya/Tidak tetap', async () => {
    const { a, respondentId } = await masuk('SC-0219');
    await a.put('/api/r/jawaban/HK-1').send({ mode: 'ya_tidak', nilai: 'ya' }).expect(200);
    const unit = (await a.get('/api/r/butir/HK-2').expect(200)).body.pilihan[0].id;
    await a.put('/api/r/jawaban/HK-2').send({ mode: 'divisi', unitIds: [unit] }).expect(200);
    await a.put('/api/r/jawaban/HK-3').send({ mode: 'teks', teks: 'RAHASIA: atasan saya sering menunda.' }).expect(200);
    await t.db.update(respondents).set({ accessReissuedAt: new Date(Date.now() + 1000) }).where(eq(respondents.id, respondentId));
    const b = (await masuk('SC-0219')).a;
    const h3 = (await b.get('/api/r/butir/HK-3').expect(200)).body;
    expect(h3).toMatchObject({ hidden: true, status: 'picked', jawaban: { teks: '' } });
    const h2 = (await b.get('/api/r/butir/HK-2').expect(200)).body;
    expect(h2).toMatchObject({ hidden: true, jawaban: { unitIds: [], unit: [] } });
    expect((await b.get('/api/r/butir/HK-1').expect(200)).body.jawaban.nilai).toBe('ya');
  });

  it('P7: jawaban teks dibersihkan dari tanda arah teks dan karakter tak terlihat', async () => {
    const { a, respondentId } = await masuk('SC-0218');
    await a.put('/api/r/jawaban/HK-4').send({ mode: 'teks', teks: 'ab‮cd​ef­gh' }).expect(200);
    const [v] = await t.db.select().from(answerValues).where(and(eq(answerValues.respondentId, respondentId), eq(answerValues.itemCode, 'HK-4')));
    expect(v.text).toBe('abcdefgh');
  });

  it('data mentah: jawaban lanjutan yang tidak berlaku tidak ikut walau sempat tersimpan', async () => {
    const { a, respondentId } = await masuk('SC-0105');
    await a.put('/api/r/jawaban/HK-1').send({ mode: 'ya_tidak', nilai: 'tidak' }).expect(200);
    const [q] = await t.db.select().from(questionnaires).where(eq(questionnaires.waveId, t.ids.waveId));
    await t.db.insert(answerValues).values({ companyId: t.ids.sinarId, respondentId, questionnaireId: q.id, itemCode: 'HK-3', text: 'yatim', updatedAt: new Date() });
    const svc = t.app.get(DataMentahService) as any;
    const d = await svc.isi({ companyId: t.ids.sinarId, role: 'analyst', userId: 'x', sessionId: 'x' }, t.ids.waveId, new Date(), 'running');
    expect(d.jawaban.some((j: any) => j.jawaban === 'yatim')).toBe(false);
  });

  it('P3: kata pengantar terkunci begitu survei berjalan, walau belum ada undangan terkirim', async () => {
    await t.db.delete(dispatches).where(eq(dispatches.waveId, t.ids.waveId));
    const rina = await t.login('rina@sinarcontoh.example');
    const g = (await rina.get('/api/admin/pengantar').expect(200)).body;
    expect(g.kunci.undangan).toBe(true);
    const x = await rina.put('/api/admin/pengantar').send({ ...g, halaman: 'Teks diganti saat survei berjalan.' }).expect(409);
    expect(x.body.message).toMatch(/survei sudah berjalan/);
  });

  it('P5: kata "anonim" tersamar tetap ditolak', async () => {
    const sari = await t.login('sari@contohnusantara.example');
    const base = { undangan: '', pengingat: '', halaman: '', nama: '', jabatan: '' };
    for (const v of ['Survei ini ano­nim.', 'Fully anonymous survey.', 'Survei аnonim.', 'Survei ＡＮＯＮＩＭ.'])
      expect((await sari.put('/api/admin/pengantar').send({ ...base, undangan: v }).expect(400)).body.fields.undangan).toMatch(/tidak anonim/);
    expect((await sari.put('/api/admin/pengantar').send({ ...base, undangan: 'Buka contoh．com' }).expect(400)).body.fields.undangan).toMatch(/tautan/);
  });

  it('P4: batas 20% dihitung dari teks saat dikunci; koreksi berulang tidak bisa mengubah makna', async () => {
    const rina = await t.login('rina@sinarcontoh.example');
    const asli = (await rina.get('/api/admin/kuesioner').expect(200)).body.items.find((i: any) => i.code === 'INF-1').text as string;
    const kata = asli.replace(/\?$/, '').split(' ');
    const ubah = (k: string[], n: number) => k.map((w, i) => (i === n ? `${w}x` : w));
    const k1 = ubah(ubah(kata, 1), 3);
    await rina.post('/api/admin/kuesioner/koreksi').send({ code: 'INF-1', teks: `${k1.join(' ')}?`, alasan: 'Salah ketik satu' }).expect(200);
    const k2 = ubah(ubah(k1, 5), 7);
    const x = await rina.post('/api/admin/kuesioner/koreksi').send({ code: 'INF-1', teks: `${k2.join(' ')}?`, alasan: 'Salah ketik dua' }).expect(400);
    expect(x.body.fields.teks).toMatch(/dari teks saat dikunci/);
    // Kembali ke teks asli selalu boleh
    await rina.post('/api/admin/kuesioner/koreksi').send({ code: 'INF-1', teks: asli, alasan: 'Kembalikan teks asli' }).expect(200);
  });

  it('koreksi teks hanya sesudah kuesioner dikunci (draf: lewat penyusun kuesioner)', async () => {
    const sari = await t.login('sari@contohnusantara.example');
    const q = (await sari.get('/api/admin/kuesioner').expect(200)).body;
    expect(q.canCorrect).toBe(false);
    const it0 = q.items[0];
    const x = await sari.post('/api/admin/kuesioner/koreksi').send({ code: it0.code, teks: it0.text.replace(/\?$/, ' ya?'), alasan: 'Salah ketik' }).expect(409);
    expect(x.body.code).toBe('not_locked');
  });

  it('P6: melepas paket yang menjadi syarat pertanyaan bank soal: tanya dulu, lalu jadikan selalu muncul', async () => {
    const fajar = await analystAgent(t, t.ids.nusaId);
    await fajar.put('/api/admin/kuesioner/paket/hambatan').send({ pakai: true }).expect(200);
    const b = await fajar
      .post('/api/admin/kuesioner/bank')
      .send({ jaringan: null, jaringanBaru: null, jenis: 'teks', aspek: 'Hambatan lain', teks: 'Apa yang bisa membuat koordinasi itu lebih lancar?', syarat: { code: 'HK-1', jawab: 'ya' } })
      .expect(200);
    const kode = b.body.bank.find((x: any) => x.kind === 'teks').code;
    const x = await fajar.put('/api/admin/kuesioner/paket/hambatan').send({ pakai: false }).expect(409);
    expect(x.body).toMatchObject({ code: 'has_followups', lanjutan: [kode] });
    const r = await fajar.put('/api/admin/kuesioner/paket/hambatan').send({ pakai: false, lanjutan: 'selalu' }).expect(200);
    expect(r.body.items.find((i: any) => i.code === kode).showIf).toBeUndefined();
    expect(r.body.items.some((i: any) => i.paket)).toBe(false);
  });
});

describe('A3b · P2: pilih divisi tanpa pilihan tidak menghalangi kirim', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await testApp();
    const [q] = await t.db.select().from(questionnaires).where(eq(questionnaires.waveId, t.ids.waveId));
    await t.db.update(questionnaires).set({ items: rapikanUrutan([...q.items, ...PAKET_HAMBATAN]) }).where(eq(questionnaires.id, q.id));
    // Perusahaan seolah hanya punya divisi responden sendiri.
    const [e] = await t.db.select().from(employees).where(eq(employees.code, 'SC-0217'));
    await t.db.update(units).set({ kind: 'department' }).where(and(eq(units.companyId, t.ids.sinarId), eq(units.kind, 'division'), ne(units.id, e.divisionId!)));
  });
  afterAll(async () => t?.close());

  it('HK-2 tidak wajib bagi responden tanpa pilihan; kirim tidak tertahan oleh HK-2', async () => {
    const tok = await issueTokenFor(t, 'SC-0217');
    const a = t.agent();
    await a.post('/api/r/buka').send({ token: tok.token }).expect(200);
    await a.post('/api/r/persetujuan').send({ agree: true, researchOptIn: false }).expect(200);
    await a.put('/api/r/jawaban/HK-1').send({ mode: 'ya_tidak', nilai: 'ya' }).expect(200);
    expect((await a.get('/api/r/butir/HK-2').expect(200)).body.pilihan).toEqual([]);
    const me = (await a.get('/api/r/saya').expect(200)).body;
    expect(me.items.find((i: any) => i.code === 'HK-2').wajib).toBe(false);
    const x = await a.post('/api/r/kirim').send({}).expect(409);
    expect(JSON.stringify(x.body)).not.toMatch(/HK-2/);
  });
});
