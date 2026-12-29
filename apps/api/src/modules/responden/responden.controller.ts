import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { CurrentCtx, Public, RespondentOnly } from '../../common/auth/decorators';
import type { RespondentCtx } from '../../common/auth/context';
import { ZodPipe } from '../../common/zod.pipe';
import { RespondenService } from './responden.service';
import { notFound } from '../../common/errors';
import { PerubahanAksesService } from '../../common/perubahan-akses.service';

const TokenDto = z.object({ token: z.string().trim().min(10, 'Tautan tidak lengkap.').max(200) });
const RequestLinkDto = TokenDto.extend({ alasan: z.enum(['baru', 'bukan_saya']).default('baru'), yakin: z.boolean().optional() }).refine(
  (v) => v.alasan !== 'bukan_saya' || v.yakin === true,
  { message: 'Centang pernyataan bahwa tautan ini bukan untuk Anda.', path: ['yakin'] },
);
/** MVP-B1d: laporan "Saya bukan …" hanya sesudah orangnya mencentang pernyataan di layar konfirmasi. */
const NotMeDto = z.object({ yakin: z.literal(true, { errorMap: () => ({ message: 'Centang pernyataan bahwa tautan ini bukan untuk Anda.' }) }) });
const AccountDto = z.object({
  p: z.string().trim().min(1, 'Tautan masuk tidak lengkap. Minta tautan masuk ke admin perusahaan.').max(100),
  username: z.string().trim().min(1, 'Isi username Anda.').max(100),
  password: z.string().min(1, 'Isi kata sandi Anda.').max(200),
});
const ForgotDto = z.object({
  p: z.string().trim().min(1).max(100),
  kontak: z.string().trim().min(1, 'Isi email atau nomor WhatsApp Anda.').max(200),
});
const PasswordDto = z.object({
  password: z
    .string()
    .min(10, 'Minimal 10 karakter.')
    .max(200)
    .regex(/[A-Za-z]/, 'Gunakan huruf dan angka.')
    .regex(/\d/, 'Gunakan huruf dan angka.'),
});
/** US-62: alasan tidak ikut wajib dipilih; dua pilihan butuh isian. */
const AlasanDto = z.discriminatedUnion(
  'kategori',
  [
    z.object({
      kategori: z.literal('masa_kerja_singkat'),
      detail: z.string({ required_error: 'Tulis berapa lama Anda sudah bekerja.' }).trim().min(1, 'Tulis berapa lama Anda sudah bekerja.').max(60, 'Maksimal 60 karakter.'),
    }),
    z.object({ kategori: z.literal('cuti_panjang') }),
    z.object({
      kategori: z.literal('lainnya'),
      detail: z.string({ required_error: 'Tulis alasan Anda.' }).trim().min(1, 'Tulis alasan Anda.').max(300, 'Maksimal 300 karakter.'),
    }),
  ],
  { errorMap: () => ({ message: 'Pilih alasan Anda tidak ikut.' }) },
);
const ConsentDto = z.discriminatedUnion('agree', [
  z.object({ agree: z.literal(true), researchOptIn: z.boolean().default(false) }),
  z.object({
    agree: z.literal(false),
    alasan: AlasanDto,
  }),
], { errorMap: () => ({ message: 'Pilih mulai mengisi atau tidak ikut.' }) });
const AnswerDto = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('none') }),
  z.object({
    mode: z.literal('picks'),
    employeeIds: z.array(z.string().uuid('Data rekan tidak valid.')).max(50),
    shownOrder: z.record(z.string(), z.number().int().min(0).max(10_000)).optional(),
  }),
  // A3b: jenis jawaban lain.
  z.object({ mode: z.literal('ya_tidak'), nilai: z.enum(['ya', 'tidak'], { errorMap: () => ({ message: 'Pilih Ya atau Tidak.' }) }) }),
  z.object({ mode: z.literal('divisi'), unitIds: z.array(z.string().uuid('Data divisi tidak valid.')).max(10) }),
  z.object({ mode: z.literal('teks'), teks: z.string().max(2000, 'Jawaban terlalu panjang.') }),
]);
const SubmitDto = z.object({ confirmPattern: z.boolean().optional() });
const opt = z.string().trim().max(120).optional().transform((v) => (v ? v : undefined));
const SearchDto = z.object({
  q: z.string().max(100).optional(),
  divisi: opt,
  departemen: opt,
  posisi: opt,
  cabang: opt,
  preset: z.enum(['divisi', 'cabang']).optional(),
  /** "Tampilkan lagi": mulai dari urutan ke-n (kelipatan 20). */
  mulai: z.coerce.number().int().min(0).max(5000).optional(),
});
const FilterDto = SearchDto.omit({ q: true, preset: true, mulai: true });

/** Pembangun B: tautan pribadi, persetujuan, isi jaringan, kirim (B1–B5). Semua di bawah /api/r. */
const KeputusanDto = z.object({ setuju: z.boolean({ errorMap: () => ({ message: 'Pilih setuju atau tidak setuju.' }) }) });
const AksesToken = z.string().regex(/^[A-Za-z0-9_-]{20,200}$/);

/** US-64: halaman persetujuan akses dari tautan email (tanpa masuk). */
@Controller('akses')
export class AksesController {
  constructor(private readonly akses: PerubahanAksesService) {}

  @Public()
  @Get(':token')
  lihat(@Param('token', new ZodPipe(AksesToken)) token: string) {
    return this.akses.lihatToken(token);
  }

  @Public()
  @Post(':token')
  @HttpCode(200)
  putuskan(@Param('token', new ZodPipe(AksesToken)) token: string, @Body(new ZodPipe(KeputusanDto)) b: z.infer<typeof KeputusanDto>) {
    return this.akses.putuskanToken(token, b.setuju);
  }
}

@Controller('r')
export class RespondenController {
  constructor(
    private readonly svc: RespondenService,
    private readonly akses: PerubahanAksesService,
  ) {}

  @Public()
  @Post('buka')
  @HttpCode(200)
  open(@Body(new ZodPipe(TokenDto)) dto: z.infer<typeof TokenDto>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.svc.open(dto.token, req, res);
  }

  @Public()
  @Post('minta-tautan-baru')
  @HttpCode(200)
  async requestLink(@Body(new ZodPipe(RequestLinkDto)) dto: z.infer<typeof RequestLinkDto>, @Req() req: Request) {
    await this.svc.requestNewLink(dto.token, dto.alasan, req.ip ?? null);
    return { ok: true };
  }

  @Public()
  @Post('masuk-akun')
  @HttpCode(200)
  login(@Body(new ZodPipe(AccountDto)) dto: z.infer<typeof AccountDto>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.svc.loginAccount(dto, req, res);
  }

  @Public()
  @Post('akun/lupa')
  @HttpCode(200)
  async forgot(@Body(new ZodPipe(ForgotDto)) dto: z.infer<typeof ForgotDto>, @Req() req: Request) {
    await this.svc.forgotAccount(dto, req.ip ?? null);
    return { ok: true };
  }

  @RespondentOnly()
  @Post('ganti-sandi')
  @HttpCode(200)
  changePassword(@CurrentCtx() ctx: RespondentCtx, @Body(new ZodPipe(PasswordDto)) dto: z.infer<typeof PasswordDto>) {
    return this.svc.changePassword(ctx, dto.password);
  }

  @RespondentOnly()
  @Get('saya')
  me(@CurrentCtx() ctx: RespondentCtx) {
    return this.svc.me(ctx);
  }

  @RespondentOnly()
  @Post('bukan-saya')
  @HttpCode(200)
  notMe(@CurrentCtx() ctx: RespondentCtx, @Body(new ZodPipe(NotMeDto)) _dto: z.infer<typeof NotMeDto>, @Res({ passthrough: true }) res: Response) {
    return this.svc.notMe(ctx, res);
  }

  /** MVP-B1d: orangnya menekan Mulai / Lanjutkan → "tautan dibuka" di Pemantauan. */
  @RespondentOnly()
  @Post('mulai')
  @HttpCode(200)
  mulai(@CurrentCtx() ctx: RespondentCtx) {
    return this.svc.mulai(ctx);
  }

  @RespondentOnly()
  @Post('persetujuan')
  @HttpCode(200)
  consent(@CurrentCtx() ctx: RespondentCtx, @Body(new ZodPipe(ConsentDto)) dto: z.infer<typeof ConsentDto>, @Req() req: Request) {
    return this.svc.consent(ctx, dto, req);
  }

  /** US-64: keputusan atas permintaan akses dari halaman "Data saya". */
  @RespondentOnly()
  @Post('akses/:id')
  @HttpCode(200)
  putuskanAkses(@CurrentCtx() ctx: RespondentCtx, @Param('id', new ParseUUIDPipe({ exceptionFactory: () => notFound('Permintaan tidak ditemukan.') })) id: string, @Body(new ZodPipe(KeputusanDto)) b: z.infer<typeof KeputusanDto>) {
    return this.akses.putuskanPeserta(ctx.respondentId, ctx.companyId, id, b.setuju);
  }

  @RespondentOnly()
  @Get('butir/:code')
  item(@CurrentCtx() ctx: RespondentCtx, @Param('code') code: string) {
    return this.svc.item(ctx, code);
  }

  @RespondentOnly()
  @Get('rekan')
  search(@CurrentCtx() ctx: RespondentCtx, @Query(new ZodPipe(SearchDto)) q: z.infer<typeof SearchDto>) {
    return this.svc.search(ctx, q);
  }

  @RespondentOnly()
  @Get('filter')
  filters(@CurrentCtx() ctx: RespondentCtx, @Query(new ZodPipe(FilterDto)) q: z.infer<typeof FilterDto>) {
    return this.svc.filters(ctx, q);
  }

  @RespondentOnly()
  @Put('jawaban/:code')
  save(
    @CurrentCtx() ctx: RespondentCtx,
    @Param('code') code: string,
    @Body(new ZodPipe(AnswerDto)) dto: z.infer<typeof AnswerDto>,
    @Req() req: Request,
  ) {
    return this.svc.saveAnswer(ctx, code, dto, req);
  }

  @RespondentOnly()
  @Post('kirim')
  @HttpCode(200)
  submit(@CurrentCtx() ctx: RespondentCtx, @Body(new ZodPipe(SubmitDto)) dto: z.infer<typeof SubmitDto>) {
    return this.svc.submit(ctx, !!dto.confirmPattern);
  }

  @RespondentOnly()
  @Post('keluar')
  @HttpCode(200)
  logout(@CurrentCtx() ctx: RespondentCtx, @Res({ passthrough: true }) res: Response) {
    return this.svc.logout(ctx, res);
  }
}
