/** Bersama E14: konteks gelombang + versi terbit, label status, email singkat bergaya G1. */
import { and, eq, gt, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import type { Db } from '../../common/db.module';
import { esc, type MailService } from '../../common/mail.service';
import { wibDate } from '../../common/time';
import { config } from '../../config';
import { userRoles, users, type JenisTindakLanjutIndividu, type StatusTindakLanjut } from '../../db/schema';
import type { SalinanTerbit } from '../analisis/salinan-terbit';

export const LABEL_STATUS_PROGRAM: Record<StatusTindakLanjut | 'terlambat' | 'draf', string> = {
  rencana: 'Belum mulai',
  berjalan: 'Berjalan',
  selesai: 'Selesai',
  terlambat: 'Terlambat',
  draf: 'Draf tim analis',
};
export const LABEL_STATUS_INDIVIDU: Record<StatusTindakLanjut, string> = { rencana: 'Rencana', berjalan: 'Berjalan', selesai: 'Selesai' };
export const LABEL_JENIS_INDIVIDU: Record<JenisTindakLanjutIndividu, string> = {
  mentoring: 'Mentoring',
  kaderisasi: 'Kaderisasi atau suksesi',
  pemerataan_beban: 'Pemerataan beban',
  rotasi: 'Rotasi',
};
export const JENIS_INDIVIDU = Object.keys(LABEL_JENIS_INDIVIDU) as [JenisTindakLanjutIndividu, ...JenisTindakLanjutIndividu[]];
export const STATUS = ['rencana', 'berjalan', 'selesai'] as const;

/** Hari ini menurut kalender WIB (YYYY-MM-DD). */
export const hariIni = () => wibDate(new Date());

/** Status tampilan: Terlambat otomatis bila tenggat lewat dan belum Selesai. */
export function statusTampil(p: { status: StatusTindakLanjut; dueDate: string | null; isDraft?: boolean }) {
  if (p.isDraft) return { status: 'draf' as const, terlambatHari: 0 };
  const today = hariIni();
  if (p.status !== 'selesai' && p.dueDate && p.dueDate < today) {
    const hari = Math.round((new Date(`${today}T00:00:00Z`).getTime() - new Date(`${p.dueDate}T00:00:00Z`).getTime()) / 86400000);
    return { status: 'terlambat' as const, terlambatHari: hari };
  }
  return { status: p.status, terlambatHari: 0 };
}

export const salinan = (v: { snapshot: unknown } | null) => (v?.snapshot as SalinanTerbit | null) ?? null;

/** Pengguna aktif dengan peran ini di perusahaan (opsional: di divisi tertentu). Undangan sudah diterima. */
export async function penggunaPeran(db: Db, companyId: string, role: 'unit_head' | 'management', unitIds?: string[]) {
  if (unitIds && !unitIds.length) return [];
  const now = new Date();
  return db
    .select({ userId: users.id, nama: users.name, email: users.email, unitId: userRoles.unitId, employeeId: userRoles.employeeId })
    .from(userRoles)
    .innerJoin(users, eq(users.id, userRoles.userId))
    .where(
      and(
        eq(userRoles.companyId, companyId),
        eq(userRoles.role, role),
        isNull(userRoles.deactivatedAt),
        isNotNull(userRoles.acceptedAt),
        or(isNull(userRoles.expiresAt), gt(userRoles.expiresAt, now)),
        eq(users.isActive, true),
        ...(unitIds ? [inArray(userRoles.unitId, unitIds)] : []),
      ),
    );
}

/** Email singkat bergaya G1: sapaan, 1–3 paragraf, tautan ke aplikasi. Tidak memuat isi catatan atau data jaringan. */
export async function kirimEmail(mail: MailService, companyId: string, to: { nama: string; email: string }, subjek: string, paragraf: string[], jalur: string, labelTautan: string) {
  const url = `${config.appUrl}${jalur}`;
  await mail.send({
    companyId,
    to: to.email,
    subject: subjek,
    text: `Halo ${to.nama},\n\n${paragraf.join('\n\n')}\n\n${url}`,
    html: `<p>Halo ${esc(to.nama)},</p>${paragraf.map((s) => `<p>${esc(s)}</p>`).join('')}<p><a href="${url}">${esc(labelTautan)}</a></p>`,
  });
}
