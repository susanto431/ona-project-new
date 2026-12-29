/**
 * SALINAN `modules/analisis/muat-data.ts` dari cabang g2/analisis-a (belum digabung saat E11 dibuat), dipakai Pratinjau
 * dampak E11. Setelah kedua cabang digabung, hapus berkas ini dan impor dari '../analisis/muat-data'.
 *
 * Adaptor database → masukan mesin analisis (`DataGelombang`).
 * Isi jawaban (picks, answer_items) dibaca di server saja untuk dihitung; tidak pernah dikembalikan ke klien.
 * Semua query difilter company_id dan wave_id.
 */
import { and, eq } from 'drizzle-orm';
import type { Db } from '../../common/db.module';
import {
  analysisParameters,
  answerItems,
  employees,
  picks,
  qualityTestInputs,
  questionnaires,
  respondents,
  units,
  unitWorkNatures,
  waveEmployeeSnapshots,
  type SifatKerja as SifatKerjaDb,
} from '../../db/schema';
import type { DataGelombang, OrangGelombang, ParameterAnalisis, SifatKerja, StatusSifatKerja, UnitGelombang } from '../../analisis';

type BarisSifat = typeof unitWorkNatures.$inferSelect;

/** Nilai yang berlaku: isian analis > jawaban kepala divisi > isian admin (schema.ts). */
export function sifatBerlaku(r: BarisSifat | undefined): { nilai: SifatKerjaDb; status: StatusSifatKerja | null; sumber: 'analis' | 'kepala' | 'admin' | 'kosong' } {
  if (!r) return { nilai: 'tidak_tahu', status: null, sumber: 'kosong' };
  if (r.analystValue) return { nilai: r.analystValue, status: r.analystKind === 'revisi' ? 'direvisi_analis' : 'diisi_analis', sumber: 'analis' };
  if (r.headValue) return { nilai: r.headValue, status: r.headDecision === 'koreksi' ? 'dikoreksi_kepala' : 'dikonfirmasi', sumber: 'kepala' };
  return { nilai: r.adminValue ?? 'tidak_tahu', status: 'isian_admin', sumber: 'admin' };
}

/** Data uji tampang (uji 10) yang dicatat tim analis. */
export type InputUji10 = { mengenali: number; jumlahInforman: number; informan?: string | null };

export async function muatDataGelombang(db: Db, companyId: string, waveId: string, pickLimit: number): Promise<DataGelombang> {
  const [unitRows, snap, resp, emp, sifat, q, uji10] = await Promise.all([
    db.select().from(units).where(eq(units.companyId, companyId)),
    db.select().from(waveEmployeeSnapshots).where(and(eq(waveEmployeeSnapshots.companyId, companyId), eq(waveEmployeeSnapshots.waveId, waveId))),
    db
      .select({ id: respondents.id, employeeId: respondents.employeeId, status: respondents.status })
      .from(respondents)
      .where(and(eq(respondents.companyId, companyId), eq(respondents.waveId, waveId))),
    db
      .select({ id: employees.id, divisionId: employees.divisionId, departmentId: employees.departmentId, branch: employees.branch })
      .from(employees)
      .where(eq(employees.companyId, companyId)),
    db.select().from(unitWorkNatures).where(and(eq(unitWorkNatures.companyId, companyId), eq(unitWorkNatures.waveId, waveId))),
    db.select().from(questionnaires).where(and(eq(questionnaires.companyId, companyId), eq(questionnaires.waveId, waveId))).limit(1),
    db
      .select()
      .from(qualityTestInputs)
      .where(and(eq(qualityTestInputs.companyId, companyId), eq(qualityTestInputs.waveId, waveId), eq(qualityTestInputs.testNo, 10)))
      .limit(1),
  ]);

  // Divisi/departemen menurut gambar data saat dijadwalkan (nama), dengan data pegawai sebagai cadangan.
  const divisiNama = new Map(unitRows.filter((u) => u.kind === 'division').map((u) => [u.name, u.id]));
  const departemenNama = new Map(unitRows.filter((u) => u.kind === 'department').map((u) => [`${u.parentId}|${u.name}`, u.id]));
  const empById = new Map(emp.map((e) => [e.id, e]));
  const statusEmp = new Map(resp.map((r) => [r.employeeId, r.status]));
  const sifatUnit = new Map(sifat.map((s) => [s.unitId, s]));

  const orang: OrangGelombang[] = snap.map((s) => {
    const e = empById.get(s.employeeId);
    const divisiId = (s.division ? divisiNama.get(s.division) : undefined) ?? e?.divisionId ?? null;
    const departemenId = (s.department && divisiId ? departemenNama.get(`${divisiId}|${s.department}`) : undefined) ?? (s.department ? (e?.departmentId ?? null) : null);
    return {
      id: s.employeeId,
      divisiId,
      departemenId,
      cabang: s.branch ?? e?.branch ?? null,
      masaKerjaBulan: s.tenureMonths,
      diundang: s.invited,
      status: statusEmp.get(s.employeeId) ?? 'not_started',
    };
  });

  const unit: UnitGelombang[] = unitRows.map((u) => {
    const b = sifatBerlaku(sifatUnit.get(u.id));
    return {
      id: u.id,
      nama: u.name,
      jenis: u.kind,
      indukId: u.parentId,
      kepalaId: u.headEmployeeId,
      ...(u.kind === 'division' ? { sifatKerja: b.nilai as SifatKerja, statusSifatKerja: b.status ?? 'isian_admin' } : {}),
    };
  });

  const kuesioner = q[0];
  const butir = (kuesioner?.items ?? [])
    .filter((i) => !i.kind || i.kind === 'rekan')
    .map((i) => ({ code: i.code, network: i.network, networkLabel: i.networkLabel, kind: 'rekan' as const }));
  const kode = new Set(butir.map((b) => b.code));
  const empResp = new Map(resp.map((r) => [r.id, r.employeeId]));

  const [pickRows, itemRows] = kuesioner
    ? await Promise.all([
        db
          .select({ respondentId: picks.respondentId, itemCode: picks.itemCode, peer: picks.peerEmployeeId })
          .from(picks)
          .where(and(eq(picks.companyId, companyId), eq(picks.questionnaireId, kuesioner.id))),
        db
          .select({ respondentId: answerItems.respondentId, itemCode: answerItems.itemCode, status: answerItems.status })
          .from(answerItems)
          .innerJoin(respondents, eq(respondents.id, answerItems.respondentId))
          .where(and(eq(answerItems.companyId, companyId), eq(respondents.waveId, waveId))),
      ])
    : [[], []];

  const pilihan = pickRows
    .filter((p) => kode.has(p.itemCode) && empResp.has(p.respondentId))
    .map((p) => ({ pemilihId: empResp.get(p.respondentId)!, itemCode: p.itemCode, rekanId: p.peer }));
  const statusButir = itemRows
    .filter((s) => kode.has(s.itemCode) && empResp.has(s.respondentId))
    .map((s) => ({ pemilihId: empResp.get(s.respondentId)!, itemCode: s.itemCode, status: s.status }));

  const inp = uji10[0]?.input as InputUji10 | null | undefined;
  return {
    orang,
    unit,
    butir,
    pilihan,
    statusButir,
    batasPilihan: pickLimit,
    informan: inp && inp.jumlahInforman ? { mengenali: inp.mengenali, jumlahInforman: inp.jumlahInforman } : null,
  };
}

/** Parameter yang diubah tim analis (E11). Baris hanya ada untuk nilai yang diubah. */
export async function muatParameter(db: Db, companyId: string, waveId: string): Promise<Partial<ParameterAnalisis>> {
  const rows = await db
    .select({ key: analysisParameters.key, value: analysisParameters.value })
    .from(analysisParameters)
    .where(and(eq(analysisParameters.companyId, companyId), eq(analysisParameters.waveId, waveId)));
  return Object.fromEntries(rows.map((r) => [r.key, r.value])) as Partial<ParameterAnalisis>;
}
