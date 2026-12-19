ALTER TABLE shortlist
  ADD COLUMN lane text NOT NULL DEFAULT 'review',
  ADD COLUMN lane_reason text,
  ADD COLUMN flags jsonb NOT NULL DEFAULT '{}'::jsonb;
--> statement-breakpoint
CREATE INDEX shortlist_user_lane_fit_idx ON shortlist (user_id, status, lane, fit DESC);
--> statement-breakpoint
ALTER TABLE apply_batches ADD COLUMN explicitly_selected boolean NOT NULL DEFAULT false;
