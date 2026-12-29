import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentCtx, PerluVerifikasiBaru, Roles } from '../../common/auth/decorators';
import type { UserCtx } from '../../common/auth/context';
import { ZodPipe } from '../../common/zod.pipe';
import { PetaService } from './peta.service';
import { TemuanService } from './temuan.service';
import { TerbitService } from './terbit.service';

const KodeParam = z.string().trim().regex(/^[A-Za-z0-9_-]{1,20}$/, 'Kode temuan tidak dikenal.');
const VersiParam = z.string().trim().regex(/^\d{1,3}\.\d{1,3}$/, 'Nomor versi tidak dikenal.');

const BukaPetaDto = z.object({
  keperluan: z.enum(['validasi_temuan', 'pemeriksaan_uji', 'wawancara'], { errorMap: () => ({ message: 'Pilih keperluan membuka peta.' }) }),
});
const PetaQuery = z.object({ jaringan: z.string().trim().min(1).max(40).default('kolaborasi') });

const SetujuiDto = z.object({ catatan: z.string().trim().max(500, 'Catatan paling banyak 500 karakter.').nullish() });
const TolakDto = z.object({
  alasan: z
    .string({ required_error: 'Tulis alasan minimal 10 karakter agar pembaca riwayat paham kenapa temuan ditolak.' })
    .trim()
    .min(10, 'Tulis alasan minimal 10 karakter agar pembaca riwayat paham kenapa temuan ditolak.')
    .max(300, 'Alasan paling banyak 300 karakter.'),
});
const UbahDto = z.object({
  judul: z.string({ required_error: 'Tulis judul minimal 10 karakter.' }).trim().min(10, 'Tulis judul minimal 10 karakter.').max(140, 'Judul paling banyak 140 karakter.'),
  arti: z.string({ required_error: 'Tulis kemungkinan arti minimal 20 karakter.' }).trim().min(20, 'Tulis kemungkinan arti minimal 20 karakter.').max(400, 'Kemungkinan arti paling banyak 400 karakter.'),
  pertanyaan1: z.string({ required_error: 'Isi pertanyaan 1.' }).trim().min(1, 'Isi pertanyaan 1.').max(250, 'Pertanyaan paling banyak 250 karakter.'),
  pertanyaan2: z
    .string({ required_error: 'Isi pertanyaan 2. Setiap temuan butuh minimal 2 pertanyaan.' })
    .trim()
    .min(1, 'Isi pertanyaan 2. Setiap temuan butuh minimal 2 pertanyaan.')
    .max(250, 'Pertanyaan paling banyak 250 karakter.'),
  pertanyaan3: z.string().trim().max(250, 'Pertanyaan paling banyak 250 karakter.').nullish(),
});
const TurunkanDto = z.object({
  keyakinan: z.enum(['sedang', 'rendah'], { errorMap: () => ({ message: 'Pilih tingkat keyakinan yang lebih rendah.' }) }),
  alasan: z.string({ required_error: 'Tulis alasan minimal 10 karakter.' }).trim().min(10, 'Tulis alasan minimal 10 karakter.').max(300, 'Alasan paling banyak 300 karakter.'),
});

const PratinjauQuery = z.object({
  peran: z.enum(['management', 'unit_head', 'hr_manager', 'company_admin'], { errorMap: () => ({ message: 'Peran tidak dikenal.' }) }),
  unit: z.string().uuid('Divisi tidak dikenal.').optional(),
});
const TerbitkanDto = z.object({
  catatan: z.string().trim().max(500, 'Catatan versi paling banyak 500 karakter.').nullish(),
  sudahPeriksa: z.literal(true, { errorMap: () => ({ message: 'Centang pernyataan ini untuk menerbitkan. Pratinjau ada di kartu "Pratinjau sesuai peran".' }) }),
});
const TarikDto = z.object({
  alasan: z
    .string({ required_error: 'Tulis alasan minimal 10 karakter. Alasan ini dikirim ke pembaca.' })
    .trim()
    .min(10, 'Tulis alasan minimal 10 karakter. Alasan ini dikirim ke pembaca.')
    .max(300, 'Alasan paling banyak 300 karakter.'),
});

/** Pembangun B · E4 Peta pola, E5 Validasi temuan, E6 Terbitkan. Hanya tim analis. */
@Controller('analisis')
export class HasilTerbitController {
  constructor(
    private readonly peta: PetaService,
    private readonly temuan: TemuanService,
    private readonly terbit: TerbitService,
  ) {}

  // ---- E4 Peta pola
  @Roles('analyst')
  @Get('jaringan')
  ringkasan(@CurrentCtx() ctx: UserCtx) {
    return this.peta.ringkasan(ctx);
  }

  /** Buka peta dengan identitas peserta: perlu kode verifikasi 60 menit + keperluan (tercatat di riwayat akses). */
  @Roles('analyst')
  @PerluVerifikasiBaru()
  @Post('jaringan/peta/buka')
  @HttpCode(200)
  bukaPeta(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(BukaPetaDto)) b: z.infer<typeof BukaPetaDto>) {
    return this.peta.buka(ctx, b.keperluan);
  }

  @Roles('analyst')
  @PerluVerifikasiBaru()
  @Get('jaringan/peta')
  petaJaringan(@CurrentCtx() ctx: UserCtx, @Query(new ZodPipe(PetaQuery)) q: z.infer<typeof PetaQuery>) {
    return this.peta.peta(ctx, q.jaringan);
  }

  @Roles('analyst')
  @Post('jaringan/peta/kunci')
  @HttpCode(200)
  kunciPeta(@CurrentCtx() ctx: UserCtx) {
    return this.peta.kunci(ctx);
  }

  // ---- E5 Validasi temuan
  @Roles('analyst')
  @Get('temuan')
  daftarTemuan(@CurrentCtx() ctx: UserCtx) {
    return this.temuan.daftar(ctx);
  }

  @Roles('analyst')
  @Get('temuan/:kode')
  rinciTemuan(@CurrentCtx() ctx: UserCtx, @Param('kode', new ZodPipe(KodeParam)) kode: string) {
    return this.temuan.rinci(ctx, kode);
  }

  @Roles('analyst')
  @Post('temuan/:kode/setujui')
  @HttpCode(200)
  setujui(@CurrentCtx() ctx: UserCtx, @Param('kode', new ZodPipe(KodeParam)) kode: string, @Body(new ZodPipe(SetujuiDto)) b: z.infer<typeof SetujuiDto>) {
    return this.temuan.setujui(ctx, kode, b);
  }

  @Roles('analyst')
  @Patch('temuan/:kode')
  ubah(@CurrentCtx() ctx: UserCtx, @Param('kode', new ZodPipe(KodeParam)) kode: string, @Body(new ZodPipe(UbahDto)) b: z.infer<typeof UbahDto>) {
    return this.temuan.ubah(ctx, kode, b);
  }

  @Roles('analyst')
  @Post('temuan/:kode/tolak')
  @HttpCode(200)
  tolak(@CurrentCtx() ctx: UserCtx, @Param('kode', new ZodPipe(KodeParam)) kode: string, @Body(new ZodPipe(TolakDto)) b: z.infer<typeof TolakDto>) {
    return this.temuan.tolak(ctx, kode, b);
  }

  @Roles('analyst')
  @Post('temuan/:kode/buka-lagi')
  @HttpCode(200)
  bukaLagi(@CurrentCtx() ctx: UserCtx, @Param('kode', new ZodPipe(KodeParam)) kode: string) {
    return this.temuan.bukaLagi(ctx, kode);
  }

  @Roles('analyst')
  @Post('temuan/:kode/keyakinan')
  @HttpCode(200)
  turunkan(@CurrentCtx() ctx: UserCtx, @Param('kode', new ZodPipe(KodeParam)) kode: string, @Body(new ZodPipe(TurunkanDto)) b: z.infer<typeof TurunkanDto>) {
    return this.temuan.turunkan(ctx, kode, b);
  }

  @Roles('analyst')
  @PerluVerifikasiBaru()
  @Get('temuan/:kode/orang-kunci')
  orangKunci(@CurrentCtx() ctx: UserCtx, @Param('kode', new ZodPipe(KodeParam)) kode: string) {
    return this.temuan.orangKunci(ctx, kode);
  }

  // ---- E6 Terbitkan
  @Roles('analyst')
  @Get('terbit')
  statusTerbit(@CurrentCtx() ctx: UserCtx) {
    return this.terbit.status(ctx);
  }

  @Roles('analyst')
  @Get('terbit/pratinjau')
  pratinjau(@CurrentCtx() ctx: UserCtx, @Query(new ZodPipe(PratinjauQuery)) q: z.infer<typeof PratinjauQuery>) {
    return this.terbit.pratinjau(ctx, q.peran, q.unit ?? null);
  }

  @Roles('analyst')
  @Post('terbit')
  @HttpCode(200)
  terbitkan(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(TerbitkanDto)) b: z.infer<typeof TerbitkanDto>) {
    return this.terbit.terbitkan(ctx, b);
  }

  @Roles('analyst')
  @Post('versi/:no/tarik')
  @HttpCode(200)
  tarik(@CurrentCtx() ctx: UserCtx, @Param('no', new ZodPipe(VersiParam)) no: string, @Body(new ZodPipe(TarikDto)) b: z.infer<typeof TarikDto>) {
    return this.terbit.tarik(ctx, no, b);
  }

  @Roles('analyst')
  @Post('versi/:no/kirim-ulang')
  @HttpCode(200)
  kirimUlang(@CurrentCtx() ctx: UserCtx, @Param('no', new ZodPipe(VersiParam)) no: string) {
    return this.terbit.kirimUlang(ctx, no);
  }
}
