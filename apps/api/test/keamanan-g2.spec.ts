/**
 * Uji keamanan adversarial Gelombang 2 (penguji keamanan dan akses).
 * Satu aplikasi skenario g2 dipakai bersama; versi terbit disiapkan lewat alur API tim analis dengan
 * "Ukuran kelompok minimal" 10 supaya penggabungan kelompok kecil (SDM, 9 responden) ikut teruji.
 *
 * Yang dibuktikan:
 *  A. Setiap handler G2 menyatakan hak akses; @PerluVerifikasiBaru tepat pada endpoint data dengan identitas.
 *  B. Matriks peran: peran yang tidak berhak → 403, tanpa masuk → 401.
 *  C. Verifikasi ulang 60 menit benar-benar dipakai.
 *  D. Validasi Zod dan galat tanpa stack; masukan berbentuk injeksi SQL ditolak/aman.
 *  E. Unggahan triangulasi: batas 4 MB, jenis berkas, nama berkas/path traversal, isi berisi identitas terenkripsi.
 *  F. Data dengan identitas (HR), catatan tindak lanjut terenkripsi (AES-256-GCM, IV unik, tanpa plaintext di log).
 *  G. Batas divisi kepala divisi; IDOR dalam perusahaan.
 *  H. Pengingat tidak bisa dipakai untuk membanjiri email.
 *  I. Riwayat akses append-only, tercatat, CSV aman dari formula injection, tanpa isi data untuk admin.
 *  J. Kebocoran identitas ke manajemen/kepala divisi/HR (agregat)/admin, termasuk PDF; kelompok kecil digabung.
 *  K. Batas perusahaan (IDOR lintas perusahaan, companyId di query/body diabaikan).
 */
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { inflateSync } from 'node:zlib';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { testApp, type TestApp } from './helpers';
import {
  accessApprovals, accessRequests, auditLogs, employees, followUpUpdates, identityAccessEvents, individualFollowUps, outbox, remeasureReminders, respondents,
  sessions, triangulationFiles, triangulationLinks, findings, unitWorkNatures, units, userRoles, users,
} from '../src/db/schema';
import { ACCESS_KEY, VERIFIKASI_BARU_KEY, type Access } from '../src/common/auth/decorators';
import { MFA_ROLES, type Role } from '../src/common/auth/context';
import { enkripsiCatatan, dekripsiCatatan } from '../src/modules/tindak-lanjut/enkripsi';
import { AnalisisController } from '../src/modules/analisis/analisis.controller';
import { HasilTerbitController } from '../src/modules/analisis/hasil-terbit.controller';
import { TriangulasiController } from '../src/modules/analisis/triangulasi/triangulasi.controller';
import { ParameterController } from '../src/modules/parameter/parameter.controller';
import { UkurUlangController } from '../src/modules/ukur-ulang/ukur-ulang.controller';
import { IdentitasController } from '../src/modules/identitas/identitas.controller';
import { DataIdentitasController } from '../src/modules/data-identitas/data-identitas.controller';
import { TindakLanjutController } from '../src/modules/tindak-lanjut/tindak-lanjut.controller';
import { HasilController } from '../src/modules/hasil/hasil.controller';
import { SifatKerjaAdminController, SifatKerjaRespondenController, SifatKerjaUnitController } from '../src/modules/sifat-kerja/sifat-kerja.controller';
import { addDays, wibDate } from '../src/common/time';

type Agent = Awaited<ReturnType<TestApp['login']>>;
type Metode = 'get' | 'post' | 'put' | 'patch' | 'delete';

const U = '00000000-0000-4000-8000-000000000000';
const CATATAN = 'Sudah dicek dengan wawancara kepala divisi.';
const RAHASIA_RENCANA = 'Mentoring rahasia XQ-7781 bersama kepala divisi setiap Kamis.';
const RAHASIA_KEMAJUAN = 'Kemajuan rahasia ZP-4402: sesi kedua selesai.';
const ALASAN_FORMULA = '=HYPERLINK("http://contoh.invalid","klik") mentoring Divisi Produksi';

/** Masuk + verifikasi dua langkah dianggap sudah + syarat disetujui + pilih peran. */
async function masuk(t: TestApp, email: string, role: Role, companyId = t.ids.sinarId): Promise<{ a: Agent; userId: string }> {
  const a = await t.login(email);
  const [u] = await t.db.select().from(users).where(eq(users.email, email));
  await t.db.update(sessions).set({ mfaPassed: true }).where(eq(sessions.userId, u.id));
  if (!u.termsAcceptedAt) await t.db.update(users).set({ termsAcceptedAt: new Date(), termsAcceptedVersion: 'v1.0 · 23 Des 2026' }).where(eq(users.id, u.id));
  await a.post('/api/auth/select').send({ companyId, role }).expect(200);
  return { a, userId: u.id };
}
/** Izin data dengan identitas di sesi (setara kode email benar `menitLalu` menit yang lalu). null = cabut. */
async function izinIdentitas(t: TestApp, userId: string, menitLalu: number | null = 0) {
  const at = menitLalu === null ? null : new Date(Date.now() - menitLalu * 60_000);
  await t.db.update(sessions).set({ identityVerifiedAt: at, identityUsedAt: at }).where(eq(sessions.userId, userId));
}
const kirim = (a: Agent, m: Metode, p: string, body?: unknown) => {
  const r = a[m](p);
  return body === undefined ? r : r.send(body as object);
};
const tanpaStack = (body: unknown) => {
  const s = JSON.stringify(body ?? {});
  expect(s).not.toMatch(/"stack"|\bat [A-Za-z0-9_.<>]+ \(|\.ts:\d+|node_modules|\/src\//);
};

function teksPdf(bytes: Buffer): string {
  const raw = bytes.toString('latin1');
  const out: string[] = [];
  const re = /(?<!end)stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    const awal = m.index + m[0].length;
    const akhir = raw.indexOf('endstream', awal);
    if (akhir < 0) break;
    const isi = bytes.subarray(awal, akhir);
    let teks: string;
    try {
      teks = inflateSync(isi).toString('latin1');
    } catch {
      teks = isi.toString('latin1');
    }
    for (const h of teks.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) out.push(Buffer.from(h[1], 'hex').toString('latin1'));
    re.lastIndex = akhir + 'endstream'.length;
  }
  return out.join('\n');
}
const biner = (r: ReturnType<Agent['get']>) =>
  r.buffer(true).parse((res, cb) => {
    const parts: Buffer[] = [];
    res.on('data', (c: Buffer) => parts.push(c));
    res.on('end', () => cb(null, Buffer.concat(parts)));
  });

// ------------------------------------------------------------------------------------------------ A. deklarasi

const CONTROLLERS = [
  AnalisisController, HasilTerbitController, TriangulasiController, ParameterController, UkurUlangController, IdentitasController, DataIdentitasController,
  TindakLanjutController, HasilController, SifatKerjaAdminController, SifatKerjaUnitController, SifatKerjaRespondenController,
] as const;

/** Endpoint yang membuka data dengan identitas peserta → wajib @PerluVerifikasiBaru (keputusan PO 29 Des 2026). */
const WAJIB_VERIFIKASI = [
  'HasilTerbitController.bukaPeta', 'HasilTerbitController.petaJaringan', 'HasilTerbitController.orangKunci',
  'TriangulasiController.isiIdentitas',
  'DataIdentitasController.buka', 'DataIdentitasController.peserta', 'DataIdentitasController.rincian', 'DataIdentitasController.ekspor',
  'TindakLanjutController.daftarHr', 'TindakLanjutController.tambah', 'TindakLanjutController.ubah',
  'UkurUlangController.perOrang',
].sort();

describe('A. deklarasi akses setiap handler G2', () => {
  const handler = CONTROLLERS.flatMap((C) =>
    Object.getOwnPropertyNames(C.prototype)
      .filter((n) => n !== 'constructor' && Reflect.getMetadata(METHOD_METADATA, C.prototype[n]) !== undefined && Reflect.getMetadata(PATH_METADATA, C.prototype[n]) !== undefined)
      .map((n) => ({ nama: `${C.name}.${n}`, fn: C.prototype[n] })),
  );

  it('semua handler punya @Roles (atau @RespondentOnly untuk B4e), tidak ada @Public/@AnyUser', () => {
    expect(handler.length).toBeGreaterThan(80);
    for (const h of handler) {
      const a = Reflect.getMetadata(ACCESS_KEY, h.fn) as Access | undefined;
      expect(a, `${h.nama} tanpa deklarasi akses`).toBeDefined();
      if (h.nama.startsWith('SifatKerjaRespondenController.')) {
        expect(a!.type, h.nama).toBe('respondent');
        continue;
      }
      expect(a!.type, h.nama).toBe('user');
      if (a!.type === 'user') {
        expect(a!.roles, `${h.nama} memakai @AnyUser`).not.toBe('any');
        expect(a!.needCompany, h.nama).toBe(true);
        expect(a!.roles as Role[], `${h.nama} membuka akses ke operator`).not.toContain('operator');
      }
    }
  });

  it('@PerluVerifikasiBaru tepat pada endpoint data dengan identitas, dan hanya untuk peran wajib verifikasi dua langkah', () => {
    const ada = handler.filter((h) => Reflect.getMetadata(VERIFIKASI_BARU_KEY, h.fn) === true);
    expect(ada.map((h) => h.nama).sort()).toEqual(WAJIB_VERIFIKASI);
    for (const h of ada) {
      const a = Reflect.getMetadata(ACCESS_KEY, h.fn) as Extract<Access, { type: 'user' }>;
      for (const r of a.roles as Role[]) expect(MFA_ROLES, `${h.nama}: ${r}`).toContain(r);
    }
  });
});

// ------------------------------------------------------------------------------------------------ B–K

type Baris = [Metode, string, Role[], unknown?];
const AN: Role[] = ['analyst'];
const AD: Role[] = ['company_admin'];
const UH: Role[] = ['unit_head'];
const HR: Role[] = ['hr_manager'];
const MATRIKS: Baris[] = [
  // analisis (E1–E6, E11, E13)
  ['get', '/api/analisis/ruang', AN], ['post', '/api/analisis/jalankan', AN], ['get', '/api/analisis/uji', AN], ['post', '/api/analisis/uji/tinjau', AN],
  ['delete', '/api/analisis/uji/tinjau', AN], ['post', '/api/analisis/uji/jalankan-ulang', AN], ['patch', '/api/analisis/uji/10', AN, { catatan: 'x' }],
  ['get', '/api/analisis/sifat-kerja', AN], ['put', `/api/analisis/sifat-kerja/${U}`, AN, { nilai: 'saling', alasan: 'Alasan cukup panjang.' }],
  ['get', '/api/analisis/jaringan', AN], ['post', '/api/analisis/jaringan/peta/buka', AN, { keperluan: 'validasi_temuan' }], ['get', '/api/analisis/jaringan/peta', AN],
  ['post', '/api/analisis/jaringan/peta/kunci', AN], ['get', '/api/analisis/temuan', AN], ['get', '/api/analisis/temuan/T1', AN],
  ['post', '/api/analisis/temuan/T1/setujui', AN, {}], ['patch', '/api/analisis/temuan/T1', AN, {}], ['post', '/api/analisis/temuan/T1/tolak', AN, {}],
  ['post', '/api/analisis/temuan/T1/buka-lagi', AN], ['post', '/api/analisis/temuan/T1/keyakinan', AN, {}], ['get', '/api/analisis/temuan/T1/orang-kunci', AN],
  ['get', '/api/analisis/terbit', AN], ['get', '/api/analisis/terbit/pratinjau?peran=management', AN], ['post', '/api/analisis/terbit', AN, { sudahPeriksa: true }],
  ['post', '/api/analisis/versi/1.0/tarik', AN, { alasan: 'Alasan cukup panjang.' }], ['post', '/api/analisis/versi/1.0/kirim-ulang', AN],
  ['get', '/api/analisis/parameter', AN], ['post', '/api/analisis/parameter/pratinjau', AN, { kunci: 'kmin', nilai: '10' }], ['put', '/api/analisis/parameter', AN, { perubahan: [] }],
  ['get', '/api/analisis/triangulasi', AN], ['post', '/api/analisis/triangulasi/berkas', AN], ['get', `/api/analisis/triangulasi/berkas/${U}/isi`, AN],
  ['get', `/api/analisis/triangulasi/berkas/${U}/isi-identitas`, AN], ['put', `/api/analisis/triangulasi/berkas/${U}/ringkasan`, AN, { ringkasan: 'x' }],
  ['post', `/api/analisis/triangulasi/berkas/${U}/baca-ulang`, AN], ['delete', `/api/analisis/triangulasi/berkas/${U}`, AN],
  ['post', `/api/analisis/triangulasi/kaitan/${U}/setujui`, AN], ['post', `/api/analisis/triangulasi/kaitan/${U}/tolak`, AN, {}], ['post', `/api/analisis/triangulasi/kaitan/${U}/batalkan`, AN],
  // admin (E3, E12, E15 layar 1)
  ['get', '/api/admin/sifat-kerja', AD], ['put', `/api/admin/sifat-kerja/${U}`, AD, { nilai: 'mandiri' }], ['post', `/api/admin/sifat-kerja/${U}/ingatkan`, AD],
  ['get', '/api/admin/riwayat-akses', AD], ['get', '/api/admin/riwayat-akses/unduh', AD],
  ['get', '/api/admin/ukur-ulang', AD], ['post', '/api/admin/ukur-ulang', AD, {}], ['post', '/api/admin/ukur-ulang/salin-kuesioner', AD], ['get', '/api/admin/ukur-ulang/pengingat', AD],
  ['get', '/api/admin/ukur-ulang/pratinjau?waktu=hari_h&peran=management', AD], ['post', `/api/admin/ukur-ulang/pengingat/${U}/kirim-ulang`, AD],
  // kepala divisi
  ['get', '/api/unit/sifat-kerja', UH], ['put', '/api/unit/sifat-kerja', UH, { keputusan: 'sesuai' }], ['get', '/api/unit/hasil', UH], ['get', '/api/unit/program', UH],
  ['post', '/api/unit/program', UH, {}], ['post', `/api/program/${U}/keikutsertaan`, UH, { ikut: true }], ['get', '/api/unit/tindak-lanjut-anggota', UH],
  ['patch', `/api/unit/tindak-lanjut-anggota/${U}`, UH, { status: 'berjalan' }],
  // pembaca hasil (E7–E9, E15 layar 2)
  ['get', '/api/hasil', ['management', 'hr_manager']], ['get', '/api/hasil/temuan/T1', ['management', 'hr_manager']],
  ['post', '/api/hasil/pengantar/sembunyikan', ['management', 'hr_manager', 'unit_head']], ['get', '/api/hasil/laporan', ['management', 'hr_manager', 'unit_head']],
  ['get', '/api/hasil/laporan/unduhan', ['management', 'hr_manager', 'unit_head']], ['post', '/api/hasil/laporan/pdf', ['management', 'hr_manager', 'unit_head']],
  ['get', '/api/hasil/perbandingan', ['management', 'hr_manager', 'unit_head']], ['get', '/api/hasil/perbandingan/per-orang', HR],
  // program (E14)
  ['get', '/api/program', ['management', 'analyst', 'hr_manager']], ['post', '/api/program', ['management', 'analyst'], {}],
  ['post', `/api/program/${U}/tetapkan`, ['management'], {}], ['post', `/api/program/${U}/ingatkan`, ['management']],
  ['post', `/api/program/${U}/kemajuan`, ['management', 'unit_head', 'analyst', 'hr_manager'], {}],
  // HR manager (E10, E14 individu)
  ['get', '/api/hr/data-identitas', HR], ['post', '/api/hr/data-identitas/buka', HR, {}], ['post', '/api/hr/data-identitas/akhiri', HR],
  ['get', '/api/hr/data-identitas/peserta', HR], ['get', `/api/hr/data-identitas/peserta/${U}`, HR], ['post', '/api/hr/data-identitas/ekspor', HR, {}],
  ['get', '/api/hr/tindak-lanjut', HR], ['post', '/api/hr/tindak-lanjut', HR, {}], ['patch', `/api/hr/tindak-lanjut/${U}`, HR, {}],
  // verifikasi ulang
  ['get', '/api/auth/verifikasi-ulang', ['analyst', 'hr_manager']], ['post', '/api/auth/verifikasi-ulang/kirim', ['analyst', 'hr_manager']],
  ['post', '/api/auth/verifikasi-ulang/cek', ['analyst', 'hr_manager'], { code: '000000' }], ['get', '/api/auth/verifikasi-ulang/akses', ['analyst', 'hr_manager']],
  ['post', '/api/auth/verifikasi-ulang/akhiri', ['analyst', 'hr_manager']],
];

describe('Keamanan G2 · skenario g2', () => {
  let t: TestApp;
  const ag = {} as Record<'fajar' | 'irawan' | 'siti' | 'budi' | 'yuni' | 'rina' | 'maya' | 'sari' | 'fajarNusa', Agent>;
  const uid = {} as Record<'fajar' | 'yuni' | 'siti' | 'budi', string>;
  let peran: Record<Role, Agent>;
  let div: Record<string, string> = {};
  let fileBiasa = '';
  let fileIdentitas = '';
  let catatanId = '';
  let programOrg = '';
  let programDivSiti = '';
  let pesertaProduksi: { id: string; nama: string }[] = [];
  let tidakSetuju: string[] = [];

  beforeAll(async () => {
    t = await testApp({ skenario: 'g2' });
    // Maya Puspita (kepala divisi SDM) belum menerima undangan di seed: aktifkan untuk uji kelompok kecil.
    const [rinaU] = await t.db.select().from(users).where(eq(users.email, 'rina@sinarcontoh.example'));
    const [mayaU] = await t.db.select().from(users).where(eq(users.email, 'maya@sinarcontoh.example'));
    await t.db.update(users).set({ passwordHash: rinaU.passwordHash, termsAcceptedAt: new Date(), termsAcceptedVersion: rinaU.termsAcceptedVersion }).where(eq(users.id, mayaU.id));
    await t.db.update(userRoles).set({ acceptedAt: new Date() }).where(eq(userRoles.userId, mayaU.id));

    ({ a: ag.fajar, userId: uid.fajar } = await masuk(t, 'fajar@mitra-analis.example', 'analyst'));
    ({ a: ag.irawan } = await masuk(t, 'irawan@sinarcontoh.example', 'management'));
    ({ a: ag.siti, userId: uid.siti } = await masuk(t, 'siti@sinarcontoh.example', 'unit_head'));
    ({ a: ag.budi, userId: uid.budi } = await masuk(t, 'budi@sinarcontoh.example', 'unit_head'));
    ({ a: ag.yuni, userId: uid.yuni } = await masuk(t, 'yuni@sinarcontoh.example', 'hr_manager'));
    ({ a: ag.rina } = await masuk(t, 'rina@sinarcontoh.example', 'company_admin'));
    ({ a: ag.maya } = await masuk(t, 'maya@sinarcontoh.example', 'unit_head'));
    ({ a: ag.sari } = await masuk(t, 'sari@contohnusantara.example', 'company_admin', t.ids.nusaId));
    ({ a: ag.fajarNusa } = await masuk(t, 'fajar@mitra-analis.example', 'analyst', t.ids.nusaId));
    peran = { analyst: ag.fajar, management: ag.irawan, unit_head: ag.siti, hr_manager: ag.yuni, company_admin: ag.rina, operator: ag.rina };
    const d = await t.db.select().from(units).where(and(eq(units.companyId, t.ids.sinarId), eq(units.kind, 'division')));
    div = Object.fromEntries(d.map((x) => [x.name, x.id]));
    const ap = await t.db
      .select({ eid: respondents.employeeId, d: accessApprovals.decision, div: employees.divisionId, code: employees.code, nama: employees.name })
      .from(accessApprovals)
      .innerJoin(accessRequests, eq(accessRequests.id, accessApprovals.requestId))
      .innerJoin(respondents, eq(respondents.id, accessApprovals.respondentId))
      .innerJoin(employees, eq(employees.id, respondents.employeeId))
      .where(and(eq(accessRequests.companyId, t.ids.sinarId), eq(accessRequests.role, 'hr_manager')));
    pesertaProduksi = ap.filter((x) => x.d === 'setuju' && x.div === div.Produksi && x.code !== 'SC-0102').map((x) => ({ id: x.eid, nama: x.nama }));
    tidakSetuju = ap.filter((x) => x.d !== 'setuju').map((x) => x.eid);
  }, 240_000);
  afterAll(async () => t?.close());

  // ---------------------------------------------------------------------------------------------- B
  it('B. matriks peran: setiap peran yang tidak berhak → 403; tanpa masuk → 401 (sebelum menyentuh data)', async () => {
    const semua: Role[] = ['analyst', 'management', 'unit_head', 'hr_manager', 'company_admin'];
    const anon = t.agent();
    for (const [m, p, boleh, body] of MATRIKS) {
      for (const r of semua) {
        if (boleh.includes(r)) continue;
        const res = await kirim(peran[r], m, p, body);
        expect(res.status, `${r} ${m.toUpperCase()} ${p}`).toBe(403);
        tanpaStack(res.body);
      }
      expect((await kirim(anon, m, p, body)).status, `anonim ${m.toUpperCase()} ${p}`).toBe(401);
    }
  }, 240_000);

  // ---------------------------------------------------------------------------------------------- C
  it('C. verifikasi ulang: endpoint data dengan identitas meminta kode bila belum/lebih dari 60 menit tidak dipakai', async () => {
    const daftar: [Agent, string, Metode, string, unknown?][] = [
      [ag.fajar, uid.fajar, 'post', '/api/analisis/jaringan/peta/buka', { keperluan: 'validasi_temuan' }],
      [ag.fajar, uid.fajar, 'get', '/api/analisis/jaringan/peta'],
      [ag.fajar, uid.fajar, 'get', '/api/analisis/temuan/T1/orang-kunci'],
      [ag.fajar, uid.fajar, 'get', `/api/analisis/triangulasi/berkas/${U}/isi-identitas`],
      [ag.yuni, uid.yuni, 'post', '/api/hr/data-identitas/buka', { lingkup: 'perusahaan', tujuan: 'mentoring', alasan: 'Merancang program pendampingan lintas divisi.' }],
      [ag.yuni, uid.yuni, 'get', '/api/hr/data-identitas/peserta'],
      [ag.yuni, uid.yuni, 'get', `/api/hr/data-identitas/peserta/${U}`],
      [ag.yuni, uid.yuni, 'post', '/api/hr/data-identitas/ekspor', { alasan: 'Daftar calon pendamping.' }],
      [ag.yuni, uid.yuni, 'get', '/api/hr/tindak-lanjut'],
      [ag.yuni, uid.yuni, 'post', '/api/hr/tindak-lanjut', {}],
      [ag.yuni, uid.yuni, 'patch', `/api/hr/tindak-lanjut/${U}`, {}],
      [ag.yuni, uid.yuni, 'get', '/api/hasil/perbandingan/per-orang'],
    ];
    for (const [a, u, m, p, body] of daftar) {
      await izinIdentitas(t, u, null);
      const r = await kirim(a, m, p, body);
      expect([r.status, r.body.code], `${p} tanpa kode`).toEqual([403, 'perlu_verifikasi_ulang']);
      await izinIdentitas(t, u, 61);
      const r2 = await kirim(a, m, p, body);
      expect([r2.status, r2.body.code], `${p} setelah 61 menit`).toEqual([403, 'perlu_verifikasi_ulang']);
      await izinIdentitas(t, u, 59);
      const r3 = await kirim(a, m, p, body);
      expect(r3.body.code, `${p} dengan kode masih berlaku`).not.toBe('perlu_verifikasi_ulang');
    }
    // Lolos menggeser jendela 60 menit (identityUsedAt diperbarui).
    const [s] = await t.db.select().from(sessions).where(eq(sessions.userId, uid.yuni));
    expect(Date.now() - s.identityUsedAt!.getTime()).toBeLessThan(60_000);
    await izinIdentitas(t, uid.fajar, null);
    await izinIdentitas(t, uid.yuni, null);
  }, 120_000);

  // ---------------------------------------------------------------------------------------------- D
  it('D. validasi Zod per isian, pesan Indonesia, tanpa stack; masukan injeksi SQL ditolak atau aman', async () => {
    const cek400 = async (res: { status: number; body: Record<string, unknown> }, label: string, isian?: string[]) => {
      expect(res.status, label).toBe(400);
      expect(res.body.code, label).toBe('validation');
      tanpaStack(res.body);
      for (const f of isian ?? []) expect((res.body.fields as Record<string, string>)?.[f], `${label}: ${f}`).toBeTruthy();
    };
    await cek400(await ag.fajar.patch('/api/analisis/temuan/T1').send({ judul: 'x' }), 'ubah temuan', ['judul', 'arti', 'pertanyaan1', 'pertanyaan2']);
    await cek400(await ag.fajar.post('/api/analisis/temuan/T1/tolak').send({ alasan: 'pendek' }), 'tolak temuan', ['alasan']);
    await cek400(await ag.fajar.put(`/api/analisis/sifat-kerja/${div.Keuangan}`).send({ nilai: 'tidak_tahu', alasan: 'x' }), 'sifat kerja analis', ['nilai', 'alasan']);
    await cek400(await ag.fajar.post('/api/analisis/terbit').send({ sudahPeriksa: 'ya', catatan: 'x'.repeat(501) }), 'terbitkan', ['sudahPeriksa', 'catatan']);
    await cek400(await ag.irawan.post('/api/program').send({ nama: 'ab', divisi: ['bukan-uuid'] }), 'program', ['temuan', 'nama', 'target', 'divisi.0']);
    await cek400(await ag.siti.put('/api/unit/sifat-kerja').send({ keputusan: 'sesuai', unitId: div.Operasional }), 'kepala divisi: divisi di body ditolak');
    await cek400(await ag.rina.put(`/api/admin/sifat-kerja/${div.SDM}`).send({ nilai: 'mandiri', companyId: t.ids.nusaId }), 'admin: companyId di body ditolak');
    await cek400(await ag.rina.post('/api/admin/ukur-ulang').send({ startDate: '27/01/2027', startTime: '25:00' }), 'jadwal ukur ulang', ['startDate', 'startTime', 'endDate', 'endTime']);
    await izinIdentitas(t, uid.yuni);
    await cek400(await ag.yuni.post('/api/hr/data-identitas/buka').send({ lingkup: 'divisi', tujuan: 'menilai', alasan: 'pendek' }), 'buka data identitas', ['tujuan', 'alasan']);
    await cek400(await ag.yuni.post('/api/hr/tindak-lanjut').send({ employeeId: "1' OR '1'='1", jenis: 'pecat', rencana: 'x', tenggat: '31/01/2027' }), 'tindak lanjut', ['employeeId', 'jenis', 'rencana', 'penanggungJawab', 'tenggat']);
    await izinIdentitas(t, uid.yuni, null);
    // JSON rusak → 400 tanpa stack.
    const rusak = await ag.irawan.post('/api/program').set('Content-Type', 'application/json').send('{"nama": ');
    expect(rusak.status).toBe(400);
    tanpaStack(rusak.body);
    // Parameter jalur/kueri berbentuk injeksi SQL: ditolak oleh pola (kode temuan, versi, uuid, filter).
    for (const p of ["/api/analisis/temuan/T1'%20OR%20'1'='1", '/api/analisis/temuan/T1;DROP%20TABLE%20findings', "/api/analisis/versi/1.0'--/kirim-ulang"]) {
      const r = await ag.fajar[p.includes('versi') ? 'post' : 'get'](p);
      expect(r.status, p).toBe(400);
      tanpaStack(r.body);
    }
    expect((await ag.fajar.get(`/api/analisis/sifat-kerja/x' OR 1=1--`)).status).toBe(404);
    await ag.rina.get('/api/admin/riwayat-akses').query({ orang: "u:' OR 1=1 --" }).expect(400);
    await ag.rina.get('/api/admin/riwayat-akses').query({ jenis: 'buka; DELETE FROM identity_access_events' }).expect(400);
    const q = await ag.rina.get('/api/admin/riwayat-akses').query({ q: "' OR '1'='1' --" }).expect(200);
    expect(q.body.items).toEqual([]);
    await ag.rina.get('/api/admin/ukur-ulang/pratinjau').query({ waktu: "hari_h' OR 1=1", peran: 'management' }).expect(400);
    // Tabel tetap utuh.
    const [{ n }] = (await t.db.execute(sql`select count(*)::int as n from employees`)).rows as { n: number }[];
    expect(n).toBeGreaterThan(100);
  });

  // ---------------------------------------------------------------------------------------------- persiapan analisis
  it('persiapan: tim analis menjalankan analisis', async () => {
    await ag.fajar.post('/api/analisis/jalankan').expect(200);
  }, 600_000);

  // ---------------------------------------------------------------------------------------------- E
  it('E. unggahan triangulasi: batas 4 MB, jenis berkas, nama berkas tanpa jalur, header aman, berkas identitas terenkripsi', async () => {
    const unggah = (isi: Buffer, nama: string, jenis = 'fgd', identitas?: boolean) => {
      const r = ag.fajar.post('/api/analisis/triangulasi/berkas').field('jenis', jenis);
      if (identitas !== undefined) r.field('identitas', String(identitas));
      return r.attach('file', isi, { filename: nama, contentType: 'application/octet-stream' });
    };
    const sebelum = (await t.db.select({ id: triangulationFiles.id }).from(triangulationFiles)).length;

    // Ukuran: 4 MB + 1 byte ditolak dengan pesan per isian.
    const besar = await unggah(Buffer.alloc(4 * 1024 * 1024 + 1, 'a'), 'besar.txt');
    expect(besar.status).toBe(400);
    expect(besar.body.code).toBe('file_size');
    expect(besar.body.fields.file).toMatch(/melebihi batas 4 MB/);
    tanpaStack(besar.body);

    // Jenis berkas: hanya .docx .pdf .txt .xlsx .csv (berdasarkan nama; isi tetap dibaca parser).
    for (const nama of ['skrip.html', 'gambar.svg', 'program.exe', 'arsip.zip', 'tanpa-ekstensi', 'berkas.txt.php']) {
      const r = await unggah(Buffer.from('<script>alert(1)</script>'), nama);
      expect([r.status, r.body.code], nama).toEqual([400, 'file_type']);
    }
    // Isi palsu: .docx yang bukan zip → tidak terbaca, ditolak.
    const palsu = await unggah(Buffer.from('MZ\x90\x00 bukan docx'), 'laporan.docx');
    expect([palsu.status, palsu.body.code]).toEqual([400, 'file_unreadable']);
    // Jenis data di luar daftar → validasi Zod.
    const jenis = await unggah(Buffer.from('Catatan.'), 'a.txt', '../../etc');
    expect([jenis.status, jenis.body.code]).toEqual([400, 'validation']);
    expect(jenis.body.fields.jenis).toBe('Pilih jenis data.');
    expect((await t.db.select({ id: triangulationFiles.id }).from(triangulationFiles)).length).toBe(sebelum);

    // Path traversal di nama berkas: hanya nama akhir yang disimpan.
    const teks = 'Notulen FGD. Divisi Produksi jarang berbagi informasi dengan divisi lain; informasi dari Produksi sering terlambat sampai ke Gudang.';
    const ok = await unggah(Buffer.from(teks), '../../../etc/passwd.txt').expect(201);
    expect(ok.body.nama).toBe('passwd.txt');
    fileBiasa = ok.body.id;
    const win = await unggah(Buffer.from(teks), '..\\..\\Windows\\ra"ha\r\nsia.txt').expect(201);
    expect(win.body.nama).not.toMatch(/[\\/\r\n]/);
    const isi = await biner(ag.fajar.get(`/api/analisis/triangulasi/berkas/${win.body.id}/isi`)).expect(200);
    const cd = String(isi.headers['content-disposition']);
    expect(cd).toMatch(/^attachment; filename="[^"\\/\r\n]+"; filename\*=UTF-8''/);
    expect(cd).not.toContain('..');
    expect(isi.headers['content-type']).toContain('text/plain');
    expect(isi.headers['x-content-type-options']).toBe('nosniff');
    expect((isi.body as Buffer).toString('utf8')).toBe(teks);

    // Berkas berisi identitas: tersimpan terenkripsi; /isi ditolak; /isi-identitas butuh kode dan tercatat.
    const csv = 'Kode,Nama,Divisi,Nilai\nSC-0305,Rudi Hartono,Produksi,B\nSC-0306,Sri Wahyuni,Produksi,A\n';
    const idt = await unggah(Buffer.from(csv), 'Penilaian kinerja 2026.csv', 'penilaian_kinerja').expect(201);
    fileIdentitas = idt.body.id;
    const [row] = await t.db.select().from(triangulationFiles).where(eq(triangulationFiles.id, fileIdentitas));
    expect(row.hasIdentity).toBe(true);
    expect(Buffer.from(row.content as Buffer).toString('latin1')).not.toContain('Rudi Hartono');
    const kaitanIdt = await t.db.select().from(triangulationLinks).where(eq(triangulationLinks.fileId, fileIdentitas));
    for (const k of kaitanIdt) expect(k.quote).toBeNull();
    expect((await ag.fajar.get(`/api/analisis/triangulasi/berkas/${fileIdentitas}/isi`)).status).toBe(403);
    await izinIdentitas(t, uid.fajar, null);
    expect((await ag.fajar.get(`/api/analisis/triangulasi/berkas/${fileIdentitas}/isi-identitas`)).body.code).toBe('perlu_verifikasi_ulang');
    await izinIdentitas(t, uid.fajar);
    const buka = await biner(ag.fajar.get(`/api/analisis/triangulasi/berkas/${fileIdentitas}/isi-identitas`)).expect(200);
    expect((buka.body as Buffer).toString('utf8')).toBe(csv);
    const ev = await t.db.select().from(identityAccessEvents).where(and(eq(identityAccessEvents.companyId, t.ids.sinarId), eq(identityAccessEvents.object, `berkas:${fileIdentitas}`)));
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ kind: 'buka_berkas', userId: uid.fajar, role: 'analyst' });
    // Halaman triangulasi tidak memuat isi berkas identitas.
    const hal = JSON.stringify((await ag.fajar.get('/api/analisis/triangulasi').expect(200)).body);
    expect(hal).not.toContain('Rudi Hartono');
  }, 120_000);

  it('E. peta dengan identitas: kode + keperluan, tercatat di riwayat akses', async () => {
    await izinIdentitas(t, uid.fajar);
    const tanpaSesi = await ag.fajar.get('/api/analisis/jaringan/peta').query({ jaringan: 'informasi' });
    expect([tanpaSesi.status, tanpaSesi.body.code]).toEqual([403, 'perlu_keperluan']);
    await ag.fajar.post('/api/analisis/jaringan/peta/buka').send({ keperluan: 'validasi_temuan' }).expect(200);
    await ag.fajar.get('/api/analisis/jaringan/peta').query({ jaringan: "informasi' OR '1'='1" }).expect(400);
    const p = await ag.fajar.get('/api/analisis/jaringan/peta').query({ jaringan: 'informasi' }).expect(200);
    expect(p.body.orang.length).toBeGreaterThan(100);
    const ev = await t.db.select().from(identityAccessEvents).where(and(eq(identityAccessEvents.companyId, t.ids.sinarId), eq(identityAccessEvents.object, 'peta')));
    expect(ev.length).toBeGreaterThanOrEqual(1);
    expect(ev[0]).toMatchObject({ kind: 'buka', userId: uid.fajar, reason: 'Validasi temuan orang kunci' });
    await ag.fajar.post('/api/analisis/jaringan/peta/kunci').expect(200);
    await ag.fajar.get('/api/analisis/jaringan/peta').query({ jaringan: 'informasi' }).expect(403);
    await izinIdentitas(t, uid.fajar, null);
  }, 120_000);

  it('persiapan: ukuran kelompok minimal 10, lalu Versi 1.0 terbit', async () => {
    await ag.fajar.put('/api/analisis/parameter').send({ perubahan: [{ kunci: 'kmin', nilai: '10', alasan: 'Menjaga kerahasiaan divisi kecil' }] }).expect(200);
    await ag.fajar.post('/api/analisis/uji/tinjau').expect(200);
    const sk = await ag.fajar.get('/api/analisis/sifat-kerja').expect(200);
    for (const d of sk.body.divisi as { unitId: string; bisaIsi?: boolean }[]) {
      if (d.bisaIsi) await ag.fajar.put(`/api/analisis/sifat-kerja/${d.unitId}`).send({ nilai: 'saling', alasan: 'Wawancara kepala divisi: rutin menunggu data divisi lain.' }).expect(200);
    }
    const daftar = (await ag.fajar.get('/api/analisis/temuan').expect(200)).body.temuan as { kode: string; status: string }[];
    for (const f of daftar) if (f.status === 'perlu_ditinjau') await ag.fajar.post(`/api/analisis/temuan/${f.kode}/setujui`).send({ catatan: CATATAN }).expect(200);
    const r = await ag.fajar.post('/api/analisis/terbit').send({ sudahPeriksa: true, catatan: 'Versi pertama.' }).expect(200);
    expect(r.body.versi).toBe('1.0');
  }, 600_000);

  // ---------------------------------------------------------------------------------------------- J (kelompok kecil)
  it('J. kelompok di bawah ukuran minimal digabung: tanpa warna sendiri di manajemen, kepala divisinya tidak melihat angka divisinya sendiri', async () => {
    const h = (await ag.irawan.get('/api/hasil').expect(200)).body.hasil;
    expect(h.kelompokMinimal).toBe(10);
    expect(h.adaDigabung).toBe(true);
    const perKel = h.respons.perKelompok as { nama: string; digabung: boolean; kategori: string | null }[];
    expect(perKel.some((k) => k.nama === 'SDM')).toBe(false);
    const sdm = perKel.find((k) => k.nama.includes('SDM'))!;
    expect(sdm).toMatchObject({ digabung: true, kategori: null });
    for (const j of h.jaringan as { kelompok?: { nama: string; digabung?: boolean }[] }[]) for (const k of j.kelompok ?? []) expect(k.nama).not.toBe('SDM');
    const m = (await ag.maya.get('/api/unit/hasil').expect(200)).body.hasil;
    expect(m.digabung).toBe(true);
    expect(m.respons.kategori).toBeNull();
    expect(m.respons.diundang).toBeGreaterThan(9); // bukan 9 dari 9 milik SDM sendiri
    // E7 tidak pernah memuat jumlah orang kunci.
    expect(JSON.stringify(h)).not.toMatch(/jumlahOrangKunci|orangKunci/);
  });

  // ---------------------------------------------------------------------------------------------- F
  it('F. data dengan identitas HR: sesi berlingkup, hanya yang menyetujui; tambah/ubah catatan individu', async () => {
    await izinIdentitas(t, uid.yuni);
    // Tanpa sesi (lingkup + alasan) → ditolak walau kode berlaku.
    expect((await ag.yuni.get('/api/hr/data-identitas/peserta')).body.code).toBe('perlu_alasan');
    // Lingkup divisi lain perusahaan (id PT lain/acak) ditolak.
    const salah = await ag.yuni.post('/api/hr/data-identitas/buka').send({ lingkup: 'divisi', unitId: U, tujuan: 'mentoring', alasan: 'Merancang program pendampingan.' }).expect(400);
    expect(salah.body.fields.unitId).toBe('Pilih satu divisi.');
    await ag.yuni.post('/api/hr/data-identitas/buka').send({ lingkup: 'divisi', unitId: div.Produksi, tujuan: 'mentoring', alasan: ALASAN_FORMULA }).expect(200);
    const ps = (await ag.yuni.get('/api/hr/data-identitas/peserta').expect(200)).body.peserta as { id: string; divisi: string }[];
    expect(ps.length).toBeGreaterThan(0);
    expect(ps.every((p) => p.divisi === 'Produksi')).toBe(true);
    for (const id of tidakSetuju) expect(ps.some((p) => p.id === id)).toBe(false);
    // Peserta yang tidak setuju / di luar lingkup / acak → 404.
    for (const id of [tidakSetuju[0], U]) await ag.yuni.get(`/api/hr/data-identitas/peserta/${id}`).expect(404);
    const diluar = (await t.db.select({ id: employees.id }).from(employees).where(and(eq(employees.companyId, t.ids.sinarId), eq(employees.divisionId, div.Operasional))).limit(1))[0];
    await ag.yuni.get(`/api/hr/data-identitas/peserta/${diluar.id}`).expect(404);
    // Rincian: pemilih hanya jumlah.
    const target = pesertaProduksi.find((p) => ps.some((x) => x.id === p.id))!;
    const rinci = (await ag.yuni.get(`/api/hr/data-identitas/peserta/${target.id}`).expect(200)).body;
    for (const j of rinci.dipilihOleh as Record<string, unknown>[]) expect(Object.keys(j).sort()).toEqual(['asal', 'jaringan', 'jumlah']);
    // Keputusan PO 31 Des: asal divisi pemilih yang anggotanya (yang mengisi) di bawah ukuran kelompok minimal (10 di versi ini)
    // digabung menjadi "Divisi lain (digabung)", jadi SDM (9 orang) tidak pernah disebut sebagai asal pemilih.
    const selesai = await t.db
      .select({ divisi: employees.divisionId, n: sql<number>`count(*)::int` })
      .from(respondents)
      .innerJoin(employees, eq(employees.id, respondents.employeeId))
      .where(and(eq(respondents.companyId, t.ids.sinarId), eq(respondents.waveId, t.ids.waveId), eq(respondents.status, 'complete')))
      .groupBy(employees.divisionId);
    const namaDiv = new Map(Object.entries(div).map(([n, id]) => [id, n]));
    const besar = new Set(selesai.filter((x) => x.divisi && x.n >= 10).map((x) => namaDiv.get(x.divisi!)));
    expect(besar.has('SDM')).toBe(false);
    let adaDigabung = false;
    for (const o of ps) {
      const x = (await ag.yuni.get(`/api/hr/data-identitas/peserta/${o.id}`).expect(200)).body;
      for (const j of x.dipilihOleh as { asal: string }[]) {
        if (j.asal === '—') continue;
        for (const bagian of j.asal.split(' · ')) {
          const nama = bagian.replace(/ \d+$/, '');
          if (nama === 'Divisi lain (digabung)') adaDigabung = true;
          else expect(besar.has(nama), `${nama} di "${j.asal}"`).toBe(true);
        }
      }
    }
    expect(adaDigabung).toBe(true);

    // Catatan individu: hanya untuk peserta yang menyetujui; terenkripsi.
    const tolak = await ag.yuni.post('/api/hr/tindak-lanjut').send({ employeeId: tidakSetuju[0], jenis: 'mentoring', rencana: RAHASIA_RENCANA, penanggungJawab: 'HR manager', tenggat: '2027-06-30' });
    expect(tolak.status).toBe(403);
    await ag.yuni.post('/api/hr/tindak-lanjut').send({ employeeId: U, jenis: 'mentoring', rencana: RAHASIA_RENCANA, penanggungJawab: 'HR manager', tenggat: '2027-06-30' }).expect(404);

    const log: string[] = [];
    const spy = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => vi.spyOn(console, k).mockImplementation((...a: unknown[]) => void log.push(a.map(String).join(' '))));
    try {
      const c = await ag.yuni.post('/api/hr/tindak-lanjut').send({ employeeId: target.id, jenis: 'mentoring', rencana: RAHASIA_RENCANA, penanggungJawab: 'HR manager', tenggat: '2027-06-30' }).expect(200);
      catatanId = c.body.id;
      await ag.yuni.patch(`/api/hr/tindak-lanjut/${catatanId}`).send({ status: 'berjalan', kemajuan: RAHASIA_KEMAJUAN }).expect(200);
      await ag.siti.patch(`/api/unit/tindak-lanjut-anggota/${catatanId}`).send({ status: 'berjalan', kemajuan: RAHASIA_KEMAJUAN }).expect(200);
      const daftar = (await ag.yuni.get('/api/hr/tindak-lanjut').expect(200)).body.catatan as { id: string; rencana: string }[];
      expect(daftar.find((x) => x.id === catatanId)?.rencana).toBe(RAHASIA_RENCANA);
    } finally {
      for (const s of spy) s.mockRestore();
    }
    const bocor = (s: string) => s.includes('XQ-7781') || s.includes('ZP-4402');
    expect(log.filter(bocor)).toEqual([]);
    // Kolom tersimpan: tidak ada plaintext; format iv.tag.isi (AES-256-GCM, IV 12 byte, tag 16 byte).
    const [c] = await t.db.select().from(individualFollowUps).where(eq(individualFollowUps.id, catatanId));
    expect(bocor(JSON.stringify(c))).toBe(false);
    const [iv, tag] = c.planEnc!.split('.').map((x) => Buffer.from(x, 'base64url'));
    expect([iv.length, tag.length]).toEqual([12, 16]);
    expect(dekripsiCatatan(c.planEnc)).toBe(RAHASIA_RENCANA);
    const upd = await t.db.select().from(followUpUpdates).where(eq(followUpUpdates.individualId, catatanId));
    expect(upd.length).toBeGreaterThanOrEqual(2);
    for (const u of upd) expect(bocor(JSON.stringify(u))).toBe(false);
    // IV unik: enkripsi kedua catatan yang sama berbeda; isi berubah → gagal dibuka (GCM).
    expect(upd.filter((u) => u.textEnc).map((u) => u.textEnc!.split('.')[0]).length).toBe(new Set(upd.filter((u) => u.textEnc).map((u) => u.textEnc!.split('.')[0])).size);
    // Tidak ada plaintext di riwayat perubahan, riwayat akses, atau email.
    const [aud, iev, ob] = await Promise.all([t.db.select().from(auditLogs), t.db.select().from(identityAccessEvents), t.db.select().from(outbox)]);
    expect(aud.filter((x) => bocor(JSON.stringify(x)))).toEqual([]);
    expect(iev.filter((x) => bocor(JSON.stringify(x)))).toEqual([]);
    expect(ob.filter((x) => bocor(JSON.stringify(x)))).toEqual([]);
    const [{ n }] = (await t.db.execute(sql`select count(*)::int as n from individual_follow_ups where plan_enc like '%XQ-7781%'`)).rows as { n: number }[];
    expect(n).toBe(0);

    // Ekspor .xlsx dengan watermark, tercatat.
    const ex = await biner(ag.yuni.post('/api/hr/data-identitas/ekspor').send({ alasan: 'Daftar calon pendamping divisi.' }) as never).expect(200);
    expect(String(ex.headers['content-disposition'])).toMatch(/^attachment; filename="peserta-produksi-\d{4}-\d{2}-\d{2}\.xlsx"$/);
  }, 120_000);

  it('F. enkripsi catatan: AES-256-GCM, IV acak per catatan, isi yang diubah ditolak', () => {
    const ivs = new Set<string>();
    const blobs = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const b = enkripsiCatatan('teks yang sama');
      blobs.add(b);
      ivs.add(b.split('.')[0]);
    }
    expect(ivs.size).toBe(500);
    expect(blobs.size).toBe(500);
    const b = enkripsiCatatan('Rencana pengembangan.');
    const [iv, tag, isi] = b.split('.');
    const ubah = Buffer.from(isi, 'base64url');
    ubah[0] ^= 1;
    expect(() => dekripsiCatatan([iv, tag, ubah.toString('base64url')].join('.'))).toThrow();
  });

  // ---------------------------------------------------------------------------------------------- G
  it('G. batas divisi: kepala divisi hanya divisinya untuk hasil, laporan, program, dan catatan anggota tim', async () => {
    // Program organisasi dibagikan hanya ke Produksi dan Keuangan.
    const pg = (await ag.irawan.get('/api/program').expect(200)).body;
    const pj = (pg.pjPilihan as { id: string; nama: string }[]).find((x) => x.nama === 'Siti Rahmawati') ?? pg.pjPilihan[0];
    const org = await ag.irawan
      .post('/api/program')
      .send({ temuan: pg.temuan[0].kode, nama: 'Forum berbagi informasi lintas divisi', pjEmployeeId: pj.id, target: 'Semua divisi hadir di forum bulanan.', tenggat: '2027-06-30', divisi: [div.Produksi, div.Keuangan], companyId: t.ids.nusaId })
      .expect(200);
    programOrg = org.body.id;
    const divSiti = await ag.siti
      .post('/api/unit/program')
      .send({ nama: 'Rapat 15 menit lintas lini', temuan: 'DIV', rencana: 'Rapat singkat setiap Senin pagi.', penanggungJawab: 'Kepala divisi', target: 'Rapat berjalan 12 kali.', tenggat: '2027-06-30', unitId: div.Operasional })
      .expect(200);
    programDivSiti = divSiti.body.id;
    const { followUpPrograms } = await import('../src/db/schema');
    const [p] = await t.db.select().from(followUpPrograms).where(eq(followUpPrograms.id, programDivSiti));
    expect(p.unitId).toBe(div.Produksi); // unitId di body diabaikan
    const [po] = await t.db.select().from(followUpPrograms).where(eq(followUpPrograms.id, programOrg));
    expect(po.companyId).toBe(t.ids.sinarId); // companyId di body diabaikan

    // Penanggung jawab harus pemegang jabatan dari daftar, bukan peserta sembarang (id peserta / acak ditolak).
    const pesertaBiasa = pesertaProduksi.find((x) => !(pg.pjPilihan as { id: string }[]).some((y) => y.id === x.id))!;
    for (const id of [pesertaBiasa.id, U]) {
      const r = await ag.irawan.post('/api/program').send({ temuan: pg.temuan[0].kode, nama: 'Program uji penanggung jawab', pjEmployeeId: id, target: 'Target program yang cukup panjang.', tenggat: '2027-06-30', divisi: [div.Produksi] }).expect(400);
      expect(r.body.fields.pjEmployeeId).toBe('Pilih penanggung jawab dari daftar.');
    }
    // Draf tim analis tidak terlihat kepala divisi dan HR manager, dan tidak bisa dijawab.
    const draf = await ag.fajar.post('/api/program').send({ temuan: pg.temuan[0].kode, nama: 'Draf sesi berbagi saran', target: 'Sesi bulanan berjalan enam kali.', divisi: [div.Produksi] }).expect(200);
    expect(draf.body.draf).toBe(true);
    expect(JSON.stringify((await ag.yuni.get('/api/program').expect(200)).body)).not.toContain(draf.body.id);
    expect(JSON.stringify((await ag.siti.get('/api/unit/program').expect(200)).body)).not.toContain(draf.body.id);
    await ag.siti.post(`/api/program/${draf.body.id}/keikutsertaan`).send({ ikut: true }).expect(404);
    await ag.fajar.post(`/api/program/${draf.body.id}/tetapkan`).send({}).expect(403);

    // Budi (Operasional): tidak melihat program yang tidak dibagikan, tidak bisa menjawab/memperbarui.
    const ub = (await ag.budi.get('/api/unit/program').expect(200)).body;
    expect(ub.divisi.id).toBe(div.Operasional);
    const ids = [...ub.tawaran, ...ub.programDivisi].map((x: { id: string }) => x.id);
    expect(ids).not.toContain(programOrg);
    expect(ids).not.toContain(programDivSiti);
    await ag.budi.post(`/api/program/${programOrg}/keikutsertaan`).send({ ikut: false, alasan: 'Mencoba menjawab untuk divisi lain.' }).expect(404);
    await ag.budi.post(`/api/program/${programDivSiti}/kemajuan`).send({ status: 'selesai', kemajuan: 'Diselesaikan orang lain' }).expect(404);
    await ag.budi.post(`/api/program/${programOrg}/kemajuan`).send({ status: 'selesai', kemajuan: 'Diselesaikan orang lain' }).expect(404);
    // Siti: program organisasi hanya menampilkan keikutsertaan divisinya.
    const us = (await ag.siti.get('/api/unit/program').expect(200)).body;
    const tw = us.tawaran.find((x: { id: string }) => x.id === programOrg);
    expect(tw.keikutsertaan.map((k: { unitId: string }) => k.unitId)).toEqual([div.Produksi]);

    // Catatan anggota tim: hanya atasan langsung (kepala divisi pegawai itu).
    const sitiAnggota = (await ag.siti.get('/api/unit/tindak-lanjut-anggota').expect(200)).body.catatan as { id: string }[];
    expect(sitiAnggota.map((x) => x.id)).toContain(catatanId);
    const budiAnggota = (await ag.budi.get('/api/unit/tindak-lanjut-anggota').expect(200)).body.catatan as { id: string }[];
    expect(budiAnggota.map((x) => x.id)).not.toContain(catatanId);
    await ag.budi.patch(`/api/unit/tindak-lanjut-anggota/${catatanId}`).send({ status: 'selesai' }).expect(404);
    // Atasan melihat tanpa data jaringan.
    const tl = sitiAnggota.find((x) => x.id === catatanId)!;
    expect(JSON.stringify(tl)).not.toMatch(/rekan|jaringan|dipilihOleh|penghubung|penjembatan|perantara|pinggiran/);

    // Hasil dan laporan: divisi dari sesi, query diabaikan.
    const b = (await ag.budi.get('/api/unit/hasil').query({ unitId: div.Produksi, divisiId: div.Produksi }).expect(200)).body;
    expect(b.divisi.nama).toBe('Operasional');
    const lb = (await ag.budi.get('/api/hasil/laporan').query({ unitId: div.Produksi }).expect(200)).body;
    expect(lb.dokumen.judul).toBe('Laporan Divisi Operasional');
    const sb = (await ag.budi.get('/api/unit/sifat-kerja').query({ unitId: div.Produksi }).expect(200)).body;
    expect(JSON.stringify(sb)).not.toContain('"Produksi"');
    const pb = (await ag.budi.get('/api/hasil/perbandingan').query({ unitId: div.Produksi }).expect(200)).body;
    expect(JSON.stringify(pb)).not.toContain(div.Produksi);
    if (pb.divisiAnda) expect(pb.divisiAnda).toBe('Operasional');
  }, 120_000);

  // ---------------------------------------------------------------------------------------------- H
  it('H. pengingat tidak bisa dipakai membanjiri email: program sekali sehari per divisi; kode email jeda 60 detik', async () => {
    const n0 = (await t.db.select().from(outbox)).length;
    await ag.irawan.post(`/api/program/${programOrg}/ingatkan`).expect(200);
    const n1 = (await t.db.select().from(outbox)).length;
    for (let i = 0; i < 3; i++) {
      const r = await ag.irawan.post(`/api/program/${programOrg}/ingatkan`);
      expect([r.status, r.body.code]).toEqual([409, 'sudah_diingatkan']);
    }
    expect((await t.db.select().from(outbox)).length).toBe(n1);
    expect(n1).toBeGreaterThanOrEqual(n0);
    // Kode verifikasi ulang: kiriman kedua dalam 60 detik tidak membuat email baru.
    await ag.yuni.post('/api/auth/verifikasi-ulang/kirim').expect(200);
    const k1 = (await t.db.select().from(outbox)).length;
    const r = await ag.yuni.post('/api/auth/verifikasi-ulang/kirim').expect(200);
    expect(r.body.jedaDetik).toBeGreaterThan(0);
    expect((await t.db.select().from(outbox)).length).toBe(k1);
  });

  // ---------------------------------------------------------------------------------------------- I
  it('I. riwayat akses: append-only di database, semua pembukaan tercatat, admin tanpa isi data, CSV aman dari formula', async () => {
    const ev = await t.db.select().from(identityAccessEvents).where(eq(identityAccessEvents.companyId, t.ids.sinarId));
    const jenis = new Set(ev.map((e) => e.kind));
    for (const k of ['buka', 'buka_berkas', 'buka_catatan', 'buka_tindak_lanjut', 'simpan_catatan', 'ekspor']) expect(jenis, k).toContain(k);
    // Keputusan PO 31 Des: kepala divisi membuka tindak lanjut anggota tim berkali-kali → paling banyak satu baris per hari.
    expect(ev.filter((e) => e.kind === 'buka_tindak_lanjut' && e.userId === uid.siti)).toHaveLength(1);
    for (const e of ev.filter((x) => x.kind !== 'sistem')) {
      expect(e.userId).toBeTruthy();
      expect(e.role === 'analyst' || e.role === 'hr_manager' || e.role === 'unit_head' || e.role === 'management').toBe(true);
    }
    // Append-only: UPDATE dan DELETE ditolak database.
    const ditolak = async (p: PromiseLike<unknown>) => {
      const e = (await Promise.resolve(p).then(() => null, (x: unknown) => x)) as { message?: string; cause?: { message?: string } } | null;
      expect(e, 'harus ditolak database').not.toBeNull();
      expect(`${e?.message} ${e?.cause?.message ?? ''}`).toMatch(/append-only/);
    };
    await ditolak(t.db.update(identityAccessEvents).set({ reason: 'diubah' }).where(eq(identityAccessEvents.id, ev[0].id)));
    await ditolak(t.db.delete(identityAccessEvents).where(eq(identityAccessEvents.id, ev[0].id)));
    await ditolak(t.db.delete(auditLogs).where(eq(auditLogs.companyId, t.ids.sinarId)));
    expect((await t.db.select().from(identityAccessEvents).where(eq(identityAccessEvents.companyId, t.ids.sinarId))).length).toBe(ev.length);
    // Tidak ada endpoint untuk mengubah/menghapus riwayat.
    for (const m of ['delete', 'put', 'patch', 'post'] as const) expect([403, 404]).toContain((await ag.rina[m]('/api/admin/riwayat-akses')).status);

    // Admin: kejadian tampil, tanpa nama peserta atau isi catatan.
    const r = (await ag.rina.get('/api/admin/riwayat-akses').query({ periode: 'gelombang' }).expect(200)).body;
    expect(r.items.length).toBeGreaterThanOrEqual(ev.length);
    const teks = JSON.stringify(r);
    expect(teks).not.toContain('XQ-7781');
    expect(teks).not.toContain('Rudi Hartono');
    // CSV: sel yang diawali = + - @ diberi tanda kutip tunggal.
    const csv = await biner(ag.rina.get('/api/admin/riwayat-akses/unduh')).expect(200);
    const isi = (csv.body as Buffer).toString('utf8');
    expect(isi).toContain(`'=HYPERLINK`);
    for (const baris of isi.split('\r\n')) expect(baris, baris).not.toMatch(/(^|,)"?[=+\-@]/);
    const log = await t.db.select().from(auditLogs).where(and(eq(auditLogs.companyId, t.ids.sinarId), eq(auditLogs.action, 'unduh_riwayat_akses')));
    expect(log.length).toBe(1);
  });

  // ---------------------------------------------------------------------------------------------- J (kebocoran)
  it('J. manajemen, kepala divisi, HR (agregat), admin: tanpa nama/kode/id/email peserta di semua respons dan PDF', async () => {
    const pegawai = await t.db.select({ id: employees.id, kode: employees.code, nama: employees.name, email: employees.email }).from(employees).where(eq(employees.companyId, t.ids.sinarId));
    const pemegang = new Set(
      [
        ...(await t.db.select({ e: userRoles.employeeId }).from(userRoles).where(eq(userRoles.companyId, t.ids.sinarId))).map((x) => x.e),
        ...(await t.db.select({ e: units.headEmployeeId }).from(units).where(eq(units.companyId, t.ids.sinarId))).map((x) => x.e),
      ].filter((x): x is string => !!x),
    );
    const namaPengguna = new Set((await t.db.select({ n: users.name }).from(users)).map((x) => x.n));
    // Peserta = pegawai yang bukan pemegang jabatan berakun (nama pemegang jabatan boleh tampil sebagai penanggung jawab).
    const peserta = pegawai.filter((p) => !pemegang.has(p.id) && !namaPengguna.has(p.nama));
    expect(peserta.length).toBeGreaterThan(100);
    const surel = peserta.map((p) => p.email).filter((x): x is string => !!x);
    const periksa = (label: string, teks: string, emailBoleh = false) => {
      for (const p of peserta) {
        expect(teks, `${label}: id ${p.kode}`).not.toContain(p.id);
        if (p.kode.length >= 4) expect(teks, `${label}: kode ${p.kode}`).not.toContain(p.kode);
        if (p.nama.trim().includes(' ')) expect(teks, `${label}: nama ${p.nama}`).not.toContain(p.nama);
      }
      if (!emailBoleh) for (const e of surel) expect(teks, `${label}: email ${e}`).not.toContain(e);
    };
    const get = async (a: Agent, p: string) => JSON.stringify((await a.get(p).expect(200)).body);

    const temuan = ((await ag.irawan.get('/api/hasil').expect(200)).body.hasil.temuan as { kode: string }[]).map((x) => x.kode);
    for (const p of ['/api/hasil', '/api/hasil/laporan', '/api/hasil/laporan/unduhan', '/api/program', '/api/hasil/perbandingan', ...temuan.map((k) => `/api/hasil/temuan/${k}`)])
      periksa(`manajemen ${p}`, await get(ag.irawan, p));
    for (const [n, a] of [['siti', ag.siti], ['budi', ag.budi], ['maya', ag.maya]] as const)
      for (const p of ['/api/unit/hasil', '/api/hasil/laporan', '/api/unit/program', '/api/unit/sifat-kerja', '/api/hasil/perbandingan']) periksa(`${n} ${p}`, await get(a, p));
    for (const p of ['/api/hasil', '/api/hasil/laporan', '/api/program', '/api/hr/data-identitas', '/api/hasil/perbandingan', ...temuan.map((k) => `/api/hasil/temuan/${k}`)])
      periksa(`HR agregat ${p}`, await get(ag.yuni, p));
    for (const p of ['/api/admin/riwayat-akses', '/api/admin/sifat-kerja', '/api/admin/ukur-ulang']) periksa(`admin ${p}`, await get(ag.rina, p), true);
    // Admin tidak melihat hasil.
    for (const p of ['/api/hasil', '/api/unit/hasil', '/api/hasil/laporan', '/api/program', '/api/analisis/temuan']) expect((await ag.rina.get(p)).status, p).toBe(403);

    // PDF per peran.
    for (const [n, a, sendiri] of [['manajemen', ag.irawan, 'Irawan Setiadi'], ['HR', ag.yuni, 'Yuni Astuti'], ['Operasional', ag.budi, 'Budi Santoso'], ['SDM', ag.maya, 'Maya Puspita']] as const) {
      const r = await biner(a.post('/api/hasil/laporan/pdf') as never).expect(200);
      const isi = teksPdf(r.body as Buffer);
      expect(isi, n).toContain(`Diunduh oleh ${sendiri}`);
      periksa(`PDF ${n}`, isi);
    }
  }, 240_000);

  // ---------------------------------------------------------------------------------------------- K
  it('K. batas perusahaan: id milik PT Sinar dari sesi PT lain → tidak ditemukan, tidak berubah, tidak bocor', async () => {
    const [unitSdm] = await t.db.select().from(unitWorkNatures).where(and(eq(unitWorkNatures.companyId, t.ids.sinarId), eq(unitWorkNatures.unitId, div.SDM)));
    const ob0 = (await t.db.select().from(outbox)).length;
    // Admin PT lain.
    const s1 = await ag.sari.put(`/api/admin/sifat-kerja/${div.SDM}`).send({ nilai: 'mandiri' });
    expect([404, 409]).toContain(s1.status);
    const s2 = await ag.sari.post(`/api/admin/sifat-kerja/${div.Keuangan}/ingatkan`);
    expect([404, 409]).toContain(s2.status);
    const [unitSdm2] = await t.db.select().from(unitWorkNatures).where(and(eq(unitWorkNatures.companyId, t.ids.sinarId), eq(unitWorkNatures.unitId, div.SDM)));
    expect(unitSdm2).toEqual(unitSdm);
    expect((await t.db.select().from(outbox)).length).toBe(ob0);
    const rs = (await ag.sari.get('/api/admin/riwayat-akses').expect(200)).body;
    expect(rs.items.filter((x: { kategori: string }) => x.kategori !== 'sistem')).toEqual([]);
    expect(JSON.stringify(rs)).not.toMatch(/Yuni|Fajar|Produksi/);

    // Tim analis yang juga memegang PT lain: sesi PT lain tidak bisa menyentuh objek PT Sinar.
    let [link] = await t.db.select().from(triangulationLinks).where(eq(triangulationLinks.companyId, t.ids.sinarId)).limit(1);
    if (!link) {
      const [f] = await t.db.select().from(findings).where(eq(findings.companyId, t.ids.sinarId)).limit(1);
      [link] = await t.db.insert(triangulationLinks).values({ companyId: t.ids.sinarId, waveId: t.ids.waveId, fileId: fileBiasa, findingId: f.id, direction: 'menguatkan', summary: 'Ringkasan uji.' }).returning();
    }
    const fn = ag.fajarNusa;
    const coba: [Metode, string, unknown?][] = [
      ['get', `/api/analisis/triangulasi/berkas/${fileBiasa}/isi`],
      ['put', `/api/analisis/triangulasi/berkas/${fileBiasa}/ringkasan`, { ringkasan: 'Ringkasan dari perusahaan lain yang cukup panjang.' }],
      ['post', `/api/analisis/triangulasi/berkas/${fileBiasa}/baca-ulang`],
      ['delete', `/api/analisis/triangulasi/berkas/${fileBiasa}`],
      ['post', `/api/analisis/triangulasi/kaitan/${link.id}/setujui`],
      ['post', `/api/analisis/triangulasi/kaitan/${link.id}/tolak`, { alasan: 'tidak_berkaitan' }],
      ['put', `/api/analisis/sifat-kerja/${div.Keuangan}`, { nilai: 'mandiri', alasan: 'Mencoba lintas perusahaan.' }],
      ['post', `/api/program/${programOrg}/kemajuan`, { status: 'selesai', kemajuan: 'Lintas perusahaan' }],
      ['get', '/api/analisis/temuan/T1'],
    ];
    for (const [m, p, body] of coba) {
      const r = await kirim(fn, m, p, body);
      expect([403, 404, 409], `${m} ${p}`).toContain(r.status);
      expect(JSON.stringify(r.body)).not.toMatch(/passwd|Notulen|Produksi|Keuangan/);
    }
    const [f2] = await t.db.select().from(triangulationFiles).where(eq(triangulationFiles.id, fileBiasa));
    expect(f2.deletedAt).toBeNull();
    expect(f2.analystSummary).toBeNull();
    const [l2] = await t.db.select().from(triangulationLinks).where(eq(triangulationLinks.id, link.id));
    expect(l2.status).toBe(link.status);
    const pr = await fn.get('/api/program');
    expect(JSON.stringify(pr.body)).not.toContain('Forum berbagi informasi lintas divisi');
    // Pilih peran di perusahaan lain tanpa hak → ditolak.
    await ag.sari.post('/api/auth/select').send({ companyId: t.ids.sinarId, role: 'company_admin' }).expect(403);
    // companyId/unitId/role di query tidak menimpa sesi.
    const h = (await ag.irawan.get('/api/hasil').query({ companyId: t.ids.nusaId, role: 'hr_manager' }).expect(200)).body;
    expect(h.peran).toBe('management');
    expect(h.persetujuan).toBeNull();
    // HR: catatan untuk pegawai PT lain / acak → tidak ditemukan.
    await izinIdentitas(t, uid.yuni);
    await ag.yuni.patch(`/api/hr/tindak-lanjut/${U}`).send({ status: 'selesai' }).expect(404);
  }, 120_000);

  // ---------------------------------------------------------------------------------------------- E15
  it('E15. perbandingan: per orang hanya HR + kode + sesi alasan; pembaca lain tanpa identitas; pengingat ukur ulang lintas perusahaan ditolak', async () => {
    await izinIdentitas(t, uid.yuni);
    const po = await ag.yuni.get('/api/hasil/perbandingan/per-orang');
    expect([403, 409]).toContain(po.status);
    expect(po.body.orang).toBeUndefined();
    for (const a of [ag.irawan, ag.siti, ag.fajar, ag.rina]) expect((await a.get('/api/hasil/perbandingan/per-orang')).status).toBe(403);

    // Ukur ulang dijadwalkan PT Sinar; admin PT lain tidak bisa mengirim ulang pengingatnya.
    await ag.rina.post('/api/admin/ukur-ulang/salin-kuesioner').expect(200);
    const buka = addDays(wibDate(new Date()), 70);
    await ag.rina.post('/api/admin/ukur-ulang').send({ startDate: buka, startTime: '08:00', endDate: addDays(buka, 14), endTime: '17:00' }).expect(200);
    const [rem] = await t.db.select().from(remeasureReminders).where(eq(remeasureReminders.companyId, t.ids.sinarId)).limit(1);
    expect(rem).toBeTruthy();
    await ag.sari.post(`/api/admin/ukur-ulang/pengingat/${rem.id}/kirim-ulang`).expect(404);
    // Riwayat akses tetap terlihat setelah ukur ulang dijadwalkan (gelombang baru belum dibuka).
    const ra = (await ag.rina.get('/api/admin/riwayat-akses').expect(200)).body;
    expect(ra.gelombang.nama).not.toMatch(/ukur ulang/);
    expect(ra.total).toBeGreaterThan(0);
    expect(ra.items.length).toBe(ra.total);
    expect(ra.ringkasan.bukaGelombang.jumlah).toBeGreaterThan(0);
    const su = await ag.sari.get('/api/admin/ukur-ulang');
    expect(JSON.stringify(su.body)).not.toMatch(/sinarcontoh|Sinar Contoh/);
    // Penerima pengingat ukur ulang tidak pernah dikirimi isi hasil: periksa email yang baru dibuat.
    const ob = (await t.db.select().from(outbox)).filter((m) => m.createdAt.getTime() > Date.now() - 120_000);
    const pesertaNama = (await t.db.select({ n: employees.name }).from(employees).where(and(eq(employees.companyId, t.ids.sinarId), inArray(employees.code, ['SC-0220', 'SC-0218', 'SC-0318'])))).map((x) => x.n);
    for (const m of ob) for (const n of pesertaNama) expect(`${m.subject} ${m.text}`).not.toContain(n);
  }, 120_000);
});
