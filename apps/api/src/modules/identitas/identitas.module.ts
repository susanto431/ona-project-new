import { Module } from '@nestjs/common';
import { IdentitasController } from './identitas.controller';
import { RiwayatAksesAdminService } from './riwayat-akses-admin.service';

/**
 * Modul identitas (G2): riwayat akses data dengan identitas peserta untuk admin (E12).
 * Penulis kejadian (RiwayatAksesService) ada di CommonModule (global) agar bisa dipakai modul E4/E9/E10/E13/E14.
 * Verifikasi ulang 60 menit tetap di /api/auth/verifikasi-ulang/* dan @PerluVerifikasiBaru.
 */
@Module({
  controllers: [IdentitasController],
  providers: [RiwayatAksesAdminService],
})
export class IdentitasModule {}
