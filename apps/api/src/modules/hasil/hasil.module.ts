import { Module } from '@nestjs/common';
import { HasilController } from './hasil.controller';
import { HasilService } from './hasil.service';

/** Pembaca hasil (G2): E7 Hasil survei, E8 Hasil divisi, E9 Laporan dan unduh PDF. Membaca salinan versi terbit apa adanya. */
@Module({
  controllers: [HasilController],
  providers: [HasilService],
})
export class HasilModule {}
