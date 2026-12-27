import { Controller, Get } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { desc } from 'drizzle-orm';
import { Public } from '../../common/auth/decorators';
import { DB, type Db } from '../../common/db.module';
import { outbox } from '../../db/schema';
import { config } from '../../config';
import { notFound } from '../../common/errors';

/** Alat pengembang: kotak surat lokal. Tidak tersedia di produksi. */
@Controller('dev')
export class DevController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Public()
  @Get('outbox')
  async outbox() {
    if (!config.devTools) throw notFound();
    return this.db.select().from(outbox).orderBy(desc(outbox.createdAt)).limit(200);
  }
}
