import { queryRows, sql, type Db } from "@norinote/db";
import type { SessionUser } from "../types.js";

// Closed list: never export provider credentials, auth tokens or the ATS vault.
const owned = [
  "profiles", "lanes", "career_points", "career_edges", "graph_sources", "evidence_revisions",
  "shortlist", "saved_jobs", "job_bookmarks", "apply_batches", "applications", "answer_bank",
  "inbox_addresses", "inbox_messages", "channels", "channel_messages", "outcome_events",
  "nori_chat_messages", "llm_usage", "firecrawl_usage",
];

export async function exportAccount(db: Db, user: SessionUser) {
  const data: Record<string, unknown> = { user };
  for (const table of owned) {
    data[table] = await queryRows(db, sql`SELECT * FROM ${sql.identifier(table)} WHERE user_id = ${user.id}`);
  }
  data.ats_accounts = await queryRows(db, sql`SELECT id, tenant_host, company_name, ats_type, email, status, created_at
    FROM ats_accounts WHERE user_id = ${user.id}`);
  for (const table of ["resumes", "outcomes"]) {
    data[table] = await queryRows(db, sql`SELECT child.* FROM ${sql.identifier(table)} child
      JOIN applications a ON a.id = child.application_id WHERE a.user_id = ${user.id}`);
  }
  return data;
}
