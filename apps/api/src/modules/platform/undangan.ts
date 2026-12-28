/**
 * Inti undangan admin platform (MVP-D1/D2), tanpa Nest: dipakai API /api/platform/* DAN perintah operator
 * (db/daftar-perusahaan.ts, db/tambah-admin-platform.ts), sehingga aturan dan isi email selalu sama.
 */
import * as bcrypt from 'bcryptjs';
import { and, desc, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { auditLogs, passwordResets, platformAdmins, sessions, userRoles, users } from '../../db/schema';
import { newToken, sha256 } from '../../common/crypto';
import { MailService, esc } from '../../common/mail.service';
import { config } from '../../config';

export const UNDANGAN_JAM = 72;
export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/** Email hanya boleh berisi karakter ASCII yang tercetak (tanpa spasi lebar-nol, huruf mirip dari aksara lain, dsb.). */
export const EMAIL_ASCII_RE = /^[\x21-\x7e]+$/;
export const PESAN_EMAIL_ASCII = 'Periksa penulisan email: hanya huruf, angka, dan tanda baca biasa.';
/**
 * Pesan galat email (sesudah trim + huruf kecil), atau null bila bentuknya benar.
 * `pesanFormat`: pesan bila bentuknya bukan email (tiap formulir punya contoh sendiri).
 */
export function salahEmail(email: string, pesanFormat: string) {
  if (email && !EMAIL_ASCII_RE.test(email)) return PESAN_EMAIL_ASCII;
  if (!EMAIL_RE.test(email) || email.length > 200) return pesanFormat;
  return null;
}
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

/**
 * Pengguna masih punya undangan lain yang belum diterima (peran perusahaan atau admin platform), selain baris yang
 * sedang dibatalkan. Tautan buat kata sandi dipakai bersama oleh semua undangan, jadi jangan dibatalkan bila ada.
 */
export async function punyaUndanganLain(db: Db, userId: string, kecuali: { roleId?: string; platformId?: string }) {
  const [r] = await db
    .select({ id: userRoles.id })
    .from(userRoles)
    .where(and(eq(userRoles.userId, userId), isNull(userRoles.acceptedAt), isNull(userRoles.deactivatedAt), kecuali.roleId ? ne(userRoles.id, kecuali.roleId) : undefined))
    .limit(1);
  if (r) return true;
  const [p] = await db
    .select({ id: platformAdmins.id })
    .from(platformAdmins)
    .where(and(eq(platformAdmins.userId, userId), isNull(platformAdmins.acceptedAt), isNull(platformAdmins.deactivatedAt), kecuali.platformId ? ne(platformAdmins.id, kecuali.platformId) : undefined))
    .limit(1);
  return !!p;
}

/** Batalkan tautan undangan pengguna ini KECUALI ia masih punya undangan lain yang tertunda. */
export async function batalkanTautanBilaTakAdaUndanganLain(db: Db, userId: string, kecuali: { roleId?: string; platformId?: string }) {
  if (await punyaUndanganLain(db, userId, kecuali)) return false;
  await batalkanTautan(db, userId);
  return true;
}

export const PESAN_EMAIL_ADMIN_PLATFORM =
  'Email ini milik admin platform HCC. Admin perusahaan harus orang dari perusahaan itu sendiri; tim HCC mendapat akses lewat Pengguna & peran dari admin perusahaan.';

/**
 * Bentuk kanonik untuk membandingkan "orang yang sama": huruf kecil dan tanpa sub-alamat "+…"
 * (nama+klien@hcc.co.id tetap sampai ke kotak masuk nama@hcc.co.id).
 */
export function emailKanonik(email: string) {
  return email.trim().toLowerCase().replace(/[+][^@]*@/, '@');
}
const emailKanonikSql = sql`regexp_replace(lower(${users.email}), '[+][^@]*@', '@')`;

/** Email ini (atau alias "+…"-nya) milik admin platform yang aktif ATAU masih diundang (belum dibatalkan/dinonaktifkan). */
export async function emailMilikAdminPlatform(db: Db, email: string) {
  const [r] = await db
    .select({ id: platformAdmins.id })
    .from(platformAdmins)
    .innerJoin(users, eq(users.id, platformAdmins.userId))
    .where(and(sql`${emailKanonikSql} = ${emailKanonik(email)}`, isNull(platformAdmins.deactivatedAt)))
    .limit(1);
  return !!r;
}

export const PESAN_RANGKAP_ADMIN_PERUSAHAAN =
  'Orang ini admin sebuah perusahaan. Admin platform tidak boleh merangkap admin perusahaan; ganti dulu admin perusahaan tersebut.';

/** Email ini (atau alias "+…"-nya) memegang peran admin perusahaan yang masih berlaku di perusahaan mana pun. */
export async function emailAdminPerusahaan(db: Db, email: string) {
  const [r] = await db
    .select({ id: userRoles.id })
    .from(userRoles)
    .innerJoin(users, eq(users.id, userRoles.userId))
    .where(and(sql`${emailKanonikSql} = ${emailKanonik(email)}`, eq(userRoles.role, 'company_admin'), isNull(userRoles.deactivatedAt)))
    .limit(1);
  return !!r;
}

/**
 * Pengguna yang sudah benar-benar membuat/mengganti kata sandi sendiri (lewat tautan atau Ganti kata sandi).
 * Tidak diambil dari `used_at` tautan: tautan yang dibatalkan karena undangan baru juga ditandai terpakai.
 */
export async function penggunaBerSandi(db: Db, userIds: string[]) {
  if (!userIds.length) return new Set<string>();
  const rows = await db
    .select({ id: auditLogs.objectId })
    .from(auditLogs)
    .where(and(eq(auditLogs.objectType, 'user'), inArray(auditLogs.action, ['atur_ulang_sandi', 'ganti_kata_sandi']), inArray(auditLogs.objectId, userIds)));
  return new Set(rows.map((r) => r.id!));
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
    `${pengundang ? `${pengundang} mengundang Anda` : 'Anda diundang'} menjadi admin platform Capture Network (tim HCC). Admin platform mendaftarkan perusahaan dan mengundang admin perusahaannya, tetapi tidak membuka data survei perusahaan.`,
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
  await bersihkanSetelahCabut(db, r);
  return r;
}

/**
 * Lanjutan pencabutan peran yang SUDAH dinonaktifkan: sesi peran itu dicabut (semua sesi bila tak ada peran lain dan
 * bukan admin platform), tautan undangan yang belum dipakai dibatalkan, dan penggantian yang menunjuk peran ini dilepas.
 */
export async function bersihkanSetelahCabut(db: Db, r: typeof userRoles.$inferSelect) {
  await db.update(userRoles).set({ replacesRoleId: null }).where(eq(userRoles.replacesRoleId, r.id));
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.userId, r.userId), eq(sessions.companyId, r.companyId!), eq(sessions.activeRole, r.role), isNull(sessions.revokedAt)));
  const [lain] = await db.select({ id: userRoles.id }).from(userRoles).where(and(eq(userRoles.userId, r.userId), isNull(userRoles.deactivatedAt))).limit(1);
  if (!lain && !(await adminPlatformAktif(db, r.userId))) {
    await db.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, r.userId), isNull(sessions.revokedAt)));
  }
  if (!r.acceptedAt) await batalkanTautanBilaTakAdaUndanganLain(db, r.userId, { roleId: r.id });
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
  /** Orang ini sudah membuat kata sandi sendiri, tetapi belum masuk/menyetujui syarat. */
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
  /** Dari penggunaBerSandi(): orangnya sudah membuat kata sandi sendiri. */
  berSandi = false,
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
  // Kata sandi sudah dibuat → tinggal masuk dan menyetujui syarat; tautan tidak diperlukan lagi.
  if (berSandi) return { ...base, sandiDibuat: true };
  if (!akhir) return base; // akun lama: menerima tautan masuk, menunggu masuk pertama
  // Tautan terbaru dibatalkan (mis. undangan lain dibatalkan) tanpa pengganti: perlu kirim ulang.
  if (akhir.usedAt) return { ...base, status: 'kedaluwarsa', berakhirPada: akhir.usedAt };
  if (akhir.expiresAt > now) return { ...base, berlakuSampai: akhir.expiresAt };
  return { ...base, status: 'kedaluwarsa', berakhirPada: akhir.expiresAt };
}
