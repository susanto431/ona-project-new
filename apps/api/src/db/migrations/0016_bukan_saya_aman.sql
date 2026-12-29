CREATE TYPE "public"."not_me_status" AS ENUM('pending', 'sent', 'cancelled');--> statement-breakpoint
CREATE TABLE "not_me_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"respondent_id" uuid NOT NULL,
	"status" "not_me_status" DEFAULT 'pending' NOT NULL,
	"ip" text,
	"decided_at" timestamp with time zone,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "not_me_reports" ADD CONSTRAINT "not_me_reports_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "not_me_reports" ADD CONSTRAINT "not_me_reports_respondent_id_respondents_id_fk" FOREIGN KEY ("respondent_id") REFERENCES "public"."respondents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "not_me_reports_status_idx" ON "not_me_reports" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "not_me_reports_respondent_idx" ON "not_me_reports" USING btree ("respondent_id");--> statement-breakpoint
-- MVP-B1d: "dibuka" kini berarti orangnya menekan Mulai, bukan halaman sambutan dimuat (pemindai email ikut memuat).
-- Data lama dihitung ulang dari tindakan yang pasti dilakukan orangnya: menyetujui pemberitahuan / tidak ikut, mulai, kirim.
-- Yang belum pernah melakukan semua itu dikosongkan. Pemilik akun (masuk dengan kata sandi) tidak diubah.
UPDATE "respondents" r SET "last_opened_at" = GREATEST(
  (SELECT max(c."created_at") FROM "consents" c WHERE c."respondent_id" = r."id"),
  r."started_at",
  r."submitted_at"
)
WHERE r."channel" <> 'account';
