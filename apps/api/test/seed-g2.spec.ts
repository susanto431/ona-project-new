import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { createDb, runMigrations, type DbHandle } from '../src/db/client';
import { seedG2, G2_DIVISI } from '../src/db/seed-g2';
import * as s from '../src/db/schema';
import { wibDate } from '../src/common/time';
import { testApp } from './helpers';
import { DEMO_PASSWORD } from '../src/db/seed';

type Ids = Awaited<ReturnType<typeof seedG2>>;

/** Statistik pola dari tabel picks (pasangan berarah unik per jaringan). */
async function statistik(h: DbHandle, ids: Ids) {
  const emp = await h.db.select({ e: s.employees, div: s.units.name }).from(s.employees).innerJoin(s.units, eq(s.units.id, s.employees.divisionId)).where(eq(s.employees.companyId, ids.sinarId));
  const info = new Map(emp.map((x) => [x.e.id, { div: x.div, branch: x.e.branch, code: x.e.code }]));
  const resp = await h.db.select().from(s.respondents).where(eq(s.respondents.waveId, ids.waveId));
  const respEmp = new Map(resp.map((r) => [r.id, r.employeeId]));
  const picks = await h.db.select().from(s.picks).where(eq(s.picks.companyId, ids.sinarId));
  const net = (code: string) => (code.startsWith('KOL') ? 'kolaborasi' : code.startsWith('INF') ? 'informasi' : 'dukungan');
  const edges: Record<string, Set<string>> = { kolaborasi: new Set(), informasi: new Set(), dukungan: new Set() };
  for (const p of picks) edges[net(p.itemCode)].add(`${respEmp.get(p.respondentId)}>${p.peerEmployeeId}`);
  const out: Record<string, unknown> = {};
  for (const [n, es] of Object.entries(edges)) {
    const list = [...es].map((x) => x.split('>'));
    const lintas = list.filter(([a, b]) => info.get(a)!.div !== info.get(b)!.div);
    const keTI = lintas.filter(([, b]) => info.get(b)!.div === 'Teknologi Informasi').length;
    const prod = list.filter(([a]) => info.get(a)!.div === 'Produksi');
    const prodDalam = prod.filter(([, b]) => info.get(b)!.div === 'Produksi').length;
    const medanLuar = list.filter(([a, b]) => info.get(b)!.branch === 'Medan' && info.get(a)!.branch !== 'Medan').length;
    const nMedan = emp.filter((x) => x.e.branch === 'Medan').length;
    const lainLuar = list.filter(([a, b]) => info.get(b)!.branch !== 'Medan' && info.get(a)!.branch !== info.get(b)!.branch).length;
    const indeg = new Map<string, number>();
    for (const [, b] of list) indeg.set(info.get(b)!.code, (indeg.get(info.get(b)!.code) ?? 0) + 1);
    out[n] = {
      hubungan: list.length,
      rataPerResponden: +(list.length / 117).toFixed(1),
      lintasPct: Math.round((lintas.length * 100) / list.length),
      keTIdariLintasPct: Math.round((keTI * 100) / lintas.length),
      produksiDalamPct: Math.round((prodDalam * 100) / prod.length),
      medanDariLuarPerOrang: +(medanLuar / nMedan).toFixed(2),
      cabangLainDariLuarPerOrang: +(lainLuar / (emp.length - nMedan)).toFixed(2),
      teratas: [...indeg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6),
      dewi: indeg.get('SC-0104'), siti: indeg.get('SC-0102'), agus: indeg.get('SC-0511'), lina: indeg.get('SC-0318'),
    };
  }
  return out;
}

describe('seed skenario G2 (pengumpulan PT Sinar Contoh ditutup)', () => {
  let h: DbHandle;
  let ids: Ids;
  beforeAll(async () => {
    h = await createDb({ memory: true });
    await runMigrations(h);
    ids = await seedG2(h.db, { quiet: true, hariIni: '2027-01-27' });
  }, 120_000);
  afterAll(async () => h?.close());

  it('gelombang ditutup Selasa 19 Jan 2027 17.00 WIB, angka persis per divisi', async () => {
    const [w] = await h.db.select().from(s.waves).where(eq(s.waves.id, ids.waveId));
    expect(w.status).toBe('closed');
    expect(wibDate(w.closedAt!)).toBe('2027-01-19');
    expect(w.closedAt!.getTime()).toBe(w.endsAt!.getTime());
    const rows = await h.db
      .select({ st: s.respondents.status, div: s.units.name })
      .from(s.respondents)
      .innerJoin(s.employees, eq(s.employees.id, s.respondents.employeeId))
      .innerJoin(s.units, eq(s.units.id, s.employees.divisionId))
      .where(eq(s.respondents.waveId, ids.waveId));
    expect(rows).toHaveLength(140);
    const n = (st: string, div?: string) => rows.filter((r) => r.st === st && (!div || r.div === div)).length;
    expect([n('complete'), n('partial'), n('not_started'), n('declined')]).toEqual([117, 6, 17, 0]);
    for (const [div, t] of Object.entries(G2_DIVISI)) expect([n('complete', div), n('partial', div), n('not_started', div)]).toEqual([t.selesai, t.sebagian, t.belum]);
    const [{ c }] = await h.db.select({ c: s.waveDailyProgress.complete }).from(s.waveDailyProgress).where(and(eq(s.waveDailyProgress.waveId, ids.waveId), eq(s.waveDailyProgress.day, '2027-01-19')));
    expect(c).toBe(117);
  });

  it('pilihan rekan sah: hanya responden yang mulai, ≤ 10 per butir, butir terjawab sesuai langkah', async () => {
    const resp = await h.db.select().from(s.respondents).where(eq(s.respondents.waveId, ids.waveId));
    const picks = await h.db.select().from(s.picks).where(eq(s.picks.companyId, ids.sinarId));
    const items = await h.db.select().from(s.answerItems).where(eq(s.answerItems.companyId, ids.sinarId));
    const status = new Map(resp.map((r) => [r.id, r]));
    const perButir = new Map<string, number>();
    for (const p of picks) {
      expect(status.get(p.respondentId)!.status).not.toBe('not_started');
      perButir.set(`${p.respondentId}:${p.itemCode}`, (perButir.get(`${p.respondentId}:${p.itemCode}`) ?? 0) + 1);
    }
    expect(Math.max(...perButir.values())).toBeLessThanOrEqual(10);
    for (const r of resp.filter((x) => x.status !== 'not_started')) {
      const its = items.filter((i) => i.respondentId === r.id);
      expect(its).toHaveLength(6);
      expect(its.filter((i) => i.status !== 'unanswered')).toHaveLength(r.status === 'complete' ? 6 : r.stepsDone);
      for (const i of its) expect(i.status === 'picked').toBe(perButir.has(`${r.id}:${i.itemCode}`));
    }
    // Uji 3: 5 responden memilih 10 rekan di ≥ 3 pertanyaan, 2 responden "Tidak ada yang sesuai" di ≥ 4 pertanyaan.
    const maks = new Map<string, number>();
    for (const [k, v] of perButir) if (v === 10) maks.set(k.split(':')[0], (maks.get(k.split(':')[0]) ?? 0) + 1);
    expect([...maks.values()].filter((v) => v >= 3)).toHaveLength(5);
    const none = new Map<string, number>();
    for (const i of items) if (i.status === 'none') none.set(i.respondentId, (none.get(i.respondentId) ?? 0) + 1);
    expect([...none.values()].filter((v) => v >= 4)).toHaveLength(2);
  });

  it('pola sesuai papan: Produksi ke dalam, TI pusat informasi, Medan jarang dimintai saran dari luar, Lina di pinggiran', async () => {
    const st = (await statistik(h, ids)) as Record<string, Record<string, number>>;
    expect(st.informasi.produksiDalamPct).toBeGreaterThanOrEqual(80);
    expect(st.informasi.keTIdariLintasPct).toBeGreaterThanOrEqual(30);
    expect(st.dukungan.medanDariLuarPerOrang).toBeLessThan(st.dukungan.cabangLainDariLuarPerOrang / 2);
    expect(st.informasi.dewi).toBeGreaterThan(st.informasi.agus);
    expect(st.dukungan.lina ?? 0).toBeLessThanOrEqual(2);
    for (const n of ['kolaborasi', 'informasi', 'dukungan']) expect(st[n].lintasPct).toBeGreaterThanOrEqual(25);
  });

  it('tokoh G2, persetujuan HR manager 101/3/19, sifat kerja 5 dari 6 dikonfirmasi', async () => {
    const roles = await h.db.select({ role: s.userRoles.role, email: s.users.email }).from(s.userRoles).innerJoin(s.users, eq(s.users.id, s.userRoles.userId)).where(eq(s.userRoles.companyId, ids.sinarId));
    expect(roles).toContainEqual({ role: 'management', email: 'irawan@sinarcontoh.example' });
    expect(roles).toContainEqual({ role: 'hr_manager', email: 'yuni@sinarcontoh.example' });
    const [yuni] = await h.db.select().from(s.employees).where(eq(s.employees.id, ids.yuniEmployeeId));
    expect(yuni).toMatchObject({ code: 'SC-0108', name: 'Yuni Astuti', position: 'Manajer Pengembangan SDM' });
    const ap = await h.db.select().from(s.accessApprovals).where(eq(s.accessApprovals.requestId, ids.accessRequestId));
    expect(ap).toHaveLength(123);
    expect([ap.filter((a) => a.decision === 'setuju').length, ap.filter((a) => a.decision === 'tolak').length, ap.filter((a) => !a.decision).length]).toEqual([101, 3, 19]);
    const sk = await h.db.select().from(s.unitWorkNatures).where(eq(s.unitWorkNatures.waveId, ids.waveId));
    expect(sk).toHaveLength(6);
    expect(sk.filter((x) => x.headAnsweredAt)).toHaveLength(5);
    expect(sk.filter((x) => x.headDecision === 'koreksi')).toHaveLength(1);
    expect(sk.filter((x) => x.analystValue)).toHaveLength(0);
  });
});

describe('seed G2 lewat testApp({ skenario: "g2" })', () => {
  it('Irawan masuk sebagai manajemen; Yuni (HR manager) wajib kode dan 22 peserta disembunyikan darinya', async () => {
    const t = await testApp({ skenario: 'g2' });
    try {
      const ir = await t.agent().post('/api/auth/login').send({ email: 'irawan@sinarcontoh.example', password: DEMO_PASSWORD }).expect(200);
      expect(ir.body).toMatchObject({ next: 'home', home: '/hasil', active: { role: 'management' } });
      const a = t.agent();
      const y = await a.post('/api/auth/login').send({ email: 'yuni@sinarcontoh.example', password: DEMO_PASSWORD }).expect(200);
      expect(y.body.next).toBe('mfa');
      const k = await a.post('/api/auth/mfa/kirim').expect(200);
      const v = await a.post('/api/auth/mfa/verify').send({ code: k.body.devCode }).expect(200);
      expect(v.body.active).toMatchObject({ role: 'hr_manager' });
      const st = await a.get('/api/admin/data-mentah').expect(200);
      expect(st.body).toMatchObject({ statusGelombang: 'closed', disembunyikan: 22 });
    } finally {
      await t.close();
    }
  }, 120_000);
});
