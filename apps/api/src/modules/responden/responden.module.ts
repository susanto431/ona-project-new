import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RespondenController } from './responden.controller';
import { RespondenService } from './responden.service';

/** Pembangun B: tautan pribadi, persetujuan, isi jaringan, kirim (B1–B5) */
@Module({ imports: [AuthModule], controllers: [RespondenController], providers: [RespondenService] })
export class RespondenModule {}
