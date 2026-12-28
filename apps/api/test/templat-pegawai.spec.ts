import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { testApp, type TestApp } from './helpers';
import { employees, units } from '../src/db/schema';

type Agent = Awaited<ReturnType<TestApp['login']>>;
type Row = Record<string, string> & { row?: number };

/**
 * Templat data pegawai (keputusan PO 28 Des 2026): No, Name, Email, Position, Division, Department, Section, Cabang.
 * Wajib Name, Email, Position; Email boleh kosong bila WhatsApp diisi; tanpa keduanya = peringatan (lewat akun).
 * ID pegawai dibuat aplikasi; kolom No dan ID dari berkas diabaikan.
 */
describe('Templat data pegawai · Section, ID otomatis, kolom wajib baru', () => {
  let t: TestApp;
  let sari: Agent;
  beforeAll(async () => {
    t = await testApp();
    sari = await t.login('sari@contohnusantara.example');
  });
  afterAll(async () => t?.close());

  const pratinjau = (csv: string) => sari.post('/api/admin/pegawai/pratinjau').attach('file', Buffer.from(csv), 'pegawai.csv');
  const terapkan = async (csv: string) => {
    const p = await pratinjau(csv).expect(200);
    const rows = p.body.rows.map(({ row: _r, issues: _i, ...rest }: Row & { issues: unknown }) => rest);
    const res = await sari.post('/api/admin/pegawai/terapkan').send({ rows });
    expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
    return res;
  };
  const pegawai = async () => (await t.db.select().from(employees).where(eq(employees.companyId, t.ids.nusaId))).sort((a, b) => a.code.localeCompare(b.code));

  const AWAL = [
    'No,Name,Email,Position,Division,Department,Section,Cabang,ID',
    '1,Ani Lestari,ani@contohnusantara.example,Staf,Operasional,Gudang,Penerimaan,Bandung,X-999',
    '2,Budi Santoso,,Pengemudi,Operasional,Armada,,Semarang,X-998',
    '3,Cici Amalia,cici@contohnusantara.example,Staf Umum,,,,,',
    '4,Dodi Pratama,,Operator,Produksi,Lini,Lini A,Semarang,',
  ].join('\n');

  it('pratinjau: Budi dan Dodi tanpa email dan WhatsApp = peringatan (lewat akun); Cici tanpa divisi = peringatan; tidak ada galat', async () => {
    const r = await pratinjau(AWAL).expect(200);
    expect(r.body.errorRows).toBe(0);
    const by = (n: string) => r.body.rows.find((x: Row) => x.name === n);
    expect(by('Budi Santoso').issues).toEqual([expect.objectContaining({ field: 'email', level: 'warning' })]);
    expect(by('Cici Amalia').issues).toEqual([expect.objectContaining({ field: 'division', level: 'warning', message: expect.stringMatching(/Tanpa divisi/) })]);
    expect(by('Ani Lestari')).toMatchObject({ section: 'Penerimaan', branch: 'Bandung', issues: [] });
    // Kolom ID dari berkas tidak dibaca
    expect(JSON.stringify(r.body.rows)).not.toContain('X-999');
  });

  it('terapkan: ID dibuat aplikasi (P-0001…), Section tersimpan, pegawai tanpa divisi tetap tersimpan', async () => {
    const r = await terapkan(AWAL);
    expect(r.body.saved).toBe(4);
    const e = await pegawai();
    expect(e.map((x) => [x.code, x.name])).toEqual([
      ['P-0001', 'Ani Lestari'],
      ['P-0002', 'Budi Santoso'],
      ['P-0003', 'Cici Amalia'],
      ['P-0004', 'Dodi Pratama'],
    ]);
    expect(e[0].section).toBe('Penerimaan');
    expect(e[2].divisionId).toBeNull();
    const list = (await sari.get('/api/admin/pegawai').expect(200)).body;
    expect(list.tanpaDivisi).toBe(1);
    expect(list.employees.find((x: Row) => x.name === 'Ani Lestari').section).toBe('Penerimaan');
    expect(list.employees.find((x: Row) => x.name === 'Budi Santoso').channel).toBe('account');
    // Departemen tanpa divisi tidak dibuat untuk Cici; departemen Lini ada di bawah Produksi
    const us = await t.db.select().from(units).where(eq(units.companyId, t.ids.nusaId));
    const prod = us.find((u) => u.kind === 'division' && u.name === 'Produksi')!;
    expect(us.find((u) => u.kind === 'department' && u.name === 'Lini')!.parentId).toBe(prod.id);
  });

  it('unggah ulang: dikenali lewat email / WhatsApp / nama (tanpa kontak) → ID lama tetap; yang baru dapat ID berikutnya; yang hilang dinonaktifkan', async () => {
    const ulang = [
      'Nama,Email,Posisi,Divisi,Departemen,Seksi,Cabang,WhatsApp',
      'Ani Lestari,ANI@contohnusantara.example,Supervisor,Operasional,Gudang,Pengiriman,Bandung,',
      'Budi Santoso,,Pengemudi Senior,Operasional,Armada,,Semarang,',
      'Dodi Pratama,,Operator,Produksi,Lini,Lini B,Semarang,0812-3456-7001',
      'Eka Putri,eka@contohnusantara.example,Staf,Operasional,,,Bandung,',
    ].join('\n');
    await terapkan(ulang);
    const e = await pegawai();
    const by = (n: string) => e.find((x) => x.name === n)!;
    expect(by('Ani Lestari')).toMatchObject({ code: 'P-0001', position: 'Supervisor', section: 'Pengiriman', isActive: true });
    expect(by('Budi Santoso')).toMatchObject({ code: 'P-0002', position: 'Pengemudi Senior', isActive: true });
    // Dodi tadinya tanpa kontak → dikenali lewat nama, sekarang punya WhatsApp
    expect(by('Dodi Pratama')).toMatchObject({ code: 'P-0004', section: 'Lini B', isActive: true });
    expect(by('Cici Amalia').isActive).toBe(false);
    expect(by('Eka Putri').code).toBe('P-0005');
    expect(e).toHaveLength(5);

    // Unggah ketiga: Dodi kini dikenali lewat nomor WhatsApp walau namanya ditulis lain
    await terapkan(['Name,Email,Position,WhatsApp', 'Dodi P.,,Operator,+62 812-3456-7001', 'Ani Lestari,ani@contohnusantara.example,Supervisor,'].join('\n'));
    const e3 = await pegawai();
    expect(e3.find((x) => x.code === 'P-0004')).toMatchObject({ name: 'Dodi P.', isActive: true });
    expect(e3).toHaveLength(5);
  });

  it('galat: Name, Position kosong; WhatsApp sama di dua baris tanpa email; email ganda', async () => {
    const r = await pratinjau(
      ['Name,Email,Position,WhatsApp', ',a@contohnusantara.example,Staf,', 'Fani,,,', 'Gita,,Staf,0812-1111-2222', 'Hadi,,Staf,62812-1111-2222', 'Ika,a@contohnusantara.example,Staf,'].join('\n'),
    ).expect(200);
    const msg = (i: number) => r.body.rows[i].issues.filter((x: { level: string }) => x.level === 'error').map((x: { message: string }) => x.message).join(' | ');
    expect(msg(0)).toMatch(/Nama kosong/);
    expect(msg(1)).toMatch(/Posisi kosong/);
    expect(msg(2)).toBe('');
    expect(msg(3)).toMatch(/Nomor WhatsApp sama dengan baris 4 \(Gita\)/);
    expect(msg(4)).toMatch(/Email sama dengan pegawai lain \(baris 2, tanpa nama\)/);
  });

  it('ubah data: Section bisa diisi dan dikosongkan; Posisi tidak boleh kosong', async () => {
    const list = (await sari.get('/api/admin/pegawai').expect(200)).body;
    const ani = list.employees.find((x: Row) => x.name === 'Ani Lestari');
    await sari.patch(`/api/admin/pegawai/${ani.id}`).send({ section: 'Retur' }).expect(200);
    expect((await pegawai()).find((x) => x.id === ani.id)!.section).toBe('Retur');
    await sari.patch(`/api/admin/pegawai/${ani.id}`).send({ section: null }).expect(200);
    expect((await pegawai()).find((x) => x.id === ani.id)!.section).toBeNull();
    const bad = await sari.patch(`/api/admin/pegawai/${ani.id}`).send({ position: '' }).expect(400);
    expect(bad.body.fields.position).toMatch(/Posisi wajib/);
  });
});
