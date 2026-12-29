import { beforeAll, describe, expect, it } from 'vitest';
import { KUNCI_GABUNGAN, analisisGelombang, cariIdentitas, untukKepalaDivisi, untukManajemen, type DataGelombang, type HasilAnalisis } from '../src/analisis';
import { buatDataSintetis } from '../src/analisis/sintetis';
import { acakIdData } from './acak-id';

/**
 * Data sintetis berbentuk PT Sinar Contoh: 140 diundang, 117 selesai, 6 divisi
 * (Operasional 30/37, Produksi 31/40, Pemasaran 19/22, Teknologi Informasi 16/18, Keuangan 12/14, SDM 9/9).
 * Produksi dibuat rapat ke dalam, Teknologi Informasi terhubung ke semua divisi.
 * Uji menegaskan arah hasil, bukan angka persis papan.
 */
describe('Integrasi · PT Sinar Contoh sintetis', () => {
  let data: DataGelombang;
  let hasil: HasilAnalisis;
  let divisi: Record<string, string>;

  beforeAll(() => {
    data = buatDataSintetis();
    hasil = analisisGelombang(data);
    divisi = Object.fromEntries(data.unit.filter((u) => u.jenis === 'division').map((u) => [u.nama, u.id]));
  });

  const biasa = () => hasil.jaringan.filter((j) => !j.gabungan);

  it('tingkat respons: 117 dari 140 (83,6%) Baik; Produksi 31 dari 40 Perlu perhatian', () => {
    expect(hasil.respons.total).toMatchObject({ diundang: 140, selesai: 117, kategori: 'baik' });
    expect(hasil.respons.total.persen).toBeCloseTo(83.57, 2);
    const prod = hasil.respons.perDivisi.find((d) => d.divisiId === divisi.Produksi)!;
    expect(prod).toMatchObject({ selesai: 31, diundang: 40, kategori: 'perlu_perhatian' });
    const sdm = hasil.respons.perDivisi.find((d) => d.divisiId === divisi.SDM)!;
    expect(sdm).toMatchObject({ selesai: 9, diundang: 9, kategori: 'baik' });
  });

  it('tiga jaringan + Gabungan; hubungan berlapis dihitung dari ketiganya', () => {
    expect(hasil.jaringan.map((j) => j.kunci)).toEqual(['kolaborasi', 'informasi', 'dukungan', KUNCI_GABUNGAN]);
    expect(hasil.berlapis.pasanganGabungan).toBe(hasil.jaringan.find((j) => j.gabungan)!.jumlahHubungan);
    expect(hasil.berlapis.porsiBerlapis).toBeGreaterThan(0);
    for (const j of biasa()) {
      expect(j.jumlahTitik).toBe(140);
      expect(j.porsiLintasDivisi!).toBeLessThan(j.acuanAcakLintasDivisi!);
      expect(j.gini).toBeGreaterThan(0);
      expect(j.konsentrasi10).toBeGreaterThan(0.1);
    }
  });

  it('Produksi terdeteksi lebih ke dalam daripada acak di setiap jaringan, dan E-I-nya paling rendah', () => {
    for (const j of biasa()) {
      const prod = j.perDivisi.find((d) => d.divisiId === divisi.Produksi)!;
      expect(prod.silo.lebihKeDalam).toBe(true);
      expect(prod.silo.caraPermutasi).toBe(true);
      expect(['perlu_perhatian', 'alert']).toContain(prod.silo.kategori);
      const eiTerendah = Math.min(...j.perDivisi.map((d) => d.ukuran.indeksEI ?? Infinity));
      expect(prod.ukuran.indeksEI).toBe(eiTerendah);
      // Divisi lain tidak lebih ke dalam daripada pola acak.
      for (const d of j.perDivisi.filter((x) => x.divisiId !== divisi.Produksi)) expect(d.silo.lebihKeDalam).toBe(false);
    }
    const alert = biasa().filter((j) => j.perDivisi.find((d) => d.divisiId === divisi.Produksi)!.silo.kategori === 'alert');
    expect(alert.length).toBeGreaterThanOrEqual(1);
    for (const j of alert) expect(j.perDivisi.find((d) => d.divisiId === divisi.Produksi)!.silo.labelSilo).toBe(true);
  });

  it('Teknologi Informasi punya hubungan ke luar per anggota tertinggi dan menjadi pusat informasi', () => {
    for (const j of hasil.jaringan) {
      const ti = j.perDivisi.find((d) => d.divisiId === divisi['Teknologi Informasi'])!;
      expect(ti.ukuran.keLuarPerAnggota).toBe(Math.max(...j.perDivisi.map((d) => d.ukuran.keLuarPerAnggota ?? -1)));
      // TI "melayani banyak divisi": tidak pernah diberi label silo.
      expect(ti.silo.labelSilo).toBe(false);
    }
    const pusat = hasil.hipotesis.find((h) => h.jenis === 'pusat_informasi' && h.jaringan === 'informasi' && h.kelompok[0] === divisi['Teknologi Informasi']);
    expect(pusat).toBeDefined();
    expect(pusat!.lolosPermutasi).toBe(true);
    expect(pusat!.angka.porsiSebutan!).toBeGreaterThanOrEqual(2 * pusat!.angka.porsiPegawai!);
    expect(pusat!.kategori).toBeNull();
  });

  it('hipotesis silo Produksi ada dan merupakan temuan; T4-seperti tetap tanpa warna', () => {
    const silo = hasil.hipotesis.filter((h) => h.jenis === 'silo' && h.kelompok[0] === divisi.Produksi);
    expect(silo.length).toBeGreaterThanOrEqual(1);
    for (const h of silo) expect(h.keyakinan.tingkat).not.toBe('bukan_temuan');
    // Tidak ada hipotesis silo yang lolos untuk divisi selain Produksi.
    expect(hasil.hipotesis.filter((h) => h.jenis === 'silo' && h.kelompok[0] !== divisi.Produksi && h.keyakinan.tingkat !== 'bukan_temuan')).toEqual([]);
  });

  it('sebelas uji kualitas dengan status yang sah; uji 11 dijalankan dengan metode bawaan', () => {
    expect(hasil.ujiKualitas.map((u) => u.no)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    const status = Object.fromEntries(hasil.ujiKualitas.map((u) => [u.no, u.status]));
    expect(status[1]).toBe('lolos');
    expect(status[6]).toBe('informasi');
    expect(status[10]).toBe('belum_dijalankan');
    expect(['lolos', 'perlu_perhatian']).toContain(status[11]);
    for (const u of hasil.ujiKualitas) expect(['lolos', 'perlu_perhatian', 'gagal', 'informasi', 'belum_dijalankan']).toContain(u.status);
  });

  it('peran per jaringan: 10% teratas, daftar diuji jackknife penuh (117 putaran)', () => {
    for (const j of biasa()) {
      expect(j.peran.orangKunci.length).toBeGreaterThanOrEqual(14);
      expect(j.jackknife!.putaran).toBe(117);
      expect(j.jackknife!.sampel).toBe(false);
      for (const x of j.jackknife!.orangKunci) expect(x.bertahan).toBeGreaterThanOrEqual(0);
      const jumlahPeran = j.perDivisi.reduce((a, d) => a + d.peran.penghubung_sentral + d.peran.penjembatan_batas + d.peran.perantara_informasi, 0);
      expect(jumlahPeran).toBeLessThanOrEqual(3 * 15);
    }
  });

  it('tampilan manajemen dan kepala divisi tanpa identitas orang', () => {
    const id = data.orang.map((o) => o.id);
    const m = untukManajemen(hasil, data);
    expect(cariIdentitas(m, id)).toEqual([]);
    expect(m.temuan.length).toBeGreaterThan(0);
    expect(m.temuan.every((t) => t.keyakinan !== 'bukan_temuan')).toBe(true);
    const k = untukKepalaDivisi(hasil, data, divisi.Produksi);
    expect(k.divisi).toBe('Produksi');
    expect(cariIdentitas(k, id)).toEqual([]);
    expect(k.temuan.every((t) => t.unit.includes('Produksi'))).toBe(true);
    expect(k.jaringan.every((j) => j.divisi !== null && j.divisi.nama === 'Produksi')).toBe(true);
  });

  it('kelompok minimal 10: SDM (9 responden) digabung dan tidak diberi warna sendiri', () => {
    const h10 = analisisGelombang(data, { kelompokMinimal: 10, jumlahPermutasi: 200 });
    const m = untukManajemen(h10, data);
    const gab = m.respons.perKelompok.find((k) => k.nama.includes('SDM'))!;
    expect(gab.digabung).toBe(true);
    expect(gab.kategori).toBeNull();
    const k = untukKepalaDivisi(h10, data, divisi.SDM);
    expect(k.digabung).toBe(true);
    expect(k.divisi).toContain('SDM');
  });

  it('hasil sama persis bila dijalankan ulang dengan seed yang sama; seed beda tetap searah', () => {
    const a = analisisGelombang(data, { jumlahPermutasi: 300 });
    const b = analisisGelombang(data, { jumlahPermutasi: 300 });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    const c = analisisGelombang(data, { jumlahPermutasi: 300, seed: 99 });
    expect(c.jaringan[1].perDivisi.find((d) => d.divisiId === divisi.Produksi)!.silo.lebihKeDalam).toBe(true);
  });

  it('tidak bergantung pada UUID: id diganti UUID acak dan urutan masukan diacak (3 kali) memberi hasil identik', () => {
    const dasar = JSON.parse(JSON.stringify(analisisGelombang(data, { jumlahPermutasi: 300 })));
    for (let run = 1; run <= 3; run++) {
      const acak = acakIdData(data, run);
      expect(acak.kembalikan(analisisGelombang(acak.data, { jumlahPermutasi: 300 }))).toEqual(dasar);
    }
  });

  it('tanpa kode pegawai, urutan masukan yang diacak tetap memberi hasil identik (urut menurut id)', () => {
    const tanpaKode = { ...data, orang: data.orang.map(({ kode: _k, ...o }) => o) };
    const dasar = JSON.stringify(analisisGelombang(tanpaKode, { jumlahPermutasi: 300 }));
    const balik = { ...tanpaKode, orang: [...tanpaKode.orang].reverse(), unit: [...tanpaKode.unit].reverse(), pilihan: [...tanpaKode.pilihan].reverse() };
    expect(JSON.stringify(analisisGelombang(balik, { jumlahPermutasi: 300 }))).toBe(dasar);
  });

  it('metode "hanya responden lengkap": 117 titik dan uji 11 tidak dijalankan', () => {
    const h = analisisGelombang(data, { metodeDataHilang: 'lengkap', jumlahPermutasi: 200 });
    expect(h.modeUtama).toBe('responden_lengkap');
    expect(h.jaringan[0].jumlahTitik).toBe(117);
    expect(h.ujiKualitas[10].status).toBe('belum_dijalankan');
  });
});
