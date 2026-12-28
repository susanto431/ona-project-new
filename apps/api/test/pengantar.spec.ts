import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, desc, eq } from 'drizzle-orm';
import { issueTokenFor, testApp, type TestApp } from './helpers';
import { NotifyService } from '../src/common/notify.service';
import { auditLogs, outbox, waves } from '../src/db/schema';
import { paragrafPengantar, rapikanPengantar } from '../src/common/pengantar';

type Agent = Awaited<ReturnType<TestApp['login']>>;
const KOSONG = { undangan: '', pengingat: '', halaman: '', nama: '', jabatan: '' };

describe('A4b kalimat pengantar', () => {
  let t: TestApp;
  let sari: Agent; // PT Contoh Nusantara, gelombang draf (belum ada undangan)
  let rina: Agent; // PT Sinar Contoh, gelombang berjalan (undangan sudah terkirim)
  beforeAll(async () => {
    t = await testApp();
    sari = await t.login('sari@contohnusantara.example');
    rina = await t.login('rina@sinarcontoh.example');
  });
  afterAll(async () => t?.close());

  it('rapikan: spasi dirapikan, paling banyak satu baris kosong, kosong = null', () => {
    expect(rapikanPengantar('  Halo   semua\r\n\r\n\r\n\r\nTerima kasih  ')).toBe('Halo semua\n\nTerima kasih');
    expect(rapikanPengantar('   \n  ')).toBeNull();
    expect(rapikanPengantar(null)).toBeNull();
    expect(paragrafPengantar('Satu\n\nDua\nlanjut')).toEqual(['Satu', 'Dua\nlanjut']);
  });

  it('GET draf: semua kosong, teks bawaan tersedia, tidak terkunci', async () => {
    const r = await sari.get('/api/admin/pengantar').expect(200);
    expect(r.body).toMatchObject({ perusahaan: 'PT Contoh Nusantara', ...KOSONG, kunci: { undangan: false, pengingat: false }, terkirimPertama: null });
    expect(r.body.bawaan.undangan).toContain('PT Contoh Nusantara mengajak Anda');
    expect(r.body.bawaan.pengingat).toBe('Survei jaringan kerja PT Contoh Nusantara belum selesai Anda isi.');
    expect(r.body.batas).toMatchObject({ undangan: null, pengingat: null, halaman: 1000 });
  });

  it('PUT menolak tautan, kata "anonim", teks terlalu panjang, dan jabatan tanpa nama', async () => {
    const r = await sari
      .put('/api/admin/pengantar')
      .send({ ...KOSONG, undangan: 'Isi di www.contoh.com ya', pengingat: 'Survei ini anonim', halaman: 'x'.repeat(1001), jabatan: 'Direktur' })
      .expect(400);
    expect(r.body.fields.undangan).toMatch(/tautan/i);
    expect(r.body.fields.pengingat).toMatch(/tidak anonim/);
    expect(r.body.fields.halaman).toBe('Maksimal 1000 karakter.');
    expect(r.body.fields.nama).toMatch(/nama penanda tangan/);
    const g = await sari.get('/api/admin/pengantar').expect(200);
    expect(g.body).toMatchObject(KOSONG);
  });

  it('PUT: pesan pembuka undangan dan pengingat tanpa batas karakter', async () => {
    const panjang = 'Petunjuk pengisian survei untuk rekan-rekan. '.repeat(80).trim();
    const r = await sari.put('/api/admin/pengantar').send({ ...KOSONG, undangan: panjang, pengingat: panjang }).expect(200);
    expect(r.body.undangan.length).toBeGreaterThan(3000);
    expect(r.body.pengingat).toBe(panjang);
    await sari.put('/api/admin/pengantar').send(KOSONG).expect(200);
  });

  it('PUT menyimpan (dirapikan) dan tercatat di Riwayat perubahan', async () => {
    const r = await sari
      .put('/api/admin/pengantar')
      .send({ undangan: '  Tahun ini kami ingin memahami kerja sama.\n\n\n\nMohon bantuannya.  ', pengingat: '', halaman: 'Rekan-rekan, terima kasih.', nama: ' Ibu   Sari ', jabatan: 'Direktur SDM' })
      .expect(200);
    expect(r.body).toMatchObject({ undangan: 'Tahun ini kami ingin memahami kerja sama.\n\nMohon bantuannya.', pengingat: '', nama: 'Ibu Sari', jabatan: 'Direktur SDM' });
    const [a] = await t.db.select().from(auditLogs).where(and(eq(auditLogs.companyId, t.ids.nusaId), eq(auditLogs.action, 'ubah_kalimat_pengantar'))).orderBy(desc(auditLogs.createdAt)).limit(1);
    expect(a.newValue).toEqual({ diubah: 'Pesan undangan, Kata pengantar halaman survei, Nama penanda tangan, Jabatan penanda tangan' });
    const h = await sari.get('/api/admin/riwayat?page=1').expect(200);
    expect(h.body.items[0].label).toBe('Mengubah kalimat pengantar survei');
    // Simpan tanpa perubahan tidak menambah catatan
    const before = (await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'ubah_kalimat_pengantar'))).length;
    await sari.put('/api/admin/pengantar').send(r.body).expect(200);
    expect((await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'ubah_kalimat_pengantar'))).length).toBe(before);
  });

  it('teks email & WhatsApp: pembuka sendiri, perkiraan waktu, penanda tangan; tanpa isian = teks lama', () => {
    const n = t.app.get(NotifyService);
    const endsAt = new Date('2027-01-19T10:00:00Z');
    const bawaan = n.emailText('invitation', 'Budi', 'PT X', 'https://a/r/t', { endsAt, menit: 12 });
    expect(bawaan.text).toContain('PT X mengajak Anda mengisi survei singkat');
    expect(bawaan.text).toContain('Perkiraan waktu ±12 menit.');
    expect(bawaan.text).not.toContain('Salam,');
    expect(n.waText('reminder', 'Budi Santoso', 'PT X', 'L', { endsAt })).toContain('Halo Budi, pengingat');

    const p = { endsAt, menit: 12, inviteIntro: 'Paragraf satu.\n\nParagraf dua.', reminderIntro: 'Masih ada waktu.', signerName: 'Ibu Sari', signerTitle: 'Direktur SDM' };
    const inv = n.emailText('invitation', 'Budi', 'PT X', 'https://a/r/t', p);
    expect(inv.text).toContain('Paragraf satu.\n\nParagraf dua.');
    expect(inv.text).not.toContain('mengajak Anda mengisi survei singkat');
    expect(inv.text).toContain('Salam,\nIbu Sari\nDirektur SDM, PT X');
    expect(inv.text).toContain('Ini bukan penilaian kinerja.');
    expect(inv.html).toContain('Ibu Sari');
    const rem = n.emailText('reminder', 'Budi', 'PT X', 'https://a/r/t', p);
    expect(rem.text).toContain('Masih ada waktu.');
    expect(rem.text).toContain('Jawaban yang sudah tersimpan tidak hilang.');
    expect(rem.text).not.toContain('Perkiraan waktu');
    const wa = n.waText('reminder', 'Budi Santoso', 'PT X', 'L', p);
    expect(wa).toMatch(/^Halo Budi,/);
    expect(wa).toContain('Masih ada waktu.');
    expect(wa).toContain('Ibu Sari, Direktur SDM');
    // Tautan pengganti tidak memakai pembuka dan penanda tangan
    expect(n.emailText('reissue', 'Budi', 'PT X', 'L', p).text).not.toContain('Ibu Sari');
  });

  it('setelah undangan pertama terkirim: undangan/halaman/penanda tangan terkunci, pengingat masih bisa', async () => {
    const g = await rina.get('/api/admin/pengantar').expect(200);
    expect(g.body.kunci).toEqual({ undangan: true, pengingat: false });
    expect(g.body.terkirimPertama).toBeTruthy();
    const x = await rina.put('/api/admin/pengantar').send({ ...KOSONG, undangan: 'Ubah undangan' }).expect(409);
    expect(x.body.message).toMatch(/Pesan undangan terkunci.*Pesan pengingat masih bisa diubah/);
    const ok = await rina.put('/api/admin/pengantar').send({ ...KOSONG, pengingat: 'Terima kasih yang sudah mengisi.' }).expect(200);
    expect(ok.body.pengingat).toBe('Terima kasih yang sudah mengisi.');
  });

  it('pratinjau pengingat dan email terkirim memakai pesan pengingat yang disimpan', async () => {
    const r = await rina.get('/api/admin/pemantauan/pratinjau-pesan?jenis=reminder').expect(200);
    expect(r.body.email.teks).toContain('Terima kasih yang sudah mengisi.');
    expect(r.body.whatsapp.teks).toContain('Terima kasih yang sudah mengisi.');
    const tini = (await issueTokenFor(t, 'SC-0603')).respondentId;
    await rina.post('/api/admin/pemantauan/pengingat').send({ sasaran: 'terpilih', respondentIds: [tini] }).expect(200);
    const [mail] = await t.db.select().from(outbox).where(eq(outbox.to, 'tini.rahayu@sinarcontoh.example')).orderBy(desc(outbox.createdAt)).limit(1);
    expect(mail.text).toContain('Terima kasih yang sudah mengisi.');
    const norm = (s: string) => s.replace(/^Halo [^,]+,/, 'Halo X,').replace(/https?:\/\/\S+/g, 'LINK');
    expect(norm(mail.text)).toBe(norm(r.body.email.teks));
  });

  it('halaman responden menerima kata pengantar dan penanda tangan', async () => {
    await t.db.update(waves).set({ surveyIntro: 'Paragraf A.\n\nParagraf B.', signerName: 'Bu Rina', signerTitle: 'Kepala SDM' }).where(eq(waves.id, t.ids.waveId));
    const { token } = await issueTokenFor(t, 'SC-0217');
    const a = t.agent();
    await a.post('/api/r/buka').send({ token }).expect(200);
    const s = await a.get('/api/r/saya').expect(200);
    expect(s.body.pengantar).toEqual({ paragraf: ['Paragraf A.', 'Paragraf B.'], nama: 'Bu Rina', jabatan: 'Kepala SDM' });
  });

  it('survei ditutup: semua terkunci', async () => {
    await t.db.update(waves).set({ status: 'closed' }).where(eq(waves.id, t.ids.waveId));
    const g = await rina.get('/api/admin/pengantar').expect(200);
    expect(g.body.kunci).toEqual({ undangan: true, pengingat: true });
    const x = await rina.put('/api/admin/pengantar').send({ ...KOSONG, pengingat: 'Lagi' }).expect(409);
    expect(x.body.message).toMatch(/ditutup/);
  });
});
