import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { deflateRawSync } from 'node:zlib';
import ExcelJS from 'exceljs';
import { testApp, type TestApp } from './helpers';
import { auditLogs, findings, identityAccessEvents, resultVersions, sessions, triangulationFiles, triangulationLinks, users } from '../src/db/schema';
import { ekstrakTeks, bacaRingkasan, pisahCsv } from '../src/modules/analisis/triangulasi/baca-berkas';
import { hitungPenanda, pilihArah, normal, samarkanNama, subjekDariNama, usulkanKaitan, type TemuanAturan } from '../src/modules/analisis/triangulasi/aturan';
import { triangulasiUntukLaporan } from '../src/modules/analisis/triangulasi/laporan';

type Agent = Awaited<ReturnType<TestApp['login']>>;

// ---------------------------------------------------------------- berkas contoh

/** Zip minimal (deflate) untuk .docx: hanya word/document.xml yang dibaca sistem. */
function zip(entri: Record<string, string>): Buffer {
  const lokal: Buffer[] = [];
  const pusat: Buffer[] = [];
  let off = 0;
  for (const [nama, isi] of Object.entries(entri)) {
    const data = deflateRawSync(Buffer.from(isi, 'utf8'));
    const n = Buffer.from(nama, 'utf8');
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(8, 8);
    h.writeUInt32LE(data.length, 18);
    h.writeUInt32LE(Buffer.byteLength(isi), 22);
    h.writeUInt16LE(n.length, 26);
    lokal.push(h, n, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(Buffer.byteLength(isi), 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(off, 42);
    pusat.push(c, n);
    off += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(pusat);
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0);
  e.writeUInt16LE(Object.keys(entri).length, 8);
  e.writeUInt16LE(Object.keys(entri).length, 10);
  e.writeUInt32LE(cd.length, 12);
  e.writeUInt32LE(off, 16);
  return Buffer.concat([...lokal, cd, e]);
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
function docx(paragraf: { judul?: boolean; teks: string }[]): Buffer {
  const body = paragraf
    .map((p) => `<w:p>${p.judul ? '<w:pPr><w:pStyle w:val="Heading1"/></w:pPr>' : ''}<w:r><w:t xml:space="preserve">${esc(p.teks)}</w:t></w:r></w:p>`)
    .join('');
  return zip({
    '[Content_Types].xml': '<?xml version="1.0"?><Types/>',
    'word/document.xml': `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="x"><w:body>${body}</w:body></w:document>`,
  });
}

async function xlsx(lembar: Record<string, string[][]>): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  for (const [nama, rows] of Object.entries(lembar)) {
    const ws = wb.addWorksheet(nama);
    rows.forEach((r) => ws.addRow(r));
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** PDF satu halaman dengan teks biasa (tanpa kompresi). */
function pdf(baris: string[]): Buffer {
  const isi = `BT /F1 12 Tf 72 720 Td ${baris.map((b) => `(${b.replace(/([()\\])/g, '\\$1')}) Tj T*`).join(' ')} ET`;
  return Buffer.from(
    `%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R >> endobj\n4 0 obj << /Length ${isi.length} >>\nstream\n${isi}\nendstream\nendobj\ntrailer << /Root 1 0 R >>\n%%EOF`,
    'latin1',
  );
}
/** PDF yang teksnya memakai kode huruf khusus (string heksadesimal) → tidak terbaca sistem. */
const pdfHuruf = () => Buffer.from(`%PDF-1.4\n4 0 obj << /Length 60 >>\nstream\nBT /F1 12 Tf <00350036003700380039> Tj <0041004200430044> Tj ET\nendstream\nendobj\n%%EOF`, 'latin1');

const FGD = [
  { judul: true, teks: 'Bagian 1: Pembukaan' },
  { teks: 'Fasilitator menjelaskan tujuan diskusi dan aturan kerahasiaan kepada 8 peserta dari Divisi Produksi.' },
  { judul: true, teks: 'Bagian 2: Berbagi informasi dengan divisi lain' },
  { teks: 'Sebagian besar peserta menyebut jadwal produksi yang padat membuat mereka jarang sempat bertukar informasi dengan divisi lain. Rudi Hartono mencontohkan kabar perubahan pesanan yang terlambat sampai.' },
  { teks: 'Peserta lain menambahkan bahwa kabar dari Produksi baru diterima divisi lain di rapat bulanan.' },
  { judul: true, teks: 'Bagian 4: Data dan sistem' },
  { teks: 'Peserta menyebut TI sebagai tempat bertanya pertama untuk urusan data dan sistem.' },
];
const WAWANCARA = [
  'Narasumber F: sejak Oktober 2026 ada sesi saran daring bulanan antara Cabang Medan dan Jakarta, jadi pegawai Medan punya jalur untuk meminta saran.',
  '',
  'Narasumber B: urusan cuti diproses seperti biasa.',
].join('\n');

// ---------------------------------------------------------------- pembaca (fungsi murni)

describe('E13 · pembaca berkas berbasis aturan', () => {
  it('membaca .txt, .csv, .docx (dengan judul bagian), .xlsx, dan PDF sederhana', async () => {
    const t = await ekstrakTeks(Buffer.from('Paragraf satu.\n\nParagraf dua tentang Produksi.', 'utf8'), 'txt');
    expect(t.bagian.map((b) => b.lokasi)).toEqual(['paragraf 1', 'paragraf 2']);

    expect(pisahCsv('a;b\n"x;y";"kata ""kutip"""\n')).toEqual([['a', 'b'], ['x;y', 'kata "kutip"']]);
    const c = await ekstrakTeks(Buffer.from('Divisi,Catatan\nProduksi,jarang berbagi informasi\n', 'utf8'), 'csv');
    expect(c.bagian).toEqual([{ teks: 'Produksi · jarang berbagi informasi', lokasi: 'baris 2', konteks: 'Divisi · Catatan', baris: true }]);

    const d = await ekstrakTeks(docx(FGD), 'docx');
    expect(d.terbaca).toBe(true);
    expect(d.bagian).toHaveLength(4);
    expect(d.bagian[1].lokasi).toBe('bagian 2 (Bagian 2: Berbagi informasi dengan divisi lain), paragraf 1');
    expect(d.bagian[1].konteks).toBe('Bagian 2: Berbagi informasi dengan divisi lain');

    const x = await ekstrakTeks(await xlsx({ 'Uraian jabatan': [['Divisi', 'Jabatan', 'Uraian'], ['Keuangan', 'Staf Akuntansi', 'Menerima laporan biaya dari semua divisi']] }), 'xlsx');
    expect(x.bagian[0]).toMatchObject({ lokasi: 'lembar Uraian jabatan, baris 2', teks: 'Keuangan · Staf Akuntansi · Menerima laporan biaya dari semua divisi' });
    expect(x.bentuk).toBe('spreadsheet, 1 lembar, 1 baris');

    const p = await ekstrakTeks(pdf(['Wawancara kepala divisi Produksi menyebut informasi dari divisi lain', 'jarang sampai tepat waktu karena jadwal lini sangat padat setiap minggu.']), 'pdf');
    expect(p.terbaca).toBe(true);
    expect(p.bagian[0].teks).toContain('jarang sampai tepat waktu');
  });

  it('PDF dengan huruf khusus tidak dianggap terbaca; ringkasan tim analis dibaca sebagai teks', async () => {
    const p = await ekstrakTeks(pdfHuruf(), 'pdf');
    expect(p.terbaca).toBe(false);
    expect(p.catatan).toContain('Tulis ringkasan isinya');
    const r = bacaRingkasan('Narasumber menyebut Produksi jarang berbagi informasi.');
    expect(r.bagian[0].lokasi).toBe('ringkasan tim analis, paragraf 1');
  });

  it('kata penanda menentukan arah; negasi membalik; seri menjadi penjelasan lain', () => {
    const P = { kuat: ['jarang', 'sulit'], bantah: ['rutin', 'lancar'], lain: ['karena'] };
    expect(pilihArah(hitungPenanda(normal('Informasi jarang sampai dan sulit dicari'), P))).toBe('menguatkan');
    expect(pilihArah(hitungPenanda(normal('Rapat lintas divisi berjalan rutin dan lancar'), P))).toBe('membantah');
    expect(hitungPenanda(normal('Kami tidak jarang bertukar kabar'), P).bantah).toEqual(['tidak jarang']);
    expect(pilihArah(hitungPenanda(normal('jarang, tetapi rutin'), P))).toBe('penjelasan_lain');
    expect(pilihArah(hitungPenanda(normal('Tidak ada penanda'), P))).toBe('penjelasan_lain');
  });

  it('subjek: nama lengkap, sisi "&", dan singkatan huruf besar', () => {
    expect(subjekDariNama('Teknologi Informasi').singkatan).toEqual(['TI']);
    expect(subjekDariNama('Gudang & Logistik').alias).toEqual(['Gudang & Logistik', 'Gudang', 'Logistik']);
    expect(samarkanNama('Kata Rudi Hartono kepada rudi hartono.', ['Rudi Hartono'])).toBe('Kata [nama] kepada [nama].');
  });

  it('usulan per temuan dengan bukti pendek; berkas berisi identitas diringkas per divisi minimal 5 baris tanpa kutipan', async () => {
    const t1: TemuanAturan = { id: 'f1', kode: 'T1', jenis: 'antardivisi', jaringan: 'informasi', subjek: [subjekDariNama('Produksi')] };
    const t4: TemuanAturan = { id: 'f4', kode: 'T4', jenis: 'pusat_informasi', jaringan: 'informasi', subjek: [subjekDariNama('Teknologi Informasi')] };
    const d = await ekstrakTeks(docx(FGD), 'docx');
    const u = usulkanKaitan(d.bagian, [t1, t4], { jenis: 'fgd', identitas: false, namaPegawai: ['Rudi Hartono'] });
    const k1 = u.find((x) => x.kode === 'T1' && x.arah === 'menguatkan')!;
    expect(k1.ringkasan).toMatch(/^Notulen FGD menyinggung Produksi terkait .* di 2 bagian\. Isinya cenderung sejalan dengan temuan ini\.$/);
    expect(k1.lokasi).toContain('bagian 2 (Bagian 2: Berbagi informasi dengan divisi lain)');
    expect(k1.lokasi).toContain('kata penanda: ');
    expect(k1.kutipan!.length).toBeLessThanOrEqual(240);
    expect(u.find((x) => x.kode === 'T4')?.arah).toBe('menguatkan');
    // Nama pegawai disamarkan di kutipan
    expect(u.map((x) => x.kutipan).join(' ')).not.toContain('Rudi');

    const baris = (n: number) => Array.from({ length: n }, (_, i) => ({ teks: `SC-05${i} · Teknologi Informasi · membantu kebutuhan data divisi lain jarang tercapai`, lokasi: `baris ${i + 2}`, baris: true }));
    expect(usulkanKaitan(baris(4), [t4], { jenis: 'penilaian_kinerja', identitas: true })).toEqual([]);
    const pk = usulkanKaitan(baris(6), [t4], { jenis: 'penilaian_kinerja', identitas: true });
    expect(pk).toHaveLength(1);
    expect(pk[0].kutipan).toBeNull();
    expect(pk[0].ringkasan).toMatch(/^6 baris penilaian kinerja yang menyebut Teknologi Informasi memuat istilah terkait /);
    expect(pk[0].lokasi).toMatch(/^Diringkas per divisi · 6 baris/);
  });
});

// ---------------------------------------------------------------- API

/** Fajar Nugroho (tim analis) di PT Sinar Contoh: verifikasi dua langkah dan syarat dianggap sudah. */
async function analis(t: TestApp): Promise<Agent> {
  const a = await t.login('fajar@mitra-analis.example');
  const [u] = await t.db.select().from(users).where(eq(users.email, 'fajar@mitra-analis.example'));
  await t.db.update(sessions).set({ mfaPassed: true }).where(eq(sessions.userId, u.id));
  await t.db.update(users).set({ termsAcceptedAt: new Date(), termsAcceptedVersion: 'v1.0 · 23 Des 2026' }).where(eq(users.id, u.id));
  await a.post('/api/auth/select').send({ companyId: t.ids.sinarId, role: 'analyst' }).expect(200);
  return a;
}

type Halaman = {
  keadaan: string;
  bisaHapus: boolean;
  kartu: { berkas: number; usulan: { total: number; disetujui: number; ditolak: number; menunggu: number }; temuan: { total: number; dikuatkan: string[]; dibantah: string[]; belum: string[] } };
  berkas: { id: string; nama: string; identitas: boolean; status: string; catatanBaca: string; usulan: { total: number; menunggu: number; sifatKerja: number } }[];
  temuan: { id: string; kode: string; triangulasi: string; kaitan: { id: string; berkasId: string; arah: string; status: string; ringkasan: string; kutipan: string | null; lokasi: string }[]; laporan: { kalimat: string; butir: { teks: string }[] } }[];
  sifatKerja: { unitId: string; divisi: string; nilai: string; sesuai: boolean }[];
  riwayat: { teks: string; sub: string }[];
};

describe('E13 · triangulasi data tambahan (API)', () => {
  let t: TestApp;
  let fajar: Agent;
  const kodeJenis: Record<string, string> = {};
  const halaman = async () => (await fajar.get('/api/analisis/triangulasi').expect(200)).body as Halaman;
  const unggah = (buf: Buffer, nama: string, jenis: string, extra: Record<string, string> = {}) => {
    const r = fajar.post('/api/analisis/triangulasi/berkas').field('jenis', jenis);
    for (const [k, v] of Object.entries(extra)) r.field(k, v);
    return r.attach('file', buf, nama);
  };

  beforeAll(async () => {
    t = await testApp({ skenario: 'g2' });
    fajar = await analis(t);
    await fajar.post('/api/analisis/jalankan').expect(200);
    // Kode temuan dihitung mesin dari seed (urutan bisa berubah saat seed dikalibrasi): cari menurut pola.
    const fs = await t.db.select().from(findings).where(eq(findings.companyId, t.ids.sinarId));
    const judul = (f: (typeof fs)[number]) => (f.content as { judul: string }).judul;
    kodeJenis.antardivisi = fs.find((f) => f.kind === 'antardivisi' && f.network === 'informasi' && judul(f).startsWith('Produksi'))!.code;
    kodeJenis.antarcabang = fs.find((f) => f.kind === 'antarcabang' && judul(f).includes('Medan'))!.code;
  }, 240_000);
  afterAll(async () => t?.close());

  it('hanya tim analis; peran lain ditolak dan tanpa masuk 401', async () => {
    for (const email of ['rina@sinarcontoh.example', 'irawan@sinarcontoh.example', 'yuni@sinarcontoh.example', 'siti@sinarcontoh.example']) {
      const a = await t.login(email);
      await a.get('/api/analisis/triangulasi').expect(403);
      await a.post('/api/analisis/triangulasi/berkas').field('jenis', 'fgd').attach('file', Buffer.from('x'), 'a.txt').expect(403);
      await a.post('/api/analisis/triangulasi/kaitan/00000000-0000-4000-8000-000000000000/setujui').expect(403);
    }
    await t.agent().get('/api/analisis/triangulasi').expect(401);
  });

  it('keadaan kosong: semua temuan "Belum ada data", Terbitkan tidak tertahan', async () => {
    const h = await halaman();
    expect(h.keadaan).toBe('siap');
    expect(h.berkas).toEqual([]);
    expect(h.kartu.usulan.total).toBe(0);
    expect(h.temuan.length).toBeGreaterThan(0);
    expect(h.temuan.every((x) => x.triangulasi === 'belum_ada_data')).toBe(true);
    expect(h.bisaHapus).toBe(true);
  });

  it('unggah: jenis wajib, format dan ukuran dibatasi, berkas rusak ditolak', async () => {
    const a = await fajar.post('/api/analisis/triangulasi/berkas').attach('file', Buffer.from('teks'), 'a.txt').expect(400);
    expect(a.body.fields.jenis).toBe('Pilih jenis data.');
    const b = await fajar.post('/api/analisis/triangulasi/berkas').field('jenis', 'fgd').expect(400);
    expect(b.body.fields.file).toBe('Pilih berkas yang akan diunggah.');
    const c = await unggah(Buffer.from('gambar'), 'Foto notulen FGD.jpg', 'fgd').expect(400);
    expect(c.body.fields.file).toBe('Foto notulen FGD.jpg: format gambar belum bisa dibaca. Unggah sebagai .pdf atau .docx.');
    const d = await unggah(Buffer.alloc(4 * 1024 * 1024 + 10, 97), 'Rekaman wawancara lengkap.txt', 'wawancara').expect(400);
    expect(d.body.code).toBe('file_size');
    expect(d.body.fields.file).toContain('melebihi batas 4 MB');
    const e = await unggah(Buffer.from('bukan zip'), 'Rusak.docx', 'fgd').expect(400);
    expect(e.body.fields.file).toContain('berkas tidak bisa dibuka');
    expect((await halaman()).berkas).toEqual([]);
  });

  it('unggah FGD (.docx) → sistem membaca dan mengusulkan kaitan dengan bukti pendek', async () => {
    const r = await unggah(docx(FGD), 'Notulen FGD Produksi.docx', 'fgd', { asal: 'FGD 8 pegawai Produksi, Senin 18 Jan 2027' }).expect(201);
    expect(r.body.terbaca).toBe(true);
    expect(r.body.usulan.temuan).toBeGreaterThan(0);
    const h = await halaman();
    expect(h.berkas[0]).toMatchObject({ nama: 'Notulen FGD Produksi.docx', identitas: false, status: 'selesai' });
    const silo = h.temuan.find((x) => x.kode === kodeJenis.antardivisi)!;
    const k = silo.kaitan.find((x) => x.arah === 'menguatkan')!;
    expect(k.status).toBe('menunggu');
    expect(k.ringkasan).toContain('Notulen FGD menyinggung Produksi');
    expect(k.kutipan).toBeTruthy();
    expect(k.kutipan).not.toContain('Rudi Hartono');
    expect(h.kartu.usulan.menunggu).toBe(h.kartu.usulan.total);
    expect(h.riwayat.map((x) => x.teks)).toEqual(expect.arrayContaining(['Notulen FGD Produksi.docx diunggah', expect.stringMatching(/^Sistem mengusulkan \d+ kaitan dari Notulen FGD Produksi\.docx$/)]));
  });

  it('setujui → Dikuatkan; tolak butuh alasan; batalkan mengembalikan ke menunggu', async () => {
    let h = await halaman();
    const silo = h.temuan.find((x) => x.kode === kodeJenis.antardivisi)!;
    const k = silo.kaitan.find((x) => x.arah === 'menguatkan')!;
    const s = (await fajar.post(`/api/analisis/triangulasi/kaitan/${k.id}/setujui`).expect(200)).body;
    expect(s).toMatchObject({ kode: silo.kode, status: 'dikuatkan', statusLabel: 'Dikuatkan' });
    await fajar.post(`/api/analisis/triangulasi/kaitan/${k.id}/setujui`).expect(409);
    h = await halaman();
    expect(h.kartu.temuan.dikuatkan).toContain(silo.kode);
    const lap = h.temuan.find((x) => x.kode === silo.kode)!.laporan;
    expect(lap.kalimat).toBe('Dikuatkan oleh data tambahan: FGD.');

    // tolak usulan lain
    const lain = h.temuan.flatMap((x) => x.kaitan).find((x) => x.status === 'menunggu')!;
    expect((await fajar.post(`/api/analisis/triangulasi/kaitan/${lain.id}/tolak`).send({}).expect(400)).body.fields.alasan).toBe('Pilih alasan penolakan.');
    expect((await fajar.post(`/api/analisis/triangulasi/kaitan/${lain.id}/tolak`).send({ alasan: 'lainnya', catatan: 'pendek' }).expect(400)).body.fields.catatan).toBe('Tulis alasan minimal 10 karakter.');
    await fajar.post(`/api/analisis/triangulasi/kaitan/${lain.id}/tolak`).send({ alasan: 'data_per_orang' }).expect(200);
    h = await halaman();
    const ditolak = h.temuan.flatMap((x) => x.kaitan).find((x) => x.id === lain.id)!;
    expect(ditolak).toMatchObject({ status: 'ditolak', alasanTolak: { kode: 'data_per_orang', label: 'Memakai data per orang untuk menjelaskan pola' } });
    expect(h.riwayat.some((x) => x.sub.includes('alasan: memakai data per orang untuk menjelaskan pola'))).toBe(true);

    // batalkan penolakan → menunggu lagi
    const b = (await fajar.post(`/api/analisis/triangulasi/kaitan/${lain.id}/batalkan`).expect(200)).body;
    expect(b.menunggu).toBeGreaterThan(0);
    await fajar.post(`/api/analisis/triangulasi/kaitan/${lain.id}/batalkan`).expect(409);
    h = await halaman();
    expect(h.temuan.flatMap((x) => x.kaitan).find((x) => x.id === lain.id)!.status).toBe('menunggu');
    // tolak dengan "Lainnya" dan catatan
    await fajar.post(`/api/analisis/triangulasi/kaitan/${lain.id}/tolak`).send({ alasan: 'lainnya', catatan: 'Bagian ini membahas hal lain.' }).expect(200);

    const aksi = (await t.db.select({ a: auditLogs.action }).from(auditLogs).where(eq(auditLogs.companyId, t.ids.sinarId))).map((x) => x.a);
    expect(aksi).toEqual(expect.arrayContaining(['unggah_data_tambahan', 'usulan_kaitan_sistem', 'setujui_kaitan', 'tolak_kaitan', 'batalkan_keputusan_kaitan']));
  });

  it('membantah menang atas menguatkan; laporan hanya memuat kaitan yang disetujui, tanpa kutipan', async () => {
    await unggah(Buffer.from(WAWANCARA, 'utf8'), 'Ringkasan wawancara 6 kepala divisi.txt', 'wawancara').expect(201);
    let h = await halaman();
    const medan = h.temuan.find((x) => x.kode === kodeJenis.antarcabang);
    expect(medan, 'temuan antarcabang ada di seed').toBeTruthy();
    const k = medan!.kaitan.find((x) => x.arah === 'membantah')!;
    expect(k.ringkasan).toBe('Ringkasan wawancara menyinggung Cabang Medan terkait saran dan daring di 1 bagian. Isinya cenderung berlawanan dengan temuan ini.');
    await fajar.post(`/api/analisis/triangulasi/kaitan/${k.id}/setujui`).expect(200);
    h = await halaman();
    expect(h.temuan.find((x) => x.kode === medan!.kode)!.triangulasi).toBe('dibantah');

    const lap = await triangulasiUntukLaporan(t.db, t.ids.sinarId, (await t.db.select().from(findings).where(eq(findings.code, medan!.kode)))[0].waveId);
    const baris = lap.find((x) => x.kode === medan!.kode)!;
    expect(baris).toMatchObject({ status: 'dibantah', label: 'Dibantah', kalimat: 'Dibantah oleh data tambahan: Wawancara.' });
    expect(JSON.stringify(lap)).not.toContain('Narasumber F');
    expect(JSON.stringify(lap)).not.toContain('.txt');
    // usulan yang masih menunggu tidak ikut
    const menunggu = h.temuan.flatMap((x) => x.kaitan).filter((x) => x.status === 'menunggu');
    for (const m of menunggu) expect(JSON.stringify(lap)).not.toContain(m.ringkasan);
  });

  it('uraian jabatan → usulan sifat kerja diteruskan ke E3 sebagai usulan', async () => {
    const buf = await xlsx({
      'Uraian jabatan': [
        ['Divisi', 'Jabatan', 'Uraian tugas'],
        ['Keuangan', 'Staf Akuntansi', 'Menerima laporan biaya dari semua divisi setiap bulan'],
        ['Keuangan', 'Kepala Bagian Anggaran', 'Menyusun anggaran bersama kepala divisi'],
      ],
    });
    const r = await unggah(buf, 'Struktur organisasi dan uraian jabatan 2026.xlsx', 'struktur_jabatan').expect(201);
    expect(r.body.usulan.sifatKerja).toBe(1);
    const h = await halaman();
    expect(h.sifatKerja).toEqual([expect.objectContaining({ divisi: 'Keuangan', nilai: 'saling', sesuai: false })]);
    const e3 = (await fajar.get('/api/analisis/sifat-kerja').expect(200)).body;
    const keu = e3.divisi.find((d: { nama: string }) => d.nama === 'Keuangan');
    expect(keu.usulanData).toEqual([expect.objectContaining({ nilai: 'saling', berkas: 'Struktur organisasi dan uraian jabatan 2026.xlsx', sesuai: false })]);
    // Keputusan tetap di E3: sifat kerja belum berubah.
    expect(keu.berlaku.nilai).toBe('tidak_tahu');
  });

  it('berkas berisi identitas: terenkripsi, tanpa kutipan, dibuka dengan kode email, tercatat di riwayat akses', async () => {
    const isi = ['Kode,Divisi,Sasaran kerja', ...Array.from({ length: 7 }, (_, i) => `SC-05${10 + i},Teknologi Informasi,Membantu kebutuhan data divisi lain; jarang tercapai`)].join('\n');
    const r = await unggah(Buffer.from(isi, 'utf8'), 'Penilaian kinerja 2026.csv', 'penilaian_kinerja').expect(201);
    const [row] = await t.db.select().from(triangulationFiles).where(eq(triangulationFiles.id, r.body.id));
    expect(row.hasIdentity).toBe(true);
    expect(Buffer.from(row.content!).toString('utf8')).not.toContain('Teknologi Informasi');
    const links = await t.db.select().from(triangulationLinks).where(eq(triangulationLinks.fileId, r.body.id));
    expect(links.length).toBeGreaterThan(0);
    expect(links.every((l) => l.quote === null)).toBe(true);
    expect(links[0].summary).toMatch(/^7 baris penilaian kinerja yang menyebut Teknologi Informasi/);
    // Sistem membaca berkas berisi identitas → tercatat sebagai kejadian Sistem
    const sistem = await t.db.select().from(identityAccessEvents).where(and(eq(identityAccessEvents.companyId, t.ids.sinarId), eq(identityAccessEvents.kind, 'sistem')));
    expect(sistem.length).toBeGreaterThan(0);

    // Jalur biasa ditolak; jalur identitas meminta kode email dulu
    expect((await fajar.get(`/api/analisis/triangulasi/berkas/${r.body.id}/isi`).expect(403)).body.message).toBe('Berkas ini berisi identitas pegawai. Buka dengan kode email.');
    expect((await fajar.get(`/api/analisis/triangulasi/berkas/${r.body.id}/isi-identitas`).expect(403)).body.code).toBe('perlu_verifikasi_ulang');
    expect(await t.db.select().from(identityAccessEvents).where(eq(identityAccessEvents.kind, 'buka_berkas'))).toEqual([]);
    const [u] = await t.db.select().from(users).where(eq(users.email, 'fajar@mitra-analis.example'));
    await t.db.update(sessions).set({ identityVerifiedAt: new Date(), identityUsedAt: new Date() }).where(eq(sessions.userId, u.id));
    const ok = await fajar.get(`/api/analisis/triangulasi/berkas/${r.body.id}/isi-identitas`).buffer(true).parse((res, cb) => {
      const parts: Buffer[] = [];
      res.on('data', (c: Buffer) => parts.push(c));
      res.on('end', () => cb(null, Buffer.concat(parts)));
    }).expect(200);
    expect((ok.body as Buffer).toString('utf8')).toBe(isi);
    expect(ok.headers['content-disposition']).toContain("filename*=UTF-8''Penilaian%20kinerja%202026.csv");
    const ev = await t.db.select().from(identityAccessEvents).where(eq(identityAccessEvents.kind, 'buka_berkas'));
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ object: `berkas:${r.body.id}`, scopeLabel: 'Data tambahan: Penilaian kinerja · hanya tim analis', role: 'analyst' });
    expect(JSON.stringify(ev[0].detail)).not.toContain('Teknologi Informasi');

    // Berkas tanpa identitas bisa dibuka langsung
    const fgd = (await halaman()).berkas.find((b) => b.nama === 'Notulen FGD Produksi.docx')!;
    await fajar.get(`/api/analisis/triangulasi/berkas/${fgd.id}/isi`).expect(200);
  });

  it('PDF yang tidak terbaca → perlu ringkasan tim analis, lalu sistem membaca ringkasannya', async () => {
    const r = await unggah(pdfHuruf(), 'Wawancara lanjutan Cabang Medan.pdf', 'wawancara').expect(201);
    expect(r.body.terbaca).toBe(false);
    let h = await halaman();
    expect(h.berkas.find((b) => b.id === r.body.id)).toMatchObject({ status: 'perlu_ringkasan', usulan: { total: 0 } });
    await fajar.put(`/api/analisis/triangulasi/berkas/${r.body.id}/ringkasan`).send({ ringkasan: 'pendek' }).expect(400);
    const s = await fajar.put(`/api/analisis/triangulasi/berkas/${r.body.id}/ringkasan`).send({ ringkasan: 'Pegawai Cabang Medan mengatakan jarang mendapat saran dari cabang lain karena jarak dan sinyal yang sulit.' }).expect(200);
    expect(s.body.usulan.temuan).toBeGreaterThan(0);
    h = await halaman();
    expect(h.berkas.find((b) => b.id === r.body.id)!.status).toBe('selesai');
  });

  it('hapus berkas sebelum terbit (kanon 12.13); setelah terbit ditolak', async () => {
    let h = await halaman();
    const target = h.berkas.find((b) => b.nama === 'Wawancara lanjutan Cabang Medan.pdf')!;
    const d = (await fajar.delete(`/api/analisis/triangulasi/berkas/${target.id}`).expect(200)).body;
    expect(d.usulanDihapus).toBeGreaterThan(0);
    const [row] = await t.db.select().from(triangulationFiles).where(eq(triangulationFiles.id, target.id));
    expect(row.deletedAt).not.toBeNull();
    expect(row.content).toBeNull();
    expect(await t.db.select().from(triangulationLinks).where(eq(triangulationLinks.fileId, target.id))).toEqual([]);
    h = await halaman();
    expect(h.berkas.some((b) => b.id === target.id)).toBe(false);
    expect(h.riwayat[0].teks).toBe('Wawancara lanjutan Cabang Medan.pdf dihapus');
    await fajar.get(`/api/analisis/triangulasi/berkas/${target.id}/isi`).expect(404);

    // Versi terbit → hapus ditolak, tetapi keputusan tetap bisa diubah (untuk versi berikutnya).
    const [f] = await t.db.select().from(findings).where(eq(findings.companyId, t.ids.sinarId)).limit(1);
    await t.db.insert(resultVersions).values({ companyId: t.ids.sinarId, waveId: f.waveId, version: '1.0', major: 1, minor: 0, status: 'terbit', publishedAt: new Date() });
    h = await halaman();
    expect(h.bisaHapus).toBe(false);
    const lain = h.berkas[0];
    const x = await fajar.delete(`/api/analisis/triangulasi/berkas/${lain.id}`).expect(409);
    expect(x.body.message).toContain('Versi 1.0 sudah terbit');
  });
});
