import {
  Body, CallHandler, Controller, Delete, ExecutionContext, Get, HttpCode, Injectable, NestInterceptor, Param, ParseUUIDPipe, PayloadTooLargeException,
  Post, Put, Res, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { catchError, throwError } from 'rxjs';
import { z } from 'zod';
import { CurrentCtx, PerluVerifikasiBaru, Roles } from '../../../common/auth/decorators';
import type { UserCtx } from '../../../common/auth/context';
import { ZodPipe } from '../../../common/zod.pipe';
import { badRequest, notFound } from '../../../common/errors';
import { UKURAN_MAKS } from './baca-berkas';
import { ALASAN_TOLAK, TriangulasiService, ukuranLabel, type AlasanTolak, type BerkasUnggah } from './triangulasi.service';

/** Ukuran berlebih dari multer → pesan Indonesia per isian. */
@Injectable()
class GalatUnggah implements NestInterceptor {
  intercept(_: ExecutionContext, next: CallHandler) {
    return next.handle().pipe(
      catchError((e) =>
        throwError(() =>
          e instanceof PayloadTooLargeException
            ? badRequest('file_size', 'Berkas belum bisa diunggah.', { fields: { file: `Berkas melebihi batas ${ukuranLabel(UKURAN_MAKS)}. Pecah menjadi beberapa berkas, lalu unggah lagi.` } })
            : e,
        ),
      ),
    );
  }
}

const uuid = new ParseUUIDPipe({ exceptionFactory: () => notFound('Data tidak ditemukan.') });

const UnggahDto = z.object({
  jenis: z.enum(['fgd', 'wawancara', 'struktur_jabatan', 'penilaian_kinerja', 'lainnya'], { errorMap: () => ({ message: 'Pilih jenis data.' }) }),
  asal: z.string().trim().max(160, 'Asal data paling banyak 160 karakter.').optional().nullable(),
  identitas: z.preprocess((v) => v === true || v === 'true' || v === '1' || v === 'on', z.boolean()).default(false),
});

const TolakDto = z
  .object({
    alasan: z.enum(Object.keys(ALASAN_TOLAK) as [AlasanTolak, ...AlasanTolak[]], { errorMap: () => ({ message: 'Pilih alasan penolakan.' }) }),
    catatan: z.string().trim().max(200, 'Alasan paling banyak 200 karakter.').optional().nullable(),
  })
  .superRefine((v, c) => {
    if (v.alasan === 'lainnya' && (v.catatan ?? '').trim().length < 10) c.addIssue({ code: 'custom', path: ['catatan'], message: 'Tulis alasan minimal 10 karakter.' });
  });

const RingkasanDto = z.object({
  ringkasan: z
    .string({ required_error: 'Tulis ringkasan minimal 20 karakter.' })
    .trim()
    .min(20, 'Tulis ringkasan minimal 20 karakter.')
    .max(3000, 'Ringkasan paling banyak 3.000 karakter.'),
});

function kirimBerkas(res: Response, b: { nama: string; mime: string; isi: Buffer }) {
  res.setHeader('Content-Type', b.mime);
  res.setHeader('Content-Disposition', `attachment; filename="${b.nama.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(b.nama)}`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(b.isi);
}

/** E13 · Triangulasi data tambahan (opsional, tim analis). Tidak menahan Terbitkan. */
@Controller('analisis/triangulasi')
export class TriangulasiController {
  constructor(private readonly tri: TriangulasiService) {}

  @Roles('analyst')
  @Get()
  halaman(@CurrentCtx() ctx: UserCtx) {
    return this.tri.halaman(ctx);
  }

  @Roles('analyst')
  @Post('berkas')
  @HttpCode(201)
  @UseInterceptors(GalatUnggah, FileInterceptor('file', { limits: { fileSize: UKURAN_MAKS, files: 1 } }))
  unggah(@CurrentCtx() ctx: UserCtx, @UploadedFile() file: BerkasUnggah | undefined, @Body(new ZodPipe(UnggahDto)) dto: z.infer<typeof UnggahDto>) {
    return this.tri.unggah(ctx, file, dto);
  }

  /** Berkas tanpa identitas pegawai. Berkas berisi identitas → 403 (pakai /isi-identitas). */
  @Roles('analyst')
  @Get('berkas/:id/isi')
  async isi(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string, @Res() res: Response) {
    kirimBerkas(res, await this.tri.buka(ctx, id));
  }

  /** Berkas berisi identitas: kode email (diminta lagi setelah 60 menit tidak dipakai) dan tercatat di riwayat akses. */
  @Roles('analyst')
  @PerluVerifikasiBaru()
  @Get('berkas/:id/isi-identitas')
  async isiIdentitas(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string, @Res() res: Response) {
    kirimBerkas(res, await this.tri.bukaIdentitas(ctx, id));
  }

  @Roles('analyst')
  @Put('berkas/:id/ringkasan')
  ringkasan(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string, @Body(new ZodPipe(RingkasanDto)) dto: z.infer<typeof RingkasanDto>) {
    return this.tri.tulisRingkasan(ctx, id, dto.ringkasan);
  }

  @Roles('analyst')
  @Post('berkas/:id/baca-ulang')
  @HttpCode(200)
  bacaUlang(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string) {
    return this.tri.bacaUlang(ctx, id);
  }

  /** Hapus sebelum Terbitkan (kanon §12.13). */
  @Roles('analyst')
  @Delete('berkas/:id')
  hapus(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string) {
    return this.tri.hapus(ctx, id);
  }

  @Roles('analyst')
  @Post('kaitan/:id/setujui')
  @HttpCode(200)
  setujui(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string) {
    return this.tri.setujui(ctx, id);
  }

  @Roles('analyst')
  @Post('kaitan/:id/tolak')
  @HttpCode(200)
  tolak(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string, @Body(new ZodPipe(TolakDto)) dto: z.infer<typeof TolakDto>) {
    return this.tri.tolak(ctx, id, dto);
  }

  @Roles('analyst')
  @Post('kaitan/:id/batalkan')
  @HttpCode(200)
  batalkan(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string) {
    return this.tri.batalkan(ctx, id);
  }
}
