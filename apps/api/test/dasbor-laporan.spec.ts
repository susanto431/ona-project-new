import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
import { and, eq } from 'drizzle-orm';
import { testApp, type TestApp } from './helpers';
import { auditLogs, employees, identityAccessEvents, reportDownloads, resultVersions, sessions, units, users } from '../src/db/schema';
import type { SalinanTerbit } from '../src/modules/analisis/salinan-terbit';
import { susunLaporan, teksWatermark, type BahanLaporan } from '../src/modules/hasil/laporan-isi';

type Agent = Awaited<ReturnType<TestApp['login']>>;
const CATATAN = 'Sudah dicek dengan wawancara kepala divisi.';

/** Masuk + verifikasi dua langkah dianggap sudah + syarat disetujui + pilih peran. Mengembalikan beranda dari server. */
async function masuk(t: TestApp, email: string, role: string): Promise<{ a: Agent; home: string; userId: string }> {
  const a = await t.login(email);
  const [u] = await t.db.select().from(users).where(eq(users.email, email));
  await t.db.update(sessions).set({ mfaPassed: true }).where(eq(sessions.userId, u.id));
  await t.db.update(users).set({ termsAcceptedAt: new Date(), termsAcceptedVersion: 'v1.0 · 23 Des 2026' }).where(eq(users.id, u.id));
  const r = await a.post('/api/auth/select').send({ companyId: t.ids.sinarId, role }).expect(200);
  return { a, home: r.body.home, userId: u.id };
}

/** Teks yang tergambar di PDF: buka stream FlateDecode, ambil string hex (huruf standar, WinAnsi) di operator Tj. */
function teksPdf(bytes: Buffer): string {
  const raw = bytes.toString('latin1');
  const out: string[] = [];
  const re = /(?<!end)stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    const awal = m.index + m[0].length;
    const akhir = raw.indexOf('endstream', awal);
    if (akhir < 0) break;
    const isi = bytes.subarray(awal, akhir);
    let teks: string;
    try {
      teks = inflateSync(isi).toString('latin1');
    } catch {
      teks = isi.toString('latin1');
    }
    for (const h of teks.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) out.push(Buffer.from(h[1], 'hex').toString('latin1'));
    re.lastIndex = akhir + 'endstream'.length;
  }
  return out.join('\n');
}

const unduh = (a: Agent) =>
  a
    .post('/api/hasil/laporan/pdf')
    .buffer(true)
    .parse((res, cb) => {
      const parts: Buffer[] = [];
      res.on('data', (c: Buffer) => parts.push(c));
      res.on('end', () => cb(null, Buffer.concat(parts)));
    });

/**
 * E7 Hasil survei, E8 Hasil divisi, E9 Laporan + PDF. Versi terbit disiapkan lewat alur API tim analis
 * (jalankan → tinjau uji → sifat kerja → setujui temuan → terbitkan), seperti temuan-terbit.spec.ts.
 */
describe('E7–E9 · dasbor manajemen, dasbor kepala divisi, laporan PDF', () => {
  let t: TestApp;
  let fajar: Agent;
  let irawan: Agent;
  let siti: Agent;
  let yuni: Agent;
  let yuniHome: string;
  let sitiHome: string;
  let pegawai: { id: string; kode: string; nama: string }[] = [];

  beforeAll(async () => {
    t = await testApp({ skenario: 'g2' });
    ({ a: fajar } = await masuk(t, 'fajar@mitra-analis.example', 'analyst'));
    irawan = await t.login('irawan@sinarcontoh.example');
    ({ a: siti, home: sitiHome } = await masuk(t, 'siti@sinarcontoh.example', 'unit_head'));
    ({ a: yuni, home: yuniHome } = await masuk(t, 'yuni@sinarcontoh.example', 'hr_manager'));
    pegawai = await t.db.select({ id: employees.id, kode: employees.code, nama: employees.name }).from(employees).where(eq(employees.companyId, t.ids.sinarId));
    await fajar.post('/api/analisis/jalankan').expect(200);
  }, 240_000);
  afterAll(async () => t?.close());

  const tanpaNama = (teks: string, kecuali: string[] = []) => {
    for (const p of pegawai) {
      if (kecuali.includes(p.nama)) continue;
      expect(teks).not.toContain(p.id);
      if (p.kode.length >= 4) expect(teks).not.toContain(p.kode);
      if (p.nama.trim().includes(' ')) expect(teks, `nama ${p.nama} tidak boleh tampil`).not.toContain(p.nama);
    }
  };

  it('peran lain ditolak; kepala divisi tidak bisa membuka hasil perusahaan dan sebaliknya', async () => {
    const rina = await t.login('rina@sinarcontoh.example');
    for (const a of [rina, fajar]) {
      await a.get('/api/hasil').expect(403);
      await a.get('/api/unit/hasil').expect(403);
      await a.get('/api/hasil/laporan').expect(403);
      await a.post('/api/hasil/laporan/pdf').expect(403);
      await a.post('/api/hasil/pengantar/sembunyikan').expect(403);
    }
    await irawan.get('/api/unit/hasil').expect(403);
    await siti.get('/api/hasil').expect(403);
    await siti.get('/api/hasil/temuan/T1').expect(403);
    await t.agent().get('/api/hasil').expect(401);
  });

  it('sebelum terbit: tahap + tingkat respons + kalimat baku, tanpa angka analisis; PDF belum bisa diunduh; beranda G1', async () => {
    const r = (await irawan.get('/api/hasil').expect(200)).body;
    expect(r.keadaan).toBe('belum_terbit');
    expect(r.hasil).toBeNull();
    expect(r.versi).toBeNull();
    expect(r.kalimatBelum).toBe('Analisis hasil baru akan dirilis setelah survei ditutup dan diperiksa tim analis.');
    expect(r.belum.respons).toMatchObject({ selesai: 117, diundang: 140, kategori: 'baik', labelKategori: 'Baik' });
    expect(r.belum.tahap.map((x: { judul: string }) => x.judul)).toEqual([
      'Pengumpulan ditutup',
      'Uji kualitas data otomatis',
      'Pemeriksaan tim analis',
      'Hasil terbit untuk manajemen, kepala divisi, dan HR manager',
    ]);
    const teks = JSON.stringify(r);
    for (const kata of ['kerapatan', 'temuan', 'lintas', 'silo']) expect(teks.toLowerCase()).not.toContain(kata);

    const d = (await siti.get('/api/unit/hasil').expect(200)).body;
    expect(d.keadaan).toBe('belum_terbit');
    expect(d.divisi.nama).toBe('Produksi');
    expect(d.belum.respons).toMatchObject({ selesai: 31, diundang: 40, kategori: 'perlu_perhatian' });
    expect(d.belum.tahap.map((x: { judul: string }) => x.judul)).toEqual(['Pengumpulan ditutup', 'Pemeriksaan tim analis', 'Hasil divisi terbit']);
    expect(d.hasil).toBeNull();

    const l = (await siti.get('/api/hasil/laporan').expect(200)).body;
    expect(l).toMatchObject({ keadaan: 'belum_terbit', varian: 'divisi', dokumen: null, unduhan: [] });
    const p = await irawan.post('/api/hasil/laporan/pdf').expect(409);
    expect(p.body.code).toBe('belum_terbit');

    expect(yuniHome).toBe('/admin/pemantauan');
    expect(sitiHome).toBe('/unit');
  });

  it('tim analis menerbitkan Versi 1.0 (alur API)', async () => {
    await fajar.post('/api/analisis/uji/tinjau').expect(200);
    const sk = await fajar.get('/api/analisis/sifat-kerja').expect(200);
    for (const d of sk.body.divisi as { unitId: string; bisaIsi?: boolean }[]) {
      if (d.bisaIsi) await fajar.put(`/api/analisis/sifat-kerja/${d.unitId}`).send({ nilai: 'saling', alasan: 'Wawancara kepala divisi: rutin menunggu data divisi lain.' }).expect(200);
    }
    const daftar = (await fajar.get('/api/analisis/temuan').expect(200)).body.temuan as { kode: string; status: string }[];
    for (const f of daftar) if (f.status === 'perlu_ditinjau') await fajar.post(`/api/analisis/temuan/${f.kode}/setujui`).send({ catatan: CATATAN }).expect(200);
    const r = await fajar.post('/api/analisis/terbit').send({ sudahPeriksa: true, catatan: 'Versi pertama hasil survei jaringan kerja 2027.' }).expect(200);
    expect(r.body.versi).toBe('1.0');
  }, 240_000);

  it('E7 manajemen: salinan terbit apa adanya, tanpa nama; pengantar disimpan per akun', async () => {
    const [v] = await t.db.select().from(resultVersions).where(and(eq(resultVersions.waveId, t.ids.waveId), eq(resultVersions.version, '1.0')));
    const s = v.snapshot as SalinanTerbit;
    const r = (await irawan.get('/api/hasil').expect(200)).body;
    expect(r.keadaan).toBe('terbit');
    expect(r.versi).toMatchObject({ versi: '1.0', catatan: 'Versi pertama hasil survei jaringan kerja 2027.' });
    expect(r.hasil.respons).toMatchObject({ selesai: 117, diundang: 140, kategori: 'baik' });
    expect(r.hasil.temuan.map((x: { kode: string }) => x.kode)).toEqual(s.pembaca.management.temuan.map((x) => x.kode));
    // Teks temuan sama kata per kata dengan salinan (tanpa dihitung ulang).
    const t0 = s.pembaca.management.temuan[0];
    if (t0) expect(r.hasil.temuan[0]).toMatchObject({ judul: t0.judul, apa: t0.apa, arti: t0.arti, pertanyaan: t0.pertanyaan, statusBukti: t0.statusBukti });
    expect(r.hasil.jaringan).toEqual(s.pembaca.management.tampilan.jaringan);
    expect(r.halamanPdf).toBeGreaterThan(3);
    expect(r.persetujuan).toBeNull();
    tanpaNama(JSON.stringify(r));

    if (t0) {
      const one = (await irawan.get(`/api/hasil/temuan/${t0.kode}`).expect(200)).body;
      expect(one.temuan.judul).toBe(t0.judul);
    }
    await irawan.get('/api/hasil/temuan/T99').expect(404);

    expect(r.pengantarDisembunyikan).toBe(false);
    await irawan.post('/api/hasil/pengantar/sembunyikan').expect(200);
    expect((await irawan.get('/api/hasil').expect(200)).body.pengantarDisembunyikan).toBe(true);
    // Per akun: HR manager tetap melihat pengantar.
    const h = (await yuni.get('/api/hasil').expect(200)).body;
    expect(h.pengantarDisembunyikan).toBe(false);
    expect(h.persetujuan).toEqual({ terdampak: 123, setuju: 101 });
    expect(h.hasil.temuan.map((x: { kode: string }) => x.kode)).toEqual(s.pembaca.hr_manager.temuan.map((x) => x.kode));
    tanpaNama(JSON.stringify(h));
  });

  it('E8 kepala divisi: hanya divisinya (dari sesi), pembanding median, tanpa nama', async () => {
    const [v] = await t.db.select().from(resultVersions).where(and(eq(resultVersions.waveId, t.ids.waveId), eq(resultVersions.version, '1.0')));
    const s = v.snapshot as SalinanTerbit;
    const [produksi] = await t.db.select().from(units).where(and(eq(units.companyId, t.ids.sinarId), eq(units.name, 'Produksi')));
    const r = (await siti.get('/api/unit/hasil').expect(200)).body;
    expect(r.keadaan).toBe('terbit');
    expect(r.divisi.nama).toBe('Produksi');
    expect(r.hasil.respons).toMatchObject({ selesai: 31, diundang: 40, kategori: 'perlu_perhatian', labelKategori: 'Perlu perhatian' });
    expect(r.hasil.jaringan).toEqual(s.pembaca.unit_head[produksi.id].tampilan.jaringan);
    for (const j of r.hasil.jaringan) if (j.divisi) expect(j.divisi.nama).toBe('Produksi');
    const kode = [...r.hasil.temuanSendiri, ...r.hasil.temuanLintas].map((x: { kode: string }) => x.kode).sort();
    expect(kode).toEqual(s.pembaca.unit_head[produksi.id].temuan.map((x) => x.kode).sort());
    tanpaNama(JSON.stringify(r));
    // Angka internal divisi lain tidak dikirim: di luar temuan lintas divisi, nama divisi lain tidak muncul.
    const lain = (await t.db.select().from(units).where(and(eq(units.companyId, t.ids.sinarId), eq(units.kind, 'division')))).filter((u) => u.id !== produksi.id);
    const { temuanLintas: _l, ...tanpaLintas } = r.hasil;
    const teks = JSON.stringify(tanpaLintas);
    for (const u of lain) expect(teks).not.toContain(`"${u.name}"`);

    // Kepala divisi lain melihat divisinya sendiri; query/URL tidak bisa mengganti divisi.
    const budi = await t.login('budi@sinarcontoh.example');
    const b = (await budi.get(`/api/unit/hasil?unitId=${produksi.id}`).expect(200)).body;
    expect(b.divisi.nama).toBe('Operasional');
    expect(b.hasil.respons).toMatchObject({ selesai: 30, diundang: 37 });
  });

  it('beranda setelah terbit: HR manager ke /hasil, kepala divisi ke /unit/hasil, manajemen tetap /hasil', async () => {
    expect((await masuk(t, 'yuni@sinarcontoh.example', 'hr_manager')).home).toBe('/hasil');
    expect((await masuk(t, 'siti@sinarcontoh.example', 'unit_head')).home).toBe('/unit/hasil');
    expect((await masuk(t, 'irawan@sinarcontoh.example', 'management')).home).toBe('/hasil');
    expect((await masuk(t, 'rina@sinarcontoh.example', 'company_admin')).home).toBe('/admin');
  });

  it('E9: isi laporan per peran; PDF per unduhan dengan watermark, tercatat; tanpa nama pegawai', async () => {
    const l = (await irawan.get('/api/hasil/laporan').expect(200)).body;
    expect(l).toMatchObject({ keadaan: 'terbit', varian: 'manajemen', unduhan: [] });
    expect(l.dokumen.bagian.map((b: { id: string }) => b.id)).toEqual(['sampul', 'ringkasan', 'gambaran', 'temuan', 'perbandingan', 'peran', 'diskusi', 'metode', 'uji']);
    expect(l.halaman).toBeGreaterThan(3);
    expect(l.watermark.baris1).toBe('Diunduh oleh Irawan Setiadi · Manajemen perusahaan');
    tanpaNama(JSON.stringify(l.dokumen));

    const mulai = Date.now();
    const p = await unduh(irawan).expect(200);
    const lama = Date.now() - mulai;
    expect(lama).toBeLessThan(10_000);
    expect(p.headers['content-type']).toContain('application/pdf');
    expect(p.headers['content-disposition']).toContain('Laporan-hasil-survei-Versi-1.0.pdf');
    const bytes = p.body as Buffer;
    expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const isi = teksPdf(bytes);
    expect(isi).toContain('Diunduh oleh Irawan Setiadi');
    expect(isi).toContain('Versi 1.0 · Rahasia perusahaan');
    expect(isi).toMatch(/Versi 1\.0 · terbit \d{1,2} \w{3} \d{4} · halaman 1 dari \d+/);
    expect(isi).toContain(`halaman ${l.halaman} dari ${l.halaman}`);
    expect(isi).toContain('Cara memaknai hasil');
    tanpaNama(isi, ['Irawan Setiadi']);

    const dl = await t.db.select().from(reportDownloads).where(eq(reportDownloads.companyId, t.ids.sinarId));
    expect(dl).toHaveLength(1);
    expect(dl[0]).toMatchObject({ role: 'management', fileKind: 'manajemen', pages: l.halaman });
    expect(dl[0].watermark).toContain('Diunduh oleh Irawan Setiadi · Manajemen perusahaan');
    expect(dl[0].watermark).toContain('WIB · Versi 1.0 · Rahasia perusahaan');
    const ev = await t.db.select().from(identityAccessEvents).where(and(eq(identityAccessEvents.companyId, t.ids.sinarId), eq(identityAccessEvents.kind, 'unduh')));
    expect(ev.filter((e) => e.object?.startsWith('laporan:'))).toHaveLength(1);
    const log = await t.db.select().from(auditLogs).where(and(eq(auditLogs.companyId, t.ids.sinarId), eq(auditLogs.action, 'unduh_laporan_pdf')));
    expect(log).toHaveLength(1);
    const riw = (await irawan.get('/api/hasil/laporan/unduhan').expect(200)).body.unduhan;
    expect(riw).toHaveLength(1);
    expect(riw[0]).toMatchObject({ versi: '1.0', berkas: 'PDF manajemen', halaman: l.halaman });
    expect((await irawan.get('/api/hasil').expect(200)).body.unduhTerakhir.versi).toBe('1.0');

    // Kepala divisi: hanya divisinya.
    const ls = (await siti.get('/api/hasil/laporan').expect(200)).body;
    expect(ls.varian).toBe('divisi');
    expect(ls.dokumen.judul).toBe('Laporan Divisi Produksi');
    tanpaNama(JSON.stringify(ls.dokumen));
    const ps = await unduh(siti).expect(200);
    expect(ps.headers['content-disposition']).toContain('Laporan-Divisi-Produksi-Versi-1.0.pdf');
    const isiS = teksPdf(ps.body as Buffer);
    expect(isiS).toContain('Diunduh oleh Siti Rahmawati · Kepala divisi');
    tanpaNama(isiS, ['Siti Rahmawati']);
    const [dS] = await t.db.select().from(reportDownloads).where(eq(reportDownloads.role, 'unit_head'));
    expect(dS).toMatchObject({ fileKind: 'divisi' });
    expect(dS.unitId).toBeTruthy();

    // HR manager: versi manajemen, agregat tanpa nama.
    const ph = await unduh(yuni).expect(200);
    tanpaNama(teksPdf(ph.body as Buffer), ['Yuni Astuti']);
  }, 120_000);

  it('isi PDF disusun dari salinan: watermark lewat fungsi penyusun, tanpa nama untuk manajemen dan kepala divisi', async () => {
    const [v] = await t.db.select().from(resultVersions).where(and(eq(resultVersions.waveId, t.ids.waveId), eq(resultVersions.version, '1.0')));
    const s = v.snapshot as SalinanTerbit;
    const dasar = { perusahaan: 'PT Sinar Contoh', gelombang: { nama: 'Survei jaringan kerja 2027', dibuka: null, ditutup: new Date() }, versi: { versi: '1.0', terbitPada: v.publishedAt, catatan: null }, salinan: s, uji: [], triangulasi: {} };
    const m = susunLaporan({ ...dasar, isi: { jenis: 'perusahaan', pembaca: s.pembaca.management } } as BahanLaporan);
    tanpaNama(JSON.stringify(m));
    for (const d of Object.values(s.pembaca.unit_head)) tanpaNama(JSON.stringify(susunLaporan({ ...dasar, isi: { jenis: 'divisi', pembaca: d } } as BahanLaporan)));
    const wm = teksWatermark({ nama: 'Irawan Setiadi', peran: 'Manajemen perusahaan', pada: new Date('2027-01-27T03:00:00Z'), versi: '1.0' });
    expect(wm.satuBaris).toBe('Diunduh oleh Irawan Setiadi · Manajemen perusahaan · 27 Jan 2027 pukul 10.00 WIB · Versi 1.0 · Rahasia perusahaan');
  });

  it('versi ditarik: hasil disembunyikan dengan waktu dan alasan, PDF tidak bisa diunduh (409), beranda kembali', async () => {
    await fajar.post('/api/analisis/versi/1.0/tarik').send({ alasan: 'Koreksi pemetaan divisi untuk beberapa pegawai.' }).expect(200);
    const r = (await irawan.get('/api/hasil').expect(200)).body;
    expect(r.keadaan).toBe('ditarik');
    expect(r.hasil).toBeNull();
    expect(r.ditarik).toMatchObject({ versi: '1.0', alasan: 'Koreksi pemetaan divisi untuk beberapa pegawai.' });
    expect(r.ditarik.unduhSaya).toBeTruthy();
    const d = (await siti.get('/api/unit/hasil').expect(200)).body;
    expect(d.keadaan).toBe('ditarik');
    const p = await irawan.post('/api/hasil/laporan/pdf').expect(409);
    expect(p.body.code).toBe('versi_ditarik');
    const l = (await irawan.get('/api/hasil/laporan').expect(200)).body;
    expect(l).toMatchObject({ keadaan: 'ditarik', dokumen: null });
    expect(l.unduhan[0]).toMatchObject({ versi: '1.0', ditarik: true });
    expect((await masuk(t, 'yuni@sinarcontoh.example', 'hr_manager')).home).toBe('/admin/pemantauan');
    expect((await masuk(t, 'siti@sinarcontoh.example', 'unit_head')).home).toBe('/unit');

    // Terbit lagi (1.1): pembaca membaca versi baru.
    await fajar.post('/api/analisis/terbit').send({ sudahPeriksa: true }).expect(200);
    const b = (await irawan.get('/api/hasil').expect(200)).body;
    expect(b).toMatchObject({ keadaan: 'terbit', versi: { versi: '1.1' }, ditarik: null });
  }, 240_000);
});
