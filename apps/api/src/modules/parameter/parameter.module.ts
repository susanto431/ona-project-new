import { Module } from '@nestjs/common';
import { ParameterController } from './parameter.controller';
import { ParameterService } from './parameter.service';

/**
 * E11 · Parameter analisis (Pembangun C, G2). Hitung ulang setelah simpan memakai penyedia `PEMICU_HITUNG_ULANG`
 * dari modul analisis bila tersedia (lihat parameter.service.ts).
 */
@Module({ controllers: [ParameterController], providers: [ParameterService], exports: [ParameterService] })
export class ParameterModule {}
