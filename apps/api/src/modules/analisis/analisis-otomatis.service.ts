/**
 * US-67 AC1/AC2: uji kualitas dan perhitungan metrik berjalan otomatis setelah pengumpulan ditutup, lalu tim analis diberi tahu.
 *
 * Alur (aman untuk batas waktu fungsi serverless):
 * 1. Antre. Gelombang yang ditutup dicatat sebagai baris `analysis_runs` berstatus `antre` (pemicu `tutup`), tanpa menghitung:
 *    - tutup manual (C4): langsung saat admin menutup; email "ditutup" ke tim analis sudah dikirim C4;
 *    - tutup menurut jadwal: ditemukan cron (`catatTutup`), lalu tim analis menerima email "ditutup".
 *    Hanya untuk gelombang yang ditutup dalam BATAS_HARI_TUTUP hari terakhir dan belum punya run apa pun, supaya gelombang
 *    lama yang sudah ditangani tim analis tidak ikut dihitung ulang.
 * 2. Hitung. Setiap pemanggilan cron (pengingat 09.00 WIB hari kerja, gambar harian 18.00 WIB setiap hari) mengambil SATU
 *    gelombang dari antrean (`prosesAntrean`) dan menjalankan `AnalisisService.jalankan(null, …, 'tutup')` (aktor Sistem),
 *    lalu mengirim email "uji selesai" (atau "belum berhasil") ke tim analis. Analisis 1.000 orang ±7,7 detik, jadi cron
 *    hanya mulai menghitung bila pekerjaan lain di pemanggilan itu belum memakan waktu (lihat CronController).
 * 3. Bila tim analis sudah menekan Jalankan analisis sebelum giliran antrean, baris antre dibuang tanpa email.
 *    Klaim antrean memakai `started_at` (baris yang diklaim > 5 menit tanpa selesai dianggap macet dan dicoba lagi,
 *    paling banyak 2 kali).
 */
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, eq, gte, inArray, isNull, lt, or } from 'drizzle-orm';
import { DB, type Db } from '../../common/db.module';
import { WaveService, type Wave } from '../../common/wave.service';
import { MailService, esc } from '../../common/mail.service';
import { AppError } from '../../common/errors';
import { config } from '../../config';
import { analysisRuns, respondents, userRoles, users, waves } from '../../db/schema';
import { VERSI_MESIN } from '../../analisis';
import { AnalisisService, rekapUji, type HasilJalan, type UjiTersimpan } from './analisis.service';

/** Gelombang yang ditutup lebih lama dari ini tidak lagi dimasukkan antrean otomatis. */
export const BATAS_HARI_TUTUP = 3;
/** Klaim antrean yang lebih lama dari ini tanpa hasil dianggap macet (fungsi serverless terhenti). */
const BATAS_KLAIM_MS = 5 * 60_000;
const MAKS_PERCOBAAN = 2;

const TZ = 'Asia/Jakarta';
function waktuLengkap(d: Date | null | undefined): string {
  if (!d) return '';
  const tgl = new Intl.DateTimeFormat('id-ID', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' }).format(d);
  const jam = new Intl.DateTimeFormat('id-ID', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(d).replace(':', '.');
  return `${tgl} pukul ${jam} WIB`;
}
const persen1 = (x: number) => x.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Kalimat di email "ditutup" (manual C4 dan menurut jadwal): apa yang terjadi berikutnya. */
export const KALIMAT_ANALISIS_OTOMATIS =
  'Uji kualitas data dan perhitungan metrik berjalan otomatis dalam satu hari. Anda akan menerima email lagi setelah selesai. Bila ingin lebih cepat, buka Ruang analisis lalu pilih Jalankan analisis.';

export type KeadaanAnalisis = { keadaan: 'selesai' | 'berjalan' | 'antre' | 'belum' | 'gagal'; selesaiPada: Date | null };

/**
 * Keadaan analisis sebenarnya untuk satu gelombang (tahap di layar pembaca sebelum terbit):
 * selesai (ada run selesai) · berjalan (run berjalan < 5 menit) · antre (menunggu cron) · gagal · belum.
 */
export async function keadaanAnalisis(db: Db, companyId: string, waveId: string): Promise<KeadaanAnalisis> {
  const rows = await db
    .select({ status: analysisRuns.status, startedAt: analysisRuns.startedAt, finishedAt: analysisRuns.finishedAt, createdAt: analysisRuns.createdAt })
    .from(analysisRuns)
    .where(and(eq(analysisRuns.companyId, companyId), eq(analysisRuns.waveId, waveId)))
    .orderBy(asc(analysisRuns.createdAt));
  const selesai = rows.filter((r) => r.status === 'selesai');
  if (selesai.length) return { keadaan: 'selesai', selesaiPada: selesai[0].finishedAt };
  const baru = Date.now() - BATAS_KLAIM_MS;
  if (rows.some((r) => r.status === 'berjalan' && r.startedAt && r.startedAt.getTime() > baru)) return { keadaan: 'berjalan', selesaiPada: null };
  if (rows.some((r) => r.status === 'antre')) return { keadaan: 'antre', selesaiPada: null };
  const akhir = rows[rows.length - 1];
  return { keadaan: akhir?.status === 'gagal' ? 'gagal' : 'belum', selesaiPada: null };
}

export type HasilAntrean = { waveId: string; companyId: string; hasil: 'selesai' | 'gagal' | 'dilewati' | 'ditunda'; lamaMs?: number };

@Injectable()
export class AnalisisOtomatisService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly waves: WaveService,
    private readonly analisis: AnalisisService,
    private readonly mail: MailService,
  ) {}

  /**
   * Sudah ada run untuk penutupan terakhir gelombang ini? US-75: pengumpulan bisa dibuka kembali lalu ditutup lagi;
   * run dari penutupan sebelumnya tidak dihitung, supaya uji kualitas dan metrik dijalankan ulang dengan data terbaru.
   * Kelonggaran 2 menit menampung selisih jam antara server aplikasi dan database. Hitungan yang masih antre dibuang saat dibuka kembali.
   */
  private async adaRun(companyId: string, waveId: string) {
    const [w] = await this.db.select({ closedAt: waves.closedAt }).from(waves).where(eq(waves.id, waveId)).limit(1);
    const sejak = w?.closedAt ? new Date(w.closedAt.getTime() - 2 * 60_000) : null;
    const [r] = await this.db
      .select({ id: analysisRuns.id })
      .from(analysisRuns)
      .where(and(eq(analysisRuns.companyId, companyId), eq(analysisRuns.waveId, waveId), sejak ? gte(analysisRuns.createdAt, sejak) : undefined))
      .limit(1);
    return !!r;
  }

  /** Catat gelombang yang baru ditutup ke antrean. Tidak menghitung apa pun. false bila sudah ada run untuk gelombang ini. */
  async antre(companyId: string, waveId: string): Promise<boolean> {
    if (await this.adaRun(companyId, waveId)) return false;
    await this.db.insert(analysisRuns).values({
      companyId,
      waveId,
      status: 'antre',
      trigger: 'tutup',
      params: {},
      engineVersion: VERSI_MESIN,
      rulesVersion: '1.0',
      progress: { pemicu: 'tutup', percobaan: 0 },
    });
    return true;
  }

  /**
   * Cron: gelombang yang tertutup menurut jadwal (status disegarkan di sini) dalam BATAS_HARI_TUTUP hari terakhir dan belum
   * punya run → antre, lalu email "ditutup" ke tim analis bila ditutup otomatis (penutupan manual sudah dikirimi email C4).
   */
  async catatTutup(now = new Date()): Promise<string[]> {
    const batas = new Date(now.getTime() - BATAS_HARI_TUTUP * 86400_000);
    const rows = await this.db
      .select()
      .from(waves)
      .where(or(eq(waves.status, 'running'), eq(waves.status, 'scheduled'), and(eq(waves.status, 'closed'), gte(waves.closedAt, batas))));
    const out: string[] = [];
    for (const w0 of rows) {
      const w = await this.waves.refresh(w0);
      if (w.status !== 'closed') continue;
      const tutup = w.closedAt ?? w.endsAt;
      if (!tutup || tutup < batas) continue;
      if (!(await this.antre(w.companyId, w.id))) continue;
      out.push(w.id);
      if (!w.closedBy) await this.emailTutup(w).catch(() => null);
    }
    return out;
  }

  /** Cron: ambil satu gelombang dari antrean, hitung, lalu beri tahu tim analis. null bila antrean kosong. */
  async prosesAntrean(): Promise<HasilAntrean | null> {
    const macet = new Date(Date.now() - BATAS_KLAIM_MS);
    const siap = and(eq(analysisRuns.status, 'antre'), eq(analysisRuns.trigger, 'tutup'), or(isNull(analysisRuns.startedAt), lt(analysisRuns.startedAt, macet)));
    const [r] = await this.db.select().from(analysisRuns).where(siap).orderBy(asc(analysisRuns.createdAt)).limit(1);
    if (!r) return null;
    const percobaan = Number((r.progress as { percobaan?: number } | null)?.percobaan ?? 0) + 1;
    const klaim = await this.db
      .update(analysisRuns)
      .set({ startedAt: new Date(), progress: { pemicu: 'tutup', percobaan } })
      .where(and(eq(analysisRuns.id, r.id), siap))
      .returning({ id: analysisRuns.id });
    if (!klaim.length) return null; // diambil pemanggilan lain
    const dasar = { waveId: r.waveId, companyId: r.companyId };
    const buang = () => this.db.delete(analysisRuns).where(and(eq(analysisRuns.id, r.id), eq(analysisRuns.status, 'antre')));

    const w = await this.waves.byId(r.companyId, r.waveId);
    // Tim analis sudah menjalankan sendiri (atau gelombang tidak lagi ditutup): antrean dibuang tanpa email.
    if (w.status !== 'closed' || (await this.analisis.runSelesai(r.companyId, r.waveId))) {
      await buang();
      return { ...dasar, hasil: 'dilewati' };
    }
    if (percobaan > MAKS_PERCOBAAN) {
      await buang();
      await this.emailGagal(w).catch(() => null);
      return { ...dasar, hasil: 'gagal' };
    }
    let h: HasilJalan;
    try {
      h = await this.analisis.jalankan(null, r.companyId, w, 'tutup');
    } catch (e) {
      if (e instanceof AppError && (e.getResponse() as { code?: string })?.code === 'analisis_berjalan') {
        // Tim analis sedang menjalankan sekarang: lepas klaim, periksa lagi di pemanggilan berikutnya.
        await this.db.update(analysisRuns).set({ startedAt: null }).where(eq(analysisRuns.id, r.id));
        return { ...dasar, hasil: 'ditunda' };
      }
      await buang();
      await this.emailGagal(w).catch(() => null);
      return { ...dasar, hasil: 'gagal' };
    }
    await buang();
    await this.emailSelesai(w, h).catch(() => null);
    return { ...dasar, hasil: 'selesai', lamaMs: h.lamaMs };
  }

  // ------------------------------------------------------------------ email

  /** Tim analis aktif perusahaan (akses belum berakhir). */
  private async timAnalis(companyId: string) {
    const now = new Date();
    const rows = await this.db
      .select({ name: users.name, email: users.email, expiresAt: userRoles.expiresAt })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(and(eq(userRoles.companyId, companyId), eq(userRoles.role, 'analyst'), isNull(userRoles.deactivatedAt), eq(users.isActive, true)));
    return rows.filter((r) => !r.expiresAt || r.expiresAt > now);
  }

  private async kirim(w: Wave, subject: (perusahaan: string) => string, paragraf: (perusahaan: string) => string[]) {
    const company = await this.waves.company(w.companyId);
    const url = `${config.appUrl}/analisis`;
    const isi = paragraf(company.name);
    for (const a of await this.timAnalis(w.companyId)) {
      await this.mail.send({
        companyId: w.companyId,
        to: a.email,
        subject: subject(company.name),
        text: [`Halo ${a.name},`, ...isi, url, 'Pesan ini dikirim otomatis oleh Capture Network.'].join('\n\n'),
        html: `<p>Halo ${esc(a.name)},</p>${isi.map((p) => `<p>${esc(p)}</p>`).join('')}<p><a href="${esc(url)}">Buka Ruang analisis</a></p><p>Pesan ini dikirim otomatis oleh Capture Network.</p>`,
      });
    }
  }

  /** Ditutup menurut jadwal (AC1). Penutupan manual memakai email C4. */
  private async emailTutup(w: Wave) {
    const rs = await this.db
      .select({ status: respondents.status, n: count() })
      .from(respondents)
      .where(and(eq(respondents.companyId, w.companyId), eq(respondents.waveId, w.id), inArray(respondents.status, ['not_started', 'partial', 'complete'])))
      .groupBy(respondents.status);
    const diundang = rs.reduce((a, r) => a + Number(r.n), 0);
    const selesai = Number(rs.find((r) => r.status === 'complete')?.n ?? 0);
    await this.kirim(
      w,
      (p) => `Pengumpulan ${p} ditutup, siap dianalisis`,
      (p) => [
        `Pengumpulan survei jaringan kerja ${p} ditutup sesuai jadwal pada ${waktuLengkap(w.closedAt ?? w.endsAt)}.`,
        `${selesai} dari ${diundang} orang selesai (${persen1(diundang ? (100 * selesai) / diundang : 0)}%).`,
        KALIMAT_ANALISIS_OTOMATIS,
      ],
    );
  }

  /** Uji selesai (spesifikasi E1: "email ke tim analis saat uji selesai"). */
  private async emailSelesai(w: Wave, h: HasilJalan) {
    const [run] = await this.db.select({ uji: analysisRuns.qualityTests }).from(analysisRuns).where(eq(analysisRuns.id, h.runId)).limit(1);
    const r = rekapUji((run?.uji ?? []) as unknown as UjiTersimpan[]);
    const bagian = [`${r.lolos} lolos`, r.perluPerhatian ? `${r.perluPerhatian} perlu perhatian` : null, r.informasi ? `${r.informasi} informasi` : null, r.gagal ? `${r.gagal} gagal` : null]
      .filter(Boolean)
      .join(', ');
    await this.kirim(
      w,
      (p) => `Uji kualitas ${p} selesai, siap ditinjau`,
      (p) => [
        `Uji kualitas data dan perhitungan metrik survei jaringan kerja ${p} sudah berjalan otomatis setelah pengumpulan ditutup.`,
        `Hasil ${r.total} uji: ${bagian}.${h.temuanBaru ? ` ${h.temuanBaru} hipotesis awal menunggu Anda tinjau.` : ''}`,
        'Langkah berikutnya: buka Ruang analisis, baca hasil uji, lalu tandai sudah ditinjau. Hasil hanya terbuka untuk tim analis sampai Anda menerbitkannya.',
      ],
    );
  }

  private async emailGagal(w: Wave) {
    await this.kirim(
      w,
      (p) => `Analisis otomatis ${p} belum berhasil`,
      (p) => [
        `Pengumpulan survei jaringan kerja ${p} sudah ditutup, tetapi uji kualitas data dan perhitungan metrik belum berhasil dijalankan otomatis. Data survei aman.`,
        'Buka Ruang analisis, lalu pilih Jalankan analisis.',
      ],
    );
  }
}
