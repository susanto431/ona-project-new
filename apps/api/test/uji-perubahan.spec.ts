import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, inArray } from 'drizzle-orm';
import { testApp, type TestApp } from './helpers';
import { analisisGelombang, siapkanParameter, ujiPerubahan, type DataGelombang, type HasilUjiPerubahan, type MasukanUjiPerubahan } from '../src/analisis';
import { buatDataSintetis, divisiBesar, DIVISI_SINAR_CONTOH } from '../src/analisis/sintetis';
import { answerItems, consents, employees, picks, questionnaires, respondents, resultVersions, sessions, unitWorkNatures, units, users, waveEmployeeSnapshots, waves, type QuestionItem } from '../src/db/schema';
import { versiBerlaku } from '../src/modules/analisis/terbit.service';
import { muatDataGelombang } from '../src/modules/analisis/muat-data';
import { bandingJaringan } from '../src/modules/ukur-ulang/perbandingan';
import type { SalinanTerbit } from '../src/modules/analisis/salinan-terbit';
import { addDays, wibDate } from '../src/common/time';

/**
 * Uji perubahan antargelombang (E15, keputusan PO no. 10): dihitung saat Terbitkan gelombang ukur ulang dan disimpan di
 * salinan 'salinan-terbit/2'.
 */

// ====================================================================== mesin (murni)

const P = siapkanParameter();
const ANGKA: Record<string, string> = {
  silo: 'keLuarPerAnggota',
  penyaring_ke_luar: 'keLuarPerAnggota',
  sedikit_orang: 'porsi',
  pusat_informasi: 'porsiSebutan',
  kurang_terhubung: 'rataDariLuar',
  keterasingan: 'porsiTanpaSebutan',
};

function jaringanSama(d: DataGelombang): MasukanUjiPerubahan['jaringan'] {
  return [...new Set(d.butir.map((b) => b.network))].map((k) => ({ kunci: k, status: 'sama' as const, butirSama: d.butir.filter((b) => b.network === k).map((b) => b.code) }));
}

function masukan(lama: DataGelombang, baru: DataGelombang, semuaHipotesis = false): MasukanUjiPerubahan {
  const h = analisisGelombang(lama);
  const temuan = h.hipotesis.filter((x) => semuaHipotesis || x.keyakinan.tingkat !== 'bukan_temuan').map((x, i) => ({ kode: `T${i + 1}`, kunciHipotesis: x.kunci }));
  return { lama, baru, parameterLama: P, parameterBaru: P, jaringan: jaringanSama(lama), temuan };
}

const produksiBesar = DIVISI_SINAR_CONTOH.map((d) => (d.nama === 'Produksi' ? { ...d, keLuar: 4.5, kerapatanDalam: 0.2 } : d));
const barisDivisi = (r: HasilUjiPerubahan, jaringan: string, divisiId: string) => r.divisi.find((j) => j.jaringan === jaringan)!.baris.find((b) => b.divisiId === divisiId)!;

describe('Uji perubahan · mesin', () => {
  const lama = buatDataSintetis({ seed: 7 });
  const produksi = lama.unit.find((u) => u.nama === 'Produksi')!.id;

  it('perubahan besar terdeteksi nyata (temuan lama dan per divisi), divisi lain tidak', () => {
    const r = ujiPerubahan(masukan(lama, buatDataSintetis({ seed: 8, divisi: produksiBesar })));
    expect(r.putaran).toBe(1000);
    expect(r.orangKeduaGelombang).toBeGreaterThan(100);
    const silo = r.temuan.filter((t) => t.jenis === 'silo' && t.kelompok[0] === produksi);
    expect(silo.length).toBeGreaterThan(0);
    for (const t of silo) {
      expect(t.status).toBe('berubah_nyata');
      expect(t.baru!).toBeGreaterThan(t.lama!);
      expect(t.selisihUji!).toBeGreaterThan(0);
      expect(t.p!).toBeLessThan(0.01);
      expect(t.q!).toBeLessThanOrEqual(P.tingkatTemuanKeliru);
      expect(t.arahPerbaikan).toBe('naik');
    }
    for (const j of r.divisi) {
      expect(barisDivisi(r, j.jaringan, produksi).status).toBe('berubah_nyata');
      expect(j.baris.filter((b) => b.status === 'berubah_nyata').map((b) => b.divisiId)).toEqual([produksi]);
    }
  });

  it('tidak ada perubahan → tidak nyata (data sama: selisih 0, p = 1; data acak lain: tidak ada yang lolos)', () => {
    const sama = ujiPerubahan(masukan(lama, lama));
    for (const t of [...sama.temuan, ...sama.divisi.flatMap((j) => j.baris)]) {
      expect(t.status).toBe('tidak_berubah_nyata');
      expect(t.selisihUji).toBe(0);
      expect(t.p).toBe(1);
      expect(t.lama).toBe(t.baru);
    }
    const acak = ujiPerubahan(masukan(lama, buatDataSintetis({ seed: 8 })));
    expect([...acak.temuan, ...acak.divisi.flatMap((j) => j.baris)].filter((t) => t.status === 'berubah_nyata')).toHaveLength(0);
  });

  it('hasil deterministik: sama persis bila diulang dan bila urutan baris masukan diacak', () => {
    const baru = buatDataSintetis({ seed: 8, divisi: produksiBesar });
    const a = ujiPerubahan(masukan(lama, baru));
    const b = ujiPerubahan(masukan(lama, baru));
    expect(b).toEqual(a);
    const balik = (d: DataGelombang): DataGelombang => ({ ...d, orang: [...d.orang].reverse(), unit: [...d.unit].reverse(), pilihan: [...d.pilihan].reverse() });
    const m = masukan(lama, baru);
    const c = ujiPerubahan({ ...m, lama: balik(m.lama), baru: balik(m.baru), temuan: [...m.temuan].reverse(), jaringan: [...m.jaringan].reverse() });
    expect(c).toEqual(a);
  });

  it('angka semua yang mengisi sama dengan angka mesin untuk setiap jenis temuan (definisi temuan lama)', () => {
    const jenis = new Set<string>();
    for (const seed of [3, 7, 19]) {
      const d = buatDataSintetis({ seed });
      const h = analisisGelombang(d);
      const r = ujiPerubahan(masukan(d, d, true));
      expect(r.temuan.length).toBe(h.hipotesis.length);
      for (const t of r.temuan) {
        const x = h.hipotesis.find((y) => y.kunci === t.kunciHipotesis)!;
        expect(t.lama).toBeCloseTo(x.angka[ANGKA[t.jenis]] as number, 12);
        jenis.add(t.jenis);
      }
      // Per divisi = ukuran per divisi di mesin.
      for (const j of r.divisi) {
        const hj = h.jaringan.find((x) => x.kunci === j.jaringan)!;
        for (const b of j.baris) expect(b.lama).toBe(hj.perDivisi.find((x) => x.divisiId === b.divisiId)!.ukuran.keLuarPerAnggota);
      }
    }
    expect([...jenis].sort()).toEqual(['keterasingan', 'kurang_terhubung', 'pusat_informasi', 'sedikit_orang', 'silo']);
  });

  it('pertanyaan diubah: dihitung ulang hanya dengan pertanyaan yang sama; tanpa pertanyaan sama → tidak dapat dibandingkan', () => {
    const baru = buatDataSintetis({ seed: 8, divisi: produksiBesar });
    const m = masukan(lama, baru);
    const r = ujiPerubahan({
      ...m,
      jaringan: [
        { kunci: 'informasi', status: 'diubah', butirSama: ['INF-1'] },
        { kunci: 'kolaborasi', status: 'diubah', butirSama: [] },
        { kunci: 'dukungan', status: 'sama', butirSama: ['DUK-1', 'DUK-2'] },
      ],
    });
    expect(r.jaringan).toEqual([
      { kunci: 'dukungan', status: 'sama', butirSama: ['DUK-1', 'DUK-2'] },
      { kunci: 'informasi', status: 'dihitung_ulang', butirSama: ['INF-1'] },
      { kunci: 'kolaborasi', status: 'tidak_dapat_dibandingkan', butirSama: [] },
    ]);
    // Angka gelombang lama = mesin pada data yang hanya memuat INF-1.
    const hanyaInf1 = analisisGelombang({ ...lama, butir: lama.butir.filter((b) => b.code === 'INF-1') });
    const inf = hanyaInf1.jaringan.find((j) => j.kunci === 'informasi')!;
    expect(barisDivisi(r, 'informasi', produksi).lama).toBe(inf.perDivisi.find((x) => x.divisiId === produksi)!.ukuran.keLuarPerAnggota);
    expect(barisDivisi(r, 'informasi', produksi).status).toBe('berubah_nyata');
    expect(r.divisi.map((j) => j.jaringan)).toEqual(['dukungan', 'informasi']);
    for (const t of r.temuan.filter((x) => x.jaringan === 'kolaborasi')) expect(t).toMatchObject({ status: 'tidak_dapat_dibandingkan', lama: null, baru: null, p: null });
  });

  it('kelompok yang mengisi di kedua gelombang di bawah ukuran minimal → belum bisa disimpulkan', () => {
    const sdm = lama.unit.find((u) => u.nama === 'SDM')!.id;
    const anggota = lama.orang.filter((o) => o.divisiId === sdm).map((o) => o.id);
    const baru: DataGelombang = { ...lama, orang: lama.orang.map((o) => (anggota.slice(0, anggota.length - 4).includes(o.id) ? { ...o, status: 'not_started' as const } : o)) };
    const r = ujiPerubahan(masukan(lama, baru));
    for (const j of r.divisi) expect(barisDivisi(r, j.jaringan, sdm)).toMatchObject({ status: 'belum_bisa_disimpulkan', alasan: 'orang_sedikit', p: null });
    expect(r.orangKeduaGelombangPerDivisi[sdm]).toBe(4);
  });

  it('waktu: 1.000 orang × 3 jaringan jauh di bawah batas 30 detik Terbitkan', () => {
    const a = buatDataSintetis({ divisi: divisiBesar(1000, 10), seed: 3 });
    const b = buatDataSintetis({ divisi: divisiBesar(1000, 10), seed: 4 });
    const m = masukan(a, b, true);
    const mulai = performance.now();
    const r = ujiPerubahan(m);
    const detik = (performance.now() - mulai) / 1000;
    console.log(`Uji perubahan 1.000 orang × 3 jaringan, ${m.temuan.length} temuan, ${r.putaran} putaran: ${detik.toFixed(2)} detik`);
    expect(r.orangKeduaGelombang).toBeGreaterThan(800);
    expect(detik).toBeLessThan(10);
  }, 60_000);
});

// ====================================================================== alur terbit dua gelombang (API)

type Agent = Awaited<ReturnType<TestApp['login']>>;

async function masuk(t: TestApp, email: string, role: string): Promise<Agent> {
  const a = await t.login(email);
  const [u] = await t.db.select().from(users).where(eq(users.email, email));
  await t.db.update(sessions).set({ mfaPassed: true }).where(eq(sessions.userId, u.id));
  if (!u.termsAcceptedAt) await t.db.update(users).set({ termsAcceptedAt: new Date(), termsAcceptedVersion: 'v1.0 · 23 Des 2026' }).where(eq(users.id, u.id));
  await a.post('/api/auth/select').send({ companyId: t.ids.sinarId, role }).expect(200);
  return a;
}

async function terbitkan(fajar: Agent) {
  await fajar.post('/api/analisis/jalankan').expect(200);
  await fajar.post('/api/analisis/uji/tinjau').expect(200);
  const sk = await fajar.get('/api/analisis/sifat-kerja').expect(200);
  for (const d of sk.body.divisi as { unitId: string; bisaIsi?: boolean }[]) {
    if (d.bisaIsi) await fajar.put(`/api/analisis/sifat-kerja/${d.unitId}`).send({ nilai: 'saling', alasan: 'Wawancara kepala divisi: rutin menunggu data divisi lain.' }).expect(200);
  }
  const sisa = (await fajar.get('/api/analisis/temuan').expect(200)).body.temuan as { kode: string; status: string }[];
  for (const f of sisa) if (f.status === 'perlu_ditinjau') await fajar.post(`/api/analisis/temuan/${f.kode}/setujui`).send({ catatan: 'Sudah dicek dengan wawancara kepala divisi.' }).expect(200);
  const r = await fajar.post('/api/analisis/terbit').send({ sudahPeriksa: true }).expect(200);
  return r.body.versi as string;
}

/**
 * Gelombang ukur ulang: salinan gelombang lama, kecuali SEMUA pilihan Berbagi informasi anggota Produksi ke rekan sedivisi
 * dipindah ke rekan di divisi lain (perubahan besar). Divisi lain dan jaringan lain tidak berubah. Teks DUK-2 diubah tim
 * analis, jadi Dukungan dan saran dibandingkan dari DUK-1 saja (dihitung ulang).
 */
async function isiGelombangBaru(t: TestApp, lamaId: string, baruId: string, produksiId: string) {
  const db = t.db;
  const [qLama] = await db.select().from(questionnaires).where(eq(questionnaires.waveId, lamaId));
  const [qBaru] = await db.select().from(questionnaires).where(eq(questionnaires.waveId, baruId));
  const itemsBaru = (qBaru.items ?? []).map((i) => (i.code === 'DUK-2' ? { ...i, text: 'Siapa yang paling banyak membantu Anda belajar cara kerja baru tahun ini?' } : i));
  await db.update(questionnaires).set({ lockedAt: new Date(), items: itemsBaru }).where(eq(questionnaires.id, qBaru.id));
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

  const emp = await db.select({ id: employees.id, div: employees.divisionId }).from(employees).where(eq(employees.companyId, t.ids.sinarId));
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
    if (infKode.has(p.itemCode) && divOf.get(pemilih) === produksiId && divOf.get(peer) === produksiId) {
      k++;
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
  return ganti;
}

type Baris = { nama: string; status: string; p: number | null; q: number | null; lama: number | null; baru: number | null };

describe('Uji perubahan · terbit gelombang ukur ulang dan E15', () => {
  let t: TestApp;
  let fajar: Agent;
  let irawan: Agent;
  let yuni: Agent;
  let siti: Agent;
  let budi: Agent;
  let produksiId: string;
  let operasionalId: string;
  let baruId: string;
  let sLama: SalinanTerbit;
  let sBaru: SalinanTerbit;

  beforeAll(async () => {
    t = await testApp({ skenario: 'g2' });
    fajar = await masuk(t, 'fajar@mitra-analis.example', 'analyst');
    irawan = await masuk(t, 'irawan@sinarcontoh.example', 'management');
    yuni = await masuk(t, 'yuni@sinarcontoh.example', 'hr_manager');
    siti = await masuk(t, 'siti@sinarcontoh.example', 'unit_head');
    budi = await masuk(t, 'budi@sinarcontoh.example', 'unit_head');
    const rina = await t.login('rina@sinarcontoh.example');
    const div = await t.db.select().from(units).where(and(eq(units.companyId, t.ids.sinarId), eq(units.kind, 'division')));
    produksiId = div.find((d) => d.name === 'Produksi')!.id;
    operasionalId = div.find((d) => d.name === 'Operasional')!.id;

    expect(await terbitkan(fajar)).toBe('1.0');
    await rina.post('/api/admin/ukur-ulang/salin-kuesioner').expect(200);
    const buka = addDays(wibDate(new Date()), 70);
    await rina.post('/api/admin/ukur-ulang').send({ startDate: buka, startTime: '08:00', endDate: addDays(buka, 14), endTime: '17:00' }).expect(200);
    const [baru] = await t.db.select().from(waves).where(eq(waves.previousWaveId, t.ids.waveId));
    baruId = baru.id;
    expect(await isiGelombangBaru(t, t.ids.waveId, baruId, produksiId)).toBeGreaterThan(20);
    const tutup = new Date(Date.now() - 60_000);
    await t.db.update(waves).set({ status: 'closed', startsAt: new Date(Date.now() - 14 * 86400000), endsAt: tutup, closedAt: tutup }).where(eq(waves.id, baruId));
    expect(await terbitkan(fajar)).toBe('1.0');
    sLama = (await versiBerlaku(t.db, t.ids.sinarId, t.ids.waveId))!.snapshot as SalinanTerbit;
    sBaru = (await versiBerlaku(t.db, t.ids.sinarId, baruId))!.snapshot as SalinanTerbit;
  }, 600_000);
  afterAll(async () => t?.close());

  it('salinan /2: dasar uji dan perubahan besar Produksi terdeteksi nyata, divisi lain tidak', () => {
    expect(sBaru.format).toBe('salinan-terbit/2');
    expect(sBaru.perubahan).toMatchObject({ metode: 'permutasi_berpasangan', putaran: 1000, gelombangLama: { id: t.ids.waveId, versi: '1.0', kunciDraf: sLama.kunciDraf } });
    expect(sLama.perubahan).toBeNull();
    const m = sBaru.pembaca.management.perubahan!;
    expect(m.orangKeduaGelombang).toBe(sLama.ringkasan.respons.selesai);
    expect(m.jaringan).toEqual([
      { kunci: 'dukungan', status: 'dihitung_ulang', butirSama: ['DUK-1'] },
      { kunci: 'informasi', status: 'sama', butirSama: ['INF-1', 'INF-2'] },
      { kunci: 'kolaborasi', status: 'sama', butirSama: ['KOL-1', 'KOL-2'] },
    ]);
    const inf = m.divisi.find((j) => j.jaringan === 'informasi')!.baris as Baris[];
    expect(inf.find((b) => b.nama === 'Produksi')).toMatchObject({ status: 'berubah_nyata' });
    expect(inf.find((b) => b.nama === 'Produksi')!.baru!).toBeGreaterThan(inf.find((b) => b.nama === 'Produksi')!.lama!);
    for (const b of inf.filter((x) => x.nama !== 'Produksi')) expect(b).toMatchObject({ status: 'tidak_berubah_nyata', p: 1 });
    // Jaringan lain tidak berubah sama sekali.
    for (const j of m.divisi.filter((x) => x.jaringan !== 'informasi')) for (const b of j.baris as Baris[]) expect(b.status).toBe('tidak_berubah_nyata');
    // Per temuan: semua temuan manajemen gelombang lama ikut, dengan arah perbaikan.
    expect(m.temuan.map((x) => x.kode)).toEqual(sLama.pembaca.management.temuan.map((x) => x.kode).filter((k) => m.temuan.some((y) => y.kode === k)));
    expect(new Set(m.temuan.map((x) => x.kode))).toEqual(new Set(sLama.pembaca.management.temuan.map((x) => x.kode)));
    const siloProduksi = m.temuan.filter((x) => x.jenis === 'silo' && x.jaringan === 'informasi');
    for (const x of siloProduksi) expect(x.status).toBe('berubah_nyata');
  });

  it('hasil deterministik: dihitung ulang dari data jawaban = isi salinan', async () => {
    const [wl, wb] = await Promise.all([t.db.select().from(waves).where(eq(waves.id, t.ids.waveId)), t.db.select().from(waves).where(eq(waves.id, baruId))]);
    const [dl, db] = await Promise.all([muatDataGelombang(t.db, t.ids.sinarId, t.ids.waveId, wl[0].pickLimit), muatDataGelombang(t.db, t.ids.sinarId, baruId, wb[0].pickLimit)]);
    const q = await t.db.select().from(questionnaires).where(inArray(questionnaires.waveId, [t.ids.waveId, baruId]));
    const items = (id: string) => q.find((x) => x.waveId === id)!.items as QuestionItem[];
    const m: MasukanUjiPerubahan = {
      lama: dl,
      baru: db,
      parameterLama: sLama.parameter,
      parameterBaru: sBaru.parameter,
      jaringan: bandingJaringan(items(t.ids.waveId), items(baruId)),
      temuan: sLama.temuanTerbit,
    };
    const a = ujiPerubahan(m);
    const b = ujiPerubahan({ ...m, lama: { ...dl, orang: [...dl.orang].reverse(), pilihan: [...dl.pilihan].reverse() } });
    expect(b).toEqual(a);
    const prod = a.divisi.find((j) => j.jaringan === 'informasi')!.baris.find((x) => x.divisiId === produksiId)!;
    const disimpan = (sBaru.pembaca.management.perubahan!.divisi.find((j) => j.jaringan === 'informasi')!.baris as Baris[]).find((x) => x.nama === 'Produksi')!;
    expect({ p: disimpan.p, q: disimpan.q, lama: disimpan.lama, baru: disimpan.baru }).toEqual({ p: prod.p, q: prod.q, lama: prod.lama, baru: prod.baru });
  });

  it('batas per peran: manajemen/HR agregat; kepala divisi hanya divisinya; tanpa identitas', async () => {
    const hr = sBaru.pembaca.hr_manager.perubahan!;
    expect(new Set(hr.temuan.map((x) => x.kode))).toEqual(new Set(sLama.pembaca.hr_manager.temuan.map((x) => x.kode)));
    const kp = sBaru.pembaca.unit_head[produksiId].perubahan!;
    for (const j of kp.divisi) expect(j.baris.map((b) => b.nama)).toEqual(['Produksi']);
    expect(new Set(kp.temuan.map((x) => x.kode))).toEqual(new Set(sLama.pembaca.unit_head[produksiId].temuan.map((x) => x.kode)));
    const ko = sBaru.pembaca.unit_head[operasionalId].perubahan!;
    for (const j of ko.divisi) expect(j.baris.map((b) => b.nama)).toEqual(['Operasional']);

    // Tanpa id, kode, atau nama lengkap pegawai di bagian perubahan.
    const pegawai = await t.db.select({ id: employees.id, kode: employees.code, nama: employees.name }).from(employees).where(eq(employees.companyId, t.ids.sinarId));
    const isi = JSON.stringify([sBaru.perubahan, sBaru.pembaca.management.perubahan, hr, ...Object.values(sBaru.pembaca.unit_head).map((d) => d.perubahan)]);
    for (const p of pegawai) {
      expect(isi).not.toContain(p.id);
      expect(isi).not.toContain(`"${p.kode}"`);
      if (p.nama.includes(' ')) expect(isi).not.toContain(p.nama);
    }
    // Id divisi juga tidak ada di bagian per pembaca (divisi ditulis dengan nama).
    expect(JSON.stringify(sBaru.pembaca.management.perubahan)).not.toContain(produksiId);

    // Layar E15 per peran.
    const s = (await siti.get('/api/hasil/perbandingan').expect(200)).body;
    expect(s.ujiPerubahan.tersedia).toBe(true);
    for (const j of s.divisi as { baris: { nama: string; uji: { status: string } }[] }[]) expect(j.baris.map((b) => b.nama)).toEqual(['Produksi']);
    const sInf = (s.divisi as { kunci: string; baris: { uji: { status: string; label: string } }[] }[]).find((j) => j.kunci === 'informasi')!;
    expect(sInf.baris[0].uji).toMatchObject({ status: 'berubah_nyata', label: 'Berubah nyata' });
    const bd = (await budi.get('/api/hasil/perbandingan').expect(200)).body;
    for (const j of bd.divisi as { baris: { nama: string; uji: { label: string } }[] }[]) {
      expect(j.baris.map((b) => b.nama)).toEqual(['Operasional']);
      expect(j.baris[0].uji.label).toBe('Belum berubah nyata');
    }
    const y = (await yuni.get('/api/hasil/perbandingan').expect(200)).body;
    expect(y.ujiPerubahan.tersedia).toBe(true);
    for (const p of pegawai) expect(JSON.stringify(y)).not.toContain(p.id);
  });

  it('E15 manajemen: status per temuan dan per divisi, kartu "N dari M temuan berubah nyata"', async () => {
    const b = (await irawan.get('/api/hasil/perbandingan').expect(200)).body;
    expect(b.keadaan).toBe('siap');
    const u = b.ujiPerubahan;
    expect(u).toMatchObject({ tersedia: true, putaran: 1000, total: b.temuan.length });
    expect(u.berubahNyata).toBeGreaterThan(0);
    expect(u.judul).toBe(`${u.berubahNyata} dari ${b.temuan.length} temuan berubah nyata sejak ${b.gelombangLama.bulan ?? b.gelombangLama.sebutan}.`);
    expect(u.kalimat).toMatch(/Uji permutasi 1\.000 putaran pada \d+ orang yang mengisi di kedua gelombang/);
    for (const x of b.temuan as { bisaDibandingkan: boolean; uji: { status: string; label: string; kalimat: string } | null }[]) {
      expect(x.uji).not.toBeNull();
      expect(['Berubah nyata', 'Berubah nyata · sesuai arah program', 'Berubah nyata · berlawanan arah', 'Belum berubah nyata', 'Belum bisa disimpulkan']).toContain(x.uji!.label);
      if (x.uji!.status === 'berubah_nyata' || x.uji!.status === 'tidak_berubah_nyata') expect(x.uji!.kalimat).toMatch(/^Uji permutasi pada orang yang mengisi di kedua gelombang: dari 1\.000 kali pengacakan/);
    }
    expect(b.temuan.filter((x: { uji: { status: string } }) => x.uji.status === 'berubah_nyata')).toHaveLength(u.berubahNyata);
    const inf = (b.divisi as { kunci: string; kalimatUji: string; baris: { nama: string; uji: { label: string; nada: string } }[] }[]).find((j) => j.kunci === 'informasi')!;
    expect(inf.baris.find((x) => x.nama === 'Produksi')!.uji).toMatchObject({ label: 'Berubah nyata', nada: 'info' });
    for (const x of inf.baris.filter((r) => r.nama !== 'Produksi')) expect(x.uji).toMatchObject({ label: 'Belum berubah nyata', nada: 'netral' });
    expect(inf.kalimatUji).toBe('Hanya Produksi yang berubah nyata. Selisih lain masih bisa muncul karena kebetulan.');
    expect(JSON.stringify(b)).not.toMatch(/\bAI\b|pustaka/i);
  });

  it('E15 jaringan dengan pertanyaan diubah: dibandingkan dari pertanyaan yang sama, angka kedua gelombang dihitung ulang', async () => {
    const b = (await irawan.get('/api/hasil/perbandingan').expect(200)).body;
    expect(b.dibandingkan.jaringan.find((j: { kunci: string }) => j.kunci === 'dukungan')).toMatchObject({ status: 'diubah', bisaDibandingkan: false, butirSama: ['DUK-1'] });
    expect(b.dibandingkan.kalimat).toBe('Dukungan dan saran dibandingkan hanya dari pertanyaan yang tetap sama; angka kedua gelombang dihitung ulang saat terbit.');
    const duk = b.divisi.find((j: { kunci: string }) => j.kunci === 'dukungan');
    expect(duk).toMatchObject({ bisaDibandingkan: true, dihitungUlang: { butirSama: ['DUK-1'] } });
    const disimpan = sBaru.pembaca.management.perubahan!.divisi.find((j) => j.jaringan === 'dukungan')!.baris as Baris[];
    for (const r of duk.baris as { nama: string; digabung: boolean; lama: number | null; baru: number | null; selisih: { teks: string }; uji: { status: string } }[]) {
      if (r.digabung) continue;
      const x = disimpan.find((y) => y.nama === r.nama)!;
      expect(r.lama).toBe(x.lama);
      expect(r.baru).toBe(x.baru);
      // Data dukungan tidak berubah: angka sama, tidak berubah nyata.
      expect(r.selisih.teks).toBe('Tidak berubah');
      expect(r.uji.status).toBe('tidak_berubah_nyata');
    }
    for (const x of (b.temuan as { jaringan: string; bisaDibandingkan: boolean; catatan: string; uji: { status: string } }[]).filter((y) => y.jaringan === 'dukungan')) {
      expect(x.bisaDibandingkan).toBe(true);
      expect(x.catatan).toMatch(/^Sebagian pertanyaan jaringan Dukungan dan saran diubah\. Angka kedua gelombang dihitung ulang hanya dengan pertanyaan yang sama \(DUK-1\)/);
    }
  });

  it('salinan /1 tetap terbaca: tanpa uji, selisih netral; uji dari versi lama yang sudah diganti juga tidak dipakai', async () => {
    const v = (await versiBerlaku(t.db, t.ids.sinarId, baruId))!;
    const asli = v.snapshot as SalinanTerbit;
    const satu = structuredClone(asli) as SalinanTerbit;
    satu.format = 'salinan-terbit/1';
    delete satu.perubahan;
    delete satu.pembaca.management.perubahan;
    delete satu.pembaca.hr_manager.perubahan;
    for (const d of Object.values(satu.pembaca.unit_head)) delete d.perubahan;
    await t.db.update(resultVersions).set({ snapshot: satu }).where(eq(resultVersions.id, v.id));
    try {
      for (const a of [irawan, siti]) {
        const b = (await a.get('/api/hasil/perbandingan').expect(200)).body;
        expect(b.keadaan).toBe('siap');
        expect(b.ujiPerubahan).toEqual({ tersedia: false, kalimat: expect.stringMatching(/^Uji perubahan antargelombang belum tersedia/) });
        for (const x of b.temuan) expect(x.uji).toBeNull();
        for (const j of b.divisi) {
          expect(j.kalimatUji).toBeNull();
          for (const r of j.baris) expect(r.uji).toBeNull();
        }
        expect(b.divisi.find((j: { kunci: string }) => j.kunci === 'informasi').baris.length).toBeGreaterThan(0);
      }
      const lain = structuredClone(asli);
      lain.perubahan!.gelombangLama.versi = '0.9';
      await t.db.update(resultVersions).set({ snapshot: lain }).where(eq(resultVersions.id, v.id));
      const b = (await irawan.get('/api/hasil/perbandingan').expect(200)).body;
      expect(b.ujiPerubahan.tersedia).toBe(false);
      expect(b.ujiPerubahan.kalimat).toMatch(/diterbitkan ulang setelah uji perubahan dihitung/);
    } finally {
      await t.db.update(resultVersions).set({ snapshot: asli }).where(eq(resultVersions.id, v.id));
    }
  });
});
