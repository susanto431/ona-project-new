/**
 * Tunda pengingat otomatis untuk peserta satu cabang (permintaan perusahaan, mis. rekan pabrik yang sedang libur).
 * Cron pengingat melewati peserta yang `reminders_paused_until` >= hari ini (WIB); mulai hari berikutnya ikut lagi.
 * Hanya pengingat otomatis harian. Undangan, kirim ulang akses, dan pengingat manual admin tidak terpengaruh.
 *
 * Pemakaian (dari apps/api), tanpa --terapkan hanya menampilkan daftar (tidak mengubah apa pun):
 *   npm run platform:tunda-pengingat -- --perusahaan meiji --cabang Factory --sampai 2027-01-10 [--terapkan]
 *   npm run platform:tunda-pengingat -- --perusahaan meiji --cabang Factory --hapus [--terapkan]
 * `platform:tunda-pengingat` memakai database dari berkas .env.produksi di akar repo (tidak pernah di-commit).
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { createDb, type Db } from './client';
import * as s from './schema';
import { wibDate } from '../common/time';

export type TundaInput = {
  perusahaan: string;
  cabang: string;
  /** YYYY-MM-DD (WIB, termasuk); null = hapus penundaan. */
  sampai: string | null;
  terapkan: boolean;
};

export type TundaHasil = {
  perusahaan: string;
  gelombang: string;
  cabang: string;
  sampai: string | null;
  diterapkan: boolean;
  peserta: { kode: string; nama: string; status: string; sebelumnya: string | null }[];
};

const TANGGAL = /^\d{4}-\d{2}-\d{2}$/;

export async function tundaPengingat(db: Db, input: TundaInput, now = new Date()): Promise<TundaHasil> {
  const cabang = input.cabang.trim();
  if (!cabang) throw new Error('Isi --cabang, contoh --cabang Factory.');
  if (input.sampai !== null) {
    if (!TANGGAL.test(input.sampai) || isNaN(new Date(`${input.sampai}T00:00:00Z`).getTime()))
      throw new Error(`Tanggal --sampai tidak valid: ${input.sampai}. Pakai YYYY-MM-DD, contoh 2027-01-10.`);
    if (input.sampai < wibDate(now)) throw new Error(`Tanggal --sampai ${input.sampai} sudah lewat.`);
  }
  const [co] = await db.select().from(s.companies).where(eq(s.companies.slug, input.perusahaan.trim().toLowerCase())).limit(1);
  if (!co) throw new Error(`Perusahaan dengan kode "${input.perusahaan}" tidak ditemukan.`);
  const aktif = await db
    .select()
    .from(s.waves)
    .where(and(eq(s.waves.companyId, co.id), inArray(s.waves.status, ['scheduled', 'running'])));
  if (aktif.length !== 1) throw new Error(`${co.name} harus punya tepat 1 pengumpulan terjadwal/berjalan (ada ${aktif.length}).`);
  const w = aktif[0];

  const rows = await db
    .select({ id: s.respondents.id, kode: s.employees.code, nama: s.employees.name, status: s.respondents.status, sebelumnya: s.respondents.remindersPausedUntil })
    .from(s.respondents)
    .innerJoin(s.employees, eq(s.employees.id, s.respondents.employeeId))
    .where(and(eq(s.respondents.waveId, w.id), eq(s.respondents.companyId, co.id), sql`lower(trim(${s.employees.branch})) = ${cabang.toLowerCase()}`))
    .orderBy(asc(s.employees.name));
  if (!rows.length) throw new Error(`Tidak ada peserta dengan cabang "${cabang}" di ${co.name}.`);

  if (input.terapkan) {
    await db.transaction(async (tx) => {
      const t = tx as unknown as Db;
      await t
        .update(s.respondents)
        .set({ remindersPausedUntil: input.sampai })
        .where(and(eq(s.respondents.companyId, co.id), inArray(s.respondents.id, rows.map((r) => r.id))));
      await t.insert(s.auditLogs).values({
        companyId: co.id,
        actorUserId: null,
        actorLabel: 'Operator platform (perintah)',
        action: 'tunda_pengingat_otomatis',
        objectType: 'wave',
        objectId: w.id,
        newValue: { cabang, sampai: input.sampai, jumlahPeserta: rows.length },
      });
    });
  }
  return {
    perusahaan: co.name,
    gelombang: w.name,
    cabang,
    sampai: input.sampai,
    diterapkan: input.terapkan,
    peserta: rows.map(({ kode, nama, status, sebelumnya }) => ({ kode, nama, status, sebelumnya })),
  };
}

function arg(nama: string): string | undefined {
  const i = process.argv.indexOf(`--${nama}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const perusahaan = arg('perusahaan');
  const cabang = arg('cabang');
  const hapus = process.argv.includes('--hapus');
  const sampai = hapus ? null : arg('sampai');
  if (!perusahaan || !cabang || (!hapus && !sampai)) {
    console.error('Wajib: --perusahaan <kode> --cabang <nama cabang> (--sampai YYYY-MM-DD | --hapus) [--terapkan]');
    process.exit(2);
  }
  const terapkan = process.argv.includes('--terapkan');
  const h = await createDb();
  try {
    const r = await tundaPengingat(h.db, { perusahaan, cabang, sampai: sampai ?? null, terapkan });
    console.log(`\n${r.perusahaan} · ${r.gelombang} · cabang ${r.cabang} · ${r.peserta.length} peserta · database ${h.kind === 'pg' ? 'PostgreSQL' : 'PGlite lokal'}`);
    console.table(r.peserta);
    const aksi = r.sampai ? `pengingat otomatis ditunda sampai ${r.sampai} (termasuk); mulai hari berikutnya ikut lagi` : 'penundaan dihapus; ikut jadwal pengingat biasa';
    console.log(r.diterapkan ? `DITERAPKAN: ${aksi}.` : `Belum diterapkan (pratinjau): ${aksi}. Tambahkan --terapkan untuk menyimpan.`);
  } finally {
    await h.close();
  }
}

if (require.main === module)
  main().catch((e) => {
    console.error(`Gagal: ${(e as Error).message}`);
    process.exit(1);
  });
