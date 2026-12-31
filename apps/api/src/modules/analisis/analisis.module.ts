import { Module } from '@nestjs/common';
import { AnalisisController } from './analisis.controller';
import { AnalisisService } from './analisis.service';
import { AnalisisOtomatisService } from './analisis-otomatis.service';
import { RuangService } from './ruang.service';
import { SifatKerjaService } from './sifat-kerja.service';
import { HasilTerbitController } from './hasil-terbit.controller';
import { PetaService } from './peta.service';
import { TemuanService } from './temuan.service';
import { TerbitService } from './terbit.service';

/** Analisis (G2): layanan hitung, E1 Ruang analisis, E2 Uji kualitas, E3 Sifat kerja, E4 Peta pola, E5 Validasi temuan, E6 Terbitkan (tim analis). */
@Module({
  controllers: [AnalisisController, HasilTerbitController],
  providers: [AnalisisService, AnalisisOtomatisService, RuangService, SifatKerjaService, PetaService, TemuanService, TerbitService],
  exports: [AnalisisService, AnalisisOtomatisService],
})
export class AnalisisModule {}
