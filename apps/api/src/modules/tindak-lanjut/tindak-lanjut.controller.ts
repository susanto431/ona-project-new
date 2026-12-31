import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { CurrentCtx, PerluVerifikasiBaru, Roles } from '../../common/auth/decorators';
import type { UserCtx } from '../../common/auth/context';
import { ZodPipe } from '../../common/zod.pipe';
import { notFound } from '../../common/errors';
import { ProgramService } from './program.service';
import { IndividuService } from './individu.service';
import { JENIS_INDIVIDU, STATUS } from './bersama';

const tanggal = (pesan: string) => z.string({ required_error: pesan, invalid_type_error: pesan }).regex(/^\d{4}-\d{2}-\d{2}$/, pesan);
const teks = (min: number, max: number, pendek: string, panjang?: string) =>
  z.string({ required_error: pendek, invalid_type_error: pendek }).trim().min(min, pendek).max(max, panjang ?? `Paling banyak ${max} karakter.`);

const ProgramDto = z.object({
  temuan: z.string({ required_error: 'Pilih temuan dasar.' }).trim().min(1, 'Pilih temuan dasar.').max(20, 'Pilih temuan dasar.'),
  saran: z.string().trim().max(20).nullish(),
  nama: teks(5, 90, 'Tulis nama program minimal 5 karakter.'),
  pjEmployeeId: z.string().uuid('Pilih penanggung jawab.').nullish(),
  target: teks(10, 240, 'Tulis target minimal 10 karakter.'),
  tenggat: tanggal('Isi tenggat program.').nullish(),
  divisi: z.array(z.string().uuid('Pilih divisi dari daftar.'), { required_error: 'Pilih minimal satu divisi.' }).min(1, 'Pilih minimal satu divisi.').max(50),
});
const ProgramDivisiDto = z.object({
  nama: teks(5, 90, 'Tulis nama program minimal 5 karakter.'),
  temuan: z.string({ required_error: 'Pilih temuan dasar.' }).trim().min(1, 'Pilih temuan dasar.').max(20, 'Pilih temuan dasar.'),
  rencana: teks(10, 300, 'Tulis rencana minimal 10 karakter.'),
  penanggungJawab: teks(1, 80, 'Isi penanggung jawab.'),
  target: teks(10, 240, 'Tulis target minimal 10 karakter.'),
  tenggat: tanggal('Isi tenggat program.'),
});
const JawabDto = z
  .object({
    ikut: z.boolean({ required_error: 'Pilih ikut atau tidak ikut.', invalid_type_error: 'Pilih ikut atau tidak ikut.' }),
    alasan: z.string().trim().max(300, 'Alasan paling banyak 300 karakter.').nullish(),
  })
  .superRefine((v, c) => {
    if (!v.ikut && (v.alasan ?? '').length < 10) c.addIssue({ code: 'custom', path: ['alasan'], message: 'Tulis alasan minimal 10 karakter.' });
  });
const KemajuanDto = z.object({
  status: z.enum(STATUS, { errorMap: () => ({ message: 'Pilih status.' }) }),
  kemajuan: teks(1, 90, 'Tulis kemajuan singkat.'),
  persen: z.number({ invalid_type_error: 'Isi angka 0–100.' }).int('Isi angka bulat 0–100.').min(0, 'Isi angka 0–100.').max(100, 'Isi angka 0–100.').nullish(),
  tenggat: tanggal('Isi tanggal yang benar.').nullish(),
  alasan: z.string().trim().max(160, 'Alasan paling banyak 160 karakter.').nullish(),
});
const TambahDto = z.object({
  employeeId: z.string({ required_error: 'Pilih peserta.' }).uuid('Pilih peserta.'),
  jenis: z.enum(JENIS_INDIVIDU, { errorMap: () => ({ message: 'Pilih jenis tindak lanjut.' }) }),
  rencana: teks(10, 200, 'Tulis rencana minimal 10 karakter.'),
  penanggungJawab: teks(1, 80, 'Isi penanggung jawab.'),
  tenggat: tanggal('Isi tenggat.'),
  bagikanAtasan: z.boolean().default(true),
});
const UbahDto = z.object({
  status: z.enum(STATUS, { errorMap: () => ({ message: 'Pilih status.' }) }).optional(),
  bagikanAtasan: z.boolean().optional(),
  kemajuan: z.string().trim().max(300, 'Catatan kemajuan paling banyak 300 karakter.').nullish(),
  rencana: teks(10, 200, 'Tulis rencana minimal 10 karakter.').optional(),
  penanggungJawab: teks(1, 80, 'Isi penanggung jawab.').optional(),
  tenggat: tanggal('Isi tenggat.').optional(),
});
const UbahAtasanDto = z.object({
  status: z.enum(STATUS, { errorMap: () => ({ message: 'Pilih status.' }) }),
  kemajuan: z.string().trim().max(300, 'Catatan kemajuan paling banyak 300 karakter.').nullish(),
});

const uuid = new ParseUUIDPipe({ exceptionFactory: () => notFound('Data tidak ditemukan.') });

/** E14 · Program tindak lanjut (organisasi, divisi) dan catatan tindak lanjut individu. */
@Controller()
export class TindakLanjutController {
  constructor(
    private readonly program: ProgramService,
    private readonly individu: IndividuService,
  ) {}

  // ---- Program organisasi dan divisi
  @Roles('management', 'analyst', 'hr_manager')
  @Get('program')
  daftar(@CurrentCtx() ctx: UserCtx) {
    return this.program.daftar(ctx);
  }

  /** Manajemen: tetapkan dan bagikan. Tim analis: kirim draf ke manajemen. */
  @Roles('management', 'analyst')
  @Post('program')
  @HttpCode(200)
  buat(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(ProgramDto)) b: z.infer<typeof ProgramDto>) {
    return this.program.buat(ctx, b);
  }

  @Roles('management')
  @Post('program/:id/tetapkan')
  @HttpCode(200)
  tetapkan(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string, @Body(new ZodPipe(ProgramDto)) b: z.infer<typeof ProgramDto>) {
    return this.program.tetapkanDraf(ctx, id, b);
  }

  @Roles('management')
  @Post('program/:id/ingatkan')
  @HttpCode(200)
  ingatkan(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string) {
    return this.program.ingatkan(ctx, id);
  }

  /** Penanggung jawab (atau kepala divisi untuk program divisinya, manajemen untuk program organisasi). */
  @Roles('management', 'unit_head', 'analyst', 'hr_manager')
  @Post('program/:id/kemajuan')
  @HttpCode(200)
  kemajuan(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string, @Body(new ZodPipe(KemajuanDto)) b: z.infer<typeof KemajuanDto>) {
    return this.program.kemajuan(ctx, id, b);
  }

  // ---- Kepala divisi
  @Roles('unit_head')
  @Get('unit/program')
  unitProgram(@CurrentCtx() ctx: UserCtx) {
    return this.program.untukKepala(ctx);
  }

  @Roles('unit_head')
  @Post('program/:id/keikutsertaan')
  @HttpCode(200)
  jawab(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string, @Body(new ZodPipe(JawabDto)) b: z.infer<typeof JawabDto>) {
    return this.program.jawab(ctx, id, b);
  }

  @Roles('unit_head')
  @Post('unit/program')
  @HttpCode(200)
  buatDivisi(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(ProgramDivisiDto)) b: z.infer<typeof ProgramDivisiDto>) {
    return this.program.buatDivisi(ctx, b);
  }

  /** Tindak lanjut anggota tim yang dibagikan HR manager ke atasan langsung (tanpa data jaringan). */
  @Roles('unit_head')
  @Get('unit/tindak-lanjut-anggota')
  anggota(@CurrentCtx() ctx: UserCtx) {
    return this.individu.daftarAtasan(ctx);
  }

  @Roles('unit_head')
  @Patch('unit/tindak-lanjut-anggota/:id')
  ubahAnggota(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string, @Body(new ZodPipe(UbahAtasanDto)) b: z.infer<typeof UbahAtasanDto>) {
    return this.individu.ubahAtasan(ctx, id, b);
  }

  // ---- HR manager: tindak lanjut individu (kode email 60 menit)
  @Roles('hr_manager')
  @PerluVerifikasiBaru()
  @Get('hr/tindak-lanjut')
  daftarHr(@CurrentCtx() ctx: UserCtx) {
    return this.individu.daftarHr(ctx);
  }

  @Roles('hr_manager')
  @PerluVerifikasiBaru()
  @Post('hr/tindak-lanjut')
  @HttpCode(200)
  tambah(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(TambahDto)) b: z.infer<typeof TambahDto>) {
    return this.individu.tambah(ctx, b);
  }

  @Roles('hr_manager')
  @PerluVerifikasiBaru()
  @Patch('hr/tindak-lanjut/:id')
  ubah(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string, @Body(new ZodPipe(UbahDto)) b: z.infer<typeof UbahDto>) {
    return this.individu.ubahHr(ctx, id, b);
  }
}
