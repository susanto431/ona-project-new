-- G2 fondasi data (hanya menambah). Nilai enum baru TIDAK dipakai di migrasi ini: migrator Drizzle menjalankan semua
-- migrasi tertunda dalam satu transaksi, dan PostgreSQL (≥ 12, termasuk Neon PG16 dan PGlite) mengizinkan ADD VALUE di
-- dalam transaksi selama nilai baru belum dipakai sebelum commit.
ALTER TYPE "public"."role" ADD VALUE IF NOT EXISTS 'management';--> statement-breakpoint
CREATE TABLE "analysis_parameters" (
	"company_id" uuid NOT NULL,
	"wave_id" uuid NOT NULL,
	"key" text NOT NULL,
	"value" jsonb NOT NULL,
	"reason" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "analysis_parameters_wave_id_key_pk" PRIMARY KEY("wave_id","key")
);
--> statement-breakpoint
CREATE TABLE "analysis_person_roles" (
	"company_id" uuid NOT NULL,
	"wave_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"network" text NOT NULL,
	"role" text NOT NULL,
	"is_key_person" boolean DEFAULT false NOT NULL,
	"metrics" jsonb,
	CONSTRAINT "analysis_person_roles_run_id_employee_id_network_pk" PRIMARY KEY("run_id","employee_id","network")
);
--> statement-breakpoint
CREATE TABLE "analysis_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"wave_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"scope_key" text DEFAULT '' NOT NULL,
	"network" text NOT NULL,
	"metrics" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "analysis_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"wave_id" uuid NOT NULL,
	"status" text DEFAULT 'antre' NOT NULL,
	"trigger" text NOT NULL,
	"params" jsonb NOT NULL,
	"engine_version" text NOT NULL,
	"rules_version" text,
	"counts" jsonb,
	"quality_tests" jsonb,
	"limitation_text" text,
	"progress" jsonb,
	"error" text,
	"created_by" uuid,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "analysis_steps" (
	"company_id" uuid NOT NULL,
	"wave_id" uuid NOT NULL,
	"step" integer NOT NULL,
	"done_by" uuid,
	"done_at" timestamp with time zone DEFAULT now() NOT NULL,
	"note" text,
	CONSTRAINT "analysis_steps_wave_id_step_pk" PRIMARY KEY("wave_id","step")
);
--> statement-breakpoint
CREATE TABLE "findings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"wave_id" uuid NOT NULL,
	"run_id" uuid,
	"code" text NOT NULL,
	"kind" text NOT NULL,
	"network" text,
	"scope" jsonb,
	"status" text DEFAULT 'perlu_ditinjau' NOT NULL,
	"confidence" text,
	"is_tentative" boolean DEFAULT false NOT NULL,
	"color_category" text,
	"draft" jsonb NOT NULL,
	"content" jsonb NOT NULL,
	"edited_fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"text_source" text DEFAULT 'otomatis' NOT NULL,
	"evidence" jsonb,
	"audience" jsonb,
	"analyst_note" text,
	"reject_reason" text,
	"review_reason" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "follow_up_program_units" (
	"program_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"status" text DEFAULT 'belum_menjawab' NOT NULL,
	"reason" text,
	"answered_by" uuid,
	"answered_at" timestamp with time zone,
	"reminded_at" timestamp with time zone,
	CONSTRAINT "follow_up_program_units_program_id_unit_id_pk" PRIMARY KEY("program_id","unit_id")
);
--> statement-breakpoint
CREATE TABLE "follow_up_programs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"wave_id" uuid NOT NULL,
	"level" text NOT NULL,
	"unit_id" uuid,
	"parent_id" uuid,
	"finding_id" uuid,
	"suggestion_key" text,
	"name" text NOT NULL,
	"target" text,
	"plan" text,
	"owner_employee_id" uuid,
	"owner_text" text,
	"owner_user_id" uuid,
	"due_date" date,
	"status" text DEFAULT 'rencana' NOT NULL,
	"progress_pct" integer,
	"progress_text" text,
	"is_draft" boolean DEFAULT false NOT NULL,
	"drafted_by" uuid,
	"drafted_at" timestamp with time zone,
	"set_by" uuid,
	"set_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "follow_up_updates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"program_id" uuid,
	"individual_id" uuid,
	"status" text,
	"progress_pct" integer,
	"progress_text" text,
	"text_enc" text,
	"kind" text DEFAULT 'kemajuan' NOT NULL,
	"old_due_date" date,
	"new_due_date" date,
	"due_change_reason" text,
	"author_user_id" uuid NOT NULL,
	"author_role" "role",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "identity_access_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"wave_id" uuid,
	"user_id" uuid,
	"actor_label" text,
	"role" "role",
	"access_session_id" uuid,
	"kind" text NOT NULL,
	"object" text,
	"scope_label" text,
	"reason" text,
	"row_count" integer,
	"watermark" text,
	"detail" jsonb,
	"ip" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "identity_access_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"wave_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "role" NOT NULL,
	"session_id" text NOT NULL,
	"scope" text NOT NULL,
	"unit_id" uuid,
	"purpose" text NOT NULL,
	"reason" text NOT NULL,
	"verified_at" timestamp with time zone NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"end_kind" text,
	"ip" text
);
--> statement-breakpoint
CREATE TABLE "individual_follow_ups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"wave_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"respondent_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"plan_enc" text NOT NULL,
	"owner_text" text,
	"due_date" date,
	"status" text DEFAULT 'rencana' NOT NULL,
	"share_with_supervisor" boolean DEFAULT true NOT NULL,
	"supervisor_user_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notice_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"wave_id" uuid,
	"kind" text NOT NULL,
	"ref_id" uuid,
	"user_id" uuid,
	"role" "role",
	"email" text NOT NULL,
	"status" text DEFAULT 'antre' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"outbox_id" uuid,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quality_test_inputs" (
	"company_id" uuid NOT NULL,
	"wave_id" uuid NOT NULL,
	"test_no" integer NOT NULL,
	"input" jsonb,
	"analyst_note" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quality_test_inputs_wave_id_test_no_pk" PRIMARY KEY("wave_id","test_no")
);
--> statement-breakpoint
CREATE TABLE "remeasure_reminders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"wave_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"send_on" date NOT NULL,
	"send_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'terjadwal' NOT NULL,
	"sent_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "report_downloads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"wave_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "role" NOT NULL,
	"file_kind" text NOT NULL,
	"unit_id" uuid,
	"pages" integer,
	"watermark" text NOT NULL,
	"ip" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "result_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"wave_id" uuid NOT NULL,
	"run_id" uuid,
	"version" text NOT NULL,
	"major" integer NOT NULL,
	"minor" integer NOT NULL,
	"status" text DEFAULT 'draf' NOT NULL,
	"snapshot" jsonb,
	"params" jsonb,
	"note" text,
	"previewed_roles" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"preview_confirmed" boolean DEFAULT false NOT NULL,
	"published_by" uuid,
	"published_at" timestamp with time zone,
	"withdrawn_by" uuid,
	"withdrawn_at" timestamp with time zone,
	"withdraw_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "triangulation_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"wave_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"mime" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"content" "bytea",
	"storage_key" text,
	"description" text,
	"source_note" text,
	"data_level" text,
	"has_identity" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'dibaca' NOT NULL,
	"uploaded_by" uuid,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "triangulation_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"wave_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"target" text DEFAULT 'temuan' NOT NULL,
	"finding_id" uuid,
	"unit_id" uuid,
	"proposed_value" text,
	"direction" text,
	"summary" text NOT NULL,
	"location" text,
	"status" text DEFAULT 'menunggu' NOT NULL,
	"reject_kind" text,
	"reject_reason" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "unit_work_natures" (
	"company_id" uuid NOT NULL,
	"wave_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"admin_value" text,
	"admin_set_by" uuid,
	"admin_set_at" timestamp with time zone,
	"head_decision" text,
	"head_value" text,
	"head_reason" text,
	"head_employee_id" uuid,
	"head_user_id" uuid,
	"head_answered_at" timestamp with time zone,
	"head_reminded_at" timestamp with time zone,
	"analyst_kind" text,
	"analyst_value" text,
	"analyst_reason" text,
	"analyst_user_id" uuid,
	"analyst_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "unit_work_natures_wave_id_unit_id_pk" PRIMARY KEY("wave_id","unit_id")
);
--> statement-breakpoint
ALTER TABLE "questionnaires" ADD COLUMN "copied_from_id" uuid;--> statement-breakpoint
ALTER TABLE "questionnaires" ADD COLUMN "copied_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "identity_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "identity_used_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "waves" ADD COLUMN "previous_wave_id" uuid;--> statement-breakpoint
ALTER TABLE "analysis_parameters" ADD CONSTRAINT "analysis_parameters_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analysis_parameters" ADD CONSTRAINT "analysis_parameters_wave_id_waves_id_fk" FOREIGN KEY ("wave_id") REFERENCES "public"."waves"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analysis_person_roles" ADD CONSTRAINT "analysis_person_roles_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analysis_person_roles" ADD CONSTRAINT "analysis_person_roles_wave_id_waves_id_fk" FOREIGN KEY ("wave_id") REFERENCES "public"."waves"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analysis_person_roles" ADD CONSTRAINT "analysis_person_roles_run_id_analysis_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."analysis_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analysis_person_roles" ADD CONSTRAINT "analysis_person_roles_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analysis_results" ADD CONSTRAINT "analysis_results_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analysis_results" ADD CONSTRAINT "analysis_results_wave_id_waves_id_fk" FOREIGN KEY ("wave_id") REFERENCES "public"."waves"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analysis_results" ADD CONSTRAINT "analysis_results_run_id_analysis_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."analysis_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analysis_runs" ADD CONSTRAINT "analysis_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analysis_runs" ADD CONSTRAINT "analysis_runs_wave_id_waves_id_fk" FOREIGN KEY ("wave_id") REFERENCES "public"."waves"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analysis_steps" ADD CONSTRAINT "analysis_steps_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "analysis_steps" ADD CONSTRAINT "analysis_steps_wave_id_waves_id_fk" FOREIGN KEY ("wave_id") REFERENCES "public"."waves"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "findings" ADD CONSTRAINT "findings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "findings" ADD CONSTRAINT "findings_wave_id_waves_id_fk" FOREIGN KEY ("wave_id") REFERENCES "public"."waves"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "findings" ADD CONSTRAINT "findings_run_id_analysis_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."analysis_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_program_units" ADD CONSTRAINT "follow_up_program_units_program_id_follow_up_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."follow_up_programs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_program_units" ADD CONSTRAINT "follow_up_program_units_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_program_units" ADD CONSTRAINT "follow_up_program_units_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_programs" ADD CONSTRAINT "follow_up_programs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_programs" ADD CONSTRAINT "follow_up_programs_wave_id_waves_id_fk" FOREIGN KEY ("wave_id") REFERENCES "public"."waves"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_programs" ADD CONSTRAINT "follow_up_programs_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_programs" ADD CONSTRAINT "follow_up_programs_finding_id_findings_id_fk" FOREIGN KEY ("finding_id") REFERENCES "public"."findings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_programs" ADD CONSTRAINT "follow_up_programs_owner_employee_id_employees_id_fk" FOREIGN KEY ("owner_employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_programs" ADD CONSTRAINT "follow_up_programs_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_updates" ADD CONSTRAINT "follow_up_updates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_updates" ADD CONSTRAINT "follow_up_updates_program_id_follow_up_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."follow_up_programs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_updates" ADD CONSTRAINT "follow_up_updates_individual_id_individual_follow_ups_id_fk" FOREIGN KEY ("individual_id") REFERENCES "public"."individual_follow_ups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity_access_events" ADD CONSTRAINT "identity_access_events_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity_access_events" ADD CONSTRAINT "identity_access_events_wave_id_waves_id_fk" FOREIGN KEY ("wave_id") REFERENCES "public"."waves"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity_access_events" ADD CONSTRAINT "identity_access_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity_access_events" ADD CONSTRAINT "identity_access_events_access_session_id_identity_access_sessions_id_fk" FOREIGN KEY ("access_session_id") REFERENCES "public"."identity_access_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity_access_sessions" ADD CONSTRAINT "identity_access_sessions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity_access_sessions" ADD CONSTRAINT "identity_access_sessions_wave_id_waves_id_fk" FOREIGN KEY ("wave_id") REFERENCES "public"."waves"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity_access_sessions" ADD CONSTRAINT "identity_access_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "identity_access_sessions" ADD CONSTRAINT "identity_access_sessions_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "individual_follow_ups" ADD CONSTRAINT "individual_follow_ups_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "individual_follow_ups" ADD CONSTRAINT "individual_follow_ups_wave_id_waves_id_fk" FOREIGN KEY ("wave_id") REFERENCES "public"."waves"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "individual_follow_ups" ADD CONSTRAINT "individual_follow_ups_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "individual_follow_ups" ADD CONSTRAINT "individual_follow_ups_respondent_id_respondents_id_fk" FOREIGN KEY ("respondent_id") REFERENCES "public"."respondents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "individual_follow_ups" ADD CONSTRAINT "individual_follow_ups_supervisor_user_id_users_id_fk" FOREIGN KEY ("supervisor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_deliveries" ADD CONSTRAINT "notice_deliveries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_deliveries" ADD CONSTRAINT "notice_deliveries_wave_id_waves_id_fk" FOREIGN KEY ("wave_id") REFERENCES "public"."waves"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice_deliveries" ADD CONSTRAINT "notice_deliveries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_test_inputs" ADD CONSTRAINT "quality_test_inputs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_test_inputs" ADD CONSTRAINT "quality_test_inputs_wave_id_waves_id_fk" FOREIGN KEY ("wave_id") REFERENCES "public"."waves"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "remeasure_reminders" ADD CONSTRAINT "remeasure_reminders_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "remeasure_reminders" ADD CONSTRAINT "remeasure_reminders_wave_id_waves_id_fk" FOREIGN KEY ("wave_id") REFERENCES "public"."waves"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_downloads" ADD CONSTRAINT "report_downloads_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_downloads" ADD CONSTRAINT "report_downloads_wave_id_waves_id_fk" FOREIGN KEY ("wave_id") REFERENCES "public"."waves"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_downloads" ADD CONSTRAINT "report_downloads_version_id_result_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."result_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_downloads" ADD CONSTRAINT "report_downloads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_downloads" ADD CONSTRAINT "report_downloads_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_versions" ADD CONSTRAINT "result_versions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_versions" ADD CONSTRAINT "result_versions_wave_id_waves_id_fk" FOREIGN KEY ("wave_id") REFERENCES "public"."waves"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_versions" ADD CONSTRAINT "result_versions_run_id_analysis_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."analysis_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "triangulation_files" ADD CONSTRAINT "triangulation_files_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "triangulation_files" ADD CONSTRAINT "triangulation_files_wave_id_waves_id_fk" FOREIGN KEY ("wave_id") REFERENCES "public"."waves"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "triangulation_links" ADD CONSTRAINT "triangulation_links_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "triangulation_links" ADD CONSTRAINT "triangulation_links_wave_id_waves_id_fk" FOREIGN KEY ("wave_id") REFERENCES "public"."waves"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "triangulation_links" ADD CONSTRAINT "triangulation_links_file_id_triangulation_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."triangulation_files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "triangulation_links" ADD CONSTRAINT "triangulation_links_finding_id_findings_id_fk" FOREIGN KEY ("finding_id") REFERENCES "public"."findings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "triangulation_links" ADD CONSTRAINT "triangulation_links_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_work_natures" ADD CONSTRAINT "unit_work_natures_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_work_natures" ADD CONSTRAINT "unit_work_natures_wave_id_waves_id_fk" FOREIGN KEY ("wave_id") REFERENCES "public"."waves"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_work_natures" ADD CONSTRAINT "unit_work_natures_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_work_natures" ADD CONSTRAINT "unit_work_natures_head_employee_id_employees_id_fk" FOREIGN KEY ("head_employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "analysis_person_roles_company_idx" ON "analysis_person_roles" USING btree ("company_id","wave_id");--> statement-breakpoint
CREATE UNIQUE INDEX "analysis_results_uq" ON "analysis_results" USING btree ("run_id","scope","scope_key","network");--> statement-breakpoint
CREATE INDEX "analysis_results_company_idx" ON "analysis_results" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "analysis_runs_wave_idx" ON "analysis_runs" USING btree ("wave_id","created_at");--> statement-breakpoint
CREATE INDEX "analysis_runs_company_idx" ON "analysis_runs" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "findings_wave_code_uq" ON "findings" USING btree ("wave_id","code");--> statement-breakpoint
CREATE INDEX "findings_company_idx" ON "findings" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "follow_up_programs_wave_idx" ON "follow_up_programs" USING btree ("company_id","wave_id");--> statement-breakpoint
CREATE INDEX "follow_up_updates_program_idx" ON "follow_up_updates" USING btree ("program_id");--> statement-breakpoint
CREATE INDEX "follow_up_updates_individual_idx" ON "follow_up_updates" USING btree ("individual_id");--> statement-breakpoint
CREATE INDEX "identity_access_events_company_idx" ON "identity_access_events" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "identity_access_events_user_idx" ON "identity_access_events" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "identity_access_sessions_company_idx" ON "identity_access_sessions" USING btree ("company_id","opened_at");--> statement-breakpoint
CREATE INDEX "identity_access_sessions_user_idx" ON "identity_access_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "individual_follow_ups_company_idx" ON "individual_follow_ups" USING btree ("company_id","wave_id");--> statement-breakpoint
CREATE INDEX "individual_follow_ups_supervisor_idx" ON "individual_follow_ups" USING btree ("supervisor_user_id");--> statement-breakpoint
CREATE INDEX "notice_deliveries_ref_idx" ON "notice_deliveries" USING btree ("ref_id");--> statement-breakpoint
CREATE INDEX "notice_deliveries_company_idx" ON "notice_deliveries" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "remeasure_reminders_wave_kind_uq" ON "remeasure_reminders" USING btree ("wave_id","kind");--> statement-breakpoint
CREATE INDEX "remeasure_reminders_due_idx" ON "remeasure_reminders" USING btree ("status","send_at");--> statement-breakpoint
CREATE INDEX "report_downloads_company_idx" ON "report_downloads" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE INDEX "report_downloads_version_idx" ON "report_downloads" USING btree ("version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "result_versions_wave_version_uq" ON "result_versions" USING btree ("wave_id","version");--> statement-breakpoint
CREATE INDEX "result_versions_company_idx" ON "result_versions" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "triangulation_files_wave_idx" ON "triangulation_files" USING btree ("company_id","wave_id");--> statement-breakpoint
CREATE INDEX "triangulation_links_wave_idx" ON "triangulation_links" USING btree ("company_id","wave_id");--> statement-breakpoint
CREATE INDEX "triangulation_links_finding_idx" ON "triangulation_links" USING btree ("finding_id");--> statement-breakpoint
CREATE INDEX "unit_work_natures_company_idx" ON "unit_work_natures" USING btree ("company_id");