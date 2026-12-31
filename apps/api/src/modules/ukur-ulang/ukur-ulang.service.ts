/**
 * E15 · Ukur ulang, Layar 1 (admin perusahaan): menjadwalkan gelombang ukur ulang dari gelombang yang sudah ditutup,
 * menyalin kuesioner (copied_from_id), dan pengingat email H-1 bulan / H-2 minggu / hari H pukul 09.00 WIB.
 *
 * Model data:
 * - Gelombang baru = baris `waves` berstatus draft dengan `previous_wave_id` = gelombang sebelumnya, dibuat saat kuesioner disalin.
 *   Setelah itu gelombang baru menjadi gelombang aktif (`WaveService.current`) sehingga A2–A5 G1 (data pegawai, kuesioner,
 *   jadwal & akses, tinjau & kunci) dipakai untuk menyiapkannya. Ambang tutup, hari pengingat, batas pilihan, dan kalimat
 *   pengantar disalin dari gelombang sebelumnya.
 * - Kuesioner disalin utuh (aturan maks. rekan ikut), belum dikunci, dengan pemberitahuan peserta versi terbaru (CONSENT_VERSION).
 * - `remeasure_reminders` satu baris per waktu; penerima per orang di `notice_deliveries` (status, percobaan) agar idempoten.
 * - Pengingat dikirim job harian (cron pengingat 09.00 WIB). Gagal → dicoba 3 kali, lalu admin diberi tahu dan bisa Kirim ulang.
 * - Admin tidak pernah menerima isi hasil maupun program.
 */
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, gt, inArray, isNull, lte, ne, or } from 'drizzle-orm';
import { DB, type Db } from '../../common/db.module';
import { WaveService, type Wave } from '../../common/wave.service';
import { aturanDari } from '../../common/aturan-jadwal';
import type { AturanJadwal } from '../../db/schema';
import { AuditService } from '../../common/audit.service';
import { MailService, esc } from '../../common/mail.service';
import { AppError, badRequest, conflict, notFound } from '../../common/errors';
import { CONSENT_VERSION } from '../../common/content';
import { WIB_OFFSET_MS, addDays, daysBetween, wibAt, wibDate } from '../../common/time';
import type { UserCtx } from '../../common/auth/context';
import { config } from '../../config';
import {
  auditLogs,
  employees,
  noticeDeliveries,
  questionnaires,
  remeasureReminders,
  resultVersions,
  units,
  userRoles,
  users,
  waveEmployeeSnapshots,
  waveExclusions,
  waves,
  type QuestionItem,
} from '../../db/schema';
import {
  INFO_JENIS,
  JAM_PENGINGAT,
  LABEL_PERAN,
  PERAN_PENERIMA,
  fmtBulan,
  fmtTanggal,
  isiPemberitahuanJadwal,
  isiPengingat,
  isiPengingatGagal,
  sebutanSurvei,
  susunEmail,
  tanggalPengingat,
  type DasarTeks,
  type IsiEmail,
  type JenisPengingat,
  type PeranPenerima,
} from './pengingat';

export type JadwalInput = { startDate: string; startTime: string; endDate: string; endTime: string };
type Reminder = typeof remeasureReminders.$inferSelect;
type Kuesioner = typeof questionnaires.$inferSelect;
type Penerima = { userId: string; nama: string; email: string; peran: PeranPenerima; unitId: string | null };

/** Jam WIB "HH:MM" dari sebuah instan. */
const wibJam = (d: Date) => new Date(d.getTime() + WIB_OFFSET_MS).toISOString().slice(11, 16);
const MAKS_COBA = 3;
/** Pengingat yang terlambat lebih dari ini (mis. cron terlewat) ditandai lewat, tidak dikirim. */
const BATAS_TERLAMBAT_HARI = 3;
/** Klaim kiriman dianggap macet setelah ini (fungsi terhenti di tengah), lalu boleh diambil cron berikutnya. */
const KLAIM_MACET_MS = 10 * 60_000;
const AKSI_KUESIONER = ['ubah_jaringan_kuesioner', 'ubah_jalur_pertanyaan', 'tambah_pertanyaan_bank', 'koreksi_teks_pertanyaan'];

@Injectable()
export class UkurUlangService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly waves: WaveService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
  ) {}

  // ================================================================ dasar

  /** Gelombang aktif: bila punya gelombang sebelumnya → itulah gelombang ukur ulang. */
  private async pasangan(companyId: string): Promise<{ lama: Wave; baru: Wave | null }> {
    const cur = await this.waves.current(companyId);
    if (cur.previousWaveId) {
      const lama = await this.waves.byId(companyId, cur.previousWaveId);
      return { lama, baru: cur };
    }
    return { lama: cur, baru: null };
  }

  /** Nomor urut gelombang di rantai ukur ulang (1 = gelombang pertama). */
  private async nomor(companyId: string, w: Wave): Promise<number> {
    let n = 1;
    let prev = w.previousWaveId;
    while (prev && n < 50) {
      const [p] = await this.db.select({ prev: waves.previousWaveId }).from(waves).where(and(eq(waves.id, prev), eq(waves.companyId, companyId))).limit(1);
      if (!p) break;
      n++;
      prev = p.prev;
    }
    return n;
  }

  /** "Survei Jan 2027" (keputusan PO 31 Des: gelombang disebut dengan bulan dan tahun, tanpa nomor). */
  private teksGelombangLama(lama: Wave) {
    return sebutanSurvei(lama) ?? 'survei sebelumnya';
  }

  private async dasarTeks(companyId: string, lama: Wave, j: JadwalInput): Promise<DasarTeks> {
    const c = await this.waves.company(companyId);
    return {
      perusahaan: c.name,
      gelombangLama: this.teksGelombangLama(lama),
      dibuka: j.startDate,
      jamDibuka: j.startTime,
      ditutup: j.endDate,
      jamDitutup: j.endTime,
    };
  }

  private jadwalDari(w: Wave): JadwalInput | null {
    if (!w.startsAt || !w.endsAt) return null;
    return { startDate: wibDate(w.startsAt), startTime: wibJam(w.startsAt), endDate: wibDate(w.endsAt), endTime: wibJam(w.endsAt) };
  }

  /** Penerima pengingat: admin, manajemen, kepala divisi, HR manager, tim analis yang perannya aktif (tidak dinonaktifkan/kedaluwarsa). */
  private async penerima(companyId: string): Promise<Penerima[]> {
    const now = new Date();
    const rows = await this.db
      .select({ userId: users.id, nama: users.name, email: users.email, peran: userRoles.role, unitId: userRoles.unitId })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(
        and(
          eq(userRoles.companyId, companyId),
          inArray(userRoles.role, PERAN_PENERIMA),
          isNull(userRoles.deactivatedAt),
          eq(users.isActive, true),
          or(isNull(userRoles.expiresAt), gt(userRoles.expiresAt, now)),
        ),
      )
      .orderBy(asc(users.name));
    const seen = new Set<string>();
    const out: Penerima[] = [];
    for (const r of rows) {
      const k = `${r.userId}|${r.peran}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ userId: r.userId, nama: r.nama, email: r.email, peran: r.peran as PeranPenerima, unitId: r.unitId });
    }
    return out;
  }

  private async pengingatGelombang(companyId: string, waveId: string): Promise<Reminder[]> {
    const rows = await this.db
      .select()
      .from(remeasureReminders)
      .where(and(eq(remeasureReminders.companyId, companyId), eq(remeasureReminders.waveId, waveId)));
    const urut: JenisPengingat[] = ['h_min_1_bulan', 'h_min_2_minggu', 'hari_h'];
    return rows.sort((a, b) => urut.indexOf(a.kind) - urut.indexOf(b.kind));
  }

  /**
   * Tanggal pengingat ikut jadwal gelombang (jadwal bisa juga diubah di A4 Jadwal & akses).
   * Hanya baris berstatus terjadwal/lewat yang digeser; yang sudah terkirim tidak disentuh.
   */
  private async selaraskan(w: Wave, now = new Date()) {
    if (!w.startsAt) return;
    const rows = await this.pengingatGelombang(w.companyId, w.id);
    if (!rows.length) return;
    const tgl = tanggalPengingat(wibDate(w.startsAt));
    for (const r of rows) {
      if (r.status !== 'terjadwal' && r.status !== 'lewat') continue;
      if (w.status === 'cancelled') {
        await this.db.update(remeasureReminders).set({ status: 'batal' }).where(eq(remeasureReminders.id, r.id));
        continue;
      }
      const t = tgl.find((x) => x.jenis === r.kind)!;
      if (t.kirim === r.sendOn) continue;
      const sendAt = wibAt(t.kirim, JAM_PENGINGAT);
      // Tanggal yang jatuh hari ini masih dikirim cron hari ini; yang sudah lewat tidak dikirim terlambat.
      await this.db
        .update(remeasureReminders)
        .set({ sendOn: t.kirim, sendAt, status: t.kirim < wibDate(now) ? 'lewat' : 'terjadwal', sentAt: null })
        .where(eq(remeasureReminders.id, r.id));
    }
  }

  private async versiTerbit(companyId: string, waveId: string) {
    const [v] = await this.db
      .select({ nomor: resultVersions.version, terbitPada: resultVersions.publishedAt })
      .from(resultVersions)
      .where(and(eq(resultVersions.companyId, companyId), eq(resultVersions.waveId, waveId), eq(resultVersions.status, 'terbit')))
      .orderBy(desc(resultVersions.major), desc(resultVersions.minor))
      .limit(1);
    return v ?? null;
  }

  private async auditTerakhir(companyId: string, aksi: string[], objectId?: string, sesudah?: Date | null) {
    const [r] = await this.db
      .select({ pada: auditLogs.createdAt, oleh: auditLogs.actorLabel, neu: auditLogs.newValue })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.companyId, companyId),
          inArray(auditLogs.action, aksi),
          objectId ? eq(auditLogs.objectId, objectId) : undefined,
          sesudah ? gt(auditLogs.createdAt, sesudah) : undefined,
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);
    return r ?? null;
  }

  // ================================================================ GET

  async baca(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const { lama, baru } = await this.pasangan(companyId);
    if (baru) await this.selaraskan(baru);
    const now = new Date();
    const hariIni = wibDate(now);
    const nomorLama = await this.nomor(companyId, lama);
    const qLama = await this.waves.questionnaire(lama.id);
    const qBaru = baru ? await this.waves.questionnaire(baru.id) : null;
    const versi = await this.versiTerbit(companyId, lama.id);
    const pengingat = baru ? await this.pengingatGelombang(companyId, baru.id) : [];

    const status: 'belum_bisa' | 'belum' | 'draf' | 'terjadwal' = !baru ? (lama.status === 'closed' ? 'belum' : 'belum_bisa') : pengingat.length ? 'terjadwal' : 'draf';

    // Usulan: 26 minggu (hari yang sama) setelah gelombang sebelumnya dibuka, dengan lama dan jam yang sama.
    let usulan: JadwalInput | null = null;
    const jl = this.jadwalDari(lama);
    if (jl) {
      const durasi = daysBetween(jl.startDate, jl.endDate);
      let mulai = addDays(jl.startDate, 182);
      while (mulai <= hariIni) mulai = addDays(mulai, 7);
      usulan = { startDate: mulai, startTime: jl.startTime, endDate: addDays(mulai, durasi), endTime: jl.endTime };
    }
    const bulanLama = jl ? jl.startDate : hariIni;
    const [y, m] = bulanLama.split('-').map(Number);
    const bulanKe = (n: number) => fmtBulan(new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10));

    const itemsLama = (qLama?.items ?? []) as QuestionItem[];
    const rekan = (it: QuestionItem[]) => it.filter((i) => !i.kind || i.kind === 'rekan');
    const jumlahJaringan = (it: QuestionItem[]) => new Set(rekan(it).map((i) => i.network)).size;

    return {
      hariIni,
      sekarang: now,
      perusahaan: (await this.waves.company(companyId)).name,
      status,
      lama: {
        id: lama.id,
        nomor: nomorLama,
        nama: lama.name,
        sebutan: this.teksGelombangLama(lama),
        bulan: jl ? fmtBulan(jl.startDate) : null,
        status: lama.status,
        dibuka: lama.startsAt,
        ditutup: lama.endsAt,
        terbitPada: versi?.terbitPada ?? null,
        versi: versi?.nomor ?? null,
        jaringan: jumlahJaringan(itemsLama),
        pertanyaan: itemsLama.length,
        batasPilihan: lama.pickLimit,
        saranAntara: { dari: bulanKe(6), sampai: bulanKe(12) },
      },
      usulan,
      baru: baru ? await this.infoBaru(companyId, baru, nomorLama + 1, qBaru) : null,
      kuesioner: qBaru ? await this.bandingKuesioner(companyId, itemsLama, qBaru) : null,
      pegawai: await this.infoPegawai(companyId, lama, baru),
      penerima: this.ringkasPenerima(await this.penerima(companyId)),
      pengingat: await this.infoPengingat(companyId, pengingat, baru?.startsAt ? wibDate(baru.startsAt) : null),
    };
  }

  private async infoBaru(companyId: string, w: Wave, nomor: number, q: Kuesioner | null) {
    const jadwal = this.jadwalDari(w);
    const dijadwalkan = await this.auditTerakhir(companyId, ['jadwalkan_ukur_ulang'], w.id);
    const disalin = q ? await this.auditTerakhir(companyId, ['salin_kuesioner'], q.id) : null;
    return {
      id: w.id,
      nomor,
      nama: w.name,
      sebutan: sebutanSurvei(w),
      status: w.status,
      jadwal,
      dijadwalkanPada: dijadwalkan?.pada ?? null,
      dijadwalkanOleh: dijadwalkan?.oleh ?? null,
      disalinPada: q?.copiedAt ?? null,
      disalinOleh: disalin?.oleh ?? null,
      kuesionerDikunci: !!q?.lockedAt,
      bisaUbahJadwal: w.status === 'draft',
      /** US-74: aturan ubah dan hapus jadwal; bisa diatur selama ukur ulang belum ditutup. */
      aturanJadwal: { terpisah: !!w.scheduleRules, ...aturanDari(w), bisaDiatur: w.status === 'draft' || w.status === 'scheduled' || w.status === 'running' },
    };
  }

  /** Status per pertanyaan: sama (bisa dibandingkan), diubah, atau baru (tidak bisa dibandingkan). Dihitung dari teks kedua kuesioner. */
  private async bandingKuesioner(companyId: string, itemsLama: QuestionItem[], q: Kuesioner) {
    const lama = new Map(itemsLama.map((i) => [i.code, i]));
    const baris = (q.items as QuestionItem[]).map((i) => {
      const l = lama.get(i.code);
      const status: 'sama' | 'diubah' | 'baru' = !l ? 'baru' : l.text.trim() !== i.text.trim() || (l.kind ?? 'rekan') !== (i.kind ?? 'rekan') || l.network !== i.network ? 'diubah' : 'sama';
      return { jaringan: i.networkLabel, kode: i.code, teks: i.text, status, teksLama: status === 'diubah' ? l!.text : null, jaringanBaru: !itemsLama.some((x) => x.network === i.network) };
    });
    const kodeBaru = new Set(baris.map((b) => b.kode));
    const dihapus = itemsLama.filter((i) => !kodeBaru.has(i.code)).map((i) => ({ kode: i.code, teks: i.text, jaringan: i.networkLabel }));
    const tidak = baris.filter((b) => b.status !== 'sama').length;
    const ubah = tidak || dihapus.length ? await this.auditTerakhir(companyId, AKSI_KUESIONER, undefined, q.copiedAt) : null;
    return {
      disalinDariId: q.copiedFromId,
      disalinPada: q.copiedAt,
      jaringan: new Set((q.items as QuestionItem[]).filter((i) => !i.kind || i.kind === 'rekan').map((i) => i.network)).size,
      pertanyaan: baris.length,
      sama: baris.length - tidak,
      tidakBisa: tidak,
      baris,
      dihapus,
      diubahOleh: ubah?.oleh ?? null,
      diubahPada: ubah?.pada ?? null,
      pemberitahuan: q.consentVersion,
    };
  }

  private async infoPegawai(companyId: string, lama: Wave, baru: Wave | null) {
    const [snap, emp, divisi, unggah] = await Promise.all([
      this.db
        .select({ id: waveEmployeeSnapshots.employeeId, divisi: waveEmployeeSnapshots.division })
        .from(waveEmployeeSnapshots)
        .where(and(eq(waveEmployeeSnapshots.companyId, companyId), eq(waveEmployeeSnapshots.waveId, lama.id))),
      this.db.select({ id: employees.id, divisionId: employees.divisionId, aktif: employees.isActive }).from(employees).where(eq(employees.companyId, companyId)),
      this.db.select({ id: units.id, nama: units.name }).from(units).where(eq(units.companyId, companyId)),
      this.auditTerakhir(companyId, ['terapkan_data_pegawai']),
    ]);
    const namaDiv = new Map(divisi.map((d) => [d.id, d.nama]));
    const empById = new Map(emp.map((e) => [e.id, e]));
    const diSnap = new Set(snap.map((s) => s.id));
    const aktif = emp.filter((e) => e.aktif);
    let keluar = 0;
    let pindah = 0;
    for (const s of snap) {
      const e = empById.get(s.id);
      if (!e || !e.aktif) keluar++;
      else if ((s.divisi ?? null) !== (e.divisionId ? (namaDiv.get(e.divisionId) ?? null) : null)) pindah++;
    }
    const diperbarui = !!baru && !!unggah && unggah.pada > baru.createdAt;
    let dikeluarkan = 0;
    if (baru) {
      const [x] = await this.db.select({ n: count() }).from(waveExclusions).where(and(eq(waveExclusions.companyId, companyId), eq(waveExclusions.waveId, baru.id)));
      dikeluarkan = Number(x?.n ?? 0);
    }
    return {
      terbaru: aktif.length,
      baru: aktif.filter((e) => !diSnap.has(e.id)).length,
      keluar,
      pindah,
      gelombangLama: snap.length,
      diunggahPada: unggah?.pada ?? null,
      diunggahOleh: unggah?.oleh ?? null,
      diperbaruiUntukBaru: diperbarui,
      akanDiundang: Math.max(0, aktif.length - dikeluarkan),
      dikeluarkan,
    };
  }

  private ringkasPenerima(p: Penerima[]) {
    const per = PERAN_PENERIMA.map((peran) => {
      const orang = p.filter((x) => x.peran === peran);
      const nama =
        peran === 'unit_head' && orang.length > 1 ? `${orang.length} kepala divisi, masing-masing untuk divisinya` : orang.map((o) => o.nama).join(', ') || 'Belum ada';
      return { peran, label: LABEL_PERAN[peran], nama, jumlah: orang.length, contoh: orang[0]?.nama.split(/\s+/)[0] ?? null };
    });
    return { perPeran: per, orang: new Set(p.map((x) => x.userId)).size };
  }

  private async infoPengingat(companyId: string, rows: Reminder[], dibuka: string | null) {
    if (!rows.length) return [];
    const tgl = dibuka ? tanggalPengingat(dibuka) : [];
    const kirim = await this.db
      .select({
        id: noticeDeliveries.id,
        refId: noticeDeliveries.refId,
        status: noticeDeliveries.status,
        attempts: noticeDeliveries.attempts,
        lastError: noticeDeliveries.lastError,
        email: noticeDeliveries.email,
        peran: noticeDeliveries.role,
        nama: users.name,
        sentAt: noticeDeliveries.sentAt,
        createdAt: noticeDeliveries.createdAt,
      })
      .from(noticeDeliveries)
      .leftJoin(users, eq(users.id, noticeDeliveries.userId))
      .where(and(eq(noticeDeliveries.companyId, companyId), inArray(noticeDeliveries.refId, rows.map((r) => r.id))));
    return rows.map((r) => {
      const d = kirim.filter((k) => k.refId === r.id);
      const gagal = d.filter((k) => k.status === 'gagal');
      const t = tgl.find((x) => x.jenis === r.kind && x.kirim === r.sendOn);
      return {
        id: r.id,
        jenis: r.kind,
        label: INFO_JENIS[r.kind].label,
        tujuan: INFO_JENIS[r.kind].tujuan,
        tanggal: r.sendOn,
        kirimPada: r.sendAt,
        // Tanggal jatuh sebelum digeser ke hari kerja (catatan "jatuh pada akhir pekan").
        digeser: !!t?.digeser,
        jatuh: t?.jatuh ?? r.sendOn,
        status: r.status,
        dikirimPada: r.sentAt,
        total: d.length,
        terkirim: d.filter((k) => k.status === 'terkirim').length,
        gagal: gagal.length,
        daftarGagal: gagal.map((g) => ({
          nama: g.nama ?? g.email,
          peran: g.peran && g.peran in LABEL_PERAN ? LABEL_PERAN[g.peran as PeranPenerima] : '',
          email: g.email,
          percobaan: g.attempts,
          alasan: g.lastError ?? 'Email ditolak server penerima',
          waktu: g.sentAt ?? g.createdAt,
        })),
      };
    });
  }

  // ================================================================ salin kuesioner

  async salinKuesioner(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const { lama, baru } = await this.pasangan(companyId);
    if (baru) return this.baca(ctx); // sudah disalin: idempoten
    if (lama.status !== 'closed') throw conflict('gelombang_belum_ditutup', 'Ukur ulang bisa dijadwalkan setelah pengumpulan gelombang sebelumnya ditutup.');
    const qLama = await this.waves.questionnaire(lama.id);
    if (!qLama) throw conflict('kuesioner_tidak_ada', 'Kuesioner gelombang sebelumnya tidak ditemukan.');
    const now = new Date();
    const items = (qLama.items as QuestionItem[]).map((i) => {
      const { opsional: _o, ...rest } = i;
      return JSON.parse(JSON.stringify(rest)) as QuestionItem;
    });
    const usulanBulan = lama.startsAt ? fmtBulan(addDays(wibDate(lama.startsAt), 182)) : fmtBulan(wibDate(now));
    const { w, q } = await this.db.transaction(async (tx) => {
      // Cegah dobel klik: gelombang ukur ulang yang belum dibatalkan untuk gelombang ini.
      const [ada] = await tx
        .select({ id: waves.id })
        .from(waves)
        .where(and(eq(waves.companyId, companyId), eq(waves.previousWaveId, lama.id), ne(waves.status, 'cancelled')))
        .limit(1);
      if (ada) return { w: null, q: null };
      const [w] = await tx
        .insert(waves)
        .values({
          companyId,
          name: `${lama.name} · ukur ulang ${usulanBulan}`,
          status: 'draft',
          previousWaveId: lama.id,
          reminderDays: lama.reminderDays,
          reminderTime: lama.reminderTime,
          remindersEnabled: lama.remindersEnabled,
          thresholdTotal: lama.thresholdTotal,
          thresholdUnit: lama.thresholdUnit,
          networkLimit: lama.networkLimit,
          pickLimit: lama.pickLimit,
          defaultChannel: lama.defaultChannel,
          inviteIntro: lama.inviteIntro,
          reminderIntro: lama.reminderIntro,
          surveyIntro: lama.surveyIntro,
          signerName: lama.signerName,
          signerTitle: lama.signerTitle,
        })
        .returning();
      const [q] = await tx
        .insert(questionnaires)
        .values({
          companyId,
          waveId: w.id,
          libraryVersion: qLama.libraryVersion,
          items,
          consentVersion: CONSENT_VERSION,
          estimatedMinutes: qLama.estimatedMinutes,
          copiedFromId: qLama.id,
          copiedAt: now,
        })
        .returning();
      return { w, q };
    });
    if (w && q) {
      await this.audit.log(ctx, 'salin_kuesioner', {
        type: 'questionnaire',
        id: q.id,
        new: {
          dari: this.teksGelombangLama(lama),
          dariKuesioner: qLama.id,
          gelombangBaru: w.id,
          jaringan: new Set(items.filter((i) => !i.kind || i.kind === 'rekan').map((i) => i.network)).size,
          pertanyaan: items.length,
          batasPilihan: lama.pickLimit,
          pemberitahuan: CONSENT_VERSION,
        },
      });
    }
    return this.baca(ctx);
  }

  // ================================================================ aturan jadwal (US-74)

  async simpanAturanJadwal(ctx: UserCtx, input: { terpisah: boolean } & AturanJadwal) {
    const companyId = ctx.companyId!;
    const { baru } = await this.pasangan(companyId);
    if (!baru) throw conflict('belum_ada_ukur_ulang', 'Belum ada ukur ulang. Salin kuesioner dan atur jadwalnya dulu.');
    if (baru.status === 'closed') throw conflict('wave_closed', 'Pengumpulan ukur ulang sudah ditutup. Aturan tidak bisa diubah lagi.');
    const lama = aturanDari(baru);
    const aturan: AturanJadwal | null = input.terpisah
      ? { majukanTutup: input.majukanTutup, hapusSaatBerjalan: input.hapusSaatBerjalan, emailBawaan: input.emailBawaan }
      : null;
    await this.db.update(waves).set({ scheduleRules: aturan }).where(and(eq(waves.id, baru.id), eq(waves.companyId, companyId)));
    await this.audit.log(ctx, 'atur_aturan_jadwal', {
      type: 'wave',
      id: baru.id,
      old: { terpisah: !!baru.scheduleRules, ...lama },
      new: { terpisah: input.terpisah, ...aturanDari({ scheduleRules: aturan }) },
    });
    return this.baca(ctx);
  }

  // ================================================================ jadwalkan

  async jadwalkan(ctx: UserCtx, input: JadwalInput) {
    const companyId = ctx.companyId!;
    const { lama, baru } = await this.pasangan(companyId);
    const now = new Date();
    const hariIni = wibDate(now);
    const fields: Record<string, string> = {};
    const startsAt = wibAt(input.startDate, input.startTime);
    const endsAt = wibAt(input.endDate, input.endTime);
    if (isNaN(startsAt.getTime())) fields.startDate = 'Isi tanggal dibuka.';
    else if (input.startDate <= hariIni) fields.startDate = `Tanggal dibuka harus sesudah hari ini (${fmtTanggal(hariIni)}).`;
    if (isNaN(endsAt.getTime())) fields.endDate = 'Isi tanggal ditutup.';
    else if (!fields.startDate && endsAt <= startsAt) fields.endDate = 'Tanggal tutup harus sesudah tanggal dibuka.';
    else if (!fields.startDate && daysBetween(input.startDate, input.endDate) + 1 > 60) fields.endDate = 'Rentang pengumpulan paling lama 60 hari.';
    if (!baru) {
      if (lama.status !== 'closed') throw conflict('gelombang_belum_ditutup', 'Ukur ulang bisa dijadwalkan setelah pengumpulan gelombang sebelumnya ditutup.');
      fields.kuesioner = `Salin kuesioner ${this.teksGelombangLama(lama)} dulu.`;
    }
    if (Object.keys(fields).length) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields });
    const w = baru!;
    if (w.status !== 'draft') {
      throw conflict(
        'wave_locked',
        w.status === 'scheduled'
          ? 'Ukur ulang sudah dijadwalkan. Ubah atau hapus jadwalnya dari Jadwal & akses.'
          : 'Ukur ulang sudah berjalan. Ubah tanggal tutup dari Jadwal & akses.',
      );
    }
    const lamaJadwal = this.jadwalDari(w);
    const adaPengingat = (await this.pengingatGelombang(companyId, w.id)).length > 0;
    const sama =
      adaPengingat && lamaJadwal && lamaJadwal.startDate === input.startDate && lamaJadwal.startTime === input.startTime && lamaJadwal.endDate === input.endDate && lamaJadwal.endTime === input.endTime;
    if (sama) return this.baca(ctx);

    const nama = `${lama.name} · ukur ulang ${fmtBulan(input.startDate)}`;
    const tgl = tanggalPengingat(input.startDate);
    await this.db.transaction(async (tx) => {
      await tx.update(waves).set({ startsAt, endsAt, scheduleSavedAt: now, name: nama }).where(eq(waves.id, w.id));
      const ada = await tx.select().from(remeasureReminders).where(and(eq(remeasureReminders.companyId, companyId), eq(remeasureReminders.waveId, w.id)));
      for (const t of tgl) {
        const sendAt = wibAt(t.kirim, JAM_PENGINGAT);
        const status = sendAt <= now ? ('lewat' as const) : ('terjadwal' as const);
        const r = ada.find((x) => x.kind === t.jenis);
        if (!r) {
          await tx.insert(remeasureReminders).values({ companyId, waveId: w.id, kind: t.jenis, sendOn: t.kirim, sendAt, status, createdBy: ctx.userId });
        } else if (r.status !== 'terkirim' && r.status !== 'gagal_sebagian') {
          await tx.update(remeasureReminders).set({ sendOn: t.kirim, sendAt, status, sentAt: null }).where(eq(remeasureReminders.id, r.id));
        }
      }
    });
    await this.audit.log(ctx, 'jadwalkan_ukur_ulang', {
      type: 'wave',
      id: w.id,
      old: lamaJadwal && adaPengingat ? { mulai: lamaJadwal.startDate, jamMulai: lamaJadwal.startTime, tutup: lamaJadwal.endDate, jamTutup: lamaJadwal.endTime } : null,
      new: {
        gelombangSebelumnya: lama.id,
        mulai: input.startDate,
        jamMulai: input.startTime,
        tutup: input.endDate,
        jamTutup: input.endTime,
        pengingat: tgl.map((t) => ({ jenis: INFO_JENIS[t.jenis].label, tanggal: t.kirim, status: wibAt(t.kirim, JAM_PENGINGAT) <= now ? 'lewat' : 'terjadwal' })),
      },
    });
    // Email ringkas ke penerima pengingat: ukur ulang dijadwalkan (atau jadwalnya berubah).
    const dasar = await this.dasarTeks(companyId, lama, input);
    for (const p of await this.penerima(companyId)) {
      await this.kirimSatu(companyId, w.id, 'jadwal_ukur_ulang', w.id, p, isiPemberitahuanJadwal(p.peran, dasar, adaPengingat), dasar.perusahaan, null);
    }
    return this.baca(ctx);
  }

  // ================================================================ kirim

  /**
   * Kirim satu email dengan sampai 3 percobaan, lalu catat di notice_deliveries (satu baris per penerima per kiriman).
   * `ada` = baris lama (kirim ulang) yang diperbarui, bukan baris baru.
   */
  private async kirimSatu(
    companyId: string,
    waveId: string,
    kind: string,
    refId: string,
    p: Penerima,
    isi: IsiEmail,
    perusahaan: string,
    ada: { id: string; attempts: number } | null,
  ) {
    const email = susunEmail(p.nama, perusahaan, isi, config.appUrl, esc);
    let coba = 0;
    let gagal = true;
    let outboxId: string | null = null;
    let galat: string | null = null;
    while (coba < MAKS_COBA && gagal) {
      coba++;
      try {
        const r = await this.mail.send({ companyId, to: p.email, subject: email.subjek, text: email.text, html: email.html });
        outboxId = r.id;
        gagal = r.failed;
        if (gagal) galat = 'Email ditolak server penerima';
      } catch (e) {
        galat = String((e as Error)?.message ?? e).slice(0, 200) || 'Email gagal dikirim';
      }
    }
    const nilai = {
      status: gagal ? ('gagal' as const) : ('terkirim' as const),
      email: p.email,
      lastError: gagal ? galat : null,
      outboxId,
      sentAt: new Date(),
    };
    if (ada) {
      await this.db.update(noticeDeliveries).set({ ...nilai, attempts: ada.attempts + coba }).where(eq(noticeDeliveries.id, ada.id));
    } else {
      await this.db.insert(noticeDeliveries).values({ companyId, waveId, kind, refId, userId: p.userId, role: p.peran, attempts: coba, ...nilai });
    }
    return !gagal;
  }

  /** Kirim satu pengingat ke semua penerima yang belum menerimanya. Mengembalikan jumlah terkirim dan gagal. */
  private async kirimPengingat(r: Reminder, w: Wave, lama: Wave) {
    const companyId = r.companyId;
    const j = this.jadwalDari(w)!;
    const dasar = await this.dasarTeks(companyId, lama, j);
    const sudah = await this.db
      .select({ id: noticeDeliveries.id, userId: noticeDeliveries.userId, role: noticeDeliveries.role, status: noticeDeliveries.status, attempts: noticeDeliveries.attempts })
      .from(noticeDeliveries)
      .where(and(eq(noticeDeliveries.companyId, companyId), eq(noticeDeliveries.refId, r.id)));
    const penerima = await this.penerima(companyId);
    const gagal: Penerima[] = [];
    let terkirim = 0;
    for (const p of penerima) {
      const d = sudah.find((s) => s.userId === p.userId && s.role === p.peran);
      if (d?.status === 'terkirim') {
        terkirim++;
        continue;
      }
      const ok = await this.kirimSatu(companyId, w.id, INFO_JENIS[r.kind].kirim, r.id, p, isiPengingat(r.kind, p.peran, dasar), dasar.perusahaan, d ? { id: d.id, attempts: d.attempts } : null);
      if (ok) terkirim++;
      else gagal.push(p);
    }
    return { terkirim, gagal, penerima, dasar };
  }

  /** Beri tahu admin perusahaan bahwa pengingat gagal terkirim (setelah 3 percobaan). */
  private async beriTahuGagal(companyId: string, r: Reminder, gagal: Penerima[], penerima: Penerima[], perusahaan: string) {
    const isi = isiPengingatGagal(INFO_JENIS[r.kind].label, r.sendOn, gagal.map((g) => ({ nama: g.nama, peran: LABEL_PERAN[g.peran] })));
    const gagalId = new Set(gagal.map((g) => g.userId));
    const admin = penerima.filter((p) => p.peran === 'company_admin' && !gagalId.has(p.userId));
    for (const a of admin) {
      const e = susunEmail(a.nama, perusahaan, isi, config.appUrl, esc);
      await this.mail.send({ companyId, to: a.email, subject: e.subjek, text: e.text, html: e.html }).catch(() => null);
    }
  }

  /**
   * Job harian (dipanggil cron pengingat 09.00 WIB). Idempoten: baris diklaim lewat `sent_at` dan setiap penerima yang sudah
   * terkirim dilewati, jadi pemanggilan kedua di hari yang sama tidak mengirim ulang.
   */
  async cron(now = new Date()) {
    const hariIni = wibDate(now);
    // Jadwal mungkin diubah di A4 Jadwal & akses setelah pengingat dibuat: selaraskan dulu semua gelombang yang masih menunggu.
    const menunggu = await this.db
      .selectDistinct({ waveId: remeasureReminders.waveId })
      .from(remeasureReminders)
      .where(inArray(remeasureReminders.status, ['terjadwal', 'lewat']));
    if (menunggu.length) {
      const ws = await this.db.select().from(waves).where(inArray(waves.id, menunggu.map((m) => m.waveId)));
      for (const w of ws) await this.selaraskan(w, now);
    }
    const jatuhTempo = await this.db
      .select()
      .from(remeasureReminders)
      .where(and(eq(remeasureReminders.status, 'terjadwal'), lte(remeasureReminders.sendAt, now)))
      .orderBy(asc(remeasureReminders.sendAt))
      .limit(200);
    const hasil = { dikirim: 0, gagal: 0, lewat: 0, batal: 0 };
    for (const r0 of jatuhTempo) {
      const [w] = await this.db.select().from(waves).where(and(eq(waves.id, r0.waveId), eq(waves.companyId, r0.companyId))).limit(1);
      if (!w || w.status === 'cancelled' || !w.previousWaveId) {
        await this.db.update(remeasureReminders).set({ status: 'batal' }).where(eq(remeasureReminders.id, r0.id));
        hasil.batal++;
        continue;
      }
      const [r] = await this.db.select().from(remeasureReminders).where(eq(remeasureReminders.id, r0.id)).limit(1);
      if (!r || r.status !== 'terjadwal' || r.sendAt > now) continue;
      if (hariIni > addDays(r.sendOn, BATAS_TERLAMBAT_HARI)) {
        await this.db.update(remeasureReminders).set({ status: 'lewat' }).where(eq(remeasureReminders.id, r.id));
        hasil.lewat++;
        continue;
      }
      // Klaim baris agar pemanggilan bersamaan tidak mengirim dua kali.
      const klaim = await this.db
        .update(remeasureReminders)
        .set({ sentAt: now })
        .where(
          and(
            eq(remeasureReminders.id, r.id),
            eq(remeasureReminders.status, 'terjadwal'),
            or(isNull(remeasureReminders.sentAt), lte(remeasureReminders.sentAt, new Date(now.getTime() - KLAIM_MACET_MS))),
          ),
        )
        .returning({ id: remeasureReminders.id });
      if (!klaim.length) continue;
      const lama = await this.waves.byId(w.companyId, w.previousWaveId);
      const k = await this.kirimPengingat(r, w, lama);
      await this.db
        .update(remeasureReminders)
        .set({ status: k.gagal.length ? 'gagal_sebagian' : 'terkirim', sentAt: now })
        .where(eq(remeasureReminders.id, r.id));
      await this.audit.log(null, 'kirim_pengingat_ukur_ulang', {
        companyId: r.companyId,
        actorLabel: 'Sistem',
        type: 'remeasure_reminder',
        id: r.id,
        new: { jenis: INFO_JENIS[r.kind].label, tanggal: r.sendOn, penerima: k.penerima.length, terkirim: k.terkirim, gagal: k.gagal.length },
      });
      if (k.gagal.length) {
        await this.audit.log(null, 'pengingat_gagal', {
          companyId: r.companyId,
          actorLabel: 'Sistem',
          type: 'remeasure_reminder',
          id: r.id,
          new: { jenis: INFO_JENIS[r.kind].label, gagal: k.gagal.map((g) => `${g.nama} · ${LABEL_PERAN[g.peran]}`), percobaan: MAKS_COBA },
        });
        await this.beriTahuGagal(r.companyId, r, k.gagal, k.penerima, k.dasar.perusahaan);
        hasil.gagal++;
      } else hasil.dikirim++;
    }
    return hasil;
  }

  // ================================================================ kirim ulang

  async kirimUlang(ctx: UserCtx, reminderId: string) {
    const companyId = ctx.companyId!;
    const [r] = await this.db
      .select()
      .from(remeasureReminders)
      .where(and(eq(remeasureReminders.id, reminderId), eq(remeasureReminders.companyId, companyId)))
      .limit(1);
    if (!r) throw notFound('Pengingat tidak ditemukan.');
    const gagal = await this.db
      .select({ id: noticeDeliveries.id, userId: noticeDeliveries.userId, role: noticeDeliveries.role, attempts: noticeDeliveries.attempts })
      .from(noticeDeliveries)
      .where(and(eq(noticeDeliveries.companyId, companyId), eq(noticeDeliveries.refId, r.id), eq(noticeDeliveries.status, 'gagal')));
    if (!gagal.length) throw conflict('tidak_ada_gagal', 'Tidak ada pengingat yang gagal terkirim.');
    const [w] = await this.db.select().from(waves).where(and(eq(waves.id, r.waveId), eq(waves.companyId, companyId))).limit(1);
    if (!w?.previousWaveId || !w.startsAt) throw conflict('jadwal_tidak_ada', 'Jadwal ukur ulang tidak ditemukan.');
    const lama = await this.waves.byId(companyId, w.previousWaveId);
    const dasar = await this.dasarTeks(companyId, lama, this.jadwalDari(w)!);
    // Alamat email terbaru dari akun (mungkin sudah diperbaiki di Pengguna & peran).
    const akun = await this.db
      .select({ id: users.id, nama: users.name, email: users.email })
      .from(users)
      .where(inArray(users.id, gagal.map((g) => g.userId).filter((x): x is string => !!x)));
    let ok = 0;
    const masihGagal: string[] = [];
    for (const g of gagal) {
      const a = akun.find((x) => x.id === g.userId);
      if (!a || !g.role) continue;
      const p: Penerima = { userId: a.id, nama: a.nama, email: a.email, peran: g.role as PeranPenerima, unitId: null };
      const berhasil = await this.kirimSatu(companyId, w.id, INFO_JENIS[r.kind].kirim, r.id, p, isiPengingat(r.kind, p.peran, dasar), dasar.perusahaan, { id: g.id, attempts: g.attempts });
      if (berhasil) ok++;
      else masihGagal.push(`${a.nama} · ${LABEL_PERAN[p.peran]}`);
    }
    if (!masihGagal.length) await this.db.update(remeasureReminders).set({ status: 'terkirim' }).where(eq(remeasureReminders.id, r.id));
    await this.audit.log(ctx, 'kirim_ulang_pengingat', {
      type: 'remeasure_reminder',
      id: r.id,
      old: { jenis: INFO_JENIS[r.kind].label, gagal: gagal.length },
      new: { terkirim: ok, masihGagal },
    });
    if (masihGagal.length) {
      throw new AppError(HttpStatus.BAD_GATEWAY, 'kirim_ulang_gagal', `Pengingat masih gagal terkirim ke ${masihGagal.length} orang. Periksa alamat email di Pengguna & peran, lalu coba lagi.`);
    }
    return { terkirim: ok, ...(await this.baca(ctx)) };
  }

  // ================================================================ pratinjau email

  async pratinjau(ctx: UserCtx, q: { waktu: JenisPengingat; peran: PeranPenerima } & Partial<JadwalInput>) {
    const companyId = ctx.companyId!;
    const { lama, baru } = await this.pasangan(companyId);
    const j: JadwalInput | null =
      q.startDate && q.startTime && q.endDate && q.endTime
        ? { startDate: q.startDate, startTime: q.startTime, endDate: q.endDate, endTime: q.endTime }
        : baru
          ? this.jadwalDari(baru)
          : null;
    if (!j) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { startDate: 'Isi tanggal dibuka.' } });
    const dasar = await this.dasarTeks(companyId, lama, j);
    const isi = isiPengingat(q.waktu, q.peran, dasar);
    const contoh = (await this.penerima(companyId)).find((p) => p.peran === q.peran);
    const tgl = tanggalPengingat(j.startDate).find((t) => t.jenis === q.waktu)!;
    return {
      waktu: q.waktu,
      label: INFO_JENIS[q.waktu].label,
      tanggal: tgl.kirim,
      jatuh: tgl.jatuh,
      digeser: tgl.digeser,
      subjek: isi.subjek,
      sapaan: `Halo ${contoh?.nama.split(/\s+/)[0] ?? LABEL_PERAN[q.peran]}`,
      paragraf: isi.paragraf,
      tautan: isi.tautan ? { label: isi.tautan.label, url: isi.tautan.path } : null,
      penutup: `Anda menerima email ini sebagai ${isi.peranLabel.toLowerCase()} ${dasar.perusahaan} di Capture Network.`,
      peranLabel: isi.peranLabel,
    };
  }
}
