import { Inject, Injectable, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DB, type Db } from './db.module';
import { outbox } from '../db/schema';

export type Mail = { companyId?: string | null; to: string; subject: string; text: string; html?: string };

/**
 * Semua email masuk ke tabel outbox dulu.
 * - Lokal: lihat di /dev/kotak-surat (tidak ada email sungguhan yang keluar).
 * - Produksi: bila RESEND_API_KEY dan MAIL_FROM diisi, dikirim lewat Resend; bila tidak, tetap di outbox.
 */
@Injectable()
export class MailService {
  private readonly log = new Logger('Mail');
  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * `delivered`: diterima penyedia email. `failed`: dicoba kirim tetapi ditolak/gagal (mis. kuota Resend habis).
   * Tanpa RESEND_API_KEY/MAIL_FROM (lokal): tidak dikirim dan tidak dianggap gagal (cukup tersimpan di outbox).
   */
  async send(m: Mail): Promise<{ id: string; delivered: boolean; failed: boolean }> {
    const [row] = await this.db
      .insert(outbox)
      .values({ companyId: m.companyId ?? null, to: m.to, subject: m.subject, text: m.text, html: m.html ?? null })
      .returning({ id: outbox.id });
    const key = process.env.RESEND_API_KEY;
    const from = process.env.MAIL_FROM;
    if (!key || !from) return { id: row.id, delivered: false, failed: false };
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [m.to], subject: m.subject, text: m.text, html: m.html }),
      });
      if (!res.ok) throw new Error(`Resend ${res.status}`);
      await this.db.update(outbox).set({ sentAt: new Date() }).where(eq(outbox.id, row.id));
      return { id: row.id, delivered: true, failed: false };
    } catch (e) {
      this.log.warn(`Email gagal dikirim (${(e as Error).message}); tetap tersimpan di outbox.`);
      return { id: row.id, delivered: false, failed: true };
    }
  }
}

/** Escape untuk isi HTML email (nama dari berkas unggahan tidak boleh menyuntik HTML). */
export const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
