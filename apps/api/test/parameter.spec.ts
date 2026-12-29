import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { testApp, type TestApp } from './helpers';
import { analysisParameters, auditLogs, resultVersions, sessions, users } from '../src/db/schema';
import { siapkanParameter } from '../src/analisis';

type Agent = Awaited<ReturnType<TestApp['login']>>;
type Butir = { kunci: string; nilai: string; rekomendasi: string; menyimpang: boolean; alasan: string | null; nilaiLabel: string; opsi: { v: string; l: string }[] };

/** Fajar Nugroho (tim analis, mitra) di PT Sinar Contoh: verifikasi dua langkah dan syarat dianggap sudah. */
async function analis(t: TestApp): Promise<Agent> {
  const a = await t.login('fajar@mitra-analis.example');
  const [u] = await t.db.select().from(users).where(eq(users.email, 'fajar@mitra-analis.example'));
  await t.db.update(sessions).set({ mfaPassed: true }).where(eq(sessions.userId, u.id));
  await t.db.update(users).set({ termsAcceptedAt: new Date(), termsAcceptedVersion: 'v1.0 · 23 Des 2026' }).where(eq(users.id, u.id));
  await a.post('/api/auth/select').send({ companyId: t.ids.sinarId, role: 'analyst' }).expect(200);
  return a;
}
const butir = (body: { butir: Butir[] }, k: string) => body.butir.find((b) => b.kunci === k)!;

/** E11 · Parameter analisis (skenario G2: pengumpulan ditutup 19 Jan 2027, hari ini ≙ Rab 27 Jan 2027). */
describe('E11 · parameter analisis', () => {
  let t: TestApp;
  let fajar: Agent;
  beforeAll(async () => {
    t = await testApp({ skenario: 'g2' });
    fajar = await analis(t);
  }, 240_000);
  afterAll(async () => t?.close());

  it('hanya tim analis; admin, manajemen, HR manager, dan kepala divisi ditolak', async () => {
    for (const email of ['rina@sinarcontoh.example', 'irawan@sinarcontoh.example', 'yuni@sinarcontoh.example', 'siti@sinarcontoh.example']) {
      const a = await t.login(email);
      await a.get('/api/analisis/parameter').expect(403);
      await a.put('/api/analisis/parameter').send({ perubahan: [{ kunci: 'kmin', nilai: '10', alasan: 'Alasan yang cukup panjang' }] }).expect(403);
      await a.post('/api/analisis/parameter/pratinjau').send({ kunci: 'kmin', nilai: '10' }).expect(403);
    }
    await t.agent().get('/api/analisis/parameter').expect(401);
  });

  it('nilai bawaan dari library metode; batas warna tingkat respons tidak bisa diubah', async () => {
    const r = (await fajar.get('/api/analisis/parameter').expect(200)).body;
    expect(r.sumber).toBe('library metode Capture Network versi 1.0');
    expect(r.terkunci).toBe(false);
    expect(r.bisaPratinjau).toBe(true);
    expect(r.butir).toHaveLength(13);
    expect(r.butir.every((b: Butir) => !b.menyimpang && b.nilai === b.rekomendasi)).toBe(true);
    expect(butir(r, 'kmin')).toMatchObject({ rekomendasi: '5', nilaiLabel: '5 orang' });
    expect(butir(r, 'peran')).toMatchObject({ rekomendasi: '10', nilaiLabel: '10% teratas per jaringan' });
    expect(butir(r, 'nets')).toMatchObject({ nilai: 'kolaborasi,informasi,dukungan', nilaiLabel: 'Ketiga jaringan' });
    expect(butir(r, 'hilang').opsi.find((o) => o.v === 'lengkap')!.l).toBe('Hanya responden lengkap (117)');
    // Kategori warna (bagian E) tidak termasuk parameter yang bisa diubah.
    expect(r.butir.map((b: Butir) => b.kunci)).not.toContain('warna');
    expect(r.ekstrem.teks).toContain('10 rekan di ≥ 3 pertanyaan');
    expect(r.riwayat).toEqual([]);
    expect(r.uji).toHaveLength(11);
  });

  it('validasi: alasan wajib ≥ 10 karakter bila menyimpang, gabungan minimal 2 jaringan, "Ketiga jaringan" butuh ketiganya', async () => {
    const a = await fajar.put('/api/analisis/parameter').send({ perubahan: [{ kunci: 'kmin', nilai: '10', alasan: 'pendek' }] }).expect(400);
    expect(a.body.fields['alasan.kmin']).toBe('Tulis alasan, minimal 10 karakter. Alasan ini dicantumkan di lampiran laporan.');
    const b = await fajar.put('/api/analisis/parameter').send({ perubahan: [{ kunci: 'nets', nilai: 'kolaborasi', alasan: 'Hanya satu jaringan saja' }] }).expect(400);
    expect(b.body.fields['nilai.nets']).toBe('Pilih minimal 2 jaringan.');
    const c = await fajar
      .put('/api/analisis/parameter')
      .send({ perubahan: [{ kunci: 'nets', nilai: 'kolaborasi,informasi', alasan: 'Dukungan tidak dipakai di gabungan' }, { kunci: 'lapis', nilai: '3', alasan: 'Hanya hubungan yang paling kuat' }] })
      .expect(400);
    expect(c.body.fields['nilai.lapis']).toBe('Ketiga jaringan hanya bisa dipakai bila ketiganya disatukan.');
    const d = await fajar.put('/api/analisis/parameter').send({ perubahan: [{ kunci: 'kmin', nilai: '7', alasan: 'Nilai di luar pilihan' }] }).expect(400);
    expect(d.body.fields['nilai.kmin']).toBe('Pilih salah satu nilai yang tersedia.');
    const e = await fajar.put('/api/analisis/parameter').send({ perubahan: [{ kunci: 'warna', nilai: '70', alasan: 'Batas warna tidak bisa diubah' }] }).expect(400);
    expect(e.body.fields['nilai.warna']).toBe('Parameter tidak dikenal.');
    await fajar.put('/api/analisis/parameter').send({ perubahan: [] }).expect(400);
    // Tidak ada yang tersimpan dan tidak ada riwayat.
    expect(await t.db.select().from(analysisParameters).where(eq(analysisParameters.companyId, t.ids.sinarId))).toEqual([]);
  });

  it('pratinjau dampak dihitung mesin di server tanpa menyimpan', async () => {
    const r = (await fajar.post('/api/analisis/parameter/pratinjau').send({ kunci: 'kmin', nilai: '15' }).expect(200)).body;
    expect(r.dihitung).toBe(true);
    expect(r.dariKe).toBe('5 orang → 15 orang');
    expect(r.dampak.join(' ')).toMatch(/digabung/);
    const rek = (await fajar.post('/api/analisis/parameter/pratinjau').send({ kunci: 'q1', nilai: '80' }).expect(200)).body;
    expect(rek.dampak[0]).toBe('Nilai rekomendasi.');
    const salah = (await fajar.post('/api/analisis/parameter/pratinjau').send({ kunci: 'nets', nilai: 'informasi' }).expect(200)).body;
    expect(salah).toMatchObject({ dihitung: false, dampak: ['Pilih minimal 2 jaringan.'] });
    expect(await t.db.select().from(analysisParameters).where(eq(analysisParameters.companyId, t.ids.sinarId))).toEqual([]);
  }, 120_000);

  it('simpan: baris hanya untuk nilai yang menyimpang, kunci mesin + alasan, riwayat ubah_parameter', async () => {
    const r = (
      await fajar
        .put('/api/analisis/parameter')
        .send({ perubahan: [{ kunci: 'kmin', nilai: '10', alasan: 'Menjaga kerahasiaan divisi kecil' }, { kunci: 'q1', nilai: '85', alasan: 'Klien meminta batas lebih ketat' }] })
        .expect(200)
    ).body;
    expect(r.tersimpan).toBe(2);
    expect(['dijalankan', 'tidak_perlu']).toContain(r.hitungUlang);
    const rows = await t.db.select().from(analysisParameters).where(and(eq(analysisParameters.companyId, t.ids.sinarId), eq(analysisParameters.waveId, t.ids.waveId)));
    const nilai = Object.fromEntries(rows.map((x) => [x.key, x.value]));
    expect(nilai).toEqual({ kelompokMinimal: 10, uji1TotalMinimal: 85, uji1DivisiMinimal: 75 });
    expect(rows.find((x) => x.key === 'kelompokMinimal')!.reason).toBe('Menjaga kerahasiaan divisi kecil');
    // Kontrak dengan mesin: baris dibaca langsung sebagai Partial<ParameterAnalisis>.
    expect(siapkanParameter(nilai as never)).toMatchObject({ kelompokMinimal: 10, uji1TotalMinimal: 85, uji1DivisiMinimal: 75 });
    expect(butir(r, 'kmin')).toMatchObject({ nilai: '10', menyimpang: true, alasan: 'Menjaga kerahasiaan divisi kecil' });
    const log = await t.db.select().from(auditLogs).where(and(eq(auditLogs.companyId, t.ids.sinarId), eq(auditLogs.action, 'ubah_parameter')));
    expect(log).toHaveLength(2);
    expect(log.every((l) => l.actorLabel === 'Fajar Nugroho' && l.objectId === t.ids.waveId)).toBe(true);
    expect(r.riwayat.map((h: { parameter: string; dariKe: string; alasan: string }) => [h.parameter, h.dariKe, h.alasan])).toEqual(
      expect.arrayContaining([
        ['Ukuran kelompok minimal', '5 orang → 10 orang', 'Menjaga kerahasiaan divisi kecil'],
        ['Tingkat respons (uji 1)', '< 80% total · < 70% per divisi → < 85% total · < 75% per divisi', 'Klien meminta batas lebih ketat'],
      ]),
    );
  });

  it('kembali ke rekomendasi tanpa alasan menghapus barisnya; nilai sama tidak dicatat', async () => {
    const r = (await fajar.put('/api/analisis/parameter').send({ perubahan: [{ kunci: 'kmin', nilai: '5' }, { kunci: 'q1', nilai: '85' }] }).expect(200)).body;
    expect(r.tersimpan).toBe(1);
    const rows = await t.db.select().from(analysisParameters).where(eq(analysisParameters.waveId, t.ids.waveId));
    expect(rows.map((x) => x.key).sort()).toEqual(['uji1DivisiMinimal', 'uji1TotalMinimal']);
    expect(r.riwayat[0]).toMatchObject({ parameter: 'Ukuran kelompok minimal', dariKe: '10 orang → 5 orang', alasan: 'Kembali ke nilai rekomendasi' });
    expect(r.riwayat).toHaveLength(3);
  });

  it('terkunci setelah hasil terbit: baca-saja, simpan ditolak', async () => {
    await t.db.insert(resultVersions).values({ companyId: t.ids.sinarId, waveId: t.ids.waveId, version: '1.0', major: 1, minor: 0, status: 'terbit', publishedAt: new Date() });
    const r = (await fajar.get('/api/analisis/parameter').expect(200)).body;
    expect(r.terkunci).toBe(true);
    expect(r.versi.nomor).toBe('1.0');
    const s = await fajar.put('/api/analisis/parameter').send({ perubahan: [{ kunci: 'kmin', nilai: '8', alasan: 'Sesudah terbit tidak boleh' }] }).expect(409);
    expect(s.body.message).toBe('Parameter dikunci untuk Versi 1.0. Perubahan berikutnya membuat versi baru.');
    const rows = await t.db.select().from(analysisParameters).where(eq(analysisParameters.waveId, t.ids.waveId));
    expect(rows.some((x) => x.key === 'kelompokMinimal')).toBe(false);
  });
});
