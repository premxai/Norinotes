CREATE TABLE "application_sends" (
	"application_id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"step" text DEFAULT 'waiting' NOT NULL,
	"step_at" timestamp with time zone DEFAULT now() NOT NULL,
	"queued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease" uuid,
	"lease_until" timestamp with time zone,
	"pressed_at" timestamp with time zone,
	"code_since" timestamp with time zone,
	"to_read" boolean DEFAULT false NOT NULL,
	"message" text
);
--> statement-breakpoint
ALTER TABLE "application_sends" ADD CONSTRAINT "application_sends_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "application_sends" ADD CONSTRAINT "application_sends_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "application_sends_user_step_idx" ON "application_sends" USING btree ("user_id","step");
--> statement-breakpoint
-- API-only, as every other table since 0033.
ALTER TABLE public.application_sends ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN
    CREATE POLICY nori_backend_only ON public.application_sends AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
    REVOKE ALL ON public.application_sends FROM anon, authenticated, PUBLIC;
  END IF;
END $$;
