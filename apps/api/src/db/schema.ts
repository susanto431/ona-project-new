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
  customType,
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

/**
 * Peran platform. `management` (Manajemen perusahaan, G2) ditambahkan di migrasi 0017 dengan ALTER TYPE … ADD VALUE.
 * Nilai enum baru TIDAK boleh dipakai (insert/default) di migrasi yang sama atau migrasi lain yang dijalankan dalam batch
 * yang sama, karena migrator Drizzle menjalankan semua migrasi tertunda dalam satu transaksi.
 */
export const roleEnum = pgEnum('role', ['company_admin', 'unit_head', 'analyst', 'hr_manager', 'operator', 'management']);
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

/** US-74 · aturan ubah dan hapus jadwal (true = boleh). */
export type AturanJadwal = {
  /** Tanggal tutup boleh dimajukan saat survei berjalan. */
  majukanTutup: boolean;
  /** Jadwal boleh dihapus saat berjalan bila belum ada peserta yang mulai mengisi. */
  hapusSaatBerjalan: boolean;
  /** Email pemberitahuan ke peserta tercentang sebagai bawaan di jendela Ubah dan Hapus. */
  emailBawaan: boolean;
};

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
    /** US-73: siapa yang menghapus jadwal dan alasannya (kosong = dibatalkan lewat Tinjau sebelum fitur hapus). */
    cancelledBy: uuid('cancelled_by'),
    cancelNote: text('cancel_note'),
    /**
     * US-74: aturan ubah dan hapus jadwal untuk ukur ulang yang diatur terpisah. Kosong = sama dengan survei pertama
     * (semua boleh). Hanya bisa memperketat: aturan "selalu berlaku" tidak tersimpan di sini.
     */
    scheduleRules: jsonb('schedule_rules').$type<AturanJadwal>(),
    lastReminderRunAt: ts('last_reminder_run_at'),
    /** G2 · E15 ukur ulang: gelombang sebelumnya yang menjadi pembanding (kosong = gelombang pertama). */
    previousWaveId: uuid('previous_wave_id'),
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
  /** G2 · E15: kuesioner ini disalin dari kuesioner terkunci gelombang sebelumnya. Perbandingan per pertanyaan dihitung dari teks kedua kuesioner. */
  copiedFromId: uuid('copied_from_id'),
  copiedAt: ts('copied_at'),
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
    /** MVP-B4f: waktu terakhir peserta mengubah jawaban setelah mengirim (termasuk mengosongkan). Kosong = tidak pernah diubah setelah kirim. */
    answersChangedAt: ts('answers_changed_at'),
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
  /**
   * G2 · US-69: kode email terakhir yang benar untuk membuka data dengan identitas peserta di sesi ini.
   * Bersama identity_used_at: lebih dari 60 menit tidak dipakai → kode diminta lagi (keputusan PO 29 Des 2026).
   */
  identityVerifiedAt: ts('identity_verified_at'),
  /** Terakhir kali data dengan identitas peserta dibuka di sesi ini (jendela 60 menit bergeser setiap dipakai). */
  identityUsedAt: ts('identity_used_at'),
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

// =====================================================================================================================
// Gelombang 2 (G2): analisis, terbit, laporan, data dengan identitas peserta, triangulasi, tindak lanjut, ukur ulang.
// Status ditulis sebagai teks (bukan enum PostgreSQL) supaya nilai baru tidak butuh ALTER TYPE; nilai yang sah ada di tipe TS.
// Semua tabel membawa company_id dan setiap query WAJIB difilter company_id dari sesi.
// Angka per orang (peran jaringan, kaitan berkas berisi identitas, catatan individu) hanya untuk tim analis dan HR manager
// yang lolos verifikasi ulang (@PerluVerifikasiBaru), dan untuk HR manager hanya peserta yang menyetujui (US-64).
// =====================================================================================================================

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/** Kunci jaringan hasil analisis: tiga jaringan kuesioner + gabungan. Jaringan buatan perusahaan memakai kuncinya sendiri. */
export type JaringanAnalisis = 'kolaborasi' | 'informasi' | 'dukungan' | 'gabungan' | (string & {});

/** Sifat kerja divisi (US-11/17/18/25/32). `tidak_tahu` hanya boleh dipilih admin. */
export type SifatKerja = 'mandiri' | 'saling' | 'melayani' | 'tidak_tahu';

/**
 * Sifat kerja per divisi per gelombang (A2 → B4e → E3). Tiga sumber disimpan terpisah; nilai yang berlaku:
 * isian analis (bila ada) > jawaban kepala divisi > isian admin. Jawaban kepala divisi tidak rahasia dan disimpan
 * terpisah dari jawaban survei. Riwayat setiap perubahan di audit_logs (aksi `ubah_sifat_kerja`).
 */
export const unitWorkNatures = pgTable(
  'unit_work_natures',
  {
    companyId: uuid('company_id').notNull().references(() => companies.id),
    waveId: uuid('wave_id').notNull().references(() => waves.id),
    unitId: uuid('unit_id').notNull().references(() => units.id),
    /** A2: isian admin dari lembar "Divisi" (sel kosong = tidak_tahu). */
    adminValue: text('admin_value').$type<SifatKerja>(),
    adminSetBy: uuid('admin_set_by'),
    adminSetAt: ts('admin_set_at'),
    /** B4e/C5: jawaban kepala divisi ('sesuai' = setuju isian admin, 'koreksi' = memilih nilai lain). Sekali saja. */
    headDecision: text('head_decision').$type<'sesuai' | 'koreksi'>(),
    headValue: text('head_value').$type<SifatKerja>(),
    headReason: text('head_reason'),
    headEmployeeId: uuid('head_employee_id').references(() => employees.id),
    headUserId: uuid('head_user_id'),
    headAnsweredAt: ts('head_answered_at'),
    /** Pengingat terakhir ke kepala divisi yang belum menjawab. */
    headRemindedAt: ts('head_reminded_at'),
    /** E3: "Isi sebagai analis" (belum dikonfirmasi saat ditutup) atau "Revisi" (alasan wajib 10–300 karakter). */
    analystKind: text('analyst_kind').$type<'isi' | 'revisi'>(),
    analystValue: text('analyst_value').$type<SifatKerja>(),
    analystReason: text('analyst_reason'),
    analystUserId: uuid('analyst_user_id'),
    analystAt: ts('analyst_at'),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.waveId, t.unitId] }), index('unit_work_natures_company_idx').on(t.companyId)],
);

/**
 * E11: parameter analisis per gelombang. Baris hanya ada untuk nilai yang diubah; nilai rekomendasi ada di kode
 * (library metode). `reason` wajib (≥ 10 karakter) bila nilai menyimpang dari rekomendasi. Riwayat di audit_logs
 * (aksi `ubah_parameter`). Terkunci saat versi terbit; perubahan sesudahnya berlaku untuk versi berikutnya.
 */
export const analysisParameters = pgTable(
  'analysis_parameters',
  {
    companyId: uuid('company_id').notNull().references(() => companies.id),
    waveId: uuid('wave_id').notNull().references(() => waves.id),
    key: text('key').notNull(),
    value: jsonb('value').notNull(),
    reason: text('reason'),
    updatedBy: uuid('updated_by'),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.waveId, t.key] })],
);

export type StatusHitung = 'antre' | 'berjalan' | 'selesai' | 'gagal';
/** Hasil satu uji kualitas (E2). */
export type HasilUji = { no: number; kunci: string; nama: string; hasil: string; status: 'lolos' | 'warn' | 'info' | 'gagal'; rincian?: unknown };

/**
 * Satu kali hitung (otomatis saat pengumpulan ditutup, jalankan ulang, atau setelah parameter diubah).
 * Menyimpan potret parameter dan versi mesin agar angka bisa ditelusuri. Hasil terbaru = run `selesai` terakhir.
 */
export const analysisRuns = pgTable(
  'analysis_runs',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    waveId: uuid('wave_id').notNull().references(() => waves.id),
    status: text('status').$type<StatusHitung>().notNull().default('antre'),
    trigger: text('trigger').$type<'tutup' | 'jalankan_ulang' | 'parameter' | 'manual'>().notNull(),
    /** Potret parameter yang dipakai (rekomendasi + perubahan E11). */
    params: jsonb('params').notNull(),
    engineVersion: text('engine_version').notNull(),
    rulesVersion: text('rules_version'),
    /** Jumlah saat dihitung: { diundang, selesai, sebagian, belumMulai, tidakIkut, pegawaiBaru }. */
    counts: jsonb('counts'),
    /** 11 uji kualitas (E2). */
    qualityTests: jsonb('quality_tests').$type<HasilUji[]>(),
    /** Teks keterbatasan otomatis untuk laporan (E2 → E9). */
    limitationText: text('limitation_text'),
    progress: jsonb('progress'),
    error: text('error'),
    createdBy: uuid('created_by'),
    startedAt: ts('started_at'),
    finishedAt: ts('finished_at'),
    createdAt: createdAt(),
  },
  (t) => [index('analysis_runs_wave_idx').on(t.waveId, t.createdAt), index('analysis_runs_company_idx').on(t.companyId)],
);

/**
 * Angka hasil (agregat, tanpa nama) per cakupan × jaringan. scope_key: '' untuk organisasi, id unit untuk divisi/departemen,
 * nama cabang untuk cabang, 'A|B' untuk pasangan unit. Unit < 5 orang digabung sebelum disimpan.
 */
export const analysisResults = pgTable(
  'analysis_results',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    waveId: uuid('wave_id').notNull().references(() => waves.id),
    runId: uuid('run_id').notNull().references(() => analysisRuns.id),
    scope: text('scope').$type<'organisasi' | 'divisi' | 'departemen' | 'cabang' | 'pasangan'>().notNull(),
    scopeKey: text('scope_key').notNull().default(''),
    network: text('network').$type<JaringanAnalisis>().notNull(),
    metrics: jsonb('metrics').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('analysis_results_uq').on(t.runId, t.scope, t.scopeKey, t.network), index('analysis_results_company_idx').on(t.companyId)],
);

export type PeranJaringan = 'penghubung_sentral' | 'penjembatan_batas' | 'perantara_informasi' | 'pinggiran' | 'tanpa_peran';
/**
 * Peran jaringan per orang per jaringan (DATA PER ORANG). Hanya untuk tim analis (E4) dan HR manager (E10, peserta yang setuju),
 * selalu lewat verifikasi ulang dan tercatat di identity_access_events. Tidak pernah ke admin, kepala divisi, atau manajemen.
 */
export const analysisPersonRoles = pgTable(
  'analysis_person_roles',
  {
    companyId: uuid('company_id').notNull().references(() => companies.id),
    waveId: uuid('wave_id').notNull().references(() => waves.id),
    runId: uuid('run_id').notNull().references(() => analysisRuns.id),
    employeeId: uuid('employee_id').notNull().references(() => employees.id),
    network: text('network').$type<JaringanAnalisis>().notNull(),
    role: text('role').$type<PeranJaringan>().notNull(),
    /** Termasuk "orang kunci" (10% teratas betweenness, lolos jackknife). */
    isKeyPerson: boolean('is_key_person').notNull().default(false),
    /** { masuk, keluar, betweenness, rekanDalam, rekanLuar, divisiLuar, persentil, pegawaiBaru, … } */
    metrics: jsonb('metrics'),
  },
  (t) => [primaryKey({ columns: [t.runId, t.employeeId, t.network] }), index('analysis_person_roles_company_idx').on(t.companyId, t.waveId)],
);

/**
 * Lima langkah ruang analisis (E1): 1 Uji kualitas, 2 Sifat kerja, 3 Peta dan pola, 4 Validasi temuan, 5 Terbitkan.
 * Satu baris per langkah yang ditandai selesai oleh tim analis ("Tandai sudah ditinjau"); dihapus saat "Batalkan tanda".
 */
export const analysisSteps = pgTable(
  'analysis_steps',
  {
    companyId: uuid('company_id').notNull().references(() => companies.id),
    waveId: uuid('wave_id').notNull().references(() => waves.id),
    step: integer('step').notNull(),
    doneBy: uuid('done_by'),
    doneAt: ts('done_at').notNull().defaultNow(),
    note: text('note'),
  },
  (t) => [primaryKey({ columns: [t.waveId, t.step] })],
);

/** Isian manual uji kualitas (E2): uji 10 "Uji tampang dengan informan" dan catatan analis per uji (maks. 500 karakter, hanya tim analis). */
export const qualityTestInputs = pgTable(
  'quality_test_inputs',
  {
    companyId: uuid('company_id').notNull().references(() => companies.id),
    waveId: uuid('wave_id').notNull().references(() => waves.id),
    testNo: integer('test_no').notNull(),
    input: jsonb('input'),
    analystNote: text('analyst_note'),
    updatedBy: uuid('updated_by'),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.waveId, t.testNo] })],
);

export type StatusTemuan = 'perlu_ditinjau' | 'disetujui' | 'ditolak';
export type Keyakinan = 'tinggi' | 'sedang' | 'rendah' | 'bukan_temuan';
/** Isi kartu temuan (US-70). `pembaca` = varian teks per peran/divisi bila berbeda (mis. T2 untuk kepala divisi Produksi). */
export type IsiTemuan = {
  judul: string;
  apa?: string;
  arti?: string;
  pertanyaan?: string[];
  pembaca?: Record<string, { judul?: string; apa?: string; arti?: string; pertanyaan?: string[] }>;
  /** Bank saran untuk program tindak lanjut (E14): { kunci: 'T1a', nama, uraian, target, divisi[] }. */
  saran?: { kunci: string; nama: string; uraian?: string; target?: string; divisi?: string[] }[];
};

/**
 * Temuan T1… per gelombang. Dibuat sistem sebagai hipotesis awal (draft = teks asli, tidak pernah ditimpa); tim analis
 * menyetujui, mengubah (content + edited_fields), atau menolak (alasan 10–300 karakter). Riwayat di audit_logs (object_type 'finding').
 */
export const findings = pgTable(
  'findings',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    waveId: uuid('wave_id').notNull().references(() => waves.id),
    runId: uuid('run_id').references(() => analysisRuns.id),
    code: text('code').notNull(),
    /** Jenis pola: 'antardivisi' | 'orang_kunci' | 'antarcabang' | 'pusat_informasi' | … */
    kind: text('kind').notNull(),
    network: text('network').$type<JaringanAnalisis>(),
    /** Cakupan: { unitIds?, cabang?, pasangan? } */
    scope: jsonb('scope'),
    status: text('status').$type<StatusTemuan>().notNull().default('perlu_ditinjau'),
    confidence: text('confidence').$type<Keyakinan>(),
    /** Ditandai dugaan otomatis (uji kepekaan); tidak bisa dihapus analis. */
    isTentative: boolean('is_tentative').notNull().default(false),
    /** Kategori warna: 'baik' | 'perhatian' | 'alert' | null (netral). */
    colorCategory: text('color_category'),
    draft: jsonb('draft').$type<IsiTemuan>().notNull(),
    content: jsonb('content').$type<IsiTemuan>().notNull(),
    editedFields: jsonb('edited_fields').$type<string[]>().notNull().default([]),
    textSource: text('text_source').$type<'otomatis' | 'otomatis_diubah' | 'analis'>().notNull().default('otomatis'),
    /** Bukti: angka, pembanding, uji terkait, asal angka (rumus, ambang, hasil). Tanpa nama orang. */
    evidence: jsonb('evidence'),
    /** Peran yang melihat temuan ini setelah terbit. */
    audience: jsonb('audience').$type<string[]>(),
    analystNote: text('analyst_note'),
    rejectReason: text('reject_reason'),
    /** Hitung ulang mengubah angka temuan yang sudah diputuskan → perlu ditinjau lagi. */
    reviewReason: text('review_reason'),
    decidedBy: uuid('decided_by'),
    decidedAt: ts('decided_at'),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('findings_wave_code_uq').on(t.waveId, t.code), index('findings_company_idx').on(t.companyId)],
);

export type StatusVersi = 'draf' | 'terbit' | 'ditarik';
/**
 * E6: versi hasil yang diterbitkan (1.0, 1.1, …). `snapshot` = potret beku angka dan temuan per pembaca (manajemen,
 * kepala divisi per divisi, HR manager); pembaca hanya membaca snapshot versi terbit terbaru. Versi ditarik tetap tersimpan.
 */
export const resultVersions = pgTable(
  'result_versions',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    waveId: uuid('wave_id').notNull().references(() => waves.id),
    runId: uuid('run_id').references(() => analysisRuns.id),
    version: text('version').notNull(),
    major: integer('major').notNull(),
    minor: integer('minor').notNull(),
    status: text('status').$type<StatusVersi>().notNull().default('draf'),
    snapshot: jsonb('snapshot'),
    params: jsonb('params'),
    /** Catatan versi (opsional, ≤ 500, tanpa nama), dikunci saat terbit. */
    note: text('note'),
    previewedRoles: jsonb('previewed_roles').$type<string[]>().notNull().default([]),
    previewConfirmed: boolean('preview_confirmed').notNull().default(false),
    publishedBy: uuid('published_by'),
    publishedAt: ts('published_at'),
    withdrawnBy: uuid('withdrawn_by'),
    withdrawnAt: ts('withdrawn_at'),
    /** Alasan tarik versi (10–300 karakter), dikirim ke pembaca dan pengunduh. */
    withdrawReason: text('withdraw_reason'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('result_versions_wave_version_uq').on(t.waveId, t.version), index('result_versions_company_idx').on(t.companyId)],
);

/**
 * E9: catatan unduhan PDF laporan. PDF dibuat di server per unduhan dengan watermark nama pengunduh
 * ("Diunduh oleh {nama} · {tanggal} · Versi 1.0 · Rahasia perusahaan"). Append-only.
 */
export const reportDownloads = pgTable(
  'report_downloads',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    waveId: uuid('wave_id').notNull().references(() => waves.id),
    versionId: uuid('version_id').notNull().references(() => resultVersions.id),
    userId: uuid('user_id').notNull().references(() => users.id),
    role: roleEnum('role').notNull(),
    /** 'manajemen' | 'divisi' | 'hr' */
    fileKind: text('file_kind').notNull(),
    unitId: uuid('unit_id').references(() => units.id),
    pages: integer('pages'),
    watermark: text('watermark').notNull(),
    ip: text('ip'),
    createdAt: createdAt(),
  },
  (t) => [index('report_downloads_company_idx').on(t.companyId, t.createdAt), index('report_downloads_version_idx').on(t.versionId)],
);

/**
 * Pemberitahuan email per penerima untuk terbit/tarik versi (E6) dan pengingat ukur ulang (E15), agar status
 * "1 email belum terkirim" dan "Kirim ulang" bisa ditampilkan. Isi email tetap lewat outbox.
 */
export const noticeDeliveries = pgTable(
  'notice_deliveries',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    waveId: uuid('wave_id').references(() => waves.id),
    /** 'terbit' | 'tarik_versi' | 'jadwal_ukur_ulang' | 'ukur_ulang_h30' | 'ukur_ulang_h14' | 'ukur_ulang_hari_h' */
    kind: text('kind').notNull(),
    /** id result_versions atau remeasure_reminders. */
    refId: uuid('ref_id'),
    userId: uuid('user_id').references(() => users.id),
    role: roleEnum('role'),
    email: text('email').notNull(),
    status: text('status').$type<'antre' | 'terkirim' | 'gagal'>().notNull().default('antre'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    outboxId: uuid('outbox_id'),
    sentAt: ts('sent_at'),
    createdAt: createdAt(),
  },
  (t) => [index('notice_deliveries_ref_idx').on(t.refId), index('notice_deliveries_company_idx').on(t.companyId, t.createdAt)],
);

export type TujuanAkses = 'mentoring' | 'suksesi' | 'pemerataan_beban' | 'validasi_temuan' | 'pemeriksaan_uji' | 'wawancara' | 'lainnya';
/**
 * E10/E4: satu sesi membuka data dengan identitas peserta (setelah kode email + alasan). Berakhir saat diakhiri pengguna
 * atau otomatis setelah 60 menit tidak dipakai. Data mentah (US-65) tetap memakai sessions.download_until.
 */
export const identityAccessSessions = pgTable(
  'identity_access_sessions',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    waveId: uuid('wave_id').notNull().references(() => waves.id),
    userId: uuid('user_id').notNull().references(() => users.id),
    role: roleEnum('role').notNull(),
    /** sessions.id (sha256 cookie). */
    sessionId: text('session_id').notNull(),
    scope: text('scope').$type<'perusahaan' | 'divisi'>().notNull(),
    unitId: uuid('unit_id').references(() => units.id),
    purpose: text('purpose').$type<TujuanAkses>().notNull(),
    /** Alasan teks bebas (20–300 karakter di E10). */
    reason: text('reason').notNull(),
    verifiedAt: ts('verified_at').notNull(),
    openedAt: ts('opened_at').notNull().defaultNow(),
    lastUsedAt: ts('last_used_at').notNull().defaultNow(),
    endedAt: ts('ended_at'),
    endKind: text('end_kind').$type<'diakhiri' | 'otomatis'>(),
    ip: text('ip'),
  },
  (t) => [index('identity_access_sessions_company_idx').on(t.companyId, t.openedAt), index('identity_access_sessions_user_idx').on(t.userId)],
);

/**
 * E12: riwayat akses data dengan identitas peserta (append-only, tanpa isi data). Admin perusahaan melihat semua baris
 * perusahaannya; tim analis dan HR manager hanya miliknya. Perubahan akses (US-64) dan unduh data mentah diambil dari
 * access_requests/access_approvals dan audit_logs, lalu digabung di layar.
 */
export const identityAccessEvents = pgTable(
  'identity_access_events',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    waveId: uuid('wave_id').references(() => waves.id),
    userId: uuid('user_id').references(() => users.id),
    actorLabel: text('actor_label'),
    role: roleEnum('role'),
    accessSessionId: uuid('access_session_id').references(() => identityAccessSessions.id),
    /** 'buka' | 'unduh' | 'ekspor' | 'buka_berkas' | 'buka_catatan' | 'buka_tindak_lanjut' | 'simpan_catatan' | 'sistem' */
    kind: text('kind').notNull(),
    /** Yang dibuka, mis. 'peta', 'daftar_hr', 'berkas:<id>', 'catatan:<id>'. */
    object: text('object'),
    scopeLabel: text('scope_label'),
    reason: text('reason'),
    rowCount: integer('row_count'),
    watermark: text('watermark'),
    /** Rincian kejadian: { tujuan, verifikasi, perangkat, berkas, … } */
    detail: jsonb('detail'),
    ip: text('ip'),
    createdAt: createdAt(),
  },
  (t) => [index('identity_access_events_company_idx').on(t.companyId, t.createdAt), index('identity_access_events_user_idx').on(t.userId)],
);

export type JenisBerkasTriangulasi = 'fgd' | 'wawancara' | 'struktur_jabatan' | 'penilaian_kinerja' | 'lainnya';
/**
 * E13 (opsional per proyek): berkas data tambahan. .docx/.pdf/.txt/.xlsx/.csv. Hanya tim analis.
 * Isi disimpan di kolom `content` (bytea) dengan batas 4 MB per berkas (batas badan permintaan fungsi Vercel 4,5 MB);
 * `storage_key` dicadangkan bila kelak memakai penyimpanan luar. Status 'perlu_ringkasan' = teks tidak bisa dibaca
 * sistem (mis. PDF hasil pindaian), tim analis menulis ringkasannya (`analyst_summary`) lalu sistem membaca ringkasan itu.
 */
export const triangulationFiles = pgTable(
  'triangulation_files',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    waveId: uuid('wave_id').notNull().references(() => waves.id),
    kind: text('kind').$type<JenisBerkasTriangulasi>().notNull(),
    name: text('name').notNull(),
    mime: text('mime').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    /** Isi berkas (terenkripsi di aplikasi bila berisi identitas). Kosong bila disimpan di penyimpanan luar (storage_key). */
    content: bytea('content'),
    storageKey: text('storage_key'),
    /** Keterangan singkat, mis. "58 KB · spreadsheet, 140 baris". */
    description: text('description'),
    /** Asal data (teks opsional, tanpa nama narasumber). */
    sourceNote: text('source_note'),
    dataLevel: text('data_level'),
    /** Berisi identitas (selalu true untuk penilaian kinerja): dibuka dengan kode email dan tercatat di E12. */
    hasIdentity: boolean('has_identity').notNull().default(false),
    status: text('status').$type<'dibaca' | 'selesai' | 'gagal' | 'perlu_ringkasan'>().notNull().default('dibaca'),
    /** Catatan hasil baca sistem, mis. "24 bagian teks dibaca" atau alasan teks tidak terbaca. */
    readNote: text('read_note'),
    /** Ringkasan isi yang ditulis tim analis bila sistem tidak bisa membaca teksnya (tanpa nama narasumber). */
    analystSummary: text('analyst_summary'),
    uploadedBy: uuid('uploaded_by'),
    uploadedAt: ts('uploaded_at').notNull().defaultNow(),
    deletedAt: ts('deleted_at'),
  },
  (t) => [index('triangulation_files_wave_idx').on(t.companyId, t.waveId)],
);

/**
 * E13: usulan kaitan berkas → temuan (atau → sifat kerja divisi). Tim analis menyetujui atau menolak setiap usulan.
 * Status temuan dikuatkan/dibantah dihitung dari kaitan yang disetujui (satu "membantah" menang).
 */
export const triangulationLinks = pgTable(
  'triangulation_links',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    waveId: uuid('wave_id').notNull().references(() => waves.id),
    fileId: uuid('file_id').notNull().references(() => triangulationFiles.id),
    target: text('target').$type<'temuan' | 'sifat_kerja'>().notNull().default('temuan'),
    findingId: uuid('finding_id').references(() => findings.id),
    unitId: uuid('unit_id').references(() => units.id),
    proposedValue: text('proposed_value'),
    direction: text('direction').$type<'menguatkan' | 'membantah' | 'penjelasan_lain'>(),
    /** Ringkasan parafrase sistem (bukan kutipan langsung). */
    summary: text('summary').notNull(),
    location: text('location'),
    /**
     * Kutipan pendek dari berkas sebagai bukti usulan (nama pegawai disamarkan). Hanya untuk tim analis, tidak pernah
     * masuk laporan. Kosong untuk berkas berisi identitas: buktinya dibuka lewat berkas dengan kode email.
     */
    quote: text('quote'),
    status: text('status').$type<'menunggu' | 'disetujui' | 'ditolak'>().notNull().default('menunggu'),
    /** 'tidak_berkaitan' | 'ringkasan_tidak_sesuai' | 'data_per_orang' | 'lainnya' */
    rejectKind: text('reject_kind'),
    rejectReason: text('reject_reason'),
    decidedBy: uuid('decided_by'),
    decidedAt: ts('decided_at'),
    createdAt: createdAt(),
  },
  (t) => [index('triangulation_links_wave_idx').on(t.companyId, t.waveId), index('triangulation_links_finding_idx').on(t.findingId)],
);

/** Status kemajuan tindak lanjut. Layar program menampilkan `rencana` sebagai "Belum mulai"; "Terlambat" dihitung dari tenggat. */
export type StatusTindakLanjut = 'rencana' | 'berjalan' | 'selesai';

/**
 * E14: program tindak lanjut organisasi (ditetapkan manajemen, bisa dari draf tim analis) dan divisi (dibuat kepala divisi).
 * Draf tim analis (is_draft) tidak terlihat kepala divisi dan HR manager sampai ditetapkan manajemen.
 */
export const followUpPrograms = pgTable(
  'follow_up_programs',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    waveId: uuid('wave_id').notNull().references(() => waves.id),
    level: text('level').$type<'organisasi' | 'divisi'>().notNull(),
    /** Divisi pemilik program divisi. */
    unitId: uuid('unit_id').references(() => units.id),
    parentId: uuid('parent_id'),
    findingId: uuid('finding_id').references(() => findings.id),
    /** Kunci bank saran asal, mis. 'T1a'. */
    suggestionKey: text('suggestion_key'),
    name: text('name').notNull(),
    target: text('target'),
    plan: text('plan'),
    /** Penanggung jawab: pegawai (program organisasi) atau teks bebas (program divisi). */
    ownerEmployeeId: uuid('owner_employee_id').references(() => employees.id),
    ownerText: text('owner_text'),
    /** Pengguna yang boleh memperbarui kemajuan (bila penanggung jawab punya akun). */
    ownerUserId: uuid('owner_user_id').references(() => users.id),
    dueDate: date('due_date'),
    status: text('status').$type<StatusTindakLanjut>().notNull().default('rencana'),
    progressPct: integer('progress_pct'),
    progressText: text('progress_text'),
    isDraft: boolean('is_draft').notNull().default(false),
    draftedBy: uuid('drafted_by'),
    draftedAt: ts('drafted_at'),
    setBy: uuid('set_by'),
    setAt: ts('set_at'),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [index('follow_up_programs_wave_idx').on(t.companyId, t.waveId)],
);

/** E14: keikutsertaan divisi pada program organisasi. Alasan wajib (10–300) bila tidak ikut. */
export const followUpProgramUnits = pgTable(
  'follow_up_program_units',
  {
    programId: uuid('program_id').notNull().references(() => followUpPrograms.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    unitId: uuid('unit_id').notNull().references(() => units.id),
    status: text('status').$type<'belum_menjawab' | 'ikut' | 'penyelenggara' | 'tidak_ikut'>().notNull().default('belum_menjawab'),
    reason: text('reason'),
    answeredBy: uuid('answered_by'),
    answeredAt: ts('answered_at'),
    remindedAt: ts('reminded_at'),
  },
  (t) => [primaryKey({ columns: [t.programId, t.unitId] })],
);

export type JenisTindakLanjutIndividu = 'mentoring' | 'kaderisasi' | 'pemerataan_beban' | 'rotasi';
/**
 * E14 · US-44: catatan tindak lanjut individu oleh HR manager. HANYA untuk peserta yang menyetujui akses HR manager.
 * Isi rencana terenkripsi (plan_enc). Bawaan dibagikan ke atasan langsung (share_with_supervisor = true); HR manager bisa
 * mematikannya per catatan. Atasan melihat jenis, rencana, penanggung jawab, tenggat, status; tanpa data jaringan.
 * Tidak untuk manajemen, tim analis, admin, atau peserta itu sendiri. Tidak bisa diunduh. Buka/simpan tercatat di E12.
 */
export const individualFollowUps = pgTable(
  'individual_follow_ups',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    waveId: uuid('wave_id').notNull().references(() => waves.id),
    employeeId: uuid('employee_id').notNull().references(() => employees.id),
    respondentId: uuid('respondent_id').notNull().references(() => respondents.id),
    kind: text('kind').$type<JenisTindakLanjutIndividu>().notNull(),
    planEnc: text('plan_enc').notNull(),
    ownerText: text('owner_text'),
    dueDate: date('due_date'),
    status: text('status').$type<StatusTindakLanjut>().notNull().default('rencana'),
    shareWithSupervisor: boolean('share_with_supervisor').notNull().default(true),
    /** Atasan langsung yang menerima catatan (data pegawai belum punya kolom atasan: bawaan kepala divisinya). */
    supervisorUserId: uuid('supervisor_user_id').references(() => users.id),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [index('individual_follow_ups_company_idx').on(t.companyId, t.waveId), index('individual_follow_ups_supervisor_idx').on(t.supervisorUserId)],
);

/**
 * Pembaruan kemajuan program (penanggung jawab) atau catatan individu (HR manager / atasan). Append-only.
 * Teks untuk catatan individu disimpan terenkripsi di text_enc; untuk program di progress_text.
 */
export const followUpUpdates = pgTable(
  'follow_up_updates',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    programId: uuid('program_id').references(() => followUpPrograms.id),
    individualId: uuid('individual_id').references(() => individualFollowUps.id),
    status: text('status').$type<StatusTindakLanjut>(),
    progressPct: integer('progress_pct'),
    progressText: text('progress_text'),
    textEnc: text('text_enc'),
    /** 'kemajuan' | 'komentar' */
    kind: text('kind').notNull().default('kemajuan'),
    oldDueDate: date('old_due_date'),
    newDueDate: date('new_due_date'),
    dueChangeReason: text('due_change_reason'),
    authorUserId: uuid('author_user_id').notNull(),
    authorRole: roleEnum('author_role'),
    createdAt: createdAt(),
  },
  (t) => [index('follow_up_updates_program_idx').on(t.programId), index('follow_up_updates_individual_idx').on(t.individualId)],
);

/**
 * E15: jadwal pengingat ukur ulang untuk gelombang baru (waves.previous_wave_id terisi). Email 09.00 WIB pada H-1 bulan,
 * H-2 minggu (digeser ke hari kerja berikutnya bila akhir pekan), dan hari H. Penerima per orang di notice_deliveries.
 */
export const remeasureReminders = pgTable(
  'remeasure_reminders',
  {
    id: id(),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    waveId: uuid('wave_id').notNull().references(() => waves.id),
    kind: text('kind').$type<'h_min_1_bulan' | 'h_min_2_minggu' | 'hari_h'>().notNull(),
    /** Tanggal WIB sesudah digeser ke hari kerja. */
    sendOn: date('send_on').notNull(),
    sendAt: ts('send_at').notNull(),
    status: text('status').$type<'terjadwal' | 'terkirim' | 'gagal_sebagian' | 'lewat' | 'batal'>().notNull().default('terjadwal'),
    sentAt: ts('sent_at'),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('remeasure_reminders_wave_kind_uq').on(t.waveId, t.kind), index('remeasure_reminders_due_idx').on(t.status, t.sendAt)],
);

/**
 * E7: preferensi pembaca hasil per akun per perusahaan. "Sudah paham, sembunyikan" pada kartu "Cara memaknai hasil"
 * disimpan di intro_hidden_at; tombol "Cara memaknai hasil" di judul tetap bisa membukanya lagi.
 */
export const readerPrefs = pgTable(
  'reader_prefs',
  {
    userId: uuid('user_id').notNull().references(() => users.id),
    companyId: uuid('company_id').notNull().references(() => companies.id),
    introHiddenAt: ts('intro_hidden_at'),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.companyId] })],
);
