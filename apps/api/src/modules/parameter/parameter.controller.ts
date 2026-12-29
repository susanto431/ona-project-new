import { Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { CurrentCtx, Roles } from '../../common/auth/decorators';
import type { UserCtx } from '../../common/auth/context';
import { ZodPipe } from '../../common/zod.pipe';
import { ParameterService } from './parameter.service';

const Kunci = z.string({ required_error: 'Pilih parameter.' }).trim().min(1, 'Pilih parameter.').max(20, 'Parameter tidak dikenal.');
const Nilai = z.string({ required_error: 'Pilih nilai.' }).trim().max(200, 'Pilih salah satu nilai yang tersedia.');

const PratinjauDto = z.object({ kunci: Kunci, nilai: Nilai });
const SimpanDto = z.object({
  perubahan: z
    .array(
      z.object({
        kunci: Kunci,
        nilai: Nilai,
        alasan: z.string().trim().max(300, 'Alasan paling banyak 300 karakter.').nullish(),
      }),
    )
    .min(1, 'Belum ada perubahan untuk disimpan.')
    .max(30, 'Terlalu banyak perubahan sekaligus.'),
});

/** E11 · Parameter analisis. Hanya tim analis; gelombang dari sesi (gelombang aktif perusahaan). */
@Controller('analisis/parameter')
export class ParameterController {
  constructor(private readonly svc: ParameterService) {}

  @Roles('analyst')
  @Get()
  baca(@CurrentCtx() ctx: UserCtx) {
    return this.svc.baca(ctx);
  }

  /** Pratinjau dampak satu nilai baru dibanding parameter tersimpan (mesin dijalankan di server, tanpa menyimpan). */
  @Roles('analyst')
  @Post('pratinjau')
  @HttpCode(200)
  pratinjau(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(PratinjauDto)) dto: z.infer<typeof PratinjauDto>) {
    return this.svc.pratinjau(ctx, dto);
  }

  @Roles('analyst')
  @Put()
  simpan(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(SimpanDto)) dto: z.infer<typeof SimpanDto>) {
    return this.svc.simpan(ctx, dto.perubahan);
  }
}
