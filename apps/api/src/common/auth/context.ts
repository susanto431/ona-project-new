/**
 * Semua peran platform (satu sumber untuk Zod dan label). Harus sama dengan enum `role` di schema.ts.
 * `management` = Manajemen perusahaan (G2): pembaca hasil agregat tanpa nama (E7, E9, E14, E15), tanpa verifikasi dua langkah.
 */
export const ROLES = ['company_admin', 'unit_head', 'analyst', 'hr_manager', 'operator', 'management'] as const;
export type Role = (typeof ROLES)[number];

/** Label peran untuk pengguna (Bahasa Indonesia). */
export const ROLE_LABEL: Record<Role, string> = {
  company_admin: 'Admin perusahaan',
  unit_head: 'Kepala divisi',
  analyst: 'Tim analis',
  hr_manager: 'HR manager',
  operator: 'Operator platform',
  management: 'Manajemen perusahaan',
};

/** Peran yang membuka data dengan identitas peserta → wajib verifikasi dua langkah (kanon §7). */
export const MFA_ROLES: Role[] = ['analyst', 'hr_manager'];

export type UserCtx = {
  kind: 'user';
  sessionId: string;
  userId: string;
  userName: string;
  email: string;
  companyId: string | null;
  role: Role | null;
  unitId: string | null;
  employeeId: string | null;
  mfaPassed: boolean;
  /** Sesi sedang bertindak sebagai admin platform (tanpa perusahaan aktif). */
  platformMode?: boolean;
  ip: string | null;
};

export type RespondentCtx = {
  kind: 'respondent';
  sessionId: string;
  respondentId: string;
  companyId: string;
  waveId: string;
  employeeId: string;
  accessTokenId: string | null;
  ip: string | null;
};

export type Ctx = UserCtx | RespondentCtx;
