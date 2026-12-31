import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { testApp, type TestApp } from './helpers';
import { auditLogs, identityAccessEvents, users } from '../src/db/schema';
import { RiwayatAksesService } from '../src/common/riwayat-akses.service';
import type { UserCtx } from '../src/common/auth/context';

const RINA = 'rina@sinarcontoh.example';
type Item = { id: string; siapa: string; peran: string; kategori: string; kejadian: string; lingkup: string; alasan: string; rincian: { k: string; v: string }[] };

/** E12 · Riwayat akses data dengan identitas peserta (skenario G2, hari ini ≙ Rab 27 Jan 2027). */
describe('E12 · riwayat akses data dengan identitas peserta', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await testApp({ skenario: 'g2' });
  });
  afterAll(async () => t?.close());

  it('hanya admin perusahaan; HR manager, manajemen, kepala divisi ditolak', async () => {
    for (const email of ['yuni@sinarcontoh.example', 'irawan@sinarcontoh.example', 'siti@sinarcontoh.example']) {
      const a = await t.login(email);
      await a.get('/api/admin/riwayat-akses').expect(403);
      await a.get('/api/admin/riwayat-akses/unduh').expect(403);
    }
    await t.agent().get('/api/admin/riwayat-akses').expect(401);
  });

  it('ringkasan 7 hari, persetujuan US-64, dan kejadian sesuai kanon §12.1, tanpa isi data', async () => {
    const rina = await t.login(RINA);
    const r = (await rina.get('/api/admin/riwayat-akses').expect(200)).body;
    // Gelombang ini: Fajar 1 (20 Jan), Yuni 2 (26 dan 27 Jan). Jendela 7 hari bergulir 7 × 24 jam dari sekarang
    // (jam uji "virtual" 14.00 WIB, jadi pembukaan Fajar 20 Jan 10.05 bisa jatuh tepat di luar jendela).
    const perOrang = (x: { orang: { nama: string; jumlah: number }[] }) => x.orang.map((o) => [o.nama, o.jumlah]);
    expect(r.ringkasan.bukaGelombang.jumlah).toBe(3);
    expect(perOrang(r.ringkasan.bukaGelombang)).toEqual([['Fajar Nugroho', 1], ['Yuni Astuti', 2]]);
    expect(perOrang(r.ringkasan.buka7)).toEqual(expect.arrayContaining([['Yuni Astuti', 2]]));
    expect(r.ringkasan.ekspor7).toMatchObject({ jumlah: 1, terakhir: { nama: 'Yuni Astuti', lingkup: 'Divisi Produksi · 12 orang' } });
    expect(r.ringkasan.unduhGelombang.jumlah).toBe(1);
    expect(r.persetujuan).toMatchObject({ peran: 'HR manager', diajukanOleh: 'Rina Wulandari', terdampak: 123, setuju: 101, tolak: 3, belum: 19, selesai: 117, sebagian: 6, tidakIkut: 0 });
    expect(r.persetujuan.pemegang).toMatchObject({ nama: 'Yuni Astuti', kode: 'SC-0108', jabatan: 'Manajer Pengembangan SDM', cabang: 'Jakarta' });

    const items: Item[] = r.items;
    expect(r.total).toBe(items.length);
    expect(items.map((i) => i.kategori)).toEqual(expect.arrayContaining(['buka', 'unduh', 'ekspor', 'perubahan_akses']));
    // Terbaru di atas.
    const waktu = r.items.map((i: { waktu: string }) => new Date(i.waktu).getTime());
    expect([...waktu].sort((a, b) => b - a)).toEqual(waktu);

    const yuni26 = items.find((i) => i.kategori === 'buka' && i.rincian.some((x) => x.k === 'Sesi' && x.v === '09.10–09.45 · diakhiri Yuni'))!;
    expect(yuni26).toMatchObject({ siapa: 'Yuni Astuti', peran: 'HR manager', kejadian: 'Membuka data dengan identitas peserta Divisi Produksi', lingkup: 'Divisi Produksi · hanya peserta yang menyetujui', alasan: 'Merancang program pendampingan berbagi informasi di Produksi' });
    expect(yuni26.rincian).toEqual(expect.arrayContaining([{ k: 'Tujuan', v: 'Mentoring' }, { k: 'Verifikasi', v: 'Kode email 6 angka (09.06)' }]));
    expect(items.find((i) => i.kategori === 'unduh')).toMatchObject({ siapa: 'Fajar Nugroho', peran: 'Tim analis', kejadian: 'Mengunduh data mentah (.xlsx)', alasan: '—' });
    expect(items.find((i) => i.siapa === 'Rina Wulandari')).toMatchObject({ kategori: 'perubahan_akses', kejadian: 'Mengajukan perubahan akses (HR manager pertama)', lingkup: '123 peserta terdampak' });
    expect(items.find((i) => i.siapa === 'Peserta (tanpa identitas)')).toMatchObject({ peran: '—', kejadian: 'Keputusan persetujuan: 101 setuju, 3 tidak setuju', lingkup: '123 peserta terdampak · 19 belum menjawab' });
    expect(r.orangPilihan.map((o: { label: string }) => o.label)).toEqual(['Fajar Nugroho', 'Rina Wulandari', 'Yuni Astuti', 'Peserta (tanpa identitas)', 'Sistem']);

    // Admin tidak menerima isi data: tidak ada nama atau kode peserta selain pemegang peran.
    const teks = JSON.stringify(r);
    for (const nama of ['Lina Marlina', 'Dedy Saputra', 'Andi Pratama', 'Agus Setiawan', 'SC-0220', 'SC-0318']) expect(teks).not.toContain(nama);
  });

  it('filter periode, orang, jenis, dan cari; isian salah ditolak dengan pesan Indonesia', async () => {
    const rina = await t.login(RINA);
    const q = async (s: string) => (await rina.get(`/api/admin/riwayat-akses?${s}`).expect(200)).body.items as Item[];
    expect((await q('jenis=ekspor')).map((i) => i.alasan)).toEqual(['Daftar calon pendamping']);
    expect((await q('orang=peserta')).length).toBe(1);
    expect((await q('q=calon%20pendamping')).length).toBe(1);
    expect((await q('periode=hari&jenis=ekspor')).length).toBe(0);
    const hariIni = await q('periode=hari&jenis=buka');
    expect(hariIni.map((i) => i.siapa)).toEqual(['Yuni Astuti']);
    expect(hariIni[0].rincian).toEqual(expect.arrayContaining([{ k: 'Sesi', v: 'Dibuka 09.59 · masih aktif' }]));
    const [yuni] = await t.db.select().from(users).where(eq(users.email, 'yuni@sinarcontoh.example'));
    expect((await q(`orang=u:${yuni.id}`)).every((i) => i.siapa === 'Yuni Astuti')).toBe(true);

    const bad = await rina.get('/api/admin/riwayat-akses?jenis=hapus&orang=Rina').expect(400);
    expect(bad.body.fields).toMatchObject({ jenis: 'Pilih jenis kejadian.', orang: 'Pilih orang dari daftar.' });
  });

  it('unduh riwayat (.csv) sesuai filter dan unduhan itu tercatat', async () => {
    const rina = await t.login(RINA);
    const r = await rina.get('/api/admin/riwayat-akses/unduh?jenis=ekspor').buffer(true).expect(200);
    expect(r.headers['content-type']).toMatch(/text\/csv/);
    expect(r.headers['content-disposition']).toMatch(/riwayat-akses-\d{4}-\d{2}-\d{2}\.csv/);
    const isi = r.text;
    expect(isi.charCodeAt(0)).toBe(0xfeff);
    const baris = isi.slice(1).trim().split('\r\n');
    expect(baris[0]).toBe('Waktu (WIB),Siapa,Peran,Jenis kejadian,Kejadian,Lingkup,Alasan,Rincian');
    expect(baris).toHaveLength(2);
    expect(baris[1]).toContain('Daftar calon pendamping');
    const log = await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'unduh_riwayat_akses'));
    expect(log).toHaveLength(1);
    expect(log[0].newValue).toMatchObject({ jumlah: 1, jenis: 'ekspor' });
  });

  it('riwayat append-only: database menolak ubah dan hapus', async () => {
    await expect(t.db.update(identityAccessEvents).set({ reason: 'diubah' })).rejects.toThrow();
    await expect(t.db.delete(identityAccessEvents)).rejects.toThrow();
  });

  it('RiwayatAksesService (dipakai E4/E10/E13/E14) menulis kejadian dan sesi yang tampil di E12', async () => {
    const svc = t.app.get(RiwayatAksesService);
    const [yuni] = await t.db.select().from(users).where(eq(users.email, 'yuni@sinarcontoh.example'));
    const ctx: UserCtx = {
      kind: 'user', sessionId: 'uji-sesi', userId: yuni.id, userName: yuni.name, email: yuni.email, companyId: t.ids.sinarId, role: 'hr_manager',
      unitId: null, employeeId: null, mfaPassed: true, ip: '127.0.0.1',
    };
    const sesi = await svc.bukaSesi(ctx, {
      waveId: t.ids.waveId, lingkup: 'perusahaan', tujuan: 'suksesi', alasan: 'Menyiapkan calon pengganti peran penghubung',
      kejadian: 'Membuka data dengan identitas peserta seluruh perusahaan', lingkupLabel: 'Seluruh perusahaan · hanya peserta yang menyetujui',
    });
    expect((await svc.sesiAktif(ctx))?.id).toBe(sesi.id);
    // Sesi lama Yuni (27 Jan, masih aktif) diakhiri saat sesi baru dibuka.
    await svc.catat(ctx, { jenis: 'ekspor', sesiId: sesi.id, kejadian: 'Mengekspor daftar dengan identitas peserta (3 orang, dengan watermark)', lingkup: 'Seluruh perusahaan · 3 orang', alasan: 'Daftar calon pengganti', jumlahOrang: 3 });
    await svc.akhiriSesi(ctx, sesi.id);
    await expect(svc.akhiriSesi(ctx, sesi.id)).rejects.toThrow(/sudah berakhir/);
    expect(await svc.sesiAktif(ctx)).toBeNull();

    const rina = await t.login(RINA);
    const items: Item[] = (await rina.get('/api/admin/riwayat-akses?q=calon%20pengganti').expect(200)).body.items;
    expect(items.map((i) => i.kategori).sort()).toEqual(['buka', 'ekspor']);
    const buka = items.find((i) => i.kategori === 'buka')!;
    expect(buka.rincian).toEqual(expect.arrayContaining([{ k: 'Tujuan', v: 'Suksesi' }]));
    expect(buka.rincian.find((x) => x.k === 'Sesi')!.v).toMatch(/· diakhiri Yuni$/);
  });
});
