ALTER TABLE "decline_reasons" ALTER COLUMN "reason" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "decline_reasons" ADD COLUMN "category" text DEFAULT 'lainnya' NOT NULL;