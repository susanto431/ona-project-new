import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { CurrentCtx, Roles } from '../../common/auth/decorators';
import type { UserCtx } from '../../common/auth/context';
import { ZodPipe } from '../../common/zod.pipe';
import { KATEGORI, PERIODE, RiwayatAksesAdminService } from './riwayat-akses-admin.service';

const FilterSchema = z.object({
  periode: z.enum(PERIODE, { errorMap: () => ({ message: 'Pilih periode.' }) }).default('gelombang'),
  orang: z
    .string()
    .trim()
    .max(60, 'Pilih orang dari daftar.')
    .regex(/^$|^peserta$|^sistem$|^u:[0-9a-f-]{36}$/, 'Pilih orang dari daftar.')
    .default(''),
  jenis: z.union([z.enum(KATEGORI), z.literal('')], { errorMap: () => ({ message: 'Pilih jenis kejadian.' }) }).default(''),
  q: z.string().trim().max(100, 'Kata pencarian paling banyak 100 karakter.').default(''),
});
type Filter = z.infer<typeof FilterSchema>;

/** E12 · Riwayat akses data dengan identitas peserta. Hanya admin perusahaan; tanpa isi data. */
@Controller()
export class IdentitasController {
  constructor(private readonly riwayat: RiwayatAksesAdminService) {}

  @Get('admin/riwayat-akses')
  @Roles('company_admin')
  daftar(@CurrentCtx() ctx: UserCtx, @Query(new ZodPipe(FilterSchema)) f: Filter) {
    return this.riwayat.daftar(ctx, f);
  }

  /** Unduh riwayat (.csv) sesuai filter yang sedang dipakai. Tercatat sebagai `unduh_riwayat_akses`. */
  @Get('admin/riwayat-akses/unduh')
  @Roles('company_admin')
  async unduh(@CurrentCtx() ctx: UserCtx, @Query(new ZodPipe(FilterSchema)) f: Filter, @Res() res: Response) {
    const r = await this.riwayat.csv(ctx, f);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${r.fileName}"`);
    res.setHeader('X-Jumlah-Kejadian', String(r.jumlah));
    res.send(r.buffer);
  }
}
