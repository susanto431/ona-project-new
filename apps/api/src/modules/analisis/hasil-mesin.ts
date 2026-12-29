/**
 * Hitung ulang mesin untuk kebutuhan E5 (nama orang kunci) dan E6 (salinan beku per pembaca).
 * Mesin deterministik: dengan data dan parameter yang sama, hasilnya sama dengan run terakhir yang tersimpan.
 * Data per orang (DataGelombang) hanya dipakai di server dan tidak pernah dikembalikan apa adanya ke klien.
 */
import { analisisGelombang, type DataGelombang, type HasilAnalisis } from '../../analisis';
import type { Db } from '../../common/db.module';
import type { Wave } from '../../common/wave.service';
import { muatDataGelombang, muatParameter } from './muat-data';

export type HasilMesin = { data: DataGelombang; hasil: HasilAnalisis };

export async function hitungMesin(db: Db, companyId: string, wave: Wave): Promise<HasilMesin> {
  const [data, ubah] = await Promise.all([muatDataGelombang(db, companyId, wave.id, wave.pickLimit), muatParameter(db, companyId, wave.id)]);
  return { data, hasil: analisisGelombang(data, ubah) };
}

/** Urutan tetap tab jaringan (papan MVP-E4). Jaringan buatan perusahaan menyusul sesuai urutan kuesioner. */
export const URUT_JARINGAN = ['kolaborasi', 'informasi', 'dukungan'];
export const urutJaringan = (a: string, b: string) => {
  const r = (k: string) => (k === 'gabungan' ? 99 : URUT_JARINGAN.indexOf(k) === -1 ? 50 : URUT_JARINGAN.indexOf(k));
  return r(a) - r(b);
};
