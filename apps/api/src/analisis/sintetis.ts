/**
 * Data gelombang sintetis untuk uji dan pengukuran performa mesin analisis. Bukan data nyata.
 * Bawaan meniru bentuk data contoh PT Sinar Contoh: 140 diundang, 117 selesai, 6 divisi,
 * Produksi rapat ke dalam, Teknologi Informasi terhubung ke semua divisi.
 */
import { buatAcak } from './acak';
import type { Acak } from './acak';
import type { ButirJaringan, DataGelombang, OrangGelombang, PilihanRekan, SifatKerja, StatusButir, UnitGelombang } from './tipe';

export interface DivisiSintetis {
  nama: string;
  diundang: number;
  selesai: number;
  /** Sasaran kerapatan dalam (0–1) per jaringan. */
  kerapatanDalam: number;
  /** Sasaran hubungan ke divisi lain per responden. */
  keLuar: number;
  /** Bobot daya tarik sebutan dari divisi lain. */
  dayaTarik: number;
  sifatKerja: SifatKerja;
  /** Departemen opsional: nama dan jumlah anggota (diambil dari awal daftar anggota). */
  departemen?: { nama: string; anggota: number }[];
}

export interface OpsiSintetis {
  seed?: number;
  divisi?: DivisiSintetis[];
  /** Jumlah jaringan (tiap jaringan dua butir). 3 = Kolaborasi, Informasi, Dukungan. */
  jumlahJaringan?: number;
  batasPilihan?: number;
  cabang?: { nama: string; porsi: number }[];
}

export const DIVISI_SINAR_CONTOH: DivisiSintetis[] = [
  { nama: 'Operasional', diundang: 37, selesai: 30, kerapatanDalam: 0.18, keLuar: 3.5, dayaTarik: 1, sifatKerja: 'saling_bergantung', departemen: [{ nama: 'Gudang & Logistik', anggota: 14 }] },
  { nama: 'Produksi', diundang: 40, selesai: 31, kerapatanDalam: 0.38, keLuar: 1.6, dayaTarik: 0.8, sifatKerja: 'saling_bergantung' },
  { nama: 'Pemasaran', diundang: 22, selesai: 19, kerapatanDalam: 0.22, keLuar: 3.1, dayaTarik: 1, sifatKerja: 'saling_bergantung' },
  { nama: 'Teknologi Informasi', diundang: 18, selesai: 16, kerapatanDalam: 0.2, keLuar: 5.5, dayaTarik: 3.5, sifatKerja: 'melayani' },
  { nama: 'Keuangan', diundang: 14, selesai: 12, kerapatanDalam: 0.25, keLuar: 3.4, dayaTarik: 1, sifatKerja: 'saling_bergantung' },
  { nama: 'SDM', diundang: 9, selesai: 9, kerapatanDalam: 0.28, keLuar: 3.9, dayaTarik: 1.2, sifatKerja: 'saling_bergantung' },
];

const NAMA_JARINGAN: [string, string, string][] = [
  ['kolaborasi', 'Kolaborasi kerja', 'KOL'],
  ['informasi', 'Berbagi informasi', 'INF'],
  ['dukungan', 'Dukungan dan saran', 'DUK'],
  ['inovasi', 'Ide dan inovasi', 'INO'],
  ['keputusan', 'Pengambilan keputusan', 'KEP'],
  ['energi', 'Energi kerja', 'ENR'],
];

function pilihBerbobot(bobot: number[], acak: Acak): number {
  let total = 0;
  for (const b of bobot) total += b;
  let r = acak() * total;
  for (let i = 0; i < bobot.length; i++) {
    r -= bobot[i];
    if (r <= 0) return i;
  }
  return bobot.length - 1;
}

/** Bilangan bulat acak di sekitar `rata` (Poisson sederhana lewat penjumlahan Bernoulli). */
function sekitar(rata: number, acak: Acak): number {
  const n = Math.max(1, Math.round(rata * 2));
  let c = 0;
  for (let i = 0; i < n; i++) if (acak() < rata / n) c++;
  return c;
}

export function buatDataSintetis(opsi: OpsiSintetis = {}): DataGelombang {
  const acak = buatAcak(opsi.seed ?? 7);
  const divisi = opsi.divisi ?? DIVISI_SINAR_CONTOH;
  const jumlahJaringan = Math.min(opsi.jumlahJaringan ?? 3, NAMA_JARINGAN.length);
  const batasPilihan = opsi.batasPilihan ?? 10;
  const cabang = opsi.cabang ?? [
    { nama: 'Jakarta', porsi: 0.6 },
    { nama: 'Surabaya', porsi: 0.25 },
    { nama: 'Medan', porsi: 0.15 },
  ];

  const unit: UnitGelombang[] = [];
  const orang: OrangGelombang[] = [];
  const anggotaDivisi: number[][] = [];
  let nomor = 0;
  divisi.forEach((d, di) => {
    const divId = `div-${di + 1}`;
    const anggota: number[] = [];
    const deps = (d.departemen ?? []).map((dep, k) => {
      const id = `dep-${di + 1}-${k + 1}`;
      unit.push({ id, nama: dep.nama, jenis: 'department', indukId: divId });
      return { id, anggota: dep.anggota };
    });
    for (let k = 0; k < d.diundang; k++) {
      nomor++;
      let depId: string | null = null;
      let sisa = k;
      for (const dep of deps) {
        if (sisa < dep.anggota) {
          depId = dep.id;
          break;
        }
        sisa -= dep.anggota;
      }
      const status: OrangGelombang['status'] = k < d.selesai ? 'complete' : k < d.selesai + Math.min(1, d.diundang - d.selesai) ? 'partial' : 'not_started';
      orang.push({
        id: `org-${String(nomor).padStart(4, '0')}`,
        divisiId: divId,
        departemenId: depId,
        cabang: cabang[pilihBerbobot(cabang.map((c) => c.porsi), acak)].nama,
        masaKerjaBulan: 12 + Math.floor(acak() * 100),
        diundang: true,
        status,
      });
      anggota.push(orang.length - 1);
    }
    // Kepala divisi = anggota pertama.
    unit.push({ id: divId, nama: d.nama, jenis: 'division', kepalaId: orang[anggota[0]].id, sifatKerja: d.sifatKerja, statusSifatKerja: 'dikonfirmasi' });
    anggotaDivisi.push(anggota);
  });

  // Bobot "pusat" per orang: sebagian kecil orang lebih sering dipilih.
  const bobotOrang = orang.map(() => (acak() < 0.1 ? 6 : 1));

  const butir: ButirJaringan[] = [];
  for (let j = 0; j < jumlahJaringan; j++) {
    const [network, networkLabel, kode] = NAMA_JARINGAN[j];
    butir.push({ code: `${kode}-1`, network, networkLabel }, { code: `${kode}-2`, network, networkLabel });
  }

  const pilihan: PilihanRekan[] = [];
  const statusButir: StatusButir[] = [];
  const dayaTarik = divisi.map((d) => d.dayaTarik * d.diundang);
  for (let j = 0; j < jumlahJaringan; j++) {
    const kode = NAMA_JARINGAN[j][2];
    divisi.forEach((d, di) => {
      const anggota = anggotaDivisi[di];
      for (let k = 0; k < d.selesai; k++) {
        const u = anggota[k];
        const tujuan = new Set<number>();
        const dalam = Math.min(anggota.length - 1, sekitar(d.kerapatanDalam * (anggota.length - 1), acak));
        const bobotDalam = anggota.map((x) => bobotOrang[x]);
        for (let t = 0; t < dalam * 4 && tujuan.size < dalam; t++) {
          const v = anggota[pilihBerbobot(bobotDalam, acak)];
          if (v !== u) tujuan.add(v);
        }
        const luar = sekitar(d.keLuar, acak);
        const bobotDiv = dayaTarik.map((w, x) => (x === di ? 0 : w));
        for (let t = 0; t < luar; t++) {
          const dj = pilihBerbobot(bobotDiv, acak);
          const lain = anggotaDivisi[dj];
          tujuan.add(lain[pilihBerbobot(lain.map((x) => bobotOrang[x]), acak)]);
        }
        // Bagi hubungan ke dua butir; sebagian muncul di keduanya. Tiap butir paling banyak `batasPilihan`.
        const isi: [number[], number[]] = [[], []];
        for (const v of tujuan) {
          const r = acak();
          if (r < 0.05) {
            isi[0].push(v);
            isi[1].push(v);
          } else isi[r < 0.525 ? 0 : 1].push(v);
        }
        isi.forEach((daftar, b) => {
          const itemCode = `${kode}-${b + 1}`;
          const dipakai = daftar.slice(0, batasPilihan);
          statusButir.push({ pemilihId: orang[u].id, itemCode, status: dipakai.length ? 'picked' : 'none' });
          for (const v of dipakai) pilihan.push({ pemilihId: orang[u].id, itemCode, rekanId: orang[v].id });
        });
      }
    });
  }
  return { orang, unit, butir, pilihan, statusButir, batasPilihan };
}

/** Organisasi besar untuk uji performa: `jumlahDivisi` divisi berukuran sama, sekitar 84% selesai. */
export function divisiBesar(jumlahOrang: number, jumlahDivisi = 10): DivisiSintetis[] {
  const per = Math.floor(jumlahOrang / jumlahDivisi);
  return Array.from({ length: jumlahDivisi }, (_, i) => ({
    nama: `Divisi ${String(i + 1).padStart(2, '0')}`,
    diundang: i === jumlahDivisi - 1 ? jumlahOrang - per * (jumlahDivisi - 1) : per,
    selesai: Math.round((i === jumlahDivisi - 1 ? jumlahOrang - per * (jumlahDivisi - 1) : per) * 0.84),
    kerapatanDalam: i === 0 ? 0.08 : 0.05,
    keLuar: i === 0 ? 1.5 : 3.5,
    dayaTarik: i === 1 ? 3 : 1,
    sifatKerja: 'saling_bergantung' as const,
    departemen: [{ nama: `Departemen ${i + 1}A`, anggota: Math.floor(per / 3) }],
  }));
}
