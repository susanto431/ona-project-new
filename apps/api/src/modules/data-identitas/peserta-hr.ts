/**
 * Bersama E10 dan E14: siapa saja peserta yang datanya boleh dibuka HR manager (US-64), siapa atasan langsungnya
 * (kanon 12.13), dan label peran jaringan.
 *
 * Aturan persetujuan:
 * - Ada permintaan perubahan akses untuk HR manager di gelombang ini → hanya peserta yang menjawab "setuju"
 *   (keputusan terakhir per peserta). Belum menjawab = tidak setuju.
 * - Tidak ada permintaan (HR manager sudah ada sebelum survei dibuka, jadi pemberitahuan sudah menyebutnya) →
 *   peserta yang menyetujui pemberitahuan dan tidak memilih tidak ikut.
 */
import { and, desc, eq, gt, isNotNull, isNull, ne, or } from 'drizzle-orm';
import type { Db } from '../../common/db.module';
import { accessApprovals, accessRequests, consents, employees, respondents, userRoles, users, type PeranJaringan } from '../../db/schema';

export type PersetujuanHr = {
  /** employeeId → respondentId untuk peserta yang menyetujui. */
  boleh: Map<string, string>;
  terdampak: number;
  setuju: number;
  tidakSetuju: number;
  belum: number;
  /** Respondent terdampak per employeeId (untuk hitungan per divisi). */
  terdampakPegawai: Set<string>;
  permintaan: { dibuat: Date; dibuatOleh: string | null } | null;
};

export async function persetujuanHr(db: Db, companyId: string, waveId: string): Promise<PersetujuanHr> {
  const reqs = await db
    .select({ id: accessRequests.id, createdAt: accessRequests.createdAt, createdBy: accessRequests.createdBy })
    .from(accessRequests)
    .where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.waveId, waveId), eq(accessRequests.role, 'hr_manager')))
    .orderBy(desc(accessRequests.createdAt));

  if (reqs.length) {
    const rows = await db
      .select({ rid: accessApprovals.respondentId, d: accessApprovals.decision, eid: respondents.employeeId, reqAt: accessRequests.createdAt })
      .from(accessApprovals)
      .innerJoin(accessRequests, eq(accessRequests.id, accessApprovals.requestId))
      .innerJoin(respondents, eq(respondents.id, accessApprovals.respondentId))
      .where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.waveId, waveId), eq(accessRequests.role, 'hr_manager')));
    // Keputusan dari permintaan terbaru per peserta.
    const terakhir = new Map<string, (typeof rows)[number]>();
    for (const r of rows) {
      const ada = terakhir.get(r.rid);
      if (!ada || r.reqAt > ada.reqAt) terakhir.set(r.rid, r);
    }
    const boleh = new Map<string, string>();
    let tolak = 0;
    let setuju = 0;
    for (const r of terakhir.values()) {
      if (r.d === 'setuju') {
        setuju++;
        boleh.set(r.eid, r.rid);
      } else if (r.d === 'tolak') tolak++;
    }
    const terdampak = terakhir.size;
    return {
      boleh,
      terdampak,
      setuju,
      tidakSetuju: tolak,
      belum: terdampak - setuju - tolak,
      terdampakPegawai: new Set([...terakhir.values()].map((r) => r.eid)),
      permintaan: { dibuat: reqs[0].createdAt, dibuatOleh: reqs[0].createdBy },
    };
  }

  const rows = await db
    .selectDistinct({ rid: respondents.id, eid: respondents.employeeId })
    .from(respondents)
    .innerJoin(consents, and(eq(consents.respondentId, respondents.id), eq(consents.agreed, true), isNull(consents.withdrawnAt)))
    .where(and(eq(respondents.companyId, companyId), eq(respondents.waveId, waveId), ne(respondents.status, 'declined')));
  const boleh = new Map(rows.map((r) => [r.eid, r.rid]));
  return { boleh, terdampak: rows.length, setuju: rows.length, tidakSetuju: 0, belum: 0, terdampakPegawai: new Set(boleh.keys()), permintaan: null };
}

export type Atasan = { userId: string; nama: string; email: string };

/**
 * Atasan langsung (kanon 12.13) = kepala divisi pegawai itu yang punya akun aktif (peran unit_head di divisinya,
 * undangan sudah diterima). Pegawai yang dirinya kepala divisi itu tidak punya atasan di aplikasi → null.
 */
export async function atasanLangsung(db: Db, companyId: string, employeeId: string): Promise<Atasan | null> {
  const [e] = await db
    .select({ divisionId: employees.divisionId })
    .from(employees)
    .where(and(eq(employees.id, employeeId), eq(employees.companyId, companyId)))
    .limit(1);
  if (!e?.divisionId) return null;
  const now = new Date();
  const rows = await db
    .select({ userId: users.id, nama: users.name, email: users.email, employeeId: userRoles.employeeId })
    .from(userRoles)
    .innerJoin(users, eq(users.id, userRoles.userId))
    .where(
      and(
        eq(userRoles.companyId, companyId),
        eq(userRoles.role, 'unit_head'),
        eq(userRoles.unitId, e.divisionId),
        isNull(userRoles.deactivatedAt),
        isNotNull(userRoles.acceptedAt),
        or(isNull(userRoles.expiresAt), gt(userRoles.expiresAt, now)),
        eq(users.isActive, true),
      ),
    );
  const r = rows.find((x) => x.employeeId !== employeeId);
  return r ? { userId: r.userId, nama: r.nama, email: r.email } : null;
}

/** Istilah awam untuk pembaca (dokumen SPO, keputusan PO 1 Jan 2027). Kunci peran tidak berubah. */
export const LABEL_PERAN: Record<PeranJaringan, string> = {
  penghubung_sentral: 'Paling sering dipilih rekan',
  penjembatan_batas: 'Jembatan antarkelompok',
  perantara_informasi: 'Penyambung jalur informasi',
  pinggiran: 'Sedikit terhubung',
  tanpa_peran: 'Tanpa peran khusus',
};
export const URUT_PERAN: PeranJaringan[] = ['penghubung_sentral', 'penjembatan_batas', 'perantara_informasi', 'pinggiran', 'tanpa_peran'];

/** Tanggal WIB "27 Jan 2027" (watermark, email). */
export function tglWib(d: Date): string {
  return new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric' }).format(d);
}
/** Tanggal panjang "Jumat, 30 Apr 2027" untuk YYYY-MM-DD. */
export function tglPanjang(iso: string | null | undefined): string {
  if (!iso) return 'Belum ditentukan';
  return new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${iso}T00:00:00Z`));
}
