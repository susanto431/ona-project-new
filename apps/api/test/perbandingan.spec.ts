import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, inArray } from 'drizzle-orm';
import { testApp, type TestApp } from './helpers';
import {
  accessApprovals,
  accessRequests,
  answerItems,
  consents,
  employees,
  identityAccessEvents,
  picks,
  questionnaires,
  respondents,
  resultVersions,
  sessions,
  unitWorkNatures,
  units,
  users,
  waveEmployeeSnapshots,
  waves,
} from '../src/db/schema';
import { versiBerlaku } from '../src/modules/analisis/terbit.service';
import type { SalinanTerbit } from '../src/modules/analisis/salinan-terbit';
import { addDays, wibDate } from '../src/common/time';

type Agent = Awaited<ReturnType<TestApp['login']>>;

/** Masuk + pilih peran; verifikasi dua langkah dan syarat dianggap sudah. */
async function masuk(t: TestApp, email: string, role: string): Promise<{ a: Agent; userId: string }> {
  const a = await t.login(email);
  const [u] = await t.db.select().from(users).where(eq(users.email, email));
  await t.db.update(sessions).set({ mfaPassed: true }).where(eq(sessions.userId, u.id));
  if (!u.termsAcceptedAt) await t.db.update(users).set({ termsAcceptedAt: new Date(), termsAcceptedVersion: 'v1.0 · 23 Des 2026' }).where(eq(users.id, u.id));
  await a.post('/api/auth/select').send({ companyId: t.ids.sinarId, role }).expect(200);
  return { a, userId: u.id };
}

const CATATAN = 'Sudah dicek dengan wawancara kepala divisi.';

/** Alur tim analis sampai terbit (seperti temuan-terbit.spec.ts) untuk gelombang tertutup terbaru. */
async function terbitkan(fajar: Agent) {
  await fajar.post('/api/analisis/jalankan').expect(200);
  await fajar.post('/api/analisis/uji/tinjau').expect(200);
  const sk = await fajar.get('/api/analisis/sifat-kerja').expect(200);
  for (const d of sk.body.divisi as { unitId: string; bisaIsi?: boolean }[]) {
    if (d.bisaIsi) await fajar.put(`/api/analisis/sifat-kerja/${d.unitId}`).send({ nilai: 'saling', alasan: 'Wawancara kepala divisi: rutin menunggu data divisi lain.' }).expect(200);
  }
  const sisa = (await fajar.get('/api/analisis/temuan').expect(200)).body.temuan as { kode: string; status: string }[];
  for (const f of sisa) if (f.status === 'perlu_ditinjau') await fajar.post(`/api/analisis/temuan/${f.kode}/setujui`).send({ catatan: CATATAN }).expect(200);
  const r = await fajar.post('/api/analisis/terbit').send({ sudahPeriksa: true }).expect(200);
  return r.body.versi as string;
}

/**
 * Isi gelombang ukur ulang langsung di database: salin gambar pegawai, responden, status butir, pilihan rekan, persetujuan,
 * dan sifat kerja gelombang lama, lalu ubah sedikit: separuh pilihan Berbagi informasi anggota Produksi ke rekan sedivisi
 * dipindah ke rekan di divisi lain (Produksi lebih banyak ke luar).
 */
async function isiGelombangBaru(t: TestApp, lamaId: string, baruId: string, produksiId: string) {
  const db = t.db;
  const c = t.ids.sinarId;
  const [qLama] = await db.select().from(questionnaires).where(eq(questionnaires.waveId, lamaId));
  const [qBaru] = await db.select().from(questionnaires).where(eq(questionnaires.waveId, baruId));
  await db.update(questionnaires).set({ lockedAt: new Date() }).where(eq(questionnaires.id, qBaru.id));

  const snap = await db.select().from(waveEmployeeSnapshots).where(eq(waveEmployeeSnapshots.waveId, lamaId));
  await db.delete(waveEmployeeSnapshots).where(eq(waveEmployeeSnapshots.waveId, baruId));
  await db.insert(waveEmployeeSnapshots).values(snap.map((s) => ({ ...s, waveId: baruId })));

  const rLama = await db.select().from(respondents).where(eq(respondents.waveId, lamaId));
  await db.delete(respondents).where(eq(respondents.waveId, baruId));
  const peta = new Map<string, string>();
  for (const r of rLama) {
    const { id, createdAt, ...isi } = r;
    void createdAt;
    const [n] = await db.insert(respondents).values({ ...isi, waveId: baruId }).returning({ id: respondents.id });
    peta.set(id, n.id);
  }
  const ids = [...peta.keys()];
  const items = await db.select().from(answerItems).where(inArray(answerItems.respondentId, ids));
  if (items.length) await db.insert(answerItems).values(items.map((i) => ({ ...i, respondentId: peta.get(i.respondentId)! })));
  const cons = await db.select().from(consents).where(inArray(consents.respondentId, ids));
  if (cons.length) await db.insert(consents).values(cons.map(({ id, ...x }) => (void id, { ...x, respondentId: peta.get(x.respondentId)! })));
  const sifat = await db.select().from(unitWorkNatures).where(eq(unitWorkNatures.waveId, lamaId));
  if (sifat.length) await db.insert(unitWorkNatures).values(sifat.map((s) => ({ ...s, waveId: baruId })));

  // Pilihan rekan, dengan perubahan kecil di Berbagi informasi untuk anggota Produksi.
  const emp = await db.select({ id: employees.id, div: employees.divisionId }).from(employees).where(eq(employees.companyId, c));
  const divOf = new Map(emp.map((e) => [e.id, e.div]));
  const empResp = new Map(rLama.map((r) => [r.id, r.employeeId]));
  const luar = emp.filter((e) => e.div && e.div !== produksiId).map((e) => e.id);
  const infKode = new Set((qLama.items ?? []).filter((i) => i.network === 'informasi').map((i) => i.code));
  const pk = await db.select().from(picks).where(eq(picks.questionnaireId, qLama.id));
  const sudah = new Set(pk.map((p) => `${p.respondentId}|${p.itemCode}|${p.peerEmployeeId}`));
  let ganti = 0;
  let k = 0;
  const baru = pk.map(({ id, createdAt, ...p }) => {
    void id;
    void createdAt;
    const pemilih = empResp.get(p.respondentId)!;
    let peer = p.peerEmployeeId;
    if (infKode.has(p.itemCode) && divOf.get(pemilih) === produksiId && divOf.get(peer) === produksiId && (k++ % 2 === 0)) {
      for (let n = 0; n < luar.length; n++) {
        const calon = luar[(k * 7 + n) % luar.length];
        if (calon === pemilih || sudah.has(`${p.respondentId}|${p.itemCode}|${calon}`)) continue;
        sudah.add(`${p.respondentId}|${p.itemCode}|${calon}`);
        peer = calon;
        ganti++;
        break;
      }
    }
    return { ...p, respondentId: peta.get(p.respondentId)!, questionnaireId: qBaru.id, peerEmployeeId: peer };
  });
  for (let i = 0; i < baru.length; i += 500) await db.insert(picks).values(baru.slice(i, i + 500));
  return { ganti, peta };
}

describe('E15 Layar 2 · perbandingan antargelombang', () => {
  let t: TestApp;
  let fajar: Agent;
  let irawan: Agent;
  let yuni: Agent;
  let yuniId: string;
  let siti: Agent;
  let budi: Agent;
  let rina: Agent;
  let produksiId: string;
  let baruId: string;

  beforeAll(async () => {
    t = await testApp({ skenario: 'g2' });
    ({ a: fajar } = await masuk(t, 'fajar@mitra-analis.example', 'analyst'));
    ({ a: irawan } = await masuk(t, 'irawan@sinarcontoh.example', 'management'));
    ({ a: yuni, userId: yuniId } = await masuk(t, 'yuni@sinarcontoh.example', 'hr_manager'));
    ({ a: siti } = await masuk(t, 'siti@sinarcontoh.example', 'unit_head'));
    ({ a: budi } = await masuk(t, 'budi@sinarcontoh.example', 'unit_head'));
    rina = await t.login('rina@sinarcontoh.example');
    const div = await t.db.select().from(units).where(and(eq(units.companyId, t.ids.sinarId), eq(units.kind, 'division')));
    produksiId = div.find((d) => d.name === 'Produksi')!.id;
  }, 240_000);
  afterAll(async () => t?.close());

  it('peran lain ditolak: admin perusahaan, tim analis, tanpa masuk; per orang hanya HR manager', async () => {
    await rina.get('/api/hasil/perbandingan').expect(403);
    await rina.get('/api/hasil/perbandingan/per-orang').expect(403);
    await fajar.get('/api/hasil/perbandingan').expect(403);
    await t.agent().get('/api/hasil/perbandingan').expect(401);
    for (const a of [irawan, siti]) await a.get('/api/hasil/perbandingan/per-orang').expect(403);
  });

  it('state: belum ada ukur ulang', async () => {
    for (const a of [irawan, yuni, siti]) {
      const r = await a.get('/api/hasil/perbandingan').expect(200);
      expect(r.body.keadaan).toBe('belum_ada');
      expect(r.body.tersedia).toBe(false);
      expect(r.body.kalimat).toMatch(/^Ukur ulang belum dijadwalkan\./);
      expect(r.body.temuan).toBeUndefined();
    }
  });

  it('gelombang 1 terbit; ukur ulang dijadwalkan lalu berjalan', async () => {
    expect(await terbitkan(fajar)).toBe('1.0');
    expect((await irawan.get('/api/hasil/perbandingan').expect(200)).body.keadaan).toBe('belum_ada');

    await rina.post('/api/admin/ukur-ulang/salin-kuesioner').expect(200);
    const draf = await irawan.get('/api/hasil/perbandingan').expect(200);
    expect(draf.body.keadaan).toBe('dijadwalkan');
    expect(draf.body.tahapGelombang).toBe('disiapkan');

    const buka = addDays(wibDate(new Date()), 70);
    await rina.post('/api/admin/ukur-ulang').send({ startDate: buka, startTime: '08:00', endDate: addDays(buka, 14), endTime: '17:00' }).expect(200);
    const terjadwal = await irawan.get('/api/hasil/perbandingan').expect(200);
    expect(terjadwal.body.keadaan).toBe('dijadwalkan');
    expect(terjadwal.body.tahapGelombang).toBe('terjadwal');
    expect(terjadwal.body.gelombangLama.versi).toBe('1.0');
    expect(terjadwal.body.gelombangBaru.nomor).toBe(2);

    const [baru] = await t.db.select().from(waves).where(eq(waves.previousWaveId, t.ids.waveId));
    baruId = baru.id;
    await t.db
      .update(waves)
      .set({ status: 'running', startsAt: new Date(Date.now() - 86400000), endsAt: new Date(Date.now() + 7 * 86400000) })
      .where(eq(waves.id, baruId));
    const jalan = await siti.get('/api/hasil/perbandingan').expect(200);
    expect(jalan.body.keadaan).toBe('dijadwalkan');
    expect(jalan.body.tahapGelombang).toBe('berjalan');
    // Keputusan PO 31 Des: gelombang disebut dengan bulan dan tahun dari tanggal buka, tanpa nomor.
    const sBaru = jalan.body.gelombangBaru.sebutan as string;
    expect(sBaru).toMatch(/^Survei (Jan|Feb|Mar|Apr|Mei|Jun|Jul|Agu|Sep|Okt|Nov|Des) \d{4}$/);
    expect(jalan.body.gelombangLama.sebutan).toMatch(/^Survei [A-Z][a-z]{2} \d{4}$/);
    expect(jalan.body.kalimat.startsWith(`${sBaru} sedang dikumpulkan sampai `)).toBe(true);
    expect(jalan.body.kalimat.endsWith(`. Perbandingan tampil setelah tim analis memeriksa dan menerbitkan hasil ${sBaru}. Anda akan menerima email saat terbit.`)).toBe(true);
    expect(JSON.stringify(jalan.body)).not.toMatch(/[Gg]elombang \d/);
    expect(jalan.body.tahap).toHaveLength(4);
    expect(jalan.body.tahap[0]).toMatchObject({ label: 'Pengumpulan berjalan', status: 'berjalan' });
    expect(jalan.body.temuan).toBeUndefined();
  });

  it('state: ukur ulang ditutup tetapi belum terbit', async () => {
    const { ganti } = await isiGelombangBaru(t, t.ids.waveId, baruId, produksiId);
    expect(ganti).toBeGreaterThan(5);
    const tutup = new Date(Date.now() - 60_000);
    await t.db.update(waves).set({ status: 'closed', endsAt: tutup, closedAt: tutup }).where(eq(waves.id, baruId));
    const r = await irawan.get('/api/hasil/perbandingan').expect(200);
    expect(r.body.keadaan).toBe('belum_terbit');
    expect(r.body.tersedia).toBe(false);
    expect(r.body.kalimat.startsWith(`Pengumpulan ${r.body.gelombangBaru.sebutan} sudah ditutup `)).toBe(true);
    expect(r.body.tahap[1]).toMatchObject({ label: 'Uji kualitas data otomatis', keterangan: 'Menunggu analisis tim', status: 'menunggu' });
    expect(r.body.tahap[2]).toMatchObject({ label: 'Pemeriksaan tim analis', status: 'menunggu' });
    expect(r.body.temuan).toBeUndefined();
    await yuni.get('/api/hasil/perbandingan/per-orang').expect((res) => expect([403, 409]).toContain(res.status));
  });

  it('siap: angka perubahan diambil dari salinan terbit kedua gelombang, tanpa identitas (manajemen)', async () => {
    expect(await terbitkan(fajar)).toBe('1.0');
    const vLama = (await versiBerlaku(t.db, t.ids.sinarId, t.ids.waveId))!;
    const vBaru = (await versiBerlaku(t.db, t.ids.sinarId, baruId))!;
    const sLama = vLama.snapshot as SalinanTerbit;
    const sBaru = vBaru.snapshot as SalinanTerbit;

    const r = await irawan.get('/api/hasil/perbandingan').expect(200);
    const b = r.body;
    expect(b.keadaan).toBe('siap');
    expect(b.tersedia).toBe(true);
    expect(b.gelombangLama).toMatchObject({ nomor: 1, versi: '1.0' });
    expect(b.gelombangBaru).toMatchObject({ nomor: 2, versi: '1.0' });
    // Kuesioner disalin utuh: 3 jaringan dan 6 pertanyaan sama.
    expect(b.dibandingkan).toMatchObject({ jaringanSama: 3, pertanyaanSama: 6, pertanyaanTidak: 0 });
    // Tanpa uji perubahan → tanpa kode warna perubahan.
    expect(b.ujiPerubahan.tersedia).toBe(false);
    expect(JSON.stringify(b)).not.toMatch(/berubah nyata · |pill-good/);

    // Respons dari salinan.
    expect(b.respons.lama.persen).toBe(sLama.ringkasan.respons.persen);
    expect(b.respons.baru.persen).toBe(sBaru.ringkasan.respons.persen);

    // Per temuan: setiap temuan manajemen gelombang 1, angka lama = angka di salinan lama.
    expect(b.temuan.map((x: { kode: string }) => x.kode)).toEqual(sLama.pembaca.management.temuan.map((x) => x.kode));
    expect(b.temuan.length).toBeGreaterThan(0);

    // Per divisi: angka ke luar per anggota = angka divisi di salinan masing-masing.
    const inf = b.divisi.find((d: { kunci: string }) => d.kunci === 'informasi');
    expect(inf.bisaDibandingkan).toBe(true);
    const kel = (s: SalinanTerbit, nama: string) => s.pembaca.management.tampilan.jaringan.find((j) => j.kunci === 'informasi')!.kelompok.find((k) => k.nama === nama)!;
    for (const row of inf.baris as { nama: string; digabung: boolean; lama: number | null; baru: number | null }[]) {
      if (row.digabung) continue;
      expect(row.lama).toBe(kel(sLama, row.nama).keLuarPerAnggota);
      expect(row.baru).toBe(kel(sBaru, row.nama).keLuarPerAnggota);
    }
    const prod = inf.baris.find((x: { nama: string }) => x.nama === 'Produksi');
    expect(prod.baru).toBeGreaterThan(prod.lama);
    expect(prod.selisih.arah).toBe('naik');

    // Angka benar-benar dibaca dari salinan: ubah salinan gelombang 2, layar ikut berubah (tidak dihitung ulang dari jawaban).
    const ubah = structuredClone(sBaru);
    ubah.pembaca.management.tampilan.jaringan.find((j) => j.kunci === 'informasi')!.kelompok.find((k) => k.nama === 'Produksi')!.keLuarPerAnggota = 9.87;
    await t.db.update(resultVersions).set({ snapshot: ubah }).where(eq(resultVersions.id, vBaru.id));
    const r2 = await irawan.get('/api/hasil/perbandingan').expect(200);
    const prod2 = r2.body.divisi.find((d: { kunci: string }) => d.kunci === 'informasi').baris.find((x: { nama: string }) => x.nama === 'Produksi');
    expect(prod2.baru).toBe(9.87);
    expect(prod2.baruTeks).toBe('9,9');
    await t.db.update(resultVersions).set({ snapshot: sBaru }).where(eq(resultVersions.id, vBaru.id));

    // Tanpa identitas: id, kode, dan nama lengkap pegawai tidak ada di jawaban.
    const pegawai = await t.db.select({ id: employees.id, kode: employees.code, nama: employees.name }).from(employees).where(eq(employees.companyId, t.ids.sinarId));
    const isi = JSON.stringify(r.body);
    for (const p of pegawai) {
      expect(isi).not.toContain(p.id);
      expect(isi).not.toContain(`"${p.kode}"`);
      if (p.nama.includes(' ')) expect(isi).not.toContain(p.nama);
    }
    expect(isi).not.toMatch(/\bAI\b|pustaka/i);
    expect(b.perOrang.tersedia).toBe(false);
    expect(b.peserta.keduaGelombang).toBeGreaterThan(0);
  }, 900_000);

  it('kepala divisi hanya melihat divisinya, tanpa identitas', async () => {
    const vBaru = (await versiBerlaku(t.db, t.ids.sinarId, baruId))!;
    const vLama = (await versiBerlaku(t.db, t.ids.sinarId, t.ids.waveId))!;
    const r = await siti.get('/api/hasil/perbandingan').expect(200);
    expect(r.body.keadaan).toBe('siap');
    expect(r.body.divisiAnda).toBe('Produksi');
    expect(r.body.terlaluKecil).toBe(false);
    for (const j of r.body.divisi as { baris: { nama: string }[] }[]) expect(j.baris.map((x) => x.nama)).toEqual(['Produksi']);
    const dLama = (vLama.snapshot as SalinanTerbit).pembaca.unit_head[produksiId];
    const dBaru = (vBaru.snapshot as SalinanTerbit).pembaca.unit_head[produksiId];
    expect(r.body.temuan.map((x: { kode: string }) => x.kode)).toEqual(dLama.temuan.map((x) => x.kode));
    expect(r.body.respons.baru.persen).toBe(dBaru.tampilan.respons.persen);
    const inf = r.body.divisi.find((d: { kunci: string }) => d.kunci === 'informasi').baris[0];
    expect(inf.baru).toBe(dBaru.tampilan.jaringan.find((j) => j.kunci === 'informasi')!.divisi!.keLuarPerAnggota);
    // Tidak ada angka divisi lain.
    const lain = await budi.get('/api/hasil/perbandingan').expect(200);
    expect(lain.body.divisiAnda).toBe('Operasional');
    for (const j of lain.body.divisi as { baris: { nama: string }[] }[]) expect(j.baris.map((x) => x.nama)).toEqual(['Operasional']);
    const pegawai = await t.db.select({ id: employees.id, nama: employees.name }).from(employees).where(eq(employees.companyId, t.ids.sinarId));
    const isi = JSON.stringify(r.body);
    for (const p of pegawai) {
      expect(isi).not.toContain(p.id);
      if (p.nama.includes(' ')) expect(isi).not.toContain(p.nama);
    }
  });

  it('HR manager: agregat tanpa identitas; per orang perlu kode email dan alasan, hanya yang menyetujui di kedua gelombang, tercatat', async () => {
    const agg = await yuni.get('/api/hasil/perbandingan').expect(200);
    expect(agg.body.keadaan).toBe('siap');
    expect(agg.body.perOrang.tersedia).toBe(true);
    const pegawai = await t.db.select({ id: employees.id }).from(employees).where(eq(employees.companyId, t.ids.sinarId));
    for (const p of pegawai) expect(JSON.stringify(agg.body)).not.toContain(p.id);

    await t.db.update(sessions).set({ identityVerifiedAt: null, identityUsedAt: null }).where(eq(sessions.userId, yuniId));
    const v = await yuni.get('/api/hasil/perbandingan/per-orang').expect(403);
    expect(v.body.code).toBe('perlu_verifikasi_ulang');
    await t.db.update(sessions).set({ identityVerifiedAt: new Date(), identityUsedAt: new Date() }).where(eq(sessions.userId, yuniId));
    const a = await yuni.get('/api/hasil/perbandingan/per-orang').expect(403);
    expect(a.body.code).toBe('perlu_alasan');

    await yuni.post('/api/hr/data-identitas/buka').send({ lingkup: 'perusahaan', tujuan: 'mentoring', alasan: 'Melihat perubahan posisi jaringan setelah program pendampingan.' }).expect(200);
    const r = await yuni.get('/api/hasil/perbandingan/per-orang').expect(200);
    expect(r.body.orang.length).toBeGreaterThan(0);
    // Hanya yang menyetujui akses HR manager di gelombang 1 (dan gelombang 2).
    const ap = await t.db
      .select({ eid: respondents.employeeId, d: accessApprovals.decision })
      .from(accessApprovals)
      .innerJoin(accessRequests, eq(accessRequests.id, accessApprovals.requestId))
      .innerJoin(respondents, eq(respondents.id, accessApprovals.respondentId))
      .where(and(eq(accessRequests.companyId, t.ids.sinarId), eq(accessRequests.waveId, t.ids.waveId), eq(accessRequests.role, 'hr_manager')));
    const setuju = new Set(ap.filter((x) => x.d === 'setuju').map((x) => x.eid));
    for (const o of r.body.orang as { id: string; jaringan: unknown[] }[]) {
      expect(setuju.has(o.id)).toBe(true);
      expect(o.jaringan).toHaveLength(3);
    }
    expect(r.body.orang.length).toBeLessThanOrEqual(setuju.size);
    expect(r.body.disembunyikan).toBeGreaterThan(0);

    const ev = await t.db
      .select()
      .from(identityAccessEvents)
      .where(and(eq(identityAccessEvents.userId, yuniId), eq(identityAccessEvents.object, 'perbandingan_per_orang')));
    expect(ev).toHaveLength(1);
    expect(ev[0].kind).toBe('buka');
    expect(ev[0].rowCount).toBe(r.body.orang.length);
    expect(ev[0].reason).toBe('Melihat perubahan posisi jaringan setelah program pendampingan.');
  });
});
