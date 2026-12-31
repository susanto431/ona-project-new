/**
 * E13 → E6/E7/E9 · Fungsi baca triangulasi untuk laporan dan salinan terbit. Tanpa DI supaya bisa dipanggil dari modul
 * mana pun (mis. TerbitService saat membekukan salinan):
 *
 *   import { triangulasiUntukLaporan } from './triangulasi/laporan';
 *   const tri = await triangulasiUntukLaporan(this.db, companyId, waveId);   // satu baris per temuan yang tidak ditolak
 *   // tri[i] = { findingId, kode, status: 'dikuatkan' | 'dibantah' | 'belum_ada_data', label, jenisData, kalimat, butir }
 *
 * Aturan (papan MVP-E13, kanon §12.8):
 * - Hanya kaitan yang **disetujui** tim analis. Usulan yang menunggu atau ditolak tidak pernah ikut.
 * - Dibantah menang atas dikuatkan; "penjelasan lain" tidak mengubah status.
 * - Isi laporan: status, jenis data, dan ringkasan yang diparafrase sistem. Tanpa nama berkas, tanpa kutipan, tanpa nama orang.
 */
import { and, eq, inArray, isNull, ne } from 'drizzle-orm';
import type { Db } from '../../../common/db.module';
import { findings, triangulationFiles, triangulationLinks, type JenisBerkasTriangulasi } from '../../../db/schema';
import type { Arah } from './aturan';

export type StatusTriangulasi = 'dikuatkan' | 'dibantah' | 'belum_ada_data';

export const LABEL_STATUS: Record<StatusTriangulasi, string> = { dikuatkan: 'Dikuatkan', dibantah: 'Dibantah', belum_ada_data: 'Belum ada data' };

/** Label jenis data (papan: pilihan "Jenis data" di modal unggah). */
export const LABEL_JENIS: Record<JenisBerkasTriangulasi, string> = {
  fgd: 'FGD',
  wawancara: 'Wawancara',
  struktur_jabatan: 'Struktur organisasi dan uraian jabatan',
  penilaian_kinerja: 'Penilaian kinerja',
  lainnya: 'Data lain',
};

/** Status dari arah kaitan yang sudah disetujui. */
export function statusTriangulasi(arahDisetujui: (Arah | null)[]): StatusTriangulasi {
  if (arahDisetujui.includes('membantah')) return 'dibantah';
  if (arahDisetujui.includes('menguatkan')) return 'dikuatkan';
  return 'belum_ada_data';
}

export type TriangulasiLaporan = {
  findingId: string;
  kode: string;
  status: StatusTriangulasi;
  label: string;
  /** Jenis data dari kaitan yang disetujui, contoh ["FGD", "Struktur organisasi"]. */
  jenisData: string[];
  /** Kalimat pembuka di laporan, contoh "Dikuatkan oleh data tambahan: FGD, Wawancara." */
  kalimat: string;
  /** Ringkasan diparafrase per kaitan yang disetujui. */
  butir: { arah: Arah; teks: string }[];
};

/** Bentuk laporan dari kaitan yang disetujui satu temuan (dipakai juga untuk "Pratinjau di laporan" di E13). */
export function susunLaporan(status: StatusTriangulasi, kaitan: { arah: Arah; ringkasan: string; jenis: JenisBerkasTriangulasi }[]) {
  const jenisData = [...new Set(kaitan.map((k) => LABEL_JENIS[k.jenis].split(' dan ')[0]))];
  const kalimat =
    status === 'belum_ada_data'
      ? 'Belum ada keterangan data tambahan untuk temuan ini di laporan.'
      : `${status === 'dikuatkan' ? 'Dikuatkan' : 'Dibantah'} oleh data tambahan: ${jenisData.join(', ')}.`;
  const butir = kaitan.map((k) => ({ arah: k.arah, teks: `${k.arah === 'penjelasan_lain' ? 'Penjelasan lain: ' : ''}${k.ringkasan}` }));
  return { jenisData, kalimat, butir };
}

export async function triangulasiUntukLaporan(db: Db, companyId: string, waveId: string): Promise<TriangulasiLaporan[]> {
  const temuan = await db
    .select({ id: findings.id, kode: findings.code })
    .from(findings)
    .where(and(eq(findings.companyId, companyId), eq(findings.waveId, waveId), ne(findings.status, 'ditolak')));
  if (!temuan.length) return [];
  const kaitan = await db
    .select({ findingId: triangulationLinks.findingId, arah: triangulationLinks.direction, ringkasan: triangulationLinks.summary, jenis: triangulationFiles.kind })
    .from(triangulationLinks)
    .innerJoin(triangulationFiles, eq(triangulationFiles.id, triangulationLinks.fileId))
    .where(
      and(
        eq(triangulationLinks.companyId, companyId),
        eq(triangulationLinks.waveId, waveId),
        eq(triangulationLinks.target, 'temuan'),
        eq(triangulationLinks.status, 'disetujui'),
        isNull(triangulationFiles.deletedAt),
        inArray(
          triangulationLinks.findingId,
          temuan.map((t) => t.id),
        ),
      ),
    )
    .orderBy(triangulationLinks.decidedAt);
  return temuan
    .map((t) => {
      const milik = kaitan.filter((k) => k.findingId === t.id).map((k) => ({ arah: (k.arah ?? 'penjelasan_lain') as Arah, ringkasan: k.ringkasan, jenis: k.jenis }));
      const status = statusTriangulasi(milik.map((k) => k.arah));
      return { findingId: t.id, kode: t.kode, status, label: LABEL_STATUS[status], ...susunLaporan(status, milik) };
    })
    .sort((a, b) => urutKode(a.kode) - urutKode(b.kode));
}

export const urutKode = (k: string) => Number(/^T(\d+)$/.exec(k)?.[1] ?? 999);

/**
 * E3 · usulan sifat kerja dari data tambahan per divisi (belum ditolak, berkas belum dihapus). Keputusan tetap di E3.
 * Dipakai SifatKerjaService untuk menampilkan "Usulan sistem dari data tambahan" di baris divisi.
 */
export async function usulanSifatKerjaTriangulasi(db: Db, companyId: string, waveId: string) {
  const rows = await db
    .select({ id: triangulationLinks.id, unitId: triangulationLinks.unitId, nilai: triangulationLinks.proposedValue, ringkasan: triangulationLinks.summary, berkas: triangulationFiles.name, dibuat: triangulationLinks.createdAt })
    .from(triangulationLinks)
    .innerJoin(triangulationFiles, eq(triangulationFiles.id, triangulationLinks.fileId))
    .where(
      and(
        eq(triangulationLinks.companyId, companyId),
        eq(triangulationLinks.waveId, waveId),
        eq(triangulationLinks.target, 'sifat_kerja'),
        ne(triangulationLinks.status, 'ditolak'),
        isNull(triangulationFiles.deletedAt),
      ),
    );
  const per = new Map<string, { id: string; nilai: string; ringkasan: string; berkas: string; dibuat: Date }[]>();
  for (const r of rows) {
    if (!r.unitId || !r.nilai) continue;
    per.set(r.unitId, [...(per.get(r.unitId) ?? []), { id: r.id, nilai: r.nilai, ringkasan: r.ringkasan, berkas: r.berkas, dibuat: r.dibuat }]);
  }
  return per;
}
