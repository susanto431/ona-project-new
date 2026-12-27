CREATE TABLE "global_question_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_company_id" uuid NOT NULL,
	"source_item_id" uuid NOT NULL,
	"network" text NOT NULL,
	"network_label" text NOT NULL,
	"aspect" text NOT NULL,
	"text" text NOT NULL,
	"status" text DEFAULT 'arsip' NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "question_bank" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" text NOT NULL,
	"network" text NOT NULL,
	"network_label" text NOT NULL,
	"network_desc" text,
	"aspect" text NOT NULL,
	"text" text NOT NULL,
	"based_on" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "global_question_items" ADD CONSTRAINT "global_question_items_source_company_id_companies_id_fk" FOREIGN KEY ("source_company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "global_question_items" ADD CONSTRAINT "global_question_items_source_item_id_question_bank_id_fk" FOREIGN KEY ("source_item_id") REFERENCES "public"."question_bank"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_bank" ADD CONSTRAINT "question_bank_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "question_bank_company_code_uq" ON "question_bank" USING btree ("company_id","code");