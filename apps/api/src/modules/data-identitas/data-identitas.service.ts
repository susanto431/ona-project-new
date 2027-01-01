/**
 * E10 · Data dengan identitas peserta (HR manager). Alur 3 langkah: kode email (@PerluVerifikasiBaru) → lingkup,
 * tujuan, alasan (sesi akses, tercatat di riwayat akses E12) → tabel peserta yang MENYETUJUI akses HR manager dan
 * rincian per orang. Hanya setelah hasil terbit; peran jaringan dibaca dari run versi yang berlaku.
 * Nama pemilih tidak pernah dibuka, hanya jumlah. Ekspor = daftar hasil filter, maks. 50 orang, dengan watermark.
 * Untuk pengembangan, bukan penilaian kinerja.
 */
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { DB, type Db } from '../../common/db.module';
import { AuditService } from '../../common/audit.service';
import { RiwayatAksesService } from '../../common/riwayat-akses.service';
import { WaveService, type Wave } from '../../common/wave.service';
import { AppError, badRequest, conflict, notFound } from '../../common/errors';
import { wibDate } from '../../common/time';
import type { UserCtx } from '../../common/auth/context';
import { izinIdentitasSampai } from '../../common/auth/verifikasi-baru';
import { LIBRARY_NETWORKS } from '../../common/content';
import { analysisPersonRoles, employees, individualFollowUps, resultVersions, sessions, units, users, type PeranJaringan, type TujuanAkses } from '../../db/schema';
import { KUNCI_GABUNGAN } from '../../analisis';
import { versiBerlaku } from '../analisis/terbit.service';
import { muatDataGelombang } from '../analisis/muat-data';
import { urutJaringan } from '../analisis/hasil-mesin';
import type { SalinanTerbit, TemuanTerbit } from '../analisis/salinan-terbit';
import { LABEL_PERAN, URUT_PERAN, atasanLangsung, persetujuanHr, tglWib } from './peserta-hr';
import { dekripsiCatatan } from '../tindak-lanjut/enkripsi';

export const TUJUAN_HR: Record<string, { tujuan: TujuanAkses; label: string }> = {
  mentoring: { tujuan: 'mentoring', label: 'Mentoring' },
  suksesi: { tujuan: 'suksesi', label: 'Suksesi' },
  pemerataan_beban: { tujuan: 'pemerataan_beban', label: 'Pemerataan beban' },
  lainnya: { tujuan: 'lainnya', label: 'Lainnya' },
};
const TUJUAN_SET = new Set<string>(Object.values(TUJUAN_HR).map((t) => t.tujuan));
const SESI_MENIT = 60;
export const BATAS_EKSPOR = 50;
export const KALIMAT_BELUM_TERBIT = 'Analisis hasil baru akan dirilis setelah survei ditutup dan diperiksa tim analis.';

type Sesi = Awaited<ReturnType<RiwayatAksesService['sesiAktif']>> | null;
type BarisPeran = typeof analysisPersonRoles.$inferSelect;
type MetrikOrang = { rekan?: number; rekanLuarDivisi?: number; masuk?: number; pegawaiBaru?: boolean };

export type BarisPeserta = {
  id: string;
  nama: string;
  kode: string;
  posisi: string;
  divisiId: string | null;
  divisi: string;
  departemen: string;
  cabang: string;
  peran: { jaringan: string; label: string; peran: PeranJaringan; peranLabel: string }[];
  peranUtama: string;
  peranUtamaKunci: PeranJaringan;
  jaringanPeranUtama: string;
  rekanDalam: number | null;
  rekanLuar: number | null;
  tindakLanjut: number;
};

/** Sama dengan bawaan parameter analisis (kanon: kelompok kurang dari 5 orang digabung). Dipakai bila salinan lama tanpa parameter. */
const KELOMPOK_MINIMAL_BAWAAN = 5;
export const DIVISI_LAIN_DIGABUNG = 'Divisi lain (digabung)';

/**
 * E10 · asal divisi pemilih, contoh "Produksi 4 · Keuangan 2 · Divisi lain (digabung) 3".
 * Ukuran divisi = anggota yang menyelesaikan survei (sama dengan dasar penggabungan kelompok kecil di hasil terbit).
 * Divisi (atau "Tanpa divisi") dengan ukuran di bawah `kelompokMinimal` digabung menjadi "Divisi lain (digabung)",
 * sehingga pemilih dari divisi kecil tidak bisa ditebak. Keputusan PO 31 Des.
 */
export function asalPemilih(
  pemilih: Iterable<string>,
  orang: { id: string; divisiId: string | null; status: string }[],
  unit: Map<string, string>,
  kelompokMinimal: number,
): string {
  const divOrang = new Map(orang.map((x) => [x.id, x.divisiId ?? '']));
  const ukuran = new Map<string, number>();
  for (const o of orang) if (o.status === 'complete') ukuran.set(o.divisiId ?? '', (ukuran.get(o.divisiId ?? '') ?? 0) + 1);
  const asal = new Map<string, number>();
  let digabung = 0;
  for (const id of pemilih) {
    const d = divOrang.get(id) ?? '';
    if ((ukuran.get(d) ?? 0) < kelompokMinimal) {
      digabung++;
      continue;
    }
    const n = d ? (unit.get(d) ?? 'Tanpa divisi') : 'Tanpa divisi';
    asal.set(n, (asal.get(n) ?? 0) + 1);
  }
  const bagian = [...asal.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'id-ID')).map(([n, k]) => `${n} ${k}`);
  if (digabung) bagian.push(`${DIVISI_LAIN_DIGABUNG} ${digabung}`);
  return bagian.join(' · ') || '—';
}

@Injectable()
export class DataIdentitasService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly waves: WaveService,
    private readonly riwayat: RiwayatAksesService,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------------ dasar

  private async dasar(companyId: string) {
    const w = await this.waves.untukAnalisis(companyId);
    const v = await versiBerlaku(this.db, companyId, w.id);
    return { w, v };
  }

  private async divisi(companyId: string) {
    return this.db.select({ id: units.id, nama: units.name }).from(units).where(and(eq(units.companyId, companyId), eq(units.kind, 'division'))).orderBy(units.name);
  }

  /** Sesi E10 yang masih terbuka di sesi masuk ini. Tidak dipakai > 60 menit → diakhiri otomatis. */
  private async sesiHr(ctx: UserCtx): Promise<{ sesi: Sesi; otomatis: boolean }> {
    const s = await this.riwayat.sesiAktif(ctx);
    if (!s || s.role !== 'hr_manager' || !TUJUAN_SET.has(s.purpose)) return { sesi: null, otomatis: false };
    if (Date.now() - s.lastUsedAt.getTime() > SESI_MENIT * 60_000) {
      await this.riwayat.akhiriSesi(ctx, s.id, 'otomatis');
      return { sesi: null, otomatis: true };
    }
    return { sesi: s, otomatis: false };
  }

  private async labelLingkup(companyId: string, s: { scope: string; unitId: string | null }) {
    if (s.scope !== 'divisi' || !s.unitId) return { label: 'Seluruh perusahaan', divisi: null as string | null };
    const [u] = await this.db.select({ nama: units.name }).from(units).where(and(eq(units.id, s.unitId), eq(units.companyId, companyId))).limit(1);
    return { label: `Divisi ${u?.nama ?? '—'}`, divisi: u?.nama ?? null };
  }

  private async ringkasSesi(companyId: string, s: NonNullable<Sesi>) {
    const l = await this.labelLingkup(companyId, s);
    return {
      lingkup: s.scope,
      unitId: s.unitId,
      lingkupLabel: l.label,
      tujuan: s.purpose,
      tujuanLabel: Object.values(TUJUAN_HR).find((t) => t.tujuan === s.purpose)?.label ?? s.purpose,
      alasan: s.reason,
      dibuka: s.openedAt,
    };
  }

  // ------------------------------------------------------------------ status (tanpa data dengan identitas)

  async status(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const { w, v } = await this.dasar(companyId);
    const [ses] = await this.db.select({ v: sessions.identityVerifiedAt, u: sessions.identityUsedAt }).from(sessions).where(eq(sessions.id, ctx.sessionId)).limit(1);
    const sampai = ses ? izinIdentitasSampai({ identityVerifiedAt: ses.v, identityUsedAt: ses.u }) : null;
    const dasar = { sekarang: new Date(), gelombang: w.name, email: ctx.email, kodeBerlaku: !!sampai, kodeSampai: sampai };
    if (!v) return { ...dasar, keadaan: 'belum_terbit' as const, kalimat: KALIMAT_BELUM_TERBIT, versi: null, persetujuan: null, divisi: [], tujuan: [], sesi: null, sesiBerakhirOtomatis: false };

    const p = await persetujuanHr(this.db, companyId, w.id);
    const div = await this.divisi(companyId);
    const emp = p.terdampakPegawai.size
      ? await this.db.select({ id: employees.id, divisionId: employees.divisionId }).from(employees).where(and(eq(employees.companyId, companyId), inArray(employees.id, [...p.terdampakPegawai])))
      : [];
    const perDiv = new Map<string, { terdampak: number; setuju: number }>();
    for (const e of emp) {
      if (!e.divisionId) continue;
      const x = perDiv.get(e.divisionId) ?? { terdampak: 0, setuju: 0 };
      x.terdampak++;
      if (p.boleh.has(e.id)) x.setuju++;
      perDiv.set(e.divisionId, x);
    }
    const { sesi, otomatis } = await this.sesiHr(ctx);
    let pemohon: string | null = null;
    if (p.permintaan?.dibuatOleh) {
      const [u] = await this.db.select({ nama: users.name }).from(users).where(eq(users.id, p.permintaan.dibuatOleh)).limit(1);
      pemohon = u?.nama ?? null;
    }
    return {
      ...dasar,
      keadaan: 'siap' as const,
      kalimat: null,
      versi: { nomor: v.version, terbitPada: v.publishedAt },
      persetujuan: {
        terdampak: p.terdampak,
        setuju: p.setuju,
        tidakSetuju: p.tidakSetuju,
        belum: p.belum,
        disembunyikan: p.terdampak - p.setuju,
        permintaanPada: p.permintaan?.dibuat ?? null,
        permintaanOleh: pemohon,
      },
      divisi: div.map((d) => ({ id: d.id, nama: d.nama, terdampak: perDiv.get(d.id)?.terdampak ?? 0, setuju: perDiv.get(d.id)?.setuju ?? 0 })),
      tujuan: Object.entries(TUJUAN_HR).map(([kunci, t]) => ({ kunci, label: t.label })),
      sesi: sesi ? await this.ringkasSesi(companyId, sesi) : null,
      sesiBerakhirOtomatis: otomatis,
    };
  }

  // ------------------------------------------------------------------ buka / akhiri sesi

  async buka(ctx: UserCtx, b: { lingkup: 'perusahaan' | 'divisi'; unitId?: string | null; tujuan: string; alasan: string }) {
    const companyId = ctx.companyId!;
    const { w, v } = await this.dasar(companyId);
    if (!v) throw conflict('belum_terbit', KALIMAT_BELUM_TERBIT);
    const t = TUJUAN_HR[b.tujuan];
    let unitId: string | null = null;
    let divisiNama: string | null = null;
    if (b.lingkup === 'divisi') {
      const div = b.unitId ? (await this.divisi(companyId)).find((d) => d.id === b.unitId) : undefined;
      if (!div) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { unitId: 'Pilih satu divisi.' } });
      unitId = div.id;
      divisiNama = div.nama;
    }
    const lingkupTeks = divisiNama ? `Divisi ${divisiNama}` : 'Seluruh perusahaan';
    const sesi = await this.riwayat.bukaSesi(ctx, {
      waveId: w.id,
      lingkup: b.lingkup,
      unitId,
      tujuan: t.tujuan,
      alasan: b.alasan,
      kejadian: divisiNama ? `Membuka data dengan identitas peserta Divisi ${divisiNama}` : 'Membuka data dengan identitas peserta seluruh perusahaan',
      lingkupLabel: `${lingkupTeks} · hanya peserta yang menyetujui`,
      objek: 'daftar_hr',
      rincian: { Tujuan: t.label, Versi: v.version },
    });
    await this.audit.log(ctx, 'buka_data_identitas', { type: 'identity_access_session', id: sesi.id, new: { lingkup: lingkupTeks, tujuan: t.label, alasan: b.alasan } });
    return { sesi: await this.ringkasSesi(companyId, sesi) };
  }

  async akhiri(ctx: UserCtx) {
    const { sesi } = await this.sesiHr(ctx);
    if (sesi) await this.riwayat.akhiriSesi(ctx, sesi.id, 'diakhiri');
    return { diakhiri: true };
  }

  /** Sesi wajib terbuka untuk membaca data; sentuh agar jendela 60 menit bergeser. */
  private async wajibSesi(ctx: UserCtx) {
    const { sesi, otomatis } = await this.sesiHr(ctx);
    if (!sesi)
      throw new AppError(
        HttpStatus.FORBIDDEN,
        otomatis ? 'sesi_berakhir' : 'perlu_alasan',
        otomatis ? 'Sesi berakhir setelah 60 menit tanpa aktivitas. Tulis alasan untuk membuka lagi.' : 'Pilih lingkup dan tulis alasan untuk membuka data dengan identitas peserta.',
      );
    await this.riwayat.sentuhSesi(ctx, sesi.id);
    return sesi;
  }

  // ------------------------------------------------------------------ data

  private labelJaringan(butir: { network: string; networkLabel?: string | null }[]) {
    const m = new Map<string, string>(LIBRARY_NETWORKS.map((n) => [n.key, n.label]));
    for (const b of butir) if (b.networkLabel && !m.has(b.network)) m.set(b.network, b.networkLabel);
    return m;
  }

  /** Baris peserta yang menyetujui di lingkup sesi, diurutkan menurut nama (bukan peringkat). */
  private async barisLingkup(ctx: UserCtx, w: Wave, v: typeof resultVersions.$inferSelect, sesi: NonNullable<Sesi>) {
    const companyId = ctx.companyId!;
    const p = await persetujuanHr(this.db, companyId, w.id);
    const runId = v.runId ?? (v.snapshot as SalinanTerbit | null)?.runId ?? null;
    const ids = [...p.boleh.keys()];
    const [emp, unitRows, peranRows, catatan, butir] = await Promise.all([
      ids.length
        ? this.db
            .select({ id: employees.id, nama: employees.name, kode: employees.code, posisi: employees.position, divisiId: employees.divisionId, departemenId: employees.departmentId, cabang: employees.branch })
            .from(employees)
            .where(and(eq(employees.companyId, companyId), inArray(employees.id, ids)))
        : Promise.resolve([]),
      this.db.select({ id: units.id, nama: units.name }).from(units).where(eq(units.companyId, companyId)),
      runId ? this.db.select().from(analysisPersonRoles).where(and(eq(analysisPersonRoles.companyId, companyId), eq(analysisPersonRoles.runId, runId))) : Promise.resolve([] as BarisPeran[]),
      this.db
        .select({ employeeId: individualFollowUps.employeeId })
        .from(individualFollowUps)
        .where(and(eq(individualFollowUps.companyId, companyId), eq(individualFollowUps.waveId, w.id))),
      this.butirJaringan(companyId, w),
    ]);
    const unit = new Map(unitRows.map((u) => [u.id, u.nama]));
    const label = this.labelJaringan(butir);
    const perOrang = new Map<string, BarisPeran[]>();
    // Peran per jaringan pertanyaan saja (papan E10: tiga jaringan). Baris Gabungan disimpan dengan kunci 'gabungan'
    // (analysis_person_roles), bukan KUNCI_GABUNGAN mesin; keduanya disaring agar Gabungan tidak ikut menentukan peran utama
    // dan "Siapa memilih dia" tidak menampilkan baris Gabungan tanpa pilihan.
    const bukanGabungan = (r: BarisPeran) => r.network !== KUNCI_GABUNGAN && r.network !== 'gabungan';
    for (const r of peranRows) if (bukanGabungan(r)) perOrang.set(r.employeeId, [...(perOrang.get(r.employeeId) ?? []), r]);
    const jaringan = [...new Set(peranRows.filter(bukanGabungan).map((r) => r.network))].sort(urutJaringan);
    const jaringanRekan = jaringan.includes('informasi') ? 'informasi' : (jaringan[0] ?? null);
    const jumlahCatatan = new Map<string, number>();
    for (const c of catatan) jumlahCatatan.set(c.employeeId, (jumlahCatatan.get(c.employeeId) ?? 0) + 1);

    const dalamLingkup = emp.filter((e) => sesi.scope !== 'divisi' || e.divisiId === sesi.unitId);
    const baris: BarisPeserta[] = dalamLingkup.map((e) => {
      const per = perOrang.get(e.id) ?? [];
      const peran = jaringan.map((j) => {
        const r = per.find((x) => x.network === j);
        const k = (r?.role ?? 'tanpa_peran') as PeranJaringan;
        return { jaringan: j, label: label.get(j) ?? j, peran: k, peranLabel: LABEL_PERAN[k] };
      });
      const utama = URUT_PERAN.find((k) => peran.some((x) => x.peran === k)) ?? 'tanpa_peran';
      const di = peran.filter((x) => x.peran === utama).map((x) => x.label);
      const m = (per.find((x) => x.network === jaringanRekan)?.metrics ?? null) as MetrikOrang | null;
      const rekan = m?.rekan ?? null;
      const luar = m?.rekanLuarDivisi ?? null;
      return {
        id: e.id,
        nama: e.nama,
        kode: e.kode,
        posisi: e.posisi,
        divisiId: e.divisiId,
        divisi: e.divisiId ? (unit.get(e.divisiId) ?? '—') : 'Tanpa divisi',
        departemen: e.departemenId ? (unit.get(e.departemenId) ?? '—') : '—',
        cabang: e.cabang ?? '—',
        peran,
        peranUtama: LABEL_PERAN[utama],
        peranUtamaKunci: utama,
        jaringanPeranUtama: utama === 'tanpa_peran' ? 'Semua jaringan' : di.length === jaringan.length && jaringan.length >= 3 ? 'Ketiga jaringan' : di.join(' · '),
        rekanDalam: rekan !== null && luar !== null ? Math.max(0, rekan - luar) : null,
        rekanLuar: luar,
        tindakLanjut: jumlahCatatan.get(e.id) ?? 0,
      };
    });
    baris.sort((a, b) => a.nama.localeCompare(b.nama, 'id-ID'));
    return { baris, jaringan: jaringan.map((j) => ({ kunci: j, label: label.get(j) ?? j })), jaringanRekan: jaringanRekan ? (label.get(jaringanRekan) ?? jaringanRekan) : null, p, runId };
  }

  private async butirJaringan(companyId: string, w: Wave) {
    const q = await this.waves.questionnaire(w.id);
    if (!q || q.companyId !== companyId) return [];
    return (q.items ?? []).filter((i) => !i.kind || i.kind === 'rekan').map((i) => ({ code: i.code, network: i.network, networkLabel: i.networkLabel }));
  }

  async peserta(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const { w, v } = await this.dasar(companyId);
    if (!v) throw conflict('belum_terbit', KALIMAT_BELUM_TERBIT);
    const sesi = await this.wajibSesi(ctx);
    const r = await this.barisLingkup(ctx, w, v, sesi);
    const l = await this.labelLingkup(companyId, sesi);
    let terdampakLingkup = r.p.terdampak;
    if (sesi.scope === 'divisi' && sesi.unitId && r.p.terdampakPegawai.size) {
      const e = await this.db
        .select({ id: employees.id })
        .from(employees)
        .where(and(eq(employees.companyId, companyId), eq(employees.divisionId, sesi.unitId), inArray(employees.id, [...r.p.terdampakPegawai])));
      terdampakLingkup = e.length;
    }
    return {
      sesi: await this.ringkasSesi(companyId, sesi),
      lingkupLabel: l.label,
      jumlahLingkup: r.baris.length,
      terdampakLingkup,
      jaringan: r.jaringan,
      jaringanRekan: r.jaringanRekan,
      batasEkspor: BATAS_EKSPOR,
      peserta: r.baris,
    };
  }

  /** Rincian satu orang: peran per jaringan, jumlah yang memilih dia per jaringan (tanpa nama), pola, temuan terkait, tindak lanjut. */
  async rincian(ctx: UserCtx, employeeId: string) {
    const companyId = ctx.companyId!;
    const { w, v } = await this.dasar(companyId);
    if (!v) throw conflict('belum_terbit', KALIMAT_BELUM_TERBIT);
    const sesi = await this.wajibSesi(ctx);
    const r = await this.barisLingkup(ctx, w, v, sesi);
    const o = r.baris.find((x) => x.id === employeeId);
    if (!o) throw notFound('Peserta tidak ada di lingkup sesi ini atau belum menyetujui akses HR manager.');

    // Siapa memilih dia: hanya jumlah per jaringan + asal divisi pemilih.
    // Keputusan PO 31 Des: divisi asal dengan anggota yang mengisi di bawah ukuran kelompok minimal (parameter yang sama dengan
    // penggabungan kelompok kecil di hasil terbit) digabung menjadi "Divisi lain (digabung)", agar pemilih tidak bisa ditebak.
    const snap = v.snapshot as SalinanTerbit | null;
    const data = await muatDataGelombang(this.db, companyId, w.id, w.pickLimit);
    const unitRows = await this.db.select({ id: units.id, nama: units.name }).from(units).where(eq(units.companyId, companyId));
    const unit = new Map(unitRows.map((u) => [u.id, u.nama]));
    const netButir = new Map(data.butir.map((b) => [b.code, b.network]));
    const kelompokMinimal = snap?.parameter?.kelompokMinimal ?? KELOMPOK_MINIMAL_BAWAAN;
    const dipilihOleh = r.jaringan.map((j) => {
      const pemilih = new Set(data.pilihan.filter((p) => p.rekanId === employeeId && netButir.get(p.itemCode) === j.kunci && p.pemilihId !== employeeId).map((p) => p.pemilihId));
      return { jaringan: j.label, jumlah: pemilih.size, asal: asalPemilih(pemilih, data.orang, unit, kelompokMinimal) };
    });

    // Temuan terkait: temuan terbit untuk HR manager yang menyebut divisi/departemen/cabang orang ini.
    const temuan: TemuanTerbit[] = snap?.pembaca?.hr_manager?.temuan ?? [];
    const kunciTempat = [o.divisi, o.departemen, o.cabang].filter((x) => x && x !== '—');
    const terkait = temuan
      .filter((t) => t.unit.some((u) => kunciTempat.includes(u)) || kunciTempat.some((k) => t.judul.includes(k)))
      .map((t) => ({ kode: t.kode, judul: t.judul, dugaan: t.dugaan }));

    const pola = polaOrang(o);

    // Tindak lanjut individu orang ini (isi didekripsi; pembukaan tercatat di riwayat akses).
    const tl = await this.db
      .select()
      .from(individualFollowUps)
      .where(and(eq(individualFollowUps.companyId, companyId), eq(individualFollowUps.waveId, w.id), eq(individualFollowUps.employeeId, employeeId)))
      .orderBy(individualFollowUps.createdAt);
    if (tl.length) {
      await this.riwayat.catat(ctx, {
        jenis: 'buka_catatan',
        sesiId: sesi.id,
        waveId: w.id,
        objek: `catatan:${employeeId}`,
        kejadian: 'Membuka catatan tindak lanjut individu',
        lingkup: `${o.divisi} · 1 orang · ${tl.length} catatan`,
        alasan: sesi.reason,
      });
    }
    const atasan = await atasanLangsung(this.db, companyId, employeeId);
    return {
      id: o.id,
      nama: o.nama,
      kode: o.kode,
      posisi: o.posisi,
      divisi: o.divisi,
      departemen: o.departemen,
      cabang: o.cabang,
      peran: o.peran,
      dipilihOleh,
      pola: pola.pola,
      arti: pola.arti,
      temuan: terkait,
      atasan: atasan ? { nama: atasan.nama } : null,
      tindakLanjut: tl.map((x) => ({
        id: x.id,
        jenis: x.kind,
        rencana: dekripsiCatatan(x.planEnc),
        penanggungJawab: x.ownerText,
        tenggat: x.dueDate,
        status: x.status,
        bagikanAtasan: x.shareWithSupervisor,
        dibuat: x.createdAt,
      })),
    };
  }

  // ------------------------------------------------------------------ ekspor

  async ekspor(ctx: UserCtx, f: { q: string; divisiId: string; peran: string; alasan: string }) {
    const companyId = ctx.companyId!;
    const { w, v } = await this.dasar(companyId);
    if (!v) throw conflict('belum_terbit', KALIMAT_BELUM_TERBIT);
    const sesi = await this.wajibSesi(ctx);
    const r = await this.barisLingkup(ctx, w, v, sesi);
    const q = f.q.trim().toLocaleLowerCase('id-ID');
    const daftar = r.baris.filter(
      (o) =>
        (!q || `${o.nama} ${o.posisi}`.toLocaleLowerCase('id-ID').includes(q)) &&
        (!f.divisiId || sesi.scope === 'divisi' || o.divisiId === f.divisiId) &&
        (!f.peran || o.peranUtamaKunci === f.peran),
    );
    if (!daftar.length) throw badRequest('daftar_kosong', 'Tidak ada peserta di daftar ini. Ubah filter, lalu ekspor lagi.');
    if (daftar.length > BATAS_EKSPOR)
      throw badRequest('terlalu_banyak', `Daftar ini ${daftar.length} orang, melebihi batas ${BATAS_EKSPOR}. Persempit dengan filter divisi atau peran, lalu ekspor lagi.`, { jumlah: daftar.length });

    const l = await this.labelLingkup(companyId, sesi);
    const now = new Date();
    const watermark = `Diekspor oleh ${ctx.userName} · ${tglWib(now)} · Rahasia`;
    const filterTeks = [
      l.label,
      f.peran ? LABEL_PERAN[f.peran as PeranJaringan] : 'semua peran',
      ...(q ? [`cari "${f.q.trim()}"`] : []),
      ...(f.divisiId && sesi.scope !== 'divisi' ? [unitNama(r.baris, f.divisiId)] : []),
    ].join(' · ');

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Capture Network';
    const ws = wb.addWorksheet('Peserta');
    ws.headerFooter.oddHeader = `&C${watermark.replace(/&/g, '&&')}`;
    ws.headerFooter.oddFooter = `&C${watermark.replace(/&/g, '&&')}`;
    const kolom = ['Nama', 'Posisi', 'Divisi', 'Departemen', 'Cabang', ...r.jaringan.map((j) => `Peran · ${j.label}`)];
    ws.addRow([watermark]);
    ws.addRow([`Lingkup: ${filterTeks} · ${daftar.length} orang · hasil Versi ${v.version}. Untuk pengembangan, bukan penilaian kinerja.`]);
    ws.addRow([]);
    ws.addRow(kolom);
    for (const o of daftar) ws.addRow([sel(o.nama), sel(o.posisi), sel(o.divisi), sel(o.departemen), sel(o.cabang), ...o.peran.map((x) => x.peranLabel)]);
    ws.addRow([]);
    ws.addRow([watermark]);
    ws.getRow(1).font = { bold: true };
    ws.getRow(4).font = { bold: true };
    ws.columns.forEach((c, i) => (c.width = i === 0 ? 28 : 22));
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());

    await this.riwayat.catat(ctx, {
      jenis: 'ekspor',
      sesiId: sesi.id,
      waveId: w.id,
      objek: 'daftar_hr',
      kejadian: `Mengekspor daftar dengan identitas peserta (${daftar.length} orang, dengan watermark)`,
      lingkup: `${l.label} · ${daftar.length} orang`,
      alasan: f.alasan,
      jumlahOrang: daftar.length,
      watermark,
      rincian: { Berkas: `.xlsx · watermark "${watermark}"`, Filter: filterTeks },
    });
    await this.audit.log(ctx, 'ekspor_data_identitas', { type: 'identity_access_session', id: sesi.id, new: { jumlah: daftar.length, alasan: f.alasan, filter: filterTeks } });
    const slug = l.divisi ? l.divisi.toLowerCase().replace(/[^a-z0-9]+/g, '-') : 'perusahaan';
    return { buffer, jumlah: daftar.length, fileName: `peserta-${slug}-${wibDate(now)}.xlsx` };
  }
}

const unitNama = (baris: BarisPeserta[], id: string) => baris.find((b) => b.divisiId === id)?.divisi ?? '';

/** Cegah injeksi rumus di spreadsheet. */
const sel = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

/** Pola dan arti per orang: bahan bertanya, bukan kesimpulan. */
function polaOrang(o: BarisPeserta): { pola: string; arti: string } {
  const di = o.jaringanPeranUtama === 'Ketiga jaringan' ? 'ketiga jaringan' : o.jaringanPeranUtama;
  switch (o.peranUtamaKunci) {
    case 'penghubung_sentral':
      return { pola: `paling sering dipilih rekan di ${di}`, arti: 'Banyak rekan bertanya kepadanya. Perhatikan beban; untuk pemerataan beban, siapa yang bisa ikut menjadi rujukan?' };
    case 'penjembatan_batas':
      return { pola: `jembatan antarkelompok di ${di}`, arti: 'Menghubungkan kelompok yang jarang berhubungan langsung. Bila ia cuti, koordinasi bisa tersendat; untuk suksesi dan pemerataan beban, siapkan orang lain yang bisa ikut menjembatani.' };
    case 'perantara_informasi':
      return { pola: `penyambung jalur informasi di ${di}`, arti: 'Menghubungkan rekan yang jarang berhubungan langsung. Untuk suksesi: siapa yang bisa ikut memegang peran ini bila ia berhalangan?' };
    case 'pinggiran':
      return { pola: `sedikit terhubung di ${di}`, arti: 'Bukan otomatis negatif: bisa karena kerjanya mandiri atau jauh dari rekan yang biasa dimintai saran. Tanyakan kebutuhan dukungan.' };
    default: {
      const total = (o.rekanDalam ?? 0) + (o.rekanLuar ?? 0);
      if (total > 0 && (o.rekanLuar ?? 0) === 0)
        return { pola: 'rekan semuanya di dalam divisi', arti: `${total} rekannya ada di ${o.divisi}. Bisa diajak ke program berbagi informasi lintas divisi.` };
      if (total > 0 && (o.rekanLuar ?? 0) * 3 < total)
        return { pola: 'rekan hampir semuanya di dalam divisi', arti: `${o.rekanDalam} dari ${total} rekannya ada di ${o.divisi}. Bisa diajak ke program berbagi informasi lintas divisi.` };
      if ((o.rekanLuar ?? 0) > 0)
        return { pola: 'punya rekan di divisi lain', arti: `${o.rekanLuar} dari ${total} rekannya ada di divisi lain. Bisa dijajaki sebagai calon pendamping berbagi informasi antardivisi.` };
      return { pola: 'tanpa peran khusus', arti: 'Tidak ada pola khusus di jaringan. Pakai sebagai bahan percakapan tentang kebutuhan kerja sama.' };
    }
  }
}
