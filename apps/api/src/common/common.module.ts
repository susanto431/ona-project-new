import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuditService } from './audit.service';
import { MailService } from './mail.service';
import { RateLimitService } from './rate-limit.service';
import { SessionService } from './auth/session.service';
import { AuthGuard } from './auth/auth.guard';
import { WaveService } from './wave.service';
import { AccessService } from './access.service';
import { NotifyService } from './notify.service';
import { PerubahanAksesService } from './perubahan-akses.service';

import { LaporanBukanSayaService } from './laporan-bukan-saya.service';
import { KoreksiService } from './koreksi.service';
import { RiwayatAksesService } from './riwayat-akses.service';
@Global()
@Module({
  providers: [AuditService, MailService, RateLimitService, SessionService, WaveService, AccessService, NotifyService, PerubahanAksesService, KoreksiService, LaporanBukanSayaService, RiwayatAksesService, { provide: APP_GUARD, useClass: AuthGuard }],
  exports: [AuditService, MailService, RateLimitService, SessionService, WaveService, AccessService, NotifyService, PerubahanAksesService, KoreksiService, LaporanBukanSayaService, RiwayatAksesService],
})
export class CommonModule {}
