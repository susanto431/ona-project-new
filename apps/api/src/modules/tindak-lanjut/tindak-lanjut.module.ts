import { Module } from '@nestjs/common';
import { TindakLanjutController } from './tindak-lanjut.controller';
import { ProgramService } from './program.service';
import { IndividuService } from './individu.service';

/** E14 · Program tindak lanjut dan catatan tindak lanjut individu (G2, Pembangun F). Tidak menahan Terbitkan. */
@Module({ controllers: [TindakLanjutController], providers: [ProgramService, IndividuService] })
export class TindakLanjutModule {}
