/**
 * Inti undangan admin platform (MVP-D1/D2), tanpa Nest: dipakai API /api/platform/* DAN perintah operator
 * (db/daftar-perusahaan.ts, db/tambah-admin-platform.ts), sehingga aturan dan isi email selalu sama.
 */
import * as bcrypt from 'bcryptjs';
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { passwordResets, platformAdmins, sessions, userRoles, users } from '../../db/schema';
import { newToken, sha256 } from '../../common/crypto';
import { MailService, esc } from '../../common/mail.service';
import { config } from '../../config';

export const UNDANGAN_JAM = 72;
export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/** Jeda anti-kirim-ganda: tautan yang baru dibuat < 30 detik lalu dianggap "sudah dikirim". */
const JEDA_GANDA_MS = 30_000;

/** Isian tidak valid; `fields` memakai kunci isian di formulir (nama, kode, adminNama, adminEmail, email). */
export class IsianSalah extends Error {
  constructor(
    public readonly fields: Record<string, string>,
    labels: Record<string, string> = {},
    public readonly kode: 'validation' | 'duplicate' = 'validation',
  ) {
    super(Object.entries(fields).map(([k, m]) => (labels[k] ? `${labels[k]}: ${m}` : m)).join(' '));
  }
}

export const rapikan = (v: string | undefined | null) => (v ?? '').trim().replace(/\s+/g, ' ');

/** "nama@hcc.co.id" cocok dengan domain admin platform (config PLATFORM_EMAIL_DOMAIN). */
export const emailPlatformBoleh = (email: string, domain = config.platformEmailDomain) => email.toLowerCase().endsWith(`@${domain}`);

/** Akun dipakai ulang bila email sudah terdaftar; akun baru diberi kata sandi acak yang tidak diketahui siapa pun. */
export async function cariAtauBuatPengguna(db: Db, email: string, nama: string) {
  const [ada] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (ada) return { user: ada, akunBaru: false };
  const [user] = await db.insert(users).values({ email, name: nama, passwordHash: await bcrypt.hash(newToken(), 10) }).returning();
  return { user, akunBaru: true };
}

export type Tautan = {
  /** null bila tautan yang sama baru saja dibuat (< 30 detik): jangan kirim email lagi. */
  tautan: string | null;
  berlakuSampai: Date | null;
  perluSandi: boolean;
  sudahDikirim: boolean;
};

/**
 * Tautan undangan untuk pengguna ini: buat kata sandi (72 jam, tautan lama yang belum dipakai dibatalkan),
 * atau tautan masuk biasa bila ia sudah pernah menyetujui syarat. `cegahGanda`: klik ganda tidak membuat tautan kedua.
 */
export async function terbitkanTautan(db: Db, user: typeof users.$inferSelect, alamat: string, cegahGanda = false): Promise<Tautan> {
  if (user.termsAcceptedAt) return { tautan: `${alamat}/masuk`, berlakuSampai: null, perluSandi: false, sudahDikirim: false };
  if (cegahGanda) {
    const [baru] = await db
      .select()
      .from(passwordResets)
      .where(and(eq(passwordResets.userId, user.id), isNull(passwordResets.usedAt), gt(passwordResets.expiresAt, new Date()), gt(passwordResets.createdAt, new Date(Date.now() - JEDA_GANDA_MS))))
      .orderBy(desc(passwordResets.createdAt))
      .limit(1);
    if (baru) return { tautan: null, berlakuSampai: baru.expiresAt, perluSandi: true, sudahDikirim: true };
  }
  await db.update(passwordResets).set({ usedAt: new Date() }).where(and(eq(passwordResets.userId, user.id), isNull(passwordResets.usedAt)));
  const raw = newToken();
  const berlakuSampai = new Date(Date.now() + UNDANGAN_JAM * 3600_000);
  await db.insert(passwordResets).values({ userId: user.id, tokenHash: sha256(raw), expiresAt: berlakuSampai });
  return { tautan: `${alamat}/atur-ulang-sandi?t=${raw}&undangan=1`, berlakuSampai, perluSandi: true, sudahDikirim: false };
}

/** Batalkan semua tautan buat-kata-sandi yang belum dipakai milik pengguna ini. */
export async function batalkanTautan(db: Db, userId: string) {
  await db.update(passwordResets).set({ usedAt: new Date() }).where(and(eq(passwordResets.userId, userId), isNull(passwordResets.usedAt)));
}

/** Kirim email undangan (paragraf teks; tautan dijadikan link di versi HTML). Kembalikan true bila benar-benar terkirim. */
export async function kirimEmail(db: Db, m: { companyId?: string | null; to: string; subject: string; paragraf: string[]; tautan: string }) {
  const text = m.paragraf.filter(Boolean).join('\n\n');
  const html = text
    .split('\n\n')
    .map((p) => `<p>${esc(p).replace(/\n/g, '<br>').replace(esc(m.tautan), `<a href="${esc(m.tautan)}">${esc(m.tautan)}</a>`)}</p>`)
    .join('');
  const r = await new MailService(db).send({ companyId: m.companyId ?? null, to: m.to, subject: m.subject, text, html });
  return r.delivered;
}

export const caraTautan = (t: Tautan) =>
  t.perluSandi ? `Buat kata sandi Anda lewat tautan ini (berlaku ${UNDANGAN_JAM} jam):` : 'Masuk dengan email dan kata sandi Anda yang sudah ada:';

/** Isi email undangan admin perusahaan (daftarkan, kirim ulang, ganti admin). */
export function paragrafAdminPerusahaan(nama: string, perusahaan: string, t: Tautan & { tautan: string }) {
  return [
    `Halo ${nama},`,
    `${perusahaan} terdaftar di Capture Network (analisis jaringan organisasi), dan Anda menjadi admin perusahaan.`,
    `${caraTautan(t)}\n${t.tautan}`,
    'Langkah pertama: unggah data pegawai, lalu undang tim analis dari menu Pengguna & peran.',
    'Bila Anda tidak mengenal undangan ini, abaikan email ini.',
  ];
}

/** Isi email undangan admin platform. */
export function paragrafAdminPlatform(nama: string, pengundang: string | null, t: Tautan & { tautan: string }) {
  return [
    `Halo ${nama},`,
    `${pengundang ? `${pengundang} mengundang Anda` : 'Anda diundang'} menjadi admin platform Capture Network (tim HCC). Admin platform mendaftarkan perusahaan klien dan mengundang admin perusahaannya, tetapi tidak membuka data survei klien.`,
    `${caraTautan(t)}\n${t.tautan}`,
    'Saat masuk dari perangkat baru, Anda diminta memasukkan kode 6 angka yang kami kirim ke email ini.',
    'Bila Anda tidak mengenal undangan ini, abaikan email ini.',
  ];
}

export const SUBJEK_ADMIN_PLATFORM = 'Undangan admin platform Capture Network';

/** Admin platform aktif (deactivated_at kosong) untuk pengguna ini. */
export async function adminPlatformAktif(db: Db, userId: string) {
  const [pa] = await db.select().from(platformAdmins).where(and(eq(platformAdmins.userId, userId), isNull(platformAdmins.deactivatedAt))).limit(1);
  return pa ?? null;
}

/**
 * Cabut peran admin perusahaan: peran nonaktif, sesi yang memakai peran itu dicabut; bila pengguna tidak punya
 * peran aktif lain dan bukan admin platform, semua sesinya dicabut. Tautan undangan yang belum dipakai dibatalkan.
 */
export async function cabutPeranAdmin(db: Db, roleId: string) {
  const [r] = await db.select().from(userRoles).where(eq(userRoles.id, roleId)).limit(1);
  if (!r || r.deactivatedAt) return null;
  await db.update(userRoles).set({ deactivatedAt: new Date(), replacesRoleId: null }).where(eq(userRoles.id, r.id));
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.userId, r.userId), eq(sessions.companyId, r.companyId!), eq(sessions.activeRole, r.role), isNull(sessions.revokedAt)));
  const [lain] = await db.select({ id: userRoles.id }).from(userRoles).where(and(eq(userRoles.userId, r.userId), isNull(userRoles.deactivatedAt))).limit(1);
  if (!lain && !(await adminPlatformAktif(db, r.userId))) {
    await db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, r.userId), isNull(sessions.revokedAt)));
  }
  if (!r.acceptedAt) await batalkanTautan(db, r.userId);
  return r;
}

// ---------- Status undangan (D1 dan D2 memakai kosakata yang sama) ----------
export type StatusUndangan = 'aktif' | 'terkirim' | 'kedaluwarsa' | 'gagal' | 'nonaktif';
export type InfoUndangan = {
  status: StatusUndangan;
  diterimaPada: Date | null;
  /** Kiriman terakhir (undangan pertama atau kirim ulang). */
  dikirimPada: Date | null;
  dikirimUlang: boolean;
  berlakuSampai: Date | null;
  berakhirPada: Date | null;
  /** Tautan buat kata sandi sudah dipakai, tetapi syarat belum disetujui. */
  sandiDibuat: boolean;
};
type Token = { createdAt: Date; expiresAt: Date; usedAt: Date | null };

/** Tautan undangan (berlaku lebih dari 1 jam; tautan lupa sandi 15 menit tidak dihitung) yang dibuat sejak peran ini ada. */
export function tokenUndangan(tokens: Token[], sejak: Date) {
  return tokens
    .filter((t) => t.expiresAt.getTime() - t.createdAt.getTime() > 3600_000 && t.createdAt.getTime() >= sejak.getTime() - 60_000)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

export function infoUndangan(
  row: { acceptedAt: Date | null; deactivatedAt: Date | null; inviteFailedAt: Date | null; invitedAt: Date | null; createdAt: Date },
  tokens: Token[],
  now = new Date(),
): InfoUndangan {
  const ts = tokenUndangan(tokens, row.createdAt);
  const akhir = ts[0];
  const base: InfoUndangan = {
    status: 'terkirim', diterimaPada: row.acceptedAt, dikirimPada: akhir?.createdAt ?? row.invitedAt ?? row.createdAt, dikirimUlang: ts.length > 1,
    berlakuSampai: null, berakhirPada: null, sandiDibuat: false,
  };
  if (row.deactivatedAt) return { ...base, status: 'nonaktif' };
  if (row.acceptedAt) return { ...base, status: 'aktif' };
  if (row.inviteFailedAt) return { ...base, status: 'gagal' };
  if (!akhir) return base; // akun lama: menerima tautan masuk, menunggu masuk pertama
  if (akhir.usedAt) {
    // Tautan terbaru sudah dipakai untuk membuat kata sandi → tinggal menyetujui syarat saat masuk pertama.
    return { ...base, sandiDibuat: true };
  }
  if (akhir.expiresAt > now) return { ...base, berlakuSampai: akhir.expiresAt };
  return { ...base, status: 'kedaluwarsa', berakhirPada: akhir.expiresAt };
}
