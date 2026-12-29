import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { testApp, type TestApp } from './helpers';
import { employees, units, waves } from '../src/db/schema';
import { muatDataGelombang } from '../src/modules/analisis/muat-data';
import { masukDraf } from '../src/modules/analisis/analisis.service';
import { analisisGelombang, type DataGelombang, type HasilAnalisis, type HipotesisAwal } from '../src/analisis';
import { acakIdData } from './acak-id';

/**
 * Seed G2 harus membuat mesin analisis menceritakan kanon §12 (docs/DATA-CONTOH-KANON.md):
 * T1 Produksi berpotensi silo di Berbagi informasi (3 dari 3 cara uji, Tinggi), T2 Gudang & Logistik–Produksi lewat
 * Dedy Saputra dan Andi Pratama, T3 Cabang Medan (dugaan, uji 11), T4 TI pusat informasi, T5 Pemasaran (bukan temuan),
 * tanpa hipotesis silo SDM/Keuangan/Pemasaran, dan uji 7 lolos. Urutan draf (dan kode T) mengikuti kanon §12.5:
 * T1 silo Produksi, T2 Gudang & Logistik–Produksi, T3 Medan, T4 TI, T5 Pemasaran. Hasil tidak bergantung pada UUID.
 */
describe('Seed G2 · cerita kanon §12 dari mesin analisis', () => {
  let t: TestApp;
  let data: DataGelombang;
  let hasil: HasilAnalisis;
  let draf: HipotesisAwal[];
  const divisi = new Map<string, string>();
  const departemen = new Map<string, string>();
  const kode = new Map<string, string>();

  beforeAll(async () => {
    t = await testApp({ skenario: 'g2' });
    const sinarId = t.ids.sinarId;
    const waveId = t.ids.waveId;
    for (const u of await t.db.select().from(units).where(eq(units.companyId, sinarId))) (u.kind === 'division' ? divisi : departemen).set(u.name, u.id);
    for (const e of await t.db.select().from(employees).where(eq(employees.companyId, sinarId))) kode.set(e.id, e.code);
    const [w] = await t.db.select().from(waves).where(eq(waves.id, waveId));
    data = await muatDataGelombang(t.db, sinarId, waveId, w.pickLimit);
    hasil = analisisGelombang(data);
    draf = hasil.hipotesis.filter(masukDraf);
  }, 240_000);
  afterAll(async () => t?.close());

  const id = (nama: string) => divisi.get(nama)!;
  const cari = (jenis: string, jaringan: string, ...kelompok: string[]) =>
    draf.filter((h) => h.jenis === jenis && h.jaringan === jaringan && kelompok.every((k) => h.kelompok.includes(k)));

  it('angka respons tetap: 140 diundang, 117 selesai, 6 sebagian, 17 belum mulai', () => {
    expect(hasil.respons.total).toMatchObject({ diundang: 140, selesai: 117, sebagian: 6, belumMulai: 17 });
  });

  it('T1: Produksi berpotensi silo di Berbagi informasi, 3 dari 3 cara uji, keyakinan Tinggi', () => {
    const [silo] = cari('silo', 'informasi', id('Produksi'));
    expect(silo).toBeDefined();
    expect(silo.caraTerpenuhi).toBe(3);
    expect(silo.caraBerlaku).toBe(3);
    expect(silo.lolosPermutasi).toBe(true);
    expect(silo.keyakinan).toMatchObject({ tingkat: 'tinggi', dugaan: false });
    expect(silo.kategori).toBe('alert');
    const info = hasil.jaringan.find((j) => j.kunci === 'informasi')!;
    expect(info.perDivisi.find((d) => d.divisiId === id('Produksi'))!.silo.labelSilo).toBe(true);
  });

  it('T4: Teknologi Informasi pusat informasi', () => {
    const [pusat] = cari('pusat_informasi', 'informasi', id('Teknologi Informasi'));
    expect(pusat).toBeDefined();
    expect(pusat.keyakinan.tingkat).not.toBe('bukan_temuan');
  });

  it('T2: kolaborasi Gudang & Logistik–Produksi bertumpu pada Dedy Saputra dan Andi Pratama', () => {
    const sedikit = draf.filter((h) => h.jenis === 'sedikit_orang');
    expect(sedikit).toHaveLength(1);
    const [s] = sedikit;
    expect(s.jaringan).toBe('kolaborasi');
    expect([...s.kelompok].sort()).toEqual([departemen.get('Gudang & Logistik'), id('Produksi')].sort());
    expect(s.orangKunci.map((o) => kode.get(o)).sort()).toEqual(['SC-0218', 'SC-0220']);
    expect(s.keyakinan.tingkat).toBe('sedang');
    // Arah pasangan kanonik: departemen lebih dulu, jadi judulnya "Gudang & Logistik … dengan Produksi".
    expect(s.kelompok).toEqual([departemen.get('Gudang & Logistik'), id('Produksi')]);
    expect(s.kunci).toBe(`sedikit:kolaborasi:${departemen.get('Gudang & Logistik')}:${id('Produksi')}`);
  });

  it('T3: Cabang Medan kurang terhubung di Dukungan dan saran, masih dugaan karena uji 11', () => {
    const medan = draf.filter((h) => h.jenis === 'kurang_terhubung');
    expect(medan).toHaveLength(1);
    expect(medan[0]).toMatchObject({ jaringan: 'dukungan', kelompok: ['cabang:Medan'] });
    expect(medan[0].keyakinan).toMatchObject({ tingkat: 'rendah', dugaan: true });
    expect(medan[0].ujiPerluPerhatian).toContain(11);
  });

  it('T5: Pemasaran hanya penyaring ke luar (bukan temuan); tanpa silo untuk SDM, Keuangan, Pemasaran', () => {
    const [penyaring] = cari('penyaring_ke_luar', 'informasi', id('Pemasaran'));
    expect(penyaring?.keyakinan.tingkat).toBe('bukan_temuan');
    for (const nama of ['SDM', 'Keuangan', 'Pemasaran']) {
      expect(hasil.hipotesis.filter((h) => h.jenis === 'silo' && h.kelompok.includes(id(nama)))).toEqual([]);
    }
    expect(draf.filter((h) => h.jenis === 'keterasingan')).toEqual([]);
    expect(draf).toHaveLength(5);
  });

  it('urutan draf = urutan T kanon §12.5: T1 Produksi, T2 Gudang & Logistik–Produksi, T3 Medan, T4 TI, T5 Pemasaran', () => {
    expect(draf.map((h) => h.kunci)).toEqual([
      `silo:informasi:${id('Produksi')}`,
      `sedikit:kolaborasi:${departemen.get('Gudang & Logistik')}:${id('Produksi')}`,
      'cabang:dukungan:Medan',
      `pusat:informasi:${id('Teknologi Informasi')}`,
      `penyaring:informasi:${id('Pemasaran')}`,
    ]);
    expect(draf.map((h) => [h.kategori, h.keyakinan.tingkat])).toEqual([
      ['alert', 'tinggi'],
      ['perlu_perhatian', 'sedang'],
      ['perlu_perhatian', 'rendah'],
      [null, 'tinggi'],
      [expect.anything(), 'bukan_temuan'],
    ]);
  });

  it('tanpa hipotesis sedikit orang ganda (divisi dan departemen bernama sama: Keuangan, SDM, TI, Pemasaran)', () => {
    const nama = new Map([...divisi].map(([n, i]) => [i, n]));
    for (const [n, i] of departemen) nama.set(i, n);
    for (const j of hasil.jaringan) {
      const label = j.sedikitOrang.map((s) => [nama.get(s.unitA), nama.get(s.unitB)].sort().join('–'));
      expect(new Set(label).size).toBe(label.length);
    }
    const kunci = hasil.hipotesis.map((h) => h.kunci);
    expect(new Set(kunci).size).toBe(kunci.length);
  });

  it('deterministik: UUID diganti dan urutan masukan diacak (8 kali) memberi hasil identik', () => {
    const dasar = JSON.parse(JSON.stringify(hasil));
    for (let run = 1; run <= 8; run++) {
      const acak = acakIdData(data, 1000 + run);
      expect(acak.kembalikan(analisisGelombang(acak.data))).toEqual(dasar);
    }
  }, 120_000);

  it('uji kualitas §12.6: uji 7 lolos; hanya uji 11 perlu perhatian (label Medan)', () => {
    const status = (no: number) => hasil.ujiKualitas.find((u) => u.no === no)!.status;
    expect(status(7)).toBe('lolos');
    expect(status(11)).toBe('perlu_perhatian');
    expect(hasil.ujiKualitas.filter((u) => u.status === 'perlu_perhatian').map((u) => u.no)).toEqual([11]);
  });

  // Temuan QA 3 (docs/QA-G2-PERSONA.md): penghubung sentral dulu menumpuk di Produksi (14 dari 16 di Berbagi informasi).
  it('penghubung sentral tersebar: Produksi ≤ 3 di Berbagi informasi (kanon §12.3), tidak ada divisi > separuh daftar', () => {
    const info = hasil.jaringan.find((j) => j.kunci === 'informasi')!;
    expect(info.perDivisi.find((d) => d.divisiId === id('Produksi'))!.peran.penghubung_sentral).toBeLessThanOrEqual(3);
    for (const j of hasil.jaringan.filter((x) => ['kolaborasi', 'informasi', 'dukungan'].includes(x.kunci))) {
      const total = j.perDivisi.reduce((a, d) => a + d.peran.penghubung_sentral, 0);
      for (const d of j.perDivisi) expect(d.peran.penghubung_sentral, `${j.kunci} ${d.divisiId}`).toBeLessThanOrEqual(total / 2);
    }
  });
});
