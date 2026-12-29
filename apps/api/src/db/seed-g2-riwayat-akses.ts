/**
 * Seed G2 · riwayat akses data dengan identitas peserta (E12, kanon §12.1). Hanya catatan, tanpa isi data:
 * - Rab 20 Jan 10.05 Fajar membuka peta jaringan dengan identitas peserta ("Validasi temuan orang kunci").
 * - Kam 21 Jan 09.30 Fajar mengunduh data mentah (.xlsx) → audit_logs (jalur Gelombang 1).
 * - Sel 26 Jan: kode 09.06, Yuni membuka Divisi Produksi 09.10 (sesi 09.10–09.45, diakhiri), ekspor 12 orang 09.41.
 * - Rab 27 Jan: kode 09.58, Yuni membuka Divisi Produksi 09.59 (sesi masih aktif).
 * Perubahan akses (22 Jan) dan keputusan peserta sudah dibuat seed-g2. "Sistem" (uji dan metrik) berasal dari mesin analisis.
 */
import { and, eq } from 'drizzle-orm';
import type { Db } from './client';
import * as s from './schema';
import { wibAt } from '../common/time';

const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const tglPanjang = (ymd: string) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return `${d} ${BULAN[m - 1]} ${y}`;
};

export async function seedRiwayatAksesG2(db: Db, a: { sinarId: string; waveId: string; yuniUserId: string; jan: (d: number) => string }) {
  const { sinarId, waveId, yuniUserId, jan } = a;
  const [fajar] = await db.select().from(s.users).where(eq(s.users.email, 'fajar@mitra-analis.example')).limit(1);
  const [produksi] = await db.select().from(s.units).where(and(eq(s.units.companyId, sinarId), eq(s.units.name, 'Produksi'), eq(s.units.kind, 'division'))).limit(1);
  const PERANGKAT = 'Chrome · Windows';
  const ALASAN = 'Merancang program pendampingan berbagi informasi di Produksi';
  const LINGKUP = 'Divisi Produksi · hanya peserta yang menyetujui';
  const KEJADIAN = 'Membuka data dengan identitas peserta Divisi Produksi';

  await db.insert(s.identityAccessEvents).values({
    companyId: sinarId, waveId, userId: fajar.id, actorLabel: fajar.name, role: 'analyst', kind: 'buka', object: 'peta', scopeLabel: 'Seluruh perusahaan',
    reason: 'Validasi temuan orang kunci', detail: { kejadian: 'Membuka peta jaringan dengan identitas peserta', verifikasi: 'kode_email', kodePada: null, perangkat: PERANGKAT, rincian: {} },
    createdAt: wibAt(jan(20), '10:05'),
  });
  await db.insert(s.auditLogs).values({
    companyId: sinarId, actorUserId: fajar.id, actorLabel: fajar.name, action: 'unduh_data_mentah', objectType: 'wave', objectId: waveId,
    newValue: { format: 'xlsx', lembar: 'semua' }, createdAt: wibAt(jan(21), '09:30'),
  });

  const sesi = async (hari: number, kode: string, buka: string, akhir: string | null) => {
    const [x] = await db
      .insert(s.identityAccessSessions)
      .values({
        companyId: sinarId, waveId, userId: yuniUserId, role: 'hr_manager', sessionId: `seed-g2-${hari}`, scope: 'divisi', unitId: produksi.id, purpose: 'mentoring', reason: ALASAN,
        verifiedAt: wibAt(jan(hari), kode), openedAt: wibAt(jan(hari), buka), lastUsedAt: wibAt(jan(hari), akhir ?? buka),
        endedAt: akhir ? wibAt(jan(hari), akhir) : null, endKind: akhir ? 'diakhiri' : null,
      })
      .returning();
    await db.insert(s.identityAccessEvents).values({
      companyId: sinarId, waveId, userId: yuniUserId, actorLabel: 'Yuni Astuti', role: 'hr_manager', accessSessionId: x.id, kind: 'buka', object: 'daftar_hr', scopeLabel: LINGKUP,
      reason: ALASAN, detail: { kejadian: KEJADIAN, verifikasi: 'kode_email', kodePada: wibAt(jan(hari), kode).toISOString(), perangkat: PERANGKAT, rincian: {} },
      createdAt: wibAt(jan(hari), buka),
    });
    return x;
  };
  const s26 = await sesi(26, '09:06', '09:10', '09:45');
  const watermark = `Diekspor oleh Yuni Astuti · ${tglPanjang(jan(26))} · Rahasia`;
  await db.insert(s.identityAccessEvents).values({
    companyId: sinarId, waveId, userId: yuniUserId, actorLabel: 'Yuni Astuti', role: 'hr_manager', accessSessionId: s26.id, kind: 'ekspor', object: 'daftar_hr',
    scopeLabel: 'Divisi Produksi · 12 orang', reason: 'Daftar calon pendamping', rowCount: 12, watermark,
    detail: { kejadian: 'Mengekspor daftar dengan identitas peserta (12 orang, dengan watermark)', verifikasi: 'kode_email', kodePada: wibAt(jan(26), '09:06').toISOString(), perangkat: PERANGKAT, rincian: { Berkas: `.xlsx · watermark "${watermark}"` } },
    createdAt: wibAt(jan(26), '09:41'),
  });
  await sesi(27, '09:58', '09:59', null);
}
