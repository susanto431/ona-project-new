/**
 * Pembaca hasil (G2): E7 Hasil survei (manajemen, HR manager), E8 Hasil divisi (kepala divisi), E9 Laporan + unduh PDF.
 * Semua angka dan teks dibaca dari salinan versi terbit (result_versions.snapshot, bentuk SalinanTerbit) apa adanya,
 * tanpa menghitung ulang. Pembaca per peran: management → pembaca.management, hr_manager → pembaca.hr_manager,
 * unit_head → pembaca.unit_head[divisi milik kepala] (divisi dari sesi, tidak pernah dari URL).
 * Sebelum terbit: hanya tahap dan tingkat respons dengan kalimat baku (US-50), tanpa angka analisis.
 * Membaca layar hasil tidak dicatat (kanon §12.13); unduhan PDF dicatat di report_downloads, riwayat akses, dan riwayat perubahan.
 */
import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { DB, type Db } from '../../common/db.module';
import { AuditService } from '../../common/audit.service';
import { RiwayatAksesService } from '../../common/riwayat-akses.service';
import { WaveService, type Wave } from '../../common/wave.service';
import { ROLE_LABEL, type UserCtx } from '../../common/auth/context';
import { conflict, forbidden, notFound } from '../../common/errors';
import {
  accessApprovals,
  accessRequests,
  analysisRuns,
  companies,
  employees,
  readerPrefs,
  reportDownloads,
  resultVersions,
  respondents,
  units,
  waveEmployeeSnapshots,
} from '../../db/schema';
import { kategoriTingkatRespons, labelKategori } from '../../analisis';
import { versiBerlaku } from '../analisis/terbit.service';
import { keadaanAnalisis } from '../analisis/analisis-otomatis.service';
import { istilahPembaca, type PembacaDivisi, type PembacaPerusahaan, type SalinanTerbit, type TemuanTerbit } from '../analisis/salinan-terbit';
import type { UjiTersimpan } from '../analisis/analisis.service';
import { triangulasiUntukLaporan } from '../analisis/triangulasi/laporan';
import { jam, tgl, waktuLengkap } from './format';
import { buatPdf } from './laporan-pdf';
import {
  jaringanUtama,
  judulRingkasan,
  kalimatBahas,
  kalimatKeandalan,
  lintasDivisi,
  metaTemuan,
  susunLaporan,
  teksKaki,
  teksWatermark,
  type BahanLaporan,
  type Dokumen,
  type TriangulasiTemuan,
} from './laporan-isi';

type Versi = typeof resultVersions.$inferSelect;
type PeranPembaca = 'management' | 'hr_manager' | 'unit_head';

export const KALIMAT_BELUM_TERBIT = 'Analisis hasil baru akan dirilis setelah survei ditutup dan diperiksa tim analis.';

const urutVersi = (a: Versi, b: Versi) => b.major - a.major || b.minor - a.minor;
const lebihBaru = (a: Versi, b: Versi) => a.major > b.major || (a.major === b.major && a.minor > b.minor);

/** Sebutan peran di watermark (G2: kepala unit disebut kepala divisi). */
const labelPeran = (ctx: UserCtx) => (ctx.role === 'unit_head' ? 'Kepala divisi' : ctx.role ? ROLE_LABEL[ctx.role] : '');

/** Tanpa bank saran (untuk E14) di keluaran pembaca E7–E9. */
const tanpaSaran = (t: TemuanTerbit) => {
  const { saran: _s, ...rest } = t;
  return { ...rest, meta: metaTemuan(t) };
};

@Injectable()
export class HasilService {
  /** Jumlah halaman dan halaman per bagian per versi+varian (tidak bergantung pada watermark), supaya layar tidak membuat PDF tiap dibuka. */
  private readonly tataLetak = new Map<string, { halaman: number; halamanBagian: Record<string, [number, number]> }>();

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly waves: WaveService,
    private readonly audit: AuditService,
    private readonly riwayat: RiwayatAksesService,
  ) {}

  // ======================================================================= dasar

  private peran(ctx: UserCtx): PeranPembaca {
    if (ctx.role === 'management' || ctx.role === 'hr_manager' || ctx.role === 'unit_head') return ctx.role;
    throw forbidden();
  }

  /** Divisi milik kepala divisi dari sesi (bila perannya terhubung ke departemen, divisi induknya). */
  private async divisiKepala(ctx: UserCtx) {
    if (!ctx.unitId) throw forbidden('Peran kepala divisi Anda belum terhubung ke divisi.');
    const [u] = await this.db.select().from(units).where(and(eq(units.id, ctx.unitId), eq(units.companyId, ctx.companyId!))).limit(1);
    if (!u) throw notFound('Divisi tidak ditemukan.');
    if (u.kind === 'division' || !u.parentId) return { id: u.id, nama: u.name };
    const [d] = await this.db.select().from(units).where(and(eq(units.id, u.parentId), eq(units.companyId, ctx.companyId!))).limit(1);
    return d ? { id: d.id, nama: d.name } : { id: u.id, nama: u.name };
  }

  private async perusahaan(companyId: string) {
    const [c] = await this.db.select({ nama: companies.name }).from(companies).where(eq(companies.id, companyId)).limit(1);
    return c?.nama ?? '';
  }

  /** Versi yang dibaca (terbit, nomor tertinggi) dan versi ditarik terbaru yang lebih baru darinya (untuk pemberitahuan). */
  private async versi(companyId: string, w: Wave) {
    const berlaku = await versiBerlaku(this.db, companyId, w.id);
    const tarikRows = (
      await this.db
        .select()
        .from(resultVersions)
        .where(and(eq(resultVersions.companyId, companyId), eq(resultVersions.waveId, w.id), eq(resultVersions.status, 'ditarik')))
    ).sort(urutVersi);
    const ditarik = tarikRows.find((v) => !berlaku || lebihBaru(v, berlaku)) ?? null;
    return { berlaku, ditarik };
  }

  private labelVersi(v: Versi) {
    return { versi: v.version, terbitPada: v.publishedAt, catatan: v.note };
  }

  private async infoTarik(ctx: UserCtx, v: Versi | null) {
    if (!v) return null;
    const [u] = await this.db
      .select({ pada: reportDownloads.createdAt })
      .from(reportDownloads)
      .where(and(eq(reportDownloads.companyId, ctx.companyId!), eq(reportDownloads.versionId, v.id), eq(reportDownloads.userId, ctx.userId)))
      .orderBy(desc(reportDownloads.createdAt))
      .limit(1);
    return { versi: v.version, terbitPada: v.publishedAt, catatan: v.note, ditarikPada: v.withdrawnAt, alasan: v.withdrawReason, unduhSaya: u?.pada ?? null };
  }

  private async unduhTerakhir(ctx: UserCtx, waveId: string) {
    const [u] = await this.db
      .select({ pada: reportDownloads.createdAt, versi: resultVersions.version })
      .from(reportDownloads)
      .innerJoin(resultVersions, eq(resultVersions.id, reportDownloads.versionId))
      .where(and(eq(reportDownloads.companyId, ctx.companyId!), eq(reportDownloads.waveId, waveId), eq(reportDownloads.userId, ctx.userId)))
      .orderBy(desc(reportDownloads.createdAt))
      .limit(1);
    return u ?? null;
  }

  /**
   * Tingkat respons akhir (bukan angka analisis) untuk state "Belum terbit": dari daftar peserta gelombang
   * (wave_employee_snapshots.invited) dan status respondents, keseluruhan atau satu divisi.
   */
  private async respons(companyId: string, w: Wave, divisiId: string | null) {
    const [snap, resp, unitRows, emp] = await Promise.all([
      this.db
        .select({ employeeId: waveEmployeeSnapshots.employeeId, invited: waveEmployeeSnapshots.invited, division: waveEmployeeSnapshots.division })
        .from(waveEmployeeSnapshots)
        .where(and(eq(waveEmployeeSnapshots.companyId, companyId), eq(waveEmployeeSnapshots.waveId, w.id))),
      this.db.select({ employeeId: respondents.employeeId, status: respondents.status }).from(respondents).where(and(eq(respondents.companyId, companyId), eq(respondents.waveId, w.id))),
      this.db.select({ id: units.id, nama: units.name, kind: units.kind }).from(units).where(eq(units.companyId, companyId)),
      divisiId ? this.db.select({ id: employees.id, divisionId: employees.divisionId }).from(employees).where(eq(employees.companyId, companyId)) : Promise.resolve([]),
    ]);
    const divNama = new Map(unitRows.filter((u) => u.kind === 'division').map((u) => [u.nama, u.id]));
    const empDiv = new Map(emp.map((e) => [e.id, e.divisionId]));
    const status = new Map(resp.map((r) => [r.employeeId, r.status]));
    let diundang = 0;
    let selesai = 0;
    for (const s of snap) {
      if (!s.invited) continue;
      if (divisiId) {
        const d = (s.division ? divNama.get(s.division) : undefined) ?? empDiv.get(s.employeeId) ?? null;
        if (d !== divisiId) continue;
      }
      diundang++;
      if (status.get(s.employeeId) === 'complete') selesai++;
    }
    const persen = diundang ? (100 * selesai) / diundang : null;
    const kategori = kategoriTingkatRespons(persen);
    return { persen, selesai, diundang, kategori, labelKategori: labelKategori(kategori), batas: 80 };
  }

  /**
   * Tahap survei untuk state "Belum terbit" (tanpa angka analisis), menurut keadaan analisis yang sebenarnya:
   * uji selesai · sedang dianalisis (run berjalan) · menunggu analisis tim (antre otomatis, belum dijalankan, atau gagal).
   */
  private async tahap(companyId: string, w: Wave) {
    const ditutup = w.status === 'closed';
    const a = ditutup ? await keadaanAnalisis(this.db, companyId, w.id) : null;
    const ujiSelesai = a?.keadaan === 'selesai' && !!a.selesaiPada;
    const berjalan = a?.keadaan === 'berjalan';
    return [
      ditutup
        ? { kunci: 'tutup', judul: 'Pengumpulan ditutup', keterangan: waktuLengkap(w.closedAt ?? w.endsAt), status: 'selesai' }
        : { kunci: 'tutup', judul: 'Pengumpulan berjalan', keterangan: w.endsAt ? `Ditutup ${waktuLengkap(w.endsAt)}` : 'Jadwal tutup belum ditetapkan', status: 'berjalan' },
      {
        kunci: 'uji',
        judul: 'Uji kualitas data otomatis',
        keterangan: ujiSelesai ? `Selesai ${tgl(a!.selesaiPada!)} pukul ${jam(a!.selesaiPada!)} WIB` : berjalan ? 'Sedang dianalisis' : ditutup ? 'Menunggu analisis tim' : 'Menunggu pengumpulan ditutup',
        status: ujiSelesai ? 'selesai' : berjalan ? 'berjalan' : 'terkunci',
      },
      { kunci: 'periksa', judul: 'Pemeriksaan tim analis', keterangan: ujiSelesai ? 'Sedang berjalan' : 'Menunggu uji kualitas selesai', status: ujiSelesai ? 'berjalan' : 'terkunci' },
      { kunci: 'terbit', judul: 'Hasil terbit untuk manajemen, kepala divisi, dan HR manager', keterangan: 'Menunggu pemeriksaan selesai', status: 'terkunci' },
    ];
  }

  private salinan(v: Versi): SalinanTerbit {
    const s = v.snapshot as SalinanTerbit | null;
    if (!s?.pembaca) throw conflict('salinan_tidak_ada', 'Salinan hasil versi ini tidak ditemukan. Hubungi tim analis.');
    return istilahPembaca(s);
  }

  /** Persetujuan akses HR manager terkini (US-64): belum menjawab = tidak setuju. */
  private async persetujuanHr(companyId: string, waveId: string) {
    const rows = await this.db
      .select({ d: accessApprovals.decision })
      .from(accessApprovals)
      .innerJoin(accessRequests, eq(accessRequests.id, accessApprovals.requestId))
      .where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.waveId, waveId), eq(accessRequests.role, 'hr_manager')));
    return { terdampak: rows.length, setuju: rows.filter((r) => r.d === 'setuju').length };
  }

  private async pengantarDisembunyikan(ctx: UserCtx) {
    const [p] = await this.db
      .select({ pada: readerPrefs.introHiddenAt })
      .from(readerPrefs)
      .where(and(eq(readerPrefs.userId, ctx.userId), eq(readerPrefs.companyId, ctx.companyId!)))
      .limit(1);
    return !!p?.pada;
  }

  // ======================================================================= E7 · manajemen, HR manager

  async hasil(ctx: UserCtx) {
    const peran = this.peran(ctx);
    if (peran === 'unit_head') throw forbidden();
    const companyId = ctx.companyId!;
    const w = await this.waves.untukAnalisis(companyId);
    const { berlaku, ditarik } = await this.versi(companyId, w);
    const dasar = {
      peran,
      perusahaan: await this.perusahaan(companyId),
      gelombang: { nama: w.name },
      kalimatBelum: KALIMAT_BELUM_TERBIT,
      ditarik: await this.infoTarik(ctx, ditarik),
      pengantarDisembunyikan: await this.pengantarDisembunyikan(ctx),
      persetujuan: peran === 'hr_manager' ? await this.persetujuanHr(companyId, w.id) : null,
    };
    if (!berlaku) {
      return {
        ...dasar,
        keadaan: ditarik ? ('ditarik' as const) : ('belum_terbit' as const),
        versi: null,
        belum: ditarik ? null : { tahap: await this.tahap(companyId, w), respons: await this.respons(companyId, w, null) },
        hasil: null,
      };
    }
    const s = this.salinan(berlaku);
    const pb: PembacaPerusahaan = peran === 'hr_manager' ? s.pembaca.hr_manager : s.pembaca.management;
    const tm = pb.tampilan;
    const perKel = tm.respons.perKelompok;
    const minDiv = perKel.filter((k) => k.persen !== null).reduce((a, k) => Math.min(a, k.persen!), 100);
    return {
      ...dasar,
      keadaan: 'terbit' as const,
      versi: this.labelVersi(berlaku),
      belum: null,
      unduhTerakhir: await this.unduhTerakhir(ctx, w.id),
      halamanPdf: (await this.tataLetakVersi(ctx, berlaku, s, null)).halaman,
      hasil: {
        ringkasan: {
          judul: judulRingkasan(s, pb.temuan.length),
          keandalan: kalimatKeandalan(s),
          bahas: kalimatBahas(pb.temuan),
        },
        respons: { ...s.ringkasan.respons, batas: 80, batasDivisi: w.thresholdUnit, semuaDivisiDiAtasBatas: perKel.length > 0 && minDiv >= w.thresholdUnit, perKelompok: perKel },
        uji: s.ringkasan.uji,
        jaringan: tm.jaringan,
        jaringanUtama: jaringanUtama(tm.jaringan, pb.temuan),
        berlapis: tm.berlapis,
        jumlahDivisi: perKel.length,
        kelompokMinimal: s.parameter.kelompokMinimal,
        batasPinggiran: s.parameter.batasPinggiran,
        adaDigabung: perKel.some((k) => k.digabung),
        temuan: pb.temuan.map(tanpaSaran),
      },
    };
  }

  async temuan(ctx: UserCtx, kode: string) {
    const peran = this.peran(ctx);
    if (peran === 'unit_head') throw forbidden();
    const w = await this.waves.untukAnalisis(ctx.companyId!);
    const berlaku = await versiBerlaku(this.db, ctx.companyId!, w.id);
    if (!berlaku) throw notFound('Hasil belum terbit.');
    const s = this.salinan(berlaku);
    const t = (peran === 'hr_manager' ? s.pembaca.hr_manager : s.pembaca.management).temuan.find((x) => x.kode.toUpperCase() === kode.toUpperCase());
    if (!t) throw notFound(`Temuan ${kode} tidak ada di versi terbit.`);
    return { versi: this.labelVersi(berlaku), temuan: tanpaSaran(t) };
  }

  async sembunyikanPengantar(ctx: UserCtx) {
    this.peran(ctx);
    const now = new Date();
    await this.db
      .insert(readerPrefs)
      .values({ userId: ctx.userId, companyId: ctx.companyId!, introHiddenAt: now })
      .onConflictDoUpdate({ target: [readerPrefs.userId, readerPrefs.companyId], set: { introHiddenAt: now } });
    return { pengantarDisembunyikan: true };
  }

  // ======================================================================= E8 · kepala divisi

  async hasilDivisi(ctx: UserCtx) {
    if (this.peran(ctx) !== 'unit_head') throw forbidden();
    const companyId = ctx.companyId!;
    const div = await this.divisiKepala(ctx);
    const w = await this.waves.untukAnalisis(companyId);
    const { berlaku, ditarik } = await this.versi(companyId, w);
    const dasar = {
      peran: 'unit_head' as const,
      perusahaan: await this.perusahaan(companyId),
      gelombang: { nama: w.name },
      divisi: { nama: div.nama },
      kalimatBelum: KALIMAT_BELUM_TERBIT,
      ditarik: await this.infoTarik(ctx, ditarik),
    };
    if (!berlaku) {
      return {
        ...dasar,
        keadaan: ditarik ? ('ditarik' as const) : ('belum_terbit' as const),
        versi: null,
        belum: ditarik ? null : { tahap: (await this.tahap(companyId, w)).filter((t) => t.kunci !== 'uji').map((t) => (t.kunci === 'terbit' ? { ...t, judul: 'Hasil divisi terbit' } : t)), respons: await this.respons(companyId, w, div.id) },
        hasil: null,
      };
    }
    const s = this.salinan(berlaku);
    const pd: PembacaDivisi | undefined = s.pembaca.unit_head[div.id];
    const nDiv = s.pembaca.management.tampilan.respons.perKelompok.length;
    if (!pd) {
      // Divisi tanpa pegawai diundang: tidak ada hasil divisi.
      return { ...dasar, keadaan: 'terbit' as const, versi: this.labelVersi(berlaku), belum: null, unduhTerakhir: null, halamanPdf: null, hasil: null };
    }
    const tm = pd.tampilan;
    return {
      ...dasar,
      divisi: { nama: tm.divisi },
      keadaan: 'terbit' as const,
      versi: this.labelVersi(berlaku),
      belum: null,
      unduhTerakhir: await this.unduhTerakhir(ctx, w.id),
      halamanPdf: (await this.tataLetakVersi(ctx, berlaku, s, div.id)).halaman,
      hasil: {
        terlaluKecil: tm.terlaluKecil,
        digabung: tm.digabung,
        kelompokMinimal: s.parameter.kelompokMinimal,
        batasPinggiran: s.parameter.batasPinggiran,
        respons: { ...tm.respons, labelKategori: labelKategori(tm.respons.kategori), batas: 80 },
        jaringan: tm.jaringan,
        jaringanUtama: jaringanUtama(tm.jaringan, pd.temuan),
        jumlahDivisi: nDiv,
        temuanSendiri: pd.temuan.filter((t) => !lintasDivisi(t)).map(tanpaSaran),
        temuanLintas: pd.temuan.filter(lintasDivisi).map(tanpaSaran),
      },
    };
  }

  // ======================================================================= E9 · laporan

  private async bahan(ctx: UserCtx, v: Versi, s: SalinanTerbit, divisiId: string | null, w?: Wave): Promise<BahanLaporan> {
    const companyId = ctx.companyId!;
    const gelombang = w ?? (await this.waves.byId(companyId, v.waveId));
    const [run] = await this.db.select({ uji: analysisRuns.qualityTests }).from(analysisRuns).where(and(eq(analysisRuns.companyId, companyId), eq(analysisRuns.id, s.runId))).limit(1);
    const uji = ((run?.uji ?? []) as UjiTersimpan[]).map((u) => ({ no: u.no, nama: u.nama, hasil: u.hasil, status: u.status }));
    const isi: BahanLaporan['isi'] =
      divisiId !== null
        ? { jenis: 'divisi', pembaca: s.pembaca.unit_head[divisiId] }
        : { jenis: 'perusahaan', pembaca: ctx.role === 'hr_manager' ? s.pembaca.hr_manager : s.pembaca.management };
    if (isi.jenis === 'divisi' && !isi.pembaca) throw notFound('Belum ada hasil untuk divisi Anda di versi terbit.');
    const kode = new Set(isi.pembaca.temuan.map((t) => t.kode));
    const triangulasi: Record<string, TriangulasiTemuan> = {};
    for (const t of await triangulasiUntukLaporan(this.db, companyId, v.waveId)) if (kode.has(t.kode)) triangulasi[t.kode] = { label: t.label, kalimat: t.kalimat };
    return {
      perusahaan: await this.perusahaan(companyId),
      gelombang: { nama: gelombang.name, dibuka: gelombang.startsAt, ditutup: gelombang.closedAt ?? gelombang.endsAt },
      versi: { versi: v.version, terbitPada: v.publishedAt, catatan: v.note },
      salinan: s,
      isi,
      uji,
      triangulasi,
    };
  }

  private async pdf(ctx: UserCtx, dok: Dokumen, b: BahanLaporan, v: Versi, pada: Date) {
    const wm = teksWatermark({ nama: ctx.userName, peran: labelPeran(ctx), pada, versi: v.version });
    const hasil = await buatPdf(dok, { perusahaan: b.perusahaan, watermark: wm, kaki: (x, n) => teksKaki(v.version, v.publishedAt, x, n), judulPdf: dok.judul });
    return { ...hasil, wm };
  }

  private async tataLetakVersi(ctx: UserCtx, v: Versi, s: SalinanTerbit, divisiId: string | null, b?: BahanLaporan) {
    const kunci = `${v.id}|${divisiId ?? (ctx.role === 'hr_manager' ? 'hr' : 'manajemen')}`;
    const ada = this.tataLetak.get(kunci);
    if (ada) return ada;
    const bahan = b ?? (await this.bahan(ctx, v, s, divisiId));
    const r = await this.pdf(ctx, susunLaporan(bahan), bahan, v, new Date());
    const tl = { halaman: r.halaman, halamanBagian: r.halamanBagian };
    if (this.tataLetak.size > 200) this.tataLetak.clear();
    this.tataLetak.set(kunci, tl);
    return tl;
  }

  private async unduhanSaya(ctx: UserCtx, waveId: string) {
    const rows = await this.db
      .select({ pada: reportDownloads.createdAt, versi: resultVersions.version, jenis: reportDownloads.fileKind, halaman: reportDownloads.pages, unit: units.name, status: resultVersions.status })
      .from(reportDownloads)
      .innerJoin(resultVersions, eq(resultVersions.id, reportDownloads.versionId))
      .leftJoin(units, eq(units.id, reportDownloads.unitId))
      .where(and(eq(reportDownloads.companyId, ctx.companyId!), eq(reportDownloads.waveId, waveId), eq(reportDownloads.userId, ctx.userId)))
      .orderBy(desc(reportDownloads.createdAt));
    return rows.map((r) => ({
      pada: r.pada,
      versi: r.versi,
      berkas: r.jenis === 'divisi' ? `PDF Divisi ${r.unit ?? ''}`.trim() : r.jenis === 'hr' ? 'PDF manajemen (HR manager)' : 'PDF manajemen',
      halaman: r.halaman,
      ditarik: r.status === 'ditarik',
    }));
  }

  async laporan(ctx: UserCtx) {
    const peran = this.peran(ctx);
    const companyId = ctx.companyId!;
    const div = peran === 'unit_head' ? await this.divisiKepala(ctx) : null;
    const w = await this.waves.untukAnalisis(companyId);
    const { berlaku, ditarik } = await this.versi(companyId, w);
    const dasar = {
      peran,
      varian: div ? ('divisi' as const) : ('manajemen' as const),
      perusahaan: await this.perusahaan(companyId),
      gelombang: { nama: w.name },
      divisi: div ? { nama: div.nama } : null,
      kalimatBelum: KALIMAT_BELUM_TERBIT,
      ditarik: await this.infoTarik(ctx, ditarik),
      unduhan: await this.unduhanSaya(ctx, w.id),
    };
    if (!berlaku) {
      return { ...dasar, keadaan: ditarik ? ('ditarik' as const) : ('belum_terbit' as const), versi: null, belum: ditarik ? null : { respons: await this.respons(companyId, w, div?.id ?? null) }, dokumen: null, halaman: null, watermark: null };
    }
    const s = this.salinan(berlaku);
    if (div && !s.pembaca.unit_head[div.id]) {
      return { ...dasar, keadaan: 'terbit' as const, versi: this.labelVersi(berlaku), belum: null, dokumen: null, halaman: null, watermark: null };
    }
    const b = await this.bahan(ctx, berlaku, s, div?.id ?? null, w);
    const dok = susunLaporan(b);
    const tl = await this.tataLetakVersi(ctx, berlaku, s, div?.id ?? null, b);
    const wm = teksWatermark({ nama: ctx.userName, peran: labelPeran(ctx), pada: new Date(), versi: berlaku.version });
    return {
      ...dasar,
      divisi: div ? { nama: (b.isi.pembaca as PembacaDivisi).tampilan.divisi } : null,
      keadaan: 'terbit' as const,
      versi: this.labelVersi(berlaku),
      belum: null,
      halaman: tl.halaman,
      watermark: { baris1: wm.baris1, baris2: wm.baris2 },
      dokumen: { judul: dok.judul, bagian: dok.bagian.map((bg) => ({ ...bg, halaman: tl.halamanBagian[bg.id] ?? null })) },
    };
  }

  async daftarUnduhan(ctx: UserCtx) {
    this.peran(ctx);
    const w = await this.waves.untukAnalisis(ctx.companyId!);
    return { unduhan: await this.unduhanSaya(ctx, w.id) };
  }

  /** POST hasil/laporan/pdf: PDF dibuat per unduhan dengan watermark pengunduh; versi ditarik tidak bisa diunduh (409). */
  async unduhPdf(ctx: UserCtx) {
    const peran = this.peran(ctx);
    const companyId = ctx.companyId!;
    const div = peran === 'unit_head' ? await this.divisiKepala(ctx) : null;
    const w = await this.waves.untukAnalisis(companyId);
    const { berlaku, ditarik } = await this.versi(companyId, w);
    if (!berlaku) {
      if (ditarik) throw conflict('versi_ditarik', `Versi ${ditarik.version} sudah ditarik tim analis, jadi laporannya tidak bisa diunduh. Anda akan menerima email saat versi baru terbit.`);
      throw conflict('belum_terbit', 'Laporan PDF bisa diunduh setelah hasil terbit.');
    }
    const s = this.salinan(berlaku);
    const b = await this.bahan(ctx, berlaku, s, div?.id ?? null, w);
    const dok = susunLaporan(b);
    const pada = new Date();
    const mulai = Date.now();
    const r = await this.pdf(ctx, dok, b, berlaku, pada);
    const lamaMs = Date.now() - mulai;
    // Versi bisa ditarik saat PDF sedang dibuat: periksa lagi sebelum diserahkan.
    const [cek] = await this.db.select({ status: resultVersions.status }).from(resultVersions).where(eq(resultVersions.id, berlaku.id)).limit(1);
    if (cek?.status !== 'terbit') throw conflict('versi_ditarik', `Versi ${berlaku.version} sudah ditarik tim analis, jadi laporannya tidak bisa diunduh.`);

    const fileKind = div ? 'divisi' : peran === 'hr_manager' ? 'hr' : 'manajemen';
    const namaDiv = div ? (b.isi.pembaca as PembacaDivisi).tampilan.divisi : null;
    await this.db.insert(reportDownloads).values({
      companyId,
      waveId: w.id,
      versionId: berlaku.id,
      userId: ctx.userId,
      role: peran,
      fileKind,
      unitId: div?.id ?? null,
      pages: r.halaman,
      watermark: r.wm.satuBaris,
      ip: ctx.ip,
    });
    const lingkup = div ? `Divisi ${namaDiv} · agregat tanpa nama` : 'Seluruh perusahaan · agregat tanpa nama';
    await this.riwayat.catat(ctx, {
      jenis: 'unduh',
      kejadian: `Mengunduh laporan hasil PDF${div ? ` Divisi ${namaDiv}` : ''} (Versi ${berlaku.version}, ${r.halaman} halaman, dengan watermark)`,
      objek: `laporan:${berlaku.id}`,
      lingkup,
      alasan: null,
      watermark: r.wm.satuBaris,
      waveId: w.id,
      rincian: { Berkas: `PDF · ${r.halaman} halaman`, Versi: berlaku.version, Isi: 'Agregat, tanpa nama' },
    });
    await this.audit.log(ctx, 'unduh_laporan_pdf', {
      type: 'result_version',
      id: berlaku.id,
      new: { versi: berlaku.version, varian: div ? `divisi:${div.id}` : fileKind, halaman: r.halaman, lamaMs },
    });
    return { bytes: r.bytes, berkas: dok.berkas, halaman: r.halaman, lamaMs };
  }
}
