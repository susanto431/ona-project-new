/**
 * E6 → E15: uji perubahan antargelombang dihitung saat hasil gelombang ukur ulang diterbitkan (keputusan PO no. 10),
 * lalu disimpan di salinan terbit (format 'salinan-terbit/2'). Berlaku bila gelombang punya `previous_wave_id` dan
 * gelombang sebelumnya punya versi terbit.
 *
 * - Data jawaban kedua gelombang dibaca di server (muatDataGelombang), tidak pernah dikirim ke klien.
 * - Temuan lama = temuan di salinan versi terbit gelombang sebelumnya; parameter gelombang lama = parameter di salinan itu.
 * - Jaringan dan pertanyaan yang sama dibaca dari kedua kuesioner (bandingJaringan, E15).
 * - Terbitkan tidak pernah ditahan E15 (G2-10): bila uji gagal dihitung, salinan tetap terbit tanpa uji (null) dan
 *   E15 menampilkan selisih netral seperti salinan /1.
 *
 * Waktu: 1.000 orang × 3 jaringan ≈ 0,7 detik (6 jaringan ≈ 1,4 detik) di laptop pengembang, di luar baca data; mesin
 * analisis gelombang baru yang sudah berjalan di Terbitkan ≈ 5 detik (6 jaringan ≈ 8 detik). Masih jauh di bawah batas
 * 30 detik fungsi Vercel, jadi tetap 1.000 putaran dan dihitung langsung di Terbitkan (tanpa antrean).
 */
import { and, eq, inArray } from 'drizzle-orm';
import { ujiPerubahan, type DataGelombang, type ParameterAnalisis } from '../../analisis';
import type { Db } from '../../common/db.module';
import type { Wave } from '../../common/wave.service';
import { questionnaires, waves, type QuestionItem } from '../../db/schema';
import { bandingJaringan } from '../ukur-ulang/perbandingan';
import { muatDataGelombang } from './muat-data';
import type { BahanPerubahan, SalinanTerbit } from './salinan-terbit';

/**
 * @param vLama versi terbit yang berlaku untuk gelombang sebelumnya (`versiBerlaku`), null bila belum ada.
 */
export async function hitungUjiPerubahan(
  db: Db,
  companyId: string,
  w: Wave,
  vLama: { version: string; snapshot: unknown } | null,
  baru: { data: DataGelombang; parameter: ParameterAnalisis },
): Promise<BahanPerubahan | null> {
  const sLama = vLama?.snapshot as SalinanTerbit | null | undefined;
  if (!vLama || !sLama || !w.previousWaveId) return null;
  try {
    const mulai = performance.now();
    const [[lama], q] = await Promise.all([
      db.select().from(waves).where(and(eq(waves.id, w.previousWaveId), eq(waves.companyId, companyId))).limit(1),
      db
        .select({ waveId: questionnaires.waveId, items: questionnaires.items })
        .from(questionnaires)
        .where(and(eq(questionnaires.companyId, companyId), inArray(questionnaires.waveId, [w.previousWaveId, w.id]))),
    ]);
    if (!lama) return null;
    const dataLama = await muatDataGelombang(db, companyId, lama.id, lama.pickLimit);
    const items = (id: string) => (q.find((x) => x.waveId === id)?.items ?? []) as QuestionItem[];
    const jaringan = bandingJaringan(items(lama.id), items(w.id)).map((j) => ({ kunci: j.kunci, status: j.status, butirSama: j.butirSama }));
    const hasil = ujiPerubahan({
      lama: dataLama,
      baru: baru.data,
      parameterLama: sLama.parameter,
      parameterBaru: baru.parameter,
      jaringan,
      temuan: sLama.temuanTerbit,
    });
    return { hasil, lama: { id: lama.id, versi: vLama.version, salinan: sLama }, waktuHitungMs: performance.now() - mulai };
  } catch (e) {
    // E15 tidak boleh menahan Terbitkan: terbit tanpa uji, selisih tampil netral.
    console.error('Uji perubahan antargelombang gagal dihitung; salinan terbit tanpa uji.', e);
    return null;
  }
}
