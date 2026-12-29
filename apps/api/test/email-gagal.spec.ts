import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { testApp, type TestApp } from './helpers';
import { InvitationService } from '../src/modules/persiapan/invitation.service';
import { dispatches, outbox, respondents } from '../src/db/schema';

/** Resend tiruan: `ok` = diterima, selain itu ditolak dengan kode itu (mis. 429 kuota habis). */
const asli = globalThis.fetch;
function resend(status: number) {
  process.env.RESEND_API_KEY = 'uji';
  process.env.MAIL_FROM = 'uji@example.com';
  globalThis.fetch = (async () => new Response('{}', { status })) as typeof fetch;
}

async function emailBelumSelesai(t: TestApp, kecuali: string[] = []) {
  const rows = await t.db
    .select({ id: respondents.id })
    .from(respondents)
    .where(and(eq(respondents.waveId, t.ids.waveId), eq(respondents.channel, 'email'), eq(respondents.status, 'not_started')));
  return rows.map((r) => r.id).filter((id) => !kecuali.includes(id));
}
const kiriman = (t: TestApp, rid: string, kind: 'invitation' | 'reissue') =>
  t.db
    .select({ status: dispatches.status, sentAt: dispatches.sentAt })
    .from(dispatches)
    .where(and(eq(dispatches.respondentId, rid), eq(dispatches.kind, kind)));

describe('email ditolak layanan pengiriman (mis. kuota Resend habis)', () => {
  let t: TestApp;
  let rina: Awaited<ReturnType<TestApp['login']>>;
  beforeAll(async () => {
    t = await testApp();
    rina = await t.login('rina@sinarcontoh.example');
  });
  afterEach(() => {
    globalThis.fetch = asli;
    delete process.env.RESEND_API_KEY;
    delete process.env.MAIL_FROM;
  });
  afterAll(async () => t?.close());

  it('kirim ulang akses: ditolak → tercatat gagal (bukan terkirim) dan tampil di detail; kiriman berikutnya berhasil menggantikannya', async () => {
    const [rid] = await emailBelumSelesai(t);
    resend(429);
    const gagal = await rina.post(`/api/admin/pemantauan/orang/${rid}/kirim-ulang-akses`).expect(200);
    expect(gagal.body).toMatchObject({ kanal: 'email', status: 'email_failed' });
    expect(await kiriman(t, rid, 'reissue')).toEqual([{ status: 'email_failed', sentAt: null }]);
    const d = (await rina.get(`/api/admin/pemantauan/orang/${rid}`).expect(200)).body;
    expect(d.emailGagalTerakhir).toMatchObject({ jenis: 'reissue' });
    const daftar = (await rina.get('/api/admin/pemantauan/orang?per=200').expect(200)).body.baris.find((b: { id: string }) => b.id === rid);
    if (daftar) expect(daftar.pengingatTerakhir).toMatchObject({ status: 'email_failed' });

    resend(200);
    const ok = await rina.post(`/api/admin/pemantauan/orang/${rid}/kirim-ulang-akses`).expect(200);
    expect(ok.body).toMatchObject({ kanal: 'email', status: 'sent' });
    const rows = await kiriman(t, rid, 'reissue');
    expect(rows.map((r) => r.status)).toEqual(['sent']);
    expect(rows[0].sentAt).not.toBeNull();
    expect((await rina.get(`/api/admin/pemantauan/orang/${rid}`).expect(200)).body.emailGagalTerakhir).toBeNull();
  });

  it('undangan: ditolak → dicoba lagi otomatis setelah jeda (tidak dibanjiri tiap 30 detik), lalu terkirim', async () => {
    const inv = t.app.get(InvitationService);
    // Satu orang belum punya undangan sama sekali (seperti peserta yang baru ditambahkan).
    const [rid] = await emailBelumSelesai(t);
    await t.db.delete(dispatches).where(eq(dispatches.respondentId, rid));
    const outboxN = async () => ((await t.db.select({ n: sql<number>`count(*)::int` }).from(outbox).where(sql`true`)) as { n: number }[])[0].n;

    resend(429);
    await inv.sendDueInvitations(t.ids.waveId);
    expect(await kiriman(t, rid, 'invitation')).toEqual([{ status: 'email_failed', sentAt: null }]);

    // Langsung dipicu lagi (mis. halaman dibuka): belum lewat jeda → tidak dicoba ulang.
    const sebelum = await outboxN();
    await inv.sendDueInvitations(t.ids.waveId);
    expect(await outboxN()).toBe(sebelum);

    // Setelah jeda 10 menit dan layanan email pulih: terkirim, catatan gagal diganti.
    await t.db
      .update(dispatches)
      .set({ createdAt: new Date(Date.now() - 11 * 60_000) })
      .where(and(eq(dispatches.respondentId, rid), eq(dispatches.status, 'email_failed')));
    resend(200);
    const hasil = await inv.sendDueInvitations(t.ids.waveId);
    expect(hasil.email).toBeGreaterThanOrEqual(1);
    const rows = await kiriman(t, rid, 'invitation');
    expect(rows.map((r) => r.status)).toEqual(['sent']);

    // Sudah terkirim: tidak dikirim lagi.
    const n = await outboxN();
    await inv.sendDueInvitations(t.ids.waveId);
    expect(await outboxN()).toBe(n);
  });

  it('lokal tanpa RESEND_API_KEY: tetap dianggap terkirim (outbox), bukan gagal', async () => {
    const [rid] = await emailBelumSelesai(t);
    const r = await rina.post(`/api/admin/pemantauan/orang/${rid}/kirim-ulang-akses`).expect(200);
    expect(r.body).toMatchObject({ kanal: 'email', status: 'sent' });
  });
});
