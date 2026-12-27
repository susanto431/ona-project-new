import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DB, type Db } from './db.module';
import { companies, dispatches, employees, respondentAccounts, respondents, waves } from '../db/schema';
import { MailService, esc } from './mail.service';
import { AccessService, waLink } from './access.service';
import { PRIVACY_SENTENCE } from './content';
import { config } from '../config';

const fmtWib = (d: Date | null) =>
  d
    ? new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
        .format(d)
        .replace(':', '.') + ' WIB'
    : '';

export type DispatchKind = 'invitation' | 'reminder' | 'reissue';
export type SendResult = { respondentId: string; channel: 'email' | 'whatsapp' | 'account'; status: 'sent' | 'queued' | 'manual'; waUrl?: string };

/**
 * Teks undangan/pengingat dan pengirimannya (satu sumber untuk A5, C2, C3, cron).
 * - email: dikirim otomatis (outbox/Resend), dispatch 'sent'.
 * - whatsapp: TIDAK otomatis (MVP). Masuk antrean (dispatch 'queued'); admin membuka waUrl lalu menandai terkirim.
 * - akun: tidak bisa dikirim; admin membagikan langsung ke orangnya (dispatch tidak dibuat).
 * Catatan admin: teks polos, maks. 300 karakter, tanpa tautan (divalidasi pemanggil).
 */
@Injectable()
export class NotifyService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly mail: MailService,
    private readonly access: AccessService,
  ) {}

  private async load(respondentId: string) {
    const [r] = await this.db
      .select({ r: respondents, e: employees, w: waves, c: companies })
      .from(respondents)
      .innerJoin(employees, eq(employees.id, respondents.employeeId))
      .innerJoin(waves, eq(waves.id, respondents.waveId))
      .innerJoin(companies, eq(companies.id, respondents.companyId))
      .where(eq(respondents.id, respondentId))
      .limit(1);
    return r;
  }

  /** Pesan WhatsApp siap kirim (teks polos). */
  waText(kind: DispatchKind, name: string, company: string, link: string, endsAt: Date | null, note?: string | null) {
    const first = name.split(' ')[0];
    const opener =
      kind === 'invitation'
        ? `Halo ${first}, ${company} mengajak Anda mengisi survei singkat tentang rekan kerja sehari-hari (sekitar 12 menit).`
        : kind === 'reissue'
          ? `Halo ${first}, ini tautan baru survei jaringan kerja ${company}. Tautan lama sudah tidak berlaku.`
          : `Halo ${first}, pengingat: survei jaringan kerja ${company} belum selesai Anda isi.`;
    return [
      opener,
      note ? `Catatan dari admin: ${note}` : null,
      `Tautan pribadi Anda (jangan dibagikan): ${link}`,
      endsAt ? `Bisa diisi sampai ${fmtWib(endsAt)}.` : null,
      'Ikut serta bersifat sukarela. Atasan dan admin tidak melihat jawaban Anda.',
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  /** Teks email undangan/pengingat/akses baru (satu sumber untuk pengiriman dan pratinjau C2). */
  emailText(kind: DispatchKind, name: string, company: string, link: string, endsAt: Date | null, note?: string | null) {
    const subject =
      kind === 'invitation' ? `Undangan survei jaringan kerja ${company}` : kind === 'reissue' ? `Tautan baru survei jaringan kerja ${company}` : `Pengingat: survei jaringan kerja ${company}`;
    const text = [
      `Halo ${name},`,
      kind === 'invitation'
        ? `${company} mengajak Anda mengisi survei singkat tentang dengan siapa Anda bekerja sama, berbagi informasi, dan meminta saran. Perkiraan waktu 12 menit. Ini bukan penilaian kinerja.`
        : kind === 'reissue'
          ? 'Berikut tautan baru Anda. Tautan lama sudah tidak berlaku. Jawaban yang sudah tersimpan tidak hilang.'
          : 'Survei jaringan kerja belum selesai Anda isi. Jawaban yang sudah tersimpan tidak hilang.',
      note ? `Catatan dari admin: ${note}` : '',
      `Tautan pribadi Anda (jangan diteruskan ke orang lain):\n${link}`,
      endsAt ? `Bisa diisi sampai ${fmtWib(endsAt)}.` : '',
      `Ikut serta bersifat sukarela. ${PRIVACY_SENTENCE}`,
    ]
      .filter(Boolean)
      .join('\n\n');
    const html = text
      .split('\n\n')
      .map((p) => `<p>${esc(p).replace(/\n/g, '<br>').replace(esc(link), `<a href="${esc(link)}">${esc(link)}</a>`)}</p>`)
      .join('');
    return { subject, text, html };
  }

  async send(respondentId: string, kind: DispatchKind, actorUserId: string | null, note?: string | null): Promise<SendResult> {
    const x = await this.load(respondentId);
    if (!x) throw new Error('responden tidak ditemukan');
    const { r, e, w, c } = x;
    if (r.channel === 'account') {
      return { respondentId, channel: 'account', status: 'manual' };
    }
    let link: string | null = await this.access.currentLink(r.id);
    if (!link) link = `${config.appUrl}/r/${await this.access.issue(r.companyId, r.id, actorUserId)}`;
    const url: string = link;
    if (r.channel === 'email' && e.email) {
      const { subject, text, html } = this.emailText(kind, e.name, c.name, url, w.endsAt, note);
      await this.mail.send({ companyId: r.companyId, to: e.email, subject, text, html });
      await this.db.insert(dispatches).values({
        companyId: r.companyId, waveId: r.waveId, respondentId: r.id, kind, channel: 'email', mode: actorUserId ? 'manual' : 'auto',
        status: 'sent', actorUserId, adminNote: note ?? null, sentAt: new Date(),
      });
      return { respondentId, channel: 'email', status: 'sent' };
    }
    // WhatsApp (atau email tanpa alamat → diperlakukan sebagai WhatsApp bila nomor ada)
    const phone = e.whatsapp;
    const waUrl = phone ? waLink(phone, this.waText(kind, e.name, c.name, url, w.endsAt, note)) : undefined;
    // Satu antrean per orang per hari: jangan menggandakan bila sudah ada yang 'queued'.
    const existing = await this.db
      .select({ id: dispatches.id })
      .from(dispatches)
      .where(and(eq(dispatches.respondentId, r.id), eq(dispatches.status, 'queued')))
      .limit(1);
    if (!existing.length) {
      await this.db.insert(dispatches).values({
        companyId: r.companyId, waveId: r.waveId, respondentId: r.id, kind, channel: 'whatsapp', mode: 'manual', status: 'queued',
        actorUserId, adminNote: note ?? null,
      });
    }
    return { respondentId, channel: 'whatsapp', status: 'queued', waUrl };
  }

  /** Tautan wa.me untuk satu orang (dibuka admin dari antrean). */
  async waUrlFor(respondentId: string, kind: DispatchKind, note?: string | null): Promise<string | null> {
    const x = await this.load(respondentId);
    if (!x || !x.e.whatsapp) return null;
    const link = await this.access.currentLink(x.r.id);
    if (!link) return null;
    return waLink(x.e.whatsapp, this.waText(kind, x.e.name, x.c.name, link, x.w.endsAt, note));
  }

  /** Username akun responden (untuk daftar yang dibagikan admin). */
  async accountOf(respondentId: string) {
    const [a] = await this.db.select().from(respondentAccounts).where(eq(respondentAccounts.respondentId, respondentId)).limit(1);
    return a ?? null;
  }
}
