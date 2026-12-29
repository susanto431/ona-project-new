/**
 * Seed skenario Gelombang 2 (fiktif, MVP-E0 "Data contoh Gelombang 2"):
 * PT Sinar Contoh setelah pengumpulan DITUTUP Selasa 19 Jan 2027 17.00 WIB.
 * - 140 diundang: 117 selesai, 6 sebagian, 17 belum mulai. Per divisi (selesai/diundang): Operasional 30/37,
 *   Produksi 31/40, Pemasaran 19/22, Teknologi Informasi 16/18, Keuangan 12/14, SDM 9/9.
 * - Pilihan rekan dibentuk ulang secara deterministik (RNG ber-seed) agar polanya sama dengan papan E4/E5/E7/E10:
 *   Produksi rapat ke dalam dan sedikit ke luar (berpotensi silo di Berbagi informasi), TI terhubung ke semua divisi,
 *   koordinasi Gudang & Logistik–Produksi bertumpu pada Dedy Saputra dan Andi Pratama, Cabang Medan jarang dimintai
 *   saran dari luar cabang, Lina Marlina di pinggiran jaringan Dukungan.
 * - Tokoh G2 (kanon §6): Yuni Astuti (HR manager, ditambahkan Jum 22 Jan 11.15 → permintaan persetujuan ke 123 peserta:
 *   101 setuju, 3 tidak setuju, 19 belum menjawab) dan Irawan Setiadi (Manajemen perusahaan).
 * - Sifat kerja divisi: 5 dari 6 divisi dikonfirmasi kepala divisi di survei; Keuangan belum (Hendra tidak mengirim survei).
 *   Isian analis untuk Keuangan sengaja TIDAK diisi agar alur E3 bisa dicoba.
 * - Hasil analisis (run, temuan, versi terbit) tidak di-seed: dibuat mesin analisis.
 *
 * Tanggal relatif: "hari ini" (bawaan tanggal WIB sekarang) ≙ Rabu 27 Jan 2027 di prototipe, jadi semua kejadian contoh
 * sudah lewat. Seed G1 dijalankan dulu dengan hari ini − 15 hari (≙ Selasa 12 Jan 2027), lalu dilanjutkan sampai ditutup.
 * Seed G1 (seedDemo) dan uji G1 tidak berubah.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as bcrypt from 'bcryptjs';
import { and, eq, inArray } from 'drizzle-orm';
import { REPO_ROOT } from '../config';
import type { Db } from './client';
import * as s from './schema';
import { DEMO_PASSWORD, seedDemo } from './seed';
import { newToken, sha256 } from '../common/crypto';
import { addDays, wibAt, wibDate } from '../common/time';
import { CONSENT_TEXT, CONSENT_VERSION, LIBRARY_ITEMS } from '../common/content';
import { seedRiwayatAksesG2 } from './seed-g2-riwayat-akses';

type Status = 'complete' | 'partial' | 'not_started';
type Jaringan = 'kolaborasi' | 'informasi' | 'dukungan';

/** Angka akhir per divisi saat ditutup (MVP-E0; rincian Produksi dari E9/E10, sisanya dibagi agar total 6 sebagian / 17 belum mulai). */
export const G2_DIVISI: Record<string, { diundang: number; selesai: number; sebagian: number; belum: number }> = {
  Operasional: { diundang: 37, selesai: 30, sebagian: 1, belum: 6 },
  Produksi: { diundang: 40, selesai: 31, sebagian: 2, belum: 7 },
  Pemasaran: { diundang: 22, selesai: 19, sebagian: 1, belum: 2 },
  'Teknologi Informasi': { diundang: 18, selesai: 16, sebagian: 1, belum: 1 },
  Keuangan: { diundang: 14, selesai: 12, sebagian: 1, belum: 1 },
  SDM: { diundang: 9, selesai: 9, sebagian: 0, belum: 0 },
};

/** Tokoh yang tampil di papan E4/E7/E10 dan harus selesai mengisi (peran jaringannya digambar di papan). */
const WAJIB_SELESAI = ['SC-0220', 'SC-0218', 'SC-0511', 'SC-0104', 'SC-0318', 'SC-0102', 'SC-0305', 'SC-0306', 'SC-0217'];
/** Hendra Gunawan berhenti di 4 dari 6 bagian dan tidak mengirim survei (E0, E3). */
const TETAP_SEBAGIAN = ['SC-0105'];

const ALASAN_HR = 'Merancang program pengembangan dan pendampingan pegawai berdasarkan hasil survei.';

function buatRng(seed: number) {
  let st = seed;
  const rnd = () => {
    st |= 0;
    st = (st + 0x6d2b79f5) | 0;
    let t = Math.imul(st ^ (st >>> 15), 1 | st);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const ri = (n: number) => Math.floor(rnd() * n);
  const shuffle = <T>(a: T[]): T[] => {
    const b = [...a];
    for (let i = b.length - 1; i > 0; i--) {
      const j = ri(i + 1);
      [b[i], b[j]] = [b[j], b[i]];
    }
    return b;
  };
  /** Pilih satu dari daftar berbobot. */
  const pilih = <T>(xs: T[], w: (x: T) => number): T | undefined => {
    const ws = xs.map(w);
    const tot = ws.reduce((a, b) => a + b, 0);
    if (!(tot > 0)) return undefined;
    let r = rnd() * tot;
    for (let i = 0; i < xs.length; i++) if ((r -= ws[i]) <= 0) return xs[i];
    return xs[xs.length - 1];
  };
  return { rnd, ri, shuffle, pilih };
}

type Peg = { id: string; code: string; name: string; div: string; dept: string; branch: string; isHead: boolean };

/** Peluang memilih rekan di divisi sendiri, per jaringan. */
const P_DALAM: Record<Jaringan, Record<string, number>> = {
  kolaborasi: { Operasional: 0.62, Produksi: 0.76, Pemasaran: 0.6, 'Teknologi Informasi': 0.42, Keuangan: 0.55, SDM: 0.5 },
  informasi: { Operasional: 0.55, Produksi: 0.88, Pemasaran: 0.52, 'Teknologi Informasi': 0.4, Keuangan: 0.45, SDM: 0.4 },
  dukungan: { Operasional: 0.6, Produksi: 0.88, Pemasaran: 0.56, 'Teknologi Informasi': 0.48, Keuangan: 0.52, SDM: 0.48 },
};
/** Pengali bobot divisi tujuan untuk pilihan ke luar divisi (selain ukuran divisi). */
const BOBOT_LUAR: Record<Jaringan, Record<string, number>> = {
  kolaborasi: { 'Teknologi Informasi': 1.6, Produksi: 0.8 },
  informasi: { 'Teknologi Informasi': 4.2, Produksi: 0.5 },
  dukungan: { 'Teknologi Informasi': 1.3, Produksi: 0.6 },
};
/** Popularitas tokoh per jaringan (pengali bobot sebagai rekan yang dipilih). */
const POPULER: Record<string, Partial<Record<Jaringan, number>>> = {
  'SC-0104': { kolaborasi: 2.5, informasi: 3.5, dukungan: 3 }, // Dewi Lestari: penghubung sentral di ketiga jaringan
  'SC-0102': { kolaborasi: 2, informasi: 2.5, dukungan: 2 }, // Siti Rahmawati: penghubung sentral di Berbagi informasi
  'SC-0511': { kolaborasi: 1.3, informasi: 2.8, dukungan: 1 }, // Agus Setiawan: perantara informasi
  'SC-0220': { kolaborasi: 3, informasi: 2 }, // Dedy Saputra: penjembatan batas Gudang & Logistik–Produksi
  'SC-0218': { kolaborasi: 2.5, informasi: 1.6 }, // Andi Pratama: penjembatan batas
  'SC-0318': { kolaborasi: 0.8, informasi: 0.7, dukungan: 0.1 }, // Lina Marlina: pinggiran di Dukungan dan saran
};

/**
 * Seed G2 ke database yang SUDAH dimigrasi dan masih kosong. Mengembalikan id G1 ditambah id tokoh G2.
 * `hariIni` = tanggal WIB yang dianggap Rabu 27 Jan 2027 (bawaan: hari ini).
 */
export async function seedG2(db: Db, opts: { writeFile?: boolean; quiet?: boolean; hariIni?: string } = {}) {
  const H = opts.hariIni ?? wibDate(new Date());
  const jan = (d: number) => addDays(H, d - 27); // tanggal Januari 2027 di prototipe → tanggal relatif
  const des30 = addDays(H, -28);
  const ids = await seedDemo(db, { quiet: true, hariIni: jan(12) });
  const { rnd, ri, shuffle, pilih } = buatRng(20270119);
  const sinarId = ids.sinarId;
  const waveId = ids.waveId;

  // ---------- Data induk ----------
  const unitRows = await db.select().from(s.units).where(eq(s.units.companyId, sinarId));
  const unitName = new Map(unitRows.map((u) => [u.id, u.name]));
  const divId = new Map(unitRows.filter((u) => u.kind === 'division').map((u) => [u.name, u.id]));
  const headIds = new Set(unitRows.map((u) => u.headEmployeeId).filter(Boolean));
  const empRows = await db.select().from(s.employees).where(eq(s.employees.companyId, sinarId));

  // Yuni Astuti (SC-0108, kanon §6) menggantikan satu pegawai SDM hasil acak, supaya jumlah pegawai dan angka SDM tetap.
  const respRows0 = await db.select().from(s.respondents).where(eq(s.respondents.waveId, waveId));
  const kanalOf = new Map(respRows0.map((r) => [r.employeeId, r.channel]));
  const yuniEmp = empRows
    .filter((e) => divId.get('SDM') === e.divisionId && /^SC-07/.test(e.code) && kanalOf.get(e.id) === 'email')
    .sort((a, b) => a.code.localeCompare(b.code))[0];
  const yuniEmail = 'yuni@sinarcontoh.example';
  await db
    .update(s.employees)
    .set({ code: 'SC-0108', name: 'Yuni Astuti', position: 'Manajer Pengembangan SDM', level: 'Manajer', branch: 'Jakarta', email: yuniEmail })
    .where(eq(s.employees.id, yuniEmp.id));
  await db
    .update(s.waveEmployeeSnapshots)
    .set({ code: 'SC-0108', name: 'Yuni Astuti', position: 'Manajer Pengembangan SDM', level: 'Manajer', branch: 'Jakarta' })
    .where(and(eq(s.waveEmployeeSnapshots.waveId, waveId), eq(s.waveEmployeeSnapshots.employeeId, yuniEmp.id)));
  Object.assign(yuniEmp, { code: 'SC-0108', name: 'Yuni Astuti', branch: 'Jakarta' });

  const peg: Peg[] = empRows.map((e) => ({
    id: e.id,
    code: e.code,
    name: e.name,
    div: unitName.get(e.divisionId!)!,
    dept: unitName.get(e.departmentId!)!,
    branch: e.branch ?? 'Jakarta',
    isHead: headIds.has(e.id),
  }));
  const byId = new Map(peg.map((p) => [p.id, p]));
  const byCode = new Map(peg.map((p) => [p.code, p]));

  // ---------- Status akhir saat ditutup ----------
  const respRows = await db.select().from(s.respondents).where(eq(s.respondents.waveId, waveId));
  const akhir = new Map<string, Status>(); // respondentId → status
  for (const [div, target] of Object.entries(G2_DIVISI)) {
    const rs = respRows.filter((r) => byId.get(r.employeeId)!.div === div);
    if (rs.length !== target.diundang) throw new Error(`Diundang ${div}: ${rs.length} ≠ ${target.diundang}`);
    const code = (r: (typeof rs)[number]) => byId.get(r.employeeId)!.code;
    const tetapSebagian = rs.filter((r) => TETAP_SEBAGIAN.includes(code(r)));
    const bebas = (st: Status) => rs.filter((r) => r.status === st && !WAJIB_SELESAI.includes(code(r)) && !TETAP_SEBAGIAN.includes(code(r)));
    // Monoton dari G1: yang sudah selesai tetap selesai; sebagian/belum mulai sebagian tetap, sisanya selesai.
    const sebagian = [...tetapSebagian, ...shuffle(bebas('partial')).slice(0, target.sebagian - tetapSebagian.length)];
    const belum = shuffle(bebas('not_started')).slice(0, target.belum);
    for (const r of rs) akhir.set(r.id, sebagian.includes(r) ? 'partial' : belum.includes(r) ? 'not_started' : 'complete');
    const n = (st: Status) => rs.filter((r) => akhir.get(r.id) === st).length;
    if (n('complete') !== target.selesai || n('partial') !== target.sebagian || n('not_started') !== target.belum) {
      throw new Error(`Angka akhir ${div} tidak cocok: ${n('complete')}/${n('partial')}/${n('not_started')}`);
    }
  }
  const consentHash = sha256(CONSENT_TEXT.join('\n'));
  const dedi = byCode.get('SC-0217')!;
  for (const r of respRows) {
    const st = akhir.get(r.id)!;
    if (st === r.status) continue;
    // Berubah dari sebagian/belum mulai → selesai, antara 13 dan 19 Jan (Dedi: 12 Jan 10.41, sesudah akses dikirim ulang 10.12).
    const mulai =
      r.startedAt ??
      (r.employeeId === dedi.id ? wibAt(jan(12), '10:41') : wibAt(jan(13 + ri(7)), `${String(8 + ri(8)).padStart(2, '0')}:${String(ri(60)).padStart(2, '0')}`));
    // Yang sudah mulai di G1 mengirim antara 13 dan 19 Jan; yang baru mulai mengirim 10–30 menit setelah mulai.
    const kirimLanjut = wibAt(jan(13 + ri(7)), `${String(8 + ri(8)).padStart(2, '0')}:${String(ri(60)).padStart(2, '0')}`);
    const kirim = r.startedAt ? kirimLanjut : new Date(mulai.getTime() + (10 + ri(20)) * 60_000);
    await db
      .update(s.respondents)
      .set({ status: 'complete', stepsDone: 6, startedAt: mulai, submittedAt: r.employeeId === dedi.id ? wibAt(jan(12), '10:58') : kirim, lastOpenedAt: mulai })
      .where(eq(s.respondents.id, r.id));
    if (!r.startedAt) {
      await db.insert(s.consents).values({ companyId: sinarId, respondentId: r.id, documentVersion: CONSENT_VERSION, textHash: consentHash, agreed: true, researchOptIn: rnd() < 0.7, createdAt: mulai });
    }
  }
  // Skenario Dedi (kanon §8): nomor WhatsApp diperbaiki dan akses dikirim ulang 12 Jan 10.12.
  await db.update(s.employees).set({ whatsapp: '0812-3456-4417' }).where(eq(s.employees.id, dedi.id));
  await db.update(s.respondents).set({ accessReissuedAt: wibAt(jan(12), '10:12') }).where(and(eq(s.respondents.waveId, waveId), eq(s.respondents.employeeId, dedi.id)));

  // ---------- Gelombang ditutup ----------
  const tutup = wibAt(jan(19), '17:00');
  await db.update(s.waves).set({ status: 'closed', endsAt: tutup, closedAt: tutup, lastReminderRunAt: wibAt(jan(19), '09:00') }).where(eq(s.waves.id, waveId));
  const progres: [number, number][] = [[13, 101], [14, 104], [15, 107], [16, 109], [17, 110], [18, 113], [19, 117]];
  for (const [d, c] of progres) await db.insert(s.waveDailyProgress).values({ companyId: sinarId, waveId, day: jan(d), invited: 140, complete: c });
  for (const [div, t] of Object.entries(G2_DIVISI)) {
    const [awal] = await db
      .select()
      .from(s.unitDailySnapshots)
      .where(and(eq(s.unitDailySnapshots.waveId, waveId), eq(s.unitDailySnapshots.unitId, divId.get(div)!), eq(s.unitDailySnapshots.day, jan(11))));
    const c0 = awal?.complete ?? 0;
    for (let i = 1; i <= 8; i++) {
      const c = Math.round(c0 + ((t.selesai - c0) * i) / 8);
      await db.insert(s.unitDailySnapshots).values({ companyId: sinarId, waveId, unitId: divId.get(div)!, day: jan(11 + i), invited: t.diundang, complete: c, percent: Math.round((c * 100) / t.diundang) });
    }
  }

  // ---------- Pilihan rekan (dibentuk ulang untuk semua responden) ----------
  const respIds = respRows.map((r) => r.id);
  await db.delete(s.picks).where(inArray(s.picks.respondentId, respIds));
  await db.delete(s.answerItems).where(inArray(s.answerItems.respondentId, respIds));
  await db.delete(s.answerValues).where(inArray(s.answerValues.respondentId, respIds));
  const [q] = await db.select().from(s.questionnaires).where(eq(s.questionnaires.waveId, waveId));

  // Pinggiran acak per orang per jaringan (agar sebutan tidak merata; Gini ≈ 0,4).
  const acak = new Map<string, number>();
  for (const p of peg) for (const n of ['kolaborasi', 'informasi', 'dukungan']) acak.set(`${p.code}:${n}`, Math.exp((rnd() + rnd() + rnd() - 1.5) * 0.9));
  const hubTI = peg.filter((p) => p.div === 'Teknologi Informasi' && /^SC-05[1-9]/.test(p.code) && p.code !== 'SC-0511').sort((a, b) => a.code.localeCompare(b.code))[0];
  const bobotOrang = (c: Peg, n: Jaringan, pemilih: Peg) => {
    let w = acak.get(`${c.code}:${n}`)! * (c.isHead ? 1.8 : 1) * (POPULER[c.code]?.[n] ?? 1);
    if (hubTI && c.code === hubTI.code && n === 'informasi') w *= 2.5; // orang ketiga pusat informasi TI (T4: 3 orang menerima 61%)
    if (n === 'dukungan' && c.branch === 'Medan' && pemilih.branch !== 'Medan') w *= 0.3; // T3: Medan jarang dimintai saran dari luar cabang
    if (c.dept === pemilih.dept) w *= 1.5;
    return w;
  };
  const jembatan = new Set(['SC-0220', 'SC-0218']);
  const gudang = (p: Peg) => p.div === 'Operasional' && p.dept === 'Gudang & Logistik';

  function rekan(p: Peg, n: Jaringan, m: number): Peg[] {
    const dipilih = new Set<string>([p.code]);
    const hasil: Peg[] = [];
    let pDalam = P_DALAM[n][p.div] ?? 0.6;
    if (n === 'kolaborasi' && jembatan.has(p.code)) pDalam = 0.45;
    for (let coba = 0; hasil.length < m && coba < 300; coba++) {
      let kolam: Peg[];
      if (rnd() < pDalam) {
        kolam = peg.filter((c) => c.div === p.div);
      } else {
        const divLain = Object.keys(G2_DIVISI).filter((d) => d !== p.div);
        let tujuan = pilih(divLain, (d) => G2_DIVISI[d].diundang * (BOBOT_LUAR[n][d] ?? 1) * (n === 'kolaborasi' && p.div === 'Produksi' && d === 'Operasional' ? 2.5 : 1))!;
        // T2: koordinasi Gudang & Logistik–Produksi (Kolaborasi) lewat Dedy dan Andi.
        if (n === 'kolaborasi' && jembatan.has(p.code) && rnd() < 0.8) tujuan = 'Produksi';
        if (n === 'kolaborasi' && gudang(p) && !jembatan.has(p.code) && tujuan === 'Produksi' && rnd() < 0.85) continue;
        kolam = peg.filter((c) => c.div === tujuan);
        if (n === 'kolaborasi' && p.div === 'Produksi' && tujuan === 'Operasional') {
          const sisaJembatan = [...jembatan].filter((k) => !dipilih.has(k));
          if (sisaJembatan.length && rnd() < 0.71) kolam = sisaJembatan.map((k) => byCode.get(k)!);
          else kolam = kolam.filter((c) => !jembatan.has(c.code) && (!gudang(c) || rnd() < 0.3));
        }
      }
      const c = pilih(kolam.filter((x) => !dipilih.has(x.code)), (x) => bobotOrang(x, n, p));
      if (!c) continue;
      dipilih.add(c.code);
      hasil.push(c);
    }
    return hasil;
  }

  // Uji 3 (E2): 5 responden memilih 10 rekan di ≥ 3 pertanyaan; 2 responden "Tidak ada yang sesuai" di ≥ 4 pertanyaan.
  const selesaiAcak = shuffle(respRows.filter((r) => akhir.get(r.id) === 'complete' && !WAJIB_SELESAI.includes(byId.get(r.employeeId)!.code)));
  const maks: string[] = [];
  for (const r of selesaiAcak) {
    if (maks.length < 5 && !maks.some((x) => byId.get(respRows.find((y) => y.id === x)!.employeeId)!.div === byId.get(r.employeeId)!.div)) maks.push(r.id);
  }
  const kosong = selesaiAcak.filter((r) => !maks.includes(r.id)).slice(0, 2).map((r) => r.id);

  const UKURAN: Record<Jaringan, () => number> = { kolaborasi: () => 6 + ri(6), informasi: () => 4 + ri(7), dukungan: () => 3 + ri(6) };
  const butirJaringan: Record<Jaringan, [string, string]> = { kolaborasi: ['KOL-1', 'KOL-2'], informasi: ['INF-1', 'INF-2'], dukungan: ['DUK-1', 'DUK-2'] };
  const pickRows: (typeof s.picks.$inferInsert)[] = [];
  const itemRows: (typeof s.answerItems.$inferInsert)[] = [];
  for (const r of respRows) {
    const st = akhir.get(r.id)!;
    if (st === 'not_started') continue;
    const p = byId.get(r.employeeId)!;
    const [rr] = await db.select({ startedAt: s.respondents.startedAt, stepsDone: s.respondents.stepsDone }).from(s.respondents).where(eq(s.respondents.id, r.id));
    const langkah = st === 'complete' ? 6 : rr.stepsDone;
    const waktu = rr.startedAt!;
    const perButir = new Map<string, Peg[] | 'none'>();
    for (const n of ['kolaborasi', 'informasi', 'dukungan'] as Jaringan[]) {
      const [a, b] = butirJaringan[n];
      if (kosong.includes(r.id) && n !== 'kolaborasi') {
        perButir.set(a, 'none');
        perButir.set(b, 'none');
        continue;
      }
      if (maks.includes(r.id) && n !== 'dukungan') {
        // 10 rekan di KOL-1, KOL-2, INF-1 (dan INF-2 sebagian besar).
        const u = rekan(p, n, 13);
        perButir.set(a, u.slice(0, 10));
        perButir.set(b, n === 'kolaborasi' ? u.slice(3, 13) : u.slice(5, 11));
        continue;
      }
      const u = rekan(p, n, UKURAN[n]());
      const A: Peg[] = [];
      const B: Peg[] = [];
      for (const c of u) {
        const x = rnd();
        if (x < 0.3) A.push(c), B.push(c);
        else if (x < 0.65) A.push(c);
        else B.push(c);
      }
      if (!A.length && u.length) A.push(u[0]);
      if (!B.length && u.length) B.push(u[u.length - 1]);
      perButir.set(a, rnd() < 0.04 ? 'none' : A.slice(0, 10));
      perButir.set(b, rnd() < 0.04 ? 'none' : B.slice(0, 10));
    }
    LIBRARY_ITEMS.forEach((item, i) => {
      const v = perButir.get(item.code)!;
      const dijawab = i < langkah;
      const status = !dijawab ? 'unanswered' : v === 'none' || v.length === 0 ? 'none' : 'picked';
      itemRows.push({ companyId: sinarId, respondentId: r.id, itemCode: item.code, status, updatedAt: waktu });
      if (status === 'picked') {
        (v as Peg[]).forEach((c, k) =>
          pickRows.push({ companyId: sinarId, respondentId: r.id, questionnaireId: q.id, itemCode: item.code, peerEmployeeId: c.id, shownOrder: k, createdAt: waktu }),
        );
      }
    });
  }
  for (let i = 0; i < pickRows.length; i += 500) await db.insert(s.picks).values(pickRows.slice(i, i + 500));
  for (let i = 0; i < itemRows.length; i += 500) await db.insert(s.answerItems).values(itemRows.slice(i, i + 500));

  // ---------- Sifat kerja divisi (A2 → B4e) ----------
  const [rina] = await db.select().from(s.users).where(eq(s.users.email, 'rina@sinarcontoh.example'));
  const pengguna = await db.select().from(s.users);
  const userByEmail = new Map(pengguna.map((u) => [u.email, u.id]));
  const sifat: [string, s.SifatKerja, s.SifatKerja | null, string, string | null, string | null][] = [
    // divisi, isian admin, jawaban kepala divisi, email kepala, waktu jawab (tgl Jan|jam), alasan
    ['Operasional', 'saling', 'saling', 'budi@sinarcontoh.example', '6|14:21', null],
    ['Produksi', 'saling', 'saling', 'siti@sinarcontoh.example', '7|10:05', null],
    ['Pemasaran', 'saling', 'saling', 'andreas@sinarcontoh.example', '8|09:40', null],
    ['Teknologi Informasi', 'melayani', 'melayani', 'dewi@sinarcontoh.example', '8|11:15', null],
    ['SDM', 'melayani', 'saling', 'maya@sinarcontoh.example', '8|15:30', 'Program SDM disusun bersama kepala divisi lain, bukan hanya melayani permintaan.'],
    ['Keuangan', 'tidak_tahu', null, 'hendra@sinarcontoh.example', null, null],
  ];
  for (const [div, admin, kepala, email, kapan, alasan] of sifat) {
    const unit = unitRows.find((u) => u.name === div && u.kind === 'division')!;
    const [d, jam] = kapan?.split('|') ?? [];
    await db.insert(s.unitWorkNatures).values({
      companyId: sinarId, waveId, unitId: unit.id,
      adminValue: admin, adminSetBy: rina.id, adminSetAt: wibAt(des30, '10:30'),
      headDecision: kepala ? (kepala === admin ? 'sesuai' : 'koreksi') : null,
      headValue: kepala, headReason: alasan, headEmployeeId: kepala ? unit.headEmployeeId : null,
      headUserId: kepala ? userByEmail.get(email) ?? null : null,
      headAnsweredAt: kapan ? wibAt(jan(Number(d)), jam) : null,
      headRemindedAt: kepala ? null : wibAt(jan(11), '18:00'),
      updatedAt: kapan ? wibAt(jan(Number(d)), jam) : wibAt(jan(11), '18:00'),
    });
  }

  // ---------- Tokoh G2: Irawan Setiadi (manajemen) dan Yuni Astuti (HR manager) ----------
  const pw = await bcrypt.hash(DEMO_PASSWORD, 12);
  const [irawan] = await db
    .insert(s.users)
    .values({ email: 'irawan@sinarcontoh.example', name: 'Irawan Setiadi', passwordHash: pw, termsAcceptedVersion: CONSENT_VERSION, termsAcceptedAt: wibAt(jan(25), '10:20'), dataProcessingAcceptedAt: wibAt(jan(25), '10:20'), createdAt: wibAt(des30, '11:00') })
    .returning();
  await db.insert(s.userRoles).values({
    userId: irawan.id, companyId: sinarId, role: 'management', invitedAt: wibAt(des30, '11:00'), acceptedAt: wibAt(jan(25), '10:20'), createdBy: rina.id, createdAt: wibAt(des30, '11:00'),
  });
  const [yuni] = await db
    .insert(s.users)
    .values({ email: yuniEmail, name: 'Yuni Astuti', passwordHash: pw, termsAcceptedVersion: CONSENT_VERSION, termsAcceptedAt: wibAt(jan(22), '13:05'), dataProcessingAcceptedAt: wibAt(jan(22), '13:05'), createdAt: wibAt(jan(22), '11:15') })
    .returning();
  const [yuniRole] = await db
    .insert(s.userRoles)
    .values({ userId: yuni.id, companyId: sinarId, role: 'hr_manager', employeeId: yuniEmp.id, invitedAt: wibAt(jan(22), '11:15'), acceptedAt: wibAt(jan(22), '13:05'), createdBy: rina.id, createdAt: wibAt(jan(22), '11:15') })
    .returning();

  // US-64: HR manager pertama ditambahkan sesudah ditutup → persetujuan 123 peserta (selesai + sebagian).
  const [req] = await db
    .insert(s.accessRequests)
    .values({ companyId: sinarId, waveId, role: 'hr_manager', userRoleId: yuniRole.id, reason: ALASAN_HR, createdBy: rina.id, createdAt: wibAt(jan(22), '11:15') })
    .returning();
  const terdampak = respRows.filter((r) => akhir.get(r.id) !== 'not_started');
  const produksi = (r: (typeof respRows)[number]) => byId.get(r.employeeId)!.div === 'Produksi';
  const wajibSetuju = (r: (typeof respRows)[number]) => [...WAJIB_SELESAI, 'SC-0108'].includes(byId.get(r.employeeId)!.code);
  const keputusan = new Map<string, 'setuju' | 'tolak' | null>();
  // Produksi 27 dari 33 setuju (E10); total 101 setuju, 3 tidak setuju, 19 belum menjawab (E0).
  const bagikan = (rs: typeof respRows, setuju: number, tolak: number) => {
    const wajib = rs.filter(wajibSetuju);
    const lain = shuffle(rs.filter((r) => !wajibSetuju(r)));
    wajib.forEach((r) => keputusan.set(r.id, 'setuju'));
    lain.forEach((r, i) => keputusan.set(r.id, i < setuju - wajib.length ? 'setuju' : i < setuju - wajib.length + tolak ? 'tolak' : null));
  };
  bagikan(terdampak.filter(produksi), 27, 1);
  bagikan(terdampak.filter((r) => !produksi(r)), 74, 2);
  for (const r of terdampak) {
    const d = keputusan.get(r.id) ?? null;
    const menit = 20 + ri(60 * 24 * 4.9); // 22 Jan 11.35 … 27 Jan 09.xx
    await db.insert(s.accessApprovals).values({
      companyId: sinarId, requestId: req.id, respondentId: r.id, tokenHash: sha256(newToken()),
      decision: d, decidedAt: d ? new Date(wibAt(jan(22), '11:15').getTime() + menit * 60_000) : null, createdAt: wibAt(jan(22), '11:15'),
    });
  }

  await db.insert(s.auditLogs).values([
    { companyId: sinarId, actorLabel: 'Sistem', action: 'tutup_pengumpulan_otomatis', objectType: 'wave', objectId: waveId, createdAt: tutup },
    { companyId: sinarId, actorUserId: rina.id, actorLabel: 'Rina Wulandari', action: 'undang_pengguna', objectType: 'user_role', objectId: yuniRole.id, newValue: { peran: 'HR manager', email: yuniEmail }, createdAt: wibAt(jan(22), '11:15') },
    { companyId: sinarId, actorUserId: rina.id, actorLabel: 'Rina Wulandari', action: 'ajukan_perubahan_akses', objectType: 'access_request', objectId: req.id, newValue: { peran: 'HR manager', alasan: ALASAN_HR, peserta: terdampak.length }, createdAt: wibAt(jan(22), '11:15') },
  ]);

  // E12: riwayat akses data dengan identitas peserta (kanon §12.1).
  await seedRiwayatAksesG2(db, { sinarId, waveId, yuniUserId: yuni.id, jan });

  // ---------- Berkas bantu lokal ----------
  const out = [
    'Skenario Gelombang 2 (G2): pengumpulan PT Sinar Contoh DITUTUP Selasa 19 Jan 2027 17.00 WIB',
    `Hari ini di data contoh ≙ Rabu 27 Jan 2027 (${H}). 140 diundang: 117 selesai, 6 sebagian, 17 belum mulai.`,
    '',
    'Akun G2 (kata sandi sama):',
    `Manajemen perusahaan (Irawan Setiadi): irawan@sinarcontoh.example`,
    `HR manager (Yuni Astuti, verifikasi dua langkah): ${yuniEmail}`,
    '',
    '---- Akun G1 ----',
    ids.akunDemo,
  ].join('\n');
  if (opts.writeFile) {
    const dir = path.join(REPO_ROOT, '.data');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'akun-demo.txt'), out);
  }
  if (!opts.quiet) console.log(out);
  return { ...ids, irawanUserId: irawan.id, yuniUserId: yuni.id, yuniEmployeeId: yuniEmp.id, accessRequestId: req.id, hariIni: H };
}
