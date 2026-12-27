import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, copyFile, rm } from "node:fs/promises";
import { migrate as prior } from "drizzle-orm/pglite/migrator";
import { sql } from "drizzle-orm";
import { connect, migrate, MIGRATIONS_FOLDER, queryRows, approvedEvidence } from "./index.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "vitest";

it("upgrades populated legacy evidence without changing decisions or existing artifacts", async () => {
  const folder = await mkdtemp(join(tmpdir(), "graph-qa-preupgrade-"));
  const handle = await connect({ pgliteDir: ":memory:" });
  try {
    const journal = JSON.parse(await readFile(`${MIGRATIONS_FOLDER}/meta/_journal.json`, "utf8"));
    journal.entries = journal.entries.filter(({ idx }: { idx: number }) => idx < 32);
    assert.equal(journal.entries.at(-1).tag, "0031_answer_voice");
    await mkdir(`${folder}/meta`);
    await writeFile(`${folder}/meta/_journal.json`, JSON.stringify(journal));
    for (const {tag} of journal.entries) await copyFile(`${MIGRATIONS_FOLDER}/${tag}.sql`, `${folder}/${tag}.sql`);
    await prior(handle.db as unknown as Parameters<typeof prior>[0], { migrationsFolder: folder });
    const run = (command: string) => queryRows(handle.db, sql.raw(command));
    const create = async (table: string, fields: string, values: string) => (await run(`insert into ${table} (${fields}) values (${values}) returning id`))[0]!.id as string;
    const user = await create("users", "email, password_hash", "'migration-fixture@example.test','not-a-real-password-hash'");
    const source = await create("graph_sources", "user_id,kind,value,status", `'${user}','linkedin_export','Synthetic export','done'`);
    const makeClaim = (title: string, status: string) => create("career_points", "user_id,kind,title,text,source,graph_source_id,review_status",
      `'${user}','role','${title}','${title} claim','linkedin_export','${source}','${status}'`);
    const verified = await makeClaim("Verified fixture", "verified");
    await run(`update career_points set source_ref='Positions.csv', source_quote='Original statement' where id='${verified}'`);
    await makeClaim("Pending fixture", "pending_review");
    await makeClaim("Rejected fixture", "rejected");
    const skill = await create("career_points", "user_id,kind,title,text,source,derived_from,review_status",
      `'${user}','skill','Rust','','linkedin_export','${verified}','verified'`);
    await create("career_edges", "user_id,from_point_id,to_point_id,relation,provenance",
      `'${user}','${skill}','${verified}','exercised_in','linkedin_export'`);
    await run(`insert into career_point_embeddings (user_id, career_point_id, embedding, model) values ('${user}','${verified}', ('['||array_to_string(array_fill(1,ARRAY[1536]),',')||']')::vector,'synthetic')`);
    const company = await create("companies", "ats_type,ats_token,name", "'greenhouse','synthetic','Synthetic Lab'");
    const job = await create("jobs", "company_id,ats_type,external_id,title,apply_url,dedupe_key",
      `'${company}','greenhouse','synthetic','Engineer','https://example.test/job','fixture'`);
    const application = await create("applications", "user_id,job_id,status,answers,submitted_at",
      `'${user}','${job}','submitted','{"note":"synthetic historical record"}',now()`);
    await create("resumes", "application_id,content", `'${application}','{"summary":"synthetic resume"}'`);
    await create("answer_bank", "user_id,question_text,answer,source", `'${user}','fixture question','fixture answer','model'`);
    await create("shortlist", "user_id,job_id,fit,fit_map,reasons", `'${user}','${job}',0.75,'[{"fixture":true}]','{fixture}'`);
    const added = {
      users: ["evidence_version","resume_corrected","auth_id"],
      graph_sources: ["generation","fingerprint","incomplete"],
      career_points: ["revision","periods","claim_id","source_version","item_key","replaces","disputed","corrected"],
      career_edges: [],
      career_point_embeddings: ["revision"],
      companies: [],
      jobs: [],
      applications: ["press_open_at","press_holder","press_answers","press_answered_at"],
      resumes: ["evidence_version"],
      answer_bank: ["evidence_version"],
      shortlist: ["evidence_version"],
    };
    const snapshots = async (tables: Record<string, string[]>) => Object.fromEntries(await Promise.all(Object.entries(tables).map(async ([table, omit]) => [
      table, (await run(`select (to_jsonb(t) ${omit.map((x) => `- '${x}'`).join(" ")}) as row from ${table} t order by 1`)).map(({row})=>row)
    ])));
    const before = await snapshots(Object.fromEntries(Object.keys(added).map(t => [t, []])));
    await migrate(handle);
    assert.deepEqual((await run(`select corrected from career_points where id='${verified}'`))[0]!.corrected, ["text"]);
    assert.deepEqual(await snapshots(added), before);
    const revisions = () => run("select point_id, revision, claim_id, actor, decision, snapshot->>'text' as text from evidence_revisions order by decision");
    const history = await revisions();
    assert.equal(history.length, 3);
    assert.deepEqual(history.map(r => r.decision), ["pending_review", "rejected", "verified"]);
    assert(history.every(r => r.claim_id === r.point_id && r.revision === 1 && r.actor === "unknown"));
    assert.deepEqual((await approvedEvidence(handle.db, user)).map(({p}) => p.id), [verified]);
    await migrate(handle);
    assert.deepEqual(await snapshots(added), before);
    assert.deepEqual(await revisions(), history);
  } finally {
    await handle.close();
    await rm(folder, { recursive:true, force:true });
  }
});
