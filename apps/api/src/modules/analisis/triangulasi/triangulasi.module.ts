import { Module } from '@nestjs/common';
import { TriangulasiController } from './triangulasi.controller';
import { TriangulasiService } from './triangulasi.service';

/**
 * E13 · Triangulasi data tambahan (G2, opsional per proyek). Modul terpisah dari AnalisisModule supaya tidak bergantung
 * padanya: modul terbit bisa memanggil `triangulasiUntukLaporan` (laporan.ts) atau mengimpor modul ini.
 */
@Module({ controllers: [TriangulasiController], providers: [TriangulasiService], exports: [TriangulasiService] })
export class TriangulasiModule {}
