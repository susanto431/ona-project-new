import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PersiapanController } from './persiapan.controller';
import { PegawaiService } from './pegawai.service';
import { PersiapanService } from './persiapan.service';
import { InvitationService } from './invitation.service';
import { PenggunaService } from './pengguna.service';

/** Pembangun A: data pegawai, kuesioner, jadwal, tinjau & jadwalkan, pengguna & peran (A1–A6), riwayat. */
@Module({
  imports: [AuthModule],
  controllers: [PersiapanController],
  providers: [PegawaiService, PersiapanService, InvitationService, PenggunaService],
  exports: [InvitationService],
})
export class PersiapanModule {}
