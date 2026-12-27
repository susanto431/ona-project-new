/**
 * Daftarkan perusahaan baru beserta admin perusahaan pertamanya. Satu fungsi dipakai DUA jalur:
 * perintah operator (di bawah) dan layar admin platform MVP-D1 (POST /api/platform/perusahaan).
 * Membuat perusahaan, gelombang draf + kuesioner pustaka baku, akun admin (tanpa kata sandi),
 * lalu mengirim undangan "buat kata sandi" (berlaku 72 jam). Tim analis dan peran lain diundang admin dari A6.
 *
 * Pemakaian (dari apps/api):
 *   npm run platform:daftar -- --perusahaan "PT Contoh Jaya" --admin-nama "Nama Admin" --admin-email admin@contohjaya.co.id \
 *     [--slug contoh-jaya] [--sebutan-kepala-unit "Kepala divisi"] [--alamat https://ona-project-new.vercel.app]
 * `platform:daftar` memakai database dari berkas .env.produksi di akar repo (tidak pernah di-commit).
 */
import { eq } from 'drizzle-orm';
import { config } from '../config';
import { createDb, type Db } from './client';
import * as s from './schema';
import { CONSENT_VERSION, LIBRARY_ITEMS } from '../common/content';
import {
  IsianSalah, PESAN_EMAIL_ADMIN_PLATFORM, cariAtauBuatPengguna, emailMilikAdminPlatform, kirimEmail, paragrafAdminPerusahaan, rapikan,
  salahEmail, terbitkanTautan,
} from '../modules/platform/undangan';

export type DaftarInput = {
  perusahaan: string;
  adminNama: string;
  adminEmail: string;
  slug?: string;
  sebutanKepalaUnit?: string;
  alamat: string;
  /** Admin platform yang mendaftarkan (API); kosong = perintah operator. */
  aktor?: { userId: string; nama: string; ip?: string | null };
};
export type DaftarHasil = {
  companyId: string;
  nama: string;
  slug: string;
  userId: string;
  akunBaru: boolean;
  tautan: string;
  berlakuSampai: Date | null;
  emailTerkirim: boolean;
};

/** Label isian untuk pesan galat perintah operator (API mengirim `fields` per kunci). */
export const LABEL_DAFTAR: Record<string, string> = { nama: 'Nama perusahaan', kode: 'Kode perusahaan', adminNama: 'Nama admin', adminEmail: 'Email admin' };
export const SEBUTAN_KEPALA_UNIT = ['Kepala divisi', 'Kepala bagian', 'Kepala departemen', 'Manajer'];

/** Kode dari nama: dipotong 40 karakter DULU, baru tanda hubung di ujung dibuang (kode tidak pernah berakhir "-"). */
export const buatSlug = (nama: string) =>
  nama
    .toLocaleLowerCase('id')
    .normalize('NFKD')
    .replace(/^(pt|cv|tbk)\.?\s+/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '');

/** Nama gelombang draf pertama untuk perusahaan baru (sumber tunggal untuk perintah operator, API, dan layar D1). */
export const namaSurveiPertama = (now = new Date()) => `Survei jaringan kerja ${now.getFullYear() + (now.getMonth() >= 10 ? 1 : 0)}`;

export async function daftarPerusahaan(db: Db, input: DaftarInput): Promise<DaftarHasil> {
  const perusahaan = rapikan(input.perusahaan);
  const adminNama = rapikan(input.adminNama);
  const adminEmail = input.adminEmail.trim().toLowerCase();
  const alamat = input.alamat.trim().replace(/\/$/, '');
  if (!/^https?:\/\/[^\s/]+/.test(alamat)) throw new Error(`Alamat aplikasi tidak valid: ${alamat}`);
  const slug = (input.slug?.trim() || buatSlug(perusahaan)).toLowerCase();

  const f: Record<string, string> = {};
  if (!perusahaan) f.nama = 'Isi nama perusahaan.';
  else if (perusahaan.length < 3) f.nama = 'Nama perusahaan minimal 3 karakter.';
  else if (perusahaan.length > 120) f.nama = 'Nama perusahaan maksimal 120 karakter.';
  if (!slug) f.kode = 'Isi kode perusahaan.';
  else if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) f.kode = 'Pakai huruf kecil, angka, dan tanda hubung saja.';
  else if (slug.length < 3 || slug.length > 40) f.kode = 'Kode perusahaan 3–40 karakter.';
  if (!adminNama) f.adminNama = 'Isi nama admin perusahaan.';
  else if (adminNama.length < 3) f.adminNama = 'Nama admin minimal 3 karakter.';
  else if (adminNama.length > 120) f.adminNama = 'Nama admin maksimal 120 karakter.';
  const galatEmail = salahEmail(adminEmail, 'Masukkan email yang valid, contoh nama@contohjaya.co.id.');
  if (galatEmail) f.adminEmail = galatEmail;
  // Admin platform (aktif atau masih diundang) tidak boleh menjadi admin perusahaan: privasi data klien (US-02).
  else if (await emailMilikAdminPlatform(db, adminEmail)) f.adminEmail = PESAN_EMAIL_ADMIN_PLATFORM;
  if (!f.kode) {
    const [ada] = await db.select({ name: s.companies.name }).from(s.companies).where(eq(s.companies.slug, slug)).limit(1);
    if (ada) f.kode = kodeDipakai(ada.name, slug);
  }
  if (Object.keys(f).length) throw new IsianSalah(f, LABEL_DAFTAR);
  const sebutan = rapikan(input.sebutanKepalaUnit) || 'Kepala divisi';

  // Pemeriksaan kode di atas bisa kalah balapan dengan pendaftaran lain yang bersamaan: indeks unik companies.slug
  // tetap menolak, dan penolakannya diubah menjadi galat isian yang sama (bukan galat 500).
  return buatPerusahaan(db, { perusahaan, slug, sebutan, adminNama, adminEmail, alamat, aktor: input.aktor }).catch(async (e) => {
    if (!slugBentrok(e)) throw e;
    const [ada] = await db.select({ name: s.companies.name }).from(s.companies).where(eq(s.companies.slug, slug)).limit(1);
    throw new IsianSalah({ kode: kodeDipakai(ada?.name ?? 'perusahaan lain', slug) }, LABEL_DAFTAR);
  });
}

const kodeDipakai = (nama: string, slug: string) => `Kode ini sudah dipakai ${nama}. Pakai kode lain, misalnya ${slug}-2.`;

/** Galat unique violation (23505) pada companies.slug; drizzle membungkus galat driver di `cause`. */
export function slugBentrok(e: unknown) {
  for (let x = e as { code?: string; constraint?: string; message?: string; cause?: unknown } | undefined, i = 0; x && i < 4; x = x.cause as typeof x, i++) {
    if (x.code === '23505' && `${x.constraint ?? ''} ${x.message ?? ''}`.includes('slug')) return true;
  }
  return false;
}

type Isian = { perusahaan: string; slug: string; sebutan: string; adminNama: string; adminEmail: string; alamat: string; aktor?: DaftarInput['aktor'] };

async function buatPerusahaan(db: Db, { perusahaan, slug, sebutan, adminNama, adminEmail, alamat, aktor }: Isian): Promise<DaftarHasil> {
  const input = { aktor };
  return db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    const [company] = await t.insert(s.companies).values({ name: perusahaan, slug, unitHeadTitle: sebutan.slice(0, 60) }).returning();

    // Akun admin: dipakai ulang bila email sudah terdaftar (satu akun bisa punya peran di beberapa perusahaan).
    const { user, akunBaru } = await cariAtauBuatPengguna(t, adminEmail, adminNama);
    const [role] = await t
      .insert(s.userRoles)
      .values({ userId: user.id, companyId: company.id, role: 'company_admin', invitedAt: new Date(), createdBy: input.aktor?.userId ?? null })
      .returning();

    // Gelombang pertama (draf) + kuesioner pustaka baku; tim analis menyusun ulang di A3.
    const [wave] = await t.insert(s.waves).values({ companyId: company.id, name: namaSurveiPertama(), status: 'draft' }).returning();
    await t.insert(s.questionnaires).values({ companyId: company.id, waveId: wave.id, items: LIBRARY_ITEMS, consentVersion: CONSENT_VERSION });

    const link = await terbitkanTautan(t, user, alamat);
    const tautan = link.tautan!;
    await t.insert(s.auditLogs).values({
      companyId: company.id,
      actorUserId: input.aktor?.userId ?? null,
      actorLabel: input.aktor?.nama ?? 'Pemilik platform',
      action: 'daftar_perusahaan',
      objectType: 'company',
      objectId: company.id,
      newValue: { perusahaan, slug, admin: adminEmail },
      ip: input.aktor?.ip ?? null,
    });

    const emailTerkirim = await kirimEmail(t, {
      companyId: company.id,
      to: adminEmail,
      subject: `Undangan Capture Network · ${perusahaan}`,
      paragraf: paragrafAdminPerusahaan(user.name, perusahaan, { ...link, tautan }),
      tautan,
    });
    if (!emailTerkirim) await t.update(s.userRoles).set({ inviteFailedAt: new Date() }).where(eq(s.userRoles.id, role.id));
    return { companyId: company.id, nama: perusahaan, slug, userId: user.id, akunBaru, tautan, berlakuSampai: link.berlakuSampai, emailTerkirim };
  });
}

function arg(nama: string): string | undefined {
  const i = process.argv.indexOf(`--${nama}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const perusahaan = arg('perusahaan');
  const adminNama = arg('admin-nama');
  const adminEmail = arg('admin-email');
  if (!perusahaan || !adminNama || !adminEmail) {
    console.error('Wajib: --perusahaan "Nama PT" --admin-nama "Nama" --admin-email email@perusahaan.co.id');
    process.exit(2);
  }
  const alamat = arg('alamat') ?? config.appUrl;
  const h = await createDb();
  try {
    if (h.kind === 'pg' && /localhost|127\.0\.0\.1/.test(alamat)) {
      throw new Error(`Database PostgreSQL dipakai tetapi alamat tautan ${alamat} (lokal). Tambahkan --alamat https://… alamat produksi.`);
    }
    const r = await daftarPerusahaan(h.db, { perusahaan, adminNama, adminEmail, slug: arg('slug'), sebutanKepalaUnit: arg('sebutan-kepala-unit'), alamat });
    console.log(`\nTerdaftar: ${perusahaan} (slug ${r.slug}) · database ${h.kind === 'pg' ? 'PostgreSQL' : 'PGlite lokal'}`);
    console.log(`Admin: ${adminEmail} ${r.akunBaru ? '(akun baru)' : '(akun sudah ada, peran ditambahkan)'}`);
    console.log(r.emailTerkirim ? 'Email undangan terkirim lewat Resend.' : 'Email TIDAK terkirim (RESEND_API_KEY/MAIL_FROM tidak diisi). Kirimkan tautan ini ke admin secara pribadi:');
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
