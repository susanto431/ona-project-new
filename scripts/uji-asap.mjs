#!/usr/bin/env node
/**
 * Uji asap di peramban sungguhan (Chrome terpasang + playwright-core).
 * Membuka setiap halaman per peran, mencatat error konsol, permintaan API gagal (5xx), dan scroll samping,
 * lalu menyimpan tangkapan layar. Aplikasi harus sudah berjalan (npm run dev) dengan data contoh.
 *
 *   node scripts/uji-asap.mjs [BASE_URL] [folder-hasil]
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.argv[2] ?? 'http://localhost:5173';
const OUT = process.argv[3] ?? path.resolve('.data/uji-asap');
const PASSWORD = 'OnaDemo2026';
const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
fs.mkdirSync(OUT, { recursive: true });

const plans = [
  { name: 'rina', email: 'rina@sinarcontoh.example', pages: ['/admin', '/admin/pegawai', '/admin/kuesioner', '/admin/jadwal', '/admin/tinjau', '/admin/pengguna', '/admin/riwayat', '/admin/pemantauan'] },
  { name: 'sari', email: 'sari@contohnusantara.example', pages: ['/admin', '/admin/pegawai', '/admin/kuesioner', '/admin/jadwal', '/admin/tinjau', '/admin/pengguna'] },
  { name: 'budi', email: 'budi@sinarcontoh.example', pages: ['/unit'] },
  // Admin platform (MVP-D1/D2): kode email dari devCode lokal
  { name: 'platform', email: 'admin.platform@hcc.co.id', mfa: true, pages: ['/platform', '/platform/admin'] },
];

const problems = [];
const browser = await chromium.launch({ executablePath: CHROME, headless: true });

async function visit(ctx, label, url, width) {
  const page = await ctx.newPage();
  await page.setViewportSize({ width, height: 900 });
  const errs = [];
  page.on('console', (m) => m.type() === 'error' && errs.push(`konsol: ${m.text()}`));
  page.on('pageerror', (e) => errs.push(`js: ${e.message}`));
  page.on('response', (r) => r.url().includes('/api/') && r.status() >= 500 && errs.push(`api ${r.status()}: ${r.url()}`));
  await page.goto(BASE + url, { waitUntil: 'networkidle' }).catch((e) => errs.push(`buka: ${e.message}`));
  await page.waitForTimeout(400);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (overflow > 2) errs.push(`scroll samping ${overflow}px`);
  const h1 = await page.locator('h1').first().textContent().catch(() => null);
  const finalPath = new URL(page.url()).pathname;
  await page.screenshot({ path: path.join(OUT, `${label}${url.replace(/\//g, '_') || '_root'}-${width}.png`), fullPage: true });
  console.log(`${errs.length ? '✗' : '✓'} ${label} ${url} → ${finalPath} · h1: ${h1?.trim() ?? '—'}${errs.length ? `\n    ${errs.join('\n    ')}` : ''}`);
  if (errs.length) problems.push({ label, url, errs });
  await page.close();
}

for (const p of plans) {
  const ctx = await browser.newContext();
  const r = await ctx.request.post(`${BASE}/api/auth/login`, { data: { email: p.email, password: PASSWORD } });
  if (!r.ok()) {
    problems.push({ label: p.name, url: 'login', errs: [`login ${r.status()}`] });
    console.log(`✗ ${p.name} login ${r.status()}`);
    continue;
  }
  if (p.mfa) {
    const k = await ctx.request.post(`${BASE}/api/auth/mfa/kirim`);
    const code = (await k.json()).devCode;
    const v = await ctx.request.post(`${BASE}/api/auth/mfa/verify`, { data: { code } });
    if (!v.ok()) {
      problems.push({ label: p.name, url: 'mfa', errs: [`mfa ${v.status()}`] });
      console.log(`✗ ${p.name} mfa ${v.status()}`);
      continue;
    }
  }
  for (const u of p.pages) await visit(ctx, p.name, u, 1440);
  await visit(ctx, p.name, p.pages[0], 1280);
  for (const u of p.pages) await visit(ctx, p.name, u, 390);
  await ctx.close();
}

// Responden: tautan dari .data/akun-demo.txt
const demo = fs.existsSync('.data/akun-demo.txt') ? fs.readFileSync('.data/akun-demo.txt', 'utf8') : '';
const links = [...demo.matchAll(/^(.+?) \((SC-\d+), (\w+)\): (http\S+)/gm)].map((m) => ({ name: m[1], code: m[2], status: m[3], url: m[4] }));
for (const l of links.slice(0, 3)) {
  const ctx = await browser.newContext();
  const u = new URL(l.url);
  await visit(ctx, `resp-${l.code}`, u.pathname, 390);
  await visit(ctx, `resp-${l.code}`, '/isi', 390);
  await visit(ctx, `resp-${l.code}`, '/isi', 1440);
  await ctx.close();
}
for (const u of ['/masuk', '/lupa-sandi', '/isi/masuk?p=sinar-contoh', '/r/tautan-tidak-valid']) {
  const ctx = await browser.newContext();
  await visit(ctx, 'publik', u, 390);
  await ctx.close();
}

await browser.close();
console.log(`\n${problems.length ? `MASALAH: ${problems.length} halaman` : 'Semua halaman bersih.'} Tangkapan layar: ${OUT}`);
process.exit(problems.length ? 1 : 0);
