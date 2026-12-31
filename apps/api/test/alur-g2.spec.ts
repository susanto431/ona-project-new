import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { testApp, type TestApp } from './helpers';
import { accessApprovals, accessRequests, employees, respondents, sessions, units, users, waves } from '../src/db/schema';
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
const verifikasi = (t: TestApp, userId: string) => t.db.update(sessions).set({ identityVerifiedAt: new Date(), identityUsedAt: new Date() }).where(eq(sessions.userId, userId));

const KALIMAT_BAKU = 'Analisis hasil baru akan dirilis setelah survei ditutup dan diperiksa tim analis.';
const RENCANA = 'Dipasangkan dengan rekan senior untuk berbagi informasi lintas divisi setiap dua minggu.';
const NAMA_TOKOH = ['Lina Marlina', 'Dedy Saputra', 'Andi Pratama', 'Agus Setiawan', 'SC-0220', 'SC-0218', 'SC-0318'];

/**
 * Alur lintas peran Gelombang 2, ujung ke ujung lewat API (QA persona, docs/QA-G2-PERSONA.md):
 * tim analis menerbitkan → manajemen, HR manager, dan kepala divisi membaca → manajemen menetapkan program,
 * kepala divisi ikut → HR manager membuat tindak lanjut individu, atasan langsung melihatnya
 * → admin perusahaan menjadwalkan ukur ulang → pembaca tetap melihat hasil gelombang yang sudah terbit.
 */
describe('Alur G2 lintas peran (QA persona)', () => {
  let t: TestApp;
  let fajar: Agent;
  let irawan: Agent;
  let yuni: Agent;
  let yuniId: string;
  let siti: Agent;
  let rina: Agent;
  let produksiId: string;
  let programId: string;
  let pesertaProduksi: string;

  beforeAll(async () => {
    t = await testApp({ skenario: 'g2' });
    ({ a: fajar } = await masuk(t, 'fajar@mitra-analis.example', 'analyst'));
    ({ a: irawan } = await masuk(t, 'irawan@sinarcontoh.example', 'management'));
    ({ a: yuni, userId: yuniId } = await masuk(t, 'yuni@sinarcontoh.example', 'hr_manager'));
    ({ a: siti } = await masuk(t, 'siti@sinarcontoh.example', 'unit_head'));
    rina = await t.login('rina@sinarcontoh.example');
    const div = await t.db.select().from(units).where(and(eq(units.companyId, t.ids.sinarId), eq(units.kind, 'division')));
    produksiId = div.find((d) => d.name === 'Produksi')!.id;
    const setuju = await t.db
      .select({ eid: respondents.employeeId, code: employees.code })
      .from(accessApprovals)
      .innerJoin(accessRequests, eq(accessRequests.id, accessApprovals.requestId))
      .innerJoin(respondents, eq(respondents.id, accessApprovals.respondentId))
      .innerJoin(employees, eq(employees.id, respondents.employeeId))
      .where(and(eq(accessRequests.role, 'hr_manager'), eq(accessApprovals.decision, 'setuju'), eq(employees.divisionId, produksiId)));
    pesertaProduksi = setuju.find((x) => x.code !== 'SC-0102')!.eid;
  }, 240_000);
  afterAll(async () => t?.close());

  it('sebelum terbit: semua pembaca melihat kalimat baku, admin tidak punya akses hasil', async () => {
    expect((await irawan.get('/api/hasil').expect(200)).body.keadaan).toBe('belum_terbit');
    expect((await yuni.get('/api/hasil').expect(200)).body.keadaan).toBe('belum_terbit');
    expect((await siti.get('/api/unit/hasil').expect(200)).body.keadaan).toBe('belum_terbit');
    const p = (await irawan.get('/api/program').expect(200)).body;
    expect(p.keadaan).toBe('belum_terbit');
    expect(JSON.stringify(p)).toContain(KALIMAT_BAKU);
    await rina.get('/api/hasil').expect(403);
    // Temuan 2: belum ada yang berjalan, jadi tahap uji tidak boleh "Sedang berjalan".
    const uji = ((await irawan.get('/api/hasil').expect(200)).body.belum.tahap as { kunci: string; keterangan: string }[]).find((x) => x.kunci === 'uji');
    expect(uji?.keterangan).toBe('Menunggu analisis tim');
    expect((await rina.get('/api/admin/beranda').expect(200)).body.hasil).toBeNull();
  });

  it('tim analis: jalankan → tinjau uji → isi sifat kerja Keuangan → validasi → terbitkan Versi 1.0', async () => {
    await fajar.post('/api/analisis/jalankan').expect(200);
    await fajar.post('/api/analisis/uji/tinjau').expect(200);
    const sk = await fajar.get('/api/analisis/sifat-kerja').expect(200);
    for (const d of sk.body.divisi as { unitId: string; bisaIsi?: boolean }[]) {
      if (d.bisaIsi) await fajar.put(`/api/analisis/sifat-kerja/${d.unitId}`).send({ nilai: 'saling', alasan: 'Uraian jabatan: anggaran disusun bersama semua divisi.' }).expect(200);
    }
    const temuan = (await fajar.get('/api/analisis/temuan').expect(200)).body.temuan as { kode: string; status: string }[];
    for (const f of temuan) if (f.status === 'perlu_ditinjau') await fajar.post(`/api/analisis/temuan/${f.kode}/setujui`).send({ catatan: 'Sudah dicek dengan wawancara kepala divisi.' }).expect(200);
    const r = await fajar.post('/api/analisis/terbit').send({ sudahPeriksa: true, catatan: 'Versi pertama hasil survei jaringan kerja 2027.' }).expect(200);
    expect(r.body.versi).toBe('1.0');
  }, 600_000);

  it('manajemen, HR manager, kepala divisi membaca versi yang sama tanpa nama; admin tetap tanpa hasil', async () => {
    const m = (await irawan.get('/api/hasil').expect(200)).body;
    expect(m.keadaan).toBe('terbit');
    expect(m.versi.versi).toBe('1.0');
    const h = (await yuni.get('/api/hasil').expect(200)).body;
    expect(h.hasil.temuan.map((x: { kode: string }) => x.kode)).toEqual(m.hasil.temuan.map((x: { kode: string }) => x.kode));
    const k = (await siti.get('/api/unit/hasil').expect(200)).body;
    expect(k.keadaan).toBe('terbit');
    expect(k.divisi.nama).toBe('Produksi');
    for (const isi of [m, h, k]) for (const n of NAMA_TOKOH) expect(JSON.stringify(isi)).not.toContain(n);
    for (const u of ['/api/hasil', '/api/hasil/laporan', '/api/program', '/api/unit/hasil']) await rina.get(u).expect(403);
    // Temuan 5: beranda admin tahu hasil sudah terbit (tanpa isi).
    const b = (await rina.get('/api/admin/beranda').expect(200)).body;
    expect(b.hasil).toMatchObject({ versi: '1.0', gelombangIni: true });
    expect(JSON.stringify(b)).not.toMatch(/temuan|silo/i);
  });

  it('manajemen menetapkan program dari bank saran; kepala divisi Produksi melihat tawaran dan ikut', async () => {
    const d = (await irawan.get('/api/program').expect(200)).body;
    const t1 = d.temuan.find((x: { kode: string }) => x.kode === 'T1') ?? d.temuan[0];
    // PJ dari divisi lain (Yuni, SDM), supaya Produksi menerima tawaran ikut / tidak ikut.
    const pj = d.pjPilihan.find((x: { nama: string }) => x.nama === 'Yuni Astuti');
    const r = await irawan
      .post('/api/program')
      .send({ temuan: t1.kode, saran: t1.saran[0].kunci, nama: t1.saran[0].nama, pjEmployeeId: pj.id, target: t1.saran[0].target, tenggat: '2027-06-30', divisi: [produksiId] })
      .expect(200);
    programId = r.body.id;
    const tw = (await siti.get('/api/unit/program').expect(200)).body.tawaran as { id: string }[];
    expect(tw.map((x) => x.id)).toContain(programId);
    await siti.post(`/api/program/${programId}/keikutsertaan`).send({ ikut: true }).expect(200);
    const daftar = (await irawan.get('/api/program').expect(200)).body.program as { id: string }[];
    expect(daftar.map((x) => x.id)).toContain(programId);
    // HR manager membaca daftar yang sama, tidak bisa menetapkan.
    expect(((await yuni.get('/api/program').expect(200)).body.program as { id: string }[]).map((x) => x.id)).toContain(programId);
  });

  it('HR manager: kode email + alasan → data Produksi → tindak lanjut individu → atasan langsung melihat tanpa data jaringan', async () => {
    await verifikasi(t, yuniId);
    await yuni.post('/api/hr/data-identitas/buka').send({ lingkup: 'divisi', unitId: produksiId, tujuan: 'mentoring', alasan: 'Merancang program pendampingan berbagi informasi di Produksi' }).expect(200);
    const p = (await yuni.get('/api/hr/data-identitas/peserta').expect(200)).body;
    expect(p.peserta.map((x: { id: string }) => x.id)).toContain(pesertaProduksi);
    const tl = await yuni.post('/api/hr/tindak-lanjut').send({ employeeId: pesertaProduksi, jenis: 'mentoring', rencana: RENCANA, penanggungJawab: 'Kepala Divisi Produksi', tenggat: '2027-04-30' }).expect(200);
    expect(tl.body.dibagikanKe).toBe('Siti Rahmawati');
    const a = (await siti.get('/api/unit/tindak-lanjut-anggota').expect(200)).body;
    expect(a.catatan.some((c: { id: string; rencana: string }) => c.id === tl.body.id && c.rencana === RENCANA)).toBe(true);
    expect(JSON.stringify(a)).not.toMatch(/dipilihOleh|penghubung/i);
    // Manajemen tidak melihat catatan individu.
    await irawan.get('/api/hr/tindak-lanjut').expect(403);
    expect(JSON.stringify((await irawan.get('/api/program').expect(200)).body)).not.toContain(RENCANA);
  });

  // Keputusan PO 31 Des (temuan QA 8): kepala divisi yang membuka tindak lanjut anggota tim tercatat dengan jenis tersendiri,
  // paling banyak sekali sehari per orang; menyimpan catatan juga jenis tersendiri. Keduanya tidak dihitung sebagai pembukaan.
  it('E12: kepala divisi membuka tindak lanjut anggota tim berkali-kali → satu baris "Membuka tindak lanjut individu" hari ini', async () => {
    type Baris = { siapa: string; peran: string; kategori: string; kategoriLabel: string; kejadian: string };
    const sebelum = (await rina.get('/api/admin/riwayat-akses').expect(200)).body;
    for (let i = 0; i < 3; i++) await siti.get('/api/unit/tindak-lanjut-anggota').expect(200);
    const sesudah = (await rina.get('/api/admin/riwayat-akses').expect(200)).body;
    const sitiRows = (sesudah.items as Baris[]).filter((b) => b.siapa === 'Siti Rahmawati');
    const tl = sitiRows.filter((b) => b.kategori === 'tindak_lanjut');
    expect(tl).toHaveLength(1);
    expect(tl[0]).toMatchObject({ peran: 'Kepala divisi', kategoriLabel: 'Membuka tindak lanjut individu' });
    expect(sitiRows.some((b) => b.kategori === 'buka')).toBe(false);
    // Tidak ikut menambah hitungan "pembukaan data dengan identitas peserta".
    expect(sesudah.ringkasan.bukaGelombang.jumlah).toBe(sebelum.ringkasan.bukaGelombang.jumlah);

    // Menyimpan catatan: jenis "Menyimpan catatan", baik HR manager maupun atasan langsung.
    const catatan = (await siti.get('/api/unit/tindak-lanjut-anggota').expect(200)).body.catatan as { id: string }[];
    await siti.patch(`/api/unit/tindak-lanjut-anggota/${catatan[0].id}`).send({ status: 'berjalan', kemajuan: 'Sudah mulai.' }).expect(200);
    const simpan = (await rina.get('/api/admin/riwayat-akses?jenis=simpan_catatan').expect(200)).body.items as Baris[];
    expect(simpan.length).toBeGreaterThanOrEqual(2);
    expect(simpan.every((b) => b.kategori === 'simpan_catatan' && b.kategoriLabel === 'Menyimpan catatan')).toBe(true);
    expect(simpan.map((b) => b.siapa)).toEqual(expect.arrayContaining(['Siti Rahmawati', 'Yuni Astuti']));

    // Filter Jenis memuat kedua jenis baru.
    const jenis = (sesudah.jenisPilihan as { value: string; label: string }[]).map((j) => j.label);
    expect(jenis).toEqual(expect.arrayContaining(['Membuka data dengan identitas peserta', 'Membuka tindak lanjut individu', 'Menyimpan catatan']));
    const hanyaTl = (await rina.get('/api/admin/riwayat-akses?jenis=tindak_lanjut').expect(200)).body.items as Baris[];
    expect(hanyaTl.map((b) => b.siapa)).toEqual(['Siti Rahmawati']);
  });

  it('admin perusahaan menjadwalkan ukur ulang; pembaca tetap melihat Versi 1.0, program, dan tindak lanjut', async () => {
    // Keputusan PO 31 Des: menu Perbandingan antargelombang baru tampil setelah ukur ulang dijadwalkan.
    for (const a of [irawan, yuni, siti]) expect((await a.get('/api/auth/me').expect(200)).body.ukurUlangTerjadwal).toBe(false);
    await rina.post('/api/admin/ukur-ulang/salin-kuesioner').expect(200);
    // Kuesioner disalin, jadwal belum disimpan: menu masih tersembunyi.
    expect((await irawan.get('/api/auth/me').expect(200)).body.ukurUlangTerjadwal).toBe(false);
    const buka = addDays(wibDate(new Date()), 160);
    const r = await rina.post('/api/admin/ukur-ulang').send({ startDate: buka, startTime: '08:00', endDate: addDays(buka, 14), endTime: '17:00' }).expect(200);
    expect(r.body.status).toBe('terjadwal');
    for (const a of [irawan, yuni, siti]) expect((await a.get('/api/auth/me').expect(200)).body.ukurUlangTerjadwal).toBe(true);
    expect((await rina.get('/api/auth/me').expect(200)).body.ukurUlangTerjadwal).toBe(false);
    const baru = await t.db.select().from(waves).where(eq(waves.previousWaveId, t.ids.waveId));
    expect(baru).toHaveLength(1);
    // Temuan 5: beranda admin membaca gelombang ukur ulang (draf) dengan tanggal tersimpan dan hasil gelombang sebelumnya.
    const b = (await rina.get('/api/admin/beranda').expect(200)).body;
    expect(b.wave).toMatchObject({ status: 'draft', ukurUlang: true });
    expect(b.wave.schedule?.startDate).toBe(buka);
    expect(b.hasil).toMatchObject({ versi: '1.0', gelombangIni: false });
    // Beranda tim analis tetap Ruang analisis selama gelombang ukur ulang masih draf.
    expect((await fajar.get('/api/auth/me').expect(200)).body.home).toBe('/analisis');

    const m = (await irawan.get('/api/hasil').expect(200)).body;
    expect(m).toMatchObject({ keadaan: 'terbit', versi: { versi: '1.0' } });
    expect((await siti.get('/api/unit/hasil').expect(200)).body.keadaan).toBe('terbit');
    expect(((await irawan.get('/api/program').expect(200)).body.program as { id: string }[]).map((x) => x.id)).toContain(programId);
    expect(((await siti.get('/api/unit/program').expect(200)).body.tawaran as { id: string }[]).map((x) => x.id)).toContain(programId);
    await verifikasi(t, yuniId);
    expect((await yuni.get('/api/hr/data-identitas').expect(200)).body.keadaan).toBe('siap');
    expect((await yuni.get('/api/hr/tindak-lanjut').expect(200)).body.catatan.length).toBeGreaterThan(0);
    // Perbandingan belum tersedia sampai gelombang ukur ulang ditutup dan terbit.
    const pb = (await irawan.get('/api/hasil/perbandingan').expect(200)).body;
    expect(JSON.stringify(pb)).not.toContain('"siap"');
  });

  // Temuan QA (docs/QA-G2-PERSONA.md, temuan 1): dulu, setelah ukur ulang dijadwalkan, E12 membaca gelombang draf baru,
  // sehingga pembukaan data dengan identitas peserta atas hasil gelombang yang sudah terbit tidak terlihat admin.
  it('E12 tetap menampilkan pembukaan data dengan identitas peserta gelombang terbit setelah ukur ulang dijadwalkan', async () => {
    const [terbit] = await t.db.select().from(waves).where(eq(waves.id, t.ids.waveId));
    const e12 = (await rina.get('/api/admin/riwayat-akses').expect(200)).body;
    expect(e12.gelombang?.nama).toBe(terbit.name);
    expect(e12.ringkasan.bukaGelombang.jumlah).toBeGreaterThan(0);
    const bukaYuni = (e12.items as { siapa: string; kategori: string }[]).filter((b) => b.kategori === 'buka' && b.siapa === 'Yuni Astuti');
    expect(bukaYuni.length).toBeGreaterThan(0);
    // Filter jenis "buka" memberi baris yang sama.
    const hanyaBuka = (await rina.get('/api/admin/riwayat-akses?jenis=buka').expect(200)).body.items as { kategori: string }[];
    expect(hanyaBuka.length).toBeGreaterThanOrEqual(bukaYuni.length);
    expect(hanyaBuka.every((b) => b.kategori === 'buka')).toBe(true);
  });
});
