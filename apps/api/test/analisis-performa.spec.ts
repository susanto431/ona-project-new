import { describe, expect, it } from 'vitest';
import { analisisGelombang } from '../src/analisis';
import { buatDataSintetis, divisiBesar } from '../src/analisis/sintetis';

/**
 * Uji performa: 1.000 orang × 6 jaringan × 2.000 permutasi (parameter bawaan).
 * Dijalankan hanya bila UJI_PERFORMA=1 agar rangkaian uji biasa tetap cepat:
 *   UJI_PERFORMA=1 npx vitest run test/analisis-performa.spec.ts
 */
describe.skipIf(!process.env.UJI_PERFORMA)('Performa mesin analisis', () => {
  it('1.000 orang × 6 jaringan selesai jauh di bawah 60 detik', () => {
    const data = buatDataSintetis({ divisi: divisiBesar(1000, 10), jumlahJaringan: 6, seed: 3 });
    const mulai = performance.now();
    const hasil = analisisGelombang(data);
    const detik = (performance.now() - mulai) / 1000;
    console.log(`1.000 orang × 6 jaringan × ${hasil.parameter.jumlahPermutasi} permutasi: ${detik.toFixed(1)} detik; jackknife ${hasil.jaringan[0].jackknife?.putaran} putaran per jaringan`);
    expect(hasil.jaringan.filter((j) => !j.gabungan)).toHaveLength(6);
    expect(detik).toBeLessThan(60);
  }, 120_000);
});
