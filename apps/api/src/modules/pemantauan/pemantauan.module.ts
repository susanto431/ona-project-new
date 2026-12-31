import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PersiapanModule } from '../persiapan/persiapan.module';
import { CronController, DataMentahController, PemantauanController, UbahJadwalController, UnitController } from './pemantauan.controller';
import { UbahJadwalService } from './ubah-jadwal.service';
import { DataMentahService } from './data-mentah.service';
import { PemantauanService } from './pemantauan.service';
import { JadwalService } from './jadwal.service';
import { SusulanService } from './susulan.service';
import { UkurUlangModule } from '../ukur-ulang/ukur-ulang.module';
import { AnalisisModule } from '../analisis/analisis.module';
import { SifatKerjaModule } from '../sifat-kerja/sifat-kerja.module';

/** Pembangun C: pemantauan, pengingat, detail responden, perpanjang/tutup, kepala unit, cron (C1–C5) */
@Module({ imports: [AuthModule, PersiapanModule, UkurUlangModule, AnalisisModule, SifatKerjaModule], controllers: [PemantauanController, UnitController, CronController, DataMentahController, UbahJadwalController], providers: [PemantauanService, JadwalService, DataMentahService, SusulanService, UbahJadwalService] })
export class PemantauanModule {}
