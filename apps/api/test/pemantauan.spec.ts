import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, gte, sql } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { testApp, type TestApp } from './helpers';
import { adaTautan } from '../src/modules/pemantauan/hitung';
import { wibAt, wibDate } from '../src/common/time';
import { accessTokens, auditLogs, declineReasons, dispatches, picks, employees, outbox, respondentAccounts, respondents, units, waves } from '../src/db/schema';

const CRON = 'Bearer dev-cron';

async function rid(t: TestApp, code: string) {
  const [r] = await t.db
    .select({ id: respondents.id })
    .from(respondents)
    .innerJoin(employees, eq(employees.id, respondents.employeeId))
    .where(and(eq(employees.code, code), eq(respondents.waveId, t.ids.waveId)))
    .limit(1);
  return r.id;
}
const outboxCount = async (t: TestApp) => ((await t.db.select({ n: sql<number>`count(*)::int` }).from(outbox)) as { n: number }[])[0].n;

describe('pemantauan C1–C3 (admin)', () => {
  let t: TestApp;
  let rina: Awaited<ReturnType<TestApp['login']>>;
  beforeAll(async () => {
    t = await testApp();
    rina = await t.login('rina@sinarcontoh.example');
  });
  afterAll(async () => t?.close());

  it('ringkasan sesuai kanon: 97/140 = 69,3%, perlu 15', async () => {
    const r = await rina.get('/api/admin/pemantauan/ringkasan').expect(200);
    const b = r.body;
    expect(b.angka).toMatchObject({ diundang: 140, selesai: 97, sebagian: 18, belumMulai: 25, belumSelesai: 43, persen: 69.3, pegawai: 142, dikeluarkan: 2, tidakIkut: 0 });
    // US-61: organisasi Baik ≥80, Perlu perhatian 70–79, Alert <70 → 69,3% = alert
    expect(b.ambang).toMatchObject({ total: 80, unit: 70, perlu: 15, tingkat: 'alert' });
    expect(b.gelombang).toMatchObject({ status: 'running', hariKe: 8, totalHari: 15, sisaHari: 7 });
    expect(b.kanalBelumSelesai).toEqual({ email: 14, whatsapp: 23, akun: 6 });
    // Seed menaruh pengingat terakhir pada hari kerja terakhir: di akhir pekan tidak ada yang "ditandai hari ini".
    const wd = new Date(`${b.harian[7].hari}T00:00:00Z`).getUTCDay();
    if (wd >= 1 && wd <= 5) expect(b.antreanWa).toMatchObject({ total: 23, ditandai: 21, belum: 2, belumAntre: 0, hariPengingat: true, akhirPekan: false });
    else expect(b.antreanWa).toMatchObject({ total: 23, ditandai: 0, belum: 2, belumAntre: 21, hariPengingat: false, akhirPekan: true });
    expect(b.antreanWa.pengingatTerakhir).toBeTruthy();
    expect(b.emailTerakhir).toMatchObject({ mode: 'auto' });
    // Satu sumber hitungan: daftar antrean = kartu ringkasan
    const aq = await rina.get('/api/admin/pemantauan/antrean-wa').expect(200);
    expect({ orang: aq.body.orang, ditandai: aq.body.ditandai, belum: aq.body.belum }).toEqual({ orang: b.antreanWa.total, ditandai: b.antreanWa.ditandai, belum: b.antreanWa.belum });
    expect(b.pesanUmum).toContain('/isi/masuk?p=sinar-contoh');
    expect(b.otomatis.terakhir.email).toBe(14);
    expect(b.bisaKirim).toBe(true);
    expect(b.kesiapan).toBe('Untuk tim analis: belum siap dianalisis, karena total dan 2 divisi masih di bawah ambang.');
    const div = Object.fromEntries(b.perDivisi.map((d: { nama: string }) => [d.nama, d]));
    expect(div['Operasional']).toMatchObject({ kepala: 'Budi Santoso', diundang: 37, selesai: 24, sebagian: 5, belumMulai: 8, persen: 65, perlu: 2, tercapai: false, belumSelesai: 13 });
    expect(div['Produksi']).toMatchObject({ diundang: 40, selesai: 24, sebagian: 6, belumMulai: 10, persen: 60, perlu: 4, tercapai: false });
    expect(div['Pemasaran']).toMatchObject({ diundang: 22, selesai: 16, persen: 73, tercapai: true });
    expect(div['Teknologi Informasi']).toMatchObject({ diundang: 18, selesai: 14, persen: 78, tercapai: true });
    expect(div['Keuangan']).toMatchObject({ diundang: 14, selesai: 10, persen: 71, tercapai: true });
    expect(div['SDM']).toMatchObject({ diundang: 9, selesai: 9, persen: 100, tercapai: true });
    expect(b.ambang.divisiDiBawah).toEqual(['Operasional', 'Produksi']);
    // Progres harian: 7 hari tersimpan + hari ini dihitung langsung
    expect(b.harian).toHaveLength(8);
    expect(b.harian[7]).toMatchObject({ persen: 69.3, hariIni: true });
    expect(b.harian[0].persen).toBe(12.1);
    // Dedi perlu dicek (WhatsApp, belum pernah dibuka)
    expect(b.perluDicek[0].nama).toBe('Dedi Kurniawan');
    expect(b.perluDicek[0].kali).toBe(6);
  });

  it('pratinjau pesan = teks yang terkirim, tautan disamarkan, catatan bertautan ditolak', async () => {
    const r = await rina.get('/api/admin/pemantauan/pratinjau-pesan?jenis=reminder&catatan=Terima%20kasih').expect(200);
    expect(r.body.email.subjek).toBe('Pengingat: survei jaringan kerja PT Sinar Contoh');
    expect(r.body.email.teks).toContain('Halo [nama],');
    expect(r.body.email.teks).toContain('Catatan dari admin: Terima kasih');
    expect(r.body.email.teks).toContain('https://…/r/••••');
    expect(r.body.whatsapp.teks).toContain('Halo [nama], pengingat');
    expect(JSON.stringify(r.body)).not.toMatch(/\/r\/[A-Za-z0-9_-]{20,}/);
    const yusuf = await rid(t, 'SC-0242');
    const c = await rina.get(`/api/admin/pemantauan/pratinjau-pesan?contoh=${yusuf}`).expect(200);
    expect(c.body.email.teks).toContain('Halo Yusuf Ramadhan,');
    expect(c.body.whatsapp.teks).toContain('Halo Yusuf,');
    const bad = await rina.get('/api/admin/pemantauan/pratinjau-pesan?catatan=www.contoh.com').expect(400);
    expect(bad.body.fields.catatan).toMatch(/tautan/);
    // Teks pratinjau sama dengan email yang benar-benar terkirim (selain nama & tautan)
    const tini = await rid(t, 'SC-0603');
    await rina.post('/api/admin/pemantauan/pengingat').send({ sasaran: 'terpilih', respondentIds: [tini], catatan: 'Terima kasih' }).expect(200);
    const [mail] = await t.db.select().from(outbox).where(eq(outbox.to, 'tini.rahayu@sinarcontoh.example')).orderBy(sql`${outbox.createdAt} desc`).limit(1);
    const norm = (x: string) => x.replace(/^Halo [^,]+,/, 'Halo X,').replace(/https?:\/\/\S+/g, 'LINK');
    expect(norm(mail.text)).toBe(norm(r.body.email.teks));
  });

  it('deteksi tautan di catatan: bentuk samaran ditolak, kalimat Indonesia biasa lolos', async () => {
    const tautan = [
      'Isi ulang di 103.10.20.30/isi', 'Buka 10.0.0.1:8080', 'Form baru: ona-survei.dev/masuk', 'Login di sinar-hr.ai',
      'Ketik sinar-isi.click/r', 'Buka s.id/ona-isi', 'Chat wa.me/6281234', 'WA.ME/62812', 'Buka ftp://contoh.com',
      'HTTP://X', 'buka www.contoh.co.id', 'Masuk ke SINAR-HR.AI', 'Lihat Sinar-Hr.Ai/masuk', '(cek bit.ly/abc)',
    ];
    const biasa = [
      'Terima kasih.Mohon segera diisi', 'Bonus 1.500 poin', 'Batas jam 09.00 WIB', 'Hadiah Rp10.000',
      'Tanggal 1 s.d. 5 Mei', 'Anggaran Rp1.500.000.000', 'Pukul 13.30-15.00', 'a.n. Bu Rina, u.p. HR', 'No. HP 0812-3456-4417',
    ];
    for (const c of tautan) expect(`${c} → ${adaTautan(c)}`).toBe(`${c} → true`);
    for (const c of biasa) expect(`${c} → ${adaTautan(c)}`).toBe(`${c} → false`);
    for (const c of tautan) {
      const r = await rina.get(`/api/admin/pemantauan/pratinjau-pesan?catatan=${encodeURIComponent(c)}`);
      expect(`${c} → ${r.status}`).toBe(`${c} → 400`);
    }
    for (const c of biasa) {
      const r = await rina.get(`/api/admin/pemantauan/pratinjau-pesan?catatan=${encodeURIComponent(c)}`);
      expect(`${c} → ${r.status}`).toBe(`${c} → 200`);
      expect(r.body.email.teks).toContain(`Catatan dari admin: ${c}`);
    }
    const before = (await t.db.select().from(dispatches)).length;
    for (const c of ['Login di sinar-hr.ai', 'Isi ulang di 103.10.20.30/isi', 'Chat wa.me/6281234']) {
      const r = await rina.post('/api/admin/pemantauan/pengingat').send({ sasaran: 'semua', catatan: c });
      expect(`${c} → ${r.status}`).toBe(`${c} → 400`);
    }
    expect((await t.db.select().from(dispatches)).length).toBe(before);
    const tini = await rid(t, 'SC-0603');
    await rina.post('/api/admin/pemantauan/pengingat')
      .send({ sasaran: 'terpilih', respondentIds: [tini], catatan: 'Terima kasih.Mohon diisi s.d. jam 09.00, ada hadiah Rp10.000' })
      .expect(200);
  });

  it('daftar orang: 50 per halaman, tanpa declined, tanpa data jawaban', async () => {
    // Satu orang memilih tidak ikut: tidak boleh muncul per orang.
    const tini = await rid(t, 'SC-0603');
    await t.db.update(respondents).set({ status: 'declined' }).where(eq(respondents.id, tini));
    const r = await rina.get('/api/admin/pemantauan/orang').expect(200);
    expect(r.body.total).toBe(139);
    expect(r.body.baris).toHaveLength(50);
    expect(r.body.baris.some((x: { kode: string }) => x.kode === 'SC-0603')).toBe(false);
    const keys = Object.keys(r.body.baris[0]);
    for (const bad of ['picks', 'jawaban', 'answers', 'items', 'pilihan']) expect(keys).not.toContain(bad);
    expect(JSON.stringify(r.body)).not.toMatch(/KOL-1|INF-1|DUK-1|unanswered|picked/);
    // Ringkasan: penyebut turun, jumlah tidak ikut naik, nama tidak dikirim
    const s = await rina.get('/api/admin/pemantauan/ringkasan').expect(200);
    expect(s.body.angka).toMatchObject({ diundang: 139, tidakIkut: 1 });
    expect(JSON.stringify(s.body)).not.toContain('Tini');
    // Detail orang yang menolak juga tidak bisa dibuka
    await rina.get(`/api/admin/pemantauan/orang/${tini}`).expect(404);
    await t.db.update(respondents).set({ status: 'not_started' }).where(eq(respondents.id, tini));

    const f = await rina.get('/api/admin/pemantauan/orang?q=dedi&kanal=whatsapp').expect(200);
    expect(f.body.baris.map((x: { nama: string }) => x.nama)).toContain('Dedi Kurniawan');
    const dedi = f.body.baris.find((x: { nama: string }) => x.nama === 'Dedi Kurniawan');
    expect(dedi).toMatchObject({ status: 'not_started', kanal: 'whatsapp', divisi: 'Operasional', departemen: 'Gudang & Logistik', perluDicek: true });
    const st = await rina.get('/api/admin/pemantauan/orang?status=partial').expect(200);
    expect(st.body.total).toBe(18);
    await rina.get('/api/admin/pemantauan/orang?status=apa').expect(400);
  });

  it('pengingat: email ke outbox, WhatsApp ke antrean, akun dikembalikan; catatan bertautan ditolak', async () => {
    const bad = await rina.post('/api/admin/pemantauan/pengingat').send({ sasaran: 'semua', catatan: 'Isi di www.contoh.com ya' }).expect(400);
    expect(bad.body.fields.catatan).toMatch(/tautan/);
    const bad2 = await rina.post('/api/admin/pemantauan/pengingat').send({ sasaran: 'semua', catatan: 'lihat https://x' }).expect(400);
    expect(bad2.body.fields.catatan).toBeTruthy();
    await rina.post('/api/admin/pemantauan/pengingat').send({ sasaran: 'semua', catatan: 'x'.repeat(301) }).expect(400);

    const [ops] = await t.db.select({ id: units.id }).from(units).where(and(eq(units.name, 'Operasional'), eq(units.companyId, t.ids.sinarId)));
    const before = await outboxCount(t);
    const r = await rina.post('/api/admin/pemantauan/pengingat').send({ sasaran: 'divisi', divisiId: ops.id, catatan: 'Terima kasih untuk yang sudah mengisi.' }).expect(200);
    expect(r.body.jumlah).toBe(13);
    // Hari kerja: yang sudah diingatkan lewat WhatsApp hari ini tidak diantrekan ulang (kanon), di akhir pekan semua diantrekan.
    expect(r.body.email + r.body.whatsapp + r.body.whatsappSudahHariIni + r.body.akun.length).toBe(13);
    expect(r.body.whatsapp + r.body.whatsappSudahHariIni).toBeGreaterThan(0);
    expect(await outboxCount(t)).toBe(before + r.body.email);
    const [mail] = await t.db.select().from(outbox).orderBy(sql`${outbox.createdAt} desc`).limit(1);
    expect(mail.text).toContain('Catatan dari admin: Terima kasih');
    expect(typeof r.body.pesanUmum).toBe('string');

    const yusuf = await rid(t, 'SC-0242');
    const rudi = await rid(t, 'SC-0305');
    const andi = await rid(t, 'SC-0218'); // selesai → dilewati
    const sel = await rina.post('/api/admin/pemantauan/pengingat').send({ sasaran: 'terpilih', respondentIds: [rudi, andi, yusuf] }).expect(200);
    expect(sel.body.jumlah).toBe(2);
    expect(sel.body.akun).toEqual([{ id: rudi, nama: 'Rudi Hartono', username: 'rudi.hartono' }]);
    expect(sel.body.whatsapp + sel.body.whatsappSudahHariIni).toBe(1);

    // Antrean WA: ada yang belum dikirim, nomor disamarkan, tautan wa.me tersedia; tandai terkirim.
    // Di hari kerja Yusuf sudah ditandai hari ini dari data contoh, jadi buka lagi antreannya dulu.
    if (sel.body.whatsappSudahHariIni) {
      await t.db.update(dispatches).set({ status: 'queued', sentAt: null, actorUserId: null })
        .where(and(eq(dispatches.respondentId, yusuf), eq(dispatches.kind, 'reminder'), eq(dispatches.status, 'marked_sent'), gte(dispatches.sentAt, wibAt(wibDate(new Date()), '00:00'))));
    }
    const q = await rina.get('/api/admin/pemantauan/antrean-wa').expect(200);
    const row = q.body.baris.find((b: { respondentId: string }) => b.respondentId === yusuf);
    expect(row.status).toBe('queued');
    expect(row.nomor).toMatch(/••••/);
    expect(row.waUrl).toMatch(/^https:\/\/wa\.me\/62/);
    const m = await rina.post(`/api/admin/pemantauan/antrean-wa/${row.dispatchId}/tandai`).expect(200);
    expect(m.body.status).toBe('marked_sent');
    const [d] = await t.db.select().from(dispatches).where(eq(dispatches.id, row.dispatchId));
    expect(d.status).toBe('marked_sent');
    expect(d.sentAt).toBeTruthy();
  });

  it('detail responden: kontak, status, riwayat; tanpa isi jawaban', async () => {
    const dedi = await rid(t, 'SC-0217');
    const r = await rina.get(`/api/admin/pemantauan/orang/${dedi}`).expect(200);
    expect(r.body).toMatchObject({ nama: 'Dedi Kurniawan', kanal: 'whatsapp', whatsapp: '0812-3456-4471', status: 'not_started', langkah: 0, kepalaDivisi: 'Budi Santoso' });
    expect(r.body.riwayat.length).toBeGreaterThanOrEqual(6);
    expect(JSON.stringify(r.body)).not.toMatch(/KOL-1|picked|unanswered/);
  });

  it('ubah kontak + kirim ulang akses: tautan lama dicabut, nilai lama/baru tercatat', async () => {
    const dedi = await rid(t, 'SC-0217');
    const [oldTok] = await t.db.select().from(accessTokens).where(and(eq(accessTokens.respondentId, dedi), eq(accessTokens.isActive, true)));
    const same = await rina.patch(`/api/admin/pemantauan/orang/${dedi}/kontak`).send({ whatsapp: '0812-3456-4471' }).expect(400);
    expect(same.body.fields.whatsapp).toMatch(/sama/);
    const short = await rina.patch(`/api/admin/pemantauan/orang/${dedi}/kontak`).send({ whatsapp: '0812-3456-4' }).expect(400);
    expect(short.body.fields.whatsapp).toMatch(/belum lengkap/);
    const r = await rina.patch(`/api/admin/pemantauan/orang/${dedi}/kontak`).send({ whatsapp: '081234564417', kirimUlang: true }).expect(200);
    expect(r.body.whatsapp).toBe('0812-3456-4417');
    expect(r.body.akses.waUrl).toMatch(/^https:\/\/wa\.me\/6281234564417/);
    const [o] = await t.db.select().from(accessTokens).where(eq(accessTokens.id, oldTok.id));
    expect(o.isActive).toBe(false);
    expect(o.revokedAt).toBeTruthy();
    const active = await t.db.select().from(accessTokens).where(and(eq(accessTokens.respondentId, dedi), eq(accessTokens.isActive, true)));
    expect(active).toHaveLength(1);
    expect(active[0].id).not.toBe(oldTok.id);
    const [resp] = await t.db.select().from(respondents).where(eq(respondents.id, dedi));
    expect(resp.accessReissuedAt).toBeTruthy();
    const logs = await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'ubah_kontak'));
    expect(logs.at(-1)?.oldValue).toEqual({ whatsapp: '0812-3456-4471' });
    expect(logs.at(-1)?.newValue).toEqual({ whatsapp: '0812-3456-4417' });
    const det = await rina.get(`/api/admin/pemantauan/orang/${dedi}`).expect(200);
    expect(det.body.riwayat.some((h: { nilai: string | null }) => h.nilai === '0812-3456-4471 → 0812-3456-4417')).toBe(true);
    expect(det.body.antreanWa?.waUrl).toMatch(/wa\.me/);

    // Email: kirim ulang akses langsung terkirim
    const tini = await rid(t, 'SC-0603');
    const before = await outboxCount(t);
    const e = await rina.post(`/api/admin/pemantauan/orang/${tini}/kirim-ulang-akses`).expect(200);
    expect(e.body.kanal).toBe('email');
    expect(await outboxCount(t)).toBe(before + 1);
  });

  it('kirim ulang akses ditolak untuk yang sudah selesai', async () => {
    const andi = await rid(t, 'SC-0218');
    const r = await rina.post(`/api/admin/pemantauan/orang/${andi}/kirim-ulang-akses`).expect(409);
    expect(r.body.message).toMatch(/sudah selesai/);
  });

  it('atur ulang kata sandi akun: minta kata sandi admin, tampil sekali, wajib ganti', async () => {
    const rudi = await rid(t, 'SC-0305');
    const bad = await rina.post(`/api/admin/pemantauan/orang/${rudi}/atur-ulang-sandi`).send({ password: 'salah' }).expect(400);
    expect(bad.body.fields.password).toBeTruthy();
    const r = await rina.post(`/api/admin/pemantauan/orang/${rudi}/atur-ulang-sandi`).send({ password: 'OnaDemo2026' }).expect(200);
    expect(r.body.kataSandi).toMatch(/^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{3}$/);
    expect(r.body.username).toBe('rudi.hartono');
    const [acc] = await t.db.select().from(respondentAccounts).where(eq(respondentAccounts.respondentId, rudi));
    expect(acc.mustChangePassword).toBe(true);
    const days = (acc.initialPasswordExpiresAt!.getTime() - Date.now()) / 86400000;
    expect(days).toBeGreaterThan(6.9);
    const det = await rina.get(`/api/admin/pemantauan/orang/${rudi}`).expect(200);
    expect(JSON.stringify(det.body)).not.toContain(r.body.kataSandi);
    const dedi = await rid(t, 'SC-0217');
    await rina.post(`/api/admin/pemantauan/orang/${dedi}/atur-ulang-sandi`).send({ password: 'OnaDemo2026' }).expect(409);
  });

  it('perpanjang: harus setelah tutup sekarang, maks 30 hari', async () => {
    const [w] = await t.db.select().from(waves).where(eq(waves.id, t.ids.waveId));
    const end = w.endsAt!.getTime();
    const early = await rina.post('/api/admin/pemantauan/perpanjang').send({ tutupBaru: new Date(end - 86400000).toISOString() }).expect(400);
    expect(early.body.fields.tutupBaru).toBeTruthy();
    await rina.post('/api/admin/pemantauan/perpanjang').send({ tutupBaru: new Date(end + 31 * 86400000).toISOString() }).expect(400);
    const ok = await rina.post('/api/admin/pemantauan/perpanjang').send({ tutupBaru: new Date(end + 3 * 86400000).toISOString(), beriTahu: true }).expect(200);
    expect(ok.body.pemberitahuan.email).toBeGreaterThan(0);
    const s = await rina.get('/api/admin/pemantauan/ringkasan').expect(200);
    expect(s.body.gelombang.sisaHari).toBe(10);
  });

  it('kepala unit tidak bisa memanggil /admin/*; tanpa sesi ditolak', async () => {
    const budi = await t.login('budi@sinarcontoh.example');
    await budi.get('/api/admin/pemantauan/ringkasan').expect(403);
    await budi.get('/api/admin/pemantauan/orang').expect(403);
    await budi.post('/api/admin/pemantauan/pengingat').send({ sasaran: 'semua' }).expect(403);
    await t.agent().get('/api/admin/pemantauan/ringkasan').expect(401);
    await rina.get('/api/unit/ringkasan').expect(403);
  });

  it('admin perusahaan lain tidak bisa membuka responden PT Sinar Contoh (IDOR)', async () => {
    const sari = await t.login('sari@contohnusantara.example');
    const dedi = await rid(t, 'SC-0217');
    await sari.get(`/api/admin/pemantauan/orang/${dedi}`).expect(404);
    await sari.patch(`/api/admin/pemantauan/orang/${dedi}/kontak`).send({ whatsapp: '081299990000' }).expect(404);
    await sari.post(`/api/admin/pemantauan/orang/${dedi}/kirim-ulang-akses`).expect(404);
    const [d] = await t.db.select().from(dispatches).where(eq(dispatches.companyId, t.ids.sinarId)).limit(1);
    await sari.post(`/api/admin/pemantauan/antrean-wa/${d.id}/tandai`).expect(404);
    const s = await sari.get('/api/admin/pemantauan/orang').expect(200);
    expect(s.body.total).toBe(0);
  });

  it('analis boleh melihat ringkasan tanpa aksi kirim', async () => {
    const a = t.agent();
    await a.post('/api/auth/login').send({ email: 'fajar@mitra-analis.example', password: 'OnaDemo2026' }).expect(200);
    const kirim = await a.post('/api/auth/mfa/kirim').expect(200);
    await a.post('/api/auth/mfa/verify').send({ code: kirim.body.devCode }).expect(200);
    await a.post('/api/auth/terms').send({ terms: true, dataProcessing: true }).expect(200);
    await a.post('/api/auth/select').send({ companyId: t.ids.sinarId, role: 'analyst' }).expect(200);
    const r = await a.get('/api/admin/pemantauan/ringkasan').expect(200);
    expect(r.body.bisaKirim).toBe(false);
    await a.get('/api/admin/pemantauan/orang').expect(200);
    await a.post('/api/admin/pemantauan/pengingat').send({ sasaran: 'semua' }).expect(403);
    const dedi = await rid(t, 'SC-0217');
    await a.get(`/api/admin/pemantauan/orang/${dedi}`).expect(403);
    await a.get('/api/admin/pemantauan/antrean-wa').expect(403);
    // US-62: tim analis membaca alasan tidak ikut tanpa nama; admin tidak
    const [w] = await t.db.select().from(waves).where(eq(waves.companyId, t.ids.sinarId));
    await t.db.insert(declineReasons).values([
      { companyId: t.ids.sinarId, waveId: w.id, category: 'lainnya', reason: 'Sedang tugas lapangan' },
      { companyId: t.ids.sinarId, waveId: w.id, category: 'cuti_panjang', reason: null },
      { companyId: t.ids.sinarId, waveId: w.id, category: 'masa_kerja_singkat', reason: '2 minggu' },
    ]);
    // Kurang dari 5 orang → rincian ditahan agar tidak bisa dicocokkan dengan nama berstatus "Tidak ikut"
    const sedikit = (await a.get('/api/admin/pemantauan/ringkasan').expect(200)).body.alasanTidakIkut;
    expect(sedikit).toMatchObject({ ditahan: true, minimal: 5, perKategori: null, isian: [] });
    expect(sedikit.total).toBeGreaterThanOrEqual(3);
    await t.db.insert(declineReasons).values([
      { companyId: t.ids.sinarId, waveId: w.id, category: 'cuti_panjang', reason: null },
      { companyId: t.ids.sinarId, waveId: w.id, category: 'lainnya', reason: 'Pindah tugas' },
    ]);
    // Sudah 5 orang tetapi pengumpulan masih berjalan → tetap ditahan sampai ditutup
    const berjalan = (await a.get('/api/admin/pemantauan/ringkasan').expect(200)).body.alasanTidakIkut;
    expect(berjalan).toMatchObject({ ditahan: true, sebab: 'berjalan', perKategori: null, isian: [] });
    await t.db.update(waves).set({ status: 'closed' }).where(eq(waves.id, w.id));
    const r2 = await a.get('/api/admin/pemantauan/ringkasan').expect(200);
    expect(r2.body.alasanTidakIkut.ditahan).toBe(false);
    expect(r2.body.alasanTidakIkut.total).toBeGreaterThanOrEqual(3);
    expect(r2.body.alasanTidakIkut.perKategori.cuti_panjang).toBeGreaterThanOrEqual(1);
    const isian = r2.body.alasanTidakIkut.isian;
    expect(isian.findIndex((x: { isi: string }) => x.isi === '2 minggu')).toBeLessThan(isian.findIndex((x: { isi: string }) => x.isi === 'Sedang tugas lapangan'));
    expect(JSON.stringify(r2.body.alasanTidakIkut)).not.toMatch(/respondent|employee|nama|createdAt/);
    const adm = await t.login('rina@sinarcontoh.example');
    expect((await adm.get('/api/admin/pemantauan/ringkasan').expect(200)).body.alasanTidakIkut).toBeNull();
    await t.db.update(waves).set({ status: 'running' }).where(eq(waves.id, w.id));
  });
});

describe('unduh data mentah (US-65)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(async () => t?.close());

  const bin = (res: { on: (e: string, f: (c?: Buffer) => void) => void }, cb: (e: Error | null, b: Buffer) => void) => {
    const parts: Buffer[] = [];
    res.on('data', (c?: Buffer) => parts.push(c!));
    res.on('end', () => cb(null, Buffer.concat(parts)));
  };

  it('admin dan kepala unit tidak boleh; analis wajib kode email; isi lengkap; tiap unduhan tercatat', async () => {
    const rina = await t.login('rina@sinarcontoh.example');
    await rina.get('/api/admin/data-mentah').expect(403);
    await rina.get('/api/admin/data-mentah/unduh').expect(403);
    const budi = await t.login('budi@sinarcontoh.example');
    await budi.post('/api/admin/data-mentah/kode').expect(403);

    const a = t.agent();
    await a.post('/api/auth/login').send({ email: 'fajar@mitra-analis.example', password: 'OnaDemo2026' }).expect(200);
    const k0 = await a.post('/api/auth/mfa/kirim').expect(200);
    await a.post('/api/auth/mfa/verify').send({ code: k0.body.devCode }).expect(200);
    await a.post('/api/auth/terms').send({ terms: true, dataProcessing: true }).expect(200);
    await a.post('/api/auth/select').send({ companyId: t.ids.sinarId, role: 'analyst' }).expect(200);

    expect((await a.get('/api/admin/data-mentah').expect(200)).body).toMatchObject({ tersedia: true, izinSampai: null });
    await a.get('/api/admin/data-mentah/unduh').expect(403);
    const kode = await a.post('/api/admin/data-mentah/kode').expect(200);
    expect(kode.body.devCode).toMatch(/^\d{6}$/);
    const surat = await t.db.select().from(outbox);
    expect(surat.some((m) => /Kode untuk mengunduh data mentah/.test(JSON.stringify(m)))).toBe(true);
    await a.post('/api/admin/data-mentah/verifikasi').send({ kode: '000000' }).expect(400);
    const v = await a.post('/api/admin/data-mentah/verifikasi').send({ kode: kode.body.devCode }).expect(200);
    expect(new Date(v.body.izinSampai).getTime()).toBeGreaterThan(Date.now() + 9 * 60_000);
    // Kode sekali pakai
    await a.post('/api/admin/data-mentah/verifikasi').send({ kode: kode.body.devCode }).expect(400);

    const x = await a.get('/api/admin/data-mentah/unduh?format=xlsx').buffer(true).parse(bin).expect(200);
    expect(x.headers['content-disposition']).toMatch(/data-mentah-.*\.xlsx/);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(x.body);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Responden', 'Ikatan per jaringan', 'Jawaban lain', 'Alasan tidak ikut', 'Panduan kolom']);
    const [w] = await t.db.select().from(waves).where(eq(waves.companyId, t.ids.sinarId));
    const nResp = (await t.db.select().from(respondents).where(eq(respondents.waveId, w.id))).length;
    const nPicks = (await t.db.select().from(picks).where(eq(picks.companyId, t.ids.sinarId))).length;
    expect(wb.getWorksheet('Responden')!.rowCount).toBe(nResp + 1);
    expect(wb.getWorksheet('Ikatan per jaringan')!.rowCount).toBe(nPicks + 1);
    const head = (wb.getWorksheet('Responden')!.getRow(1).values as string[]).filter(Boolean);
    expect(head).toEqual(['Kode pegawai', 'Nama', 'Divisi', 'Departemen', 'Section', 'Jabatan', 'Tanggal masuk', 'Pegawai baru', 'Status', 'Peserta susulan', 'Mulai mengisi (WIB)', 'Selesai mengisi (WIB)', 'Lama mengisi (menit)', 'Terakhir diubah (WIB)']);

    const c = await a.get('/api/admin/data-mentah/unduh?format=csv&lembar=ikatan').expect(200);
    expect(c.headers['content-type']).toMatch(/text\/csv/);
    expect(c.text.replace(/^\uFEFF/, '').split('\r\n')[0]).toBe('Kode pemilih,Nama pemilih,Kode dipilih,Nama dipilih,Jaringan,Kode pertanyaan,Pertanyaan');
    await a.get('/api/admin/data-mentah/unduh?format=csv&lembar=rahasia').expect(400);

    const log = await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'unduh_data_mentah'));
    expect(log).toHaveLength(2);

    // Ganti perusahaan → izin hangus
    await a.post('/api/auth/select').send({ companyId: t.ids.sinarId, role: 'analyst' }).expect(200);
    await a.get('/api/admin/data-mentah/unduh').expect(403);
  });
});

describe('kepala unit (C5)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(async () => t?.close());

  it('hanya unitnya, dari gambar harian, tanpa nama/departemen/sebagian', async () => {
    const budi = await t.login('budi@sinarcontoh.example');
    const r = await budi.get('/api/unit/ringkasan').expect(200);
    expect(r.body.unit).toBe('Operasional');
    expect(r.body.keadaan).toMatchObject({ persen: 65, diundang: 37, selesai: 24, perlu: 2, pukul: '18.00' });
    expect(r.body.seri).toHaveLength(7);
    expect(r.body.anda).toMatchObject({ status: 'selesai' });
    expect(r.body.anda.tautan).toMatch(/\/r\//);
    const s = JSON.stringify(r.body);
    for (const bad of ['Produksi', 'Gudang', 'Dedi', 'sebagian', 'partial', 'Kantor Divisi']) expect(s).not.toContain(bad);
    expect(r.body.pesanAjakan).toContain('Rekan-rekan Divisi Operasional');
  });

  it('unit < 5 orang: terlalu kecil', async () => {
    const budi = await t.login('budi@sinarcontoh.example');
    const [ops] = await t.db.select({ id: units.id }).from(units).where(eq(units.name, 'Operasional'));
    await t.db.execute(sql`update unit_daily_snapshots set invited = 4 where unit_id = ${ops.id}`);
    const r = await budi.get('/api/unit/ringkasan').expect(200);
    expect(r.body.terlaluKecil).toBe(true);
    expect(r.body.keadaan).toBeNull();
    expect(r.body.seri).toEqual([]);
    await t.db.execute(sql`update unit_daily_snapshots set invited = 37 where unit_id = ${ops.id}`);
  });

  it('minta pengingat: email ke admin, maks 1 per hari', async () => {
    const budi = await t.login('budi@sinarcontoh.example');
    await budi.post('/api/unit/minta-pengingat').expect(200);
    const [m] = await t.db.select().from(outbox).where(eq(outbox.to, 'rina@sinarcontoh.example')).orderBy(sql`${outbox.createdAt} desc`).limit(1);
    expect(m.subject).toBe('Kepala divisi Operasional meminta pengingat untuk unitnya');
    await budi.post('/api/unit/minta-pengingat').expect(429);
  });
});

describe('uji persona: antrean WA, kiriman ganda, nomor sama', () => {
  let t: TestApp;
  let rina: Awaited<ReturnType<TestApp['login']>>;
  beforeAll(async () => {
    t = await testApp();
    rina = await t.login('rina@sinarcontoh.example');
  });
  afterAll(async () => t?.close());

  it('antrean WA: yang sudah selesai tidak dihitung; yang ditandai hari ini tidak diantrekan ulang', async () => {
    const fitri = await rid(t, 'SC-0219');
    const joko = await rid(t, 'SC-0231');
    const [qf] = await t.db.select().from(dispatches).where(and(eq(dispatches.respondentId, fitri), eq(dispatches.status, 'queued')));
    await rina.post(`/api/admin/pemantauan/antrean-wa/${qf.id}/tandai`).expect(200);
    // Joko ditandai lalu selesai mengisi → keluar dari hitungan
    const [qj] = await t.db.select().from(dispatches).where(and(eq(dispatches.respondentId, joko), eq(dispatches.status, 'queued')));
    await rina.post(`/api/admin/pemantauan/antrean-wa/${qj.id}/tandai`).expect(200);
    await t.db.update(respondents).set({ status: 'complete', submittedAt: new Date() }).where(eq(respondents.id, joko));
    const r1 = (await rina.get('/api/admin/pemantauan/ringkasan').expect(200)).body;
    expect(r1.kanalBelumSelesai.whatsapp).toBe(22);
    expect(r1.antreanWa.total).toBe(22);
    const a1 = (await rina.get('/api/admin/pemantauan/antrean-wa').expect(200)).body;
    expect(a1.baris.some((x: { respondentId: string }) => x.respondentId === joko)).toBe(false);
    const f1 = a1.baris.find((x: { respondentId: string }) => x.respondentId === fitri);
    expect(f1.status).toBe('marked_sent');
    expect(a1.ditandai).toBe(r1.antreanWa.ditandai);
    expect(a1.ditandai + a1.belum + a1.belumAntre).toBe(r1.antreanWa.total);

    const k = (await rina.post('/api/admin/pemantauan/pengingat').send({ sasaran: 'semua' }).expect(200)).body;
    expect(k.whatsappSudahHariIni).toBeGreaterThanOrEqual(1);
    const fq = await t.db.select().from(dispatches).where(and(eq(dispatches.respondentId, fitri), eq(dispatches.status, 'queued')));
    expect(fq).toHaveLength(0);
    const a2 = (await rina.get('/api/admin/pemantauan/antrean-wa').expect(200)).body;
    expect(a2.baris.find((x: { respondentId: string }) => x.respondentId === fitri).status).toBe('marked_sent');
    const r2 = (await rina.get('/api/admin/pemantauan/ringkasan').expect(200)).body;
    expect(r2.antreanWa.total).toBe(22);
    expect(r2.antreanWa.ditandai + r2.antreanWa.belum).toBe(22);
    expect(r2.antreanWa.belumAntre).toBe(0);
    expect(r2.emailTerakhir.mode).toBe('manual');
  });

  it('perpanjang tidak mengirim email lagi ke yang baru menerima email pengingat (2 jam)', async () => {
    const before = await outboxCount(t);
    const w = (await rina.get('/api/admin/pemantauan/ringkasan').expect(200)).body.gelombang;
    const baru = new Date(new Date(w.tutup).getTime() + 3 * 86400_000).toISOString();
    const r = (await rina.post('/api/admin/pemantauan/perpanjang').send({ tutupBaru: baru, beriTahu: true }).expect(200)).body;
    expect(r.pemberitahuan.email).toBe(0);
    expect(r.pemberitahuan.emailBaruSaja).toBe(14);
    expect(r.pemberitahuan.whatsappSudahHariIni).toBeGreaterThanOrEqual(1);
    // hanya email ke analis
    expect(await outboxCount(t)).toBe(before + 1);
  });

  it('nomor WhatsApp yang juga tercatat untuk pegawai lain: peringatan, boleh disimpan dengan konfirmasi', async () => {
    const [lain] = await t.db.select({ nama: employees.name, wa: employees.whatsapp }).from(employees).where(eq(employees.code, 'SC-0231'));
    const ayu = await rid(t, 'SC-0347');
    const nomor = lain.wa!.replace(/\D/g, '').replace(/^0/, '+62');
    const x = await rina.patch(`/api/admin/pemantauan/orang/${ayu}/kontak`).send({ whatsapp: nomor }).expect(409);
    expect(x.body.code).toBe('nomor_sama');
    expect(x.body.message).toMatch(/^Nomor ini juga tercatat untuk /);
    expect(x.body.nama).toContain(lain.nama);
    const [e0] = await t.db.select({ wa: employees.whatsapp }).from(employees).where(eq(employees.code, 'SC-0347'));
    expect(e0.wa).not.toBe(lain.wa);
    await rina.patch(`/api/admin/pemantauan/orang/${ayu}/kontak`).send({ whatsapp: nomor, nomorSamaDisetujui: true }).expect(200);
    const [e1] = await t.db.select({ wa: employees.whatsapp }).from(employees).where(eq(employees.code, 'SC-0347'));
    expect(e1.wa!.replace(/\D/g, '')).toBe(lain.wa!.replace(/\D/g, ''));
  });
});

describe('cron dan tutup pengumpulan', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(async () => t?.close());

  it('cron tanpa header ditolak', async () => {
    await t.agent().get('/api/cron/pengingat').expect(401);
    await t.agent().get('/api/cron/gambar-harian').expect(401);
    await t.agent().get('/api/cron/pengingat').set('Authorization', 'Bearer salah').expect(401);
  });

  it('cron pengingat dengan header berhasil dan idempoten', async () => {
    // Jadikan hari ini hari kirim dan belum dijalankan.
    await t.db.update(waves).set({ reminderDays: [0, 1, 2, 3, 4, 5, 6, 7], reminderTime: '00:00', lastReminderRunAt: null }).where(eq(waves.id, t.ids.waveId));
    const before = await outboxCount(t);
    const a = await t.agent().get('/api/cron/pengingat').set('Authorization', CRON).expect(200);
    const g = a.body.gelombang.find((x: { waveId: string }) => x.waveId === t.ids.waveId);
    expect(g.pengingatDijalankan).toBe(true);
    expect(g.email).toBe(14);
    expect(g.akunDilewati).toBe(6);
    // 14 email pengingat + 1 email ringkasan antrean WhatsApp ke admin
    expect(await outboxCount(t)).toBe(before + 15);
    const [summary] = await t.db.select().from(outbox).where(sql`${outbox.subject} like 'Antrean WhatsApp hari ini:%'`);
    expect(summary.to).toBe('rina@sinarcontoh.example');
    const mid = await outboxCount(t);
    const b = await t.agent().get('/api/cron/pengingat').set('Authorization', CRON).expect(200);
    expect(b.body.gelombang.find((x: { waveId: string }) => x.waveId === t.ids.waveId).pengingatDijalankan).toBe(false);
    expect(await outboxCount(t)).toBe(mid);
  });

  it('cron: yang baru diundang (hari ini atau < 12 jam) tidak langsung mendapat pengingat', async () => {
    const xs = await t.db
      .select({ id: respondents.id })
      .from(respondents)
      .where(and(eq(respondents.waveId, t.ids.waveId), eq(respondents.channel, 'email'), eq(respondents.status, 'not_started')))
      .limit(3);
    const [baru, enamJam, lama] = xs.map((x) => x.id);
    const now = Date.now();
    // baru: belum diundang → cron mengirim undangan sekarang; enamJam: diundang 6 jam lalu; lama: 36 jam lalu.
    await t.db.delete(dispatches).where(and(eq(dispatches.respondentId, baru), eq(dispatches.kind, 'invitation')));
    await t.db.update(dispatches).set({ createdAt: new Date(now - 6 * 3600_000) }).where(and(eq(dispatches.respondentId, enamJam), eq(dispatches.kind, 'invitation')));
    await t.db.update(dispatches).set({ createdAt: new Date(now - 36 * 3600_000) }).where(and(eq(dispatches.respondentId, lama), eq(dispatches.kind, 'invitation')));
    await t.db.update(waves).set({ reminderDays: [0, 1, 2, 3, 4, 5, 6, 7], reminderTime: '00:00', lastReminderRunAt: null }).where(eq(waves.id, t.ids.waveId));
    await new Promise((r) => setTimeout(r, 20));
    const since = new Date();
    const a = await t.agent().get('/api/cron/pengingat').set('Authorization', CRON).expect(200);
    const g = a.body.gelombang.find((x: { waveId: string }) => x.waveId === t.ids.waveId);
    expect(g.undangan).toBe(1);
    expect(g.pengingatDijalankan).toBe(true);
    const kinds = async (id: string) =>
      (await t.db.select({ kind: dispatches.kind }).from(dispatches).where(and(eq(dispatches.respondentId, id), gte(dispatches.createdAt, since)))).map((d) => d.kind).sort();
    expect(await kinds(baru)).toEqual(['invitation']);
    expect(await kinds(enamJam)).toEqual([]);
    expect(await kinds(lama)).toEqual(['reminder']);
  });

  it('cron gambar harian idempoten (upsert)', async () => {
    await t.agent().get('/api/cron/gambar-harian').set('Authorization', CRON).expect(200);
    await t.agent().get('/api/cron/gambar-harian').set('Authorization', CRON).expect(200);
    const rows = (await t.db.execute(sql`select count(*)::int as n from unit_daily_snapshots where wave_id = ${t.ids.waveId}`)).rows as { n: number }[];
    expect(rows[0].n).toBe(6 * 8);
    const budi = await t.login('budi@sinarcontoh.example');
    const r = await budi.get('/api/unit/ringkasan').expect(200);
    expect(r.body.seri).toHaveLength(8);
  });

  it('tutup di bawah ambang butuh alasan; setelah ditutup status closed dan antrean berhenti', async () => {
    const rina = await t.login('rina@sinarcontoh.example');
    const noReason = await rina.post('/api/admin/pemantauan/tutup').send({ konfirmasi: true }).expect(400);
    expect(noReason.body.fields.alasan).toBeTruthy();
    await rina.post('/api/admin/pemantauan/tutup').send({ alasan: 'Analisis harus mulai minggu ini.' }).expect(400);
    const before = await outboxCount(t);
    const r = await rina.post('/api/admin/pemantauan/tutup').send({ alasan: 'Analisis harus mulai minggu ini.', konfirmasi: true }).expect(200);
    expect(r.body.diBawahAmbang).toBe(true);
    expect(r.body.analis).toContain('Fajar Nugroho');
    expect(await outboxCount(t)).toBe(before + 1);
    const [w] = await t.db.select().from(waves).where(eq(waves.id, t.ids.waveId));
    expect(w.status).toBe('closed');
    expect(w.closedAt).toBeTruthy();
    expect(w.closeNote).toBe('Analisis harus mulai minggu ini.');
    const q = await t.db.select().from(dispatches).where(and(eq(dispatches.waveId, t.ids.waveId), eq(dispatches.status, 'queued')));
    expect(q).toHaveLength(0);
    await rina.post('/api/admin/pemantauan/pengingat').send({ sasaran: 'semua' }).expect(409);
    await rina.post('/api/admin/pemantauan/tutup').send({ alasan: 'Analisis harus mulai minggu ini.', konfirmasi: true }).expect(409);
    const s = await rina.get('/api/admin/pemantauan/ringkasan').expect(200);
    expect(s.body.gelombang.status).toBe('closed');
    expect(s.body.otomatis.berikutnya).toBeNull();
    expect(s.body.kesiapan).toBe('Untuk tim analis: siap dianalisis dengan catatan, karena total dan 2 divisi di bawah ambang. Hasil bagian itu bisa kurang mewakili.');
    const budi = await t.login('budi@sinarcontoh.example');
    const u = await budi.get('/api/unit/ringkasan').expect(200);
    expect(new Date(u.body.gelombang.ditutupPada).getTime()).toBe(w.closedAt!.getTime());
  });
});
