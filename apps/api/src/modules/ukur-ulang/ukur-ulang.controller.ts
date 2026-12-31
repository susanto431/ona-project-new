import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentCtx, PerluVerifikasiBaru, Roles } from '../../common/auth/decorators';
import type { UserCtx } from '../../common/auth/context';
import { ZodPipe } from '../../common/zod.pipe';
import { notFound } from '../../common/errors';
import { UkurUlangService } from './ukur-ulang.service';
import { PerbandinganService } from './perbandingan.service';
import { JENIS, PERAN_PENERIMA } from './pengingat';

const dateRe = /^\d{4}-\d{2}-\d{2}$/;
const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
const JadwalDto = z.object({
  startDate: z.string({ required_error: 'Isi tanggal dibuka.' }).regex(dateRe, 'Isi tanggal dibuka.'),
  startTime: z.string({ required_error: 'Isi jam dibuka.' }).regex(timeRe, 'Isi jam dibuka.'),
  endDate: z.string({ required_error: 'Isi tanggal ditutup.' }).regex(dateRe, 'Isi tanggal ditutup.'),
  endTime: z.string({ required_error: 'Isi jam ditutup.' }).regex(timeRe, 'Isi jam ditutup.'),
});
const PratinjauDto = z.object({
  waktu: z.enum(JENIS as [string, ...string[]], { errorMap: () => ({ message: 'Pilih waktu pengingat.' }) }),
  peran: z.enum(PERAN_PENERIMA as [string, ...string[]], { errorMap: () => ({ message: 'Pilih peran penerima.' }) }),
  startDate: z.string().regex(dateRe, 'Isi tanggal dibuka.').optional(),
  startTime: z.string().regex(timeRe, 'Isi jam dibuka.').optional(),
  endDate: z.string().regex(dateRe, 'Isi tanggal ditutup.').optional(),
  endTime: z.string().regex(timeRe, 'Isi jam ditutup.').optional(),
});
/** US-74: aturan ubah dan hapus jadwal untuk ukur ulang ini. terpisah=false → sama dengan survei pertama. */
const AturanJadwalDto = z.object({
  terpisah: z.boolean(),
  majukanTutup: z.boolean().default(true),
  hapusSaatBerjalan: z.boolean().default(true),
  emailBawaan: z.boolean().default(true),
});
const uuid = new ParseUUIDPipe({ exceptionFactory: () => notFound('Pengingat tidak ditemukan.') });

/** E15 · Ukur ulang dan pengingatnya. Layar 1 hanya admin perusahaan; Layar 2 perbandingan untuk pembaca hasil. */
@Controller()
export class UkurUlangController {
  constructor(
    private readonly svc: UkurUlangService,
    private readonly banding: PerbandinganService,
  ) {}

  @Roles('company_admin')
  @Get('admin/ukur-ulang')
  baca(@CurrentCtx() ctx: UserCtx) {
    return this.svc.baca(ctx);
  }

  /** Jadwalkan (atau ubah jadwal) ukur ulang. Kuesioner harus sudah disalin. */
  @Roles('company_admin')
  @Post('admin/ukur-ulang')
  @HttpCode(200)
  jadwalkan(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(JadwalDto)) dto: z.infer<typeof JadwalDto>) {
    return this.svc.jadwalkan(ctx, dto);
  }

  @Roles('company_admin')
  @Post('admin/ukur-ulang/aturan-jadwal')
  @HttpCode(200)
  aturanJadwal(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(AturanJadwalDto)) dto: z.infer<typeof AturanJadwalDto>) {
    return this.svc.simpanAturanJadwal(ctx, dto);
  }

  /** Salin kuesioner gelombang sebelumnya → gelombang ukur ulang (draf). Idempoten. */
  @Roles('company_admin')
  @Post('admin/ukur-ulang/salin-kuesioner')
  @HttpCode(200)
  salin(@CurrentCtx() ctx: UserCtx) {
    return this.svc.salinKuesioner(ctx);
  }

  @Roles('company_admin')
  @Get('admin/ukur-ulang/pengingat')
  async pengingat(@CurrentCtx() ctx: UserCtx) {
    const d = await this.svc.baca(ctx);
    return { pengingat: d.pengingat, penerima: d.penerima };
  }

  /** Pratinjau email pengingat per waktu dan peran (teks dari server, satu sumber dengan email yang dikirim). */
  @Roles('company_admin')
  @Get('admin/ukur-ulang/pratinjau')
  pratinjau(@CurrentCtx() ctx: UserCtx, @Query(new ZodPipe(PratinjauDto)) q: z.infer<typeof PratinjauDto>) {
    return this.svc.pratinjau(ctx, q as Parameters<UkurUlangService['pratinjau']>[1]);
  }

  @Roles('company_admin')
  @Post('admin/ukur-ulang/pengingat/:id/kirim-ulang')
  @HttpCode(200)
  kirimUlang(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string) {
    return this.svc.kirimUlang(ctx, id);
  }

  /**
   * E15 Layar 2: perbandingan antargelombang dari salinan versi terbit kedua gelombang. Manajemen dan HR manager membaca agregat
   * perusahaan; kepala divisi hanya divisinya (unitId dari sesi). Tanpa identitas.
   */
  @Roles('management', 'hr_manager', 'unit_head')
  @Get('hasil/perbandingan')
  perbandingan(@CurrentCtx() ctx: UserCtx) {
    return this.banding.baca(ctx);
  }

  /**
   * Perubahan posisi jaringan per orang (HR manager): kode email baru, sesi data dengan identitas peserta (lingkup + alasan dari E10),
   * hanya peserta yang menyetujui di kedua gelombang. Setiap pembukaan tercatat di riwayat akses.
   */
  @Roles('hr_manager')
  @PerluVerifikasiBaru()
  @Get('hasil/perbandingan/per-orang')
  perOrang(@CurrentCtx() ctx: UserCtx) {
    return this.banding.perOrang(ctx);
  }
}
