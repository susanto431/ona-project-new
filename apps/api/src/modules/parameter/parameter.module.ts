import { Module } from '@nestjs/common';
import { ParameterController } from './parameter.controller';
import { ParameterService, PEMICU_HITUNG_ULANG } from './parameter.service';
import { AnalisisModule } from '../analisis/analisis.module';
import { AnalisisService } from '../analisis/analisis.service';

/**
 * E11 · Parameter analisis (Pembangun C, G2). Hitung ulang setelah simpan memakai penyedia `PEMICU_HITUNG_ULANG`
 * dari modul analisis bila tersedia (lihat parameter.service.ts).
 */
@Module({
  imports: [AnalisisModule],
  controllers: [ParameterController],
  providers: [
    ParameterService,
    // Simpan parameter → hitung ulang analisis gelombang itu.
    { provide: PEMICU_HITUNG_ULANG, useFactory: (a: AnalisisService) => (ctx: Parameters<AnalisisService['jalankan']>[0], companyId: string, wave: Parameters<AnalisisService['jalankan']>[2]) => a.jalankan(ctx, companyId, wave, 'parameter'), inject: [AnalisisService] },
  ],
  exports: [ParameterService],
})
export class ParameterModule {}
