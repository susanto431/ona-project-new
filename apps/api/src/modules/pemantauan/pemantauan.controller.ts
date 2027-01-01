import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { CronOnly, CurrentCtx, Roles } from '../../common/auth/decorators';
import { UkurUlangService } from '../ukur-ulang/ukur-ulang.service';
import type { UserCtx } from '../../common/auth/context';
import { ZodPipe } from '../../common/zod.pipe';
import { notFound } from '../../common/errors';
import { config } from '../../config';
import { PemantauanService } from './pemantauan.service';
import { LaporanBukanSayaService } from '../../common/laporan-bukan-saya.service';
import { JadwalService } from './jadwal.service';
import { DataMentahService } from './data-mentah.service';
import { UbahJadwalService } from './ubah-jadwal.service';
import { SusulanService } from './susulan.service';
import { AnalisisOtomatisService } from '../analisis/analisis-otomatis.service';
import { SifatKerjaSisiService } from '../sifat-kerja/sifat-kerja-sisi.service';
import { adaTautan, PESAN_TAUTAN, phoneDigits } from './hitung';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => notFound('Data tidak ditemukan.') });

/** MVP-C6: tambah peserta susulan, pindah divisi, hapus peserta susulan. */
const teks = (max: number) => z.string().trim().max(max, `Maksimal ${max} karakter.`);
const opsional = (max: number) => teks(max).nullish();
const TambahDto = z.object({
  nama: teks(120).min(1, 'Isi nama lengkap.'),
  jabatan: teks(120).min(1, 'Isi jabatan.'),
  divisiId: z.string().uuid('Pilih divisi.'),
  departemenId: z.string().uuid().nullish(),
  section: opsional(120),
  cabang: opsional(120),
  email: opsional(200),
  whatsapp: opsional(30),
  level: opsional(60),
  tanggalMasuk: opsional(10),
});
const PindahDto = z.object({ divisiId: z.string().uuid('Pilih divisi.'), departemenId: z.string().uuid().nullish() });
const HapusDto = z.object({ alasan: teks(200).min(1, 'Pilih alasan.') });

const OrangQuery = z.object({
  q: z.string().max(100).optional(),
  status: z.enum(['not_started', 'partial', 'complete']).optional().or(z.literal('').transform(() => undefined)),
  divisi: z.string().uuid('Divisi tidak dikenal.').optional().or(z.literal('').transform(() => undefined)),
  kanal: z.enum(['email', 'whatsapp', 'account']).optional().or(z.literal('').transform(() => undefined)),
  halaman: z.coerce.number().int().min(1).max(10000).default(1),
});

const Catatan = z
  .string()
  .max(300, 'Catatan paling banyak 300 karakter.')
  .refine((v) => !adaTautan(v), PESAN_TAUTAN);

const PengingatDto = z.object({
  sasaran: z.enum(['semua', 'divisi', 'terpilih'], { errorMap: () => ({ message: 'Pilih penerima.' }) }),
  divisiId: z.string().uuid('Pilih divisi.').optional(),
  respondentIds: z.array(z.string().uuid()).max(1000).optional(),
  catatan: Catatan.optional(),
  kirimEmail: z.boolean().optional(),
});

const PratinjauQuery = z.object({
  jenis: z.enum(['invitation', 'reminder', 'reissue']).default('reminder'),
  catatan: Catatan.optional(),
  contoh: z.string().uuid().optional().or(z.literal('').transform(() => undefined)),
});

const OtomatisDto = z.object({
  aktif: z.boolean(),
  jam: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Pilih jam kirim.')
    .optional(),
  hari: z.array(z.number().int().min(0).max(7)).min(1, 'Pilih minimal satu hari, atau matikan email otomatis.').max(7).optional(),
});

const KontakDto = z
  .object({
    email: z.string().trim().email('Format email belum benar, misalnya nama@perusahaan.co.id.').max(200).optional(),
    whatsapp: z
      .string()
      .max(30)
      .superRefine((v, c) => {
        const d = phoneDigits(v);
        if (!d) c.addIssue({ code: 'custom', message: 'Isi nomor WhatsApp yang baru.' });
        else if (!d.startsWith('08')) c.addIssue({ code: 'custom', message: 'Nomor diawali 08 atau +62, misalnya 0812-3456-4417.' });
        else if (d.length < 10 || d.length > 13) c.addIssue({ code: 'custom', message: 'Nomor belum lengkap. Isi 10–13 angka, misalnya 0812-3456-4417.' });
      })
      .optional(),
    kirimUlang: z.boolean().optional(),
    /** Tetap simpan walau nomor juga tercatat untuk pegawai lain. */
    nomorSamaDisetujui: z.boolean().optional(),
  })
  .refine((v) => v.email !== undefined || v.whatsapp !== undefined, { message: 'Isi kontak yang baru.', path: ['whatsapp'] });

const SandiDto = z.object({ password: z.string().min(1, 'Kata sandi Anda belum diisi.').max(200) });

const PerpanjangDto = z.object({
  tutupBaru: z.string().datetime({ offset: true, message: 'Pilih tanggal tutup baru.' }),
  beriTahu: z.boolean().optional(),
});

const TutupDto = z.object({
  alasan: z.string().max(300, 'Alasan paling banyak 300 karakter.').optional(),
  konfirmasi: z.literal(true, { errorMap: () => ({ message: 'Konfirmasi penutupan diperlukan.' }) }),
});

const DevCronDto = z.object({ jenis: z.enum(['pengingat', 'gambar-harian']) });

const KodeDto = z.object({ kode: z.string().trim().min(1, 'Masukkan kode 6 angka dari email.').max(20) });
const UnduhQuery = z.object({
  format: z.enum(['xlsx', 'csv']).default('xlsx'),
  lembar: z.enum(['responden', 'ikatan', 'jawaban', 'alasan', 'panduan']).default('responden'),
});

/** US-65: unduh data mentah. Hanya tim analis dan HR manager (bukan admin, bukan kepala unit); kode email dulu; tiap unduhan tercatat. */
@Controller('admin/data-mentah')
export class DataMentahController {
  constructor(private readonly svc: DataMentahService) {}

  @Roles('analyst', 'hr_manager')
  @Get()
  status(@CurrentCtx() ctx: UserCtx) {
    return this.svc.status(ctx);
  }

  @Roles('analyst', 'hr_manager')
  @Post('kode')
  @HttpCode(200)
  kode(@CurrentCtx() ctx: UserCtx) {
    return this.svc.kirimKode(ctx);
  }

  @Roles('analyst', 'hr_manager')
  @Post('verifikasi')
  @HttpCode(200)
  verifikasi(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(KodeDto)) b: z.infer<typeof KodeDto>) {
    return this.svc.verifikasi(ctx, b.kode);
  }

  @Roles('analyst', 'hr_manager')
  @Get('unduh')
  async unduh(@CurrentCtx() ctx: UserCtx, @Query(new ZodPipe(UnduhQuery)) q: z.infer<typeof UnduhQuery>, @Res() res: Response) {
    const f = await this.svc.unduh(ctx, q.format, q.lembar);
    res.setHeader('Content-Type', f.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${f.fileName}"`);
    res.send(f.buffer);
  }
}

/** C1–C4: pemantauan admin perusahaan (analis boleh melihat ringkasan & daftar, tanpa aksi kirim). */
/** MVP-A4c · US-72 ubah jadwal, US-73 hapus jadwal (survei terjadwal atau berjalan). Hanya admin perusahaan. */
const tanggalRe = /^\d{4}-\d{2}-\d{2}$/;
const jamRe = /^([01]\d|2[0-3]):[0-5]\d$/;
const UbahJadwalDto = z.object({
  startDate: z.string().regex(tanggalRe, 'Isi tanggal dibuka.').optional(),
  startTime: z.string().regex(jamRe, 'Isi jam dibuka.').optional(),
  endDate: z.string().regex(tanggalRe, 'Isi tanggal ditutup.'),
  endTime: z.string().regex(jamRe, 'Isi jam ditutup.'),
  beriTahu: z.boolean().optional(),
  /** US-75 D1: wajib (dicek di layanan) bila membuka kembali setelah lewat 14 hari sejak ditutup. */
  alasan: z.string().trim().max(300, 'Alasan paling banyak 300 karakter.').optional(),
});
const HapusJadwalDto = z.object({
  alasan: z.string({ required_error: 'Alasan menghapus wajib diisi.' }).trim().min(1, 'Alasan menghapus wajib diisi.').max(300, 'Alasan paling banyak 300 karakter.'),
  beriTahu: z.boolean().optional(),
});

@Controller('admin/jadwal')
export class UbahJadwalController {
  constructor(private readonly svc: UbahJadwalService) {}

  @Roles('company_admin')
  @Get('kondisi')
  kondisi(@CurrentCtx() ctx: UserCtx) {
    return this.svc.kondisi(ctx);
  }

  @Roles('company_admin')
  @Post('ubah')
  @HttpCode(200)
  ubah(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(UbahJadwalDto)) dto: z.infer<typeof UbahJadwalDto>) {
    return this.svc.ubah(ctx, dto);
  }

  @Roles('company_admin')
  @Post('hapus')
  @HttpCode(200)
  hapus(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(HapusJadwalDto)) dto: z.infer<typeof HapusJadwalDto>) {
    return this.svc.hapus(ctx, dto);
  }
}

@Controller('admin/pemantauan')
export class PemantauanController {
  constructor(
    private readonly svc: PemantauanService,
    private readonly jadwal: JadwalService,
    private readonly susulan: SusulanService,
  ) {}

  @Roles('company_admin')
  @Get('unit-pilihan')
  unitPilihan(@CurrentCtx() ctx: UserCtx) {
    return this.susulan.pilihanUnit(ctx);
  }

  @Roles('company_admin')
  @Post('peserta')
  tambahPeserta(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(TambahDto)) dto: z.infer<typeof TambahDto>) {
    return this.susulan.tambah(ctx, dto);
  }

  @Roles('company_admin')
  @Post('orang/:id/pindah-unit')
  @HttpCode(200)
  pindahUnit(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string, @Body(new ZodPipe(PindahDto)) dto: z.infer<typeof PindahDto>) {
    return this.susulan.pindahUnit(ctx, id, dto);
  }

  @Roles('company_admin')
  @Delete('orang/:id')
  hapusPeserta(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string, @Body(new ZodPipe(HapusDto)) dto: z.infer<typeof HapusDto>) {
    return this.susulan.hapus(ctx, id, dto.alasan);
  }

  @Roles('company_admin', 'analyst', 'hr_manager')
  @Get('ringkasan')
  ringkasan(@CurrentCtx() ctx: UserCtx) {
    return this.svc.ringkasan(ctx);
  }

  @Roles('company_admin', 'analyst', 'hr_manager')
  @Get('orang')
  orang(@CurrentCtx() ctx: UserCtx, @Query(new ZodPipe(OrangQuery)) q: z.infer<typeof OrangQuery>) {
    return this.svc.orang(ctx, q);
  }

  @Roles('company_admin')
  @Get('orang/:id')
  detail(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string) {
    return this.svc.detail(ctx, id);
  }

  @Roles('company_admin')
  @Patch('orang/:id/kontak')
  kontak(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string, @Body(new ZodPipe(KontakDto)) dto: z.infer<typeof KontakDto>) {
    return this.svc.ubahKontak(ctx, id, dto);
  }

  @Roles('company_admin')
  @Post('orang/:id/kirim-ulang-akses')
  @HttpCode(200)
  kirimUlang(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string) {
    return this.svc.kirimUlangAkses(ctx, id);
  }

  @Roles('company_admin')
  @Post('orang/:id/atur-ulang-sandi')
  @HttpCode(200)
  aturUlangSandi(@CurrentCtx() ctx: UserCtx, @Param('id', uuid) id: string, @Body(new ZodPipe(SandiDto)) dto: z.infer<typeof SandiDto>) {
    return this.svc.aturUlangSandi(ctx, id, dto.password);
  }

  @Roles('company_admin')
  @Post('pengingat')
  @HttpCode(200)
  pengingat(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(PengingatDto)) dto: z.infer<typeof PengingatDto>) {
    return this.svc.kirimPengingat(ctx, dto);
  }

  @Roles('company_admin')
  @Get('pratinjau-pesan')
  pratinjau(@CurrentCtx() ctx: UserCtx, @Query(new ZodPipe(PratinjauQuery)) q: z.infer<typeof PratinjauQuery>) {
    return this.svc.pratinjau(ctx, q);
  }

  @Roles('company_admin')
  @Put('pengingat-otomatis')
  otomatis(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(OtomatisDto)) dto: z.infer<typeof OtomatisDto>) {
    return this.svc.aturOtomatis(ctx, dto);
  }

  @Roles('company_admin')
  @Get('antrean-wa')
  antrean(@CurrentCtx() ctx: UserCtx) {
    return this.svc.antreanWa(ctx);
  }

  @Roles('company_admin')
  @Post('antrean-wa/:dispatchId/tandai')
  @HttpCode(200)
  tandai(@CurrentCtx() ctx: UserCtx, @Param('dispatchId', uuid) id: string) {
    return this.svc.tandaiWa(ctx, id);
  }

  @Roles('company_admin')
  @Post('perpanjang')
  @HttpCode(200)
  perpanjang(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(PerpanjangDto)) dto: z.infer<typeof PerpanjangDto>) {
    return this.svc.perpanjang(ctx, dto);
  }

  @Roles('company_admin')
  @Post('tutup')
  @HttpCode(200)
  tutup(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(TutupDto)) dto: z.infer<typeof TutupDto>) {
    return this.svc.tutup(ctx, dto);
  }

  /** Alat uji lokal: hanya bila config.devTools (tidak pernah di produksi). */
  @Roles('company_admin')
  @Get('dev')
  devStatus() {
    if (!config.devTools) throw notFound();
    return { tersedia: true };
  }

  @Roles('company_admin')
  @Post('dev/jalankan-cron')
  @HttpCode(200)
  devCron(@CurrentCtx() ctx: UserCtx, @Body(new ZodPipe(DevCronDto)) dto: z.infer<typeof DevCronDto>) {
    if (!config.devTools) throw notFound();
    return dto.jenis === 'pengingat'
      ? this.jadwal.cronPengingat({ companyId: ctx.companyId!, paksa: true })
      : this.jadwal.cronGambarHarian({ companyId: ctx.companyId! });
  }
}

/** C5: beranda kepala unit (hanya unit miliknya, tanpa nama). */
@Controller('unit')
export class UnitController {
  constructor(private readonly jadwal: JadwalService) {}

  @Roles('unit_head')
  @Get('ringkasan')
  ringkasan(@CurrentCtx() ctx: UserCtx) {
    return this.jadwal.ringkasanUnit(ctx);
  }

  @Roles('unit_head')
  @Post('minta-pengingat')
  @HttpCode(200)
  minta(@CurrentCtx() ctx: UserCtx) {
    return this.jadwal.mintaPengingat(ctx);
  }
}

/** Hitungan analisis otomatis hanya dimulai bila pemanggilan cron baru berjalan kurang dari ini (ms). */
const BATAS_MULAI_MS = 3_000;

/** Vercel Cron memanggil dengan GET + Authorization: Bearer CRON_SECRET. */
@Controller('cron')
export class CronController {
  constructor(
    private readonly jadwal: JadwalService,
    private readonly laporan: LaporanBukanSayaService,
    private readonly ukurUlang: UkurUlangService,
    private readonly otomatis: AnalisisOtomatisService,
    private readonly sifatKerja: SifatKerjaSisiService,
  ) {}

  /** US-17 AC2 (G2): permintaan sifat kerja ke kepala divisi bukan peserta survei, sekali saat pengumpulan dibuka. */
  private async prosesSifatKerja() {
    try {
      return await this.sifatKerja.cronMintaKepala();
    } catch {
      return null;
    }
  }

  /**
   * US-67 (G2): gelombang yang baru ditutup masuk antrean analisis, lalu satu gelombang dihitung per pemanggilan.
   * Hitungan (±7,7 detik untuk 1.000 orang) hanya dimulai bila pemanggilan ini baru berjalan < BATAS_MULAI_MS, supaya
   * tidak melewati batas waktu fungsi; sisanya menunggu pemanggilan cron berikutnya (paling lambat 18.00 WIB).
   */
  private async prosesAnalisis(mulai: number) {
    try {
      const antre = await this.otomatis.catatTutup();
      const hitung = Date.now() - mulai < BATAS_MULAI_MS ? await this.otomatis.prosesAntrean() : 'ditunda';
      return { antre, hitung };
    } catch {
      return null;
    }
  }

  /** E15 (G2): pengingat ukur ulang H-1 bulan / H-2 minggu / hari H ikut cron pengingat 09.00 WIB. Gagal di sini tidak menghentikan pengingat G1. */
  private async prosesUkurUlang() {
    try {
      return await this.ukurUlang.cron();
    } catch {
      return null;
    }
  }

  /** MVP-B1d: laporan "Saya bukan …" yang sudah lewat 30 menit ikut diputuskan di setiap cron. */
  private async prosesLaporan() {
    try {
      return await this.laporan.proses();
    } catch {
      return null;
    }
  }

  @CronOnly()
  @Get('pengingat')
  async pengingat() {
    const mulai = Date.now();
    const laporanBukanSaya = await this.prosesLaporan();
    const hasil = await this.jadwal.cronPengingat();
    const ukurUlang = await this.prosesUkurUlang();
    const sifatKerja = await this.prosesSifatKerja();
    return { ...hasil, laporanBukanSaya, ukurUlang, sifatKerja, analisis: await this.prosesAnalisis(mulai) };
  }

  @CronOnly()
  @Get('gambar-harian')
  async gambar() {
    const mulai = Date.now();
    const laporanBukanSaya = await this.prosesLaporan();
    const gambar = await this.jadwal.cronGambarHarian();
    const sifatKerja = await this.prosesSifatKerja();
    return { ...gambar, laporanBukanSaya, sifatKerja, analisis: await this.prosesAnalisis(mulai) };
  }
}
