import { Module } from '@nestjs/common';
import { SifatKerjaAdminController, SifatKerjaRespondenController, SifatKerjaUnitController } from './sifat-kerja.controller';
import { SifatKerjaSisiService } from './sifat-kerja-sisi.service';

/** E3 sifat kerja · sisi admin perusahaan, kepala divisi, dan langkah B4e di survei (G2). Sisi tim analis ada di modul analisis. */
@Module({
  controllers: [SifatKerjaAdminController, SifatKerjaUnitController, SifatKerjaRespondenController],
  providers: [SifatKerjaSisiService],
  exports: [SifatKerjaSisiService],
})
export class SifatKerjaModule {}
