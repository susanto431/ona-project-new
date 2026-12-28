import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { DB, type Db } from '../../common/db.module';
import { auditLogs, companies, passwordResets, platformAdmins, sessions, userRoles, users, waves } from '../../db/schema';
import type { UserCtx } from '../../common/auth/context';
import { AuditService } from '../../common/audit.service';
import { SessionService } from '../../common/auth/session.service';
import { RateLimitService } from '../../common/rate-limit.service';
import { KoreksiService } from '../../common/koreksi.service';
import { badRequest, conflict, notFound, tooMany } from '../../common/errors';
import { config } from '../../config';
import { daftarPerusahaan, namaSurveiPertama } from '../../db/daftar-perusahaan';
import { tambahAdminPlatform } from '../../db/tambah-admin-platform';
import {
  IsianSalah, PESAN_EMAIL_ADMIN_PLATFORM, SUBJEK_ADMIN_PLATFORM, batalkanTautanBilaTakAdaUndanganLain, bersihkanSetelahCabut, cabutPeranAdmin, cariAtauBuatPengguna,
  emailKanonik, emailMilikAdminPlatform, infoUndangan, kirimEmail, paragrafAdminPerusahaan, paragrafAdminPlatform, penggunaBerSandi, rapikan, salahEmail,
  terbitkanTautan,
} from './undangan';

type Peran = typeof userRoles.$inferSelect;
type Pengguna = typeof users.$inferSelect;

/** Hasil kirim undangan: tautan HANYA dikembalikan bila email gagal terkirim (ditampilkan sekali untuk disalin). */
export type HasilKirim = { email: string; nama: string; berlakuSampai: Date | null; emailTerkirim: boolean; sudahDikirim: boolean; tautan?: string };

/**
 * Admin platform (MVP-D1/D2). Privasi (US-02): hanya metadata perusahaan, admin perusahaan + status undangan,
 * dan status gelombang terbaru. Tidak ada data pegawai, jawaban, angka pengisian, atau hasil.
 */
@Injectable()
export class PlatformService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
    private readonly sessions: SessionService,
    private readonly rl: RateLimitService,
    private readonly koreksiSvc: KoreksiService,
  ) {}

  private aktor(ctx: UserCtx) {
    return { userId: ctx.userId, nama: `${ctx.userName} (admin platform)`, ip: ctx.ip };
  }

  private async batasKirim(ctx: UserCtx) {
    if (!(await this.rl.hit(`platform-undang:${ctx.userId}`, 40, 3600))) throw tooMany('Terlalu banyak undangan dalam satu jam. Coba lagi nanti.');
  }

  private isian(e: unknown): never {
    if (e instanceof IsianSalah) {
      const msg = e.kode === 'duplicate' ? Object.values(e.fields)[0] : 'Periksa isian yang ditandai.';
      throw (e.kode === 'duplicate' ? conflict : badRequest)('validation', msg, { fields: e.fields });
    }
    throw e;
  }

  private async tokens(userIds: string[]) {
    if (!userIds.length) return new Map<string, { createdAt: Date; expiresAt: Date; usedAt: Date | null }[]>();
    const rows = await this.db
      .select({ userId: passwordResets.userId, createdAt: passwordResets.createdAt, expiresAt: passwordResets.expiresAt, usedAt: passwordResets.usedAt })
      .from(passwordResets)
      .where(inArray(passwordResets.userId, userIds));
    const m = new Map<string, typeof rows>();
    for (const r of rows) m.set(r.userId, [...(m.get(r.userId) ?? []), r]);
    return m;
  }

  private async platformUserIds() {
    return new Set((await this.db.select({ u: platformAdmins.userId }).from(platformAdmins)).map((r) => r.u));
  }

  /** Admin perusahaan yang ditampilkan di D1: peran admin aktif yang dibuat platform (daftarkan/ganti admin), yang terbaru. */
  private pilihAdmin(roles: (Peran & { u: Pengguna })[], platformIds: Set<string>) {
    const aktif = roles.filter((r) => !r.deactivatedAt).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return aktif.find((r) => !r.createdBy || platformIds.has(r.createdBy)) ?? aktif[0] ?? null;
  }

  private async adminRoles(companyIds: string[]) {
    if (!companyIds.length) return [];
    const rows = await this.db
      .select({ r: userRoles, u: users })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(and(inArray(userRoles.companyId, companyIds), eq(userRoles.role, 'company_admin')));
    return rows.map(({ r, u }) => ({ ...r, u }));
  }

  private daftarAdmin(
    roles: (Peran & { u: Pengguna })[],
    tok: Map<string, { createdAt: Date; expiresAt: Date; usedAt: Date | null }[]>,
    berSandi: Set<string>,
    now: Date,
  ) {
    const urut = (r: Peran) => (r.acceptedAt ? 0 : 1);
    return roles
      .filter((r) => !r.deactivatedAt)
      .sort((a, b) => urut(a) - urut(b) || a.createdAt.getTime() - b.createdAt.getTime())
      .map((r) => {
        const lama = r.replacesRoleId ? roles.find((x) => x.id === r.replacesRoleId && !x.deactivatedAt) : undefined;
        return {
          roleId: r.id,
          nama: r.u.name,
          email: r.u.email,
          ...infoUndangan(r, tok.get(r.userId) ?? [], now, berSandi.has(r.userId)),
          menggantikan: lama ? lama.u.name : null,
        };
      });
  }

  // ---------------------------------------------------------------- D1 Perusahaan
  async listPerusahaan() {
    const cs = await this.db.select().from(companies).orderBy(desc(companies.createdAt));
    const ids = cs.map((c) => c.id);
    const roles = await this.adminRoles(ids);
    const platformIds = await this.platformUserIds();
    const ws = ids.length
      ? await this.db.select({ companyId: waves.companyId, status: waves.status, createdAt: waves.createdAt }).from(waves).where(inArray(waves.companyId, ids))
      : [];
    const logs = ids.length
      ? await this.db
          .select({ companyId: auditLogs.companyId, label: auditLogs.actorLabel, userId: auditLogs.actorUserId })
          .from(auditLogs)
          .where(and(inArray(auditLogs.companyId, ids), eq(auditLogs.action, 'daftar_perusahaan')))
      : [];
    const pembuat = new Map<string, string>();
    const namaPembuat = new Map<string, string>();
    const pembuatIds = [...new Set(logs.map((l) => l.userId).filter(Boolean))] as string[];
    if (pembuatIds.length) for (const u of await this.db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, pembuatIds))) namaPembuat.set(u.id, u.name);
    for (const l of logs) if (l.companyId) pembuat.set(l.companyId, (l.userId && namaPembuat.get(l.userId)) || (l.label ?? 'Pemilik platform'));
    const admins = cs.map((c) => this.pilihAdmin(roles.filter((r) => r.companyId === c.id), platformIds));
    const adminIds = [...new Set(roles.filter((r) => !r.deactivatedAt).map((r) => r.userId))];
    const tok = await this.tokens(adminIds);
    const berSandi = await penggunaBerSandi(this.db, adminIds);
    const now = new Date();
    return {
      namaSurveiBaru: namaSurveiPertama(),
      items: cs.map((c, i) => {
        const a = admins[i];
        const w = ws.filter((x) => x.companyId === c.id).sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())[0];
        const lama = a?.replacesRoleId ? roles.find((r) => r.id === a.replacesRoleId && !r.deactivatedAt) : undefined;
        return {
          id: c.id,
          nama: c.name,
          kode: c.slug,
          dibuatPada: c.createdAt,
          dibuatOleh: pembuat.get(c.id) ?? 'Pemilik platform',
          survei: w?.status ?? null,
          admin: a
            ? {
                roleId: a.id,
                nama: a.u.name,
                email: a.u.email,
                ...infoUndangan(a, tok.get(a.userId) ?? [], now, berSandi.has(a.userId)),
                /** Admin lama yang aksesnya dicabut setelah admin ini menerima undangan. */
                menggantikan: lama ? lama.u.name : null,
              }
            : null,
          adminLain: roles.filter((r) => r.companyId === c.id && !r.deactivatedAt && r.id !== a?.id).length,
          /** Semua admin perusahaan yang masih berlaku (aktif dulu, lalu undangan), untuk dialog Kelola admin. */
          admins: this.daftarAdmin(roles.filter((r) => r.companyId === c.id), tok, berSandi, now),
        };
      }),
    };
  }

  async daftar(ctx: UserCtx, dto: { nama: string; kode?: string; sebutan?: string; adminNama: string; adminEmail: string }) {
    await this.batasKirim(ctx);
    const r = await daftarPerusahaan(this.db, {
      perusahaan: dto.nama, slug: dto.kode, sebutanKepalaUnit: dto.sebutan, adminNama: dto.adminNama, adminEmail: dto.adminEmail,
      alamat: config.appUrl, aktor: this.aktor(ctx),
    }).catch((e) => this.isian(e));
    return {
      id: r.companyId, nama: r.nama, kode: r.slug, email: dto.adminEmail.trim().toLowerCase(), akunBaru: r.akunBaru,
      berlakuSampai: r.berlakuSampai, emailTerkirim: r.emailTerkirim, ...(r.emailTerkirim ? {} : { tautan: r.tautan }),
    };
  }

  private async perusahaan(companyId: string) {
    const [c] = await this.db.select().from(companies).where(eq(companies.id, companyId)).limit(1);
    if (!c) throw notFound('Perusahaan tidak ditemukan.');
    const roles = await this.adminRoles([c.id]);
    const admin = this.pilihAdmin(roles, await this.platformUserIds());
    return { c, admin, roles };
  }

  /** Kirim undangan admin perusahaan untuk peran ini dan catat status kirimnya. */
  private async kirimAdminPerusahaan(c: typeof companies.$inferSelect, role: Peran, user: Pengguna): Promise<HasilKirim> {
    // Anti-kirim-ganda hanya bila kiriman sebelumnya BERHASIL; setelah email gagal, kirim ulang selalu mencoba lagi.
    const link = await terbitkanTautan(this.db, user, config.appUrl, !role.inviteFailedAt);
    if (link.sudahDikirim || !link.tautan) return { email: user.email, nama: user.name, berlakuSampai: link.berlakuSampai, emailTerkirim: true, sudahDikirim: true };
    const terkirim = await kirimEmail(this.db, {
      companyId: c.id, to: user.email, subject: `Undangan Capture Network · ${c.name}`, paragraf: paragrafAdminPerusahaan(user.name, c.name, { ...link, tautan: link.tautan }), tautan: link.tautan,
    });
    await this.db.update(userRoles).set({ invitedAt: new Date(), inviteFailedAt: terkirim ? null : new Date() }).where(eq(userRoles.id, role.id));
    return { email: user.email, nama: user.name, berlakuSampai: link.berlakuSampai, emailTerkirim: terkirim, sudahDikirim: false, ...(terkirim ? {} : { tautan: link.tautan }) };
  }

  async kirimUlangPerusahaan(ctx: UserCtx, companyId: string) {
    await this.batasKirim(ctx);
    const { c, admin } = await this.perusahaan(companyId);
    if (!admin) throw conflict('no_admin', 'Perusahaan ini belum punya admin aktif. Pakai Ganti admin untuk mengundang admin baru.');
    if (admin.acceptedAt) throw conflict('accepted', `${admin.u.name} sudah menerima undangan. Tidak perlu undangan baru.`);
    const h = await this.kirimAdminPerusahaan(c, admin, admin.u);
    if (!h.sudahDikirim) {
      await this.audit.log(ctx, 'kirim_ulang_undangan_admin', { companyId: c.id, type: 'user_role', id: admin.id, actorLabel: this.aktor(ctx).nama, new: { email: admin.u.email, terkirim: h.emailTerkirim } });
    }
    return h;
  }

  async gantiAdmin(ctx: UserCtx, companyId: string, dto: { nama: string; email: string; cabutLama?: boolean }) {
    await this.batasKirim(ctx);
    const { c, admin, roles } = await this.perusahaan(companyId);
    const nama = rapikan(dto.nama);
    const email = dto.email.trim().toLowerCase();
    const f: Record<string, string> = {};
    if (!nama) f.nama = 'Isi nama admin baru.';
    else if (nama.length < 3) f.nama = 'Nama admin minimal 3 karakter.';
    else if (nama.length > 120) f.nama = 'Nama admin maksimal 120 karakter.';
    const galatEmail = salahEmail(email, 'Masukkan email yang valid.');
    if (galatEmail) f.email = galatEmail;
    // Admin platform (termasuk Anda sendiri) tidak boleh menjadi admin perusahaan: privasi data klien (US-02).
    else if (await emailMilikAdminPlatform(this.db, email)) f.email = PESAN_EMAIL_ADMIN_PLATFORM;
    else if (admin && admin.u.email === email) f.email = `${admin.u.name} sudah admin perusahaan ini. Masukkan email admin baru.`;
    else if (roles.some((r) => !r.deactivatedAt && r.u.email === email)) f.email = 'Orang ini sudah menjadi admin perusahaan ini.';
    if (Object.keys(f).length) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: f });

    // Admin lama sudah aktif → dicabut setelah admin baru menerima undangan (bila dicentang).
    // Admin lama belum menerima → undangannya langsung dibatalkan; bila ia sendiri pengganti admin aktif,
    // pencabutan yang tertunda itu dipindahkan ke admin baru (bila dicentang), agar admin asli tidak tertinggal aktif.
    const cabut = dto.cabutLama !== false;
    const asli = admin && !admin.acceptedAt && admin.replacesRoleId ? roles.find((r) => r.id === admin.replacesRoleId && !r.deactivatedAt) : undefined;
    const dicabut = admin?.acceptedAt ? admin : asli;
    const { user } = await cariAtauBuatPengguna(this.db, email, nama);
    const [role] = await this.db
      .insert(userRoles)
      .values({
        userId: user.id, companyId: c.id, role: 'company_admin', invitedAt: new Date(), createdBy: ctx.userId,
        replacesRoleId: dicabut && cabut ? dicabut.id : null,
      })
      .returning();
    let dibatalkan: string | null = null;
    if (admin && !admin.acceptedAt) {
      await cabutPeranAdmin(this.db, admin.id);
      dibatalkan = admin.u.name;
    }
    const akanDicabut = dicabut && cabut ? dicabut.u.name : null;
    const h = await this.kirimAdminPerusahaan(c, role, user);
    await this.audit.log(ctx, 'ganti_admin_perusahaan', {
      companyId: c.id, type: 'user_role', id: role.id, actorLabel: this.aktor(ctx).nama,
      old: admin ? { email: admin.u.email } : null,
      new: { email, terkirim: h.emailTerkirim, undanganLamaDibatalkan: dibatalkan ? 'ya' : undefined, cabutSetelahDiterima: akanDicabut ? 'ya' : undefined },
    });
    return { ...h, perusahaan: c.name, dibatalkan, akanDicabut };
  }

  // ---------------------------------------------------------------- D1 Kelola admin (lebih dari 1 admin perusahaan)
  private async peranAdmin(companyId: string, roleId: string) {
    const { c, roles } = await this.perusahaan(companyId);
    const r = roles.find((x) => x.id === roleId && !x.deactivatedAt);
    if (!r) throw notFound('Admin ini tidak ditemukan atau aksesnya sudah dicabut.');
    return { c, r, roles };
  }

  /** A3b 4b: daftar pertanyaan gelombang aktif (teks saja, tanpa jawaban) untuk koreksi teks oleh admin HCC. */
  async kuesioner(companyId: string) {
    const { c } = await this.perusahaan(companyId);
    return { perusahaan: c.name, ...(await this.koreksiSvc.daftar(companyId)) };
  }

  /** Koreksi teks oleh admin HCC: boleh lebih dari salah ketik; jenis, pilihan, dan jalur tetap. */
  async koreksiKuesioner(ctx: UserCtx, companyId: string, dto: { code: string; teks: string; alasan: string }) {
    await this.perusahaan(companyId);
    await this.koreksiSvc.koreksi(companyId, { userId: ctx.userId, nama: this.aktor(ctx).nama, peran: 'admin HCC', ip: ctx.ip }, dto);
    return this.kuesioner(companyId);
  }

  /** Tambah admin perusahaan. `gantikanRoleId`: admin aktif yang aksesnya dicabut otomatis setelah admin baru menerima undangan. */
  async tambahAdmin(ctx: UserCtx, companyId: string, dto: { nama: string; email: string; gantikanRoleId?: string | null }) {
    await this.batasKirim(ctx);
    const { c } = await this.perusahaan(companyId);
    const nama = rapikan(dto.nama);
    const email = dto.email.trim().toLowerCase();
    const f: Record<string, string> = {};
    if (!nama) f.nama = 'Isi nama admin.';
    else if (nama.length < 3) f.nama = 'Nama admin minimal 3 karakter.';
    else if (nama.length > 120) f.nama = 'Nama admin maksimal 120 karakter.';
    const galatEmail = salahEmail(email, 'Masukkan email yang valid, contoh nama@perusahaan.co.id.');
    if (galatEmail) f.email = galatEmail;
    // Admin platform (termasuk Anda sendiri) tidak boleh menjadi admin perusahaan: privasi data klien (US-02).
    else if (await emailMilikAdminPlatform(this.db, email)) f.email = PESAN_EMAIL_ADMIN_PLATFORM;
    if (Object.keys(f).length) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: f });

    // Periksa "sudah admin" dan simpan dalam SATU transaksi yang mengunci baris perusahaan: klik ganda atau dua admin
    // platform yang menambah orang yang sama bersamaan tidak membuat dua peran admin.
    const { user } = await cariAtauBuatPengguna(this.db, email, nama);
    const hasil = await this.db.transaction(async (tx) => {
      await tx.select({ id: companies.id }).from(companies).where(eq(companies.id, c.id)).for('update');
      const roles = await tx
        .select({ r: userRoles, u: users })
        .from(userRoles)
        .innerJoin(users, eq(users.id, userRoles.userId))
        .where(and(eq(userRoles.companyId, c.id), eq(userRoles.role, 'company_admin'), isNull(userRoles.deactivatedAt)));
      const sama = roles.find(({ u }) => emailKanonik(u.email) === emailKanonik(email));
      if (sama) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { email: `${sama.u.name} sudah admin ${c.name}. Masukkan email lain.` } });
      let gantikan: (typeof roles)[number] | undefined;
      if (dto.gantikanRoleId) {
        gantikan = roles.find(({ r }) => r.id === dto.gantikanRoleId && r.acceptedAt);
        if (!gantikan) throw conflict('stale', 'Admin yang akan digantikan sudah tidak aktif. Muat ulang halaman lalu coba lagi.');
      }
      const [role] = await tx
        .insert(userRoles)
        .values({ userId: user.id, companyId: c.id, role: 'company_admin', invitedAt: new Date(), createdBy: ctx.userId, replacesRoleId: gantikan?.r.id ?? null })
        .returning();
      return { role, akanDicabut: gantikan?.u.name ?? null };
    });
    const h = await this.kirimAdminPerusahaan(c, hasil.role, user);
    await this.audit.log(ctx, 'tambah_admin_perusahaan', {
      companyId: c.id, type: 'user_role', id: hasil.role.id, actorLabel: this.aktor(ctx).nama,
      new: { email, terkirim: h.emailTerkirim, cabutSetelahDiterima: hasil.akanDicabut ? 'ya' : undefined },
    });
    return { ...h, perusahaan: c.name, akanDicabut: hasil.akanDicabut };
  }

  async kirimUlangAdminPerusahaan(ctx: UserCtx, companyId: string, roleId: string) {
    await this.batasKirim(ctx);
    const { c, r } = await this.peranAdmin(companyId, roleId);
    if (r.acceptedAt) throw conflict('accepted', `${r.u.name} sudah menerima undangan. Tidak perlu undangan baru.`);
    const h = await this.kirimAdminPerusahaan(c, r, r.u);
    if (!h.sudahDikirim) {
      await this.audit.log(ctx, 'kirim_ulang_undangan_admin', { companyId: c.id, type: 'user_role', id: r.id, actorLabel: this.aktor(ctx).nama, new: { email: r.u.email, terkirim: h.emailTerkirim } });
    }
    return h;
  }

  /** Cabut akses admin aktif, atau batalkan undangan yang belum diterima. Admin aktif terakhir tidak bisa dicabut. */
  async cabutAdminPerusahaan(ctx: UserCtx, companyId: string, roleId: string) {
    const { c, r } = await this.peranAdmin(companyId, roleId);
    // Periksa "minimal 1 admin aktif" dan nonaktifkan dalam SATU transaksi yang mengunci semua admin perusahaan ini:
    // dua pencabutan bersamaan tidak bisa menghabiskan semua admin.
    const dicabut = await this.db.transaction(async (tx) => {
      const aktif = await tx
        .select({ id: userRoles.id, accepted: userRoles.acceptedAt })
        .from(userRoles)
        .where(and(eq(userRoles.companyId, c.id), eq(userRoles.role, 'company_admin'), isNull(userRoles.deactivatedAt)))
        .orderBy(userRoles.id)
        .for('update');
      const ini = aktif.find((a) => a.id === r.id);
      if (!ini) throw notFound('Admin ini tidak ditemukan atau aksesnya sudah dicabut.');
      if (ini.accepted && !aktif.some((a) => a.accepted && a.id !== r.id)) {
        throw badRequest('last_admin', `${r.u.name} admin aktif terakhir ${c.name}. Undang admin lain dulu dengan pilihan "Gantikan ${r.u.name}"; aksesnya dicabut otomatis setelah undangan itu diterima.`);
      }
      const [x] = await tx
        .update(userRoles)
        .set({ deactivatedAt: new Date(), replacesRoleId: null })
        .where(and(eq(userRoles.id, r.id), isNull(userRoles.deactivatedAt)))
        .returning();
      return x;
    });
    await bersihkanSetelahCabut(this.db, dicabut);
    const batal = !r.acceptedAt;
    await this.audit.log(ctx, batal ? 'batalkan_undangan_admin' : 'cabut_admin_perusahaan', { companyId: c.id, type: 'user_role', id: r.id, actorLabel: this.aktor(ctx).nama, old: { email: r.u.email } });
    return { nama: r.u.name, email: r.u.email, perusahaan: c.name, dibatalkan: batal };
  }

  // ---------------------------------------------------------------- D2 Admin platform
  async listAdmin(ctx: UserCtx) {
    const rows = await this.db
      .select({ p: platformAdmins, u: users })
      .from(platformAdmins)
      .innerJoin(users, eq(users.id, platformAdmins.userId))
      .where(isNull(platformAdmins.cancelledAt))
      .orderBy(desc(platformAdmins.createdAt));
    // Satu baris per orang: baris aktif, atau baris terbaru bila semuanya nonaktif.
    const perUser = new Map<string, (typeof rows)[number]>();
    for (const r of rows) {
      const ada = perUser.get(r.u.id);
      if (!ada || (ada.p.deactivatedAt && !r.p.deactivatedAt)) perUser.set(r.u.id, r);
    }
    const list = [...perUser.values()];
    const userIds = list.map((r) => r.u.id);
    const tok = await this.tokens(userIds);
    const berSandi = await penggunaBerSandi(this.db, userIds);
    const lastLogin = new Map<string, Date>();
    if (userIds.length) {
      const ss = await this.db.select({ u: sessions.userId, at: sessions.createdAt }).from(sessions).where(and(inArray(sessions.userId, userIds), eq(sessions.kind, 'user')));
      for (const s of ss) if (s.u && (!lastLogin.has(s.u) || lastLogin.get(s.u)! < s.at)) lastLogin.set(s.u, s.at);
    }
    const creators = [...new Set(list.map((r) => r.p.createdBy).filter(Boolean))] as string[];
    const nama = new Map<string, string>();
    if (creators.length) for (const u of await this.db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, creators))) nama.set(u.id, u.name);
    const now = new Date();
    const items = list.map(({ p, u }) => ({
      id: p.id,
      userId: u.id,
      nama: u.name,
      email: u.email,
      ...infoUndangan(p, tok.get(u.id) ?? [], now, berSandi.has(u.id)),
      nonaktifPada: p.deactivatedAt,
      terakhirMasuk: lastLogin.get(u.id) ?? null,
      ditambahkanPada: p.createdAt,
      ditambahkanOleh: p.createdBy ? (nama.get(p.createdBy) ?? 'Admin platform') : null,
      diriSendiri: u.id === ctx.userId,
    }));
    const order = { aktif: 0, terkirim: 1, gagal: 1, kedaluwarsa: 1, nonaktif: 2 } as const;
    items.sort((a, b) => order[a.status] - order[b.status] || a.nama.localeCompare(b.nama, 'id'));
    return { items, domain: config.platformEmailDomain };
  }

  async undangAdmin(ctx: UserCtx, dto: { nama: string; email: string }) {
    await this.batasKirim(ctx);
    const r = await tambahAdminPlatform(this.db, { nama: dto.nama, email: dto.email, alamat: config.appUrl, aktor: this.aktor(ctx) }).catch((e) => this.isian(e));
    const [u] = await this.db.select({ name: users.name }).from(users).where(eq(users.id, r.userId)).limit(1);
    return { id: r.id, email: r.email, nama: u?.name ?? dto.nama, berlakuSampai: r.berlakuSampai, emailTerkirim: r.emailTerkirim, sudahDikirim: false, ...(r.emailTerkirim ? {} : { tautan: r.tautan }) };
  }

  private async barisAdmin(id: string) {
    const [x] = await this.db.select({ p: platformAdmins, u: users }).from(platformAdmins).innerJoin(users, eq(users.id, platformAdmins.userId)).where(eq(platformAdmins.id, id)).limit(1);
    if (!x || x.p.cancelledAt) throw notFound('Admin platform tidak ditemukan.');
    return x;
  }

  async kirimUlangAdmin(ctx: UserCtx, id: string): Promise<HasilKirim> {
    await this.batasKirim(ctx);
    const { p, u } = await this.barisAdmin(id);
    if (p.deactivatedAt) throw conflict('inactive', `${u.name} sudah nonaktif. Pakai Undang lagi.`);
    if (p.acceptedAt) throw conflict('accepted', `${u.name} sudah aktif. Tidak perlu undangan baru.`);
    const link = await terbitkanTautan(this.db, u, config.appUrl, !p.inviteFailedAt);
    if (link.sudahDikirim || !link.tautan) return { email: u.email, nama: u.name, berlakuSampai: link.berlakuSampai, emailTerkirim: true, sudahDikirim: true };
    const terkirim = await kirimEmail(this.db, { to: u.email, subject: SUBJEK_ADMIN_PLATFORM, paragraf: paragrafAdminPlatform(u.name, ctx.userName, { ...link, tautan: link.tautan }), tautan: link.tautan });
    await this.db.update(platformAdmins).set({ invitedAt: new Date(), inviteFailedAt: terkirim ? null : new Date() }).where(eq(platformAdmins.id, p.id));
    await this.audit.log(ctx, 'kirim_ulang_undangan_admin_platform', { companyId: null, type: 'platform_admin', id: p.id, actorLabel: this.aktor(ctx).nama, new: { email: u.email, terkirim } });
    return { email: u.email, nama: u.name, berlakuSampai: link.berlakuSampai, emailTerkirim: terkirim, sudahDikirim: false, ...(terkirim ? {} : { tautan: link.tautan }) };
  }

  async batalkanUndanganAdmin(ctx: UserCtx, id: string) {
    const { p, u } = await this.barisAdmin(id);
    if (p.deactivatedAt) throw conflict('inactive', `Undangan untuk ${u.name} sudah tidak berlaku.`);
    if (p.acceptedAt) throw conflict('accepted', `${u.name} sudah menerima undangan. Pakai Nonaktifkan.`);
    const now = new Date();
    await this.db.update(platformAdmins).set({ cancelledAt: now, deactivatedAt: now }).where(eq(platformAdmins.id, p.id));
    // Akun yang belum pernah menyetujui syarat: tautan buat kata sandinya dibatalkan, KECUALI ia masih punya
    // undangan lain yang tertunda (mis. admin perusahaan) yang memakai tautan yang sama.
    if (!u.termsAcceptedAt) await batalkanTautanBilaTakAdaUndanganLain(this.db, u.id, { platformId: p.id });
    await this.sessions.revokePlatform(u.id);
    await this.audit.log(ctx, 'batalkan_undangan_admin_platform', { companyId: null, type: 'platform_admin', id: p.id, actorLabel: this.aktor(ctx).nama, old: { email: u.email } });
    return { nama: u.name, email: u.email };
  }

  async nonaktifkanAdmin(ctx: UserCtx, id: string) {
    const { p, u } = await this.barisAdmin(id);
    if (p.deactivatedAt) throw conflict('inactive', `${u.name} sudah nonaktif.`);
    // Periksa "minimal 1 admin aktif" dan nonaktifkan dalam SATU transaksi yang mengunci semua baris admin aktif
    // (SELECT … FOR UPDATE): dua admin yang saling menonaktifkan bersamaan tidak bisa menghabiskan semua admin.
    await this.db.transaction(async (tx) => {
      const aktif = await tx
        .select({ id: platformAdmins.id, accepted: platformAdmins.acceptedAt })
        .from(platformAdmins)
        .where(isNull(platformAdmins.deactivatedAt))
        .orderBy(platformAdmins.id)
        .for('update');
      const ini = aktif.find((a) => a.id === p.id);
      if (!ini) throw conflict('inactive', `${u.name} sudah nonaktif.`);
      if (ini.accepted && aktif.filter((a) => a.accepted && a.id !== p.id).length < 1) {
        throw badRequest('last_admin', 'Minimal harus ada 1 admin platform aktif. Undang admin lain dan tunggu sampai ia aktif.');
      }
      if (u.id === ctx.userId) throw badRequest('self', 'Anda tidak bisa menonaktifkan akun Anda sendiri. Minta admin platform lain.');
      await tx.update(platformAdmins).set({ deactivatedAt: new Date() }).where(and(eq(platformAdmins.id, p.id), isNull(platformAdmins.deactivatedAt)));
    });
    // Undangan yang belum diterima: tautannya ikut dibatalkan, kecuali masih dipakai undangan lain.
    if (!p.acceptedAt && !u.termsAcceptedAt) await batalkanTautanBilaTakAdaUndanganLain(this.db, u.id, { platformId: p.id });
    await this.sessions.revokePlatform(u.id);
    await this.audit.log(ctx, 'nonaktifkan_admin_platform', { companyId: null, type: 'platform_admin', id: p.id, actorLabel: this.aktor(ctx).nama, old: { email: u.email } });
    return { nama: u.name };
  }
}
