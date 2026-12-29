import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull, lte, or } from 'drizzle-orm';
import { DB, type Db } from './db.module';
import { AuditService } from './audit.service';
import { MailService } from './mail.service';
import { consents, employees, notMeReports, respondents, userRoles, users } from '../db/schema';
import { config } from '../config';

/** Email ke admin ditunda selama ini setelah laporan pertama (MVP-B1d). */
export const TUNDA_LAPORAN_MS = 30 * 60_000;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const jamWib = (d: Date) =>
  `${new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short' }).format(d)} pukul ${new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(d)
    .replace(':', '.')} WIB`;

/**
 * Laporan "Saya bukan …" (MVP-B1d). Pemindai keamanan email kantor membuka tautan dan kadang ikut menekan tombol,
 * jadi laporan dicatat dulu dan email ke admin baru dikirim 30 menit kemudian. Laporan batal bila pemilik tautan
 * sesudah laporan menyetujui pemberitahuan, menekan "Tidak ikut", atau mengirim jawaban.
 */
@Injectable()
export class LaporanBukanSayaService {
  private readonly log = new Logger('LaporanBukanSaya');
  private lastSweep = 0;

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
    private readonly mail: MailService,
  ) {}

  /** Catat laporan (belum ada email). */
  async lapor(companyId: string, respondentId: string, ip: string | null) {
    await this.db.insert(notMeReports).values({ companyId, respondentId, ip });
    await this.audit.log({ companyId, ip }, 'tautan_bukan_milik_saya', { type: 'respondent', id: respondentId, actorLabel: 'Pembuka tautan' });
  }

  /** Pemicu "malas" (saat aplikasi dibuka): paling sering sekali per 30 detik per proses, tidak pernah melempar galat. */
  async prosesMalas() {
    const now = Date.now();
    if (now - this.lastSweep < 30_000) return;
    this.lastSweep = now;
    try {
      await this.proses();
    } catch (e) {
      this.log.warn(`Proses laporan gagal: ${(e as Error).message}`);
    }
  }

  /** Putuskan laporan yang sudah lewat 30 menit: kirim satu email per orang, atau batalkan. */
  async proses(now = new Date()) {
    const due = await this.db
      .select()
      .from(notMeReports)
      .where(and(eq(notMeReports.status, 'pending'), lte(notMeReports.createdAt, new Date(now.getTime() - TUNDA_LAPORAN_MS))))
      .orderBy(asc(notMeReports.createdAt));
    const perOrang = new Map<string, (typeof due)[number][]>();
    for (const d of due) perOrang.set(d.respondentId, [...(perOrang.get(d.respondentId) ?? []), d]);
    const hasil = { dikirim: 0, dibatalkan: 0 };
    for (const [respondentId, list] of perOrang) {
      // Semua laporan menunggu untuk orang ini (termasuk yang belum 30 menit) digabung dalam satu keputusan.
      const semua = await this.db
        .select()
        .from(notMeReports)
        .where(and(eq(notMeReports.respondentId, respondentId), eq(notMeReports.status, 'pending')))
        .orderBy(asc(notMeReports.createdAt));
      if (!semua.length) continue;
      const pertama = semua[0].createdAt;
      const companyId = list[0].companyId;
      const alasan = await this.pemilikLanjut(respondentId, pertama);
      const ids = semua.map((x) => x.id);
      const klaim = await this.db
        .update(notMeReports)
        .set({ status: alasan ? 'cancelled' : 'sent', decidedAt: now, cancelReason: alasan })
        .where(and(inArray(notMeReports.id, ids), eq(notMeReports.status, 'pending')))
        .returning({ id: notMeReports.id });
      if (!klaim.length) continue; // sudah diputuskan pemanggilan lain
      if (alasan) {
        hasil.dibatalkan++;
        await this.audit.log({ companyId, ip: null }, 'laporan_bukan_saya_dibatalkan', {
          type: 'respondent',
          id: respondentId,
          actorLabel: 'Sistem',
          new: { alasan, laporan: klaim.length },
        });
        continue;
      }
      await this.kirimEmail(companyId, respondentId, pertama, klaim.length);
      hasil.dikirim++;
      await this.audit.log({ companyId, ip: null }, 'laporan_bukan_saya_dikirim', { type: 'respondent', id: respondentId, actorLabel: 'Sistem', new: { laporan: klaim.length } });
    }
    return hasil;
  }

  /** Tindakan pemilik tautan sesudah laporan pertama yang menunjukkan tautan memang miliknya. */
  private async pemilikLanjut(respondentId: string, sejak: Date): Promise<string | null> {
    const [c] = await this.db
      .select({ agreed: consents.agreed })
      .from(consents)
      .where(and(eq(consents.respondentId, respondentId), gt(consents.createdAt, sejak)))
      .orderBy(asc(consents.createdAt))
      .limit(1);
    if (c) return c.agreed ? 'menyetujui pemberitahuan' : 'menekan Tidak ikut';
    const [r] = await this.db.select({ submittedAt: respondents.submittedAt }).from(respondents).where(eq(respondents.id, respondentId)).limit(1);
    if (r?.submittedAt && r.submittedAt > sejak) return 'mengirim jawaban';
    return null;
  }

  private async kirimEmail(companyId: string, respondentId: string, pertama: Date, jumlah: number) {
    const [p] = await this.db
      .select({ name: employees.name, code: employees.code })
      .from(respondents)
      .innerJoin(employees, eq(employees.id, respondents.employeeId))
      .where(and(eq(respondents.id, respondentId), eq(respondents.companyId, companyId)))
      .limit(1);
    if (!p) return;
    const admins = await this.db
      .select({ name: users.name, email: users.email })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(
        and(
          eq(userRoles.companyId, companyId),
          eq(userRoles.role, 'company_admin'),
          isNull(userRoles.deactivatedAt),
          or(isNull(userRoles.expiresAt), gt(userRoles.expiresAt, new Date())),
          eq(users.isActive, true),
        ),
      );
    const depan = p.name.split(' ')[0];
    const subject = `Perlu dicek: tautan ${p.name} (${p.code}) dilaporkan bukan miliknya`;
    const paragraf = [
      `${jamWib(pertama)}, seseorang yang membuka tautan pribadi ${p.name} (${p.code}) menyatakan bukan orang tersebut.${jumlah > 1 ? ` Laporan yang sama masuk ${jumlah} kali.` : ''}`,
      `Laporan ini bisa juga terpicu oleh pemindai keamanan email di kantor Anda. Bila ${depan} ternyata sudah mengisi, abaikan pesan ini.`,
      `Bila memang salah kirim: periksa kontak ${depan} di Capture Network, perbaiki bila perlu, lalu kirim ulang akses. Tautan lama otomatis batal.`,
    ];
    const url = `${config.appUrl}/admin/pemantauan`;
    for (const a of admins) {
      await this.mail.send({
        companyId,
        to: a.email,
        subject,
        text: `Halo ${a.name},\n\n${paragraf.join('\n\n')}\n\n${url}`,
        html: `<p>Halo ${esc(a.name)},</p>${paragraf.map((x) => `<p>${esc(x)}</p>`).join('')}<p><a href="${url}">Buka Pemantauan</a></p>`,
      });
    }
  }
}
