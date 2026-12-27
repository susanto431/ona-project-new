/**
 * Tambah admin platform (tim HCC, MVP-D2). Satu fungsi dipakai dua jalur: perintah operator untuk akun PERTAMA
 * (di bawah) dan layar D2 "Undang admin platform" (POST /api/platform/admin) untuk akun berikutnya.
 * Hanya email @PLATFORM_EMAIL_DOMAIN (bawaan hcc.co.id). Undangan "buat kata sandi" berlaku 72 jam.
 *
 * Pemakaian (dari apps/api):
 *   npm run platform:admin -- --nama "Nama Lengkap" --email nama@hcc.co.id [--alamat https://ona-project-new.vercel.app]
 * `platform:admin` memakai database dari berkas .env.produksi di akar repo (tidak pernah di-commit).
 */
import { eq } from 'drizzle-orm';
import { config } from '../config';
import { createDb, type Db } from './client';
import * as s from './schema';
import {
  IsianSalah, PESAN_RANGKAP_ADMIN_PERUSAHAAN, SUBJEK_ADMIN_PLATFORM, adminPlatformAktif, emailAdminPerusahaan, cariAtauBuatPengguna, emailPlatformBoleh, kirimEmail,
  paragrafAdminPlatform, rapikan, salahEmail, terbitkanTautan,
} from '../modules/platform/undangan';

export type TambahAdminInput = {
  nama: string;
  email: string;
  alamat: string;
  /** Admin platform yang mengundang (API); kosong = perintah operator (akun pertama). */
  aktor?: { userId: string; nama: string; ip?: string | null };
};
export type TambahAdminHasil = { id: string; userId: string; email: string; akunBaru: boolean; tautan: string; berlakuSampai: Date | null; emailTerkirim: boolean };

export const LABEL_ADMIN: Record<string, string> = { nama: 'Nama lengkap', email: 'Email HCC' };

export async function tambahAdminPlatform(db: Db, input: TambahAdminInput): Promise<TambahAdminHasil> {
  const nama = rapikan(input.nama);
  const email = input.email.trim().toLowerCase();
  const alamat = input.alamat.trim().replace(/\/$/, '');
  if (!/^https?:\/\/[^\s/]+/.test(alamat)) throw new Error(`Alamat aplikasi tidak valid: ${alamat}`);
  const domain = config.platformEmailDomain;
  const f: Record<string, string> = {};
  if (!nama) f.nama = 'Isi nama lengkap.';
  else if (nama.length < 3) f.nama = 'Nama minimal 3 karakter.';
  else if (nama.length > 120) f.nama = 'Nama maksimal 120 karakter.';
  const galatEmail = salahEmail(email, `Masukkan email yang valid, contoh nama@${domain}.`);
  if (galatEmail) f.email = galatEmail;
  else if (!emailPlatformBoleh(email, domain)) f.email = `Admin platform hanya untuk tim HCC. Pakai email @${domain}.`;
  else if (await emailAdminPerusahaan(db, email)) f.email = PESAN_RANGKAP_ADMIN_PERUSAHAAN;
  if (Object.keys(f).length) throw new IsianSalah(f, LABEL_ADMIN);
  const [ada] = await db.select().from(s.users).where(eq(s.users.email, email)).limit(1);
  if (ada && (await adminPlatformAktif(db, ada.id))) throw new IsianSalah({ email: `${ada.name} sudah menjadi admin platform.` }, LABEL_ADMIN, 'duplicate');

  return db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    const { user, akunBaru } = await cariAtauBuatPengguna(t, email, nama);
    const [row] = await t.insert(s.platformAdmins).values({ userId: user.id, invitedAt: new Date(), createdBy: input.aktor?.userId ?? null }).returning();
    const link = await terbitkanTautan(t, user, alamat);
    const tautan = link.tautan!;
    await t.insert(s.auditLogs).values({
      companyId: null,
      actorUserId: input.aktor?.userId ?? null,
      actorLabel: input.aktor?.nama ?? 'Operator platform (perintah)',
      action: 'undang_admin_platform',
      objectType: 'platform_admin',
      objectId: row.id,
      newValue: { nama: user.name, email },
      ip: input.aktor?.ip ?? null,
    });
    const emailTerkirim = await kirimEmail(t, { to: email, subject: SUBJEK_ADMIN_PLATFORM, paragraf: paragrafAdminPlatform(user.name, input.aktor?.nama ?? null, { ...link, tautan }), tautan });
    if (!emailTerkirim) await t.update(s.platformAdmins).set({ inviteFailedAt: new Date() }).where(eq(s.platformAdmins.id, row.id));
    return { id: row.id, userId: user.id, email, akunBaru, tautan, berlakuSampai: link.berlakuSampai, emailTerkirim };
  });
}

function arg(nama: string): string | undefined {
  const i = process.argv.indexOf(`--${nama}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const nama = arg('nama');
  const email = arg('email');
  if (!nama || !email) {
    console.error(`Wajib: --nama "Nama Lengkap" --email nama@${config.platformEmailDomain}`);
    process.exit(2);
  }
  const alamat = arg('alamat') ?? config.appUrl;
  const h = await createDb();
  try {
    if (h.kind === 'pg' && /localhost|127\.0\.0\.1/.test(alamat)) {
      throw new Error(`Database PostgreSQL dipakai tetapi alamat tautan ${alamat} (lokal). Tambahkan --alamat https://… alamat produksi.`);
    }
    const r = await tambahAdminPlatform(h.db, { nama, email, alamat });
    console.log(`\nAdmin platform ditambahkan: ${nama} <${r.email}> · database ${h.kind === 'pg' ? 'PostgreSQL' : 'PGlite lokal'}`);
    console.log(r.akunBaru ? 'Akun baru (membuat kata sandi lewat tautan undangan).' : 'Akun sudah ada; peran admin platform ditambahkan.');
    console.log(r.emailTerkirim ? 'Email undangan terkirim lewat Resend.' : 'Email TIDAK terkirim (RESEND_API_KEY/MAIL_FROM tidak diisi). Kirimkan tautan ini secara pribadi:');
    if (!r.emailTerkirim) console.log(r.tautan);
  } finally {
    await h.close();
  }
}

if (require.main === module)
  main().catch((e) => {
    console.error(`Gagal: ${(e as Error).message}`);
    process.exit(1);
  });
