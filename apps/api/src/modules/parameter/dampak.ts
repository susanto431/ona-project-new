/**
 * Pratinjau dampak E11: kalimat perbedaan antara hasil mesin dengan parameter tersimpan dan hasil mesin dengan satu nilai baru.
 * Semua angka berasal dari `analisisGelombang` di server (tidak dihitung di web). Tanpa nama orang: hanya jumlah dan nama unit.
 */
import { KUNCI_GABUNGAN, gabungKelompokKecil, type DataGelombang, type HasilAnalisis, type HipotesisAwal, type StatusUji, type TingkatKeyakinan } from '../../analisis';
import type { Butir } from './katalog';

export type InfoTemuan = { kode: string; judul: string; status: string };

const LABEL_UJI: Record<StatusUji, string> = {
  lolos: 'Lolos',
  perlu_perhatian: 'Perlu perhatian',
  gagal: 'Gagal',
  informasi: 'Informasi',
  belum_dijalankan: 'Belum dijalankan',
};
const LABEL_YAKIN: Record<TingkatKeyakinan, string> = { tinggi: 'Tinggi', sedang: 'Sedang', rendah: 'Rendah', bukan_temuan: 'bukan temuan' };

const fmtPersen = (x: number | null) => (x === null ? '—' : `${Math.round(x * 100)}%`);
const fmtNum = (n: number) => n.toLocaleString('id-ID');

function namaKelompok(id: string, namaUnit: Map<string, string>) {
  if (id.startsWith('cabang:')) return `Cabang ${id.slice(7)}`;
  return namaUnit.get(id) ?? 'unit lain';
}

/** Kalimat singkat untuk hipotesis awal tanpa kode temuan. */
export function uraiHipotesis(h: HipotesisAwal, namaUnit: Map<string, string>): string {
  const k = h.kelompok.map((x) => namaKelompok(x, namaUnit));
  const jar = h.jaringan === KUNCI_GABUNGAN ? 'Gabungan' : h.labelJaringan;
  switch (h.jenis) {
    case 'silo':
      return `${k.join(', ')} berpotensi silo di ${jar}`;
    case 'penyaring_ke_luar':
      return `${k.join(', ')} sedikit berhubungan ke luar di ${jar}`;
    case 'sedikit_orang':
      return `${k.join('–')} bertumpu pada sedikit orang di ${jar}`;
    case 'pusat_informasi':
      return `${k.join(', ')} menjadi pusat informasi lintas divisi di ${jar}`;
    case 'kurang_terhubung':
      return `${k.join(', ')} kurang terhubung di ${jar}`;
    case 'keterasingan':
      return `Sebagian anggota ${k.join(', ')} jarang disebut rekan di ${jar}`;
    default:
      return `${k.join(', ')} di ${jar}`;
  }
}

function rekapUji(h: HasilAnalisis) {
  const n = (s: StatusUji) => h.ujiKualitas.filter((u) => u.status === s).length;
  const bagian = [`${n('lolos')} Lolos`, `${n('perlu_perhatian')} Perlu perhatian`, `${n('informasi')} Informasi`];
  if (n('gagal')) bagian.push(`${n('gagal')} Gagal`);
  if (n('belum_dijalankan')) bagian.push(`${n('belum_dijalankan')} belum dijalankan`);
  return bagian.join(' · ');
}

/** Gabungan unit kecil di tampilan agregat (sama dengan `tampilan.ts`: ukuran = responden selesai per divisi). */
function gabungan(h: HasilAnalisis, namaUnit: Map<string, string>) {
  return gabungKelompokKecil(
    h.respons.perDivisi.map((d) => ({ id: d.divisiId, nama: namaUnit.get(d.divisiId) ?? d.divisiId, ukuran: d.selesai })),
    h.parameter.kelompokMinimal,
  );
}

function kalimatGabung(h: HasilAnalisis, namaUnit: Map<string, string>): string[] {
  const g = gabungan(h, namaUnit);
  const ukuran = new Map(h.respons.perDivisi.map((d) => [d.divisiId, d.selesai]));
  const digabung = g.gabungan.filter((x) => x.digabung && x.anggota.length > 1);
  if (!digabung.length) {
    const kecil = [...h.respons.perDivisi].sort((a, b) => a.selesai - b.selesai)[0];
    return kecil ? [`Tidak ada divisi yang digabung: divisi terkecil ${namaUnit.get(kecil.divisiId) ?? 'divisi'} ${fmtNum(kecil.selesai)} responden.`] : [];
  }
  const out: string[] = [];
  for (const k of digabung) {
    const nama = k.anggota.map((a) => `${namaUnit.get(a) ?? 'divisi'} (${fmtNum(ukuran.get(a) ?? 0)} responden)`);
    out.push(
      k.anggota.length === 2
        ? `${nama[0]} akan digabung dengan ${namaUnit.get(k.anggota[1]) ?? 'divisi lain'} di tampilan agregat.`
        : `${nama.join(', ')} digabung menjadi satu kelompok di tampilan agregat.`,
    );
    out.push(`Kepala divisi ${k.anggota.map((a) => namaUnit.get(a) ?? 'divisi').join(' dan ')} melihat hasil gabungan, bukan divisinya saja.`);
    if (k.tetapTerlaluKecil) out.push('Kelompok ini tetap di bawah batas walau sudah digabung, jadi tidak diberi warna sendiri.');
  }
  return out;
}

const BATAS_KALIMAT_HIPOTESIS = 8;

export function susunDampak(x: {
  butir: Butir;
  keRekomendasi: boolean;
  data: DataGelombang;
  lama: HasilAnalisis;
  baru: HasilAnalisis;
  temuan: Map<string, InfoTemuan>;
}): string[] {
  const { butir, lama, baru, data, temuan } = x;
  const namaUnit = new Map(data.unit.map((u) => [u.id, u.nama]));
  const out: string[] = [];
  if (x.keRekomendasi) out.push('Nilai rekomendasi.');

  // A. Ukuran kelompok minimal: unit yang digabung di tampilan agregat.
  if (butir.kunci === 'kmin') out.push(...kalimatGabung(baru, namaUnit));

  // B. Uji kualitas yang berubah status.
  let ujiBerubah = false;
  for (const u of baru.ujiKualitas) {
    const l = lama.ujiKualitas.find((v) => v.no === u.no);
    if (!l || l.status === u.status) continue;
    ujiBerubah = true;
    out.push(
      u.status === 'belum_dijalankan'
        ? `Uji ${u.no} (${u.nama.toLowerCase()}) tidak bisa dijalankan.`
        : `Uji ${u.no} (${u.nama.toLowerCase()}) menjadi ${LABEL_UJI[u.status]}: ${u.ringkasan}`,
    );
  }
  if (ujiBerubah) out.push(`Ringkasan uji kualitas menjadi ${rekapUji(baru)}.`);

  // C. Peran dan label silo.
  const jarLama = new Map(lama.jaringan.filter((j) => !j.gabungan).map((j) => [j.kunci, j]));
  const peranBerubah: string[] = [];
  const siloBerubah: string[] = [];
  for (const j of baru.jaringan.filter((v) => !v.gabungan)) {
    const l = jarLama.get(j.kunci);
    if (!l) continue;
    const nl = l.orang.filter((o) => o.peranUtama).length;
    const nb = j.orang.filter((o) => o.peranUtama).length;
    if (nl !== nb) peranBerubah.push(`${j.label} ${fmtNum(nl)} → ${fmtNum(nb)} orang`);
    for (const d of j.perDivisi) {
      const dl = l.perDivisi.find((v) => v.divisiId === d.divisiId);
      if (!dl || dl.silo.labelSilo === d.silo.labelSilo) continue;
      siloBerubah.push(`${namaUnit.get(d.divisiId) ?? 'divisi'} di ${j.label} ${d.silo.labelSilo ? 'mendapat label silo' : 'tidak lagi berlabel silo'}`);
    }
  }
  if (peranBerubah.length) out.push(`Jumlah orang yang diberi peran berubah: ${peranBerubah.join('; ')}.`);
  if (siloBerubah.length) out.push(`Label silo berubah: ${siloBerubah.join('; ')}.`);
  if (butir.kunci === 'peran' && !x.keRekomendasi) out.push('Batas ini seharusnya ditetapkan sebelum melihat data; perubahan sesudahnya disebut di lampiran laporan.');

  // D. Gabungan dan hubungan berlapis.
  const bl = lama.berlapis;
  const bb = baru.berlapis;
  if (bl.pasanganGabungan !== bb.pasanganGabungan) {
    out.push(`Gabungan dihitung dari ${fmtNum(bb.pasanganGabungan)} pasangan (sebelumnya ${fmtNum(bl.pasanganGabungan)}).`);
  }
  if (Math.round((bl.porsiBerlapis ?? 0) * 100) !== Math.round((bb.porsiBerlapis ?? 0) * 100)) {
    out.push(`Hubungan berlapis berubah dari ${fmtPersen(bl.porsiBerlapis)} menjadi ${fmtPersen(bb.porsiBerlapis)} pasangan.`);
  }

  // F. Keyakinan hipotesis awal dan temuan.
  const hl = new Map(lama.hipotesis.map((h) => [h.kunci, h]));
  const hb = new Map(baru.hipotesis.map((h) => [h.kunci, h]));
  const sebut = (h: HipotesisAwal) => {
    const t = temuan.get(h.kunci);
    return t ? `${t.kode} (${t.judul})` : uraiHipotesis(h, namaUnit);
  };
  const tinjau = (h: HipotesisAwal) => {
    const t = temuan.get(h.kunci);
    return t && t.status !== 'perlu_ditinjau' ? ' dan ditandai perlu ditinjau di Validasi temuan' : '';
  };
  // Kalimat hipotesis: temuan yang sudah bernomor didahulukan, kalimat kembar dibuang, lalu dibatasi.
  const utama: string[] = [];
  const lain: string[] = [];
  const masuk = (bertemuan: boolean, teks: string) => {
    if (utama.includes(teks) || lain.includes(teks)) return;
    (bertemuan ? utama : lain).push(teks);
  };
  for (const [k, b] of hb) {
    const l = hl.get(k);
    if (!l) {
      if (b.keyakinan.tingkat !== 'bukan_temuan') masuk(false, `Hipotesis awal baru: ${uraiHipotesis(b, namaUnit)} (keyakinan ${LABEL_YAKIN[b.keyakinan.tingkat]}).`);
      continue;
    }
    const bagian: string[] = [];
    if (l.keyakinan.tingkat !== b.keyakinan.tingkat) bagian.push(`keyakinan ${LABEL_YAKIN[l.keyakinan.tingkat]} → ${LABEL_YAKIN[b.keyakinan.tingkat]}`);
    if (l.keyakinan.dugaan !== b.keyakinan.dugaan) bagian.push(b.keyakinan.dugaan ? 'menjadi dugaan' : 'tidak lagi dugaan');
    if (bagian.length) masuk(temuan.has(k), `${sebut(b)}: ${bagian.join(', ')}${tinjau(b)}.`);
  }
  for (const [k, l] of hl) {
    if (hb.has(k) || l.keyakinan.tingkat === 'bukan_temuan') continue;
    masuk(temuan.has(k), `${sebut(l)}: pola ini tidak muncul lagi${tinjau(l)}.`);
  }
  const semua = [...utama, ...lain];
  out.push(...semua.slice(0, BATAS_KALIMAT_HIPOTESIS));
  if (semua.length > BATAS_KALIMAT_HIPOTESIS) {
    out.push(`Dan ${fmtNum(semua.length - BATAS_KALIMAT_HIPOTESIS)} perubahan lain pada hipotesis awal.`);
  }

  if (out.length === (x.keRekomendasi ? 1 : 0) && butir.kunci !== 'kmin') {
    out.push('Tidak ada perubahan pada uji kualitas, peran, label silo, dan keyakinan temuan.');
  }
  return out;
}
