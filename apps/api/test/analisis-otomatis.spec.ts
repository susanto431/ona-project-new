import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, like } from 'drizzle-orm';
import { testApp, type TestApp } from './helpers';
import { analysisRuns, auditLogs, employees, outbox, sessions, units, unitWorkNatures, users, waves } from '../src/db/schema';
import { AnalisisOtomatisService } from '../src/modules/analisis/analisis-otomatis.service';
import { labelParameter } from '../src/modules/hasil/laporan-isi';
import { VERSI_MESIN } from '../src/analisis';

const CRON = 'Bearer dev-cron';
type Agent = Awaited<ReturnType<TestApp['login']>>;

async function masuk(t: TestApp, email: string, role: string): Promise<Agent> {
  const a = await t.login(email);
  const [u] = await t.db.select().from(users).where(eq(users.email, email));
  await t.db.update(sessions).set({ mfaPassed: true }).where(eq(sessions.userId, u.id));
  if (!u.termsAcceptedAt) await t.db.update(users).set({ termsAcceptedAt: new Date(), termsAcceptedVersion: 'v1.0 · 23 Des 2026' }).where(eq(users.id, u.id));
  await a.post('/api/auth/select').send({ companyId: t.ids.sinarId, role }).expect(200);
  return a;
}

const surat = (t: TestApp, subjek: string) => t.db.select().from(outbox).where(like(outbox.subject, subjek));
const tahapUji = async (a: Agent) => ((await a.get('/api/hasil').expect(200)).body.belum.tahap as { kunci: string; keterangan: string; status: string }[]).find((x) => x.kunci === 'uji')!;

/** US-67 AC1/AC2 (temuan 2 QA G2): analisis berjalan otomatis setelah pengumpulan ditutup, lalu tim analis diberi tahu. */
describe('analisis otomatis saat pengumpulan ditutup', () => {
  let t: TestApp;
  let irawan: Agent;
  let fajar: Agent;

  beforeAll(async () => {
    t = await testApp({ skenario: 'g2' });
    irawan = await masuk(t, 'irawan@sinarcontoh.example', 'management');
    fajar = await masuk(t, 'fajar@mitra-analis.example', 'analyst');
  }, 240_000);
  afterAll(async () => t?.close());

  it('pembaca melihat keadaan sebenarnya: menunggu analisis tim, atau sedang dianalisis bila run berjalan', async () => {
    expect(await tahapUji(irawan)).toMatchObject({ keterangan: 'Menunggu analisis tim', status: 'terkunci' });
    const [r] = await t.db
      .insert(analysisRuns)
      .values({ companyId: t.ids.sinarId, waveId: t.ids.waveId, status: 'berjalan', trigger: 'manual', params: {}, engineVersion: VERSI_MESIN, startedAt: new Date() })
      .returning();
    expect(await tahapUji(irawan)).toMatchObject({ keterangan: 'Sedang dianalisis', status: 'berjalan' });
    await t.db.delete(analysisRuns).where(eq(analysisRuns.id, r.id));
  });

  it('gelombang lama (ditutup > 3 hari) tidak dihitung otomatis', async () => {
    const r = await t.agent().get('/api/cron/gambar-harian').set('Authorization', CRON).expect(200);
    expect(r.body.analisis.antre).toEqual([]);
    expect(await t.db.select().from(analysisRuns).where(eq(analysisRuns.waveId, t.ids.waveId))).toHaveLength(0);
  });

  it('ditutup menurut jadwal: cron mencatat antrean, menghitung, lalu mengirim email ke tim analis', async () => {
    const tutup = new Date(Date.now() - 3600_000);
    await t.db.update(waves).set({ closedAt: tutup, endsAt: tutup, closedBy: null }).where(eq(waves.id, t.ids.waveId));
    const r = await t.agent().get('/api/cron/gambar-harian').set('Authorization', CRON).expect(200);
    expect(r.body.analisis.antre).toEqual([t.ids.waveId]);
    // Hitungan hanya dimulai bila cron baru berjalan sebentar; di mesin uji yang lambat bisa ditunda ke pemanggilan berikutnya.
    const hitung = r.body.analisis.hitung === 'ditunda' ? await t.app.get(AnalisisOtomatisService).prosesAntrean() : r.body.analisis.hitung;
    expect(hitung).toMatchObject({ waveId: t.ids.waveId, hasil: 'selesai' });

    const ditutup = await surat(t, '%ditutup, siap dianalisis');
    expect(ditutup.map((m) => m.to)).toContain('fajar@mitra-analis.example');
    expect(ditutup[0].text).toContain('ditutup sesuai jadwal');
    expect(ditutup[0].text).toContain('berjalan otomatis');
    const selesai = await surat(t, 'Uji kualitas % selesai, siap ditinjau');
    expect(selesai.map((m) => m.to)).toContain('fajar@mitra-analis.example');
    expect(selesai[0].text).toMatch(/Hasil 11 uji: \d+ lolos/);
    for (const m of [...ditutup, ...selesai]) expect(`${m.subject} ${m.text}`).not.toMatch(/\bAI\b|pustaka/i);

    const runs = await t.db.select().from(analysisRuns).where(eq(analysisRuns.waveId, t.ids.waveId));
    expect(runs.map((x) => x.status)).toEqual(['selesai']);
    expect(runs[0].trigger).toBe('tutup');
    const [log] = await t.db.select().from(auditLogs).where(and(eq(auditLogs.objectId, runs[0].id), eq(auditLogs.action, 'uji_metrik_dijalankan')));
    expect(log.actorLabel).toBe('Sistem');

    expect((await fajar.get('/api/analisis/ruang').expect(200)).body.keadaan).toBe('siap');
    expect((await tahapUji(irawan)).keterangan).toMatch(/^Selesai /);
  }, 300_000);

  it('idempoten: cron berikutnya tidak menghitung atau mengirim ulang', async () => {
    const sebelum = (await t.db.select().from(outbox)).length;
    const r = await t.agent().get('/api/cron/gambar-harian').set('Authorization', CRON).expect(200);
    expect(r.body.analisis).toEqual({ antre: [], hitung: null });
    expect((await t.db.select().from(outbox)).length).toBe(sebelum);
  });

  it('antrean yang didahului tim analis dibuang tanpa email', async () => {
    await t.db.insert(analysisRuns).values({ companyId: t.ids.sinarId, waveId: t.ids.waveId, status: 'antre', trigger: 'tutup', params: {}, engineVersion: VERSI_MESIN });
    const sebelum = (await t.db.select().from(outbox)).length;
    expect(await t.app.get(AnalisisOtomatisService).prosesAntrean()).toMatchObject({ hasil: 'dilewati' });
    expect(await t.db.select().from(analysisRuns).where(eq(analysisRuns.status, 'antre'))).toHaveLength(0);
    expect((await t.db.select().from(outbox)).length).toBe(sebelum);
  });

  it('E12 menyebut peran "Kepala divisi", bukan "Kepala unit"', async () => {
    const rina = await masuk(t, 'rina@sinarcontoh.example', 'company_admin');
    const r = await rina.get('/api/admin/riwayat-akses').expect(200);
    expect(JSON.stringify(r.body)).not.toContain('Kepala unit');
  });
});

/** US-17 AC2: kepala divisi yang bukan peserta survei menerima permintaan sifat kerja sekali, saat pengumpulan dibuka. */
describe('permintaan sifat kerja ke kepala divisi bukan peserta', () => {
  let t: TestApp;
  let produksiId: string;
  let emailWahyu: string;

  beforeAll(async () => {
    t = await testApp();
    const [u] = await t.db.select().from(units).where(and(eq(units.companyId, t.ids.sinarId), eq(units.name, 'Produksi')));
    produksiId = u.id;
    // SC-0330 dikeluarkan dari survei (bukan peserta) dan punya email: jadikan kepala Divisi Produksi.
    const [w] = await t.db.select().from(employees).where(eq(employees.code, 'SC-0330'));
    emailWahyu = w.email!;
    await t.db.update(units).set({ headEmployeeId: w.id }).where(eq(units.id, produksiId));
  }, 240_000);
  afterAll(async () => t?.close());

  it('cron mengirim sekali; admin tidak bisa mengingatkan lagi hari itu', async () => {
    const r = await t.agent().get('/api/cron/gambar-harian').set('Authorization', CRON).expect(200);
    expect(r.body.sifatKerja.terkirim).toBeGreaterThanOrEqual(1);
    const m = await surat(t, 'Mohon konfirmasi sifat kerja Divisi Produksi');
    expect(m).toHaveLength(1);
    expect(m[0].to).toBe(emailWahyu);
    expect(m[0].text).toContain('tidak termasuk peserta survei');
    expect(m[0].text).toContain('/unit/sifat-kerja');
    expect(m[0].text).not.toMatch(/\bAI\b|pustaka/i);
    const [s] = await t.db.select().from(unitWorkNatures).where(and(eq(unitWorkNatures.waveId, t.ids.waveId), eq(unitWorkNatures.unitId, produksiId)));
    expect(s.headRemindedAt).toBeTruthy();
    const [log] = await t.db.select().from(auditLogs).where(and(eq(auditLogs.action, 'ingatkan_sifat_kerja'), eq(auditLogs.objectId, produksiId)));
    expect(log.actorLabel).toBe('Sistem');

    await t.agent().get('/api/cron/gambar-harian').set('Authorization', CRON).expect(200);
    expect(await surat(t, 'Mohon konfirmasi sifat kerja Divisi Produksi')).toHaveLength(1);
    const rina = await t.login('rina@sinarcontoh.example');
    const ing = await rina.post(`/api/admin/sifat-kerja/${produksiId}/ingatkan`).expect(409);
    expect(ing.body.code).toBe('sudah_diingatkan');
  });

  it('tutup manual: gelombang masuk antrean analisis, email ke tim analis menyebut analisis otomatis', async () => {
    const rina = await t.login('rina@sinarcontoh.example');
    await rina.post('/api/admin/pemantauan/tutup').send({ alasan: 'Analisis harus mulai minggu ini.', konfirmasi: true }).expect(200);
    const runs = await t.db.select().from(analysisRuns).where(eq(analysisRuns.waveId, t.ids.waveId));
    expect(runs.map((x) => [x.status, x.trigger])).toEqual([['antre', 'tutup']]);
    const [m] = await surat(t, '%ditutup, siap dianalisis');
    expect(m.text).toContain('berjalan otomatis');
    // Cron sesudahnya tidak mencatat antrean kedua.
    expect(await t.app.get(AnalisisOtomatisService).catatTutup()).toEqual([]);
  });
});

describe('lampiran laporan: parameter dengan label yang terbaca (US-29 AC4)', () => {
  const jaringan = [
    { kunci: 'informasi', label: 'Berbagi informasi' },
    { kunci: 'masalah', label: 'Pemecahan masalah' },
    { kunci: '__gabungan', label: 'Gabungan' },
  ];
  it('kunci mesin dan kunci E11 menjadi nama dan pilihan E11', () => {
    expect(labelParameter('kelompokMinimal', 8, jaringan)).toEqual({ nama: 'Ukuran kelompok minimal', nilai: '8 orang' });
    expect(labelParameter('kmin', 10, jaringan)).toEqual({ nama: 'Ukuran kelompok minimal', nilai: '10 orang' });
    expect(labelParameter('uji1TotalMinimal', 85, jaringan)).toEqual({ nama: 'Tingkat respons (uji 1), batas total', nilai: '< 85% total' });
    expect(labelParameter('batasPeran', 0.15, jaringan)).toEqual({ nama: 'Batas peran', nilai: '15% teratas per jaringan' });
    expect(labelParameter('jaringanGabungan', ['informasi', 'masalah'], jaringan)).toEqual({ nama: 'Jaringan yang disatukan', nilai: 'Berbagi informasi + Pemecahan masalah' });
    expect(labelParameter('jaringanGabungan', [], jaringan).nilai).toBe('Semua jaringan');
    const lain = labelParameter('tidakDikenal', { a: 1 }, jaringan);
    expect(lain.nilai).not.toContain('{');
  });
});
