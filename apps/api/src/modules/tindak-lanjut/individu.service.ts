/**
 * E14 · Catatan tindak lanjut individu (US-44), keputusan PO 29 Des 2026.
 * - Dibuat dan dikelola HR manager (wajib kode email 60 menit), HANYA untuk peserta yang menyetujui akses HR manager.
 * - Rencana dan komentar kemajuan disimpan terenkripsi (enkripsi.ts); teks asli tidak pernah ada di kolom.
 * - Dibagikan ke atasan langsung (kepala divisi pegawai itu yang berakun), bawaan menyala; HR bisa mematikan per catatan.
 *   Atasan melihat jenis, rencana, penanggung jawab, tenggat, status, dan ikut memperbarui kemajuan; tanpa data jaringan.
 * - Tidak untuk manajemen, tim analis, admin, atau peserta. Tidak bisa diunduh.
 * - Setiap pembukaan dan penyimpanan tercatat di riwayat akses (E12): buka_catatan / simpan_catatan.
 *   Keputusan PO 31 Des: kepala divisi yang membuka tindak lanjut anggota tim dicatat sebagai jenis tersendiri
 *   'buka_tindak_lanjut' ("Membuka tindak lanjut individu"), paling banyak sekali sehari per orang.
 */
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { DB, type Db } from '../../common/db.module';
import { AuditService } from '../../common/audit.service';
import { MailService } from '../../common/mail.service';
import { RiwayatAksesService } from '../../common/riwayat-akses.service';
import { WaveService } from '../../common/wave.service';
import { conflict, forbidden, notFound } from '../../common/errors';
import type { UserCtx } from '../../common/auth/context';
import { employees, followUpUpdates, individualFollowUps, units, users, type JenisTindakLanjutIndividu, type StatusTindakLanjut } from '../../db/schema';
import { versiBerlaku } from '../analisis/terbit.service';
import { atasanLangsung, persetujuanHr } from '../data-identitas/peserta-hr';
import { LABEL_JENIS_INDIVIDU, LABEL_STATUS_INDIVIDU, kirimEmail } from './bersama';
import { dekripsiCatatan, enkripsiCatatan } from './enkripsi';

type Catatan = typeof individualFollowUps.$inferSelect;

export type TambahDto = { employeeId: string; jenis: JenisTindakLanjutIndividu; rencana: string; penanggungJawab: string; tenggat: string; bagikanAtasan: boolean };
export type UbahDto = { status?: StatusTindakLanjut; bagikanAtasan?: boolean; kemajuan?: string | null; rencana?: string; penanggungJawab?: string; tenggat?: string };

@Injectable()
export class IndividuService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly waves: WaveService,
    private readonly riwayat: RiwayatAksesService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
  ) {}

  private async dasar(companyId: string) {
    const w = await this.waves.untukAnalisis(companyId);
    const p = await persetujuanHr(this.db, companyId, w.id);
    return { w, p };
  }

  private async pegawai(companyId: string, ids: string[]) {
    if (!ids.length) return new Map<string, { id: string; nama: string; kode: string; divisiId: string | null; divisi: string }>();
    const rows = await this.db
      .select({ id: employees.id, nama: employees.name, kode: employees.code, divisiId: employees.divisionId, divisi: units.name })
      .from(employees)
      .leftJoin(units, eq(units.id, employees.divisionId))
      .where(and(eq(employees.companyId, companyId), inArray(employees.id, ids)));
    return new Map(rows.map((r) => [r.id, { ...r, divisi: r.divisi ?? 'Tanpa divisi' }]));
  }

  private async riwayatKemajuan(companyId: string, ids: string[]) {
    if (!ids.length) return new Map<string, { oleh: string; peran: string; waktu: Date; status: string | null; teks: string }[]>();
    const rows = await this.db
      .select({ id: followUpUpdates.individualId, status: followUpUpdates.status, enc: followUpUpdates.textEnc, waktu: followUpUpdates.createdAt, peran: followUpUpdates.authorRole, oleh: users.name })
      .from(followUpUpdates)
      .leftJoin(users, eq(users.id, followUpUpdates.authorUserId))
      .where(and(eq(followUpUpdates.companyId, companyId), inArray(followUpUpdates.individualId, ids)))
      .orderBy(asc(followUpUpdates.createdAt));
    const m = new Map<string, { oleh: string; peran: string; waktu: Date; status: string | null; teks: string }[]>();
    for (const r of rows) {
      if (!r.id) continue;
      m.set(r.id, [
        ...(m.get(r.id) ?? []),
        { oleh: r.oleh ?? '—', peran: r.peran === 'unit_head' ? 'Atasan langsung' : 'HR manager', waktu: r.waktu, status: r.status ? LABEL_STATUS_INDIVIDU[r.status] : null, teks: dekripsiCatatan(r.enc) },
      ]);
    }
    return m;
  }

  private bentuk(c: Catatan, e: { nama: string; kode: string; divisi: string } | undefined, kemajuan: { oleh: string; peran: string; waktu: Date; status: string | null; teks: string }[], tambahan: Record<string, unknown> = {}) {
    return {
      id: c.id,
      kode: e?.kode ?? '—',
      divisi: e?.divisi ?? '—',
      jenis: c.kind,
      jenisLabel: LABEL_JENIS_INDIVIDU[c.kind],
      rencana: dekripsiCatatan(c.planEnc),
      penanggungJawab: c.ownerText ?? '',
      tenggat: c.dueDate,
      status: c.status,
      statusLabel: LABEL_STATUS_INDIVIDU[c.status],
      kemajuan,
      dibuat: c.createdAt,
      diubah: c.updatedAt,
      ...tambahan,
    };
  }

  // ------------------------------------------------------------------ HR manager

  async daftarHr(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const { w, p } = await this.dasar(companyId);
    const v = await versiBerlaku(this.db, companyId, w.id);
    const rows = (
      await this.db.select().from(individualFollowUps).where(and(eq(individualFollowUps.companyId, companyId), eq(individualFollowUps.waveId, w.id))).orderBy(asc(individualFollowUps.createdAt))
    ).filter((c) => p.boleh.has(c.employeeId));
    const emp = await this.pegawai(companyId, [...new Set(rows.map((r) => r.employeeId))]);
    const kem = await this.riwayatKemajuan(companyId, rows.map((r) => r.id));
    const atasan = new Map<string, string | null>();
    for (const id of new Set(rows.map((r) => r.employeeId))) atasan.set(id, (await atasanLangsung(this.db, companyId, id))?.nama ?? null);
    await this.riwayat.catat(ctx, {
      jenis: 'buka_catatan',
      waveId: w.id,
      objek: 'catatan:daftar',
      kejadian: 'Membuka daftar tindak lanjut individu',
      lingkup: `Seluruh perusahaan · ${rows.length} catatan · kode peserta tanpa nama`,
    });
    await this.audit.log(ctx, 'buka_tindak_lanjut_individu', { type: 'wave', id: w.id, new: { jumlah: rows.length } });
    return {
      sekarang: new Date(),
      versi: v ? { nomor: v.version, terbitPada: v.publishedAt } : null,
      persetujuan: { terdampak: p.terdampak, setuju: p.setuju },
      catatan: rows.map((c) => this.bentuk(c, emp.get(c.employeeId), kem.get(c.id) ?? [], { bagikanAtasan: c.shareWithSupervisor, atasan: atasan.get(c.employeeId) ?? null })),
    };
  }

  private async pastikanBoleh(companyId: string, waveId: string, employeeId: string) {
    const { p } = await this.dasar(companyId);
    const rid = p.boleh.get(employeeId);
    if (!rid) throw forbidden('Catatan tindak lanjut individu hanya untuk peserta yang menyetujui akses HR manager.');
    return rid;
  }

  async tambah(ctx: UserCtx, dto: TambahDto) {
    const companyId = ctx.companyId!;
    const w = await this.waves.untukAnalisis(companyId);
    if (!(await versiBerlaku(this.db, companyId, w.id))) throw conflict('belum_terbit', 'Tindak lanjut individu baru bisa dicatat setelah hasil terbit.');
    const [e] = await this.db.select({ id: employees.id }).from(employees).where(and(eq(employees.id, dto.employeeId), eq(employees.companyId, companyId))).limit(1);
    if (!e) throw notFound('Peserta tidak ditemukan.');
    const respondentId = await this.pastikanBoleh(companyId, w.id, dto.employeeId);
    const atasan = await atasanLangsung(this.db, companyId, dto.employeeId);
    const sesi = await this.riwayat.sesiAktif(ctx);
    const [c] = await this.db
      .insert(individualFollowUps)
      .values({
        companyId,
        waveId: w.id,
        employeeId: dto.employeeId,
        respondentId,
        kind: dto.jenis,
        planEnc: enkripsiCatatan(dto.rencana),
        ownerText: dto.penanggungJawab,
        dueDate: dto.tenggat,
        status: 'rencana',
        shareWithSupervisor: dto.bagikanAtasan,
        supervisorUserId: dto.bagikanAtasan ? (atasan?.userId ?? null) : null,
        createdBy: ctx.userId,
      })
      .returning();
    const emp = (await this.pegawai(companyId, [dto.employeeId])).get(dto.employeeId);
    await this.riwayat.catat(ctx, {
      jenis: 'simpan_catatan',
      sesiId: sesi?.role === 'hr_manager' ? sesi.id : null,
      waveId: w.id,
      objek: `catatan:${c.id}`,
      kejadian: 'Menyimpan catatan tindak lanjut individu',
      lingkup: `${emp?.divisi ?? '—'} · 1 orang`,
      rincian: { Jenis: LABEL_JENIS_INDIVIDU[dto.jenis], 'Dibagikan ke atasan langsung': dto.bagikanAtasan && atasan ? 'Ya' : 'Tidak' },
    });
    await this.audit.log(ctx, 'tambah_tindak_lanjut_individu', { type: 'individual_follow_up', id: c.id, new: { jenis: dto.jenis, tenggat: dto.tenggat, dibagikanAtasan: dto.bagikanAtasan && !!atasan } });
    if (dto.bagikanAtasan && atasan) await this.beriTahuAtasan(companyId, atasan);
    return { id: c.id, dibagikanKe: dto.bagikanAtasan && atasan ? atasan.nama : null, tanpaAtasan: !atasan };
  }

  async ubahHr(ctx: UserCtx, id: string, dto: UbahDto) {
    const companyId = ctx.companyId!;
    const w = await this.waves.untukAnalisis(companyId);
    const [c] = await this.db.select().from(individualFollowUps).where(and(eq(individualFollowUps.id, id), eq(individualFollowUps.companyId, companyId), eq(individualFollowUps.waveId, w.id))).limit(1);
    if (!c) throw notFound('Catatan tidak ditemukan.');
    await this.pastikanBoleh(companyId, w.id, c.employeeId);
    const atasan = await atasanLangsung(this.db, companyId, c.employeeId);
    const bagikan = dto.bagikanAtasan ?? c.shareWithSupervisor;
    const now = new Date();
    await this.db
      .update(individualFollowUps)
      .set({
        ...(dto.status ? { status: dto.status } : {}),
        ...(dto.rencana ? { planEnc: enkripsiCatatan(dto.rencana) } : {}),
        ...(dto.penanggungJawab ? { ownerText: dto.penanggungJawab } : {}),
        ...(dto.tenggat ? { dueDate: dto.tenggat } : {}),
        shareWithSupervisor: bagikan,
        supervisorUserId: bagikan ? (atasan?.userId ?? null) : null,
        updatedAt: now,
      })
      .where(and(eq(individualFollowUps.id, c.id), eq(individualFollowUps.companyId, companyId)));
    if (dto.status || dto.kemajuan)
      await this.db.insert(followUpUpdates).values({ companyId, individualId: c.id, status: dto.status ?? c.status, textEnc: dto.kemajuan ? enkripsiCatatan(dto.kemajuan) : null, kind: dto.kemajuan ? 'komentar' : 'kemajuan', authorUserId: ctx.userId, authorRole: ctx.role });
    const emp = (await this.pegawai(companyId, [c.employeeId])).get(c.employeeId);
    await this.riwayat.catat(ctx, {
      jenis: 'simpan_catatan',
      waveId: w.id,
      objek: `catatan:${c.id}`,
      kejadian: 'Memperbarui catatan tindak lanjut individu',
      lingkup: `${emp?.divisi ?? '—'} · 1 orang`,
      rincian: { 'Dibagikan ke atasan langsung': bagikan && atasan ? 'Ya' : 'Tidak' },
    });
    await this.audit.log(ctx, 'ubah_tindak_lanjut_individu', {
      type: 'individual_follow_up',
      id: c.id,
      old: { status: c.status, dibagikanAtasan: c.shareWithSupervisor, tenggat: c.dueDate },
      new: { status: dto.status ?? c.status, dibagikanAtasan: bagikan, tenggat: dto.tenggat ?? c.dueDate },
    });
    if (bagikan && !c.shareWithSupervisor && atasan) await this.beriTahuAtasan(companyId, atasan);
    return { id: c.id, bagikanAtasan: bagikan, atasan: atasan?.nama ?? null };
  }

  private async beriTahuAtasan(companyId: string, atasan: { nama: string; email: string }) {
    const company = await this.waves.company(companyId);
    await kirimEmail(
      this.mail,
      companyId,
      atasan,
      'Tindak lanjut anggota tim dibagikan kepada Anda',
      [
        `HR manager ${company.name} membagikan satu rencana tindak lanjut untuk anggota tim Anda. Isinya bisa dibaca di aplikasi, bagian "Tindak lanjut anggota tim".`,
        'Rencana ini untuk pengembangan, bukan penilaian kinerja. Mohon tidak meneruskannya.',
      ],
      '/unit/program',
      'Buka tindak lanjut anggota tim',
    );
  }

  // ------------------------------------------------------------------ atasan langsung (kepala divisi)

  /** Catatan yang dibagikan ke kepala divisi ini: pegawai divisinya (bukan dirinya), berbagi menyala, peserta masih menyetujui. */
  private async milikAtasan(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const unitId = ctx.unitId;
    if (!unitId) return { w: await this.waves.untukAnalisis(companyId), rows: [] as Catatan[], emp: await this.pegawai(companyId, []) };
    const { w, p } = await this.dasar(companyId);
    const all = await this.db
      .select()
      .from(individualFollowUps)
      .where(and(eq(individualFollowUps.companyId, companyId), eq(individualFollowUps.waveId, w.id), eq(individualFollowUps.shareWithSupervisor, true)))
      .orderBy(asc(individualFollowUps.createdAt));
    const emp = await this.pegawai(companyId, [...new Set(all.map((r) => r.employeeId))]);
    const rows = all.filter((c) => p.boleh.has(c.employeeId) && c.employeeId !== ctx.employeeId && emp.get(c.employeeId)?.divisiId === unitId);
    return { w, rows, emp };
  }

  async daftarAtasan(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const { w, rows, emp } = await this.milikAtasan(ctx);
    const kem = await this.riwayatKemajuan(companyId, rows.map((r) => r.id));
    if (rows.length) {
      await this.riwayat.catatSekaliSehari(ctx, {
        jenis: 'buka_tindak_lanjut',
        waveId: w.id,
        objek: 'catatan:anggota_tim',
        kejadian: 'Membuka tindak lanjut anggota tim (atasan langsung)',
        lingkup: `${emp.get(rows[0].employeeId)?.divisi ?? '—'} · ${rows.length} catatan`,
      });
    }
    return { catatan: rows.map((c) => this.bentuk(c, emp.get(c.employeeId), kem.get(c.id) ?? [], { nama: emp.get(c.employeeId)?.nama ?? '—' })) };
  }

  async ubahAtasan(ctx: UserCtx, id: string, dto: { status: StatusTindakLanjut; kemajuan?: string | null }) {
    const companyId = ctx.companyId!;
    const { w, rows, emp } = await this.milikAtasan(ctx);
    const c = rows.find((r) => r.id === id);
    if (!c) throw notFound('Catatan tidak ditemukan.');
    await this.db.update(individualFollowUps).set({ status: dto.status, updatedAt: new Date() }).where(and(eq(individualFollowUps.id, c.id), eq(individualFollowUps.companyId, companyId)));
    await this.db.insert(followUpUpdates).values({ companyId, individualId: c.id, status: dto.status, textEnc: dto.kemajuan ? enkripsiCatatan(dto.kemajuan) : null, kind: dto.kemajuan ? 'komentar' : 'kemajuan', authorUserId: ctx.userId, authorRole: ctx.role });
    await this.riwayat.catat(ctx, {
      jenis: 'simpan_catatan',
      waveId: w.id,
      objek: `catatan:${c.id}`,
      kejadian: 'Memperbarui kemajuan tindak lanjut anggota tim (atasan langsung)',
      lingkup: `${emp.get(c.employeeId)?.divisi ?? '—'} · 1 orang`,
    });
    await this.audit.log(ctx, 'perbarui_tindak_lanjut_individu', { type: 'individual_follow_up', id: c.id, old: { status: c.status }, new: { status: dto.status } });
    return { id: c.id, status: dto.status };
  }
}
