/**
 * E9 · PDF laporan dibuat di server per unduhan (pdf-lib, tanpa Chromium; jalan di Vercel serverless).
 * - Huruf: Helvetica bawaan PDF (metrik sama dengan Arial, aturan HCC untuk dokumen); karakter di luar WinAnsi diganti padanan ASCII.
 * - Setiap halaman: kepala "Capture Network · {perusahaan}" / "Rahasia perusahaan", watermark miring nama pengunduh, peran,
 *   dan waktu unduh WIB (G2-3), serta kaki "Versi n · terbit tgl · halaman x dari N" (US-34).
 * Isi diambil dari model dokumen (laporan-isi.ts) yang sama dengan pratinjau di layar.
 */
import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { Blok, Dokumen } from './laporan-isi';

const A4: [number, number] = [595.28, 841.89];
const KIRI = 56;
const KANAN = 56;
const ATAS = 72;
const BAWAH = 72;
const LEBAR = A4[0] - KIRI - KANAN;

const HITAM = rgb(0.12, 0.13, 0.15);
const ABU = rgb(0.42, 0.45, 0.5);
const GARIS = rgb(0.85, 0.87, 0.9);
const LATAR = rgb(0.95, 0.96, 0.97);
const WM = rgb(0.55, 0.58, 0.62);

/** Padanan untuk karakter yang tidak ada di WinAnsi (huruf standar PDF). */
const PADANAN: Record<string, string> = {
  '≈': '~', '≥': '>=', '≤': '<=', '−': '-', '→': '->', '←': '<-', '⅔': '2/3', '⅓': '1/3', '½': '1/2', '✓': 'v', '•': '•', ' ': ' ', ' ': ' ', ' ': ' ',
};

export type HasilPdf = { bytes: Uint8Array; halaman: number; halamanBagian: Record<string, [number, number]> };

type Konteks = {
  doc: PDFDocument;
  biasa: PDFFont;
  tebal: PDFFont;
  halaman: PDFPage[];
  page: PDFPage;
  y: number;
  aman: (s: string, f: PDFFont) => string;
};

function pembersih() {
  const cache = new Map<string, string>();
  return (s: string, f: PDFFont) =>
    [...s.replace(/\r/g, '')]
      .map((ch) => {
        if (ch === '\n') return ch;
        const k = `${f.name}|${ch}`;
        let v = cache.get(k);
        if (v === undefined) {
          try {
            f.widthOfTextAtSize(ch, 10);
            v = ch;
          } catch {
            v = PADANAN[ch] ?? '?';
          }
          cache.set(k, v);
        }
        return v;
      })
      .join('');
}

/** Pecah teks menjadi baris yang muat di `lebar` (per kata; kata yang terlalu panjang dipotong per huruf). */
function bungkus(teks: string, f: PDFFont, ukuran: number, lebar: number): string[] {
  const out: string[] = [];
  for (const par of teks.split('\n')) {
    const kata = par.split(/\s+/).filter(Boolean);
    let baris = '';
    for (const k of kata) {
      const coba = baris ? `${baris} ${k}` : k;
      if (f.widthOfTextAtSize(coba, ukuran) <= lebar) {
        baris = coba;
        continue;
      }
      if (baris) out.push(baris);
      if (f.widthOfTextAtSize(k, ukuran) <= lebar) {
        baris = k;
        continue;
      }
      let potong = '';
      for (const ch of k) {
        if (f.widthOfTextAtSize(potong + ch, ukuran) > lebar) {
          out.push(potong);
          potong = ch;
        } else potong += ch;
      }
      baris = potong;
    }
    out.push(baris);
  }
  return out;
}

function halamanBaru(k: Konteks) {
  k.page = k.doc.addPage(A4);
  k.halaman.push(k.page);
  k.y = A4[1] - ATAS;
}

function pastikan(k: Konteks, tinggi: number) {
  if (k.y - tinggi < BAWAH) halamanBaru(k);
}

function tulis(k: Konteks, teks: string, o: { ukuran?: number; tebal?: boolean; warna?: ReturnType<typeof rgb>; x?: number; lebar?: number; spasi?: number } = {}) {
  const f = o.tebal ? k.tebal : k.biasa;
  const ukuran = o.ukuran ?? 10.5;
  const tinggi = ukuran * (o.spasi ?? 1.45);
  const x = o.x ?? KIRI;
  for (const b of bungkus(k.aman(teks, f), f, ukuran, o.lebar ?? LEBAR)) {
    pastikan(k, tinggi);
    k.page.drawText(b, { x, y: k.y - ukuran, size: ukuran, font: f, color: o.warna ?? HITAM });
    k.y -= tinggi;
  }
}

function tabel(k: Konteks, b: Extract<Blok, { t: 'tabel' }>) {
  const n = Math.max(b.kolom.length, ...b.baris.map((r) => r.length));
  const lebar = (b.lebar ?? Array(n).fill(1 / n)).map((w) => w * LEBAR);
  const ukuran = 9;
  const pad = 5;
  const tinggiBaris = ukuran * 1.4;
  const ukurBaris = (sel: string[], tebalKe: (i: number) => boolean) =>
    sel.map((s, i) => bungkus(k.aman(s ?? '', tebalKe(i) ? k.tebal : k.biasa), tebalKe(i) ? k.tebal : k.biasa, ukuran, lebar[i] - 2 * pad));
  const gambar = (garis: string[][], tebalKe: (i: number) => boolean, latar: boolean) => {
    const h = Math.max(...garis.map((g) => g.length)) * tinggiBaris + 2 * pad;
    let x = KIRI;
    for (let i = 0; i < n; i++) {
      const isiLatar = latar || (b.kepalaBaris && i === 0);
      k.page.drawRectangle({ x, y: k.y - h, width: lebar[i], height: h, borderColor: GARIS, borderWidth: 0.6, color: isiLatar ? LATAR : undefined });
      const f = tebalKe(i) ? k.tebal : k.biasa;
      (garis[i] ?? []).forEach((g, j) => {
        const kanan = b.angka?.includes(i) && !latar;
        const w = f.widthOfTextAtSize(g, ukuran);
        k.page.drawText(g, { x: kanan ? x + lebar[i] - pad - w : x + pad, y: k.y - pad - ukuran - j * tinggiBaris + 2, size: ukuran, font: f, color: HITAM });
      });
      x += lebar[i];
    }
    k.y -= h;
  };
  const kepala = b.kolom.length ? ukurBaris(b.kolom, () => true) : null;
  const tinggiKepala = kepala ? Math.max(...kepala.map((g) => g.length)) * tinggiBaris + 2 * pad : 0;
  if (kepala) {
    pastikan(k, tinggiKepala + tinggiBaris * 2 + 2 * pad);
    gambar(kepala, () => true, true);
  }
  for (const r of b.baris) {
    const tebalKe = (i: number) => !!b.kepalaBaris && i === 0;
    let garis = ukurBaris(r, tebalKe);
    // Baris sangat panjang dipecah agar tidak melebihi satu halaman.
    while (garis.length) {
      const muat = Math.floor((k.y - BAWAH - 2 * pad) / tinggiBaris);
      const perlu = Math.max(...garis.map((g) => g.length));
      if (perlu > muat && muat < 3) {
        halamanBaru(k);
        if (kepala) gambar(kepala, () => true, true);
        continue;
      }
      if (perlu <= muat) {
        gambar(garis, tebalKe, false);
        break;
      }
      gambar(
        garis.map((g) => g.slice(0, muat)),
        tebalKe,
        false,
      );
      garis = garis.map((g) => g.slice(muat));
      halamanBaru(k);
      if (kepala) gambar(kepala, () => true, true);
    }
  }
  k.y -= 8;
}

function blok(k: Konteks, b: Blok) {
  switch (b.t) {
    case 'sampul': {
      k.y -= 40;
      tulis(k, b.kicker, { ukuran: 9, tebal: true, warna: ABU });
      k.y -= 4;
      tulis(k, b.judul, { ukuran: 22, tebal: true, spasi: 1.3 });
      k.y -= 4;
      tulis(k, b.sub, { ukuran: 11, warna: ABU });
      k.y -= 12;
      tabel(k, { t: 'tabel', kolom: [], baris: b.baris, lebar: [0.26, 0.74], kepalaBaris: true });
      k.y -= 8;
      return;
    }
    case 'h':
      k.y -= 6;
      pastikan(k, 40);
      tulis(k, b.teks, { ukuran: 11.5, tebal: true, spasi: 1.35 });
      k.y -= 2;
      return;
    case 'p':
      tulis(k, b.teks, { ukuran: b.kecil ? 9 : 10.5, tebal: b.tebal, warna: b.kecil ? ABU : HITAM });
      k.y -= 6;
      return;
    case 'daftar':
      b.item.forEach((it, i) => {
        const tanda = b.bernomor ? `${i + 1}.` : '•';
        pastikan(k, 15);
        k.page.drawText(k.aman(tanda, k.biasa), { x: KIRI + 4, y: k.y - 10.5, size: 10.5, font: k.biasa, color: HITAM });
        tulis(k, it, { x: KIRI + 20, lebar: LEBAR - 20 });
      });
      k.y -= 6;
      return;
    case 'kotak': {
      const isi = [...(b.judul ? [`\u0000${b.judul}`] : []), ...b.isi];
      const baris = isi.flatMap((s) => {
        const tebal = s.startsWith('\u0000');
        const f = tebal ? k.tebal : k.biasa;
        return bungkus(k.aman(s.replace('\u0000', ''), f), f, 10, LEBAR - 24).map((g) => ({ g, tebal }));
      });
      const t = baris.length * 14.5 + 20;
      if (t < A4[1] - ATAS - BAWAH) pastikan(k, t);
      const awal = k.y;
      k.page.drawRectangle({ x: KIRI, y: k.y - Math.min(t, k.y - BAWAH), width: LEBAR, height: Math.min(t, k.y - BAWAH), borderColor: GARIS, borderWidth: 0.8 });
      k.y -= 10;
      for (const r of baris) {
        pastikan(k, 14.5);
        k.page.drawText(r.g, { x: KIRI + 12, y: k.y - 10, size: 10, font: r.tebal ? k.tebal : k.biasa, color: HITAM });
        k.y -= 14.5;
      }
      k.y = Math.min(k.y, awal - t) - 12;
      return;
    }
    case 'tabel':
      tabel(k, b);
      return;
    case 'stat': {
      const w = LEBAR / b.item.length;
      pastikan(k, 64);
      b.item.forEach((s, i) => {
        const x = KIRI + i * w;
        k.page.drawRectangle({ x: x + 2, y: k.y - 56, width: w - 4, height: 56, borderColor: GARIS, borderWidth: 0.8 });
        k.page.drawText(k.aman(s.v, k.tebal), { x: x + 10, y: k.y - 22, size: 14, font: k.tebal, color: HITAM });
        bungkus(k.aman(s.l, k.biasa), k.biasa, 7.5, w - 20)
          .slice(0, 2)
          .forEach((l, j) => k.page.drawText(l, { x: x + 10, y: k.y - 37 - j * 10, size: 7.5, font: k.biasa, color: ABU }));
      });
      k.y -= 70;
      return;
    }
  }
}

export async function buatPdf(
  dok: Dokumen,
  o: { perusahaan: string; watermark: { baris1: string; baris2: string }; kaki: (x: number, n: number) => string; judulPdf: string },
): Promise<HasilPdf> {
  const doc = await PDFDocument.create();
  doc.setTitle(o.judulPdf);
  doc.setAuthor('Capture Network');
  doc.setSubject(`${o.watermark.baris1} · ${o.watermark.baris2}`);
  doc.setCreator('Capture Network');
  doc.setProducer('Capture Network');
  doc.setCreationDate(new Date());
  const [biasa, tebal] = await Promise.all([doc.embedFont(StandardFonts.Helvetica), doc.embedFont(StandardFonts.HelveticaBold)]);
  const k: Konteks = { doc, biasa, tebal, halaman: [], page: undefined as unknown as PDFPage, y: 0, aman: pembersih() };
  const halamanBagian: Record<string, [number, number]> = {};

  for (const bg of dok.bagian) {
    halamanBaru(k);
    const awal = k.halaman.length;
    if (bg.blok[0]?.t !== 'sampul') {
      tulis(k, bg.judul, { ukuran: 15, tebal: true, spasi: 1.3 });
      k.y -= 6;
    }
    for (const b of bg.blok) blok(k, b);
    halamanBagian[bg.id] = [awal, k.halaman.length];
  }

  const n = k.halaman.length;
  const aman = k.aman;
  k.halaman.forEach((p, i) => {
    const [w, h] = A4;
    // Kepala dan kaki halaman.
    p.drawText(aman(`Capture Network · ${o.perusahaan}`, biasa), { x: KIRI, y: h - 40, size: 8, font: biasa, color: ABU });
    const rahasia = 'Rahasia perusahaan';
    p.drawText(rahasia, { x: w - KANAN - biasa.widthOfTextAtSize(rahasia, 8), y: h - 40, size: 8, font: biasa, color: ABU });
    p.drawLine({ start: { x: KIRI, y: 48 }, end: { x: w - KANAN, y: 48 }, thickness: 0.6, color: GARIS });
    p.drawText(aman(`${o.perusahaan} · Rahasia perusahaan`, biasa), { x: KIRI, y: 34, size: 8, font: biasa, color: ABU });
    const kaki = aman(o.kaki(i + 1, n), biasa);
    p.drawText(kaki, { x: w - KANAN - biasa.widthOfTextAtSize(kaki, 8), y: 34, size: 8, font: biasa, color: ABU });
    // Watermark miring di tengah halaman, dua baris, ditambah satu baris kecil di bawah kaki (tetap terbaca bila dicetak terang).
    const b1 = aman(o.watermark.baris1, tebal);
    const b2 = aman(o.watermark.baris2, tebal);
    const ukuran = 15;
    const rad = (35 * Math.PI) / 180;
    for (const [teks, geser] of [
      [b1, 10],
      [b2, -12],
    ] as [string, number][]) {
      const tw = tebal.widthOfTextAtSize(teks, ukuran);
      const cx = w / 2 - Math.sin(rad) * geser;
      const cy = h / 2 + Math.cos(rad) * geser;
      p.drawText(teks, { x: cx - (Math.cos(rad) * tw) / 2, y: cy - (Math.sin(rad) * tw) / 2, size: ukuran, font: tebal, color: WM, opacity: 0.28, rotate: degrees(35) });
    }
    const kecil = aman(`${o.watermark.baris1} · ${o.watermark.baris2}`, biasa);
    p.drawText(kecil, { x: KIRI, y: 20, size: 7, font: biasa, color: ABU, maxWidth: LEBAR });
  });

  const bytes = await doc.save({ useObjectStreams: false });
  return { bytes, halaman: n, halamanBagian };
}
