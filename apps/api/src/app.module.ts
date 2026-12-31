import { DynamicModule, Module } from '@nestjs/common';
import type { DbHandle } from './db/client';
import { DbModule } from './common/db.module';
import { CommonModule } from './common/common.module';
import { AuthModule } from './modules/auth/auth.module';
import { PersiapanModule } from './modules/persiapan/persiapan.module';
import { RespondenModule } from './modules/responden/responden.module';
import { PemantauanModule } from './modules/pemantauan/pemantauan.module';
import { PlatformModule } from './modules/platform/platform.module';
import { IdentitasModule } from './modules/identitas/identitas.module';
import { AnalisisModule } from './modules/analisis/analisis.module';
import { ParameterModule } from './modules/parameter/parameter.module';
import { UkurUlangModule } from './modules/ukur-ulang/ukur-ulang.module';
import { TriangulasiModule } from './modules/analisis/triangulasi/triangulasi.module';
import { DataIdentitasModule } from './modules/data-identitas/data-identitas.module';
import { TindakLanjutModule } from './modules/tindak-lanjut/tindak-lanjut.module';
import { HasilModule } from './modules/hasil/hasil.module';
import { SifatKerjaModule } from './modules/sifat-kerja/sifat-kerja.module';
import { DevController } from './modules/dev/dev.controller';
import { HealthController } from './modules/dev/health.controller';

@Module({})
export class AppModule {
  static register(handle: DbHandle): DynamicModule {
    return {
      module: AppModule,
      imports: [DbModule.forRoot(handle), CommonModule, AuthModule, PersiapanModule, RespondenModule, PemantauanModule, PlatformModule, IdentitasModule, AnalisisModule, ParameterModule, UkurUlangModule, TriangulasiModule, DataIdentitasModule, TindakLanjutModule, HasilModule, SifatKerjaModule],
      controllers: [HealthController, DevController],
    };
  }
}
