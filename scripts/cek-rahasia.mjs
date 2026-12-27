#!/usr/bin/env node
// Menolak commit/push bila ada rahasia di berkas yang akan di-commit (repo PUBLIK).
import { execSync } from 'node:child_process';

const staged = execSync('git diff --cached --name-only --diff-filter=ACM', { encoding: 'utf8' }).split('\n').filter(Boolean);
const bad = [];
const patterns = [/npg_[A-Za-z0-9]{8,}/, /postgres(ql)?:\/\/[^\s'"]*:[^\s'"@]+@/, /re_[A-Za-z0-9]{20,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/];
for (const f of staged) {
  if (/(^|\/)\.env(\.|$)/.test(f) && !f.endsWith('.env.example')) bad.push(`${f}: berkas .env tidak boleh di-commit`);
  let txt = '';
  try {
    txt = execSync(`git show :${JSON.stringify(f).slice(1, -1)}`, { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
  } catch {
    continue;
  }
  for (const p of patterns) if (p.test(txt)) bad.push(`${f}: cocok pola rahasia ${p}`);
}
if (bad.length) {
  console.error('DITOLAK: kemungkinan rahasia ikut ter-commit:\n- ' + bad.join('\n- '));
  process.exit(1);
}
console.log(`Cek rahasia: aman (${staged.length} berkas).`);
