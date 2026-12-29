import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import * as bcrypt from 'bcryptjs';
import { DB, type Db } from '../../common/db.module';
import {
  accessApprovals,
  accessTokens,
  answerItems,
  answerValues,
  consents,
  dataRequests,
  dispatches,
  notMeReports,
  employees,
  patternLogs,
  picks,
  respondentAccounts,
  respondents,
  sessions,
  units,
  userRoles,
  waveEmployeeSnapshots,
  waveExclusions,
  waves,
} from '../../db/schema';
import type { UserCtx } from '../../common/auth/context';
import { AuditService } from '../../common/audit.service';
import { NotifyService } from '../../common/notify.service';
import { WaveService, effectiveStatus } from '../../common/wave.service';
import { badRequest, conflict, notFound } from '../../common/errors';
import { encrypt, newToken, randomPassword, randomSeed, sha256 } from '../../common/crypto';
import { config } from '../../config';
import { baseUsername } from '../persiapan/invitation.service';
import { idBerikut, waKey } from '../persiapan/pegawai.service';
import { channelOf, EMAIL_RE, waValid } from '../persiapan/util';

export type TambahDto = {
  nama: string;
  jabatan: string;
  divisiId: string;
  departemenId?: string | null;
  section?: string | null;
  cabang?: string | null;
  email?: string | null;
  whatsapp?: string | null;
  level?: string | null;
  tanggalMasuk?: string | null;
};

const kosong = (s: string | null | undefined) => {
  const t = (s ?? '').trim();
  return t ? t : null;
};

function tenureMonths(joinedAt: string | null, at: Date): number | null {
  if (!joinedAt) return null;
  const j = new Date(`${joinedAt}T00:00:00Z`);
  if (isNaN(j.getTime())) return null;
  return Math.max(0, (at.getUTCFullYear() - j.getUTCFullYear()) * 12 + (at.getUTCMonth() - j.getUTCMonth()));
}

/**
 * MVP-C6 · Peserta susulan: tambah orang saat pengumpulan sudah dijadwalkan/berjalan, pindahkan divisi,
 * dan hapus peserta susulan yang tautannya belum pernah dibuka. Hanya admin perusahaan.
 */
@Injectable()
export class SusulanService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
    private readonly notify: NotifyService,
    private readonly waves: WaveService,
  ) {}

  /** Gelombang yang boleh diubah pesertanya: dijadwalkan atau berjalan (bukan draf, ditutup, dibatalkan). */
  private async gelombang(companyId: string) {
    const w = await this.waves.current(companyId);
    const eff = effectiveStatus(w);
    if (eff !== 'scheduled' && eff !== 'running') {
      throw conflict(
        'wave_not_open',
        eff === 'draft'
          ? 'Pengumpulan belum dijadwalkan. Tambahkan orang lewat Data pegawai.'
          : 'Pengumpulan sudah ditutup, jadi peserta tidak bisa diubah lagi.',
      );
    }
    return { w, eff };
  }

  /** Pilihan divisi dan departemen (yang sudah ada) untuk formulir tambah dan pindah. */
  async pilihanUnit(ctx: UserCtx) {
    const us = await this.db
      .select({ id: units.id, nama: units.name, parentId: units.parentId })
      .from(units)
      .where(eq(units.companyId, ctx.companyId!));
    const byName = (a: { nama: string }, b: { nama: string }) => a.nama.localeCompare(b.nama, 'id');
    return {
      divisi: us
        .filter((u) => !u.parentId)
        .sort(byName)
        .map((d) => ({ id: d.id, nama: d.nama, departemen: us.filter((u) => u.parentId === d.id).sort(byName).map((u) => ({ id: u.id, nama: u.nama })) })),
    };
  }

  private async unitValid(companyId: string, divisiId: string, departemenId: string | null) {
    const [d] = await this.db
      .select({ id: units.id, nama: units.name })
      .from(units)
      .where(and(eq(units.id, divisiId), eq(units.companyId, companyId), isNull(units.parentId)))
      .limit(1);
    if (!d) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { divisiId: 'Pilih divisi yang ada.' } });
    let dep: { id: string; nama: string } | null = null;
    if (departemenId) {
      const [x] = await this.db
        .select({ id: units.id, nama: units.name })
        .from(units)
        .where(and(eq(units.id, departemenId), eq(units.companyId, companyId), eq(units.parentId, divisiId)))
        .limit(1);
      if (!x) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { departemenId: 'Departemen ini tidak ada di divisi yang dipilih.' } });
      dep = x;
    }
    return { divisi: d, departemen: dep };
  }

  async tambah(ctx: UserCtx, dto: TambahDto) {
    const companyId = ctx.companyId!;
    const { w, eff } = await this.gelombang(companyId);
    const nama = dto.nama.trim();
    const jabatan = dto.jabatan.trim();
    const email = kosong(dto.email)?.toLowerCase() ?? null;
    const whatsapp = kosong(dto.whatsapp);
    const fields: Record<string, string> = {};
    if (!nama) fields.nama = 'Isi nama lengkap.';
    if (!jabatan) fields.jabatan = 'Isi jabatan.';
    if (email && !EMAIL_RE.test(email)) fields.email = 'Tulis email lengkap, contoh nama@perusahaan.co.id.';
    if (whatsapp && !waValid(whatsapp)) fields.whatsapp = 'Nomor WhatsApp belum benar. Contoh: 0812 3456 7890.';
    if (dto.tanggalMasuk && !/^\d{4}-\d{2}-\d{2}$/.test(dto.tanggalMasuk)) fields.tanggalMasuk = 'Tanggal masuk belum benar.';
    if (Object.keys(fields).length) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields });
    const unit = await this.unitValid(companyId, dto.divisiId, dto.departemenId ?? null);

    // Kontak tidak boleh sama dengan pegawai aktif lain (orang yang sama sudah diundang).
    const aktif = await this.db
      .select({ name: employees.name, code: employees.code, email: employees.email, whatsapp: employees.whatsapp })
      .from(employees)
      .where(and(eq(employees.companyId, companyId), eq(employees.isActive, true)));
    if (email) {
      const sama = aktif.find((e) => (e.email ?? '').toLowerCase() === email);
      if (sama) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { email: `Email sama dengan pegawai lain: ${sama.name} (${sama.code}). Bila orangnya sama, ia sudah diundang.` } });
    }
    if (whatsapp) {
      const k = waKey(whatsapp);
      const sama = aktif.find((e) => e.whatsapp && waKey(e.whatsapp) === k);
      if (sama) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { whatsapp: `Nomor WhatsApp sama dengan pegawai lain: ${sama.name} (${sama.code}).` } });
    }

    const now = new Date();
    const channel = channelOf({ email, whatsapp });
    let akun: { username: string; kataSandi: string; berlakuSampai: Date } | null = null;
    let respondentId = '';
    let kode = '';
    await this.db.transaction(async (tx) => {
      // Kunci gelombang: tidak bersamaan dengan batal jadwal / tutup pengumpulan.
      const [cur] = await tx.select().from(waves).where(and(eq(waves.id, w.id), eq(waves.companyId, companyId))).for('update');
      const st = cur ? effectiveStatus(cur) : null;
      if (st !== 'scheduled' && st !== 'running') throw conflict('wave_not_open', 'Pengumpulan sudah ditutup, jadi peserta tidak bisa diubah lagi.');
      const codes = await tx.select({ c: employees.code }).from(employees).where(eq(employees.companyId, companyId));
      kode = idBerikut(codes.map((x) => x.c))();
      const joinedAt = kosong(dto.tanggalMasuk);
      const [e] = await tx
        .insert(employees)
        .values({
          companyId, code: kode, name: nama, position: jabatan, level: kosong(dto.level), divisionId: unit.divisi.id, departmentId: unit.departemen?.id ?? null,
          section: kosong(dto.section), branch: kosong(dto.cabang), email, whatsapp, joinedAt, isActive: true,
        })
        .returning({ id: employees.id });
      await tx.insert(waveEmployeeSnapshots).values({
        waveId: w.id, companyId, employeeId: e.id, code: kode, name: nama, position: jabatan, level: kosong(dto.level),
        division: unit.divisi.nama, department: unit.departemen?.nama ?? null, section: kosong(dto.section), branch: kosong(dto.cabang),
        tenureMonths: tenureMonths(joinedAt, w.startsAt ?? now), invited: true,
      });
      const [r] = await tx
        .insert(respondents)
        .values({ companyId, waveId: w.id, employeeId: e.id, channel, orderSeed: randomSeed(), addedLateAt: now })
        .returning({ id: respondents.id });
      respondentId = r.id;
      const raw = newToken();
      await tx.insert(accessTokens).values({ companyId, respondentId: r.id, tokenHash: sha256(raw), tokenEnc: encrypt(raw), createdBy: ctx.userId });
      if (channel === 'account') {
        const taken = new Set((await tx.select({ u: respondentAccounts.username }).from(respondentAccounts).where(eq(respondentAccounts.companyId, companyId))).map((x) => x.u));
        const base = baseUsername(nama);
        let username = base;
        for (let i = 2; taken.has(username); i++) username = `${base}${i}`;
        const kataSandi = randomPassword();
        const berlakuSampai = new Date(now.getTime() + 7 * 86400_000);
        await tx.insert(respondentAccounts).values({
          respondentId: r.id, companyId, username, passwordHash: await bcrypt.hash(kataSandi, 10), mustChangePassword: true, initialPasswordExpiresAt: berlakuSampai,
        });
        akun = { username, kataSandi, berlakuSampai };
      }
    });

    await this.audit.log(ctx, 'tambah_peserta_susulan', {
      type: 'respondent', id: respondentId,
      new: { kode, nama, jabatan, divisi: unit.divisi.nama, departemen: unit.departemen?.nama ?? null, section: kosong(dto.section), kanal: channel },
    });

    // Berjalan: undangan langsung (email terkirim / WhatsApp masuk antrean). Dijadwalkan: ikut terkirim saat survei dibuka.
    let kirim: { status: string; waUrl: string | null } | null = null;
    if (eff === 'running' && channel !== 'account') {
      try {
        const s = await this.notify.send(respondentId, 'invitation', ctx.userId);
        kirim = { status: s.status, waUrl: s.waUrl ?? null };
      } catch {
        kirim = { status: 'email_failed', waUrl: null };
      }
    }
    const company = await this.waves.company(companyId);
    const a = akun as { username: string; kataSandi: string; berlakuSampai: Date } | null;
    return {
      id: respondentId,
      kode,
      nama,
      kanal: channel,
      dijadwalkan: eff === 'scheduled',
      mulai: w.startsAt,
      kirim,
      akun: a ? { ...a, tautanMasuk: `${config.appUrl}/isi/masuk?p=${company.slug}` } : null,
      waktu: now,
    };
  }

  private async muat(companyId: string, respondentId: string, waveId: string) {
    const [x] = await this.db
      .select({ r: respondents, e: employees })
      .from(respondents)
      .innerJoin(employees, eq(employees.id, respondents.employeeId))
      .where(and(eq(respondents.id, respondentId), eq(respondents.companyId, companyId), eq(respondents.waveId, waveId)))
      .limit(1);
    if (!x || x.r.status === 'declined') throw notFound('Responden tidak ditemukan.');
    return x;
  }

  async pindahUnit(ctx: UserCtx, respondentId: string, dto: { divisiId: string; departemenId?: string | null }) {
    const companyId = ctx.companyId!;
    const { w } = await this.gelombang(companyId);
    const { e } = await this.muat(companyId, respondentId, w.id);
    const unit = await this.unitValid(companyId, dto.divisiId, dto.departemenId ?? null);
    const nama = new Map(
      (await this.db.select({ id: units.id, name: units.name }).from(units).where(eq(units.companyId, companyId))).map((u) => [u.id, u.name]),
    );
    const lama = { divisi: e.divisionId ? nama.get(e.divisionId) ?? null : null, departemen: e.departmentId ? nama.get(e.departmentId) ?? null : null };
    const baru = { divisi: unit.divisi.nama, departemen: unit.departemen?.nama ?? null };
    if (e.divisionId === unit.divisi.id && (e.departmentId ?? null) === (unit.departemen?.id ?? null)) {
      return { ...baru, berubah: false };
    }
    await this.db.transaction(async (tx) => {
      await tx.update(employees).set({ divisionId: unit.divisi.id, departmentId: unit.departemen?.id ?? null }).where(eq(employees.id, e.id));
      await tx
        .update(waveEmployeeSnapshots)
        .set({ division: baru.divisi, department: baru.departemen })
        .where(and(eq(waveEmployeeSnapshots.waveId, w.id), eq(waveEmployeeSnapshots.employeeId, e.id)));
    });
    await this.audit.log(ctx, 'pindah_unit_peserta', { type: 'respondent', id: respondentId, old: lama, new: baru });
    return { ...baru, berubah: true };
  }

  /** Alasan peserta tidak bisa dihapus (null = bisa). Hanya peserta susulan yang belum pernah membuka tautan. */
  async alasanTidakBisaHapus(r: typeof respondents.$inferSelect, employeeId: string): Promise<string | null> {
    if (!r.addedLateAt) return 'Hanya peserta susulan yang bisa dihapus. Peserta awal bisa dipindahkan divisinya.';
    if (r.lastOpenedAt || r.status !== 'not_started') return 'Orang ini sudah membuka tautannya, jadi tidak bisa dihapus agar jawabannya tidak hilang. Bila salah divisi, pakai Pindahkan divisi.';
    // Sesi dari tautan pribadi bisa dibuat pemindai keamanan email (MVP-B1d), jadi hanya masuk akun yang menghalangi.
    if (r.channel === 'account') {
      const [s] = await this.db.select({ x: sql`1` }).from(sessions).where(eq(sessions.respondentId, r.id)).limit(1);
      if (s) return 'Orang ini sudah masuk dengan akunnya, jadi tidak bisa dihapus.';
    }
    const [p] = await this.db
      .select({ x: sql`1` })
      .from(picks)
      .innerJoin(respondents, eq(respondents.id, picks.respondentId))
      .where(and(eq(picks.peerEmployeeId, employeeId), eq(respondents.waveId, r.waveId)))
      .limit(1);
    if (p) return 'Orang ini sudah dipilih rekan kerja lain sebagai rekan, jadi tidak bisa dihapus.';
    return null;
  }

  async hapus(ctx: UserCtx, respondentId: string, alasan: string) {
    const companyId = ctx.companyId!;
    const { w } = await this.gelombang(companyId);
    const { r, e } = await this.muat(companyId, respondentId, w.id);
    const tolak = await this.alasanTidakBisaHapus(r, e.id);
    if (tolak) throw conflict('cannot_delete', tolak);
    await this.db.transaction(async (tx) => {
      const [cur] = await tx.select({ lastOpenedAt: respondents.lastOpenedAt, status: respondents.status }).from(respondents).where(eq(respondents.id, r.id)).for('update');
      if (!cur || cur.lastOpenedAt || cur.status !== 'not_started') throw conflict('cannot_delete', 'Orang ini baru saja membuka tautannya, jadi tidak bisa dihapus.');
      for (const t of [dispatches, accessTokens, respondentAccounts, sessions, consents, answerItems, answerValues, picks, patternLogs, dataRequests, accessApprovals, notMeReports] as const) {
        await tx.delete(t).where(eq(t.respondentId, r.id));
      }
      await tx.delete(respondents).where(eq(respondents.id, r.id));
      await tx.delete(waveEmployeeSnapshots).where(and(eq(waveEmployeeSnapshots.waveId, w.id), eq(waveEmployeeSnapshots.employeeId, e.id)));
      // Pegawai dibuat oleh penambahan ini: dihapus bila tidak dipakai di tempat lain, selain itu dinonaktifkan.
      const [lain] = await tx.select({ x: sql`1` }).from(respondents).where(eq(respondents.employeeId, e.id)).limit(1);
      const [snap] = await tx.select({ x: sql`1` }).from(waveEmployeeSnapshots).where(eq(waveEmployeeSnapshots.employeeId, e.id)).limit(1);
      const [peran] = await tx.select({ x: sql`1` }).from(userRoles).where(eq(userRoles.employeeId, e.id)).limit(1);
      const [kecuali] = await tx.select({ x: sql`1` }).from(waveExclusions).where(eq(waveExclusions.employeeId, e.id)).limit(1);
      const [kepala] = await tx.select({ x: sql`1` }).from(units).where(eq(units.headEmployeeId, e.id)).limit(1);
      if (!lain && !snap && !peran && !kecuali && !kepala) await tx.delete(employees).where(eq(employees.id, e.id));
      else await tx.update(employees).set({ isActive: false }).where(eq(employees.id, e.id));
    });
    await this.audit.log(ctx, 'hapus_peserta_susulan', { type: 'respondent', id: respondentId, old: { kode: e.code, nama: e.name, jabatan: e.position }, new: { alasan } });
    return { ok: true, nama: e.name };
  }
}
