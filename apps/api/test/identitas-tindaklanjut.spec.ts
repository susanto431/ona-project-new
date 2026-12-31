import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, inArray } from 'drizzle-orm';
import { testApp, type TestApp } from './helpers';
import {
  accessApprovals,
  accessRequests,
  auditLogs,
  employees,
  followUpProgramUnits,
  followUpPrograms,
  followUpUpdates,
  identityAccessEvents,
  individualFollowUps,
  outbox,
  respondents,
  sessions,
  units,
  users,
} from '../src/db/schema';
import { dekripsiCatatan } from '../src/modules/tindak-lanjut/enkripsi';
import { asalPemilih } from '../src/modules/data-identitas/data-identitas.service';

type Agent = Awaited<ReturnType<TestApp['login']>>;

/** Keputusan PO 31 Des: E10 "siapa memilih dia", asal divisi kecil digabung agar pemilih tidak bisa ditebak. */
describe('E10 · asal divisi pemilih (fungsi murni)', () => {
  const unit = new Map([['P', 'Produksi'], ['K', 'Keuangan'], ['S', 'SDM'], ['L', 'Legal']]);
  const orang = [
    ...Array.from({ length: 6 }, (_, i) => ({ id: `p${i}`, divisiId: 'P', status: 'complete' })),
    ...Array.from({ length: 5 }, (_, i) => ({ id: `k${i}`, divisiId: 'K', status: 'complete' })),
    // SDM: 4 yang mengisi + 3 belum selesai → 4 < 5, digabung (dasar ukuran = yang menyelesaikan survei).
    ...Array.from({ length: 4 }, (_, i) => ({ id: `s${i}`, divisiId: 'S', status: 'complete' })),
    ...Array.from({ length: 3 }, (_, i) => ({ id: `s-b${i}`, divisiId: 'S', status: 'partial' })),
    { id: 'l0', divisiId: 'L', status: 'complete' },
    { id: 'x0', divisiId: null, status: 'complete' },
  ];
  it('divisi di bawah ukuran kelompok minimal digabung menjadi "Divisi lain (digabung)"; divisi kecil tidak pernah disebut', () => {
    const teks = asalPemilih(['p0', 'p1', 'k0', 's0', 's1', 'l0', 'x0'], orang, unit, 5);
    expect(teks).toBe('Produksi 2 · Keuangan 1 · Divisi lain (digabung) 4');
    expect(teks).not.toMatch(/SDM|Legal|Tanpa divisi/);
  });
  it('hanya divisi besar → tanpa baris gabungan; tanpa pemilih → "—"', () => {
    expect(asalPemilih(['p0', 'k1'], orang, unit, 5)).toBe('Keuangan 1 · Produksi 1');
    expect(asalPemilih([], orang, unit, 5)).toBe('—');
  });
  it('ukuran kelompok minimal mengikuti parameter (sama dengan penggabungan kelompok kecil)', () => {
    expect(asalPemilih(['s0', 'k0'], orang, unit, 4)).toBe('Keuangan 1 · SDM 1');
    expect(asalPemilih(['p0', 'k0'], orang, unit, 6)).toBe('Produksi 1 · Divisi lain (digabung) 1');
  });
});

/** Masuk + pilih peran; verifikasi dua langkah dan syarat dianggap sudah. */
async function masuk(t: TestApp, email: string, role: string): Promise<{ a: Agent; userId: string }> {
  const a = await t.login(email);
  const [u] = await t.db.select().from(users).where(eq(users.email, email));
  await t.db.update(sessions).set({ mfaPassed: true }).where(eq(sessions.userId, u.id));
  if (!u.termsAcceptedAt) await t.db.update(users).set({ termsAcceptedAt: new Date(), termsAcceptedVersion: 'v1.0 · 23 Des 2026' }).where(eq(users.id, u.id));
  await a.post('/api/auth/select').send({ companyId: t.ids.sinarId, role }).expect(200);
  return { a, userId: u.id };
}
const verifikasi = (t: TestApp, userId: string) => t.db.update(sessions).set({ identityVerifiedAt: new Date(), identityUsedAt: new Date() }).where(eq(sessions.userId, userId));

const CATATAN = 'Sudah dicek dengan wawancara kepala divisi.';
const RENCANA = 'Ajak bicara soal kebutuhan dukungan dari rekan cabang lain setiap bulan.';
const RENCANA_KEU = 'Rotasi dua minggu di Gudang untuk mengenal alur barang.';

/**
 * E10 Data dengan identitas peserta (HR manager) dan E14 Program tindak lanjut + catatan individu.
 * Versi terbit disiapkan lewat alur API tim analis (seperti temuan-terbit.spec.ts).
 */
describe('E10 · data dengan identitas peserta, E14 · program tindak lanjut', () => {
  let t: TestApp;
  let fajar: Agent;
  let yuni: Agent;
  let yuniId: string;
  let irawan: Agent;
  let siti: Agent;
  let sitiId: string;
  let budi: Agent;
  let produksiId: string;
  let keuanganId: string;
  let setujuProduksi: string[] = [];
  let tidakSetuju: string[] = [];
  let catatanId: string;

  beforeAll(async () => {
    t = await testApp({ skenario: 'g2' });
    ({ a: fajar } = await masuk(t, 'fajar@mitra-analis.example', 'analyst'));
    ({ a: yuni, userId: yuniId } = await masuk(t, 'yuni@sinarcontoh.example', 'hr_manager'));
    ({ a: irawan } = await masuk(t, 'irawan@sinarcontoh.example', 'management'));
    ({ a: siti, userId: sitiId } = await masuk(t, 'siti@sinarcontoh.example', 'unit_head'));
    ({ a: budi } = await masuk(t, 'budi@sinarcontoh.example', 'unit_head'));
    const div = await t.db.select().from(units).where(and(eq(units.companyId, t.ids.sinarId), eq(units.kind, 'division')));
    produksiId = div.find((d) => d.name === 'Produksi')!.id;
    keuanganId = div.find((d) => d.name === 'Keuangan')!.id;
    const ap = await t.db
      .select({ eid: respondents.employeeId, d: accessApprovals.decision, div: employees.divisionId, code: employees.code })
      .from(accessApprovals)
      .innerJoin(accessRequests, eq(accessRequests.id, accessApprovals.requestId))
      .innerJoin(respondents, eq(respondents.id, accessApprovals.respondentId))
      .innerJoin(employees, eq(employees.id, respondents.employeeId))
      .where(and(eq(accessRequests.companyId, t.ids.sinarId), eq(accessRequests.role, 'hr_manager')));
    setujuProduksi = ap.filter((x) => x.d === 'setuju' && x.div === produksiId && x.code !== 'SC-0102').map((x) => x.eid);
    tidakSetuju = ap.filter((x) => x.d !== 'setuju').map((x) => x.eid);
    expect(setujuProduksi.length).toBeGreaterThan(0);
    expect(tidakSetuju.length).toBe(22);
  }, 240_000);
  afterAll(async () => t?.close());

  it('sebelum terbit: E10 dan formulir program menolak dengan kalimat baku', async () => {
    const s = await yuni.get('/api/hr/data-identitas').expect(200);
    expect(s.body.keadaan).toBe('belum_terbit');
    expect(s.body.kalimat).toBe('Analisis hasil baru akan dirilis setelah survei ditutup dan diperiksa tim analis.');
    await verifikasi(t, yuniId);
    const r = await yuni.post('/api/hr/data-identitas/buka').send({ lingkup: 'perusahaan', tujuan: 'mentoring', alasan: 'Merancang program pendampingan berbagi informasi.' }).expect(409);
    expect(r.body.code).toBe('belum_terbit');
    expect((await irawan.get('/api/program').expect(200)).body.keadaan).toBe('belum_terbit');
    await t.db.update(sessions).set({ identityVerifiedAt: null, identityUsedAt: null }).where(eq(sessions.userId, yuniId));
  });

  it('tim analis menerbitkan Versi 1.0 (persiapan)', async () => {
    await fajar.post('/api/analisis/jalankan').expect(200);
    await fajar.post('/api/analisis/uji/tinjau').expect(200);
    const sk = await fajar.get('/api/analisis/sifat-kerja').expect(200);
    for (const d of sk.body.divisi as { unitId: string; bisaIsi?: boolean }[]) {
      if (d.bisaIsi) await fajar.put(`/api/analisis/sifat-kerja/${d.unitId}`).send({ nilai: 'saling', alasan: 'Wawancara kepala divisi: rutin menunggu data divisi lain.' }).expect(200);
    }
    const sisa = (await fajar.get('/api/analisis/temuan').expect(200)).body.temuan as { kode: string; status: string }[];
    for (const f of sisa) if (f.status === 'perlu_ditinjau') await fajar.post(`/api/analisis/temuan/${f.kode}/setujui`).send({ catatan: CATATAN }).expect(200);
    const r = await fajar.post('/api/analisis/terbit').send({ sudahPeriksa: true }).expect(200);
    expect(r.body.versi).toBe('1.0');
  }, 600_000);

  it('E10: peran lain ditolak', async () => {
    for (const a of [irawan, siti, fajar, await t.login('rina@sinarcontoh.example')]) {
      await a.get('/api/hr/data-identitas').expect(403);
      await a.get('/api/hr/data-identitas/peserta').expect(403);
      await a.post('/api/hr/data-identitas/buka').send({ lingkup: 'perusahaan', tujuan: 'mentoring', alasan: 'Merancang program pendampingan berbagi informasi.' }).expect(403);
    }
    await t.agent().get('/api/hr/data-identitas').expect(401);
  });

  it('E10: meminta kode email, lalu alasan; hanya peserta yang menyetujui; tercatat di riwayat akses', async () => {
    const st = await yuni.get('/api/hr/data-identitas').expect(200);
    expect(st.body).toMatchObject({ keadaan: 'siap', kodeBerlaku: false, persetujuan: { terdampak: 123, setuju: 101, tidakSetuju: 3, belum: 19, disembunyikan: 22 } });
    expect(st.body.versi.nomor).toBe('1.0');
    expect(JSON.stringify(st.body)).not.toMatch(/Siti Rahmawati|Lina Marlina/);

    const v = await yuni.post('/api/hr/data-identitas/buka').send({ lingkup: 'divisi', unitId: produksiId, tujuan: 'mentoring', alasan: 'Merancang program pendampingan berbagi informasi di Produksi' }).expect(403);
    expect(v.body.code).toBe('perlu_verifikasi_ulang');
    await yuni.get('/api/hr/data-identitas/peserta').expect(403);
    await verifikasi(t, yuniId);
    const tanpa = await yuni.get('/api/hr/data-identitas/peserta').expect(403);
    expect(tanpa.body.code).toBe('perlu_alasan');

    const pendek = await yuni.post('/api/hr/data-identitas/buka').send({ lingkup: 'divisi', tujuan: 'mentoring', alasan: 'terlalu pendek' }).expect(400);
    expect(pendek.body.fields.alasan).toBe('Alasan terlalu pendek, minimal 20 karakter.');
    expect(pendek.body.fields.unitId).toBe('Pilih satu divisi.');
    await yuni.post('/api/hr/data-identitas/buka').send({ lingkup: 'divisi', unitId: produksiId, tujuan: 'mentoring', alasan: 'Merancang program pendampingan berbagi informasi di Produksi' }).expect(200);

    const p = await yuni.get('/api/hr/data-identitas/peserta').expect(200);
    const ids: string[] = p.body.peserta.map((x: { id: string }) => x.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(p.body.peserta.every((x: { divisi: string }) => x.divisi === 'Produksi')).toBe(true);
    for (const id of ids) expect(tidakSetuju).not.toContain(id);
    for (const id of setujuProduksi) expect(ids).toContain(id);
    expect(p.body.sesi).toMatchObject({ lingkupLabel: 'Divisi Produksi', tujuanLabel: 'Mentoring' });

    // Rincian: jumlah pemilih tanpa nama pemilih; peserta tidak setuju → 404.
    const d = await yuni.get(`/api/hr/data-identitas/peserta/${setujuProduksi[0]}`).expect(200);
    expect(Array.isArray(d.body.dipilihOleh)).toBe(true);
    // Temuan QA 9: E10 hanya memuat tiga jaringan kuesioner; jaringan gabungan (tersimpan 'gabungan') tidak ikut, jadi tidak ada baris "gabungan 0".
    expect((d.body.dipilihOleh as { jaringan: string }[]).map((x) => x.jaringan)).toHaveLength(3);
    expect(JSON.stringify(d.body.dipilihOleh)).not.toMatch(/gabungan/i);
    expect(d.body.pola).toBeTruthy();
    const tolakProduksi = (await t.db.select({ id: employees.id }).from(employees).where(and(eq(employees.divisionId, produksiId), inArray(employees.id, tidakSetuju))))[0];
    if (tolakProduksi) await yuni.get(`/api/hr/data-identitas/peserta/${tolakProduksi.id}`).expect(404);

    const ev = await t.db.select().from(identityAccessEvents).where(and(eq(identityAccessEvents.userId, yuniId), eq(identityAccessEvents.kind, 'buka')));
    expect(ev.some((e) => e.scopeLabel === 'Divisi Produksi · hanya peserta yang menyetujui' && e.reason === 'Merancang program pendampingan berbagi informasi di Produksi')).toBe(true);
    const log = await t.db.select().from(auditLogs).where(and(eq(auditLogs.companyId, t.ids.sinarId), eq(auditLogs.action, 'buka_data_identitas')));
    expect(log).toHaveLength(1);
  }, 120_000);

  it('E10: ekspor daftar hasil filter dengan watermark dan alasan, tercatat; akhiri sesi menyembunyikan nama', async () => {
    const pendek = await yuni.post('/api/hr/data-identitas/ekspor').send({ alasan: 'pendek' }).expect(400);
    expect(pendek.body.fields.alasan).toBe('Tulis alasan ekspor, minimal 10 karakter.');
    const r = await yuni.post('/api/hr/data-identitas/ekspor').send({ alasan: 'Daftar calon pendamping uji ekspor' }).buffer(true).expect(200);
    expect(r.headers['content-type']).toContain('spreadsheetml');
    const n = Number(r.headers['x-jumlah-orang']);
    expect(n).toBeGreaterThan(0);
    const evs = await t.db.select().from(identityAccessEvents).where(and(eq(identityAccessEvents.userId, yuniId), eq(identityAccessEvents.kind, 'ekspor')));
    const ev = evs.find((e) => e.reason === 'Daftar calon pendamping uji ekspor')!;
    expect(ev).toMatchObject({ rowCount: n, reason: 'Daftar calon pendamping uji ekspor' });
    expect(ev.watermark).toMatch(/^Diekspor oleh Yuni Astuti · .+ · Rahasia$/);

    await yuni.post('/api/hr/data-identitas/akhiri').expect(200);
    const s = await yuni.get('/api/hr/data-identitas/peserta').expect(403);
    expect(s.body.code).toBe('perlu_alasan');
  }, 120_000);

  it('E14: catatan individu terenkripsi, bawaan dibagikan ke kepala divisi; hanya peserta yang menyetujui', async () => {
    const tolak = await yuni.post('/api/hr/tindak-lanjut').send({ employeeId: tidakSetuju[0], jenis: 'mentoring', rencana: RENCANA, penanggungJawab: 'Yuni Astuti · HR manager', tenggat: '2027-04-30' }).expect(403);
    expect(tolak.body.message).toContain('menyetujui');
    const salah = await yuni.post('/api/hr/tindak-lanjut').send({ employeeId: setujuProduksi[0], rencana: 'pendek', penanggungJawab: '', tenggat: '' }).expect(400);
    expect(salah.body.fields).toMatchObject({ jenis: 'Pilih jenis tindak lanjut.', rencana: 'Tulis rencana minimal 10 karakter.', penanggungJawab: 'Isi penanggung jawab.', tenggat: 'Isi tenggat.' });

    const r = await yuni.post('/api/hr/tindak-lanjut').send({ employeeId: setujuProduksi[0], jenis: 'mentoring', rencana: RENCANA, penanggungJawab: 'Yuni Astuti · HR manager', tenggat: '2027-04-30' }).expect(200);
    catatanId = r.body.id;
    expect(r.body.dibagikanKe).toBe('Siti Rahmawati');
    const [row] = await t.db.select().from(individualFollowUps).where(eq(individualFollowUps.id, catatanId));
    expect(row.shareWithSupervisor).toBe(true);
    expect(row.supervisorUserId).toBe(sitiId);
    expect(row.planEnc).not.toContain(RENCANA);
    expect(row.planEnc).not.toContain('dukungan');
    expect(dekripsiCatatan(row.planEnc)).toBe(RENCANA);

    // Email ke atasan: tanpa isi catatan.
    const surat = (await t.db.select().from(outbox).where(eq(outbox.to, 'siti@sinarcontoh.example'))).filter((m) => m.subject === 'Tindak lanjut anggota tim dibagikan kepada Anda');
    expect(surat).toHaveLength(1);
    expect(surat[0].text).not.toContain(RENCANA);
    expect(surat[0].text).toContain('/unit/program');

    // Riwayat akses: simpan_catatan.
    const ev = await t.db.select().from(identityAccessEvents).where(and(eq(identityAccessEvents.userId, yuniId), eq(identityAccessEvents.kind, 'simpan_catatan')));
    expect(ev).toHaveLength(1);
    expect(JSON.stringify(ev[0])).not.toContain(RENCANA);

    // Divisi tanpa kepala divisi berakun (Keuangan): hanya untuk HR.
    const keu = (await t.db.select({ id: employees.id }).from(employees).where(and(eq(employees.divisionId, keuanganId), eq(employees.companyId, t.ids.sinarId)))).map((e) => e.id);
    const approved = await t.db
      .select({ eid: respondents.employeeId })
      .from(accessApprovals)
      .innerJoin(respondents, eq(respondents.id, accessApprovals.respondentId))
      .where(and(eq(accessApprovals.decision, 'setuju'), inArray(respondents.employeeId, keu)));
    expect(approved.length).toBeGreaterThan(0);
    const keuId = approved[0].eid;
    const k = await yuni.post('/api/hr/tindak-lanjut').send({ employeeId: keuId, jenis: 'rotasi', rencana: RENCANA_KEU, penanggungJawab: 'Yuni Astuti · HR manager', tenggat: '2027-03-31' }).expect(200);
    expect(k.body).toMatchObject({ dibagikanKe: null, tanpaAtasan: true });

    const daftar = await yuni.get('/api/hr/tindak-lanjut').expect(200);
    expect(daftar.body.catatan.map((c: { id: string }) => c.id)).toEqual(expect.arrayContaining([catatanId, k.body.id]));
    const c = daftar.body.catatan.find((x: { id: string }) => x.id === catatanId);
    expect(c).toMatchObject({ rencana: RENCANA, bagikanAtasan: true, atasan: 'Siti Rahmawati', statusLabel: 'Rencana' });
    expect(c.nama).toBeUndefined();
    const buka = await t.db.select().from(identityAccessEvents).where(and(eq(identityAccessEvents.userId, yuniId), eq(identityAccessEvents.kind, 'buka_catatan')));
    expect(buka.length).toBeGreaterThanOrEqual(1);
  }, 120_000);

  it('E14: kepala divisi melihat dan memperbarui catatan anggota timnya; kepala divisi lain tidak', async () => {
    const s = await siti.get('/api/unit/tindak-lanjut-anggota').expect(200);
    const c = s.body.catatan.find((x: { id: string }) => x.id === catatanId);
    expect(c).toMatchObject({ rencana: RENCANA, jenisLabel: 'Mentoring', statusLabel: 'Rencana' });
    expect(c.nama).toBeTruthy();
    expect(JSON.stringify(s.body)).not.toMatch(/peran|dipilihOleh|penghubung/i);
    expect(JSON.stringify(s.body)).not.toContain(RENCANA_KEU);
    // Keputusan PO 31 Des: jenis tersendiri, paling banyak sekali sehari per orang (dibuka lagi tidak menambah baris).
    await siti.get('/api/unit/tindak-lanjut-anggota').expect(200);
    const ev = await t.db.select().from(identityAccessEvents).where(and(eq(identityAccessEvents.userId, sitiId), eq(identityAccessEvents.kind, 'buka_tindak_lanjut')));
    expect(ev).toHaveLength(1);
    expect(await t.db.select().from(identityAccessEvents).where(and(eq(identityAccessEvents.userId, sitiId), eq(identityAccessEvents.kind, 'buka_catatan')))).toHaveLength(0);

    const b = await budi.get('/api/unit/tindak-lanjut-anggota').expect(200);
    expect(b.body.catatan.find((x: { id: string }) => x.id === catatanId)).toBeUndefined();
    await budi.patch(`/api/unit/tindak-lanjut-anggota/${catatanId}`).send({ status: 'berjalan' }).expect(404);

    await siti.patch(`/api/unit/tindak-lanjut-anggota/${catatanId}`).send({ status: 'berjalan', kemajuan: 'Sudah bicara 1 kali, lanjut bulan depan.' }).expect(200);
    const [row] = await t.db.select().from(individualFollowUps).where(eq(individualFollowUps.id, catatanId));
    expect(row.status).toBe('berjalan');
    const upd = await t.db.select().from(followUpUpdates).where(eq(followUpUpdates.individualId, catatanId));
    expect(upd).toHaveLength(1);
    expect(upd[0].textEnc).not.toContain('bicara');
    expect(dekripsiCatatan(upd[0].textEnc)).toBe('Sudah bicara 1 kali, lanjut bulan depan.');
  });

  it('E14: HR bisa mematikan berbagi per catatan; atasan tidak melihatnya lagi', async () => {
    await yuni.patch(`/api/hr/tindak-lanjut/${catatanId}`).send({ bagikanAtasan: false }).expect(200);
    const [row] = await t.db.select().from(individualFollowUps).where(eq(individualFollowUps.id, catatanId));
    expect(row).toMatchObject({ shareWithSupervisor: false, supervisorUserId: null });
    const s = await siti.get('/api/unit/tindak-lanjut-anggota').expect(200);
    expect(s.body.catatan.find((x: { id: string }) => x.id === catatanId)).toBeUndefined();
    await siti.patch(`/api/unit/tindak-lanjut-anggota/${catatanId}`).send({ status: 'selesai' }).expect(404);
  });

  it('E14: manajemen, tim analis, admin tidak bisa membuka catatan individu', async () => {
    const rina = await t.login('rina@sinarcontoh.example');
    for (const a of [irawan, fajar, rina]) {
      await a.get('/api/hr/tindak-lanjut').expect(403);
      await a.post('/api/hr/tindak-lanjut').send({}).expect(403);
      await a.get('/api/unit/tindak-lanjut-anggota').expect(403);
    }
    const p = await irawan.get('/api/program').expect(200);
    expect(JSON.stringify(p.body)).not.toContain(RENCANA);
    // Tanpa kode email baru, HR manager pun diminta verifikasi.
    await t.db.update(sessions).set({ identityVerifiedAt: null, identityUsedAt: null }).where(eq(sessions.userId, yuniId));
    const v = await yuni.get('/api/hr/tindak-lanjut').expect(403);
    expect(v.body.code).toBe('perlu_verifikasi_ulang');
  });

  it('E14 program: manajemen menetapkan, tim analis hanya draf, kepala divisi hanya divisinya, HR baca', async () => {
    const d = await irawan.get('/api/program').expect(200);
    expect(d.body.keadaan).toBe('siap');
    expect(d.body.temuan.length).toBeGreaterThan(0);
    const tm = d.body.temuan[0];
    expect(tm.saran.length).toBeGreaterThan(0);
    // PJ dari Divisi Produksi (Siti) supaya divisi lain (Pemasaran) tidak ikut menerima program.
    const pj = d.body.pjPilihan.find((x: { nama: string }) => x.nama === 'Siti Rahmawati');
    expect(pj).toBeTruthy();
    const operasionalId = d.body.divisi.find((x: { nama: string }) => x.nama === 'Operasional').id;

    const kosong = await irawan.post('/api/program').send({ temuan: tm.kode, nama: 'abc', target: 'pendek', divisi: [] }).expect(400);
    expect(kosong.body.fields).toMatchObject({ nama: 'Tulis nama program minimal 5 karakter.', target: 'Tulis target minimal 10 karakter.', divisi: 'Pilih minimal satu divisi.' });
    const tanpaPj = await irawan.post('/api/program').send({ temuan: tm.kode, nama: 'Forum berbagi informasi', target: 'Hubungan ke luar naik pada ukur ulang.', divisi: [produksiId] }).expect(400);
    expect(tanpaPj.body.fields).toMatchObject({ pjEmployeeId: 'Pilih penanggung jawab.', tenggat: 'Isi tenggat program.' });

    const org = await irawan
      .post('/api/program')
      .send({ temuan: tm.kode, saran: tm.saran[0].kunci, nama: tm.saran[0].nama, pjEmployeeId: pj.id, target: tm.saran[0].target ?? 'Hubungan ke luar naik pada ukur ulang.', tenggat: '2027-06-30', divisi: [produksiId, operasionalId] })
      .expect(200);
    expect(org.body.draf).toBe(false);
    const email = await t.db.select().from(outbox).where(inArray(outbox.to, ['siti@sinarcontoh.example', 'budi@sinarcontoh.example']));
    expect(email.filter((m) => m.subject.startsWith('Program tindak lanjut dibagikan ke Divisi')).length).toBe(2);
    expect((await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'tetapkan_program'))).length).toBe(1);

    // Tim analis: draf, tidak bisa menetapkan; draf tidak terlihat HR dan kepala divisi.
    const draf = await fajar.post('/api/program').send({ temuan: tm.kode, nama: 'Sesi berbagi saran antarcabang', target: 'Sebutan saran dari luar cabang naik pada ukur ulang.', divisi: [produksiId] }).expect(200);
    expect(draf.body.draf).toBe(true);
    await fajar.post(`/api/program/${draf.body.id}/tetapkan`).send({}).expect(403);
    expect((await yuni.get('/api/program').expect(200)).body.program.some((p: { id: string }) => p.id === draf.body.id)).toBe(false);
    expect((await siti.get('/api/unit/program').expect(200)).body.tawaran.some((p: { id: string }) => p.id === draf.body.id)).toBe(false);
    expect((await irawan.get('/api/program').expect(200)).body.program.find((p: { id: string }) => p.id === draf.body.id).statusTampil).toBe('draf');
    await yuni.post('/api/program').send({ temuan: tm.kode, nama: 'Program HR', target: 'Target program HR yang cukup panjang.', divisi: [produksiId] }).expect(403);
    await siti.post('/api/program').send({}).expect(403);
    await (await t.login('rina@sinarcontoh.example')).get('/api/program').expect(403);

    await irawan
      .post(`/api/program/${draf.body.id}/tetapkan`)
      .send({ temuan: tm.kode, nama: 'Sesi berbagi saran antarcabang', pjEmployeeId: pj.id, target: 'Sebutan saran dari luar cabang naik pada ukur ulang.', tenggat: '2027-05-31', divisi: [produksiId] })
      .expect(200);
    const [p2] = await t.db.select().from(followUpPrograms).where(eq(followUpPrograms.id, draf.body.id));
    expect(p2).toMatchObject({ isDraft: false });

    // Kepala divisi: hanya program yang dibagikan ke divisinya.
    const sitiP = await siti.get('/api/unit/program').expect(200);
    expect(sitiP.body.tawaran.map((p: { id: string }) => p.id)).toEqual(expect.arrayContaining([org.body.id, draf.body.id]));
    const tw = sitiP.body.tawaran.find((p: { id: string }) => p.id === org.body.id);
    expect(tw.keikutsertaan.every((x: { unitId: string }) => x.unitId === produksiId)).toBe(true);
    const andreas = await masuk(t, 'andreas@sinarcontoh.example', 'unit_head');
    expect((await andreas.a.get('/api/unit/program').expect(200)).body.tawaran).toHaveLength(0);

    // Ikut / tidak ikut (alasan wajib), sekali jawab.
    const tanpaAlasan = await budi.post(`/api/program/${org.body.id}/keikutsertaan`).send({ ikut: false }).expect(400);
    expect(tanpaAlasan.body.fields.alasan).toBe('Tulis alasan minimal 10 karakter.');
    await budi.post(`/api/program/${org.body.id}/keikutsertaan`).send({ ikut: false, alasan: 'Sudah ada rapat koordinasi mingguan.' }).expect(200);
    await budi.post(`/api/program/${org.body.id}/keikutsertaan`).send({ ikut: true }).expect(409);
    await andreas.a.post(`/api/program/${org.body.id}/keikutsertaan`).send({ ikut: true }).expect(404);
    const pu = await t.db.select().from(followUpProgramUnits).where(eq(followUpProgramUnits.programId, org.body.id));
    expect(pu.find((x) => x.unitId === operasionalId)).toMatchObject({ status: 'tidak_ikut', reason: 'Sudah ada rapat koordinasi mingguan.' });

    // Manajemen mengingatkan divisi yang belum menjawab.
    const pr = pu.find((x) => x.unitId === produksiId)!;
    if (pr.status === 'belum_menjawab') await irawan.post(`/api/program/${org.body.id}/ingatkan`).expect(200);

    // Program divisi: hanya terlihat divisinya; kemajuan oleh kepala divisinya, tenggat diubah wajib alasan.
    const dv = await siti.post('/api/unit/program').send({ nama: 'Rapat 15 menit lintas lini', temuan: 'DIV', rencana: 'Setiap Senin pagi, lintas lini.', penanggungJawab: 'Siti Rahmawati', target: 'Minimal 3 divisi lain hadir rutin.', tenggat: '2027-06-30' }).expect(200);
    expect((await budi.get('/api/unit/program').expect(200)).body.programDivisi.some((p: { id: string }) => p.id === dv.body.id)).toBe(false);
    expect((await irawan.get('/api/program').expect(200)).body.program.some((p: { id: string; jenis: string }) => p.id === dv.body.id && p.jenis === 'divisi')).toBe(true);
    await budi.post(`/api/program/${dv.body.id}/kemajuan`).send({ status: 'berjalan', kemajuan: 'Rapat 1' }).expect(404);
    const al = await siti.post(`/api/program/${dv.body.id}/kemajuan`).send({ status: 'berjalan', kemajuan: 'Rapat 1 dari 21', tenggat: '2027-07-31' }).expect(400);
    expect(al.body.fields.alasan).toBe('Wajib bila tenggat diubah, minimal 10 karakter.');
    await siti.post(`/api/program/${dv.body.id}/kemajuan`).send({ status: 'berjalan', kemajuan: 'Rapat 1 dari 21', persen: 5, tenggat: '2027-07-31', alasan: 'Libur panjang di bulan Juni.' }).expect(200);
    const [p3] = await t.db.select().from(followUpPrograms).where(eq(followUpPrograms.id, dv.body.id));
    expect(p3).toMatchObject({ status: 'berjalan', progressPct: 5, dueDate: '2027-07-31' });
    expect((await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'ubah_tenggat'))).length).toBe(1);

    // HR manager membaca daftar program (tanpa draf) dan tidak bisa memperbarui.
    const hr = await yuni.get('/api/program').expect(200);
    expect(hr.body.program.length).toBeGreaterThanOrEqual(3);
    expect(hr.body.pjPilihan).toEqual([]);
    await yuni.post(`/api/program/${dv.body.id}/kemajuan`).send({ status: 'selesai', kemajuan: 'Selesai' }).expect(403);
  }, 120_000);
});
