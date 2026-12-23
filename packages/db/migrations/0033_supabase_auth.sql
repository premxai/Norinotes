-- No email backfill: never attach an old account to a new identity.
ALTER TABLE public.users ALTER COLUMN password_hash DROP NOT NULL,
  ADD COLUMN auth_id uuid CHECK (auth_id = id);
--> statement-breakpoint
-- Outlive both cascades and API crashes. No user FK by design.
CREATE TABLE public.account_file_cleanup (
  owner_id uuid NOT NULL,
  target text NOT NULL CHECK (target IN ('api','worker')),
  legacy text[] NOT NULL,
  retry_at timestamptz NOT NULL DEFAULT now(),
  first_pass timestamptz,
  PRIMARY KEY(owner_id, target)
);
--> statement-breakpoint
CREATE FUNCTION public.queue_account_files() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  keys text[];
BEGIN
  -- Only exact legacy object names carrying the owning application UUID.
  SELECT array(SELECT DISTINCT name FROM (
    SELECT a.id, regexp_replace(f.file_path, '^.*[/\\]', '') AS name
    FROM public.applications a
    CROSS JOIN LATERAL (
      SELECT a.receipt->>'screenshotPath' AS file_path UNION ALL SELECT a.receipt->>'tracePath'
      UNION ALL SELECT e.data->>'screenshotPath' FROM public.run_events e WHERE e.application_id=a.id
      UNION ALL SELECT e.data->>'tracePath' FROM public.run_events e WHERE e.application_id=a.id
    ) f WHERE a.user_id=OLD.id
  ) files WHERE name LIKE id::text || '-%' AND name ~ '^[a-zA-Z0-9_.-]+$') INTO keys;
  INSERT INTO public.account_file_cleanup(owner_id,target,legacy)
    VALUES (OLD.id,'api',keys),(OLD.id,'worker',keys);
  RETURN OLD;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.queue_account_files() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER account_file_erasure BEFORE DELETE ON public.users
  FOR EACH ROW WHEN (OLD.auth_id IS NOT NULL) EXECUTE FUNCTION public.queue_account_files();
--> statement-breakpoint
DO $$
DECLARE
  t record;
BEGIN
  IF to_regclass('auth.users') IS NOT NULL THEN
    ALTER TABLE public.users ADD CONSTRAINT users_auth_fk FOREIGN KEY (auth_id)
      REFERENCES auth.users(id) ON DELETE CASCADE;
  END IF;

  -- Nori is API-only. Even a later permissive policy cannot grant direct tenant access.
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN
      EXECUTE format('CREATE POLICY nori_backend_only ON public.%I AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false)', t.tablename);
      EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated, PUBLIC', t.tablename);
    END IF;
  END LOOP;
  IF to_regclass('storage.objects') IS NOT NULL THEN
    IF EXISTS (SELECT FROM storage.buckets WHERE id='artifacts' AND public) THEN
      RAISE EXCEPTION 'Make artifacts private before cutover';
    END IF;
    CREATE POLICY nori_private_artifacts ON storage.objects AS RESTRICTIVE
      FOR ALL TO anon, authenticated USING (bucket_id <> 'artifacts') WITH CHECK (bucket_id <> 'artifacts');
  END IF;
END $$;
