import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { issueTokenFor, testApp, type TestApp } from './helpers';
import { auditLogs, respondents } from '../src/db/schema';

/** MVP-B4f: mengubah jawaban yang sudah terkirim. */
const CODES = ['KOL-1', 'KOL-2', 'INF-1', 'INF-2', 'DUK-1', 'DUK-2'];
const UA_HP = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148';

describe('ubah jawaban setelah terkirim (MVP-B4f)', () => {
  let t: TestApp;
  const emp = (code: string) => t.ids.empId[code];

  async function kirimLengkap(code: string) {
    const tok = await issueTokenFor(t, code);
    const a = t.agent();
    await a.post('/api/r/buka').set('User-Agent', UA_HP).send({ token: tok.token }).expect(200);
    await a.post('/api/r/persetujuan').send({ agree: true, researchOptIn: false }).expect(200);
    for (const c of CODES) await a.put(`/api/r/jawaban/${c}`).send({ mode: 'picks', employeeIds: [emp('SC-0218')] }).expect(200);
    const ok = await a.post('/api/r/kirim').send({}).expect(200);
    return { a, respondentId: tok.respondentId, submittedAt: ok.body.submittedAt as string };
  }
  const logsOf = (respondentId: string, action: string) =>
    t.db.select().from(auditLogs).where(and(eq(auditLogs.objectType, 'respondent'), eq(auditLogs.objectId, respondentId), eq(auditLogs.action, action)));

  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(async () => t?.close());

  it('mengubah jawaban: status tetap Selesai, tanggal kirim tetap, waktu ubah tercatat tanpa isi jawaban', async () => {
    const { a, respondentId, submittedAt } = await kirimLengkap('SC-0603');
    let me = (await a.get('/api/r/saya').expect(200)).body;
    expect(me.answersChangedAt).toBeNull();
    expect(me.pernahTerkirimAt).toBeNull();

    const s = (await a.put('/api/r/jawaban/INF-1').send({ mode: 'picks', employeeIds: [emp('SC-0220')] }).expect(200)).body;
    expect(s.respondentStatus).toBe('complete');
    expect(s.answersChangedAt).toBeTruthy();
    me = (await a.get('/api/r/saya').expect(200)).body;
    expect(me.status).toBe('complete');
    expect(new Date(me.submittedAt).getTime()).toBe(new Date(submittedAt).getTime());
    expect(me.answersChangedAt).toBeTruthy();

    const logs = await logsOf(respondentId, 'ubah_jawaban_setelah_kirim');
    expect(logs).toHaveLength(1);
    // Tidak ada isi jawaban (id rekan) di riwayat.
    expect(JSON.stringify(logs)).not.toContain(emp('SC-0220'));
    expect(logs[0].actorUserId).toBeNull();

    // Pilih "Tidak ada yang sesuai" juga tetap Selesai.
    await a.put('/api/r/jawaban/INF-1').send({ mode: 'none' }).expect(200);
    me = (await a.get('/api/r/saya').expect(200)).body;
    expect(me.status).toBe('complete');
    expect(await logsOf(respondentId, 'ubah_jawaban_setelah_kirim')).toHaveLength(2);
  });

  it('jawaban yang diubah sebelum kirim tidak dicatat sebagai perubahan setelah kirim', async () => {
    const tok = await issueTokenFor(t, 'SC-0511');
    const a = t.agent();
    await a.post('/api/r/buka').set('User-Agent', UA_HP).send({ token: tok.token }).expect(200);
    await a.post('/api/r/persetujuan').send({ agree: true, researchOptIn: false }).expect(200);
    await a.put('/api/r/jawaban/KOL-1').send({ mode: 'none' }).expect(200);
    await a.put('/api/r/jawaban/KOL-1').send({ mode: 'picks', employeeIds: [emp('SC-0218')] }).expect(200);
    const [r] = await t.db.select().from(respondents).where(eq(respondents.id, tok.respondentId));
    expect(r.answersChangedAt).toBeNull();
    expect(await logsOf(tok.respondentId, 'ubah_jawaban_setelah_kirim')).toHaveLength(0);
  });

  it('mengosongkan pertanyaan wajib: turun ke Sebagian, ikut pengingat lagi, kirim ulang; riwayat C3 lengkap; tidak tampil di riwayat perusahaan', async () => {
    const { a, respondentId, submittedAt } = await kirimLengkap('SC-0306');
    const rina = await t.login('rina@sinarcontoh.example');
    // Sudah selesai: tidak bisa diingatkan.
    const tolak = await rina.post('/api/admin/pemantauan/pengingat').send({ sasaran: 'terpilih', respondentIds: [respondentId], kirimEmail: false }).expect(409);
    expect(tolak.body.code).toBe('no_recipients');

    await a.put('/api/r/jawaban/KOL-2').send({ mode: 'picks', employeeIds: [emp('SC-0220')] }).expect(200);
    await a.put('/api/r/jawaban/KOL-2').send({ mode: 'picks', employeeIds: [emp('SC-0218')] }).expect(200);
    const s = (await a.put('/api/r/jawaban/INF-1').send({ mode: 'picks', employeeIds: [] }).expect(200)).body;
    expect(s.respondentStatus).toBe('partial');
    let me = (await a.get('/api/r/saya').expect(200)).body;
    expect(me.status).toBe('partial');
    expect(me.submittedAt).toBeNull();
    expect(new Date(me.pernahTerkirimAt).getTime()).toBeGreaterThanOrEqual(new Date(submittedAt).getTime() - 5000);
    const kosong = await logsOf(respondentId, 'kosongkan_setelah_kirim');
    expect(kosong).toHaveLength(1);
    expect(kosong[0].newValue).toEqual({ belumDijawab: 1, terkirimSebelumnya: new Date(submittedAt).toISOString() });

    // Butir 5: yang turun lagi ke Sebagian ikut pengingat.
    const ingat = await rina.post('/api/admin/pemantauan/pengingat').send({ sasaran: 'terpilih', respondentIds: [respondentId], kirimEmail: false }).expect(200);
    expect(ingat.body.jumlah).toBe(1);

    // Mengisi lagi saat Sebagian bukan "perubahan setelah kirim".
    await a.put('/api/r/jawaban/INF-1').send({ mode: 'picks', employeeIds: [emp('SC-0218')] }).expect(200);
    expect(await logsOf(respondentId, 'ubah_jawaban_setelah_kirim')).toHaveLength(2);
    await a.post('/api/r/kirim').send({}).expect(200);
    me = (await a.get('/api/r/saya').expect(200)).body;
    expect(me.status).toBe('complete');
    expect(me.pernahTerkirimAt).toBeNull();

    const d = (await rina.get(`/api/admin/pemantauan/orang/${respondentId}`).expect(200)).body;
    const kej = d.riwayat.map((x: { kejadian: string; nilai: string | null }) => [x.kejadian, x.nilai]);
    expect(kej).toContainEqual(['Mengubah jawaban setelah terkirim', expect.stringMatching(/^2 kali, terakhir \d{2}\.\d{2}$/)]);
    expect(kej).toContainEqual(['Mengosongkan pertanyaan wajib setelah terkirim · status kembali Sebagian', null]);
    expect(kej.filter(([k]: [string]) => k === 'Menyelesaikan pengisian')).toHaveLength(2);

    const riwayat = (await rina.get('/api/admin/riwayat?page=1').expect(200)).body;
    const aksi = riwayat.items.map((x: { action: string }) => x.action);
    expect(aksi).not.toContain('ubah_jawaban_setelah_kirim');
    expect(aksi).not.toContain('kosongkan_setelah_kirim');
  });

  it('data lama tanpa riwayat kirim: setelah dikosongkan, waktu kirim sebelumnya tetap diketahui', async () => {
    // Andi Pratama di data contoh sudah Selesai tanpa catatan kirim_jawaban (seperti data sebelum riwayat lengkap).
    const tok = await issueTokenFor(t, 'SC-0218');
    const a = t.agent();
    await a.post('/api/r/buka').set('User-Agent', UA_HP).send({ token: tok.token }).expect(200);
    const [r0] = await t.db.select().from(respondents).where(eq(respondents.id, tok.respondentId));
    expect(r0.status).toBe('complete');
    expect(await logsOf(tok.respondentId, 'kirim_jawaban')).toHaveLength(0);
    await a.put('/api/r/jawaban/KOL-1').send({ mode: 'picks', employeeIds: [] }).expect(200);
    const me = (await a.get('/api/r/saya').expect(200)).body;
    expect(me.status).toBe('partial');
    expect(new Date(me.pernahTerkirimAt).getTime()).toBe(r0.submittedAt!.getTime());
  });

  it('data lama tanpa riwayat kirim tetap menampilkan satu "Menyelesaikan pengisian" di C3', async () => {
    const [r] = await t.db.select({ id: respondents.id }).from(respondents).where(and(eq(respondents.waveId, t.ids.waveId), eq(respondents.status, 'complete'))).limit(1);
    const rina = await t.login('rina@sinarcontoh.example');
    const d = (await rina.get(`/api/admin/pemantauan/orang/${r.id}`).expect(200)).body;
    expect(d.riwayat.filter((x: { kejadian: string }) => x.kejadian === 'Menyelesaikan pengisian')).toHaveLength(1);
  });
});
