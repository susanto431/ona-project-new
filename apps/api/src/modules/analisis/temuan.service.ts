/**
 * E5 Validasi temuan (tim analis). Hipotesis awal dibuat AnalisisService; layanan ini membaca, menyetujui, mengubah,
 * menolak, membuka lagi, dan menurunkan keyakinan. Semua aksi dicatat di audit_logs (object_type 'finding').
 * Nama orang kunci hanya lewat verifikasi ulang (@PerluVerifikasiBaru) dan tercatat di riwayat akses.
 */
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, or } from 'drizzle-orm';
import { DB, type Db } from '../../common/db.module';
import { WaveService, type Wave } from '../../common/wave.service';
import { AuditService } from '../../common/audit.service';
import { RiwayatAksesService } from '../../common/riwayat-akses.service';
import { badRequest, conflict, notFound } from '../../common/errors';
import type { UserCtx } from '../../common/auth/context';
import { analysisRuns, auditLogs, employees, findings, units, users, type IsiTemuan, type Keyakinan } from '../../db/schema';
import { AnalisisService, rekapUji, type UjiTersimpan } from './analisis.service';
import { cariNama, muatNamaPegawai, muatPertanyaan, muatUnit } from './konteks';
import { hitungMesin } from './hasil-mesin';
import {
  LABEL_KEYAKINAN,
  URUT_KEYAKINAN,
  asalAngka,
  bankSaran,
  batangTemuan,
  bukti,
  tampilUntuk,
  teksBukti,
  ujiTerkait,
  warnaTemuan,
} from './rincian-temuan';

type Temuan = typeof findings.$inferSelect;
type Run = typeof analysisRuns.$inferSelect;

export type UbahTemuanDto = { judul: string; arti: string; pertanyaan1: string; pertanyaan2: string; pertanyaan3?: string | null };

/** Status layar (sama dengan E1/E2). */
export type KeadaanTemuan = 'belum_ditutup' | 'belum_dijalankan' | 'berjalan' | 'gagal_hitung' | 'siap';

const AKSI_TEMUAN = ['setujui_temuan', 'ubah_temuan', 'tolak_temuan', 'turunkan_keyakinan', 'buka_lagi_temuan', 'lihat_orang_kunci'];

@Injectable()
export class TemuanService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly waves: WaveService,
    private readonly audit: AuditService,
    private readonly analisis: AnalisisService,
    private readonly riwayat: RiwayatAksesService,
  ) {}

  /** Keadaan analisis + run selesai terakhir. */
  async keadaan(companyId: string): Promise<{ w: Wave; keadaan: KeadaanTemuan; run: Run | null }> {
    const w = await this.waves.untukAnalisis(companyId);
    if (w.status !== 'closed') return { w, keadaan: 'belum_ditutup', run: null };
    const [terakhir, selesai] = await Promise.all([this.analisis.runTerakhir(companyId, w.id), this.analisis.runSelesai(companyId, w.id)]);
    if (selesai) return { w, keadaan: 'siap', run: selesai };
    const berjalan = terakhir?.status === 'berjalan' && !!terakhir.startedAt && Date.now() - terakhir.startedAt.getTime() < 5 * 60_000;
    return { w, keadaan: berjalan ? 'berjalan' : terakhir?.status === 'gagal' ? 'gagal_hitung' : 'belum_dijalankan', run: null };
  }

  async semua(companyId: string, waveId: string): Promise<Temuan[]> {
    const rows = await this.db
      .select()
      .from(findings)
      .where(and(eq(findings.companyId, companyId), eq(findings.waveId, waveId)))
      .orderBy(asc(findings.createdAt));
    return rows.sort((a, b) => nomor(a.code) - nomor(b.code));
  }

  /** Keyakinan yang berlaku: keyakinan mesin, atau lebih rendah bila tim analis menurunkannya (tercatat di riwayat). */
  async keyakinanBerlaku(companyId: string, rows: Temuan[]): Promise<Map<string, { tingkat: Keyakinan | null; diturunkan: { dari: string; alasan: string; oleh: string | null; pada: Date } | null }>> {
    const ids = rows.map((r) => r.id);
    const turun = ids.length
      ? await this.db
          .select({ id: auditLogs.objectId, nilai: auditLogs.newValue, lama: auditLogs.oldValue, oleh: auditLogs.actorLabel, pada: auditLogs.createdAt })
          .from(auditLogs)
          .where(and(eq(auditLogs.companyId, companyId), eq(auditLogs.action, 'turunkan_keyakinan'), inArray(auditLogs.objectId, ids)))
          .orderBy(desc(auditLogs.createdAt))
      : [];
    const out = new Map<string, { tingkat: Keyakinan | null; diturunkan: { dari: string; alasan: string; oleh: string | null; pada: Date } | null }>();
    for (const r of rows) {
      const t = turun.find((x) => x.id === r.id);
      const ke = (t?.nilai as { keyakinan?: Keyakinan } | null)?.keyakinan ?? null;
      const mesin = r.confidence ?? null;
      const pakai = ke && (!mesin || URUT_KEYAKINAN.indexOf(ke) <= URUT_KEYAKINAN.indexOf(mesin)) ? ke : mesin;
      const diturunkan =
        ke && t && pakai === ke ? { dari: (t.lama as { keyakinan?: string } | null)?.keyakinan ?? '', alasan: (t.nilai as { alasan?: string }).alasan ?? '', oleh: t.oleh, pada: t.pada } : null;
      out.set(r.id, { tingkat: pakai, diturunkan });
    }
    return out;
  }

  // ======================================================================= daftar

  async daftar(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const { w, keadaan, run } = await this.keadaan(companyId);
    const dasar = { keadaan, gelombang: { nama: w.name, ditutupPada: w.closedAt ?? (w.status === 'closed' ? w.endsAt : null) } };
    if (keadaan !== 'siap' || !run) return dasar;
    const rows = await this.semua(companyId, w.id);
    const kyk = await this.keyakinanBerlaku(companyId, rows);
    const uji = (run.qualityTests ?? []) as unknown as UjiTersimpan[];
    const aktif = rows.filter((f) => f.status !== 'ditolak');
    const hitung = (t: string) => aktif.filter((f) => kyk.get(f.id)?.tingkat === t).length;
    const c = (run.counts ?? {}) as { selesai?: number };
    return {
      ...dasar,
      run: { id: run.id, selesaiPada: run.finishedAt, responden: c.selesai ?? null, versiAturan: run.rulesVersion ?? '1.0' },
      ringkasan: {
        total: rows.length,
        perluDitinjau: rows.filter((f) => f.status === 'perlu_ditinjau').length,
        disetujui: rows.filter((f) => f.status === 'disetujui').length,
        ditolak: rows.filter((f) => f.status === 'ditolak').length,
        aktif: aktif.length,
        tinggi: hitung('tinggi'),
        sedang: hitung('sedang'),
        rendah: hitung('rendah'),
        dugaan: aktif.filter((f) => f.isTentative).map((f) => f.code),
        drafTersedia: rows.every((f) => !!f.draft?.judul),
      },
      uji: { ...rekapUji(uji), catatan: uji.filter((u) => u.status === 'warn' || u.status === 'gagal').map((u) => ({ no: u.no, nama: u.nama, status: u.status })) },
      temuan: rows.map((f) => {
        const b = bukti(f);
        return {
          kode: f.code,
          area: b.area?.split(' · ')[0] ?? '',
          areaLengkap: b.area ?? '',
          judul: f.content?.judul ?? '',
          status: f.status,
          keyakinan: kyk.get(f.id)?.tingkat ?? null,
          dugaan: f.isTentative && f.status !== 'ditolak',
          sumber: f.textSource,
          diubah: (f.editedFields ?? []).length > 0,
          masihMuncul: b.masihMuncul !== false,
          alasanTinjau: f.reviewReason,
        };
      }),
      riwayat: await this.riwayatTemuan(companyId, w.id, rows),
    };
  }

  /** Riwayat perubahan temuan (terbaru di atas): aksi tim analis + pembuatan hipotesis awal oleh sistem. */
  private async riwayatTemuan(companyId: string, waveId: string, rows: Temuan[]) {
    const ids = rows.map((r) => r.id);
    const kode = new Map(rows.map((r) => [r.id, r.code]));
    const log = await this.db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.companyId, companyId),
          or(
            ids.length ? and(eq(auditLogs.objectType, 'finding'), inArray(auditLogs.objectId, ids), inArray(auditLogs.action, AKSI_TEMUAN)) : undefined,
            and(eq(auditLogs.objectType, 'analysis_run'), inArray(auditLogs.action, ['uji_metrik_dijalankan', 'jalankan_ulang_uji', 'hitung_ulang_label'])),
          ),
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(100);
    return log
      .filter((l) => l.objectType === 'finding' || ((l.newValue as { temuanBaru?: number; perluDitinjau?: string[] } | null)?.temuanBaru ?? 0) > 0 || ((l.newValue as { perluDitinjau?: string[] } | null)?.perluDitinjau ?? []).length > 0 || l.action === 'uji_metrik_dijalankan')
      .map((l) => {
        const v = (l.newValue ?? {}) as Record<string, unknown>;
        const k = kode.get(l.objectId ?? '') ?? (v.kode as string | undefined) ?? '';
        switch (l.action) {
          case 'setujui_temuan':
            return { jenis: 'setujui', judul: v.dugaan ? `${k} disetujui sebagai dugaan` : `${k} disetujui`, tambahan: v.catatan ? `catatan: "${v.catatan}"` : '', oleh: l.actorLabel, pada: l.createdAt };
          case 'ubah_temuan':
            return { jenis: 'ubah', judul: v.ditulis ? `${k} ditulis tim analis` : `${k} diubah dari draf`, tambahan: ((v.bagian as string[]) ?? []).join(', '), oleh: l.actorLabel, pada: l.createdAt };
          case 'tolak_temuan':
            return { jenis: 'tolak', judul: `${k} ditolak`, tambahan: `alasan: "${v.alasan ?? ''}"`, oleh: l.actorLabel, pada: l.createdAt };
          case 'turunkan_keyakinan':
            return { jenis: 'turunkan', judul: `Keyakinan ${k} diturunkan`, tambahan: `${LABEL_KEYAKINAN[(l.oldValue as { keyakinan?: string })?.keyakinan ?? ''] ?? '—'} → ${LABEL_KEYAKINAN[(v.keyakinan as string) ?? ''] ?? '—'} · alasan: "${v.alasan ?? ''}"`, oleh: l.actorLabel, pada: l.createdAt };
          case 'buka_lagi_temuan':
            return { jenis: 'buka', judul: `${k} dibuka lagi untuk ditinjau`, tambahan: '', oleh: l.actorLabel, pada: l.createdAt };
          case 'lihat_orang_kunci':
            return { jenis: 'lihat', judul: `Nama orang kunci ${k} dibuka`, tambahan: 'tercatat di riwayat akses', oleh: l.actorLabel, pada: l.createdAt };
          default: {
            const baru = (v.temuanBaru as number) ?? 0;
            const perlu = (v.perluDitinjau as string[]) ?? [];
            const teks = [baru ? `${baru} hipotesis awal dibuat dari aturan pola v1.0` : null, perlu.length ? `${perlu.join(', ')} perlu ditinjau lagi setelah dihitung ulang` : null].filter(Boolean).join('; ');
            return { jenis: 'sistem', judul: teks || 'Hipotesis awal dibuat dari aturan pola v1.0', tambahan: baru ? 'draf kalimat otomatis dari angka agregat, tanpa nama' : '', oleh: 'Sistem', pada: l.createdAt };
          }
        }
      });
  }

  // ======================================================================= rincian

  private async temuan(companyId: string, waveId: string, kode: string): Promise<Temuan> {
    const [f] = await this.db
      .select()
      .from(findings)
      .where(and(eq(findings.companyId, companyId), eq(findings.waveId, waveId), eq(findings.code, kode)))
      .limit(1);
    if (!f) throw notFound(`Temuan ${kode} tidak ditemukan.`);
    return f;
  }

  async rinci(ctx: UserCtx, kode: string) {
    const companyId = ctx.companyId!;
    const { w, keadaan, run } = await this.keadaan(companyId);
    if (keadaan !== 'siap' || !run) throw conflict('analisis_belum_siap', 'Hipotesis awal belum tersedia. Jalankan analisis dulu di Ruang analisis.');
    const f = await this.temuan(companyId, w.id, kode);
    const [{ peta: unit, divisi }, pertanyaan, kyk, pemutus] = await Promise.all([
      muatUnit(this.db, companyId),
      muatPertanyaan(this.db, companyId, w.id),
      this.keyakinanBerlaku(companyId, [f]),
      f.decidedBy ? this.db.select({ nama: users.name }).from(users).where(eq(users.id, f.decidedBy)).limit(1) : Promise.resolve([]),
    ]);
    const b = bukti(f);
    const uji = (run.qualityTests ?? []) as unknown as UjiTersimpan[];
    const c = (run.counts ?? {}) as { selesai: number; diundang: number; sebagian: number; persen: number | null };
    const nDiv = divisi.length;
    const k = kyk.get(f.id)!;
    const isi = f.content;
    const draf = f.draft;
    const keputusan = await this.keputusan(companyId, f);
    return {
      kode: f.code,
      area: b.area ?? '',
      jaringan: b.labelJaringan,
      status: f.status,
      dugaan: f.isTentative && f.status !== 'ditolak',
      ujiDugaan: b.ujiPerluPerhatian ?? [],
      warna: warnaTemuan(f, unit, nDiv),
      drafTersedia: !!draf?.judul,
      sumber: f.textSource,
      judul: isi?.judul ?? '',
      judulTerbit: judulTerbit(f) !== (isi?.judul ?? '') ? judulTerbit(f) : null,
      apa: isi?.apa ?? draf?.apa ?? '',
      arti: isi?.arti ?? '',
      pertanyaan: (isi?.pertanyaan ?? []).filter(Boolean),
      draf: { judul: draf?.judul ?? '', arti: draf?.arti ?? '', pertanyaan: draf?.pertanyaan ?? [] },
      bagianDiubah: f.editedFields ?? [],
      perubahan: (f.editedFields ?? []).length ? await this.perubahanTerakhir(companyId, f.id) : null,
      ...batangTemuan(f, unit, nDiv),
      orangKunci: (b.jenis === 'sedikit_orang' || b.jenis === 'pusat_informasi') && (b.jumlahOrangKunci ?? 0) > 0 ? { jumlah: b.jumlahOrangKunci } : null,
      keyakinan: { tingkat: k.tingkat, label: LABEL_KEYAKINAN[k.tingkat ?? ''] ?? '—', mesin: f.confidence, diturunkan: k.diturunkan, teks: teksBukti(f) },
      uji: ujiTerkait(f, uji),
      perluCatatan: !!b.perluCatatanAnalis,
      catatanAnalis: f.analystNote,
      tampil: f.status === 'ditolak' ? { peran: [], catatan: 'Tidak tampil untuk siapa pun karena ditolak.' } : tampilUntuk(f, unit),
      saran: bankSaran(f, unit, divisi.map((d) => d.nama)),
      asal: asalAngka(f, unit, { pertanyaan: pertanyaan.get(f.network ?? '') ?? [], responden: c.selesai, diundang: c.diundang, sebagian: c.sebagian, persen: c.persen, dihitung: run.finishedAt, otomatis: run.trigger === 'tutup' }),
      aturan: aturanPola(f),
      keputusan: keputusan ? { ...keputusan, oleh: keputusan.oleh ?? pemutus[0]?.nama ?? null } : null,
      alasanTinjau: f.reviewReason,
      masihMuncul: b.masihMuncul !== false,
    };
  }

  private async keputusan(companyId: string, f: Temuan) {
    if (f.status === 'perlu_ditinjau') return null;
    const [l] = await this.db
      .select({ oleh: auditLogs.actorLabel, pada: auditLogs.createdAt, nilai: auditLogs.newValue })
      .from(auditLogs)
      .where(and(eq(auditLogs.companyId, companyId), eq(auditLogs.objectId, f.id), inArray(auditLogs.action, ['setujui_temuan', 'tolak_temuan'])))
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);
    return { jenis: f.status, oleh: l?.oleh ?? null, pada: f.decidedAt ?? l?.pada ?? null, dugaan: !!(l?.nilai as { dugaan?: boolean } | null)?.dugaan, alasan: f.rejectReason };
  }

  private async perubahanTerakhir(companyId: string, id: string) {
    const [l] = await this.db
      .select({ oleh: auditLogs.actorLabel, pada: auditLogs.createdAt })
      .from(auditLogs)
      .where(and(eq(auditLogs.companyId, companyId), eq(auditLogs.objectId, id), eq(auditLogs.action, 'ubah_temuan')))
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);
    return l ?? null;
  }

  // ======================================================================= aksi

  private async siap(ctx: UserCtx) {
    const w = await this.analisis.gelombangDitutup(ctx.companyId!);
    return w;
  }

  async setujui(ctx: UserCtx, kode: string, dto: { catatan?: string | null }) {
    const w = await this.siap(ctx);
    const f = await this.temuan(ctx.companyId!, w.id, kode);
    if (f.status !== 'perlu_ditinjau') throw conflict('temuan_sudah_diputuskan', `Temuan ${kode} sudah diputuskan. Pilih "Buka lagi untuk ditinjau" bila ingin mengubah keputusan.`);
    if (!f.content?.judul) throw conflict('temuan_belum_ditulis', `Tulis temuan ${kode} dulu sebelum disetujui.`);
    const b = bukti(f);
    const catatan = dto.catatan?.trim() || null;
    if (b.perluCatatanAnalis && (!catatan || catatan.length < 10))
      throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { catatan: 'Temuan ini terkena uji yang Gagal. Tulis catatan analis minimal 10 karakter sebelum menyetujui.' } });
    const now = new Date();
    const r = await this.db
      .update(findings)
      .set({ status: 'disetujui', decidedBy: ctx.userId, decidedAt: now, updatedAt: now, rejectReason: null, reviewReason: null, ...(catatan ? { analystNote: catatan } : {}) })
      .where(and(eq(findings.id, f.id), eq(findings.status, 'perlu_ditinjau')))
      .returning({ id: findings.id });
    if (!r.length) throw conflict('temuan_sudah_diputuskan', `Temuan ${kode} sudah diputuskan oleh orang lain. Muat ulang halaman.`);
    const dugaan = f.isTentative;
    await this.audit.log(ctx, 'setujui_temuan', { type: 'finding', id: f.id, old: { status: f.status }, new: { kode, status: 'disetujui', dugaan, ...(catatan ? { catatan } : {}) } });
    return this.sisa(ctx.companyId!, w.id, dugaan ? `${kode} disetujui sebagai dugaan` : `${kode} disetujui`);
  }

  async tolak(ctx: UserCtx, kode: string, dto: { alasan: string }) {
    const w = await this.siap(ctx);
    const f = await this.temuan(ctx.companyId!, w.id, kode);
    if (f.status !== 'perlu_ditinjau') throw conflict('temuan_sudah_diputuskan', `Temuan ${kode} sudah diputuskan. Pilih "Buka lagi untuk ditinjau" bila ingin mengubah keputusan.`);
    const alasan = dto.alasan.trim();
    const now = new Date();
    const r = await this.db
      .update(findings)
      .set({ status: 'ditolak', rejectReason: alasan, decidedBy: ctx.userId, decidedAt: now, updatedAt: now, reviewReason: null })
      .where(and(eq(findings.id, f.id), eq(findings.status, 'perlu_ditinjau')))
      .returning({ id: findings.id });
    if (!r.length) throw conflict('temuan_sudah_diputuskan', `Temuan ${kode} sudah diputuskan oleh orang lain. Muat ulang halaman.`);
    await this.audit.log(ctx, 'tolak_temuan', { type: 'finding', id: f.id, old: { status: f.status }, new: { kode, status: 'ditolak', alasan } });
    return this.sisa(ctx.companyId!, w.id, `${kode} ditolak`);
  }

  async bukaLagi(ctx: UserCtx, kode: string) {
    const w = await this.siap(ctx);
    const f = await this.temuan(ctx.companyId!, w.id, kode);
    if (f.status === 'perlu_ditinjau') return this.sisa(ctx.companyId!, w.id, `${kode} sudah perlu ditinjau`);
    await this.db.update(findings).set({ status: 'perlu_ditinjau', decidedBy: null, decidedAt: null, rejectReason: null, updatedAt: new Date() }).where(eq(findings.id, f.id));
    await this.audit.log(ctx, 'buka_lagi_temuan', { type: 'finding', id: f.id, old: { status: f.status, alasan: f.rejectReason }, new: { kode, status: 'perlu_ditinjau' } });
    return this.sisa(ctx.companyId!, w.id, `${kode} dibuka lagi`);
  }

  async ubah(ctx: UserCtx, kode: string, dto: UbahTemuanDto) {
    const w = await this.siap(ctx);
    const f = await this.temuan(ctx.companyId!, w.id, kode);
    if (f.status !== 'perlu_ditinjau') throw conflict('temuan_sudah_diputuskan', `Temuan ${kode} sudah diputuskan. Pilih "Buka lagi untuk ditinjau" sebelum mengubah.`);
    const baru = { judul: dto.judul.trim(), arti: dto.arti.trim(), pertanyaan: [dto.pertanyaan1.trim(), dto.pertanyaan2.trim(), (dto.pertanyaan3 ?? '').trim()].filter(Boolean) };
    // Nama orang tidak pernah masuk teks terbit.
    const nama = await muatNamaPegawai(this.db, ctx.companyId!);
    const fields: Record<string, string> = {};
    const pesan = (x: string) => `Teks temuan tidak boleh menyebut nama atau kode orang (${x}). Tulis perannya, misalnya "kepala divisi" atau "sedikit orang".`;
    const n1 = cariNama(baru.judul, nama);
    if (n1) fields.judul = pesan(n1);
    const n2 = cariNama(baru.arti, nama);
    if (n2) fields.arti = pesan(n2);
    [dto.pertanyaan1, dto.pertanyaan2, dto.pertanyaan3 ?? ''].forEach((q, i) => {
      const n = cariNama(q, nama);
      if (n) fields[`pertanyaan${i + 1}`] = pesan(n);
    });
    if (Object.keys(fields).length) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields });

    const lama = f.content ?? ({ judul: '' } as IsiTemuan);
    const bagian: string[] = [];
    if (baru.judul !== (lama.judul ?? '')) bagian.push('judul');
    if (baru.arti !== (lama.arti ?? '')) bagian.push('kemungkinan arti');
    if (baru.pertanyaan.join('|') !== (lama.pertanyaan ?? []).filter(Boolean).join('|')) bagian.push('pertanyaan pendalaman');
    const ditulis = !f.draft?.judul;
    const terhadapDraf: string[] = [];
    if (!ditulis) {
      if (baru.judul !== (f.draft.judul ?? '')) terhadapDraf.push('judul');
      if (baru.arti !== (f.draft.arti ?? '')) terhadapDraf.push('kemungkinan arti');
      if (baru.pertanyaan.join('|') !== (f.draft.pertanyaan ?? []).filter(Boolean).join('|')) terhadapDraf.push('pertanyaan pendalaman');
    }
    const content: IsiTemuan = { ...lama, judul: baru.judul, arti: baru.arti, pertanyaan: baru.pertanyaan, apa: lama.apa ?? f.draft?.apa };
    await this.db
      .update(findings)
      .set({ content, editedFields: ditulis ? [] : terhadapDraf, textSource: ditulis ? 'analis' : terhadapDraf.length ? 'otomatis_diubah' : 'otomatis', updatedAt: new Date() })
      .where(eq(findings.id, f.id));
    await this.audit.log(ctx, 'ubah_temuan', {
      type: 'finding',
      id: f.id,
      old: { judul: lama.judul, arti: lama.arti, pertanyaan: lama.pertanyaan },
      new: { kode, judul: baru.judul, arti: baru.arti, pertanyaan: baru.pertanyaan, bagian: bagian.length ? bagian : ['tanpa perubahan isi'], ditulis },
    });
    return { kode, bagian, ditulis };
  }

  async turunkan(ctx: UserCtx, kode: string, dto: { keyakinan: 'sedang' | 'rendah'; alasan: string }) {
    const w = await this.siap(ctx);
    const f = await this.temuan(ctx.companyId!, w.id, kode);
    if (f.status !== 'perlu_ditinjau') throw conflict('temuan_sudah_diputuskan', `Temuan ${kode} sudah diputuskan. Pilih "Buka lagi untuk ditinjau" sebelum mengubah keyakinan.`);
    const sekarang = (await this.keyakinanBerlaku(ctx.companyId!, [f])).get(f.id)?.tingkat ?? null;
    if (!sekarang || URUT_KEYAKINAN.indexOf(dto.keyakinan) >= URUT_KEYAKINAN.indexOf(sekarang))
      throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { keyakinan: 'Keyakinan hanya bisa diturunkan, tidak dinaikkan melewati aturan Parameter bagian F.' } });
    await this.db.update(findings).set({ confidence: dto.keyakinan, updatedAt: new Date() }).where(eq(findings.id, f.id));
    await this.audit.log(ctx, 'turunkan_keyakinan', { type: 'finding', id: f.id, old: { keyakinan: sekarang }, new: { kode, keyakinan: dto.keyakinan, alasan: dto.alasan.trim() } });
    return { kode, keyakinan: dto.keyakinan };
  }

  /** Nama orang kunci (kotak "Hanya tim analis", T2/T4). Dihitung ulang dari mesin; tidak disimpan di temuan. */
  async orangKunci(ctx: UserCtx, kode: string) {
    const w = await this.siap(ctx);
    const f = await this.temuan(ctx.companyId!, w.id, kode);
    const b = bukti(f);
    if (b.jenis !== 'sedikit_orang' && b.jenis !== 'pusat_informasi') return { kode, orang: [] };
    const { hasil } = await hitungMesin(this.db, ctx.companyId!, w);
    const h = hasil.hipotesis.find((x) => x.kunci === b.kunciHipotesis);
    const ids = h?.orangKunci ?? [];
    const rows = ids.length
      ? await this.db
          .select({ id: employees.id, nama: employees.name, jabatan: employees.position, cabang: employees.branch, divisi: units.name })
          .from(employees)
          .leftJoin(units, eq(units.id, employees.divisionId))
          .where(and(eq(employees.companyId, ctx.companyId!), inArray(employees.id, ids)))
      : [];
    const orang = ids.map((id) => rows.find((r) => r.id === id)).filter(Boolean).map((r) => ({ nama: r!.nama, jabatan: r!.jabatan, cabang: r!.cabang, divisi: r!.divisi }));
    await this.riwayat.catat(ctx, {
      jenis: 'buka',
      waveId: w.id,
      objek: `temuan:${kode}`,
      kejadian: `Membuka nama orang kunci temuan ${kode}`,
      lingkup: `Temuan ${kode} · ${orang.length} orang`,
      alasan: 'Validasi temuan orang kunci',
    });
    await this.audit.log(ctx, 'lihat_orang_kunci', { type: 'finding', id: f.id, new: { kode, jumlah: orang.length } });
    return { kode, orang };
  }

  private async sisa(companyId: string, waveId: string, pesan: string) {
    const rows = await this.db.select({ code: findings.code, status: findings.status }).from(findings).where(and(eq(findings.companyId, companyId), eq(findings.waveId, waveId)));
    const perlu = rows.filter((r) => r.status === 'perlu_ditinjau').map((r) => r.code).sort((a, b) => nomor(a) - nomor(b));
    return { pesan, perluDitinjau: perlu };
  }
}

const nomor = (k: string) => Number(/^T(\d+)$/.exec(k)?.[1] ?? 9999);

/** Judul yang dibaca peran selain tim analis: varian "terbit" dari draf (mis. "sedikit orang") bila judul tidak diubah. */
export function judulTerbit(f: Pick<Temuan, 'content' | 'editedFields'>): string {
  const ubah = (f.editedFields ?? []).includes('judul');
  return (!ubah ? f.content?.pembaca?.terbit?.judul : undefined) ?? f.content?.judul ?? '';
}

/** Ringkas aturan pola (dipakai saat draf otomatis tidak tersedia: "Tulis temuan dari pola otomatis berikut"). */
function aturanPola(f: Temuan): string {
  const b = bukti(f);
  const a = b.angka ?? {};
  const d = (x: number | null | undefined, n = 1) => (x === null || x === undefined ? '–' : x.toLocaleString('id-ID', { minimumFractionDigits: n, maximumFractionDigits: n }));
  const p = (x: number | null | undefined) => (x === null || x === undefined ? '–' : `${Math.round(x * 100)}%`);
  switch (b.jenis) {
    case 'silo':
      return `Aturan silo v1.0 · ${b.labelJaringan}\nKerapatan dalam ${d(a.kerapatanDalam, 2)} (median ${d(a.medianKerapatan, 2)}) · ke luar ${d(a.keLuarPerAnggota)} per anggota (median ${d(a.medianKeLuar)})\n${b.caraTerpenuhi} dari ${b.caraBerlaku} cara uji`;
    case 'penyaring_ke_luar':
      return `Penyaring awal v1.0 · ${b.labelJaringan}\nKe luar ${d(a.keLuarPerAnggota)} per anggota (median ${d(a.medianKeLuar)}) · ${b.caraTerpenuhi} dari ${b.caraBerlaku} cara uji`;
    case 'sedikit_orang':
      return `Aturan sedikit penghubung v1.0 · ${b.labelJaringan}\n${p(a.porsi)} hubungan lewat ${a.jumlahOrang ?? '–'} orang (ambang: ≥ 50% lewat ≤ 3 orang)`;
    case 'pusat_informasi':
      return `Aturan pusat informasi v1.0 · ${b.labelJaringan}\n${p(a.porsiSebutan)} sebutan lintas divisi (porsi pegawai ${p(a.porsiPegawai)})\n${a.jumlahTeratas ?? '–'} orang menerima ${p(a.konsentrasiTeratas)}`;
    case 'kurang_terhubung':
      return `Aturan keterhubungan cabang v1.0 · ${b.labelJaringan}\nSebutan dari luar cabang ${d(a.rataDariLuar)} per pegawai (cabang lain ${d(a.rataCabangLain)})${f.isTentative ? '\nTerkena catatan uji kualitas → dugaan' : ''}`;
    case 'keterasingan':
      return `Aturan keterasingan v1.0 · ${b.labelJaringan}\n${a.tanpaSebutan ?? '–'} dari ${a.anggotaDihitung ?? '–'} anggota tanpa sebutan (pola acak ${p(a.peluangAcak)})`;
  }
  return '';
}
