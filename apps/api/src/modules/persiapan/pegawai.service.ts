import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, ne } from 'drizzle-orm';
import * as bcrypt from 'bcryptjs';
import ExcelJS from 'exceljs';
import { DB, type Db } from '../../common/db.module';
import { companies, employees, sessions, units, unitWorkNatures, userRoles, users, waveExclusions, type SifatKerja } from '../../db/schema';
import type { Role, UserCtx } from '../../common/auth/context';
import { AuditService } from '../../common/audit.service';
import { WaveService } from '../../common/wave.service';
import { badRequest, conflict, notFound } from '../../common/errors';
import { newToken } from '../../common/crypto';
import { EMAIL_RE, MASA_KERJA_MIN_BULAN, channelOf, isNewHire, waValid } from './util';

/**
 * Satu baris templat (keputusan PO 28 Des 2026): No, Name, Email, Position, Division, Department, Section, Cabang
 * (+ opsional WhatsApp, Level, Tanggal masuk). Wajib: Name, Position, Email. Email boleh kosong bila WhatsApp diisi;
 * tanpa keduanya hanya peringatan: pegawai diundang lewat akun (username + kata sandi awal dicetak admin).
 * ID pegawai tidak diisi dari berkas: aplikasi yang membuatnya (P-0001, …), unik per perusahaan.
 */
export type RowIn = {
  name: string;
  position: string;
  department: string;
  division: string;
  section: string;
  branch: string;
  email: string;
  whatsapp: string;
  level: string;
  joinedAt: string;
  /** Nomor baris di berkas asli (judul kolom = baris 1, baris kosong ikut dihitung). */
  row?: number;
};
export type Issue = { field: keyof RowIn | '_'; message: string; level: 'error' | 'warning' };
export type RowOut = RowIn & { row: number; issues: Issue[] };

export const MAX_ROWS = 5000;
type TextField = Exclude<keyof RowIn, 'row'>;
const FIELDS: TextField[] = ['name', 'position', 'department', 'division', 'section', 'branch', 'email', 'whatsapp', 'level', 'joinedAt'];

/**
 * Nama kolom berkas → field. Dinormalkan: huruf kecil, tanpa spasi/tanda.
 * Kolom No dan ID (ID, NIP, NIK, kode) sengaja tidak dibaca: ID pegawai dibuat aplikasi.
 */
const HEADER: Record<string, TextField> = {
  name: 'name', fullname: 'name', nama: 'name', namalengkap: 'name', namapegawai: 'name',
  position: 'position', posisi: 'position', jabatan: 'position',
  department: 'department', departemen: 'department', bagian: 'department',
  division: 'division', divisi: 'division',
  section: 'section', seksi: 'section', subbagian: 'section',
  cabang: 'branch', branch: 'branch', kantorcabang: 'branch', lokasi: 'branch',
  email: 'email', emailkantor: 'email', surel: 'email',
  whatsapp: 'whatsapp', wa: 'whatsapp', nomorwhatsapp: 'whatsapp', nowa: 'whatsapp', nomorwa: 'whatsapp', nowhatsapp: 'whatsapp', hp: 'whatsapp', nomorhp: 'whatsapp',
  level: 'level', tingkat: 'level', golongan: 'level',
  tanggalmasuk: 'joinedAt', tglmasuk: 'joinedAt', mulaibekerja: 'joinedAt', joindate: 'joinedAt', joineddate: 'joinedAt',
};
const REQUIRED: [TextField, string][] = [['name', 'Name'], ['email', 'Email'], ['position', 'Position']];
/** Judul kolom templat, urutan sesuai keputusan PO; tiga terakhir opsional tambahan. */
export const TEMPLAT_KOLOM = ['No', 'Name', 'Email', 'Position', 'Division', 'Department', 'Section', 'Cabang', 'WhatsApp', 'Level', 'Tanggal masuk'];
/**
 * Lembar kedua templat "Divisi" (G2-2, papan MVP-A2): kolom Divisi | Sifat kerja, satu baris per divisi, daftar pilihan.
 * Sel kosong atau isi yang tidak dikenal dibaca "Tidak tahu". Lembar tidak ada = semua "Tidak tahu" (bukan galat).
 */
export const LEMBAR_DIVISI = 'Divisi';
export const PILIHAN_SIFAT: [SifatKerja, string][] = [
  ['mandiri', 'Sebagian besar kerja mandiri di dalam divisi'],
  ['saling', 'Saling bergantung dengan divisi lain'],
  ['melayani', 'Melayani banyak divisi'],
  ['tidak_tahu', 'Tidak tahu'],
];
export function bacaSifat(raw: string): SifatKerja {
  const n = norm(raw);
  if (!n) return 'tidak_tahu';
  for (const [k, label] of PILIHAN_SIFAT) if (n === norm(k) || n === norm(label)) return k;
  if (n.startsWith('mandiri') || n.startsWith('sebagianbesarkerjamandiri')) return 'mandiri';
  if (n.startsWith('saling')) return 'saling';
  if (n.startsWith('melayani')) return 'melayani';
  return 'tidak_tahu';
}
export type SifatDivisiIn = { divisi: string; nilai: SifatKerja };

/** Nomor WhatsApp dinormalkan ke 628…, untuk mencocokkan pegawai tanpa email saat unggah ulang. */
export const waKey = (raw: string | null | undefined) => {
  const d = (raw ?? '').replace(/\D/g, '');
  return d.startsWith('62') ? d : d.startsWith('0') ? `62${d.slice(1)}` : d;
};
/** ID pegawai berikutnya: P-0001, P-0002, … (lanjut dari nomor P- terbesar yang pernah dipakai perusahaan ini). */
export function idBerikut(codes: Iterable<string>) {
  let max = 0;
  for (const c of codes) {
    const m = /^P-(\d+)$/i.exec(c);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return () => `P-${String(++max).padStart(4, '0')}`;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const lc = (s: string) => s.trim().toLowerCase();

/** Pembaca CSV kecil (koma atau titik koma, tanda kutip ganda). */
/** Baris CSV beserta nomor baris fisiknya di berkas (baris kosong ikut dihitung). */
function parseCsv(text: string): { line: number; cells: string[] }[] {
  const t = text.replace(/^﻿/, '');
  const firstLine = t.split(/\r?\n/, 1)[0] ?? '';
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: { line: number; cells: string[] }[] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  let line = 1;
  let rowLine = 1;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === '"') {
        if (t[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else {
        if (c === '\n') line++;
        cell += c;
      }
    } else if (c === '"') q = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      row.push(cell);
      rows.push({ line: rowLine, cells: row });
      line++;
      rowLine = line;
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push({ line: rowLine, cells: row });
  }
  return rows.filter((r) => r.cells.some((x) => x.trim() !== ''));
}

function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    const o = v as unknown as Record<string, unknown>;
    if (Array.isArray(o.richText)) return (o.richText as { text: string }[]).map((x) => x.text).join('');
    if ('text' in o) return String(o.text ?? '');
    if ('result' in o) return o.result instanceof Date ? o.result.toISOString().slice(0, 10) : String(o.result ?? '');
    return '';
  }
  return String(v);
}

/** Tanggal masuk: YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY. Kosong bila tidak terbaca. */
function parseDate(s: string): string | null {
  const t = s.trim();
  if (!t) return '';
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  let y: number, mo: number, d: number;
  if (m) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d || y < 1950 || y > 2100) return null;
  return dt.toISOString().slice(0, 10);
}

export type UploadedFile = { originalname: string; mimetype: string; size: number; buffer: Buffer };

@Injectable()
export class PegawaiService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
    private readonly waves: WaveService,
  ) {}

  // ---------- Baca berkas ----------
  async readFile(file: UploadedFile | undefined): Promise<RowIn[]> {
    if (!file) throw badRequest('file_missing', 'Pilih berkas .xlsx atau .csv terlebih dahulu.', { fields: { file: 'Pilih berkas .xlsx atau .csv.' } });
    const name = file.originalname.toLowerCase();
    if (name.endsWith('.xlsm') || /macroenabled/i.test(file.mimetype)) {
      throw badRequest('file_type', 'Berkas .xlsm (berisi makro) tidak diterima. Simpan ulang sebagai .xlsx atau .csv.', { fields: { file: 'Berkas .xlsm tidak diterima.' } });
    }
    if (file.size > 5 * 1024 * 1024) throw badRequest('file_size', 'Berkas lebih dari 5 MB.', { fields: { file: 'Ukuran maksimal 5 MB.' } });
    let grid: { line: number; cells: string[] }[];
    if (name.endsWith('.csv')) {
      grid = parseCsv(file.buffer.toString('utf8'));
    } else if (name.endsWith('.xlsx')) {
      if (file.buffer.subarray(0, 2).toString('latin1') !== 'PK') throw this.unreadable();
      const wb = new ExcelJS.Workbook();
      try {
        await wb.xlsx.load(file.buffer as unknown as ArrayBuffer);
      } catch {
        throw this.unreadable();
      }
      const ws = wb.worksheets[0];
      if (!ws) throw this.unreadable();
      grid = [];
      ws.eachRow({ includeEmpty: false }, (r) => {
        const vals: string[] = [];
        for (let c = 1; c <= Math.max(r.cellCount, 12); c++) vals.push(cellText(r.getCell(c).value));
        if (vals.some((v) => v.trim() !== '')) grid.push({ line: r.number, cells: vals });
      });
    } else {
      throw badRequest('file_type', 'Format berkas harus .xlsx atau .csv.', { fields: { file: 'Format berkas harus .xlsx atau .csv.' } });
    }
    if (!grid.length) throw badRequest('file_empty', 'Berkas kosong. Pakai templat.', { fields: { file: 'Berkas kosong.' } });
    const header = grid[0].cells.map((h) => HEADER[norm(h)] ?? null);
    const missing = REQUIRED.filter(([f]) => !header.includes(f)).map(([, label]) => `"${label}"`);
    if (missing.length) {
      const list = missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(', ')} dan ${missing[missing.length - 1]}`;
      const msg = `Kolom ${list} tidak ditemukan.`;
      throw badRequest('file_columns', `${msg} Pakai templat.`, { fields: { file: msg }, missing: missing.map((m) => m.replace(/"/g, '')) });
    }
    const body = grid.slice(1);
    if (!body.length) throw badRequest('file_empty', 'Berkas hanya berisi judul kolom. Isi data pegawai di bawahnya.', { fields: { file: 'Belum ada baris data.' } });
    if (body.length > MAX_ROWS) throw badRequest('file_rows', `Berkas berisi lebih dari ${MAX_ROWS} baris.`, { fields: { file: `Maksimal ${MAX_ROWS} baris.` } });
    return body.map(({ line, cells }) => {
      const r = Object.fromEntries(FIELDS.map((f) => [f, ''])) as unknown as RowIn;
      r.row = line;
      header.forEach((f, i) => {
        if (f && !r[f]) r[f] = String(cells[i] ?? '').trim();
      });
      return r;
    });
  }

  /** Lembar "Divisi" (hanya .xlsx). null = lembar tidak ada. */
  async readSifatDivisi(file: UploadedFile | undefined): Promise<SifatDivisiIn[] | null> {
    if (!file || !file.originalname.toLowerCase().endsWith('.xlsx')) return null;
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(file.buffer as unknown as ArrayBuffer);
    } catch {
      return null;
    }
    const ws = wb.worksheets.find((w, i) => i > 0 && norm(w.name) === norm(LEMBAR_DIVISI));
    if (!ws) return null;
    let kolDiv = 1;
    let kolSifat = 2;
    const out = new Map<string, SifatDivisiIn>();
    let judul = true;
    ws.eachRow({ includeEmpty: false }, (r) => {
      const vals: string[] = [];
      for (let c = 1; c <= Math.max(r.cellCount, 2); c++) vals.push(cellText(r.getCell(c).value).trim());
      if (judul) {
        judul = false;
        const iDiv = vals.findIndex((v) => ['divisi', 'division'].includes(norm(v)));
        const iSifat = vals.findIndex((v) => ['sifatkerja', 'worknature'].includes(norm(v)));
        if (iDiv >= 0) kolDiv = iDiv + 1;
        if (iSifat >= 0) kolSifat = iSifat + 1;
        if (iDiv >= 0 || iSifat >= 0) return;
      }
      const divisi = (vals[kolDiv - 1] ?? '').trim();
      if (!divisi || out.has(lc(divisi)) || out.size >= 200) return;
      out.set(lc(divisi), { divisi: divisi.slice(0, 120), nilai: bacaSifat(vals[kolSifat - 1] ?? '') });
    });
    return [...out.values()];
  }

  /** Templat .xlsx: lembar "Pegawai" (judul kolom + contoh) dan lembar "Divisi" (Divisi | Sifat kerja, daftar pilihan). */
  async templat(): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    const peg = wb.addWorksheet('Pegawai');
    peg.addRow(TEMPLAT_KOLOM);
    peg.addRow([1, 'Nama Lengkap', 'nama@perusahaan.co.id', 'Staf', 'Divisi', 'Departemen', 'Section', 'Jakarta', '0812-3456-7890', 'Staf', '2024-01-15']);
    peg.getRow(1).font = { bold: true };
    peg.columns.forEach((c) => (c.width = 20));
    const div = wb.addWorksheet(LEMBAR_DIVISI);
    div.addRow(['Divisi', 'Sifat kerja']);
    div.addRow(['Divisi', '']);
    div.getRow(1).font = { bold: true };
    div.getColumn(1).width = 28;
    div.getColumn(2).width = 48;
    const daftar = `"${PILIHAN_SIFAT.map(([, l]) => l).join(',')}"`;
    for (let r = 2; r <= 201; r++) {
      div.getCell(r, 2).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: [daftar],
        showErrorMessage: true,
        errorTitle: 'Sifat kerja',
        error: 'Pilih dari daftar. Kosongkan bila tidak tahu.',
      };
    }
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  private unreadable() {
    return badRequest('file_unreadable', 'Berkas gagal dibaca. Pastikan formatnya .xlsx atau .csv, atau pakai templat.', { fields: { file: 'Berkas gagal dibaca.' } });
  }

  /** Nama divisi yang sudah ada (punya pegawai aktif). Kosong = struktur belum ada. */
  async existingDivisions(companyId: string): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ name: units.name })
      .from(units)
      .innerJoin(employees, and(eq(employees.divisionId, units.id), eq(employees.isActive, true)))
      .where(and(eq(units.companyId, companyId), eq(units.kind, 'division')));
    return rows.map((r) => r.name);
  }

  /** Periksa baris: dipakai pratinjau dan terapkan (server selalu memeriksa ulang). */
  validate(input: RowIn[], existingDivs: string[], allowNew: string[] = []): RowOut[] {
    const known = new Map(existingDivs.map((d) => [lc(d), d]));
    const allowed = new Set(allowNew.map(lc));
    const emails = new Map<string, RowOut>();
    const was = new Map<string, RowOut>();
    const rows: RowOut[] = input.map((r, i) => {
      const x = Object.fromEntries(FIELDS.map((f) => [f, String(r[f] ?? '').trim()])) as unknown as RowIn;
      x.email = x.email.toLowerCase();
      const line = Number(r.row);
      return { ...x, row: Number.isInteger(line) && line > 1 ? line : i + 2, issues: [] };
    });
    const divCount = new Map<string, number>();
    for (const r of rows) if (r.division) divCount.set(lc(r.division), (divCount.get(lc(r.division)) ?? 0) + 1);
    const fileDivs = [...new Set(rows.map((r) => r.division).filter(Boolean))];
    for (const r of rows) {
      const err = (field: Issue['field'], message: string) => r.issues.push({ field, message, level: 'error' });
      const warn = (field: Issue['field'], message: string) => r.issues.push({ field, message, level: 'warning' });
      if (!r.name) err('name', 'Nama kosong.');
      else if (r.name.length > 120) err('name', 'Nama terlalu panjang (maks. 120 karakter).');
      if (!r.position) err('position', 'Posisi kosong.');
      if (r.email) {
        if (!EMAIL_RE.test(r.email) || r.email.length > 200) err('email', 'Format email belum benar, mis. nama@perusahaan.co.id.');
        else {
          const prev = emails.get(r.email);
          if (prev) err('email', `Email sama dengan pegawai lain (baris ${prev.row}, ${prev.name || 'tanpa nama'}).`);
          else emails.set(r.email, r);
        }
      } else if (!r.whatsapp) warn('email', 'Tanpa email dan WhatsApp: pegawai ini diundang lewat akun (username dan kata sandi awal dicetak admin).');
      if (r.whatsapp && !waValid(r.whatsapp)) err('whatsapp', 'Nomor WhatsApp tidak valid, mis. 0812-3456-7890.');
      else if (r.whatsapp && !r.email) {
        // Tanpa email, pegawai dikenali lewat nomor WhatsApp saat data diunggah ulang: harus unik.
        const prev = was.get(waKey(r.whatsapp));
        if (prev) err('whatsapp', `Nomor WhatsApp sama dengan baris ${prev.row} (${prev.name || 'tanpa nama'}), dan keduanya tanpa email.`);
        else was.set(waKey(r.whatsapp), r);
      }
      if (!r.division) warn('division', 'Divisi kosong. Pegawai ini masuk kelompok "Tanpa divisi".');
      else if (known.size) {
        const k = known.get(lc(r.division));
        if (k) r.division = k;
        else if (!allowed.has(lc(r.division))) err('division', `Divisi "${r.division}" tidak dikenal.`);
      } else if (divCount.get(lc(r.division)) === 1 && !allowed.has(lc(r.division))) {
        const similar = fileDivs.find((d) => lc(d) !== lc(r.division) && lc(r.division).startsWith(`${lc(d)} `));
        if (similar) err('division', `Divisi "${r.division}" tidak dikenal (hanya 1 orang, mirip "${similar}").`);
      }
      if (r.joinedAt) {
        const d = parseDate(r.joinedAt);
        if (d === null) {
          warn('joinedAt', 'Tanggal masuk tidak terbaca; akan dikosongkan.');
          r.joinedAt = '';
        } else r.joinedAt = d;
      }
      for (const f of ['position', 'department', 'section', 'branch', 'level'] as const) if (r[f].length > 120) err(f, 'Isian terlalu panjang (maks. 120 karakter).');
    }
    return rows;
  }

  async preview(ctx: UserCtx, file: UploadedFile | undefined) {
    const rows = this.validate(await this.readFile(file), await this.existingDivisions(ctx.companyId!));
    // G2-2: isian sifat kerja per divisi dari lembar "Divisi" (null = lembar tidak ada; semua "Tidak tahu").
    return { ...this.summarize(rows, file?.originalname ?? ''), sifatKerja: await this.readSifatDivisi(file) };
  }

  summarize(rows: RowOut[], fileName = '') {
    const errorRows = rows.filter((r) => r.issues.some((i) => i.level === 'error')).length;
    const divisions = [...new Set(rows.map((r) => r.division).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id'));
    return { fileName, total: rows.length, ready: rows.length - errorRows, errorRows, divisions, rows };
  }

  private async waveGuard(companyId: string) {
    const w = await this.waves.current(companyId);
    if (w.status === 'scheduled') {
      throw conflict('wave_locked', 'Data pegawai tidak bisa diganti karena survei sudah dijadwalkan. Batalkan jadwal dulu di Tinjau & jadwalkan.');
    }
    if (w.status === 'running' || w.status === 'closed') {
      throw conflict('wave_locked', 'Data pegawai tidak bisa diganti karena survei sudah berjalan. Kontak per orang bisa diperbaiki dari Pemantauan.');
    }
    return w;
  }

  /**
   * Simpan hasil pratinjau (sudah diperbaiki). Pegawai dicocokkan lewat email, atau nomor WhatsApp bila tanpa email;
   * yang cocok tetap memakai ID lamanya, yang baru diberi ID otomatis. Yang tidak ada di berkas dinonaktifkan.
   */
  async apply(ctx: UserCtx, input: RowIn[], allowNew: string[], sifatKerja?: SifatDivisiIn[]) {
    const companyId = ctx.companyId!;
    const wave = await this.waveGuard(companyId);
    if (!input.length) throw badRequest('rows_empty', 'Belum ada baris untuk disimpan.');
    const rows = this.validate(input, await this.existingDivisions(companyId), allowNew);
    const bad = rows.filter((r) => r.issues.some((i) => i.level === 'error'));
    if (bad.length) {
      throw badRequest('rows_invalid', `${bad.length} baris perlu diperbaiki. Data belum disimpan.`, { ...this.summarize(rows) });
    }
    const revokeHeads: { userId: string }[] = [];
    await this.db.transaction(async (tx) => {
      const us = await tx.select().from(units).where(eq(units.companyId, companyId));
      const divByName = new Map(us.filter((u) => u.kind === 'division').map((u) => [lc(u.name), u]));
      const deptByKey = new Map(us.filter((u) => u.kind === 'department').map((u) => [`${u.parentId}|${lc(u.name)}`, u]));
      const existing = await tx.select().from(employees).where(eq(employees.companyId, companyId));
      // Pencocokan: email dulu (pegawai aktif didahulukan), lalu nomor WhatsApp, lalu nama untuk pegawai lama yang tanpa email dan WhatsApp (mis. kini diberi nomor WhatsApp).
      const urut = [...existing].sort((a, b) => Number(b.isActive) - Number(a.isActive));
      const byEmail = new Map<string, (typeof existing)[number]>();
      const byWa = new Map<string, (typeof existing)[number]>();
      const byNama = new Map<string, (typeof existing)[number]>();
      for (const e of urut) {
        if (e.email && !byEmail.has(lc(e.email))) byEmail.set(lc(e.email), e);
        if (e.whatsapp && !byWa.has(waKey(e.whatsapp))) byWa.set(waKey(e.whatsapp), e);
        if (!e.email && !e.whatsapp && !byNama.has(lc(e.name))) byNama.set(lc(e.name), e);
      }
      const idBaru = idBerikut(existing.map((e) => e.code));
      const keep = new Set<string>();
      for (const r of rows) {
        let divId: string | null = null;
        if (r.division) {
          let div = divByName.get(lc(r.division));
          if (!div) {
            [div] = await tx.insert(units).values({ companyId, name: r.division, kind: 'division' }).returning();
            divByName.set(lc(r.division), div);
          }
          divId = div.id;
        }
        let deptId: string | null = null;
        if (r.department) {
          const key = `${divId}|${lc(r.department)}`;
          let dept = deptByKey.get(key);
          if (!dept) {
            [dept] = await tx.insert(units).values({ companyId, name: r.department, kind: 'department', parentId: divId }).returning();
            deptByKey.set(key, dept);
          }
          deptId = dept.id;
        }
        const values = {
          name: r.name, position: r.position, level: r.level || null, divisionId: divId, departmentId: deptId,
          section: r.section || null, branch: r.branch || null, email: r.email || null, whatsapp: r.whatsapp || null, joinedAt: r.joinedAt || null, isActive: true,
        };
        const cocok = (r.email && byEmail.get(r.email)) || (r.whatsapp && byWa.get(waKey(r.whatsapp))) || byNama.get(lc(r.name)) || undefined; // byNama hanya berisi pegawai lama tanpa email dan WhatsApp
        const old = cocok && !keep.has(cocok.id) ? cocok : undefined;
        if (old) {
          await tx.update(employees).set(values).where(eq(employees.id, old.id));
          keep.add(old.id);
        } else {
          const [e] = await tx.insert(employees).values({ companyId, code: idBaru(), ...values }).returning({ id: employees.id });
          keep.add(e.id);
        }
      }
      const gone = existing.filter((e) => !keep.has(e.id)).map((e) => e.id);
      if (gone.length) {
        await tx.update(employees).set({ isActive: false }).where(inArray(employees.id, gone));
        await tx.delete(waveExclusions).where(and(eq(waveExclusions.waveId, wave.id), inArray(waveExclusions.employeeId, gone)));
        await tx.update(units).set({ headEmployeeId: null }).where(and(eq(units.companyId, companyId), inArray(units.headEmployeeId, gone)));
        const roles = await tx
          .select({ id: userRoles.id, userId: userRoles.userId })
          .from(userRoles)
          .where(and(eq(userRoles.companyId, companyId), eq(userRoles.role, 'unit_head'), isNull(userRoles.deactivatedAt), inArray(userRoles.employeeId, gone)));
        for (const r of roles) {
          await tx.update(userRoles).set({ deactivatedAt: new Date() }).where(eq(userRoles.id, r.id));
          revokeHeads.push(r);
        }
      }
    });
    for (const r of revokeHeads) await this.revokeRoleSessions(r.userId, companyId, 'unit_head');
    const divisions = [...new Set(rows.map((r) => r.division).filter(Boolean))];
    await this.audit.log(ctx, 'terapkan_data_pegawai', { type: 'employees', new: { pegawai: rows.length, divisi: divisions.length } });
    const autoHeads = await this.autoHeads(ctx);
    const sifat = sifatKerja ? await this.simpanSifatDivisi(ctx, wave.id, sifatKerja) : 0;
    return { saved: rows.length, divisions: divisions.length, autoHeads, sifatKerja: sifat };
  }

  /**
   * G2-2: isian admin sifat kerja per divisi saat unggah (lembar "Divisi", bisa diubah di layar sebelum Simpan).
   * Divisi yang tidak disebut = "Tidak tahu". Divisi yang sudah dijawab kepala divisinya tidak diubah.
   */
  private async simpanSifatDivisi(ctx: UserCtx, waveId: string, isian: SifatDivisiIn[]) {
    const companyId = ctx.companyId!;
    const divs = await this.db.select().from(units).where(and(eq(units.companyId, companyId), eq(units.kind, 'division')));
    const aktif = await this.db
      .select({ divisionId: employees.divisionId })
      .from(employees)
      .where(and(eq(employees.companyId, companyId), eq(employees.isActive, true)));
    const dipakai = new Set(aktif.map((a) => a.divisionId));
    const nilai = new Map(isian.map((x) => [lc(x.divisi), x.nilai]));
    const now = new Date();
    const ringkas: Record<string, SifatKerja> = {};
    for (const d of divs.filter((x) => dipakai.has(x.id))) {
      const v = nilai.get(lc(d.name)) ?? 'tidak_tahu';
      await this.db.insert(unitWorkNatures).values({ companyId, waveId, unitId: d.id }).onConflictDoNothing();
      const upd = await this.db
        .update(unitWorkNatures)
        .set({ adminValue: v, adminSetBy: ctx.userId, adminSetAt: now, updatedAt: now })
        .where(and(eq(unitWorkNatures.companyId, companyId), eq(unitWorkNatures.waveId, waveId), eq(unitWorkNatures.unitId, d.id), isNull(unitWorkNatures.headValue)))
        .returning({ unitId: unitWorkNatures.unitId });
      if (upd.length) ringkas[d.name] = v;
    }
    if (Object.keys(ringkas).length) {
      await this.audit.log(ctx, 'isi_sifat_kerja_admin', { type: 'unit_work_nature', new: { sumber: 'unggah', divisi: ringkas } });
    }
    return Object.keys(ringkas).length;
  }

  /** Divisi tanpa pimpinan: bila tepat satu anggota berposisi/level "Kepala divisi" (atau sebutan perusahaan), tetapkan otomatis. */
  private async autoHeads(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const [c] = await this.db.select().from(companies).where(eq(companies.id, companyId)).limit(1);
    const divs = await this.db.select().from(units).where(and(eq(units.companyId, companyId), eq(units.kind, 'division'), isNull(units.headEmployeeId)));
    const out: string[] = [];
    for (const d of divs) {
      const members = await this.db.select().from(employees).where(and(eq(employees.divisionId, d.id), eq(employees.isActive, true)));
      const title = lc(c.unitHeadTitle);
      const cand = members.filter((e) => /^(kepala (divisi|unit)|head of)/i.test(e.position) || lc(e.position).startsWith(title) || lc(e.level ?? '') === title);
      if (cand.length === 1) {
        await this.assignHead(ctx, d.id, cand[0].id);
        out.push(`${d.name}: ${cand[0].name}`);
      }
    }
    return out;
  }

  /** Cabut sesi pengguna yang sedang memakai peran ini di perusahaan ini. */
  async revokeRoleSessions(userId: string, companyId: string, role: Role) {
    await this.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.userId, userId), eq(sessions.companyId, companyId), eq(sessions.activeRole, role), isNull(sessions.revokedAt)));
  }

  // ---------- Daftar ----------
  async list(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const [company] = await this.db.select().from(companies).where(eq(companies.id, companyId)).limit(1);
    const wave = await this.waves.current(companyId);
    const us = await this.db.select().from(units).where(eq(units.companyId, companyId)).orderBy(asc(units.name));
    const unitName = new Map(us.map((u) => [u.id, u.name]));
    const emps = await this.db
      .select()
      .from(employees)
      .where(and(eq(employees.companyId, companyId), eq(employees.isActive, true)))
      .orderBy(asc(employees.code));
    const empById = new Map(emps.map((e) => [e.id, e]));
    const divisions = us
      .filter((u) => u.kind === 'division')
      .map((d) => {
        const members = emps.filter((e) => e.divisionId === d.id);
        const head = d.headEmployeeId ? empById.get(d.headEmployeeId) : undefined;
        return {
          id: d.id,
          name: d.name,
          count: members.length,
          head: head ? { employeeId: head.id, name: head.name, code: head.code, hasEmail: !!head.email } : null,
          departments: us.filter((x) => x.parentId === d.id).map((x) => ({ id: x.id, name: x.name, count: members.filter((e) => e.departmentId === x.id).length })).filter((x) => x.count > 0),
        };
      })
      .filter((d) => d.count > 0);
    // US-63: acuan = tanggal survei dibuka bila sudah dijadwalkan, selain itu hari ini.
    const acuan = wave.startsAt ?? new Date();
    const baru = new Set(emps.filter((e) => isNewHire(e.joinedAt, acuan)).map((e) => e.id));
    return {
      pegawaiBaru: { jumlah: baru.size, tanpaTanggal: emps.filter((e) => !e.joinedAt).length, batasBulan: MASA_KERJA_MIN_BULAN, acuan, acuanJadwal: !!wave.startsAt },
      unitHeadTitle: company.unitHeadTitle,
      companyName: company.name,
      waveStatus: wave.status,
      canReplace: wave.status === 'draft',
      missingHeads: divisions.filter((d) => !d.head).map((d) => d.name),
      branches: [...new Set(emps.map((e) => e.branch).filter((b): b is string => !!b))].sort(),
      tanpaDivisi: emps.filter((e) => !e.divisionId).length,
      divisions,
      employees: emps.map((e) => ({
        id: e.id, code: e.code, name: e.name, position: e.position, level: e.level,
        divisionId: e.divisionId, division: e.divisionId ? unitName.get(e.divisionId) ?? '' : '',
        departmentId: e.departmentId, department: e.departmentId ? unitName.get(e.departmentId) ?? '' : '',
        section: e.section, branch: e.branch, email: e.email, whatsapp: e.whatsapp, joinedAt: e.joinedAt, channel: channelOf(e), pegawaiBaru: baru.has(e.id),
      })),
    };
  }

  async update(ctx: UserCtx, id: string, patch: Partial<{ name: string; position: string; section: string | null; branch: string | null; email: string | null; whatsapp: string | null; level: string | null }>) {
    const companyId = ctx.companyId!;
    const [e] = await this.db.select().from(employees).where(and(eq(employees.id, id), eq(employees.companyId, companyId), eq(employees.isActive, true))).limit(1);
    if (!e) throw notFound('Pegawai tidak ditemukan.');
    const fields: Record<string, string> = {};
    const next = { ...patch };
    if (next.email !== undefined) next.email = next.email ? next.email.trim().toLowerCase() : null;
    if (next.whatsapp !== undefined) next.whatsapp = next.whatsapp ? next.whatsapp.trim() : null;
    if (next.email) {
      if (!EMAIL_RE.test(next.email)) fields.email = 'Format email belum benar, mis. nama@perusahaan.co.id.';
      else {
        const [dup] = await this.db
          .select({ code: employees.code, name: employees.name })
          .from(employees)
          .where(and(eq(employees.companyId, companyId), eq(employees.email, next.email), eq(employees.isActive, true), ne(employees.id, id)))
          .limit(1);
        if (dup) fields.email = `Email sama dengan pegawai lain (${dup.code} ${dup.name}).`;
      }
    }
    if (next.whatsapp && !waValid(next.whatsapp)) fields.whatsapp = 'Nomor WhatsApp tidak valid, mis. 0812-3456-7890.';
    if (next.name !== undefined && !next.name.trim()) fields.name = 'Nama wajib diisi.';
    if (next.position !== undefined && !next.position.trim()) fields.position = 'Posisi wajib diisi.';
    if (Object.keys(fields).length) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields });
    const old: Record<string, unknown> = {};
    const neu: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(next)) {
      const ov = (e as Record<string, unknown>)[k] ?? null;
      if (v !== undefined && ov !== v) {
        old[k] = ov;
        neu[k] = v;
      }
    }
    if (!Object.keys(neu).length) return { changed: false };
    await this.db.update(employees).set(neu).where(eq(employees.id, id));
    await this.audit.log(ctx, 'ubah_pegawai', { type: 'employee', id, old: { kode: e.code, ...old }, new: neu });
    return { changed: true };
  }

  // ---------- Kepala unit ----------
  async findOrCreateUser(email: string, name: string) {
    const key = email.trim().toLowerCase();
    const [u] = await this.db.select().from(users).where(eq(users.email, key)).limit(1);
    if (u) return u;
    const [n] = await this.db
      .insert(users)
      .values({ email: key, name: name.trim(), passwordHash: await bcrypt.hash(newToken(), 8) })
      .returning();
    return n;
  }

  /** Cabut satu peran; sesi yang memakai peran itu di perusahaan ini langsung dicabut. */
  async deactivateRole(roleId: string, userId: string, companyId: string, role: Role) {
    await this.db.update(userRoles).set({ deactivatedAt: new Date() }).where(eq(userRoles.id, roleId));
    await this.revokeRoleSessions(userId, companyId, role);
    // Tidak ada peran aktif lain → semua sesi pengguna ini dicabut.
    const [other] = await this.db.select({ id: userRoles.id }).from(userRoles).where(and(eq(userRoles.userId, userId), isNull(userRoles.deactivatedAt))).limit(1);
    if (!other) await this.db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
  }

  async assignHead(ctx: UserCtx, unitId: string, employeeId: string) {
    const companyId = ctx.companyId!;
    const [unit] = await this.db.select().from(units).where(and(eq(units.id, unitId), eq(units.companyId, companyId), eq(units.kind, 'division'))).limit(1);
    if (!unit) throw notFound('Divisi tidak ditemukan.');
    const [emp] = await this.db
      .select()
      .from(employees)
      .where(and(eq(employees.id, employeeId), eq(employees.companyId, companyId), eq(employees.isActive, true)))
      .limit(1);
    if (!emp) throw badRequest('validation', 'Pilih pegawai dari daftar.', { fields: { employeeId: 'Pilih pegawai dari daftar.' } });
    const oldHead = unit.headEmployeeId
      ? (await this.db.select({ name: employees.name }).from(employees).where(eq(employees.id, unit.headEmployeeId)).limit(1))[0]
      : undefined;
    const roles = await this.db
      .select()
      .from(userRoles)
      .where(and(eq(userRoles.companyId, companyId), eq(userRoles.role, 'unit_head'), eq(userRoles.unitId, unitId), isNull(userRoles.deactivatedAt)));
    for (const r of roles) if (r.employeeId !== emp.id) await this.deactivateRole(r.id, r.userId, companyId, 'unit_head');
    await this.db.update(units).set({ headEmployeeId: emp.id }).where(eq(units.id, unitId));
    let roleId: string | null = roles.find((r) => r.employeeId === emp.id)?.id ?? null;
    if (!roleId && emp.email) {
      const u = await this.findOrCreateUser(emp.email, emp.name);
      const [r] = await this.db
        .insert(userRoles)
        .values({ userId: u.id, companyId, role: 'unit_head', unitId, employeeId: emp.id, createdBy: ctx.userId })
        .returning({ id: userRoles.id });
      roleId = r.id;
    }
    if (unit.headEmployeeId !== emp.id) {
      await this.audit.log(ctx, 'tetapkan_kepala_unit', { type: 'unit', id: unitId, old: oldHead ? { kepala: oldHead.name } : null, new: { divisi: unit.name, kepala: emp.name } });
    }
    return { roleId, hasEmail: !!emp.email };
  }

  async setTitle(ctx: UserCtx, title: string) {
    const [c] = await this.db.select().from(companies).where(eq(companies.id, ctx.companyId!)).limit(1);
    if (c.unitHeadTitle === title) return;
    await this.db.update(companies).set({ unitHeadTitle: title }).where(eq(companies.id, c.id));
    await this.audit.log(ctx, 'ubah_sebutan_pimpinan', { type: 'company', id: c.id, old: { sebutan: c.unitHeadTitle }, new: { sebutan: title } });
  }
}
