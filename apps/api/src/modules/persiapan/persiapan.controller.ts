import {
  Body, CallHandler, Controller, Delete, ExecutionContext, Get, HttpCode, Injectable, NestInterceptor, Param, ParseUUIDPipe, Patch, PayloadTooLargeException,
  Post, Put, Query, Res, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { catchError, throwError } from 'rxjs';
import { z } from 'zod';
import { CurrentCtx, Roles } from '../../common/auth/decorators';
import type { UserCtx } from '../../common/auth/context';
import { ZodPipe } from '../../common/zod.pipe';
import { badRequest } from '../../common/errors';
import { PegawaiService, type UploadedFile as Upl, MAX_ROWS } from './pegawai.service';
import { PersiapanService } from './persiapan.service';
import { InvitationService } from './invitation.service';
import { PenggunaService } from './pengguna.service';

/** Ubah error ukuran dari multer menjadi pesan Indonesia. */
@Injectable()
class UploadErrors implements NestInterceptor {
  intercept(_: ExecutionContext, next: CallHandler) {
    return next.handle().pipe(
      catchError((e) =>
        throwError(() =>
          e instanceof PayloadTooLargeException ? badRequest('file_size', 'Berkas lebih dari 5 MB.', { fields: { file: 'Ukuran maksimal 5 MB.' } }) : e,
        ),
      ),
    );
  }
}

const str = (max: number) => z.string().trim().max(max, `Maksimal ${max} karakter.`);
const RowSchema = z.object({
  name: str(120), position: str(120).default(''), department: str(120).default(''), division: str(120).default(''), section: str(120).default(''),
  branch: str(120).default(''), email: str(200).default(''), whatsapp: str(40).default(''), level: str(120).default(''), joinedAt: str(20).default(''),
  row: z.number().int().min(2).max(1_000_000).optional(),
});
const ApplySchema = z.object({
  rows: z.array(RowSchema).min(1, 'Belum ada baris untuk disimpan.').max(MAX_ROWS),
  allowNewDivisions: z.array(str(120)).max(200).default([]),
  /** G2-2: sifat kerja per divisi dari lembar "Divisi" (bisa diubah di layar). Tidak dikirim = isian tidak diubah. */
  sifatKerja: z
    .array(z.object({ divisi: str(120).min(1), nilai: z.enum(['mandiri', 'saling', 'melayani', 'tidak_tahu'], { errorMap: () => ({ message: 'Pilih satu sifat kerja.' }) }) }))
    .max(200)
    .optional(),
});
const nullableStr = (max: number) => z.union([str(max), z.null()]).optional();
const PatchSchema = z.object({
  name: str(120).min(1, 'Nama wajib diisi.').optional(),
  position: str(120).optional(),
  section: nullableStr(120),
  branch: nullableStr(120),
  email: nullableStr(200),
  whatsapp: nullableStr(40),
  level: nullableStr(120),
});
const HeadSchema = z.object({ employeeId: z.string().uuid('Pilih pegawai dari daftar.') });
const TitleSchema = z.object({ unitHeadTitle: str(40).min(2, 'Isi sebutan pimpinan unit.') });
const NetworksSchema = z.object({ networks: z.array(z.string().max(60)).max(20) });
const KodeSchema = z.string().regex(/^[A-Z]{2,4}-\d{1,5}$/, 'Kode tidak dikenal.');
const SyaratSchema = z.object({ code: KodeSchema, jawab: z.enum(['ya', 'tidak']) });
const TANYA = /^(apakah|apa|bagaimana|mengapa|kenapa|berapa|kapan|di ?mana)\b/i;
const BankItemSchema = z
  .object({
    /** A3b: jenis jawaban. Kosong = pilih rekan (seperti sebelumnya). */
    jenis: z.enum(['rekan', 'ya_tidak', 'divisi', 'teks']).default('rekan'),
    jaringan: z.string().max(60).nullable().default(null),
    jaringanBaru: z
      .object({
        label: z
          .string()
          .trim()
          .min(3, 'Nama jaringan paling sedikit 3 karakter.')
          .max(40, 'Nama jaringan paling banyak 40 karakter.')
          .refine((t) => /\p{L}{2,}/u.test(t), 'Nama jaringan harus berupa kata, mis. "Berbagi pengetahuan".'),
        keterangan: z.string().trim().max(80, 'Keterangan paling banyak 80 karakter.').nullable().optional(),
      })
      .nullable()
      .default(null),
    aspek: z.string().trim().min(3, 'Tulis aspek yang diukur, paling sedikit 3 karakter.').max(60, 'Aspek paling banyak 60 karakter.'),
    teks: z
      .string()
      .trim()
      .min(15, 'Pertanyaan terlalu pendek. Tulis paling sedikit 15 karakter.')
      .max(250, 'Pertanyaan paling banyak 250 karakter.')
      .refine((t) => t.endsWith('?'), 'Akhiri pertanyaan dengan tanda tanya.'),
    dariPustaka: z.string().max(20).nullable().optional(),
    maksPilihan: z.union([z.literal(3), z.literal(5)]).nullable().optional(),
    syarat: SyaratSchema.nullable().optional(),
  })
  .superRefine((v, c) => {
    if (v.jenis === 'rekan') {
      if (!v.jaringan && !v.jaringanBaru) c.addIssue({ code: 'custom', message: 'Pilih jaringan, atau buat jaringan baru.', path: ['jaringan'] });
      // Pertanyaan ya/tidak ("Apakah …", "Apa …") tidak bisa dijawab dengan memilih rekan.
      if (TANYA.test(v.teks))
        c.addIssue({ code: 'custom', path: ['teks'], message: 'Pertanyaan ini dijawab ya/tidak atau dengan uraian. Ubah agar dijawab dengan memilih rekan, mis. "Siapa rekan yang …?", atau ganti jenis jawabannya.' });
      else if (!/\b(siapa|kepada siapa|dengan siapa|rekan)\b/i.test(v.teks))
        c.addIssue({ code: 'custom', path: ['teks'], message: 'Pertanyaan harus dijawab dengan memilih nama rekan, mis. diawali "Siapa", "Kepada siapa", atau "Dengan siapa".' });
    }
    if (v.jenis === 'ya_tidak' && !/^(apakah|adakah|pernahkah|sudahkah|bisakah)\b/i.test(v.teks))
      c.addIssue({ code: 'custom', path: ['teks'], message: 'Pertanyaan Ya atau Tidak sebaiknya diawali "Apakah", mis. "Apakah ada divisi lain yang …?".' });
    if (v.jenis === 'divisi' && !/\b(divisi|departemen|unit|bagian)\b/i.test(v.teks))
      c.addIssue({ code: 'custom', path: ['teks'], message: 'Pertanyaan pilih divisi harus menyebut divisi atau departemen, mis. "Divisi mana yang …?".' });
  });
const UseBankSchema = z.object({ pakai: z.boolean(), lanjutan: z.enum(['hapus', 'selalu']).optional() });
const PaketSchema = z.object({ pakai: z.boolean(), lanjutan: z.enum(['hapus', 'selalu']).optional() });
const UrutanSchema = z.object({ code: KodeSchema, arah: z.enum(['naik', 'turun']) });
const SyaratBodySchema = z.object({ syarat: SyaratSchema.nullable() });
const KoreksiSchema = z.object({
  code: KodeSchema,
  teks: z.string().trim().min(10, 'Pertanyaan terlalu pendek.').max(250, 'Pertanyaan paling banyak 250 karakter.'),
  alasan: z.string().trim().min(5, 'Tulis alasan koreksi, mis. "Salah ketik: kordinasi → koordinasi".').max(200, 'Alasan paling banyak 200 karakter.'),
});
const dateRe = /^\d{4}-\d{2}-\d{2}$/;
const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
const ScheduleSchema = z.object({
  startDate: z.string().regex(dateRe, 'Isi tanggal dibuka.'),
  startTime: z.string().regex(timeRe, 'Isi jam dibuka.'),
  endDate: z.string().regex(dateRe, 'Isi tanggal ditutup.'),
  endTime: z.string().regex(timeRe, 'Isi jam ditutup.'),
  remindersEnabled: z.boolean().default(true),
  reminderTime: z.string().regex(timeRe, 'Pilih jam kirim.').default('09:00'),
  reminderDays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  thresholdTotal: z.coerce.number({ invalid_type_error: 'Isi angka 50 sampai 100.' }).int('Isi bilangan bulat.').min(50, 'Isi angka 50 sampai 100.').max(100, 'Isi angka 50 sampai 100.'),
  thresholdUnit: z.coerce.number({ invalid_type_error: 'Isi angka 50 sampai 100.' }).int('Isi bilangan bulat.').min(50, 'Isi angka 50 sampai 100.').max(100, 'Isi angka 50 sampai 100.'),
});
const ExcludeSchema = z.object({
  employeeId: z.string({ required_error: 'Pilih pegawai dari daftar.' }).uuid('Pilih pegawai dari daftar.'),
  reason: z.enum(['long_leave', 'leaving', 'new_joiner', 'other'], { errorMap: () => ({ message: 'Alasan wajib dipilih.' }) }),
  note: z.union([str(80), z.null()]).optional(),
});
const PasswordSchema = z.object({ password: z.string().min(1, 'Masukkan kata sandi akun Anda untuk melanjutkan.').max(200) });
const InviteSchema = z.object({
  email: z.string().trim().toLowerCase().email('Masukkan email yang valid, contoh nama@perusahaan.co.id.').max(200),
  name: str(120).min(1, 'Isi nama.'),
  role: z.enum(['company_admin', 'analyst', 'hr_manager', 'unit_head', 'management'], { errorMap: () => ({ message: 'Pilih satu peran.' }) }),
  unitId: z.string().uuid('Pilih divisi.').nullable().optional(),
  isPartner: z.boolean().optional(),
  expiresAt: z.string().regex(dateRe, 'Isi tanggal akses berakhir.').nullable().optional(),
  confirmDual: z.boolean().optional(),
  alasan: z.string().max(300, 'Alasan paling banyak 300 karakter.').nullable().optional(),
});
const PengantarSchema = z.object({
  undangan: z.string().max(5000).nullable().optional(),
  pengingat: z.string().max(5000).nullable().optional(),
  halaman: z.string().max(5000).nullable().optional(),
  nama: z.string().max(1000).nullable().optional(),
  jabatan: z.string().max(1000).nullable().optional(),
});
const PageSchema = z.object({ page: z.coerce.number().int().min(1).max(100000).default(1) });

@Controller()
export class PersiapanController {
  constructor(
    private readonly pegawai: PegawaiService,
    private readonly svc: PersiapanService,
    private readonly inv: InvitationService,
    private readonly users: PenggunaService,
  ) {}

  // A1
  @Get('admin/beranda')
  @Roles('company_admin')
  async beranda(@CurrentCtx() ctx: UserCtx) {
    await this.inv.sendDueForCompany(ctx.companyId);
    return this.svc.beranda(ctx);
  }

  // A2
  @Get('admin/pegawai')
  @Roles('company_admin')
  listPegawai(@CurrentCtx() ctx: UserCtx) {
    return this.pegawai.list(ctx);
  }

  @Post('admin/pegawai/pratinjau')
  @HttpCode(200)
  @Roles('company_admin')
  @UseInterceptors(UploadErrors, FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  pratinjau(@CurrentCtx() ctx: UserCtx, @UploadedFile() file: Upl | undefined) {
    return this.pegawai.preview(ctx, file);
  }

  @Post('admin/pegawai/terapkan')
  @HttpCode(200)
  @Roles('company_admin')
  terapkan(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(ApplySchema)) b: z.infer<typeof ApplySchema>) {
    return this.pegawai.apply(ctx, b.rows, b.allowNewDivisions, b.sifatKerja);
  }

  /** Templat .xlsx dengan lembar "Pegawai" dan "Divisi" (sifat kerja per divisi, daftar pilihan). */
  @Get('admin/pegawai/templat.xlsx')
  @Roles('company_admin')
  async templat(@Res() res: Response) {
    const buf = await this.pegawai.templat();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="templat-data-pegawai.xlsx"');
    res.setHeader('Cache-Control', 'no-store');
    res.send(buf);
  }

  @Patch('admin/pegawai/:id')
  @Roles('company_admin')
  ubahPegawai(@CurrentCtx() ctx: UserCtx, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(PatchSchema)) b: z.infer<typeof PatchSchema>) {
    return this.pegawai.update(ctx, id, b);
  }

  @Put('admin/unit/:unitId/kepala')
  @Roles('company_admin')
  kepala(@CurrentCtx() ctx: UserCtx, @Param('unitId', ParseUUIDPipe) unitId: string, @Body(new ZodPipe(HeadSchema)) b: z.infer<typeof HeadSchema>) {
    return this.pegawai.assignHead(ctx, unitId, b.employeeId);
  }

  @Put('admin/perusahaan/sebutan')
  @Roles('company_admin')
  async sebutan(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(TitleSchema)) b: z.infer<typeof TitleSchema>) {
    await this.pegawai.setTitle(ctx, b.unitHeadTitle);
    return { ok: true };
  }

  // A3
  @Get('admin/kuesioner')
  @Roles('company_admin', 'analyst')
  kuesioner(@CurrentCtx() ctx: UserCtx) {
    return this.svc.kuesioner(ctx);
  }

  @Put('admin/kuesioner/jaringan')
  @Roles('analyst')
  async jaringan(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(NetworksSchema)) b: z.infer<typeof NetworksSchema>) {
    await this.svc.setNetworks(ctx, b.networks);
    return this.svc.kuesioner(ctx);
  }

  @Post('admin/kuesioner/bank')
  @HttpCode(200)
  @Roles('analyst')
  async tambahBank(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(BankItemSchema)) b: z.infer<typeof BankItemSchema>) {
    await this.svc.addBankItem(ctx, b);
    return this.svc.kuesioner(ctx);
  }

  @Put('admin/kuesioner/bank/:code')
  @Roles('analyst')
  async pakaiBank(
    @CurrentCtx() ctx: UserCtx,
    @Param('code', new ZodPipe(z.string().regex(/^KHS-\d{1,5}$/, 'Kode tidak dikenal.'))) code: string,
    @Body(new ZodPipe(UseBankSchema)) b: z.infer<typeof UseBankSchema>,
  ) {
    await this.svc.useBankItem(ctx, code, b.pakai, b.lanjutan);
    return this.svc.kuesioner(ctx);
  }

  @Put('admin/kuesioner/paket/:key')
  @Roles('analyst')
  async paket(
    @CurrentCtx() ctx: UserCtx,
    @Param('key', new ZodPipe(z.enum(['hambatan']))) key: string,
    @Body(new ZodPipe(PaketSchema)) b: z.infer<typeof PaketSchema>,
  ) {
    await this.svc.setPaket(ctx, key, b.pakai, b.lanjutan);
    return this.svc.kuesioner(ctx);
  }

  @Post('admin/kuesioner/urutan')
  @HttpCode(200)
  @Roles('analyst')
  async urutan(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(UrutanSchema)) b: z.infer<typeof UrutanSchema>) {
    await this.svc.move(ctx, b.code, b.arah);
    return this.svc.kuesioner(ctx);
  }

  @Put('admin/kuesioner/syarat/:code')
  @Roles('analyst')
  async syarat(
    @CurrentCtx() ctx: UserCtx,
    @Param('code', new ZodPipe(KodeSchema)) code: string,
    @Body(new ZodPipe(SyaratBodySchema)) b: z.infer<typeof SyaratBodySchema>,
  ) {
    await this.svc.setSyarat(ctx, code, b.syarat);
    return this.svc.kuesioner(ctx);
  }

  /** A3b 4b: koreksi teks (salah ketik) oleh admin perusahaan atau tim analis, juga setelah dikunci. */
  @Post('admin/kuesioner/koreksi')
  @HttpCode(200)
  @Roles('company_admin', 'analyst')
  async koreksi(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(KoreksiSchema)) b: z.infer<typeof KoreksiSchema>) {
    await this.svc.koreksiTeks(ctx, b);
    return this.svc.kuesioner(ctx);
  }

  @Post('admin/kuesioner/kunci')
  @HttpCode(200)
  @Roles('analyst')
  async kunci(@CurrentCtx() ctx: UserCtx) {
    await this.svc.lock(ctx);
    return this.svc.kuesioner(ctx);
  }

  @Post('admin/kuesioner/buka-kunci')
  @HttpCode(200)
  @Roles('analyst')
  async bukaKunci(@CurrentCtx() ctx: UserCtx) {
    await this.svc.unlock(ctx);
    return this.svc.kuesioner(ctx);
  }

  // A4
  @Get('admin/jadwal')
  @Roles('company_admin')
  jadwal(@CurrentCtx() ctx: UserCtx) {
    return this.svc.jadwal(ctx);
  }

  @Put('admin/jadwal')
  @Roles('company_admin')
  async simpanJadwal(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(ScheduleSchema)) b: z.infer<typeof ScheduleSchema>) {
    await this.svc.saveJadwal(ctx, b);
    return this.svc.jadwal(ctx);
  }

  @Get('admin/pengantar')
  @Roles('company_admin')
  pengantar(@CurrentCtx() ctx: UserCtx) {
    return this.svc.pengantar(ctx);
  }

  @Put('admin/pengantar')
  @Roles('company_admin')
  simpanPengantar(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(PengantarSchema)) dto: z.infer<typeof PengantarSchema>) {
    return this.svc.simpanPengantar(ctx, dto);
  }

  @Get('admin/jadwal/dikeluarkan')
  @Roles('company_admin')
  dikeluarkan(@CurrentCtx() ctx: UserCtx) {
    return this.svc.listExclusions(ctx);
  }

  @Post('admin/jadwal/dikeluarkan')
  @HttpCode(200)
  @Roles('company_admin')
  async keluarkan(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(ExcludeSchema)) b: z.infer<typeof ExcludeSchema>) {
    await this.svc.exclude(ctx, b.employeeId, b.reason, b.note);
    return this.svc.listExclusions(ctx);
  }

  @Delete('admin/jadwal/dikeluarkan/:employeeId')
  @Roles('company_admin')
  async undangKembali(@CurrentCtx() ctx: UserCtx, @Param('employeeId', ParseUUIDPipe) employeeId: string) {
    await this.svc.include(ctx, employeeId);
    return this.svc.listExclusions(ctx);
  }

  // A5
  @Get('admin/tinjau')
  @Roles('company_admin')
  async tinjau(@CurrentCtx() ctx: UserCtx) {
    await this.inv.sendDueForCompany(ctx.companyId);
    return this.svc.tinjau(ctx);
  }

  @Post('admin/tinjau/jadwalkan')
  @HttpCode(200)
  @Roles('company_admin')
  jadwalkan(@CurrentCtx() ctx: UserCtx) {
    return this.inv.schedule(ctx);
  }

  @Post('admin/tinjau/batalkan')
  @HttpCode(200)
  @Roles('company_admin')
  batalkan(@CurrentCtx() ctx: UserCtx) {
    return this.inv.cancel(ctx);
  }

  @Post('admin/akun/unduh')
  @HttpCode(200)
  @Roles('company_admin')
  async unduhAkun(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(PasswordSchema)) b: z.infer<typeof PasswordSchema>, @Res() res: Response) {
    const f = await this.inv.downloadAccounts(ctx, b.password);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${f.fileName}"`);
    res.setHeader('X-Jumlah-Akun', String(f.count));
    res.send(f.buffer);
  }

  // A6
  @Get('admin/pengguna')
  @Roles('company_admin')
  pengguna(@CurrentCtx() ctx: UserCtx) {
    return this.users.list(ctx);
  }

  @Post('admin/pengguna/undang')
  @HttpCode(200)
  @Roles('company_admin')
  undang(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(InviteSchema)) b: z.infer<typeof InviteSchema>) {
    return this.users.invite(ctx, b);
  }

  @Post('admin/pengguna/:roleId/kirim-ulang')
  @HttpCode(200)
  @Roles('company_admin')
  kirimUlang(@CurrentCtx() ctx: UserCtx, @Param('roleId', ParseUUIDPipe) roleId: string) {
    return this.users.resend(ctx, roleId);
  }

  @Post('admin/pengguna/:roleId/nonaktifkan')
  @HttpCode(200)
  @Roles('company_admin')
  async nonaktifkan(@CurrentCtx() ctx: UserCtx, @Param('roleId', ParseUUIDPipe) roleId: string) {
    await this.users.deactivate(ctx, roleId);
    return { ok: true };
  }

  // Riwayat
  @Get('admin/riwayat')
  @Roles('company_admin')
  riwayat(@CurrentCtx() ctx: UserCtx, @Query(new ZodPipe(PageSchema)) q: z.infer<typeof PageSchema>) {
    return this.svc.riwayat(ctx, q.page);
  }
}
