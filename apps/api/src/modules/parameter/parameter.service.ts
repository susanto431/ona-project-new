/**
 * E11 · Parameter analisis (papan MVP-E11). Hanya tim analis.
 * - Nilai rekomendasi = `PARAMETER_BAWAAN` (library metode Capture Network versi 1.0); baris `analysis_parameters` hanya ada
 *   untuk kunci mesin yang nilainya menyimpang dari rekomendasi, dengan alasan (≥ 10 karakter).
 * - Validasi akhir lewat `siapkanParameter` (mesin). Pratinjau dampak menjalankan `analisisGelombang` di server.
 * - Terkunci setelah ada versi hasil berstatus terbit; perubahan berikutnya membuat versi baru (alur E6).
 * - Batas warna tingkat respons tetap (Baik ≥ 80, Perlu perhatian 60–79, Alert < 60) dan baca-saja (keputusan PO 29 Des).
 * - Riwayat: audit `ubah_parameter` per baris (nama, dari → ke, alasan), objek = gelombang.
 */
import { HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import { and, count, desc, eq, inArray } from 'drizzle-orm';
import { DB, type Db } from '../../common/db.module';
import { WaveService, type Wave } from '../../common/wave.service';
import { AuditService } from '../../common/audit.service';
import { AppError, badRequest, conflict } from '../../common/errors';
import type { UserCtx } from '../../common/auth/context';
import { analysisParameters, analysisRuns, auditLogs, findings, respondents, resultVersions, users, type HasilUji } from '../../db/schema';
import { PARAMETER_BAWAAN, analisisGelombang, siapkanParameter, type ParameterAnalisis } from '../../analisis';
import { BUTIR, KATALOG, keMesin, labelNilai, nilaiLayar, rekomendasi, type Butir, type Jaringan } from './katalog';
import { susunDampak, type InfoTemuan } from './dampak';
import { muatDataGelombang, muatParameter } from '../analisis/muat-data';

/**
 * Pemicu hitung ulang setelah parameter disimpan (disediakan modul analisis bila sudah digabung):
 * `{ provide: PEMICU_HITUNG_ULANG, useFactory: (a: AnalisisService) => (ctx, companyId, wave) => a.jalankan(ctx, companyId, wave, 'parameter'), inject: [AnalisisService] }`.
 * Tanpa penyedia, parameter tetap tersimpan dan dipakai pada hitungan berikutnya.
 */
export const PEMICU_HITUNG_ULANG = Symbol('PEMICU_HITUNG_ULANG');
export type PemicuHitungUlang = (ctx: UserCtx, companyId: string, wave: Wave) => Promise<unknown>;

export const SUMBER_REKOMENDASI = 'library metode Capture Network versi 1.0';
export const ALASAN_MIN = 10;
const PESAN_ALASAN = 'Tulis alasan, minimal 10 karakter. Alasan ini dicantumkan di lampiran laporan.';

/** Sebelas uji kualitas: nama dan batas waspada rekomendasi (papan MVP-E11 bagian B). */
const UJI: { no: number; nama: string; batas: string; kunci?: string }[] = [
  { no: 1, nama: 'Tingkat respons', batas: '< 80% total atau < 70% per divisi', kunci: 'q1' },
  { no: 2, nama: 'Posisi yang belum mengisi', batas: 'Yang belum mengisi jauh di atas median' },
  { no: 3, nama: 'Pola jawaban ekstrem', batas: 'Banyak pola ekstrem di satu divisi' },
  { no: 4, nama: 'Kesepakatan dua pihak', batas: 'Dibaca bersama timbal balik' },
  { no: 5, nama: 'Kemiripan antarjaringan', batas: 'Di atas 0,9: pertanyaan kemungkinan tercampur', kunci: 'q5' },
  { no: 6, nama: 'Tumpang tindih dengan struktur formal', batas: 'Informasi, bukan batas' },
  { no: 7, nama: 'Kepekaan batas 10 pilihan', batas: 'Label berubah' },
  { no: 8, nama: 'Ketahanan daftar orang kunci (jackknife)', batas: 'Peringkat sering bertukar (bertahan di < 95% putaran): laporkan daftar, bukan peringkat', kunci: 'q8' },
  { no: 9, nama: 'Uji permutasi', batas: 'Tidak berbeda dari acak: jangan disebut pola' },
  { no: 10, nama: 'Uji tampang dengan informan', batas: 'Dicatat analis' },
  { no: 11, nama: 'Kepekaan data hilang', batas: 'Kategori atau label berubah' },
];
const STATUS_UJI: Record<string, string> = { lolos: 'Lolos', warn: 'Perlu perhatian', info: 'Informasi', gagal: 'Gagal', belum: 'Belum dicatat' };
const YAKIN: Record<string, string> = { tinggi: 'Tinggi', sedang: 'Sedang', rendah: 'Rendah', bukan_temuan: 'Bukan temuan' };

export type Perubahan = { kunci: string; nilai: string; alasan?: string | null };

type Konteks = {
  wave: Wave;
  jaringan: Jaringan[];
  ubah: Partial<ParameterAnalisis>;
  p: ParameterAnalisis;
  alasan: Map<string, { alasan: string | null; oleh: string | null; pada: Date }>;
  versi: { nomor: string; terbitPada: Date | null } | null;
  q: Awaited<ReturnType<WaveService['questionnaire']>>;
};

@Injectable()
export class ParameterService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly waves: WaveService,
    private readonly audit: AuditService,
    @Optional() @Inject(PEMICU_HITUNG_ULANG) private readonly hitungUlang?: PemicuHitungUlang,
  ) {}

  private async konteks(companyId: string): Promise<Konteks> {
    const wave = await this.waves.untukAnalisis(companyId);
    const q = await this.waves.questionnaire(wave.id);
    const jaringan: Jaringan[] = [];
    for (const i of q?.items ?? []) {
      if (i.kind && i.kind !== 'rekan') continue;
      if (!jaringan.some((j) => j.kunci === i.network)) jaringan.push({ kunci: i.network, label: i.networkLabel });
    }
    const ubah = await muatParameter(this.db, companyId, wave.id);
    let p: ParameterAnalisis;
    try {
      p = siapkanParameter(ubah);
    } catch {
      // Baris tersimpan tidak sah (mis. diubah langsung di basis data): tampilkan rekomendasi agar layar tetap terbuka.
      p = siapkanParameter();
    }
    const rows = await this.db
      .select({ key: analysisParameters.key, reason: analysisParameters.reason, by: users.name, at: analysisParameters.updatedAt })
      .from(analysisParameters)
      .leftJoin(users, eq(users.id, analysisParameters.updatedBy))
      .where(and(eq(analysisParameters.companyId, companyId), eq(analysisParameters.waveId, wave.id)));
    const alasan = new Map(rows.map((r) => [r.key, { alasan: r.reason, oleh: r.by, pada: r.at }]));
    const [v] = await this.db
      .select({ nomor: resultVersions.version, terbitPada: resultVersions.publishedAt })
      .from(resultVersions)
      .where(and(eq(resultVersions.companyId, companyId), eq(resultVersions.waveId, wave.id), eq(resultVersions.status, 'terbit')))
      .orderBy(desc(resultVersions.major), desc(resultVersions.minor))
      .limit(1);
    return { wave, jaringan, ubah, p, alasan, versi: v ?? null, q };
  }

  // ---------------------------------------------------------------- GET

  async baca(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const k = await this.konteks(companyId);
    const { wave, jaringan, p } = k;

    // Jumlah untuk teks baris "Metode data hilang".
    const jumlah = await this.db
      .select({ status: respondents.status, n: count() })
      .from(respondents)
      .where(and(eq(respondents.companyId, companyId), eq(respondents.waveId, wave.id)))
      .groupBy(respondents.status);
    const per = Object.fromEntries(jumlah.map((r) => [r.status, Number(r.n)])) as Record<string, number>;
    const selesai = per.complete ?? 0;
    const belumSelesai = (per.partial ?? 0) + (per.not_started ?? 0);
    const adaPengisian = wave.status === 'running' || wave.status === 'closed';

    const butir = KATALOG.map((b) => {
      const rek = rekomendasi(b, jaringan);
      const nilai = nilaiLayar(b, p, jaringan);
      const menyimpang = b.mesin.some((m) => JSON.stringify(p[m]) !== JSON.stringify(PARAMETER_BAWAAN[m]));
      const simpan = b.mesin.map((m) => k.alasan.get(m)).find(Boolean) ?? null;
      let opsi = b.opsi.map((o) => ({ v: o.v, l: labelNilai(b, o.v, jaringan) }));
      let apa = b.apa;
      if (b.kunci === 'hilang' && adaPengisian) {
        apa = `Cara memperlakukan ${belumSelesai} orang yang belum selesai mengisi saat menghitung metrik.`;
        opsi = opsi.map((o) => (o.v === 'lengkap' ? { ...o, l: `${o.l} (${selesai})` } : o));
      }
      // Teks pilihan "< 5 orang" mengikuti ukuran kelompok minimal yang dipakai.
      if (b.kunci === 'fTipis') opsi = opsi.map((o) => ({ ...o, l: o.l.replace('< 5 orang', `< ${p.kelompokMinimal} orang`) }));
      return {
        kunci: b.kunci,
        bagian: b.bagian,
        no: b.no ?? null,
        nama: b.nama,
        apa,
        usulan: !!b.usulan,
        jenis: b.jaringan ? ('jaringan' as const) : ('pilih' as const),
        opsi,
        rekomendasi: rek,
        rekomendasiLabel: labelNilai(b, rek, jaringan),
        nilai: nilai ?? rek,
        nilaiLabel: labelNilai(b, nilai, jaringan, p),
        diLuarPilihan: nilai === null,
        menyimpang,
        alasan: menyimpang ? (simpan?.alasan ?? null) : null,
        diubahOleh: menyimpang ? (simpan?.oleh ?? null) : null,
        diubahPada: menyimpang ? (simpan?.pada ?? null) : null,
      };
    });

    // Hasil 11 uji dari hitungan terakhir (bila ada).
    const [run] = await this.db
      .select({ id: analysisRuns.id, qualityTests: analysisRuns.qualityTests, finishedAt: analysisRuns.finishedAt })
      .from(analysisRuns)
      .where(and(eq(analysisRuns.companyId, companyId), eq(analysisRuns.waveId, wave.id), eq(analysisRuns.status, 'selesai')))
      .orderBy(desc(analysisRuns.createdAt))
      .limit(1);
    const hasilUji = new Map((run?.qualityTests ?? []).map((u: HasilUji) => [u.no, u]));
    const uji = UJI.map((u) => {
      const h = hasilUji.get(u.no) as (HasilUji & { status: string }) | undefined;
      return {
        no: u.no,
        nama: u.no === 7 ? `Kepekaan batas ${wave.pickLimit} pilihan` : u.nama,
        batas: u.batas,
        kunci: u.kunci ?? null,
        hasil: h?.hasil ?? null,
        status: h ? (STATUS_UJI[h.status] ?? h.status) : null,
      };
    });

    // Keyakinan temuan gelombang ini (dari Validasi temuan).
    const tm = await this.db
      .select({ kode: findings.code, keyakinan: findings.confidence, dugaan: findings.isTentative, status: findings.status, evidence: findings.evidence })
      .from(findings)
      .where(and(eq(findings.companyId, companyId), eq(findings.waveId, wave.id)));
    const keyakinan = tm
      .sort((a, b) => Number(a.kode.replace(/\D/g, '')) - Number(b.kode.replace(/\D/g, '')))
      .map((f) => {
        const ev = (f.evidence ?? {}) as { alasanKeyakinan?: string[] };
        const tingkat = YAKIN[f.keyakinan ?? ''] ?? (f.status === 'ditolak' ? 'Bukan temuan' : '—');
        return { kode: f.kode, tingkat: f.dugaan ? `${tingkat} · dugaan` : tingkat, dasar: (ev.alasanKeyakinan ?? []).join(' ') || '—', ditolak: f.status === 'ditolak' };
      });

    return {
      gelombang: { id: wave.id, nama: wave.name, status: wave.status, ditutupPada: wave.closedAt },
      sekarang: new Date(),
      sumber: SUMBER_REKOMENDASI,
      terkunci: !!k.versi,
      versi: k.versi,
      bisaPratinjau: wave.status === 'closed',
      hitungUlangOtomatis: !!this.hitungUlang,
      jaringan,
      butir,
      ekstrem: {
        teks: `${wave.pickLimit} rekan di ≥ 3 pertanyaan, atau "Tidak ada yang sesuai" di ≥ 4 pertanyaan`,
        dikunciPada: k.q?.lockedAt ?? null,
      },
      uji,
      ujiDihitungPada: run?.finishedAt ?? null,
      keyakinan,
      parameterMesin: p,
      riwayat: await this.riwayat(companyId, wave.id),
    };
  }

  private async riwayat(companyId: string, waveId: string) {
    const rows = await this.db
      .select({ at: auditLogs.createdAt, by: auditLogs.actorLabel, old: auditLogs.oldValue, neu: auditLogs.newValue })
      .from(auditLogs)
      .where(and(eq(auditLogs.companyId, companyId), eq(auditLogs.action, 'ubah_parameter'), eq(auditLogs.objectType, 'wave'), eq(auditLogs.objectId, waveId)))
      .orderBy(desc(auditLogs.createdAt));
    return rows.map((r) => {
      const o = (r.old ?? {}) as { nilai?: string };
      const n = (r.neu ?? {}) as { parameter?: string; nilai?: string; alasan?: string };
      return { waktu: r.at, oleh: r.by ?? 'Sistem', parameter: n.parameter ?? '', dariKe: `${o.nilai ?? '—'} → ${n.nilai ?? '—'}`, alasan: n.alasan ?? '' };
    });
  }

  // ---------------------------------------------------------------- Pratinjau

  async pratinjau(ctx: UserCtx, input: { kunci: string; nilai: string }) {
    const companyId = ctx.companyId!;
    const k = await this.konteks(companyId);
    const b = BUTIR.get(input.kunci);
    if (!b) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { kunci: 'Parameter tidak dikenal.' } });
    const mesin = keMesin(b, input.nilai, k.jaringan);
    if (!mesin) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { nilai: 'Pilih salah satu nilai yang tersedia.' } });
    const rek = rekomendasi(b, k.jaringan);
    const keRekomendasi = input.nilai === rek;
    const dari = nilaiLayar(b, k.p, k.jaringan);
    const dasar = { kunci: b.kunci, nilai: input.nilai, dariKe: `${labelNilai(b, dari, k.jaringan, k.p)} → ${labelNilai(b, input.nilai, k.jaringan)}` };

    // Aturan isian yang tidak butuh mesin.
    const salah = this.salahKombinasi({ ...k.p, ...mesin }, k.jaringan);
    if (salah[b.kunci]) return { ...dasar, dihitung: false, dampak: [salah[b.kunci]] };

    if (k.wave.status !== 'closed') {
      return { ...dasar, dihitung: false, dampak: keRekomendasi ? ['Nilai rekomendasi.'] : ['Dampak dihitung setelah pengumpulan ditutup. Nilai ini dipakai saat analisis dijalankan.'] };
    }
    let ubahBaru: Partial<ParameterAnalisis>;
    try {
      ubahBaru = { ...k.ubah, ...mesin };
      siapkanParameter(ubahBaru);
    } catch {
      return { ...dasar, dihitung: false, dampak: ['Kombinasi nilai ini tidak sah dengan parameter lain yang dipakai.'] };
    }
    try {
      const data = await muatDataGelombang(this.db, companyId, k.wave.id, k.wave.pickLimit);
      const lama = analisisGelombang(data, k.ubah);
      const baru = analisisGelombang(data, ubahBaru);
      const dampak = susunDampak({ butir: b, keRekomendasi, data, lama, baru, temuan: await this.infoTemuan(companyId, k.wave.id) });
      return { ...dasar, dihitung: true, dampak };
    } catch {
      throw new AppError(HttpStatus.INTERNAL_SERVER_ERROR, 'pratinjau_gagal', 'Pratinjau dampak belum bisa dihitung. Nilai lama tetap dipakai; coba lagi beberapa saat lagi.');
    }
  }

  private async infoTemuan(companyId: string, waveId: string): Promise<Map<string, InfoTemuan>> {
    const rows = await this.db
      .select({ kode: findings.code, content: findings.content, status: findings.status, evidence: findings.evidence })
      .from(findings)
      .where(and(eq(findings.companyId, companyId), eq(findings.waveId, waveId)));
    const out = new Map<string, InfoTemuan>();
    for (const r of rows) {
      const kunci = ((r.evidence ?? {}) as { kunciHipotesis?: string }).kunciHipotesis;
      if (kunci) out.set(kunci, { kode: r.kode, judul: r.content?.judul ?? '', status: r.status });
    }
    return out;
  }

  /** Aturan bagian D: gabungan minimal 2 jaringan; "Ketiga jaringan" butuh ketiganya disatukan. Kunci = kunci baris layar. */
  private salahKombinasi(p: ParameterAnalisis, jaringan: Jaringan[]): Record<string, string> {
    const out: Record<string, string> = {};
    const n = p.jaringanGabungan.length ? p.jaringanGabungan.length : jaringan.length;
    if (jaringan.length >= 2 && n < 2) out.nets = 'Pilih minimal 2 jaringan.';
    if (p.batasBerlapis > n) out.lapis = jaringan.length === 3 ? 'Ketiga jaringan hanya bisa dipakai bila ketiganya disatukan.' : `Batas ini butuh minimal ${p.batasBerlapis} jaringan disatukan.`;
    return out;
  }

  // ---------------------------------------------------------------- Simpan

  async simpan(ctx: UserCtx, perubahan: Perubahan[]) {
    const companyId = ctx.companyId!;
    const k = await this.konteks(companyId);
    if (k.versi) {
      throw conflict('parameter_terkunci', `Parameter dikunci untuk Versi ${k.versi.nomor}. Perubahan berikutnya membuat versi baru.`);
    }
    if (k.wave.status === 'cancelled') throw conflict('gelombang_dibatalkan', 'Gelombang ini sudah dibatalkan.');

    const fields: Record<string, string> = {};
    const dipakai: { b: Butir; nilai: string; mesin: Partial<ParameterAnalisis>; alasan: string | null; dari: string | null }[] = [];
    const sudah = new Set<string>();
    for (const c of perubahan) {
      const b = BUTIR.get(c.kunci);
      if (!b || sudah.has(c.kunci)) {
        fields[`nilai.${c.kunci}`] = 'Parameter tidak dikenal.';
        continue;
      }
      sudah.add(c.kunci);
      const mesin = keMesin(b, c.nilai, k.jaringan);
      if (!mesin) {
        fields[`nilai.${c.kunci}`] = 'Pilih salah satu nilai yang tersedia.';
        continue;
      }
      const dari = nilaiLayar(b, k.p, k.jaringan);
      if (dari === c.nilai) continue; // tidak berubah
      const keRek = c.nilai === rekomendasi(b, k.jaringan);
      const alasan = (c.alasan ?? '').trim();
      if (!keRek && alasan.length < ALASAN_MIN) fields[`alasan.${c.kunci}`] = PESAN_ALASAN;
      dipakai.push({ b, nilai: c.nilai, mesin, alasan: keRek ? null : alasan, dari });
    }
    const ubahBaru: Partial<ParameterAnalisis> = { ...k.ubah };
    for (const d of dipakai) Object.assign(ubahBaru, d.mesin);
    const lengkap = { ...PARAMETER_BAWAAN, jaringanGabungan: [...PARAMETER_BAWAAN.jaringanGabungan], ...ubahBaru } as ParameterAnalisis;
    for (const [kunci, pesan] of Object.entries(this.salahKombinasi(lengkap, k.jaringan))) fields[`nilai.${kunci}`] = pesan;
    if (!Object.keys(fields).length) {
      try {
        siapkanParameter(ubahBaru);
      } catch {
        fields._ = 'Kombinasi nilai ini tidak sah. Periksa batas ketahanan (bagian F) terhadap batas uji 8 (bagian B).';
      }
    }
    if (Object.keys(fields).length) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields });
    if (!dipakai.length) return { tersimpan: 0, hitungUlang: 'tidak_perlu' as const, ...(await this.baca(ctx)) };

    const now = new Date();
    await this.db.transaction(async (tx) => {
      for (const d of dipakai) {
        const hapus: string[] = [];
        for (const [kunci, nilai] of Object.entries(d.mesin)) {
          if (JSON.stringify(nilai) === JSON.stringify(PARAMETER_BAWAAN[kunci as keyof ParameterAnalisis])) {
            hapus.push(kunci);
            continue;
          }
          await tx
            .insert(analysisParameters)
            .values({ companyId, waveId: k.wave.id, key: kunci, value: nilai as never, reason: d.alasan, updatedBy: ctx.userId, updatedAt: now })
            .onConflictDoUpdate({ target: [analysisParameters.waveId, analysisParameters.key], set: { value: nilai as never, reason: d.alasan, updatedBy: ctx.userId, updatedAt: now } });
        }
        if (hapus.length) {
          await tx
            .delete(analysisParameters)
            .where(and(eq(analysisParameters.companyId, companyId), eq(analysisParameters.waveId, k.wave.id), inArray(analysisParameters.key, hapus)));
        }
      }
    });
    for (const d of dipakai) {
      const nama = d.b.nama + (d.b.no ? ` (uji ${d.b.no})` : '');
      await this.audit.log(ctx, 'ubah_parameter', {
        type: 'wave',
        id: k.wave.id,
        old: { kunci: d.b.kunci, nilai: labelNilai(d.b, d.dari, k.jaringan, k.p), mesin: Object.fromEntries(d.b.mesin.map((m) => [m, k.p[m]])) },
        new: { parameter: nama, kunci: d.b.kunci, nilai: labelNilai(d.b, d.nilai, k.jaringan), alasan: d.alasan ?? 'Kembali ke nilai rekomendasi', mesin: d.mesin },
      });
    }

    let hitungUlang: 'dijalankan' | 'menunggu' | 'gagal' | 'tidak_perlu' = 'tidak_perlu';
    if (k.wave.status === 'closed') {
      if (!this.hitungUlang) hitungUlang = 'menunggu';
      else {
        try {
          await this.hitungUlang(ctx, companyId, k.wave);
          hitungUlang = 'dijalankan';
        } catch {
          hitungUlang = 'gagal';
        }
      }
    }
    return { tersimpan: dipakai.length, hitungUlang, ...(await this.baca(ctx)) };
  }
}
