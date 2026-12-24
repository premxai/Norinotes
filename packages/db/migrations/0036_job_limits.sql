CREATE TABLE "job_seen" (
	"company_id" uuid NOT NULL,
	"key" bigint NOT NULL,
	"known_at" timestamp with time zone NOT NULL,
	"gone_at" timestamp with time zone,
	"reason" text NOT NULL,
	"title_key" bigint NOT NULL,
	"repost_key" bigint,
	CONSTRAINT "job_seen_company_id_key_pk" PRIMARY KEY("company_id","key")
);
--> statement-breakpoint
CREATE TABLE "job_storage" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"jobs" integer DEFAULT 0 NOT NULL,
	"descriptions" integer DEFAULT 0 NOT NULL,
	"matching" integer DEFAULT 0 NOT NULL,
	"text_floor" timestamp with time zone,
	"matching_floor" timestamp with time zone,
	"matching_floor_suited" timestamp with time zone,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_storage_one_row" CHECK ("id" = 1)
);
--> statement-breakpoint
ALTER TABLE "job_seen" ADD CONSTRAINT "job_seen_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "job_seen_gone_idx" ON "job_seen" USING btree ("gone_at") WHERE "gone_at" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "job_bookmarks_job_idx" ON "job_bookmarks" USING btree ("job_id");
--> statement-breakpoint
-- Deleting a job looks for reposts that point to it: without this, every delete reads the whole table.
CREATE INDEX "jobs_repost_of_idx" ON "jobs" USING btree ("repost_of_job_id") WHERE "repost_of_job_id" IS NOT NULL;
--> statement-breakpoint
-- API-only, as every other table since 0033.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['job_seen', 'job_storage']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN
      EXECUTE format('CREATE POLICY nori_backend_only ON public.%I AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false)', t);
      EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated, PUBLIC', t);
    END IF;
  END LOOP;
END $$;
