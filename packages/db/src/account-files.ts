import { rm } from "node:fs/promises";
import path from "node:path";
import { sql } from "drizzle-orm";
import { purgeArtifactBackups, userApplicationsDir, type FileStore } from "@norinote/shared/files";
import { queryRows, type Db } from "./client.js";

type Cleanup = { db: Db; target: "worker" | "api"; root: string; files: FileStore | null; production: boolean };

// Match queue_account_files in migration 0033 before the Auth cascade removes the legacy references.
export async function purgeAccountBackups(db: Db, owner: string) {
  if (!process.env.BACKUP_BUCKET) return purgeArtifactBackups(owner, []);
  const legacy = await queryRows<{ name: string }>(db, sql`
    SELECT DISTINCT name FROM (
      SELECT a.id, regexp_replace(f.file_path, '^.*[/\\\\]', '') AS name
      FROM applications a
      CROSS JOIN LATERAL (
        SELECT a.receipt->>'screenshotPath' AS file_path UNION ALL SELECT a.receipt->>'tracePath'
        UNION ALL SELECT e.data->>'screenshotPath' FROM run_events e WHERE e.application_id=a.id
        UNION ALL SELECT e.data->>'tracePath' FROM run_events e WHERE e.application_id=a.id
      ) f WHERE a.user_id=${owner}
    ) files WHERE name LIKE id::text || '-%' AND name ~ '^[a-zA-Z0-9_.-]+$'`);
  await purgeArtifactBackups(owner, legacy.map(({ name }) => name));
}

// A short lease handles concurrent instances and expires after a crash. A second sweep
// catches files from jobs that were still running at account deletion.
export async function deleteAccountFiles(ctx: Cleanup, owner?: string) {
  const { db, target, root, files } = ctx;
  const rows = await queryRows<{ owner_id: string; legacy: string[]; first_pass: Date | null }>(db, sql`
    UPDATE account_file_cleanup SET retry_at=now()+interval '2 minutes'
    WHERE target=${target} AND owner_id IN (
      SELECT owner_id FROM account_file_cleanup q WHERE target=${target} AND retry_at<=now()
      AND NOT EXISTS (SELECT 1 FROM users WHERE id=q.owner_id)
      ${owner ? sql`AND owner_id=${owner}` : sql``}
      ORDER BY retry_at LIMIT 10 FOR UPDATE SKIP LOCKED
    ) RETURNING owner_id, legacy, first_pass`);
  for (const row of rows) {
    try {
      const id = row.owner_id;
      // Provider deletions bypass the API precheck. Neither storage outage should block the other purge.
      const backupsRemoved = target !== "api" || await purgeArtifactBackups(id, row.legacy).then(() => true, () => false);
      if (target === "api" && ctx.production && !files) throw new Error("Storage unavailable");
      for (const key of row.legacy) {
        if (!/^[a-zA-Z0-9_.-]+$/.test(key)) throw new Error("Invalid file");
        await files?.deleteObject(key);
        await rm(path.join(root, key), { force: true });
      }
      let removed = 0;
      for (const dir of [`resumes/${id}`, userApplicationsDir(id)]) {
        removed += await files?.deletePrefix(dir + "/") ?? 0;
        await rm(path.join(root, dir), { recursive: true, force: true });
      }
      if (!backupsRemoved) throw new Error("Backup cleanup incomplete");
      if (row.first_pass && !removed) {
        await db.execute(sql`DELETE FROM account_file_cleanup WHERE owner_id=${id} AND target=${target}`);
      } else {
        await db.execute(sql`UPDATE account_file_cleanup SET first_pass=now(), retry_at=now()+interval '1 hour'
          WHERE owner_id=${id} AND target=${target}`);
      }
    } catch {
      console.warn("[accounts] file cleanup incomplete; retry scheduled");
    }
  }
}

export function startFileCleanup(ctx: Cleanup) {
  let running: Promise<void> | undefined;
  const sweep = () => {
    running ??= deleteAccountFiles(ctx).catch(() => {
      console.warn("[accounts] cleanup queue unavailable; retry scheduled");
    }).finally(() => { running = undefined; });
  };
  const timer = setInterval(sweep, 60_000);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await running;
  };
}
