/**
 * E4 Peta jaringan dan pola (tim analis).
 * - Angka agregat (kartu, pola antardivisi, sebaran peran) dibaca dari analysis_results; terbuka tanpa verifikasi.
 * - Peta per orang (nama, peran, hubungan) hanya setelah kode email (@PerluVerifikasiBaru) dan keperluan diisi;
 *   setiap pembukaan tercatat di riwayat akses (E12) dan audit `buka_peta_identitas`. Garis dikirim tanpa arah
 *   (pasangan yang terhubung), bukan isi jawaban per pertanyaan.
 */
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { DB, type Db } from '../../common/db.module';
import { AuditService } from '../../common/audit.service';
import { RiwayatAksesService } from '../../common/riwayat-akses.service';
import { AppError, badRequest, conflict } from '../../common/errors';
import type { UserCtx } from '../../common/auth/context';
import { izinIdentitasSampai } from '../../common/auth/verifikasi-baru';
import { analysisPersonRoles, analysisResults, employees, findings, sessions, unitWorkNatures, users, type TujuanAkses } from '../../db/schema';
import { KUNCI_GABUNGAN, labelKategori, type KategoriWarna } from '../../analisis';
import { muatDataGelombang, sifatBerlaku } from './muat-data';
import { muatPertanyaan, muatUnit } from './konteks';
import { urutJaringan } from './hasil-mesin';
import { TemuanService } from './temuan.service';

/** Keperluan membuka peta dengan identitas peserta (papan MVP-E4). */
export const KEPERLUAN_PETA: Record<string, { tujuan: TujuanAkses; label: string }> = {
  validasi_temuan: { tujuan: 'validasi_temuan', label: 'Validasi temuan orang kunci' },
  pemeriksaan_uji: { tujuan: 'pemeriksaan_uji', label: 'Pemeriksaan uji kualitas' },
  wawancara: { tujuan: 'wawancara', label: 'Menyiapkan wawancara pendalaman' },
};
const TUJUAN_PETA = new Set(Object.values(KEPERLUAN_PETA).map((k) => k.tujuan));
const SESI_MENIT = 60;

const SIFAT_LABEL: Record<string, string> = {
  mandiri: 'Sebagian besar kerja mandiri di dalam divisi',
  saling: 'Saling bergantung dengan divisi lain',
  melayani: 'Melayani banyak divisi',
  tidak_tahu: 'Tidak tahu',
};
const SIFAT_STATUS: Record<string, string> = {
  dikonfirmasi: 'dikonfirmasi',
  dikoreksi_kepala: 'dikoreksi',
  diisi_analis: 'diisi tim analis',
  direvisi_analis: 'direvisi tim analis',
  isian_admin: 'isian admin',
};

type MetrikOrg = {
  label: string;
  jumlahTitik: number;
  jumlahHubungan: number;
  porsiLintasDivisi: number | null;
  acuanAcakLintasDivisi: number | null;
  timbalBalik: number | null;
  konsentrasi10: number;
  konsentrasi10TanpaKepala: number | null;
  gini: number;
  medianKerapatan: number | null;
  medianKeLuar: number | null;
  jumlahPeran: { penghubungSentral: number; penjembatanBatas: number; perantaraInformasi: number; pinggiran: number; orangKunci: number };
  berlapis?: { porsiBerlapis: number | null; perJumlahJaringan: number[]; pasanganGabungan: number; pasanganBerlapis: number };
};
type MetrikDivisi = {
  divisiId: string;
  anggota: number;
  responden: number;
  ukuran: { kerapatanDalam: number | null; keLuarPerAnggota: number | null; indeksEI: number | null };
  silo: {
    kelipatanKerapatan: number | null;
    kelipatanKeLuar: number | null;
    caraMedian: boolean;
    caraTertil: boolean;
    caraPermutasi: boolean;
    jumlahCara: number;
    permutasi: { p: number; q: number | null; z: number | null } | null;
    lebihKeDalam: boolean;
    labelSilo: boolean;
    kategori: KategoriWarna | null;
    sifatKerjaTervalidasi: boolean;
    keLuarDiBawahMedian: boolean;
  };
  pusatInformasi: { porsiSebutan: number | null; porsiPegawai: number; memenuhiAturan: boolean; konsentrasiTeratas: number | null; permutasi: { signifikan?: boolean } | null };
  peran: Record<'penghubung_sentral' | 'penjembatan_batas' | 'perantara_informasi' | 'pinggiran', number>;
};

@Injectable()
export class PetaService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly audit: AuditService,
    private readonly riwayat: RiwayatAksesService,
    private readonly temuan: TemuanService,
  ) {}

  /** Angka agregat per jaringan (tanpa nama). */
  async ringkasan(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const { w, keadaan, run } = await this.temuan.keadaan(companyId);
    const dasar = { keadaan, gelombang: { nama: w.name, tutup: w.endsAt, ditutupPada: w.closedAt ?? (w.status === 'closed' ? w.endsAt : null) } };
    if (keadaan !== 'siap' || !run) return dasar;

    const [rows, { divisi }, pertanyaan, sifatRows, temuanRows, izin] = await Promise.all([
      this.db.select().from(analysisResults).where(and(eq(analysisResults.companyId, companyId), eq(analysisResults.runId, run.id))),
      muatUnit(this.db, companyId),
      muatPertanyaan(this.db, companyId, w.id),
      this.db
        .select({ r: unitWorkNatures, kepala: employees.name, analis: users.name })
        .from(unitWorkNatures)
        .leftJoin(employees, eq(employees.id, unitWorkNatures.headEmployeeId))
        .leftJoin(users, eq(users.id, unitWorkNatures.analystUserId))
        .where(and(eq(unitWorkNatures.companyId, companyId), eq(unitWorkNatures.waveId, w.id))),
      this.db.select({ code: findings.code, status: findings.status, evidence: findings.evidence }).from(findings).where(and(eq(findings.companyId, companyId), eq(findings.waveId, w.id))),
      this.izin(ctx),
    ]);
    const sifat = new Map(sifatRows.map((s) => [s.r.unitId, s]));
    const c = (run.counts ?? {}) as { selesai: number; diundang: number; sebagian: number; persen: number | null; pegawaiBaru?: number };
    const params = (run.params ?? {}) as { batasPegawaiBaruBulan?: number; batasPeran?: number; aturanSilo?: number; batasPinggiran?: number; kelompokMinimal?: number };
    const temuanPer = (jenis: string, net: string, unitId: string) =>
      temuanRows.find((f) => {
        const e = (f.evidence ?? {}) as { jenis?: string; jaringan?: string; kelompok?: string[] };
        return e.jenis === jenis && e.jaringan === net && e.kelompok?.[0] === unitId;
      });

    const org = rows.filter((r) => r.scope === 'organisasi' && r.network !== 'respons').sort((a, b) => urutJaringan(a.network, b.network));
    const jaringan = org.map((o) => {
      const m = o.metrics as MetrikOrg;
      const divRows = rows.filter((r) => r.scope === 'divisi' && r.network === o.network);
      const per = divisi
        .map((d) => {
          const r = divRows.find((x) => x.scopeKey === d.id);
          if (!r) return null;
          const x = r.metrics as MetrikDivisi;
          const s = sifat.get(d.id);
          const b = sifatBerlaku(s?.r);
          const oleh = b.sumber === 'kepala' ? s?.kepala : b.sumber === 'analis' ? s?.analis : null;
          const pada = b.sumber === 'kepala' ? s?.r.headAnsweredAt : b.sumber === 'analis' ? s?.r.analystAt : null;
          const silo = temuanPer('silo', o.network, d.id);
          const penyaring = temuanPer('penyaring_ke_luar', o.network, d.id);
          const pusat = temuanPer('pusat_informasi', o.network, d.id);
          return {
            id: d.id,
            nama: d.nama,
            responden: x.responden,
            anggota: x.anggota,
            kerapatanDalam: x.ukuran.kerapatanDalam,
            keLuarPerAnggota: x.ukuran.keLuarPerAnggota,
            indeksEI: x.ukuran.indeksEI,
            kelipatanKerapatan: x.silo.kelipatanKerapatan,
            kelipatanKeLuar: x.silo.kelipatanKeLuar,
            cara: { median: x.silo.caraMedian, sepertiga: x.silo.caraTertil, permutasi: x.silo.caraPermutasi, jumlah: x.silo.jumlahCara, p: x.silo.permutasi?.p ?? null, q: x.silo.permutasi?.q ?? null, z: x.silo.permutasi?.z ?? null },
            labelSilo: x.silo.labelSilo,
            kategori: x.silo.kategori,
            labelKategori: labelKategori(x.silo.kategori),
            lebihKeDalam: x.silo.lebihKeDalam,
            sifat: { nilai: b.nilai, label: SIFAT_LABEL[b.nilai] ?? b.nilai, status: b.status, statusLabel: b.status ? (SIFAT_STATUS[b.status] ?? b.status) : null, oleh: oleh ?? null, pada: pada ?? null, tervalidasi: x.silo.sifatKerjaTervalidasi },
            pusatInformasi: x.pusatInformasi.memenuhiAturan && x.pusatInformasi.permutasi?.signifikan ? { porsiSebutan: x.pusatInformasi.porsiSebutan, porsiPegawai: x.pusatInformasi.porsiPegawai, konsentrasiTeratas: x.pusatInformasi.konsentrasiTeratas } : null,
            temuan: [silo, penyaring, pusat].filter(Boolean).map((f) => ({ kode: f!.code, status: f!.status })),
            peran: { sentral: x.peran.penghubung_sentral, penjembatan: x.peran.penjembatan_batas, perantara: x.peran.perantara_informasi, pinggiran: x.peran.pinggiran },
          };
        })
        .filter((x): x is NonNullable<typeof x> => !!x);
      return {
        kunci: o.network,
        label: m.label,
        titik: m.jumlahTitik,
        hubungan: m.jumlahHubungan,
        perResponden: c.selesai ? m.jumlahHubungan / c.selesai : null,
        lintasDivisi: m.porsiLintasDivisi,
        acuanAcak: m.acuanAcakLintasDivisi,
        timbalBalik: m.timbalBalik,
        konsentrasi10: m.konsentrasi10,
        konsentrasi10TanpaKepala: m.konsentrasi10TanpaKepala,
        gini: m.gini,
        medianKerapatan: m.medianKerapatan,
        medianKeLuar: m.medianKeLuar,
        medianEI: median(per.map((d) => d.indeksEI)),
        // Baris Total tabel sebaran peran = jumlah kolom per divisi (peran utama, satu orang satu peran). Panjang daftar
        // peran (jumlahPeran) lebih besar karena satu orang bisa masuk beberapa daftar; hanya orang kunci yang memakainya.
        peran: {
          sentral: jumlahKolom(per, 'sentral'),
          penjembatan: jumlahKolom(per, 'penjembatan'),
          perantara: jumlahKolom(per, 'perantara'),
          pinggiran: jumlahKolom(per, 'pinggiran'),
          orangKunci: m.jumlahPeran.orangKunci,
        },
        berlapis: m.berlapis ? { porsi: m.berlapis.porsiBerlapis, perJumlahJaringan: m.berlapis.perJumlahJaringan, pasangan: m.berlapis.pasanganGabungan } : null,
        pertanyaan: pertanyaan.get(o.network) ?? [],
        divisi: per,
      };
    });

    // Banner: label silo dan pusat informasi (per jaringan).
    const silo = jaringan.flatMap((j) => j.divisi.filter((d) => d.labelSilo).map((d) => ({ divisi: d.nama, jaringan: j.label, cara: d.cara.jumlah, sifat: d.sifat.statusLabel })));
    const pusat = jaringan.filter((j) => j.kunci !== 'gabungan').flatMap((j) => j.divisi.filter((d) => d.pusatInformasi).map((d) => ({ divisi: d.nama, jaringan: j.label, porsi: d.pusatInformasi!.porsiSebutan })));
    return {
      ...dasar,
      run: { selesaiPada: run.finishedAt, otomatis: run.trigger === 'tutup', responden: c.selesai, diundang: c.diundang, sebagian: c.sebagian, persen: c.persen, versiMesin: run.engineVersion, versiAturan: run.rulesVersion ?? '1.0' },
      parameter: { batasPeran: params.batasPeran ?? 0.1, aturanSilo: params.aturanSilo ?? 3, batasPinggiran: params.batasPinggiran ?? 2, batasPegawaiBaruBulan: params.batasPegawaiBaruBulan ?? 3, kelompokMinimal: params.kelompokMinimal ?? 5 },
      pegawaiBaru: c.pegawaiBaru ?? 0,
      jumlahDivisi: divisi.length,
      banner: { silo, pusat },
      jaringan,
      identitas: izin,
      keperluan: Object.entries(KEPERLUAN_PETA).map(([k, v]) => ({ kunci: k, label: v.label })),
    };
  }

  /** Status izin data dengan identitas di sesi ini (untuk menampilkan gerbang verifikasi tanpa memicu dialog). */
  private async izin(ctx: UserCtx) {
    const [s] = await this.db.select({ v: sessions.identityVerifiedAt, u: sessions.identityUsedAt }).from(sessions).where(eq(sessions.id, ctx.sessionId)).limit(1);
    const sampai = s ? izinIdentitasSampai({ identityVerifiedAt: s.v, identityUsedAt: s.u }) : null;
    const sesi = await this.sesiPeta(ctx);
    return { kodeBerlaku: !!sampai, sampai, sesi: sesi ? { keperluan: Object.entries(KEPERLUAN_PETA).find(([, v]) => v.tujuan === sesi.purpose)?.[1].label ?? sesi.reason, dibuka: sesi.openedAt } : null };
  }

  /** Sesi peta yang masih terbuka; sesi yang tidak dipakai lebih dari 60 menit diakhiri otomatis. */
  private async sesiPeta(ctx: UserCtx) {
    const s = await this.riwayat.sesiAktif(ctx);
    if (!s || !TUJUAN_PETA.has(s.purpose) || s.scope !== 'perusahaan') return null;
    if (Date.now() - s.lastUsedAt.getTime() > SESI_MENIT * 60_000) {
      await this.riwayat.akhiriSesi(ctx, s.id, 'otomatis');
      return null;
    }
    return s;
  }

  /** Buka peta dengan identitas: keperluan + kode email sudah benar (@PerluVerifikasiBaru di controller). */
  async buka(ctx: UserCtx, keperluan: string) {
    const k = KEPERLUAN_PETA[keperluan];
    if (!k) throw badRequest('validation', 'Periksa isian yang ditandai.', { fields: { keperluan: 'Pilih keperluan membuka peta.' } });
    const { w, keadaan } = await this.temuan.keadaan(ctx.companyId!);
    if (keadaan !== 'siap') throw conflict('analisis_belum_siap', 'Peta baru tersedia setelah analisis dijalankan.');
    const sesi = await this.riwayat.bukaSesi(ctx, {
      waveId: w.id,
      lingkup: 'perusahaan',
      tujuan: k.tujuan,
      alasan: k.label,
      kejadian: 'Membuka peta jaringan dengan identitas peserta',
      lingkupLabel: 'Seluruh perusahaan · peta jaringan',
      objek: 'peta',
      rincian: { Keperluan: k.label },
    });
    await this.audit.log(ctx, 'buka_peta_identitas', { type: 'wave', id: w.id, new: { lingkup: 'Seluruh perusahaan', keperluan: k.label, sesi: sesi.id } });
    return { sesi: { keperluan: k.label, dibuka: sesi.openedAt } };
  }

  /** "Kunci peta sekarang". */
  async kunci(ctx: UserCtx) {
    const s = await this.riwayat.sesiAktif(ctx);
    if (s && TUJUAN_PETA.has(s.purpose)) await this.riwayat.akhiriSesi(ctx, s.id, 'diakhiri');
    return { terkunci: true };
  }

  /** Peta per orang untuk satu jaringan. Butuh sesi peta yang terbuka. */
  async peta(ctx: UserCtx, jaringan: string) {
    const companyId = ctx.companyId!;
    const { w, keadaan, run } = await this.temuan.keadaan(companyId);
    if (keadaan !== 'siap' || !run) throw conflict('analisis_belum_siap', 'Peta baru tersedia setelah analisis dijalankan.');
    const sesi = await this.sesiPeta(ctx);
    if (!sesi) throw new AppError(HttpStatus.FORBIDDEN, 'perlu_keperluan', 'Pilih keperluan membuka peta dengan identitas peserta, lalu verifikasi kode email.');
    await this.riwayat.sentuhSesi(ctx, sesi.id);

    const peranRows = await this.db
      .select()
      .from(analysisPersonRoles)
      .where(and(eq(analysisPersonRoles.companyId, companyId), eq(analysisPersonRoles.runId, run.id)));
    const jaringanAda = [...new Set(peranRows.map((p) => p.network))].sort(urutJaringan);
    if (!jaringanAda.includes(jaringan)) throw badRequest('validation', 'Jaringan tidak dikenal.');
    const ids = [...new Set(peranRows.map((p) => p.employeeId))].sort();
    const [emp, { peta: unit }, data] = await Promise.all([
      ids.length
        ? this.db
            .select({ id: employees.id, nama: employees.name, kode: employees.code, jabatan: employees.position, divisiId: employees.divisionId, departemenId: employees.departmentId, cabang: employees.branch })
            .from(employees)
            .where(and(eq(employees.companyId, companyId), inArray(employees.id, ids)))
        : Promise.resolve([]),
      muatUnit(this.db, companyId),
      muatDataGelombang(this.db, companyId, w.id, w.pickLimit),
    ]);
    const empMap = new Map(emp.map((e) => [e.id, e]));
    const orangData = new Map(data.orang.map((o) => [o.id, o]));
    const indeks = new Map(ids.map((id, i) => [id, i]));
    const orang = ids.map((id, i) => {
      const e = empMap.get(id);
      const o = orangData.get(id);
      const divisiId = o?.divisiId ?? e?.divisiId ?? null;
      const departemenId = o?.departemenId ?? e?.departemenId ?? null;
      const per = peranRows.filter((p) => p.employeeId === id);
      const ini = per.find((p) => p.network === jaringan);
      const m = (ini?.metrics ?? {}) as { masuk?: number; keluar?: number; rekan?: number; rekanLuarDivisi?: number; persentil?: number | null; pegawaiBaru?: boolean };
      return {
        i,
        nama: e?.nama ?? '—',
        kode: e?.kode ?? '',
        jabatan: e?.jabatan ?? '',
        divisiId,
        divisi: divisiId ? (unit.get(divisiId)?.nama ?? '—') : 'Tanpa divisi',
        departemen: departemenId ? (unit.get(departemenId)?.nama ?? null) : null,
        cabang: o?.cabang ?? e?.cabang ?? null,
        responden: o?.status === 'complete',
        pegawaiBaru: !!m.pegawaiBaru,
        peran: Object.fromEntries(per.map((p) => [p.network, p.role])),
        orangKunci: !!ini?.isKeyPerson,
        rekan: m.rekan ?? 0,
        rekanLuar: m.rekanLuarDivisi ?? 0,
        masuk: m.masuk ?? 0,
        persentil: m.persentil ?? null,
      };
    });

    // Garis tanpa arah dari pilihan rekan di jaringan ini (Gabungan = jaringan yang disatukan).
    const params = (run.params ?? {}) as { jaringanGabungan?: string[] };
    const semuaNet = [...new Set(data.butir.map((b) => b.network))];
    const netDipakai = jaringan === 'gabungan' ? (params.jaringanGabungan?.length ? params.jaringanGabungan : semuaNet) : [jaringan];
    const kodeButir = new Set(data.butir.filter((b) => netDipakai.includes(b.network)).map((b) => b.code));
    const garis = new Set<string>();
    for (const p of data.pilihan) {
      if (!kodeButir.has(p.itemCode)) continue;
      const a = indeks.get(p.pemilihId);
      const b = indeks.get(p.rekanId);
      if (a === undefined || b === undefined || a === b) continue;
      garis.add(a < b ? `${a}-${b}` : `${b}-${a}`);
    }
    return {
      jaringan,
      jaringanAda: jaringanAda.map((k) => (k === KUNCI_GABUNGAN ? 'gabungan' : k)),
      orang,
      garis: [...garis].map((g) => g.split('-').map(Number) as [number, number]),
      sesi: { keperluan: Object.entries(KEPERLUAN_PETA).find(([, v]) => v.tujuan === sesi.purpose)?.[1].label ?? sesi.reason, dibuka: sesi.openedAt },
    };
  }
}

function median(xs: (number | null)[]): number | null {
  const v = xs.filter((x): x is number => x !== null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

type KolomPeran = 'sentral' | 'penjembatan' | 'perantara' | 'pinggiran';
function jumlahKolom(per: { peran: Record<KolomPeran, number> }[], k: KolomPeran): number {
  return per.reduce((a, d) => a + d.peran[k], 0);
}
