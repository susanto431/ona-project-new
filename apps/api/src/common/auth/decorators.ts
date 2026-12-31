import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Role } from './context';

export const ACCESS_KEY = 'ona_access';
export type Access =
  | { type: 'public' }
  | { type: 'user'; roles: Role[] | 'any'; needCompany: boolean; optional?: boolean }
  | { type: 'respondent' }
  | { type: 'platform' }
  | { type: 'cron' };

/** Tanpa masuk (halaman masuk, tautan pribadi, kesehatan). */
export const Public = () => SetMetadata(ACCESS_KEY, { type: 'public' } satisfies Access);
/** Pengguna platform dengan salah satu peran aktif ini di perusahaan aktif. */
export const Roles = (...roles: Role[]) => SetMetadata(ACCESS_KEY, { type: 'user', roles, needCompany: true } satisfies Access);
/** Pengguna yang sudah masuk, apa pun perannya (mis. /auth/me, pilih perusahaan). */
export const AnyUser = () => SetMetadata(ACCESS_KEY, { type: 'user', roles: 'any', needCompany: false } satisfies Access);
/** Seperti AnyUser, tetapi tanpa sesi tetap lolos (ctx = undefined). Untuk /auth/me agar halaman masuk tidak memicu 401. */
export const OptionalUser = () => SetMetadata(ACCESS_KEY, { type: 'user', roles: 'any', needCompany: false, optional: true } satisfies Access);
/**
 * Admin platform (tim HCC) dalam mode platform: baris platform_admins aktif (diperiksa ulang setiap permintaan),
 * verifikasi dua langkah lolos, syarat disetujui, dan sesi sudah memilih "Admin platform". Tidak pernah membuka data perusahaan.
 */
export const PlatformOnly = () => SetMetadata(ACCESS_KEY, { type: 'platform' } satisfies Access);
/** Responden dengan sesi dari tautan pribadi atau akun responden. */
export const RespondentOnly = () => SetMetadata(ACCESS_KEY, { type: 'respondent' } satisfies Access);
/** Dipanggil Vercel Cron dengan header Authorization: Bearer CRON_SECRET. */
export const CronOnly = () => SetMetadata(ACCESS_KEY, { type: 'cron' } satisfies Access);

export const VERIFIKASI_BARU_KEY = 'ona_verifikasi_baru';
/**
 * G2 · US-69 (keputusan PO 29 Des 2026): endpoint yang membuka data dengan identitas peserta (E4 peta bernama, E10,
 * unduhan/ekspor berisi identitas, berkas triangulasi berisi identitas). Selain @Roles, sesi wajib punya kode email benar
 * yang belum lewat 60 menit tanpa dipakai; setiap permintaan yang lolos menggeser jendela 60 menit.
 * Bila tidak lolos → 403 { code: 'perlu_verifikasi_ulang' }; UI meminta kode lewat /api/auth/verifikasi-ulang/kirim lalu /cek.
 * Pakai bersama @Roles('analyst', 'hr_manager'), contoh:
 *   @Roles('hr_manager') @PerluVerifikasiBaru() @Get('data-bernama') …
 */
export const PerluVerifikasiBaru = () => SetMetadata(VERIFIKASI_BARU_KEY, true);

/** Ambil konteks sesi dari request. */
export const CurrentCtx = createParamDecorator((_: unknown, ec: ExecutionContext) => ec.switchToHttp().getRequest().ona);
