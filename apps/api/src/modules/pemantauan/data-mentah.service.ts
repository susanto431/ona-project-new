import { Inject, Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { DB, type Db } from '../../common/db.module';
import { answerValues, declineReasons, employees, picks, respondents, sessions, units } from '../../db/schema';
import { JENIS_LABEL, jenisOf, terlihat } from '../../common/jenis';
import { WaveService } from '../../common/wave.service';
import { AuditService } from '../../common/audit.service';
import { SessionService } from '../../common/auth/session.service';
import { PerubahanAksesService } from '../../common/perubahan-akses.service';
import { AuthService } from '../auth/auth.service';
import type { UserCtx } from '../../common/auth/context';
import { conflict, forbidden } from '../../common/errors';
import { wibDate } from '../../common/time';
import { MASA_KERJA_MIN_BULAN, isNewHire, safeCell } from '../persiapan/util';
import { MIN_ALASAN } from './hitung';

/** Lama izin unduh setelah kode email benar. */
const IZIN_MENIT = 10;

export type Lembar = 'responden' | 'ikatan' | 'jawaban' | 'alasan' | 'panduan';
type Kolom = { header: string; key: string; width: number; arti: string };

const STATUS: Record<string, string> = { not_started: 'Belum mulai', partial: 'Sebagian', complete: 'Selesai', declined: 'Tidak ikut' };
const KATEGORI: Record<string, string> = {
  masa_kerja_singkat: 'Masa kerja terlalu singkat',
  cuti_panjang: 'Sedang cuti panjang dalam 6 bulan terakhir',
  lainnya: 'Lainnya',
};

const KOLOM: Record<Exclude<Lembar, 'panduan'>, { judul: string; kolom: Kolom[] }> = {
  responden: {
    judul: 'Responden',
    kolom: [
      { header: 'Kode pegawai', key: 'kode', width: 14, arti: 'ID pegawai dari data pegawai perusahaan.' },
      { header: 'Nama', key: 'nama', width: 28, arti: 'Nama lengkap pegawai.' },
      { header: 'Divisi', key: 'divisi', width: 22, arti: 'Divisi pegawai saat survei.' },
      { header: 'Departemen', key: 'departemen', width: 22, arti: 'Departemen pegawai (kosong bila tidak ada).' },
      { header: 'Section', key: 'section', width: 20, arti: 'Section pegawai dari data pegawai (kosong bila tidak diisi).' },
      { header: 'Jabatan', key: 'jabatan', width: 24, arti: 'Jabatan pegawai.' },
      { header: 'Tanggal masuk', key: 'mulaiKerja', width: 18, arti: 'Dari data pegawai (YYYY-MM-DD); kosong bila tidak diisi.' },
      { header: 'Pegawai baru', key: 'baru', width: 14, arti: `Ya bila masa kerja kurang dari ${MASA_KERJA_MIN_BULAN} bulan saat survei dibuka; jaringan kerjanya belum terbentuk. Kosong bila tanggal mulai bekerja tidak diisi.` },
      { header: 'Status', key: 'status', width: 14, arti: 'Selesai, Sebagian, Belum mulai, atau Tidak ikut.' },
      { header: 'Peserta susulan', key: 'susulan', width: 16, arti: 'Tanggal ditambahkan (YYYY-MM-DD) bila orang ini ditambahkan setelah pengumpulan dijadwalkan; kosong untuk peserta awal. Yang sudah selesai sebelum tanggal itu tidak bisa memilihnya sebagai rekan.' },
      { header: 'Mulai mengisi (WIB)', key: 'mulai', width: 20, arti: 'Waktu pertama menjawab (YYYY-MM-DD HH:MM, WIB).' },
      { header: 'Selesai mengisi (WIB)', key: 'selesai', width: 20, arti: 'Waktu mengirim jawaban (YYYY-MM-DD HH:MM, WIB).' },
      { header: 'Lama mengisi (menit)', key: 'menit', width: 18, arti: 'Selisih mulai dan selesai, dibulatkan ke menit. Kosong bila belum selesai.' },
      { header: 'Terakhir diubah (WIB)', key: 'diubah', width: 20, arti: 'Waktu terakhir peserta mengubah jawaban setelah mengirim (YYYY-MM-DD HH:MM, WIB), termasuk mengosongkan pertanyaan. Kosong bila tidak pernah diubah setelah kirim. Isi jawaban yang diubah tidak dicatat.' },
    ],
  },
  ikatan: {
    judul: 'Ikatan per jaringan',
    kolom: [
      { header: 'Kode pemilih', key: 'dariKode', width: 14, arti: 'Kode pegawai yang menjawab.' },
      { header: 'Nama pemilih', key: 'dariNama', width: 28, arti: 'Nama pegawai yang menjawab.' },
      { header: 'Kode dipilih', key: 'keKode', width: 14, arti: 'Kode rekan yang dipilih.' },
      { header: 'Nama dipilih', key: 'keNama', width: 28, arti: 'Nama rekan yang dipilih.' },
      { header: 'Jaringan', key: 'jaringan', width: 22, arti: 'Jenis hubungan kerja yang ditanyakan.' },
      { header: 'Kode pertanyaan', key: 'kodeP', width: 14, arti: 'Kode pertanyaan di kuesioner (KOL-1, KHS-1, …).' },
      { header: 'Pertanyaan', key: 'pertanyaan', width: 60, arti: 'Teks pertanyaan yang dilihat responden.' },
    ],
  },
  jawaban: {
    judul: 'Jawaban lain',
    kolom: [
      { header: 'Kode pegawai', key: 'kode', width: 14, arti: 'Kode pegawai yang menjawab.' },
      { header: 'Nama', key: 'nama', width: 28, arti: 'Nama pegawai yang menjawab.' },
      { header: 'Kode pertanyaan', key: 'kodeP', width: 14, arti: 'Kode pertanyaan di kuesioner (HK-1, KHS-2, …).' },
      { header: 'Jenis jawaban', key: 'jenis', width: 16, arti: 'Ya atau Tidak, Pilih divisi, atau Jawaban teks. Pertanyaan pilih rekan ada di lembar Ikatan per jaringan.' },
      { header: 'Pertanyaan', key: 'pertanyaan', width: 60, arti: 'Teks pertanyaan yang dilihat responden.' },
      { header: 'Jawaban', key: 'jawaban', width: 60, arti: 'Ya/Tidak; nama divisi dipisah titik koma; atau jawaban teks (hanya untuk tim analis). Pertanyaan lanjutan yang terlewati tidak tercatat.' },
    ],
  },
  alasan: {
    judul: 'Alasan tidak ikut',
    kolom: [
      { header: 'Kategori', key: 'kategori', width: 36, arti: 'Alasan yang dipilih. Tidak terhubung ke nama, ID, atau waktu.' },
      { header: 'Isian', key: 'isian', width: 60, arti: 'Lama masa kerja (untuk "Masa kerja terlalu singkat") atau alasan tertulis (untuk "Lainnya").' },
    ],
  },
};

/** US-65: unduh data mentah untuk tim analis (dan HR manager yang punya akses di perusahaan ini). */
@Injectable()
export class DataMentahService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly waves: WaveService,
    private readonly audit: AuditService,
    private readonly sessions: SessionService,
    private readonly auth: AuthService,
    private readonly akses: PerubahanAksesService,
  ) {}

  private async gelombang(ctx: UserCtx) {
    const w = await this.waves.current(ctx.companyId!);
    if (w.status !== 'running' && w.status !== 'closed') throw conflict('not_open', 'Data mentah tersedia setelah pengumpulan dibuka.');
    return w;
  }

  /** Status izin unduh di sesi ini. */
  async status(ctx: UserCtx) {
    const w = await this.waves.current(ctx.companyId!);
    const [s] = await this.db.select({ until: sessions.downloadUntil }).from(sessions).where(eq(sessions.id, ctx.sessionId)).limit(1);
    const aktif = !!s?.until && s.until > new Date();
    const disembunyikan = ctx.role === 'hr_manager' ? (await this.akses.tersembunyi(ctx.companyId!, w.id, 'hr_manager')).size : 0;
    return { tersedia: w.status === 'running' || w.status === 'closed', statusGelombang: w.status, izinSampai: aktif ? s!.until : null, disembunyikan };
  }

  async kirimKode(ctx: UserCtx) {
    await this.gelombang(ctx);
    return this.auth.mfaSend(ctx, 'unduh');
  }

  async verifikasi(ctx: UserCtx, kode: string) {
    await this.gelombang(ctx);
    await this.auth.consumeCode(ctx, kode);
    const until = new Date(Date.now() + IZIN_MENIT * 60_000);
    await this.sessions.update(ctx.sessionId, { downloadUntil: until });
    await this.audit.log(ctx, 'verifikasi_unduh_data_mentah', { type: 'user', id: ctx.userId });
    return { izinSampai: until };
  }

  private async cekIzin(ctx: UserCtx) {
    const [s] = await this.db
      .select({ id: sessions.id })
      .from(sessions)
      .where(and(eq(sessions.id, ctx.sessionId), gt(sessions.downloadUntil, new Date())))
      .limit(1);
    if (!s) throw forbidden('Masukkan kode verifikasi dari email terlebih dahulu. Izin unduh berlaku 10 menit.');
  }

  private async isi(ctx: UserCtx, waveId: string, acuan: Date, statusGelombang: string) {
    const companyId = ctx.companyId!;
    const div = alias(units, 'div');
    const dep = alias(units, 'dep');
    const respAll = await this.db
      .select({ r: respondents, e: employees, divisi: div.name, departemen: dep.name })
      .from(respondents)
      .innerJoin(employees, eq(employees.id, respondents.employeeId))
      .leftJoin(div, eq(div.id, employees.divisionId))
      .leftJoin(dep, eq(dep.id, employees.departmentId))
      .where(and(eq(respondents.companyId, companyId), eq(respondents.waveId, waveId)))
      .orderBy(asc(employees.code));
    // US-64: HR manager yang ditambahkan sesudah survei dibuka tidak melihat data peserta yang belum/tidak menyetujui.
    const sembunyi = ctx.role === 'hr_manager' ? await this.akses.tersembunyi(companyId, waveId, 'hr_manager') : new Set<string>();
    const resp = respAll.filter((x) => !sembunyi.has(x.r.id));
    const waktu = (d: Date | null) => (d ? `${wibDate(d)} ${new Date(d.getTime() + 7 * 3600_000).toISOString().slice(11, 16)}` : '');
    const responden = resp.map(({ r, e, divisi, departemen }) => ({
      kode: e.code,
      nama: e.name,
      divisi: divisi ?? '',
      departemen: departemen ?? '',
      section: e.section ?? '',
      jabatan: e.position,
      mulaiKerja: e.joinedAt ?? '',
      baru: e.joinedAt ? (isNewHire(e.joinedAt, acuan) ? 'Ya' : 'Tidak') : '',
      status: STATUS[r.status] ?? r.status,
      susulan: r.addedLateAt ? wibDate(r.addedLateAt) : '',
      mulai: waktu(r.startedAt),
      selesai: r.status === 'complete' ? waktu(r.submittedAt) : '',
      menit: r.status === 'complete' && r.startedAt && r.submittedAt ? Math.max(0, Math.round((r.submittedAt.getTime() - r.startedAt.getTime()) / 60_000)) : '',
      diubah: waktu(r.answersChangedAt),
    }));

    const q = await this.waves.questionnaire(waveId);
    const item = new Map((q?.items ?? []).map((i) => [i.code, i]));
    const ids = resp.map((x) => x.r.id);
    const peer = alias(employees, 'peer');
    const pk = ids.length
      ? await this.db
          .select({ itemCode: picks.itemCode, dari: employees.code, dariNama: employees.name, ke: peer.code, keNama: peer.name })
          .from(picks)
          .innerJoin(respondents, eq(respondents.id, picks.respondentId))
          .innerJoin(employees, eq(employees.id, respondents.employeeId))
          .innerJoin(peer, eq(peer.id, picks.peerEmployeeId))
          .where(and(eq(picks.companyId, companyId), inArray(picks.respondentId, ids)))
          .orderBy(asc(employees.code), asc(picks.itemCode), asc(peer.code))
      : [];
    const ikatan = pk.map((p) => ({
      dariKode: p.dari,
      dariNama: p.dariNama,
      keKode: p.ke,
      keNama: p.keNama,
      jaringan: item.get(p.itemCode)?.networkLabel ?? '',
      kodeP: p.itemCode,
      pertanyaan: item.get(p.itemCode)?.text ?? '',
    }));

    // A3b: jawaban Ya/Tidak, pilih divisi, dan teks. Teks mentah hanya untuk tim analis (keputusan 27 Des 2026).
    const nilai = ids.length
      ? await this.db
          .select({ v: answerValues, kode: employees.code, nama: employees.name })
          .from(answerValues)
          .innerJoin(respondents, eq(respondents.id, answerValues.respondentId))
          .innerJoin(employees, eq(employees.id, respondents.employeeId))
          .where(and(eq(answerValues.companyId, companyId), inArray(answerValues.respondentId, ids)))
          .orderBy(asc(employees.code), asc(answerValues.itemCode))
      : [];
    const namaUnit = new Map((await this.db.select({ id: units.id, name: units.name }).from(units).where(eq(units.companyId, companyId))).map((u) => [u.id, u.name]));
    const bolehTeks = ctx.role === 'analyst';
    // Hanya pertanyaan yang memang tampil bagi responden itu (lanjutan yang tidak berlaku tidak ikut, walau sempat tersimpan).
    const ytPer = new Map<string, Map<string, boolean | null>>();
    for (const { v } of nilai) {
      if (!ytPer.has(v.respondentId)) ytPer.set(v.respondentId, new Map());
      ytPer.get(v.respondentId)!.set(v.itemCode, v.yesNo);
    }
    const tampilPer = new Map([...ytPer].map(([rid, m]) => [rid, new Set(terlihat(q?.items ?? [], m).map((i) => i.code))]));
    const jawaban = nilai
      .filter(({ v }) => item.has(v.itemCode) && tampilPer.get(v.respondentId)!.has(v.itemCode) && (bolehTeks || jenisOf(item.get(v.itemCode)!) !== 'teks'))
      .map(({ v, kode, nama }) => {
        const it = item.get(v.itemCode)!;
        const k = jenisOf(it);
        const isi = k === 'ya_tidak' ? (v.yesNo == null ? '' : v.yesNo ? 'Ya' : 'Tidak') : k === 'divisi' ? (v.unitIds ?? []).map((id) => namaUnit.get(id) ?? '').filter(Boolean).join('; ') : (v.text ?? '');
        return { kode, nama, kodeP: v.itemCode, jenis: JENIS_LABEL[k], pertanyaan: it.text, jawaban: isi };
      })
      .filter((x) => x.jawaban !== '');
    const teksDisembunyikan = !bolehTeks && (q?.items ?? []).some((i) => jenisOf(i) === 'teks');
    const koreksi = q?.corrections ?? [];

    const URUT = ['masa_kerja_singkat', 'cuti_panjang', 'lainnya'];
    const alasanSemua = (
      await this.db
        .select({ k: declineReasons.category, isi: declineReasons.reason })
        .from(declineReasons)
        .where(and(eq(declineReasons.companyId, companyId), eq(declineReasons.waveId, waveId)))
    )
      .sort((a, b) => URUT.indexOf(a.k) - URUT.indexOf(b.k) || (a.isi ?? '').localeCompare(b.isi ?? '', 'id'))
      .map((a) => ({ kategori: KATEGORI[a.k] ?? a.k, isian: a.isi ?? '' }));
    // US-62: rincian ditahan sampai pengumpulan ditutup DAN minimal MIN_ALASAN orang, agar tidak bisa
    // dicocokkan dengan lembar Responden atau dengan membandingkan dua unduhan.
    const alasanTampil = alasanSemua.length >= MIN_ALASAN && statusGelombang === 'closed'
      ? alasanSemua
      : alasanSemua.length
        ? [{ kategori: `Ditahan: ${alasanSemua.length} orang`, isian: `Rincian alasan tampil setelah pengumpulan ditutup, bila minimal ${MIN_ALASAN} orang memilih tidak ikut, agar tidak bisa dikaitkan dengan nama.` }]
        : [];

    return { responden, ikatan, jawaban, alasan: alasanTampil, disembunyikan: sembunyi.size, teksDisembunyikan, koreksi };
  }

  private panduan(statusGelombang: string, disembunyikan = 0, teksDisembunyikan = false, koreksi: { code: string; lama: string; baru: string; alasan: string; at: string; jawabanSebelum: number }[] = []) {
    const rows: { lembar: string; kolom: string; arti: string }[] = [];
    for (const l of Object.values(KOLOM)) for (const k of l.kolom) rows.push({ lembar: l.judul, kolom: k.header, arti: k.arti });
    rows.push({
      lembar: 'Catatan',
      kolom: 'Keadaan data',
      arti: `Diunduh ${wibDate(new Date())}. Pengumpulan ${statusGelombang === 'closed' ? 'sudah ditutup' : 'masih berjalan; angka bisa berubah'}. Data dengan identitas peserta: simpan sesuai perjanjian kerja sama, jangan dibagikan.`,
    });
    if (teksDisembunyikan)
      rows.push({ lembar: 'Catatan', kolom: 'Jawaban teks', arti: 'Jawaban teks hanya dibuka tim analis, jadi tidak ikut di unduhan ini.' });
    for (const k of koreksi)
      rows.push({
        lembar: 'Catatan',
        kolom: `Koreksi teks ${k.code}`,
        arti: `Dikoreksi ${wibDate(new Date(k.at))} (${k.alasan}); ${k.jawabanSebelum} jawaban masuk sebelum koreksi. Teks lama: "${k.lama}".`,
      });
    if (disembunyikan)
      rows.push({
        lembar: 'Catatan',
        kolom: 'Data disembunyikan',
        arti: `${disembunyikan} peserta tidak ditampilkan karena belum atau tidak menyetujui akses peran Anda (peran ditambahkan sesudah survei dibuka).`,
      });
    return rows;
  }

  async unduh(ctx: UserCtx, format: 'xlsx' | 'csv', lembar: Lembar) {
    await this.cekIzin(ctx);
    const w = await this.gelombang(ctx);
    const company = await this.waves.company(ctx.companyId!);
    const data = await this.isi(ctx, w.id, w.startsAt ?? new Date(), w.status);
    const tgl = wibDate(new Date());
    const dasar = `data-mentah-${company.slug}-${tgl}`;
    let buffer: Buffer;
    let fileName: string;
    let contentType: string;

    if (format === 'xlsx') {
      const wb = new ExcelJS.Workbook();
      wb.creator = 'Capture Network';
      for (const key of ['responden', 'ikatan', 'jawaban', 'alasan'] as const) {
        const def = KOLOM[key];
        const ws = wb.addWorksheet(def.judul);
        ws.columns = def.kolom.map(({ header, key: k, width }) => ({ header, key: k, width }));
        for (const row of data[key] as Record<string, unknown>[]) {
          ws.addRow(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'number' ? v : safeCell(v)])));
        }
        ws.getRow(1).font = { bold: true };
        ws.views = [{ state: 'frozen', ySplit: 1 }];
      }
      const ws = wb.addWorksheet('Panduan kolom');
      ws.columns = [
        { header: 'Lembar', key: 'lembar', width: 22 },
        { header: 'Kolom', key: 'kolom', width: 26 },
        { header: 'Arti', key: 'arti', width: 90 },
      ];
      for (const r of this.panduan(w.status, data.disembunyikan, data.teksDisembunyikan, data.koreksi)) ws.addRow(r);
      ws.getRow(1).font = { bold: true };
      buffer = Buffer.from(await wb.xlsx.writeBuffer());
      fileName = `${dasar}.xlsx`;
      contentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    } else {
      const cols =
        lembar === 'panduan'
          ? [
              { header: 'Lembar', key: 'lembar' },
              { header: 'Kolom', key: 'kolom' },
              { header: 'Arti', key: 'arti' },
            ]
          : KOLOM[lembar].kolom;
      const rows = (lembar === 'panduan' ? this.panduan(w.status, data.disembunyikan, data.teksDisembunyikan, data.koreksi) : data[lembar]) as Record<string, unknown>[];
      const esc = (v: unknown) => {
        const s = typeof v === 'number' ? String(v) : safeCell(v);
        return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const csv = [cols.map((c) => esc(c.header)).join(','), ...rows.map((r) => cols.map((c) => esc(r[c.key])).join(','))].join('\r\n');
      // BOM agar Excel membaca UTF-8 dengan benar
      buffer = Buffer.from(`﻿${csv}\r\n`, 'utf8');
      fileName = `${dasar}-${lembar}.csv`;
      contentType = 'text/csv; charset=utf-8';
    }

    await this.audit.log(ctx, 'unduh_data_mentah', {
      type: 'wave',
      id: w.id,
      new: { format, lembar: format === 'xlsx' ? 'semua' : lembar, responden: data.responden.length, ikatan: data.ikatan.length, jawaban: data.jawaban.length, alasan: data.alasan.length },
    });
    return { buffer, fileName, contentType };
  }
}
