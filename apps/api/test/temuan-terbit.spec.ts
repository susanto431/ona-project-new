import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, inArray } from 'drizzle-orm';
import { testApp, type TestApp } from './helpers';
import { auditLogs, employees, findings, noticeDeliveries, outbox, resultVersions, sessions, users } from '../src/db/schema';
import { versiBerlaku } from '../src/modules/analisis/terbit.service';
import type { SalinanTerbit } from '../src/modules/analisis/salinan-terbit';

type Agent = Awaited<ReturnType<TestApp['login']>>;
type TemuanRingkas = { kode: string; status: string; perluCatatan?: boolean };

/** Fajar Nugroho (tim analis) di PT Sinar Contoh: verifikasi dua langkah dan syarat dianggap sudah. */
async function analis(t: TestApp): Promise<{ a: Agent; userId: string }> {
  const a = await t.login('fajar@mitra-analis.example');
  const [u] = await t.db.select().from(users).where(eq(users.email, 'fajar@mitra-analis.example'));
  await t.db.update(sessions).set({ mfaPassed: true }).where(eq(sessions.userId, u.id));
  await t.db.update(users).set({ termsAcceptedAt: new Date(), termsAcceptedVersion: 'v1.0 · 23 Des 2026' }).where(eq(users.id, u.id));
  await a.post('/api/auth/select').send({ companyId: t.ids.sinarId, role: 'analyst' }).expect(200);
  return { a, userId: u.id };
}

const CATATAN = 'Sudah dicek dengan wawancara kepala divisi.';

/**
 * E4 Peta pola, E5 Validasi temuan, E6 Terbitkan. Tes tidak bergantung pada kode/temuan tertentu dari data contoh
 * (data contoh sedang dikalibrasi): temuan dipilih dari apa pun yang dibuat mesin.
 */
describe('E4–E6 · peta pola, validasi temuan, terbitkan', () => {
  let t: TestApp;
  let fajar: Agent;
  let fajarId: string;
  let daftar: TemuanRingkas[] = [];

  beforeAll(async () => {
    t = await testApp({ skenario: 'g2' });
    ({ a: fajar, userId: fajarId } = await analis(t));
    await fajar.post('/api/analisis/jalankan').expect(200);
  }, 240_000);
  afterAll(async () => t?.close());

  it('peran lain ditolak di semua layar E4–E6', async () => {
    for (const email of ['rina@sinarcontoh.example', 'irawan@sinarcontoh.example', 'siti@sinarcontoh.example']) {
      const a = await t.login(email);
      await a.get('/api/analisis/jaringan').expect(403);
      await a.get('/api/analisis/temuan').expect(403);
      await a.get('/api/analisis/terbit').expect(403);
      await a.post('/api/analisis/terbit').send({ sudahPeriksa: true }).expect(403);
      await a.post('/api/analisis/temuan/T1/setujui').send({}).expect(403);
    }
    await t.agent().get('/api/analisis/terbit').expect(401);
  });

  it('E4: angka jaringan tanpa identitas; peta bernama perlu kode verifikasi dan keperluan, tercatat', async () => {
    const r = await fajar.get('/api/analisis/jaringan').expect(200);
    expect(r.body.keadaan).toBe('siap');
    expect(r.body.jaringan.length).toBeGreaterThan(0);
    const j = r.body.jaringan[0];
    expect(j.titik).toBeGreaterThan(0);
    expect(j.divisi.length).toBeGreaterThan(0);
    // Temuan QA 9: baris Total sebaran peran = jumlah kolom per divisi (peran utama, satu orang dihitung sekali).
    type Kol = 'sentral' | 'penjembatan' | 'perantara' | 'pinggiran';
    for (const x of r.body.jaringan as { peran: Record<Kol, number>; divisi: { peran: Record<Kol, number> }[] }[]) {
      for (const k of ['sentral', 'penjembatan', 'perantara', 'pinggiran'] as Kol[]) expect(x.peran[k]).toBe(x.divisi.reduce((a, d) => a + d.peran[k], 0));
    }
    const pegawai = await t.db.select({ id: employees.id, nama: employees.name }).from(employees).where(eq(employees.companyId, t.ids.sinarId));
    const isi = JSON.stringify(r.body.jaringan);
    for (const p of pegawai) expect(isi).not.toContain(p.id);

    // Tanpa kode verifikasi baru → 403 perlu_verifikasi_ulang.
    const v = await fajar.get(`/api/analisis/jaringan/peta?jaringan=${j.kunci}`).expect(403);
    expect(v.body.code).toBe('perlu_verifikasi_ulang');
    await t.db.update(sessions).set({ identityVerifiedAt: new Date(), identityUsedAt: new Date() }).where(eq(sessions.userId, fajarId));
    // Sudah terverifikasi, tetapi keperluan belum dipilih.
    const k = await fajar.get(`/api/analisis/jaringan/peta?jaringan=${j.kunci}`).expect(403);
    expect(k.body.code).toBe('perlu_keperluan');
    const salah = await fajar.post('/api/analisis/jaringan/peta/buka').send({ keperluan: 'iseng' }).expect(400);
    expect(salah.body.fields.keperluan).toBe('Pilih keperluan membuka peta.');
    await fajar.post('/api/analisis/jaringan/peta/buka').send({ keperluan: 'validasi_temuan' }).expect(200);
    const p = await fajar.get(`/api/analisis/jaringan/peta?jaringan=${j.kunci}`).expect(200);
    expect(p.body.orang.length).toBeGreaterThan(0);
    expect(p.body.orang[0].nama).toBeTruthy();
    expect(Array.isArray(p.body.garis)).toBe(true);
    const log = await t.db.select().from(auditLogs).where(and(eq(auditLogs.companyId, t.ids.sinarId), eq(auditLogs.action, 'buka_peta_identitas')));
    expect(log).toHaveLength(1);
    await fajar.post('/api/analisis/jaringan/peta/kunci').expect(200);
    await fajar.get(`/api/analisis/jaringan/peta?jaringan=${j.kunci}`).expect(403);
  }, 120_000);

  it('E6 sebelum siap: daftar periksa menahan terbit', async () => {
    const s = await fajar.get('/api/analisis/terbit').expect(200);
    expect(s.body.keadaan).toBe('siap');
    expect(s.body.siap).toBe(false);
    expect(s.body.langkah).toHaveLength(4);
    expect(s.body.berikut).toBe('1.0');
    const r = await fajar.post('/api/analisis/terbit').send({ sudahPeriksa: true }).expect(409);
    expect(r.body.code).toBe('belum_siap_terbit');
    // Langkah 1 dan 2 diselesaikan lebih dulu: isi sifat kerja menghitung ulang label dan bisa membuka lagi temuan.
    await fajar.post('/api/analisis/uji/tinjau').expect(200);
    const sk = await fajar.get('/api/analisis/sifat-kerja').expect(200);
    for (const d of sk.body.divisi as { unitId: string; bisaIsi?: boolean }[]) {
      if (d.bisaIsi) await fajar.put(`/api/analisis/sifat-kerja/${d.unitId}`).send({ nilai: 'saling', alasan: 'Wawancara kepala divisi: rutin menunggu data divisi lain.' }).expect(200);
    }
    const s2 = await fajar.get('/api/analisis/terbit').expect(200);
    expect(s2.body.langkah[0].selesai).toBe(true);
    expect(s2.body.langkah[1].selesai).toBe(true);
    expect(s2.body.langkah[3].selesai).toBe(false);
  }, 240_000);

  it('E5: daftar dan rincian hipotesis awal; tolak wajib alasan; setujui mengubah status', async () => {
    const r = await fajar.get('/api/analisis/temuan').expect(200);
    daftar = r.body.temuan;
    expect(daftar.length).toBeGreaterThanOrEqual(2);
    expect(daftar.every((f) => f.status === 'perlu_ditinjau')).toBe(true);

    const [a, b] = daftar;
    const d = await fajar.get(`/api/analisis/temuan/${a.kode}`).expect(200);
    expect(d.body.kode).toBe(a.kode);
    await fajar.get('/api/analisis/temuan/T999').expect(404);

    const tanpa = await fajar.post(`/api/analisis/temuan/${b.kode}/tolak`).send({ alasan: 'pendek' }).expect(400);
    expect(tanpa.body.fields.alasan).toBe('Tulis alasan minimal 10 karakter agar pembaca riwayat paham kenapa temuan ditolak.');
    await fajar.post(`/api/analisis/temuan/${b.kode}/tolak`).send({ alasan: 'Pola ini terjadi karena reorganisasi bulan lalu.' }).expect(200);
    await fajar.post(`/api/analisis/temuan/${a.kode}/setujui`).send({ catatan: CATATAN }).expect(200);
    // Sudah diputuskan → tidak bisa diputuskan lagi tanpa "buka lagi".
    await fajar.post(`/api/analisis/temuan/${a.kode}/setujui`).send({ catatan: CATATAN }).expect(409);

    const rows = await t.db.select().from(findings).where(and(eq(findings.waveId, t.ids.waveId), inArray(findings.code, [a.kode, b.kode])));
    expect(rows.find((f) => f.code === a.kode)).toMatchObject({ status: 'disetujui', decidedBy: fajarId });
    expect(rows.find((f) => f.code === b.kode)).toMatchObject({ status: 'ditolak' });
    const logs = await t.db.select().from(auditLogs).where(and(eq(auditLogs.companyId, t.ids.sinarId), inArray(auditLogs.action, ['setujui_temuan', 'tolak_temuan'])));
    expect(logs).toHaveLength(2);
  }, 120_000);

  it('E5: ubah teks menolak nama orang; turunkan keyakinan hanya ke bawah', async () => {
    const c = daftar[2] ?? daftar[0];
    if (c === daftar[0]) await fajar.post(`/api/analisis/temuan/${c.kode}/buka-lagi`).expect(200);
    const [orang] = await t.db.select({ nama: employees.name }).from(employees).where(eq(employees.companyId, t.ids.sinarId)).limit(1);
    const isi = {
      judul: 'Koordinasi lintas divisi perlu diperkuat',
      arti: `Pola ini mungkin karena ${orang.nama} memegang banyak koordinasi.`,
      pertanyaan1: 'Siapa yang biasanya menjadi penghubung?',
      pertanyaan2: 'Apa yang terjadi saat penghubung itu cuti?',
    };
    const bernama = await fajar.patch(`/api/analisis/temuan/${c.kode}`).send(isi).expect(400);
    expect(bernama.body.fields.arti).toBeTruthy();
    const kurang = await fajar.patch(`/api/analisis/temuan/${c.kode}`).send({ ...isi, arti: 'pendek', pertanyaan2: '' }).expect(400);
    expect(kurang.body.fields.arti).toBe('Tulis kemungkinan arti minimal 20 karakter.');
    expect(kurang.body.fields.pertanyaan2).toBe('Isi pertanyaan 2. Setiap temuan butuh minimal 2 pertanyaan.');
    await fajar.patch(`/api/analisis/temuan/${c.kode}`).send({ ...isi, arti: 'Pola ini mungkin karena satu orang memegang banyak koordinasi.' }).expect(200);

    const d = await fajar.get(`/api/analisis/temuan/${c.kode}`).expect(200);
    const kyk: string | null = d.body.keyakinan?.tingkat ?? null;
    if (kyk === 'tinggi' || kyk === 'sedang') {
      await fajar.post(`/api/analisis/temuan/${c.kode}/keyakinan`).send({ keyakinan: kyk === 'tinggi' ? 'sedang' : 'rendah', alasan: 'Wawancara belum menguatkan pola ini.' }).expect(200);
      const naik = await fajar.post(`/api/analisis/temuan/${c.kode}/keyakinan`).send({ keyakinan: kyk === 'tinggi' ? 'sedang' : 'rendah', alasan: 'Wawancara belum menguatkan pola ini.' }).expect(400);
      expect(naik.body.fields.keyakinan).toContain('hanya bisa diturunkan');
      const lihat = await fajar.get(`/api/analisis/temuan/${c.kode}`).expect(200);
      expect(lihat.body.keyakinan.tingkat).toBe(kyk === 'tinggi' ? 'sedang' : 'rendah');
    }
    await fajar.post(`/api/analisis/temuan/${c.kode}/keyakinan`).send({ keyakinan: 'rendah', alasan: 'x' }).expect(400);
  }, 120_000);

  it('E6: terbitkan 1.0 hanya membawa temuan disetujui; salinan per pembaca tanpa identitas; email sekali per orang', async () => {
    // Putuskan semua sisa: setujui (catatan selalu diisi agar temuan yang wajib catatan juga lolos).
    const sisa = (await fajar.get('/api/analisis/temuan').expect(200)).body.temuan as TemuanRingkas[];
    for (const f of sisa) if (f.status === 'perlu_ditinjau') await fajar.post(`/api/analisis/temuan/${f.kode}/setujui`).send({ catatan: CATATAN }).expect(200);
    const s = await fajar.get('/api/analisis/terbit').expect(200);
    expect(s.body.siap).toBe(true);
    expect(s.body.penerima.length).toBeGreaterThan(0);

    // Pratinjau per peran dari server.
    const pm = await fajar.get('/api/analisis/terbit/pratinjau?peran=management').expect(200);
    expect(pm.body.isi).toBeTruthy();
    const pa = await fajar.get('/api/analisis/terbit/pratinjau?peran=company_admin').expect(200);
    expect(pa.body.tidakMelihatHasil).toBe(true);
    await fajar.get('/api/analisis/terbit/pratinjau?peran=participant').expect(400);

    const ack = await fajar.post('/api/analisis/terbit').send({}).expect(400);
    expect(ack.body.fields.sudahPeriksa).toBe('Centang pernyataan ini untuk menerbitkan. Pratinjau ada di kartu "Pratinjau sesuai peran".');
    const r = await fajar.post('/api/analisis/terbit').send({ sudahPeriksa: true, catatan: 'Versi pertama setelah validasi.' }).expect(200);
    expect(r.body.versi).toBe('1.0');

    const rows = await t.db.select().from(resultVersions).where(eq(resultVersions.waveId, t.ids.waveId));
    expect(rows.filter((v) => v.status === 'draf')).toHaveLength(0);
    const v = rows.find((x) => x.version === '1.0')!;
    expect(v).toMatchObject({ status: 'terbit', publishedBy: fajarId, note: 'Versi pertama setelah validasi.' });
    const salinan = v.snapshot as SalinanTerbit;
    expect(salinan.format).toBe('salinan-terbit/2');
    // Gelombang pertama (bukan ukur ulang): tanpa uji perubahan.
    expect(salinan.perubahan).toBeNull();
    expect(salinan.pembaca.management.perubahan).toBeNull();
    const disetujui = (await t.db.select().from(findings).where(eq(findings.waveId, t.ids.waveId))).filter((f) => f.status === 'disetujui').map((f) => f.code);
    const ditolak = (await t.db.select().from(findings).where(eq(findings.waveId, t.ids.waveId))).filter((f) => f.status === 'ditolak').map((f) => f.code);
    expect(salinan.temuanTerbit.map((x) => x.kode).sort()).toEqual([...disetujui].sort());
    expect(ditolak.length).toBeGreaterThan(0);
    const kodeTerbitPembaca = new Set([
      ...salinan.pembaca.management.temuan.map((x) => x.kode),
      ...salinan.pembaca.hr_manager.temuan.map((x) => x.kode),
      ...Object.values(salinan.pembaca.unit_head).flatMap((d) => d.temuan.map((x) => x.kode)),
    ]);
    for (const k of ditolak) expect(kodeTerbitPembaca.has(k)).toBe(false);

    // Tanpa identitas: tidak ada id pegawai, kode pegawai, atau nama lengkap di salinan pembaca.
    const pegawai = await t.db.select({ id: employees.id, kode: employees.code, nama: employees.name }).from(employees).where(eq(employees.companyId, t.ids.sinarId));
    const teks = JSON.stringify(salinan.pembaca);
    for (const p of pegawai) {
      expect(teks).not.toContain(p.id);
      if (p.kode && p.kode.length >= 4) expect(teks).not.toContain(p.kode);
      if (p.nama.includes(' ')) expect(teks).not.toContain(p.nama);
    }

    // Email: satu per orang, tercatat di notice_deliveries.
    const kirim = await t.db.select().from(noticeDeliveries).where(and(eq(noticeDeliveries.refId, v.id), eq(noticeDeliveries.kind, 'terbit')));
    expect(kirim.length).toBe(s.body.penerima.length);
    expect(new Set(kirim.map((k) => k.userId)).size).toBe(kirim.length);
    expect(kirim.every((k) => k.status === 'terkirim')).toBe(true);
    const surat = await t.db.select().from(outbox).where(eq(outbox.companyId, t.ids.sinarId));
    const terbit = surat.filter((m) => m.subject.includes('sudah terbit (Versi 1.0)'));
    expect(terbit).toHaveLength(kirim.length);
    expect(new Set(terbit.map((m) => m.to)).size).toBe(terbit.length);
    const admin = terbit.find((m) => m.to === 'rina@sinarcontoh.example');
    if (admin) expect(admin.text).toContain('Anda tidak perlu melakukan apa pun.');

    expect((await versiBerlaku(t.db, t.ids.sinarId, t.ids.waveId))?.version).toBe('1.0');
    const log = await t.db.select().from(auditLogs).where(and(eq(auditLogs.companyId, t.ids.sinarId), eq(auditLogs.action, 'terbitkan_versi')));
    expect(log).toHaveLength(1);

    // Tanpa perubahan, tidak ada versi baru.
    const lagi = await fajar.post('/api/analisis/terbit').send({ sudahPeriksa: true }).expect(409);
    expect(lagi.body.code).toBe('tidak_ada_perubahan');
    const st = await fajar.get('/api/analisis/terbit').expect(200);
    expect(st.body.berlaku.versi).toBe('1.0');
    expect(st.body.adaPerubahan).toBe(false);
  }, 240_000);

  it('E6: tarik versi wajib alasan; pembaca tidak melihat versi ditarik; email tarik sekali per orang', async () => {
    const pendek = await fajar.post('/api/analisis/versi/1.0/tarik').send({ alasan: 'salah' }).expect(400);
    expect(pendek.body.fields.alasan).toBe('Tulis alasan minimal 10 karakter. Alasan ini dikirim ke pembaca.');
    const r = await fajar.post('/api/analisis/versi/1.0/tarik').send({ alasan: 'Ada angka divisi yang keliru dihitung.' }).expect(200);
    expect(r.body.versiBerlaku).toBeNull();
    await fajar.post('/api/analisis/versi/1.0/tarik').send({ alasan: 'Ada angka divisi yang keliru dihitung.' }).expect(409);
    await fajar.post('/api/analisis/versi/9.9/tarik').send({ alasan: 'Ada angka divisi yang keliru dihitung.' }).expect(404);

    expect(await versiBerlaku(t.db, t.ids.sinarId, t.ids.waveId)).toBeNull();
    const [v] = await t.db.select().from(resultVersions).where(and(eq(resultVersions.waveId, t.ids.waveId), eq(resultVersions.version, '1.0')));
    expect(v).toMatchObject({ status: 'ditarik', withdrawnBy: fajarId, withdrawReason: 'Ada angka divisi yang keliru dihitung.' });
    const kirim = await t.db.select().from(noticeDeliveries).where(and(eq(noticeDeliveries.refId, v.id), eq(noticeDeliveries.kind, 'tarik_versi')));
    expect(kirim.length).toBeGreaterThan(0);
    expect(new Set(kirim.map((k) => k.userId)).size).toBe(kirim.length);
    expect(kirim.some((k) => k.role === 'company_admin')).toBe(false);
    const surat = (await t.db.select().from(outbox).where(eq(outbox.companyId, t.ids.sinarId))).filter((m) => m.subject.includes('Versi 1.0 hasil'));
    expect(surat).toHaveLength(kirim.length);
    expect(surat[0].text).toContain('Ada angka divisi yang keliru dihitung.');

    // Terbit lagi setelah ditarik menjadi 1.1 (nomor tidak dipakai ulang).
    const baru = await fajar.post('/api/analisis/terbit').send({ sudahPeriksa: true }).expect(200);
    expect(baru.body.versi).toBe('1.1');
    expect((await versiBerlaku(t.db, t.ids.sinarId, t.ids.waveId))?.version).toBe('1.1');
    const st = await fajar.get('/api/analisis/terbit').expect(200);
    expect(st.body.versi.map((x: { versi: string; status: string }) => `${x.versi}:${x.status}`)).toEqual(['1.1:terbit', '1.0:ditarik']);
  }, 240_000);
  it('setelah ukur ulang dijadwalkan (gelombang draf baru), E4–E6 tetap membaca gelombang yang sudah ditutup', async () => {
    const rina = await t.login('rina@sinarcontoh.example');
    await rina.post('/api/admin/ukur-ulang/salin-kuesioner').expect(200);
    const j = await fajar.get('/api/analisis/jaringan').expect(200);
    expect(j.body.keadaan).toBe('siap');
    const tm = await fajar.get('/api/analisis/temuan').expect(200);
    expect(tm.body.temuan.length).toBeGreaterThan(0);
    const st = await fajar.get('/api/analisis/terbit').expect(200);
    expect(st.body.keadaan).toBe('siap');
    expect(st.body.berlaku.versi).toBe('1.1');
  }, 120_000);
});
