import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PersiapanModule } from '../persiapan/persiapan.module';
import { CronController, DataMentahController, PemantauanController, UnitController } from './pemantauan.controller';
import { DataMentahService } from './data-mentah.service';
import { PemantauanService } from './pemantauan.service';
import { JadwalService } from './jadwal.service';
import { SusulanService } from './susulan.service';
import { UkurUlangModule } from '../ukur-ulang/ukur-ulang.module';
import { AnalisisModule } from '../analisis/analisis.module';
import { SifatKerjaModule } from '../sifat-kerja/sifat-kerja.module';

/** Pembangun C: pemantauan, pengingat, detail responden, perpanjang/tutup, kepala unit, cron (C1–C5) */
@Module({ imports: [AuthModule, PersiapanModule, UkurUlangModule, AnalisisModule, SifatKerjaModule], controllers: [PemantauanController, UnitController, CronController, DataMentahController], providers: [PemantauanService, JadwalService, DataMentahService, SusulanService] })
export class PemantauanModule {}
