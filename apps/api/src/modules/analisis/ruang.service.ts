/**
 * E1 Ruang analisis dan E2 Uji kualitas data (tim analis). Hanya angka agregat, status uji, dan status temuan;
 * tidak ada isi jawaban per orang. Kode warna dihitung dengan fungsi warna.ts mesin (bukan di web).
 */
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, or, gt } from 'drizzle-orm';
import { DB, type Db } from '../../common/db.module';
import { WaveService, type Wave } from '../../common/wave.service';
import { AuditService } from '../../common/audit.service';
import { badRequest, conflict } from '../../common/errors';
import type { UserCtx } from '../../common/auth/context';
import {
  analysisResults,
  analysisRuns,
  analysisSteps,
  auditLogs,
  companies,
  employees,
  findings,
  qualityTestInputs,
  resultVersions,
  units,
  unitWorkNatures,
  userRoles,
  users,
} from '../../db/schema';
import { kategoriTingkatRespons, kategoriUjiKualitas, labelKategori, type KategoriWarna } from '../../analisis';
import { AnalisisService, STATUS_MESIN, rekapUji, type HasilJalan, type UjiTersimpan } from './analisis.service';
import { sifatBerlaku, type InputUji10 } from './muat-data';

export type Keadaan = 'belum_ditutup' | 'belum_dijalankan' | 'berjalan' | 'gagal_hitung' | 'siap';
type Run = typeof analysisRuns.$inferSelect;

const STATUS_LABEL: Record<string, string> = { lolos: 'Lolos', warn: 'Perlu perhatian', info: 'Informasi', gagal: 'Gagal', belum: 'Belum dicatat' };
const LABEL_KAT: Record<string, string> = { baik: 'Baik', perlu_perhatian: 'Perlu perhatian', alert: 'Perlu perhatian utama', netral: 'Netral', rendah: 'Rendah', sedang: 'Sedang', setara: 'Setara' };

/** Kategori warna + label teks (warna tidak pernah tanpa label). */
const warna = (k: KategoriWarna | null) => ({ kategori: k, label: labelKategori(k) });

/** Aksi riwayat yang ditampilkan di "Aktivitas terakhir" E1. */
const AKSI_AKTIVITAS = [
  'tutup_pengumpulan_otomatis',
  'tutup_pengumpulan',
  'uji_metrik_dijalankan',
  'jalankan_ulang_uji',
  'hitung_ulang_label',
  'tandai_uji_ditinjau',
  'batal_tandai_uji',
  'catat_uji_tampang',
  'unduh_data_mentah',
  'isi_sifat_kerja_analis',
  'revisi_sifat_kerja',
  'konfirmasi_sifat_kerja',
  'setujui_temuan',
  'ubah_temuan',
  'tolak_temuan',
  'turunkan_keyakinan',
  'buka_peta_identitas',
  'ubah_parameter',
  'terbitkan_versi',
  'tarik_versi',
];

function labelPerubahan(v: string): string {
  const [k, ...rest] = v.split(' · ');
  return [LABEL_KAT[k] ?? k, ...rest].join(' · ');
}

@Injectable()
export class RuangService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly waves: WaveService,
    private readonly audit: AuditService,
    private readonly analisis: AnalisisService,
  ) {}

  private gelombang(w: Wave) {
    return { nama: w.name, status: w.status, mulai: w.startsAt, tutup: w.endsAt, ditutupPada: w.closedAt ?? (w.status === 'closed' ? w.endsAt : null) };
  }

  /** Keadaan layar + run terakhir yang selesai. */
  private async keadaan(companyId: string, w: Wave): Promise<{ keadaan: Keadaan; run: Run | null; berjalan: boolean }> {
    if (w.status !== 'closed') return { keadaan: 'belum_ditutup', run: null, berjalan: false };
    const [terakhir, selesai] = await Promise.all([this.analisis.runTerakhir(companyId, w.id), this.analisis.runSelesai(companyId, w.id)]);
    const berjalan = terakhir?.status === 'berjalan' && !!terakhir.startedAt && Date.now() - terakhir.startedAt.getTime() < 5 * 60_000;
    if (!selesai) return { keadaan: berjalan ? 'berjalan' : terakhir?.status === 'gagal' ? 'gagal_hitung' : 'belum_dijalankan', run: null, berjalan };
    return { keadaan: 'siap', run: selesai, berjalan };
  }

  private async langkahSelesai(companyId: string, waveId: string) {
    const rows = await this.db
      .select({ step: analysisSteps.step, doneAt: analysisSteps.doneAt, oleh: users.name })
      .from(analysisSteps)
      .leftJoin(users, eq(users.id, analysisSteps.doneBy))
      .where(and(eq(analysisSteps.companyId, companyId), eq(analysisSteps.waveId, waveId)));
    return new Map(rows.map((r) => [r.step, r]));
  }

  // ======================================================================== E1

  async ruang(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const w = await this.waves.untukAnalisis(companyId);
    const [perusahaan] = await this.db.select({ nama: companies.name }).from(companies).where(eq(companies.id, companyId));
    const { keadaan, run, berjalan } = await this.keadaan(companyId, w);
    const dasar = { keadaan, berjalan, perusahaan: perusahaan?.nama ?? '', gelombang: this.gelombang(w) };
    if (keadaan !== 'siap' || !run) return dasar;

    const [langkahRows, temuanRows, sifatRows, divisiRows, versiRows, siloRows] = await Promise.all([
      this.langkahSelesai(companyId, w.id),
      this.db
        .select({ code: findings.code, status: findings.status, isTentative: findings.isTentative, judul: findings.content })
        .from(findings)
        .where(and(eq(findings.companyId, companyId), eq(findings.waveId, w.id)))
        .orderBy(asc(findings.createdAt)),
      this.db.select().from(unitWorkNatures).where(and(eq(unitWorkNatures.companyId, companyId), eq(unitWorkNatures.waveId, w.id))),
      this.db.select({ id: units.id, nama: units.name }).from(units).where(and(eq(units.companyId, companyId), eq(units.kind, 'division'))).orderBy(asc(units.name)),
      this.db
        .select({ version: resultVersions.version, publishedAt: resultVersions.publishedAt })
        .from(resultVersions)
        .where(and(eq(resultVersions.companyId, companyId), eq(resultVersions.waveId, w.id), eq(resultVersions.status, 'terbit')))
        .orderBy(desc(resultVersions.publishedAt))
        .limit(1),
      this.db
        .select({ unitId: analysisResults.scopeKey, network: analysisResults.network, metrics: analysisResults.metrics })
        .from(analysisResults)
        .where(and(eq(analysisResults.companyId, companyId), eq(analysisResults.runId, run.id), eq(analysisResults.scope, 'divisi'))),
    ]);

    // ---- kartu
    const c = (run.counts ?? {}) as { diundang: number; selesai: number; sebagian: number; belumMulai: number; persen: number | null };
    const uji = (run.qualityTests ?? []) as unknown as UjiTersimpan[];
    const rekap = rekapUji(uji);
    const aktif = temuanRows.filter((f) => f.status !== 'ditolak');
    const disetujui = aktif.filter((f) => f.status === 'disetujui');
    const ditolak = temuanRows.filter((f) => f.status === 'ditolak');
    const perlu = temuanRows.filter((f) => f.status === 'perlu_ditinjau');

    // ---- langkah
    const nama = new Map(divisiRows.map((d) => [d.id, d.nama]));
    const sifatPer = new Map(sifatRows.map((s) => [s.unitId, s]));
    const belumSifat = divisiRows.filter((d) => sifatBerlaku(sifatPer.get(d.id)).nilai === 'tidak_tahu');
    const dikonfirmasi = divisiRows.filter((d) => !!sifatPer.get(d.id)?.headValue).length;
    const labelJaringan = new Map<string, string>();
    const siloDivisi: { divisi: string; jaringan: string; cara: number }[] = [];
    for (const r of siloRows) {
      const m = r.metrics as { silo?: { labelSilo?: boolean; jumlahCara?: number }; label?: string };
      if (r.network === 'respons' || r.network === 'gabungan') continue;
      if (m.silo?.labelSilo) siloDivisi.push({ divisi: nama.get(r.unitId) ?? r.unitId, jaringan: r.network, cara: m.silo.jumlahCara ?? 0 });
    }
    const orgRows = await this.db
      .select({ network: analysisResults.network, metrics: analysisResults.metrics })
      .from(analysisResults)
      .where(and(eq(analysisResults.companyId, companyId), eq(analysisResults.runId, run.id), eq(analysisResults.scope, 'organisasi')));
    for (const r of orgRows) labelJaringan.set(r.network, ((r.metrics as { label?: string }).label ?? r.network) as string);

    const l1 = langkahRows.get(1);
    const selesai1 = !!l1;
    const selesai2 = belumSifat.length === 0;
    const selesai3 = true; // metrik dan pola dihitung bersama run
    const selesai4 = perlu.length === 0;
    const terbit = versiRows[0] ?? null;
    const siapTerbit = selesai1 && selesai2 && selesai3 && selesai4;
    const ujiCount = [
      `${rekap.lolos} lolos`,
      `${rekap.perluPerhatian} perlu perhatian`,
      `${rekap.informasi} informasi`,
      ...(rekap.gagal ? [`${rekap.gagal} gagal`] : []),
      ...(rekap.belum ? [`${rekap.belum} belum dicatat`] : []),
    ].join(' · ');
    const namaBelum = belumSifat.map((d) => d.nama);
    const gabung = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} dan ${xs[xs.length - 1]}`);
    const kurang: string[] = [];
    if (!selesai1) kurang.push('tinjau uji kualitas');
    if (!selesai2) kurang.push(`sifat kerja ${gabung(namaBelum)}`);
    if (!selesai4) kurang.push(`${perlu.length} temuan`);

    const langkah = [
      {
        n: 1,
        judul: 'Uji kualitas data',
        status: selesai1 ? 'selesai' : 'berjalan',
        ringkas: ujiCount,
        catatan: selesai1 ? { jenis: 'ditinjau', oleh: l1!.oleh, pada: l1!.doneAt } : { jenis: 'belum_ditinjau' },
        ke: '/analisis/uji-kualitas',
        aksi: 'Lihat hasil uji',
        sisa: selesai1 ? 0 : 1,
      },
      {
        n: 2,
        judul: 'Sifat kerja tim',
        status: selesai2 ? 'selesai' : 'berjalan',
        ringkas: `${dikonfirmasi} dari ${divisiRows.length} divisi dikonfirmasi kepala divisi`,
        catatan: selesai2 ? { jenis: 'lengkap' } : { jenis: 'belum_lengkap', divisi: namaBelum },
        ke: '/analisis/sifat-kerja',
        aksi: selesai2 ? 'Lihat sifat kerja' : namaBelum.length === 1 ? `Isi sifat kerja ${namaBelum[0]}` : 'Isi sifat kerja',
        sisa: belumSifat.length,
      },
      {
        n: 3,
        judul: 'Peta dan pola',
        status: 'selesai',
        ringkas: `Metrik dihitung ${'{waktu}'} · label silo ${new Set(siloDivisi.map((s) => s.divisi)).size} divisi`,
        waktu: run.finishedAt,
        catatan: { jenis: 'silo', daftar: siloDivisi.map((s) => ({ ...s, jaringan: labelJaringan.get(s.jaringan) ?? s.jaringan })) },
        ke: '/analisis/peta',
        aksi: 'Buka peta dan pola',
        sisa: 0,
      },
      {
        n: 4,
        judul: 'Validasi temuan',
        status: selesai4 ? 'selesai' : 'berjalan',
        ringkas: `${temuanRows.length - perlu.length} dari ${temuanRows.length} selesai (${disetujui.length} disetujui, ${ditolak.length} ditolak)`,
        catatan: { jenis: 'temuan', perlu: perlu.map((f) => ({ kode: f.code, judul: f.judul.judul, dugaan: f.isTentative })) },
        ke: '/analisis/temuan',
        aksi: 'Buka validasi',
        sisa: perlu.length,
      },
      {
        n: 5,
        judul: 'Terbitkan',
        status: terbit ? 'selesai' : siapTerbit ? 'berjalan' : 'terkunci',
        ringkas: terbit ? `Versi ${terbit.version} terbit` : siapTerbit ? 'Siap terbit' : 'Terkunci sampai langkah 1–4 selesai',
        catatan: terbit ? { jenis: 'terbit', versi: terbit.version, pada: terbit.publishedAt } : { jenis: 'kurang', daftar: kurang },
        ke: '/analisis/terbitkan',
        aksi: terbit ? 'Lihat versi' : 'Buka Terbitkan',
        sisa: 0,
      },
    ];

    // ---- banner "Langkah berikutnya"
    const tombol: { label: string; ke: string; utama: boolean; ikon: string }[] = [];
    let bannerJudul: string;
    const bannerTeks: string[] = [];
    if (!selesai2) bannerTeks.push(`Sifat kerja ${gabung(namaBelum)} belum dikonfirmasi saat pengumpulan ditutup, jadi perlu Anda isi sebelum terbit.`);
    if (!selesai1) bannerTeks.push('Uji kualitas belum ditandai sudah ditinjau.');
    if (!selesai4) {
      bannerJudul = `${perlu.length} temuan menunggu validasi Anda`;
      if (!selesai2 || !selesai1) bannerTeks.push('Temuan lain bisa divalidasi sekarang.');
      if (!selesai2) tombol.push({ label: langkah[1].aksi, ke: '/analisis/sifat-kerja', utama: false, ikon: 'ri-team-line' });
      if (!selesai1) tombol.push({ label: 'Lihat hasil uji', ke: '/analisis/uji-kualitas', utama: false, ikon: 'ri-checkbox-circle-line' });
      tombol.push({ label: 'Lanjutkan validasi temuan', ke: '/analisis/temuan', utama: true, ikon: 'ri-arrow-right-line' });
    } else if (!selesai2) {
      bannerJudul = `Sifat kerja ${gabung(namaBelum)} perlu diisi`;
      if (!selesai1) tombol.push({ label: 'Lihat hasil uji', ke: '/analisis/uji-kualitas', utama: false, ikon: 'ri-checkbox-circle-line' });
      tombol.push({ label: langkah[1].aksi, ke: '/analisis/sifat-kerja', utama: true, ikon: 'ri-arrow-right-line' });
    } else if (!selesai1) {
      bannerJudul = 'Tinjau hasil uji kualitas';
      tombol.push({ label: 'Lihat hasil uji', ke: '/analisis/uji-kualitas', utama: true, ikon: 'ri-arrow-right-line' });
    } else if (!terbit) {
      bannerJudul = 'Langkah 1–4 selesai · siap terbit';
      bannerTeks.push('Periksa pratinjau untuk setiap peran, lalu terbitkan Versi 1.0.');
      tombol.push({ label: 'Buka Terbitkan', ke: '/analisis/terbitkan', utama: true, ikon: 'ri-arrow-right-line' });
    } else {
      bannerJudul = `Versi ${terbit.version} sudah terbit`;
      bannerTeks.push('Perubahan berikutnya menjadi versi baru; versi lama tetap tersimpan.');
    }

    const [siapa, aktivitas, unduhTerakhir] = await Promise.all([this.siapaMelihat(ctx, w, terbit, c.persen), this.aktivitas(companyId, w.id), this.unduhTerakhir(ctx)]);

    return {
      ...dasar,
      run: { id: run.id, selesaiPada: run.finishedAt, pemicu: run.trigger },
      kartu: {
        respons: { persen: c.persen, selesai: c.selesai, diundang: c.diundang, sebagian: c.sebagian, belumMulai: c.belumMulai, batasTotal: w.thresholdTotal, batasDivisi: w.thresholdUnit, ...warna(kategoriTingkatRespons(c.persen)) },
        uji: { ...rekap, catatan: rekap.perluPerhatian + rekap.gagal, ujiCatatan: uji.filter((u) => u.status === 'warn' || u.status === 'gagal').map((u) => ({ no: u.no, nama: u.nama })) },
        temuan: {
          siap: disetujui.length,
          total: aktif.length,
          disetujui: disetujui.map((f) => f.code),
          perluDitinjau: perlu.length,
          ditolak: ditolak.map((f) => ({ kode: f.code, judul: f.judul.judul })),
          dugaan: perlu.filter((f) => f.isTentative).map((f) => f.code),
        },
      },
      langkah,
      langkahSelesai: langkah.filter((s) => s.status === 'selesai').length,
      banner: { judul: bannerJudul, teks: bannerTeks.join(' '), tombol },
      siapa,
      aktivitas,
      dataMentah: { terakhir: unduhTerakhir },
    };
  }

  private async siapaMelihat(ctx: UserCtx, w: Wave, terbit: { version: string } | null, persen: number | null) {
    const now = new Date();
    const peran = await this.db
      .select({ role: userRoles.role, userId: userRoles.userId, nama: users.name, unitId: userRoles.unitId, employeeId: userRoles.employeeId, isPartner: userRoles.isPartner, expiresAt: userRoles.expiresAt, jabatan: employees.position })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .leftJoin(employees, eq(employees.id, userRoles.employeeId))
      .where(and(eq(userRoles.companyId, ctx.companyId!), isNull(userRoles.deactivatedAt), or(isNull(userRoles.expiresAt), gt(userRoles.expiresAt, now))));
    const per = (r: string) => peran.filter((p) => p.role === r);
    const pct = persen === null ? '–' : persen.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const v = terbit?.version;
    const mgmt = per('management');
    const kepala = per('unit_head');
    const hr = per('hr_manager');
    const admin = per('company_admin');
    const saya = per('analyst').find((p) => p.userId === ctx.userId);
    return [
      {
        peran: 'Manajemen perusahaan',
        siapa: mgmt.length ? mgmt.map((m) => m.nama).join(', ') : 'Belum ada',
        keterangan: mgmt.length === 1 ? (mgmt[0].jabatan ?? '') : mgmt.length ? `${mgmt.length} orang` : '',
        melihat: v ? `Ya · Versi ${v}` : 'Belum',
        bisa: !!v,
        sekarang: v
          ? `Hasil survei Versi ${v}: agregat tanpa nama.`
          : `Tahap "Analisis" dan tingkat respons ${pct}%, dengan keterangan: analisis hasil baru dirilis setelah diperiksa tim analis.`,
      },
      {
        peran: 'Kepala divisi',
        siapa: `${kepala.length} orang`,
        keterangan: kepala.map((k) => k.nama).join(', '),
        melihat: v ? `Ya · Versi ${v}` : 'Belum',
        bisa: !!v,
        sekarang: v ? 'Hasil divisinya sendiri dan temuan lintas divisi yang menyebut divisinya.' : 'Tahap "Analisis" dan tingkat respons divisinya sendiri, dengan keterangan yang sama.',
      },
      hr.length
        ? {
            peran: 'HR manager',
            siapa: hr.map((h) => h.nama).join(', '),
            keterangan: hr.length === 1 ? (hr[0].jabatan ?? '') : `${hr.length} orang`,
            melihat: v ? `Ya · Versi ${v}` : 'Belum',
            bisa: !!v,
            sekarang: v
              ? 'Hasil agregat dan data dengan identitas peserta yang menyetujui (dengan kode email).'
              : 'Tahap "Analisis" dan tingkat respons. Data dengan identitas peserta hanya untuk peserta yang menyetujui.',
          }
        : {
            peran: 'HR manager',
            siapa: 'Belum ada HR manager',
            keterangan: 'Maks. 2 orang · ditambahkan admin',
            melihat: 'Tidak ada',
            bisa: false,
            kosong: true,
            sekarang: 'Bila ditambahkan saat gelombang ini, peserta diminta persetujuan dulu sebelum data dengan identitas pesertanya terbuka.',
          },
      {
        peran: 'Admin perusahaan',
        siapa: admin.map((a) => a.nama).join(', ') || 'Belum ada',
        keterangan: admin.length === 1 ? (admin[0].jabatan ?? '') : '',
        melihat: 'Tidak melihat hasil',
        bisa: false,
        sekarang: 'Layanan dengan tim analis: admin melihat tahap dan pengisian, lalu diberi tahu saat hasil terbit.',
      },
      {
        peran: 'Tim analis',
        siapa: `${ctx.userName} (Anda)`,
        keterangan: saya?.isPartner ? `Mitra analis${saya.expiresAt ? ` · akses sampai {tanggal}` : ''}` : 'Tim analis',
        aksesSampai: saya?.expiresAt ?? null,
        melihat: 'Ya · draf',
        bisa: true,
        sekarang: 'Semua draf, uji kualitas, dan peta jaringan dengan identitas peserta (dengan kode email).',
      },
    ];
  }

  private async aktivitas(companyId: string, waveId: string) {
    void waveId;
    const rows = await this.db
      .select({ id: auditLogs.id, action: auditLogs.action, aktor: auditLogs.actorLabel, newValue: auditLogs.newValue, objectId: auditLogs.objectId, pada: auditLogs.createdAt })
      .from(auditLogs)
      .where(and(eq(auditLogs.companyId, companyId), inArray(auditLogs.action, AKSI_AKTIVITAS)))
      .orderBy(desc(auditLogs.createdAt))
      .limit(20);
    return rows.map((r) => ({ id: r.id, pada: r.pada, ...teksAktivitas(r.action, r.aktor ?? 'Sistem', (r.newValue ?? {}) as Record<string, unknown>) }));
  }

  private async unduhTerakhir(ctx: UserCtx) {
    const [r] = await this.db
      .select({ pada: auditLogs.createdAt, newValue: auditLogs.newValue })
      .from(auditLogs)
      .where(and(eq(auditLogs.companyId, ctx.companyId!), eq(auditLogs.actorUserId, ctx.userId), eq(auditLogs.action, 'unduh_data_mentah')))
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);
    return r ? { pada: r.pada, format: ((r.newValue ?? {}) as { format?: string }).format ?? null } : null;
  }

  // ======================================================================== E2

  async uji(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const w = await this.waves.untukAnalisis(companyId);
    const { keadaan, run, berjalan } = await this.keadaan(companyId, w);
    const dasar = { keadaan, berjalan, gelombang: this.gelombang(w) };
    if (keadaan !== 'siap' || !run) return dasar;

    const [langkah, pertama, inputRows, temuanRows, unitRows] = await Promise.all([
      this.langkahSelesai(companyId, w.id),
      this.db
        .select({ pada: analysisRuns.finishedAt, trigger: analysisRuns.trigger, oleh: analysisRuns.createdBy })
        .from(analysisRuns)
        .where(and(eq(analysisRuns.companyId, companyId), eq(analysisRuns.waveId, w.id), eq(analysisRuns.status, 'selesai')))
        .orderBy(asc(analysisRuns.createdAt))
        .limit(1),
      this.db
        .select({ q: qualityTestInputs, nama: users.name })
        .from(qualityTestInputs)
        .leftJoin(users, eq(users.id, qualityTestInputs.updatedBy))
        .where(and(eq(qualityTestInputs.companyId, companyId), eq(qualityTestInputs.waveId, w.id))),
      this.db
        .select({ code: findings.code, status: findings.status, evidence: findings.evidence })
        .from(findings)
        .where(and(eq(findings.companyId, companyId), eq(findings.waveId, w.id))),
      this.db.select({ id: units.id, nama: units.name }).from(units).where(eq(units.companyId, companyId)),
    ]);
    const unitNama = new Map(unitRows.map((u) => [u.id, u.nama]));
    const orgRows = await this.db
      .select({ network: analysisResults.network, metrics: analysisResults.metrics })
      .from(analysisResults)
      .where(and(eq(analysisResults.companyId, companyId), eq(analysisResults.runId, run.id), eq(analysisResults.scope, 'organisasi')));
    const labelJaringan = new Map(orgRows.map((r) => [r.network, ((r.metrics as { label?: string }).label ?? r.network) as string]));
    const input = new Map(inputRows.map((r) => [r.q.testNo, r]));
    const uji = (run.qualityTests ?? []) as unknown as UjiTersimpan[];
    const rekap = rekapUji(uji);
    const params = run.params as { batasPegawaiBaruBulan?: number };
    const c = (run.counts ?? {}) as { diundang: number; selesai: number; sebagian: number; belumMulai: number; tidakIkut: number; pegawaiBaru: number };
    const terkait = (no: number) =>
      temuanRows
        .filter((f) => f.status !== 'ditolak')
        .filter((f) => {
          const ev = (f.evidence ?? {}) as { ujiPerluPerhatian?: number[]; ujiGagal?: number[] };
          return (ev.ujiPerluPerhatian ?? []).includes(no) || (ev.ujiGagal ?? []).includes(no);
        })
        .map((f) => f.code);
    const namaKelompok = (k: string) => (k.startsWith('cabang:') ? `Cabang ${k.slice(7)}` : (unitNama.get(k) ?? k));
    const perubahan = (u: UjiTersimpan) =>
      (((u.rincian.angka as { perubahan?: { jaringan: string; kelompok: string; sebelum: string; sesudah: string }[] }).perubahan ?? []) as { jaringan: string; kelompok: string; sebelum: string; sesudah: string }[]).map(
        (p) => ({ kelompok: namaKelompok(p.kelompok), jaringan: labelJaringan.get(p.jaringan) ?? p.jaringan, sebelum: labelPerubahan(p.sebelum), sesudah: labelPerubahan(p.sesudah) }),
      );

    const l1 = langkah.get(1);
    const p1 = pertama[0];
    return {
      ...dasar,
      run: { id: run.id, selesaiPada: run.finishedAt, pemicu: run.trigger },
      pertama: { pada: p1?.pada ?? run.finishedAt, otomatis: p1?.trigger === 'tutup' || !p1?.oleh },
      jalanUlangPada: run.trigger === 'jalankan_ulang' ? run.finishedAt : null,
      ditinjau: l1 ? { oleh: l1.oleh, pada: l1.doneAt } : null,
      rekap,
      kartu: {
        lolos: { jumlah: rekap.lolos, ...warna(rekap.lolos ? kategoriUjiKualitas('lolos') : null) },
        perluPerhatian: { jumlah: rekap.perluPerhatian, ...warna(rekap.perluPerhatian ? kategoriUjiKualitas('perlu_perhatian') : null), uji: uji.filter((u) => u.status === 'warn').map((u) => ({ no: u.no, nama: u.nama })) },
        gagal: { jumlah: rekap.gagal, ...warna(rekap.gagal ? kategoriUjiKualitas('gagal') : null), uji: uji.filter((u) => u.status === 'gagal').map((u) => ({ no: u.no, nama: u.nama })) },
        informasi: { jumlah: rekap.informasi, ...warna(null), uji: uji.filter((u) => u.status === 'info').map((u) => ({ no: u.no, nama: u.nama })) },
      },
      uji: uji.map((u) => {
        const st = STATUS_MESIN[u.status];
        const inp = input.get(u.no);
        let hasil = u.hasil;
        const angka = u.rincian.angka as Record<string, unknown>;
        if (u.no === 10 && inp?.q.input) {
          const x = inp.q.input as InputUji10;
          hasil = `${x.mengenali} dari ${x.jumlahInforman} informan${x.informan ? ` (${x.informan})` : ''} mengenali pola utama`;
        }
        return {
          no: u.no,
          nama: u.nama,
          hasil,
          batas: u.rincian.batas,
          status: u.status,
          statusLabel: STATUS_LABEL[u.status],
          kategori: kategoriUjiKualitas(st),
          temuanTerkait: terkait(u.no),
          catatan: inp?.q.analystNote ?? null,
          rincian:
            u.no === 3
              ? { batasPenuh: angka.batasPenuh, tidakAdaSesuai: angka.tidakAdaSesuai }
              : u.no === 7 || u.no === 11
                ? { perubahan: perubahan(u), belumMengisi: angka.belumMengisi ?? null, diundang: angka.diundang ?? null, responden: angka.responden ?? null }
                : u.no === 10
                  ? { input: inp?.q.input ?? null, diisiOleh: inp?.nama ?? null, diisiPada: inp?.q.updatedAt ?? null }
                  : null,
        };
      }),
      catatanAnalisis: {
        pegawaiBaru: c.pegawaiBaru ?? 0,
        batasPegawaiBaruBulan: params.batasPegawaiBaruBulan ?? 3,
        tanggalAcuan: w.startsAt,
        tidakIkut: c.tidakIkut ?? 0,
        belumSelesai: (c.diundang ?? 0) - (c.selesai ?? 0),
        sebagian: c.sebagian ?? 0,
        belumMulai: c.belumMulai ?? 0,
        diundang: c.diundang ?? 0,
      },
      keterbatasan: run.limitationText,
    };
  }

  /** "Tandai sudah ditinjau" (langkah 1 selesai). Tanpa modal; idempoten. */
  async tandaiDitinjau(ctx: UserCtx) {
    const w = await this.analisis.gelombangDitutup(ctx.companyId!);
    const run = await this.analisis.runSelesai(ctx.companyId!, w.id);
    if (!run) throw conflict('analisis_belum_dijalankan', 'Uji kualitas belum dijalankan. Jalankan analisis dulu.');
    const [ada] = await this.db
      .select()
      .from(analysisSteps)
      .where(and(eq(analysisSteps.companyId, ctx.companyId!), eq(analysisSteps.waveId, w.id), eq(analysisSteps.step, 1)));
    if (ada) return { ditinjau: { oleh: ctx.userName, pada: ada.doneAt } };
    const [row] = await this.db.insert(analysisSteps).values({ companyId: ctx.companyId!, waveId: w.id, step: 1, doneBy: ctx.userId }).returning();
    await this.audit.log(ctx, 'tandai_uji_ditinjau', { type: 'wave', id: w.id, new: { run: run.id, uji: rekapUji((run.qualityTests ?? []) as unknown as UjiTersimpan[]) } });
    return { ditinjau: { oleh: ctx.userName, pada: row.doneAt } };
  }

  /** "Batalkan tanda": langkah 1 kembali sedang berjalan. */
  async batalTinjau(ctx: UserCtx) {
    const w = await this.analisis.gelombangDitutup(ctx.companyId!);
    const hapus = await this.db
      .delete(analysisSteps)
      .where(and(eq(analysisSteps.companyId, ctx.companyId!), eq(analysisSteps.waveId, w.id), eq(analysisSteps.step, 1)))
      .returning();
    if (hapus.length) await this.audit.log(ctx, 'batal_tandai_uji', { type: 'wave', id: w.id, old: { ditinjauPada: hapus[0].doneAt } });
    return { ditinjau: null };
  }

  /** "Jalankan analisis" (E1) dan "Jalankan ulang" (E2). */
  async jalankan(ctx: UserCtx, ulang: boolean): Promise<HasilJalan & { rekap: ReturnType<typeof rekapUji>; selesaiPada: Date | null }> {
    const w = await this.analisis.gelombangDitutup(ctx.companyId!);
    const ada = await this.analisis.runSelesai(ctx.companyId!, w.id);
    const r = await this.analisis.jalankan(ctx, ctx.companyId!, w, ada || ulang ? 'jalankan_ulang' : 'jalankan');
    const run = await this.analisis.runSelesai(ctx.companyId!, w.id);
    return { ...r, rekap: rekapUji((run?.qualityTests ?? []) as unknown as UjiTersimpan[]), selesaiPada: run?.finishedAt ?? null };
  }

  /** Uji 10 (uji tampang): hasil informan dan/atau catatan analis (maks. 500, hanya tim analis). Hasil baru memicu hitung ulang. */
  async catatUji10(ctx: UserCtx, dto: { mengenali?: number; jumlahInforman?: number; informan?: string | null; catatan?: string | null }) {
    const w = await this.analisis.gelombangDitutup(ctx.companyId!);
    const [lama] = await this.db
      .select()
      .from(qualityTestInputs)
      .where(and(eq(qualityTestInputs.companyId, ctx.companyId!), eq(qualityTestInputs.waveId, w.id), eq(qualityTestInputs.testNo, 10)));
    const adaHasil = dto.mengenali !== undefined || dto.jumlahInforman !== undefined;
    let input = (lama?.input ?? null) as InputUji10 | null;
    if (adaHasil) {
      if (dto.mengenali === undefined || dto.jumlahInforman === undefined)
        throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: dto.mengenali === undefined ? { mengenali: 'Isi jumlah informan yang mengenali pola.' } : { jumlahInforman: 'Isi jumlah informan.' } });
      if (dto.mengenali > dto.jumlahInforman) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { mengenali: 'Tidak boleh lebih dari jumlah informan.' } });
      input = { mengenali: dto.mengenali, jumlahInforman: dto.jumlahInforman, informan: dto.informan?.trim() || null };
    }
    const catatan = dto.catatan === undefined ? (lama?.analystNote ?? null) : dto.catatan?.trim() || null;
    const now = new Date();
    await this.db
      .insert(qualityTestInputs)
      .values({ companyId: ctx.companyId!, waveId: w.id, testNo: 10, input, analystNote: catatan, updatedBy: ctx.userId, updatedAt: now })
      .onConflictDoUpdate({ target: [qualityTestInputs.waveId, qualityTestInputs.testNo], set: { input, analystNote: catatan, updatedBy: ctx.userId, updatedAt: now } });
    await this.audit.log(ctx, 'catat_uji_tampang', {
      type: 'quality_test',
      id: `${w.id}:10`,
      old: lama ? { hasil: lama.input, catatan: lama.analystNote } : null,
      new: { hasil: input, catatan },
    });
    let hitung: HasilJalan | null = null;
    const hasilBerubah = adaHasil && JSON.stringify(lama?.input ?? null) !== JSON.stringify(input);
    if (hasilBerubah && (await this.analisis.runSelesai(ctx.companyId!, w.id))) hitung = await this.analisis.jalankan(ctx, ctx.companyId!, w, 'uji_tampang');
    return { tersimpanPada: now, dihitungUlang: !!hitung, statusBerubah: hitung?.statusBerubah ?? false, temuanPerluDitinjau: hitung?.temuanPerluDitinjau ?? [] };
  }
}

/** Kalimat aktivitas E1 (tanpa isi jawaban). */
function teksAktivitas(aksi: string, aktor: string, v: Record<string, unknown>): { ikon: string; teks: string; sub: string } {
  const uji = v.uji as { lolos: number; perluPerhatian: number; informasi: number; gagal: number } | undefined;
  const rekap = uji ? `${uji.lolos} lolos, ${uji.perluPerhatian} perlu perhatian, ${uji.informasi} informasi, ${uji.gagal} gagal.` : '';
  const divisi = typeof v.divisi === 'string' ? v.divisi : 'divisi';
  const kode = typeof v.kode === 'string' ? ` ${v.kode}` : '';
  switch (aksi) {
    case 'tutup_pengumpulan_otomatis':
      return { ikon: 'ri-lock-line', teks: 'Pengumpulan ditutup otomatis sesuai jadwal.', sub: '' };
    case 'tutup_pengumpulan':
      return { ikon: 'ri-lock-line', teks: `${aktor} menutup pengumpulan.`, sub: '' };
    case 'uji_metrik_dijalankan':
      return { ikon: 'ri-cpu-line', teks: aktor === 'Sistem' ? 'Sistem menyelesaikan uji kualitas dan perhitungan metrik.' : `${aktor} menjalankan uji kualitas dan perhitungan metrik.`, sub: rekap };
    case 'jalankan_ulang_uji':
      return {
        ikon: 'ri-refresh-line',
        teks: v.pemicu === 'uji_tampang' ? 'Sistem menghitung ulang setelah hasil uji tampang dicatat.' : `${aktor} menjalankan ulang uji kualitas.`,
        sub: v.statusBerubah ? 'Status uji berubah; tanda tinjau dibatalkan.' : 'Hasil sama.',
      };
    case 'hitung_ulang_label':
      return { ikon: 'ri-refresh-line', teks: 'Sistem menghitung ulang label setelah sifat kerja berubah.', sub: Array.isArray(v.perluDitinjau) && v.perluDitinjau.length ? `Perlu ditinjau ulang: ${(v.perluDitinjau as string[]).join(', ')}.` : '' };
    case 'tandai_uji_ditinjau':
      return { ikon: 'ri-checkbox-circle-line', teks: `${aktor} menandai uji kualitas sudah ditinjau.`, sub: 'Langkah 1 selesai.' };
    case 'batal_tandai_uji':
      return { ikon: 'ri-arrow-go-back-line', teks: aktor === 'Sistem' ? 'Tanda tinjau uji kualitas dibatalkan karena status uji berubah.' : `${aktor} membatalkan tanda tinjau uji kualitas.`, sub: 'Langkah 1 kembali sedang berjalan.' };
    case 'catat_uji_tampang':
      return { ikon: 'ri-chat-check-line', teks: `${aktor} mencatat uji tampang dengan informan (uji 10).`, sub: '' };
    case 'unduh_data_mentah':
      return { ikon: 'ri-download-2-line', teks: `${aktor} mengunduh data mentah (.${(v.format as string) ?? 'xlsx'}).`, sub: 'Tercatat di riwayat akses.' };
    case 'isi_sifat_kerja_analis':
      return { ikon: 'ri-team-line', teks: `${aktor} mengisi sifat kerja ${divisi} sebagai tim analis.`, sub: 'Label diberi tanda "sifat kerja diisi analis".' };
    case 'revisi_sifat_kerja':
      return { ikon: 'ri-team-line', teks: `${aktor} merevisi sifat kerja ${divisi}.`, sub: 'Label dihitung ulang otomatis.' };
    case 'konfirmasi_sifat_kerja':
      return { ikon: 'ri-team-line', teks: `${aktor} mengonfirmasi sifat kerja ${divisi}.`, sub: '' };
    case 'setujui_temuan':
      return { ikon: 'ri-check-line', teks: `${aktor} menyetujui temuan${kode}.`, sub: '' };
    case 'ubah_temuan':
      return { ikon: 'ri-edit-line', teks: `${aktor} mengubah temuan${kode}.`, sub: '' };
    case 'tolak_temuan':
      return { ikon: 'ri-close-circle-line', teks: `${aktor} menolak temuan${kode}.`, sub: '' };
    case 'turunkan_keyakinan':
      return { ikon: 'ri-arrow-down-line', teks: `${aktor} menurunkan keyakinan temuan${kode}.`, sub: '' };
    case 'buka_peta_identitas':
      return { ikon: 'ri-shield-user-line', teks: `${aktor} membuka peta jaringan dengan identitas peserta.`, sub: typeof v.keperluan === 'string' ? `Alasan: ${v.keperluan}.` : '' };
    case 'ubah_parameter':
      return { ikon: 'ri-settings-3-line', teks: `${aktor} mengubah parameter analisis.`, sub: '' };
    case 'terbitkan_versi':
      return { ikon: 'ri-send-plane-line', teks: `${aktor} menerbitkan Versi ${(v.versi as string) ?? ''}.`.replace(' .', '.'), sub: '' };
    case 'tarik_versi':
      return { ikon: 'ri-arrow-go-back-line', teks: `${aktor} menarik Versi ${(v.versi as string) ?? ''}.`.replace(' .', '.'), sub: '' };
    default:
      return { ikon: 'ri-history-line', teks: `${aktor}: ${aksi.replace(/_/g, ' ')}.`, sub: '' };
  }
}
