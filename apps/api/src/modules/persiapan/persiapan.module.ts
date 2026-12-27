import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';

/** Pembangun A: data pegawai, kuesioner, jadwal, tinjau & kunci, pengguna & peran (A1–A6) */
@Module({ imports: [AuthModule], controllers: [], providers: [] })
export class PersiapanModule {}
