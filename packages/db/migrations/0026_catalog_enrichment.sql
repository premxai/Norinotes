ALTER TABLE jobs
  ADD COLUMN pay_min_usd integer,
  ADD COLUMN pay_max_usd integer,
  ADD COLUMN pay_disclosed boolean NOT NULL DEFAULT false,
  ADD COLUMN original_posted_at timestamptz,
  ADD COLUMN repost_of_job_id uuid REFERENCES jobs(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE companies
  ADD COLUMN h1b_sponsored boolean,
  ADD COLUMN h1b_approvals_3y integer,
  ADD COLUMN headcount_band text,
  ADD COLUMN industry text;
--> statement-breakpoint
CREATE INDEX jobs_fresh_pay_idx ON jobs (closed_at, us, original_posted_at, pay_max_usd);
--> statement-breakpoint
CREATE INDEX job_specs_terms_idx ON job_specs USING gin (to_tsvector('simple', spec));
