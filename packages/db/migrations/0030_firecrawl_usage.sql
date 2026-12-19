CREATE TABLE "firecrawl_usage" (
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "day" date NOT NULL,
  "credits" integer NOT NULL,
  PRIMARY KEY ("user_id", "day")
);
