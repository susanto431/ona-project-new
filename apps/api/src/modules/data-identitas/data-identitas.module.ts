import { Module } from '@nestjs/common';
import { DataIdentitasController } from './data-identitas.controller';
import { DataIdentitasService } from './data-identitas.service';

/** E10 · Data dengan identitas peserta untuk HR manager (G2, Pembangun F). */
@Module({ controllers: [DataIdentitasController], providers: [DataIdentitasService], exports: [DataIdentitasService] })
export class DataIdentitasModule {}
