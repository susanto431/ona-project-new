import { describe, expect, it } from 'vitest';
import {
  BetweennessInkremental,
  PARAMETER_BAWAAN,
  analisisSedikitOrang,
  benjaminiHochberg,
  bentukGraf,
  betweenness,
  binomialAtas,
  buatAcak,
  cariIdentitas,
  distribusiPermutasi,
  gabungKelompokKecil,
  gini,
  grafDariPasangan,
  indeksEI,
  jackknife,
  kategoriKecenderunganKeDalam,
  kategoriMenurutJumlahJaringan,
  kategoriTingkatRespons,
  kategoriUjiKualitas,
  konsentrasiTeratas,
  nilaiKeyakinan,
  pastikanTanpaIdentitas,
  peluangKeDalam,
  siapkanDasar,
  siapkanParameter,
  taksirKecenderunganKeDalam,
  teratas,
  timbalBalik,
  ujiEITerkendali,
  ukuranKelompok,
  uji10Informan,
  uji1TingkatRespons,
  uji5KemiripanJaringan,
  type BuktiTemuan,
  type DataGelombang,
  type Graf,
  type UnitPola,
} from '../src/analisis';

/** Graf dari daftar sisi berarah; `tak` = tambahkan juga arah sebaliknya. */
function graf(n: number, sisi: [number, number][], tak = false): Graf {
  const set = new Set<string>();
  const p: number[] = [];
  for (const [u, v] of sisi) {
    for (const [a, b] of tak ? [[u, v], [v, u]] : [[u, v]]) {
      if (set.has(`${a},${b}`)) continue;
      set.add(`${a},${b}`);
      p.push(a, b);
    }
  }
  return grafDariPasangan(n, Array.from({ length: n }, (_, i) => `o${i}`), Int32Array.from(p));
}
const dekat = (a: ArrayLike<number>, b: number[]) => Array.from(a).forEach((x, i) => expect(x).toBeCloseTo(b[i], 10));

describe('Betweenness Brandes (Freeman 1977)', () => {
  it('graf garis tak berarah 0–1–2–3: titik tengah 2/3, ujung 0', () => {
    dekat(betweenness(graf(4, [[0, 1], [1, 2], [2, 3]], true), { berarah: false }), [0, 2 / 3, 2 / 3, 0]);
  });

  it('graf garis berarah 0 → 1 → 2: titik tengah 1 ÷ ((n−1)(n−2)) = 0,5', () => {
    dekat(betweenness(graf(3, [[0, 1], [1, 2]]), { berarah: true }), [0, 0.5, 0]);
    dekat(betweenness(graf(3, [[0, 1], [1, 2]]), { berarah: true, normalisasi: false }), [0, 1, 0]);
  });

  it('bintang tak berarah: pusat 1, daun 0; bintang yang hanya masuk ke pusat: semua 0', () => {
    const daun: [number, number][] = [[0, 1], [0, 2], [0, 3], [0, 4]];
    dekat(betweenness(graf(5, daun, true), { berarah: false }), [1, 0, 0, 0, 0]);
    dekat(betweenness(graf(5, daun.map(([a, b]) => [b, a] as [number, number])), { berarah: true }), [0, 0, 0, 0, 0]);
  });

  it('dua segitiga dengan jembatan 2–3: kedua ujung jembatan 6 ÷ 10 = 0,6', () => {
    const g = graf(6, [[0, 1], [1, 2], [0, 2], [3, 4], [4, 5], [3, 5], [2, 3]], true);
    dekat(betweenness(g, { berarah: false }), [0, 0, 0.6, 0.6, 0, 0]);
    // Berarah simetris = tak berarah dengan pasangan berurutan; normalisasinya sama.
    dekat(betweenness(g, { berarah: true }), [0, 0, 0.6, 0.6, 0, 0]);
  });

  it('lingkaran 4 titik: dua jalur terpendek dibagi rata (0,5 per titik, 1/6 ternormalisasi)', () => {
    dekat(betweenness(graf(4, [[0, 1], [1, 2], [2, 3], [3, 0]], true), { berarah: false }), [1 / 6, 1 / 6, 1 / 6, 1 / 6]);
  });

  it('inkremental sama persis dengan hitung ulang penuh (jackknife apa adanya dan imputasi)', () => {
    const acak = buatAcak(5);
    const n = 40;
    const orang = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, divisiId: `d${i % 4}`, diundang: true, status: (i % 7 === 0 ? 'not_started' : 'complete') as 'complete' | 'not_started' }));
    const pilihan = [];
    for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) pilihan.push({ pemilihId: `p${i}`, itemCode: 'A-1', rekanId: `p${Math.floor(acak() * n)}` });
    const data: DataGelombang = { orang, unit: [], butir: [{ code: 'A-1', network: 'a', networkLabel: 'A' }], pilihan, batasPilihan: 10 };
    const dasar = siapkanDasar(data);
    for (const mode of ['apa_adanya', 'imputasi_timbal_balik'] as const) {
      const g = bentukGraf(dasar, dasar.jaringan[0].sisi, mode);
      const ink = new BetweennessInkremental(g);
      for (const r of [1, 2, 9, 20, 33]) {
        const gr = bentukGraf(dasar, dasar.jaringan[0].sisi, mode, new Set([r]));
        const penuh = betweenness(gr, { berarah: true, normalisasi: false });
        dekat(ink.mentahVarian(gr, r).nilai, Array.from(penuh));
      }
    }
  });
});

describe('Ukuran per kelompok, E-I, timbal balik', () => {
  it('indeks E-I Krackhardt & Stern: (E − I) ÷ (E + I)', () => {
    expect(indeksEI(3, 1)).toBe(0.5);
    expect(indeksEI(0, 4)).toBe(-1);
    expect(indeksEI(4, 0)).toBe(1);
    expect(indeksEI(0, 0)).toBe(0);
  });

  it('kerapatan dalam, ke luar per anggota, dan E-I dari hubungan yang dikirim anggota', () => {
    // A = {0, 1}, B = {2, 3}. 0→1, 1→0, 0→2, 2→3.
    const g = graf(4, [[0, 1], [1, 0], [0, 2], [2, 3]]);
    const [a, b] = ukuranKelompok(g, Int32Array.from([0, 0, 1, 1]), 2);
    expect(a).toMatchObject({ sisiDalam: 2, sisiKeLuar: 1, kerapatanDalam: 1, keLuarPerAnggota: 0.5, sebutanMasukDariLuar: 0 });
    expect(a.indeksEI).toBeCloseTo(-1 / 3, 12);
    expect(b).toMatchObject({ sisiDalam: 1, sisiKeLuar: 0, kerapatanDalam: 0.5, keLuarPerAnggota: 0, indeksEI: -1, sebutanMasukDariLuar: 1 });
  });

  it('timbal balik per pasangan; kesepakatan dua pihak hanya pasangan yang keduanya mengisi', () => {
    const g = graf(3, [[0, 1], [1, 0], [0, 2]]);
    expect(timbalBalik(g)).toEqual({ terhubung: 2, saling: 1, porsi: 0.5 });
    const g2 = { ...g, pengirim: Uint8Array.from([1, 1, 0]) };
    expect(timbalBalik(g2, true)).toEqual({ terhubung: 1, saling: 1, porsi: 1 });
  });
});

describe('Konsentrasi dan Gini', () => {
  it('Gini 0 bila merata, 1 bila semua sebutan ke satu orang, 1/3 untuk 1–2–3–4', () => {
    expect(gini([5, 5, 5, 5])).toBe(0);
    expect(gini([0, 0, 0, 10])).toBeCloseTo(1, 12);
    expect(gini([1, 2, 3, 4])).toBeCloseTo(1 / 3, 12);
    expect(gini([0, 0, 0])).toBe(0);
  });

  it('10% teratas menerima porsi sebutan; merata = 10%', () => {
    expect(konsentrasiTeratas(new Array(20).fill(3), 0.1)).toBeCloseTo(0.1, 12);
    expect(konsentrasiTeratas([10, 0, 0, 0, 0, 0, 0, 0, 0, 0], 0.1)).toBe(1);
  });

  it('teratas: k = ⌈10% × n⌉, nilai yang sama di batas ikut, nilai 0 tidak diberi peran', () => {
    expect(teratas([9, 1, 1, 1, 1, 1, 1, 1, 1, 1], 0.1)).toEqual([0]);
    expect(teratas([9, 9, 1, 1, 1, 1, 1, 1, 1, 1], 0.1)).toEqual([0, 1]);
    expect(teratas(new Array(10).fill(0), 0.1)).toEqual([]);
    expect(teratas([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 0.1)).toEqual([10, 9]);
  });
});

describe('Benjamini–Hochberg (1995)', () => {
  it('contoh empat p-value', () => {
    const r = benjaminiHochberg([0.01, 0.04, 0.03, 0.005], 0.05);
    dekat(r.q, [0.02, 0.04, 0.04, 0.02]);
    expect(r.signifikan).toEqual([true, true, true, true]);
    expect(benjaminiHochberg([0.01, 0.04, 0.03, 0.005], 0.03).signifikan).toEqual([true, false, false, true]);
  });

  it('contoh 15 p-value dari makalah aslinya: 4 hipotesis ditolak pada 0,05', () => {
    const p = [0.0001, 0.0004, 0.0019, 0.0095, 0.0201, 0.0278, 0.0298, 0.0344, 0.0459, 0.324, 0.4262, 0.5719, 0.6528, 0.759, 1];
    const r = benjaminiHochberg(p, 0.05);
    expect(r.signifikan.filter(Boolean).length).toBe(4);
    expect(r.signifikan.slice(0, 4)).toEqual([true, true, true, true]);
    expect(benjaminiHochberg([], 0.05)).toEqual({ q: [], signifikan: [] });
  });

  it('uji binomial atas: P(X ≥ k)', () => {
    expect(binomialAtas(0, 5, 0.3)).toBe(1);
    expect(binomialAtas(5, 5, 0.5)).toBeCloseTo(1 / 32, 12);
    expect(binomialAtas(1, 3, 0.5)).toBeCloseTo(7 / 8, 12);
  });
});

describe('Determinisme seed', () => {
  it('seed sama → urutan sama; seed beda → urutan beda', () => {
    const a = buatAcak(42);
    const b = buatAcak(42);
    const c = buatAcak(43);
    const xa = Array.from({ length: 5 }, () => a());
    expect(Array.from({ length: 5 }, () => b())).toEqual(xa);
    expect(Array.from({ length: 5 }, () => c())).not.toEqual(xa);
    xa.forEach((x) => expect(x >= 0 && x < 1).toBe(true));
  });

  it('distribusi permutasi dan uji terkendali sama persis untuk seed yang sama', () => {
    const g = graf(8, [[0, 1], [1, 0], [2, 3], [3, 2], [0, 4], [4, 5], [5, 6], [6, 7], [7, 4], [1, 2]]);
    const kel = Int32Array.from([0, 0, 0, 0, 1, 1, 1, 1]);
    const d1 = distribusiPermutasi(g, kel, 2, 300, buatAcak(1));
    const d2 = distribusiPermutasi(g, kel, 2, 300, buatAcak(1));
    expect(Array.from(d1.ei)).toEqual(Array.from(d2.ei));
    const uk = ukuranKelompok(g, kel, 2);
    expect(ujiEITerkendali(uk, 8, 300, buatAcak(9))).toEqual(ujiEITerkendali(uk, 8, 300, buatAcak(9)));
  });
});

describe('Pola acak terkendali untuk uji silo', () => {
  it('θ ditaksir agar hubungan ke dalam yang diharapkan = yang teramati', () => {
    const uk = [
      { kelompok: 0, anggota: 10, pengirim: 10, sisiDalam: 36, sisiKeLuar: 4, sebutanMasukDariLuar: 5, kerapatanDalam: null, keLuarPerAnggota: null, indeksEI: -0.8 },
      { kelompok: 1, anggota: 10, pengirim: 10, sisiDalam: 14, sisiKeLuar: 26, sebutanMasukDariLuar: 10, kerapatanDalam: null, keLuarPerAnggota: null, indeksEI: 0.3 },
    ];
    const theta = taksirKecenderunganKeDalam(uk, 20);
    const harapan = uk.reduce((a, u) => a + 40 * peluangKeDalam(theta, u.anggota, 20), 0);
    expect(harapan).toBeCloseTo(50, 6);
    // Kelompok 0 lebih ke dalam daripada kelompok lain berukuran sama; kelompok 1 tidak.
    const r = ujiEITerkendali(uk, 20, 2000, buatAcak(3)).hasil;
    expect(r[0]!.pBawah).toBeLessThan(0.05);
    expect(r[1]!.pBawah).toBeGreaterThan(0.5);
  });
});

describe('Bentuk graf dan data hilang', () => {
  const data: DataGelombang = {
    orang: [
      { id: 'a', divisiId: 'x', diundang: true, status: 'complete' },
      { id: 'b', divisiId: 'x', diundang: true, status: 'complete' },
      { id: 'c', divisiId: 'y', diundang: true, status: 'complete' },
      { id: 'd', divisiId: 'y', diundang: true, status: 'not_started' },
      { id: 'e', divisiId: 'y', diundang: true, status: 'partial' },
    ],
    unit: [],
    butir: [
      { code: 'K-1', network: 'k', networkLabel: 'K' },
      { code: 'K-2', network: 'k', networkLabel: 'K' },
      { code: 'T-1', network: 't', networkLabel: 'T', kind: 'teks' },
    ],
    pilihan: [
      { pemilihId: 'a', itemCode: 'K-1', rekanId: 'b' },
      { pemilihId: 'a', itemCode: 'K-2', rekanId: 'b' }, // pasangan sama di butir lain: satu hubungan
      { pemilihId: 'a', itemCode: 'K-1', rekanId: 'd' },
      { pemilihId: 'b', itemCode: 'K-2', rekanId: 'a' },
      { pemilihId: 'c', itemCode: 'K-1', rekanId: 'd' },
      { pemilihId: 'c', itemCode: 'K-1', rekanId: 'c' }, // diri sendiri: dibuang
      { pemilihId: 'e', itemCode: 'K-1', rekanId: 'a' }, // jawaban sebagian: tidak dipakai
    ],
    batasPilihan: 10,
  };

  it('apa adanya: semua peserta jadi titik, hanya responden lengkap yang mengirim', () => {
    const dasar = siapkanDasar(data);
    expect(dasar.jaringan.map((j) => j.kunci)).toEqual(['k']);
    expect(dasar.pilihanDibuang).toBe(1);
    const g = bentukGraf(dasar, dasar.jaringan[0].sisi, 'apa_adanya');
    expect(g.n).toBe(5);
    expect(g.jumlahSisi).toBe(4);
    expect(Array.from(g.pengirim)).toEqual([1, 1, 1, 0, 0]);
  });

  it('imputasi timbal balik: hubungan ke yang belum mengisi dianggap dibalas', () => {
    const dasar = siapkanDasar(data);
    const g = bentukGraf(dasar, dasar.jaringan[0].sisi, 'imputasi_timbal_balik');
    expect(g.jumlahSisi).toBe(6); // + d→a, d→c
    const d = g.ids.indexOf('d');
    expect(Array.from(g.keluar.subarray(g.keluarAwal[d], g.keluarAwal[d + 1])).map((i) => g.ids[i]).sort()).toEqual(['a', 'c']);
  });

  it('responden lengkap: hanya responden lengkap dan hubungan di antara mereka', () => {
    const dasar = siapkanDasar(data);
    const g = bentukGraf(dasar, dasar.jaringan[0].sisi, 'responden_lengkap');
    expect(g.ids).toEqual(['a', 'b', 'c']);
    expect(g.jumlahSisi).toBe(2);
  });
});

describe('Jackknife pada contoh kecil', () => {
  it('pusat yang jawabannya dikeluarkan kehilangan betweenness di 1 dari 10 putaran (bertahan 90%)', () => {
    // 10 responden; 0 = pusat: semua memilih 0 dan 0 memilih semua.
    const orang = Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, divisiId: i < 5 ? 'x' : 'y', diundang: true, status: 'complete' as const }));
    const pilihan = [];
    for (let i = 1; i < 10; i++) pilihan.push({ pemilihId: `p${i}`, itemCode: 'A-1', rekanId: 'p0' }, { pemilihId: 'p0', itemCode: 'A-1', rekanId: `p${i}` });
    const data: DataGelombang = { orang, unit: [], butir: [{ code: 'A-1', network: 'a', networkLabel: 'A' }], pilihan, batasPilihan: 10 };
    const dasar = siapkanDasar(data);
    const g = bentukGraf(dasar, dasar.jaringan[0].sisi, 'apa_adanya');
    const kel = (gg: Graf) => Int32Array.from(gg.ids.map((id) => (Number(id.slice(1)) < 5 ? 0 : 1)));
    const j = jackknife(dasar, dasar.jaringan[0].sisi, 'apa_adanya', g, kel, { orangKunci: ['p0'], penghubungSentral: ['p0'], penjembatanBatas: [] }, 0.1, { maksPutaran: 0, anggaranKerja: 0 }, buatAcak(1));
    expect(j.putaran).toBe(10);
    expect(j.sampel).toBe(false);
    expect(j.orangKunci.get('p0')).toBeCloseTo(0.9, 12);
    expect(j.penghubungSentral.get('p0')).toBe(1);
    // Mode responden lengkap: orangnya ikut keluar di putarannya sendiri.
    const g2 = bentukGraf(dasar, dasar.jaringan[0].sisi, 'responden_lengkap');
    const j2 = jackknife(dasar, dasar.jaringan[0].sisi, 'responden_lengkap', g2, kel, { orangKunci: ['p0'], penghubungSentral: ['p0'], penjembatanBatas: [] }, 0.1, { maksPutaran: 0, anggaranKerja: 0 }, buatAcak(1));
    expect(j2.orangKunci.get('p0')).toBeCloseTo(0.9, 12);
    expect(j2.penghubungSentral.get('p0')).toBeCloseTo(0.9, 12);
  });

  it('putaran dibatasi anggaran kerja secara deterministik (minimal 30)', () => {
    const orang = Array.from({ length: 60 }, (_, i) => ({ id: `p${i}`, divisiId: 'x', diundang: true, status: 'complete' as const }));
    const pilihan = orang.map((o, i) => ({ pemilihId: o.id, itemCode: 'A-1', rekanId: `p${(i + 1) % 60}` }));
    const data: DataGelombang = { orang, unit: [], butir: [{ code: 'A-1', network: 'a', networkLabel: 'A' }], pilihan, batasPilihan: 10 };
    const dasar = siapkanDasar(data);
    const g = bentukGraf(dasar, dasar.jaringan[0].sisi, 'apa_adanya');
    const kel = (gg: Graf) => new Int32Array(gg.n);
    const jalan = () => jackknife(dasar, dasar.jaringan[0].sisi, 'apa_adanya', g, kel, { orangKunci: [], penghubungSentral: [], penjembatanBatas: [] }, 0.1, { maksPutaran: 0, anggaranKerja: 1 }, buatAcak(4));
    expect(jalan().putaran).toBe(30);
    expect(jalan().sampel).toBe(true);
  });
});

describe('Penggabungan kelompok kecil (< 5 orang)', () => {
  it('kelompok terkecil digabung dengan kelompok terkecil berikutnya', () => {
    const r = gabungKelompokKecil(
      [
        { id: 'A', nama: 'Keuangan', ukuran: 9 },
        { id: 'B', nama: 'SDM', ukuran: 3 },
        { id: 'C', nama: 'Produksi', ukuran: 12 },
        { id: 'D', nama: 'Legal', ukuran: 4 },
      ],
      5,
    );
    expect(r.gabungan.map((g) => [g.nama, g.ukuran, g.digabung])).toEqual([
      ['Keuangan', 9, false],
      ['Produksi', 12, false],
      ['SDM + Legal', 7, true],
    ]);
    expect(r.petaKe.get('B')).toBe(r.petaKe.get('D'));
  });

  it('contoh E11: batas 10 menggabung SDM (9) ke Keuangan (12)', () => {
    const r = gabungKelompokKecil(
      [
        { id: 'keu', nama: 'Keuangan', ukuran: 12 },
        { id: 'sdm', nama: 'SDM', ukuran: 9 },
        { id: 'ti', nama: 'Teknologi Informasi', ukuran: 16 },
      ],
      10,
    );
    expect(r.petaKe.get('sdm')).toBe(r.petaKe.get('keu'));
    expect(r.gabungan.find((g) => g.anggota.includes('sdm'))!.nama).toBe('SDM + Keuangan');
  });

  it('departemen kecil naik ke divisi induknya; semua kecil tetap ditandai terlalu kecil', () => {
    const r = gabungKelompokKecil(
      [
        { id: 'ops', nama: 'Operasional', ukuran: 20 },
        { id: 'gud', nama: 'Gudang', ukuran: 3, indukId: 'ops' },
      ],
      5,
    );
    expect(r.gabungan).toHaveLength(1);
    expect(r.gabungan[0]).toMatchObject({ nama: 'Operasional', ukuran: 23, digabung: true });
    const kecil = gabungKelompokKecil(
      [
        { id: 'a', nama: 'A', ukuran: 1 },
        { id: 'b', nama: 'B', ukuran: 2 },
      ],
      5,
    );
    expect(kecil.gabungan).toHaveLength(1);
    expect(kecil.gabungan[0].tetapTerlaluKecil).toBe(true);
  });

  it('keluaran agregat tidak boleh memuat identitas orang', () => {
    expect(cariIdentitas({ a: [{ b: 'org-0001' }], c: 'aman' }, ['org-0001'])).toEqual(['a[0].b']);
    expect(() => pastikanTanpaIdentitas({ daftar: ['org-0002'] }, ['org-0002'])).toThrow(/identitas/);
    expect(pastikanTanpaIdentitas({ jumlah: 3, nama: 'Produksi' }, ['org-0002'])).toEqual({ jumlah: 3, nama: 'Produksi' });
  });
});

describe('Kategori warna (E0)', () => {
  it('tingkat respons di setiap batas: 59,9 / 60 / 79,9 / 80', () => {
    expect(kategoriTingkatRespons(59.9)).toBe('alert');
    expect(kategoriTingkatRespons(60)).toBe('perlu_perhatian');
    expect(kategoriTingkatRespons(79.9)).toBe('perlu_perhatian');
    expect(kategoriTingkatRespons(80)).toBe('baik');
    expect(kategoriTingkatRespons(100)).toBe('baik');
    expect(kategoriTingkatRespons(null)).toBeNull();
    expect(kategoriTingkatRespons((100 * 31) / 40)).toBe('perlu_perhatian'); // Produksi 78%
  });

  it('kecenderungan ke dalam: Alert hanya bila acak + median + sifat kerja; unit kecil tanpa warna', () => {
    const dasar = { ukuranKelompok: 31, kelompokMinimal: 5, lebihKeDalam: true, aturanMedian: true, sifatMenuntutLintas: true, mengarah: false };
    expect(kategoriKecenderunganKeDalam(dasar)).toBe('alert');
    expect(kategoriKecenderunganKeDalam({ ...dasar, sifatMenuntutLintas: false })).toBe('perlu_perhatian');
    expect(kategoriKecenderunganKeDalam({ ...dasar, aturanMedian: false })).toBe('perlu_perhatian');
    expect(kategoriKecenderunganKeDalam({ ...dasar, lebihKeDalam: false, mengarah: true })).toBe('perlu_perhatian');
    expect(kategoriKecenderunganKeDalam({ ...dasar, lebihKeDalam: false })).toBe('baik');
    expect(kategoriKecenderunganKeDalam({ ...dasar, ukuranKelompok: 4 })).toBeNull();
  });

  it('ketergantungan dan keterasingan: 0 → Baik, 1 jaringan → Perlu perhatian, ≥ 2 → Alert; uji kualitas', () => {
    expect([0, 1, 2, 3].map(kategoriMenurutJumlahJaringan)).toEqual(['baik', 'perlu_perhatian', 'alert', 'alert']);
    expect(kategoriUjiKualitas('lolos')).toBe('baik');
    expect(kategoriUjiKualitas('informasi')).toBeNull();
    expect(kategoriUjiKualitas('gagal')).toBe('alert');
  });
});

describe('Tingkat keyakinan (E11 bagian F)', () => {
  const p = siapkanParameter();
  const kuat: BuktiTemuan = { lolosPermutasi: true, caraTerpenuhi: 3, caraBerlaku: 3, ujiPerluPerhatian: [], ujiGagal: [], tingkatResponsKelompok: 78, ukuranKelompok: 31, ketahanan: null, orangPenentu: null };

  it('Tinggi bila semua terpenuhi (contoh T1)', () => {
    expect(nilaiKeyakinan(kuat, p)).toMatchObject({ tingkat: 'tinggi', dugaan: false });
  });
  it('bukan temuan bila tidak berbeda dari acak (contoh T5)', () => {
    expect(nilaiKeyakinan({ ...kuat, lolosPermutasi: false }, p).tingkat).toBe('bukan_temuan');
  });
  it('Rendah + dugaan bila terkena uji Perlu perhatian (contoh T3)', () => {
    expect(nilaiKeyakinan({ ...kuat, ujiPerluPerhatian: [11] }, p)).toMatchObject({ tingkat: 'rendah', dugaan: true });
  });
  it('data tipis membuat Rendah tanpa dugaan; batas 70% dan kelompok < 5', () => {
    expect(nilaiKeyakinan({ ...kuat, tingkatResponsKelompok: 69.9 }, p)).toMatchObject({ tingkat: 'rendah', dugaan: false });
    expect(nilaiKeyakinan({ ...kuat, tingkatResponsKelompok: 70 }, p).tingkat).toBe('tinggi');
    expect(nilaiKeyakinan({ ...kuat, ukuranKelompok: 4 }, p).tingkat).toBe('rendah');
    expect(nilaiKeyakinan({ ...kuat, tingkatResponsKelompok: 78 }, siapkanParameter({ batasDataTipis: 80 })).tingkat).toBe('rendah');
  });
  it('Sedang bila 2 dari 3 cara, bergantung pada ≤ 3 orang (contoh T2), atau bertahan 80–94%', () => {
    expect(nilaiKeyakinan({ ...kuat, caraTerpenuhi: 2 }, p).tingkat).toBe('sedang');
    expect(nilaiKeyakinan({ ...kuat, orangPenentu: 2 }, p).tingkat).toBe('sedang');
    expect(nilaiKeyakinan({ ...kuat, ketahanan: 0.85 }, p).tingkat).toBe('sedang');
    expect(nilaiKeyakinan({ ...kuat, ketahanan: 0.79 }, p).tingkat).toBe('rendah');
    expect(nilaiKeyakinan({ ...kuat, ketahanan: 0.95 }, p).tingkat).toBe('tinggi');
  });
  it('uji Gagal: Rendah dan perlu catatan analis', () => {
    expect(nilaiKeyakinan({ ...kuat, ujiGagal: [5] }, p)).toMatchObject({ tingkat: 'rendah', perluCatatanAnalis: true });
  });
});

describe('Uji kualitas (E2) dengan batas dari Parameter', () => {
  const p = siapkanParameter();
  it('uji 1: < 80% total atau < 70% per divisi', () => {
    const div = [{ id: 'prod', nama: 'Produksi', selesai: 31, diundang: 40 }];
    expect(uji1TingkatRespons({ selesai: 117, diundang: 140 }, div, p).status).toBe('lolos');
    expect(uji1TingkatRespons({ selesai: 117, diundang: 140 }, div, siapkanParameter({ uji1TotalMinimal: 85 })).status).toBe('perlu_perhatian');
    const r = uji1TingkatRespons({ selesai: 117, diundang: 140 }, [{ id: 'x', nama: 'X', selesai: 6, diundang: 10 }], p);
    expect(r.status).toBe('perlu_perhatian');
    expect(r.terdampak.kelompok).toEqual([{ jaringan: null, kelompok: 'x' }]);
  });
  it('uji 5: kemiripan di atas 0,9 Perlu perhatian dan menandai jaringannya', () => {
    const ps = [{ a: 'inf', b: 'duk', labelA: 'Informasi', labelB: 'Dukungan', kemiripan: 0.72 }];
    expect(uji5KemiripanJaringan(ps, p).status).toBe('lolos');
    const r = uji5KemiripanJaringan(ps, siapkanParameter({ uji5KemiripanMaks: 0.7 }));
    expect(r.status).toBe('perlu_perhatian');
    expect(r.terdampak.jaringan).toEqual(['inf', 'duk']);
  });
  it('uji 10: belum dijalankan tanpa isian; lolos bila separuh informan mengenali', () => {
    expect(uji10Informan(null).status).toBe('belum_dijalankan');
    expect(uji10Informan({ mengenali: 2, jumlahInforman: 3 }).status).toBe('lolos');
    expect(uji10Informan({ mengenali: 1, jumlahInforman: 3 }).status).toBe('perlu_perhatian');
  });
  it('parameter bawaan sama dengan nilai rekomendasi E11 dan menolak nilai tidak sah', () => {
    expect(PARAMETER_BAWAAN).toMatchObject({ kelompokMinimal: 5, batasPegawaiBaruBulan: 3, metodeDataHilang: 'imp', batasPeran: 0.1, aturanSilo: 3, batasBerlapis: 2, uji1TotalMinimal: 80, uji1DivisiMinimal: 70, uji5KemiripanMaks: 0.9, uji8Bertahan: 0.95, batasDataTipis: 70, batasKetahananRendah: 0.8, batasSedikitOrang: 3, jumlahPermutasi: 2000, tingkatTemuanKeliru: 0.05 });
    expect(() => siapkanParameter({ batasPeran: 0 })).toThrow(/batasPeran/);
    expect(() => siapkanParameter({ batasKetahananRendah: 0.99 })).toThrow(/batasKetahananRendah/);
  });
});

describe('Aturan sedikit orang: tanpa pasangan ganda', () => {
  // 0–5 Divisi Keuangan = departemen Keuangan (semua anggota); 6–11 Divisi Produksi (tanpa departemen);
  // 12–17 Divisi Pemasaran: 12–14 departemen Pemasaran, 15–17 departemen Penjualan;
  // 18–23 Divisi Operasional: 18–20 departemen Gudang & Logistik.
  const unitDaftar: UnitPola[] = [
    { id: 'pG', nama: 'Gudang & Logistik', jenis: 'department', indukId: 'dO', urutan: 0 },
    { id: 'pK', nama: 'Keuangan', jenis: 'department', indukId: 'dK', urutan: 1 },
    { id: 'pP', nama: 'Pemasaran', jenis: 'department', indukId: 'dP', urutan: 2 },
    { id: 'pJ', nama: 'Penjualan', jenis: 'department', indukId: 'dP', urutan: 3 },
    { id: 'dK', nama: 'Keuangan', jenis: 'division', urutan: 4 },
    { id: 'dO', nama: 'Operasional', jenis: 'division', urutan: 5 },
    { id: 'dP', nama: 'Pemasaran', jenis: 'division', urutan: 6 },
    { id: 'dPr', nama: 'Produksi', jenis: 'division', urutan: 7 },
  ];
  const unit = new Map(unitDaftar.map((u) => [u.id, u]));
  const divisi = Array.from({ length: 24 }, (_, i) => (i < 6 ? 'dK' : i < 12 ? 'dPr' : i < 18 ? 'dP' : 'dO'));
  const departemen = Array.from({ length: 24 }, (_, i) => (i < 6 ? 'pK' : i < 12 ? null : i < 15 ? 'pP' : i < 18 ? 'pJ' : i < 21 ? 'pG' : null));
  const sisi: [number, number][] = [
    // Keuangan–Produksi lewat 0 dan 6.
    [0, 6], [0, 7], [0, 8], [1, 6], [2, 6], [0, 9],
    // Pemasaran–Produksi: 4 dari 6 lewat 12; satu hubungan dari Penjualan (15).
    [12, 7], [12, 8], [12, 9], [12, 10], [13, 7], [15, 7],
    // Gudang & Logistik–Produksi lewat 18; tidak ada hubungan Operasional lain ke Produksi.
    [18, 7], [18, 8], [18, 9], [18, 10], [19, 7],
  ];
  const p = siapkanParameter({ jumlahPermutasi: 200 });
  const hasil = () => analisisSedikitOrang(graf(24, sisi), { divisi, departemen }, unit, new Set([0, 6, 12, 18]), p, buatAcak(5));
  const nama = (id: string) => `${unit.get(id)!.nama}${unit.get(id)!.jenis === 'department' ? ' (dept)' : ''}`;

  it('departemen yang bernama sama dengan divisinya tidak memberi pasangan kedua; divisi yang dipertahankan', () => {
    const pasangan = hasil().map((s) => `${nama(s.unitA)}–${nama(s.unitB)}`);
    expect(pasangan).toContain('Keuangan–Produksi');
    expect(pasangan).not.toContain('Keuangan (dept)–Produksi');
    // Pemasaran (dept) dan Divisi Pemasaran berbeda hubungannya, tetapi namanya sama di mata pembaca.
    expect(pasangan).toContain('Pemasaran–Produksi');
    expect(pasangan).not.toContain('Pemasaran (dept)–Produksi');
  });

  it('hubungan persis sama dengan nama beda: yang lebih rinci (departemen) dipertahankan', () => {
    const pasangan = hasil().map((s) => `${nama(s.unitA)}–${nama(s.unitB)}`);
    expect(pasangan).toContain('Gudang & Logistik (dept)–Produksi');
    expect(pasangan).not.toContain('Operasional–Produksi');
    expect(new Set(pasangan).size).toBe(pasangan.length);
    expect(pasangan).toHaveLength(3);
  });

  it('arah pasangan mengikuti urutan unit, bukan id: departemen lebih dulu', () => {
    const g = hasil().find((s) => s.unitA === 'pG')!;
    expect(g).toMatchObject({ unitA: 'pG', unitB: 'dPr', hubungan: 5, porsi: 0.8, jumlahOrang: 1 });
  });
});
