import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, inArray, isNull, ne, or } from 'drizzle-orm';
import { DB, type Db } from './db.module';
import { accessApprovals, accessRequests, companies, consents, employees, respondents, userRoles } from '../db/schema';
import { MailService } from './mail.service';
import { AuditService } from './audit.service';
import { newToken, sha256 } from './crypto';
import { badRequest, notFound } from './errors';
import { config } from '../config';
import type { Wave } from './wave.service';

export const PERAN_AKSES: Record<string, string> = { hr_manager: 'HR manager' };
export type Keputusan = 'setuju' | 'tolak';

/**
 * US-64 · Perubahan akses sesudah survei dimulai. MVP: peran HR manager ditambahkan saat perusahaan belum punya
 * HR manager dan pengumpulan sudah berjalan/ditutup. Peserta yang sudah membaca pemberitahuan diminta persetujuan
 * lewat email (atau di "Data saya"). Belum menjawab atau tidak setuju → peran baru tidak melihat data orang itu.
 */
@Injectable()
export class PerubahanAksesService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {}

  private async adaPeranAktif(companyId: string, role: 'hr_manager') {
    const [x] = await this.db
      .select({ id: userRoles.id })
      .from(userRoles)
      .where(and(eq(userRoles.companyId, companyId), eq(userRoles.role, role), isNull(userRoles.deactivatedAt), or(isNull(userRoles.expiresAt), gt(userRoles.expiresAt, new Date()))))
      .limit(1);
    return !!x;
  }

  /** Perlu persetujuan peserta bila peran ini belum ada dan pengumpulan sudah dibuka. */
  async perluPersetujuan(companyId: string, role: string, wave: Wave | null) {
    if (role !== 'hr_manager' || !wave) return false;
    if (wave.status !== 'running' && wave.status !== 'closed') return false;
    return !(await this.adaPeranAktif(companyId, 'hr_manager'));
  }

  /** Buat permintaan dan kirim email ke peserta terdampak (yang sudah menyetujui pemberitahuan dan tidak memilih tidak ikut). */
  async ajukan(ctx: { userId: string; companyId: string | null }, a: { wave: Wave; role: 'hr_manager'; userRoleId: string; reason: string }) {
    const companyId = ctx.companyId!;
    const [company] = await this.db.select().from(companies).where(eq(companies.id, companyId)).limit(1);
    const [req] = await this.db
      .insert(accessRequests)
      .values({ companyId, waveId: a.wave.id, role: a.role, userRoleId: a.userRoleId, reason: a.reason, createdBy: ctx.userId })
      .returning();
    const peserta = await this.db
      .selectDistinct({ id: respondents.id, nama: employees.name, email: employees.email })
      .from(respondents)
      .innerJoin(employees, eq(employees.id, respondents.employeeId))
      .innerJoin(consents, and(eq(consents.respondentId, respondents.id), eq(consents.agreed, true)))
      .where(and(eq(respondents.companyId, companyId), eq(respondents.waveId, a.wave.id), ne(respondents.status, 'declined')));
    const peran = PERAN_AKSES[a.role];
    let email = 0;
    for (const p of peserta) {
      const token = newToken();
      await this.db.insert(accessApprovals).values({ companyId, requestId: req.id, respondentId: p.id, tokenHash: sha256(token) });
      if (!p.email) continue;
      email++;
      const link = `${config.appUrl}/akses/${token}`;
      await this.mail.send({
        companyId,
        to: p.email,
        subject: `Permintaan persetujuan: ${peran} ${company.name} ingin melihat data survei Anda`,
        text:
          `Halo ${p.nama},\n\n${company.name} menambahkan peran ${peran} yang perlu melihat data dengan identitas peserta survei jaringan kerja.\n\n` +
          `Alasan dari perusahaan: "${a.reason}"\n\n` +
          `Saat Anda mengisi, peran ini belum disebutkan di pemberitahuan. Karena itu kami meminta persetujuan Anda:\n${link}\n\n` +
          `Bila Anda tidak menyetujui atau tidak menjawab, ${peran} tidak mendapat akses ke data Anda. Tim analis tetap memproses jawaban Anda seperti biasa.\n` +
          `Bila keberatan, hubungi PIC perusahaan.`,
      });
    }
    await this.audit.log(ctx, 'ajukan_perubahan_akses', { type: 'access_request', id: req.id, new: { peran, alasan: a.reason, peserta: peserta.length, email } });
    return { requestId: req.id, peserta: peserta.length, email, tanpaEmail: peserta.length - email };
  }

  /** Peserta yang datanya disembunyikan dari peran ini (belum menjawab atau tidak setuju). */
  async tersembunyi(companyId: string, waveId: string, role: string): Promise<Set<string>> {
    const rows = await this.db
      .select({ rid: accessApprovals.respondentId, d: accessApprovals.decision })
      .from(accessApprovals)
      .innerJoin(accessRequests, eq(accessRequests.id, accessApprovals.requestId))
      .where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.waveId, waveId), eq(accessRequests.role, role as 'hr_manager')));
    return new Set(rows.filter((r) => r.d !== 'setuju').map((r) => r.rid));
  }

  /** Untuk "Data saya" dan teks siapa yang melihat. */
  async untukPeserta(respondentId: string) {
    const rows = await this.db
      .select({ id: accessApprovals.id, role: accessRequests.role, alasan: accessRequests.reason, keputusan: accessApprovals.decision, diajukan: accessRequests.createdAt })
      .from(accessApprovals)
      .innerJoin(accessRequests, eq(accessRequests.id, accessApprovals.requestId))
      .where(eq(accessApprovals.respondentId, respondentId))
      .orderBy(desc(accessRequests.createdAt));
    return rows.map((r) => ({ id: r.id, peran: PERAN_AKSES[r.role] ?? r.role, alasan: r.alasan, keputusan: (r.keputusan as Keputusan | null) ?? null, diajukan: r.diajukan }));
  }

  private async simpan(approvalId: string, companyId: string, setuju: boolean) {
    const keputusan: Keputusan = setuju ? 'setuju' : 'tolak';
    await this.db.update(accessApprovals).set({ decision: keputusan, decidedAt: new Date() }).where(eq(accessApprovals.id, approvalId));
    // Riwayat tanpa identitas peserta.
    await this.audit.log(null, 'keputusan_akses_peserta', { companyId, type: 'access_approval', new: { keputusan }, actorLabel: 'Peserta' });
    return keputusan;
  }

  private async byToken(token: string) {
    if (!/^[A-Za-z0-9_-]{20,200}$/.test(token)) throw notFound('Tautan ini tidak berlaku.');
    const [r] = await this.db
      .select({ a: accessApprovals, req: accessRequests, perusahaan: companies.name })
      .from(accessApprovals)
      .innerJoin(accessRequests, eq(accessRequests.id, accessApprovals.requestId))
      .innerJoin(companies, eq(companies.id, accessApprovals.companyId))
      .where(eq(accessApprovals.tokenHash, sha256(token)))
      .limit(1);
    if (!r) throw notFound('Tautan ini tidak berlaku.');
    return r;
  }

  async lihatToken(token: string) {
    const r = await this.byToken(token);
    return { perusahaan: r.perusahaan, peran: PERAN_AKSES[r.req.role] ?? r.req.role, alasan: r.req.reason, keputusan: (r.a.decision as Keputusan | null) ?? null, diajukan: r.req.createdAt };
  }

  async putuskanToken(token: string, setuju: boolean) {
    const r = await this.byToken(token);
    return { keputusan: await this.simpan(r.a.id, r.a.companyId, setuju) };
  }

  async putuskanPeserta(respondentId: string, companyId: string, approvalId: string, setuju: boolean) {
    const [a] = await this.db
      .select()
      .from(accessApprovals)
      .where(and(eq(accessApprovals.id, approvalId), eq(accessApprovals.respondentId, respondentId), eq(accessApprovals.companyId, companyId)))
      .limit(1);
    if (!a) throw notFound('Permintaan tidak ditemukan.');
    return { keputusan: await this.simpan(a.id, companyId, setuju) };
  }

  /** Ringkasan untuk admin per peran pengguna (A6). */
  async ringkasPeran(userRoleIds: string[]) {
    if (!userRoleIds.length) return new Map<string, { setuju: number; tolak: number; belum: number }>();
    const rows = await this.db
      .select({ ur: accessRequests.userRoleId, d: accessApprovals.decision })
      .from(accessApprovals)
      .innerJoin(accessRequests, eq(accessRequests.id, accessApprovals.requestId))
      .where(inArray(accessRequests.userRoleId, userRoleIds));
    const m = new Map<string, { setuju: number; tolak: number; belum: number }>();
    for (const r of rows) {
      const k = r.ur!;
      const x = m.get(k) ?? { setuju: 0, tolak: 0, belum: 0 };
      if (r.d === 'setuju') x.setuju++;
      else if (r.d === 'tolak') x.tolak++;
      else x.belum++;
      m.set(k, x);
    }
    return m;
  }

  static validasiAlasan(alasan: string | null | undefined) {
    const t = (alasan ?? '').trim();
    if (t.length < 10) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { alasan: 'Tulis alasan peran ini perlu melihat data dengan identitas peserta, minimal 10 karakter. Alasan dikirim ke peserta.' } });
    return t;
  }
}
