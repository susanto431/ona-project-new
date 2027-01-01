import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { testApp, type TestApp } from './helpers';
import { analysisPersonRoles, analysisResults, analysisRuns, auditLogs, findings, sessions, units, unitWorkNatures, users, waves } from '../src/db/schema';

type Agent = Awaited<ReturnType<TestApp['login']>>;

/** Kunci hipotesis per kode T untuk seed G2 (kanon §12.5): T1 silo Produksi, T2 Gudang & Logistik–Produksi, T3 Medan, T4 TI, T5 Pemasaran. */
async function kunciKanon(t: TestApp): Promise<Record<string, string>> {
  const u = await t.db.select().from(units).where(eq(units.companyId, t.ids.sinarId));
  const div = (n: string) => u.find((x) => x.kind === 'division' && x.name === n)!.id;
  const gudang = u.find((x) => x.kind === 'department' && x.name === 'Gudang & Logistik')!.id;
  return {
    T1: `silo:informasi:${div('Produksi')}`,
    T2: `sedikit:kolaborasi:${gudang}:${div('Produksi')}`,
    T3: 'cabang:dukungan:Medan',
    T4: `pusat:informasi:${div('Teknologi Informasi')}`,
    T5: `penyaring:informasi:${div('Pemasaran')}`,
  };
}
const kodeKeKunci = (tm: (typeof findings.$inferSelect)[]) =>
  Object.fromEntries(tm.map((f) => [f.code, (f.evidence as { kunciHipotesis: string }).kunciHipotesis]));

/** Fajar Nugroho (tim analis, mitra) di PT Sinar Contoh: verifikasi dua langkah dan syarat dianggap sudah. */
async function analis(t: TestApp): Promise<Agent> {
  const a = await t.login('fajar@mitra-analis.example');
  const [u] = await t.db.select().from(users).where(eq(users.email, 'fajar@mitra-analis.example'));
  await t.db.update(sessions).set({ mfaPassed: true }).where(eq(sessions.userId, u.id));
  await t.db.update(users).set({ termsAcceptedAt: new Date(), termsAcceptedVersion: 'v1.0 · 23 Des 2026' }).where(eq(users.id, u.id));
  await a.post('/api/auth/select').send({ companyId: t.ids.sinarId, role: 'analyst' }).expect(200);
  return a;
}

describe('Layanan analisis G2 · E1 Ruang analisis, E2 Uji kualitas, E3 Sifat kerja', () => {
  let t: TestApp;
  let fajar: Agent;
  let lamaMs = 0;

  beforeAll(async () => {
    t = await testApp({ skenario: 'g2' });
    fajar = await analis(t);
  }, 240_000);
  afterAll(async () => t?.close());

  it('beranda tim analis menjadi Ruang analisis setelah pengumpulan ditutup', async () => {
    const me = await fajar.get('/api/auth/me').expect(200);
    expect(me.body.home).toBe('/analisis');
  });

  it('sebelum dijalankan: ruang analisis berkeadaan belum_dijalankan, uji kosong', async () => {
    const r = await fajar.get('/api/analisis/ruang').expect(200);
    expect(r.body.keadaan).toBe('belum_dijalankan');
    const u = await fajar.get('/api/analisis/uji').expect(200);
    expect(u.body.keadaan).toBe('belum_dijalankan');
  });

  it('jalankan analisis pada seed G2: run, angka agregat, peran per orang, dan draf temuan tersimpan', async () => {
    const t0 = Date.now();
    const r = await fajar.post('/api/analisis/jalankan').expect(200);
    lamaMs = r.body.lamaMs;
    console.info(`[analisis] mesin ${r.body.lamaMs} ms; permintaan penuh ${Date.now() - t0} ms; temuan baru ${r.body.temuanBaru}`);
    expect(r.body.temuanBaru).toBeGreaterThan(0);
    const [run] = await t.db.select().from(analysisRuns).where(eq(analysisRuns.id, r.body.runId));
    expect(run.status).toBe('selesai');
    expect(run.companyId).toBe(t.ids.sinarId);
    expect(run.counts).toMatchObject({ diundang: 140, selesai: 117, sebagian: 6, belumMulai: 17 });
    expect(run.qualityTests).toHaveLength(11);
    expect(run.limitationText).toContain('23 dari 140 pegawai (16,4%)');
    const hasil = await t.db.select().from(analysisResults).where(eq(analysisResults.runId, run.id));
    expect(hasil.some((h) => h.scope === 'organisasi' && h.network === 'informasi')).toBe(true);
    expect(hasil.some((h) => h.scope === 'divisi')).toBe(true);
    // Angka agregat tanpa id orang.
    const peranRows = await t.db.select().from(analysisPersonRoles).where(eq(analysisPersonRoles.runId, run.id));
    expect(peranRows.length).toBeGreaterThan(140);
    const idOrang = new Set(peranRows.map((p) => p.employeeId));
    for (const h of hasil) for (const id of idOrang) expect(JSON.stringify(h.metrics)).not.toContain(id);
    const tm = await t.db.select().from(findings).where(eq(findings.waveId, t.ids.waveId));
    expect(tm.length).toBe(r.body.temuanBaru);
    // Kode T mengikuti urutan kanon §12.5.
    expect(kodeKeKunci(tm)).toEqual(await kunciKanon(t));
    for (const f of tm) {
      expect(f.status).toBe('perlu_ditinjau');
      for (const id of idOrang) expect(JSON.stringify([f.content, f.evidence])).not.toContain(id);
    }
    // Produksi berpotensi silo di Berbagi informasi (arah pola kanon §12.4).
    const [prod] = await t.db.select().from(units).where(and(eq(units.companyId, t.ids.sinarId), eq(units.name, 'Produksi'), eq(units.kind, 'division')));
    const silo = tm.find((f) => (f.evidence as { kunciHipotesis: string }).kunciHipotesis === `silo:informasi:${prod.id}`);
    // Seed G2 memenuhi 3 dari 3 cara uji, jadi labelnya "berpotensi silo" (kanon §12.4 T1, keyakinan Tinggi).
    // Judul memakai istilah awam dokumen SPO (keputusan PO 1 Jan 2027).
    expect(silo?.content.judul).toBe('Produksi cenderung tertutup ke luar kelompoknya di Berbagi informasi');
    expect(silo?.confidence).toBe('tinggi');
    expect(silo?.audience).toEqual(['management', 'hr_manager', `unit_head:${prod.id}`]);
    const [log] = await t.db.select().from(auditLogs).where(and(eq(auditLogs.companyId, t.ids.sinarId), eq(auditLogs.action, 'uji_metrik_dijalankan')));
    expect(log.actorLabel).toBe('Fajar Nugroho');
  }, 240_000);

  it('idempoten: jalankan ulang tidak menggandakan temuan; hasil sama', async () => {
    const sebelum = await t.db.select().from(findings).where(eq(findings.waveId, t.ids.waveId));
    const r = await fajar.post('/api/analisis/uji/jalankan-ulang').expect(200);
    expect(r.body.statusBerubah).toBe(false);
    expect(r.body.temuanBaru).toBe(0);
    const sesudah = await t.db.select().from(findings).where(eq(findings.waveId, t.ids.waveId));
    expect(sesudah.map((f) => f.code).sort()).toEqual(sebelum.map((f) => f.code).sort());
    expect(kodeKeKunci(sesudah)).toEqual(await kunciKanon(t));
    // Peran per orang hanya untuk run terbaru.
    const peran = await t.db.select({ runId: analysisPersonRoles.runId }).from(analysisPersonRoles).where(eq(analysisPersonRoles.waveId, t.ids.waveId));
    expect(new Set(peran.map((p) => p.runId))).toEqual(new Set([r.body.runId]));
    const [log] = await t.db.select().from(auditLogs).where(and(eq(auditLogs.companyId, t.ids.sinarId), eq(auditLogs.action, 'jalankan_ulang_uji')));
    expect(log).toBeDefined();
  }, 240_000);

  it('E2 mengembalikan 11 uji dengan status, batas, dan teks keterbatasan', async () => {
    const r = await fajar.get('/api/analisis/uji').expect(200);
    expect(r.body.keadaan).toBe('siap');
    expect(r.body.uji).toHaveLength(11);
    expect(r.body.uji.map((u: { no: number }) => u.no)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    const u1 = r.body.uji[0];
    expect(u1).toMatchObject({ nama: 'Tingkat respons', status: 'lolos', statusLabel: 'Lolos', kategori: 'baik', batas: '< 80% total atau < 70% per divisi' });
    expect(u1.hasil).toContain('83,6% total');
    expect(r.body.uji[5]).toMatchObject({ no: 6, status: 'info', kategori: null });
    expect(r.body.uji[9]).toMatchObject({ no: 10, status: 'belum' });
    const { lolos, perluPerhatian, informasi, gagal, belum } = r.body.rekap;
    expect(lolos + perluPerhatian + informasi + gagal + belum).toBe(11);
    expect(r.body.kartu.informasi.kategori).toBeNull();
    expect(r.body.keterbatasan).toContain('23 dari 140');
    expect(r.body.catatanAnalisis).toMatchObject({ belumSelesai: 23, sebagian: 6, belumMulai: 17, tidakIkut: 0 });
  });

  it('E2: tandai sudah ditinjau (langkah 1) lalu catat uji tampang memicu hitung ulang', async () => {
    const r = await fajar.post('/api/analisis/uji/tinjau').expect(200);
    expect(r.body.ditinjau.oleh).toBe('Fajar Nugroho');
    await fajar.patch('/api/analisis/uji/10').send({ jumlahInforman: 3, mengenali: 5 }).expect(400);
    const c = await fajar.patch('/api/analisis/uji/10').send({ jumlahInforman: 3, mengenali: 2, informan: 'kepala divisi Produksi, Operasional, TI', catatan: 'Dicatat setelah wawancara.' }).expect(200);
    expect(c.body.dihitungUlang).toBe(true);
    const u = await fajar.get('/api/analisis/uji').expect(200);
    const u10 = u.body.uji.find((x: { no: number }) => x.no === 10);
    expect(u10.status).toBe('lolos');
    expect(u10.hasil).toBe('2 dari 3 informan (kepala divisi Produksi, Operasional, TI) mengenali pola utama');
    expect(u10.catatan).toBe('Dicatat setelah wawancara.');
    const logs = await t.db.select().from(auditLogs).where(and(eq(auditLogs.companyId, t.ids.sinarId), eq(auditLogs.action, 'catat_uji_tampang')));
    expect(logs).toHaveLength(1);
  }, 240_000);

  it('E1: lima langkah, kartu berwarna hanya tingkat respons, siapa yang bisa melihat', async () => {
    const r = await fajar.get('/api/analisis/ruang').expect(200);
    expect(r.body.keadaan).toBe('siap');
    expect(r.body.langkah.map((s: { n: number }) => s.n)).toEqual([1, 2, 3, 4, 5]);
    expect(r.body.kartu.respons).toMatchObject({ selesai: 117, diundang: 140, kategori: 'baik', label: 'Baik' });
    expect(r.body.langkah[1]).toMatchObject({ status: 'berjalan', aksi: 'Isi sifat kerja Keuangan' });
    expect(r.body.langkah[4].status).toBe('terkunci');
    expect(r.body.siapa.find((s: { peran: string }) => s.peran === 'Admin perusahaan').melihat).toBe('Tidak melihat hasil');
    expect(r.body.aktivitas.length).toBeGreaterThan(0);
  });

  it('E3: Keuangan belum dikonfirmasi; isi sebagai analis tercatat; revisi tercatat dengan nilai lama, baru, alasan', async () => {
    const d = await fajar.get('/api/analisis/sifat-kerja').expect(200);
    const keu = d.body.divisi.find((x: { nama: string }) => x.nama === 'Keuangan');
    const sdm = d.body.divisi.find((x: { nama: string }) => x.nama === 'SDM');
    const prod = d.body.divisi.find((x: { nama: string }) => x.nama === 'Produksi');
    expect(keu).toMatchObject({ status: 'belum_dikonfirmasi', bisaIsi: true });
    expect(sdm).toMatchObject({ status: 'dikoreksi_kepala', berlaku: { nilai: 'saling', sumber: 'kepala' } });
    expect(d.body.kartu).toMatchObject({ dikonfirmasi: 5, total: 6 });
    expect(d.body.lengkap).toBe(false);

    const salah = await fajar.put(`/api/analisis/sifat-kerja/${keu.unitId}`).send({ nilai: 'saling', alasan: 'pendek' }).expect(400);
    expect(salah.body.fields.alasan).toBe('Tulis alasan minimal 10 karakter.');
    await fajar.put(`/api/analisis/sifat-kerja/${keu.unitId}`).send({ nilai: 'tidak_tahu', alasan: 'Alasan cukup panjang.' }).expect(400);

    const isi = await fajar.put(`/api/analisis/sifat-kerja/${keu.unitId}`).send({ nilai: 'saling', alasan: 'Wawancara kepala divisi 22 Jan: rutin menunggu data dari divisi lain.' }).expect(200);
    expect(isi.body).toMatchObject({ jenis: 'isi', dihitungUlang: true });
    const [row] = await t.db.select().from(unitWorkNatures).where(and(eq(unitWorkNatures.waveId, t.ids.waveId), eq(unitWorkNatures.unitId, keu.unitId)));
    expect(row).toMatchObject({ analystKind: 'isi', analystValue: 'saling' });

    // Revisi Produksi ke "mandiri" melepas label silo.
    await fajar.put(`/api/analisis/sifat-kerja/${prod.unitId}`).send({ nilai: 'saling', alasan: 'Sama dengan sekarang, harus ditolak.' }).expect(400);
    const rev = await fajar.put(`/api/analisis/sifat-kerja/${prod.unitId}`).send({ nilai: 'mandiri', alasan: 'Wawancara 21 Jan: kerja lini sepenuhnya internal.' }).expect(200);
    expect(rev.body.jenis).toBe('revisi');
    expect(prod.label?.labelSilo).toBe(true);
    expect(rev.body.dampak).toContain('dilepas');

    const logs = await t.db.select().from(auditLogs).where(and(eq(auditLogs.companyId, t.ids.sinarId), eq(auditLogs.action, 'revisi_sifat_kerja')));
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ actorLabel: 'Fajar Nugroho', objectId: prod.unitId });
    expect(logs[0].oldValue).toMatchObject({ nilai: 'saling', sumber: 'kepala' });
    expect(logs[0].newValue).toMatchObject({ divisi: 'Produksi', nilai: 'mandiri', alasan: 'Wawancara 21 Jan: kerja lini sepenuhnya internal.' });
    const isiLog = await t.db.select().from(auditLogs).where(and(eq(auditLogs.companyId, t.ids.sinarId), eq(auditLogs.action, 'isi_sifat_kerja_analis')));
    expect(isiLog).toHaveLength(1);
    const hitung = await t.db.select().from(auditLogs).where(and(eq(auditLogs.companyId, t.ids.sinarId), eq(auditLogs.action, 'hitung_ulang_label')));
    expect(hitung).toHaveLength(2);
    expect(hitung.every((h) => h.actorLabel === 'Sistem')).toBe(true);

    const d2 = await fajar.get('/api/analisis/sifat-kerja').expect(200);
    expect(d2.body.lengkap).toBe(true);
    expect(d2.body.divisi.find((x: { nama: string }) => x.nama === 'Produksi')).toMatchObject({ status: 'direvisi_analis', bisaRevisi: true });
    expect(d2.body.divisi.find((x: { nama: string }) => x.nama === 'Produksi').label.labelSilo).toBe(false);
  }, 240_000);

  it('peran lain ditolak', async () => {
    for (const email of ['rina@sinarcontoh.example', 'irawan@sinarcontoh.example', 'siti@sinarcontoh.example']) {
      const a = await t.login(email);
      await a.get('/api/analisis/ruang').expect(403);
      await a.get('/api/analisis/uji').expect(403);
      await a.get('/api/analisis/sifat-kerja').expect(403);
      await a.post('/api/analisis/jalankan').expect(403);
    }
    await t.agent().get('/api/analisis/ruang').expect(401);
  });

  it('gelombang belum ditutup ditolak', async () => {
    await t.db.update(waves).set({ status: 'running', endsAt: new Date(Date.now() + 86400_000) }).where(eq(waves.id, t.ids.waveId));
    try {
      const r = await fajar.post('/api/analisis/jalankan').expect(409);
      expect(r.body.code).toBe('gelombang_belum_ditutup');
      const keu = (await t.db.select().from(units).where(and(eq(units.companyId, t.ids.sinarId), eq(units.name, 'Keuangan'))))[0];
      await fajar.put(`/api/analisis/sifat-kerja/${keu.id}`).send({ nilai: 'mandiri', alasan: 'Alasan cukup panjang.' }).expect(409);
      expect((await fajar.get('/api/analisis/ruang').expect(200)).body.keadaan).toBe('belum_ditutup');
    } finally {
      await t.db.update(waves).set({ status: 'closed' }).where(eq(waves.id, t.ids.waveId));
    }
  });

  it('lama hitung mesin untuk seed G2 tercatat', () => {
    expect(lamaMs).toBeGreaterThan(0);
  });
});

describe('Layanan analisis G2 · penomoran T idempoten, draf baru mengikuti urutan kanon', () => {
  let t: TestApp;
  let fajar: Agent;

  beforeAll(async () => {
    t = await testApp({ skenario: 'g2' });
    fajar = await analis(t);
  }, 240_000);
  afterAll(async () => t?.close());

  it('kode lama tetap untuk kunci yang sama; draf yang muncul lagi diberi nomor berikutnya menurut urutan kanon', async () => {
    await fajar.post('/api/analisis/jalankan').expect(200);
    const kanon = await kunciKanon(t);
    // T4 dan T2 dihapus (seolah belum pernah ada). Saat dihitung ulang keduanya draf baru: T2 (Perlu perhatian, Sedang)
    // tetap lebih dulu dari T4 (netral, Tinggi), jadi menjadi T6 dan T7. T1, T3, T5 tidak berubah.
    for (const kode of ['T4', 'T2']) await t.db.delete(findings).where(and(eq(findings.waveId, t.ids.waveId), eq(findings.code, kode)));
    const r = await fajar.post('/api/analisis/uji/jalankan-ulang').expect(200);
    expect(r.body.temuanBaru).toBe(2);
    const tm = await t.db.select().from(findings).where(eq(findings.waveId, t.ids.waveId));
    expect(kodeKeKunci(tm)).toEqual({ T1: kanon.T1, T3: kanon.T3, T5: kanon.T5, T6: kanon.T2, T7: kanon.T4 });
  }, 240_000);
});
