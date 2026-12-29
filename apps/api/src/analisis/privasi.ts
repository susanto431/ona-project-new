/**
 * Privasi keluaran agregat (MVP-E0, E7, E8, E11 bagian A):
 * - Unit kurang dari ukuran kelompok minimal digabung di tampilan agregat dan tidak diberi warna sendiri.
 *   Departemen kecil naik ke divisi induknya; unit kecil tanpa induk digabung ke unit terkecil berikutnya (SDM → Keuangan).
 * - Keluaran untuk manajemen dan kepala divisi tidak boleh memuat identitas orang (id, kode, nama).
 */

export interface KelompokUkuran {
  id: string;
  nama: string;
  /** Jumlah orang yang dipakai untuk batas (bawaan: responden). */
  ukuran: number;
  /** Induk (mis. divisi untuk departemen). Hanya dipakai bila induknya ada di daftar yang sama. */
  indukId?: string | null;
}

export interface KelompokGabungan {
  id: string;
  nama: string;
  ukuran: number;
  /** id kelompok asal yang masuk gabungan ini. */
  anggota: string[];
  digabung: boolean;
  /** true bila seluruh data tetap di bawah batas walau sudah digabung semua. */
  tetapTerlaluKecil: boolean;
}

export interface HasilGabung {
  gabungan: KelompokGabungan[];
  /** id kelompok asal → id gabungan. */
  petaKe: Map<string, string>;
}

/**
 * Gabungkan kelompok yang ukurannya di bawah `minimal`.
 * 1. Kelompok kecil yang punya induk di daftar digabung ke induknya.
 * 2. Selebihnya: kelompok terkecil digabung dengan kelompok terkecil berikutnya, diulang sampai semua ≥ minimal.
 * Hasil deterministik (seri diurutkan menurut nama lalu id).
 */
export function gabungKelompokKecil(kelompok: KelompokUkuran[], minimal: number): HasilGabung {
  const ada = new Map(kelompok.map((k) => [k.id, k]));
  type Kerja = { id: string; nama: string; ukuran: number; anggota: string[]; digabung: boolean };
  const kerja = new Map<string, Kerja>();
  const induk = new Map<string, string>();
  for (const k of kelompok) {
    if (k.ukuran < minimal && k.indukId && ada.has(k.indukId)) induk.set(k.id, k.indukId);
  }
  const akar = (id: string): string => {
    let x = id;
    const dilewati = new Set<string>();
    while (induk.has(x) && !dilewati.has(x)) {
      dilewati.add(x);
      x = induk.get(x)!;
    }
    return x;
  };
  for (const k of kelompok) {
    const r = akar(k.id);
    let w = kerja.get(r);
    if (!w) {
      const kr = ada.get(r)!;
      kerja.set(r, (w = { id: r, nama: kr.nama, ukuran: 0, anggota: [], digabung: false }));
    }
    w.anggota.push(k.id);
    w.ukuran += k.ukuran;
    if (r !== k.id) w.digabung = true;
  }
  const urut = (a: Kerja, b: Kerja) => a.ukuran - b.ukuran || a.nama.localeCompare(b.nama, 'id') || a.id.localeCompare(b.id);
  let daftar = [...kerja.values()];
  for (;;) {
    daftar.sort(urut);
    if (daftar.length < 2 || daftar[0].ukuran >= minimal) break;
    const [kecil, berikut] = daftar;
    const satu: Kerja = {
      id: `${berikut.id}+${kecil.id}`,
      nama: `${kecil.nama} + ${berikut.nama}`,
      ukuran: kecil.ukuran + berikut.ukuran,
      anggota: [...kecil.anggota, ...berikut.anggota],
      digabung: true,
    };
    daftar = [satu, ...daftar.slice(2)];
  }
  const petaKe = new Map<string, string>();
  const gabungan = daftar
    .sort((a, b) => a.nama.localeCompare(b.nama, 'id'))
    .map((d) => {
      for (const a of d.anggota) petaKe.set(a, d.id);
      return { id: d.id, nama: d.nama, ukuran: d.ukuran, anggota: d.anggota, digabung: d.digabung, tetapTerlaluKecil: d.ukuran < minimal };
    });
  return { gabungan, petaKe };
}

/**
 * Cari identitas orang di dalam sebuah nilai (objek, larik, string). Mengembalikan jalur tempat identitas ditemukan.
 * Pencocokan: string atau kunci objek yang sama persis dengan identitas, atau memuat identitas sepanjang ≥ 4 karakter.
 */
export function cariIdentitas(nilai: unknown, identitas: Iterable<string>): string[] {
  const daftar = [...new Set([...identitas].filter((x) => x && x.trim()))];
  const persis = new Set(daftar);
  const panjang = daftar.filter((x) => x.length >= 4);
  const temuan: string[] = [];
  const cocok = (s: string) => persis.has(s) || panjang.some((x) => s.includes(x));
  const telusur = (v: unknown, jalur: string, dilihat: Set<unknown>) => {
    if (typeof v === 'string') {
      if (cocok(v)) temuan.push(jalur || '(akar)');
      return;
    }
    if (v === null || typeof v !== 'object' || dilihat.has(v)) return;
    dilihat.add(v);
    if (v instanceof Map) {
      for (const [k, x] of v) {
        if (typeof k === 'string' && cocok(k)) temuan.push(`${jalur}[kunci]`);
        telusur(x, `${jalur}[${String(k)}]`, dilihat);
      }
      return;
    }
    if (v instanceof Set) {
      let i = 0;
      for (const x of v) telusur(x, `${jalur}{${i++}}`, dilihat);
      return;
    }
    if (Array.isArray(v)) {
      v.forEach((x, i) => telusur(x, `${jalur}[${i}]`, dilihat));
      return;
    }
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (cocok(k)) temuan.push(`${jalur}.${k}[kunci]`);
      telusur(x, jalur ? `${jalur}.${k}` : k, dilihat);
    }
  };
  telusur(nilai, '', new Set());
  return temuan;
}

/** Lempar galat bila keluaran memuat identitas orang. Dipakai sebelum keluaran manajemen/kepala divisi disimpan. */
export function pastikanTanpaIdentitas<T>(nilai: T, identitas: Iterable<string>): T {
  const temuan = cariIdentitas(nilai, identitas);
  if (temuan.length) throw new Error(`Keluaran agregat memuat identitas orang di: ${temuan.slice(0, 5).join(', ')}${temuan.length > 5 ? ', …' : ''}`);
  return nilai;
}
