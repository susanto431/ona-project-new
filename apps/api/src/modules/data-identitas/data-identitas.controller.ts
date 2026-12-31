import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { CurrentCtx, PerluVerifikasiBaru, Roles } from '../../common/auth/decorators';
import type { UserCtx } from '../../common/auth/context';
import { ZodPipe } from '../../common/zod.pipe';
import { notFound } from '../../common/errors';
import { DataIdentitasService, TUJUAN_HR } from './data-identitas.service';

const BukaDto = z
  .object({
    lingkup: z.enum(['perusahaan', 'divisi'], { errorMap: () => ({ message: 'Pilih lingkup data.' }) }),
    unitId: z.string().uuid('Pilih satu divisi.').nullish(),
    tujuan: z.enum(Object.keys(TUJUAN_HR) as [string, ...string[]], { errorMap: () => ({ message: 'Pilih satu tujuan.' }) }),
    alasan: z
      .string({ required_error: 'Alasan wajib diisi.' })
      .trim()
      .min(1, 'Alasan wajib diisi.')
      .min(20, 'Alasan terlalu pendek, minimal 20 karakter.')
      .max(300, 'Alasan paling banyak 300 karakter.'),
  })
  .superRefine((v, c) => {
    if (v.lingkup === 'divisi' && !v.unitId) c.addIssue({ code: 'custom', path: ['unitId'], message: 'Pilih satu divisi.' });
  });

const EksporDto = z.object({
  q: z.string().trim().max(100, 'Kata pencarian paling banyak 100 karakter.').default(''),
  divisiId: z.union([z.string().uuid('Pilih divisi dari daftar.'), z.literal('')]).default(''),
  peran: z.enum(['', 'penghubung_sentral', 'penjembatan_batas', 'perantara_informasi', 'pinggiran', 'tanpa_peran'], { errorMap: () => ({ message: 'Pilih peran dari daftar.' }) }).default(''),
  alasan: z.string({ required_error: 'Tulis alasan ekspor, minimal 10 karakter.' }).trim().min(10, 'Tulis alasan ekspor, minimal 10 karakter.').max(300, 'Alasan paling banyak 300 karakter.'),
});

const uuid = new ParseUUIDPipe({ exceptionFactory: () => notFound('Peserta tidak ditemukan.') });

/**
 * E10 · Data dengan identitas peserta (HR manager). Semua endpoint yang membuka nama memakai @PerluVerifikasiBaru
 * (kode email bila > 60 menit tidak dipakai) dan sesi akses dengan lingkup, tujuan, alasan (riwayat akses E12).
 */
@Controller('hr/data-identitas')
export class DataIdentitasController {
  constructor(private readonly svc: DataIdentitasService) {}

  /** Status tanpa nama: versi terbit, angka persetujuan, divisi, sesi aktif, apakah kode masih berlaku. */
  @Roles('hr_manager')
  @Get()
  status(@CurrentCtx() ctx: UserCtx) {
    return this.svc.status(ctx);
  }

  /** Langkah 2: buka sesi (lingkup, tujuan, alasan 20–300). Tercatat di riwayat akses. */
  @Roles('hr_manager')
  @PerluVerifikasiBaru()
  @Post('buka')
  @HttpCode(200)
  buka(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(BukaDto)) b: z.infer<typeof BukaDto>) {
    return this.svc.buka(ctx, b as { lingkup: 'perusahaan' | 'divisi'; unitId?: string | null; tujuan: string; alasan: string });
  }

  /** "Akhiri sesi": nama disembunyikan lagi. Izin kode email tidak ikut dicabut. */
  @Roles('hr_manager')
  @Post('akhiri')
  @HttpCode(200)
  akhiri(@CurrentCtx() ctx: UserCtx) {
    return this.svc.akhiri(ctx);
  }

  @Roles('hr_manager')
  @PerluVerifikasiBaru()
  @Get('peserta')
  peserta(@CurrentCtx() ctx: UserCtx) {
    return this.svc.peserta(ctx);
  }

  @Roles('hr_manager')
  @PerluVerifikasiBaru()
  @Get('peserta/:employeeId')
  rincian(@CurrentCtx() ctx: UserCtx, @Param('employeeId', uuid) id: string) {
    return this.svc.rincian(ctx, id);
  }

  /** Ekspor daftar hasil filter (maks. 50 orang) ke .xlsx dengan watermark. Tercatat di riwayat akses. */
  @Roles('hr_manager')
  @PerluVerifikasiBaru()
  @Post('ekspor')
  @HttpCode(200)
  async ekspor(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(EksporDto)) b: z.infer<typeof EksporDto>, @Res() res: Response) {
    const r = await this.svc.ekspor(ctx, b);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${r.fileName}"`);
    res.setHeader('X-Jumlah-Orang', String(r.jumlah));
    res.setHeader('Cache-Control', 'no-store');
    res.send(r.buffer);
  }
}
