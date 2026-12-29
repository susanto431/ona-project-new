import { Module } from '@nestjs/common';
import { AnalisisController } from './analisis.controller';
import { AnalisisService } from './analisis.service';
import { RuangService } from './ruang.service';
import { SifatKerjaService } from './sifat-kerja.service';

/** Pembangun A · Analisis (G2): layanan hitung, E1 Ruang analisis, E2 Uji kualitas, E3 Sifat kerja (tim analis). */
@Module({ controllers: [AnalisisController], providers: [AnalisisService, RuangService, SifatKerjaService], exports: [AnalisisService] })
export class AnalisisModule {}
