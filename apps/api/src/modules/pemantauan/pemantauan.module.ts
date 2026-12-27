import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PersiapanModule } from '../persiapan/persiapan.module';
import { CronController, PemantauanController, UnitController } from './pemantauan.controller';
import { PemantauanService } from './pemantauan.service';
import { JadwalService } from './jadwal.service';

/** Pembangun C: pemantauan, pengingat, detail responden, perpanjang/tutup, kepala unit, cron (C1–C5) */
@Module({ imports: [AuthModule, PersiapanModule], controllers: [PemantauanController, UnitController, CronController], providers: [PemantauanService, JadwalService] })
export class PemantauanModule {}
