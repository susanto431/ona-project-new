/**
 * Skema database ONA MVP (PostgreSQL · NeonDB / PGlite untuk tes).
 * Aturan:
 * - Setiap tabel bisnis membawa company_id (tenant per baris). Query SELALU difilter company_id dari sesi.
 * - Isi jawaban (picks, answer_items) hanya boleh dibaca oleh responden pemiliknya di MVP.
 * - audit_logs append-only: tidak ada endpoint ubah/hapus.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const ts = (name: string) => timestamp(name, { withTimezone: true });

export const roleEnum = pgEnum('role', ['company_admin', 'unit_head', 'analyst', 'hr_manager', 'operator']);
export const unitKindEnum = pgEnum('unit_kind', ['division', 'department']);
export const waveStatusEnum = pgEnum('wave_status', ['draft', 'scheduled', 'running', 'closed', 'cancelled']);
export const channelEnum = pgEnum('channel', ['email', 'whatsapp', 'account']);
export const respondentStatusEnum = pgEnum('respondent_status', ['not_started', 'partial', 'complete', 'declined']);
export const answerStatusEnum = pgEnum('answer_status', ['unanswered', 'none', 'picked']);
export const exclusionReasonEnum = pgEnum('exclusion_reason', ['long_leave', 'leaving', 'new_joiner', 'other']);
export const dispatchKindEnum = pgEnum('dispatch_kind', ['invitation', 'reminder', 'reissue']);
export const dispatchModeEnum = pgEnum('dispatch_mode', ['auto', 'manual']);
export const dispatchStatusEnum = pgEnum('dispatch_status', ['queued', 'sent', 'marked_sent', 'email_failed']);
export const patternKindEnum = pgEnum('pattern_kind', ['limit_reached', 'many_none']);
export const notMeStatusEnum = pgEnum('not_me_status', ['pending', 'sent', 'cancelled']);
export const dataRequestKindEnum = pgEnum('data_request_kind', ['copy', 'withdraw']);

export const companies = pgTable('companies', {
  id: id(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  unitHeadTitle: text('unit_head_title').notNull().default('Kepala divisi'),
  createdAt: createdAt(),
});

export const users = pgTable('users', {
  id: id(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  mustChangePassword: boolean('must_change_password').notNull().default(false),
  totpSecret: text('totp_secret'),
  totpEnabledAt: ts('totp_enabled_at'),
  backupCodeHashes: jsonb('backup_code_hashes').$type<string[]>(),
  termsAcceptedVersion: text('terms_accepted_version'),
  termsAcceptedAt: ts('terms_accepted_at'),
  dataProcessingAcceptedAt: ts('data_processing_accepted_at'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: createdAt(),
});

export const units = pgTable(
  'units',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    name: text('name').notNull(),
    kind: unitKindEnum('kind').notNull(),
    parentId: uuid('parent_id'),
    headEmployeeId: uuid('head_employee_id'),
    createdAt: createdAt(),
  },
  (t) => [index('units_company_idx').on(t.companyId)],
);

export const employees = pgTable(
  'employees',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    alias: text('alias'),
    position: text('position').notNull(),
    level: text('level'),
    divisionId: uuid('division_id').references(() => units.id),
    departmentId: uuid('department_id').references(() => units.id),
    branch: text('branch'),
    /** Section (bagian di bawah departemen), opsional, teks bebas dari templat. */
    section: text('section'),
    email: text('email'),
    whatsapp: text('whatsapp'),
    joinedAt: date('joined_at'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('employees_company_code_uq').on(t.companyId, t.code), index('employees_company_idx').on(t.companyId)],
);

export const userRoles = pgTable(
  'user_roles',
  {
    id: id(),
    userId: uuid('user_id').notNull().references(() => users.id),
    companyId: uuid('company_id').references(() => companies.id),
    role: roleEnum('role').notNull(),
    unitId: uuid('unit_id').references(() => units.id),
    employeeId: uuid('employee_id').references(() => employees.id),
    isPartner: boolean('is_partner').notNull().default(false),
    expiresAt: ts('expires_at'),
    invitedAt: ts('invited_at'),
    acceptedAt: ts('accepted_at'),
    deactivatedAt: ts('deactivated_at'),
    createdBy: uuid('created_by'),
    /** Email undangan terakhir gagal terkirim (MVP-D1); dikosongkan saat kiriman berikutnya berhasil. */
    inviteFailedAt: ts('invite_failed_at'),
    /** Ganti admin (MVP-D1): peran lama yang dicabut setelah pemegang peran ini menerima undangan. */
    replacesRoleId: uuid('replaces_role_id'),
    createdAt: createdAt(),
  },
  (t) => [index('user_roles_user_idx').on(t.userId), index('user_roles_company_idx').on(t.companyId)],
);

export const waves = pgTable(
  'waves',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    name: text('name').notNull(),
    status: waveStatusEnum('status').notNull().default('draft'),
    startsAt: ts('starts_at'),
    endsAt: ts('ends_at'),
    reminderDays: jsonb('reminder_days').$type<number[]>().notNull().default(sql`'[1,2,3,4,5]'::jsonb`),
    reminderTime: text('reminder_time').notNull().default('09:00'),
    remindersEnabled: boolean('reminders_enabled').notNull().default(true),
    thresholdTotal: integer('threshold_total').notNull().default(80),
    thresholdUnit: integer('threshold_unit').notNull().default(70),
    networkLimit: integer('network_limit').notNull().default(8),
    pickLimit: integer('pick_limit').notNull().default(10),
    defaultChannel: channelEnum('default_channel').notNull().default('email'),
    scheduleSavedAt: ts('schedule_saved_at'),
    scheduledBy: uuid('scheduled_by'),
    scheduledAt: ts('scheduled_at'),
    closedAt: ts('closed_at'),
    closedBy: uuid('closed_by'),
    closeNote: text('close_note'),
    cancelledAt: ts('cancelled_at'),
    lastReminderRunAt: ts('last_reminder_run_at'),
    /** Kalimat pengantar (A4 langkah 3): kosong = teks bawaan. Teks polos, tanpa tautan. */
    inviteIntro: text('invite_intro'),
    reminderIntro: text('reminder_intro'),
    surveyIntro: text('survey_intro'),
    signerName: text('signer_name'),
    signerTitle: text('signer_title'),
    createdAt: createdAt(),
  },
  (t) => [index('waves_company_idx').on(t.companyId)],
);

export const waveExclusions = pgTable(
  'wave_exclusions',
  {
    waveId: uuid('wave_id').notNull().references(() => waves.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    employeeId: uuid('employee_id').notNull().references(() => employees.id),
    reason: exclusionReasonEnum('reason').notNull(),
    note: text('note'),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.waveId, t.employeeId] })],
);

/** Gambar data induk saat dijadwalkan (analisis memakai ini, bukan data pegawai yang bisa berubah). */
export const waveEmployeeSnapshots = pgTable(
  'wave_employee_snapshots',
  {
    waveId: uuid('wave_id').notNull().references(() => waves.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    employeeId: uuid('employee_id').notNull().references(() => employees.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    position: text('position').notNull(),
    level: text('level'),
    division: text('division'),
    department: text('department'),
    branch: text('branch'),
    section: text('section'),
    tenureMonths: integer('tenure_months'),
    invited: boolean('invited').notNull(),
  },
  (t) => [primaryKey({ columns: [t.waveId, t.employeeId] })],
);

/**
 * Satu pertanyaan di kuesioner. `aspect` = hal yang diukur pertanyaan itu (US-66).
 * `custom` = berasal dari bank soal perusahaan, bukan pustaka baku.
 */
export type JenisJawaban = 'rekan' | 'ya_tidak' | 'divisi' | 'teks';
/** Pertanyaan lanjutan (A3b): hanya muncul bila pertanyaan Ya/Tidak `code` dijawab `jawab`. Satu tingkat. */
export type Syarat = { code: string; jawab: 'ya' | 'tidak' };
/**
 * A3b (disetujui 28 Des 2026): `kind` jenis jawaban (kosong = pilih rekan), `showIf` syarat muncul,
 * `maxUnits` batas pilih divisi, `paket` asal paket pustaka baku (mis. "hambatan").
 */
export type QuestionItem = {
  code: string;
  network: string;
  networkLabel: string;
  text: string;
  aspect?: string;
  custom?: boolean;
  kind?: JenisJawaban;
  showIf?: Syarat;
  maxUnits?: number;
  paket?: string;
  /** Tidak disimpan: penanda sementara per responden, mis. "pilih divisi" tanpa pilihan untuk responden ini (tidak wajib). */
  opsional?: boolean;
};
/** Catatan koreksi teks setelah kuesioner dikunci (A3b 4b). */
export type KoreksiTeks = {
  code: string;
  lama: string;
  baru: string;
  alasan: string;
  oleh: string;
  peran: string;
  at: string;
  /** Jumlah responden yang sudah menjawab pertanyaan ini sebelum koreksi. */
  jawabanSebelum: number;
};

/**
 * Bank soal per perusahaan (US-66): aspek, jaringan, dan pertanyaan buatan perusahaan.
 * Hanya terlihat oleh perusahaan pemiliknya; bisa dipakai ulang di gelombang berikutnya.
 */
export const questionBank = pgTable(
  'question_bank',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    code: text('code').notNull(),
    network: text('network').notNull(),
    networkLabel: text('network_label').notNull(),
    networkDesc: text('network_desc'),
    aspect: text('aspect').notNull(),
    text: text('text').notNull(),
    /** Kode item pustaka baku bila disalin lalu diubah. */
    basedOn: text('based_on'),
    /** A3b: jenis jawaban (rekan, ya_tidak, divisi, teks) dan batas pilih divisi. */
    kind: text('kind').$type<JenisJawaban>().notNull().default('rekan'),
    maxUnits: integer('max_units'),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('question_bank_company_code_uq').on(t.companyId, t.code)],
);

/**
 * Database global milik pemilik platform (US-66): salinan setiap item baru beserta asal perusahaannya.
 * Hanya untuk arsip dan riset internal; tidak pernah dikirim ke perusahaan mana pun.
 * status: 'arsip' (bawaan) → 'disetujui' oleh tim analis platform (HCC), baru boleh masuk pustaka baku.
 */
export const globalQuestionItems = pgTable('global_question_items', {
  id: id(),
  sourceCompanyId: uuid('source_company_id').notNull().references(() => companies.id),
  sourceItemId: uuid('source_item_id').notNull().references(() => questionBank.id),
  network: text('network').notNull(),
  networkLabel: text('network_label').notNull(),
  aspect: text('aspect').notNull(),
  text: text('text').notNull(),
  status: text('status').notNull().default('arsip'),
  reviewedBy: uuid('reviewed_by'),
  reviewedAt: ts('reviewed_at'),
  createdAt: createdAt(),
});

export const questionnaires = pgTable('questionnaires', {
  id: id(),
  companyId: uuid('company_id').notNull().references(() => companies.id),
  waveId: uuid('wave_id').notNull().references(() => waves.id),
  libraryVersion: text('library_version').notNull().default('1.0'),
  items: jsonb('items').$type<QuestionItem[]>().notNull(),
  consentVersion: text('consent_version').notNull(),
  contentHash: text('content_hash'),
  estimatedMinutes: integer('estimated_minutes').notNull().default(12),
  lockedAt: ts('locked_at'),
  lockedBy: uuid('locked_by'),
  corrections: jsonb('corrections').$type<KoreksiTeks[]>().notNull().default([]),
  createdAt: createdAt(),
});

export const respondents = pgTable(
  'respondents',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    waveId: uuid('wave_id').notNull().references(() => waves.id),
    employeeId: uuid('employee_id').notNull().references(() => employees.id),
    channel: channelEnum('channel').notNull(),
    status: respondentStatusEnum('status').notNull().default('not_started'),
    stepsDone: integer('steps_done').notNull().default(0),
    orderSeed: integer('order_seed').notNull(),
    startedAt: ts('started_at'),
    submittedAt: ts('submitted_at'),
    lastOpenedAt: ts('last_opened_at'),
    accessReissuedAt: ts('access_reissued_at'),
    /** Peserta susulan: ditambahkan admin saat pengumpulan sudah dijadwalkan/berjalan (MVP-C6). Kosong = peserta awal. */
    addedLateAt: ts('added_late_at'),
    /** Pengingat otomatis ditunda sampai tanggal WIB ini (termasuk). Kosong = ikut jadwal pengingat biasa. Diatur operator (platform:tunda-pengingat). */
    remindersPausedUntil: date('reminders_paused_until'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('respondents_wave_employee_uq').on(t.waveId, t.employeeId),
    index('respondents_company_wave_idx').on(t.companyId, t.waveId),
  ],
);

/**
 * Laporan "Saya bukan …" dari pembuka tautan pribadi (MVP-B1d). Email ke admin ditunda 30 menit dan batal bila
 * pemilik tautan lalu menyetujui pemberitahuan, menekan "Tidak ikut", atau mengirim jawaban (pemindai email ikut menekan tombol).
 */
export const notMeReports = pgTable(
  'not_me_reports',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    respondentId: uuid('respondent_id').notNull().references(() => respondents.id),
    status: notMeStatusEnum('status').notNull().default('pending'),
    ip: text('ip'),
    decidedAt: ts('decided_at'),
    cancelReason: text('cancel_reason'),
    createdAt: createdAt(),
  },
  (t) => [index('not_me_reports_status_idx').on(t.status, t.createdAt), index('not_me_reports_respondent_idx').on(t.respondentId)],
);

export const accessTokens = pgTable(
  'access_tokens',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    respondentId: uuid('respondent_id').notNull().references(() => respondents.id),
    tokenHash: text('token_hash').notNull().unique(),
    /** Token terenkripsi (AES-256-GCM, kunci dari SESSION_SECRET) agar email/WhatsApp pengingat memuat tautan yang sama. */
    tokenEnc: text('token_enc').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
    revokedAt: ts('revoked_at'),
  },
  (t) => [index('access_tokens_respondent_idx').on(t.respondentId)],
);

export const respondentAccounts = pgTable('respondent_accounts', {
  respondentId: uuid('respondent_id').primaryKey().references(() => respondents.id),
  companyId: uuid('company_id').notNull().references(() => companies.id),
  username: text('username').notNull(),
  passwordHash: text('password_hash'),
  mustChangePassword: boolean('must_change_password').notNull().default(true),
  initialPasswordExpiresAt: ts('initial_password_expires_at'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('respondent_accounts_company_username_uq').on(t.companyId, t.username)]);

export const consents = pgTable(
  'consents',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    respondentId: uuid('respondent_id').notNull().references(() => respondents.id),
    documentVersion: text('document_version').notNull(),
    textHash: text('text_hash').notNull(),
    agreed: boolean('agreed').notNull(),
    researchOptIn: boolean('research_opt_in').notNull().default(false),
    withdrawnAt: ts('withdrawn_at'),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
  },
  (t) => [index('consents_respondent_idx').on(t.respondentId)],
);

export const answerItems = pgTable(
  'answer_items',
  {
    companyId: uuid('company_id').notNull().references(() => companies.id),
    respondentId: uuid('respondent_id').notNull().references(() => respondents.id),
    itemCode: text('item_code').notNull(),
    status: answerStatusEnum('status').notNull().default('unanswered'),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.respondentId, t.itemCode] })],
);

/**
 * A3b: jawaban selain pilih rekan, satu baris per responden per pertanyaan.
 * ya_tidak → yes_no · divisi → unit_ids (id unit) · teks → text (hanya dibuka tim analis).
 */
export const answerValues = pgTable(
  'answer_values',
  {
    companyId: uuid('company_id').notNull().references(() => companies.id),
    respondentId: uuid('respondent_id').notNull().references(() => respondents.id),
    questionnaireId: uuid('questionnaire_id').notNull().references(() => questionnaires.id),
    itemCode: text('item_code').notNull(),
    yesNo: boolean('yes_no'),
    unitIds: jsonb('unit_ids').$type<string[]>(),
    text: text('text'),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.respondentId, t.itemCode] }), index('answer_values_company_idx').on(t.companyId)],
);

/** Edge list: satu baris = satu pilihan rekan pada satu butir. */
export const picks = pgTable(
  'picks',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    respondentId: uuid('respondent_id').notNull().references(() => respondents.id),
    questionnaireId: uuid('questionnaire_id').notNull().references(() => questionnaires.id),
    itemCode: text('item_code').notNull(),
    peerEmployeeId: uuid('peer_employee_id').notNull().references(() => employees.id),
    shownOrder: integer('shown_order'),
    sessionId: text('session_id'),
    device: text('device'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('picks_resp_item_peer_uq').on(t.respondentId, t.itemCode, t.peerEmployeeId)],
);

export const patternLogs = pgTable('pattern_logs', {
  id: id(),
  companyId: uuid('company_id').notNull().references(() => companies.id),
  respondentId: uuid('respondent_id').notNull().references(() => respondents.id),
  kind: patternKindEnum('kind').notNull(),
  detail: jsonb('detail'),
  confirmedAt: ts('confirmed_at').notNull().defaultNow(),
});

export const dispatches = pgTable(
  'dispatches',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    waveId: uuid('wave_id').notNull().references(() => waves.id),
    respondentId: uuid('respondent_id').notNull().references(() => respondents.id),
    kind: dispatchKindEnum('kind').notNull(),
    channel: channelEnum('channel').notNull(),
    mode: dispatchModeEnum('mode').notNull(),
    status: dispatchStatusEnum('status').notNull(),
    adminNote: text('admin_note'),
    actorUserId: uuid('actor_user_id'),
    createdAt: createdAt(),
    sentAt: ts('sent_at'),
  },
  (t) => [index('dispatches_wave_idx').on(t.waveId), index('dispatches_respondent_idx').on(t.respondentId)],
);

/** Kotak keluar email. Lokal: dibaca di /dev/kotak-surat. Produksi: dikirim adapter SMTP bila dikonfigurasi. */
export const outbox = pgTable('outbox', {
  id: id(),
  companyId: uuid('company_id'),
  to: text('to').notNull(),
  subject: text('subject').notNull(),
  text: text('text').notNull(),
  html: text('html'),
  createdAt: createdAt(),
  sentAt: ts('sent_at'),
});

/**
 * Alasan tidak ikut (US-62): disimpan TANPA tautan ke responden, pegawai, akun, atau sesi, dan tanpa waktu
 * (agar tidak bisa dicocokkan dengan riwayat). Tim analis membaca daftar tanpa nama; admin hanya melihat jumlah.
 */
export const declineReasons = pgTable(
  'decline_reasons',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    waveId: uuid('wave_id').notNull().references(() => waves.id),
    /** 'masa_kerja_singkat' | 'cuti_panjang' | 'lainnya' */
    category: text('category').notNull().default('lainnya'),
    /** Isian bebas: lama masa kerja (masa_kerja_singkat) atau alasan (lainnya); kosong untuk cuti_panjang. */
    reason: text('reason'),
    /** Kode samaran HMAC (bukan id responden): hanya untuk menghapus/mengganti alasan bila orang yang sama berubah pikiran. */
    ref: text('ref'),
  },
  (t) => [index('decline_reasons_wave_idx').on(t.waveId), index('decline_reasons_ref_idx').on(t.ref)],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: id(),
    companyId: uuid('company_id'),
    actorUserId: uuid('actor_user_id'),
    actorLabel: text('actor_label'),
    action: text('action').notNull(),
    objectType: text('object_type'),
    objectId: text('object_id'),
    oldValue: jsonb('old_value'),
    newValue: jsonb('new_value'),
    ip: text('ip'),
    createdAt: createdAt(),
  },
  (t) => [index('audit_company_idx').on(t.companyId, t.createdAt)],
);

export const sessions = pgTable('sessions', {
  id: text('id').primaryKey(), // sha256 dari nilai cookie
  kind: text('kind').notNull(), // 'user' | 'respondent'
  userId: uuid('user_id'),
  respondentId: uuid('respondent_id'),
  companyId: uuid('company_id'),
  activeRole: roleEnum('active_role'),
  mfaPassed: boolean('mfa_passed').notNull().default(false),
  /** Sesi sedang bertindak sebagai admin platform (MVP-D1/D2): company_id dan active_role tetap kosong. */
  platformMode: boolean('platform_mode').notNull().default(false),
  /** US-65: unduh data mentah diizinkan sampai waktu ini (10 menit setelah kode email benar). */
  downloadUntil: ts('download_until'),
  accessTokenId: uuid('access_token_id'),
  expiresAt: ts('expires_at').notNull(),
  ip: text('ip'),
  userAgent: text('user_agent'),
  createdAt: createdAt(),
  revokedAt: ts('revoked_at'),
});

/** Angka harian per unit untuk kepala unit (dibuat 18.00 WIB). */
export const unitDailySnapshots = pgTable(
  'unit_daily_snapshots',
  {
    companyId: uuid('company_id').notNull().references(() => companies.id),
    waveId: uuid('wave_id').notNull().references(() => waves.id),
    unitId: uuid('unit_id').notNull().references(() => units.id),
    day: date('day').notNull(),
    invited: integer('invited').notNull(),
    complete: integer('complete').notNull(),
    percent: integer('percent').notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.waveId, t.unitId, t.day] })],
);

/** Progres harian perusahaan (untuk grafik C1). */
export const waveDailyProgress = pgTable(
  'wave_daily_progress',
  {
    companyId: uuid('company_id').notNull().references(() => companies.id),
    waveId: uuid('wave_id').notNull().references(() => waves.id),
    day: date('day').notNull(),
    invited: integer('invited').notNull(),
    complete: integer('complete').notNull(),
  },
  (t) => [primaryKey({ columns: [t.waveId, t.day] })],
);

export const dataRequests = pgTable('data_requests', {
  id: id(),
  companyId: uuid('company_id').notNull().references(() => companies.id),
  respondentId: uuid('respondent_id').notNull().references(() => respondents.id),
  kind: dataRequestKindEnum('kind').notNull(),
  createdAt: createdAt(),
  fulfilledAt: ts('fulfilled_at'),
});

/** Batas laju yang bertahan di serverless (bukan memori proses). */
export const rateLimits = pgTable('rate_limits', {
  key: text('key').primaryKey(),
  count: integer('count').notNull(),
  windowStart: ts('window_start').notNull(),
  lockedUntil: ts('locked_until'),
});

/** Verifikasi dua langkah lewat email: kode 6 angka (hanya hash), berlaku 10 menit, sekali pakai. */
export const mfaCodes = pgTable(
  'mfa_codes',
  {
    id: id(),
    userId: uuid('user_id').notNull().references(() => users.id),
    codeHash: text('code_hash').notNull(),
    expiresAt: ts('expires_at').notNull(),
    usedAt: ts('used_at'),
    createdAt: createdAt(),
  },
  (t) => [index('mfa_codes_user_idx').on(t.userId, t.createdAt)],
);

/** "Ingat perangkat ini selama 30 hari": id = sha256 dari nilai cookie ona_dev. */
export const trustedDevices = pgTable('trusted_devices', {
  id: text('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id),
  expiresAt: ts('expires_at').notNull(),
  revokedAt: ts('revoked_at'),
  userAgent: text('user_agent'),
  createdAt: createdAt(),
});

/**
 * Admin platform (tim HCC, MVP-D1/D2): mendaftarkan perusahaan dan mengundang admin perusahaan/platform.
 * Sengaja terpisah dari user_roles: tidak terikat perusahaan dan tidak pernah membuka data survei.
 * Satu baris aktif (deactivated_at kosong) per pengguna, dijaga di kode.
 */
export const platformAdmins = pgTable(
  'platform_admins',
  {
    id: id(),
    userId: uuid('user_id').notNull().references(() => users.id),
    invitedAt: ts('invited_at'),
    acceptedAt: ts('accepted_at'),
    deactivatedAt: ts('deactivated_at'),
    /** Undangan dibatalkan sebelum diterima (baris tidak tampil lagi di D2). */
    cancelledAt: ts('cancelled_at'),
    /** Email undangan terakhir gagal terkirim; dikosongkan saat kiriman berikutnya berhasil. */
    inviteFailedAt: ts('invite_failed_at'),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [index('platform_admins_user_idx').on(t.userId)],
);

export const passwordResets = pgTable('password_resets', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: ts('expires_at').notNull(),
  usedAt: ts('used_at'),
  createdAt: createdAt(),
});

/**
 * US-64: perubahan akses data dengan identitas peserta sesudah survei dimulai (MVP: peran HR manager ditambahkan
 * saat sebelumnya belum ada). Peserta yang sudah membaca pemberitahuan diminta persetujuan.
 */
export const accessRequests = pgTable(
  'access_requests',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    waveId: uuid('wave_id').notNull().references(() => waves.id),
    /** Peran yang ditambahkan, mis. 'hr_manager'. */
    role: roleEnum('role').notNull(),
    userRoleId: uuid('user_role_id').references(() => userRoles.id),
    /** Alasan dari admin; dikirim apa adanya ke peserta. */
    reason: text('reason').notNull(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index('access_requests_wave_idx').on(t.waveId)],
);

/** Keputusan tiap peserta. decision null = belum menjawab (dihitung tidak setuju). */
export const accessApprovals = pgTable(
  'access_approvals',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    requestId: uuid('request_id').notNull().references(() => accessRequests.id),
    respondentId: uuid('respondent_id').notNull().references(() => respondents.id),
    tokenHash: text('token_hash').notNull().unique(),
    /** 'setuju' | 'tolak' | null */
    decision: text('decision'),
    decidedAt: ts('decided_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('access_approvals_req_resp_uq').on(t.requestId, t.respondentId), index('access_approvals_resp_idx').on(t.respondentId)],
);
