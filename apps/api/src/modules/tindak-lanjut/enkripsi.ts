/**
 * Enkripsi isi catatan tindak lanjut individu (rencana dan komentar kemajuan). Pola sama dengan common/crypto.ts dan
 * berkas triangulasi: AES-256-GCM, kunci diturunkan dari SESSION_SECRET dengan scrypt, tetapi dengan salt sendiri agar
 * kunci catatan terpisah dari kunci tautan pribadi. Format: iv.tag.isi (base64url). Teks asli tidak pernah disimpan.
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { config } from '../../config';

let KUNCI: Buffer | null = null;
const kunci = () => (KUNCI ??= scryptSync(config.sessionSecret, 'ona-tindak-lanjut-individu', 32));

export function enkripsiCatatan(teks: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', kunci(), iv);
  const enc = Buffer.concat([c.update(teks, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64url')).join('.');
}

export function dekripsiCatatan(blob: string | null | undefined): string {
  if (!blob) return '';
  const [iv, tag, enc] = blob.split('.').map((x) => Buffer.from(x, 'base64url'));
  const d = createDecipheriv('aes-256-gcm', kunci(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}
