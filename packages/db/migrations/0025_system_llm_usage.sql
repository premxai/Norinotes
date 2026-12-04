CREATE TABLE IF NOT EXISTS "system_llm_usage" (
  "day" date NOT NULL,
  "model" text NOT NULL,
  "prompt_tokens" bigint DEFAULT 0 NOT NULL,
  "completion_tokens" bigint DEFAULT 0 NOT NULL,
  "cached_tokens" bigint DEFAULT 0 NOT NULL,
  "cost_micros" bigint DEFAULT 0 NOT NULL,
  "calls" integer DEFAULT 0 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "system_llm_usage_day_model_pk" PRIMARY KEY("day","model")
);
