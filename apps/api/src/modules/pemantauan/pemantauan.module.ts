import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';

/** Pembangun C: pemantauan, pengingat, detail responden, perpanjang/tutup, kepala unit, cron (C1–C5) */
@Module({ imports: [AuthModule], controllers: [], providers: [] })
export class PemantauanModule {}
