ALTER TABLE career_points
  ADD COLUMN review_status text NOT NULL DEFAULT 'verified' CHECK (review_status IN ('verified','pending_review','rejected')),
  ADD COLUMN confidence real NOT NULL DEFAULT 1 CHECK (confidence BETWEEN 0 AND 1),
  ADD COLUMN external_id text,
  ADD COLUMN derived_from uuid REFERENCES career_points(id) ON DELETE CASCADE;
--> statement-breakpoint
UPDATE career_points SET review_status = 'pending_review' WHERE source NOT IN ('resume','user');
--> statement-breakpoint
CREATE UNIQUE INDEX career_points_external_uq ON career_points(user_id, graph_source_id, external_id);
--> statement-breakpoint
CREATE INDEX career_points_derived_idx ON career_points(derived_from);
--> statement-breakpoint
CREATE TABLE career_edges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  from_point_id uuid NOT NULL REFERENCES career_points(id) ON DELETE CASCADE,
  to_point_id uuid NOT NULL REFERENCES career_points(id) ON DELETE CASCADE,
  relation text NOT NULL CHECK (relation IN ('part_of','exercised_in','evidence_for')),
  depth text NOT NULL DEFAULT 'primary' CHECK (depth IN ('primary','secondary','mention')),
  months integer CHECK (months >= 0),
  provenance text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX career_edges_relation_uq ON career_edges(user_id, from_point_id, to_point_id, relation);
--> statement-breakpoint
-- Scores can reflect imported evidence even when no individual point ID was retained.
UPDATE shortlist SET fit = 0, fit_map = '[]', reasons = '{}', lane = 'hidden',
  lane_reason = 'Awaiting a fresh match with verified facts'
WHERE status IN ('new','maybe')
  AND user_id IN (SELECT user_id FROM career_points WHERE review_status = 'pending_review');
--> statement-breakpoint
-- Do not let a prepared PDF or cached form answers bypass review on approval or retry.
UPDATE applications a SET status = 'failed', resume_id = NULL, pending_questions = '[]',
  answers = COALESCE((
    SELECT jsonb_object_agg(item.key, item.value)
    FROM jsonb_each_text(a.answers) AS item
    WHERE NOT EXISTS (
      SELECT 1 FROM answer_bank b WHERE b.user_id = a.user_id AND b.source = 'model' AND b.answer = item.value
    ) AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(a.receipt->'prepared'->'drafted') AS draft
      WHERE item.key = 'field:' || (draft->>'key') AND item.value = draft->>'value'
    )
  ), '{}'::jsonb),
  prepared_at = NULL, approved_at = NULL, updated_at = now(),
  error = 'Career Graph verification changed. Review imported facts and retry to prepare a fresh application.'
WHERE submitted_at IS NULL AND status <> 'submitted'
  AND (resume_id IS NOT NULL OR answers <> '{}' OR status IN ('preparing','prepared'))
  AND user_id IN (SELECT user_id FROM career_points WHERE review_status = 'pending_review');
--> statement-breakpoint
DELETE FROM answer_bank WHERE source = 'model'
  AND user_id IN (SELECT user_id FROM career_points WHERE review_status = 'pending_review');
