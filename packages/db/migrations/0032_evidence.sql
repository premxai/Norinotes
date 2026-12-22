ALTER TABLE users ADD COLUMN evidence_version integer NOT NULL DEFAULT 0,
  ADD COLUMN resume_corrected boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE graph_sources ADD COLUMN generation integer NOT NULL DEFAULT 0,
  ADD COLUMN fingerprint text, ADD COLUMN incomplete boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT graph_source_owner UNIQUE(user_id,id);
--> statement-breakpoint
ALTER TABLE career_points ADD COLUMN revision integer NOT NULL DEFAULT 1,
  ADD COLUMN periods jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN claim_id uuid, ADD COLUMN source_version text, ADD COLUMN item_key text,
  ADD COLUMN replaces uuid, ADD COLUMN disputed text[] NOT NULL DEFAULT '{}',
  ADD COLUMN corrected text[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT point_owner UNIQUE(user_id,id);
--> statement-breakpoint
UPDATE career_points SET corrected = ARRAY['text']
WHERE source = 'linkedin_export' AND review_status = 'verified' AND derived_from IS NULL
  AND lower(source_ref) LIKE '%.csv' AND source_quote IS NOT NULL AND text <> source_quote;
--> statement-breakpoint
ALTER TABLE career_points ADD CONSTRAINT source_owner FOREIGN KEY(user_id,graph_source_id)
  REFERENCES graph_sources(user_id,id) ON DELETE CASCADE NOT VALID,
  ADD CONSTRAINT derived_owner FOREIGN KEY(user_id,derived_from)
  REFERENCES career_points(user_id,id) ON DELETE CASCADE NOT VALID,
  ADD CONSTRAINT replacement_owner FOREIGN KEY(user_id,replaces)
  REFERENCES career_points(user_id,id) ON DELETE CASCADE NOT VALID;
--> statement-breakpoint
ALTER TABLE career_edges ADD CONSTRAINT from_owner FOREIGN KEY(user_id,from_point_id)
  REFERENCES career_points(user_id,id) ON DELETE CASCADE NOT VALID,
  ADD CONSTRAINT to_owner FOREIGN KEY(user_id,to_point_id)
  REFERENCES career_points(user_id,id) ON DELETE CASCADE NOT VALID;
--> statement-breakpoint
ALTER TABLE career_point_embeddings ADD COLUMN revision integer NOT NULL DEFAULT 1,
  ADD CONSTRAINT vector_owner FOREIGN KEY(user_id,career_point_id)
  REFERENCES career_points(user_id,id) ON DELETE CASCADE NOT VALID;
--> statement-breakpoint
CREATE TABLE evidence_revisions (
  user_id uuid NOT NULL, point_id uuid NOT NULL, revision integer NOT NULL,
  claim_id uuid NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now(),
  superseded_at timestamptz, actor text NOT NULL, decision text NOT NULL, snapshot jsonb NOT NULL,
  PRIMARY KEY(user_id,point_id,revision),
  FOREIGN KEY(user_id,point_id) REFERENCES career_points(user_id,id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX evidence_claim ON evidence_revisions(user_id,claim_id,recorded_at);
--> statement-breakpoint
-- Legacy timestamps record observation, not an inferred review. Keep every point and decision.
INSERT INTO evidence_revisions(user_id,point_id,revision,claim_id,actor,decision,snapshot)
SELECT user_id,id,1,id,'unknown',review_status,to_jsonb(p) FROM career_points p WHERE derived_from IS NULL;
--> statement-breakpoint
CREATE TABLE evidence_rebuilds (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, version integer NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE resumes ADD COLUMN evidence_version integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE answer_bank ADD COLUMN evidence_version integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE shortlist ADD COLUMN evidence_version integer NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE FUNCTION evidence_before() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.derived_from IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.claim_id := coalesce(NEW.claim_id, NEW.id);
    IF NEW.source NOT IN ('user','resume') THEN NEW.review_status := 'pending_review'; END IF;
  ELSE
    IF NEW.user_id <> OLD.user_id THEN RAISE EXCEPTION 'Cannot transfer evidence'; END IF;
    NEW.revision := OLD.revision + 1;
    NEW.claim_id := coalesce(NEW.claim_id, OLD.id);
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER evidence_prepare BEFORE INSERT OR UPDATE ON career_points FOR EACH ROW EXECUTE FUNCTION evidence_before();
--> statement-breakpoint
CREATE FUNCTION evidence_after() RETURNS trigger LANGUAGE plpgsql AS $$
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
  UPDATE applications SET status='failed', resume_id=NULL, approved_at=NULL, prepared_at=NULL,
    answers_before_graph_review=NULLIF(coalesce(answers_before_graph_review,'{}'::jsonb) || answers,'{}'::jsonb),
    answers='{}', pending_questions='[]', receipt=NULL, updated_at=now(),
    error='Career evidence changed. Retry to prepare a fresh application.'
    WHERE user_id=owner_id AND submitted_at IS NULL AND status <> 'submitted'
      AND (resume_id IS NOT NULL OR status IN ('preparing','prepared') OR answers <> '{}')
      AND receipt->>'submitClicked' IS DISTINCT FROM 'true';
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER evidence_record AFTER INSERT OR UPDATE OR DELETE ON career_points FOR EACH ROW EXECUTE FUNCTION evidence_after();
