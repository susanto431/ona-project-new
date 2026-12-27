ALTER TABLE "decline_reasons" ADD COLUMN "ref" text;--> statement-breakpoint
CREATE INDEX "decline_reasons_ref_idx" ON "decline_reasons" USING btree ("ref");