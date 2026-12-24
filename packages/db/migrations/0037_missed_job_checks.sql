CREATE TABLE "missed_job_checks" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"ran_at" timestamp with time zone DEFAULT now() NOT NULL,
	"summary" jsonb,
	"error" text
);
--> statement-breakpoint
-- API-only, as every other table since 0033.
ALTER TABLE public.missed_job_checks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN
    CREATE POLICY nori_backend_only ON public.missed_job_checks AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
    REVOKE ALL ON public.missed_job_checks FROM anon, authenticated, PUBLIC;
  END IF;
END $$;
