export type Role = 'company_admin' | 'unit_head' | 'analyst' | 'hr_manager' | 'operator';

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
