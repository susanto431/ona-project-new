import { Module } from '@nestjs/common';
import { UkurUlangController } from './ukur-ulang.controller';
import { UkurUlangService } from './ukur-ulang.service';
import { PerbandinganService } from './perbandingan.service';

/** E15 · Ukur ulang dan pengingatnya (Pembangun C, G2). Pengingat dikirim cron pengingat harian (modul pemantauan). */
@Module({ controllers: [UkurUlangController], providers: [UkurUlangService, PerbandinganService], exports: [UkurUlangService] })
export class UkurUlangModule {}
