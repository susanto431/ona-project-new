import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DB, type Db } from './db.module';
import { companies, dispatches, employees, questionnaires, respondentAccounts, respondents, waves } from '../db/schema';
import { MailService, esc } from './mail.service';
import { AccessService, waLink } from './access.service';
import { INVITE_PRIVACY_LINE } from './content';
import { paragrafPengantar, pembukaPengingatBawaan, pembukaUndanganBawaan, salamEmail, salamWa, type Pengantar } from './pengantar';
import { config } from '../config';

const fmtWib = (d: Date | null) =>
  d
    ? new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
        .format(d)
        .replace(':', '.') + ' WIB'
    : '';

export type DispatchKind = 'invitation' | 'reminder' | 'reissue';
export type SendResult = { respondentId: string; channel: 'email' | 'whatsapp' | 'account'; status: 'sent' | 'email_failed' | 'queued' | 'manual'; waUrl?: string };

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
      .select({ r: respondents, e: employees, w: waves, c: companies, menit: questionnaires.estimatedMinutes })
      .from(respondents)
      .innerJoin(employees, eq(employees.id, respondents.employeeId))
      .innerJoin(waves, eq(waves.id, respondents.waveId))
      .innerJoin(companies, eq(companies.id, respondents.companyId))
      .leftJoin(questionnaires, eq(questionnaires.waveId, respondents.waveId))
      .where(eq(respondents.id, respondentId))
      .limit(1);
    return r;
  }

  /** Pesan WhatsApp siap kirim (teks polos). Pembuka dan penanda tangan dari kalimat pengantar gelombang (A4). */
  waText(kind: DispatchKind, name: string, company: string, link: string, p: Pengantar, note?: string | null) {
    const first = name.split(' ')[0];
    const sendiri = kind === 'invitation' ? p.inviteIntro : kind === 'reminder' ? p.reminderIntro : null;
    const pembuka = sendiri?.trim()
      ? [`Halo ${first},`, ...paragrafPengantar(sendiri)]
      : [
          kind === 'invitation'
            ? `Halo ${first}, ${company} mengajak Anda mengisi survei singkat tentang rekan kerja sehari-hari (sekitar ${p.menit ?? 12} menit).`
            : kind === 'reissue'
              ? `Halo ${first}, ini tautan baru survei jaringan kerja ${company}. Tautan lama sudah tidak berlaku.`
              : `Halo ${first}, pengingat: survei jaringan kerja ${company} belum selesai Anda isi.`,
        ];
    const menit = kind === 'invitation' && sendiri?.trim() && p.menit ? ` Perkiraan waktu ±${p.menit} menit.` : '';
    return [
      ...pembuka,
      note ? `Catatan dari admin: ${note}` : null,
      `Tautan pribadi Anda (jangan dibagikan): ${link}`,
      p.endsAt ? `Bisa diisi sampai ${fmtWib(p.endsAt)}.${menit}` : menit.trim() || null,
      INVITE_PRIVACY_LINE,
      kind === 'reissue' ? null : salamWa(p),
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  /** Teks email undangan/pengingat/akses baru (satu sumber untuk pengiriman dan pratinjau C2). */
  emailText(kind: DispatchKind, name: string, company: string, link: string, p: Pengantar, note?: string | null) {
    const subject =
      kind === 'invitation' ? `Undangan survei jaringan kerja ${company}` : kind === 'reissue' ? `Tautan baru survei jaringan kerja ${company}` : `Pengingat: survei jaringan kerja ${company}`;
    const pembuka =
      kind === 'invitation'
        ? p.inviteIntro?.trim() ? paragrafPengantar(p.inviteIntro) : [pembukaUndanganBawaan(company)]
        : kind === 'reissue'
          ? ['Berikut tautan baru Anda. Tautan lama sudah tidak berlaku. Jawaban yang sudah tersimpan tidak hilang.']
          : [...(p.reminderIntro?.trim() ? paragrafPengantar(p.reminderIntro) : [pembukaPengingatBawaan(company)]), 'Jawaban yang sudah tersimpan tidak hilang.'];
    const menit = kind === 'invitation' && p.menit ? ` Perkiraan waktu ±${p.menit} menit.` : '';
    const text = [
      `Halo ${name},`,
      ...pembuka,
      note ? `Catatan dari admin: ${note}` : '',
      `Tautan pribadi Anda (jangan diteruskan ke orang lain):\n${link}`,
      p.endsAt ? `Bisa diisi sampai ${fmtWib(p.endsAt)}.${menit}` : menit.trim(),
      INVITE_PRIVACY_LINE,
      kind === 'reissue' ? '' : (salamEmail(p, company) ?? ''),
    ]
      .filter(Boolean)
      .join('\n\n');
    const html = text
      .split('\n\n')
      .map((par) => `<p>${esc(par).replace(/\n/g, '<br>').replace(esc(link), `<a href="${esc(link)}">${esc(link)}</a>`)}</p>`)
      .join('');
    return { subject, text, html };
  }

  async send(respondentId: string, kind: DispatchKind, actorUserId: string | null, note?: string | null): Promise<SendResult> {
    const x = await this.load(respondentId);
    if (!x) throw new Error('responden tidak ditemukan');
    const { r, e, w, c } = x;
    const p: Pengantar = { ...w, menit: x.menit };
    if (r.channel === 'account') {
      return { respondentId, channel: 'account', status: 'manual' };
    }
    let link: string | null = await this.access.currentLink(r.id);
    if (!link) link = `${config.appUrl}/r/${await this.access.issue(r.companyId, r.id, actorUserId)}`;
    const url: string = link;
    if (r.channel === 'email' && e.email) {
      const { subject, text, html } = this.emailText(kind, e.name, c.name, url, p, note);
      const m = await this.mail.send({ companyId: r.companyId, to: e.email, subject, text, html });
      const status = m.failed ? ('email_failed' as const) : ('sent' as const);
      // Satu catatan gagal per orang per jenis: diganti oleh percobaan berikutnya (berhasil atau gagal lagi).
      await this.db
        .delete(dispatches)
        .where(and(eq(dispatches.respondentId, r.id), eq(dispatches.kind, kind), eq(dispatches.status, 'email_failed')));
      await this.db.insert(dispatches).values({
        companyId: r.companyId, waveId: r.waveId, respondentId: r.id, kind, channel: 'email', mode: actorUserId ? 'manual' : 'auto',
        status, actorUserId, adminNote: note ?? null, sentAt: m.failed ? null : new Date(),
      });
      return { respondentId, channel: 'email', status };
    }
    // WhatsApp (atau email tanpa alamat → diperlakukan sebagai WhatsApp bila nomor ada)
    const phone = e.whatsapp;
    const waUrl = phone ? waLink(phone, this.waText(kind, e.name, c.name, url, p, note)) : undefined;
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
    return waLink(x.e.whatsapp, this.waText(kind, x.e.name, x.c.name, link, { ...x.w, menit: x.menit }, note));
  }

  /** Username akun responden (untuk daftar yang dibagikan admin). */
  async accountOf(respondentId: string) {
    const [a] = await this.db.select().from(respondentAccounts).where(eq(respondentAccounts.respondentId, respondentId)).limit(1);
    return a ?? null;
  }
}
