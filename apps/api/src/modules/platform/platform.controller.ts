import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { z } from 'zod';
import { CurrentCtx, PlatformOnly } from '../../common/auth/decorators';
import type { UserCtx } from '../../common/auth/context';
import { ZodPipe } from '../../common/zod.pipe';
import { PlatformService } from './platform.service';

const DaftarDto = z.object({
  nama: z.string().max(200, 'Maksimal 200 karakter.').default(''),
  kode: z.string().max(80, 'Maksimal 80 karakter.').optional(),
  sebutan: z.string().max(60, 'Maksimal 60 karakter.').optional(),
  adminNama: z.string().max(200, 'Maksimal 200 karakter.').default(''),
  adminEmail: z.string().max(200, 'Maksimal 200 karakter.').default(''),
});
const GantiDto = z.object({
  nama: z.string().max(200, 'Maksimal 200 karakter.').default(''),
  email: z.string().max(200, 'Maksimal 200 karakter.').default(''),
  cabutLama: z.boolean().default(true),
});
const TambahAdminDto = z.object({
  nama: z.string().max(200, 'Maksimal 200 karakter.').default(''),
  email: z.string().max(200, 'Maksimal 200 karakter.').default(''),
  gantikanRoleId: z.string().uuid().nullish(),
});
const UndangDto = z.object({
  nama: z.string().max(200, 'Maksimal 200 karakter.').default(''),
  email: z.string().max(200, 'Maksimal 200 karakter.').default(''),
});
const uuid = new ParseUUIDPipe({ errorHttpStatusCode: 404 });

const KoreksiDto = z.object({
  code: z.string().regex(/^[A-Z]{2,4}-\d{1,5}$/, 'Kode tidak dikenal.'),
  teks: z.string().trim().min(10, 'Pertanyaan terlalu pendek.').max(250, 'Pertanyaan paling banyak 250 karakter.'),
  alasan: z.string().trim().min(5, 'Tulis alasan koreksi.').max(200, 'Alasan paling banyak 200 karakter.'),
});

/** MVP-D1/D2 · admin platform (tim HCC). Semua endpoint @PlatformOnly: tidak pernah membuka data perusahaan. */
@PlatformOnly()
@Controller('platform')
export class PlatformController {
  constructor(private readonly svc: PlatformService) {}

  @Get('perusahaan')
  perusahaan() {
    return this.svc.listPerusahaan();
  }

  @Post('perusahaan')
  @HttpCode(201)
  daftar(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(DaftarDto)) dto: z.infer<typeof DaftarDto>) {
    return this.svc.daftar(ctx, dto);
  }

  @Post('perusahaan/:id/kirim-ulang')
  @HttpCode(200)
  kirimUlang(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string) {
    return this.svc.kirimUlangPerusahaan(ctx, id);
  }

  @Post('perusahaan/:id/ganti-admin')
  @HttpCode(200)
  gantiAdmin(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string, @Body(new ZodPipe(GantiDto)) dto: z.infer<typeof GantiDto>) {
    return this.svc.gantiAdmin(ctx, id, dto);
  }

  @Get('perusahaan/:id/kuesioner')
  kuesioner(@Param('id', uuid) id: string) {
    return this.svc.kuesioner(id);
  }

  @Post('perusahaan/:id/kuesioner/koreksi')
  @HttpCode(200)
  koreksi(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string, @Body(new ZodPipe(KoreksiDto)) dto: z.infer<typeof KoreksiDto>) {
    return this.svc.koreksiKuesioner(ctx, id, dto);
  }

  @Post('perusahaan/:id/admin')
  @HttpCode(201)
  tambahAdmin(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string, @Body(new ZodPipe(TambahAdminDto)) dto: z.infer<typeof TambahAdminDto>) {
    return this.svc.tambahAdmin(ctx, id, dto);
  }

  @Post('perusahaan/:id/admin/:roleId/kirim-ulang')
  @HttpCode(200)
  kirimUlangAdminPerusahaan(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string, @Param('roleId', uuid) roleId: string) {
    return this.svc.kirimUlangAdminPerusahaan(ctx, id, roleId);
  }

  @Post('perusahaan/:id/admin/:roleId/cabut')
  @HttpCode(200)
  cabutAdminPerusahaan(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string, @Param('roleId', uuid) roleId: string) {
    return this.svc.cabutAdminPerusahaan(ctx, id, roleId);
  }

  @Get('admin')
  admin(@CurrentCtx() ctx: UserCtx) {
    return this.svc.listAdmin(ctx);
  }

  @Post('admin')
  @HttpCode(201)
  undang(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(UndangDto)) dto: z.infer<typeof UndangDto>) {
    return this.svc.undangAdmin(ctx, dto);
  }

  @Post('admin/:id/kirim-ulang')
  @HttpCode(200)
  kirimUlangAdmin(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string) {
    return this.svc.kirimUlangAdmin(ctx, id);
  }

  @Post('admin/:id/batalkan')
  @HttpCode(200)
  batalkan(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string) {
    return this.svc.batalkanUndanganAdmin(ctx, id);
  }

  @Post('admin/:id/nonaktif')
  @HttpCode(200)
  nonaktif(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string) {
    return this.svc.nonaktifkanAdmin(ctx, id);
  }
}
