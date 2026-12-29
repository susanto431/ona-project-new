/**
 * E14 · Program tindak lanjut organisasi dan divisi.
 * - Manajemen menetapkan program organisasi dari temuan terbit + bank saran, lalu membagikannya ke divisi.
 * - Tim analis menyusun draf (tidak bisa menetapkan); draf tidak terlihat kepala divisi dan HR manager.
 * - Kepala divisi: ikut / tidak ikut (alasan 10–300), membuat program divisinya, memperbarui kemajuan.
 *   Hanya melihat program yang dibagikan ke divisinya dan program divisinya (disaring di server).
 * - HR manager membaca daftar program.
 * Status Terlambat dihitung saat dibaca. Terbitkan tidak menunggu E14.
 */
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { DB, type Db } from '../../common/db.module';
import { AuditService } from '../../common/audit.service';
import { MailService } from '../../common/mail.service';
import { WaveService } from '../../common/wave.service';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors';
import type { UserCtx } from '../../common/auth/context';
import { employees, findings, followUpProgramUnits, followUpPrograms, followUpUpdates, units, userRoles, users, type StatusTindakLanjut } from '../../db/schema';
import { versiBerlaku } from '../analisis/terbit.service';
import type { TemuanTerbit } from '../analisis/salinan-terbit';
import { KALIMAT_BELUM_TERBIT } from '../data-identitas/data-identitas.service';
import { tglPanjang } from '../data-identitas/peserta-hr';
import { wibDate } from '../../common/time';
import { LABEL_STATUS_PROGRAM, hariIni, kirimEmail, penggunaPeran, salinan, statusTampil } from './bersama';

type Program = typeof followUpPrograms.$inferSelect;
type Keikutsertaan = typeof followUpProgramUnits.$inferSelect;

export type ProgramDto = {
  temuan: string;
  saran?: string | null;
  nama: string;
  pjEmployeeId?: string | null;
  target: string;
  tenggat?: string | null;
  divisi: string[];
};
export type ProgramDivisiDto = { nama: string; temuan: string; rencana: string; penanggungJawab: string; target: string; tenggat: string };
export type KemajuanDto = { status: StatusTindakLanjut; kemajuan: string; persen?: number | null; tenggat?: string | null; alasan?: string | null };

const LABEL_KEIKUTSERTAAN: Record<Keikutsertaan['status'], string> = { penyelenggara: 'Penyelenggara', ikut: 'Ikut', tidak_ikut: 'Tidak ikut', belum_menjawab: 'Belum menjawab' };

@Injectable()
export class ProgramService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly waves: WaveService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
  ) {}

  private async dasar(companyId: string) {
    const w = await this.waves.untukAnalisis(companyId);
    const v = await versiBerlaku(this.db, companyId, w.id);
    return { w, v, s: salinan(v) };
  }

  private async konteks(companyId: string, waveId: string) {
    const [unitRows, progs] = await Promise.all([
      this.db.select({ id: units.id, nama: units.name, kind: units.kind, headEmployeeId: units.headEmployeeId }).from(units).where(eq(units.companyId, companyId)).orderBy(asc(units.name)),
      this.db.select().from(followUpPrograms).where(and(eq(followUpPrograms.companyId, companyId), eq(followUpPrograms.waveId, waveId))).orderBy(asc(followUpPrograms.createdAt)),
    ]);
    const ids = progs.map((p) => p.id);
    const [part, findingRows] = await Promise.all([
      ids.length ? this.db.select().from(followUpProgramUnits).where(and(eq(followUpProgramUnits.companyId, companyId), inArray(followUpProgramUnits.programId, ids))) : Promise.resolve([] as Keikutsertaan[]),
      this.db.select({ id: findings.id, code: findings.code }).from(findings).where(and(eq(findings.companyId, companyId), eq(findings.waveId, waveId))),
    ]);
    const empIds = [...new Set(progs.map((p) => p.ownerEmployeeId).filter((x): x is string => !!x))];
    const userIds = [...new Set(progs.flatMap((p) => [p.createdBy, p.setBy, p.draftedBy]).filter((x): x is string => !!x))];
    const [emp, usr] = await Promise.all([
      empIds.length ? this.db.select({ id: employees.id, nama: employees.name, posisi: employees.position }).from(employees).where(and(eq(employees.companyId, companyId), inArray(employees.id, empIds))) : Promise.resolve([]),
      userIds.length ? this.db.select({ id: users.id, nama: users.name }).from(users).where(inArray(users.id, userIds)) : Promise.resolve([]),
    ]);
    return {
      divisi: unitRows.filter((u) => u.kind === 'division'),
      unit: new Map(unitRows.map((u) => [u.id, u.nama])),
      progs,
      part,
      kodeTemuan: new Map(findingRows.map((f) => [f.id, f.code])),
      idTemuan: new Map(findingRows.map((f) => [f.code, f.id])),
      emp: new Map(emp.map((e) => [e.id, e])),
      usr: new Map(usr.map((u) => [u.id, u.nama])),
    };
  }

  private bisaPerbarui(ctx: UserCtx, p: Program) {
    if (p.isDraft) return false;
    if (ctx.employeeId && p.ownerEmployeeId === ctx.employeeId) return true;
    if (ctx.role === 'unit_head' && p.level === 'divisi' && p.unitId === ctx.unitId) return true;
    if (ctx.role === 'management' && p.level === 'organisasi') return true;
    return false;
  }

  private baris(ctx: UserCtx, p: Program, k: Awaited<ReturnType<ProgramService['konteks']>>, temuan: Map<string, TemuanTerbit>, opts: { semuaKeikutsertaan: boolean }) {
    const st = statusTampil(p);
    const kode = p.findingId ? (k.kodeTemuan.get(p.findingId) ?? null) : null;
    const t = kode ? temuan.get(kode) : undefined;
    const e = p.ownerEmployeeId ? k.emp.get(p.ownerEmployeeId) : undefined;
    const part = k.part.filter((x) => x.programId === p.id && (opts.semuaKeikutsertaan || x.unitId === ctx.unitId));
    const urutDiv = k.divisi.map((d) => d.id);
    part.sort((a, b) => urutDiv.indexOf(a.unitId) - urutDiv.indexOf(b.unitId));
    const tgl = (d: Date | null) => (d ? tglPanjang(wibIso(d)) : '');
    const meta = p.isDraft
      ? `Disusun ${k.usr.get(p.draftedBy ?? '') ?? 'tim analis'} · ${tgl(p.draftedAt)}`
      : p.level === 'organisasi'
        ? `Ditetapkan ${k.usr.get(p.setBy ?? '') ?? 'manajemen'}${p.draftedBy ? ' dari draf tim analis' : ''} · ${tgl(p.setAt)}${p.suggestionKey ? ` · dari bank saran ${kode ?? p.suggestionKey}` : ''}`
        : `Dibuat ${k.usr.get(p.createdBy ?? '') ?? 'kepala divisi'} · ${tgl(p.createdAt)}`;
    return {
      id: p.id,
      jenis: p.level,
      unitId: p.unitId,
      divisiPemilik: p.unitId ? (k.unit.get(p.unitId) ?? null) : null,
      temuan: kode ? { kode, judul: t?.judul ?? '', dugaan: t?.dugaan ?? false } : null,
      saran: p.suggestionKey,
      nama: p.name,
      rencana: p.plan,
      target: p.target,
      pj: e ? { nama: e.nama, jabatan: e.posisi } : { nama: p.ownerText ?? 'Belum ditentukan', jabatan: p.level === 'divisi' && p.unitId ? `Divisi ${k.unit.get(p.unitId) ?? ''}` : p.isDraft ? 'diisi manajemen' : '' },
      pjEmployeeId: p.ownerEmployeeId,
      tenggat: p.dueDate,
      status: p.status,
      statusTampil: st.status,
      statusLabel: LABEL_STATUS_PROGRAM[st.status],
      terlambatHari: st.terlambatHari,
      persen: p.status === 'selesai' ? 100 : (p.progressPct ?? 0),
      kemajuan: p.progressText ?? (p.isDraft ? '' : 'Belum ada pembaruan'),
      draf: p.isDraft,
      meta,
      keikutsertaan: part.map((x) => ({
        unitId: x.unitId,
        divisi: k.unit.get(x.unitId) ?? '—',
        status: x.status,
        label: LABEL_KEIKUTSERTAAN[x.status],
        alasan: x.status === 'tidak_ikut' ? x.reason : null,
        dijawab: x.answeredAt,
        diingatkan: x.remindedAt,
      })),
      bisaPerbarui: this.bisaPerbarui(ctx, p),
    };
  }

  /** Daftar untuk manajemen, tim analis (termasuk draf), HR manager (baca, tanpa draf). */
  async daftar(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const { w, v, s } = await this.dasar(companyId);
    const k = await this.konteks(companyId, w.id);
    const temuanList = s?.pembaca.management.temuan ?? [];
    const temuan = new Map(temuanList.map((t) => [t.kode, t]));
    const lihatDraf = ctx.role === 'management' || ctx.role === 'analyst';
    const progs = k.progs.filter((p) => lihatDraf || !p.isDraft);
    const dipakai = new Set(k.progs.filter((p) => p.level === 'organisasi' && !p.isDraft && p.suggestionKey).map((p) => p.suggestionKey!));
    const pjPilihan = ctx.role === 'management' || ctx.role === 'analyst' ? await this.pilihanPj(companyId) : [];
    return {
      keadaan: v ? ('siap' as const) : ('belum_terbit' as const),
      kalimat: v ? null : KALIMAT_BELUM_TERBIT,
      sekarang: new Date(),
      hariIni: hariIni(),
      versi: v ? { nomor: v.version, terbitPada: v.publishedAt } : null,
      peran: ctx.role,
      divisi: k.divisi.map((d) => ({ id: d.id, nama: d.nama })),
      program: progs.map((p) => this.baris(ctx, p, k, temuan, { semuaKeikutsertaan: true })),
      temuan:
        ctx.role === 'management' || ctx.role === 'analyst'
          ? temuanList.map((t) => ({
              kode: t.kode,
              judul: t.judul,
              keyakinan: t.labelKeyakinan,
              dugaan: t.dugaan,
              angka: t.apa,
              saran: t.saran.map((x) => ({ ...x, dipakai: dipakai.has(x.kunci), divisiId: (x.divisi ?? []).map((n) => k.divisi.find((d) => d.nama === n)?.id).filter(Boolean) })),
            }))
          : temuanList.map((t) => ({ kode: t.kode, judul: t.judul, keyakinan: t.labelKeyakinan, dugaan: t.dugaan, angka: '', saran: [] })),
      pjPilihan,
    };
  }

  /** Penanggung jawab program organisasi: pemegang jabatan (kepala divisi, manajemen, HR manager) dari data pegawai. */
  private async pilihanPj(companyId: string) {
    const div = await this.db.select({ head: units.headEmployeeId }).from(units).where(and(eq(units.companyId, companyId), eq(units.kind, 'division')));
    const [man, hr] = await Promise.all([penggunaPeran(this.db, companyId, 'management'), this.hrPegawai(companyId)]);
    const ids = [...new Set([...man.map((m) => m.employeeId), ...div.map((d) => d.head), ...hr].filter((x): x is string => !!x))];
    if (!ids.length) return [];
    const rows = await this.db.select({ id: employees.id, nama: employees.name, jabatan: employees.position }).from(employees).where(and(eq(employees.companyId, companyId), inArray(employees.id, ids)));
    const urut = (id: string) => (man.some((m) => m.employeeId === id) ? 0 : div.some((d) => d.head === id) ? 1 : 2);
    return rows.sort((a, b) => urut(a.id) - urut(b.id) || a.nama.localeCompare(b.nama, 'id-ID'));
  }

  private async hrPegawai(companyId: string) {
    const rows = await this.db
      .select({ e: userRoles.employeeId })
      .from(userRoles)
      .where(and(eq(userRoles.companyId, companyId), eq(userRoles.role, 'hr_manager'), isNull(userRoles.deactivatedAt)));
    return rows.map((r) => r.e);
  }

  // ------------------------------------------------------------------ manajemen / tim analis

  private async validasiOrg(companyId: string, s: NonNullable<ReturnType<typeof salinan>>, dto: ProgramDto, wajibLengkap: boolean) {
    const fields: Record<string, string> = {};
    const t = s.pembaca.management.temuan.find((x) => x.kode === dto.temuan);
    if (!t) fields.temuan = 'Pilih temuan dasar.';
    const saran = t && dto.saran ? t.saran.find((x) => x.kunci === dto.saran) : undefined;
    if (dto.saran && t && !saran) fields.saran = 'Pilih saran dari bank saran temuan ini.';
    if (wajibLengkap && !dto.pjEmployeeId) fields.pjEmployeeId = 'Pilih penanggung jawab.';
    if (wajibLengkap && !dto.tenggat) fields.tenggat = 'Isi tenggat program.';
    if (dto.pjEmployeeId) {
      const ok = (await this.pilihanPj(companyId)).some((p) => p.id === dto.pjEmployeeId);
      if (!ok) fields.pjEmployeeId = 'Pilih penanggung jawab dari daftar.';
    }
    const div = await this.db.select({ id: units.id, nama: units.name }).from(units).where(and(eq(units.companyId, companyId), eq(units.kind, 'division')));
    const divisi = [...new Set(dto.divisi)].filter((id) => div.some((d) => d.id === id));
    if (!divisi.length) fields.divisi = 'Pilih minimal satu divisi.';
    if (Object.keys(fields).length) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields });
    return { t: t!, divisi, div };
  }

  /** Manajemen: tetapkan dan bagikan. Tim analis: kirim draf ke manajemen. */
  async buat(ctx: UserCtx, dto: ProgramDto) {
    const companyId = ctx.companyId!;
    const { w, s } = await this.dasar(companyId);
    if (!s) throw conflict('belum_terbit', 'Program tindak lanjut baru bisa disusun setelah hasil terbit.');
    const draf = ctx.role === 'analyst';
    const { t, divisi, div } = await this.validasiOrg(companyId, s, dto, !draf);
    const [f] = await this.db.select({ id: findings.id }).from(findings).where(and(eq(findings.companyId, companyId), eq(findings.waveId, w.id), eq(findings.code, t.kode))).limit(1);
    const now = new Date();
    const [p] = await this.db
      .insert(followUpPrograms)
      .values({
        companyId,
        waveId: w.id,
        level: 'organisasi',
        findingId: f?.id ?? null,
        suggestionKey: dto.saran ?? null,
        name: dto.nama,
        target: dto.target,
        ownerEmployeeId: dto.pjEmployeeId ?? null,
        dueDate: dto.tenggat ?? null,
        status: 'rencana',
        isDraft: draf,
        draftedBy: draf ? ctx.userId : null,
        draftedAt: draf ? now : null,
        setBy: draf ? null : ctx.userId,
        setAt: draf ? null : now,
        createdBy: ctx.userId,
      })
      .returning();
    await this.simpanKeikutsertaan(companyId, p, divisi);
    if (draf) {
      await this.audit.log(ctx, 'kirim_draf_program', { type: 'follow_up_program', id: p.id, new: { nama: p.name, temuan: t.kode, saran: dto.saran ?? null } });
      const company = await this.waves.company(companyId);
      for (const m of await penggunaPeran(this.db, companyId, 'management'))
        await kirimEmail(this.mail, companyId, m, `Draf program tindak lanjut menunggu Anda tetapkan`, [`Tim analis ${company.name} menyusun draf program tindak lanjut "${p.name}". Draf ini belum terlihat oleh kepala divisi.`, 'Tinjau, ubah bila perlu, lalu tetapkan di aplikasi.'], '/program', 'Tinjau draf');
    } else {
      await this.audit.log(ctx, 'tetapkan_program', { type: 'follow_up_program', id: p.id, new: { nama: p.name, temuan: t.kode, saran: dto.saran ?? null, divisi: divisi.map((d) => div.find((x) => x.id === d)?.nama), tenggat: p.dueDate } });
      await this.beriTahuDibagikan(ctx, p, divisi);
    }
    return { id: p.id, draf };
  }

  /** Manajemen menetapkan draf tim analis (boleh diubah dulu). */
  async tetapkanDraf(ctx: UserCtx, id: string, dto: ProgramDto) {
    const companyId = ctx.companyId!;
    const { w, s } = await this.dasar(companyId);
    if (!s) throw conflict('belum_terbit', 'Program tindak lanjut baru bisa ditetapkan setelah hasil terbit.');
    const p = await this.satu(companyId, w.id, id);
    if (!p.isDraft) throw conflict('sudah_ditetapkan', 'Program ini sudah ditetapkan.');
    const { t, divisi } = await this.validasiOrg(companyId, s, dto, true);
    const [f] = await this.db.select({ id: findings.id }).from(findings).where(and(eq(findings.companyId, companyId), eq(findings.waveId, w.id), eq(findings.code, t.kode))).limit(1);
    const now = new Date();
    const [baru] = await this.db
      .update(followUpPrograms)
      .set({ findingId: f?.id ?? null, suggestionKey: dto.saran ?? null, name: dto.nama, target: dto.target, ownerEmployeeId: dto.pjEmployeeId ?? null, dueDate: dto.tenggat ?? null, isDraft: false, setBy: ctx.userId, setAt: now, updatedAt: now })
      .where(and(eq(followUpPrograms.id, p.id), eq(followUpPrograms.companyId, companyId)))
      .returning();
    await this.db.delete(followUpProgramUnits).where(and(eq(followUpProgramUnits.programId, p.id), eq(followUpProgramUnits.companyId, companyId)));
    await this.simpanKeikutsertaan(companyId, baru, divisi);
    await this.audit.log(ctx, 'tetapkan_program', { type: 'follow_up_program', id: p.id, old: { nama: p.name, draf: true }, new: { nama: baru.name, temuan: t.kode, dariDraf: true, tenggat: baru.dueDate } });
    await this.beriTahuDibagikan(ctx, baru, divisi);
    return { id: p.id, draf: false };
  }

  /** Divisi penanggung jawab = penyelenggara; divisi lain menunggu jawaban. */
  private async simpanKeikutsertaan(companyId: string, p: Program, divisi: string[]) {
    let divPj: string | null = null;
    if (p.ownerEmployeeId) {
      const [e] = await this.db.select({ d: employees.divisionId }).from(employees).where(and(eq(employees.id, p.ownerEmployeeId), eq(employees.companyId, companyId))).limit(1);
      divPj = e?.d ?? null;
    }
    if (!divisi.length) return;
    await this.db.insert(followUpProgramUnits).values(
      divisi.map((unitId) => ({ programId: p.id, companyId, unitId, status: (unitId === divPj && !p.isDraft ? 'penyelenggara' : 'belum_menjawab') as Keikutsertaan['status'], answeredAt: unitId === divPj && !p.isDraft ? new Date() : null })),
    );
  }

  private async beriTahuDibagikan(ctx: UserCtx, p: Program, divisi: string[]) {
    const companyId = ctx.companyId!;
    const company = await this.waves.company(companyId);
    const kepala = await penggunaPeran(this.db, companyId, 'unit_head', divisi);
    const nama = new Map((await this.db.select({ id: units.id, nama: units.name }).from(units).where(eq(units.companyId, companyId))).map((u) => [u.id, u.nama]));
    const sudah = new Set<string>();
    for (const k of kepala) {
      if (sudah.has(k.userId)) continue;
      sudah.add(k.userId);
      await kirimEmail(
        this.mail,
        companyId,
        k,
        `Program tindak lanjut dibagikan ke Divisi ${nama.get(k.unitId ?? '') ?? ''}`.trim(),
        [`Manajemen ${company.name} menetapkan program tindak lanjut "${p.name}" dan membagikannya ke divisi Anda.`, 'Buka aplikasi untuk memilih ikut, atau tidak ikut dengan alasan.', 'Program ini untuk pengembangan kerja sama, bukan penilaian kinerja.'],
        '/unit/program',
        'Buka program tindak lanjut',
      );
    }
    if (p.ownerEmployeeId) {
      const pj = await this.penggunaPegawai(companyId, p.ownerEmployeeId);
      if (pj && !sudah.has(pj.userId))
        await kirimEmail(this.mail, companyId, pj, `Anda penanggung jawab program tindak lanjut`, [`Manajemen ${company.name} menunjuk Anda sebagai penanggung jawab program "${p.name}".`, 'Perbarui kemajuannya di aplikasi. Target dinilai pada ukur ulang.'], pj.unitHead ? '/unit/program' : '/program', 'Buka program tindak lanjut');
    }
  }

  private async penggunaPegawai(companyId: string, employeeId: string) {
    const [kepala] = (await penggunaPeran(this.db, companyId, 'unit_head')).filter((x) => x.employeeId === employeeId);
    if (kepala) return { ...kepala, unitHead: true };
    const [man] = (await penggunaPeran(this.db, companyId, 'management')).filter((x) => x.employeeId === employeeId);
    return man ? { ...man, unitHead: false } : null;
  }

  async ingatkan(ctx: UserCtx, id: string) {
    const companyId = ctx.companyId!;
    const { w } = await this.dasar(companyId);
    const p = await this.satu(companyId, w.id, id);
    if (p.isDraft || p.level !== 'organisasi') throw conflict('bukan_program_organisasi', 'Hanya program organisasi yang sudah ditetapkan yang bisa diingatkan.');
    let belum = (await this.db.select().from(followUpProgramUnits).where(and(eq(followUpProgramUnits.programId, p.id), eq(followUpProgramUnits.companyId, companyId)))).filter((x) => x.status === 'belum_menjawab');
    if (!belum.length) throw conflict('semua_menjawab', 'Semua divisi sudah menjawab.');
    // Batas penyalahgunaan: satu pengingat per divisi per hari (WIB), sama dengan pengingat sifat kerja.
    const today = hariIni();
    const sudahHariIni = belum.filter((b) => b.remindedAt && wibDate(b.remindedAt) === today);
    if (sudahHariIni.length === belum.length) throw conflict('sudah_diingatkan', 'Pengingat sudah dikirim hari ini ke divisi yang belum menjawab. Kirim lagi besok bila perlu.');
    if (sudahHariIni.length) belum = belum.filter((b) => !sudahHariIni.includes(b));
    const kepala = await penggunaPeran(this.db, companyId, 'unit_head', belum.map((b) => b.unitId));
    const company = await this.waves.company(companyId);
    for (const k of kepala)
      await kirimEmail(this.mail, companyId, k, `Pengingat: program tindak lanjut menunggu jawaban divisi Anda`, [`Manajemen ${company.name} menunggu jawaban divisi Anda untuk program "${p.name}": ikut, atau tidak ikut dengan alasan.`], '/unit/program', 'Jawab tawaran program');
    const now = new Date();
    await this.db.update(followUpProgramUnits).set({ remindedAt: now }).where(and(eq(followUpProgramUnits.programId, p.id), eq(followUpProgramUnits.companyId, companyId), inArray(followUpProgramUnits.unitId, belum.map((b) => b.unitId))));
    await this.audit.log(ctx, 'ingatkan_program', { type: 'follow_up_program', id: p.id, new: { divisi: belum.length, email: kepala.length } });
    return { divisi: belum.length, email: kepala.length };
  }

  private async satu(companyId: string, waveId: string, id: string) {
    const [p] = await this.db.select().from(followUpPrograms).where(and(eq(followUpPrograms.id, id), eq(followUpPrograms.companyId, companyId), eq(followUpPrograms.waveId, waveId))).limit(1);
    if (!p) throw notFound('Program tidak ditemukan.');
    return p;
  }

  // ------------------------------------------------------------------ kepala divisi

  async untukKepala(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const unitId = ctx.unitId;
    if (!unitId) throw forbidden('Peran kepala divisi Anda belum terhubung ke divisi.');
    const { w, v, s } = await this.dasar(companyId);
    const k = await this.konteks(companyId, w.id);
    const milikDivisi = s?.pembaca.unit_head[unitId];
    const temuanDiv = milikDivisi?.temuan ?? [];
    const temuan = new Map([...(s?.pembaca.management.temuan ?? []), ...temuanDiv].map((t) => [t.kode, t]));
    const dibagikan = new Set(k.part.filter((x) => x.unitId === unitId).map((x) => x.programId));
    const tawaran = k.progs.filter((p) => p.level === 'organisasi' && !p.isDraft && (dibagikan.has(p.id) || (ctx.employeeId && p.ownerEmployeeId === ctx.employeeId)));
    const programDivisi = k.progs.filter((p) => p.level === 'divisi' && p.unitId === unitId);
    const divNama = k.unit.get(unitId) ?? '';
    return {
      keadaan: v ? ('siap' as const) : ('belum_terbit' as const),
      kalimat: v ? null : KALIMAT_BELUM_TERBIT,
      sekarang: new Date(),
      hariIni: hariIni(),
      versi: v ? { nomor: v.version, terbitPada: v.publishedAt } : null,
      divisi: { id: unitId, nama: divNama },
      tawaran: tawaran.map((p) => {
        const b = this.baris(ctx, p, k, temuan, { semuaKeikutsertaan: false });
        const milik = b.keikutsertaan.find((x) => x.unitId === unitId) ?? null;
        return { ...b, jawabanDivisi: milik, andaPj: !!ctx.employeeId && p.ownerEmployeeId === ctx.employeeId };
      }),
      programDivisi: programDivisi.map((p) => this.baris(ctx, p, k, temuan, { semuaKeikutsertaan: false })),
      temuanDivisi: temuanDiv.map((t) => ({ kode: t.kode, judul: t.judul })),
    };
  }

  async jawab(ctx: UserCtx, id: string, dto: { ikut: boolean; alasan?: string | null }) {
    const companyId = ctx.companyId!;
    const unitId = ctx.unitId;
    if (!unitId) throw forbidden('Peran kepala divisi Anda belum terhubung ke divisi.');
    const { w } = await this.dasar(companyId);
    const p = await this.satu(companyId, w.id, id);
    if (p.isDraft) throw notFound('Program tidak ditemukan.');
    const [row] = await this.db.select().from(followUpProgramUnits).where(and(eq(followUpProgramUnits.programId, p.id), eq(followUpProgramUnits.unitId, unitId), eq(followUpProgramUnits.companyId, companyId))).limit(1);
    if (!row) throw notFound('Program tidak ditemukan.');
    if (row.status !== 'belum_menjawab') throw conflict('sudah_dijawab', 'Divisi Anda sudah menjawab tawaran program ini.');
    const now = new Date();
    await this.db
      .update(followUpProgramUnits)
      .set({ status: dto.ikut ? 'ikut' : 'tidak_ikut', reason: dto.ikut ? null : (dto.alasan ?? null), answeredBy: ctx.userId, answeredAt: now })
      .where(and(eq(followUpProgramUnits.programId, p.id), eq(followUpProgramUnits.unitId, unitId)));
    await this.audit.log(ctx, dto.ikut ? 'ikut_program' : 'tidak_ikut_program', { type: 'follow_up_program', id: p.id, new: dto.ikut ? { unitId } : { unitId, alasan: dto.alasan } });
    return { status: dto.ikut ? 'ikut' : 'tidak_ikut' };
  }

  async buatDivisi(ctx: UserCtx, dto: ProgramDivisiDto) {
    const companyId = ctx.companyId!;
    const unitId = ctx.unitId;
    if (!unitId) throw forbidden('Peran kepala divisi Anda belum terhubung ke divisi.');
    const { w, s } = await this.dasar(companyId);
    if (!s) throw conflict('belum_terbit', 'Program divisi baru bisa dibuat setelah hasil terbit.');
    let findingId: string | null = null;
    if (dto.temuan !== 'DIV') {
      const ok = (s.pembaca.unit_head[unitId]?.temuan ?? []).some((t) => t.kode === dto.temuan);
      if (!ok) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { temuan: 'Pilih temuan yang terlihat di hasil divisi Anda.' } });
      const [f] = await this.db.select({ id: findings.id }).from(findings).where(and(eq(findings.companyId, companyId), eq(findings.waveId, w.id), eq(findings.code, dto.temuan))).limit(1);
      findingId = f?.id ?? null;
    }
    const [p] = await this.db
      .insert(followUpPrograms)
      .values({ companyId, waveId: w.id, level: 'divisi', unitId, findingId, name: dto.nama, plan: dto.rencana, target: dto.target, ownerText: dto.penanggungJawab, dueDate: dto.tenggat, status: 'rencana', createdBy: ctx.userId })
      .returning();
    await this.audit.log(ctx, 'buat_program_divisi', { type: 'follow_up_program', id: p.id, new: { nama: p.name, temuan: dto.temuan, tenggat: p.dueDate } });
    return { id: p.id };
  }

  // ------------------------------------------------------------------ kemajuan

  async kemajuan(ctx: UserCtx, id: string, dto: KemajuanDto) {
    const companyId = ctx.companyId!;
    const { w } = await this.dasar(companyId);
    const p = await this.satu(companyId, w.id, id);
    if (ctx.role === 'unit_head' && p.level === 'organisasi' && !(ctx.employeeId && p.ownerEmployeeId === ctx.employeeId)) throw notFound('Program tidak ditemukan.');
    if (ctx.role === 'unit_head' && p.level === 'divisi' && p.unitId !== ctx.unitId) throw notFound('Program tidak ditemukan.');
    if (!this.bisaPerbarui(ctx, p)) throw forbidden('Kemajuan diisi penanggung jawab program.');
    const ubahTenggat = !!dto.tenggat && dto.tenggat !== p.dueDate;
    if (ubahTenggat && (dto.alasan ?? '').trim().length < 10) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { alasan: 'Wajib bila tenggat diubah, minimal 10 karakter.' } });
    const persen = dto.status === 'selesai' ? 100 : dto.status === 'rencana' ? 0 : (dto.persen ?? p.progressPct ?? 0);
    const now = new Date();
    await this.db.insert(followUpUpdates).values({
      companyId,
      programId: p.id,
      status: dto.status,
      progressPct: persen,
      progressText: dto.kemajuan,
      kind: 'kemajuan',
      oldDueDate: ubahTenggat ? p.dueDate : null,
      newDueDate: ubahTenggat ? dto.tenggat : null,
      dueChangeReason: ubahTenggat ? dto.alasan : null,
      authorUserId: ctx.userId,
      authorRole: ctx.role,
    });
    await this.db
      .update(followUpPrograms)
      .set({ status: dto.status, progressPct: persen, progressText: dto.kemajuan, ...(ubahTenggat ? { dueDate: dto.tenggat } : {}), updatedAt: now })
      .where(and(eq(followUpPrograms.id, p.id), eq(followUpPrograms.companyId, companyId)));
    await this.audit.log(ctx, 'perbarui_kemajuan', { type: 'follow_up_program', id: p.id, old: { status: p.status, persen: p.progressPct }, new: { status: dto.status, persen, kemajuan: dto.kemajuan } });
    if (ubahTenggat) await this.audit.log(ctx, 'ubah_tenggat', { type: 'follow_up_program', id: p.id, old: { tenggat: p.dueDate }, new: { tenggat: dto.tenggat, alasan: dto.alasan } });
    return { status: dto.status, persen, tenggat: ubahTenggat ? dto.tenggat : p.dueDate };
  }
}

/** Tanggal WIB YYYY-MM-DD dari instan (tampilan meta). */
function wibIso(d: Date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(d);
}
