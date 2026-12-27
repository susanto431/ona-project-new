import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';

/** Pembangun B: tautan pribadi, persetujuan, isi jaringan, kirim (B1–B5) */
@Module({ imports: [AuthModule], controllers: [], providers: [] })
export class RespondenModule {}
