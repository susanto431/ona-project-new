/**
 * E6 Terbitkan (tim analis): daftar periksa langkah 1–4, pratinjau per peran dari salinan yang dibuat server,
 * terbitkan versi (1.0, 1.1, …) dengan salinan beku per pembaca, tarik versi beserta alasan, dan pemberitahuan email
 * (notice_deliveries). Terbitkan tidak menunggu E13–E15 (G2-10). Hipotesis yang belum diputuskan tidak ikut terbit.
 */
import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, inArray, isNull, ne, or } from 'drizzle-orm';
import { DB, type Db } from '../../common/db.module';
import { AuditService } from '../../common/audit.service';
import { MailService, esc } from '../../common/mail.service';
import { badRequest, conflict, notFound } from '../../common/errors';
import { sha256 } from '../../common/crypto';
import type { UserCtx } from '../../common/auth/context';
import type { Wave } from '../../common/wave.service';
import { config } from '../../config';
import {
  accessApprovals,
  accessRequests,
  analysisParameters,
  analysisSteps,
  companies,
  employees,
  noticeDeliveries,
  reportDownloads,
  resultVersions,
  unitWorkNatures,
  units,
  userRoles,
  users,
} from '../../db/schema';
import { kategoriTingkatRespons, labelKategori } from '../../analisis';
import { AnalisisService, rekapUji, type UjiTersimpan } from './analisis.service';
import { TemuanService } from './temuan.service';
import { hitungMesin } from './hasil-mesin';
import { cariNama, muatNamaPegawai, muatUnit } from './konteks';
import { sifatBerlaku } from './muat-data';
import { istilahPembaca, susunSalinan, type SalinanTerbit } from './salinan-terbit';
import { hitungUjiPerubahan } from './uji-perubahan';
import { waktuWib } from './rincian-temuan';

type Versi = typeof resultVersions.$inferSelect;
type PeranPembaca = 'management' | 'unit_head' | 'hr_manager' | 'company_admin';
const PERAN_PRATINJAU: PeranPembaca[] = ['management', 'unit_head', 'hr_manager', 'company_admin'];
const LABEL_PERAN: Record<PeranPembaca, string> = { management: 'Manajemen perusahaan', unit_head: 'Kepala divisi', hr_manager: 'HR manager', company_admin: 'Admin perusahaan' };
const URUT_PERAN: PeranPembaca[] = ['management', 'hr_manager', 'unit_head', 'company_admin'];

/** Versi terbit yang dibaca pembaca: status 'terbit' dengan nomor tertinggi (versi ditarik tidak pernah dibaca pembaca). */
export async function versiBerlaku(db: Db, companyId: string, waveId: string): Promise<Versi | null> {
  const rows = await db
    .select()
    .from(resultVersions)
    .where(and(eq(resultVersions.companyId, companyId), eq(resultVersions.waveId, waveId), eq(resultVersions.status, 'terbit')));
  return rows.sort((a, b) => b.major - a.major || b.minor - a.minor)[0] ?? null;
}

/** Versi yang pernah terbit (terbit atau ditarik), terbaru dulu. Draf pratinjau tidak ikut. */
async function riwayatVersi(db: Db, companyId: string, waveId: string): Promise<Versi[]> {
  const rows = await db
    .select()
    .from(resultVersions)
    .where(and(eq(resultVersions.companyId, companyId), eq(resultVersions.waveId, waveId), ne(resultVersions.status, 'draf')));
  return rows.sort((a, b) => b.major - a.major || b.minor - a.minor);
}

function nomorBerikut(versi: Versi[]): { version: string; major: number; minor: number } {
  const top = versi[0];
  if (!top) return { version: '1.0', major: 1, minor: 0 };
  return { version: `${top.major}.${top.minor + 1}`, major: top.major, minor: top.minor + 1 };
}

type Penerima = { userId: string; nama: string; email: string; peran: PeranPembaca; semuaPeran: PeranPembaca[]; unitId: string | null; unit: string | null; jabatan: string | null };

@Injectable()
export class TerbitService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly analisis: AnalisisService,
    private readonly temuan: TemuanService,
  ) {}

  // ======================================================================= daftar periksa

  private async langkah(companyId: string, w: Wave) {
    const run = await this.analisis.runSelesai(companyId, w.id);
    const [stepRows, sifatRows, { divisi }, temuanRows] = await Promise.all([
      this.db
        .select({ step: analysisSteps.step, doneAt: analysisSteps.doneAt, oleh: users.name })
        .from(analysisSteps)
        .leftJoin(users, eq(users.id, analysisSteps.doneBy))
        .where(and(eq(analysisSteps.companyId, companyId), eq(analysisSteps.waveId, w.id))),
      this.db
        .select({ r: unitWorkNatures, analis: users.name })
        .from(unitWorkNatures)
        .leftJoin(users, eq(users.id, unitWorkNatures.analystUserId))
        .where(and(eq(unitWorkNatures.companyId, companyId), eq(unitWorkNatures.waveId, w.id))),
      muatUnit(this.db, companyId),
      this.temuan.semua(companyId, w.id),
    ]);
    const uji = ((run?.qualityTests ?? []) as unknown as UjiTersimpan[]) ?? [];
    const rekap = rekapUji(uji);
    const l1 = stepRows.find((s) => s.step === 1);
    const sifat = new Map(sifatRows.map((s) => [s.r.unitId, s]));
    const belumSifat = divisi.filter((d) => sifatBerlaku(sifat.get(d.id)?.r).nilai === 'tidak_tahu');
    const dikonfirmasi = divisi.filter((d) => !!sifat.get(d.id)?.r.headValue);
    const dikoreksi = divisi.filter((d) => sifat.get(d.id)?.r.headDecision === 'koreksi');
    const diisiAnalis = divisi.filter((d) => !!sifat.get(d.id)?.r.analystValue);
    const terakhirAnalis = sifatRows.filter((s) => s.r.analystAt).sort((a, b) => b.r.analystAt!.getTime() - a.r.analystAt!.getTime())[0];
    const perlu = temuanRows.filter((f) => f.status === 'perlu_ditinjau');
    const setuju = temuanRows.filter((f) => f.status === 'disetujui');
    const tolak = temuanRows.filter((f) => f.status === 'ditolak');
    const diputus = temuanRows.filter((f) => f.decidedAt).sort((a, b) => b.decidedAt!.getTime() - a.decidedAt!.getTime())[0];
    const [pemutus] = diputus?.decidedBy ? await this.db.select({ nama: users.name }).from(users).where(eq(users.id, diputus.decidedBy)).limit(1) : [];
    const gabung = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} dan ${xs[xs.length - 1]}`);
    const silo = temuanRows.filter((f) => (f.evidence as { jenis?: string } | null)?.jenis === 'silo' && f.colorCategory === 'alert');
    const catatan = rekap.perluPerhatian + rekap.gagal;

    const s1 = !!l1;
    const s2 = belumSifat.length === 0;
    const s3 = !!run;
    const s4 = !!run && perlu.length === 0;
    const langkah = [
      {
        no: 1,
        judul: 'Uji kualitas data',
        selesai: s1,
        rincian: `${rekap.lolos} Lolos · ${rekap.perluPerhatian} Perlu perhatian · ${rekap.informasi} Informasi · ${rekap.gagal} Gagal. ${rekap.gagal ? 'Temuan terkait perlu catatan sebelum disetujui.' : catatan ? `Temuan boleh ditulis, dengan ${catatan} catatan.` : 'Temuan boleh ditulis.'}`,
        oleh: s1 ? `Ditinjau ${l1!.oleh ?? 'tim analis'} · ${waktuWib(l1!.doneAt)}` : 'Belum ditandai sudah ditinjau.',
        ke: '/analisis/uji-kualitas',
      },
      {
        no: 2,
        judul: 'Sifat kerja tim',
        selesai: s2,
        rincian: s2
          ? `${divisi.length} dari ${divisi.length} divisi lengkap: ${dikonfirmasi.length} dikonfirmasi kepala divisi di survei${dikoreksi.length ? ` (${gabung(dikoreksi.map((d) => d.nama))} dikoreksi)` : ''}${diisiAnalis.length ? `, ${gabung(diisiAnalis.map((d) => d.nama))} diisi tim analis` : ''}.`
          : `${dikonfirmasi.length} dari ${divisi.length} divisi dikonfirmasi kepala divisi. ${gabung(belumSifat.map((d) => d.nama))} belum.`,
        oleh: s2
          ? terakhirAnalis
            ? `Terakhir: ${divisi.find((d) => d.id === terakhirAnalis.r.unitId)?.nama ?? ''} diisi ${terakhirAnalis.analis ?? 'tim analis'} · ${waktuWib(terakhirAnalis.r.analystAt!)}`
            : 'Semua dikonfirmasi kepala divisi.'
          : 'Isi sebagai tim analis; label diberi tanda "sifat kerja diisi analis".',
        ke: '/analisis/sifat-kerja',
        belum: belumSifat.map((d) => d.nama),
      },
      {
        no: 3,
        judul: 'Peta dan pola',
        selesai: s3,
        rincian: s3
          ? silo.length
            ? `${silo.length} label: ${gabung(silo.map((f) => `${f.content.judul}`))}.`
            : 'Tanpa label berpotensi silo.'
          : 'Metrik belum dihitung.',
        oleh: run?.finishedAt ? `Dihitung ${waktuWib(run.finishedAt)}` : '',
        ke: '/analisis/peta',
      },
      {
        no: 4,
        judul: 'Validasi temuan',
        selesai: s4,
        rincian: !run
          ? 'Hipotesis awal belum dibuat.'
          : perlu.length
            ? `${perlu.length} perlu ditinjau: ${perlu.map((f) => f.code).join(', ')}. ${setuju.length} disetujui, ${tolak.length} ditolak.`
            : `${setuju.length} disetujui, ${tolak.length} ditolak.${diubahDugaan(setuju)}`,
        oleh: s4 && diputus ? `Selesai ${pemutus?.nama ?? 'tim analis'} · ${waktuWib(diputus.decidedAt!)}` : '',
        ke: '/analisis/temuan',
      },
    ];
    const alasan = !s1 ? 'langkah 1 Uji kualitas data belum ditandai sudah ditinjau' : !s2 ? `langkah 2 Sifat kerja tim belum selesai (${gabung(belumSifat.map((d) => d.nama))})` : !s3 ? 'langkah 3 Peta dan pola belum dihitung' : !s4 ? `langkah 4 Validasi temuan belum selesai (${perlu.length} perlu ditinjau)` : null;
    return { run, langkah, siap: s1 && s2 && s3 && s4, alasan, temuanRows, rekap };
  }

  // ======================================================================= status layar

  async status(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const { w, keadaan, run } = await this.temuan.keadaan(companyId);
    const dasar = { keadaan, gelombang: { nama: w.name, tutup: w.endsAt, ditutupPada: w.closedAt ?? (w.status === 'closed' ? w.endsAt : null) } };
    if (keadaan !== 'siap' || !run) return dasar;
    const [l, versi, penerima] = await Promise.all([this.langkah(companyId, w), riwayatVersi(this.db, companyId, w.id), this.penerima(companyId)]);
    const berlaku = versi.find((v) => v.status === 'terbit') ?? null;
    const berikut = nomorBerikut(versi);
    const c = (run.counts ?? {}) as { selesai: number; diundang: number; persen: number | null };
    const kat = kategoriTingkatRespons(c.persen);
    const setuju = l.temuanRows.filter((f) => f.status === 'disetujui');
    const tolak = l.temuanRows.filter((f) => f.status === 'ditolak');
    const [draf] = await this.db.select().from(resultVersions).where(and(eq(resultVersions.companyId, companyId), eq(resultVersions.waveId, w.id), eq(resultVersions.status, 'draf'))).limit(1);
    const kunciSekarang = await this.kunciDraf(companyId, w, run.id);
    const adaPerubahan = !berlaku || (berlaku.snapshot as SalinanTerbit | null)?.kunciDraf !== kunciSekarang;

    const namaUser = await this.namaPengguna(versi.flatMap((v) => [v.publishedBy, v.withdrawnBy]).filter((x): x is string => !!x));
    const kirim = versi.length
      ? await this.db
          .select({ refId: noticeDeliveries.refId, kind: noticeDeliveries.kind, status: noticeDeliveries.status })
          .from(noticeDeliveries)
          .where(and(eq(noticeDeliveries.companyId, companyId), inArray(noticeDeliveries.refId, versi.map((v) => v.id))))
      : [];
    const unduh = versi.length
      ? await this.db
          .select({ versionId: reportDownloads.versionId, nama: users.name, jenis: reportDownloads.fileKind, unit: units.name, pada: reportDownloads.createdAt })
          .from(reportDownloads)
          .innerJoin(users, eq(users.id, reportDownloads.userId))
          .leftJoin(units, eq(units.id, reportDownloads.unitId))
          .where(and(eq(reportDownloads.companyId, companyId), inArray(reportDownloads.versionId, versi.map((v) => v.id))))
      : [];

    return {
      ...dasar,
      siap: l.siap,
      alasanBelum: l.alasan,
      langkah: l.langkah,
      ringkasan: {
        temuanTerbit: setuju.length,
        temuanTotal: l.temuanRows.length,
        ditolak: tolak.map((f) => f.code),
        dugaan: setuju.filter((f) => f.isTentative).map((f) => f.code),
        respons: { persen: c.persen, selesai: c.selesai, diundang: c.diundang, kategori: kat, label: labelKategori(kat), batas: w.thresholdTotal },
      },
      penerima: penerima.map((p) => ({ nama: p.nama, peran: p.peran, peranLabel: LABEL_PERAN[p.peran], unit: p.unit, jabatan: p.jabatan, tanpaIsi: p.peran === 'company_admin' })),
      berikut: berikut.version,
      adaPerubahan,
      draf: draf ? { catatan: draf.note, sudahDilihat: draf.previewedRoles } : { catatan: null, sudahDilihat: [] },
      berlaku: berlaku ? { versi: berlaku.version, terbitPada: berlaku.publishedAt, oleh: namaUser.get(berlaku.publishedBy ?? '') ?? null, catatan: berlaku.note } : null,
      versi: versi.map((v) => {
        const k = kirim.filter((x) => x.refId === v.id);
        return {
          versi: v.version,
          status: v.status,
          terbitPada: v.publishedAt,
          oleh: namaUser.get(v.publishedBy ?? '') ?? null,
          catatan: v.note,
          ditarikPada: v.withdrawnAt,
          ditarikOleh: namaUser.get(v.withdrawnBy ?? '') ?? null,
          alasanTarik: v.withdrawReason,
          pemberitahuan: {
            terbit: { total: k.filter((x) => x.kind === 'terbit').length, gagal: k.filter((x) => x.kind === 'terbit' && x.status === 'gagal').length },
            tarik: { total: k.filter((x) => x.kind === 'tarik_versi').length, gagal: k.filter((x) => x.kind === 'tarik_versi' && x.status === 'gagal').length },
          },
          unduhan: unduh.filter((u) => u.versionId === v.id).map((u) => ({ nama: u.nama, jenis: u.jenis, unit: u.unit, pada: u.pada })),
        };
      }),
    };
  }

  private async namaPengguna(ids: string[]) {
    if (!ids.length) return new Map<string, string>();
    const rows = await this.db.select({ id: users.id, nama: users.name }).from(users).where(inArray(users.id, [...new Set(ids)]));
    return new Map(rows.map((r) => [r.id, r.nama]));
  }

  /** Penerima pemberitahuan: pembaca hasil (manajemen, kepala divisi, HR manager) + admin perusahaan tanpa isi hasil. Satu email per orang. */
  private async penerima(companyId: string): Promise<Penerima[]> {
    const now = new Date();
    const rows = await this.db
      .select({ userId: userRoles.userId, role: userRoles.role, unitId: userRoles.unitId, nama: users.name, email: users.email, aktif: users.isActive, unit: units.name, jabatan: employees.position })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .leftJoin(units, eq(units.id, userRoles.unitId))
      .leftJoin(employees, eq(employees.id, userRoles.employeeId))
      .where(
        and(
          eq(userRoles.companyId, companyId),
          inArray(userRoles.role, ['management', 'unit_head', 'hr_manager', 'company_admin']),
          isNull(userRoles.deactivatedAt),
          or(isNull(userRoles.expiresAt), gt(userRoles.expiresAt, now)),
        ),
      );
    const per = new Map<string, Penerima>();
    for (const r of rows) {
      if (r.aktif === false) continue;
      const peran = r.role as PeranPembaca;
      const ada = per.get(r.userId);
      if (!ada) {
        per.set(r.userId, { userId: r.userId, nama: r.nama, email: r.email, peran, semuaPeran: [peran], unitId: r.unitId, unit: peran === 'unit_head' ? r.unit : null, jabatan: r.jabatan });
        continue;
      }
      ada.semuaPeran.push(peran);
      if (URUT_PERAN.indexOf(peran) < URUT_PERAN.indexOf(ada.peran)) Object.assign(ada, { peran, unitId: r.unitId, unit: peran === 'unit_head' ? r.unit : null, jabatan: r.jabatan ?? ada.jabatan });
    }
    return [...per.values()].sort((a, b) => URUT_PERAN.indexOf(a.peran) - URUT_PERAN.indexOf(b.peran) || (a.unit ?? '').localeCompare(b.unit ?? '', 'id') || a.nama.localeCompare(b.nama, 'id'));
  }

  // ======================================================================= salinan (draf / terbit)

  /**
   * Kunci isi: run terakhir + keadaan semua temuan (status, teks, keyakinan). Sama → salinan sama.
   * Gelombang ukur ulang: ditambah versi terbit gelombang sebelumnya (dasar uji perubahan E15), sehingga terbit ulang
   * gelombang lama membuat salinan gelombang baru bisa diterbitkan ulang dengan uji yang diperbarui.
   */
  private async kunciDraf(companyId: string, w: Wave, runId: string) {
    const rows = await this.temuan.semua(companyId, w.id);
    const kyk = await this.temuan.keyakinanBerlaku(companyId, rows);
    const isi = rows.map((f) => [f.code, f.status, f.isTentative, f.colorCategory, kyk.get(f.id)?.tingkat, f.content, f.editedFields, f.audience]);
    const lama = w.previousWaveId ? await versiBerlaku(this.db, companyId, w.previousWaveId) : null;
    return sha256(JSON.stringify(lama ? [runId, isi, lama.id] : [runId, isi]));
  }

  /** Susun salinan baru dari mesin (dipakai pratinjau bila draf usang, dan selalu saat terbit). */
  private async susun(companyId: string, w: Wave): Promise<{ salinan: SalinanTerbit; runId: string; params: unknown }> {
    const run = await this.analisis.runSelesai(companyId, w.id);
    if (!run) throw conflict('analisis_belum_siap', 'Analisis belum dijalankan.');
    const [mesin, rows, { peta: unit, divisi }, pegawai, kepalaRows, paramRows, kunci] = await Promise.all([
      hitungMesin(this.db, companyId, w),
      this.temuan.semua(companyId, w.id),
      muatUnit(this.db, companyId),
      muatNamaPegawai(this.db, companyId),
      this.db
        .select({ nama: employees.name })
        .from(unitWorkNatures)
        .innerJoin(employees, eq(employees.id, unitWorkNatures.headEmployeeId))
        .where(and(eq(unitWorkNatures.companyId, companyId), eq(unitWorkNatures.waveId, w.id))),
      this.db.select().from(analysisParameters).where(and(eq(analysisParameters.companyId, companyId), eq(analysisParameters.waveId, w.id))),
      this.kunciDraf(companyId, w, run.id),
    ]);
    const kyk = await this.temuan.keyakinanBerlaku(companyId, rows);
    // E15: uji perubahan antargelombang (hanya gelombang ukur ulang dengan gelombang sebelumnya yang sudah terbit).
    const vLama = w.previousWaveId ? await versiBerlaku(this.db, companyId, w.previousWaveId) : null;
    const ujiPerubahan = await hitungUjiPerubahan(this.db, companyId, w, vLama, { data: mesin.data, parameter: mesin.hasil.parameter });
    const kepalaIds = new Set(divisi.map((d) => d.kepalaId).filter(Boolean));
    const namaKepala = [...kepalaRows.map((k) => k.nama), ...pegawai.filter((p) => kepalaIds.has(p.id)).map((p) => p.nama)];
    const salinan = susunSalinan({
      kunciDraf: kunci,
      hasil: mesin.hasil,
      data: mesin.data,
      temuan: rows,
      keyakinan: new Map(rows.map((f) => [f.id, kyk.get(f.id)?.tingkat ?? f.confidence])),
      unit,
      divisi,
      pegawai,
      namaKepala,
      run: { id: run.id, engineVersion: run.engineVersion, rulesVersion: run.rulesVersion, qualityTests: run.qualityTests, limitationText: run.limitationText },
      gelombang: { id: w.id, nama: w.name, ditutupPada: w.closedAt ?? w.endsAt ?? null },
      parameterDiubah: paramRows.map((p) => ({ kunci: p.key, nilai: p.value, alasan: p.reason })),
      ujiPerubahan,
    });
    return { salinan, runId: run.id, params: mesin.hasil.parameter };
  }

  /** Draf pratinjau (result_versions berstatus 'draf'): dibuat ulang hanya bila isinya berubah. */
  private async draf(companyId: string, w: Wave): Promise<Versi> {
    const run = await this.analisis.runSelesai(companyId, w.id);
    if (!run) throw conflict('analisis_belum_siap', 'Analisis belum dijalankan.');
    const kunci = await this.kunciDraf(companyId, w, run.id);
    const versi = await riwayatVersi(this.db, companyId, w.id);
    const berikut = nomorBerikut(versi);
    const [ada] = await this.db.select().from(resultVersions).where(and(eq(resultVersions.companyId, companyId), eq(resultVersions.waveId, w.id), eq(resultVersions.status, 'draf'))).limit(1);
    if (ada && (ada.snapshot as SalinanTerbit | null)?.kunciDraf === kunci && ada.version === berikut.version) return ada;
    const { salinan, runId, params } = await this.susun(companyId, w);
    if (ada) {
      const [r] = await this.db
        .update(resultVersions)
        .set({ ...berikut, runId, snapshot: salinan, params })
        .where(eq(resultVersions.id, ada.id))
        .returning();
      return r;
    }
    const [r] = await this.db.insert(resultVersions).values({ companyId, waveId: w.id, ...berikut, runId, status: 'draf', snapshot: salinan, params }).returning();
    return r;
  }

  /** GET analisis/terbit/pratinjau: isi yang akan dilihat satu peran, dikirim dari server sesuai hak aksesnya. */
  async pratinjau(ctx: UserCtx, peran: PeranPembaca, unitId: string | null) {
    if (!PERAN_PRATINJAU.includes(peran)) throw badRequest('validation', 'Peran tidak dikenal.');
    const companyId = ctx.companyId!;
    const { w, keadaan } = await this.temuan.keadaan(companyId);
    if (keadaan !== 'siap') throw conflict('analisis_belum_siap', 'Pratinjau tersedia setelah analisis dijalankan.');
    const versi = await riwayatVersi(this.db, companyId, w.id);
    const berlaku = versi.find((v) => v.status === 'terbit') ?? null;
    const run = await this.analisis.runSelesai(companyId, w.id);
    const kunci = await this.kunciDraf(companyId, w, run!.id);
    // Belum ada perubahan sejak versi terbit → pratinjau = salinan versi itu.
    const sumber: Versi = berlaku && (berlaku.snapshot as SalinanTerbit | null)?.kunciDraf === kunci ? berlaku : await this.draf(companyId, w);
    const s = istilahPembaca(sumber.snapshot as SalinanTerbit);
    if (sumber.status === 'draf' && !sumber.previewedRoles.includes(peran)) {
      await this.db.update(resultVersions).set({ previewedRoles: [...sumber.previewedRoles, peran] }).where(eq(resultVersions.id, sumber.id));
    }
    const label = { versi: sumber.version, status: sumber.status === 'draf' ? 'pratinjau' : 'terbit', terbitPada: sumber.publishedAt };
    if (peran === 'company_admin') {
      const [co] = await this.db.select({ nama: companies.name }).from(companies).where(eq(companies.id, companyId));
      return {
        peran,
        versi: label,
        tidakMelihatHasil: true,
        email: this.emailTerbit({ nama: '', peran: 'company_admin' }, { versi: sumber.version, gelombang: w.name, perusahaan: co?.nama ?? '', catatan: null }),
      };
    }
    if (peran === 'unit_head') {
      const pilihan = Object.values(s.pembaca.unit_head).map((d) => ({ id: d.divisiId, nama: d.divisi }));
      const kepala = await this.db
        .select({ unitId: units.id, nama: employees.name })
        .from(units)
        .innerJoin(employees, eq(employees.id, units.headEmployeeId))
        .where(eq(units.companyId, companyId));
      const id = unitId && s.pembaca.unit_head[unitId] ? unitId : pilihan[0]?.id;
      return {
        peran,
        versi: label,
        divisi: pilihan.map((p) => ({ ...p, kepala: kepala.find((k) => k.unitId === p.id)?.nama ?? null })),
        isi: id ? s.pembaca.unit_head[id] : null,
        respons: s.ringkasan.respons,
      };
    }
    const isi = peran === 'hr_manager' ? s.pembaca.hr_manager : s.pembaca.management;
    return {
      peran,
      versi: label,
      isi,
      ringkasan: s.ringkasan,
      ...(peran === 'hr_manager' ? { persetujuan: await this.persetujuanHr(companyId, w.id) } : {}),
    };
  }

  /** Angka persetujuan akses HR manager terkini (US-64): belum menjawab = tidak setuju. */
  private async persetujuanHr(companyId: string, waveId: string) {
    const rows = await this.db
      .select({ d: accessApprovals.decision })
      .from(accessApprovals)
      .innerJoin(accessRequests, eq(accessRequests.id, accessApprovals.requestId))
      .where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.waveId, waveId), eq(accessRequests.role, 'hr_manager')));
    const setuju = rows.filter((r) => r.d === 'setuju').length;
    const tolak = rows.filter((r) => r.d === 'tolak').length;
    const belum = rows.length - setuju - tolak;
    return { terdampak: rows.length, setuju, tidakSetuju: tolak, belum, disembunyikan: tolak + belum, pada: new Date() };
  }

  // ======================================================================= terbitkan

  async terbitkan(ctx: UserCtx, dto: { catatan?: string | null }) {
    const companyId = ctx.companyId!;
    const w = await this.analisis.gelombangDitutup(companyId);
    const l = await this.langkah(companyId, w);
    if (!l.siap) throw conflict('belum_siap_terbit', `Belum bisa diterbitkan: ${l.alasan}.`);
    const catatan = dto.catatan?.trim() || null;
    if (catatan) {
      const n = await muatNamaPegawai(this.db, companyId);
      if (cariNama(catatan, n)) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { catatan: 'Catatan versi tidak boleh menyebut nama orang.' } });
    }
    const versi = await riwayatVersi(this.db, companyId, w.id);
    const { salinan, runId, params } = await this.susun(companyId, w);
    const berlaku = versi.find((v) => v.status === 'terbit');
    if (berlaku && (berlaku.snapshot as SalinanTerbit | null)?.kunciDraf === salinan.kunciDraf)
      throw conflict('tidak_ada_perubahan', `Belum ada perubahan sejak Versi ${berlaku.version}. Perubahan temuan, parameter, atau data berikutnya akan menjadi versi baru.`);
    const berikut = nomorBerikut(versi);
    const now = new Date();
    const v = await this.db.transaction(async (tx) => {
      const [draf] = await tx.select().from(resultVersions).where(and(eq(resultVersions.companyId, companyId), eq(resultVersions.waveId, w.id), eq(resultVersions.status, 'draf'))).limit(1);
      if (draf) await tx.delete(resultVersions).where(eq(resultVersions.id, draf.id));
      const [row] = await tx
        .insert(resultVersions)
        .values({
          companyId,
          waveId: w.id,
          runId,
          ...berikut,
          status: 'terbit',
          snapshot: salinan,
          params,
          note: catatan,
          previewedRoles: draf?.previewedRoles ?? [],
          previewConfirmed: true,
          publishedBy: ctx.userId,
          publishedAt: now,
        })
        .returning();
      return row;
    });
    const penerima = await this.penerima(companyId);
    await this.audit.log(ctx, 'terbitkan_versi', {
      type: 'result_version',
      id: v.id,
      new: { versi: v.version, catatan, penerima: penerima.map((p) => ({ nama: p.nama, peran: p.peran })), temuan: salinan.temuanTerbit.map((t) => t.kode) },
    });
    const [co] = await this.db.select({ nama: companies.name }).from(companies).where(eq(companies.id, companyId));
    const hasil = await this.kirim(
      companyId,
      w,
      v,
      'terbit',
      penerima.map((p) => ({ ...p, email: p.email })),
      (p) => this.emailTerbit(p, { versi: v.version, gelombang: w.name, perusahaan: co?.nama ?? '', catatan }),
    );
    return { versi: v.version, terbitPada: v.publishedAt, penerima: penerima.length, terkirim: hasil.terkirim, gagal: hasil.gagal, temuan: salinan.temuanTerbit.map((t) => t.kode) };
  }

  private tautan(peran: PeranPembaca) {
    return peran === 'unit_head' ? `${config.appUrl}/unit/hasil` : peran === 'company_admin' ? `${config.appUrl}/` : `${config.appUrl}/hasil`;
  }

  /** Email "Hasil sudah terbit": tanpa isi hasil; admin perusahaan hanya diberi tahu. */
  emailTerbit(p: { nama: string; peran: PeranPembaca }, x: { versi: string; gelombang: string; perusahaan: string; catatan: string | null }) {
    const subjek = `Hasil ${x.gelombang} sudah terbit (Versi ${x.versi})`;
    const url = this.tautan(p.peran);
    const paragraf =
      p.peran === 'company_admin'
        ? ['Hasil sudah dikirim ke manajemen, kepala divisi, dan HR manager sesuai hak aksesnya. Anda tidak perlu melakukan apa pun.']
        : [
            `Hasil ${x.gelombang} ${x.perusahaan} sudah diperiksa tim analis dan terbit sebagai Versi ${x.versi}. Anda bisa membacanya sesuai hak akses Anda${p.peran === 'unit_head' ? ', untuk divisi Anda' : ''}.`,
            ...(x.catatan ? [`Catatan versi: "${x.catatan}"`] : []),
            'Hasil ini menggambarkan pola kerja sama, bukan penilaian kinerja orang atau divisi.',
          ];
    return {
      subjek,
      isi: paragraf,
      text: `Halo ${p.nama},\n\n${paragraf.join('\n\n')}\n\n${url}`,
      html: `<p>Halo ${esc(p.nama)},</p>${paragraf.map((s) => `<p>${esc(s)}</p>`).join('')}<p><a href="${url}">${p.peran === 'company_admin' ? 'Buka Capture Network' : 'Buka hasil'}</a></p>`,
    };
  }

  /** Kirim email per penerima dan catat di notice_deliveries (satu baris per orang per kejadian). */
  private async kirim(
    companyId: string,
    w: Wave,
    v: Versi,
    jenis: 'terbit' | 'tarik_versi',
    penerima: { userId: string; peran: PeranPembaca; email: string; nama: string }[],
    susun: (p: { nama: string; peran: PeranPembaca }) => { subjek: string; text: string; html: string },
  ) {
    let terkirim = 0;
    let gagal = 0;
    for (const p of penerima) {
      const [row] = await this.db
        .insert(noticeDeliveries)
        .values({ companyId, waveId: w.id, kind: jenis, refId: v.id, userId: p.userId, role: p.peran, email: p.email, status: 'antre' })
        .returning({ id: noticeDeliveries.id });
      const ok = await this.kirimSatu(companyId, row.id, p.email, susun(p), 1);
      if (ok) terkirim++;
      else gagal++;
    }
    return { terkirim, gagal };
  }

  private async kirimSatu(companyId: string, id: string, email: string, m: { subjek: string; text: string; html: string }, percobaan: number) {
    try {
      const r = await this.mail.send({ companyId, to: email, subject: m.subjek, text: m.text, html: m.html });
      await this.db
        .update(noticeDeliveries)
        .set({ status: r.failed ? 'gagal' : 'terkirim', attempts: percobaan, outboxId: r.id, sentAt: r.failed ? null : new Date(), lastError: r.failed ? 'Penyedia email menolak pengiriman.' : null })
        .where(eq(noticeDeliveries.id, id));
      return !r.failed;
    } catch (e) {
      await this.db.update(noticeDeliveries).set({ status: 'gagal', attempts: percobaan, lastError: String((e as Error)?.message ?? e).slice(0, 300) }).where(eq(noticeDeliveries.id, id));
      return false;
    }
  }

  // ======================================================================= tarik dan kirim ulang

  private async versiNo(companyId: string, waveId: string, no: string) {
    const [v] = await this.db
      .select()
      .from(resultVersions)
      .where(and(eq(resultVersions.companyId, companyId), eq(resultVersions.waveId, waveId), eq(resultVersions.version, no), ne(resultVersions.status, 'draf')))
      .limit(1);
    if (!v) throw notFound(`Versi ${no} tidak ditemukan.`);
    return v;
  }

  async tarik(ctx: UserCtx, no: string, dto: { alasan: string }) {
    const companyId = ctx.companyId!;
    const w = await this.analisis.gelombangDitutup(companyId);
    const v = await this.versiNo(companyId, w.id, no);
    if (v.status !== 'terbit') throw conflict('versi_sudah_ditarik', `Versi ${no} sudah ditarik.`);
    const alasan = dto.alasan.trim();
    const now = new Date();
    const r = await this.db
      .update(resultVersions)
      .set({ status: 'ditarik', withdrawnBy: ctx.userId, withdrawnAt: now, withdrawReason: alasan })
      .where(and(eq(resultVersions.id, v.id), eq(resultVersions.status, 'terbit')))
      .returning();
    if (!r.length) throw conflict('versi_sudah_ditarik', `Versi ${no} sudah ditarik.`);
    const sebelumnya = await versiBerlaku(this.db, companyId, w.id);
    // Penerima: pembaca hasil (tanpa admin) + semua yang sudah mengunduh PDF versi ini. Satu email per orang.
    const pembaca = (await this.penerima(companyId)).filter((p) => p.peran !== 'company_admin');
    const pengunduh = await this.db
      .selectDistinct({ userId: reportDownloads.userId, nama: users.name, email: users.email, role: reportDownloads.role })
      .from(reportDownloads)
      .innerJoin(users, eq(users.id, reportDownloads.userId))
      .where(and(eq(reportDownloads.companyId, companyId), eq(reportDownloads.versionId, v.id)));
    const unduh = new Set(pengunduh.map((p) => p.userId));
    const daftar = new Map<string, { userId: string; nama: string; email: string; peran: PeranPembaca }>();
    for (const p of pembaca) daftar.set(p.userId, { userId: p.userId, nama: p.nama, email: p.email, peran: p.peran });
    for (const p of pengunduh) if (!daftar.has(p.userId)) daftar.set(p.userId, { userId: p.userId, nama: p.nama, email: p.email, peran: p.role as PeranPembaca });
    const hasil = await this.kirim(companyId, w, r[0], 'tarik_versi', [...daftar.values()], (p) => {
      const subjek = `Versi ${no} hasil ${w.name} ditarik`;
      const paragraf = [
        `Tim analis menarik Versi ${no} hasil ${w.name}. Alasan: "${alasan}"`,
        sebelumnya ? `Halaman hasil kembali menampilkan Versi ${sebelumnya.version}.` : 'Halaman hasil kembali menampilkan tahap Analisis sampai versi baru terbit.',
        ...(unduh.has((p as { userId?: string }).userId ?? '') ? [`Laporan PDF Versi ${no} yang sudah Anda unduh tidak berlaku lagi. Mohon tidak dibagikan, dan hapus salinannya bila memungkinkan.`] : []),
      ];
      const url = this.tautan(p.peran);
      return { subjek, text: `Halo ${p.nama},\n\n${paragraf.join('\n\n')}\n\n${url}`, html: `<p>Halo ${esc(p.nama)},</p>${paragraf.map((s) => `<p>${esc(s)}</p>`).join('')}<p><a href="${url}">Buka Capture Network</a></p>` };
    });
    await this.audit.log(ctx, 'tarik_versi', {
      type: 'result_version',
      id: v.id,
      old: { status: 'terbit' },
      new: { versi: no, alasan, penerima: daftar.size, pengunduh: pengunduh.length, versiBerlaku: sebelumnya?.version ?? null },
    });
    return { versi: no, ditarikPada: now, versiBerlaku: sebelumnya?.version ?? null, penerima: daftar.size, pengunduh: pengunduh.length, terkirim: hasil.terkirim, gagal: hasil.gagal };
  }

  /** "Kirim ulang pemberitahuan": hanya penerima yang emailnya gagal untuk versi ini. */
  async kirimUlang(ctx: UserCtx, no: string) {
    const companyId = ctx.companyId!;
    const w = await this.analisis.gelombangDitutup(companyId);
    const v = await this.versiNo(companyId, w.id, no);
    const gagal = await this.db
      .select({ d: noticeDeliveries, nama: users.name })
      .from(noticeDeliveries)
      .leftJoin(users, eq(users.id, noticeDeliveries.userId))
      .where(and(eq(noticeDeliveries.companyId, companyId), eq(noticeDeliveries.refId, v.id), eq(noticeDeliveries.status, 'gagal')));
    if (!gagal.length) return { versi: no, dicoba: 0, terkirim: 0, gagal: 0 };
    const [co] = await this.db.select({ nama: companies.name }).from(companies).where(eq(companies.id, companyId));
    let terkirim = 0;
    for (const { d, nama } of gagal) {
      const peran = (d.role ?? 'management') as PeranPembaca;
      const ok =
        d.kind === 'terbit'
          ? await this.kirimSatu(companyId, d.id, d.email, this.emailTerbit({ nama: nama ?? '', peran }, { versi: v.version, gelombang: w.name, perusahaan: co?.nama ?? '', catatan: v.note }), d.attempts + 1)
          : await this.kirimSatu(
              companyId,
              d.id,
              d.email,
              {
                subjek: `Versi ${no} hasil ${w.name} ditarik`,
                text: `Halo ${nama ?? ''},\n\nTim analis menarik Versi ${no} hasil ${w.name}. Alasan: "${v.withdrawReason ?? ''}"\n\n${this.tautan(peran)}`,
                html: `<p>Halo ${esc(nama ?? '')},</p><p>${esc(`Tim analis menarik Versi ${no} hasil ${w.name}. Alasan: "${v.withdrawReason ?? ''}"`)}</p>`,
              },
              d.attempts + 1,
            );
      if (ok) terkirim++;
    }
    await this.audit.log(ctx, 'kirim_ulang_pemberitahuan_terbit', { type: 'result_version', id: v.id, new: { versi: no, dicoba: gagal.length, terkirim } });
    return { versi: no, dicoba: gagal.length, terkirim, gagal: gagal.length - terkirim };
  }
}

function diubahDugaan(setuju: { code: string; editedFields: string[] | null; isTentative: boolean }[]) {
  const ubah = setuju.filter((f) => (f.editedFields ?? []).length).map((f) => f.code);
  const dugaan = setuju.filter((f) => f.isTentative).map((f) => f.code);
  const bagian = [ubah.length ? `${ubah.join(', ')} diubah dari draf` : null, dugaan.length ? `${dugaan.join(', ')} disetujui sebagai dugaan` : null].filter(Boolean);
  return bagian.length ? ` ${bagian.join(', ')}.` : '';
}

