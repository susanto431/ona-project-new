import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { CurrentCtx, Roles } from '../../common/auth/decorators';
import type { UserCtx } from '../../common/auth/context';
import { ZodPipe } from '../../common/zod.pipe';
import { notFound } from '../../common/errors';
import { RuangService } from './ruang.service';
import { SifatKerjaService } from './sifat-kerja.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => notFound('Divisi tidak ditemukan.') });

const Uji10Dto = z
  .object({
    jumlahInforman: z.number({ invalid_type_error: 'Isi jumlah informan.' }).int('Isi bilangan bulat.').min(1, 'Minimal 1 informan.').max(50, 'Maksimal 50 informan.').optional(),
    mengenali: z.number({ invalid_type_error: 'Isi jumlah informan yang mengenali pola.' }).int('Isi bilangan bulat.').min(0, 'Tidak boleh kurang dari 0.').max(50, 'Maksimal 50.').optional(),
    informan: z.string().trim().max(200, 'Maksimal 200 karakter.').nullish(),
    catatan: z.string().max(500, 'Catatan paling banyak 500 karakter.').nullish(),
  })
  .refine((v) => v.jumlahInforman !== undefined || v.mengenali !== undefined || v.catatan !== undefined || v.informan !== undefined, { message: 'Isi hasil uji atau catatan.', path: ['catatan'] });

const SifatDto = z.object({
  nilai: z.enum(['mandiri', 'saling', 'melayani'], { errorMap: () => ({ message: 'Pilih satu sifat kerja.' }) }),
  alasan: z
    .string({ required_error: 'Tulis alasan minimal 10 karakter.' })
    .trim()
    .min(10, 'Tulis alasan minimal 10 karakter.')
    .max(300, 'Alasan paling banyak 300 karakter.'),
});

/** Modul analisis (E1 Ruang analisis, E2 Uji kualitas, E3 Sifat kerja · tim analis). Hanya tim analis. */
@Controller('analisis')
export class AnalisisController {
  constructor(
    private readonly ruang: RuangService,
    private readonly sifat: SifatKerjaService,
  ) {}

  // ---- E1
  @Roles('analyst')
  @Get('ruang')
  ruangAnalisis(@CurrentCtx() ctx: UserCtx) {
    return this.ruang.ruang(ctx);
  }

  /** "Jalankan analisis": hitung pertama (bila belum ada) atau hitung ulang. */
  @Roles('analyst')
  @Post('jalankan')
  @HttpCode(200)
  jalankan(@CurrentCtx() ctx: UserCtx) {
    return this.ruang.jalankan(ctx, false);
  }

  // ---- E2
  @Roles('analyst')
  @Get('uji')
  uji(@CurrentCtx() ctx: UserCtx) {
    return this.ruang.uji(ctx);
  }

  @Roles('analyst')
  @Post('uji/tinjau')
  @HttpCode(200)
  tinjau(@CurrentCtx() ctx: UserCtx) {
    return this.ruang.tandaiDitinjau(ctx);
  }

  @Roles('analyst')
  @Delete('uji/tinjau')
  batalTinjau(@CurrentCtx() ctx: UserCtx) {
    return this.ruang.batalTinjau(ctx);
  }

  @Roles('analyst')
  @Post('uji/jalankan-ulang')
  @HttpCode(200)
  jalankanUlang(@CurrentCtx() ctx: UserCtx) {
    return this.ruang.jalankan(ctx, true);
  }

  @Roles('analyst')
  @Patch('uji/10')
  uji10(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(Uji10Dto)) dto: z.infer<typeof Uji10Dto>) {
    return this.ruang.catatUji10(ctx, dto);
  }

  // ---- E3 (tim analis)
  @Roles('analyst')
  @Get('sifat-kerja')
  sifatKerja(@CurrentCtx() ctx: UserCtx) {
    return this.sifat.daftar(ctx);
  }

  @Roles('analyst')
  @Put('sifat-kerja/:unitId')
  simpanSifat(@CurrentCtx() ctx: UserCtx, @Param('unitId', uuid) unitId: string, @Body(new ZodPipe(SifatDto)) dto: z.infer<typeof SifatDto>) {
    return this.sifat.simpan(ctx, unitId, dto);
  }
}
