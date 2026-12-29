/**
 * E3 Sifat kerja tim · tampilan tim analis. Per divisi: isian admin, jawaban kepala divisi (nama, waktu), isian/revisi analis,
 * status alur, dan label silo di jaringan Berbagi informasi dari hasil hitung terakhir.
 * "Isi sebagai analis" hanya untuk divisi yang belum dikonfirmasi kepala divisi saat ditutup; selain itu "Revisi".
 * Alasan wajib 10–300 karakter. Setiap perubahan tercatat, lalu label dihitung ulang otomatis (hitung_ulang_label, Sistem).
 * Layar ini tidak memuat jawaban survei.
 */
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { DB, type Db } from '../../common/db.module';
import { WaveService } from '../../common/wave.service';
import { AuditService } from '../../common/audit.service';
import { badRequest, notFound } from '../../common/errors';
import type { UserCtx } from '../../common/auth/context';
import { analysisResults, employees, findings, units, unitWorkNatures, users, type SifatKerja } from '../../db/schema';
import { AnalisisService } from './analisis.service';
import { sifatBerlaku } from './muat-data';
import { usulanSifatKerjaTriangulasi } from './triangulasi/laporan';

export type StatusAlur = 'dikonfirmasi' | 'dikoreksi_kepala' | 'belum_dikonfirmasi' | 'diisi_analis' | 'direvisi_analis';

/** Jaringan yang dipakai kolom label (papan: "Label di jaringan Berbagi informasi"). */
const JARINGAN_LABEL = 'informasi';

type LabelDivisi = { labelSilo: boolean; cara: number; kerapatanDalam: number | null; medianKerapatan: number | null; keLuar: number | null; medianKeLuar: number | null; lebihKeDalam: boolean; pusatInformasi: number | null };

@Injectable()
export class SifatKerjaService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly waves: WaveService,
    private readonly audit: AuditService,
    private readonly analisis: AnalisisService,
  ) {}

  private async label(companyId: string, waveId: string) {
    const run = await this.analisis.runSelesai(companyId, waveId);
    if (!run) return { run: null, jaringan: null as string | null, labelJaringan: null as string | null, label: new Map<string, LabelDivisi>() };
    const rows = await this.db
      .select({ unitId: analysisResults.scopeKey, network: analysisResults.network, metrics: analysisResults.metrics })
      .from(analysisResults)
      .where(and(eq(analysisResults.companyId, companyId), eq(analysisResults.runId, run.id), eq(analysisResults.scope, 'divisi')));
    const nets = [...new Set(rows.map((r) => r.network))].filter((n) => n !== 'respons' && n !== 'gabungan');
    const jaringan = nets.includes(JARINGAN_LABEL) ? JARINGAN_LABEL : (nets[0] ?? null);
    const [org] = jaringan
      ? await this.db
          .select({ metrics: analysisResults.metrics })
          .from(analysisResults)
          .where(and(eq(analysisResults.companyId, companyId), eq(analysisResults.runId, run.id), eq(analysisResults.scope, 'organisasi'), eq(analysisResults.network, jaringan)))
      : [];
    const om = (org?.metrics ?? {}) as { medianKerapatan?: number | null; medianKeLuar?: number | null; label?: string };
    const label = new Map<string, LabelDivisi>();
    for (const r of rows.filter((x) => x.network === jaringan)) {
      const m = r.metrics as {
        silo: { labelSilo: boolean; jumlahCara: number; kerapatanDalam: number | null; keLuarPerAnggota: number | null; lebihKeDalam: boolean };
        pusatInformasi: { memenuhiAturan: boolean; porsiSebutan: number | null };
      };
      label.set(r.unitId, {
        labelSilo: m.silo.labelSilo,
        cara: m.silo.jumlahCara,
        kerapatanDalam: m.silo.kerapatanDalam,
        keLuar: m.silo.keLuarPerAnggota,
        medianKerapatan: om.medianKerapatan ?? null,
        medianKeLuar: om.medianKeLuar ?? null,
        lebihKeDalam: m.silo.lebihKeDalam,
        pusatInformasi: m.pusatInformasi.memenuhiAturan ? m.pusatInformasi.porsiSebutan : null,
      });
    }
    return { run, jaringan, labelJaringan: om.label ?? jaringan, label };
  }

  async daftar(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const w = await this.waves.untukAnalisis(companyId);
    const gelombang = { nama: w.name, status: w.status, tutup: w.endsAt, ditutupPada: w.closedAt ?? (w.status === 'closed' ? w.endsAt : null), mulai: w.startsAt };
    if (w.status !== 'closed') return { keadaan: 'belum_ditutup' as const, gelombang };

    const kepalaUnit = alias(employees, 'kepala_unit');
    const kepalaJawab = alias(employees, 'kepala_jawab');
    const analis = alias(users, 'analis');
    const admin = alias(users, 'admin');
    const rows = await this.db
      .select({ u: units, kepala: kepalaUnit.name, s: unitWorkNatures, kepalaJawab: kepalaJawab.name, analis: analis.name, admin: admin.name })
      .from(units)
      .leftJoin(kepalaUnit, eq(kepalaUnit.id, units.headEmployeeId))
      .leftJoin(unitWorkNatures, and(eq(unitWorkNatures.unitId, units.id), eq(unitWorkNatures.waveId, w.id), eq(unitWorkNatures.companyId, companyId)))
      .leftJoin(kepalaJawab, eq(kepalaJawab.id, unitWorkNatures.headEmployeeId))
      .leftJoin(analis, eq(analis.id, unitWorkNatures.analystUserId))
      .leftJoin(admin, eq(admin.id, unitWorkNatures.adminSetBy))
      .where(and(eq(units.companyId, companyId), eq(units.kind, 'division')))
      .orderBy(asc(units.name));
    const lb = await this.label(companyId, w.id);
    // E13: usulan sistem dari data tambahan (uraian jabatan). Hanya usulan; keputusan tetap lewat Isi/Revisi di layar ini.
    const usulanData = await usulanSifatKerjaTriangulasi(this.db, companyId, w.id);

    const divisi = rows.map((r) => {
      const s = r.s;
      const b = sifatBerlaku(s ?? undefined);
      const status: StatusAlur = s?.analystValue
        ? s.analystKind === 'revisi'
          ? 'direvisi_analis'
          : 'diisi_analis'
        : s?.headValue
          ? s.headDecision === 'koreksi'
            ? 'dikoreksi_kepala'
            : 'dikonfirmasi'
          : 'belum_dikonfirmasi';
      const l = lb.label.get(r.u.id) ?? null;
      return {
        unitId: r.u.id,
        nama: r.u.name,
        kepala: r.kepala,
        admin: { nilai: s?.adminValue ?? 'tidak_tahu', oleh: r.admin, pada: s?.adminSetAt ?? null },
        kepalaDivisi: s?.headValue ? { keputusan: s.headDecision, nilai: s.headValue, alasan: s.headReason, nama: r.kepalaJawab ?? r.kepala, pada: s.headAnsweredAt } : null,
        analis: s?.analystValue ? { jenis: s.analystKind, nilai: s.analystValue, alasan: s.analystReason, oleh: r.analis, pada: s.analystAt } : null,
        berlaku: { nilai: b.nilai, sumber: b.sumber },
        status,
        bisaIsi: status === 'belum_dikonfirmasi',
        bisaRevisi: status !== 'belum_dikonfirmasi',
        label: l,
        usulanData: (usulanData.get(r.u.id) ?? []).map((x) => ({ nilai: x.nilai, ringkasan: x.ringkasan, berkas: x.berkas, sesuai: x.nilai === b.nilai })),
      };
    });
    const n = (st: StatusAlur) => divisi.filter((d) => d.status === st).length;
    return {
      keadaan: 'siap' as const,
      gelombang,
      run: lb.run ? { id: lb.run.id, selesaiPada: lb.run.finishedAt } : null,
      jaringanLabel: lb.jaringan ? { kunci: lb.jaringan, label: lb.labelJaringan } : null,
      kartu: {
        dikonfirmasi: divisi.filter((d) => !!d.kepalaDivisi).length,
        total: divisi.length,
        direvisi: n('direvisi_analis'),
        diisi: n('diisi_analis'),
        belum: n('belum_dikonfirmasi'),
      },
      lengkap: divisi.every((d) => d.berlaku.nilai !== 'tidak_tahu'),
      divisi,
    };
  }

  /** Isi sebagai analis (belum dikonfirmasi) atau revisi (sudah ada jawaban). */
  async simpan(ctx: UserCtx, unitId: string, dto: { nilai: Exclude<SifatKerja, 'tidak_tahu'>; alasan: string }) {
    const companyId = ctx.companyId!;
    const w = await this.analisis.gelombangDitutup(companyId);
    const [u] = await this.db.select().from(units).where(and(eq(units.id, unitId), eq(units.companyId, companyId), eq(units.kind, 'division')));
    if (!u) throw notFound('Divisi tidak ditemukan.');
    const [s] = await this.db.select().from(unitWorkNatures).where(and(eq(unitWorkNatures.companyId, companyId), eq(unitWorkNatures.waveId, w.id), eq(unitWorkNatures.unitId, unitId)));
    const jenis: 'isi' | 'revisi' = !s || (!s.headValue && !s.analystValue) ? 'isi' : 'revisi';
    const lama = sifatBerlaku(s);
    if (jenis === 'revisi' && lama.nilai === dto.nilai) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { nilai: 'Pilihan ini sama dengan yang sekarang. Pilih yang berbeda.' } });

    const before = await this.label(companyId, w.id);
    const now = new Date();
    const alasan = dto.alasan.trim();
    if (s) {
      await this.db
        .update(unitWorkNatures)
        .set({ analystKind: jenis, analystValue: dto.nilai, analystReason: alasan, analystUserId: ctx.userId, analystAt: now, updatedAt: now })
        .where(and(eq(unitWorkNatures.companyId, companyId), eq(unitWorkNatures.waveId, w.id), eq(unitWorkNatures.unitId, unitId)));
    } else {
      await this.db.insert(unitWorkNatures).values({ companyId, waveId: w.id, unitId, adminValue: 'tidak_tahu', analystKind: jenis, analystValue: dto.nilai, analystReason: alasan, analystUserId: ctx.userId, analystAt: now, updatedAt: now });
    }
    await this.audit.log(ctx, jenis === 'isi' ? 'isi_sifat_kerja_analis' : 'revisi_sifat_kerja', {
      type: 'unit_work_nature',
      id: unitId,
      old: { nilai: lama.nilai, sumber: lama.sumber },
      new: { divisi: u.name, nilai: dto.nilai, alasan },
    });

    // Label dihitung ulang otomatis bila sudah ada hasil hitung.
    let temuanPerluDitinjau: string[] = [];
    if (before.run) {
      const r = await this.analisis.jalankan(ctx, companyId, w, 'sifat_kerja');
      temuanPerluDitinjau = r.temuanPerluDitinjau;
    }
    const after = await this.label(companyId, w.id);
    const a = before.label.get(unitId);
    const b = after.label.get(unitId);
    let dampak: string;
    const terkait = temuanPerluDitinjau.length ? await this.kodeTemuanDivisi(companyId, w.id, unitId, temuanPerluDitinjau) : [];
    if (a?.labelSilo && !b?.labelSilo)
      dampak = `Label "berpotensi silo" ${u.name} dilepas.${terkait.length ? ` Temuan ${terkait.join(', ')} ditandai untuk ditinjau ulang di Validasi temuan.` : ''}`;
    else if (!a?.labelSilo && b?.labelSilo)
      dampak = `${u.name} kini berlabel "berpotensi silo".${terkait.length ? ` Temuan ${terkait.join(', ')} ditandai untuk ditinjau ulang di Validasi temuan.` : ''}`;
    else if (b?.labelSilo) dampak = `Label ${u.name} tetap "berpotensi silo".`;
    else dampak = `Label Divisi ${u.name} tidak berubah karena polanya memenuhi ${b?.cara ?? 0} dari 3 cara uji.`;
    return { jenis, dampak, dihitungUlang: !!before.run, temuanPerluDitinjau };
  }

  private async kodeTemuanDivisi(companyId: string, waveId: string, unitId: string, kode: string[]) {
    const rows = await this.db.select({ code: findings.code, scope: findings.scope }).from(findings).where(and(eq(findings.companyId, companyId), eq(findings.waveId, waveId)));
    return rows.filter((f) => kode.includes(f.code) && ((f.scope as { unitIds?: string[] } | null)?.unitIds ?? []).includes(unitId)).map((f) => f.code);
  }
}
