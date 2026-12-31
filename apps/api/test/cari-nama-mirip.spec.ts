import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { issueTokenFor, testApp, type TestApp } from './helpers';
import { employees } from '../src/db/schema';
import { TINGKAT, bersih, cariNama, jarak, kunciBunyi, type Calon } from '../src/modules/responden/cari-nama';

// ---------------------------------------------------------------- fungsi murni

const NAMA = [
  'Rizki Amalia',
  'Rizky Pratama',
  'Ricky Hartono',
  'Afani Putri',
  'Mylana Fani',
  'Andi Pratama',
  'Andy Wijaya',
  'Hendi Saputra',
  'Randi Kurnia',
  'Andika Putra',
  'Dedi Kurniawan',
  'Dedy Saputra',
  'Yusuf Ramadhan',
  'Jusuf Hamka',
  'Yusup Maulana',
  'Muhammad Rizal',
  'Mochammad Arif',
  'Muhamad Iqbal',
  'Joko Susilo',
  'Djoko Santoso',
  'Budi Santoso',
];
const daftar: Calon[] = NAMA.map((name, i) => ({ id: `e${i}`, code: `SC-${1000 + i}`, name, alias: null }));
const namaDari = (xs: Calon[]) => xs.map((e) => e.name);

describe('kunci bunyi ejaan Indonesia', () => {
  it('menyamakan ejaan yang bunyinya sama', () => {
    const k = (s: string) => kunciBunyi(bersih(s));
    expect(k('Rizky')).toBe(k('Rizki'));
    expect(k('Riski')).toBe(k('Rizki'));
    expect(k('Dedy')).toBe(k('Dedi'));
    expect(k('Jusuf')).toBe(k('Yusuf'));
    expect(k('Yusup')).toBe(k('Yusuf'));
    expect(k('Muhammad')).toBe(k('Muhamad'));
    expect(k('Achmad')).toBe(k('Ahmad'));
    expect(k('Akhmad')).toBe(k('Ahmad'));
    expect(k('Chairul')).toBe(k('Khairul'));
    expect(k('Soekarno')).toBe(k('Sukarno'));
    expect(k('Djoko')).toBe(k('Joko'));
    expect(k('Tjahjono')).toBe(k('Cahyono'));
    expect(k('Sjahrir')).toBe(k('Syahrir'));
    expect(k('Syahrul')).toBe(k('Sahrul'));
    expect(k('Taufiq')).toBe(k('Taufik'));
    expect(k('Fatimah')).toBe(k('Fatima'));
    expect(k('Dhani')).toBe(k('Dani'));
    expect(k('Rénata')).toBe(k('Renata'));
    // Tetap berbeda
    expect(k('Fani')).not.toBe(k('Panji'));
    expect(k('Andi')).not.toBe(k('Hendi'));
  });

  it('jarak salah ketik (Damerau-Levenshtein)', () => {
    expect(jarak('riski', 'riki', 2)).toBe(1);
    expect(jarak('andi', 'adni', 2)).toBe(1); // dua huruf tertukar = 1
    expect(jarak('muhamad', 'mohamad', 2)).toBe(1);
    expect(jarak('andi', 'hendi', 1)).toBeGreaterThan(1);
  });
});

describe('cariNama', () => {
  it('riski → Rizki, Rizky (bunyi mirip), Ricky (salah ketik)', () => {
    const r = cariNama(daftar, 'riski');
    expect(r.utama).toHaveLength(0);
    expect(namaDari(r.mirip)).toEqual(['Rizki Amalia', 'Rizky Pratama', 'Ricky Hartono']);
    expect(r.tingkat.get('e0')).toBe(TINGKAT.BUNYI);
    expect(r.tingkat.get('e2')).toBe(TINGKAT.SALAH_KETIK);
  });

  it('fani → Mylana Fani (sama persis), Afani (di tengah kata)', () => {
    const r = cariNama(daftar, 'fani');
    expect(namaDari(r.utama)).toEqual(['Mylana Fani', 'Afani Putri']);
    expect(r.tingkat.get('e3')).toBe(TINGKAT.TENGAH);
    // di tengah kata minimal 3 huruf
    expect(namaDari(cariNama(daftar, 'fa').utama)).toEqual(['Mylana Fani']);
  });

  it('andi → Andi (sama), Andika (awalan), Randi (di tengah); Andy di "Nama yang mirip"; Hendi tidak', () => {
    const r = cariNama(daftar, 'andi');
    expect(namaDari(r.utama)).toEqual(['Andi Pratama', 'Andika Putra', 'Randi Kurnia']);
    expect(namaDari(r.mirip)).toEqual(['Andy Wijaya']);
    expect(namaDari([...r.utama, ...r.mirip])).not.toContain('Hendi Saputra');
  });

  it('dedy → Dedy (sama), Dedi (bunyi mirip)', () => {
    const r = cariNama(daftar, 'dedy');
    expect(namaDari(r.utama)).toEqual(['Dedy Saputra']);
    expect(namaDari(r.mirip)).toEqual(['Dedi Kurniawan']);
  });

  it('yusuf → Jusuf dan Yusup (bunyi mirip)', () => {
    const r = cariNama(daftar, 'yusuf');
    expect(namaDari(r.utama)).toEqual(['Yusuf Ramadhan']);
    expect(namaDari(r.mirip)).toEqual(['Jusuf Hamka', 'Yusup Maulana']);
  });

  it('muhamad → Muhammad (bunyi mirip), Mochammad (salah ketik pada kunci bunyi)', () => {
    const r = cariNama(daftar, 'muhamad');
    expect(namaDari(r.utama)).toEqual(['Muhamad Iqbal']);
    expect(namaDari(r.mirip)).toEqual(['Muhammad Rizal', 'Mochammad Arif']);
    expect(r.tingkat.get('e15')).toBe(TINGKAT.BUNYI);
    expect(r.tingkat.get('e16')).toBe(TINGKAT.SALAH_KETIK);
  });

  it('urutan tingkat: sama persis > awalan > di tengah > bunyi > salah ketik; dalam satu tingkat urut nama', () => {
    const d: Calon[] = ['Sari Dewi', 'Ani Sari', 'Sarianto', 'Lisari Putri', 'Asri Utami', 'Sary Nur', 'Zari Ana', 'Savi Ayu', 'Bayu Sarina'].map((name, i) => ({
      id: `s${i}`,
      code: `X-${i}`,
      name,
      alias: null,
    }));
    const r = cariNama(d, 'sari');
    expect(namaDari(r.utama)).toEqual(['Ani Sari', 'Sari Dewi', 'Bayu Sarina', 'Sarianto', 'Lisari Putri']);
    expect(r.utama.map((e) => r.tingkat.get(e.id))).toEqual([0, 0, 1, 1, 2]);
    expect(namaDari(r.mirip)).toEqual(['Sary Nur', 'Zari Ana', 'Asri Utami', 'Savi Ayu']);
    expect(r.mirip.map((e) => r.tingkat.get(e.id))).toEqual([3, 3, 4, 4]);
  });

  it('banyak kata: setiap kata harus cocok, tingkat diambil dari kata terlemah', () => {
    expect(namaDari(cariNama(daftar, 'rizal muh').utama)).toEqual(['Muhammad Rizal']);
    const r = cariNama(daftar, 'muhamad rizal');
    expect(r.utama).toHaveLength(0);
    expect(namaDari(r.mirip)).toEqual(['Muhammad Rizal']);
    expect(cariNama(daftar, 'dedy kurnia').mirip.map((e) => e.name)).toEqual(['Dedi Kurniawan']);
    // "joko" ada di tengah "Djoko" (tingkat 2) → hasil utama; "yoko" hanya bunyi mirip (tingkat 3) → saran.
    expect(namaDari(cariNama(daftar, 'joko santoso').utama)).toEqual(['Djoko Santoso']);
    const y = cariNama(daftar, 'yoko santoso');
    expect(y.utama).toHaveLength(0);
    expect(namaDari(y.mirip)).toEqual(['Djoko Santoso']);
  });

  it('alias ikut dicocokkan; kode pegawai hanya lewat awalan', () => {
    const d: Calon[] = [{ id: 'a', code: 'SC-0218', name: 'Raden Mas Bagus', alias: 'Ricky' }];
    expect(namaDari(cariNama(d, 'riski').mirip)).toEqual(['Raden Mas Bagus']);
    expect(namaDari(cariNama(d, 'sc-02').utama)).toEqual(['Raden Mas Bagus']);
    expect(namaDari(cariNama(d, '0218').utama)).toEqual([]);
  });

  it('"Nama yang mirip" paling banyak 8', () => {
    const d: Calon[] = Array.from({ length: 20 }, (_, i) => ({ id: `r${i}`, code: `R-${i}`, name: `Rizky ${String.fromCharCode(65 + i)}`, alias: null }));
    expect(cariNama(d, 'riski').mirip).toHaveLength(8);
  });

  it('kinerja: 2.000 pegawai < 50 ms per pencarian', () => {
    const depan = ['Rizki', 'Rizky', 'Ricky', 'Andi', 'Andy', 'Dedi', 'Dedy', 'Yusuf', 'Jusuf', 'Muhammad', 'Mochammad', 'Siti', 'Sri', 'Wahyu', 'Fitri', 'Agus', 'Budi', 'Dewi', 'Rina', 'Joko'];
    const tengah = ['Nur', 'Dwi', 'Tri', 'Eka', 'Putra', 'Putri', 'Ayu', 'Indah', 'Adi', 'Bagus'];
    const belakang = ['Pratama', 'Saputra', 'Kurniawan', 'Wijaya', 'Santoso', 'Lestari', 'Rahayu', 'Hidayat', 'Setiawan', 'Handayani'];
    const besar: Calon[] = Array.from({ length: 2000 }, (_, i) => ({
      id: `p${i}`,
      code: `SC-${String(i).padStart(4, '0')}`,
      name: `${depan[i % 20]} ${tengah[Math.floor(i / 20) % 10]} ${belakang[Math.floor(i / 200) % 10]} ${i}`,
      alias: i % 7 === 0 ? 'Panggilan' : null,
    }));
    const kueri = ['riski', 'fani', 'muhamad', 'yusup', 'dedi sap', 'andi', 'sc-01', 'handayani', 'wahyu', 'kurniawn', 'muhamad rizal'];
    const t0 = performance.now();
    cariNama(besar, 'dingin');
    const dingin = performance.now() - t0;
    const waktu: number[] = [];
    for (const q of kueri) {
      const s = performance.now();
      cariNama(besar, q);
      waktu.push(performance.now() - s);
    }
    const terlama = Math.max(...waktu);
    console.log(`kinerja 2.000 pegawai: pertama ${dingin.toFixed(1)} ms, terlama ${terlama.toFixed(1)} ms, rata-rata ${(waktu.reduce((a, b) => a + b, 0) / waktu.length).toFixed(1)} ms`);
    expect(dingin).toBeLessThan(50);
    expect(terlama).toBeLessThan(50);
  });
});

// ---------------------------------------------------------------- lewat API (data contoh G1)

describe('API cari rekan: nama yang mirip', () => {
  let t: TestApp;
  async function openAs(code: string) {
    const tok = await issueTokenFor(t, code);
    const a = t.agent();
    await a.post('/api/r/buka').send({ token: tok.token }).expect(200);
    return a;
  }
  const nama = (xs: { name: string }[]) => xs.map((x) => x.name);

  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(async () => t?.close());

  it('saran tampil di bawah hasil utama tanpa duplikat; bentuk baris sama dengan hasil biasa', async () => {
    const a = await openAs('SC-0219'); // Fitri Handayani
    const r = await a.get('/api/r/rekan').query({ q: 'dedi' }).expect(200);
    expect(nama(r.body.items)).toEqual(['Dedi Kurniawan']);
    // Bunyi mirip (Dedy) lebih dulu, lalu salah ketik satu huruf (Desi, Dewi).
    expect(nama(r.body.suggestions)[0]).toBe('Dedy Saputra');
    expect(nama(r.body.suggestions)).toContain('Dewi Lestari');
    expect(r.body.suggestions.length).toBeLessThanOrEqual(8);
    for (const p of r.body.suggestions) expect(Object.keys(p).sort()).toEqual(['branch', 'code', 'department', 'division', 'id', 'name', 'position']);
    const ids = new Set(r.body.items.map((x: { id: string }) => x.id));
    expect(r.body.suggestions.some((x: { id: string }) => ids.has(x.id))).toBe(false);
    const y = await a.get('/api/r/rekan').query({ q: 'jusuf' }).expect(200);
    expect(y.body.items).toHaveLength(0);
    expect(nama(y.body.suggestions)).toEqual(['Yusuf Ramadhan']);
  });

  it('tidak menampilkan diri sendiri, di hasil utama maupun saran', async () => {
    const a = await openAs('SC-0217'); // Dedi Kurniawan
    const r = await a.get('/api/r/rekan').query({ q: 'dedy' }).expect(200);
    expect(nama(r.body.items)).toEqual(['Dedy Saputra']);
    expect(nama(r.body.suggestions)).not.toContain('Dedi Kurniawan');
    const s = await a.get('/api/r/rekan').query({ q: 'dedi' }).expect(200);
    expect(nama([...s.body.items, ...s.body.suggestions])).not.toContain('Dedi Kurniawan');
    expect(nama(s.body.suggestions)).toContain('Dedy Saputra');
  });

  it('filter tetap berlaku untuk saran', async () => {
    const a = await openAs('SC-0217');
    const medan = await a.get('/api/r/rekan').query({ q: 'dedi', cabang: 'Medan' }).expect(200);
    expect(nama(medan.body.suggestions)).toContain('Dedy Saputra');
    const sby = await a.get('/api/r/rekan').query({ q: 'dedi', cabang: 'Surabaya' }).expect(200);
    expect(nama(sby.body.suggestions)).not.toContain('Dedy Saputra');
    const pem = await a.get('/api/r/rekan').query({ q: 'yusup', divisi: 'Pemasaran' }).expect(200);
    expect(pem.body.suggestions).toHaveLength(0);
    const ops = await a.get('/api/r/rekan').query({ q: 'yusup', divisi: 'Operasional' }).expect(200);
    expect(nama(ops.body.suggestions)).toEqual(['Yusuf Ramadhan']);
  });

  it('pegawai nonaktif tidak disarankan', async () => {
    const a = await openAs('SC-0217');
    await t.db.update(employees).set({ isActive: false }).where(eq(employees.code, 'SC-0242'));
    try {
      const r = await a.get('/api/r/rekan').query({ q: 'yusup' }).expect(200);
      expect(nama(r.body.suggestions)).not.toContain('Yusuf Ramadhan');
    } finally {
      await t.db.update(employees).set({ isActive: true }).where(eq(employees.code, 'SC-0242'));
    }
  });
});
