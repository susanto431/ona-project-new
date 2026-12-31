import { SusulanService } from './susulan.service';
import { AnalisisOtomatisService, KALIMAT_ANALISIS_OTOMATIS } from '../analisis/analisis-otomatis.service';
import { Inject, Injectable } from '@nestjs/common';
import { langkahDasar } from '../../common/jenis';
import * as bcrypt from 'bcryptjs';
import { and, asc, desc, eq, gte, inArray, isNull, ne, notInArray, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { DB, type Db } from '../../common/db.module';
import {
  declineReasons,
  auditLogs,
  dispatches,
  employees,
  respondentAccounts,
  respondents,
  units,
  userRoles,
  users,
  waveDailyProgress,
  waveExclusions,
  waves,
} from '../../db/schema';
import { WaveService, effectiveStatus, type Wave } from '../../common/wave.service';
import { NotifyService, type SendResult } from '../../common/notify.service';
import { AccessService } from '../../common/access.service';
import { AuditService } from '../../common/audit.service';
import { MailService } from '../../common/mail.service';
import { SessionService } from '../../common/auth/session.service';
import { AuthService } from '../auth/auth.service';
import { PerubahanAksesService } from '../../common/perubahan-akses.service';
import type { UserCtx } from '../../common/auth/context';
import { badRequest, conflict, notFound } from '../../common/errors';
import { randomPassword } from '../../common/crypto';
import { addDays, daysBetween, wibAt, wibDate } from '../../common/time';
import { config } from '../../config';
import { MIN_ALASAN, isReminderDay, isWeekend, maskPhone, nextReminder, normalizePhone, pct0, pct1, perlu, phoneDigits, target, tingkat } from './hitung';

type Status = 'not_started' | 'partial' | 'complete' | 'declined';
type Channel = 'email' | 'whatsapp' | 'account';

export const fmtTutup = (d: Date | null) =>
  d
    ? `${new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' }).format(d)} pukul ${new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hour12: false }).format(d).replace(':', '.')} WIB`
    : '';

export type Penerima = { id: string; nama: string; kanal: Channel; username?: string | null };

@Injectable()
export class PemantauanService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly waves: WaveService,
    private readonly notify: NotifyService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly sessions: SessionService,
    private readonly auth: AuthService,
    private readonly akses: PerubahanAksesService,
    private readonly susulan: SusulanService,
    private readonly otomatis: AnalisisOtomatisService,
  ) {}

  // ---------------------------------------------------------------- bantuan umum

  /** Gelombang aktif perusahaan sesi. */
  wave(companyId: string) {
    return this.waves.current(companyId);
  }

  private assertRunning(w: Wave) {
    if (w.status !== 'running') {
      throw conflict(
        'wave_not_running',
        w.status === 'closed' ? 'Pengumpulan sudah ditutup. Tidak ada pengiriman lagi.' : 'Pengumpulan belum berjalan.',
      );
    }
  }

  /** Hitungan per status × kanal × divisi untuk satu gelombang. */
  private async counts(companyId: string, waveId: string) {
    return (await this.db
      .select({
        status: respondents.status,
        channel: respondents.channel,
        divisionId: employees.divisionId,
        n: sql<number>`count(*)::int`,
      })
      .from(respondents)
      .innerJoin(employees, eq(employees.id, respondents.employeeId))
      .where(and(eq(respondents.companyId, companyId), eq(respondents.waveId, waveId)))
      .groupBy(respondents.status, respondents.channel, employees.divisionId)) as { status: Status; channel: Channel; divisionId: string | null; n: number }[];
  }

  /** Divisi perusahaan + nama kepala divisi. */
  private async divisions(companyId: string) {
    const head = alias(employees, 'head');
    return this.db
      .select({ id: units.id, name: units.name, headName: head.name })
      .from(units)
      .leftJoin(head, eq(head.id, units.headEmployeeId))
      .where(and(eq(units.companyId, companyId), eq(units.kind, 'division')))
      .orderBy(asc(units.createdAt), asc(units.name));
  }

  async analysts(companyId: string) {
    const now = new Date();
    const rows = await this.db
      .select({ name: users.name, email: users.email, expiresAt: userRoles.expiresAt })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(and(eq(userRoles.companyId, companyId), eq(userRoles.role, 'analyst'), isNull(userRoles.deactivatedAt), eq(users.isActive, true)));
    return rows.filter((r) => !r.expiresAt || r.expiresAt > now);
  }

  // ---------------------------------------------------------------- C1 ringkasan

  async ringkasan(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const w = await this.wave(companyId);
    const company = await this.waves.company(companyId);
    const now = new Date();
    const today = wibDate(now);
    const rows = await this.counts(companyId, w.id);
    const divs = await this.divisions(companyId);

    const sum = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).reduce((a, r) => a + r.n, 0);
    const invited = sum((r) => r.status !== 'declined');
    const selesai = sum((r) => r.status === 'complete');
    const sebagian = sum((r) => r.status === 'partial');
    const belumMulai = sum((r) => r.status === 'not_started');
    const tidakIkut = sum((r) => r.status === 'declined');
    const belumSelesai = sebagian + belumMulai;
    const [{ n: dikeluarkan }] = (await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(waveExclusions)
      .where(and(eq(waveExclusions.waveId, w.id), eq(waveExclusions.companyId, companyId)))) as { n: number }[];
    const persen = pct1(selesai, invited);

    // Per divisi (unit < 5 orang digabung "Lainnya")
    type Div = { id: string | null; ids: (string | null)[]; nama: string; kepala: string | null; diundang: number; selesai: number; sebagian: number; belumMulai: number };
    const per: Div[] = divs.map((d) => ({
      id: d.id,
      ids: [d.id],
      nama: d.name,
      kepala: d.headName ?? null,
      diundang: sum((r) => r.divisionId === d.id && r.status !== 'declined'),
      selesai: sum((r) => r.divisionId === d.id && r.status === 'complete'),
      sebagian: sum((r) => r.divisionId === d.id && r.status === 'partial'),
      belumMulai: sum((r) => r.divisionId === d.id && r.status === 'not_started'),
    }));
    const known = new Set(divs.map((d) => d.id));
    const lain: Div = {
      id: null,
      ids: [],
      nama: 'Lainnya',
      kepala: null,
      diundang: sum((r) => (!r.divisionId || !known.has(r.divisionId)) && r.status !== 'declined'),
      selesai: sum((r) => (!r.divisionId || !known.has(r.divisionId)) && r.status === 'complete'),
      sebagian: sum((r) => (!r.divisionId || !known.has(r.divisionId)) && r.status === 'partial'),
      belumMulai: sum((r) => (!r.divisionId || !known.has(r.divisionId)) && r.status === 'not_started'),
    };
    const shown: Div[] = [];
    for (const d of per) {
      if (d.diundang === 0) continue;
      if (d.diundang < 5) {
        lain.ids.push(d.id);
        lain.diundang += d.diundang;
        lain.selesai += d.selesai;
        lain.sebagian += d.sebagian;
        lain.belumMulai += d.belumMulai;
      } else shown.push(d);
    }
    if (lain.diundang > 0) shown.push(lain);
    const inGroup = (d: Div, divisionId: string | null) => (d.id === null ? !divisionId || !known.has(divisionId) || d.ids.includes(divisionId) : divisionId === d.id);
    const perDivisi = shown.map(({ ids: _ids, ...d }) => {
      const p = pct1(d.selesai, d.diundang);
      const kurang = perlu(d.diundang, d.selesai, w.thresholdUnit);
      const g = { ...d, ids: _ids } as Div;
      const kb = (c: Channel) => sum((r) => inGroup(g, r.divisionId) && r.channel === c && (r.status === 'partial' || r.status === 'not_started'));
      return {
        ...d,
        kanalBelumSelesai: { email: kb('email'), whatsapp: kb('whatsapp'), akun: kb('account') },
        digabung: d.id === null,
        belumSelesai: d.sebagian + d.belumMulai,
        persen: pct0(d.selesai, d.diundang),
        persenTepat: p,
        tercapai: kurang === 0,
        perlu: kurang,
        tingkat: tingkat(p, w.thresholdUnit),
      };
    });
    const divBawah = perDivisi.filter((d) => !d.tercapai);
    const totalKurang = perlu(invited, selesai, w.thresholdTotal);

    // Jadwal
    const startDay = w.startsAt ? wibDate(w.startsAt) : null;
    const endDay = w.endsAt ? wibDate(w.endsAt) : null;
    const lastDay = w.status === 'closed' && w.closedAt ? wibDate(w.closedAt) : today;
    const totalHari = startDay && endDay ? daysBetween(startDay, endDay) + 1 : null;
    const hariKe = startDay && totalHari ? Math.min(totalHari, Math.max(0, daysBetween(startDay, lastDay) + 1)) : null;
    const sisaHari = endDay && w.status === 'running' ? Math.max(0, daysBetween(today, endDay)) : 0;

    // Progres harian (tabel harian + hari ini dihitung langsung)
    const prog = await this.db
      .select()
      .from(waveDailyProgress)
      .where(and(eq(waveDailyProgress.waveId, w.id), eq(waveDailyProgress.companyId, companyId)))
      .orderBy(asc(waveDailyProgress.day));
    const harian = prog
      .filter((p) => !(w.status === 'running' && p.day >= today))
      .map((p) => ({ hari: p.day, persen: pct1(p.complete, p.invited), selesai: p.complete, diundang: p.invited, akhirPekan: isWeekend(p.day), hariIni: false }));
    if (w.status === 'running') harian.push({ hari: today, persen, selesai, diundang: invited, akhirPekan: isWeekend(today), hariIni: true });

    // Kanal yang belum selesai
    const kanal = (c: Channel) => sum((r) => r.channel === c && (r.status === 'partial' || r.status === 'not_started'));

    // Antrean WhatsApp hari ini (sumber yang sama dengan daftar antrean)
    const aq = await this.antreanHariIni(companyId, w.id);

    // Kiriman email pengingat terakhir (otomatis maupun manual)
    const [emailAkhir] = await this.db
      .select({ waktu: dispatches.createdAt, mode: dispatches.mode })
      .from(dispatches)
      .where(and(eq(dispatches.companyId, companyId), eq(dispatches.waveId, w.id), eq(dispatches.channel, 'email'), eq(dispatches.kind, 'reminder')))
      .orderBy(desc(dispatches.createdAt))
      .limit(1);

    // Email otomatis terakhir
    let otomatisTerakhir: { waktu: Date; email: number } | null = null;
    if (w.lastReminderRunAt) {
      const d = wibDate(w.lastReminderRunAt);
      const [{ n }] = (await this.db
        .select({ n: sql<number>`count(*)::int` })
        .from(dispatches)
        .where(
          and(
            eq(dispatches.waveId, w.id),
            eq(dispatches.kind, 'reminder'),
            eq(dispatches.channel, 'email'),
            eq(dispatches.mode, 'auto'),
            gte(dispatches.createdAt, wibAt(d, '00:00')),
            sql`${dispatches.createdAt} < ${wibAt(addDays(d, 1), '00:00')}`,
          ),
        )) as { n: number }[];
      otomatisTerakhir = { waktu: w.lastReminderRunAt, email: n };
    }

    // Perlu dicek: WhatsApp belum pernah dibuka walau sudah ≥ 3 kali ditandai terkirim
    const cek = (await this.db
      .select({
        id: respondents.id,
        nama: employees.name,
        kali: sql<number>`count(${dispatches.id})::int`,
        sejak: sql<string>`min(${dispatches.sentAt})`,
      })
      .from(respondents)
      .innerJoin(employees, eq(employees.id, respondents.employeeId))
      .innerJoin(dispatches, and(eq(dispatches.respondentId, respondents.id), eq(dispatches.status, 'marked_sent')))
      .where(
        and(
          eq(respondents.companyId, companyId),
          eq(respondents.waveId, w.id),
          eq(respondents.channel, 'whatsapp'),
          isNull(respondents.lastOpenedAt),
          inArray(respondents.status, ['not_started', 'partial']),
        ),
      )
      .groupBy(respondents.id, employees.name)
      .having(sql`count(${dispatches.id}) >= 3`)
      .orderBy(desc(sql`count(${dispatches.id})`))) as { id: string; nama: string; kali: number; sejak: string }[];

    const bagianBawah = [totalKurang > 0 ? 'total' : null, divBawah.length ? `${divBawah.length} divisi` : null].filter(Boolean).join(' dan ');
    const kesiapan =
      w.status === 'closed'
        ? bagianBawah
          ? `Untuk tim analis: siap dianalisis dengan catatan, karena ${bagianBawah} di bawah ambang. Hasil bagian itu bisa kurang mewakili.`
          : 'Untuk tim analis: siap dianalisis. Total dan semua divisi mencapai ambang.'
        : bagianBawah
          ? `Untuk tim analis: belum siap dianalisis, karena ${bagianBawah} masih di bawah ambang.`
          : 'Untuk tim analis: siap dianalisis, karena total dan semua divisi sudah mencapai ambang.';

    return {
      gelombang: {
        id: w.id,
        nama: w.name,
        status: w.status,
        mulai: w.startsAt,
        tutup: w.endsAt,
        ditutupPada: w.closedAt,
        catatanTutup: w.closeNote,
        hariKe,
        totalHari,
        sisaHari,
        dataPer: now,
      },
      perusahaan: company.name,
      bisaKirim: ctx.role === 'company_admin',
      angka: { pegawai: invited + tidakIkut + dikeluarkan, dikeluarkan, tidakIkut, diundang: invited, selesai, sebagian, belumMulai, belumSelesai, persen },
      ambang: {
        total: w.thresholdTotal,
        unit: w.thresholdUnit,
        targetTotal: target(invited, w.thresholdTotal),
        perlu: totalKurang,
        tingkat: tingkat(persen, w.thresholdTotal),
        divisiDiBawah: divBawah.map((d) => d.nama),
      },
      kesiapan,
      perDivisi,
      harian,
      kanalBelumSelesai: { email: kanal('email'), whatsapp: kanal('whatsapp'), akun: kanal('account') },
      antreanWa: {
        total: aq.orang,
        ditandai: aq.ditandai,
        belum: aq.antre,
        belumAntre: Math.max(0, aq.orang - aq.ditandai - aq.antre),
        hariPengingat: isReminderDay(w.reminderDays, today),
        akhirPekan: isWeekend(today),
        pengingatTerakhir: w.lastReminderRunAt,
      },
      emailTerakhir: emailAkhir ? { waktu: emailAkhir.waktu, mode: emailAkhir.mode as 'auto' | 'manual' } : null,
      otomatis: {
        aktif: w.remindersEnabled,
        jam: w.reminderTime,
        hari: w.reminderDays,
        terakhir: otomatisTerakhir,
        berikutnya: nextReminder(w, w.status),
      },
      perluDicek: cek.map((c) => ({ id: c.id, nama: c.nama, kali: c.kali, sejak: c.sejak ? new Date(c.sejak) : null })),
      pesanUmum: this.pesanUmum(company, w.endsAt, ctx.userName),
      analis: (await this.analysts(companyId)).map((x) => x.name),
      alasanTidakIkut: ctx.role === 'analyst' ? await this.alasanTidakIkut(companyId, w.id, w.status) : null,
    };
  }

  /**
   * US-62: hanya tim analis membaca alasan tidak ikut, tanpa nama dan tanpa urutan waktu
   * (diurutkan per kategori lalu isi, agar tidak bisa dicocokkan dengan riwayat). Admin hanya melihat jumlah.
   * Rincian baru dibuka setelah pengumpulan DITUTUP: selama berjalan, membandingkan dua tampilan/unduhan
   * bisa menunjukkan alasan siapa yang baru masuk (keputusan pemilik produk, 28 Des 2026).
   */
  private async alasanTidakIkut(companyId: string, waveId: string, statusGelombang: string) {
    const rows = await this.db
      .select({ kategori: declineReasons.category, isi: declineReasons.reason })
      .from(declineReasons)
      .where(and(eq(declineReasons.companyId, companyId), eq(declineReasons.waveId, waveId)));
    const URUT = ['masa_kerja_singkat', 'cuti_panjang', 'lainnya'];
    const perKategori = Object.fromEntries(URUT.map((k) => [k, rows.filter((r) => r.kategori === k).length])) as Record<'masa_kerja_singkat' | 'cuti_panjang' | 'lainnya', number>;
    const isian = rows
      .filter((r) => r.isi)
      .map((r) => ({ kategori: r.kategori as 'masa_kerja_singkat' | 'lainnya', isi: r.isi! }))
      .sort((a, b) => URUT.indexOf(a.kategori) - URUT.indexOf(b.kategori) || a.isi.localeCompare(b.isi, 'id'));
    // Kurang dari MIN_ALASAN orang: rincian ditahan (bisa dicocokkan dengan daftar dengan identitas peserta berstatus "Tidak ikut").
    if (rows.length < MIN_ALASAN) return { total: rows.length, ditahan: rows.length > 0, sebab: rows.length > 0 ? ('jumlah' as const) : null, minimal: MIN_ALASAN, perKategori: null, isian: [] };
    if (statusGelombang !== 'closed') return { total: rows.length, ditahan: true, sebab: 'berjalan' as const, minimal: MIN_ALASAN, perKategori: null, isian: [] };
    return { total: rows.length, ditahan: false, sebab: null, minimal: MIN_ALASAN, perKategori, isian };
  }

  /** Pratinjau teks email & WhatsApp yang benar-benar dikirim (sumber: NotifyService). Tautan disamarkan. */
  async pratinjau(ctx: UserCtx, q: { jenis: 'invitation' | 'reminder' | 'reissue'; catatan?: string; contoh?: string }) {
    const companyId = ctx.companyId!;
    const w = await this.wave(companyId);
    const company = await this.waves.company(companyId);
    let nama = '[nama]';
    if (q.contoh) {
      const [r] = await this.db
        .select({ nama: employees.name, status: respondents.status })
        .from(respondents)
        .innerJoin(employees, eq(employees.id, respondents.employeeId))
        .where(and(eq(respondents.id, q.contoh), eq(respondents.companyId, companyId)))
        .limit(1);
      if (r && r.status !== 'declined') nama = r.nama;
    }
    const link = 'https://…/r/••••';
    const note = q.catatan?.trim() || null;
    const p = { ...w, menit: (await this.waves.questionnaire(w.id))?.estimatedMinutes ?? null };
    const e = this.notify.emailText(q.jenis, nama, company.name, link, p, note);
    return { email: { subjek: e.subject, teks: e.text }, whatsapp: { teks: this.notify.waText(q.jenis, nama, company.name, link, p, note) } };
  }

  pesanUmum(company: { name: string; slug: string }, endsAt: Date | null, adminName: string) {
    return `Survei jaringan kerja ${company.name} dibuka sampai ${fmtTutup(endsAt)}. Bila Anda masuk dengan akun dan belum mengisi, masuk lewat ${config.appUrl}/isi/masuk?p=${company.slug}. Lupa kata sandi? Hubungi ${adminName}.`;
  }

  // ---------------------------------------------------------------- C1 per orang

  async orang(ctx: UserCtx, f: { q?: string; status?: string; divisi?: string; kanal?: string; halaman: number }) {
    const companyId = ctx.companyId!;
    const w = await this.wave(companyId);
    const dv = alias(units, 'dv');
    const dp = alias(units, 'dp');
    const conds: SQL[] = [eq(respondents.companyId, companyId), eq(respondents.waveId, w.id), ne(respondents.status, 'declined')];
    // US-64: HR manager yang ditambahkan sesudah survei dibuka tidak melihat peserta yang belum/tidak menyetujui.
    const sembunyi = ctx.role === 'hr_manager' ? [...(await this.akses.tersembunyi(companyId, w.id, 'hr_manager'))] : [];
    if (sembunyi.length) conds.push(notInArray(respondents.id, sembunyi));
    const q = f.q?.trim();
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      conds.push(or(sql`${employees.name} ilike ${like}`, sql`${employees.code} ilike ${like}`, sql`coalesce(${employees.alias}, '') ilike ${like}`)!);
    }
    if (f.status) conds.push(eq(respondents.status, f.status as Status));
    if (f.divisi) conds.push(eq(employees.divisionId, f.divisi));
    if (f.kanal) conds.push(eq(respondents.channel, f.kanal as Channel));
    const where = and(...conds);
    const per = 50;
    const halaman = Math.max(1, f.halaman);
    const [{ n: total }] = (await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(respondents)
      .innerJoin(employees, eq(employees.id, respondents.employeeId))
      .where(where)) as { n: number }[];
    const rows = await this.db
      .select({
        id: respondents.id,
        status: respondents.status,
        langkah: respondents.stepsDone,
        kanal: respondents.channel,
        dibukaTerakhir: respondents.lastOpenedAt,
        susulan: respondents.addedLateAt,
        selesaiPada: respondents.submittedAt,
        nama: employees.name,
        kode: employees.code,
        posisi: employees.position,
        cabang: employees.branch,
        divisiId: employees.divisionId,
        divisi: dv.name,
        departemen: dp.name,
      })
      .from(respondents)
      .innerJoin(employees, eq(employees.id, respondents.employeeId))
      .leftJoin(dv, eq(dv.id, employees.divisionId))
      .leftJoin(dp, eq(dp.id, employees.departmentId))
      .where(where)
      .orderBy(sql`case ${respondents.status} when 'not_started' then 0 when 'partial' then 1 else 2 end`, asc(employees.name))
      .limit(per)
      .offset((halaman - 1) * per);

    const ids = rows.map((r) => r.id);
    const ds = ids.length
      ? await this.db
          .select({ respondentId: dispatches.respondentId, kind: dispatches.kind, channel: dispatches.channel, status: dispatches.status, createdAt: dispatches.createdAt, sentAt: dispatches.sentAt })
          .from(dispatches)
          .where(and(eq(dispatches.companyId, companyId), inArray(dispatches.respondentId, ids)))
          .orderBy(desc(dispatches.createdAt))
      : [];
    const last = new Map<string, (typeof ds)[number]>();
    const sent = new Map<string, number>();
    for (const d of ds) {
      if (!last.has(d.respondentId)) last.set(d.respondentId, d);
      if (d.status === 'sent' || d.status === 'marked_sent') sent.set(d.respondentId, (sent.get(d.respondentId) ?? 0) + 1);
    }
    const langkahTotal = langkahDasar((await this.waves.questionnaire(w.id))?.items ?? []).length || 6;
    return {
      total,
      halaman,
      perHalaman: per,
      langkahTotal,
      disembunyikan: sembunyi.length,
      jumlahHalaman: Math.max(1, Math.ceil(total / per)),
      mulai: w.startsAt,
      baris: rows.map((r) => {
        const d = last.get(r.id);
        const kali = sent.get(r.id) ?? 0;
        return {
          ...r,
          divisi: r.divisi ?? 'Lainnya',
          departemen: r.departemen ?? null,
          pengingatTerakhir: d ? { jenis: d.kind, kanal: d.channel, status: d.status, waktu: d.sentAt ?? d.createdAt } : null,
          kaliTerkirim: kali,
          perluDicek: r.kanal === 'whatsapp' && !r.dibukaTerakhir && r.status !== 'complete' && kali >= 3,
        };
      }),
    };
  }

  // ---------------------------------------------------------------- C2 kirim pengingat

  async kirimPengingat(
    ctx: UserCtx,
    dto: { sasaran: 'semua' | 'divisi' | 'terpilih'; divisiId?: string; respondentIds?: string[]; catatan?: string; kirimEmail?: boolean },
  ) {
    const companyId = ctx.companyId!;
    const w = await this.wave(companyId);
    this.assertRunning(w);
    const conds: SQL[] = [eq(respondents.companyId, companyId), eq(respondents.waveId, w.id), inArray(respondents.status, ['not_started', 'partial'])];
    if (dto.sasaran === 'divisi') {
      if (!dto.divisiId) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { divisiId: 'Pilih divisi.' } });
      conds.push(eq(employees.divisionId, dto.divisiId));
    }
    if (dto.sasaran === 'terpilih') {
      if (!dto.respondentIds?.length) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { respondentIds: 'Centang minimal satu orang.' } });
      conds.push(inArray(respondents.id, dto.respondentIds));
    }
    const list = await this.db
      .select({ id: respondents.id, nama: employees.name, kanal: respondents.channel })
      .from(respondents)
      .innerJoin(employees, eq(employees.id, respondents.employeeId))
      .where(and(...conds))
      .orderBy(asc(employees.name));
    if (!list.length) throw conflict('no_recipients', 'Tidak ada orang yang perlu diingatkan. Semua yang dipilih sudah selesai.');
    const catatan = dto.catatan?.trim() || null;
    const hasil = await this.sendMany(list, 'reminder', ctx.userId, catatan, dto.kirimEmail !== false);
    await this.audit.log(ctx, 'kirim_pengingat', {
      type: 'wave',
      id: w.id,
      new: { sasaran: dto.sasaran, divisiId: dto.divisiId ?? null, jumlah: list.length, email: hasil.email, whatsapp: hasil.whatsapp, akun: hasil.akun.length, catatan },
    });
    const company = await this.waves.company(companyId);
    return { jumlah: list.length, ...hasil, pesanUmum: this.pesanUmum(company, w.endsAt, ctx.userName) };
  }

  /** Kirim ke banyak orang: email terkirim, WhatsApp masuk antrean, akun dikembalikan untuk dibagikan langsung. */
  async sendMany(
    list: { id: string; nama: string; kanal: Channel }[],
    kind: 'reminder' | 'invitation',
    actorUserId: string | null,
    note: string | null,
    email = true,
    opts: { emailSejak?: Date } = {},
  ) {
    const out = {
      email: 0,
      /** Email yang ditolak penyedia email (mis. kuota habis): tercatat gagal, tidak dihitung terkirim. */
      emailGagal: 0,
      emailDilewati: 0,
      emailBaruSaja: 0,
      whatsapp: 0,
      whatsappSudahHariIni: 0,
      akun: [] as { id: string; nama: string; username: string | null }[],
    };
    const ids = list.map((p) => p.id);
    // Kanon: yang sudah diingatkan manual lewat WhatsApp hari ini tidak diantrekan ulang.
    const waSudah = new Set<string>();
    const waIds = list.filter((p) => p.kanal === 'whatsapp').map((p) => p.id);
    if (waIds.length) {
      const rows = await this.db
        .select({ rid: dispatches.respondentId })
        .from(dispatches)
        .where(
          and(
            inArray(dispatches.respondentId, waIds),
            eq(dispatches.channel, 'whatsapp'),
            eq(dispatches.status, 'marked_sent'),
            gte(dispatches.sentAt, wibAt(wibDate(new Date()), '00:00')),
          ),
        );
      for (const r of rows) waSudah.add(r.rid);
    }
    // Email yang baru saja terkirim (mis. pengingat lalu perpanjang dalam 2 jam): jangan kirim lagi.
    const emailBaru = new Set<string>();
    if (opts.emailSejak && ids.length) {
      const rows = await this.db
        .select({ rid: dispatches.respondentId })
        .from(dispatches)
        .where(and(inArray(dispatches.respondentId, ids), eq(dispatches.channel, 'email'), gte(dispatches.createdAt, opts.emailSejak)));
      for (const r of rows) emailBaru.add(r.rid);
    }
    for (const p of list) {
      if (p.kanal === 'email' && !email) {
        out.emailDilewati++;
        continue;
      }
      if (p.kanal === 'email' && emailBaru.has(p.id)) {
        out.emailBaruSaja++;
        continue;
      }
      if (p.kanal === 'whatsapp' && waSudah.has(p.id)) {
        out.whatsappSudahHariIni++;
        continue;
      }
      let r: SendResult;
      try {
        r = await this.notify.send(p.id, kind, actorUserId, note);
      } catch {
        continue;
      }
      if (r.status === 'email_failed') out.emailGagal++;
      else if (r.channel === 'email') out.email++;
      else if (r.channel === 'whatsapp') out.whatsapp++;
      else out.akun.push({ id: p.id, nama: p.nama, username: (await this.notify.accountOf(p.id))?.username ?? null });
    }
    return out;
  }

  async aturOtomatis(ctx: UserCtx, dto: { aktif: boolean; jam?: string; hari?: number[] }) {
    const companyId = ctx.companyId!;
    const w = await this.wave(companyId);
    if (w.status === 'closed' || w.status === 'cancelled') throw conflict('wave_closed', 'Pengumpulan sudah ditutup.');
    const patch = { remindersEnabled: dto.aktif, reminderTime: dto.jam ?? w.reminderTime, reminderDays: dto.hari ?? w.reminderDays };
    await this.db.update(waves).set(patch).where(and(eq(waves.id, w.id), eq(waves.companyId, companyId)));
    await this.audit.log(ctx, 'ubah_pengingat_otomatis', {
      type: 'wave',
      id: w.id,
      old: { aktif: w.remindersEnabled, jam: w.reminderTime, hari: w.reminderDays },
      new: { aktif: patch.remindersEnabled, jam: patch.reminderTime, hari: patch.reminderDays },
    });
    return { aktif: patch.remindersEnabled, jam: patch.reminderTime, hari: patch.reminderDays, berikutnya: nextReminder({ ...w, ...patch }, w.status) };
  }

  // ---------------------------------------------------------------- antrean WhatsApp

  /**
   * Antrean WhatsApp hari ini, satu sumber untuk kartu "Pengingat hari ini", modal Ingatkan, dan daftar antrean.
   * Hanya orang dengan cara masuk WhatsApp yang belum selesai; satu baris per orang (yang masih antre didahulukan).
   */
  private async antreanHariIni(companyId: string, waveId: string) {
    const today = wibDate(new Date());
    const dv = alias(units, 'dv');
    const belum = and(
      eq(respondents.companyId, companyId),
      eq(respondents.waveId, waveId),
      eq(respondents.channel, 'whatsapp'),
      inArray(respondents.status, ['not_started', 'partial']),
    );
    const [{ n: orang }] = (await this.db.select({ n: sql<number>`count(*)::int` }).from(respondents).where(belum)) as { n: number }[];
    const rows = await this.db
      .select({
        dispatchId: dispatches.id,
        jenis: dispatches.kind,
        status: dispatches.status,
        catatan: dispatches.adminNote,
        sentAt: dispatches.sentAt,
        respondentId: respondents.id,
        dibukaTerakhir: respondents.lastOpenedAt,
        nama: employees.name,
        kode: employees.code,
        nomor: employees.whatsapp,
        divisiId: employees.divisionId,
        divisi: dv.name,
      })
      .from(dispatches)
      .innerJoin(respondents, eq(respondents.id, dispatches.respondentId))
      .innerJoin(employees, eq(employees.id, respondents.employeeId))
      .leftJoin(dv, eq(dv.id, employees.divisionId))
      .where(
        and(
          belum,
          eq(dispatches.companyId, companyId),
          eq(dispatches.waveId, waveId),
          eq(dispatches.channel, 'whatsapp'),
          or(eq(dispatches.status, 'queued'), and(eq(dispatches.status, 'marked_sent'), gte(dispatches.sentAt, wibAt(today, '00:00')))),
        ),
      );
    rows.sort((a, b) => (a.status === b.status ? (b.sentAt?.getTime() ?? 0) - (a.sentAt?.getTime() ?? 0) : a.status === 'queued' ? -1 : 1));
    const seen = new Set<string>();
    const unik = rows.filter((r) => (seen.has(r.respondentId) ? false : (seen.add(r.respondentId), true)));
    const ditandai = unik.filter((r) => r.status === 'marked_sent').length;
    return { orang, baris: unik, ditandai, antre: unik.length - ditandai };
  }

  async antreanWa(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const w = await this.wave(companyId);
    const aq = await this.antreanHariIni(companyId, w.id);
    const baris = [];
    for (const r of aq.baris) {
      baris.push({
        dispatchId: r.dispatchId,
        respondentId: r.respondentId,
        nama: r.nama,
        kode: r.kode,
        divisiId: r.divisiId,
        divisi: r.divisi ?? 'Lainnya',
        nomor: maskPhone(r.nomor),
        status: r.status as 'queued' | 'marked_sent',
        ditandaiPada: r.status === 'marked_sent' ? r.sentAt : null,
        tautanDibuka: !!r.dibukaTerakhir && (!r.sentAt || r.dibukaTerakhir >= r.sentAt),
        waUrl: r.status === 'queued' && w.status === 'running' ? await this.notify.waUrlFor(r.respondentId, r.jenis, r.catatan) : null,
      });
    }
    baris.sort((a, b) => (a.status === b.status ? a.nama.localeCompare(b.nama, 'id') : a.status === 'queued' ? -1 : 1));
    return { baris, orang: aq.orang, ditandai: aq.ditandai, belum: aq.antre, belumAntre: Math.max(0, aq.orang - aq.ditandai - aq.antre) };
  }

  async tandaiWa(ctx: UserCtx, dispatchId: string) {
    const companyId = ctx.companyId!;
    const [d] = await this.db
      .select()
      .from(dispatches)
      .where(and(eq(dispatches.id, dispatchId), eq(dispatches.companyId, companyId), eq(dispatches.channel, 'whatsapp')))
      .limit(1);
    if (!d) throw notFound('Antrean WhatsApp ini tidak ditemukan.');
    if (d.status === 'marked_sent') return { status: 'marked_sent', ditandaiPada: d.sentAt };
    const sentAt = new Date();
    await this.db.update(dispatches).set({ status: 'marked_sent', sentAt, actorUserId: ctx.userId }).where(eq(dispatches.id, d.id));
    await this.audit.log(ctx, 'tandai_whatsapp_terkirim', { type: 'respondent', id: d.respondentId, new: { dispatchId: d.id, jenis: d.kind } });
    return { status: 'marked_sent', ditandaiPada: sentAt };
  }

  // ---------------------------------------------------------------- C3 detail responden

  private async loadRespondent(companyId: string, id: string) {
    const dv = alias(units, 'dv');
    const dp = alias(units, 'dp');
    const [r] = await this.db
      .select({ r: respondents, e: employees, divisi: dv.name, departemen: dp.name, kepala: dv.headEmployeeId })
      .from(respondents)
      .innerJoin(employees, eq(employees.id, respondents.employeeId))
      .leftJoin(dv, eq(dv.id, employees.divisionId))
      .leftJoin(dp, eq(dp.id, employees.departmentId))
      .where(and(eq(respondents.id, id), eq(respondents.companyId, companyId)))
      .limit(1);
    // Yang memilih tidak ikut tidak pernah terlihat per orang oleh admin.
    if (!r || r.r.status === 'declined') throw notFound('Responden tidak ditemukan.');
    return r;
  }

  async detail(ctx: UserCtx, id: string) {
    const companyId = ctx.companyId!;
    const x = await this.loadRespondent(companyId, id);
    const { r, e } = x;
    const w = await this.waves.byId(companyId, r.waveId);
    const [kepala] = x.kepala ? await this.db.select({ name: employees.name }).from(employees).where(eq(employees.id, x.kepala)).limit(1) : [];
    const acc = r.channel === 'account' ? await this.notify.accountOf(r.id) : null;
    const ds = await this.db.select().from(dispatches).where(and(eq(dispatches.respondentId, r.id), eq(dispatches.companyId, companyId))).orderBy(desc(dispatches.createdAt));
    const logs = await this.db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.companyId, companyId),
          or(and(eq(auditLogs.objectType, 'respondent'), eq(auditLogs.objectId, r.id)), and(eq(auditLogs.objectType, 'employee'), eq(auditLogs.objectId, e.id))),
        ),
      )
      .orderBy(desc(auditLogs.createdAt));
    const actorIds = [...new Set(ds.map((d) => d.actorUserId).filter(Boolean))] as string[];
    const actors = actorIds.length ? await this.db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, actorIds)) : [];
    const actorName = (uid: string | null) => (uid ? (actors.find((a) => a.id === uid)?.name ?? 'Admin') : 'Sistem');
    const first = e.name.split(' ')[0];
    const KIND: Record<string, string> = { invitation: 'Undangan', reminder: 'Pengingat', reissue: 'Akses baru' };
    const CH: Record<string, string> = { email: 'email', whatsapp: 'WhatsApp', account: 'akun' };
    type Ev = { waktu: Date; kejadian: string; oleh: string; nilai: string | null };
    const ev: Ev[] = [];
    for (const d of ds) {
      const k = KIND[d.kind];
      const kejadian =
        d.status === 'sent'
          ? `${k} ${CH[d.channel]} terkirim`
          : d.status === 'marked_sent'
            ? `${k} ${CH[d.channel]} ditandai terkirim`
            : d.status === 'queued'
              ? `${k} ${CH[d.channel]} masuk antrean, belum dikirim`
              : `${k} ${CH[d.channel]} belum terkirim`;
      ev.push({ waktu: d.sentAt ?? d.createdAt, kejadian, oleh: d.channel === 'email' && d.mode === 'auto' ? 'Sistem' : actorName(d.actorUserId), nilai: null });
    }
    const LBL: Record<string, string> = { email: 'Email', whatsapp: 'Nomor WhatsApp' };
    const ubahPerHari = new Map<string, { kali: number; terakhir: Date }>();
    const waktuKirim: Date[] = [];
    for (const l of logs) {
      const o = (l.oldValue ?? {}) as Record<string, string | null>;
      const n = (l.newValue ?? {}) as Record<string, string | null>;
      if (l.action === 'ubah_kontak') {
        for (const k of Object.keys(n)) {
          if (!(k in LBL)) continue;
          ev.push({ waktu: l.createdAt, kejadian: `${LBL[k]} diubah`, oleh: l.actorLabel ?? 'Admin', nilai: `${o[k] ?? '(kosong)'} → ${n[k] ?? '(kosong)'}` });
        }
      } else if (l.action === 'kirim_ulang_akses') {
        ev.push({ waktu: l.createdAt, kejadian: 'Akses dikirim ulang · tautan lama dibatalkan', oleh: l.actorLabel ?? 'Admin', nilai: null });
      } else if (l.action === 'tambah_peserta_susulan') {
        ev.push({ waktu: l.createdAt, kejadian: 'Ditambahkan sebagai peserta susulan', oleh: l.actorLabel ?? 'Admin', nilai: null });
      } else if (l.action === 'pindah_unit_peserta') {
        const unitTeks = (v: Record<string, string | null>) => [v.divisi ?? 'Tanpa divisi', v.departemen].filter(Boolean).join(' · ');
        ev.push({ waktu: l.createdAt, kejadian: 'Dipindahkan ke unit lain', oleh: l.actorLabel ?? 'Admin', nilai: `${unitTeks(o)} → ${unitTeks(n)}` });
      } else if (l.action === 'tautan_bukan_milik_saya') {
        ev.push({ waktu: l.createdAt, kejadian: 'Dilaporkan bukan pemilik tautan · email ke admin menunggu 30 menit', oleh: 'Pembuka tautan', nilai: null });
      } else if (l.action === 'laporan_bukan_saya_dikirim') {
        ev.push({ waktu: l.createdAt, kejadian: 'Laporan "bukan pemilik tautan" dikirim ke admin lewat email', oleh: 'Sistem', nilai: null });
      } else if (l.action === 'laporan_bukan_saya_dibatalkan') {
        ev.push({ waktu: l.createdAt, kejadian: `Laporan "bukan pemilik tautan" dibatalkan otomatis karena ${first} lalu ${n.alasan ?? 'melanjutkan pengisian'}`, oleh: 'Sistem', nilai: null });
      } else if (l.action === 'ubah_jawaban_setelah_kirim') {
        // MVP-B4f: digabung per hari WIB di bawah.
        const hari = wibDate(l.createdAt);
        const g = ubahPerHari.get(hari);
        if (!g) ubahPerHari.set(hari, { kali: 1, terakhir: l.createdAt });
        else {
          g.kali += 1;
          if (l.createdAt > g.terakhir) g.terakhir = l.createdAt;
        }
      } else if (l.action === 'kosongkan_setelah_kirim') {
        ev.push({ waktu: l.createdAt, kejadian: 'Mengosongkan pertanyaan wajib setelah terkirim · status kembali Sebagian', oleh: first, nilai: null });
      } else if (l.action === 'kirim_jawaban') {
        waktuKirim.push(l.createdAt);
      } else if (l.action === 'atur_ulang_sandi_akun') {
        ev.push({ waktu: l.createdAt, kejadian: 'Kata sandi awal dibuat ulang · yang lama dibatalkan', oleh: l.actorLabel ?? 'Admin', nilai: null });
      }
    }
    if (r.lastOpenedAt) ev.push({ waktu: r.lastOpenedAt, kejadian: r.channel === 'account' ? 'Masuk dengan akun (terakhir)' : 'Tautan dibuka, menekan Mulai (terakhir)', oleh: first, nilai: null });
    for (const { kali, terakhir } of ubahPerHari.values()) {
      const jam = new Date(terakhir.getTime() + 7 * 3600_000).toISOString().slice(11, 16).replace(':', '.');
      ev.push({ waktu: terakhir, kejadian: 'Mengubah jawaban setelah terkirim', oleh: first, nilai: kali > 1 ? `${kali} kali, terakhir ${jam}` : null });
    }
    // Setiap kirim tercatat (MVP-B4f: peserta bisa mengirim lagi setelah mengosongkan). submittedAt menutup celah data lama tanpa riwayat.
    if (r.submittedAt && !waktuKirim.some((t) => Math.abs(t.getTime() - r.submittedAt!.getTime()) < 5000)) waktuKirim.push(r.submittedAt);
    for (const t of waktuKirim) ev.push({ waktu: t, kejadian: 'Menyelesaikan pengisian', oleh: first, nilai: null });
    ev.sort((a, b) => b.waktu.getTime() - a.waktu.getTime());

    const queued = ds.find((d) => d.channel === 'whatsapp' && d.status === 'queued');
    const kali = ds.filter((d) => d.status === 'sent' || d.status === 'marked_sent').length;
    const lastSent = ds.find((d) => d.status === 'sent' || d.status === 'marked_sent');
    return {
      id: r.id,
      nama: e.name,
      kode: e.code,
      posisi: e.position,
      divisi: x.divisi ?? 'Lainnya',
      departemen: x.departemen,
      cabang: e.branch,
      kepalaDivisi: kepala?.name ?? null,
      kanal: r.channel,
      email: e.email,
      whatsapp: e.whatsapp,
      username: acc?.username ?? null,
      status: r.status,
      langkah: r.stepsDone,
      langkahTotal: langkahDasar((await this.waves.questionnaire(r.waveId))?.items ?? []).length || 6,
      mulai: r.startedAt,
      selesaiPada: r.submittedAt,
      dibukaTerakhir: r.lastOpenedAt,
      aksesDiterbitkanUlang: r.accessReissuedAt,
      kaliTerkirim: kali,
      terkirimTerakhir: lastSent ? { kanal: lastSent.channel, status: lastSent.status, waktu: lastSent.sentAt ?? lastSent.createdAt } : null,
      /** Kiriman email terakhir ditolak penyedia email (mis. kuota habis). Undangan dicoba lagi otomatis. */
      emailGagalTerakhir: ds[0]?.status === 'email_failed' ? { jenis: ds[0].kind, waktu: ds[0].createdAt } : null,
      perluDicek: r.channel === 'whatsapp' && !r.lastOpenedAt && r.status !== 'complete' && kali >= 3,
      pertamaDikirim: ds.length ? (ds[ds.length - 1].sentAt ?? ds[ds.length - 1].createdAt) : null,
      antreanWa: queued && w.status === 'running' ? { dispatchId: queued.id, waUrl: await this.notify.waUrlFor(r.id, queued.kind, queued.adminNote) } : null,
      gelombangBerjalan: w.status === 'running',
      /** MVP-C6: peserta susulan, unit (untuk pindah divisi), dan boleh tidaknya dihapus. */
      susulan: r.addedLateAt,
      divisiId: e.divisionId,
      departemenId: e.departmentId,
      bisaUbahPeserta: ['scheduled', 'running'].includes(effectiveStatus(w)),
      alasanTidakBisaHapus: await this.susulan.alasanTidakBisaHapus(r, e.id),
      tautanMasuk: r.channel === 'account' ? `${config.appUrl}/isi/masuk?p=${(await this.waves.company(companyId)).slug}` : null,
      riwayat: ev,
    };
  }

  async ubahKontak(ctx: UserCtx, id: string, dto: { email?: string; whatsapp?: string; kirimUlang?: boolean; nomorSamaDisetujui?: boolean }) {
    const companyId = ctx.companyId!;
    const { r, e } = await this.loadRespondent(companyId, id);
    const fields: Record<string, string> = {};
    const patch: { email?: string; whatsapp?: string } = {};
    if (dto.email !== undefined) {
      const v = dto.email.trim().toLowerCase();
      if (v === (e.email ?? '').toLowerCase()) fields.email = 'Email ini sama dengan email lama. Isi email yang baru.';
      else patch.email = v;
    }
    if (dto.whatsapp !== undefined) {
      if (phoneDigits(dto.whatsapp) === phoneDigits(e.whatsapp)) fields.whatsapp = 'Nomor ini sama dengan nomor lama. Isi nomor yang baru.';
      else patch.whatsapp = normalizePhone(dto.whatsapp);
    }
    if (Object.keys(fields).length) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields });
    if (!Object.keys(patch).length) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { whatsapp: 'Isi kontak yang baru.' } });
    if (patch.whatsapp && !dto.nomorSamaDisetujui) {
      // Nomor yang sama milik pegawai lain di perusahaan ini: minta konfirmasi (hanya admin yang melihat nama ini).
      const d = phoneDigits(patch.whatsapp);
      const lain = await this.db
        .select({ nama: employees.name, wa: employees.whatsapp })
        .from(employees)
        .where(and(eq(employees.companyId, companyId), ne(employees.id, e.id), sql`${employees.whatsapp} is not null`));
      const sama = lain.filter((x) => phoneDigits(x.wa) === d).map((x) => x.nama).sort((a, b) => a.localeCompare(b, 'id'));
      if (sama.length) {
        const nama = sama.length <= 2 ? sama.join(' dan ') : `${sama.slice(0, 2).join(', ')}, dan ${sama.length - 2} orang lain`;
        throw conflict('nomor_sama', `Nomor ini juga tercatat untuk ${nama}.`, { nama: sama });
      }
    }
    if (dto.kirimUlang && r.status === 'complete') throw conflict('already_complete', 'Orang ini sudah selesai, jadi tidak perlu akses baru.');
    if (dto.kirimUlang) this.assertRunning(await this.waves.byId(companyId, r.waveId));
    await this.db.update(employees).set(patch).where(and(eq(employees.id, e.id), eq(employees.companyId, companyId)));
    const old: Record<string, string | null> = {};
    for (const k of Object.keys(patch) as (keyof typeof patch)[]) old[k] = e[k];
    await this.audit.log(ctx, 'ubah_kontak', { type: 'employee', id: e.id, old, new: patch });
    const akses = dto.kirimUlang ? await this.kirimUlangAkses(ctx, id) : null;
    return { email: patch.email ?? e.email, whatsapp: patch.whatsapp ?? e.whatsapp, akses };
  }

  async kirimUlangAkses(ctx: UserCtx, id: string) {
    const companyId = ctx.companyId!;
    const { r } = await this.loadRespondent(companyId, id);
    if (r.status === 'complete') throw conflict('already_complete', 'Orang ini sudah selesai, jadi tidak perlu akses baru.');
    if (r.channel === 'account') throw conflict('account_channel', 'Pemilik akun masuk dengan username. Gunakan "Atur ulang kata sandi".');
    const w = await this.waves.byId(companyId, r.waveId);
    this.assertRunning(w);
    await this.access.issue(companyId, r.id, ctx.userId);
    const now = new Date();
    await this.db.update(respondents).set({ accessReissuedAt: now }).where(eq(respondents.id, r.id));
    // Antrean lama memuat tautan lama: hapus agar tidak terkirim dua kali.
    await this.db.delete(dispatches).where(and(eq(dispatches.respondentId, r.id), eq(dispatches.status, 'queued')));
    const res = await this.notify.send(r.id, 'reissue', ctx.userId);
    await this.audit.log(ctx, 'kirim_ulang_akses', { type: 'respondent', id: r.id, new: { kanal: res.channel } });
    const [q] = await this.db
      .select({ id: dispatches.id })
      .from(dispatches)
      .where(and(eq(dispatches.respondentId, r.id), eq(dispatches.status, 'queued')))
      .limit(1);
    return { kanal: res.channel, status: res.status, waUrl: res.waUrl ?? null, dispatchId: q?.id ?? null, waktu: now };
  }

  async aturUlangSandi(ctx: UserCtx, id: string, password: string) {
    const companyId = ctx.companyId!;
    const { r, e } = await this.loadRespondent(companyId, id);
    if (r.channel !== 'account') throw conflict('not_account', 'Atur ulang kata sandi hanya untuk orang yang masuk dengan akun.');
    await this.auth.verifyPasswordOf(ctx.userId, password);
    const acc = await this.notify.accountOf(r.id);
    if (!acc) throw notFound('Akun responden ini belum dibuat.');
    const plain = randomPassword();
    const berlaku = new Date(Date.now() + 7 * 86400_000);
    await this.db
      .update(respondentAccounts)
      .set({ passwordHash: await bcrypt.hash(plain, 10), mustChangePassword: true, initialPasswordExpiresAt: berlaku })
      .where(and(eq(respondentAccounts.respondentId, r.id), eq(respondentAccounts.companyId, companyId)));
    await this.sessions.revokeRespondent(r.id);
    await this.audit.log(ctx, 'atur_ulang_sandi_akun', { type: 'respondent', id: r.id, new: { berlakuSampai: berlaku.toISOString() } });
    const company = await this.waves.company(companyId);
    return { nama: e.name, username: acc.username, kataSandi: plain, berlakuSampai: berlaku, tautanMasuk: `${config.appUrl}/isi/masuk?p=${company.slug}` };
  }

  // ---------------------------------------------------------------- C4 perpanjang & tutup

  async perpanjang(ctx: UserCtx, dto: { tutupBaru: string; beriTahu?: boolean }) {
    const companyId = ctx.companyId!;
    const w = await this.wave(companyId);
    this.assertRunning(w);
    const baru = new Date(dto.tutupBaru);
    const lama = w.endsAt!;
    if (!(baru > lama)) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { tutupBaru: `Pilih tanggal setelah ${fmtTutup(lama).replace(/ pukul.*/, '')}.` } });
    if (baru.getTime() > lama.getTime() + 30 * 86400_000)
      throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { tutupBaru: 'Perpanjangan paling lama 30 hari dari jadwal tutup sekarang.' } });
    await this.db.update(waves).set({ endsAt: baru }).where(and(eq(waves.id, w.id), eq(waves.companyId, companyId)));
    await this.audit.log(ctx, 'perpanjang_jadwal', { type: 'wave', id: w.id, old: { tutup: lama.toISOString() }, new: { tutup: baru.toISOString(), beriTahu: !!dto.beriTahu } });
    let hasil: Awaited<ReturnType<PemantauanService['sendMany']>> | null = null;
    if (dto.beriTahu) {
      const list = await this.db
        .select({ id: respondents.id, nama: employees.name, kanal: respondents.channel })
        .from(respondents)
        .innerJoin(employees, eq(employees.id, respondents.employeeId))
        .where(and(eq(respondents.companyId, companyId), eq(respondents.waveId, w.id), inArray(respondents.status, ['not_started', 'partial'])))
        .orderBy(asc(employees.name));
      hasil = await this.sendMany(list, 'reminder', ctx.userId, `Pengumpulan diperpanjang sampai ${fmtTutup(baru)}.`, true, {
        emailSejak: new Date(Date.now() - 2 * 3600_000),
      });
    }
    const company = await this.waves.company(companyId);
    for (const a of await this.analysts(companyId)) {
      await this.mail.send({
        companyId,
        to: a.email,
        subject: `Jadwal pengumpulan ${company.name} diperpanjang`,
        text: `Halo ${a.name},\n\n${ctx.userName} memperpanjang pengumpulan survei jaringan kerja ${company.name} dari ${fmtTutup(lama)} menjadi ${fmtTutup(baru)}.\n\nPesan ini dikirim otomatis oleh Capture Network.`,
      });
    }
    return { tutup: baru, tutupLama: lama, pemberitahuan: hasil };
  }

  async tutup(ctx: UserCtx, dto: { alasan?: string; konfirmasi: true }) {
    const companyId = ctx.companyId!;
    const w = await this.wave(companyId);
    this.assertRunning(w);
    const rk = await this.ringkasan(ctx);
    const diBawah = rk.ambang.perlu > 0 || rk.ambang.divisiDiBawah.length > 0;
    const alasan = dto.alasan?.trim() || null;
    if (diBawah && (!alasan || alasan.length < 10))
      throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { alasan: 'Tulis alasannya, minimal 10 karakter. Alasan ini masuk laporan.' } });
    const now = new Date();
    await this.db
      .update(waves)
      .set({ status: 'closed', closedAt: now, closedBy: ctx.userId, closeNote: alasan })
      .where(and(eq(waves.id, w.id), eq(waves.companyId, companyId)));
    // Antrean WhatsApp berhenti.
    await this.db.delete(dispatches).where(and(eq(dispatches.waveId, w.id), eq(dispatches.companyId, companyId), eq(dispatches.status, 'queued')));
    await this.audit.log(ctx, 'tutup_pengumpulan', {
      type: 'wave',
      id: w.id,
      old: { status: 'running', tutup: w.endsAt?.toISOString() ?? null },
      new: { status: 'closed', ditutupPada: now.toISOString(), diBawahAmbang: diBawah, alasan, persen: rk.angka.persen },
    });
    // US-67: uji kualitas dan metrik masuk antrean; cron berikutnya menghitung dan memberi tahu tim analis.
    await this.otomatis.antre(companyId, w.id).catch(() => null);
    const company = await this.waves.company(companyId);
    const analis = await this.analysts(companyId);
    for (const a of analis) {
      await this.mail.send({
        companyId,
        to: a.email,
        subject: `Pengumpulan ${company.name} ditutup, siap dianalisis`,
        text: [
          `Halo ${a.name},`,
          `${ctx.userName} menutup pengumpulan survei jaringan kerja ${company.name} pada ${fmtTutup(now)}.`,
          `${rk.angka.selesai} dari ${rk.angka.diundang} orang selesai (${String(rk.angka.persen).replace('.', ',')}%).`,
          diBawah ? `Ditutup di bawah ambang. Alasan admin: "${alasan}"` : 'Ambang tercapai.',
          KALIMAT_ANALISIS_OTOMATIS,
          `${config.appUrl}/analisis`,
          'Pesan ini dikirim otomatis oleh Capture Network.',
        ].join('\n\n'),
      });
    }
    return { ditutupPada: now, diBawahAmbang: diBawah, analis: analis.map((a) => a.name), persen: rk.angka.persen, selesai: rk.angka.selesai, diundang: rk.angka.diundang };
  }
}
