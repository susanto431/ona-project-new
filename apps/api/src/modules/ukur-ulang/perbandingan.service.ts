/**
 * E15 Layar 2 · Perbandingan antargelombang (manajemen, HR manager, kepala divisi untuk divisinya).
 *
 * Sumber data: hanya salinan versi terbit (`versiBerlaku`) dari dua gelombang berurutan (gelombang baru mengacu ke yang lama
 * lewat `waves.previous_wave_id`). Angka tidak dihitung ulang dari jawaban. Keadaan:
 * - `belum_ada`     : belum ada gelombang ukur ulang;
 * - `dijadwalkan`   : ukur ulang disiapkan, terjadwal, atau sedang berjalan (`tahap`: draf / terjadwal / berjalan);
 * - `belum_terbit`  : ukur ulang ditutup, tetapi hasil gelombang baru (atau gelombang sebelumnya) belum terbit;
 * - `siap`          : kedua gelombang punya versi terbit → angka perbandingan.
 * Bila ukur ulang terbaru belum siap tetapi pasangan sebelumnya sudah, pasangan itu yang ditampilkan dan `berikutnya` memberi
 * tahu keadaan ukur ulang terbaru.
 *
 * Perubahan posisi jaringan per orang (`perOrang`) hanya untuk HR manager: kode email baru (@PerluVerifikasiBaru di controller),
 * sesi data dengan identitas peserta yang terbuka di E10 (lingkup + alasan), hanya peserta yang menyetujui di KEDUA gelombang,
 * dan setiap pembukaan tercatat di riwayat akses (E12). Peran diambil dari run versi terbit masing-masing gelombang.
 */
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import { DB, type Db } from '../../common/db.module';
import { WaveService, type Wave } from '../../common/wave.service';
import { RiwayatAksesService } from '../../common/riwayat-akses.service';
import { AppError, forbidden } from '../../common/errors';
import { wibDate, WIB_OFFSET_MS } from '../../common/time';
import type { UserCtx } from '../../common/auth/context';
import { KUNCI_GABUNGAN, pastikanTanpaIdentitas } from '../../analisis';
import {
  analysisPersonRoles,
  employees,
  findings,
  followUpProgramUnits,
  followUpPrograms,
  questionnaires,
  respondents,
  units,
  waveEmployeeSnapshots,
  waves,
  type PeranJaringan,
  type QuestionItem,
} from '../../db/schema';
import { versiBerlaku } from '../analisis/terbit.service';
import { keadaanAnalisis } from '../analisis/analisis-otomatis.service';
import { istilahPembaca, type SalinanTerbit } from '../analisis/salinan-terbit';
import { LABEL_STATUS_PROGRAM, statusTampil } from '../tindak-lanjut/bersama';
import { LABEL_PERAN, URUT_PERAN, persetujuanHr } from '../data-identitas/peserta-hr';
import { fmtBulan, fmtTanggal, sebutanSurvei } from './pengingat';
import {
  bagianSalinan,
  bandingDivisi,
  bandingJaringan,
  bandingTemuan,
  gabungNama,
  labelUji,
  responsBagian,
  ujiDariSalinan,
  type Bagian,
  type BandingTemuan,
  type KeadaanUji,
  type PeranBanding,
  type StatusJaringan,
} from './perbandingan';

type Versi = NonNullable<Awaited<ReturnType<typeof versiBerlaku>>>;
type Keadaan = 'belum_ada' | 'dijadwalkan' | 'belum_terbit' | 'siap';

const wibJam = (d: Date) => new Date(d.getTime() + WIB_OFFSET_MS).toISOString().slice(11, 16).replace(':', '.');
const tglJam = (d: Date | null) => (d ? `${fmtTanggal(wibDate(d))} pukul ${wibJam(d)} WIB` : null);
const tgl = (d: Date | null) => (d ? fmtTanggal(wibDate(d)) : null);
const SESI_MENIT = 60;

export const KALIMAT_PERBANDINGAN = {
  belumAda:
    'Ukur ulang belum dijadwalkan. Perbandingan tampil setelah gelombang ukur ulang ditutup, lalu hasilnya diperiksa dan diterbitkan tim analis.',
  ujiBelumAda:
    'Uji perubahan antargelombang belum tersedia di hasil terbit, jadi selisih ditampilkan tanpa kode warna dan belum bisa disebut "berubah nyata". Selisih kecil bisa muncul karena kebetulan.',
  ujiVersiLama:
    'Hasil gelombang sebelumnya diterbitkan ulang setelah uji perubahan dihitung, jadi selisih ditampilkan tanpa kode warna. Uji diperbarui saat hasil gelombang baru diterbitkan ulang.',
};

/** Ringkasan uji perubahan untuk layar (kartu ringkasan "N dari M temuan berubah nyata"). */
function ringkasUji(uji: KeadaanUji, temuan: BandingTemuan[], sejak: string) {
  if (!uji.tersedia) return { tersedia: false as const, kalimat: uji.alasan === 'versi_lama_berganti' ? KALIMAT_PERBANDINGAN.ujiVersiLama : KALIMAT_PERBANDINGAN.ujiBelumAda };
  const nyata = temuan.filter((t) => t.uji?.status === 'berubah_nyata');
  const belum = temuan.filter((t) => t.uji?.status === 'tidak_berubah_nyata');
  const simpul = temuan.filter((t) => t.uji?.status === 'belum_bisa_disimpulkan');
  const sesuai = nyata.filter((t) => t.uji?.searah === true).length;
  const lawan = nyata.filter((t) => t.uji?.searah === false).length;
  const orang = uji.pembaca.orangKeduaGelombang;
  const dasar = `Uji permutasi ${uji.putaran.toLocaleString('id-ID')} putaran pada ${orang === null ? 'orang' : `${orang} orang`} yang mengisi di kedua gelombang, dikoreksi karena banyak angka diuji sekaligus.`;
  const bagian = [
    nyata.length ? `Berubah nyata: ${gabungNama(nyata.map((t) => t.kode))}.` : '',
    belum.length ? `Belum berubah nyata: ${gabungNama(belum.map((t) => t.kode))}.` : '',
    simpul.length ? `Belum bisa disimpulkan: ${gabungNama(simpul.map((t) => t.kode))}.` : '',
  ].filter(Boolean);
  return {
    tersedia: true as const,
    putaran: uji.putaran,
    orangKeduaGelombang: orang,
    berubahNyata: nyata.length,
    belumBerubahNyata: belum.length,
    belumBisaDisimpulkan: simpul.length,
    total: temuan.length,
    judul: `${nyata.length} dari ${temuan.length} temuan berubah nyata sejak ${sejak}.`,
    kalimat: `${bagian.join(' ')} ${dasar}`.trim(),
    kartu: {
      judul: nyata.length ? gabungNama(nyata.map((t) => t.kode)) : 'Belum ada',
      isi: nyata.length
        ? `${nyata.length === 1 ? 'Lolos' : nyata.length === 2 ? 'Keduanya lolos' : 'Semuanya lolos'} uji perubahan${sesuai === nyata.length ? ' dan searah perbaikan temuan' : lawan ? `, ${lawan} berlawanan arah perbaikan temuan` : ''}.`
        : 'Belum ada temuan yang lolos uji perubahan. Enam bulan bisa terlalu singkat; ini bukan berarti program gagal.',
    },
  };
}

@Injectable()
export class PerbandinganService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly waves: WaveService,
    private readonly riwayat: RiwayatAksesService,
  ) {}

  // ------------------------------------------------------------------ gelombang dan versi

  private async semuaGelombang(companyId: string): Promise<Wave[]> {
    const rows = await this.db
      .select()
      .from(waves)
      .where(and(eq(waves.companyId, companyId), ne(waves.status, 'cancelled')))
      .orderBy(desc(waves.createdAt));
    const out: Wave[] = [];
    for (const r of rows) out.push(await this.waves.refresh(r));
    return out.filter((w) => w.status !== 'cancelled');
  }

  private async nomor(companyId: string, w: Wave): Promise<number> {
    let n = 1;
    let prev = w.previousWaveId;
    while (prev && n < 50) {
      const [p] = await this.db.select({ prev: waves.previousWaveId }).from(waves).where(and(eq(waves.id, prev), eq(waves.companyId, companyId))).limit(1);
      if (!p) break;
      n++;
      prev = p.prev;
    }
    return n;
  }

  private async info(companyId: string, w: Wave, v: Versi | null) {
    const n = await this.nomor(companyId, w);
    const bulan = w.startsAt ? fmtBulan(wibDate(w.startsAt)) : null;
    return {
      id: w.id,
      nomor: n,
      nama: w.name,
      bulan,
      sebutan: sebutanSurvei(w) ?? 'survei ukur ulang',
      status: w.status,
      dibuka: w.startsAt,
      ditutup: w.endsAt,
      dibukaTeks: tgl(w.startsAt),
      ditutupTeks: tglJam(w.endsAt),
      versi: v?.version ?? null,
      terbitPada: v?.publishedAt ?? null,
      terbitTeks: tgl(v?.publishedAt ?? null),
    };
  }

  /** Pasangan yang dibandingkan + keadaan ukur ulang terbaru. */
  private async pasangan(companyId: string) {
    const semua = await this.semuaGelombang(companyId);
    const ukurUlang = semua.filter((w) => w.previousWaveId);
    const terbaru = ukurUlang[0] ?? null;
    const cek = async (baru: Wave) => {
      const lama = await this.waves.byId(companyId, baru.previousWaveId!).catch(() => null);
      const vBaru = baru.status === 'closed' ? await versiBerlaku(this.db, companyId, baru.id) : null;
      const vLama = lama ? await versiBerlaku(this.db, companyId, lama.id) : null;
      const keadaan: Keadaan = !lama ? 'belum_ada' : baru.status !== 'closed' ? 'dijadwalkan' : !vBaru || !vLama ? 'belum_terbit' : 'siap';
      return { baru, lama, vBaru, vLama, keadaan };
    };
    if (!terbaru) {
      const lama = semua.find((w) => w.status === 'closed') ?? semua[0] ?? null;
      return { utama: null, terbaru: null, lamaTanpaUkurUlang: lama, vLamaTanpaUkurUlang: lama ? await versiBerlaku(this.db, companyId, lama.id) : null };
    }
    const t = await cek(terbaru);
    if (t.keadaan === 'siap') return { utama: t, terbaru: t };
    for (const w of ukurUlang.slice(1)) {
      const p = await cek(w);
      if (p.keadaan === 'siap') return { utama: p, terbaru: t };
    }
    return { utama: t, terbaru: t };
  }

  // ------------------------------------------------------------------ GET hasil/perbandingan

  async baca(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const peran = ctx.role as PeranBanding;
    if (peran === 'unit_head' && !ctx.unitId) throw forbidden('Akun kepala divisi ini belum terhubung ke divisi. Hubungi admin perusahaan.');
    const tautan = peran === 'unit_head' ? { hasil: '/unit/hasil', program: '/unit/program' } : { hasil: '/hasil', program: '/program' };
    const p = await this.pasangan(companyId);
    const sekarang = new Date();

    if (!p.utama || p.utama.keadaan === 'belum_ada') {
      const lama = p.lamaTanpaUkurUlang ?? null;
      return {
        sekarang,
        peran,
        keadaan: 'belum_ada' as const,
        tersedia: false,
        kalimat: KALIMAT_PERBANDINGAN.belumAda,
        tautan,
        gelombangLama: lama ? await this.info(companyId, lama, p.vLamaTanpaUkurUlang ?? null) : null,
        gelombangBaru: null,
        tahap: [],
        berikutnya: null,
      };
    }

    const u = p.utama;
    const lama = await this.info(companyId, u.lama!, u.vLama);
    const baru = await this.info(companyId, u.baru, u.vBaru);
    const berikutnya = p.terbaru && p.terbaru.baru.id !== u.baru.id ? await this.ringkasBerikutnya(companyId, p.terbaru) : null;

    if (u.keadaan !== 'siap') {
      return {
        sekarang,
        peran,
        keadaan: u.keadaan,
        tersedia: false,
        tahapGelombang: this.tahapGelombang(u.baru),
        kalimat: this.kalimatBelum(u.keadaan, u.baru, baru.sebutan, lama.sebutan, !!u.vLama),
        tautan,
        gelombangLama: lama,
        gelombangBaru: baru,
        tahap: await this.tahap(companyId, u.baru, baru.sebutan, !!u.vBaru),
        berikutnya,
      };
    }

    const sLama = istilahPembaca(u.vLama!.snapshot as SalinanTerbit);
    const sBaru = istilahPembaca(u.vBaru!.snapshot as SalinanTerbit);
    const bLama = bagianSalinan(sLama, peran, ctx.unitId);
    const bBaru = bagianSalinan(sBaru, peran, ctx.unitId);
    const dasar = { sekarang, peran, keadaan: 'siap' as const, tersedia: true, kalimat: null, tautan, gelombangLama: lama, gelombangBaru: baru, tahap: [], berikutnya };

    const jaringan = await this.jaringan(companyId, u.lama!.id, u.baru.id);
    const petaJaringan = new Map(jaringan.map((j) => [j.kunci, j]));
    const sama = jaringan.filter((j) => j.bisaDibandingkan);
    const tidak = jaringan.filter((j) => !j.bisaDibandingkan);
    const dibandingkan = {
      jaringan,
      jaringanSama: sama.length,
      pertanyaanSama: sama.reduce((a, j) => a + j.pertanyaanSama, 0),
      pertanyaanTidak: jaringan.reduce((a, j) => a + j.pertanyaanTidak, 0),
      kalimat: !tidak.length
        ? `Kuesioner ${baru.sebutan} salinan utuh ${lama.sebutan}. Tidak ada pertanyaan yang dikecualikan.`
        : `${tidak.map((j) => j.label).join(', ')} tampil tanpa perbandingan karena pertanyaannya tidak sama dengan ${lama.sebutan}.`,
    };

    const divisiNama = peran === 'unit_head' ? (bBaru?.tampilan as { divisi?: string } | undefined)?.divisi ?? (bLama?.tampilan as { divisi?: string } | undefined)?.divisi ?? null : null;
    const terlaluKecil =
      !bLama || !bBaru || (bLama.jenis === 'divisi' && bLama.tampilan.terlaluKecil) || (bBaru.jenis === 'divisi' && bBaru.tampilan.terlaluKecil);
    if (terlaluKecil) {
      return {
        ...dasar,
        divisiAnda: divisiNama ?? (await this.namaUnit(companyId, ctx.unitId)),
        terlaluKecil: true,
        kalimatTerlaluKecil:
          'Unit terlalu kecil untuk ditampilkan. Divisi dengan kurang dari 5 orang yang mengisi digabung agar tidak bisa ditebak, di kedua gelombang, sehingga perbandingan divisi ini tidak tampil sendiri.',
        dibandingkan,
        respons: null,
        peserta: null,
        temuan: [],
        divisi: [],
        ujiPerubahan: { tersedia: false, kalimat: KALIMAT_PERBANDINGAN.ujiBelumAda },
        perOrang: { tersedia: false },
      };
    }

    // Uji perubahan (salinan /2), hanya bila dihitung dari versi gelombang lama yang sedang dibandingkan.
    const uji = ujiDariSalinan(sBaru, { waveId: u.lama!.id, version: u.vLama!.version }, peran, ctx.unitId);
    if (uji.tersedia) {
      const ulang = uji.pembaca.jaringan.filter((j) => j.status === 'dihitung_ulang').map((j) => petaJaringan.get(j.kunci)?.label ?? j.kunci);
      if (ulang.length)
        dibandingkan.kalimat = `${gabungNama(ulang)} dibandingkan hanya dari pertanyaan yang tetap sama; angka kedua gelombang dihitung ulang saat terbit.${
          tidak.length > ulang.length ? ` ${tidak.filter((j) => !ulang.includes(j.label)).map((j) => j.label).join(', ')} tampil tanpa perbandingan.` : ''
        }`;
    }
    const temuan = bandingTemuan(sLama, bLama!, sBaru, bBaru!, petaJaringan, uji);
    const divisi = bandingDivisi(bLama!, bBaru!, petaJaringan, uji);
    const respons = { lama: responsBagian(sLama, bLama!), baru: responsBagian(sBaru, bBaru!) };

    // Tanpa identitas: id, kode, dan nama lengkap pegawai tidak boleh ada di angka perbandingan.
    const pegawai = await this.db.select({ id: employees.id, kode: employees.code, nama: employees.name }).from(employees).where(eq(employees.companyId, companyId));
    const identitas = [...pegawai.map((x) => x.id), ...pegawai.map((x) => x.kode).filter((k) => k.length >= 4), ...pegawai.map((x) => x.nama).filter((n) => n.trim().includes(' ') && n.trim().length >= 5)];
    pastikanTanpaIdentitas({ temuan, divisi, respons }, identitas);

    const program = await this.programPerTemuan(companyId, u.lama!.id, temuan.map((t) => t.kode), peran, ctx.unitId);
    return {
      ...dasar,
      divisiAnda: divisiNama,
      terlaluKecil: false,
      dibandingkan,
      respons,
      peserta: await this.peserta(companyId, u.lama!.id, u.baru.id, peran === 'unit_head' ? divisiNama : null),
      temuan: temuan.map((t) => {
        const prog = program.get(t.kode) ?? [];
        // Hijau "sesuai arah program" hanya bila ada program untuk temuan ini.
        const ujiT = t.uji ? { ...t.uji, ...labelUji(t.uji.status, t.uji.searah, prog.length > 0) } : null;
        return { ...t, uji: ujiT, program: prog };
      }),
      divisi,
      ujiPerubahan: ringkasUji(uji, temuan, lama.bulan ?? lama.sebutan),
      perOrang: { tersedia: peran === 'hr_manager' },
    };
  }

  private kalimatBelum(k: Keadaan, w: Wave, nBaru: string, nLama: string, lamaTerbit: boolean): string {
    const ujung = `Perbandingan tampil setelah tim analis memeriksa dan menerbitkan hasil ${nBaru}. Anda akan menerima email saat terbit.`;
    if (k === 'dijadwalkan') {
      if (w.status === 'running') return `${nBaru} sedang dikumpulkan sampai ${tglJam(w.endsAt) ?? 'tanggal tutup'}. ${ujung}`;
      if (this.tahapGelombang(w) === 'terjadwal') return `Ukur ulang dijadwalkan ${tgl(w.startsAt)} sampai ${tgl(w.endsAt)}. ${ujung}`;
      return `Ukur ulang sedang disiapkan admin perusahaan. ${ujung}`;
    }
    if (!lamaTerbit) return `Hasil ${nLama} belum terbit, jadi belum ada yang bisa dibandingkan. Perbandingan tampil setelah hasil kedua gelombang diterbitkan tim analis.`;
    return `Pengumpulan ${nBaru} sudah ditutup ${tglJam(w.closedAt ?? w.endsAt) ?? ''}. ${ujung}`.replace('  ', ' ');
  }

  /**
   * Gelombang ukur ulang tetap berstatus draft sampai kuesioner dikunci di A5, walau jadwal E15 sudah disimpan:
   * disiapkan = belum ada jadwal; terjadwal = jadwal tersimpan, belum dibuka; berjalan; ditutup.
   */
  private tahapGelombang(w: Wave): 'disiapkan' | 'terjadwal' | 'berjalan' | 'ditutup' {
    if (w.status === 'closed') return 'ditutup';
    if (w.status === 'running') return 'berjalan';
    return w.startsAt && w.endsAt ? 'terjadwal' : 'disiapkan';
  }

  /** Tahap gelombang ukur ulang (papan E15 "Tahap gelombang 2"), menurut keadaan analisis yang sebenarnya. */
  private async tahap(companyId: string, w: Wave, n: string, terbit: boolean) {
    const tutup = w.status === 'closed';
    const jalan = w.status === 'running';
    const a = tutup ? await keadaanAnalisis(this.db, companyId, w.id) : null;
    const uji = a?.keadaan === 'selesai';
    const rentang = w.startsAt && w.endsAt ? `${tgl(w.startsAt)} sampai ${tgl(w.endsAt)}` : 'Jadwal belum disimpan';
    return [
      { label: jalan ? 'Pengumpulan berjalan' : tutup ? 'Pengumpulan ditutup' : 'Pengumpulan dijadwalkan', keterangan: rentang, status: tutup ? 'selesai' : jalan ? 'berjalan' : 'menunggu' },
      {
        label: 'Uji kualitas data otomatis',
        keterangan: !tutup ? 'Setelah pengumpulan ditutup' : uji || terbit ? 'Selesai' : a?.keadaan === 'berjalan' ? 'Sedang dianalisis' : 'Menunggu analisis tim',
        status: uji || terbit ? 'selesai' : a?.keadaan === 'berjalan' ? 'berjalan' : 'menunggu',
      },
      { label: 'Pemeriksaan tim analis', keterangan: 'Validasi temuan sebelum hasil terbit', status: terbit ? 'selesai' : tutup && uji ? 'berjalan' : 'menunggu' },
      { label: `Hasil ${n} dan perbandingan terbit`, keterangan: 'Anda menerima email', status: terbit ? 'selesai' : 'menunggu' },
    ] as { label: string; keterangan: string; status: 'selesai' | 'berjalan' | 'menunggu' }[];
  }

  private async ringkasBerikutnya(companyId: string, t: { baru: Wave; keadaan: Keadaan; vBaru: Versi | null }) {
    const i = await this.info(companyId, t.baru, t.vBaru);
    const kalimat =
      t.keadaan === 'dijadwalkan'
        ? t.baru.status === 'running'
          ? `Ukur ulang berikutnya (${i.sebutan}) sedang dikumpulkan sampai ${i.ditutupTeks}.`
          : `Ukur ulang berikutnya (${i.sebutan}) sedang disiapkan.`
        : `Ukur ulang berikutnya (${i.sebutan}) sudah ditutup dan menunggu hasil terbit.`;
    return { ...i, keadaan: t.keadaan, kalimat };
  }

  private async namaUnit(companyId: string, unitId: string | null) {
    if (!unitId) return null;
    const [u] = await this.db.select({ nama: units.name }).from(units).where(and(eq(units.id, unitId), eq(units.companyId, companyId))).limit(1);
    return u?.nama ?? null;
  }

  /** Status per jaringan dari teks kedua kuesioner (bukan dari jawaban). */
  private async jaringan(companyId: string, lamaId: string, baruId: string): Promise<StatusJaringan[]> {
    const q = await this.db
      .select({ waveId: questionnaires.waveId, items: questionnaires.items })
      .from(questionnaires)
      .where(and(eq(questionnaires.companyId, companyId), inArray(questionnaires.waveId, [lamaId, baruId])));
    const items = (id: string) => ((q.find((x) => x.waveId === id)?.items ?? []) as QuestionItem[]);
    return bandingJaringan(items(lamaId), items(baruId));
  }

  /**
   * Jumlah orang (tanpa nama): mengisi lengkap di kedua gelombang, pegawai baru (diundang di gelombang baru, tidak ada di
   * gelombang lama), dan yang keluar (ada di gelombang lama, tidak ada di gelombang baru). Kepala divisi: divisinya saja.
   */
  private async peserta(companyId: string, lamaId: string, baruId: string, divisi: string | null) {
    const [snap, resp] = await Promise.all([
      this.db
        .select({ waveId: waveEmployeeSnapshots.waveId, id: waveEmployeeSnapshots.employeeId, invited: waveEmployeeSnapshots.invited, divisi: waveEmployeeSnapshots.division })
        .from(waveEmployeeSnapshots)
        .where(and(eq(waveEmployeeSnapshots.companyId, companyId), inArray(waveEmployeeSnapshots.waveId, [lamaId, baruId]))),
      this.db
        .select({ waveId: respondents.waveId, id: respondents.employeeId, status: respondents.status })
        .from(respondents)
        .where(and(eq(respondents.companyId, companyId), inArray(respondents.waveId, [lamaId, baruId]))),
    ]);
    const dalam = (s: { divisi: string | null }) => divisi === null || s.divisi === divisi;
    const lama = new Set(snap.filter((s) => s.waveId === lamaId && s.invited && dalam(s)).map((s) => s.id));
    const semuaLama = new Set(snap.filter((s) => s.waveId === lamaId).map((s) => s.id));
    const baru = new Set(snap.filter((s) => s.waveId === baruId && s.invited && dalam(s)).map((s) => s.id));
    const semuaBaru = new Set(snap.filter((s) => s.waveId === baruId).map((s) => s.id));
    const selesai = (w: string) => new Set(resp.filter((r) => r.waveId === w && r.status === 'complete').map((r) => r.id));
    const sL = selesai(lamaId);
    const sB = selesai(baruId);
    const pegawaiBaru = [...baru].filter((id) => !semuaLama.has(id));
    return {
      keduaGelombang: [...baru].filter((id) => lama.has(id) && sL.has(id) && sB.has(id)).length,
      pegawaiBaru: pegawaiBaru.length,
      pegawaiBaruMengisi: pegawaiBaru.filter((id) => sB.has(id)).length,
      keluar: [...lama].filter((id) => !semuaBaru.has(id)).length,
    };
  }

  /**
   * Program tindak lanjut (E14) per temuan gelombang lama, tanpa draf. Penanggung jawab ditulis sebagai jabatan, status netral.
   * Kepala divisi: program divisinya dan program organisasi yang diikuti/diselenggarakan divisinya.
   */
  private async programPerTemuan(companyId: string, lamaId: string, kode: string[], peran: PeranBanding, unitId: string | null) {
    const out = new Map<string, { nama: string; penanggungJawab: string; target: string | null; status: string; statusLabel: string }[]>();
    if (!kode.length) return out;
    const f = await this.db
      .select({ id: findings.id, kode: findings.code })
      .from(findings)
      .where(and(eq(findings.companyId, companyId), eq(findings.waveId, lamaId), inArray(findings.code, kode)));
    if (!f.length) return out;
    const kodeDari = new Map(f.map((x) => [x.id, x.kode]));
    let rows = await this.db
      .select()
      .from(followUpPrograms)
      .where(and(eq(followUpPrograms.companyId, companyId), eq(followUpPrograms.waveId, lamaId), eq(followUpPrograms.isDraft, false), inArray(followUpPrograms.findingId, [...kodeDari.keys()])));
    if (peran === 'unit_head') {
      const ikut = rows.length
        ? await this.db
            .select({ programId: followUpProgramUnits.programId, status: followUpProgramUnits.status })
            .from(followUpProgramUnits)
            .where(and(eq(followUpProgramUnits.companyId, companyId), eq(followUpProgramUnits.unitId, unitId ?? ''), inArray(followUpProgramUnits.programId, rows.map((r) => r.id))))
        : [];
      const boleh = new Set(ikut.filter((x) => x.status === 'ikut' || x.status === 'penyelenggara').map((x) => x.programId));
      rows = rows.filter((r) => (r.level === 'divisi' ? r.unitId === unitId : boleh.has(r.id)));
    }
    const empIds = [...new Set(rows.map((r) => r.ownerEmployeeId).filter((x): x is string => !!x))];
    const unitIds = [...new Set(rows.map((r) => r.unitId).filter((x): x is string => !!x))];
    const [emp, un] = await Promise.all([
      empIds.length ? this.db.select({ id: employees.id, posisi: employees.position }).from(employees).where(and(eq(employees.companyId, companyId), inArray(employees.id, empIds))) : Promise.resolve([]),
      unitIds.length ? this.db.select({ id: units.id, nama: units.name }).from(units).where(and(eq(units.companyId, companyId), inArray(units.id, unitIds))) : Promise.resolve([]),
    ]);
    const posisi = new Map(emp.map((e) => [e.id, e.posisi]));
    const namaUnit = new Map(un.map((x) => [x.id, x.nama]));
    for (const r of rows) {
      const k = kodeDari.get(r.findingId!);
      if (!k) continue;
      const st = statusTampil({ status: r.status, dueDate: r.dueDate, isDraft: r.isDraft }).status;
      const pj = r.ownerEmployeeId ? (posisi.get(r.ownerEmployeeId) ?? 'Belum ditentukan') : r.level === 'divisi' && r.unitId ? `Divisi ${namaUnit.get(r.unitId) ?? ''}`.trim() : 'Belum ditentukan';
      out.set(k, [...(out.get(k) ?? []), { nama: r.name, penanggungJawab: pj, target: r.target, status: st, statusLabel: LABEL_STATUS_PROGRAM[st] }]);
    }
    return out;
  }

  // ------------------------------------------------------------------ GET hasil/perbandingan/per-orang (HR manager)

  async perOrang(ctx: UserCtx) {
    const companyId = ctx.companyId!;
    const p = await this.pasangan(companyId);
    if (!p.utama || p.utama.keadaan !== 'siap') throw new AppError(HttpStatus.CONFLICT, 'belum_tersedia', 'Perbandingan belum tersedia. Perubahan per orang tampil setelah hasil kedua gelombang terbit.');
    const u = p.utama;

    // Sesi data dengan identitas peserta (E10): lingkup dan alasan sudah ditulis; > 60 menit tanpa aktivitas → berakhir.
    const s = await this.riwayat.sesiAktif(ctx);
    if (s && Date.now() - s.lastUsedAt.getTime() > SESI_MENIT * 60_000) await this.riwayat.akhiriSesi(ctx, s.id, 'otomatis');
    const sesi = s && s.role === 'hr_manager' && Date.now() - s.lastUsedAt.getTime() <= SESI_MENIT * 60_000 ? s : null;
    if (!sesi)
      throw new AppError(
        HttpStatus.FORBIDDEN,
        'perlu_alasan',
        'Buka data dengan identitas peserta dulu: pilih lingkup dan tulis alasan. Setelah itu kembali ke halaman ini.',
      );
    await this.riwayat.sentuhSesi(ctx, sesi.id);

    const lama = u.lama!;
    const baru = u.baru;
    const runLama = u.vLama!.runId ?? (u.vLama!.snapshot as SalinanTerbit).runId;
    const runBaru = u.vBaru!.runId ?? (u.vBaru!.snapshot as SalinanTerbit).runId;
    const [pL, pB, jaringan] = await Promise.all([persetujuanHr(this.db, companyId, lama.id), persetujuanHr(this.db, companyId, baru.id), this.jaringan(companyId, lama.id, baru.id)]);
    const boleh = [...pB.boleh.keys()].filter((id) => pL.boleh.has(id));
    const sama = jaringan.filter((j) => j.bisaDibandingkan);

    const [emp, unitRows, peranRows] = await Promise.all([
      boleh.length
        ? this.db
            .select({ id: employees.id, nama: employees.name, kode: employees.code, posisi: employees.position, divisiId: employees.divisionId })
            .from(employees)
            .where(and(eq(employees.companyId, companyId), inArray(employees.id, boleh)))
        : Promise.resolve([]),
      this.db.select({ id: units.id, nama: units.name }).from(units).where(eq(units.companyId, companyId)),
      boleh.length
        ? this.db
            .select({ runId: analysisPersonRoles.runId, employeeId: analysisPersonRoles.employeeId, network: analysisPersonRoles.network, role: analysisPersonRoles.role, metrics: analysisPersonRoles.metrics })
            .from(analysisPersonRoles)
            .where(and(eq(analysisPersonRoles.companyId, companyId), inArray(analysisPersonRoles.runId, [runLama, runBaru]), inArray(analysisPersonRoles.employeeId, boleh)))
        : Promise.resolve([]),
    ]);
    const unit = new Map(unitRows.map((x) => [x.id, x.nama]));
    const dalamLingkup = emp.filter((e) => sesi.scope !== 'divisi' || e.divisiId === sesi.unitId);
    const ambil = (run: string, eid: string, net: string) => peranRows.find((r) => r.runId === run && r.employeeId === eid && r.network === net);
    const rekanLuar = (m: unknown) => {
      const x = (m as { rekanLuarDivisi?: unknown } | null)?.rekanLuarDivisi;
      return typeof x === 'number' ? x : null;
    };
    const orang = dalamLingkup
      .map((e) => {
        const perJaringan = sama
          .filter((j) => j.kunci !== KUNCI_GABUNGAN)
          .map((j) => {
            const a = ambil(runLama, e.id, j.kunci);
            const b = ambil(runBaru, e.id, j.kunci);
            const kl = (a?.role ?? 'tanpa_peran') as PeranJaringan;
            const kb = (b?.role ?? 'tanpa_peran') as PeranJaringan;
            const rl = rekanLuar(a?.metrics);
            const rb = rekanLuar(b?.metrics);
            return {
              jaringan: j.kunci,
              label: j.label,
              peranLama: LABEL_PERAN[kl],
              peranBaru: LABEL_PERAN[kb],
              berubah: kl !== kb,
              rekanLuarLama: rl,
              rekanLuarBaru: rb,
            };
          });
        return {
          id: e.id,
          nama: e.nama,
          kode: e.kode,
          posisi: e.posisi,
          divisi: e.divisiId ? (unit.get(e.divisiId) ?? '—') : 'Tanpa divisi',
          berubah: perJaringan.some((x) => x.berubah),
          jaringan: perJaringan,
        };
      })
      .sort((a, b) => a.nama.localeCompare(b.nama, 'id-ID'));

    const lingkupTeks = sesi.scope === 'divisi' && sesi.unitId ? `Divisi ${unit.get(sesi.unitId) ?? '—'}` : 'Seluruh perusahaan';
    await this.riwayat.catat(ctx, {
      jenis: 'buka',
      sesiId: sesi.id,
      waveId: baru.id,
      objek: 'perbandingan_per_orang',
      kejadian: `Membuka perubahan posisi jaringan per orang, ${sebutanSurvei(lama) ?? 'survei sebelumnya'} ke ${sebutanSurvei(baru) ?? 'survei ukur ulang'}`,
      lingkup: `${lingkupTeks} · hanya peserta yang menyetujui di kedua gelombang`,
      alasan: sesi.reason,
      jumlahOrang: orang.length,
      rincian: { Versi: `${u.vLama!.version} → ${u.vBaru!.version}`, Orang: String(orang.length) },
    });
    return {
      lingkupLabel: lingkupTeks,
      urutPeran: URUT_PERAN.map((k) => LABEL_PERAN[k]),
      disembunyikan: Math.max(0, pB.terdampak - boleh.length),
      kalimat:
        'Hanya peserta yang menyetujui akses HR manager di kedua gelombang. Pegawai baru tidak dihitung sebagai perubahan. Untuk pengembangan, bukan penilaian kinerja.',
      orang,
    };
  }
}
