import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { it } from "vitest";
import { connect, migrate, queryRows } from "./index.js";

/** Supabase's sign-in service deletes with its own role and `search_path = auth`; public.users goes by cascade. */
it("lets the sign-in service delete an account that has career facts", async () => {
  const handle = await connect({ pgliteDir: ":memory:" });
  const run = (command: string) => queryRows<Record<string, string>>(handle.db, sql.raw(command));
  try {
    for (const step of ["create schema auth", "create role anon", "create role authenticated", "create role auth_service",
      "create table auth.users (id uuid primary key default gen_random_uuid())",
      "grant usage on schema auth to auth_service", "grant select, delete on auth.users to auth_service"]) await run(step);
    await migrate(handle);
    const people: string[] = [];
    for (const name of ["gone", "stays"]) {
      const [{ id }] = await run("insert into auth.users default values returning id") as [{ id: string }];
      await run(`insert into users (id, auth_id, email) values ('${id}', '${id}', '${name}@example.test')`);
      await run(`insert into career_points (user_id, kind, title, text, source) values ('${id}', 'role', 'Engineer', 'Built it.', 'resume')`);
      people.push(id);
    }
    await run("set search_path = auth");
    await run("set role auth_service");
    await run(`delete from auth.users where id = '${people[0]}'`);
    await run("reset role");
    await run("reset search_path");
    for (const [table, column] of [["users", "id"], ["career_points", "user_id"], ["evidence_revisions", "user_id"], ["evidence_rebuilds", "user_id"]]) {
      assert.deepEqual((await run(`select distinct ${column} as id from ${table}`)).map((r) => r.id), [people[1]], table);
    }
    assert.equal((await run(`select owner_id from account_file_cleanup where owner_id = '${people[0]}'`)).length, 2);
  } finally {
    await handle.close();
  }
});
