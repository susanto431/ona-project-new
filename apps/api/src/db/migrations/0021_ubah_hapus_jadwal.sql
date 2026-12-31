ALTER TABLE "waves" ADD COLUMN "cancelled_by" uuid;--> statement-breakpoint
ALTER TABLE "waves" ADD COLUMN "cancel_note" text;--> statement-breakpoint
ALTER TABLE "waves" ADD COLUMN "schedule_rules" jsonb;