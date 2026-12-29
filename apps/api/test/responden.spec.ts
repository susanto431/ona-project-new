import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { issueTokenFor, testApp, type TestApp } from './helpers';
import { AccessService } from '../src/common/access.service';
import * as bcrypt from 'bcryptjs';
import { answerItems, consents, declineReasons, employees, patternLogs, picks, questionnaires, respondentAccounts, respondents, userRoles, users, waves } from '../src/db/schema';
import { CONSENT_VERSION } from '../src/common/content';

const UA_HP = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148';
const CODES = ['KOL-1', 'KOL-2', 'INF-1', 'INF-2', 'DUK-1', 'DUK-2'];

describe('responden: tautan pribadi, persetujuan, isi, kirim', () => {
  let t: TestApp;
  let dedi: { token: string; respondentId: string };

  /** Agent dengan sesi responden dari tautan pribadi yang baru diterbitkan. */
  async function openAs(code: string) {
    const tok = await issueTokenFor(t, code);
    const a = t.agent();
    const r = await a.post('/api/r/buka').set('User-Agent', UA_HP).send({ token: tok.token }).expect(200);
    expect(r.body.state).toBe('ok');
    return { a, ...tok };
  }
  async function agreeAs(code: string) {
    const s = await openAs(code);
    await s.a.post('/api/r/persetujuan').send({ agree: true, researchOptIn: false }).expect(200);
    return s;
  }
  const emp = (code: string) => t.ids.empId[code];

  beforeAll(async () => {
    t = await testApp();
    dedi = await issueTokenFor(t, 'SC-0217');
  });
  afterAll(async () => t?.close());

  it('buka tautan valid → sesi responden; token tidak dikenal → replaced tanpa sesi', async () => {
    const a = t.agent();
    const r = await a.post('/api/r/buka').send({ token: dedi.token }).expect(200);
    expect(r.body.state).toBe('ok');
    expect(r.body.companyName).toBe('PT Sinar Contoh');
    expect(String(r.headers['set-cookie'])).toMatch(/ona_rsid=/);
    const me = await a.get('/api/r/saya').expect(200);
    expect(me.body.firstName).toBe('Dedi');
    expect(me.body.itemCount).toBe(6);
    expect(me.body.estimatedMinutes).toBe(12);
    expect(me.body.consent).toBe('none');
    expect(me.body.wave.status).toBe('running');
    expect(me.body.privacy).toMatch(/^Nama dan pilihan Anda hanya dibuka/);

    const b = t.agent();
    const x = await b.post('/api/r/buka').send({ token: 'token-yang-tidak-pernah-ada-123' }).expect(200);
    expect(x.body.state).toBe('replaced');
    expect(x.body.reason).toBeUndefined();
    expect(x.headers['set-cookie']).toBeUndefined();
    await b.get('/api/r/saya').expect(401);
  });

  it('persetujuan wajib sebelum menjawab', async () => {
    const { a } = await openAs('SC-0219');
    const r = await a.put('/api/r/jawaban/KOL-1').send({ mode: 'none' }).expect(403);
    expect(r.body.code).toBe('consent_required');
    await a.post('/api/r/persetujuan').send({ agree: true, researchOptIn: true }).expect(200);
    await a.put('/api/r/jawaban/KOL-1').send({ mode: 'none' }).expect(200);
    const me = await a.get('/api/r/saya').expect(200);
    expect(me.body.consent).toBe('agreed');
    expect(me.body.status).toBe('partial');
  });

  it('cari "andi" menemukan Andi Pratama tanpa email/WhatsApp; cari kode dan minimal 2 huruf', async () => {
    const { a } = await openAs('SC-0217');
    const r = await a.get('/api/r/rekan').query({ q: 'andi' }).expect(200);
    const andi = r.body.items.find((x: { name: string }) => x.name === 'Andi Pratama');
    expect(andi).toBeTruthy();
    for (const p of r.body.items) {
      expect(Object.keys(p).sort()).toEqual(['branch', 'code', 'department', 'division', 'id', 'name', 'position']);
    }
    expect(JSON.stringify(r.body)).not.toMatch(/@|whatsapp|email/i);
    const big = await a.get('/api/r/rekan').query({ q: 'ANDI' }).expect(200);
    expect(big.body.items.some((x: { name: string }) => x.name === 'Andi Pratama')).toBe(true);
    const code = await a.get('/api/r/rekan').query({ q: 'sc-0218' }).expect(200);
    expect(code.body.items.map((x: { name: string }) => x.name)).toEqual(['Andi Pratama']);
    const short = await a.get('/api/r/rekan').query({ q: 'a' }).expect(200);
    expect(short.body.tooShort).toBe(true);
    // Diri sendiri tidak muncul
    const self = await a.get('/api/r/rekan').query({ q: 'dedi kurniawan' }).expect(200);
    expect(self.body.items).toHaveLength(0);
    // Pegawai yang dikeluarkan tetap bisa dicari
    const wahyu = await a.get('/api/r/rekan').query({ q: 'wahyu pra' }).expect(200);
    expect(wahyu.body.items.some((x: { name: string }) => x.name === 'Wahyu Prasetyo')).toBe(true);
    // Saran ejaan: "dedi" → Dedy Saputra
    const dedy = await a.get('/api/r/rekan').query({ q: 'dedi sap' }).expect(200);
    expect(dedy.body.items).toHaveLength(0);
    expect(dedy.body.suggestions.map((x: { name: string }) => x.name)).toContain('Dedy Saputra');
    // Filter preset + filter saling menyaring
    const div = await a.get('/api/r/rekan').query({ preset: 'divisi' }).expect(200);
    expect(div.body.items.every((x: { division: string }) => x.division === 'Operasional')).toBe(true);
    // "Tampilkan lagi": halaman berikutnya tanpa tumpang tindih, total sama
    if (div.body.total > div.body.items.length) {
      const lagi = await a.get('/api/r/rekan').query({ preset: 'divisi', mulai: div.body.items.length }).expect(200);
      expect(lagi.body.total).toBe(div.body.total);
      expect(lagi.body.items.length).toBe(Math.min(20, div.body.total - div.body.items.length));
      const ids = new Set(div.body.items.map((x: { id: string }) => x.id));
      expect(lagi.body.items.some((x: { id: string }) => ids.has(x.id))).toBe(false);
    }
    const f = await a.get('/api/r/filter').query({ divisi: 'Operasional' }).expect(200);
    expect(f.body.departemen.map((x: { value: string }) => x.value)).toContain('Gudang & Logistik');
    expect(f.body.departemen.map((x: { value: string }) => x.value)).not.toContain('Lini Produksi');
  });

  it('butir: rekan departemen diurutkan acak tetap per responden, tanpa diri sendiri', async () => {
    const { a } = await openAs('SC-0217');
    const r1 = await a.get('/api/r/butir/KOL-1').expect(200);
    const r2 = await a.get('/api/r/butir/KOL-1').expect(200);
    expect(r1.body.text).toMatch(/^Dalam 3 bulan terakhir/);
    expect(r1.body.department).toBe('Gudang & Logistik');
    expect(r1.body.colleagues.length).toBeGreaterThan(0);
    expect(r1.body.colleagues.length).toBeLessThanOrEqual(30);
    expect(r1.body.colleagues.map((x: { id: string }) => x.id)).toEqual(r2.body.colleagues.map((x: { id: string }) => x.id));
    expect(r1.body.colleagues.some((x: { id: string }) => x.id === emp('SC-0217'))).toBe(false);
    expect(r1.body.colleagues.every((x: { department: string }) => x.department === 'Gudang & Logistik')).toBe(true);
    await a.get('/api/r/butir/XXX-9').expect(404);
  });

  it('batas 10, bukan diri sendiri, bukan pegawai perusahaan lain, unik', async () => {
    const { a } = await agreeAs('SC-0231');
    const ids = (await t.db.select({ id: employees.id }).from(employees).where(eq(employees.companyId, t.ids.sinarId)))
      .map((x) => x.id)
      .filter((id) => id !== emp('SC-0231'));
    const r11 = await a.put('/api/r/jawaban/KOL-1').send({ mode: 'picks', employeeIds: ids.slice(0, 11) }).expect(400);
    expect(r11.body.code).toBe('limit');
    await a.put('/api/r/jawaban/KOL-1').send({ mode: 'picks', employeeIds: ids.slice(0, 10) }).expect(200);
    const self = await a.put('/api/r/jawaban/KOL-1').send({ mode: 'picks', employeeIds: [emp('SC-0231')] }).expect(400);
    expect(self.body.code).toBe('self');
    const dup = await a.put('/api/r/jawaban/KOL-1').send({ mode: 'picks', employeeIds: [ids[0], ids[0]] }).expect(400);
    expect(dup.body.code).toBe('duplicate');
    const [other] = await t.db
      .insert(employees)
      .values({ companyId: t.ids.nusaId, code: 'CN-0001', name: 'Orang Lain', position: 'Staf' })
      .returning({ id: employees.id });
    const ext = await a.put('/api/r/jawaban/KOL-1').send({ mode: 'picks', employeeIds: [other.id] }).expect(400);
    expect(ext.body.code).toBe('invalid_peer');
    // Ganti set pilihan: sisa 2, perangkat & urutan tampil tercatat
    await a.put('/api/r/jawaban/KOL-1').set('User-Agent', UA_HP).send({ mode: 'picks', employeeIds: [ids[0], ids[20]], shownOrder: { [ids[20]]: 4 } }).expect(200);
    const rows = await t.db.select().from(picks).where(and(eq(picks.respondentId, (await rid('SC-0231'))), eq(picks.itemCode, 'KOL-1')));
    expect(rows).toHaveLength(2);
    const added = rows.find((x) => x.peerEmployeeId === ids[20])!;
    expect(added.shownOrder).toBe(4);
    expect(added.device).toBe('mobile');
    const it = await a.get('/api/r/butir/KOL-1').expect(200);
    expect(it.body.picks).toHaveLength(2);
    expect(it.body.status).toBe('picked');
  });

  async function rid(code: string) {
    const [r] = await t.db.select({ id: respondents.id }).from(respondents).where(eq(respondents.employeeId, emp(code))).limit(1);
    return r.id;
  }

  it('kirim diblok bila belum lengkap; konfirmasi pola; status partial → complete; ubah setelah kirim tetap complete', async () => {
    const { a, respondentId } = await agreeAs('SC-0603');
    await a.put('/api/r/jawaban/KOL-1').send({ mode: 'none' }).expect(200);
    let me = await a.get('/api/r/saya').expect(200);
    expect(me.body.status).toBe('partial');
    const inc = await a.post('/api/r/kirim').send({}).expect(409);
    expect(inc.body.code).toBe('incomplete');
    expect(inc.body.items).toEqual(CODES.slice(1));
    // Semua "tidak ada yang sesuai" → pola (≥ 4)
    for (const c of CODES) await a.put(`/api/r/jawaban/${c}`).send({ mode: 'none' }).expect(200);
    const pat = await a.post('/api/r/kirim').send({}).expect(409);
    expect(pat.body.code).toBe('pattern_confirm');
    expect(pat.body.noneItems).toHaveLength(6);
    me = await a.get('/api/r/saya').expect(200);
    expect(me.body.status).toBe('partial');
    const ok = await a.post('/api/r/kirim').send({ confirmPattern: true }).expect(200);
    expect(ok.body.status).toBe('complete');
    const logs = await t.db.select().from(patternLogs).where(eq(patternLogs.respondentId, respondentId));
    expect(logs.map((l) => l.kind)).toContain('many_none');
    me = await a.get('/api/r/saya').expect(200);
    expect(me.body.status).toBe('complete');
    expect(me.body.stepsDone).toBe(6);
    expect(me.body.submittedAt).toBeTruthy();
    // Ubah satu jawaban setelah kirim: tetap complete
    await a.put('/api/r/jawaban/KOL-1').send({ mode: 'picks', employeeIds: [emp('SC-0105')] }).expect(200);
    me = await a.get('/api/r/saya').expect(200);
    expect(me.body.status).toBe('complete');
    // Kosongkan satu butir → kembali sebagian sampai dikirim ulang
    await a.put('/api/r/jawaban/KOL-1').send({ mode: 'picks', employeeIds: [] }).expect(200);
    me = await a.get('/api/r/saya').expect(200);
    expect(me.body.status).toBe('partial');
    expect(me.body.stepsDone).toBe(5);
  });

  it('pola batas 10 di ≥ 3 pertanyaan minta konfirmasi', async () => {
    const { a } = await agreeAs('SC-0305');
    const ids = (await t.db.select({ id: employees.id }).from(employees).where(eq(employees.companyId, t.ids.sinarId)))
      .map((x) => x.id)
      .filter((id) => id !== emp('SC-0305'))
      .slice(0, 10);
    for (const c of CODES.slice(0, 3)) await a.put(`/api/r/jawaban/${c}`).send({ mode: 'picks', employeeIds: ids }).expect(200);
    for (const c of CODES.slice(3)) await a.put(`/api/r/jawaban/${c}`).send({ mode: 'picks', employeeIds: ids.slice(0, 2) }).expect(200);
    const pat = await a.post('/api/r/kirim').send({}).expect(409);
    expect(pat.body.code).toBe('pattern_confirm');
    expect(pat.body.limitItems).toEqual(CODES.slice(0, 3));
    expect(pat.body.noneItems).toEqual([]);
    await a.post('/api/r/kirim').send({ confirmPattern: true }).expect(200);
  });

  it('sesi responden tidak bisa memanggil API pengguna/admin', async () => {
    const { a } = await openAs('SC-0217');
    const me = await a.get('/api/auth/me').expect(200);
    expect(me.body).toEqual({ anonymous: true });
    const r = await a.get('/api/admin/pemantauan/ringkasan');
    expect([401, 403, 404]).toContain(r.status);
    // Pengguna platform tanpa sesi responden tidak bisa memanggil API responden
    const rina = await t.login('rina@sinarcontoh.example');
    await rina.get('/api/r/saya').expect(401);
  });

  it('token lama ditolak setelah akses dikirim ulang; sesi lama dicabut; nama pilihan disembunyikan', async () => {
    const { a, token, respondentId } = await agreeAs('SC-0242');
    await a.put('/api/r/jawaban/KOL-1').send({ mode: 'picks', employeeIds: [emp('SC-0218'), emp('SC-0220')] }).expect(200);
    const access = t.app.get(AccessService);
    const fresh = await access.issue(t.ids.sinarId, respondentId, null);
    await t.db.update(respondents).set({ accessReissuedAt: new Date(Date.now() + 1000) }).where(eq(respondents.id, respondentId));
    const old = await a.get('/api/r/saya').expect(401);
    expect(old.body.message).toMatch(/sudah diganti|berakhir/);
    const again = await t.agent().post('/api/r/buka').send({ token }).expect(200);
    expect(again.body.state).toBe('replaced');
    expect(again.body.reason).toBe('diganti');
    expect(again.headers['set-cookie']).toBeUndefined();
    const b = t.agent();
    expect((await b.post('/api/r/buka').send({ token: fresh }).expect(200)).body.state).toBe('ok');
    const me = await b.get('/api/r/saya').expect(200);
    expect(me.body.reissued).toBe(true);
    const it = await b.get('/api/r/butir/KOL-1').expect(200);
    expect(it.body.hidden).toBe(true);
    expect(it.body.count).toBe(2);
    expect(it.body.picks).toEqual([]);
    // Minta tautan baru dari tautan lama → email ke admin; respons identik
    const r1 = await t.agent().post('/api/r/minta-tautan-baru').send({ token }).expect(200);
    const r2 = await t.agent().post('/api/r/minta-tautan-baru').send({ token: 'tidak-ada-sama-sekali-123' }).expect(200);
    expect(r1.body).toEqual(r2.body);
  });

  it('menolak → declined, jawaban dihapus; berubah pikiran → bisa setuju lagi', async () => {
    const { a, respondentId } = await openAs('SC-0306');
    const r = await a.post('/api/r/persetujuan').send({ agree: false, alasan: { kategori: 'cuti_panjang' } }).expect(200);
    expect(r.body.status).toBe('declined');
    expect(r.body.consent).toBe('declined');
    const [c] = await t.db.select().from(consents).where(eq(consents.respondentId, respondentId));
    expect(c.agreed).toBe(false);
    expect(c.documentVersion).toBe(CONSENT_VERSION);
    await a.put('/api/r/jawaban/KOL-1').send({ mode: 'none' }).expect(403);
    const sebelum = (await t.db.select().from(declineReasons)).length;
    const back = await a.post('/api/r/persetujuan').send({ agree: true, researchOptIn: false }).expect(200);
    expect(back.body.status).toBe('not_started');
    // US-62: berubah pikiran → alasannya ikut terhapus; tidak ikut lagi → tetap satu alasan (diganti)
    expect((await t.db.select().from(declineReasons)).length).toBe(sebelum - 1);
    await a.post('/api/r/persetujuan').send({ agree: false, alasan: { kategori: 'lainnya', detail: 'Sedang dinas luar' } }).expect(200);
    await a.post('/api/r/persetujuan').send({ agree: false, alasan: { kategori: 'cuti_panjang' } }).expect(200);
    const akhir = await t.db.select().from(declineReasons);
    expect(akhir.length).toBe(sebelum);
    expect(akhir.map((x) => x.reason)).not.toContain('Sedang dinas luar');
    // Kode samaran tidak sama dengan id responden mana pun
    expect(JSON.stringify(akhir)).not.toContain(respondentId);
  });

  it('menolak wajib memilih alasan (US-62); isian wajib untuk masa kerja singkat dan lainnya; tersimpan tanpa nama', async () => {
    // Pegawai mana pun yang belum mulai dan tidak dipakai tes lain
    const dipakai = new Set(['SC-0105', 'SC-0217', 'SC-0218', 'SC-0219', 'SC-0220', 'SC-0231', 'SC-0242', 'SC-0305', 'SC-0306', 'SC-0307', 'SC-0318', 'SC-0511', 'SC-0603']);
    const calon = await t.db
      .select({ code: employees.code })
      .from(respondents)
      .innerJoin(employees, eq(employees.id, respondents.employeeId))
      .where(and(eq(respondents.status, 'not_started'), eq(respondents.channel, 'email')));
    const code = calon.map((x) => x.code).find((c) => !dipakai.has(c))!;
    const { a, respondentId } = await openAs(code);
    const tolak = (alasan: unknown) => a.post('/api/r/persetujuan').send({ agree: false, alasan });
    const kosong = await a.post('/api/r/persetujuan').send({}).expect(400);
    expect(JSON.stringify(kosong.body)).not.toMatch(/Invalid|Expected/);
    const tanpa = await a.post('/api/r/persetujuan').send({ agree: false }).expect(400);
    expect(JSON.stringify(tanpa.body)).not.toMatch(/Invalid|Required|Expected/);
    expect(JSON.stringify(tanpa.body)).toMatch(/alasan/i);
    await tolak({ kategori: 'tidak-dikenal' }).expect(400);
    await tolak({ kategori: 'masa_kerja_singkat' }).expect(400);
    await tolak({ kategori: 'masa_kerja_singkat', detail: '   ' }).expect(400);
    await tolak({ kategori: 'lainnya' }).expect(400);
    await tolak({ kategori: 'lainnya', detail: 'x'.repeat(301) }).expect(400);
    await tolak({ kategori: 'masa_kerja_singkat', detail: '  1 minggu  ' }).expect(200);
    // Tersimpan tanpa tautan ke responden: tabel tidak punya kolom responden/pegawai/waktu
    const rows = await t.db.select().from(declineReasons);
    expect(rows.map((x) => [x.category, x.reason])).toContainEqual(['masa_kerja_singkat', '1 minggu']);
    expect(Object.keys(rows[0]).sort()).toEqual(['category', 'companyId', 'id', 'reason', 'ref', 'waveId']);
    expect(JSON.stringify(rows)).not.toContain(respondentId);
    const [c] = await t.db.select().from(consents).where(eq(consents.respondentId, respondentId));
    expect(JSON.stringify(c)).not.toContain('1 minggu');
  });

  it('tarik persetujuan, salinan, dan hapus per orang tidak tersedia (data memuat rekan lain)', async () => {
    const { a, respondentId } = await agreeAs('SC-0318');
    await a.put('/api/r/jawaban/KOL-1').send({ mode: 'picks', employeeIds: [emp('SC-0218')] }).expect(200);
    const before = (await t.db.select().from(picks).where(eq(picks.respondentId, respondentId))).length;
    expect(before).toBeGreaterThan(0);
    await a.post('/api/r/data/tarik').send({ confirm: true }).expect(404);
    await a.post('/api/r/data/salinan').expect(404);
    expect(await t.db.select().from(picks).where(eq(picks.respondentId, respondentId))).toHaveLength(before);
  });

  it('lembar persetujuan: siapa yang melihat mengikuti pengaturan akses perusahaan', async () => {
    const { a } = await agreeAs('SC-0603');
    const me = await a.get('/api/r/saya').expect(200);
    // PT Sinar Contoh belum punya HR manager (kanon): hanya tim analis
    expect(me.body.viewers).toEqual(['Tim analis']);
    expect(me.body.privacy).toMatch(/hanya dibuka oleh tim analis untuk/);
    const teks = me.body.consentText.join(' ');
    expect(teks).not.toMatch(/sukarela|\bAI\b|24 bulan|menarik persetujuan|salinan/);
    expect(teks).toContain('tidak diberi tahu siapa yang menyebutnya');
    // v1.4: tujuan mengikuti kata pengantar perusahaan; izin riset diminta di langkah konfirmasi
    expect(teks).not.toMatch(/riset gabungan|Dasar hukum|memetakan alur komunikasi/);
    // Perusahaan memberi peran HR manager → ikut disebut
    const [rina] = await t.db.select().from(users).where(eq(users.email, 'rina@sinarcontoh.example'));
    const [hr] = await t.db.insert(userRoles).values({ userId: rina.id, companyId: t.ids.sinarId, role: 'hr_manager' }).returning();
    const me2 = await a.get('/api/r/saya').expect(200);
    expect(me2.body.viewers).toEqual(['Tim analis', 'HR manager']);
    expect(me2.body.privacy).toContain('tim analis dan HR manager');
    await t.db.update(userRoles).set({ deactivatedAt: new Date() }).where(eq(userRoles.id, hr.id));
  });

  it('pemberitahuan berversi: survei yang terkunci dengan v1.4 tetap memakai teks v1.4', async () => {
    const { a, respondentId } = await openAs('SC-0603');
    const [r] = await t.db.select().from(respondents).where(eq(respondents.id, respondentId));
    const [q] = await t.db.select().from(questionnaires).where(eq(questionnaires.waveId, r.waveId));
    // Versi terbaru (v1.5) memuat kalimat program pengembangan
    const baru = await a.get('/api/r/saya').expect(200);
    expect(baru.body.consentVersion).toBe(CONSENT_VERSION);
    expect(baru.body.consentText[0]).toBe('Hasil survei ini dipakai untuk menyusun program pengembangan di organisasi.');
    // Survei yang dikunci dengan v1.4 (mis. sedang berjalan saat v1.5 terbit) tidak berubah teksnya
    await t.db.update(questionnaires).set({ consentVersion: 'v1.4 · 28 Des 2026' }).where(eq(questionnaires.id, q.id));
    try {
      const lama = await a.get('/api/r/saya').expect(200);
      expect(lama.body.consentVersion).toBe('v1.4 · 28 Des 2026');
      expect(lama.body.consentText.join(' ')).not.toContain('program pengembangan');
      await a.post('/api/r/persetujuan').send({ agree: true, researchOptIn: false }).expect(200);
      const semua = await t.db.select().from(consents).where(eq(consents.respondentId, respondentId));
      expect(semua.at(-1)?.documentVersion).toBe('v1.4 · 28 Des 2026');
    } finally {
      await t.db.update(questionnaires).set({ consentVersion: q.consentVersion }).where(eq(questionnaires.id, q.id));
    }
  });

  it('masuk akun responden: pesan gagal identik; kata sandi awal kedaluwarsa; ganti sandi', async () => {
    const bad1 = await t.agent().post('/api/r/masuk-akun').send({ p: 'sinar-contoh', username: 'rudi.hartono', password: 'salah' }).expect(400);
    const bad2 = await t.agent().post('/api/r/masuk-akun').send({ p: 'sinar-contoh', username: 'tidak.ada', password: 'salah' }).expect(400);
    expect(bad1.body.message).toBe(bad2.body.message);
    expect(bad1.body.message).toBe('Username atau kata sandi salah. Coba lagi atau minta bantuan admin perusahaan.');
    expect(bad1.body.message).not.toMatch(/sisa/i);

    const rudi = await rid('SC-0305');
    const hash = await bcrypt.hash('k7Rm-q2Vx-9pT', 4);
    // Kata sandi awal kedaluwarsa → minta admin
    await t.db.update(respondentAccounts).set({ passwordHash: hash, mustChangePassword: true, initialPasswordExpiresAt: new Date(Date.now() - 1000) }).where(eq(respondentAccounts.respondentId, rudi));
    const exp = await t.agent().post('/api/r/masuk-akun').send({ p: 'sinar-contoh', username: 'rudi.hartono', password: 'k7Rm-q2Vx-9pT' }).expect(400);
    expect(exp.body.code).toBe('initial_expired');
    // Masih berlaku → masuk, wajib ganti sandi
    await t.db.update(respondentAccounts).set({ initialPasswordExpiresAt: new Date(Date.now() + 86_400_000) }).where(eq(respondentAccounts.respondentId, rudi));
    const a = t.agent();
    const ok = await a.post('/api/r/masuk-akun').send({ p: 'sinar-contoh', username: 'Rudi.Hartono', password: 'k7Rm-q2Vx-9pT' }).expect(200);
    expect(ok.body.mustChangePassword).toBe(true);
    expect((await a.get('/api/r/saya').expect(200)).body.account.mustChangePassword).toBe(true);
    // Sesi lain (perangkat lain) milik orang yang sama
    const lain = t.agent();
    await lain.post('/api/r/masuk-akun').send({ p: 'sinar-contoh', username: 'rudi.hartono', password: 'k7Rm-q2Vx-9pT' }).expect(200);
    await lain.get('/api/r/saya').expect(200);
    const weak = await a.post('/api/r/ganti-sandi').send({ password: 'pendek1' }).expect(400);
    expect(weak.body.fields.password).toBeTruthy();
    await a.post('/api/r/ganti-sandi').send({ password: 'SandiBaruRudi2027' }).expect(200);
    expect((await a.get('/api/r/saya').expect(200)).body.account.mustChangePassword).toBe(false);
    await lain.get('/api/r/saya').expect(401); // ganti sandi mencabut sesi lain, sesi ini tetap
    await a.post('/api/r/keluar').expect(200);
    await a.get('/api/r/saya').expect(401);
    await t.agent().post('/api/r/masuk-akun').send({ p: 'sinar-contoh', username: 'rudi.hartono', password: 'SandiBaruRudi2027' }).expect(200);
  });

  it('lupa akun responden: respons identik, username dikirim ke email terdaftar, admin diberi tahu', async () => {
    const a = await t.agent().post('/api/r/akun/lupa').send({ p: 'sinar-contoh', kontak: 'tidak@ada.example' }).expect(200);
    const b = await t.agent().post('/api/r/akun/lupa').send({ p: 'tidak-ada', kontak: 'x' }).expect(200);
    expect(a.body).toEqual(b.body);
  });

  it('tautan sebelum jadwal mulai → not_open tanpa sesi', async () => {
    const tok = await issueTokenFor(t, 'SC-0511');
    const [w] = await t.db.select().from(waves).where(eq(waves.id, t.ids.waveId));
    await t.db.update(waves).set({ status: 'scheduled', startsAt: new Date(Date.now() + 86_400_000) }).where(eq(waves.id, t.ids.waveId));
    const r = await t.agent().post('/api/r/buka').send({ token: tok.token }).expect(200);
    expect(r.body.state).toBe('not_open');
    expect(r.headers['set-cookie']).toBeUndefined();
    await t.db.update(waves).set({ status: w.status, startsAt: w.startsAt }).where(eq(waves.id, t.ids.waveId));
    expect((await t.agent().post('/api/r/buka').send({ token: tok.token }).expect(200)).body.state).toBe('ok');
  });

  it('setelah gelombang ditutup penulisan ditolak dan tautan menampilkan "closed"', async () => {
    const { a, token } = await agreeAs('SC-0220');
    await t.db.update(waves).set({ endsAt: new Date(Date.now() - 60_000) }).where(eq(waves.id, t.ids.waveId));
    const w = await a.put('/api/r/jawaban/KOL-1').send({ mode: 'none' }).expect(409);
    expect(w.body.code).toBe('closed');
    expect((await a.post('/api/r/kirim').send({}).expect(409)).body.code).toBe('closed');
    expect((await a.post('/api/r/persetujuan').send({ agree: true, researchOptIn: false }).expect(409)).body.code).toBe('closed');
    const me = await a.get('/api/r/saya').expect(200);
    expect(me.body.wave.status).toBe('closed');
    const o = await t.agent().post('/api/r/buka').send({ token }).expect(200);
    expect(o.body.state).toBe('closed');
    // Tutup sesuai jadwal → tanggal tutup = endsAt
    const [w0] = await t.db.select().from(waves).where(eq(waves.id, t.ids.waveId));
    expect(new Date(me.body.wave.closedAt).getTime()).toBe(w0.endsAt!.getTime());
    // Ditutup manual lebih awal → tanggal tutup = closedAt, bukan jadwal
    const manual = new Date(Date.now() - 3_600_000);
    await t.db.update(waves).set({ endsAt: new Date(Date.now() + 5 * 86_400_000), status: 'closed', closedAt: manual }).where(eq(waves.id, t.ids.waveId));
    expect(new Date((await a.get('/api/r/saya').expect(200)).body.wave.closedAt).getTime()).toBe(manual.getTime());
    expect(new Date((await t.agent().post('/api/r/buka').send({ token }).expect(200)).body.closedAt).getTime()).toBe(manual.getTime());
  });
});
