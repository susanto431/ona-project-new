import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { CurrentCtx, RespondentOnly, Roles } from '../../common/auth/decorators';
import type { RespondentCtx, UserCtx } from '../../common/auth/context';
import { ZodPipe } from '../../common/zod.pipe';
import { notFound } from '../../common/errors';
import { SifatKerjaSisiService } from './sifat-kerja-sisi.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => notFound('Divisi tidak ditemukan.') });

/** Admin: empat pilihan, termasuk "Tidak tahu" (hanya admin). */
const AdminDto = z
  .object({
    nilai: z.enum(['mandiri', 'saling', 'melayani', 'tidak_tahu'], { errorMap: () => ({ message: 'Pilih satu sifat kerja.' }) }),
  })
  .strict('Isian tidak dikenal.');

/**
 * Kepala divisi (halaman unit dan B4e): "sesuai" = setuju isian admin; "pilih" = memilih sendiri (koreksi, atau mengisi
 * bila isian admin "Tidak tahu"). Tanpa "Tidak tahu". Divisi selalu dari sesi; isian divisi di body ditolak.
 */
const KepalaDto = z.discriminatedUnion(
  'keputusan',
  [
    z.object({ keputusan: z.literal('sesuai') }).strict('Isian tidak dikenal.'),
    z
      .object({
        keputusan: z.literal('pilih'),
        nilai: z.enum(['mandiri', 'saling', 'melayani'], { errorMap: () => ({ message: 'Pilih satu sifat kerja.' }) }),
        alasan: z.string().trim().max(300, 'Alasan paling banyak 300 karakter.').optional(),
      })
      .strict('Isian tidak dikenal.'),
  ],
  { errorMap: () => ({ message: 'Pilih "Sudah sesuai" atau "Perlu dikoreksi" dulu.' }) },
);

/** E3 Sifat kerja tim · tampilan admin perusahaan (menu Pengaturan › Sifat kerja tim). */
@Controller('admin/sifat-kerja')
export class SifatKerjaAdminController {
  constructor(private readonly svc: SifatKerjaSisiService) {}

  @Get()
  @Roles('company_admin')
  daftar(@CurrentCtx() ctx: UserCtx) {
    return this.svc.adminDaftar(ctx);
  }

  @Put(':unitId')
  @Roles('company_admin')
  simpan(@CurrentCtx() ctx: UserCtx, @Param('unitId', uuid) unitId: string, @Body(new ZodPipe(AdminDto)) dto: z.infer<typeof AdminDto>) {
    return this.svc.adminSimpan(ctx, unitId, dto.nilai);
  }

  @Post(':unitId/ingatkan')
  @HttpCode(200)
  @Roles('company_admin')
  ingatkan(@CurrentCtx() ctx: UserCtx, @Param('unitId', uuid) unitId: string) {
    return this.svc.adminIngatkan(ctx, unitId);
  }
}

/** E3 Sifat kerja divisi · kepala divisi (hanya divisinya dari sesi). */
@Controller('unit/sifat-kerja')
export class SifatKerjaUnitController {
  constructor(private readonly svc: SifatKerjaSisiService) {}

  @Get()
  @Roles('unit_head')
  lihat(@CurrentCtx() ctx: UserCtx) {
    return this.svc.kepalaLihat(ctx);
  }

  @Put()
  @Roles('unit_head')
  simpan(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(KepalaDto)) dto: z.infer<typeof KepalaDto>) {
    return this.svc.kepalaSimpan(ctx, dto);
  }
}

/** B4e · langkah sifat kerja di akhir survei, untuk responden yang juga kepala divisi. */
@Controller('r/sifat-kerja')
export class SifatKerjaRespondenController {
  constructor(private readonly svc: SifatKerjaSisiService) {}

  @Get()
  @RespondentOnly()
  lihat(@CurrentCtx() ctx: RespondentCtx) {
    return this.svc.respLihat(ctx);
  }

  @Put()
  @RespondentOnly()
  simpan(@CurrentCtx() ctx: RespondentCtx, @Body(new ZodPipe(KepalaDto)) dto: z.infer<typeof KepalaDto>) {
    return this.svc.respSimpan(ctx, dto);
  }
}
