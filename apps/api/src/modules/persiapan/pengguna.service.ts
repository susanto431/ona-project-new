import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, isNull, or } from 'drizzle-orm';
import { DB, type Db } from '../../common/db.module';
import { employees, passwordResets, units, userRoles, users } from '../../db/schema';
import type { Role, UserCtx } from '../../common/auth/context';
import { AuditService } from '../../common/audit.service';
import { MailService, esc } from '../../common/mail.service';
import { WaveService } from '../../common/wave.service';
import { badRequest, conflict, notFound } from '../../common/errors';
import { newToken, sha256 } from '../../common/crypto';
import { config } from '../../config';
import { PegawaiService } from './pegawai.service';
import { PerubahanAksesService } from '../../common/perubahan-akses.service';

const ROLE_LABEL: Record<string, string> = {
  company_admin: 'Admin perusahaan',
  unit_head: 'Kepala unit',
  analyst: 'Tim analis',
  hr_manager: 'HR manager',
  operator: 'Operator platform',
  management: 'Manajemen perusahaan',
};
const HR_MAX = 2;
/** Manajemen perusahaan (G2, kanon §12.13): diberikan admin perusahaan di A6, maksimal 5 orang per perusahaan. */
export const MANAJEMEN_MAX = 5;

export type InviteInput = {
  email: string;
  name: string;
  role: 'company_admin' | 'analyst' | 'hr_manager' | 'unit_head' | 'management';
  unitId?: string | null;
  isPartner?: boolean;
  expiresAt?: string | null;
  confirmDual?: boolean;
  /** US-64: wajib bila HR manager ditambahkan sesudah survei dibuka. */
  alasan?: string | null;
};

@Injectable()
export class PenggunaService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly waves: WaveService,
    private readonly pegawai: PegawaiService,
    private readonly akses: PerubahanAksesService,
  ) {}

  private activeCond(now = new Date()) {
    return and(isNull(userRoles.deactivatedAt), or(isNull(userRoles.expiresAt), gt(userRoles.expiresAt, now)));
  }

  async list(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const company = await this.waves.company(companyId);
    const now = new Date();
    const rows = await this.db
      .select({ r: userRoles, u: users, unit: units.name, pos: employees.position })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .leftJoin(units, eq(units.id, userRoles.unitId))
      .leftJoin(employees, eq(employees.id, userRoles.employeeId))
      .where(eq(userRoles.companyId, companyId));
    const items = rows
      .filter((x) => !x.r.deactivatedAt || x.r.role !== 'unit_head')
      .map(({ r, u, unit, pos }) => {
        const expired = !!r.expiresAt && r.expiresAt <= now;
        const status = r.deactivatedAt ? 'inactive' : expired ? 'expired' : u.termsAcceptedAt ? 'active' : r.invitedAt ? 'invited' : 'not_invited';
        return {
          roleId: r.id, userId: u.id, name: u.name, email: u.email, role: r.role, roleLabel: ROLE_LABEL[r.role],
          unit: r.role === 'unit_head' ? unit : null, position: pos, isPartner: r.isPartner, expiresAt: r.expiresAt,
          invitedAt: r.invitedAt, deactivatedAt: r.deactivatedAt, status,
          mfa: r.role === 'analyst' || r.role === 'hr_manager' ? 'Kode lewat email' : 'Tidak wajib',
          isSelf: u.id === ctx.userId,
        };
      });
    // Kepala unit dari data pegawai yang belum punya akun (mis. tanpa email).
    const heads = await this.db
      .select({ unitId: units.id, unit: units.name, empId: employees.id, name: employees.name, email: employees.email, pos: employees.position })
      .from(units)
      .innerJoin(employees, eq(employees.id, units.headEmployeeId))
      .where(and(eq(units.companyId, companyId), eq(units.kind, 'division'), eq(employees.isActive, true)));
    const pending = heads
      .filter((h) => !items.some((i) => i.role === 'unit_head' && !i.deactivatedAt && i.unit === h.unit))
      .map((h) => ({ unitId: h.unitId, unit: h.unit, employeeId: h.empId, name: h.name, email: h.email, position: h.pos }));
    const order: Record<string, number> = { company_admin: 0, analyst: 1, hr_manager: 2, management: 3, unit_head: 4, operator: 5 };
    items.sort((a, b) => (a.deactivatedAt ? 1 : 0) - (b.deactivatedAt ? 1 : 0) || order[a.role] - order[b.role] || a.name.localeCompare(b.name, 'id'));
    const terpakai = (role: string) => items.filter((i) => i.role === role && (i.status === 'active' || i.status === 'invited' || i.status === 'not_invited')).length;
    const hrActive = terpakai('hr_manager');
    const divisions = await this.db
      .select({ id: units.id, name: units.name })
      .from(units)
      .where(and(eq(units.companyId, companyId), eq(units.kind, 'division')))
      .orderBy(units.name);
    const wave = await this.waves.current(companyId).catch(() => null);
    const ringkas = await this.akses.ringkasPeran(items.filter((i) => i.role === 'hr_manager').map((i) => i.roleId));
    const withAkses = items.map((i) => ({ ...i, persetujuanPeserta: ringkas.get(i.roleId) ?? null }));
    return {
      companyName: company.name, unitHeadTitle: company.unitHeadTitle, items: withAkses, headsWithoutAccount: pending, hr: { used: hrActive, max: HR_MAX },
      management: { used: terpakai('management'), max: MANAJEMEN_MAX }, divisions,
      // US-64: menambah HR manager sekarang memerlukan alasan + persetujuan peserta
      hrPerluPersetujuan: await this.akses.perluPersetujuan(companyId, 'hr_manager', wave),
    };
  }

  private async sendInvite(ctx: UserCtx, user: typeof users.$inferSelect, role: Role, unitName: string | null, aksesTerbatas = false) {
    const company = await this.waves.company(ctx.companyId!);
    const label = role === 'unit_head' ? `${company.unitHeadTitle}${unitName ? ` ${unitName}` : ''}` : ROLE_LABEL[role];
    let link: string;
    let how: string;
    if (user.termsAcceptedAt) {
      link = `${config.appUrl}/masuk`;
      how = 'Masuk dengan email dan kata sandi Anda yang sudah ada:';
    } else {
      await this.db.update(passwordResets).set({ usedAt: new Date() }).where(and(eq(passwordResets.userId, user.id), isNull(passwordResets.usedAt)));
      const raw = newToken();
      await this.db.insert(passwordResets).values({ userId: user.id, tokenHash: sha256(raw), expiresAt: new Date(Date.now() + 72 * 3600_000) });
      link = `${config.appUrl}/atur-ulang-sandi?t=${raw}&undangan=1`;
      how = 'Buat kata sandi Anda lewat tautan ini (berlaku 72 jam):';
    }
    const text = [
      `Halo ${user.name},`,
      `${ctx.userName} mengundang Anda ke Capture Network (analisis jaringan organisasi) untuk ${company.name} sebagai ${label}.`,
      `${how}\n${link}`,
      role === 'analyst' || role === 'hr_manager' ? 'Peran ini membuka jawaban dengan identitas peserta, jadi saat masuk dari perangkat baru Anda diminta memasukkan kode 6 angka yang kami kirim ke email ini.' : '',
      aksesTerbatas
        ? 'Catatan: survei sudah berjalan saat peran Anda ditambahkan. Peserta yang sudah mengisi diminta persetujuan lebih dulu. Data peserta yang belum atau tidak menyetujui tidak terlihat oleh Anda, jadi sebagian data akan tersembunyi.'
        : '',
      'Bila Anda tidak mengenal undangan ini, abaikan email ini.',
    ]
      .filter(Boolean)
      .join('\n\n');
    const html = text
      .split('\n\n')
      .map((p) => `<p>${esc(p).replace(/\n/g, '<br>').replace(esc(link), `<a href="${esc(link)}">${esc(link)}</a>`)}</p>`)
      .join('');
    await this.mail.send({ companyId: ctx.companyId, to: user.email, subject: `Undangan Capture Network · ${company.name}`, text, html });
  }

  async invite(ctx: UserCtx, input: InviteInput) {
    const companyId = ctx.companyId!;
    const email = input.email.trim().toLowerCase();
    const fields: Record<string, string> = {};
    let unitName: string | null = null;
    let employeeId: string | null = null;
    let expiresAt: Date | null = null;
    if (input.role === 'analyst' && input.isPartner) {
      if (!input.expiresAt) fields.expiresAt = 'Isi tanggal akses berakhir untuk mitra.';
      else {
        expiresAt = new Date(`${input.expiresAt}T23:59:59+07:00`);
        if (isNaN(expiresAt.getTime()) || expiresAt <= new Date()) fields.expiresAt = 'Tanggal akses berakhir harus sesudah hari ini.';
      }
    }
    if (input.role === 'unit_head') {
      if (!input.unitId) fields.unitId = 'Pilih divisi.';
      else {
        const [u] = await this.db.select().from(units).where(and(eq(units.id, input.unitId), eq(units.companyId, companyId), eq(units.kind, 'division'))).limit(1);
        if (!u) fields.unitId = 'Pilih divisi.';
        else unitName = u.name;
        const [e] = await this.db
          .select({ id: employees.id })
          .from(employees)
          .where(and(eq(employees.companyId, companyId), eq(employees.email, email), eq(employees.isActive, true)))
          .limit(1);
        if (!e) fields.email = 'Kepala unit harus terdaftar di Data pegawai dengan email ini.';
        else employeeId = e.id;
      }
    }
    if (Object.keys(fields).length) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields });

    const [existing] = await this.db.select().from(users).where(eq(users.email, email)).limit(1);
    if (existing) {
      const roles = await this.db.select().from(userRoles).where(and(eq(userRoles.userId, existing.id), eq(userRoles.companyId, companyId), this.activeCond()));
      if (roles.some((r) => r.role === input.role && (input.role !== 'unit_head' || r.unitId === input.unitId))) {
        throw conflict('already', `${existing.name} sudah punya peran ${ROLE_LABEL[input.role]} di perusahaan ini.`, { fields: { email: 'Pengguna ini sudah punya peran ini.' } });
      }
      // Peran ganda HR manager + kepala unit (kanon §9.14).
      const dualHead = input.role === 'hr_manager' ? roles.find((r) => r.role === 'unit_head') : undefined;
      const dualHr = input.role === 'unit_head' ? roles.find((r) => r.role === 'hr_manager') : undefined;
      if ((dualHead || dualHr) && !input.confirmDual) {
        let unit = unitName;
        if (dualHead?.unitId) unit = (await this.db.select({ n: units.name }).from(units).where(eq(units.id, dualHead.unitId)).limit(1))[0]?.n ?? null;
        throw conflict('dual_role', 'Kepala unit ini akan bisa melihat jawaban dengan identitas peserta. Lanjutkan?', { name: existing.name, unit });
      }
    }
    if (!existing && input.role === 'hr_manager') {
      // Kepala unit tanpa akun (dari data pegawai) yang diundang sebagai HR manager.
      const [h] = await this.db
        .select({ unit: units.name })
        .from(units)
        .innerJoin(employees, eq(employees.id, units.headEmployeeId))
        .where(and(eq(units.companyId, companyId), eq(employees.email, email)))
        .limit(1);
      if (h && !input.confirmDual) throw conflict('dual_role', 'Kepala unit ini akan bisa melihat jawaban dengan identitas peserta. Lanjutkan?', { name: input.name, unit: h.unit });
    }
    // US-64: dihitung SEBELUM peran baru disimpan.
    const wave = input.role === 'hr_manager' ? await this.waves.current(companyId).catch(() => null) : null;
    const perluPersetujuan = !!wave && (await this.akses.perluPersetujuan(companyId, 'hr_manager', wave));
    const alasan = perluPersetujuan ? PerubahanAksesService.validasiAlasan(input.alasan) : null;
    if (input.role === 'hr_manager') {
      const hr = await this.db.select({ id: userRoles.id }).from(userRoles).where(and(eq(userRoles.companyId, companyId), eq(userRoles.role, 'hr_manager'), this.activeCond()));
      if (hr.length >= HR_MAX) throw conflict('hr_limit', 'HR manager sudah 2 orang (maksimal). Nonaktifkan salah satu dulu.');
    }
    if (input.role === 'management') {
      const mg = await this.db.select({ id: userRoles.id }).from(userRoles).where(and(eq(userRoles.companyId, companyId), eq(userRoles.role, 'management'), this.activeCond()));
      if (mg.length >= MANAJEMEN_MAX) {
        throw conflict('management_limit', `Manajemen perusahaan sudah ${MANAJEMEN_MAX} orang (maksimal). Nonaktifkan salah satu dulu.`, { fields: { role: `Manajemen perusahaan maksimal ${MANAJEMEN_MAX} orang.` } });
      }
    }

    let roleId: string;
    let user: typeof users.$inferSelect;
    if (input.role === 'unit_head') {
      const r = await this.pegawai.assignHead(ctx, input.unitId!, employeeId!);
      roleId = r.roleId!;
      user = (await this.db.select().from(users).where(eq(users.email, email)).limit(1))[0];
    } else {
      user = existing ?? (await this.pegawai.findOrCreateUser(email, input.name));
      const [r] = await this.db
        .insert(userRoles)
        .values({
          userId: user.id, companyId, role: input.role, isPartner: input.role === 'analyst' ? !!input.isPartner : false,
          expiresAt, createdBy: ctx.userId,
        })
        .returning({ id: userRoles.id });
      roleId = r.id;
    }
    await this.sendInvite(ctx, user, input.role, unitName, perluPersetujuan);
    await this.db.update(userRoles).set({ invitedAt: new Date() }).where(eq(userRoles.id, roleId));
    const permintaan = perluPersetujuan ? await this.akses.ajukan(ctx, { wave: wave!, role: 'hr_manager', userRoleId: roleId, reason: alasan! }) : null;
    await this.audit.log(ctx, 'undang_pengguna', {
      type: 'user_role', id: roleId,
      new: { email, peran: ROLE_LABEL[input.role], unit: unitName, mitra: input.isPartner ? 'ya' : undefined, berakhir: input.expiresAt ?? undefined, peranGanda: input.confirmDual ? 'dikonfirmasi' : undefined },
    });
    return { roleId, permintaanAkses: permintaan };
  }

  private async roleOf(ctx: UserCtx, roleId: string) {
    const [x] = await this.db
      .select({ r: userRoles, u: users, unit: units.name })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .leftJoin(units, eq(units.id, userRoles.unitId))
      .where(and(eq(userRoles.id, roleId), eq(userRoles.companyId, ctx.companyId!)))
      .limit(1);
    if (!x) throw notFound('Pengguna tidak ditemukan.');
    return x;
  }

  async resend(ctx: UserCtx, roleId: string) {
    const { r, u, unit } = await this.roleOf(ctx, roleId);
    if (r.deactivatedAt) throw conflict('inactive', 'Peran ini sudah dinonaktifkan. Undang lagi dengan email yang sama.');
    await this.sendInvite(ctx, u, r.role, unit);
    const first = !r.invitedAt;
    await this.db.update(userRoles).set({ invitedAt: new Date() }).where(eq(userRoles.id, r.id));
    await this.audit.log(ctx, first ? 'undang_pengguna' : 'kirim_ulang_undangan', { type: 'user_role', id: r.id, new: { email: u.email, peran: ROLE_LABEL[r.role], unit } });
    return { email: u.email, first };
  }

  async deactivate(ctx: UserCtx, roleId: string) {
    const { r, u } = await this.roleOf(ctx, roleId);
    if (r.userId === ctx.userId) throw badRequest('self', 'Anda tidak bisa menonaktifkan akun Anda sendiri.');
    if (r.deactivatedAt) throw conflict('inactive', 'Peran ini sudah nonaktif.');
    if (r.role === 'unit_head') throw badRequest('unit_head', 'Kepala unit diganti lewat Data pegawai; akses yang lama langsung dicabut.');
    await this.pegawai.deactivateRole(r.id, r.userId, ctx.companyId!, r.role);
    await this.audit.log(ctx, 'nonaktifkan_pengguna', { type: 'user_role', id: r.id, old: { email: u.email, peran: ROLE_LABEL[r.role] } });
  }
}
