/** Data pendukung bersama E4–E6: unit, pertanyaan per jaringan, nama pegawai (untuk memeriksa teks tanpa nama). */
import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '../../common/db.module';
import { employees, questionnaires, units } from '../../db/schema';
import type { InfoUnit } from './teks-temuan';

export async function muatUnit(db: Db, companyId: string) {
  const rows = await db.select().from(units).where(eq(units.companyId, companyId)).orderBy(asc(units.name));
  const peta = new Map<string, InfoUnit>(rows.map((u) => [u.id, { id: u.id, nama: u.name, jenis: u.kind, indukId: u.parentId }]));
  const divisi = rows.filter((u) => u.kind === 'division').map((u) => ({ id: u.id, nama: u.name, kepalaId: u.headEmployeeId }));
  return { peta, divisi };
}

/** Pertanyaan pilih rekan per jaringan (teks kuesioner gelombang ini). 'gabungan' = semua. */
export async function muatPertanyaan(db: Db, companyId: string, waveId: string) {
  const [q] = await db
    .select({ items: questionnaires.items })
    .from(questionnaires)
    .where(and(eq(questionnaires.companyId, companyId), eq(questionnaires.waveId, waveId)))
    .limit(1);
  const items = (q?.items ?? []).filter((i) => !i.kind || i.kind === 'rekan');
  const per = new Map<string, { code: string; text: string }[]>();
  for (const i of items) per.set(i.network, [...(per.get(i.network) ?? []), { code: i.code, text: i.text }]);
  per.set('gabungan', items.map((i) => ({ code: i.code, text: i.text })));
  return per;
}

/** Nama lengkap pegawai perusahaan (≥ 5 karakter) untuk memastikan teks terbit tidak menyebut nama orang. */
export async function muatNamaPegawai(db: Db, companyId: string) {
  const rows = await db.select({ id: employees.id, nama: employees.name, kode: employees.code }).from(employees).where(eq(employees.companyId, companyId));
  return rows;
}

export function cariNama(teks: string, nama: { nama: string; kode: string }[]): string | null {
  const t = teks.toLocaleLowerCase('id-ID');
  for (const n of nama) {
    const x = n.nama.trim().toLocaleLowerCase('id-ID');
    if (x.length >= 5 && x.includes(' ') && t.includes(x)) return n.nama;
    if (n.kode && n.kode.length >= 4 && teks.includes(n.kode)) return n.kode;
  }
  return null;
}
