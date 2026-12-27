import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

/** Token acak 256 bit, aman untuk URL. Simpan hanya hash-nya. */
export const newToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
export const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

const ALPHA = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** Kata sandi awal acak, contoh "k7Rm-q2Vx-9pT" (12 karakter acak, tanpa kata kamus). */
export function randomPassword(): string {
  const pick = (n: number) => Array.from({ length: n }, () => ALPHA[randomInt(ALPHA.length)]).join('');
  return `${pick(4)}-${pick(4)}-${pick(3)}`;
}
export const randomSeed = () => randomInt(1, 2_000_000_000);

import { createCipheriv, createDecipheriv, scryptSync } from 'node:crypto';
import { config } from '../config';

let KEY: Buffer | null = null;
const key = () => (KEY ??= scryptSync(config.sessionSecret, 'ona-token-enc', 32));
let KEY_SAMARAN: Buffer | null = null;
/**
 * Kode samaran satu arah (HMAC) untuk menautkan baris yang sengaja tidak menyimpan id, mis. alasan tidak ikut (US-62).
 * Tidak bisa dibalik menjadi id tanpa kunci server; hanya dipakai untuk mengganti/menghapus baris milik orang yang sama.
 */
export function samaran(tujuan: string, nilai: string): string {
  KEY_SAMARAN ??= scryptSync(config.sessionSecret, 'ona-samaran', 32);
  return createHmac('sha256', KEY_SAMARAN).update(`${tujuan}:${nilai}`).digest('hex');
}

/** Enkripsi simetris untuk token tautan pribadi (dibutuhkan untuk mengirim ulang tautan yang sama). */
export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64url')).join('.');
}
export function decrypt(blob: string): string {
  const [iv, tag, enc] = blob.split('.').map((x) => Buffer.from(x, 'base64url'));
  const d = createDecipheriv('aes-256-gcm', key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}
