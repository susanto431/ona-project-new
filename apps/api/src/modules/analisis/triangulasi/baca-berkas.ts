/**
 * E13 · Pembaca berkas data tambahan berbasis aturan (tanpa layanan pihak ketiga). Dua tahap:
 * 1. `ekstrakTeks`: ambil teks dari .txt, .csv, .docx, .xlsx, dan .pdf sederhana menjadi daftar bagian (paragraf / baris)
 *    beserta lokasinya. PDF hanya dibaca bila teksnya tersimpan sebagai huruf biasa; PDF hasil pindaian atau dengan huruf
 *    khusus ditandai "tidak terbaca" dan tim analis menulis ringkasannya.
 * 2. `usulkanKaitan` / `usulkanSifatKerja` (aturan.ts): cocokkan nama divisi/cabang, istilah jaringan, dan istilah temuan.
 * Semua fungsi murni (tanpa database) supaya bisa diuji langsung.
 */
import { inflateRawSync, inflateSync } from 'node:zlib';
import ExcelJS from 'exceljs';

/** Satu potong teks yang dicocokkan: paragraf dokumen, baris spreadsheet, atau blok teks PDF. */
export type Bagian = {
  teks: string;
  /** Lokasi untuk tim analis, contoh "paragraf 5", "bagian 2 (Berbagi informasi), paragraf 3", "lembar Uraian jabatan, baris 12". */
  lokasi: string;
  /** Judul bagian / judul kolom yang ikut dicocokkan, tetapi tidak dikutip. */
  konteks?: string;
  /** Baris spreadsheet (dipakai untuk meringkas per divisi pada berkas berisi identitas). */
  baris?: boolean;
};

export type HasilBaca = {
  terbaca: boolean;
  bagian: Bagian[];
  /** Keterangan bentuk berkas, contoh "dokumen", "spreadsheet, 2 lembar, 140 baris". */
  bentuk: string;
  /** Catatan hasil baca untuk tim analis. */
  catatan: string;
};

export type Format = 'docx' | 'pdf' | 'txt' | 'xlsx' | 'csv';
export const FORMAT_DITERIMA: Format[] = ['docx', 'pdf', 'txt', 'xlsx', 'csv'];
/** Batas ukuran per berkas. Fungsi Vercel menerima badan permintaan paling besar 4,5 MB, jadi batasnya 4 MB. */
export const UKURAN_MAKS = 4 * 1024 * 1024;
/** Batas isi setelah dibuka (zip/flate) supaya berkas kecil yang "meledak" tidak menghabiskan memori. */
const ISI_MAKS = 40 * 1024 * 1024;
/** Paling banyak bagian yang dibaca per berkas. */
const BAGIAN_MAKS = 5000;

export function formatBerkas(nama: string): Format | null {
  const ext = /\.([a-z0-9]+)$/i.exec(nama.trim())?.[1]?.toLowerCase();
  return ext && (FORMAT_DITERIMA as string[]).includes(ext) ? (ext as Format) : null;
}

export class BerkasRusak extends Error {}

export async function ekstrakTeks(buf: Buffer, format: Format): Promise<HasilBaca> {
  switch (format) {
    case 'txt':
      return bacaTeks(dekodeTeks(buf));
    case 'csv':
      return bacaCsv(dekodeTeks(buf));
    case 'docx':
      return bacaDocx(buf);
    case 'xlsx':
      return bacaXlsx(buf);
    case 'pdf':
      return bacaPdf(buf);
  }
}

/** Ringkasan yang ditulis tim analis dibaca seperti berkas teks. */
export function bacaRingkasan(teks: string): HasilBaca {
  const h = bacaTeks(teks);
  return { ...h, bagian: h.bagian.map((b) => ({ ...b, lokasi: `ringkasan tim analis, ${b.lokasi}` })), catatan: `Dibaca dari ringkasan tim analis · ${h.bagian.length} bagian` };
}

// ---------------------------------------------------------------- teks

function dekodeTeks(buf: Buffer): string {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
  const s = buf.toString('utf8');
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

const rapikan = (s: string) => s.replace(/\s+/g, ' ').trim();

function bacaTeks(teks: string): HasilBaca {
  const t = teks.replace(/\r\n?/g, '\n');
  let blok = t.split(/\n\s*\n/).map(rapikan).filter(Boolean);
  // Tanpa baris kosong (atau satu blok raksasa): pakai baris.
  if (blok.length <= 1 && t.includes('\n')) blok = t.split('\n').map(rapikan).filter(Boolean);
  const bagian = pecahPanjang(blok.map((b, i) => ({ teks: b, lokasi: `paragraf ${i + 1}` })));
  return { terbaca: bagian.length > 0, bagian, bentuk: 'teks', catatan: bagian.length ? `${bagian.length} bagian teks dibaca` : 'Berkas kosong' };
}

/** Bagian yang sangat panjang dipecah per kelompok kalimat agar bukti tetap pendek. */
function pecahPanjang(xs: Bagian[]): Bagian[] {
  const out: Bagian[] = [];
  for (const b of xs) {
    if (b.teks.length <= 1200) {
      out.push(b);
      continue;
    }
    const kalimat = b.teks.split(/(?<=[.!?])\s+/);
    let cur = '';
    let n = 1;
    for (const k of kalimat) {
      if ((cur + ' ' + k).length > 800 && cur) {
        out.push({ ...b, teks: cur.trim(), lokasi: `${b.lokasi} (potongan ${n++})` });
        cur = '';
      }
      cur += ' ' + k;
    }
    if (cur.trim()) out.push({ ...b, teks: cur.trim(), lokasi: n > 1 ? `${b.lokasi} (potongan ${n})` : b.lokasi });
  }
  return out.slice(0, BAGIAN_MAKS);
}

// ---------------------------------------------------------------- csv

/** CSV sederhana: pemisah koma atau titik koma (dipilih dari baris pertama), tanda kutip ganda. */
export function pisahCsv(teks: string): string[][] {
  const t = teks.replace(/\r\n?/g, '\n');
  const pertama = t.split('\n', 1)[0] ?? '';
  const sep = (pertama.match(/;/g)?.length ?? 0) > (pertama.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === '"' && t[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.map((r) => r.map(rapikan)).filter((r) => r.some(Boolean));
}

function bacaCsv(teks: string): HasilBaca {
  const rows = pisahCsv(teks);
  if (!rows.length) return { terbaca: false, bagian: [], bentuk: 'spreadsheet', catatan: 'Berkas kosong' };
  const kepala = rows[0].filter(Boolean).join(' · ');
  const bagian = rows.slice(1, BAGIAN_MAKS).map((r, i) => ({ teks: r.filter(Boolean).join(' · '), lokasi: `baris ${i + 2}`, konteks: kepala, baris: true }));
  return { terbaca: bagian.length > 0, bagian, bentuk: `spreadsheet, ${bagian.length} baris`, catatan: `${bagian.length} baris dibaca` };
}

// ---------------------------------------------------------------- xlsx

function teksSel(v: ExcelJS.CellValue): string {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    const o = v as { richText?: { text: string }[]; text?: unknown; result?: unknown; hyperlink?: string };
    if (Array.isArray(o.richText)) return o.richText.map((x) => x.text).join('');
    if (o.text !== undefined) return String(o.text);
    if (o.result !== undefined && o.result !== null) return String(o.result);
    return '';
  }
  return String(v);
}

async function bacaXlsx(buf: Buffer): Promise<HasilBaca> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
  } catch {
    throw new BerkasRusak('xlsx');
  }
  const bagian: Bagian[] = [];
  let lembar = 0;
  wb.eachSheet((ws) => {
    lembar++;
    let kepala = '';
    ws.eachRow({ includeEmpty: false }, (row, no) => {
      if (bagian.length >= BAGIAN_MAKS) return;
      const vals = (row.values as ExcelJS.CellValue[]).slice(1).map((v) => rapikan(teksSel(v))).filter(Boolean);
      if (!vals.length) return;
      if (!kepala) {
        kepala = vals.join(' · ');
        return;
      }
      bagian.push({ teks: vals.join(' · '), lokasi: `lembar ${ws.name}, baris ${no}`, konteks: `${ws.name} · ${kepala}`, baris: true });
    });
  });
  return { terbaca: bagian.length > 0, bagian, bentuk: `spreadsheet, ${lembar} lembar, ${bagian.length} baris`, catatan: bagian.length ? `${bagian.length} baris dari ${lembar} lembar dibaca` : 'Tidak ada baris berisi teks' };
}

// ---------------------------------------------------------------- docx (zip tanpa dependensi)

/** Buka satu berkas dari arsip zip (metode simpan atau deflate). Null bila tidak ada. */
export function bukaZip(buf: Buffer, nama: string): Buffer | null {
  // Cari "end of central directory" dari belakang.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new BerkasRusak('zip');
  const jumlah = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < jumlah; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new BerkasRusak('zip');
    const metode = buf.readUInt16LE(p + 10);
    const ukuranZip = buf.readUInt32LE(p + 20);
    const panjangNama = buf.readUInt16LE(p + 28);
    const panjangEkstra = buf.readUInt16LE(p + 30);
    const panjangKomentar = buf.readUInt16LE(p + 32);
    const lokal = buf.readUInt32LE(p + 42);
    const namaEntri = buf.subarray(p + 46, p + 46 + panjangNama).toString('utf8');
    if (namaEntri === nama) {
      if (lokal + 30 > buf.length || buf.readUInt32LE(lokal) !== 0x04034b50) throw new BerkasRusak('zip');
      const mulai = lokal + 30 + buf.readUInt16LE(lokal + 26) + buf.readUInt16LE(lokal + 28);
      const data = buf.subarray(mulai, mulai + ukuranZip);
      if (metode === 0) return Buffer.from(data);
      if (metode === 8) {
        try {
          return inflateRawSync(data, { maxOutputLength: ISI_MAKS });
        } catch {
          throw new BerkasRusak('zip');
        }
      }
      throw new BerkasRusak('zip');
    }
    p += 46 + panjangNama + panjangEkstra + panjangKomentar;
  }
  return null;
}

export function dekodeEntitas(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function bacaDocx(buf: Buffer): HasilBaca {
  const xml = bukaZip(buf, 'word/document.xml');
  if (!xml) throw new BerkasRusak('docx');
  const isi = xml.toString('utf8');
  const bagian: Bagian[] = [];
  let judul = '';
  let noBagian = 0;
  let noParagraf = 0;
  for (const p of isi.split(/<\/w:p>/)) {
    const teks = rapikan(
      dekodeEntitas(
        (p.replace(/<w:tab\/>|<w:br\/>/g, '<w:t> </w:t>').match(/<w:t(?:\s[^>]*)?>[^<]*<\/w:t>/g) ?? []).map((x) => x.replace(/<[^>]+>/g, '')).join(''),
      ),
    );
    if (!teks) continue;
    const gaya = /<w:pStyle w:val="([^"]+)"/.exec(p)?.[1] ?? '';
    if (/^(heading|judul|title)\s?\d*$/i.test(gaya) || /^heading/i.test(gaya)) {
      judul = teks;
      noBagian++;
      noParagraf = 0;
      continue;
    }
    noParagraf++;
    bagian.push({ teks, lokasi: noBagian ? `bagian ${noBagian} (${potong(judul, 60)}), paragraf ${noParagraf}` : `paragraf ${noParagraf}`, konteks: judul || undefined });
    if (bagian.length >= BAGIAN_MAKS) break;
  }
  const hasil = pecahPanjang(bagian);
  return { terbaca: hasil.length > 0, bagian: hasil, bentuk: 'dokumen', catatan: hasil.length ? `${hasil.length} paragraf dibaca` : 'Tidak ada teks di dokumen ini' };
}

// ---------------------------------------------------------------- pdf (sederhana)

/**
 * PDF sederhana: aliran isi (FlateDecode atau tanpa filter) dibuka, lalu teks diambil dari operator Tj/TJ/'/" dengan
 * string literal "( … )". String heksadesimal (biasanya huruf khusus/CID) tidak dibaca. Bila hasilnya bukan teks yang
 * wajar, berkas dianggap tidak terbaca dan tim analis diminta menulis ringkasannya.
 */
function bacaPdf(buf: Buffer): HasilBaca {
  if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new BerkasRusak('pdf');
  const s = buf.toString('latin1');
  const blok: string[] = [];
  const re = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  let total = 0;
  while ((m = re.exec(s))) {
    const mulai = m.index + m[0].length;
    const akhir = s.indexOf('endstream', mulai);
    if (akhir < 0) break;
    const awalObj = s.lastIndexOf('obj', m.index);
    const kamus = s.slice(awalObj < 0 ? Math.max(0, m.index - 500) : awalObj, m.index);
    re.lastIndex = akhir + 9;
    if (/\/Subtype\s*\/Image|\/DCTDecode|\/JPXDecode|\/CCITTFax/.test(kamus)) continue;
    let data = buf.subarray(mulai, akhir);
    if (/\/FlateDecode/.test(kamus)) {
      try {
        data = inflateSync(data, { maxOutputLength: ISI_MAKS });
      } catch {
        try {
          data = inflateRawSync(data.subarray(2), { maxOutputLength: ISI_MAKS });
        } catch {
          continue;
        }
      }
    } else if (/\/Filter/.test(kamus)) continue;
    total += data.length;
    if (total > ISI_MAKS) break;
    const isi = data.toString('latin1');
    if (!/\bBT\b/.test(isi)) continue;
    for (const bt of isi.split(/\bBT\b/).slice(1)) {
      const teks = rapikan(teksOperatorPdf(bt.split(/\bET\b/)[0] ?? ''));
      if (teks) blok.push(teks);
    }
  }
  const semua = blok.join(' ');
  const huruf = (semua.match(/[A-Za-zÀ-ÿ]/g) ?? []).length;
  const kata = semua.split(/\s+/).filter((w) => /^[A-Za-zÀ-ÿ]{2,}$/.test(w)).length;
  if (!semua || huruf / Math.max(1, semua.replace(/\s/g, '').length) < 0.6 || kata < 15) {
    return {
      terbaca: false,
      bagian: [],
      bentuk: 'dokumen',
      catatan: 'Teks PDF ini tidak bisa dibaca sistem (misalnya hasil pindaian atau memakai huruf khusus). Tulis ringkasan isinya agar sistem bisa mengusulkan kaitan.',
    };
  }
  // Gabungkan blok teks pendek menjadi paragraf ±400 karakter.
  const bagian: Bagian[] = [];
  let cur = '';
  for (const b of blok) {
    cur = cur ? `${cur} ${b}` : b;
    if (cur.length >= 400 || (/[.!?]$/.test(cur) && cur.length >= 200)) {
      bagian.push({ teks: cur, lokasi: `bagian teks ${bagian.length + 1}` });
      cur = '';
    }
  }
  if (cur) bagian.push({ teks: cur, lokasi: `bagian teks ${bagian.length + 1}` });
  const hasil = pecahPanjang(bagian);
  return { terbaca: true, bagian: hasil, bentuk: 'dokumen', catatan: `${hasil.length} bagian teks dibaca dari PDF` };
}

/** Ambil string literal dari operator teks PDF. Angka besar di larik TJ dibaca sebagai spasi antarkata. */
function teksOperatorPdf(isi: string): string {
  let out = '';
  let i = 0;
  while (i < isi.length) {
    const c = isi[i];
    if (c === '(') {
      const [str, j] = stringPdf(isi, i);
      out += str;
      i = j;
      continue;
    }
    if (c === '<' && isi[i + 1] !== '<') {
      // string heksadesimal: dilewati (biasanya kode huruf khusus)
      const j = isi.indexOf('>', i);
      i = j < 0 ? isi.length : j + 1;
      continue;
    }
    if (c === '-' || (c >= '0' && c <= '9')) {
      const mm = /^-?\d+(\.\d+)?/.exec(isi.slice(i, i + 12));
      if (mm) {
        if (Number(mm[0]) < -180) out += ' ';
        i += mm[0].length;
        continue;
      }
    }
    if (c === 'T' && (isi[i + 1] === 'd' || isi[i + 1] === 'D' || isi[i + 1] === '*' || isi[i + 1] === 'm')) out += ' ';
    if (c === "'" || c === '"') out += ' ';
    i++;
  }
  return out;
}

function stringPdf(s: string, i: number): [string, number] {
  let out = '';
  let depth = 0;
  let j = i;
  for (; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') {
      const n = s[j + 1];
      if (n === undefined) break;
      if (/[0-7]/.test(n)) {
        const oct = /^[0-7]{1,3}/.exec(s.slice(j + 1, j + 4))![0];
        out += String.fromCharCode(parseInt(oct, 8));
        j += oct.length;
        continue;
      }
      out += n === 'n' ? '\n' : n === 'r' ? '' : n === 't' ? ' ' : n === '\n' || n === '\r' ? '' : n;
      j++;
      continue;
    }
    if (c === '(') {
      depth++;
      if (depth === 1) continue;
    } else if (c === ')') {
      depth--;
      if (depth === 0) return [out, j + 1];
    }
    out += c;
  }
  return [out, j];
}

export function potong(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s;
}
