ALTER TABLE "respondents" ADD COLUMN "added_late_at" timestamp with time zone;--> statement-breakpoint
-- Peserta yang sebelumnya ditambahkan manual oleh tim HCC (tercatat di audit) ikut ditandai susulan.
UPDATE "respondents" r SET "added_late_at" = a."created_at"
FROM "audit_logs" a
WHERE a."action" = 'tambah_peserta_susulan' AND a."object_type" = 'respondent' AND a."object_id" = r."id"::text AND r."added_late_at" IS NULL;
