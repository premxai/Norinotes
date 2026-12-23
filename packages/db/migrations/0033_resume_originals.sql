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
