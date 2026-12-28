"use client";

import { useEffect, useState } from "react";
import { Field } from "@/components/auth/fields";
import { ChipsInput } from "@/components/onboarding/controls";
import { api, type Lane, type Profile, type Result } from "@/lib/api";
import { rolesOf, searchUpdates, type SearchEdits } from "@/lib/search-preferences";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { usePolling } from "@/lib/use-polling";
import { suggestLocations } from "../../../../../packages/shared/src/location";
import { Switch } from "../ui/Bits";
import { Button, ButtonLink } from "../ui/Button";
import { Card } from "../ui/Page";
import { Note } from "../ui/States";
import { Row, SaveRow, Waiting, useSave } from "./parts";

/* /settings/search: the roles, places, pay and companies Nori goes by when it picks jobs. */

type Titles = { suggestTitles: (text: string) => string[]; isJobTitle: (title: string) => boolean };
type Values = { roles: string[]; places: string[]; remote: boolean; salary: string; skip: string[] };

/** Every role's places, once each, in the order first seen. */
function placesOf(lanes: Lane[], fallback: string[]) {
  const all = (lanes.length ? lanes.flatMap((l) => l.locations) : fallback).map((p) => p.trim()).filter(Boolean);
  return all.filter((p, i) => all.findIndex((x) => x.toLowerCase() === p.toLowerCase()) === i);
}

export function JobSearch() {
  const lanes = usePolling("lanes", api.lanes, 600_000);
  const me = usePolling("me", api.me, 300_000);
  const nori = usePolling("nori-settings", api.noriSettings, 300_000);
  const all = [lanes, me, nori];
  if (!lanes.data || !me.data || !nori.data) return <Waiting what="your job search" error={all.find((x) => !x.data && x.error)?.error ?? null} retry={() => Promise.all(all.map((x) => x.refresh()))} />;
  return (
    <>
      <Search lanes={lanes.data} prefs={me.data.profile.preferences} skipped={nori.data.settings.skipCompanies} saved={() => Promise.all(all.map((x) => x.refresh()))} />
      <AddCompany />
    </>
  );
}

function Search({ lanes, prefs, skipped, saved }: { lanes: Lane[]; prefs: Profile["preferences"]; skipped: string[]; saved: () => Promise<unknown> }) {
  const [v, setV] = useState<Values>(() => ({
    roles: rolesOf(lanes),
    places: placesOf(lanes, prefs.locations ?? []),
    remote: lanes.length ? lanes.some((l) => l.remote) : prefs.remote !== "no",
    salary: prefs.salaryMin ? prefs.salaryMin.toLocaleString("en-US") : "",
    skip: skipped,
  }));
  const [edits, setEdits] = useState<SearchEdits>({});
  const [titles, setTitles] = useState<Titles | null>(null);
  const dirty = Object.keys(edits).length > 0;
  const s = useSave();
  useLeaveGuard(dirty);
  // The list of job titles is long, so it comes after the page.
  useEffect(() => void import("../../../../../packages/graph/src/ontology/job-titles").then(setTitles, () => {}), []);
  const set = <K extends keyof Values>(k: K, value: Values[K]) => {
    setV((x) => ({ ...x, [k]: value }));
    setEdits((x) => ({ ...x, [k]: true }));
    s.clear();
  };
  return (
    <form
      noValidate
      className="flex flex-col gap-(--gap)"
      onSubmit={(e) => {
        e.preventDefault();
        if (!dirty) return;
        const next = searchUpdates({ lanes, prefs }, edits, v);
        if (next.error !== undefined) return s.fail(next.error);
        void s.save(
          async (): Promise<Result<null>> => {
            const steps: ((() => Promise<Result<unknown>>) | null)[] = [
              next.lanes.length ? () => api.saveLanes(next.lanes) : null,
              Object.keys(next.preferences).length ? () => api.saveProfile({ preferences: next.preferences }) : null,
              next.skipCompanies ? () => api.saveNoriSettings({ skipCompanies: next.skipCompanies }) : null,
            ];
            for (const step of steps) {
              const r = await step?.();
              if (r && !r.ok) return r;
            }
            return { ok: true, status: 200, data: null };
          },
          async () => {
            await saved();
            setEdits({});
          },
          "Saved. Nori is looking again.",
        );
      }}
    >
      <Card title="What you are looking for" id="looking">
        <div className="flex flex-col gap-4.5">
          <ChipsInput
            id="search-roles"
            label="Roles"
            values={v.roles}
            onChange={(x) => set("roles", x)}
            placeholder="Add a job title"
            suggest={titles?.suggestTitles}
            validate={(t) => (!titles || titles.isJobTitle(t) ? null : "Choose a job title from the list, like Product Designer.")}
          />
          <ChipsInput id="search-places" label="Places" values={v.places} onChange={(x) => set("places", x)} suggest={suggestLocations} placeholder="Add a city or state" />
          <Switch on={v.remote} onChange={(x) => set("remote", x)} label="Remote jobs too" />
        </div>
      </Card>
      <Card title="The least pay you would take" id="pay">
        <Row label="Dollars a year" hint="Jobs that do not show their pay can still be there" htmlFor="search-salary">
          <input id="search-salary" inputMode="numeric" placeholder="95,000" value={v.salary} onChange={(e) => set("salary", e.target.value)} className="h-11 w-30 rounded-input border border-edge bg-surface px-3 text-md text-ink laptop:h-9" />
        </Row>
      </Card>
      <Card title="Companies to leave out" id="skip">
        <ChipsInput id="search-skip" label="You see no jobs from these" values={v.skip} onChange={(x) => set("skip", x)} placeholder="Add a company" />
      </Card>
      {(dirty || s.note) && (
        <div className={`z-20 rounded-card border border-line bg-surface px-4 py-3 tablet:px-5 ${dirty ? "sticky bottom-[calc(var(--tabs)+0.75rem)] shadow-menu" : ""}`}>
          <SaveRow s={s} disabled={!dirty}>
            {dirty && !s.note && <span className="text-sm text-ink-2">Not saved yet</span>}
            {!dirty && s.note?.tone === "ok" && <ButtonLink href="/jobs">See your jobs</ButtonLink>}
          </SaveRow>
        </div>
      )}
    </form>
  );
}

/** A company Nori does not read yet: it finds its job page and adds it. */
function AddCompany() {
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  return (
    <Card title="Missing a company?" id="add-company">
      <p className="pb-3 text-sm text-ink-2">Tell Nori, and it looks for that company&rsquo;s own job page.</p>
      <form
        noValidate
        className="flex flex-col gap-3 tablet:flex-row tablet:items-end"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          if (query.trim().length < 2) return setNote({ tone: "error", text: "Enter a name or a link." });
          setBusy(true);
          setNote(null);
          const r = await api.addCompany(query.trim());
          setBusy(false);
          if (!r.ok) return setNote({ tone: "error", text: r.error });
          const { name, reading } = r.data.company;
          setQuery("");
          setNote({ tone: "ok", text: `${r.data.status === "added" ? `Added ${name}.` : `${name} is already on the list.`} ${reading ? "Its jobs show up as Nori reads them." : "Nori cannot read its job page yet, and will as soon as it can."}` });
        }}
      >
        <div className="min-w-0 flex-1">
          <Field
            id="add-company-name"
            label="Its name, or a link to its jobs"
            placeholder="Harbor and Pine"
            maxLength={2000}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setNote(null);
            }}
          />
        </div>
        <Button type="submit" busy={busy} busyText="Looking…">
          Add it
        </Button>
      </form>
      {note && (
        <div className="pt-3">
          <Note tone={note.tone}>{note.text}</Note>
        </div>
      )}
    </Card>
  );
}
