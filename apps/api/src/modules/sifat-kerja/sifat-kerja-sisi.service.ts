/**
 * E3 Sifat kerja · sisi pengisi data (G2-2): admin perusahaan (`/admin/sifat-kerja`), kepala divisi (`/unit/sifat-kerja`),
 * dan langkah akhir survei untuk kepala divisi pengisi survei (B4e, `/r/sifat-kerja`). Sisi tim analis ada di
 * `modules/analisis/sifat-kerja.service.ts`.
 *
 * Aturan:
 * - Tiga sumber disimpan terpisah di `unit_work_natures` (admin, kepala divisi, analis); nilai yang berlaku dihitung
 *   `sifatBerlaku` (analis > kepala divisi > admin).
 * - Admin hanya bisa mengubah isiannya selama kepala divisi belum menjawab dan pengumpulan belum ditutup.
 * - Kepala divisi menjawab sekali saja, hanya untuk divisinya sendiri, selama pengumpulan berjalan.
 *   "Tidak tahu" tidak ditawarkan ke kepala divisi.
 * - Pengingat dari admin paling banyak sekali per hari (WIB) per divisi.
 * - Jawaban kepala divisi tidak rahasia (tercatat dengan nama); layar ini tidak memuat jawaban survei.
 *
 * Pilihan gelombang:
 * - Simpan/konfirmasi oleh admin dan kepala divisi memakai `WaveService.current()`: yang diubah selalu gelombang aktif
 *   yang sedang disiapkan atau berjalan.
 * - Tampilan memakai `current()` selama gelombang itu terjadwal/berjalan/draf pertama. Bila `current()` adalah draf baru
 *   (ukur ulang E15) sementara sudah ada gelombang tertutup, atau `current()` sudah ditutup, tampilan memakai
 *   `untukAnalisis()` (gelombang tertutup terbaru), hanya baca.
 * - Responden (B4e) memakai gelombang dari sesinya (`ctx.waveId`), yang selalu sama dengan gelombang berjalan.
 */
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, isNull } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { DB, type Db } from '../../common/db.module';
import { WaveService, type Wave } from '../../common/wave.service';
import { AuditService } from '../../common/audit.service';
import { MailService, esc } from '../../common/mail.service';
import { AccessService } from '../../common/access.service';
import { badRequest, conflict, notFound } from '../../common/errors';
import type { RespondentCtx, UserCtx } from '../../common/auth/context';
import { LIBRARY_ITEMS } from '../../common/content';
import { langkahDasar } from '../../common/jenis';
import { wibDate } from '../../common/time';
import { config } from '../../config';
import { auditLogs, companies, employees, questionnaires, respondents, units, unitWorkNatures, userRoles, users, waves, type SifatKerja } from '../../db/schema';
import { sifatBerlaku } from '../analisis/muat-data';

export type Nilai3 = Exclude<SifatKerja, 'tidak_tahu'>;
export type JawabKepala = { keputusan: 'sesuai' } | { keputusan: 'pilih'; nilai: Nilai3; alasan?: string };
export type StatusSisi = 'dikonfirmasi' | 'dikoreksi_kepala' | 'menunggu' | 'tidak_tahu_menunggu' | 'belum_dikonfirmasi' | 'diisi_analis' | 'direvisi_analis';

/** Label pilihan (sama persis dengan papan MVP-A2, MVP-B4e, MVP-E3). */
export const LABEL_SIFAT: Record<SifatKerja, string> = {
  mandiri: 'Sebagian besar kerja mandiri di dalam divisi',
  saling: 'Saling bergantung dengan divisi lain',
  melayani: 'Melayani banyak divisi',
  tidak_tahu: 'Tidak tahu',
};

const TZ = 'Asia/Jakarta';
/** "Selasa, 19 Jan 2027 pukul 17.00 WIB" */
function waktuLengkap(d: Date | null | undefined): string {
  if (!d) return '';
  const tgl = new Intl.DateTimeFormat('id-ID', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' }).format(d);
  const jam = new Intl.DateTimeFormat('id-ID', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(d).replace(':', '.');
  return `${tgl} pukul ${jam} WIB`;
}
const jamWib = (d: Date) => new Intl.DateTimeFormat('id-ID', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(d).replace(':', '.');

const gelombangRingkas = (w: Wave) => ({
  nama: w.name,
  status: w.status,
  mulai: w.startsAt,
  tutup: w.endsAt,
  ditutupPada: w.closedAt ?? (w.status === 'closed' ? w.endsAt : null),
});

@Injectable()
export class SifatKerjaSisiService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly waves: WaveService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly access: AccessService,
  ) {}

  // ------------------------------------------------------------------ bantu

  /** Gelombang yang ditampilkan di layar admin dan kepala divisi (lihat komentar berkas). */
  async gelombangTampil(companyId: string): Promise<Wave> {
    const c = await this.waves.current(companyId);
    if (c.status !== 'draft') return c;
    const a = await this.waves.untukAnalisis(companyId);
    return a.status === 'closed' ? a : c;
  }

  private bisaDiubah(w: Wave) {
    return w.status === 'draft' || w.status === 'scheduled' || w.status === 'running';
  }

  private async jumlahBagian(waveId: string) {
    const [q] = await this.db.select({ items: questionnaires.items }).from(questionnaires).where(eq(questionnaires.waveId, waveId)).limit(1);
    return langkahDasar(q?.items?.length ? q.items : LIBRARY_ITEMS).length;
  }

  /** Sumber jawaban kepala divisi dari riwayat (survei/halaman kepala divisi). Data lama tanpa riwayat: dianggap dari survei bila ia pengisi survei. */
  private async sumberJawaban(companyId: string, unitIds: string[]) {
    const out = new Map<string, 'survei' | 'halaman'>();
    if (!unitIds.length) return out;
    const rows = await this.db
      .select({ id: auditLogs.objectId, v: auditLogs.newValue })
      .from(auditLogs)
      .where(and(eq(auditLogs.companyId, companyId), eq(auditLogs.action, 'konfirmasi_sifat_kerja'), inArray(auditLogs.objectId, unitIds)))
      .orderBy(desc(auditLogs.createdAt));
    for (const r of rows) {
      const s = (r.v as { sumber?: string } | null)?.sumber;
      if (r.id && !out.has(r.id) && (s === 'survei' || s === 'halaman')) out.set(r.id, s);
    }
    return out;
  }

  /** Semua divisi perusahaan + isian sifat kerja + kepala divisi + status survei kepala divisi (tanpa isi jawaban). */
  private async baris(companyId: string, w: Wave) {
    const kepala = alias(employees, 'kepala');
    const kepalaJawab = alias(employees, 'kepala_jawab');
    const admin = alias(users, 'admin_isi');
    const analis = alias(users, 'analis_isi');
    const rows = await this.db
      .select({
        u: units,
        kepalaId: kepala.id,
        kepalaNama: kepala.name,
        kepalaEmail: kepala.email,
        s: unitWorkNatures,
        kepalaJawab: kepalaJawab.name,
        admin: admin.name,
        analis: analis.name,
        resp: { id: respondents.id, status: respondents.status, stepsDone: respondents.stepsDone, submittedAt: respondents.submittedAt },
      })
      .from(units)
      .leftJoin(kepala, eq(kepala.id, units.headEmployeeId))
      .leftJoin(unitWorkNatures, and(eq(unitWorkNatures.unitId, units.id), eq(unitWorkNatures.waveId, w.id), eq(unitWorkNatures.companyId, companyId)))
      .leftJoin(kepalaJawab, eq(kepalaJawab.id, unitWorkNatures.headEmployeeId))
      .leftJoin(admin, eq(admin.id, unitWorkNatures.adminSetBy))
      .leftJoin(analis, eq(analis.id, unitWorkNatures.analystUserId))
      .leftJoin(respondents, and(eq(respondents.employeeId, units.headEmployeeId), eq(respondents.waveId, w.id), eq(respondents.companyId, companyId)))
      .where(and(eq(units.companyId, companyId), eq(units.kind, 'division')))
      .orderBy(asc(units.name));
    const jumlah = await this.db
      .select({ divisionId: employees.divisionId, n: count() })
      .from(employees)
      .where(and(eq(employees.companyId, companyId), eq(employees.isActive, true)))
      .groupBy(employees.divisionId);
    const nPeg = new Map(jumlah.map((j) => [j.divisionId, Number(j.n)]));
    const sumber = await this.sumberJawaban(
      companyId,
      rows.filter((r) => r.s?.headValue).map((r) => r.u.id),
    );
    const bagian = await this.jumlahBagian(w.id);
    const tertutup = w.status === 'closed';
    return rows.map((r) => {
      const s = r.s;
      const adminNilai: SifatKerja = s?.adminValue ?? 'tidak_tahu';
      const status: StatusSisi = s?.analystValue
        ? s.analystKind === 'revisi'
          ? 'direvisi_analis'
          : 'diisi_analis'
        : s?.headValue
          ? s.headDecision === 'koreksi'
            ? 'dikoreksi_kepala'
            : 'dikonfirmasi'
          : tertutup
            ? 'belum_dikonfirmasi'
            : adminNilai === 'tidak_tahu'
              ? 'tidak_tahu_menunggu'
              : 'menunggu';
      // Yang memilih "tidak ikut" tidak ditampilkan per orang: status surveinya tidak dikirim.
      const ikut = !!r.resp?.id && r.resp.status !== 'declined';
      const pengisiSurvei = !!r.resp?.id;
      return {
        unitId: r.u.id,
        nama: r.u.name,
        jumlahPegawai: nPeg.get(r.u.id) ?? 0,
        kepala: r.kepalaId
          ? {
              employeeId: r.kepalaId,
              nama: r.kepalaNama,
              punyaEmail: !!r.kepalaEmail,
              pengisiSurvei,
              survei: ikut ? { status: r.resp!.status as 'not_started' | 'partial' | 'complete', bagian: r.resp!.stepsDone, dari: bagian } : null,
            }
          : null,
        admin: { nilai: adminNilai, oleh: s?.adminSetBy ? r.admin : null, pada: s?.adminSetAt ?? null },
        kepalaDivisi: s?.headValue
          ? {
              keputusan: s.headDecision,
              nilai: s.headValue,
              alasan: s.headReason,
              nama: r.kepalaJawab ?? r.kepalaNama,
              pada: s.headAnsweredAt,
              sumber: sumber.get(r.u.id) ?? (pengisiSurvei ? 'survei' : 'halaman'),
            }
          : null,
        analis: s?.analystValue ? { jenis: s.analystKind, nilai: s.analystValue, alasan: s.analystReason, oleh: r.analis, pada: s.analystAt } : null,
        berlaku: sifatBerlaku(s ?? undefined),
        status,
        diingatkanPada: s?.headRemindedAt ?? null,
        _kepalaEmail: r.kepalaEmail,
        _respondentId: r.resp?.id ?? null,
        _respStatus: r.resp?.status ?? null,
      };
    });
  }

  private async divisi(companyId: string, unitId: string) {
    const [u] = await this.db.select().from(units).where(and(eq(units.id, unitId), eq(units.companyId, companyId), eq(units.kind, 'division')));
    if (!u) throw notFound('Divisi tidak ditemukan.');
    return u;
  }

  private async barisSifat(companyId: string, waveId: string, unitId: string) {
    const [s] = await this.db
      .select()
      .from(unitWorkNatures)
      .where(and(eq(unitWorkNatures.companyId, companyId), eq(unitWorkNatures.waveId, waveId), eq(unitWorkNatures.unitId, unitId)));
    return s ?? null;
  }

  private async namaPeran(companyId: string, role: 'company_admin' | 'analyst') {
    const rows = await this.db
      .select({ name: users.name, email: users.email })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(and(eq(userRoles.companyId, companyId), eq(userRoles.role, role), isNull(userRoles.deactivatedAt)))
      .orderBy(asc(users.name));
    return rows;
  }

  // ------------------------------------------------------------------ admin perusahaan

  async adminDaftar(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const w = await this.gelombangTampil(companyId);
    const rows = await this.baris(companyId, w);
    const ubah = this.bisaDiubah(w);
    const hariIni = wibDate(new Date());
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const divisi = rows.map(({ _kepalaEmail, _respondentId, _respStatus, ...r }) => ({
      ...r,
      bisaUbah: ubah && !r.kepalaDivisi && !r.analis,
      bisaIngatkan: w.status === 'running' && !r.kepalaDivisi && !!r.kepala,
      sudahDiingatkanHariIni: !!r.diingatkanPada && wibDate(r.diingatkanPada) === hariIni,
    }));
    const unggah = rows.map((r) => r.admin.pada).filter((x): x is Date => !!x);
    return {
      gelombang: gelombangRingkas(w),
      bisaDiubah: ubah,
      diunggahPada: unggah.length ? new Date(Math.min(...unggah.map((d) => d.getTime()))) : null,
      kartu: {
        total: divisi.length,
        dijawab: divisi.filter((d) => !!d.kepalaDivisi).length,
        dikoreksi: divisi.filter((d) => d.kepalaDivisi?.keputusan === 'koreksi').length,
        menunggu: divisi.filter((d) => d.status === 'menunggu' || d.status === 'tidak_tahu_menunggu').length,
        tidakTahu: divisi.filter((d) => d.admin.nilai === 'tidak_tahu').length,
        belum: divisi.filter((d) => d.status === 'belum_dikonfirmasi').length,
      },
      divisi,
    };
  }

  /** Ubah isian admin (termasuk "Tidak tahu"), hanya selama kepala divisi belum menjawab. */
  async adminSimpan(ctx: UserCtx, unitId: string, nilai: SifatKerja) {
    const companyId = ctx.companyId!;
    const w = await this.waves.current(companyId);
    if (!this.bisaDiubah(w)) throw conflict('ditutup', 'Pengumpulan sudah ditutup. Isian admin tidak bisa diubah lagi; perubahan berikutnya lewat tim analis.');
    const u = await this.divisi(companyId, unitId);
    const s = await this.barisSifat(companyId, w.id, unitId);
    if (s?.headValue) throw conflict('terkunci', 'Kepala divisi sudah menjawab, jadi isian admin terkunci.');
    const lama: SifatKerja = s?.adminValue ?? 'tidak_tahu';
    if (s?.adminValue && lama === nilai) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { nilai: 'Pilihan ini sama dengan yang sekarang. Pilih yang berbeda.' } });
    const now = new Date();
    await this.db.insert(unitWorkNatures).values({ companyId, waveId: w.id, unitId }).onConflictDoNothing();
    const upd = await this.db
      .update(unitWorkNatures)
      .set({ adminValue: nilai, adminSetBy: ctx.userId, adminSetAt: now, updatedAt: now })
      .where(and(eq(unitWorkNatures.companyId, companyId), eq(unitWorkNatures.waveId, w.id), eq(unitWorkNatures.unitId, unitId), isNull(unitWorkNatures.headValue)))
      .returning({ unitId: unitWorkNatures.unitId });
    if (!upd.length) throw conflict('terkunci', 'Kepala divisi sudah menjawab, jadi isian admin terkunci.');
    await this.audit.log(ctx, 'isi_sifat_kerja_admin', {
      type: 'unit_work_nature',
      id: unitId,
      old: { nilai: lama },
      new: { divisi: u.name, nilai, sumber: 'layar' },
    });
    const [kepala] = u.headEmployeeId ? await this.db.select({ name: employees.name }).from(employees).where(eq(employees.id, u.headEmployeeId)) : [];
    return { divisi: u.name, nilai, kepala: kepala?.name ?? null, tutup: w.endsAt };
  }

  /** Kirim pengingat (email) ke kepala divisi yang belum menjawab. Paling banyak sekali per hari per divisi. */
  async adminIngatkan(ctx: UserCtx, unitId: string) {
    const companyId = ctx.companyId!;
    const w = await this.waves.current(companyId);
    if (w.status !== 'running') throw conflict('tidak_berjalan', 'Pengingat hanya bisa dikirim selama pengumpulan berjalan.');
    const u = await this.divisi(companyId, unitId);
    if (!u.headEmployeeId) throw conflict('tanpa_kepala', `Divisi ${u.name} belum punya kepala divisi. Tetapkan dulu di Data pegawai.`);
    const s = await this.barisSifat(companyId, w.id, unitId);
    if (s?.headValue) throw conflict('sudah_dijawab', 'Kepala divisi sudah menjawab. Pengingat tidak perlu dikirim.');
    const now = new Date();
    if (s?.headRemindedAt && wibDate(s.headRemindedAt) === wibDate(now)) {
      throw conflict('sudah_diingatkan', `Pengingat sudah dikirim hari ini pukul ${jamWib(s.headRemindedAt)}. Kirim lagi besok bila perlu.`, { diingatkanPada: s.headRemindedAt });
    }
    const [k] = await this.db.select().from(employees).where(and(eq(employees.id, u.headEmployeeId), eq(employees.companyId, companyId)));
    if (!k) throw conflict('tanpa_kepala', `Divisi ${u.name} belum punya kepala divisi. Tetapkan dulu di Data pegawai.`);
    const [akun] = await this.db
      .select({ email: users.email })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(and(eq(userRoles.companyId, companyId), eq(userRoles.role, 'unit_head'), eq(userRoles.unitId, unitId), isNull(userRoles.deactivatedAt)))
      .limit(1);
    const email = k.email ?? akun?.email ?? null;
    if (!email) throw conflict('tanpa_email', `${k.name} belum punya email. Isi email di Data pegawai, lalu kirim pengingat lagi.`);
    const [r] = await this.db
      .select({ id: respondents.id, status: respondents.status })
      .from(respondents)
      .where(and(eq(respondents.employeeId, k.id), eq(respondents.waveId, w.id), eq(respondents.companyId, companyId)))
      .limit(1);
    const tautanSurvei = r && r.status !== 'declined' ? await this.access.currentLink(r.id) : null;
    const [company] = await this.db.select({ name: companies.name }).from(companies).where(eq(companies.id, companyId));
    const url = tautanSurvei ?? `${config.appUrl}/unit/sifat-kerja`;
    const paragraf = [
      `${ctx.userName}, admin perusahaan ${company?.name ?? ''}, mengingatkan Anda untuk mengonfirmasi sifat kerja Divisi ${u.name}. Isian ini dipakai saat membaca hasil survei.`,
      tautanSurvei
        ? 'Pertanyaan ini ada di langkah terakhir survei Anda, sebelum Periksa jawaban. Buka tautan survei pribadi Anda di bawah ini.'
        : 'Buka Capture Network lewat tautan di bawah ini, lalu pilih Sifat kerja divisi.',
      `Tenggat ${waktuLengkap(w.endsAt)}, saat pengumpulan ditutup. Sekitar 1 menit.`,
    ];
    const subject = `Mohon konfirmasi sifat kerja Divisi ${u.name}`;
    const kirim = await this.mail.send({
      companyId,
      to: email,
      subject,
      text: `Halo ${k.name},\n\n${paragraf.join('\n\n')}\n\n${url}\n\nPesan ini dikirim otomatis oleh Capture Network.`,
      html: `<p>Halo ${esc(k.name)},</p>${paragraf.map((p) => `<p>${esc(p)}</p>`).join('')}<p><a href="${esc(url)}">${tautanSurvei ? 'Buka survei Anda' : 'Buka Capture Network'}</a></p><p>Pesan ini dikirim otomatis oleh Capture Network.</p>`,
    });
    await this.db.insert(unitWorkNatures).values({ companyId, waveId: w.id, unitId }).onConflictDoNothing();
    await this.db
      .update(unitWorkNatures)
      .set({ headRemindedAt: now, updatedAt: now })
      .where(and(eq(unitWorkNatures.companyId, companyId), eq(unitWorkNatures.waveId, w.id), eq(unitWorkNatures.unitId, unitId)));
    await this.audit.log(ctx, 'ingatkan_sifat_kerja', {
      type: 'unit_work_nature',
      id: unitId,
      new: { divisi: u.name, kepala: k.name, email, tautanSurvei: !!tautanSurvei, gagal: kirim.failed },
    });
    return { kepala: k.name, email, pada: now, tautanSurvei: !!tautanSurvei, tutup: w.endsAt, gagal: kirim.failed };
  }

  /**
   * US-17 AC2 (cron): saat pengumpulan dibuka, kepala divisi yang bukan peserta survei menerima permintaan terpisah untuk
   * mengonfirmasi sifat kerja divisinya, sekali saja. Penanda: `head_reminded_at` (sama dengan pengingat admin), diklaim
   * dulu sebelum email dikirim supaya dua pemanggilan cron tidak mengirim ganda. Kepala divisi yang sudah diingatkan admin,
   * sudah menjawab, atau tanpa email dilewati. Pengingat berikutnya tetap lewat tombol Ingatkan admin.
   */
  async cronMintaKepala(opts: { companyId?: string } = {}) {
    const rows = await this.db
      .select()
      .from(waves)
      .where(opts.companyId ? and(eq(waves.companyId, opts.companyId), inArray(waves.status, ['scheduled', 'running'])) : inArray(waves.status, ['scheduled', 'running']));
    let terkirim = 0;
    for (const w0 of rows) {
      const w = await this.waves.refresh(w0);
      if (w.status !== 'running') continue;
      const kepala = alias(employees, 'kepala_minta');
      const daftar = await this.db
        .select({ u: units, k: { id: kepala.id, name: kepala.name, email: kepala.email }, s: unitWorkNatures, resp: respondents.id })
        .from(units)
        .innerJoin(kepala, eq(kepala.id, units.headEmployeeId))
        .leftJoin(unitWorkNatures, and(eq(unitWorkNatures.unitId, units.id), eq(unitWorkNatures.waveId, w.id), eq(unitWorkNatures.companyId, w.companyId)))
        .leftJoin(respondents, and(eq(respondents.employeeId, units.headEmployeeId), eq(respondents.waveId, w.id), eq(respondents.companyId, w.companyId)))
        .where(and(eq(units.companyId, w.companyId), eq(units.kind, 'division')));
      const perlu = daftar.filter((r) => !r.resp && !r.s?.headValue && !r.s?.headRemindedAt);
      if (!perlu.length) continue;
      const [company] = await this.db.select({ name: companies.name }).from(companies).where(eq(companies.id, w.companyId));
      for (const r of perlu) {
        const [akun] = await this.db
          .select({ email: users.email })
          .from(userRoles)
          .innerJoin(users, eq(users.id, userRoles.userId))
          .where(and(eq(userRoles.companyId, w.companyId), eq(userRoles.role, 'unit_head'), eq(userRoles.unitId, r.u.id), isNull(userRoles.deactivatedAt)))
          .limit(1);
        const email = r.k.email ?? akun?.email ?? null;
        if (!email) continue;
        const now = new Date();
        await this.db.insert(unitWorkNatures).values({ companyId: w.companyId, waveId: w.id, unitId: r.u.id }).onConflictDoNothing();
        const klaim = await this.db
          .update(unitWorkNatures)
          .set({ headRemindedAt: now, updatedAt: now })
          .where(
            and(
              eq(unitWorkNatures.companyId, w.companyId),
              eq(unitWorkNatures.waveId, w.id),
              eq(unitWorkNatures.unitId, r.u.id),
              isNull(unitWorkNatures.headRemindedAt),
              isNull(unitWorkNatures.headValue),
            ),
          )
          .returning({ adminValue: unitWorkNatures.adminValue });
        if (!klaim.length) continue;
        const isian: SifatKerja = klaim[0].adminValue ?? 'tidak_tahu';
        const url = `${config.appUrl}/unit/sifat-kerja`;
        const paragraf = [
          `Survei jaringan kerja ${company?.name ?? ''} sudah dibuka. Anda tidak termasuk peserta survei, tetapi sebagai kepala Divisi ${r.u.name} Anda diminta mengonfirmasi sifat kerja divisi. Isian ini dipakai saat membaca hasil survei.`,
          isian === 'tidak_tahu'
            ? 'Admin perusahaan belum mengisinya. Pilih yang paling sesuai dengan cara kerja divisi Anda.'
            : `Isian admin perusahaan: "${LABEL_SIFAT[isian]}". Setujui, atau pilih yang lebih tepat.`,
          `Buka Capture Network, lalu pilih Sifat kerja divisi. Sekitar 1 menit. Tenggat ${waktuLengkap(w.endsAt)}, saat pengumpulan ditutup.`,
        ];
        const kirim = await this.mail
          .send({
            companyId: w.companyId,
            to: email,
            subject: `Mohon konfirmasi sifat kerja Divisi ${r.u.name}`,
            text: `Halo ${r.k.name},\n\n${paragraf.join('\n\n')}\n\n${url}\n\nPesan ini dikirim otomatis oleh Capture Network.`,
            html: `<p>Halo ${esc(r.k.name)},</p>${paragraf.map((p) => `<p>${esc(p)}</p>`).join('')}<p><a href="${esc(url)}">Buka Capture Network</a></p><p>Pesan ini dikirim otomatis oleh Capture Network.</p>`,
          })
          .catch(() => ({ failed: true }));
        await this.audit.log(null, 'ingatkan_sifat_kerja', {
          companyId: w.companyId,
          actorLabel: 'Sistem',
          type: 'unit_work_nature',
          id: r.u.id,
          new: { divisi: r.u.name, kepala: r.k.name, email, tautanSurvei: false, otomatis: true, gagal: kirim.failed },
        });
        terkirim++;
      }
    }
    return { terkirim };
  }

  // ------------------------------------------------------------------ kepala divisi (halaman unit)

  /** Divisi kepala divisi dari sesi. Kepala departemen tidak punya sifat kerja divisi. */
  private async divisiKepala(ctx: UserCtx) {
    if (!ctx.unitId) return null;
    const [u] = await this.db.select().from(units).where(and(eq(units.id, ctx.unitId), eq(units.companyId, ctx.companyId!)));
    return u && u.kind === 'division' ? u : null;
  }

  async kepalaLihat(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const w = await this.gelombangTampil(companyId);
    const u = await this.divisiKepala(ctx);
    if (!u) return { keadaan: 'kosong' as const, gelombang: gelombangRingkas(w) };
    const row = (await this.baris(companyId, w)).find((x) => x.unitId === u.id)!;
    const [admins, analis] = await Promise.all([this.namaPeran(companyId, 'company_admin'), this.namaPeran(companyId, 'analyst')]);
    // Pengisi survei = kepala divisi ini terdaftar sebagai peserta gelombang (status survei tidak dikirim ke layar).
    const pengisiSurvei = !!row._respondentId && row._respStatus !== 'declined';
    return {
      keadaan: 'siap' as const,
      gelombang: gelombangRingkas(w),
      divisi: { unitId: u.id, nama: u.name },
      kepala: row.kepala?.nama ?? ctx.userName,
      pengisiSurvei,
      admin: { nilai: row.admin.nilai, pada: row.admin.pada },
      jawaban: row.kepalaDivisi,
      analis: row.analis,
      berlaku: row.berlaku,
      status: row.status,
      bisaJawab: w.status === 'running' && !row.kepalaDivisi,
      admins: admins.map((a) => a.name),
      timAnalis: analis.map((a) => a.name),
    };
  }

  async kepalaSimpan(ctx: UserCtx, dto: JawabKepala) {
    const companyId = ctx.companyId!;
    const w = await this.waves.current(companyId);
    const u = await this.divisiKepala(ctx);
    if (!u) throw notFound('Tidak ada sifat kerja yang perlu Anda jawab saat ini.');
    const r = await this.simpanKepala({ companyId, w, u, employeeId: ctx.employeeId ?? u.headEmployeeId, userId: ctx.userId, dto, sumber: 'halaman', actor: ctx, actorLabel: ctx.userName });
    // "Admin … dan tim analis … sudah diberi tahu" (papan E3, kepala divisi bukan pengisi survei).
    const [admins, analis, [company]] = await Promise.all([
      this.namaPeran(companyId, 'company_admin'),
      this.namaPeran(companyId, 'analyst'),
      this.db.select({ name: companies.name }).from(companies).where(eq(companies.id, companyId)),
    ]);
    const teks = `${r.nama}, kepala Divisi ${u.name}, ${r.keputusan === 'koreksi' ? 'mengoreksi' : 'mengonfirmasi'} sifat kerja divisinya: "${LABEL_SIFAT[r.nilai]}".`;
    for (const p of [...admins, ...analis]) {
      await this.mail
        .send({
          companyId,
          to: p.email,
          subject: `Sifat kerja Divisi ${u.name} sudah dijawab`,
          text: `Halo ${p.name},\n\n${teks}\n\nLihat di Capture Network: ${config.appUrl}/${analis.includes(p) ? 'analisis' : 'admin'}/sifat-kerja\n\nPesan ini dikirim otomatis oleh Capture Network (${company?.name ?? ''}).`,
          html: `<p>Halo ${esc(p.name)},</p><p>${esc(teks)}</p><p><a href="${config.appUrl}/${analis.includes(p) ? 'analisis' : 'admin'}/sifat-kerja">Buka Capture Network</a></p>`,
        })
        .catch(() => null);
    }
    return { ...r, admins: admins.map((a) => a.name), timAnalis: analis.map((a) => a.name) };
  }

  // ------------------------------------------------------------------ B4e (responden yang juga kepala divisi)

  private async divisiResponden(ctx: RespondentCtx) {
    const [u] = await this.db
      .select()
      .from(units)
      .where(and(eq(units.companyId, ctx.companyId), eq(units.kind, 'division'), eq(units.headEmployeeId, ctx.employeeId)))
      .orderBy(asc(units.name))
      .limit(1);
    return u ?? null;
  }

  async respLihat(ctx: RespondentCtx) {
    const w = await this.waves.byId(ctx.companyId, ctx.waveId);
    const u = await this.divisiResponden(ctx);
    if (!u) return { tampil: false as const };
    const s = await this.barisSifat(ctx.companyId, w.id, u.id);
    const [e] = await this.db.select({ name: employees.name }).from(employees).where(eq(employees.id, ctx.employeeId));
    return {
      tampil: w.status === 'running' && !s?.headValue,
      divisi: u.name,
      nama: e?.name ?? '',
      admin: { nilai: (s?.adminValue ?? 'tidak_tahu') as SifatKerja },
      jawaban: s?.headValue ? { nilai: s.headValue, keputusan: s.headDecision, pada: s.headAnsweredAt } : null,
      tutup: w.endsAt,
    };
  }

  async respSimpan(ctx: RespondentCtx, dto: JawabKepala) {
    const w = await this.waves.byId(ctx.companyId, ctx.waveId);
    const u = await this.divisiResponden(ctx);
    if (!u) throw notFound('Tidak ada sifat kerja yang perlu Anda jawab.');
    const [e] = await this.db.select({ name: employees.name }).from(employees).where(eq(employees.id, ctx.employeeId));
    const [akun] = await this.db
      .select({ userId: userRoles.userId })
      .from(userRoles)
      .where(and(eq(userRoles.companyId, ctx.companyId), eq(userRoles.role, 'unit_head'), eq(userRoles.unitId, u.id), eq(userRoles.employeeId, ctx.employeeId), isNull(userRoles.deactivatedAt)))
      .limit(1);
    return this.simpanKepala({ companyId: ctx.companyId, w, u, employeeId: ctx.employeeId, userId: akun?.userId ?? null, dto, sumber: 'survei', actor: ctx, actorLabel: e?.name ?? 'Kepala divisi' });
  }

  // ------------------------------------------------------------------ simpan jawaban kepala divisi (sekali)

  private async simpanKepala(p: {
    companyId: string;
    w: Wave;
    u: typeof units.$inferSelect;
    employeeId: string | null;
    userId: string | null;
    dto: JawabKepala;
    sumber: 'survei' | 'halaman';
    actor: UserCtx | RespondentCtx;
    actorLabel: string;
  }) {
    const { companyId, w, u, dto } = p;
    if (w.status !== 'running') {
      throw conflict(
        'tidak_berjalan',
        w.status === 'closed' ? 'Pengumpulan sudah ditutup. Bila ada perubahan, sampaikan ke tim analis; revisinya tercatat dengan alasan.' : 'Pengumpulan belum dibuka.',
      );
    }
    const s = await this.barisSifat(companyId, w.id, u.id);
    if (s?.headValue) throw conflict('sudah_dijawab', 'Sifat kerja divisi ini sudah dijawab. Bila ada perubahan, sampaikan ke tim analis; revisinya tercatat dengan alasan.');
    const isian: SifatKerja = s?.adminValue ?? 'tidak_tahu';
    let nilai: Nilai3;
    let keputusan: 'sesuai' | 'koreksi';
    if (dto.keputusan === 'sesuai') {
      if (isian === 'tidak_tahu') throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { nilai: 'Admin belum mengisi sifat kerja divisi ini. Pilih salah satu sifat kerja.' } });
      nilai = isian;
      keputusan = 'sesuai';
    } else {
      nilai = dto.nilai;
      // Kepala divisi yang mengisi sendiri (isian admin "Tidak tahu") dihitung "Dikonfirmasi" (papan E3: "setuju atau mengisi sendiri").
      keputusan = isian !== 'tidak_tahu' && nilai !== isian ? 'koreksi' : 'sesuai';
    }
    const alasan = dto.keputusan === 'pilih' ? dto.alasan?.trim() || null : null;
    const [k] = p.employeeId ? await this.db.select({ name: employees.name }).from(employees).where(eq(employees.id, p.employeeId)) : [];
    const nama = k?.name ?? p.actorLabel;
    const now = new Date();
    await this.db.insert(unitWorkNatures).values({ companyId, waveId: w.id, unitId: u.id }).onConflictDoNothing();
    const upd = await this.db
      .update(unitWorkNatures)
      .set({ headDecision: keputusan, headValue: nilai, headReason: alasan, headEmployeeId: p.employeeId, headUserId: p.userId, headAnsweredAt: now, updatedAt: now })
      .where(and(eq(unitWorkNatures.companyId, companyId), eq(unitWorkNatures.waveId, w.id), eq(unitWorkNatures.unitId, u.id), isNull(unitWorkNatures.headValue)))
      .returning({ unitId: unitWorkNatures.unitId });
    if (!upd.length) throw conflict('sudah_dijawab', 'Sifat kerja divisi ini sudah dijawab. Bila ada perubahan, sampaikan ke tim analis; revisinya tercatat dengan alasan.');
    await this.audit.log(p.actor, 'konfirmasi_sifat_kerja', {
      type: 'unit_work_nature',
      id: u.id,
      companyId,
      actorLabel: nama,
      old: { isianAdmin: isian },
      new: { divisi: u.name, kepala: nama, keputusan, nilai, alasan, sumber: p.sumber },
    });
    return { divisi: u.name, nama, keputusan, nilai, alasan, pada: now };
  }
}
