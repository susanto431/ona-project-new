import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { AuthService } from './auth.service';
import { AnyUser, CurrentCtx, OptionalUser, PerluVerifikasiBaru, Public, Roles } from '../../common/auth/decorators';
import { ROLES, type Role, type UserCtx } from '../../common/auth/context';
import { DEVICE_COOKIE, SessionService, USER_COOKIE } from '../../common/auth/session.service';
import { ZodPipe } from '../../common/zod.pipe';
import { AuditService } from '../../common/audit.service';
import { badRequest } from '../../common/errors';

const LoginDto = z.object({
  email: z.string().trim().min(1, 'Isi email atau username.').max(200, 'Maksimal 200 karakter.'),
  password: z.string().min(1, 'Isi kata sandi.').max(200, 'Maksimal 200 karakter.'),
});
const CodeDto = z.object({
  code: z.string().trim().min(6, 'Isi 6 angka dari email.').max(20),
  ingat: z.boolean().default(false),
});
const SelectDto = z.union([
  z.object({
    companyId: z.string().uuid(),
    role: z.enum(ROLES),
  }),
  /** Mode admin platform (MVP-D1/D2). */
  z.object({ platform: z.literal(true) }),
]);
const KodeUlangDto = z.object({ code: z.string().trim().min(6, 'Isi 6 angka dari email.').max(20) });
const TermsDto = z.object({
  terms: z.literal(true, { errorMap: () => ({ message: 'Centang persetujuan syarat dan ketentuan serta kebijakan privasi.' }) }),
  dataProcessing: z.literal(true, { errorMap: () => ({ message: 'Centang persetujuan pemrosesan data.' }) }),
});
const strongPassword = z
  .string()
  .min(10, 'Minimal 10 karakter.')
  .max(200, 'Maksimal 200 karakter.')
  .regex(/[A-Za-z]/, 'Gunakan huruf.')
  .regex(/\d/, 'Gunakan minimal satu angka.');
const ChangeDto = z.object({ current: z.string().min(1, 'Isi kata sandi saat ini.').max(200, 'Maksimal 200 karakter.'), password: strongPassword });
const ForgotDto = z.object({ email: z.string().trim().min(1, 'Isi email Anda.').max(200, 'Maksimal 200 karakter.') });
const ResetCheckDto = z.object({ token: z.string().min(10).max(200) });
const ResetDto = z.object({ token: z.string().min(10).max(200), password: strongPassword });

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body(new ZodPipe(LoginDto)) dto: z.infer<typeof LoginDto>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const u = await this.auth.checkPassword(dto.email, dto.password, req.ip ?? null);
    const old = (req as Request & { cookies?: Record<string, string> }).cookies?.[USER_COOKIE];
    if (old) {
      const s = await this.sessions.find(old, 'user');
      if (s) await this.sessions.revoke(s.id);
    }
    const sid = await this.sessions.createUserSession(res, req, { userId: u.id, mfaPassed: false });
    const ctx: UserCtx = {
      kind: 'user', sessionId: sid, userId: u.id, userName: u.name, email: u.email,
      companyId: null, role: null, unitId: null, employeeId: null, mfaPassed: false, platformMode: false, ip: req.ip ?? null,
    };
    const ch = await this.auth.choices(u.id);
    const platform = await this.auth.isPlatformAdmin(u.id);
    if (ch.length === 0 && !platform) {
      await this.sessions.revoke(sid);
      throw badRequest('no_role', 'Akun Anda belum punya peran aktif. Hubungi admin perusahaan.');
    }
    // Tanpa peran yang membuka data dengan identitas peserta, atau perangkat ini sudah diingat (30 hari) → verifikasi dua langkah tidak diminta.
    const cookies = (req as Request & { cookies?: Record<string, string> }).cookies ?? {};
    if (!this.auth.needsMfa(ch, platform) || (await this.sessions.isTrustedDevice(cookies[DEVICE_COOKIE], u.id))) {
      await this.sessions.update(sid, { mfaPassed: true });
      ctx.mfaPassed = true;
    }
    await this.auth.autoSelect(ctx);
    await this.audit.log(ctx, 'masuk', { type: 'user', id: u.id });
    return this.auth.state(ctx);
  }

  /** Tanpa sesi → 200 { anonymous: true } (bukan 401), supaya halaman publik bisa memeriksa sesi tanpa error. */
  @OptionalUser()
  @Get('me')
  me(@CurrentCtx() ctx: UserCtx | undefined) {
    if (!ctx) return { anonymous: true };
    return this.auth.state(ctx);
  }

  @AnyUser()
  @Post('mfa/kirim')
  @HttpCode(200)
  mfaSend(@CurrentCtx() ctx: UserCtx) {
    return this.auth.mfaSend(ctx);
  }

  @AnyUser()
  @Post('mfa/verify')
  @HttpCode(200)
  async mfaVerify(
    @CurrentCtx() ctx: UserCtx,
    @Body(new ZodPipe(CodeDto)) dto: z.infer<typeof CodeDto>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.mfaVerify(ctx, dto.code);
    if (dto.ingat) await this.sessions.trustDevice(res, req, ctx.userId);
    await this.auth.autoSelect(ctx);
    return this.auth.state(ctx);
  }

  // ---------- G2 · US-69: verifikasi ulang sebelum membuka data dengan identitas peserta (60 menit) ----------

  /** Status izin di sesi ini: { berlaku, sampai, menit }. */
  @Roles('analyst', 'hr_manager')
  @Get('verifikasi-ulang')
  verifikasiUlangStatus(@CurrentCtx() ctx: UserCtx) {
    return this.auth.identitasStatus(ctx);
  }

  /** Kirim kode 6 angka ke email (jeda 60 detik, maks. 5 kiriman per 15 menit). */
  @Roles('analyst', 'hr_manager')
  @Post('verifikasi-ulang/kirim')
  @HttpCode(200)
  verifikasiUlangKirim(@CurrentCtx() ctx: UserCtx) {
    return this.auth.mfaSend(ctx, 'identitas');
  }

  /** Cocokkan kode; benar → data dengan identitas terbuka sampai 60 menit tidak dipakai. 5 salah → kunci 15 menit. */
  @Roles('analyst', 'hr_manager')
  @Post('verifikasi-ulang/cek')
  @HttpCode(200)
  verifikasiUlangCek(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(KodeUlangDto)) dto: z.infer<typeof KodeUlangDto>) {
    return this.auth.identitasVerify(ctx, dto.code);
  }

  /**
   * Periksa izin sebelum membuka layar data dengan identitas (dan geser jendela 60 menit). 403 perlu_verifikasi_ulang bila habis.
   * Endpoint data yang sebenarnya tetap wajib memakai @PerluVerifikasiBaru sendiri.
   */
  @Roles('analyst', 'hr_manager')
  @PerluVerifikasiBaru()
  @Get('verifikasi-ulang/akses')
  verifikasiUlangAkses(@CurrentCtx() ctx: UserCtx) {
    return this.auth.identitasStatus(ctx);
  }

  /** "Akhiri" (E10): tutup izin sebelum 60 menit habis. */
  @Roles('analyst', 'hr_manager')
  @Post('verifikasi-ulang/akhiri')
  @HttpCode(200)
  verifikasiUlangAkhiri(@CurrentCtx() ctx: UserCtx) {
    return this.auth.identitasAkhiri(ctx);
  }

  @AnyUser()
  @Post('terms')
  @HttpCode(200)
  async terms(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(TermsDto)) _dto: z.infer<typeof TermsDto>) {
    await this.auth.acceptTerms(ctx);
    return this.auth.state(ctx);
  }

  @AnyUser()
  @Post('select')
  @HttpCode(200)
  async select(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(SelectDto)) dto: z.infer<typeof SelectDto>) {
    if ('platform' in dto) {
      const home = await this.auth.selectPlatform(ctx);
      return { ...(await this.auth.state(ctx)), home };
    }
    const home = await this.auth.select(ctx, dto.companyId, dto.role as Role);
    ctx.companyId = dto.companyId;
    ctx.role = dto.role as Role;
    return { ...(await this.auth.state(ctx)), home };
  }

  @AnyUser()
  @Post('password')
  @HttpCode(200)
  async changePassword(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(ChangeDto)) dto: z.infer<typeof ChangeDto>) {
    await this.auth.changePassword(ctx, dto.current, dto.password);
    return this.auth.state(ctx);
  }

  @AnyUser()
  @Post('logout')
  @HttpCode(200)
  async logout(@CurrentCtx() ctx: UserCtx, @Res({ passthrough: true }) res: Response) {
    await this.sessions.revoke(ctx.sessionId);
    this.sessions.clearUserCookie(res);
    await this.audit.log(ctx, 'keluar', { type: 'user', id: ctx.userId });
    return { ok: true };
  }

  @Public()
  @Post('forgot')
  @HttpCode(200)
  async forgot(@Body(new ZodPipe(ForgotDto)) dto: z.infer<typeof ForgotDto>, @Req() req: Request) {
    await this.auth.forgot(dto.email, req.ip ?? null);
    return { message: 'Bila email terdaftar, tautan atur ulang sudah dikirim. Periksa kotak masuk dalam beberapa menit.' };
  }

  @Public()
  @Post('reset/cek')
  @HttpCode(200)
  resetCheck(@Body(new ZodPipe(ResetCheckDto)) dto: z.infer<typeof ResetCheckDto>, @Req() req: Request) {
    return this.auth.resetValid(dto.token, req.ip ?? null);
  }

  @Public()
  @Post('reset')
  @HttpCode(200)
  async reset(@Body(new ZodPipe(ResetDto)) dto: z.infer<typeof ResetDto>) {
    await this.auth.reset(dto.token, dto.password);
    return { message: 'Kata sandi baru tersimpan. Silakan masuk.' };
  }
}
