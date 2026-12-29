/**
 * Pembentuk pilihan rekan skenario G2 (kanon §12.12, §12.14). Fungsi murni dan deterministik (RNG ber-seed):
 * menerima daftar pegawai dan status akhirnya, mengembalikan daftar rekan per responden per jaringan.
 *
 * Seed tidak menulis angka hasil. Struktur jawaban dibentuk agar mesin analisis menghasilkan cerita kanon §12.4–§12.6:
 * - Berbagi informasi: Produksi memilih banyak rekan di divisinya sendiri dan hampir tidak ke luar (T1, 3 dari 3 cara uji).
 *   Divisi lain lebih banyak ke luar; Pemasaran memilih sedikit rekan, sehingga ke luar di bawah median tanpa lebih ke
 *   dalam daripada acak (draf T5 yang ditolak).
 * - Teknologi Informasi menjadi tujuan utama sebutan informasi lintas divisi, terpusat pada sedikit orang (Dewi Lestari,
 *   Ilham Harahap); Agus Setiawan menjadi jalur informasi Produksi ke TI (T4).
 * - Kolaborasi kerja Gudang & Logistik–Produksi lewat Dedy Saputra dan Andi Pratama (T2). Pasangan dibentuk tetap agar
 *   hanya pasangan Gudang & Logistik–Divisi Produksi yang memenuhi aturan sedikit orang (bukan departemen Produksi
 *   satu per satu, bukan Divisi Operasional seluruhnya).
 * - Dukungan dan saran: Cabang Medan jarang dimintai saran dari luar cabang (T3). Sebagian sebutan dari Medan mengarah ke
 *   rekan di luar cabang yang belum selesai mengisi, sehingga label Medan berubah bila data hilang diimputasi (uji 11).
 * - Kecenderungan ke dalam divisi lain mengikuti ukuran divisinya (divisi besar wajar lebih banyak ke dalam), sehingga
 *   tidak ada hipotesis silo untuk SDM, Keuangan, atau Pemasaran.
 * - Pilihan cenderung berbalas (kesepakatan dua pihak, uji 4) dan yang belum mengisi lebih jarang disebut (uji 2).
 */

export type Jaringan = 'kolaborasi' | 'informasi' | 'dukungan';
export const JARINGAN: Jaringan[] = ['kolaborasi', 'informasi', 'dukungan'];

export type PegPilihan = { id: string; code: string; div: string; dept: string; branch: string; isHead: boolean };

export function buatRng(seed: number) {
  let st = seed;
  const rnd = () => {
    st |= 0;
    st = (st + 0x6d2b79f5) | 0;
    let t = Math.imul(st ^ (st >>> 15), 1 | st);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const ri = (n: number) => Math.floor(rnd() * n);
  const shuffle = <T>(a: T[]): T[] => {
    const b = [...a];
    for (let i = b.length - 1; i > 0; i--) {
      const j = ri(i + 1);
      [b[i], b[j]] = [b[j], b[i]];
    }
    return b;
  };
  /** Pilih satu dari daftar berbobot. */
  const pilih = <T>(xs: T[], w: (x: T) => number): T | undefined => {
    const ws = xs.map(w);
    const tot = ws.reduce((a, b) => a + b, 0);
    if (!(tot > 0)) return undefined;
    let r = rnd() * tot;
    for (let i = 0; i < xs.length; i++) if ((r -= ws[i]) <= 0) return xs[i];
    return xs[xs.length - 1];
  };
  return { rnd, ri, shuffle, pilih };
}

/** Jumlah rekan per responden [min, maks] dan peluang memilih rekan di divisi sendiri, per jaringan per divisi. */
const PROFIL: Record<Jaringan, Record<string, { k: [number, number]; dalam: number }>> = {
  kolaborasi: {
    Operasional: { k: [9, 12], dalam: 0.72 },
    Produksi: { k: [10, 13], dalam: 0.66 },
    Pemasaran: { k: [6, 8], dalam: 0.56 },
    'Teknologi Informasi': { k: [6, 8], dalam: 0.48 },
    Keuangan: { k: [6, 8], dalam: 0.4 },
    SDM: { k: [6, 8], dalam: 0.28 },
  },
  informasi: {
    Operasional: { k: [5, 9], dalam: 0.5 },
    Produksi: { k: [11, 14], dalam: 0.93 },
    Pemasaran: { k: [3, 5], dalam: 0.5 },
    'Teknologi Informasi': { k: [5, 8], dalam: 0.3 },
    Keuangan: { k: [5, 8], dalam: 0.28 },
    SDM: { k: [5, 8], dalam: 0.2 },
  },
  dukungan: {
    Operasional: { k: [5, 8], dalam: 0.67 },
    Produksi: { k: [5, 8], dalam: 0.68 },
    Pemasaran: { k: [4, 6], dalam: 0.54 },
    'Teknologi Informasi': { k: [4, 6], dalam: 0.46 },
    Keuangan: { k: [3, 6], dalam: 0.4 },
    SDM: { k: [3, 6], dalam: 0.28 },
  },
};
/** Pengali bobot divisi tujuan untuk pilihan ke luar divisi (selain ukuran divisi). */
const BOBOT_LUAR: Record<Jaringan, Record<string, number>> = {
  kolaborasi: { 'Teknologi Informasi': 1.4 },
  informasi: { 'Teknologi Informasi': 4.2, Produksi: 0.5 },
  dukungan: { 'Teknologi Informasi': 1.2 },
};
/**
 * Pengali bobot rekan dari cabang lain. Dukungan dan saran: Medan jarang dimintai saran dari luar cabang (T3); Jakarta dan
 * Surabaya dijauhkan dari batas kategori keterhubungan (rasio 1) agar label cabang stabil di uji 7 dan 11.
 */
const CABANG: Record<Jaringan, Record<string, number>> = {
  kolaborasi: { Surabaya: 1.3 },
  informasi: { Surabaya: 1.5, Medan: 1.2 },
  dukungan: { Medan: 0.8, Jakarta: 0.7, Surabaya: 1.5 },
};
/** Peluang satu pilihan diambil dari rekan yang sudah memilih responden ini (pilihan berbalas, uji 4). */
const BALAS: Record<Jaringan, number> = { kolaborasi: 0.92, informasi: 0.88, dukungan: 0.85 };
/** Peluang satu pilihan diambil dari rekan yang sudah dipilih di jaringan lain (hubungan berlapis, uji 5). */
const BERLAPIS: Record<Jaringan, number> = { kolaborasi: 0.6, informasi: 0.7, dukungan: 0.75 };
/** Popularitas tokoh per jaringan (pengali bobot sebagai rekan yang dipilih). */
const POPULER: Record<string, Partial<Record<Jaringan, number>>> = {
  'SC-0104': { kolaborasi: 2.5, informasi: 10, dukungan: 3 }, // Dewi Lestari: penghubung sentral di ketiga jaringan
  'SC-0102': { kolaborasi: 1.5, informasi: 2.5, dukungan: 1.5 }, // Siti Rahmawati: penghubung sentral di Berbagi informasi
  'SC-0512': { informasi: 14 }, // Ilham Harahap: pusat informasi TI bersama Dewi (T4)
  'SC-0511': { informasi: 1 }, // Agus Setiawan: penghubung informasi TI–Produksi
  'SC-0318': { kolaborasi: 0.8, informasi: 0.7, dukungan: 0 }, // Lina Marlina: pinggiran di Dukungan dan saran
  'SC-0305': { kolaborasi: 0.5, informasi: 0.5, dukungan: 0.6 }, // Rudi Hartono: tanpa peran
  'SC-0306': { kolaborasi: 0.5, informasi: 0.5, dukungan: 0.4 }, // Sri Wahyuni: tanpa peran
};
const AGUS = 'SC-0511';
const DEDY = 'SC-0220';
const ANDI = 'SC-0218';
const JEMBATAN = new Set([DEDY, ANDI]);
/** Berbagi informasi: paling banyak 2 rekan dari satu departemen lain per responden. */
const BATAS_PER_DEPT = 2;

export interface HasilPilihan {
  /** kode pegawai responden → jaringan → daftar rekan (urutan pilihan). */
  pilihan: Map<string, Record<Jaringan, PegPilihan[]>>;
  /** Responden (kode) yang memilih 10 rekan di ≥ 3 pertanyaan (uji 3). */
  maks: Set<string>;
  /** Responden (kode) yang menjawab "Tidak ada yang sesuai" di ≥ 4 pertanyaan (uji 3). */
  kosong: Set<string>;
}

/**
 * @param peg semua pegawai PT Sinar Contoh di gelombang
 * @param status kode → status akhir ('complete' | 'partial' | 'not_started')
 * @param wajib kode tokoh yang tidak boleh dipakai untuk pola ekstrem
 */
export function bentukPilihan(peg: PegPilihan[], status: Map<string, string>, wajib: string[], seed = 20270121): HasilPilihan {
  const { rnd, ri, shuffle, pilih } = buatRng(seed);
  const byCode = new Map(peg.map((p) => [p.code, p]));
  const selesai = (c: PegPilihan) => status.get(c.code) === 'complete';
  const gudang = (p: PegPilihan) => p.div === 'Operasional' && p.dept === 'Gudang & Logistik';
  const aktif = peg.filter((p) => status.get(p.code) === 'complete' || status.get(p.code) === 'partial');

  // Pola ekstrem (uji 3) dari divisi besar di luar Medan, tanpa tokoh, agar uji 7 (tanpa mereka) tidak mengubah label.
  const calon = shuffle(peg.filter((p) => selesai(p) && !wajib.includes(p.code) && p.branch !== 'Medan' && !gudang(p) && !p.isHead));
  const jatahMaks: Record<string, number> = { Operasional: 3, 'Teknologi Informasi': 2 };
  const maks = new Set<string>();
  for (const p of calon) if ((jatahMaks[p.div] ?? 0) > 0) jatahMaks[p.div]--, maks.add(p.code);
  const kosong = new Set(calon.filter((p) => !maks.has(p.code) && p.div === 'Operasional').slice(0, 2).map((p) => p.code));
  /** Pilihan yang dihitung mesin: responden selesai, tanpa butir "Tidak ada yang sesuai". */
  const dihitung = (p: PegPilihan, n: Jaringan) => selesai(p) && !(kosong.has(p.code) && n !== 'kolaborasi');

  // Variasi popularitas per orang per jaringan (agar sebutan tidak merata; Gini ≈ 0,4).
  const acak = new Map<string, number>();
  for (const p of peg) for (const n of JARINGAN) acak.set(`${p.code}:${n}`, Math.exp((rnd() + rnd() + rnd() - 1.5) * 0.6));

  // ---- Kolaborasi Gudang & Logistik–Produksi (T2): pasangan tetap, saling memilih.
  // Dedy dan Andi masing-masing bekerja sama dengan 1 orang Kontrol Mutu, 1 Pemeliharaan, 1 Kantor Divisi Produksi, dan
  // rekan Lini Produksi; rekan Gudang lain hanya punya 3 pasangan di Lini Produksi. Setiap departemen Produksi selain
  // Lini Produksi berhubungan dengan Gudang paling banyak 4 hubungan berarah (di bawah batas 5 aturan sedikit orang).
  const wajibPilih = new Map<string, Map<Jaringan, string[]>>();
  const tambahWajib = (a: string, b: string, n: Jaringan) => {
    if (!wajibPilih.has(a)) wajibPilih.set(a, new Map());
    const m = wajibPilih.get(a)!;
    m.set(n, [...(m.get(n) ?? []), b]);
  };
  const dariDept = (dept: string, n: number, kecuali: Set<string>) =>
    peg
      .filter((p) => p.div === 'Produksi' && p.dept === dept && selesai(p) && !p.isHead && !kecuali.has(p.code) && p.code !== 'SC-0318')
      .sort((a, b) => a.code.localeCompare(b.code))
      .slice(0, n);
  const dipakai = new Set<string>();
  const pasangT2: [string, string, boolean][] = []; // [gudang, produksi, saling]
  for (const [dept, jumlah] of [['Kontrol Mutu', 2], ['Pemeliharaan', 2], ['Kantor Divisi', 2], ['Lini Produksi', 3]] as const) {
    const xs = dariDept(dept, jumlah, dipakai);
    xs.forEach((x, i) => {
      dipakai.add(x.code);
      pasangT2.push([i % 2 === 0 ? DEDY : ANDI, x.code, !(dept === 'Lini Produksi' && i === 2)]);
    });
  }
  const gudangLain = peg.filter((p) => gudang(p) && selesai(p) && !JEMBATAN.has(p.code)).sort((a, b) => a.code.localeCompare(b.code));
  const liniLain = dariDept('Lini Produksi', 6, dipakai).slice(3);
  liniLain.forEach((x, i) => pasangT2.push([gudangLain[i * 3].code, x.code, true]));
  for (const [g, p, saling] of pasangT2) {
    tambahWajib(g, p, 'kolaborasi');
    if (saling) tambahWajib(p, g, 'kolaborasi');
  }
  // Agus Setiawan menghubungkan TI dengan Produksi di Berbagi informasi (perantara informasi): saling dengan Siti Rahmawati
  // dan dua rekan Produksi.
  const mitraAgus = ['SC-0102', ...dariDept('Kontrol Mutu', 4, dipakai).slice(2, 4).map((x) => x.code)];
  for (const k of mitraAgus) {
    tambahWajib(AGUS, k, 'informasi');
    tambahWajib(k, AGUS, 'informasi');
  }
  const mitraT2 = new Set(pasangT2.map((x) => x[1]));
  /** Hubungan Kolaborasi Gudang–Produksi hanya dari pasangan tetap. */
  const kolabT2 = (a: PegPilihan, b: PegPilihan) =>
    (gudang(a) && b.div === 'Produksi') || (gudang(b) && a.div === 'Produksi') || (a.div === 'Produksi' && a.dept !== 'Lini Produksi' && b.div === 'Operasional') || (b.div === 'Produksi' && b.dept !== 'Lini Produksi' && a.div === 'Operasional');

  const divisi = [...new Set(peg.map((p) => p.div))].sort();
  const anggotaDiv = new Map(divisi.map((d) => [d, peg.filter((p) => p.div === d)]));
  const ukuranDiv = new Map(divisi.map((d) => [d, anggotaDiv.get(d)!.length]));

  const peluangDalam = (p: PegPilihan, n: Jaringan) => {
    if (JEMBATAN.has(p.code) && n === 'kolaborasi') return 0.3;
    if (p.code === AGUS && n === 'informasi') return 0.75;
    return PROFIL[n][p.div].dalam;
  };

  // ---- Jumlah rekan dan jumlah rekan di luar divisi per responden per jaringan (tetap untuk semua putaran).
  // Porsi ke dalam dibagi tepat per orang (bukan undian per pilihan) agar kecenderungan ke dalam divisi stabil.
  const jumlah = new Map<string, { m: number; luar: number }>();
  for (const p of aktif) {
    for (const n of JARINGAN) {
      const pr = PROFIL[n][p.div];
      let m = pr.k[0] + ri(pr.k[1] - pr.k[0] + 1);
      if (JEMBATAN.has(p.code) && n === 'kolaborasi') m = 12;
      if (p.code === AGUS && n === 'informasi') m = 7;
      if (p.code === 'SC-0318' && n === 'dukungan') m = 1;
      if (maks.has(p.code) && n !== 'dukungan') m = 13;
      const wajibLuar = (wajibPilih.get(p.code)?.get(n) ?? []).filter((k) => byCode.get(k)!.div !== p.div).length;
      let luar = Math.floor(m * (1 - peluangDalam(p, n)) + rnd());
      if (mitraT2.has(p.code) && n === 'kolaborasi') luar = wajibLuar + 1; // rekan Produksi Dedy/Andi bukan penjembatan batas
      jumlah.set(`${p.code}:${n}`, { m, luar: Math.max(luar, wajibLuar) });
    }
  }

  const bobotOrang = (c: PegPilihan, n: Jaringan, pemilih: PegPilihan) => {
    const pusatTI = n === 'informasi' && pemilih.div === 'Produksi' && c.div === 'Teknologi Informasi';
    let w = acak.get(`${c.code}:${n}`)! * (c.isHead ? 1.5 : 1) * (pusatTI ? 1 : POPULER[c.code]?.[n] ?? 1);
    if (c.code === AGUS && n === 'informasi' && pemilih.div === c.div) w *= 3; // rujukan rekan TI
    if (c.code === AGUS && pusatTI) w *= 12; // jalur informasi Produksi ke TI lewat Agus (perantara informasi)
    if (c.branch !== pemilih.branch) w *= CABANG[n][c.branch] ?? 1;
    if (n === 'dukungan' && c.branch === 'Medan' && pemilih.branch !== 'Medan' && !selesai(c)) w = 0; // T3
    if (n === 'dukungan' && pemilih.branch === 'Medan' && c.branch !== 'Medan' && !selesai(c)) w *= 4; // uji 11
    if (JEMBATAN.has(c.code) && n !== 'informasi') w *= n === 'dukungan' ? 0.3 : 0.4; // Dedy dan Andi bukan penghubung sentral
    if (!selesai(c)) w *= 1.8; // tanpa jawaban sendiri, pilihan ke mereka tidak pernah berbalas (uji 2)
    if (mitraT2.has(c.code) && pemilih.div !== c.div && n === 'kolaborasi') w *= 0.4;
    if (c.dept === pemilih.dept) w *= 1.5;
    return w;
  };
  /** Boleh membalas pilihan (memilih dari yang sudah memilih dirinya). Saran dari luar Medan tidak dibalas ke Medan. */
  const bolehBalas = (c: PegPilihan, n: Jaringan, pemilih: PegPilihan) => !(n === 'dukungan' && c.branch === 'Medan' && pemilih.branch !== 'Medan');

  /** Divisi tujuan pilihan ke luar divisi. */
  const bobotDivisi = (p: PegPilihan, n: Jaringan, d: string) => {
    return ukuranDiv.get(d)! * (BOBOT_LUAR[n][d] ?? 1);
  };

  function rekan(p: PegPilihan, n: Jaringan, jml: { m: number; luar: number }, pengagum: Set<string> | undefined, lain: Set<string>): PegPilihan[] {
    const dipilih = new Set<string>([p.code]);
    const hasil: PegPilihan[] = [];
    for (const k of wajibPilih.get(p.code)?.get(n) ?? []) {
      dipilih.add(k);
      hasil.push(byCode.get(k)!);
    }
    let sisaLuar = jml.luar - hasil.filter((c) => c.div !== p.div).length;
    let sisaDalam = jml.m - jml.luar - hasil.filter((c) => c.div === p.div).length;
    const divLain = divisi.filter((d) => d !== p.div);
    for (let coba = 0; (sisaLuar > 0 || sisaDalam > 0) && coba < 400; coba++) {
      const keLuar = sisaLuar > 0 && (sisaDalam <= 0 || rnd() < sisaLuar / (sisaLuar + sisaDalam));
      const kolam = keLuar ? anggotaDiv.get(pilih(divLain, (d) => bobotDivisi(p, n, d))!)! : anggotaDiv.get(p.div)!;
      let calonRekan = kolam.filter((x) => !dipilih.has(x.code));
      if (n === 'kolaborasi') calonRekan = calonRekan.filter((x) => !kolabT2(p, x));
      if (!calonRekan.length) continue;
      let c: PegPilihan | undefined;
      if (pengagum && rnd() < BALAS[n]) {
        const balas = calonRekan.filter((x) => pengagum.has(x.code) && bolehBalas(x, n, p));
        if (balas.length) c = pilih(balas, (x) => (Math.sqrt(bobotOrang(x, n, p)) + 1e-9) * (lain.has(x.code) ? 5 : 1));
      } else if (lain.size && rnd() < BERLAPIS[n]) {
        const sama = calonRekan.filter((x) => lain.has(x.code) && bolehBalas(x, n, p));
        if (sama.length) c = pilih(sama, (x) => bobotOrang(x, n, p));
      }
      c ??= pilih(calonRekan, (x) => bobotOrang(x, n, p));
      if (!c) continue;
      dipilih.add(c.code);
      hasil.push(c);
      if (keLuar) sisaLuar--;
      else sisaDalam--;
    }
    return hasil;
  }

  // Beberapa putaran: setiap responden menyusun ulang pilihannya dengan melihat siapa yang saat ini memilih dirinya
  // (hanya pilihan responden yang selesai), sehingga pilihan cenderung berbalas.
  const pilihan = new Map<string, Record<Jaringan, PegPilihan[]>>();
  const masuk = new Map<string, Set<string>>();
  const pemilihDari = (kode: string, n: Jaringan) => {
    const k = `${kode}:${n}`;
    if (!masuk.has(k)) masuk.set(k, new Set());
    return masuk.get(k)!;
  };
  for (let putaran = 0; putaran < 5; putaran++) {
    for (const p of aktif) {
      const per = pilihan.get(p.code) ?? ({} as Record<Jaringan, PegPilihan[]>);
      for (const n of JARINGAN) {
        if (dihitung(p, n)) for (const c of per[n] ?? []) pemilihDari(c.code, n).delete(p.code);
        const lain = new Set(JARINGAN.filter((m) => m !== n).flatMap((m) => (per[m] ?? []).map((c) => c.code)));
        per[n] = rekan(p, n, jumlah.get(`${p.code}:${n}`)!, putaran ? pemilihDari(p.code, n) : undefined, lain);
        if (dihitung(p, n)) for (const c of per[n]) pemilihDari(c.code, n).add(p.code);
      }
      pilihan.set(p.code, per);
    }
  }

  // Tidak ada yang luput disebut: orang tanpa sebutan masuk dipilih satu rekan sedivisi (sebisa mungkin secabang dan
  // sedepartemen) sebagai ganti pilihan sedivisi yang tidak berbalas. Lina di Dukungan dan saran sengaja dibiarkan.
  const wajibKode = new Set([...wajibPilih.keys()]);
  for (const n of JARINGAN) {
    for (const x of shuffle(peg)) {
      if (pemilihDari(x.code, n).size || (x.code === 'SC-0318' && n === 'dukungan')) continue;
      const kandidat = shuffle(aktif.filter((y) => dihitung(y, n) && y.div === x.div && y.code !== x.code && !wajibKode.has(y.code) && !maks.has(y.code)))
        .map((y) => ({ y, skor: (y.branch === x.branch ? 2 : 0) + (y.dept === x.dept ? 1 : 0) }))
        .sort((a, b) => b.skor - a.skor);
      for (const { y } of kandidat) {
        const daftar = pilihan.get(y.code)![n];
        const i = daftar.findIndex((c) => c.div === y.div && c.code !== x.code && !pemilihDari(y.code, n).has(c.code) && pemilihDari(c.code, n).size > 1);
        if (i < 0) continue;
        pemilihDari(daftar[i].code, n).delete(y.code);
        daftar[i] = x;
        pemilihDari(x.code, n).add(y.code);
        break;
      }
    }
  }
  // Di Berbagi informasi satu orang menyebut paling banyak 2 rekan dari departemen lain yang sama: sebutan ke luar
  // menyebar, sehingga hubungan satu departemen dengan divisi lain tidak bertumpu pada satu orang tanpa disengaja
  // (hanya Gudang & Logistik–Produksi di Kolaborasi kerja yang sengaja begitu, T2). Kelebihannya diganti rekan yang
  // memilih dirinya dari departemen lain, atau dilepas bila rekan itu tetap disebut orang lain. Tanpa RNG.
  for (const p of aktif) {
    if (!dihitung(p, 'informasi')) continue;
    const daftar = pilihan.get(p.code)!.informasi;
    const wajib = new Set(wajibPilih.get(p.code)?.get('informasi') ?? []);
    const perDept = new Map<string, number>();
    for (let i = 0; i < daftar.length; i++) {
      const c = daftar[i];
      if (c.dept === p.dept) continue;
      const k = (perDept.get(c.dept) ?? 0) + 1;
      perDept.set(c.dept, k);
      if (k <= BATAS_PER_DEPT || wajib.has(c.code) || pemilihDari(c.code, 'informasi').size < 2) continue;
      const ada = new Set(daftar.map((x) => x.code));
      const ganti = [...pemilihDari(p.code, 'informasi')]
        .map((kode) => byCode.get(kode)!)
        .filter((x) => x.dept !== c.dept && x.dept !== p.dept && !ada.has(x.code) && (perDept.get(x.dept) ?? 0) < BATAS_PER_DEPT)
        .sort((a, b) => a.code.localeCompare(b.code))[0];
      pemilihDari(c.code, 'informasi').delete(p.code);
      if (ganti) {
        daftar[i] = ganti;
        perDept.set(c.dept, k - 1);
        perDept.set(ganti.dept, (perDept.get(ganti.dept) ?? 0) + 1);
        pemilihDari(ganti.code, 'informasi').add(p.code);
      } else {
        daftar.splice(i, 1);
        perDept.set(c.dept, k - 1);
        i--;
      }
    }
  }
  rujukanDanRata({ peg, aktif, pilihan, pemilihDari, wajibPilih, maks, selesai, dihitung, byCode, seed });
  return { pilihan, maks, kosong };
}

/**
 * Rujukan per divisi (kanon §12.3, temuan QA G2 no. 3). Tanpa langkah ini sebutan di dalam divisi hampir merata
 * (pilihan cenderung berbalas), sehingga divisi besar yang rapat ke dalam (Produksi, lalu Operasional) memenuhi daftar
 * "10% teratas" penghubung sentral. Di organisasi nyata sebutan terpusat pada sedikit orang yang dirujuk rekannya.
 *
 * Tiap baris: [kode, peluang dari rekan sedivisi, peluang dari divisi lain, lintas cabang].
 * - Pilihan yang diganti adalah rekan yang paling banyak disebut di antara pilihan responden itu, di divisi yang sama dan
 *   cabang yang sama (dari divisi lain: juga departemen yang sama). Jumlah pilihan per divisi, per departemen untuk
 *   pilihan dari luar divisi, per cabang, ke dalam, dan ke luar tidak berubah, sehingga pola antardivisi dan antarcabang
 *   (T1–T5) tetap sama.
 * - Lintas cabang 1: boleh mengganti rekan sedivisi di cabang lain selain Medan (Medan tidak disentuh, T3).
 *   Lintas cabang 2: sama, untuk orang rujukan yang berkantor di Medan.
 * - Tokoh (Dewi, Ilham, Agus) tidak pernah diganti; pilihan wajib (T2, jalur Agus) tidak pernah diganti; rekan yang
 *   belum selesai mengisi tidak disentuh (uji 2 dan 11).
 */
const RUJUKAN: Record<Jaringan, [string, number, number, (1 | 2)?][]> = {
  kolaborasi: [
    ['SC-0102', 0.8, 0, 1], // Siti Rahmawati, Kepala Divisi Produksi
    ['SC-0316', 0.8, 0, 1], // Prasetya Firmansyah, Leader Lini
    ['SC-0312', 0.8, 0, 2], // Citra Hakim, Koordinator Produksi (Medan)
    ['SC-0101', 0.8, 0], // Budi Santoso, Kepala Divisi Operasional
    ['SC-0211', 0.8, 0], // Fajri Tarigan, Koordinator Operasional
    ['SC-0244', 0.8, 0], // Putri Syahputra, Koordinator Distribusi
    ['SC-0103', 0.8, 0.2], // Andreas Wijaya, Kepala Divisi Pemasaran
    ['SC-0423', 0.8, 0.2], // Rizki Siregar, Account Executive
    ['SC-0104', 0.8, 0.2], // Dewi Lestari, Kepala Divisi TI
    ['SC-0519', 0.8, 0.1], // Lukman Ginting, Analis Sistem
    ['SC-0611', 0.8, 0.3], // Zainal Halim, Staf Akuntansi
    ['SC-0106', 0.8, 0.3], // Maya Puspita, Kepala Divisi SDM
  ],
  informasi: [
    ['SC-0102', 0.9, 0, 1],
    ['SC-0312', 0.9, 0, 2],
    ['SC-0342', 0.9, 0, 1], // Cahya Hakim, Supervisor Pemeliharaan
    ['SC-0101', 0.8, 0.4],
    ['SC-0211', 0.8, 0.4],
    ['SC-0244', 0.8, 0.4],
    ['SC-0243', 0.9, 0.4], // Hadi Purnomo, Koordinator Distribusi (Medan)
    ['SC-0103', 0.9, 0.6],
    ['SC-0423', 0.9, 0.6],
    ['SC-0611', 0.9, 0.8],
    ['SC-0106', 0.9, 0.8],
    ['SC-0519', 0.8, 0.25],
    ['SC-0612', 1, 1], // Eko Permana, Kasir (Surabaya)
  ],
  dukungan: [
    ['SC-0102', 0.7, 0, 1],
    ['SC-0345', 0.7, 0, 1], // Rani Purnomo, Supervisor Pemeliharaan
    ['SC-0101', 0.7, 0],
    ['SC-0211', 0.7, 0],
    ['SC-0244', 0.7, 0],
    ['SC-0243', 0.7, 0],
    ['SC-0103', 0.7, 0.2],
    ['SC-0423', 0.7, 0.1],
    ['SC-0104', 0.7, 0.2],
    ['SC-0519', 0.7, 0.1],
    ['SC-0611', 0.8, 0.3],
    ['SC-0106', 0.8, 0.5],
  ],
};
/**
 * Perataan sesudah rujukan: sebutan sedivisi ke orang yang paling banyak dipilih dipindahkan ke rekan sedivisi yang
 * paling jarang dipilih (cabang yang sama, atau cabang lain selain Medan), sampai tidak ada yang melewati batas.
 * [divisi, batas sebutan masuk, hanya untuk kode ini (opsional)]. Andi Pratama di Berbagi informasi diratakan agar tetap
 * penjembatan batas, bukan penghubung sentral (kanon §12.3).
 */
const RATA: Record<Jaringan, [string, number, string?][]> = {
  kolaborasi: [
    ['Produksi', 9],
    ['Operasional', 9],
  ],
  informasi: [
    ['Produksi', 8],
    ['Operasional', 8, ANDI],
  ],
  dukungan: [],
};

function rujukanDanRata(x: {
  peg: PegPilihan[];
  aktif: PegPilihan[];
  pilihan: Map<string, Record<Jaringan, PegPilihan[]>>;
  pemilihDari: (kode: string, n: Jaringan) => Set<string>;
  wajibPilih: Map<string, Map<Jaringan, string[]>>;
  maks: Set<string>;
  selesai: (p: PegPilihan) => boolean;
  dihitung: (p: PegPilihan, n: Jaringan) => boolean;
  byCode: Map<string, PegPilihan>;
  seed: number;
}) {
  const { peg, aktif, pilihan, pemilihDari, wajibPilih, maks, selesai, dihitung, byCode } = x;
  // Aliran bilangan acak tersendiri: pilihan yang dibentuk sebelum langkah ini tidak bergeser.
  const { rnd } = buatRng(x.seed + 1);
  const rujukan = (n: Jaringan, kode: string) => RUJUKAN[n].some((r) => r[0] === kode);
  const dilindungi = new Set([AGUS, 'SC-0104', 'SC-0512']);
  const bukanPemilih = (p: PegPilihan) => maks.has(p.code) || JEMBATAN.has(p.code) || p.code === AGUS;
  const masuk = (kode: string, n: Jaringan) => pemilihDari(kode, n).size;
  const ganti = (p: PegPilihan, n: Jaringan, i: number, baru: PegPilihan) => {
    const daftar = pilihan.get(p.code)![n];
    pemilihDari(daftar[i].code, n).delete(p.code);
    daftar[i] = baru;
    pemilihDari(baru.code, n).add(p.code);
  };
  const bolehDiganti = (p: PegPilihan, n: Jaringan, c: PegPilihan) =>
    selesai(c) && !rujukan(n, c.code) && !dilindungi.has(c.code) && !(wajibPilih.get(p.code)?.get(n) ?? []).includes(c.code);
  /** Batas 2 rekan per departemen lain di Berbagi informasi tetap dijaga. */
  const muatDept = (p: PegPilihan, n: Jaringan, lama: PegPilihan, baru: PegPilihan) =>
    n !== 'informasi' || baru.dept === p.dept || baru.dept === lama.dept || pilihan.get(p.code)![n].filter((c) => c.dept === baru.dept).length < BATAS_PER_DEPT;
  const urutAktif = [...aktif].sort((a, b) => a.code.localeCompare(b.code));

  for (const n of JARINGAN) {
    for (const [kode, qDalam, qLuar, lintasCabang] of RUJUKAN[n]) {
      const h = byCode.get(kode)!;
      for (const p of urutAktif) {
        if (!dihitung(p, n) || p.code === kode || bukanPemilih(p)) continue;
        const dalam = p.div === h.div;
        if (!(rnd() < (dalam ? qDalam : qLuar))) continue;
        const daftar = pilihan.get(p.code)![n];
        if (daftar.some((c) => c.code === kode)) continue;
        let i = -1;
        daftar.forEach((c, k) => {
          const cabang = c.branch === h.branch || (!!lintasCabang && dalam && c.branch !== 'Medan' && (h.branch !== 'Medan' || lintasCabang === 2));
          if (c.div !== h.div || !cabang || (!dalam && c.dept !== h.dept) || !bolehDiganti(p, n, c) || !muatDept(p, n, c, h)) return;
          if (masuk(c.code, n) < 3) return;
          if (i < 0 || masuk(c.code, n) > masuk(daftar[i].code, n)) i = k;
        });
        if (i >= 0) ganti(p, n, i, h);
      }
    }
  }

  for (const n of JARINGAN) {
    for (const [div, batas, hanya] of RATA[n]) {
      // Lina Marlina tetap di pinggiran Dukungan dan saran.
      const anggota = peg
        .filter((a) => a.div === div && !rujukan(n, a.code) && !dilindungi.has(a.code) && !(n === 'dukungan' && a.code === 'SC-0318'))
        .sort((a, b) => a.code.localeCompare(b.code));
      for (let langkah = 0; langkah < 500; langkah++) {
        const sasaran = anggota.filter((a) => selesai(a) && (!hanya || a.code === hanya)).sort((a, b) => masuk(b.code, n) - masuk(a.code, n) || a.code.localeCompare(b.code))[0];
        if (!sasaran || masuk(sasaran.code, n) <= batas) break;
        let pindah = false;
        for (const kode of [...pemilihDari(sasaran.code, n)].sort()) {
          const p = byCode.get(kode)!;
          if (p.div !== div || bukanPemilih(p)) continue;
          const daftar = pilihan.get(p.code)![n];
          const i = daftar.findIndex((c) => c.code === sasaran.code);
          if (i < 0 || !bolehDiganti(p, n, sasaran)) continue;
          const ada = new Set(daftar.map((c) => c.code));
          const y = anggota
            .filter(
              (a) =>
                (a.branch === sasaran.branch || (a.branch !== 'Medan' && sasaran.branch !== 'Medan')) &&
                a.code !== p.code &&
                !ada.has(a.code) &&
                selesai(a) &&
                masuk(a.code, n) < Math.min(batas, masuk(sasaran.code, n) - 1) &&
                muatDept(p, n, sasaran, a),
            )
            .sort((a, b) => masuk(a.code, n) - masuk(b.code, n) || a.code.localeCompare(b.code))[0];
          if (!y) continue;
          ganti(p, n, i, y);
          pindah = true;
          break;
        }
        if (!pindah) anggota.splice(anggota.indexOf(sasaran), 1);
      }
    }
  }
}
