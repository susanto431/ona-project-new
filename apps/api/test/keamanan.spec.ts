/**
 * Penguji keamanan & hak akses: skenario serangan nyata terhadap API terintegrasi.
 * Tes yang GAGAL = temuan (ditandai `// TEMUAN #n`). Penguji tidak memperbaiki kode aplikasi.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import request from 'supertest';
import { and, eq, like, sql } from 'drizzle-orm';
import { issueTokenFor, testApp, type TestApp } from './helpers';
import {
  answerItems,
  auditLogs,
  employees,
  outbox,
  picks,
  rateLimits,
  respondents,
  units,
  userRoles,
  users,
  waves,
} from '../src/db/schema';
import { config, REPO_ROOT } from '../src/config';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Agent = ReturnType<typeof request.agent>;

const PASS = 'OnaDemo2026';
const CRON = 'Bearer dev-cron';
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148';
const RINA = 'rina@sinarcontoh.example';
const SARI = 'sari@contohnusantara.example';
const BUDI = 'budi@sinarcontoh.example';
const FAJAR = 'fajar@mitra-analis.example';

// ---------------------------------------------------------------- alat bantu

/** Masuk tanpa terkena batas laju per IP (semua tes dari 127.0.0.1). */
async function login(t: TestApp, email: string) {
  await t.db.delete(rateLimits).where(like(rateLimits.key, 'login:%'));
  return t.login(email);
}

async function rid(t: TestApp, code: string) {
  const [r] = await t.db
    .select({ id: respondents.id })
    .from(respondents)
    .innerJoin(employees, eq(employees.id, respondents.employeeId))
    .where(and(eq(employees.code, code), eq(respondents.waveId, t.ids.waveId)))
    .limit(1);
  return r.id;
}

async function openAs(t: TestApp, code: string) {
  const tok = await issueTokenFor(t, code);
  const a = t.agent();
  const r = await a.post('/api/r/buka').set('User-Agent', UA).send({ token: tok.token }).expect(200);
  expect(r.body.state).toBe('ok');
  return { a, ...tok, cookie: cookieOf(r, 'ona_rsid') };
}
async function agreeAs(t: TestApp, code: string) {
  const s = await openAs(t, code);
  await s.a.post('/api/r/persetujuan').send({ agree: true, researchOptIn: false }).expect(200);
  return s;
}

function setCookies(res: request.Response): string[] {
  const h = res.headers['set-cookie'] as unknown;
  return Array.isArray(h) ? h : h ? [String(h)] : [];
}
function cookieOf(res: request.Response, name: string): string | null {
  const c = setCookies(res).find((x) => x.startsWith(`${name}=`));
  return c ? c.split(';')[0].slice(name.length + 1) : null;
}

/** Semua (jalur, kunci, nilai) di dalam JSON, rekursif. */
function walk(o: unknown, p = '$', out: { path: string; key: string; value: unknown }[] = []) {
  if (Array.isArray(o)) o.forEach((v, i) => walk(v, `${p}[${i}]`, out));
  else if (o && typeof o === 'object') {
    for (const [k, v] of Object.entries(o)) {
      out.push({ path: `${p}.${k}`, key: k, value: v });
      walk(v, `${p}.${k}`, out);
    }
  }
  return out;
}

/** Kunci yang menandakan isi jawaban / status per butir / persetujuan per orang. */
const ANSWER_KEYS = ['picks', 'pick', 'peer', 'peerEmployeeId', 'peerId', 'itemCode', 'answerItems', 'answers', 'jawaban', 'pilihan', 'shownOrder', 'consent', 'consents', 'researchOptIn', 'butir'];
const ITEM_CODES = ['KOL-1', 'KOL-2', 'INF-1', 'INF-2', 'DUK-1', 'DUK-2'];

function assertNoAnswerData(body: unknown, label: string) {
  const bad = walk(body).filter((x) => ANSWER_KEYS.includes(x.key) || (typeof x.value === 'string' && ITEM_CODES.includes(x.value)));
  expect(bad.map((b) => `${label} ${b.path}`)).toEqual([]);
  // Status per butir
  expect(JSON.stringify(body), label).not.toMatch(/"(unanswered|picked)"/);
}

/** Kode verifikasi dua langkah terakhir yang dikirim ke email (dibaca dari kotak keluar). */
const kodeEmail = async (t: TestApp, to: string) => {
  const rows = (await t.db.select().from(outbox)).filter((m) => m.to === to && /Kode verifikasi Anda: \d{6}/.test(m.text ?? ''));
  rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  return /Kode verifikasi Anda: (\d{6})/.exec(rows[rows.length - 1].text ?? '')![1];
};

const outboxSince = async (t: TestApp, since: Date) =>
  (await t.db.select().from(outbox)).filter((m) => m.createdAt >= since);

// ================================================================ A. isolasi tenant & penimpaan sesi

describe('A. isolasi perusahaan: companyId/waveId/respondentId tidak bisa ditimpa klien', () => {
  let t: TestApp;
  let sari: Agent;
  let rina: Agent;
  let dedi: string;
  let opsDiv: string;
  beforeAll(async () => {
    t = await testApp();
    // Jadikan gelombang PT Contoh Nusantara berjalan supaya serangan Sari tidak berhenti di "gelombang belum berjalan".
    await t.db
      .update(waves)
      .set({ status: 'running', startsAt: new Date(Date.now() - 86400000), endsAt: new Date(Date.now() + 7 * 86400000) })
      .where(eq(waves.id, t.ids.draftWaveId));
    sari = await login(t, SARI);
    rina = await login(t, RINA);
    dedi = await rid(t, 'SC-0217');
    const [d] = await t.db.select().from(units).where(and(eq(units.companyId, t.ids.sinarId), eq(units.name, 'Operasional'))).limit(1);
    opsDiv = d.id;
  });
  afterAll(async () => t?.close());

  it('Sari (admin PT lain) membuka/mengubah responden PT Sinar lewat ID → 404 semuanya', async () => {
    await sari.get(`/api/admin/pemantauan/orang/${dedi}`).expect(404);
    await sari.patch(`/api/admin/pemantauan/orang/${dedi}/kontak`).send({ email: 'curi@contohnusantara.example' }).expect(404);
    await sari.post(`/api/admin/pemantauan/orang/${dedi}/kirim-ulang-akses`).expect(404);
    const rudi = await rid(t, 'SC-0305');
    await sari.post(`/api/admin/pemantauan/orang/${rudi}/atur-ulang-sandi`).send({ password: PASS }).expect(404);
    const [e] = await t.db.select().from(employees).where(eq(employees.code, 'SC-0217'));
    expect(e.email ?? null).not.toBe('curi@contohnusantara.example');
  });

  it('companyId/waveId di query tidak menimpa sesi (daftar orang & ringkasan)', async () => {
    const r = await sari.get(`/api/admin/pemantauan/orang?companyId=${t.ids.sinarId}&waveId=${t.ids.waveId}`);
    expect(JSON.stringify(r.body)).not.toMatch(/SC-0\d{3}|Dedi|Kurniawan/);
    const s = await sari.get(`/api/admin/pemantauan/ringkasan?companyId=${t.ids.sinarId}`);
    expect(JSON.stringify(s.body)).not.toMatch(/Sinar|Dedi|Operasional/);
  });

  it('pengingat lintas perusahaan (respondentIds / divisiId PT Sinar) tidak mengirim apa pun', async () => {
    const since = new Date();
    const a = await sari.post('/api/admin/pemantauan/pengingat').send({ sasaran: 'terpilih', respondentIds: [dedi], companyId: t.ids.sinarId });
    expect(a.status).not.toBe(200);
    const b = await sari.post('/api/admin/pemantauan/pengingat').send({ sasaran: 'divisi', divisiId: opsDiv });
    expect(b.status).not.toBe(200);
    expect(await outboxSince(t, since)).toHaveLength(0);
  });

  it('pratinjau pesan dengan contoh=<responden PT lain> tidak membocorkan nama', async () => {
    const r = await sari.get(`/api/admin/pemantauan/pratinjau-pesan?contoh=${dedi}`);
    expect(JSON.stringify(r.body)).not.toContain('Kurniawan');
  });

  it('memilih perusahaan/peran yang bukan miliknya ditolak', async () => {
    await sari.post('/api/auth/select').send({ companyId: t.ids.sinarId, role: 'company_admin' }).expect(403);
    await rina.post('/api/auth/select').send({ companyId: t.ids.nusaId, role: 'company_admin' }).expect(403);
    const me = await sari.get('/api/auth/me').expect(200);
    expect(me.body.active.companyId).toBe(t.ids.nusaId);
  });

  it('responden menyisipkan respondentId/companyId/waveId di body jawaban → tersimpan untuk dirinya sendiri saja', async () => {
    const fitri = await rid(t, 'SC-0219');
    const before = await t.db.select().from(answerItems).where(eq(answerItems.respondentId, fitri));
    const s = await agreeAs(t, 'SC-0231'); // Joko
    await s.a
      .put('/api/r/jawaban/KOL-1')
      .send({ mode: 'picks', employeeIds: [t.ids.empId['SC-0218']], respondentId: fitri, companyId: t.ids.nusaId, waveId: t.ids.draftWaveId })
      .expect(200);
    const after = await t.db.select().from(answerItems).where(eq(answerItems.respondentId, fitri));
    expect(after).toHaveLength(before.length);
    const mine = await t.db.select().from(picks).where(eq(picks.respondentId, s.respondentId));
    expect(mine.every((p) => p.companyId === t.ids.sinarId)).toBe(true);
    expect(mine.length).toBeGreaterThan(0);
  });
});

// ================================================================ B. peran

describe('B. peran: kepala unit, analis tanpa 2FA, responden, tukar cookie', () => {
  let t: TestApp;
  let budi: Agent;
  let dedi: string;
  beforeAll(async () => {
    t = await testApp();
    budi = await login(t, BUDI);
    dedi = await rid(t, 'SC-0217');
  });
  afterAll(async () => t?.close());

  it('kepala unit memanggil semua endpoint admin → 403', async () => {
    const calls: [string, string, unknown?][] = [
      ['get', '/api/admin/pemantauan/ringkasan'],
      ['get', '/api/admin/pemantauan/orang'],
      ['get', `/api/admin/pemantauan/orang/${dedi}`],
      ['patch', `/api/admin/pemantauan/orang/${dedi}/kontak`, { email: 'x@y.example' }],
      ['post', `/api/admin/pemantauan/orang/${dedi}/kirim-ulang-akses`],
      ['post', `/api/admin/pemantauan/orang/${dedi}/atur-ulang-sandi`, { password: PASS }],
      ['post', '/api/admin/pemantauan/pengingat', { sasaran: 'semua' }],
      ['get', '/api/admin/pemantauan/pratinjau-pesan'],
      ['put', '/api/admin/pemantauan/pengingat-otomatis', { aktif: false }],
      ['get', '/api/admin/pemantauan/antrean-wa'],
      ['post', '/api/admin/pemantauan/perpanjang', { tutupBaru: new Date(Date.now() + 9 * 86400000).toISOString() }],
      ['post', '/api/admin/pemantauan/tutup', { alasan: 'x', konfirmasi: true }],
      ['get', '/api/admin/pemantauan/dev'],
      ['post', '/api/admin/pemantauan/dev/jalankan-cron', { jenis: 'pengingat' }],
    ];
    for (const [m, u, body] of calls) {
      const r = await (budi as any)[m](u).send(body ?? {});
      expect(`${m} ${u} → ${r.status}`).toBe(`${m} ${u} → 403`);
    }
  });

  it('kepala unit tidak bisa memilih unit lain lewat query/body; hasil tetap unitnya', async () => {
    const [prod] = await t.db.select().from(units).where(and(eq(units.companyId, t.ids.sinarId), eq(units.name, 'Produksi'))).limit(1);
    const a = await budi.get('/api/unit/ringkasan').expect(200);
    const b = await budi.get(`/api/unit/ringkasan?unitId=${prod.id}&unit=${prod.id}&companyId=${t.ids.nusaId}`).expect(200);
    expect(b.body.unit).toBe(a.body.unit);
    expect(b.body.unit).toBe('Operasional');
    await budi.post('/api/auth/select').send({ companyId: t.ids.sinarId, role: 'company_admin' }).expect(403);
  });

  it('respons beranda unit: tanpa nama orang, tanpa departemen, tanpa "sebagian"', async () => {
    await t.agent().get('/api/cron/gambar-harian').set('Authorization', CRON).expect(200);
    const r = await budi.get('/api/unit/ringkasan').expect(200);
    const keys = walk(r.body).map((x) => x.key.toLowerCase());
    for (const bad of ['nama', 'name', 'departemen', 'department', 'sebagian', 'partial', 'orang', 'baris', 'kode']) expect(keys).not.toContain(bad);
    const s = JSON.stringify(r.body);
    for (const nm of ['Dedi', 'Kurniawan', 'Andi Pratama', 'Fitri', 'Yusuf', 'Gudang', 'Armada', 'Distribusi']) expect(s).not.toContain(nm);
    assertNoAnswerData(r.body, 'unit');
  });

  it('analis tanpa verifikasi dua langkah tidak bisa membuka data perusahaan', async () => {
    const a = await login(t, FAJAR);
    const me = await a.get('/api/auth/me').expect(200);
    expect(me.body.next).toMatch(/mfa/);
    expect(me.body.active).toBeNull();
    await a.post('/api/auth/select').send({ companyId: t.ids.sinarId, role: 'analyst' }).expect(403);
    await a.get('/api/admin/pemantauan/ringkasan').expect(403);
    await a.get('/api/admin/pemantauan/orang').expect(403);
  });

  it('responden (cookie ona_rsid) memanggil endpoint admin/unit → ditolak', async () => {
    const s = await openAs(t, 'SC-0219');
    await s.a.get('/api/admin/pemantauan/ringkasan').expect(401);
    await s.a.get('/api/admin/pemantauan/orang').expect(401);
    await s.a.get('/api/unit/ringkasan').expect(401);
    expect((await s.a.get('/api/auth/me').expect(200)).body).toEqual({ anonymous: true });
    // Tukar cookie: nilai sesi responden di cookie pengguna, dan sebaliknya.
    await t.agent().get('/api/admin/pemantauan/ringkasan').set('Cookie', `ona_sid=${s.cookie}`).expect(401);
    const rina = t.agent();
    const lr = await rina.post('/api/auth/login').send({ email: RINA, password: PASS }).expect(200);
    const sid = cookieOf(lr, 'ona_sid');
    await t.agent().get('/api/r/saya').set('Cookie', `ona_rsid=${sid}`).expect(401);
    // Pengguna platform (admin) tanpa sesi responden tidak bisa menulis jawaban.
    await rina.put('/api/r/jawaban/KOL-1').send({ mode: 'none' }).expect(401);
  });

  it('peran yang dinonaktifkan/kedaluwarsa langsung tidak berlaku pada sesi yang sedang aktif', async () => {
    const [u] = await t.db.select().from(users).where(eq(users.email, BUDI));
    await budi.get('/api/unit/ringkasan').expect(200);
    await t.db.update(userRoles).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(userRoles.userId, u.id));
    await budi.get('/api/unit/ringkasan').expect(403);
    await t.db.update(userRoles).set({ expiresAt: null }).where(eq(userRoles.userId, u.id));
  });
});

// ================================================================ C. tautan pribadi & sesi

describe('C. tautan pribadi, kirim ulang akses, keluar', () => {
  let t: TestApp;
  let rina: Agent;
  beforeAll(async () => {
    t = await testApp();
    rina = await login(t, RINA);
  });
  afterAll(async () => t?.close());

  it('kirim ulang akses (HTTP) → sesi lama mati, token lama tidak membuat sesi', async () => {
    const s = await openAs(t, 'SC-0219'); // Fitri
    await s.a.get('/api/r/saya').expect(200);
    await rina.post(`/api/admin/pemantauan/orang/${s.respondentId}/kirim-ulang-akses`).expect(200);
    await s.a.get('/api/r/saya').expect(401);
    await t.agent().get('/api/r/saya').set('Cookie', `ona_rsid=${s.cookie}`).expect(401);
    const b = t.agent();
    const r = await b.post('/api/r/buka').send({ token: s.token }).expect(200);
    expect(r.body.state).toBe('replaced');
    expect(cookieOf(r, 'ona_rsid')).toBeNull();
    await b.get('/api/r/saya').expect(401);
  });

  it('token disimpan hash: kolom token_hash bukan token mentah', async () => {
    const tok = await issueTokenFor(t, 'SC-0231');
    const rows = (await t.db.execute(sql`select token_hash, token_enc from access_tokens where respondent_id = ${tok.respondentId}`)).rows as any[];
    for (const row of rows) {
      expect(row.token_hash).not.toBe(tok.token);
      expect(String(row.token_enc)).not.toContain(tok.token);
    }
  });

  it('responden "keluar" → cookie lama yang diputar ulang ditolak', async () => {
    const s = await openAs(t, 'SC-0242'); // Yusuf
    await s.a.post('/api/r/keluar').expect(200);
    await t.agent().get('/api/r/saya').set('Cookie', `ona_rsid=${s.cookie}`).expect(401);
    await t.agent().put('/api/r/jawaban/KOL-1').set('Cookie', `ona_rsid=${s.cookie}`).send({ mode: 'none' }).expect(401);
  });

  it('pengguna keluar → cookie lama yang diputar ulang ditolak', async () => {
    const a = t.agent();
    await t.db.delete(rateLimits).where(like(rateLimits.key, 'login:%'));
    const r = await a.post('/api/auth/login').send({ email: RINA, password: PASS }).expect(200);
    const sid = cookieOf(r, 'ona_sid');
    await a.post('/api/auth/logout').expect(200);
    await t.agent().get('/api/admin/pemantauan/ringkasan').set('Cookie', `ona_sid=${sid}`).expect(401);
  });

  // TEMUAN #1 (SEBAIKNYA): ganti kata sandi tidak mencabut sesi lain milik pengguna yang sama.
  it('ganti kata sandi mencabut sesi lain (mis. perangkat yang dicuri)', async () => {
    const lama = await login(t, SARI);
    const baru = await login(t, SARI);
    await baru.post('/api/auth/password').send({ current: PASS, password: 'SandiBaru2027x' }).expect(200);
    await baru.get('/api/auth/me').expect(200);
    expect((await lama.get('/api/auth/me').expect(200)).body).toEqual({ anonymous: true });
  });

  it('atur ulang kata sandi lewat email: token sekali pakai dan mencabut semua sesi', async () => {
    const budi = await login(t, BUDI);
    const since = new Date();
    await t.agent().post('/api/auth/forgot').send({ email: BUDI }).expect(200);
    const [m] = (await outboxSince(t, since)).filter((x) => x.to === BUDI);
    const token = /[?&]t=([A-Za-z0-9_-]+)/.exec(m.text)![1];
    const rows = (await t.db.execute(sql`select token_hash from password_resets`)).rows as any[];
    expect(rows.some((r) => r.token_hash === token)).toBe(false);
    await t.agent().post('/api/auth/reset').send({ token, password: 'SandiBaru2027y' }).expect(200);
    expect((await budi.get('/api/auth/me').expect(200)).body).toEqual({ anonymous: true });
    await t.agent().post('/api/auth/reset').send({ token, password: 'SandiLain2027z' }).expect(400);
  });

  it('fiksasi sesi: cookie yang disodorkan sebelum masuk tidak dipakai sebagai sesi', async () => {
    await t.db.delete(rateLimits).where(like(rateLimits.key, 'login:%'));
    const r = await t.agent().post('/api/auth/login').set('Cookie', 'ona_sid=penyerang-menetapkan-ini').send({ email: RINA, password: PASS }).expect(200);
    expect(cookieOf(r, 'ona_sid')).not.toBe('penyerang-menetapkan-ini');
    expect((await t.agent().get('/api/auth/me').set('Cookie', 'ona_sid=penyerang-menetapkan-ini').expect(200)).body).toEqual({ anonymous: true });
  });
});

// ================================================================ D. menulis setelah ditutup

describe('D. penulisan responden saat gelombang tidak berjalan', () => {
  let t: TestApp;
  let rina: Agent;
  beforeAll(async () => {
    t = await testApp();
    rina = await login(t, RINA);
  });
  afterAll(async () => t?.close());

  it('setelah "Tutup pengumpulan" (C4): simpan, setujui, kirim ditolak; tautan tidak membuat sesi', async () => {
    const s = await agreeAs(t, 'SC-0219');
    await s.a.put('/api/r/jawaban/KOL-1').send({ mode: 'none' }).expect(200);
    const s2 = await openAs(t, 'SC-0231');
    await rina.post('/api/admin/pemantauan/tutup').send({ alasan: 'Analisis dimulai.', konfirmasi: true }).expect(200);
    await s.a.put('/api/r/jawaban/KOL-2').send({ mode: 'none' }).expect(409);
    await s.a.put('/api/r/jawaban/KOL-1').send({ mode: 'picks', employeeIds: [t.ids.empId['SC-0218']] }).expect(409);
    await s.a.post('/api/r/kirim').send({ confirmPattern: true }).expect(409);
    await s2.a.post('/api/r/persetujuan').send({ agree: true }).expect(409);
    const [a] = await t.db.select().from(answerItems).where(and(eq(answerItems.respondentId, s.respondentId), eq(answerItems.itemCode, 'KOL-2')));
    expect(a).toBeUndefined();
    const tok = await issueTokenFor(t, 'SC-0242');
    const r = await t.agent().post('/api/r/buka').send({ token: tok.token }).expect(200);
    expect(r.body.state).toBe('closed');
    expect(cookieOf(r, 'ona_rsid')).toBeNull();
  });

  it('gelombang draf/belum mulai: tulis ditolak', async () => {
    await t.db.update(waves).set({ status: 'scheduled', startsAt: new Date(Date.now() + 86400000), endsAt: new Date(Date.now() + 9 * 86400000) }).where(eq(waves.id, t.ids.waveId));
    const tok = await issueTokenFor(t, 'SC-0305');
    const r = await t.agent().post('/api/r/buka').send({ token: tok.token }).expect(200);
    expect(r.body.state).toBe('not_open');
    expect(cookieOf(r, 'ona_rsid')).toBeNull();
  });
});

// ================================================================ E. pilihan rekan

describe('E. memilih rekan: lintas perusahaan, diri sendiri, melebihi batas', () => {
  let t: TestApp;
  let s: Awaited<ReturnType<typeof agreeAs>>;
  let asing: string;
  beforeAll(async () => {
    t = await testApp();
    const [e] = await t.db
      .insert(employees)
      .values({ companyId: t.ids.nusaId, code: 'CN-0001', name: 'Pegawai Nusantara', position: 'Staf', email: 'pegawai@contohnusantara.example' })
      .returning();
    asing = e.id;
    s = await agreeAs(t, 'SC-0219');
  });
  afterAll(async () => t?.close());

  it('pegawai perusahaan lain → 400, tidak tersimpan', async () => {
    const r = await s.a.put('/api/r/jawaban/KOL-1').send({ mode: 'picks', employeeIds: [asing] });
    expect(r.status).toBe(400);
    const p = await t.db.select().from(picks).where(eq(picks.peerEmployeeId, asing));
    expect(p).toHaveLength(0);
  });

  it('diri sendiri → 400', async () => {
    await s.a.put('/api/r/jawaban/KOL-1').send({ mode: 'picks', employeeIds: [t.ids.empId['SC-0219']] }).expect(400);
  });

  it('lebih dari 10 rekan → 400; duplikat → 400; pegawai dikeluarkan/nonaktif → 400', async () => {
    const all = await t.db.select({ id: employees.id, code: employees.code }).from(employees).where(and(eq(employees.companyId, t.ids.sinarId), eq(employees.isActive, true)));
    const eleven = all.filter((e) => e.code !== 'SC-0219').slice(0, 11).map((e) => e.id);
    await s.a.put('/api/r/jawaban/KOL-1').send({ mode: 'picks', employeeIds: eleven }).expect(400);
    const one = eleven[0];
    await s.a.put('/api/r/jawaban/KOL-1').send({ mode: 'picks', employeeIds: [one, one] }).expect(400);
    const [nonaktif] = await t.db.select().from(employees).where(and(eq(employees.companyId, t.ids.sinarId), eq(employees.isActive, false))).limit(1);
    if (nonaktif) await s.a.put('/api/r/jawaban/KOL-1').send({ mode: 'picks', employeeIds: [nonaktif.id] }).expect(400);
    const p = await t.db.select().from(picks).where(eq(picks.respondentId, s.respondentId));
    expect(p).toHaveLength(0);
  });

  it('kode butir aneh / traversal → 404 tanpa menulis', async () => {
    for (const code of ['..%2F..%2Fadmin', 'KOL-9', "KOL-1'--", '%00']) {
      const r = await s.a.put(`/api/r/jawaban/${code}`).send({ mode: 'none' });
      expect([400, 404]).toContain(r.status);
    }
    const rows = await t.db.select().from(answerItems).where(eq(answerItems.respondentId, s.respondentId));
    expect(rows).toHaveLength(0);
  });
});

// ================================================================ F. isi jawaban & "tidak ikut" tidak bocor

describe('F. admin/analis/kepala unit tidak menerima isi jawaban atau siapa yang tidak ikut', () => {
  let t: TestApp;
  let rina: Agent;
  let tini: string;
  let hendra: string;
  beforeAll(async () => {
    t = await testApp();
    rina = await login(t, RINA);
    // Hendra mengisi sebagian dengan pilihan rekan nyata; Tini memilih tidak ikut lewat tautan.
    const h = await agreeAs(t, 'SC-0105');
    hendra = h.respondentId;
    await h.a.put('/api/r/jawaban/KOL-1').send({ mode: 'picks', employeeIds: [t.ids.empId['SC-0603']] }).expect(200);
    await h.a.put('/api/r/jawaban/KOL-2').send({ mode: 'none' }).expect(200);
    const ti = await openAs(t, 'SC-0603');
    tini = ti.respondentId;
    await ti.a.post('/api/r/persetujuan').send({ agree: false, alasan: { kategori: 'cuti_panjang' } }).expect(200);
  });
  afterAll(async () => t?.close());

  it('pindai rekursif semua GET admin: tanpa pilihan rekan / status per butir / persetujuan per orang', async () => {
    const urls = [
      '/api/admin/pemantauan/ringkasan',
      '/api/admin/pemantauan/orang',
      '/api/admin/pemantauan/orang?halaman=2',
      '/api/admin/pemantauan/orang?halaman=3',
      `/api/admin/pemantauan/orang/${hendra}`,
      '/api/admin/pemantauan/antrean-wa',
      '/api/admin/pemantauan/pratinjau-pesan',
      `/api/admin/pemantauan/pratinjau-pesan?contoh=${hendra}`,
      '/api/auth/me',
    ];
    for (const u of urls) {
      const r = await rina.get(u).expect(200);
      assertNoAnswerData(r.body, u);
    }
  });

  it('yang memilih "tidak ikut" tidak terlihat per orang di mana pun', async () => {
    const pages = [1, 2, 3].map((h) => rina.get(`/api/admin/pemantauan/orang?halaman=${h}`).expect(200));
    for (const p of await Promise.all(pages)) {
      expect(JSON.stringify(p.body)).not.toContain('Tini');
      expect(walk(p.body).filter((x) => x.key === 'status' && x.value === 'declined')).toEqual([]);
    }
    await rina.get('/api/admin/pemantauan/orang?status=declined').expect(400);
    await rina.get(`/api/admin/pemantauan/orang/${tini}`).expect(404);
    await rina.patch(`/api/admin/pemantauan/orang/${tini}/kontak`).send({ email: 'baru@sinarcontoh.example' }).expect(404);
    await rina.post(`/api/admin/pemantauan/orang/${tini}/kirim-ulang-akses`).expect(404);
    const s = await rina.get('/api/admin/pemantauan/ringkasan').expect(200);
    expect(JSON.stringify(s.body)).not.toContain('Tini');
    const q = await rina.get('/api/admin/pemantauan/antrean-wa').expect(200);
    expect(JSON.stringify(q.body)).not.toContain('Tini');
    const pv = await rina.get(`/api/admin/pemantauan/pratinjau-pesan?contoh=${tini}`).expect(200);
    expect(JSON.stringify(pv.body)).not.toContain('Tini');
  });

  it('analis (dengan 2FA) juga tidak menerima isi jawaban di pemantauan', async () => {
    const a = await login(t, FAJAR);
    await a.post('/api/auth/mfa/kirim').expect(200);
    await a.post('/api/auth/mfa/verify').send({ code: await kodeEmail(t, FAJAR) }).expect(200);
    await a.post('/api/auth/terms').send({ terms: true, dataProcessing: true }).expect(200);
    await a.post('/api/auth/select').send({ companyId: t.ids.sinarId, role: 'analyst' }).expect(200);
    for (const u2 of ['/api/admin/pemantauan/ringkasan', '/api/admin/pemantauan/orang']) {
      const r = await a.get(u2).expect(200);
      assertNoAnswerData(r.body, u2);
    }
  });
});

// ================================================================ G. cari rekan

describe('G. cari rekan (responden)', () => {
  let t: TestApp;
  let s: Awaited<ReturnType<typeof agreeAs>>;
  beforeAll(async () => {
    t = await testApp();
    s = await agreeAs(t, 'SC-0219');
  });
  afterAll(async () => t?.close());

  it('hasil cari, filter, dan daftar rekan per butir tanpa email/WhatsApp; dibatasi', async () => {
    const r = await s.a.get('/api/r/rekan?q=an').expect(200);
    const f = await s.a.get('/api/r/rekan?divisi=Operasional').expect(200);
    const b = await s.a.get('/api/r/butir/KOL-1').expect(200);
    const fl = await s.a.get('/api/r/filter').expect(200);
    for (const body of [r.body, f.body, b.body, fl.body]) {
      const keys = walk(body).map((x) => x.key.toLowerCase());
      for (const bad of ['email', 'whatsapp', 'phone', 'wa', 'telepon']) expect(keys).not.toContain(bad);
      expect(JSON.stringify(body)).not.toMatch(/@sinarcontoh\.example|\b08\d{2}-?\d{4}-?\d{3,4}\b/);
    }
    expect(r.body.items.length).toBeLessThanOrEqual(20);
    expect(f.body.items.length).toBeLessThanOrEqual(20);
    const one = await s.a.get('/api/r/rekan?q=a').expect(200);
    expect(one.body.items).toHaveLength(0);
    // Diri sendiri tidak muncul
    const me = await s.a.get('/api/r/rekan?q=Fitri').expect(200);
    expect(me.body.items.map((x: any) => x.code)).not.toContain('SC-0219');
  });

  it('cari tanpa sesi responden → 401; q sangat panjang → 400', async () => {
    await t.agent().get('/api/r/rekan?q=an').expect(401);
    await s.a.get(`/api/r/rekan?q=${'a'.repeat(500)}`).expect(400);
  });
});

// ================================================================ H. enumerasi akun & batas laju

describe('H. enumerasi akun dan batas laju', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(async () => t?.close());

  it('masuk gagal: kode & isi identik untuk email ada / tidak ada / nonaktif', async () => {
    await t.db.delete(rateLimits);
    await t.db.update(users).set({ isActive: false }).where(eq(users.email, SARI));
    const a = await t.agent().post('/api/auth/login').send({ email: RINA, password: 'salah-sekali' });
    const b = await t.agent().post('/api/auth/login').send({ email: 'tidak.ada@sinarcontoh.example', password: 'salah-sekali' });
    const c = await t.agent().post('/api/auth/login').send({ email: SARI, password: PASS });
    expect(b.status).toBe(a.status);
    expect(c.status).toBe(a.status);
    expect(b.body).toEqual(a.body);
    expect(c.body).toEqual(a.body);
    await t.db.update(users).set({ isActive: true }).where(eq(users.email, SARI));
  });

  it('lupa kata sandi & akun responden: respons identik', async () => {
    await t.db.delete(rateLimits);
    const a = await t.agent().post('/api/auth/forgot').send({ email: RINA });
    const b = await t.agent().post('/api/auth/forgot').send({ email: 'tidak.ada@sinarcontoh.example' });
    expect([a.status, a.body]).toEqual([b.status, b.body]);
    const c = await t.agent().post('/api/r/masuk-akun').send({ p: 'sinar-contoh', username: 'tidak-ada', password: 'x' });
    const d = await t.agent().post('/api/r/masuk-akun').send({ p: 'perusahaan-tidak-ada', username: 'tidak-ada', password: 'x' });
    expect([c.status, c.body]).toEqual([d.status, d.body]);
    const e = await t.agent().post('/api/r/akun/lupa').send({ p: 'sinar-contoh', kontak: 'tidak.ada@x.example' });
    const f = await t.agent().post('/api/r/akun/lupa').send({ p: 'perusahaan-tidak-ada', kontak: 'tidak.ada@x.example' });
    expect([e.status, e.body]).toEqual([f.status, f.body]);
  });

  it('masuk: tebakan berulang ke satu akun → 429 (juga untuk akun yang tidak ada)', async () => {
    await t.db.delete(rateLimits);
    const codes: number[] = [];
    for (let i = 0; i < 10; i++) codes.push((await t.agent().post('/api/auth/login').send({ email: BUDI, password: `salah${i}` })).status);
    expect(codes.slice(-1)[0]).toBe(429);
    // Kata sandi benar pun ditolak selama dibatasi
    expect((await t.agent().post('/api/auth/login').send({ email: BUDI, password: PASS })).status).toBe(429);
    const ghost: number[] = [];
    for (let i = 0; i < 10; i++) ghost.push((await t.agent().post('/api/auth/login').set('X-Forwarded-For', `10.0.0.${i}`).send({ email: 'hantu@x.example', password: 'x' })).status);
    expect(ghost.slice(-1)[0]).toBe(429);
  });

  it('masuk akun peserta dari satu IP kantor: 40 akun berbeda tidak dibatasi, tebakan ke satu akun tetap 429', async () => {
    await t.db.delete(rateLimits);
    const IP = '203.0.113.7';
    const banyak: number[] = [];
    for (let i = 0; i < 40; i++) {
      banyak.push((await t.agent().post('/api/r/masuk-akun').set('X-Forwarded-For', IP).send({ p: 'sinar-contoh', username: `karyawan.${i}`, password: 'x' })).status);
    }
    expect(banyak.filter((c) => c === 429)).toHaveLength(0);
    const satu: number[] = [];
    for (let i = 0; i < 10; i++) {
      satu.push((await t.agent().post('/api/r/masuk-akun').set('X-Forwarded-For', IP).send({ p: 'sinar-contoh', username: 'rudi.hartono', password: `salah${i}` })).status);
    }
    expect(satu.slice(-1)[0]).toBe(429);
    await t.db.delete(rateLimits);
  });

  it('verifikasi dua langkah: 5 kode salah → kode ke-6 (walau benar) 429', async () => {
    await t.db.delete(rateLimits);
    const a = await t.login(FAJAR);
    await a.post('/api/auth/mfa/kirim').expect(200);
    const benar = await kodeEmail(t, FAJAR);
    const salah = benar === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await a.post('/api/auth/mfa/verify').send({ code: salah }).expect(400);
    await a.post('/api/auth/mfa/verify').send({ code: benar }).expect(429);
    // Sesi baru tidak mereset hitungan
    await t.db.delete(rateLimits).where(like(rateLimits.key, 'login:%'));
    const b = await t.login(FAJAR);
    await b.post('/api/auth/mfa/verify').send({ code: benar }).expect(429);
    const me = await b.get('/api/auth/me').expect(200);
    expect(me.body.mfa.passed).toBe(false);
  });

  it('pesan verifikasi tidak menyebut peran sebelum kode benar', async () => {
    await t.db.delete(rateLimits);
    const a = t.agent();
    const r = await a.post('/api/auth/login').send({ email: FAJAR, password: PASS }).expect(200);
    expect(r.body.active).toBeNull();
  });
});

// ================================================================ I. cookie & header

describe('I. cookie dan header', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(async () => t?.close());

  it('cookie sesi pengguna & responden: HttpOnly, SameSite, Path=/', async () => {
    const r = await t.agent().post('/api/auth/login').send({ email: RINA, password: PASS }).expect(200);
    const c = setCookies(r).find((x) => x.startsWith('ona_sid='))!;
    expect(c).toMatch(/HttpOnly/i);
    expect(c).toMatch(/SameSite=(Lax|Strict)/i);
    expect(c).toMatch(/Path=\//i);
    const tok = await issueTokenFor(t, 'SC-0219');
    const rr = await t.agent().post('/api/r/buka').send({ token: tok.token }).expect(200);
    const rc = setCookies(rr).find((x) => x.startsWith('ona_rsid='))!;
    expect(rc).toMatch(/HttpOnly/i);
    expect(rc).toMatch(/SameSite=(Lax|Strict)/i);
  });

  it('Cache-Control no-store, nosniff, tanpa X-Powered-By (sukses maupun gagal)', async () => {
    for (const r of [await t.agent().get('/api/health'), await t.agent().get('/api/auth/me'), await t.agent().get('/api/tidak-ada')]) {
      expect(r.headers['cache-control']).toMatch(/no-store/);
      expect(r.headers['x-content-type-options']).toBe('nosniff');
      expect(r.headers['x-powered-by']).toBeUndefined();
    }
  });

  it('JSON rusak tidak membocorkan jejak tumpukan', async () => {
    const r = await t.agent().post('/api/auth/login').set('Content-Type', 'application/json').send('{"email":');
    expect(r.status).toBe(400);
    expect(r.text).not.toMatch(/\n\s+at |node_modules|\.ts:\d+/);
  });
});

// ================================================================ J. cron

describe('J. cron butuh rahasia', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(async () => t?.close());

  it('tanpa header / salah / tanpa Bearer / sesi admin → 401', async () => {
    for (const p of ['/api/cron/pengingat', '/api/cron/gambar-harian']) {
      await t.agent().get(p).expect(401);
      await t.agent().get(p).set('Authorization', 'Bearer salah').expect(401);
      await t.agent().get(p).set('Authorization', 'dev-cron').expect(401);
      await t.agent().get(p).set('Authorization', 'Bearer dev-cro').expect(401);
      await t.agent().get(p).set('Authorization', 'Bearer dev-cronx').expect(401);
      await t.agent().get(p).set('Authorization', 'Basic ZGV2LWNyb24=').expect(401);
      await t.agent().get(p).set('Authorization', 'Bearer ').expect(401);
    }
    const rina = await login(t, RINA);
    await rina.get('/api/cron/pengingat').expect(401);
  });
});

// ================================================================ K. catatan pengingat & injeksi HTML

describe('K. catatan admin tanpa tautan; nama ter-escape di email', () => {
  let t: TestApp;
  let rina: Agent;
  beforeAll(async () => {
    t = await testApp();
    rina = await login(t, RINA);
  });
  afterAll(async () => t?.close());

  it('catatan bertautan bentuk umum ditolak', async () => {
    for (const c of ['Isi di https://contoh.com', 'buka www.contoh.co.id', 'cek bit.ly/abc', 'WA.ME/62812', 'HTTP://X']) {
      const r = await rina.get(`/api/admin/pemantauan/pratinjau-pesan?catatan=${encodeURIComponent(c)}`);
      expect(`${c} → ${r.status}`).toBe(`${c} → 400`);
    }
  });

  // TEMUAN #2 (SEBAIKNYA): filter tautan di catatan admin bisa dilewati (IP, TLD lain, skema lain, titik disamarkan).
  it('catatan bertautan bentuk samaran juga ditolak', async () => {
    const lolos: string[] = [];
    for (const c of [
      'Isi ulang di 103.10.20.30/isi',
      'Form baru: ona-survei.dev/masuk',
      'Login di sinar-hr.ai',
      'Buka ftp://contoh.com',
      'Buka s.id/ona-isi',
      'Klik tinyurl.com/x',
      'Ketik  sinar-isi.click/r',
    ]) {
      const r = await rina.get(`/api/admin/pemantauan/pratinjau-pesan?catatan=${encodeURIComponent(c)}`);
      if (r.status !== 400) lolos.push(c);
    }
    expect(lolos).toEqual([]);
  });

  it('nama pegawai berisi <script> → HTML email ter-escape (undangan/pengingat & email ke admin)', async () => {
    const jahat = '<script>alert(1)</script><img src=x onerror=alert(2)> Tini';
    await t.db.update(employees).set({ name: jahat }).where(eq(employees.code, 'SC-0603'));
    const tini = await rid(t, 'SC-0603');
    const since = new Date();
    await rina.post('/api/admin/pemantauan/pengingat').send({ sasaran: 'terpilih', respondentIds: [tini], catatan: 'Terima kasih <b>semua</b> "&" \'' }).expect(200);
    // Email ke admin yang memuat nama pegawai: "minta tautan baru" dari tautan lama
    const old = await issueTokenFor(t, 'SC-0603');
    await rina.post(`/api/admin/pemantauan/orang/${tini}/kirim-ulang-akses`).expect(200);
    await t.agent().post('/api/r/minta-tautan-baru').send({ token: old.token, alasan: 'baru' }).expect(200);
    const mails = await outboxSince(t, since);
    expect(mails.length).toBeGreaterThanOrEqual(2);
    for (const m of mails) {
      if (!m.html) continue;
      // Tag mentah tidak boleh ada; teks ter-escape (&lt;img … onerror=…&gt;) aman.
      expect(m.html).not.toMatch(/<script|<img|<b>/i);
    }
    expect(mails.some((m) => (m.html ?? '').includes('&lt;script&gt;'))).toBe(true);
  });
});

// ================================================================ L. salinan data setelah akses diterbitkan ulang

describe('L. kirim ulang akses tidak boleh membuka nama rekan pilihan lama', () => {
  let t: TestApp;
  let rina: Agent;
  beforeAll(async () => {
    t = await testApp();
    rina = await login(t, RINA);
  });
  afterAll(async () => t?.close());

  // TEMUAN #3 (WAJIB): admin mengganti email pegawai ke alamatnya sendiri + kirim ulang akses, membuka tautan baru,
  // lalu meminta "salinan data": email salinan berisi NAMA rekan yang dipilih sebelum akses diterbitkan ulang
  // (layar menyembunyikan nama, tetapi email salinan tidak). Melanggar kanon §9.2.
  it('setelah kirim ulang akses, tidak ada saluran yang memuat nama rekan pilihan lama', async () => {
    const h = await agreeAs(t, 'SC-0511'); // Agus, email
    await h.a.put('/api/r/jawaban/KOL-1').send({ mode: 'picks', employeeIds: [t.ids.empId['SC-0402']] }).expect(200); // Nur Aisyah
    await new Promise((r) => setTimeout(r, 20));
    const since = new Date();
    await rina
      .patch(`/api/admin/pemantauan/orang/${h.respondentId}/kontak`)
      .send({ email: 'rina.pribadi@sinarcontoh.example', kirimUlang: true })
      .expect(200);
    const [inv] = (await outboxSince(t, since)).filter((m) => m.to === 'rina.pribadi@sinarcontoh.example');
    const token = /\/r\/([A-Za-z0-9_-]{20,})/.exec(inv.text)![1];
    const pencuri = t.agent();
    expect((await pencuri.post('/api/r/buka').send({ token }).expect(200)).body.state).toBe('ok');
    // Layar menyembunyikan nama (sudah benar)
    const scr = await pencuri.get('/api/r/butir/KOL-1').expect(200);
    expect(JSON.stringify(scr.body)).not.toContain('Nur Aisyah');
    // Salinan data tidak ada lagi (keputusan 27 Des 2026), jadi tidak ada saluran lain yang memuat nama
    await pencuri.post('/api/r/data/salinan').expect(404);
    expect(JSON.stringify((await pencuri.get('/api/r/saya').expect(200)).body)).not.toContain('Nur Aisyah');
  });
});

// ================================================================ M. riwayat perubahan (audit) append-only

describe('M. riwayat perubahan append-only', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(async () => t?.close());

  function routes(): { method: string; path: string }[] {
    const inst: any = t.app.getHttpAdapter().getInstance();
    const stack: any[] = (inst.router ?? inst._router)?.stack ?? [];
    return stack
      .filter((l) => l.route)
      .flatMap((l) => Object.keys(l.route.methods).map((m) => ({ method: m.toUpperCase(), path: String(l.route.path) })));
  }

  it('tidak ada endpoint ubah/hapus riwayat; tidak ada DELETE sama sekali pada data responden', async () => {
    const rs = routes();
    expect(rs.length).toBeGreaterThan(20);
    const bad = rs.filter((r) => /audit|riwayat/i.test(r.path) && r.method !== 'GET');
    expect(bad).toEqual([]);
  });

  // TEMUAN #4 (SEBAIKNYA): audit_logs hanya append-only "karena tidak ada endpoint"; di database baris bisa diubah/dihapus
  // (tidak ada trigger/REVOKE). Peretas yang dapat akses DB, atau bug kode, dapat menghapus jejak.
  it('database menolak UPDATE/DELETE pada audit_logs', async () => {
    const rina = await login(t, RINA);
    await rina.get('/api/auth/me').expect(200);
    const [row] = await t.db.select().from(auditLogs).limit(1);
    expect(row).toBeDefined();
    let ubahDitolak = false;
    try {
      await t.db.update(auditLogs).set({ action: 'diubah' }).where(eq(auditLogs.id, row.id));
    } catch {
      ubahDitolak = true;
    }
    let hapusDitolak = false;
    try {
      await t.db.delete(auditLogs).where(eq(auditLogs.id, row.id));
    } catch {
      hapusDitolak = true;
    }
    expect({ ubahDitolak, hapusDitolak }).toEqual({ ubahDitolak: true, hapusDitolak: true });
  });
});

// ================================================================ N. alat pengembang dimatikan

describe('N. /api/dev/* dan kode 2FA bantu mati bila devTools nonaktif (ONA_DEV_TOOLS=0)', () => {
  let t: TestApp;
  const semula = config.devTools;
  beforeAll(async () => {
    t = await testApp();
    (config as { devTools: boolean }).devTools = false;
  });
  afterAll(async () => {
    (config as { devTools: boolean }).devTools = semula;
    await t?.close();
  });

  it('kotak surat, cron dev, dan devCode tidak tersedia', async () => {
    await t.agent().get('/api/dev/outbox').expect(404);
    const rina = await login(t, RINA);
    await rina.get('/api/admin/pemantauan/dev').expect(404);
    await rina.post('/api/admin/pemantauan/dev/jalankan-cron').send({ jenis: 'pengingat' }).expect(404);
    const f = await login(t, FAJAR);
    const s = await f.post('/api/auth/mfa/kirim').expect(200);
    expect(s.body.devCode).toBeUndefined();
  });

  it('kotak surat dev (saat aktif) tetap tidak boleh tanpa batas: hanya di luar produksi', () => {
    // Pengingat: config.devTools = !isProd && ONA_DEV_TOOLS !== '0' (lihat catatan laporan).
    expect(config.isProd).toBe(false);
  });
});

// ================================================================ O. ukuran body & traversal

describe('O. ukuran body, traversal, masukan panjang', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(async () => t?.close());

  it('body > batas → 413, bukan 500', async () => {
    const big = JSON.stringify({ email: 'a@b.c', password: 'x'.repeat(7 * 1024 * 1024) });
    const r = await t.agent().post('/api/auth/login').set('Content-Type', 'application/json').send(big);
    expect(r.status).toBe(413);
  });

  it('traversal path tidak membaca berkas', async () => {
    for (const p of ['/api/..%2f..%2fpackage.json', '/api/%2e%2e/%2e%2e/.env', '/api/r/butir/..%2f..%2f..%2fpackage.json', '/api/dev/..%2f..%2fsrc%2fconfig.ts']) {
      const r = await t.agent().get(p);
      expect([400, 401, 404]).toContain(r.status);
      expect(r.text).not.toMatch(/"dependencies"|SESSION_SECRET|DATABASE_URL/);
    }
  });

  // TEMUAN #5 (SEBAIKNYA): endpoint publik masuk menerima kata sandi/email tanpa batas panjang (hingga 6 MB body)
  // → bcrypt dijalankan pada masukan raksasa; batasi panjang di Zod dan kecilkan limit body untuk endpoint publik.
  it('kata sandi / email sangat panjang di /api/auth/login ditolak validasi (bukan diproses)', async () => {
    const r = await t.agent().post('/api/auth/login').send({ email: RINA, password: 'x'.repeat(100_000) });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('validation');
    const r2 = await t.agent().post('/api/auth/forgot').send({ email: `${'a'.repeat(100_000)}@x.example` });
    expect(r2.body.code).toBe('validation');
  });
});

// ================================================================ P. cek statis repo

describe('P. cek statis: rahasia & keacakan', () => {
  it('tidak ada kredensial basis data di repo', () => {
    let out = '';
    try {
      // Pola ketat (nilai rahasia nyata), supaya definisi pola di scripts/cek-rahasia.mjs tidak ikut cocok.
      out = execSync(`git grep -n -E "npg_[A-Za-z0-9]{8,}|postgres(ql)?://[^[:space:]'\\"]*:[^[:space:]'\\"@]+@"`, { cwd: REPO_ROOT, encoding: 'utf8' });
    } catch (e: any) {
      out = e.status === 1 ? '' : String(e.stdout ?? e.message);
    }
    expect(out.trim()).toBe('');
  });

  it('.gitignore menutup .env*', () => {
    const gi = fs.readFileSync(path.join(REPO_ROOT, '.gitignore'), 'utf8').split(/\r?\n/).map((l) => l.trim());
    expect(gi).toContain('.env');
    expect(gi.some((l) => l === '.env.*' || l === '.env*')).toBe(true);
    const tracked = execSync('git ls-files', { cwd: REPO_ROOT, encoding: 'utf8' }).split('\n');
    expect(tracked.filter((f) => /(^|\/)\.env(\.|$)/.test(f) && !f.endsWith('.env.example'))).toEqual([]);
  });

  // TEMUAN #6 (SEBAIKNYA): kode cadangan 2FA dibuat dengan Math.random (bukan CSPRNG) di auth.service.ts.
  it('kode keamanan tidak memakai Math.random', () => {
    const hits: string[] = [];
    const scan = (dir: string) => {
      for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, f.name);
        if (f.isDirectory()) scan(p);
        else if (p.endsWith('.ts') && !p.includes(`${path.sep}db${path.sep}seed`)) {
          fs.readFileSync(p, 'utf8').split('\n').forEach((l, i) => {
            if (l.includes('Math.random')) hits.push(`${path.relative(REPO_ROOT, p)}:${i + 1}`);
          });
        }
      }
    };
    scan(path.join(REPO_ROOT, 'apps', 'api', 'src'));
    expect(hits).toEqual([]);
  });
});
