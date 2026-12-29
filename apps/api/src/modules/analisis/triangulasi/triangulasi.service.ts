/**
 * E13 · Triangulasi data tambahan (opsional per proyek, tim analis). Tidak pernah menahan Terbitkan (G2-10).
 *
 * - Unggah berkas → sistem membaca teksnya (baca-berkas.ts) → usulan kaitan ke temuan dan usulan sifat kerja (aturan.ts).
 * - Tim analis menyetujui / menolak (alasan pilihan + catatan) / membatalkan keputusan. Status temuan dihitung hanya dari
 *   kaitan yang disetujui (laporan.ts).
 * - Isi berkas di kolom bytea (maks. 4 MB). Berkas berisi identitas disimpan terenkripsi (AES-256-GCM), dibuka hanya lewat
 *   endpoint dengan @PerluVerifikasiBaru, dan setiap pembukaan tercatat di riwayat akses (E12).
 * - Semua usulan, ringkasan, dan berkas hanya untuk tim analis sampai Terbitkan; pembaca hasil hanya menerima
 *   `triangulasiUntukLaporan` (kaitan yang disetujui, tanpa kutipan dan tanpa nama).
 */
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, isNull, ne, or } from 'drizzle-orm';
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { DB, type Db } from '../../../common/db.module';
import { WaveService, type Wave } from '../../../common/wave.service';
import { AuditService } from '../../../common/audit.service';
import { RiwayatAksesService } from '../../../common/riwayat-akses.service';
import { badRequest, conflict, forbidden, notFound } from '../../../common/errors';
import type { UserCtx } from '../../../common/auth/context';
import { LIBRARY_NETWORKS } from '../../../common/content';
import { config } from '../../../config';
import {
  auditLogs,
  employees,
  findings,
  resultVersions,
  triangulationFiles,
  triangulationLinks,
  units,
  unitWorkNatures,
  userRoles,
  users,
  type IsiTemuan,
  type JenisBerkasTriangulasi,
} from '../../../db/schema';
import { sifatBerlaku } from '../muat-data';
import { BerkasRusak, bacaRingkasan, ekstrakTeks, formatBerkas, UKURAN_MAKS, type Format, type HasilBaca } from './baca-berkas';
import { subjekDariNama, usulkanKaitan, usulkanSifatKerja, type Arah, type Subjek, type TemuanAturan } from './aturan';
import { LABEL_JENIS, LABEL_STATUS, statusTriangulasi, susunLaporan, urutKode } from './laporan';

export type BerkasUnggah = { originalname: string; mimetype: string; size: number; buffer: Buffer };

/** Alasan tolak (papan MVP-E13, konstanta REJ). */
export const ALASAN_TOLAK = {
  tidak_berkaitan: 'Tidak berkaitan dengan temuan ini',
  ringkasan_tidak_sesuai: 'Ringkasan tidak sesuai isi berkas',
  data_per_orang: 'Memakai data per orang untuk menjelaskan pola',
  lainnya: 'Lainnya',
} as const;
export type AlasanTolak = keyof typeof ALASAN_TOLAK;

const MIME: Record<Format, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
  txt: 'text/plain; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv; charset=utf-8',
};
const AREA: Record<string, string> = { antardivisi: 'Antardivisi', orang_kunci: 'Orang kunci', pusat_informasi: 'Antardivisi', antarcabang: 'Antarcabang' };
const LABEL_JARINGAN: Record<string, string> = { ...Object.fromEntries(LIBRARY_NETWORKS.map((n) => [n.key, n.label])), gabungan: 'Gabungan' };
const KEYAKINAN: Record<string, string> = { tinggi: 'Tinggi', sedang: 'Sedang', rendah: 'Rendah', bukan_temuan: 'Bukan temuan' };
const AKSI_RIWAYAT = [
  'unggah_data_tambahan',
  'usulan_kaitan_sistem',
  'setujui_kaitan',
  'tolak_kaitan',
  'batalkan_keputusan_kaitan',
  'hapus_data_tambahan',
  'tulis_ringkasan_data_tambahan',
  'baca_ulang_data_tambahan',
  'buka_berkas_identitas',
];

// ---- enkripsi isi berkas berisi identitas
let KUNCI: Buffer | null = null;
const kunci = () => (KUNCI ??= scryptSync(config.sessionSecret, 'ona-triangulasi-berkas', 32));
function enkripsi(buf: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', kunci(), iv);
  const enc = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]);
}
function dekripsi(buf: Buffer): Buffer {
  const d = createDecipheriv('aes-256-gcm', kunci(), buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]);
}

export const ukuranLabel = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toLocaleString('id-ID', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

/** Nama asli dari multer (latin1) → UTF-8, tanpa jalur folder. */
function namaBerkas(n: string): string {
  let s = n;
  const u = Buffer.from(n, 'latin1').toString('utf8');
  if (!u.includes('�') && u !== n) s = u;
  s = s.split(/[\\/]/).pop() ?? s;
  return s.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 200) || 'berkas';
}

type BarisBerkas = Omit<typeof triangulationFiles.$inferSelect, 'content'>;
const KOLOM_BERKAS = {
  id: triangulationFiles.id,
  companyId: triangulationFiles.companyId,
  waveId: triangulationFiles.waveId,
  kind: triangulationFiles.kind,
  name: triangulationFiles.name,
  mime: triangulationFiles.mime,
  sizeBytes: triangulationFiles.sizeBytes,
  storageKey: triangulationFiles.storageKey,
  description: triangulationFiles.description,
  sourceNote: triangulationFiles.sourceNote,
  dataLevel: triangulationFiles.dataLevel,
  hasIdentity: triangulationFiles.hasIdentity,
  status: triangulationFiles.status,
  readNote: triangulationFiles.readNote,
  analystSummary: triangulationFiles.analystSummary,
  uploadedBy: triangulationFiles.uploadedBy,
  uploadedAt: triangulationFiles.uploadedAt,
  deletedAt: triangulationFiles.deletedAt,
};

@Injectable()
export class TriangulasiService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly waves: WaveService,
    private readonly audit: AuditService,
    private readonly riwayat: RiwayatAksesService,
  ) {}

  private async gelombangDitutup(companyId: string): Promise<Wave> {
    const w = await this.waves.untukAnalisis(companyId);
    if (w.status !== 'closed') throw conflict('gelombang_belum_ditutup', 'Triangulasi bisa dipakai setelah pengumpulan ditutup.');
    return w;
  }

  private async versiTerbit(companyId: string, waveId: string) {
    const [v] = await this.db
      .select({ version: resultVersions.version, publishedAt: resultVersions.publishedAt })
      .from(resultVersions)
      .where(and(eq(resultVersions.companyId, companyId), eq(resultVersions.waveId, waveId), eq(resultVersions.status, 'terbit')))
      .orderBy(desc(resultVersions.publishedAt))
      .limit(1);
    return v ?? null;
  }

  private async berkas(companyId: string, waveId: string, id: string): Promise<BarisBerkas> {
    const [f] = await this.db
      .select(KOLOM_BERKAS)
      .from(triangulationFiles)
      .where(and(eq(triangulationFiles.id, id), eq(triangulationFiles.companyId, companyId), eq(triangulationFiles.waveId, waveId), isNull(triangulationFiles.deletedAt)));
    if (!f) throw notFound('Berkas data tambahan tidak ditemukan.');
    return f;
  }

  // ------------------------------------------------------------------ halaman

  async halaman(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const w = await this.waves.untukAnalisis(companyId);
    const gelombang = { nama: w.name, status: w.status, tutup: w.endsAt, ditutupPada: w.closedAt ?? (w.status === 'closed' ? w.endsAt : null) };
    const batas = { ukuranMaks: UKURAN_MAKS, ukuranLabel: ukuranLabel(UKURAN_MAKS), format: ['docx', 'pdf', 'txt', 'xlsx', 'csv'] };
    if (w.status !== 'closed') return { keadaan: 'belum_ditutup' as const, gelombang, batas };

    const [files, links, temuan, terbit] = await Promise.all([
      this.db
        .select({ ...KOLOM_BERKAS, pengunggah: users.name })
        .from(triangulationFiles)
        .leftJoin(users, eq(users.id, triangulationFiles.uploadedBy))
        .where(and(eq(triangulationFiles.companyId, companyId), eq(triangulationFiles.waveId, w.id), isNull(triangulationFiles.deletedAt)))
        .orderBy(asc(triangulationFiles.uploadedAt)),
      this.db
        .select({ l: triangulationLinks, pemutus: users.name })
        .from(triangulationLinks)
        .leftJoin(users, eq(users.id, triangulationLinks.decidedBy))
        .where(and(eq(triangulationLinks.companyId, companyId), eq(triangulationLinks.waveId, w.id)))
        .orderBy(asc(triangulationLinks.createdAt)),
      this.db
        .select()
        .from(findings)
        .where(and(eq(findings.companyId, companyId), eq(findings.waveId, w.id), ne(findings.status, 'ditolak'))),
      this.versiTerbit(companyId, w.id),
    ]);
    const fileMap = new Map(files.map((f) => [f.id, f]));
    const aktif = links.filter((x) => fileMap.has(x.l.fileId));
    temuan.sort((a, b) => urutKode(a.code) - urutKode(b.code));
    const kodeTemuan = new Set(temuan.map((t) => t.id));

    const kaitanJson = (x: (typeof aktif)[number]) => {
      const f = fileMap.get(x.l.fileId)!;
      return {
        id: x.l.id,
        berkasId: f.id,
        berkasNama: f.name,
        jenis: f.kind,
        jenisLabel: LABEL_JENIS[f.kind],
        identitas: f.hasIdentity,
        arah: (x.l.direction ?? 'penjelasan_lain') as Arah,
        ringkasan: x.l.summary,
        lokasi: x.l.location,
        kutipan: x.l.quote,
        status: x.l.status,
        alasanTolak: x.l.rejectKind ? { kode: x.l.rejectKind, label: ALASAN_TOLAK[x.l.rejectKind as AlasanTolak] ?? x.l.rejectKind, catatan: x.l.rejectReason } : null,
        diputuskanOleh: x.pemutus,
        diputuskanPada: x.l.decidedAt,
      };
    };

    const daftarTemuan = temuan.map((t) => {
      const isi = t.content as IsiTemuan;
      const milik = aktif.filter((x) => x.l.target === 'temuan' && x.l.findingId === t.id).map(kaitanJson);
      const setuju = milik.filter((k) => k.status === 'disetujui');
      const status = statusTriangulasi(setuju.map((k) => k.arah));
      return {
        id: t.id,
        kode: t.code,
        judul: isi.judul,
        area: `${AREA[t.kind] ?? t.kind}${t.network ? ` · ${LABEL_JARINGAN[t.network] ?? t.network}` : ''}`,
        apa: isi.apa ?? '',
        keyakinan: t.confidence ? (KEYAKINAN[t.confidence] ?? t.confidence) : null,
        dugaan: t.isTentative,
        validasi: { status: t.status, teksSumber: t.textSource, pada: t.decidedAt },
        triangulasi: status,
        triangulasiLabel: LABEL_STATUS[status],
        kaitan: milik,
        laporan: susunLaporan(
          status,
          setuju.map((k) => ({ arah: k.arah, ringkasan: k.ringkasan, jenis: k.jenis })),
        ),
      };
    });

    // Usulan sifat kerja (keputusan di E3).
    const sifatRows = aktif.filter((x) => x.l.target === 'sifat_kerja' && x.l.status !== 'ditolak' && x.l.unitId);
    let sifatKerja: { id: string; unitId: string; divisi: string; nilai: string; ringkasan: string; lokasi: string | null; berkasNama: string; berlaku: string; sesuai: boolean }[] = [];
    if (sifatRows.length) {
      const unitIds = [...new Set(sifatRows.map((x) => x.l.unitId!))];
      const [u, s] = await Promise.all([
        this.db.select({ id: units.id, name: units.name }).from(units).where(and(eq(units.companyId, companyId), inArray(units.id, unitIds))),
        this.db.select().from(unitWorkNatures).where(and(eq(unitWorkNatures.companyId, companyId), eq(unitWorkNatures.waveId, w.id))),
      ]);
      const nama = new Map(u.map((x) => [x.id, x.name]));
      const berlaku = new Map(s.map((x) => [x.unitId, sifatBerlaku(x).nilai]));
      sifatKerja = sifatRows.map((x) => {
        const b = berlaku.get(x.l.unitId!) ?? 'tidak_tahu';
        return { id: x.l.id, unitId: x.l.unitId!, divisi: nama.get(x.l.unitId!) ?? '', nilai: x.l.proposedValue ?? '', ringkasan: x.l.summary, lokasi: x.l.location, berkasNama: fileMap.get(x.l.fileId)!.name, berlaku: b, sesuai: b === x.l.proposedValue };
      });
    }

    const usulanTemuan = aktif.filter((x) => x.l.target === 'temuan' && x.l.findingId && kodeTemuan.has(x.l.findingId));
    const n = (st: string) => usulanTemuan.filter((x) => x.l.status === st).length;
    const perStatus = (st: string) => daftarTemuan.filter((t) => t.triangulasi === st).map((t) => t.kode);

    const daftarBerkas = files.map((f) => {
      const milik = usulanTemuan.filter((x) => x.l.fileId === f.id);
      const sifat = sifatRows.filter((x) => x.l.fileId === f.id).length;
      return {
        id: f.id,
        nama: f.name,
        format: formatBerkas(f.name),
        jenis: f.kind,
        jenisLabel: LABEL_JENIS[f.kind],
        ukuran: f.sizeBytes,
        keterangan: f.description,
        asal: f.sourceNote,
        tingkat: f.dataLevel,
        identitas: f.hasIdentity,
        status: f.status,
        catatanBaca: f.readNote,
        ringkasanAnalis: f.analystSummary,
        diunggahOleh: f.pengunggah,
        diunggahPada: f.uploadedAt,
        usulan: { total: milik.length, menunggu: milik.filter((x) => x.l.status === 'menunggu').length, sifatKerja: sifat },
      };
    });

    const [siapa, riwayat] = await Promise.all([this.siapaMelihat(ctx), this.riwayatTriangulasi(companyId, w.id)]);
    return {
      keadaan: 'siap' as const,
      gelombang,
      batas,
      terbit: terbit ? { versi: terbit.version, pada: terbit.publishedAt } : null,
      bisaHapus: !terbit,
      kartu: {
        berkas: files.length,
        jenis: [...new Set(files.map((f) => LABEL_JENIS[f.kind]))],
        usulan: { total: usulanTemuan.length, disetujui: n('disetujui'), ditolak: n('ditolak'), menunggu: n('menunggu') },
        temuan: { total: daftarTemuan.length, dikuatkan: perStatus('dikuatkan'), dibantah: perStatus('dibantah'), belum: perStatus('belum_ada_data') },
      },
      berkas: daftarBerkas,
      temuan: daftarTemuan,
      sifatKerja,
      siapa,
      riwayat,
    };
  }

  private async siapaMelihat(ctx: UserCtx) {
    const now = new Date();
    const peran = await this.db
      .select({ role: userRoles.role, userId: userRoles.userId, nama: users.name, isPartner: userRoles.isPartner, expiresAt: userRoles.expiresAt, jabatan: employees.position })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .leftJoin(employees, eq(employees.id, userRoles.employeeId))
      .where(and(eq(userRoles.companyId, ctx.companyId!), isNull(userRoles.deactivatedAt), or(isNull(userRoles.expiresAt), gt(userRoles.expiresAt, now))));
    const per = (r: string) => peran.filter((p) => p.role === r);
    const nama = (xs: { nama: string }[], kosong: string) => (xs.length ? xs.map((x) => x.nama).join(', ') : kosong);
    const sub = (xs: { jabatan: string | null }[]) => (xs.length === 1 ? (xs[0].jabatan ?? '') : xs.length ? `${xs.length} orang` : '');
    const saya = per('analyst').find((p) => p.userId === ctx.userId);
    return [
      {
        peran: 'Tim analis',
        siapa: `${ctx.userName} (Anda)`,
        sub: saya?.isPartner ? 'Mitra analis' : 'Tim analis',
        aksesSampai: saya?.expiresAt ?? null,
        berkas: 'Semua berkas',
        bisa: true,
        melihat: 'Berkas, usulan sistem, dan keputusan. Penilaian kinerja dibuka dengan kode email dan tercatat di riwayat akses.',
      },
      { peran: 'Manajemen perusahaan', siapa: nama(per('management'), 'Belum ada'), sub: sub(per('management')), berkas: 'Tidak', bisa: false, melihat: 'Setelah terbit: status triangulasi dan ringkasan yang diparafrase per temuan, tanpa nama.' },
      { peran: 'Kepala divisi', siapa: `${per('unit_head').length} orang`, sub: 'Hanya divisinya sendiri', berkas: 'Tidak', bisa: false, melihat: 'Setelah terbit: status dan ringkasan untuk temuan yang tampil bagi divisinya.' },
      {
        peran: 'HR manager',
        siapa: nama(per('hr_manager'), 'Belum ada HR manager'),
        sub: sub(per('hr_manager')),
        berkas: 'Tidak',
        bisa: false,
        melihat: 'Setelah terbit: sama dengan manajemen. Tidak membuka berkas yang diunggah di sini, termasuk penilaian kinerja.',
      },
      {
        peran: 'Admin perusahaan',
        siapa: nama(per('company_admin'), 'Belum ada'),
        sub: sub(per('company_admin')),
        berkas: 'Tidak',
        bisa: false,
        melihat: 'Mengirim berkas ke tim analis, tetapi tidak melihat usulan maupun hasil (layanan dengan tim analis). Melihat riwayat akses berkas berisi identitas.',
      },
    ];
  }

  private async riwayatTriangulasi(companyId: string, waveId: string) {
    const rows = await this.db
      .select({ id: auditLogs.id, action: auditLogs.action, aktor: auditLogs.actorLabel, v: auditLogs.newValue, pada: auditLogs.createdAt })
      .from(auditLogs)
      .where(and(eq(auditLogs.companyId, companyId), inArray(auditLogs.action, AKSI_RIWAYAT)))
      .orderBy(desc(auditLogs.createdAt))
      .limit(200);
    return rows
      .filter((r) => (r.v as { waveId?: string } | null)?.waveId === waveId)
      .slice(0, 100)
      .map((r) => ({ id: r.id, pada: r.pada, ...teksRiwayat(r.action, r.aktor ?? 'Sistem', (r.v ?? {}) as Record<string, unknown>) }));
  }

  // ------------------------------------------------------------------ unggah dan baca

  async unggah(ctx: UserCtx, file: BerkasUnggah | undefined, dto: { jenis: JenisBerkasTriangulasi; asal?: string | null; identitas: boolean }) {
    const companyId = ctx.companyId!;
    const w = await this.gelombangDitutup(companyId);
    if (!file) throw badRequest('validation', '1 isian perlu dilengkapi sebelum mengunggah.', { fields: { file: 'Pilih berkas yang akan diunggah.' } });
    const nama = namaBerkas(file.originalname);
    const format = formatBerkas(nama);
    if (!format) {
      const gambar = /\.(jpe?g|png|gif|heic|webp|bmp|tiff?)$/i.test(nama);
      const pesan = gambar ? `${nama}: format gambar belum bisa dibaca. Unggah sebagai .pdf atau .docx.` : `${nama}: format ini belum bisa dibaca. Unggah sebagai .docx, .pdf, .txt, .xlsx, atau .csv.`;
      throw badRequest('file_type', 'Berkas belum bisa diunggah.', { fields: { file: pesan } });
    }
    if (file.size > UKURAN_MAKS || file.buffer.length > UKURAN_MAKS)
      throw badRequest('file_size', 'Berkas belum bisa diunggah.', { fields: { file: `${nama}: ${ukuranLabel(file.size)}, melebihi batas ${ukuranLabel(UKURAN_MAKS)}. Pecah menjadi beberapa berkas, lalu unggah lagi.` } });
    if (!file.buffer.length) throw badRequest('file_empty', 'Berkas belum bisa diunggah.', { fields: { file: `${nama}: berkas kosong.` } });

    let hasil: HasilBaca;
    try {
      hasil = await ekstrakTeks(file.buffer, format);
    } catch (e) {
      if (!(e instanceof BerkasRusak)) console.error('[triangulasi] gagal membaca berkas', format, e instanceof Error ? e.message : e);
      throw badRequest('file_unreadable', 'Berkas belum bisa diunggah.', { fields: { file: `${nama}: berkas tidak bisa dibuka. Pastikan berkas tidak rusak dan tidak dikunci kata sandi, lalu unggah lagi.` } });
    }
    const identitas = dto.jenis === 'penilaian_kinerja' || dto.identitas;
    const now = new Date();
    const [row] = await this.db
      .insert(triangulationFiles)
      .values({
        companyId,
        waveId: w.id,
        kind: dto.jenis,
        name: nama,
        mime: MIME[format],
        sizeBytes: file.buffer.length,
        content: identitas ? enkripsi(file.buffer) : file.buffer,
        description: `${ukuranLabel(file.buffer.length)} · ${hasil.bentuk}`,
        sourceNote: dto.asal?.trim() || null,
        dataLevel: identitas ? 'Dengan identitas · hanya tim analis' : 'Sesuai isi berkas',
        hasIdentity: identitas,
        status: hasil.terbaca ? 'selesai' : 'perlu_ringkasan',
        readNote: hasil.catatan,
        uploadedBy: ctx.userId,
        uploadedAt: now,
      })
      .returning(KOLOM_BERKAS);
    await this.audit.log(ctx, 'unggah_data_tambahan', {
      type: 'triangulation_file',
      id: row.id,
      new: { waveId: w.id, nama, jenis: LABEL_JENIS[dto.jenis], identitas, ukuran: ukuranLabel(row.sizeBytes), terbaca: hasil.terbaca },
    });
    const usulan = hasil.terbaca ? await this.bacaDanUsulkan(ctx, w.id, row, hasil, 'unggah') : { temuan: 0, sifatKerja: 0 };
    return {
      id: row.id,
      nama,
      terbaca: hasil.terbaca,
      catatanBaca: hasil.catatan,
      usulan,
    };
  }

  /** Ganti usulan yang masih menunggu dari satu berkas dengan hasil baca terbaru. Keputusan yang sudah ada tetap. */
  private async bacaDanUsulkan(ctx: UserCtx, waveId: string, f: BarisBerkas, hasil: HasilBaca, pemicu: 'unggah' | 'ringkasan' | 'baca_ulang') {
    const companyId = ctx.companyId!;
    const [temuan, unitRows, pegawai, sifatRows, lama] = await Promise.all([
      this.db
        .select({ id: findings.id, code: findings.code, kind: findings.kind, network: findings.network, scope: findings.scope })
        .from(findings)
        .where(and(eq(findings.companyId, companyId), eq(findings.waveId, waveId), ne(findings.status, 'ditolak'))),
      this.db.select({ id: units.id, name: units.name, kind: units.kind }).from(units).where(eq(units.companyId, companyId)),
      this.db.select({ name: employees.name }).from(employees).where(eq(employees.companyId, companyId)),
      this.db.select().from(unitWorkNatures).where(and(eq(unitWorkNatures.companyId, companyId), eq(unitWorkNatures.waveId, waveId))),
      this.db.select().from(triangulationLinks).where(and(eq(triangulationLinks.companyId, companyId), eq(triangulationLinks.fileId, f.id))),
    ]);
    const unit = new Map(unitRows.map((u) => [u.id, u]));
    const aturan: TemuanAturan[] = temuan.map((t) => {
      const sc = (t.scope ?? {}) as { unitIds?: string[]; cabang?: string[] };
      const subjek: Subjek[] = [
        ...(sc.unitIds ?? []).map((id) => unit.get(id)).filter((u): u is NonNullable<typeof u> => !!u).map((u) => subjekDariNama(u.name)),
        ...(sc.cabang ?? []).map((c) => ({ ...subjekDariNama(c, `Cabang ${c}`), alias: [c, `Cabang ${c}`] })),
      ];
      return { id: t.id, kode: t.code, jenis: t.kind, jaringan: t.network, subjek, semuaSubjek: t.kind === 'orang_kunci' && subjek.length >= 2 };
    });
    const namaPegawai = pegawai.map((p) => p.name);
    const kaitan = usulkanKaitan(hasil.bagian, aturan, { jenis: f.kind, identitas: f.hasIdentity, namaPegawai });
    const berlaku = new Map(sifatRows.map((s) => [s.unitId, sifatBerlaku(s).nilai]));
    const sifat =
      f.kind === 'struktur_jabatan'
        ? usulkanSifatKerja(
            hasil.bagian,
            unitRows.filter((u) => u.kind === 'division').map((u) => ({ id: u.id, nama: u.name, subjek: subjekDariNama(u.name), berlaku: berlaku.get(u.id) ?? 'tidak_tahu' })),
            { identitas: f.hasIdentity, namaPegawai },
          )
        : [];

    // Keputusan yang sudah diambil dipertahankan; usulan yang menunggu diganti.
    const diputuskan = lama.filter((l) => l.status !== 'menunggu');
    const sudah = new Set(diputuskan.map((l) => (l.target === 'temuan' ? `t:${l.findingId}:${l.direction}` : `s:${l.unitId}:${l.proposedValue}`)));
    const menunggu = lama.filter((l) => l.status === 'menunggu').map((l) => l.id);
    const baru = [
      ...kaitan
        .filter((k) => !sudah.has(`t:${k.findingId}:${k.arah}`))
        .map((k) => ({ companyId, waveId, fileId: f.id, target: 'temuan' as const, findingId: k.findingId, direction: k.arah, summary: k.ringkasan, location: k.lokasi, quote: k.kutipan })),
      ...sifat
        .filter((s) => !sudah.has(`s:${s.unitId}:${s.nilai}`))
        .map((s) => ({ companyId, waveId, fileId: f.id, target: 'sifat_kerja' as const, unitId: s.unitId, proposedValue: s.nilai, summary: s.ringkasan, location: s.lokasi, quote: s.kutipan })),
    ];
    await this.db.transaction(async (tx) => {
      if (menunggu.length) await tx.delete(triangulationLinks).where(and(eq(triangulationLinks.companyId, companyId), inArray(triangulationLinks.id, menunggu)));
      if (baru.length) await tx.insert(triangulationLinks).values(baru);
    });
    const nTemuan = baru.filter((b) => b.target === 'temuan').length;
    const nSifat = baru.length - nTemuan;
    await this.audit.log(null, 'usulan_kaitan_sistem', {
      companyId,
      actorLabel: 'Sistem',
      type: 'triangulation_file',
      id: f.id,
      new: { waveId, nama: f.name, jenis: LABEL_JENIS[f.kind], temuan: nTemuan, sifatKerja: nSifat, pemicu },
    });
    if (f.hasIdentity)
      await this.riwayat.catatSistem(companyId, {
        waveId,
        kejadian: 'Sistem membaca berkas data tambahan berisi identitas pegawai untuk mengusulkan kaitan (ringkasan per divisi, tanpa kutipan)',
        lingkup: `Data tambahan: ${LABEL_JENIS[f.kind]} · hanya tim analis`,
        rincian: { Berkas: `.${formatBerkas(f.name) ?? '?'} · ${ukuranLabel(f.sizeBytes)}` },
      });
    return { temuan: nTemuan, sifatKerja: nSifat };
  }

  private async isiAsli(companyId: string, id: string): Promise<Buffer> {
    const [r] = await this.db.select({ content: triangulationFiles.content, hasIdentity: triangulationFiles.hasIdentity }).from(triangulationFiles).where(and(eq(triangulationFiles.id, id), eq(triangulationFiles.companyId, companyId)));
    if (!r?.content) throw notFound('Isi berkas tidak tersedia.');
    return r.hasIdentity ? dekripsi(Buffer.from(r.content)) : Buffer.from(r.content);
  }

  /** PDF yang tidak terbaca: tim analis menulis ringkasan, lalu sistem membaca ringkasan itu. */
  async tulisRingkasan(ctx: UserCtx, id: string, ringkasan: string) {
    const companyId = ctx.companyId!;
    const w = await this.gelombangDitutup(companyId);
    const f = await this.berkas(companyId, w.id, id);
    const teks = ringkasan.trim();
    const hasil = bacaRingkasan(teks);
    await this.db
      .update(triangulationFiles)
      .set({ analystSummary: teks, status: 'selesai', readNote: hasil.catatan })
      .where(and(eq(triangulationFiles.id, f.id), eq(triangulationFiles.companyId, companyId)));
    await this.audit.log(ctx, 'tulis_ringkasan_data_tambahan', { type: 'triangulation_file', id: f.id, old: { ada: !!f.analystSummary }, new: { waveId: w.id, nama: f.name, panjang: teks.length } });
    const usulan = await this.bacaDanUsulkan(ctx, w.id, { ...f, analystSummary: teks }, hasil, 'ringkasan');
    return { id: f.id, usulan };
  }

  /** Baca ulang berkas terhadap temuan terbaru (mis. setelah analisis dihitung ulang). Keputusan yang ada tetap. */
  async bacaUlang(ctx: UserCtx, id: string) {
    const companyId = ctx.companyId!;
    const w = await this.gelombangDitutup(companyId);
    const f = await this.berkas(companyId, w.id, id);
    let hasil: HasilBaca;
    if (f.analystSummary) hasil = bacaRingkasan(f.analystSummary);
    else {
      const format = formatBerkas(f.name);
      if (!format) throw conflict('tidak_terbaca', 'Berkas ini tidak bisa dibaca ulang.');
      hasil = await ekstrakTeks(await this.isiAsli(companyId, f.id), format).catch(() => {
        throw conflict('tidak_terbaca', 'Berkas ini tidak bisa dibaca ulang.');
      });
      if (!hasil.terbaca) throw conflict('perlu_ringkasan', 'Teks berkas ini tidak bisa dibaca sistem. Tulis ringkasan isinya dulu.');
    }
    await this.audit.log(ctx, 'baca_ulang_data_tambahan', { type: 'triangulation_file', id: f.id, new: { waveId: w.id, nama: f.name } });
    const usulan = await this.bacaDanUsulkan(ctx, w.id, f, hasil, 'baca_ulang');
    return { id: f.id, usulan };
  }

  // ------------------------------------------------------------------ buka berkas

  /** Berkas tanpa identitas: langsung untuk tim analis. */
  async buka(ctx: UserCtx, id: string) {
    const companyId = ctx.companyId!;
    const w = await this.waves.untukAnalisis(companyId);
    const f = await this.berkas(companyId, w.id, id);
    if (f.hasIdentity) throw forbidden('Berkas ini berisi identitas pegawai. Buka dengan kode email.');
    return { nama: f.name, mime: f.mime, isi: await this.isiAsli(companyId, f.id) };
  }

  /** Berkas berisi identitas: dipanggil setelah @PerluVerifikasiBaru lolos; tercatat di riwayat akses (E12). */
  async bukaIdentitas(ctx: UserCtx, id: string) {
    const companyId = ctx.companyId!;
    const w = await this.waves.untukAnalisis(companyId);
    const f = await this.berkas(companyId, w.id, id);
    const isi = await this.isiAsli(companyId, f.id);
    if (f.hasIdentity) {
      await this.riwayat.catat(ctx, {
        jenis: 'buka_berkas',
        waveId: w.id,
        objek: `berkas:${f.id}`,
        kejadian: 'Membuka berkas data tambahan berisi identitas pegawai (triangulasi)',
        lingkup: `Data tambahan: ${LABEL_JENIS[f.kind]} · hanya tim analis`,
        alasan: null,
        rincian: { Berkas: `.${formatBerkas(f.name) ?? '?'} · ${ukuranLabel(f.sizeBytes)}`, Layar: 'Triangulasi data tambahan' },
      });
      await this.audit.log(ctx, 'buka_berkas_identitas', { type: 'triangulation_file', id: f.id, new: { waveId: w.id, nama: f.name, jenis: LABEL_JENIS[f.kind] } });
    }
    return { nama: f.name, mime: f.mime, isi };
  }

  // ------------------------------------------------------------------ hapus

  async hapus(ctx: UserCtx, id: string) {
    const companyId = ctx.companyId!;
    const w = await this.gelombangDitutup(companyId);
    const f = await this.berkas(companyId, w.id, id);
    const v = await this.versiTerbit(companyId, w.id);
    if (v) throw conflict('sudah_terbit', `Berkas tidak bisa dihapus karena Versi ${v.version} sudah terbit. Masa simpannya mengikuti masa simpan jawaban di perjanjian kerja sama.`);
    const kaitan = await this.db.select({ id: triangulationLinks.id, status: triangulationLinks.status }).from(triangulationLinks).where(and(eq(triangulationLinks.companyId, companyId), eq(triangulationLinks.fileId, f.id)));
    await this.db.transaction(async (tx) => {
      await tx.delete(triangulationLinks).where(and(eq(triangulationLinks.companyId, companyId), eq(triangulationLinks.fileId, f.id)));
      await tx
        .update(triangulationFiles)
        .set({ content: null, analystSummary: null, deletedAt: new Date() })
        .where(and(eq(triangulationFiles.id, f.id), eq(triangulationFiles.companyId, companyId)));
    });
    await this.audit.log(ctx, 'hapus_data_tambahan', {
      type: 'triangulation_file',
      id: f.id,
      old: { nama: f.name, jenis: LABEL_JENIS[f.kind], usulan: kaitan.length, disetujui: kaitan.filter((k) => k.status === 'disetujui').length },
      new: { waveId: w.id, nama: f.name, usulan: kaitan.length },
    });
    return { id: f.id, usulanDihapus: kaitan.length };
  }

  // ------------------------------------------------------------------ keputusan

  private async kaitan(companyId: string, waveId: string, id: string) {
    const [r] = await this.db
      .select({ l: triangulationLinks, f: { name: triangulationFiles.name, kind: triangulationFiles.kind, deletedAt: triangulationFiles.deletedAt }, kode: findings.code })
      .from(triangulationLinks)
      .innerJoin(triangulationFiles, eq(triangulationFiles.id, triangulationLinks.fileId))
      .leftJoin(findings, eq(findings.id, triangulationLinks.findingId))
      .where(and(eq(triangulationLinks.id, id), eq(triangulationLinks.companyId, companyId), eq(triangulationLinks.waveId, waveId)));
    if (!r || r.f.deletedAt || r.l.target !== 'temuan' || !r.l.findingId) throw notFound('Usulan kaitan tidak ditemukan.');
    return r;
  }

  private async statusTemuan(companyId: string, findingId: string) {
    const rows = await this.db
      .select({ arah: triangulationLinks.direction })
      .from(triangulationLinks)
      .innerJoin(triangulationFiles, eq(triangulationFiles.id, triangulationLinks.fileId))
      .where(and(eq(triangulationLinks.companyId, companyId), eq(triangulationLinks.findingId, findingId), eq(triangulationLinks.status, 'disetujui'), isNull(triangulationFiles.deletedAt)));
    return statusTriangulasi(rows.map((r) => r.arah as Arah));
  }

  private async sisaMenunggu(companyId: string, waveId: string) {
    const rows = await this.db
      .select({ id: triangulationLinks.id })
      .from(triangulationLinks)
      .innerJoin(triangulationFiles, eq(triangulationFiles.id, triangulationLinks.fileId))
      .innerJoin(findings, eq(findings.id, triangulationLinks.findingId))
      .where(
        and(
          eq(triangulationLinks.companyId, companyId),
          eq(triangulationLinks.waveId, waveId),
          eq(triangulationLinks.target, 'temuan'),
          eq(triangulationLinks.status, 'menunggu'),
          isNull(triangulationFiles.deletedAt),
          ne(findings.status, 'ditolak'),
        ),
      );
    return rows.length;
  }

  async setujui(ctx: UserCtx, id: string) {
    const companyId = ctx.companyId!;
    const w = await this.gelombangDitutup(companyId);
    const r = await this.kaitan(companyId, w.id, id);
    if (r.l.status !== 'menunggu') throw conflict('sudah_diputuskan', 'Usulan ini sudah diputuskan. Muat ulang halaman untuk melihat keadaan terbaru.');
    const now = new Date();
    await this.db
      .update(triangulationLinks)
      .set({ status: 'disetujui', decidedBy: ctx.userId, decidedAt: now, rejectKind: null, rejectReason: null })
      .where(and(eq(triangulationLinks.id, id), eq(triangulationLinks.companyId, companyId)));
    const status = await this.statusTemuan(companyId, r.l.findingId!);
    await this.audit.log(ctx, 'setujui_kaitan', {
      type: 'triangulation_link',
      id,
      old: { status: 'menunggu' },
      new: { waveId: w.id, kode: r.kode, jenis: LABEL_JENIS[r.f.kind], arah: r.l.direction, statusTemuan: LABEL_STATUS[status] },
    });
    return { kode: r.kode, status, statusLabel: LABEL_STATUS[status], menunggu: await this.sisaMenunggu(companyId, w.id) };
  }

  async tolak(ctx: UserCtx, id: string, dto: { alasan: AlasanTolak; catatan?: string | null }) {
    const companyId = ctx.companyId!;
    const w = await this.gelombangDitutup(companyId);
    const r = await this.kaitan(companyId, w.id, id);
    if (r.l.status !== 'menunggu') throw conflict('sudah_diputuskan', 'Usulan ini sudah diputuskan. Muat ulang halaman untuk melihat keadaan terbaru.');
    const catatan = dto.catatan?.trim() || null;
    await this.db
      .update(triangulationLinks)
      .set({ status: 'ditolak', decidedBy: ctx.userId, decidedAt: new Date(), rejectKind: dto.alasan, rejectReason: catatan })
      .where(and(eq(triangulationLinks.id, id), eq(triangulationLinks.companyId, companyId)));
    const status = await this.statusTemuan(companyId, r.l.findingId!);
    await this.audit.log(ctx, 'tolak_kaitan', {
      type: 'triangulation_link',
      id,
      old: { status: 'menunggu' },
      new: { waveId: w.id, kode: r.kode, jenis: LABEL_JENIS[r.f.kind], arah: r.l.direction, alasan: dto.alasan === 'lainnya' ? catatan : ALASAN_TOLAK[dto.alasan], catatan, statusTemuan: LABEL_STATUS[status] },
    });
    return { kode: r.kode, status, statusLabel: LABEL_STATUS[status], menunggu: await this.sisaMenunggu(companyId, w.id) };
  }

  /** Batalkan persetujuan atau penolakan: usulan kembali menunggu keputusan. */
  async batalkan(ctx: UserCtx, id: string) {
    const companyId = ctx.companyId!;
    const w = await this.gelombangDitutup(companyId);
    const r = await this.kaitan(companyId, w.id, id);
    if (r.l.status === 'menunggu') throw conflict('belum_diputuskan', 'Usulan ini belum diputuskan. Muat ulang halaman untuk melihat keadaan terbaru.');
    await this.db
      .update(triangulationLinks)
      .set({ status: 'menunggu', decidedBy: null, decidedAt: null, rejectKind: null, rejectReason: null })
      .where(and(eq(triangulationLinks.id, id), eq(triangulationLinks.companyId, companyId)));
    const status = await this.statusTemuan(companyId, r.l.findingId!);
    await this.audit.log(ctx, 'batalkan_keputusan_kaitan', {
      type: 'triangulation_link',
      id,
      old: { status: r.l.status, alasan: r.l.rejectKind, catatan: r.l.rejectReason },
      new: { waveId: w.id, kode: r.kode, jenis: LABEL_JENIS[r.f.kind], sebelumnya: r.l.status, statusTemuan: LABEL_STATUS[status] },
    });
    return { kode: r.kode, status, statusLabel: LABEL_STATUS[status], menunggu: await this.sisaMenunggu(companyId, w.id) };
  }
}

/** Kalimat riwayat triangulasi (papan: "Unggahan, usulan sistem, dan keputusan Anda"). Tanpa isi berkas. */
function teksRiwayat(aksi: string, aktor: string, v: Record<string, unknown>): { ikon: string; teks: string; sub: string } {
  const s = (k: string) => (typeof v[k] === 'string' ? (v[k] as string) : '');
  const num = (k: string) => (typeof v[k] === 'number' ? (v[k] as number) : 0);
  switch (aksi) {
    case 'unggah_data_tambahan':
      return { ikon: 'ri-upload-2-line', teks: `${s('nama')} diunggah`, sub: `${aktor} · ${s('jenis')}${v.identitas ? ' · berisi identitas, hanya tim analis' : ''}${v.terbaca === false ? ' · teks belum terbaca sistem' : ''}` };
    case 'usulan_kaitan_sistem': {
      const t = num('temuan');
      const sk = num('sifatKerja');
      if (!t && !sk) return { ikon: 'ri-cpu-line', teks: `Sistem membaca ${s('nama')}`, sub: 'Sistem · belum ada bagian yang cocok dengan temuan' };
      return { ikon: 'ri-cpu-line', teks: `Sistem mengusulkan ${t + sk} kaitan dari ${s('nama')}`, sub: sk ? `Sistem · ${t} untuk temuan, ${sk} untuk sifat kerja` : 'Sistem' };
    }
    case 'setujui_kaitan':
      return { ikon: v.arah === 'membantah' ? 'ri-error-warning-line' : 'ri-checkbox-circle-line', teks: `${s('kode')}: kaitan dari ${s('jenis')} disetujui`, sub: `${aktor} · Status ${s('kode')}: ${s('statusTemuan')}` };
    case 'tolak_kaitan':
      return { ikon: 'ri-close-circle-line', teks: `${s('kode')}: usulan dari ${s('jenis')} ditolak`, sub: `${aktor} · alasan: ${s('alasan').toLowerCase()}` };
    case 'batalkan_keputusan_kaitan':
      return {
        ikon: 'ri-arrow-go-back-line',
        teks: `${s('kode')}: keputusan atas usulan dari ${s('jenis')} dibatalkan`,
        sub: `${aktor} · ${v.sebelumnya === 'disetujui' ? 'Persetujuan' : 'Penolakan'} dibatalkan`,
      };
    case 'hapus_data_tambahan':
      return { ikon: 'ri-delete-bin-line', teks: `${s('nama')} dihapus`, sub: `${aktor} · ${num('usulan')} usulan ikut dihapus` };
    case 'tulis_ringkasan_data_tambahan':
      return { ikon: 'ri-edit-line', teks: `Ringkasan ${s('nama')} ditulis tim analis`, sub: aktor };
    case 'baca_ulang_data_tambahan':
      return { ikon: 'ri-refresh-line', teks: `${s('nama')} dibaca ulang`, sub: aktor };
    case 'buka_berkas_identitas':
      return { ikon: 'ri-shield-keyhole-line', teks: `${s('nama')} dibuka dengan kode email`, sub: `${aktor} · tercatat di riwayat akses` };
    default:
      return { ikon: 'ri-history-line', teks: aksi.replace(/_/g, ' '), sub: aktor };
  }
}
