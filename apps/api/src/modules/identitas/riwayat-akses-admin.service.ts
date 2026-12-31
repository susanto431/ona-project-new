import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { DB, type Db } from '../../common/db.module';
import {
  accessApprovals, accessRequests, analysisRuns, auditLogs, employees, identityAccessEvents, identityAccessSessions, respondents, resultVersions, userRoles, users,
} from '../../db/schema';
import { MFA_ROLES, ROLE_LABEL as ROLE_LABEL_UMUM, type Role, type UserCtx } from '../../common/auth/context';
import { WaveService } from '../../common/wave.service';
import { AuditService } from '../../common/audit.service';
import { PERAN_AKSES } from '../../common/perubahan-akses.service';
import { WIB_OFFSET_MS, wibDate, wibAt } from '../../common/time';

/** Sebutan peran di E12 mengikuti istilah G2: "Kepala divisi", bukan "Kepala unit". */
const ROLE_LABEL: Record<Role, string> = { ...ROLE_LABEL_UMUM, unit_head: 'Kepala divisi' };

export const KATEGORI = ['buka', 'tindak_lanjut', 'simpan_catatan', 'unduh', 'ekspor', 'perubahan_akses', 'sistem'] as const;
export type Kategori = (typeof KATEGORI)[number];
export const KATEGORI_LABEL: Record<Kategori, string> = {
  buka: 'Membuka data dengan identitas peserta',
  // Keputusan PO 31 Des: kepala divisi membuka tindak lanjut anggota tim (sekali sehari per orang) dan menyimpan catatan punya jenis sendiri.
  tindak_lanjut: 'Membuka tindak lanjut individu',
  simpan_catatan: 'Menyimpan catatan',
  unduh: 'Mengunduh',
  ekspor: 'Mengekspor',
  perubahan_akses: 'Perubahan akses',
  sistem: 'Sistem',
};
export const PERIODE = ['gelombang', '7hari', 'hari'] as const;
export type Periode = (typeof PERIODE)[number];
export type Filter = { periode: Periode; orang: string; jenis: Kategori | ''; q: string };

export type Baris = {
  id: string;
  waktu: Date;
  /** Kejadian yang berlangsung dalam rentang (keputusan peserta): waktu mulai. */
  waktuMulai: Date | null;
  siapa: string;
  /** Nilai filter Orang: 'u:<userId>' | 'peserta' | 'sistem'. */
  orang: string;
  peran: string;
  kategori: Kategori;
  kejadian: string;
  lingkup: string;
  alasan: string;
  rincian: { k: string; v: string }[];
};

const TUJUAN: Record<string, string> = {
  mentoring: 'Mentoring', suksesi: 'Suksesi', pemerataan_beban: 'Pemerataan beban', validasi_temuan: 'Validasi temuan',
  pemeriksaan_uji: 'Pemeriksaan uji', wawancara: 'Wawancara', lainnya: 'Lainnya',
};
const KIND_KE_KATEGORI: Record<string, Kategori> = {
  buka: 'buka', buka_berkas: 'buka', buka_catatan: 'buka', buka_tindak_lanjut: 'tindak_lanjut', simpan_catatan: 'simpan_catatan', unduh: 'unduh', ekspor: 'ekspor', sistem: 'sistem',
};
const LEMBAR: Record<string, string> = { responden: 'Responden', ikatan: 'Ikatan per jaringan', alasan: 'Alasan tidak ikut (tanpa nama)', panduan: 'Panduan kolom' };
const PEMICU: Record<string, string> = {
  tutup: 'Otomatis setelah pengumpulan ditutup', jalankan_ulang: 'Dijalankan ulang tim analis', parameter: 'Parameter analisis diubah', manual: 'Dijalankan tim analis',
};

/** "09.59" (WIB) */
const jam = (d: Date) => new Date(d.getTime() + WIB_OFFSET_MS).toISOString().slice(11, 16).replace(':', '.');
const HARI_MS = 86400_000;

/**
 * E12 · Riwayat akses data dengan identitas peserta (hanya admin perusahaan). Menggabungkan:
 * identity_access_events (E4/E10/E13/E14), unduh data mentah (audit_logs G1), perubahan akses (US-64, hanya jumlah),
 * dan hitungan sistem (analysis_runs). Tidak pernah memuat isi data: nama peserta, jawaban, catatan, atau berkas.
 */
@Injectable()
export class RiwayatAksesAdminService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly waves: WaveService,
    private readonly audit: AuditService,
  ) {}

  private async semua(companyId: string): Promise<Baris[]> {
    const out: Baris[] = [];

    // a. Kejadian yang ditulis RiwayatAksesService.
    const ev = await this.db
      .select({ e: identityAccessEvents, nama: users.name, s: identityAccessSessions })
      .from(identityAccessEvents)
      .leftJoin(users, eq(users.id, identityAccessEvents.userId))
      .leftJoin(identityAccessSessions, eq(identityAccessSessions.id, identityAccessEvents.accessSessionId))
      .where(eq(identityAccessEvents.companyId, companyId));
    for (const { e, nama, s } of ev) {
      const d = (e.detail ?? {}) as { kejadian?: string; kodePada?: string | null; perangkat?: string | null; rincian?: Record<string, string> };
      const kategori = KIND_KE_KATEGORI[e.kind] ?? 'buka';
      const sistem = kategori === 'sistem' || !e.userId;
      const siapa = sistem ? 'Sistem' : nama ?? e.actorLabel ?? 'Pengguna';
      const rincian: { k: string; v: string }[] = [];
      if (s && e.kind === 'buka') rincian.push({ k: 'Tujuan', v: TUJUAN[s.purpose] ?? s.purpose });
      if (!sistem) rincian.push({ k: 'Verifikasi', v: d.kodePada ? `Kode email 6 angka (${jam(new Date(d.kodePada))})` : 'Kode email 6 angka' });
      if (d.perangkat) rincian.push({ k: 'Perangkat', v: d.perangkat });
      for (const [k, v] of Object.entries(d.rincian ?? {})) rincian.push({ k, v });
      if (s && e.kind === 'buka') {
        const depan = siapa.split(' ')[0];
        rincian.push({
          k: 'Sesi',
          v: !s.endedAt ? `Dibuka ${jam(s.openedAt)} · masih aktif` : `${jam(s.openedAt)}–${jam(s.endedAt)} · ${s.endKind === 'otomatis' ? 'berakhir otomatis' : `diakhiri ${depan}`}`,
        });
      }
      if (e.watermark && !rincian.some((r) => r.k === 'Berkas')) rincian.push({ k: 'Watermark', v: e.watermark });
      out.push({
        id: `e:${e.id}`, waktu: e.createdAt, waktuMulai: null, siapa, orang: sistem ? 'sistem' : `u:${e.userId}`,
        peran: sistem || !e.role ? '—' : ROLE_LABEL[e.role], kategori, kejadian: d.kejadian ?? KATEGORI_LABEL[kategori],
        lingkup: e.scopeLabel ?? '—', alasan: e.reason?.trim() || '—', rincian,
      });
    }

    // b. Unduh data mentah (Gelombang 1, US-65): dicatat di riwayat perubahan, tanpa alasan.
    const dm = await this.db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.companyId, companyId), eq(auditLogs.action, 'unduh_data_mentah')));
    const peranPengguna = await this.peranMfa(companyId, dm.map((r) => r.actorUserId).filter((x): x is string => !!x));
    for (const r of dm) {
      const v = (r.newValue ?? {}) as { format?: string; lembar?: string };
      const csv = v.format === 'csv';
      const peran = r.actorUserId ? peranPengguna.get(r.actorUserId) : undefined;
      out.push({
        id: `a:${r.id}`, waktu: r.createdAt, waktuMulai: null, siapa: r.actorLabel ?? 'Pengguna', orang: r.actorUserId ? `u:${r.actorUserId}` : 'sistem',
        peran: peran ? ROLE_LABEL[peran] : '—', kategori: 'unduh',
        kejadian: csv ? `Mengunduh data mentah (.csv, lembar ${LEMBAR[v.lembar ?? ''] ?? v.lembar ?? ''})` : 'Mengunduh data mentah (.xlsx)',
        lingkup: peran === 'hr_manager' ? 'Seluruh perusahaan · hanya peserta yang menyetujui' : 'Seluruh perusahaan', alasan: '—',
        rincian: [
          { k: 'Verifikasi', v: 'Kode email 6 angka · izin unduh 10 menit' },
          { k: 'Berkas', v: csv ? `.csv · lembar ${LEMBAR[v.lembar ?? ''] ?? v.lembar ?? ''}` : '.xlsx · lembar Responden, Ikatan per jaringan, Alasan tidak ikut (tanpa nama), Panduan kolom' },
        ],
      });
    }

    // c + d. Perubahan akses (US-64): pengajuan admin dan keputusan peserta (hanya jumlah, tanpa identitas).
    const reqs = await this.db
      .select({ r: accessRequests, oleh: users.name })
      .from(accessRequests)
      .leftJoin(users, eq(users.id, accessRequests.createdBy))
      .where(eq(accessRequests.companyId, companyId));
    for (const { r, oleh } of reqs) {
      const peranLabel = PERAN_AKSES[r.role] ?? ROLE_LABEL[r.role];
      const st = await this.statusPersetujuan(r.id);
      const baru = await this.pemegangPeran(r.userRoleId);
      out.push({
        id: `r:${r.id}`, waktu: r.createdAt, waktuMulai: null, siapa: oleh ?? 'Admin perusahaan', orang: r.createdBy ? `u:${r.createdBy}` : 'sistem',
        peran: ROLE_LABEL.company_admin, kategori: 'perubahan_akses', kejadian: `Mengajukan perubahan akses (${peranLabel} pertama)`,
        lingkup: `${st.terdampak} peserta terdampak`, alasan: r.reason,
        rincian: [
          ...(baru ? [{ k: `${peranLabel} baru`, v: baru.kode ? `${baru.nama} (${baru.kode})` : baru.nama }] : []),
          { k: 'Verifikasi', v: 'Kata sandi' },
          { k: 'Pemberitahuan', v: `Email permintaan persetujuan ke ${st.terdampak} peserta` },
        ],
      });
      if (st.terakhir) {
        out.push({
          id: `p:${r.id}`, waktu: st.terakhir, waktuMulai: r.createdAt, siapa: 'Peserta (tanpa identitas)', orang: 'peserta', peran: '—', kategori: 'perubahan_akses',
          kejadian: `Keputusan persetujuan: ${st.setuju} setuju, ${st.tolak} tidak setuju`, lingkup: `${st.terdampak} peserta terdampak · ${st.belum} belum menjawab`, alasan: '—',
          rincian: [
            { k: 'Identitas', v: 'Tidak ditampilkan; hanya jumlah' },
            { k: 'Belum menjawab', v: `${st.belum} · dianggap tidak setuju` },
            { k: 'Catatan', v: 'Peserta bisa mengubah jawaban kapan saja; jumlah diperbarui' },
          ],
        });
      }
    }

    // e. Sistem: uji kualitas dan metrik yang membaca semua jawaban.
    const runs = await this.db
      .select()
      .from(analysisRuns)
      .where(and(eq(analysisRuns.companyId, companyId), eq(analysisRuns.status, 'selesai'), isNotNull(analysisRuns.finishedAt)));
    for (const r of runs) {
      const c = (r.counts ?? {}) as { selesai?: number; sebagian?: number };
      out.push({
        id: `s:${r.id}`, waktu: r.finishedAt!, waktuMulai: null, siapa: 'Sistem', orang: 'sistem', peran: '—', kategori: 'sistem',
        kejadian: 'Uji kualitas dan metrik dijalankan',
        lingkup: typeof c.selesai === 'number' ? `Semua jawaban (${c.selesai} selesai, ${c.sebagian ?? 0} sebagian)` : 'Semua jawaban', alasan: '—',
        rincian: [{ k: 'Pemicu', v: PEMICU[r.trigger] ?? r.trigger }],
      });
    }

    out.sort((a, b) => b.waktu.getTime() - a.waktu.getTime());
    return out;
  }

  /** Peran yang membuka data dengan identitas (tim analis / HR manager) milik pengguna di perusahaan ini. */
  private async peranMfa(companyId: string, userIds: string[]) {
    const m = new Map<string, Role>();
    if (!userIds.length) return m;
    const rows = await this.db
      .select({ u: userRoles.userId, r: userRoles.role })
      .from(userRoles)
      .where(and(eq(userRoles.companyId, companyId), inArray(userRoles.userId, [...new Set(userIds)])));
    for (const x of rows) if (MFA_ROLES.includes(x.r) && !m.has(x.u)) m.set(x.u, x.r);
    return m;
  }

  private async pemegangPeran(userRoleId: string | null) {
    if (!userRoleId) return null;
    const [x] = await this.db
      .select({ nama: users.name, kode: employees.code, jabatan: employees.position, cabang: employees.branch })
      .from(userRoles)
      .innerJoin(users, eq(users.id, userRoles.userId))
      .leftJoin(employees, eq(employees.id, userRoles.employeeId))
      .where(eq(userRoles.id, userRoleId))
      .limit(1);
    return x ?? null;
  }

  private async statusPersetujuan(requestId: string) {
    const rows = await this.db
      .select({ d: accessApprovals.decision, at: accessApprovals.decidedAt, st: respondents.status })
      .from(accessApprovals)
      .innerJoin(respondents, eq(respondents.id, accessApprovals.respondentId))
      .where(eq(accessApprovals.requestId, requestId));
    const setuju = rows.filter((r) => r.d === 'setuju').length;
    const tolak = rows.filter((r) => r.d === 'tolak').length;
    const waktu = rows.map((r) => r.at?.getTime() ?? 0).filter(Boolean);
    return {
      terdampak: rows.length, setuju, tolak, belum: rows.length - setuju - tolak,
      selesai: rows.filter((r) => r.st === 'complete').length, sebagian: rows.filter((r) => r.st === 'partial').length,
      terakhir: waktu.length ? new Date(Math.max(...waktu)) : null,
    };
  }

  private batas(p: Periode, sejak: Date | null, now: Date) {
    if (p === '7hari') return new Date(now.getTime() - 7 * HARI_MS);
    if (p === 'hari') return wibAt(wibDate(now), '00:00');
    return sejak;
  }

  private cocok(b: Baris, f: Filter, mulai: Date | null) {
    if (mulai && b.waktu < mulai) return false;
    if (f.orang && b.orang !== f.orang) return false;
    if (f.jenis && b.kategori !== f.jenis) return false;
    const q = f.q.trim().toLowerCase();
    if (q && !`${b.kejadian} ${b.lingkup} ${b.alasan} ${b.siapa}`.toLowerCase().includes(q)) return false;
    return true;
  }

  async daftar(ctx: UserCtx, f: Filter) {
    const companyId = ctx.companyId!;
    const now = new Date();
    // Gelombang ukur ulang yang belum dibuka (E15) belum punya kejadian: tetap tampilkan gelombang tertutup terbaru,
    // supaya riwayat akses data dengan identitas tidak hilang dari layar setelah ukur ulang dijadwalkan.
    const kini = await this.waves.current(companyId).catch(() => null);
    const wave = kini && (kini.startsAt ?? kini.createdAt) > now ? await this.waves.untukAnalisis(companyId).catch(() => kini) : kini;
    const sejak = wave ? (wave.startsAt ?? wave.createdAt) : null;
    const semua = await this.semua(companyId);
    const gelombang = semua.filter((b) => !sejak || b.waktu >= sejak);
    const items = semua.filter((b) => this.cocok(b, f, this.batas(f.periode, sejak, now)));

    // Ringkasan 7 hari terakhir (tidak ikut filter).
    const tujuhHari = new Date(now.getTime() - 7 * HARI_MS);
    const per = (rows: Baris[]) => {
      const m = new Map<string, { nama: string; jumlah: number; waktu: Date[] }>();
      for (const b of [...rows].reverse()) {
        const x = m.get(b.orang) ?? { nama: b.siapa, jumlah: 0, waktu: [] };
        x.jumlah++;
        x.waktu.push(b.waktu);
        m.set(b.orang, x);
      }
      return [...m.values()];
    };
    const buka7 = gelombang.filter((b) => b.kategori === 'buka' && b.orang !== 'sistem' && b.waktu >= tujuhHari);
    const bukaGel = gelombang.filter((b) => b.kategori === 'buka' && b.orang !== 'sistem');
    const ekspor7 = gelombang.filter((b) => b.kategori === 'ekspor' && b.waktu >= tujuhHari);
    const unduhGel = gelombang.filter((b) => b.kategori === 'unduh');
    const eksporTerakhir = ekspor7[0] ? { nama: ekspor7[0].siapa, waktu: ekspor7[0].waktu, lingkup: ekspor7[0].lingkup } : null;

    // Persetujuan akses (US-64): permintaan terbaru di gelombang ini.
    let persetujuan = null as null | Record<string, unknown>;
    if (wave) {
      const [req] = await this.db
        .select({ r: accessRequests, oleh: users.name })
        .from(accessRequests)
        .leftJoin(users, eq(users.id, accessRequests.createdBy))
        .where(and(eq(accessRequests.companyId, companyId), eq(accessRequests.waveId, wave.id)))
        .orderBy(desc(accessRequests.createdAt))
        .limit(1);
      if (req) {
        const st = await this.statusPersetujuan(req.r.id);
        const [tidakIkut] = await this.db
          .select({ n: sql<number>`count(*)::int` })
          .from(respondents)
          .where(and(eq(respondents.companyId, companyId), eq(respondents.waveId, wave.id), eq(respondents.status, 'declined')));
        persetujuan = {
          peran: PERAN_AKSES[req.r.role] ?? ROLE_LABEL[req.r.role], diajukanOleh: req.oleh ?? 'Admin perusahaan', diajukanPada: req.r.createdAt, alasan: req.r.reason,
          pemegang: await this.pemegangPeran(req.r.userRoleId), ...st, tidakIkut: tidakIkut?.n ?? 0,
        };
      }
    }

    const [versi] = wave
      ? await this.db
          .select({ nomor: resultVersions.version, terbit: resultVersions.publishedAt })
          .from(resultVersions)
          .where(and(eq(resultVersions.companyId, companyId), eq(resultVersions.waveId, wave.id), eq(resultVersions.status, 'terbit')))
          .orderBy(desc(resultVersions.publishedAt))
          .limit(1)
      : [];

    const pengguna = new Map<string, string>();
    for (const b of gelombang) if (b.orang.startsWith('u:')) pengguna.set(b.orang, b.siapa);
    const orangPilihan = [
      ...[...pengguna.entries()].sort((a, b) => a[1].localeCompare(b[1], 'id')).map(([value, label]) => ({ value, label })),
      { value: 'peserta', label: 'Peserta (tanpa identitas)' },
      { value: 'sistem', label: 'Sistem' },
    ];

    return {
      sekarang: now,
      gelombang: wave ? { nama: wave.name, sejak } : null,
      versi: versi ?? null,
      ringkasan: {
        buka7: { jumlah: buka7.length, orang: per(buka7) },
        bukaGelombang: { jumlah: bukaGel.length, orang: per(bukaGel) },
        ekspor7: { jumlah: ekspor7.length, terakhir: eksporTerakhir },
        unduhGelombang: { jumlah: unduhGel.length, orang: per(unduhGel) },
      },
      persetujuan,
      orangPilihan,
      jenisPilihan: KATEGORI.map((value) => ({ value, label: KATEGORI_LABEL[value] })),
      total: gelombang.length,
      items: items.map((b) => ({ ...b, kategoriLabel: KATEGORI_LABEL[b.kategori] })),
    };
  }

  /** Unduh riwayat (.csv) sesuai filter; unduhan ini tercatat di riwayat perubahan. */
  async csv(ctx: UserCtx, f: Filter) {
    const d = await this.daftar(ctx, f);
    const fmtWaktu = (x: Date) => `${wibDate(x)} ${jam(x)}`;
    const esc = (v: unknown) => {
      const s = String(v ?? '');
      // Cegah formula injection di Excel.
      const aman = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return /[",\r\n;]/.test(aman) ? `"${aman.replace(/"/g, '""')}"` : aman;
    };
    const header = ['Waktu (WIB)', 'Siapa', 'Peran', 'Jenis kejadian', 'Kejadian', 'Lingkup', 'Alasan', 'Rincian'];
    const rows = d.items.map((b) => [
      b.waktuMulai ? `${fmtWaktu(b.waktuMulai)} – ${fmtWaktu(b.waktu)}` : fmtWaktu(b.waktu),
      b.siapa, b.peran, b.kategoriLabel, b.kejadian, b.lingkup, b.alasan, b.rincian.map((r) => `${r.k}: ${r.v}`).join(' · '),
    ]);
    const body = [header, ...rows].map((r) => r.map(esc).join(',')).join('\r\n');
    await this.audit.log(ctx, 'unduh_riwayat_akses', { type: 'company', id: ctx.companyId!, new: { jumlah: rows.length, periode: f.periode, jenis: f.jenis || undefined, cari: f.q || undefined } });
    return { buffer: Buffer.from(`﻿${body}\r\n`, 'utf8'), fileName: `riwayat-akses-${wibDate(new Date())}.csv`, jumlah: rows.length };
  }
}
