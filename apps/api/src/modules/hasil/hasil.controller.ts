import { Controller, Get, HttpCode, Param, Post, StreamableFile } from '@nestjs/common';
import { z } from 'zod';
import { CurrentCtx, Roles } from '../../common/auth/decorators';
import type { UserCtx } from '../../common/auth/context';
import { ZodPipe } from '../../common/zod.pipe';
import { HasilService } from './hasil.service';

const KodeParam = z.string().trim().regex(/^[A-Za-z0-9_-]{1,20}$/, 'Kode temuan tidak dikenal.');

/**
 * Pembaca hasil versi terbit (G2): E7 Hasil survei, E8 Hasil divisi, E9 Laporan dan unduh PDF.
 * Peran dan divisi selalu dari sesi; admin perusahaan, tim analis, dan peran lain ditolak (403).
 */
@Controller()
export class HasilController {
  constructor(private readonly hasil: HasilService) {}

  // ---- E7 · manajemen, HR manager
  @Roles('management', 'hr_manager')
  @Get('hasil')
  ringkasan(@CurrentCtx() ctx: UserCtx) {
    return this.hasil.hasil(ctx);
  }

  @Roles('management', 'hr_manager')
  @Get('hasil/temuan/:kode')
  temuan(@CurrentCtx() ctx: UserCtx, @Param('kode', new ZodPipe(KodeParam)) kode: string) {
    return this.hasil.temuan(ctx, kode);
  }

  /** "Sudah paham, sembunyikan" kartu Cara memaknai hasil, disimpan per akun. */
  @Roles('management', 'hr_manager', 'unit_head')
  @Post('hasil/pengantar/sembunyikan')
  @HttpCode(200)
  sembunyikan(@CurrentCtx() ctx: UserCtx) {
    return this.hasil.sembunyikanPengantar(ctx);
  }

  // ---- E8 · kepala divisi (divisinya sendiri)
  @Roles('unit_head')
  @Get('unit/hasil')
  divisi(@CurrentCtx() ctx: UserCtx) {
    return this.hasil.hasilDivisi(ctx);
  }

  // ---- E9 · laporan (varian dari peran di sesi)
  @Roles('management', 'hr_manager', 'unit_head')
  @Get('hasil/laporan')
  laporan(@CurrentCtx() ctx: UserCtx) {
    return this.hasil.laporan(ctx);
  }

  @Roles('management', 'hr_manager', 'unit_head')
  @Get('hasil/laporan/unduhan')
  unduhan(@CurrentCtx() ctx: UserCtx) {
    return this.hasil.daftarUnduhan(ctx);
  }

  @Roles('management', 'hr_manager', 'unit_head')
  @Post('hasil/laporan/pdf')
  @HttpCode(200)
  async pdf(@CurrentCtx() ctx: UserCtx) {
    const r = await this.hasil.unduhPdf(ctx);
    return new StreamableFile(Buffer.from(r.bytes), {
      type: 'application/pdf',
      disposition: `attachment; filename="${r.berkas}"`,
      length: r.bytes.length,
    });
  }
}
