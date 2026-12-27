/**
 * Alat pemilik platform: daftarkan perusahaan baru beserta admin perusahaan pertamanya.
 * Membuat perusahaan, gelombang draf + kuesioner pustaka baku, akun admin (tanpa kata sandi),
 * lalu mengirim undangan "buat kata sandi" (berlaku 72 jam). Tim analis dan peran lain diundang admin dari A6.
 *
 * Pemakaian (dari apps/api):
 *   npm run platform:daftar -- --perusahaan "PT Contoh Jaya" --admin-nama "Nama Admin" --admin-email admin@contohjaya.co.id \
 *     [--slug contoh-jaya] [--sebutan-kepala-unit "Kepala divisi"] [--alamat https://ona-project-new.vercel.app]
 * `platform:daftar` memakai database dari berkas .env.produksi di akar repo (tidak pernah di-commit).
 */
import * as bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { config } from '../config';
import { createDb, type Db } from './client';
import * as s from './schema';
import { newToken, sha256 } from '../common/crypto';
import { CONSENT_VERSION, LIBRARY_ITEMS } from '../common/content';
import { MailService, esc } from '../common/mail.service';

export type DaftarInput = { perusahaan: string; adminNama: string; adminEmail: string; slug?: string; sebutanKepalaUnit?: string; alamat: string };
export type DaftarHasil = { companyId: string; slug: string; userId: string; akunBaru: boolean; tautan: string; emailTerkirim: boolean };

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const buatSlug = (nama: string) =>
  nama
    .toLocaleLowerCase('id')
    .normalize('NFKD')
    .replace(/^(pt|cv|tbk)\.?\s+/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);

export async function daftarPerusahaan(db: Db, input: DaftarInput): Promise<DaftarHasil> {
  const perusahaan = input.perusahaan.trim().replace(/\s+/g, ' ');
  const adminNama = input.adminNama.trim().replace(/\s+/g, ' ');
  const adminEmail = input.adminEmail.trim().toLowerCase();
  const alamat = input.alamat.trim().replace(/\/$/, '');
  if (perusahaan.length < 3) throw new Error('Nama perusahaan minimal 3 karakter.');
  if (adminNama.length < 3) throw new Error('Nama admin minimal 3 karakter.');
  if (!EMAIL.test(adminEmail)) throw new Error(`Email admin tidak valid: ${adminEmail}`);
  if (!/^https?:\/\/[^\s/]+/.test(alamat)) throw new Error(`Alamat aplikasi tidak valid: ${alamat}`);
  const slug = (input.slug?.trim() || buatSlug(perusahaan)).toLowerCase();
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length < 3) throw new Error(`Slug tidak valid: "${slug}". Pakai huruf kecil, angka, dan tanda hubung.`);

  const [ada] = await db.select({ id: s.companies.id }).from(s.companies).where(eq(s.companies.slug, slug)).limit(1);
  if (ada) throw new Error(`Slug "${slug}" sudah dipakai perusahaan lain. Pilih --slug yang lain.`);

  return db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    const [company] = await t
      .insert(s.companies)
      .values({ name: perusahaan, slug, unitHeadTitle: input.sebutanKepalaUnit?.trim() || 'Kepala divisi' })
      .returning();

    // Akun admin: dipakai ulang bila email sudah terdaftar (satu akun bisa punya peran di beberapa perusahaan).
    let [user] = await t.select().from(s.users).where(eq(s.users.email, adminEmail)).limit(1);
    const akunBaru = !user;
    if (!user) {
      // Kata sandi acak yang tidak diketahui siapa pun; admin membuat sendiri lewat tautan undangan.
      [user] = await t.insert(s.users).values({ email: adminEmail, name: adminNama, passwordHash: await bcrypt.hash(newToken(), 10) }).returning();
    }
    await t.insert(s.userRoles).values({ userId: user.id, companyId: company.id, role: 'company_admin', invitedAt: new Date() });

    // Gelombang pertama (draf) + kuesioner pustaka baku; tim analis menyusun ulang di A3.
    const [wave] = await t.insert(s.waves).values({ companyId: company.id, name: `Survei jaringan kerja ${new Date().getFullYear() + (new Date().getMonth() >= 10 ? 1 : 0)}`, status: 'draft' }).returning();
    await t.insert(s.questionnaires).values({ companyId: company.id, waveId: wave.id, items: LIBRARY_ITEMS, consentVersion: CONSENT_VERSION });

    let tautan = `${alamat}/masuk`;
    let cara = 'Masuk dengan email dan kata sandi Anda yang sudah ada:';
    if (!user.termsAcceptedAt) {
      const raw = newToken();
      await t.insert(s.passwordResets).values({ userId: user.id, tokenHash: sha256(raw), expiresAt: new Date(Date.now() + 72 * 3600_000) });
      tautan = `${alamat}/atur-ulang-sandi?t=${raw}&undangan=1`;
      cara = 'Buat kata sandi Anda lewat tautan ini (berlaku 72 jam):';
    }
    await t.insert(s.auditLogs).values({
      companyId: company.id,
      actorLabel: 'Pemilik platform',
      action: 'daftar_perusahaan',
      objectType: 'company',
      objectId: company.id,
      newValue: { perusahaan, slug, admin: adminEmail },
    });

    const text = [
      `Halo ${user.name},`,
      `${perusahaan} sudah terdaftar di Capture Network (analisis jaringan organisasi), dan Anda menjadi admin perusahaan.`,
      `${cara}\n${tautan}`,
      'Langkah pertama: unggah data pegawai, lalu undang tim analis dari menu Pengguna & peran.',
      'Bila Anda tidak mengenal undangan ini, abaikan email ini.',
    ].join('\n\n');
    const html = text
      .split('\n\n')
      .map((p) => `<p>${esc(p).replace(/\n/g, '<br>').replace(esc(tautan), `<a href="${esc(tautan)}">${esc(tautan)}</a>`)}</p>`)
      .join('');
    const kirim = await new MailService(t).send({ companyId: company.id, to: adminEmail, subject: `Undangan Capture Network · ${perusahaan}`, text, html });
    return { companyId: company.id, slug, userId: user.id, akunBaru, tautan, emailTerkirim: kirim.delivered };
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
