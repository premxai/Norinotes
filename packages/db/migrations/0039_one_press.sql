-- The one record that Submit was pressed for an application, or may have been (packages/apply/src/press.ts). Open from before the press until
-- the person says that it was not sent. The receipt keeps the story; whether Nori may press is decided here alone.
ALTER TABLE "applications" ADD COLUMN "press_open_at" timestamp with time zone;
--> statement-breakpoint
-- The tab (its lease) or the server's run that pressed: only it may go on, with an emailed code. Null: the person, or not known.
ALTER TABLE "applications" ADD COLUMN "press_holder" text;
--> statement-breakpoint
-- How often the person said that it was not sent, and when last: a press from before that is answered, however late its word comes.
ALTER TABLE "applications" ADD COLUMN "press_answers" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "press_answered_at" timestamp with time zone;
--> statement-breakpoint
UPDATE applications SET press_open_at = updated_at WHERE receipt->>'submitClicked' = 'true' OR receipt->>'chromeClickedAt' IS NOT NULL;
--> statement-breakpoint
-- Whatever writes to an application: a press that is marked on its receipt opens the record, and nothing closes it but the person's answer.
CREATE FUNCTION public.keep_press() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  marked boolean := coalesce(NEW.receipt->>'submitClicked' = 'true', false) OR NEW.receipt->>'chromeClickedAt' IS NOT NULL;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.press_open_at IS NOT NULL AND NEW.press_open_at IS NULL AND NEW.press_answers <= OLD.press_answers THEN
      RAISE EXCEPTION 'application %: only the person''s answer closes a press', NEW.id;
    END IF;
  END IF;
  IF marked AND NEW.press_open_at IS NULL THEN NEW.press_open_at := now(); END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER applications_keep_press BEFORE INSERT OR UPDATE ON applications FOR EACH ROW EXECUTE FUNCTION public.keep_press();
--> statement-breakpoint
-- As in 0038; a changed career fact leaves an application alone while the record is open, whatever its receipt says.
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
      AND press_open_at IS NULL
    RETURNING id)
  UPDATE application_sends s SET step='done', lease=NULL, lease_until=NULL FROM stopped WHERE s.application_id=stopped.id;
  RETURN NULL;
END $$;
