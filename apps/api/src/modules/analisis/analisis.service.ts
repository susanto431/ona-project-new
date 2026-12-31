/**
 * Layanan analisis Gelombang 2: membaca data gelombang dari DB, menjalankan mesin `analisisGelombang`,
 * lalu menyimpan run, angka agregat, peran per orang, dan draf hipotesis awal dalam satu transaksi.
 * Hitungan hanya dijalankan atas permintaan (tim analis menekan Jalankan analisis / Jalankan ulang, atau perubahan
 * sifat kerja dan uji tampang yang menuntut label dihitung ulang), dan hanya untuk gelombang yang sudah ditutup.
 * Idempoten: mesin deterministik (seed tetap), temuan dicocokkan lewat kunci hipotesis sehingga tidak berganda.
 */
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, ne } from 'drizzle-orm';
import { DB, type Db } from '../../common/db.module';
import { WaveService, type Wave } from '../../common/wave.service';
import { AppError, conflict } from '../../common/errors';
import type { UserCtx } from '../../common/auth/context';
import {
  analysisPersonRoles,
  analysisResults,
  analysisRuns,
  analysisSteps,
  auditLogs,
  findings,
  units,
  employees,
  unitWorkNatures,
  type HasilUji,
} from '../../db/schema';
import {
  KUNCI_GABUNGAN,
  VERSI_MESIN,
  analisisGelombang,
  bandingkanHipotesis,
  pastikanTanpaIdentitas,
  type DataGelombang,
  type HasilAnalisis,
  type HipotesisAwal,
  type KategoriWarna,
  type StatusUji,
} from '../../analisis';
import { muatDataGelombang, muatParameter, sifatBerlaku } from './muat-data';
import { JENIS_TEMUAN, areaTemuan, susunTeks, type InfoUnit } from './teks-temuan';

/** Status uji di kolom analysis_runs.quality_tests. `belum` = uji 10 yang belum dicatat analis (tidak ada di tipe HasilUji schema.ts). */
export type StatusUjiSimpan = HasilUji['status'] | 'belum';
export type UjiTersimpan = Omit<HasilUji, 'status'> & {
  status: StatusUjiSimpan;
  rincian: { batas: string; statusMesin: StatusUji; angka: Record<string, unknown>; terdampak: unknown };
};

const STATUS_SIMPAN: Record<StatusUji, StatusUjiSimpan> = { lolos: 'lolos', perlu_perhatian: 'warn', informasi: 'info', gagal: 'gagal', belum_dijalankan: 'belum' };
export const STATUS_MESIN: Record<StatusUjiSimpan, StatusUji> = { lolos: 'lolos', warn: 'perlu_perhatian', info: 'informasi', gagal: 'gagal', belum: 'belum_dijalankan' };

/** Nama uji mengikuti papan MVP-E2 (sedikit berbeda dari nama di mesin). */
const NAMA_UJI: Record<number, (batasPilihan: number) => string> = {
  3: () => 'Pola jawaban ekstrem',
  7: (n) => `Kepekaan batas ${n} pilihan`,
};
/** Batas waspada yang di papan ditulis tanpa angka parameter. */
const BATAS_UJI: Record<number, string> = {
  2: 'Yang belum mengisi jauh di atas median',
  3: 'Banyak pola ekstrem di satu divisi',
};

/** Warna temuan di findings.color_category (komentar schema.ts: 'baik' | 'perhatian' | 'alert' | null). */
const WARNA_SIMPAN = (k: KategoriWarna | null) => (k === 'perlu_perhatian' ? 'perhatian' : k);

/** Pemicu hitung ulang di analysis_runs.trigger. Detail pemicu disimpan di progress.pemicu. */
export type Pemicu = 'tutup' | 'jalankan_ulang' | 'manual';
export type PemicuRinci = 'tutup' | 'jalankan' | 'jalankan_ulang' | 'sifat_kerja' | 'uji_tampang' | 'parameter';

/** Run yang berstatus berjalan lebih lama dari ini dianggap macet (mis. fungsi serverless terhenti). */
const BATAS_BERJALAN_MS = 5 * 60_000;

export type HasilJalan = { runId: string; lamaMs: number; statusBerubah: boolean; temuanBaru: number; temuanPerluDitinjau: string[] };

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

@Injectable()
export class AnalisisService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly waves: WaveService,
  ) {}

  /** Gelombang aktif yang sudah ditutup; selain itu 409. */
  async gelombangDitutup(companyId: string): Promise<Wave> {
    const w = await this.waves.untukAnalisis(companyId);
    if (w.status !== 'closed') throw conflict('gelombang_belum_ditutup', 'Analisis baru bisa dijalankan setelah pengumpulan ditutup.');
    return w;
  }

  async runTerakhir(companyId: string, waveId: string) {
    const [r] = await this.db
      .select()
      .from(analysisRuns)
      .where(and(eq(analysisRuns.companyId, companyId), eq(analysisRuns.waveId, waveId)))
      .orderBy(desc(analysisRuns.createdAt))
      .limit(1);
    return r ?? null;
  }

  async runSelesai(companyId: string, waveId: string) {
    const [r] = await this.db
      .select()
      .from(analysisRuns)
      .where(and(eq(analysisRuns.companyId, companyId), eq(analysisRuns.waveId, waveId), eq(analysisRuns.status, 'selesai')))
      .orderBy(desc(analysisRuns.createdAt))
      .limit(1);
    return r ?? null;
  }

  /**
   * Jalankan mesin dan simpan hasilnya. `ctx` null = Sistem (mis. job saat gelombang ditutup).
   * Aksi riwayat: uji_metrik_dijalankan (pertama), jalankan_ulang_uji (ulang / uji tampang), hitung_ulang_label (sifat kerja; aktor Sistem).
   */
  async jalankan(ctx: UserCtx | null, companyId: string, wave: Wave, pemicu: PemicuRinci): Promise<HasilJalan> {
    if (wave.status !== 'closed') throw conflict('gelombang_belum_ditutup', 'Analisis baru bisa dijalankan setelah pengumpulan ditutup.');
    const sebelumnya = await this.runSelesai(companyId, wave.id);
    const [berjalan] = await this.db
      .select({ id: analysisRuns.id })
      .from(analysisRuns)
      .where(and(eq(analysisRuns.companyId, companyId), eq(analysisRuns.waveId, wave.id), eq(analysisRuns.status, 'berjalan'), gt(analysisRuns.startedAt, new Date(Date.now() - BATAS_BERJALAN_MS))))
      .limit(1);
    if (berjalan) throw conflict('analisis_berjalan', 'Analisis sedang berjalan. Tunggu sampai selesai, lalu muat ulang halaman ini.');

    const trigger: Pemicu = pemicu === 'tutup' ? 'tutup' : pemicu === 'jalankan_ulang' ? 'jalankan_ulang' : 'manual';
    const ubah = await muatParameter(this.db, companyId, wave.id);
    const [run] = await this.db
      .insert(analysisRuns)
      .values({ companyId, waveId: wave.id, status: 'berjalan', trigger, params: ubah, engineVersion: VERSI_MESIN, rulesVersion: '1.0', createdBy: ctx?.userId ?? null, startedAt: new Date(), progress: { pemicu } })
      .returning({ id: analysisRuns.id });

    let data: DataGelombang;
    let hasil: HasilAnalisis;
    let lamaMs = 0;
    try {
      data = await muatDataGelombang(this.db, companyId, wave.id, wave.pickLimit);
      const t0 = performance.now();
      hasil = analisisGelombang(data, ubah);
      lamaMs = Math.round(performance.now() - t0);
    } catch (e) {
      await this.db
        .update(analysisRuns)
        .set({ status: 'gagal', error: String((e as Error)?.message ?? e).slice(0, 500), finishedAt: new Date() })
        .where(eq(analysisRuns.id, run.id));
      throw new AppError(HttpStatus.INTERNAL_SERVER_ERROR, 'analisis_gagal', 'Analisis belum berhasil dijalankan. Data dan draf Anda aman; coba lagi beberapa saat lagi.');
    }

    const unitRows = await this.db.select().from(units).where(eq(units.companyId, companyId));
    const info = new Map<string, InfoUnit>(unitRows.map((u) => [u.id, { id: u.id, nama: u.name, jenis: u.kind, indukId: u.parentId }]));
    const sifat = await this.infoSifat(companyId, wave.id);
    const uji = susunUji(hasil, data);
    const keterbatasan = teksKeterbatasan(hasil, uji, data, info);
    const ids = data.orang.map((o) => o.id);
    const statusBerubah = !!sebelumnya && JSON.stringify((sebelumnya.qualityTests ?? []).map((u) => u.status)) !== JSON.stringify(uji.map((u) => u.status));

    const aksi = pemicu === 'sifat_kerja' ? 'hitung_ulang_label' : sebelumnya || pemicu === 'jalankan_ulang' || pemicu === 'uji_tampang' ? 'jalankan_ulang_uji' : 'uji_metrik_dijalankan';
    const sistem = pemicu === 'sifat_kerja' || pemicu === 'uji_tampang' || !ctx;

    const out = await this.db.transaction(async (tx) => {
      await tx
        .update(analysisRuns)
        .set({
          status: 'selesai',
          params: hasil.parameter,
          counts: hitungJumlah(hasil, data),
          qualityTests: pastikanTanpaIdentitas(uji, ids) as unknown as HasilUji[],
          limitationText: keterbatasan,
          progress: { pemicu, lamaMs, catatan: hasil.catatan },
          finishedAt: new Date(),
        })
        .where(eq(analysisRuns.id, run.id));
      await this.simpanAngka(tx, companyId, wave.id, run.id, hasil, ids);
      await this.simpanPeran(tx, companyId, wave.id, run.id, hasil, data);
      const t = await this.simpanTemuan(tx, companyId, wave.id, run.id, hasil, info, sifat, ids);
      // Tanda tinjau uji (langkah 1) tetap bila tidak ada status uji yang berubah.
      if (statusBerubah) await tx.delete(analysisSteps).where(and(eq(analysisSteps.companyId, companyId), eq(analysisSteps.waveId, wave.id), eq(analysisSteps.step, 1)));
      const rekap = rekapUji(uji);
      await tx.insert(auditLogs).values({
        companyId,
        actorUserId: sistem ? null : ctx!.userId,
        actorLabel: sistem ? 'Sistem' : ctx!.userName,
        action: aksi,
        objectType: 'analysis_run',
        objectId: run.id,
        oldValue: sebelumnya ? { run: sebelumnya.id, uji: (sebelumnya.qualityTests ?? []).map((u) => u.status) } : null,
        newValue: { pemicu, lamaMs, uji: rekap, statusBerubah, temuanBaru: t.baru, perluDitinjau: t.perluDitinjau },
        ip: ctx?.ip ?? null,
      });
      if (statusBerubah) {
        await tx.insert(auditLogs).values({ companyId, actorLabel: 'Sistem', action: 'batal_tandai_uji', objectType: 'wave', objectId: wave.id, newValue: { alasan: 'Status uji berubah setelah dihitung ulang.' } });
      }
      return t;
    });
    return { runId: run.id, lamaMs, statusBerubah, temuanBaru: out.baru, temuanPerluDitinjau: out.perluDitinjau };
  }

  /** Sifat kerja yang berlaku per divisi + nama kepala divisi yang menjawab (untuk kalimat draf T1). */
  private async infoSifat(companyId: string, waveId: string) {
    const rows = await this.db
      .select({ r: unitWorkNatures, kepala: employees.name })
      .from(unitWorkNatures)
      .leftJoin(employees, eq(employees.id, unitWorkNatures.headEmployeeId))
      .where(and(eq(unitWorkNatures.companyId, companyId), eq(unitWorkNatures.waveId, waveId)));
    return new Map(rows.map((x) => [x.r.unitId, { kepala: x.kepala, status: sifatBerlaku(x.r).status }]));
  }

  private async simpanAngka(tx: Tx, companyId: string, waveId: string, runId: string, hasil: HasilAnalisis, ids: string[]) {
    const baris: (typeof analysisResults.$inferInsert)[] = [];
    const tambah = (scope: (typeof analysisResults.$inferInsert)['scope'], scopeKey: string, network: string, metrics: unknown) =>
      baris.push({ companyId, waveId, runId, scope, scopeKey, network, metrics: pastikanTanpaIdentitas(metrics, ids) });

    tambah('organisasi', '', 'respons', hasil.respons.total);
    for (const d of hasil.respons.perDivisi) tambah('divisi', d.divisiId, 'respons', d);
    for (const c of hasil.respons.perCabang) tambah('cabang', c.cabang, 'respons', c);
    for (const j of hasil.jaringan) {
      const net = j.kunci === KUNCI_GABUNGAN ? 'gabungan' : j.kunci;
      tambah('organisasi', '', net, {
        label: j.label,
        jumlahTitik: j.jumlahTitik,
        jumlahHubungan: j.jumlahHubungan,
        kerapatan: j.kerapatan,
        porsiLintasDivisi: j.porsiLintasDivisi,
        acuanAcakLintasDivisi: j.acuanAcakLintasDivisi,
        timbalBalik: j.timbalBalik,
        kesepakatanDuaPihak: j.kesepakatanDuaPihak,
        konsentrasi10: j.konsentrasi10,
        konsentrasi10TanpaKepala: j.konsentrasi10TanpaKepala,
        gini: j.gini,
        sentralisasiDerajatMasuk: j.sentralisasiDerajatMasuk,
        sentralisasiBetweenness: j.sentralisasiBetweenness,
        medianKerapatan: j.medianKerapatan,
        medianKeLuar: j.medianKeLuar,
        jumlahPeran: {
          penghubungSentral: j.peran.penghubungSentral.length,
          penjembatanBatas: j.peran.penjembatanBatas.length,
          perantaraInformasi: j.peran.perantaraInformasi.length,
          pinggiran: j.peran.pinggiran.length,
          orangKunci: j.peran.orangKunci.length,
        },
        ...(j.gabungan ? { berlapis: hasil.berlapis } : {}),
      });
      for (const d of j.perDivisi) {
        const { orangTeratas, ...pusat } = d.pusatInformasi;
        tambah('divisi', d.divisiId, net, { ...d, pusatInformasi: { ...pusat, jumlahOrangTeratas: orangTeratas.length } });
      }
      for (const c of j.perCabang) tambah('cabang', c.cabang, net, c.keterhubungan);
      for (const s of j.sedikitOrang) {
        const { orang, ...rest } = s;
        tambah('pasangan', `${s.unitA}|${s.unitB}`, net, { ...rest, jumlahOrang: orang.length });
      }
    }
    for (let i = 0; i < baris.length; i += 200) await tx.insert(analysisResults).values(baris.slice(i, i + 200));
  }

  /** Peran per orang (data per orang, hanya tim analis lewat verifikasi). Run lama dihapus: cukup run terbaru (data minimal). */
  private async simpanPeran(tx: Tx, companyId: string, waveId: string, runId: string, hasil: HasilAnalisis, data: DataGelombang) {
    await tx.delete(analysisPersonRoles).where(and(eq(analysisPersonRoles.companyId, companyId), eq(analysisPersonRoles.waveId, waveId), ne(analysisPersonRoles.runId, runId)));
    const baru = new Set(data.orang.filter((o) => o.masaKerjaBulan !== null && o.masaKerjaBulan !== undefined && o.masaKerjaBulan < hasil.parameter.batasPegawaiBaruBulan).map((o) => o.id));
    const baris: (typeof analysisPersonRoles.$inferInsert)[] = [];
    for (const j of hasil.jaringan) {
      const net = j.kunci === KUNCI_GABUNGAN ? 'gabungan' : j.kunci;
      const kunci = new Set(j.peran.orangKunci);
      const urut = [...j.orang].map((o) => o.betweenness).sort((a, b) => a - b);
      const persentil = (v: number) => {
        let lo = 0;
        let hi = urut.length;
        while (lo < hi) {
          const m = (lo + hi) >> 1;
          if (urut[m] <= v) lo = m + 1;
          else hi = m;
        }
        return urut.length ? Math.round((100 * lo) / urut.length) : null;
      };
      for (const o of j.orang) {
        baris.push({
          companyId,
          waveId,
          runId,
          employeeId: o.id,
          network: net,
          role: o.peranUtama ?? 'tanpa_peran',
          isKeyPerson: kunci.has(o.id),
          metrics: { masuk: o.derajatMasuk, keluar: o.derajatKeluar, rekan: o.rekan, rekanLuarDivisi: o.rekanLuarDivisi, betweenness: o.betweenness, persentil: persentil(o.betweenness), pegawaiBaru: baru.has(o.id) },
        });
      }
    }
    for (let i = 0; i < baris.length; i += 300) await tx.insert(analysisPersonRoles).values(baris.slice(i, i + 300));
  }

  /**
   * Upsert hipotesis awal ke tabel findings. Kode T1… tetap untuk kunci hipotesis yang sama (idempoten).
   * Draf baru diberi nomor berikutnya menurut urutan kanon §12.5 (bandingkanHipotesis di mesin.ts): bukan temuan paling akhir,
   * lalu kategori Alert > Perlu perhatian > Baik > netral, lalu keyakinan Tinggi > Sedang > Rendah, lalu kunci.
   * Temuan yang sudah diputuskan dikembalikan ke "Perlu ditinjau" bila keyakinan, tanda dugaan, atau kategori warnanya berubah,
   * atau bila polanya tidak muncul lagi. Teks yang sudah diubah tim analis tidak pernah ditimpa.
   */
  private async simpanTemuan(tx: Tx, companyId: string, waveId: string, runId: string, hasil: HasilAnalisis, unit: Map<string, InfoUnit>, sifat: Map<string, { kepala: string | null; status: string | null }>, ids: string[]) {
    const ada = await tx.select().from(findings).where(and(eq(findings.companyId, companyId), eq(findings.waveId, waveId)));
    const perKunci = new Map(ada.map((f) => [((f.evidence ?? {}) as { kunciHipotesis?: string }).kunciHipotesis ?? `kode:${f.code}`, f]));
    let nomor = Math.max(0, ...ada.map((f) => Number(/^T(\d+)$/.exec(f.code)?.[1] ?? 0)));
    const dipakai = new Set<string>();
    const perluDitinjau: string[] = [];
    let baru = 0;
    const now = new Date();

    // hasil.hipotesis sudah berurutan (seri dipecah kunci di mesin); sort stabil ini menjaga aturan urutan bila mesin berubah.
    const pilih = hasil.hipotesis.filter(masukDraf).sort(bandingkanHipotesis);
    for (const h of pilih) {
      const draf = susunTeks(h, hasil, unit, sifat);
      const evidence = pastikanTanpaIdentitas(buktiTemuan(h, hasil), ids);
      const audience = pembacaTemuan(h, unit);
      const scope = h.jenis === 'kurang_terhubung' ? { cabang: h.kelompok.map((k) => k.slice(7)) } : h.jenis === 'sedikit_orang' ? { pasangan: h.kelompok, unitIds: h.kelompok } : { unitIds: h.kelompok };
      const nilai = {
        runId,
        kind: JENIS_TEMUAN[h.jenis],
        network: h.jaringan === KUNCI_GABUNGAN ? 'gabungan' : h.jaringan,
        scope,
        confidence: h.keyakinan.tingkat,
        isTentative: h.keyakinan.dugaan,
        colorCategory: WARNA_SIMPAN(h.kategori),
        evidence,
        audience,
        updatedAt: now,
      };
      const lama = perKunci.get(h.kunci);
      dipakai.add(h.kunci);
      if (!lama) {
        nomor++;
        baru++;
        await tx.insert(findings).values({ companyId, waveId, code: `T${nomor}`, ...nilai, status: 'perlu_ditinjau', draft: draf, content: draf, textSource: 'otomatis' });
        continue;
      }
      const berubah = lama.confidence !== nilai.confidence || lama.isTentative !== nilai.isTentative || (lama.colorCategory ?? null) !== (nilai.colorCategory ?? null);
      const teksOtomatis = lama.textSource === 'otomatis' && lama.status === 'perlu_ditinjau';
      const patch: Partial<typeof findings.$inferInsert> = { ...nilai, ...(teksOtomatis ? { draft: draf, content: draf } : {}) };
      if (berubah && lama.status !== 'perlu_ditinjau') {
        patch.status = 'perlu_ditinjau';
        patch.reviewReason = `Hitung ulang mengubah ${[
          lama.confidence !== nilai.confidence ? 'keyakinan' : null,
          lama.isTentative !== nilai.isTentative ? 'tanda dugaan' : null,
          (lama.colorCategory ?? null) !== (nilai.colorCategory ?? null) ? 'kategori warna' : null,
        ]
          .filter(Boolean)
          .join(', ')}.`;
        perluDitinjau.push(lama.code);
      }
      await tx.update(findings).set(patch).where(eq(findings.id, lama.id));
    }
    // Pola yang tidak muncul lagi.
    for (const [kunci, f] of perKunci) {
      if (dipakai.has(kunci)) continue;
      const ev = { ...((f.evidence ?? {}) as Record<string, unknown>), masihMuncul: false };
      const patch: Partial<typeof findings.$inferInsert> = { evidence: ev, updatedAt: now };
      if (f.status === 'disetujui') {
        patch.status = 'perlu_ditinjau';
        patch.reviewReason = 'Pola ini tidak muncul lagi setelah dihitung ulang.';
        perluDitinjau.push(f.code);
      }
      await tx.update(findings).set(patch).where(eq(findings.id, f.id));
    }
    return { baru, perluDitinjau };
  }
}

/**
 * Hipotesis yang menjadi draf temuan: semua yang bukan "bukan temuan", ditambah penyaring awal "ke luar di bawah median"
 * (contoh T5, tetap ditinjau dan biasanya ditolak tim analis).
 */
export function masukDraf(h: HipotesisAwal): boolean {
  return h.keyakinan.tingkat !== 'bukan_temuan' || h.jenis === 'penyaring_ke_luar';
}

function buktiTemuan(h: HipotesisAwal, hasil: HasilAnalisis) {
  return {
    kunciHipotesis: h.kunci,
    jenis: h.jenis,
    area: areaTemuan(h),
    jaringan: h.jaringan === KUNCI_GABUNGAN ? 'gabungan' : h.jaringan,
    labelJaringan: h.labelJaringan,
    kelompok: h.kelompok,
    angka: h.angka,
    caraTerpenuhi: h.caraTerpenuhi,
    caraBerlaku: h.caraBerlaku,
    lolosPermutasi: h.lolosPermutasi,
    p: h.p,
    q: h.q,
    ketahanan: h.ketahanan,
    orangPenentu: h.orangPenentu,
    /** Jumlah orang kunci saja; daftar nama dibaca tim analis dari analysis_person_roles lewat verifikasi. */
    jumlahOrangKunci: h.orangKunci.length,
    ujiPerluPerhatian: h.ujiPerluPerhatian,
    ujiGagal: h.ujiGagal,
    alasanKeyakinan: h.keyakinan.alasan,
    perluCatatanAnalis: h.keyakinan.perluCatatanAnalis,
    sifatKerjaDiisiAnalis: h.sifatKerjaDiisiAnalis,
    versiAturan: '1.0',
    versiMesin: hasil.versiMesin,
    masihMuncul: true,
  };
}

/** Peran yang membaca temuan setelah terbit: manajemen, HR manager, dan kepala divisi yang divisinya disebut. Temuan cabang tanpa kepala divisi. */
function pembacaTemuan(h: HipotesisAwal, unit: Map<string, InfoUnit>): string[] {
  const out = ['management', 'hr_manager'];
  if (h.jenis === 'kurang_terhubung') return out;
  const divisi = new Set<string>();
  for (const k of h.kelompok) {
    const u = unit.get(k);
    if (!u) continue;
    divisi.add(u.jenis === 'department' && u.indukId ? u.indukId : u.id);
  }
  return [...out, ...[...divisi].map((d) => `unit_head:${d}`)];
}

export function susunUji(hasil: HasilAnalisis, data: DataGelombang): UjiTersimpan[] {
  return hasil.ujiKualitas.map((u) => ({
    no: u.no,
    kunci: `uji${u.no}`,
    nama: NAMA_UJI[u.no]?.(data.batasPilihan) ?? u.nama,
    hasil: u.ringkasan,
    status: STATUS_SIMPAN[u.status],
    rincian: { batas: BATAS_UJI[u.no] ?? u.batas, statusMesin: u.status, angka: u.angka, terdampak: u.terdampak },
  }));
}

export function rekapUji(uji: { status: StatusUjiSimpan }[]) {
  const n = (s: StatusUjiSimpan) => uji.filter((u) => u.status === s).length;
  return { lolos: n('lolos'), perluPerhatian: n('warn'), informasi: n('info'), gagal: n('gagal'), belum: n('belum'), total: uji.length };
}

function hitungJumlah(hasil: HasilAnalisis, data: DataGelombang) {
  const t = hasil.respons.total;
  const pegawaiBaru = data.orang.filter((o) => o.diundang && o.masaKerjaBulan !== null && o.masaKerjaBulan !== undefined && o.masaKerjaBulan < hasil.parameter.batasPegawaiBaruBulan).length;
  return { diundang: t.diundang, selesai: t.selesai, sebagian: t.sebagian, belumMulai: t.belumMulai, tidakIkut: t.tidakIkut, pegawaiBaru, persen: t.persen, kategori: t.kategori };
}

const pct1 = (x: number) => x.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Teks keterbatasan otomatis untuk laporan (E2 → E9), tanpa nama. */
export function teksKeterbatasan(hasil: HasilAnalisis, uji: UjiTersimpan[], data: DataGelombang, unit: Map<string, InfoUnit>): string {
  const t = hasil.respons.total;
  const belum = t.diundang - t.selesai;
  const label = new Map(data.butir.map((b) => [b.network, b.networkLabel]));
  const kal: string[] = [`${belum} dari ${t.diundang} pegawai (${pct1(t.diundang ? (100 * belum) / t.diundang : 0)}%) tidak menyelesaikan survei.`];
  const u11 = uji.find((u) => u.no === 11);
  const ubah = ((u11?.rincian.angka as { perubahan?: { jaringan: string; kelompok: string }[] })?.perubahan ?? []).map(
    (c) => `${c.kelompok.startsWith('cabang:') ? `Cabang ${c.kelompok.slice(7)}` : (unit.get(c.kelompok)?.nama ?? c.kelompok)}, ${label.get(c.jaringan) ?? c.jaringan}`,
  );
  if (u11?.status === 'warn' && ubah.length) {
    kal.push(`Setelah dikoreksi dengan imputasi timbal balik, ${ubah.length === 1 ? 'satu kategori' : `${ubah.length} kategori`} berubah (${ubah.join('; ')}). Temuan yang terkait ditulis sebagai dugaan.`);
  } else if (u11?.status === 'lolos') {
    kal.push('Setelah dikoreksi dengan imputasi timbal balik, kategori tidak berubah, jadi hasil dianggap stabil.');
  }
  const gagal = uji.filter((u) => u.status === 'gagal');
  if (gagal.length) kal.push(`Uji yang gagal: ${gagal.map((u) => `uji ${u.no} (${u.nama.toLowerCase()})`).join(', ')}. Temuan yang terkait dibaca dengan hati-hati.`);
  return kal.join(' ');
}
