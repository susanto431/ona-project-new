import { Injectable, NestMiddleware } from '@nestjs/common';
import { InvitationService } from './invitation.service';
import { LaporanBukanSayaService } from '../../common/laporan-bukan-saya.service';

/**
 * Pemicu "malas" undangan: sebelum Pemantauan ringkasan dan halaman responden dilayani, kirim undangan yang sudah
 * jatuh tempo (idempoten, dibatasi per proses). Cron harian tetap berjalan; ini menutup jeda sampai cron berikutnya.
 */
@Injectable()
export class UndanganMiddleware implements NestMiddleware {
  constructor(
    private readonly inv: InvitationService,
    private readonly laporan: LaporanBukanSayaService,
  ) {}

  async use(_req: unknown, _res: unknown, next: (e?: unknown) => void) {
    try {
      await this.inv.sendDueAll();
    } catch {
      /* jangan pernah menghalangi permintaan */
    }
    // MVP-B1d: laporan "Saya bukan …" yang sudah lewat 30 menit (berbatas sendiri, tidak pernah melempar).
    await this.laporan.prosesMalas();
    next();
  }
}
