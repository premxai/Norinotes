ALTER TABLE profiles ADD COLUMN resume_upload_count integer NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE resume_originals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version integer NOT NULL,
  filename text NOT NULL,
  byte_size integer NOT NULL,
  sha256 text NOT NULL,
  file_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE resume_originals ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE UNIQUE INDEX resume_originals_owner_version ON resume_originals(user_id, version);

--> statement-breakpoint
-- This table holds file keys. 0033 locks every table that existed then; give this later one the same API-only guard.
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') AND EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE POLICY nori_backend_only ON public.resume_originals AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
    REVOKE ALL ON public.resume_originals FROM anon, authenticated, PUBLIC;
  END IF;
END $$;
