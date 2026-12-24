import { sql, type Db } from "@norinote/db";

/** Keep firstSeenAt as the collector's clock. Freshness uses the inherited posting date. */
export async function linkRepost(db: Pick<Db, "execute">, jobId: string): Promise<void> {
  await db.execute(sql`
    WITH nearest AS (
      SELECT old.id, coalesce(old.original_posted_at, old.posted_at, old.first_seen_at) AS original,
             prev.embedding <=> current_vec.embedding AS distance
      FROM jobs j
      JOIN job_embeddings current_vec ON current_vec.job_id = j.id
      JOIN jobs old ON old.company_id = j.company_id AND old.id <> j.id
      JOIN job_embeddings prev ON prev.job_id = old.id AND prev.model = current_vec.model
      WHERE j.id = ${jobId}
        AND old.first_seen_at >= j.first_seen_at - interval '120 days'
        AND (old.first_seen_at < j.first_seen_at OR
          (old.first_seen_at = j.first_seen_at AND old.posted_at < j.posted_at))
      ORDER BY distance, original, old.id LIMIT 1
    )
    UPDATE jobs j SET repost_of_job_id = nearest.id,
      original_posted_at = least(nearest.original, j.posted_at, j.first_seen_at, j.original_posted_at)
    FROM nearest WHERE j.id = ${jobId} AND nearest.distance <= 0.08
  `);
  // A closed posting whose row is gone has no embedding left: the same title and place at the same company stands in.
  await db.execute(sql`
    UPDATE jobs j SET original_posted_at = least(s.known_at, j.posted_at, j.first_seen_at)
    FROM (SELECT min(s.known_at) AS known_at FROM jobs j JOIN job_seen s ON s.company_id = j.company_id
      AND s.repost_key = hashtextextended(j.dedupe_key, 0) AND s.gone_at IS NOT NULL
      WHERE j.id = ${jobId} AND s.known_at < j.first_seen_at AND s.known_at >= j.first_seen_at - interval '120 days') s
    WHERE j.id = ${jobId} AND s.known_at IS NOT NULL AND j.original_posted_at IS NULL
  `);
}
