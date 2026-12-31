import { buatAcak, type Acak, type DataGelombang } from '../src/analisis';

const POLA_UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

function uuidAcak(acak: Acak): string {
  const hex = Array.from({ length: 32 }, () => Math.floor(acak() * 16).toString(16)).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`;
}

function kocokSalinan<T>(xs: readonly T[], acak: Acak): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(acak() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Salinan data gelombang dengan id orang dan unit diganti UUID baru (bijeksi acak ber-seed) dan urutan masukan diacak
 * (orang, unit, pilihan, status butir). Kode pegawai, nama unit, dan jawaban tetap sama.
 * `kembalikan` mengubah keluaran mesin kembali ke id lama (lewat JSON), untuk dibandingkan persis dengan hasil asli.
 */
export function acakIdData(data: DataGelombang, seed: number): { data: DataGelombang; kembalikan: (x: unknown) => unknown } {
  const acak = buatAcak(seed);
  const baru = new Map<string, string>();
  const lama = new Map<string, string>();
  const ganti = (id: string) => {
    let v = baru.get(id);
    if (!v) {
      do v = uuidAcak(acak);
      while (lama.has(v));
      baru.set(id, v);
      lama.set(v, id);
    }
    return v;
  };
  const opsional = (id: string | null | undefined) => (id ? ganti(id) : id);
  for (const id of kocokSalinan([...data.orang.map((o) => o.id), ...data.unit.map((u) => u.id)], acak)) ganti(id);

  const hasil: DataGelombang = {
    ...data,
    orang: kocokSalinan(
      data.orang.map((o) => ({ ...o, id: ganti(o.id), divisiId: opsional(o.divisiId) ?? null, departemenId: opsional(o.departemenId) })),
      acak,
    ),
    unit: kocokSalinan(
      data.unit.map((u) => ({ ...u, id: ganti(u.id), indukId: opsional(u.indukId), kepalaId: opsional(u.kepalaId) })),
      acak,
    ),
    pilihan: kocokSalinan(
      data.pilihan.map((p) => ({ ...p, pemilihId: ganti(p.pemilihId), rekanId: ganti(p.rekanId) })),
      acak,
    ),
    statusButir: data.statusButir ? kocokSalinan(data.statusButir.map((s) => ({ ...s, pemilihId: ganti(s.pemilihId) })), acak) : data.statusButir,
  };
  const kembalikan = (x: unknown) => JSON.parse(JSON.stringify(x).replace(POLA_UUID, (m) => lama.get(m) ?? m));
  return { data: hasil, kembalikan };
}
