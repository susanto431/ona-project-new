/**
 * Seed data contoh (fiktif) sesuai DATA-CONTOH-KANON:
 * - PT Sinar Contoh: 142 pegawai, 2 dikeluarkan, gelombang BERJALAN hari ke-8 dari 15, 97 selesai / 18 sebagian / 25 belum mulai.
 * - PT Contoh Nusantara: gelombang DRAF tanpa data pegawai (untuk mencoba alur persiapan A1–A6 dari awal).
 * Tanggal digeser relatif ke hari ini agar status "berjalan" sesuai jam server.
 * Menolak berjalan di produksi kecuali ONA_ALLOW_SEED=1.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as bcrypt from 'bcryptjs';
import { sql } from 'drizzle-orm';
import { config, REPO_ROOT } from '../config';
import { createDb, runMigrations, type Db } from './client';
import * as s from './schema';
import { encrypt, newToken, sha256 } from '../common/crypto';
import { addDays, wibAt, wibDate } from '../common/time';
import { CONSENT_TEXT, CONSENT_VERSION, LIBRARY_ITEMS } from '../common/content';

export const DEMO_PASSWORD = 'OnaDemo2026';

// PRNG deterministik
let seedState = 20270105;
const rnd = () => {
  seedState |= 0;
  seedState = (seedState + 0x6d2b79f5) | 0;
  let t = Math.imul(seedState ^ (seedState >>> 15), 1 | seedState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const ri = (n: number) => Math.floor(rnd() * n);
function shuffle<T>(a: T[]): T[] {
  const b = [...a];
  for (let i = b.length - 1; i > 0; i--) {
    const j = ri(i + 1);
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
}

const FIRST = ['Ahmad', 'Bambang', 'Citra', 'Dian', 'Eka', 'Fajri', 'Gita', 'Hadi', 'Indah', 'Joni', 'Kurnia', 'Lestari', 'Made', 'Nanda', 'Oki', 'Putri', 'Rahmat', 'Sinta', 'Taufik', 'Umi', 'Vina', 'Wawan', 'Yanti', 'Zainal', 'Arif', 'Bayu', 'Cahya', 'Dimas', 'Endah', 'Fikri', 'Galih', 'Hesti', 'Irfan', 'Jihan', 'Kevin', 'Laras', 'Mira', 'Novi', 'Prasetya', 'Rizki', 'Sekar', 'Teguh', 'Utami', 'Wulan', 'Yoga', 'Ayu', 'Bagus', 'Desi', 'Eko', 'Fauzi', 'Gilang', 'Hana', 'Ilham', 'Kartika', 'Lukman', 'Melati', 'Nugraha', 'Rani', 'Slamet', 'Tono', 'Darsih', 'Sumarni', 'Iskandar'];
const LAST = ['Saputra', 'Wibowo', 'Hidayat', 'Kusuma', 'Pratiwi', 'Siregar', 'Nasution', 'Simanjuntak', 'Lubis', 'Harahap', 'Setiadi', 'Permana', 'Utomo', 'Susanto', 'Wijayanti', 'Rahman', 'Hakim', 'Firmansyah', 'Syahputra', 'Maulana', 'Anggraini', 'Purnomo', 'Suryadi', 'Hasibuan', 'Ginting', 'Tarigan', 'Sembiring', 'Halim', 'Gunadi', 'Prakoso'];

type Status = 'complete' | 'partial' | 'not_started' | 'excluded';
type Ch = 'email' | 'whatsapp' | 'account';
type Person = {
  code: string; name: string; position: string; div: string; dept: string; branch: string;
  status?: Status; steps?: number; channel?: Ch; character?: boolean; whatsapp?: string; email?: string;
};

const DIVS: { name: string; total: number; depts: [string, number][]; complete: number; partial: number; notStarted: number; prefix: number; head: string }[] = [
  { name: 'Operasional', total: 38, depts: [['Kantor Divisi', 4], ['Gudang & Logistik', 14], ['Armada', 9], ['Distribusi', 11]], complete: 24, partial: 5, notStarted: 8, prefix: 2, head: 'SC-0101' },
  { name: 'Produksi', total: 41, depts: [['Kantor Divisi', 3], ['Lini Produksi', 22], ['Kontrol Mutu', 9], ['Pemeliharaan', 7]], complete: 24, partial: 6, notStarted: 10, prefix: 3, head: 'SC-0102' },
  { name: 'Pemasaran', total: 22, depts: [['Pemasaran', 12], ['Penjualan', 10]], complete: 16, partial: 3, notStarted: 3, prefix: 4, head: 'SC-0103' },
  { name: 'Teknologi Informasi', total: 18, depts: [['Teknologi Informasi', 18]], complete: 14, partial: 2, notStarted: 2, prefix: 5, head: 'SC-0104' },
  { name: 'Keuangan', total: 14, depts: [['Keuangan', 14]], complete: 10, partial: 2, notStarted: 2, prefix: 6, head: 'SC-0105' },
  { name: 'SDM', total: 9, depts: [['SDM', 9]], complete: 9, partial: 0, notStarted: 0, prefix: 7, head: 'SC-0106' },
];

const CHARACTERS: Person[] = [
  { code: 'SC-0001', name: 'Rina Wulandari', position: 'Staf SDM', div: 'SDM', dept: 'SDM', branch: 'Jakarta', status: 'complete', channel: 'email' },
  { code: 'SC-0101', name: 'Budi Santoso', position: 'Kepala Divisi Operasional', div: 'Operasional', dept: 'Kantor Divisi', branch: 'Jakarta', status: 'complete', channel: 'email' },
  { code: 'SC-0102', name: 'Siti Rahmawati', position: 'Kepala Divisi Produksi', div: 'Produksi', dept: 'Kantor Divisi', branch: 'Surabaya', status: 'complete', channel: 'email' },
  { code: 'SC-0103', name: 'Andreas Wijaya', position: 'Kepala Divisi Pemasaran', div: 'Pemasaran', dept: 'Pemasaran', branch: 'Jakarta', status: 'complete', channel: 'email' },
  { code: 'SC-0104', name: 'Dewi Lestari', position: 'Kepala Divisi Teknologi Informasi', div: 'Teknologi Informasi', dept: 'Teknologi Informasi', branch: 'Jakarta', status: 'complete', channel: 'email' },
  { code: 'SC-0105', name: 'Hendra Gunawan', position: 'Kepala Divisi Keuangan', div: 'Keuangan', dept: 'Keuangan', branch: 'Jakarta', status: 'partial', steps: 4, channel: 'email' },
  { code: 'SC-0106', name: 'Maya Puspita', position: 'Kepala Divisi SDM', div: 'SDM', dept: 'SDM', branch: 'Jakarta', status: 'complete', channel: 'email' },
  { code: 'SC-0217', name: 'Dedi Kurniawan', position: 'Staf Gudang', div: 'Operasional', dept: 'Gudang & Logistik', branch: 'Surabaya', status: 'not_started', channel: 'whatsapp', whatsapp: '0812-3456-4471' },
  { code: 'SC-0218', name: 'Andi Pratama', position: 'Staf Gudang', div: 'Operasional', dept: 'Gudang & Logistik', branch: 'Surabaya', status: 'complete', channel: 'whatsapp', whatsapp: '0813-5520-1186' },
  { code: 'SC-0219', name: 'Fitri Handayani', position: 'Admin Gudang', div: 'Operasional', dept: 'Gudang & Logistik', branch: 'Surabaya', status: 'not_started', channel: 'whatsapp' },
  { code: 'SC-0220', name: 'Dedy Saputra', position: 'Supervisor Gudang', div: 'Operasional', dept: 'Gudang & Logistik', branch: 'Medan', status: 'complete', channel: 'email' },
  { code: 'SC-0231', name: 'Joko Susilo', position: 'Pengemudi', div: 'Operasional', dept: 'Armada', branch: 'Surabaya', status: 'not_started', channel: 'whatsapp' },
  { code: 'SC-0242', name: 'Yusuf Ramadhan', position: 'Staf Distribusi', div: 'Operasional', dept: 'Distribusi', branch: 'Medan', status: 'partial', steps: 4, channel: 'whatsapp' },
  { code: 'SC-0250', name: 'Ratna Sari', position: 'Staf Distribusi', div: 'Operasional', dept: 'Distribusi', branch: 'Surabaya', status: 'excluded' },
  { code: 'SC-0305', name: 'Rudi Hartono', position: 'Operator Produksi', div: 'Produksi', dept: 'Lini Produksi', branch: 'Medan', status: 'not_started', channel: 'account' },
  { code: 'SC-0306', name: 'Sri Wahyuni', position: 'Operator Produksi', div: 'Produksi', dept: 'Lini Produksi', branch: 'Surabaya', status: 'not_started', channel: 'account' },
  { code: 'SC-0318', name: 'Lina Marlina', position: 'Staf Kontrol Mutu', div: 'Produksi', dept: 'Kontrol Mutu', branch: 'Medan', status: 'partial', steps: 2, channel: 'whatsapp' },
  { code: 'SC-0330', name: 'Wahyu Prasetyo', position: 'Operator Produksi', div: 'Produksi', dept: 'Lini Produksi', branch: 'Medan', status: 'excluded' },
  { code: 'SC-0402', name: 'Nur Aisyah', position: 'Staf Pemasaran Digital', div: 'Pemasaran', dept: 'Pemasaran', branch: 'Jakarta', status: 'complete', channel: 'email' },
  { code: 'SC-0511', name: 'Agus Setiawan', position: 'Teknisi Jaringan', div: 'Teknologi Informasi', dept: 'Teknologi Informasi', branch: 'Jakarta', status: 'partial', steps: 1, channel: 'email' },
  { code: 'SC-0603', name: 'Tini Rahayu', position: 'Staf Akuntansi', div: 'Keuangan', dept: 'Keuangan', branch: 'Jakarta', status: 'not_started', channel: 'email' },
].map((p) => ({ ...p, character: true }) as Person);

const POSITIONS: Record<string, string[]> = {
  'Kantor Divisi': ['Staf Administrasi', 'Koordinator'],
  'Gudang & Logistik': ['Staf Gudang', 'Checker Gudang', 'Admin Gudang'],
  Armada: ['Pengemudi', 'Koordinator Armada'],
  Distribusi: ['Staf Distribusi', 'Koordinator Distribusi'],
  'Lini Produksi': ['Operator Produksi', 'Leader Lini'],
  'Kontrol Mutu': ['Staf Kontrol Mutu', 'Analis Mutu'],
  Pemeliharaan: ['Teknisi Mesin', 'Supervisor Pemeliharaan'],
  Pemasaran: ['Staf Pemasaran', 'Spesialis Merek'],
  Penjualan: ['Staf Penjualan', 'Account Executive'],
  'Teknologi Informasi': ['Pengembang Aplikasi', 'Staf Dukungan TI', 'Analis Sistem'],
  Keuangan: ['Staf Akuntansi', 'Staf Pajak', 'Kasir'],
  SDM: ['Staf SDM', 'Staf Rekrutmen'],
};
const BRANCHES = ['Jakarta', 'Jakarta', 'Surabaya', 'Medan'];

function slugName(n: string) {
  return n.toLowerCase().replace(/[^a-z ]/g, '').trim().replace(/\s+/g, '.');
}

function buildPeople(): Person[] {
  const used = new Set(CHARACTERS.map((c) => c.name));
  const usedCodes = new Set(CHARACTERS.map((c) => c.code));
  const people: Person[] = [...CHARACTERS];
  const nextCode: Record<number, number> = {};
  for (const d of DIVS) {
    for (const [dept, n] of d.depts) {
      const have = people.filter((p) => p.div === d.name && p.dept === dept).length;
      for (let i = have; i < n; i++) {
        let name = '';
        do name = `${FIRST[ri(FIRST.length)]} ${LAST[ri(LAST.length)]}`; while (used.has(name));
        used.add(name);
        let code = '';
        do {
          nextCode[d.prefix] = (nextCode[d.prefix] ?? 10) + 1;
          code = `SC-0${d.prefix}${String(nextCode[d.prefix]).padStart(2, '0')}`;
        } while (usedCodes.has(code));
        usedCodes.add(code);
        const pos = POSITIONS[dept] ?? ['Staf'];
        people.push({ code, name, position: pos[ri(pos.length)], div: d.name, dept, branch: BRANCHES[ri(BRANCHES.length)] });
      }
    }
  }
  // Status per divisi sesuai kanon
  for (const d of DIVS) {
    const inDiv = people.filter((p) => p.div === d.name && p.status !== 'excluded');
    const fixed = { complete: 0, partial: 0, not_started: 0 } as Record<string, number>;
    inDiv.filter((p) => p.status).forEach((p) => fixed[p.status as string]++);
    const pool: Status[] = shuffle([
      ...Array(d.complete - fixed.complete).fill('complete'),
      ...Array(d.partial - fixed.partial).fill('partial'),
      ...Array(d.notStarted - fixed.not_started).fill('not_started'),
    ]);
    for (const p of inDiv.filter((x) => !x.status)) {
      p.status = pool.pop();
      if (p.status === 'partial') p.steps = 1 + ri(5);
    }
  }
  // Kanal: total diundang email 94, WA 38, akun 8; belum selesai email 14, WA 23, akun 6
  const assign = (st: Status[], counts: Record<Ch, number>) => {
    const free = people.filter((p) => st.includes(p.status!) && !p.channel);
    const fixed = people.filter((p) => st.includes(p.status!) && p.channel);
    const need = { ...counts };
    fixed.forEach((p) => need[p.channel!]--);
    const pool: Ch[] = shuffle([...Array(need.email).fill('email'), ...Array(need.whatsapp).fill('whatsapp'), ...Array(need.account).fill('account')]);
    if (pool.length !== free.length) throw new Error(`kanal tidak seimbang ${pool.length} vs ${free.length}`);
    free.forEach((p) => (p.channel = pool.pop()));
  };
  assign(['partial', 'not_started'], { email: 14, whatsapp: 23, account: 6 });
  assign(['complete'], { email: 80, whatsapp: 15, account: 2 });
  const usedWa = new Set(people.map((p) => p.whatsapp).filter((x): x is string => !!x));
  for (const p of people) {
    if (p.channel === 'email' || (p.status === 'excluded' && p.code === 'SC-0330')) p.email ??= `${slugName(p.name)}@sinarcontoh.example`;
    if (p.channel === 'whatsapp' && !p.whatsapp) {
      // Nomor contoh unik: tidak ada dua pegawai dengan nomor yang sama.
      let n: string;
      do n = `08${11 + ri(9)}-${1000 + ri(9000)}-${1000 + ri(9000)}`;
      while (usedWa.has(n));
      p.whatsapp = n;
    }
    if (p.whatsapp) usedWa.add(p.whatsapp);
  }
  return people;
}

/** Isi data contoh ke database yang SUDAH dimigrasi. Dipakai skrip seed dan tes (PGlite di memori). */
export async function seedDemo(db: Db, opts: { writeFile?: boolean; quiet?: boolean; hariIni?: string } = {}) {
  seedState = 20270105;

  const pw = await bcrypt.hash(DEMO_PASSWORD, 12);
  const now = new Date();
  /** "Hari ini" prototipe G1 (Selasa 12 Jan 2027). Bawaan = tanggal WIB sekarang; skenario G2 menggesernya. */
  const today = opts.hariIni ?? wibDate(now);
  const startDay = addDays(today, -7);
  const endDay = addDays(today, 7);
  const prepDay = addDays(today, -13);
  const lockDay = addDays(today, -14);
  // Pengingat hanya Senin–Jumat: "pengingat terakhir" jatuh pada hari kerja terakhir (hari ini bila hari kerja).
  const isWorkday = (d: string) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay());
  let remindDay = today;
  while (!isWorkday(remindDay)) remindDay = addDays(remindDay, -1);
  // Empat hari kerja sebelum remindDay (setelah hari mulai) untuk riwayat pengingat Dedi.
  const earlierWorkdays: string[] = [];
  for (let d = addDays(remindDay, -1); earlierWorkdays.length < 4 && d > startDay; d = addDays(d, -1)) if (isWorkday(d)) earlierWorkdays.unshift(d);

  // ---------- Perusahaan ----------
  const [sinar] = await db.insert(s.companies).values({ name: 'PT Sinar Contoh', slug: 'sinar-contoh', unitHeadTitle: 'Kepala divisi' }).returning();
  const [nusa] = await db.insert(s.companies).values({ name: 'PT Contoh Nusantara', slug: 'contoh-nusantara', unitHeadTitle: 'Kepala divisi' }).returning();

  // ---------- Unit ----------
  const divId: Record<string, string> = {};
  const deptId: Record<string, string> = {};
  for (const d of DIVS) {
    const [u] = await db.insert(s.units).values({ companyId: sinar.id, name: d.name, kind: 'division' }).returning();
    divId[d.name] = u.id;
    for (const [dept] of d.depts) {
      const [x] = await db.insert(s.units).values({ companyId: sinar.id, name: dept, kind: 'department', parentId: u.id }).returning();
      deptId[`${d.name}/${dept}`] = x.id;
    }
  }

  // ---------- Pegawai ----------
  const people = buildPeople();
  const empId: Record<string, string> = {};
  for (const p of people) {
    const [e] = await db
      .insert(s.employees)
      .values({
        companyId: sinar.id, code: p.code, name: p.name, position: p.position,
        level: /Kepala Divisi/.test(p.position) ? 'Kepala divisi' : /Supervisor|Koordinator|Leader/.test(p.position) ? 'Penyelia' : 'Staf',
        divisionId: divId[p.div], departmentId: deptId[`${p.div}/${p.dept}`], branch: p.branch,
        email: p.email ?? null, whatsapp: p.whatsapp ?? null,
        joinedAt: `${2015 + ri(10)}-${String(1 + ri(12)).padStart(2, '0')}-01`,
      })
      .returning({ id: s.employees.id });
    empId[p.code] = e.id;
  }
  for (const d of DIVS) await db.update(s.units).set({ headEmployeeId: empId[d.head] }).where(sql`${s.units.id} = ${divId[d.name]}`);

  // ---------- Pengguna platform ----------
  const mkUser = async (email: string, name: string, usable = true) =>
    (await db.insert(s.users).values({
      email, name, passwordHash: usable ? pw : await bcrypt.hash(newToken(), 4),
      termsAcceptedVersion: usable ? CONSENT_VERSION : null, termsAcceptedAt: usable ? wibAt(prepDay, '09:00') : null,
      dataProcessingAcceptedAt: usable ? wibAt(prepDay, '09:00') : null,
    }).returning())[0];
  const rina = await mkUser('rina@sinarcontoh.example', 'Rina Wulandari');
  const fajar = await mkUser('fajar@mitra-analis.example', 'Fajar Nugroho');
  await db.update(s.users).set({ termsAcceptedAt: null, termsAcceptedVersion: null }).where(sql`${s.users.id} = ${fajar.id}`);
  const sari = await mkUser('sari@contohnusantara.example', 'Sari Anggraini');
  await db.insert(s.userRoles).values([
    { userId: rina.id, companyId: sinar.id, role: 'company_admin', employeeId: empId['SC-0001'], acceptedAt: wibAt(prepDay, '08:00') },
    { userId: fajar.id, companyId: sinar.id, role: 'analyst', isPartner: true, expiresAt: new Date('2027-03-31T10:00:00Z'), acceptedAt: wibAt(prepDay, '08:00'), createdBy: rina.id },
    { userId: fajar.id, companyId: nusa.id, role: 'analyst', isPartner: true, expiresAt: new Date('2027-03-31T10:00:00Z'), acceptedAt: wibAt(prepDay, '08:00'), createdBy: sari.id },
    { userId: sari.id, companyId: nusa.id, role: 'company_admin', acceptedAt: wibAt(prepDay, '08:00') },
  ]);
  // Admin platform contoh (tim HCC, MVP-D1/D2): wajib kode email saat masuk dari perangkat baru. Hanya data lokal.
  const platformAdmin = await mkUser('admin.platform@hcc.co.id', 'Admin Platform Contoh');
  await db.insert(s.platformAdmins).values({ userId: platformAdmin.id, invitedAt: wibAt(lockDay, '09:00'), acceptedAt: wibAt(lockDay, '10:00'), createdAt: wibAt(lockDay, '09:00') });
  const heads: [string, string, string, boolean][] = [
    ['SC-0101', 'budi@sinarcontoh.example', 'Budi Santoso', true],
    ['SC-0102', 'siti@sinarcontoh.example', 'Siti Rahmawati', true],
    ['SC-0103', 'andreas@sinarcontoh.example', 'Andreas Wijaya', true],
    ['SC-0104', 'dewi@sinarcontoh.example', 'Dewi Lestari', true],
    ['SC-0105', 'hendra@sinarcontoh.example', 'Hendra Gunawan', false],
    ['SC-0106', 'maya@sinarcontoh.example', 'Maya Puspita', false],
  ];
  for (const [code, email, name, invited] of heads) {
    const u = await mkUser(email, name, invited);
    const d = DIVS.find((x) => x.head === code)!;
    await db.insert(s.userRoles).values({
      userId: u.id, companyId: sinar.id, role: 'unit_head', unitId: divId[d.name], employeeId: empId[code],
      invitedAt: invited ? wibAt(prepDay, '10:00') : null, acceptedAt: invited ? wibAt(prepDay, '11:00') : null, createdBy: rina.id,
    });
    await db.update(s.employees).set({ email }).where(sql`${s.employees.id} = ${empId[code]}`);
  }
  await db.update(s.employees).set({ email: 'rina@sinarcontoh.example' }).where(sql`${s.employees.id} = ${empId['SC-0001']}`);

  // ---------- Gelombang berjalan ----------
  const [wave] = await db
    .insert(s.waves)
    .values({
      companyId: sinar.id, name: 'Survei jaringan kerja 2027', status: 'running',
      startsAt: wibAt(startDay, '08:00'), endsAt: wibAt(endDay, '17:00'),
      scheduleSavedAt: wibAt(prepDay, '14:00'), scheduledBy: rina.id, scheduledAt: wibAt(prepDay, '15:10'),
      lastReminderRunAt: wibAt(remindDay, '09:00'),
    })
    .returning();
  const consentHash = sha256(CONSENT_TEXT.join('\n'));
  const [q] = await db
    .insert(s.questionnaires)
    .values({
      companyId: sinar.id, waveId: wave.id, items: LIBRARY_ITEMS, consentVersion: CONSENT_VERSION,
      contentHash: sha256(JSON.stringify(LIBRARY_ITEMS)), lockedAt: wibAt(lockDay, '16:00'), lockedBy: fajar.id,
    })
    .returning();
  for (const code of ['SC-0330', 'SC-0250']) {
    await db.insert(s.waveExclusions).values({ waveId: wave.id, companyId: sinar.id, employeeId: empId[code], reason: 'long_leave', note: 'Cuti panjang selama masa pengumpulan', createdBy: rina.id, createdAt: wibAt(addDays(today, -14), '10:00') });
  }
  for (const p of people) {
    await db.insert(s.waveEmployeeSnapshots).values({
      waveId: wave.id, companyId: sinar.id, employeeId: empId[p.code], code: p.code, name: p.name, position: p.position,
      division: p.div, department: p.dept, branch: p.branch, invited: p.status !== 'excluded', tenureMonths: 12 + ri(100),
    });
  }

  // ---------- Responden, token, jawaban ----------
  const links: string[] = [];
  const invited = people.filter((p) => p.status !== 'excluded');
  const sameDept = (p: Person) => invited.filter((x) => x.dept === p.dept && x.div === p.div && x.code !== p.code);
  const others = (p: Person) => people.filter((x) => x.code !== p.code);
  const accounts: string[] = [];
  for (const p of invited) {
    const startedOffset = ri(7);
    const startedAt = p.status === 'not_started' ? null : wibAt(addDays(startDay, startedOffset), `${String(8 + ri(9)).padStart(2, '0')}:${String(ri(60)).padStart(2, '0')}`);
    const [r] = await db
      .insert(s.respondents)
      .values({
        companyId: sinar.id, waveId: wave.id, employeeId: empId[p.code], channel: p.channel!,
        status: p.status as 'complete' | 'partial' | 'not_started',
        stepsDone: p.status === 'complete' ? 6 : p.status === 'partial' ? p.steps ?? 1 : 0,
        orderSeed: 1 + ri(2_000_000_000),
        startedAt, submittedAt: p.status === 'complete' ? new Date(startedAt!.getTime() + (10 + ri(20)) * 60000) : null,
        lastOpenedAt: startedAt,
      })
      .returning();
    const raw = newToken();
    await db.insert(s.accessTokens).values({ companyId: sinar.id, respondentId: r.id, tokenHash: sha256(raw), tokenEnc: encrypt(raw), createdAt: wibAt(prepDay, '15:10') });
    if (['SC-0217', 'SC-0105', 'SC-0218', 'SC-0242', 'SC-0603', 'SC-0219'].includes(p.code)) {
      links.push(`${p.name} (${p.code}, ${p.status}): ${config.appUrl}/r/${raw}`);
    }
    if (p.channel === 'account') {
      const username = slugName(p.name);
      const initial = `${p.code.slice(3)}-Awal-${ri(9000) + 1000}x`;
      await db.insert(s.respondentAccounts).values({
        respondentId: r.id, companyId: sinar.id, username, passwordHash: await bcrypt.hash(initial, 10),
        mustChangePassword: true, initialPasswordExpiresAt: wibAt(addDays(today, 7), '23:59') /* demo: masih berlaku 7 hari agar B1c bisa dicoba */,
      });
      accounts.push(`${p.name}: username ${username} · kata sandi awal ${initial}`);
    }
    if (p.status !== 'not_started') {
      await db.insert(s.consents).values({
        companyId: sinar.id, respondentId: r.id, documentVersion: CONSENT_VERSION, textHash: consentHash, agreed: true,
        researchOptIn: rnd() < 0.7, createdAt: startedAt!,
      });
      const steps = p.status === 'complete' ? 6 : p.steps ?? 1;
      for (let i = 0; i < 6; i++) {
        const item = LIBRARY_ITEMS[i];
        const answered = i < steps;
        let status: 'unanswered' | 'none' | 'picked' = 'unanswered';
        if (answered) {
          const k = rnd() < 0.06 ? 0 : 1 + ri(5);
          status = k === 0 ? 'none' : 'picked';
          const cand = shuffle(rnd() < 0.75 ? sameDept(p) : others(p)).slice(0, k);
          let order = 0;
          for (const c of cand) {
            await db.insert(s.picks).values({ companyId: sinar.id, respondentId: r.id, questionnaireId: q.id, itemCode: item.code, peerEmployeeId: empId[c.code], shownOrder: order++, createdAt: startedAt! });
          }
        }
        await db.insert(s.answerItems).values({ companyId: sinar.id, respondentId: r.id, itemCode: item.code, status, updatedAt: startedAt ?? now });
      }
    }
    // Undangan
    await db.insert(s.dispatches).values({
      companyId: sinar.id, waveId: wave.id, respondentId: r.id, kind: 'invitation', channel: p.channel!,
      mode: p.channel === 'email' ? 'auto' : 'manual', status: p.channel === 'email' ? 'sent' : 'marked_sent',
      actorUserId: p.channel === 'email' ? null : rina.id, createdAt: wibAt(startDay, '08:00'), sentAt: wibAt(startDay, p.channel === 'email' ? '08:00' : '08:40'),
    });
    // Pengingat terakhir (hari kerja terakhir) 09.00 untuk yang belum selesai
    if (p.status !== 'complete') {
      if (p.channel === 'email') {
        await db.insert(s.dispatches).values({ companyId: sinar.id, waveId: wave.id, respondentId: r.id, kind: 'reminder', channel: 'email', mode: 'auto', status: 'sent', createdAt: wibAt(remindDay, '09:00'), sentAt: wibAt(remindDay, '09:00') });
      } else if (p.channel === 'whatsapp') {
        const marked = !['SC-0219', 'SC-0231'].includes(p.code);
        await db.insert(s.dispatches).values({ companyId: sinar.id, waveId: wave.id, respondentId: r.id, kind: 'reminder', channel: 'whatsapp', mode: 'manual', status: marked ? 'marked_sent' : 'queued', actorUserId: marked ? rina.id : null, createdAt: wibAt(remindDay, '09:00'), sentAt: marked ? wibAt(remindDay, `09:${String(5 + ri(40)).padStart(2, '0')}`) : null });
      }
    }
    if (p.code === 'SC-0217') {
      // Dedi: undangan + 4 pengingat sebelumnya + pengingat hari ini = 6 kali ditandai terkirim, tautan belum pernah dibuka
      for (const day of earlierWorkdays) {
        await db.insert(s.dispatches).values({ companyId: sinar.id, waveId: wave.id, respondentId: r.id, kind: 'reminder', channel: 'whatsapp', mode: 'manual', status: 'marked_sent', actorUserId: rina.id, createdAt: wibAt(day, '09:00'), sentAt: wibAt(day, '09:20') });
      }
    }
  }

  // ---------- Progres harian & gambar keadaan unit ----------
  const pct = [12, 25, 38, 47, 50, 51, 60];
  for (let i = 0; i < pct.length; i++) {
    await db.insert(s.waveDailyProgress).values({ companyId: sinar.id, waveId: wave.id, day: addDays(startDay, i), invited: 140, complete: Math.round((pct[i] * 140) / 100) });
  }
  await db.insert(s.waveDailyProgress).values({ companyId: sinar.id, waveId: wave.id, day: today, invited: 140, complete: 97 });
  const opsPct = [14, 27, 35, 43, 46, 46, 65];
  for (const d of DIVS) {
    const inv = d.total - (d.name === 'Operasional' || d.name === 'Produksi' ? 1 : 0);
    for (let i = 0; i < 7; i++) {
      const done = d.name === 'Operasional' ? Math.round((opsPct[i] * inv) / 100) : Math.round((d.complete * pct[i]) / 69.3);
      const c = Math.min(done, d.complete);
      await db.insert(s.unitDailySnapshots).values({ companyId: sinar.id, waveId: wave.id, unitId: divId[d.name], day: addDays(startDay, i), invited: inv, complete: c, percent: Math.round((c * 100) / inv) });
    }
  }

  // ---------- Riwayat perubahan contoh ----------
  await db.insert(s.auditLogs).values([
    { companyId: sinar.id, actorUserId: fajar.id, actorLabel: 'Fajar Nugroho', action: 'kunci_kuesioner', objectType: 'questionnaire', objectId: q.id, createdAt: wibAt(lockDay, '16:00') },
    { companyId: sinar.id, actorUserId: rina.id, actorLabel: 'Rina Wulandari', action: 'jadwalkan_pengumpulan', objectType: 'wave', objectId: wave.id, createdAt: wibAt(prepDay, '15:10') },
  ]);

  // ---------- PT Contoh Nusantara: gelombang draf ----------
  const [w2] = await db.insert(s.waves).values({ companyId: nusa.id, name: 'Survei jaringan kerja 2027', status: 'draft' }).returning();
  await db.insert(s.questionnaires).values({ companyId: nusa.id, waveId: w2.id, items: LIBRARY_ITEMS, consentVersion: CONSENT_VERSION });

  // ---------- Berkas bantu lokal (gitignored) ----------
  const out = [
    'Akun demo lokal Capture Network (fiktif, hanya untuk komputer ini)',
    `Kata sandi semua pengguna platform: ${DEMO_PASSWORD}`,
    '',
    'Admin perusahaan PT Sinar Contoh (gelombang berjalan): rina@sinarcontoh.example',
    'Kepala divisi Operasional: budi@sinarcontoh.example',
    'Tim analis (verifikasi dua langkah, 2 perusahaan): fajar@mitra-analis.example',
    'Admin perusahaan PT Contoh Nusantara (gelombang draf, mulai dari unggah data): sari@contohnusantara.example',
    'Admin platform HCC (verifikasi dua langkah, halaman /platform): admin.platform@hcc.co.id',
    '',
    'Tautan pribadi responden contoh:',
    ...links,
    '',
    'Akun responden (cara masuk akun):',
    ...accounts,
    '',
    `Masuk responden dengan akun: ${config.appUrl}/isi/masuk?p=sinar-contoh`,
  ].join('\n');
  if (opts.writeFile) {
    const dir = path.join(REPO_ROOT, '.data');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'akun-demo.txt'), out);
  }
  if (!opts.quiet) console.log(out);
  return { sinarId: sinar.id, nusaId: nusa.id, waveId: wave.id, draftWaveId: w2.id, empId, platformAdminId: platformAdmin.id, akunDemo: out };
}

async function main() {
  if (config.isProd && process.env.ONA_ALLOW_SEED !== '1') throw new Error('Seed data contoh tidak dijalankan di produksi.');
  const h = await createDb();
  // Data contoh (kata sandi publik) tidak boleh masuk ke PostgreSQL produksi tanpa sengaja.
  if (h.kind === 'pg' && !process.argv.includes('--data-contoh-ke-postgres')) {
    await h.close();
    throw new Error('DATABASE_URL menunjuk PostgreSQL. Data contoh hanya untuk PGlite lokal (kosongkan DATABASE_URL di .env.local).');
  }
  await runMigrations(h);
  const [{ n }] = (await h.db.execute(sql`select count(*)::int as n from companies`)).rows as { n: number }[];
  if (n > 0 && !process.argv.includes('--force')) {
    console.log('Database sudah berisi data. Jalankan "npm run db:reset" untuk mengosongkan lalu seed ulang.');
    await h.close();
    return;
  }
  // Skenario: bawaan G1 (pengumpulan berjalan). `--skenario g2` (atau ONA_SKENARIO=g2) = G2, pengumpulan sudah ditutup.
  // `--hari-ini=YYYY-MM-DD` (atau ONA_HARI_INI) menggeser "hari ini" prototipe (G1: Sel 12 Jan 2027, G2: Rab 27 Jan 2027).
  const arg = (nama: string) => {
    const sama = process.argv.find((x) => x.startsWith(`--${nama}=`));
    const i = process.argv.indexOf(`--${nama}`);
    return sama ? sama.slice(nama.length + 3) : i >= 0 ? process.argv[i + 1] : undefined;
  };
  const skenario = arg('skenario') ?? process.env.ONA_SKENARIO ?? 'g1';
  const hariIniArg = arg('hari-ini') ?? process.env.ONA_HARI_INI;
  if (hariIniArg && !/^\d{4}-\d{2}-\d{2}$/.test(hariIniArg)) throw new Error('Format --hari-ini=YYYY-MM-DD.');
  if (skenario === 'g2') {
    const { seedG2 } = await import('./seed-g2');
    await seedG2(h.db, { writeFile: true, hariIni: hariIniArg });
  } else if (skenario === 'g1') {
    await seedDemo(h.db, { writeFile: true, hariIni: hariIniArg });
  } else {
    await h.close();
    throw new Error(`Skenario "${skenario}" tidak dikenal. Pilih g1 atau g2.`);
  }
  console.log(`\nTersimpan juga di ${path.join(REPO_ROOT, '.data', 'akun-demo.txt')}`);
  await h.close();
}

if (require.main === module) main().catch((e) => {
  console.error(e);
  process.exit(1);
});
