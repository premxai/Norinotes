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
--> statement-breakpoint
-- As in 0032 (and run as in 0034), with three changes: an application the person pressed Submit on in their own Chrome is kept, like one
-- Nori pressed, because the employer may have it; one that is stopped here loses its place in the sending line; and one that had failed
-- before keeps its time, so it is not news again.
CREATE OR REPLACE FUNCTION public.evidence_after() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  owner_id uuid := coalesce(NEW.user_id, OLD.user_id);
  v integer;
BEGIN
  IF coalesce(NEW.derived_from, OLD.derived_from) IS NOT NULL THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' THEN
    UPDATE evidence_revisions SET superseded_at = now()
      WHERE user_id = OLD.user_id AND point_id = OLD.id AND revision = OLD.revision;
    DELETE FROM career_point_embeddings WHERE career_point_id = OLD.id;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.review_status = 'rejected' THEN
    UPDATE evidence_revisions SET snapshot='{}' WHERE user_id=owner_id AND point_id=NEW.id;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    INSERT INTO evidence_revisions(user_id,point_id,revision,claim_id,actor,decision,snapshot)
    VALUES(owner_id,NEW.id,NEW.revision,NEW.claim_id,
      CASE WHEN TG_OP = 'INSERT' AND NEW.source <> 'user' THEN 'extractor'
           WHEN NEW.disputed IS DISTINCT FROM OLD.disputed AND cardinality(NEW.disputed)>0 THEN 'refresh'
           ELSE 'owner' END,NEW.review_status,
      CASE WHEN NEW.review_status='rejected' THEN '{}'::jsonb ELSE to_jsonb(NEW) END);
  END IF;
  IF NOT (coalesce(NEW.review_status='verified',false) OR coalesce(OLD.review_status='verified',false)) THEN RETURN NULL; END IF;
  UPDATE users SET evidence_version=evidence_version+1,
    resume_corrected=resume_corrected OR coalesce(OLD.source='resume',false)
    WHERE id=owner_id RETURNING evidence_version INTO v;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO evidence_rebuilds(user_id,version) VALUES(owner_id,v)
    ON CONFLICT(user_id) DO UPDATE SET version=excluded.version, requested_at=now();
  UPDATE shortlist SET fit=0, fit_map='[]', reasons='{}', lane='hidden', lane_reason='Refreshing evidence'
    WHERE user_id=owner_id AND status IN ('new','maybe') AND lane_reason IS DISTINCT FROM 'Refreshing evidence';
  DELETE FROM answer_bank WHERE user_id=owner_id AND source='model';
  WITH stopped AS (UPDATE applications SET status='failed', resume_id=NULL, approved_at=NULL, prepared_at=NULL,
    answers_before_graph_review=NULLIF(coalesce(answers_before_graph_review,'{}'::jsonb) || answers,'{}'::jsonb),
    answers='{}', pending_questions='[]', receipt=NULL, updated_at=CASE WHEN status='failed' THEN updated_at ELSE now() END,
    error='Career evidence changed. Retry to prepare a fresh application.'
    WHERE user_id=owner_id AND submitted_at IS NULL AND status <> 'submitted'
      AND (resume_id IS NOT NULL OR status IN ('preparing','prepared') OR answers <> '{}')
      AND receipt->>'submitClicked' IS DISTINCT FROM 'true'
      AND receipt->>'chromeClickedAt' IS NULL
    RETURNING id)
  UPDATE application_sends s SET step='done', lease=NULL, lease_until=NULL FROM stopped WHERE s.application_id=stopped.id;
  RETURN NULL;
END $$;
