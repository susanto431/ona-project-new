CREATE TABLE "answer_values" (
	"company_id" uuid NOT NULL,
	"respondent_id" uuid NOT NULL,
	"questionnaire_id" uuid NOT NULL,
	"item_code" text NOT NULL,
	"yes_no" boolean,
	"unit_ids" jsonb,
	"text" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "answer_values_respondent_id_item_code_pk" PRIMARY KEY("respondent_id","item_code")
);
--> statement-breakpoint
ALTER TABLE "question_bank" ADD COLUMN "kind" text DEFAULT 'rekan' NOT NULL;--> statement-breakpoint
ALTER TABLE "question_bank" ADD COLUMN "max_units" integer;--> statement-breakpoint
ALTER TABLE "questionnaires" ADD COLUMN "corrections" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "answer_values" ADD CONSTRAINT "answer_values_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer_values" ADD CONSTRAINT "answer_values_respondent_id_respondents_id_fk" FOREIGN KEY ("respondent_id") REFERENCES "public"."respondents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer_values" ADD CONSTRAINT "answer_values_questionnaire_id_questionnaires_id_fk" FOREIGN KEY ("questionnaire_id") REFERENCES "public"."questionnaires"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "answer_values_company_idx" ON "answer_values" USING btree ("company_id");