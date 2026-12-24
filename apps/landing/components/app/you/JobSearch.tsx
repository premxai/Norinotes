"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Field } from "@/components/auth/fields";
import { ChipsInput } from "@/components/onboarding/controls";
import { api, type Lane, type Profile } from "@/lib/api";
import { noriReact } from "@/lib/auth-flow";
import { searchUpdates, type SearchEdits } from "@/lib/search-preferences";
import { CARD, H2, HINT, LINEAR_BTN, LINEAR_OUTLINE, Status, Switch } from "./YouTabs";

/* /settings/search (dashboard v2 plan section 8): the job search basics the Nori chat doesn't handle. Places and
   remote apply to every role (they are stored per role, so saving sets them on each); the minimum salary is the
   profile's; the skip list is THE skip list (`/api/nori/settings` skipCompanies). Roles, the daily cap and the threshold
   are set by talking to Nori. */

/** Asks before leaving with unsaved changes: closing the tab, and links inside the app (4c spec section 4). */
function useLeaveGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!a || a.getAttribute("target") === "_blank" || e.defaultPrevented) return;
      if (!confirm("You have unsaved changes. Leave without saving?")) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    addEventListener("beforeunload", onUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      removeEventListener("beforeunload", onUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty]);
}

/** Every role's places, once each (ignoring case), in the order first seen. */
function unionPlaces(lanes: Lane[], fallback: string[]) {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of lanes.length ? lanes.flatMap((l) => l.locations) : fallback) {
    const k = p.trim().toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(p.trim());
  }
  return out;
}

type Loaded = { lanes: Lane[]; prefs: Profile["preferences"] };

/** "Add a company": Nori looks for the company's public job board and adds it to the list every search reads. */
function AddCompany() {
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; tone: "ok" | "error" } | null>(null);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (query.trim().length < 2) return setMsg({ text: "Enter a company name or careers page.", tone: "error" });
    setBusy(true);
    setMsg(null);
    const r = await api.addCompany(query.trim());
    setBusy(false);
    if (!r.ok) return setMsg({ text: r.error, tone: "error" });
    const { name, systemName, reading } = r.data.company;
    const when = reading ? "Everyone's search reads its jobs now." : `Nori starts reading its jobs once ${systemName} is switched on.`;
    setQuery("");
    setMsg({
      tone: "ok",
      text: r.data.status === "added" ? `Added ${name} (${systemName}). ${when}` : `${name} is already on Nori's list (${systemName}).${reading ? "" : ` ${when}`}`,
    });
  }

  return (
    <section aria-labelledby="add-company-h" className={CARD}>
      <div>
        <h2 id="add-company-h" className={H2}>
          Add a company
        </h2>
        <p className={`${HINT} mt-1`}>A company you want jobs from. Nori finds its public job board and adds it for everyone.</p>
      </div>
      <form onSubmit={(e) => void add(e)} className="flex flex-col gap-3 tablet:flex-row tablet:items-end tablet:pr-32">
        <div className="flex-1">
          <Field id="add-company" label="Company name or careers page" placeholder="Acme, or acme.com/careers" value={query} maxLength={2000} onChange={(e) => (setQuery(e.target.value), setMsg(null))} />
        </div>
        <button type="submit" aria-disabled={busy || undefined} className={`${LINEAR_OUTLINE} h-9`}>
          {busy ? "Looking…" : "Add"}
        </button>
      </form>
      {msg && <Status tone={msg.tone}>{msg.text}</Status>}
    </section>
  );
}

export function JobSearch() {
  const [data, setData] = useState<Loaded | null>(null);
  const [places, setPlaces] = useState<string[]>([]);
  const [remote, setRemote] = useState(true);
  const [salary, setSalary] = useState("");
  const [skip, setSkip] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [edits, setEdits] = useState<SearchEdits>({});
  const dirty = Object.keys(edits).length > 0;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; tone: "ok" | "error" } | null>(null);

  useEffect(() => {
    void Promise.all([api.lanes(), api.me(), api.noriSettings()]).then(([l, me, nori]) => {
      if (!l.ok) return setError(l.error);
      if (!me.ok) return setError(me.error);
      if (!nori.ok) return setError(nori.error);
      const prefs = me.data.profile.preferences;
      setData({ lanes: l.data, prefs });
      setPlaces(unionPlaces(l.data, prefs.locations ?? []));
      setRemote(l.data.length ? l.data.some((x) => x.remote) : prefs.remote !== "no");
      setSalary(prefs.salaryMin ? prefs.salaryMin.toLocaleString("en-US") : "");
      setSkip(nori.data.settings.skipCompanies);
    });
  }, []);
  useLeaveGuard(dirty);

  const edited = (field: keyof SearchEdits) => (setEdits((prev) => ({ ...prev, [field]: true })), setMsg(null));

  async function save() {
    if (!data || busy || !dirty) return;
    const updates = searchUpdates(data, edits, { places, remote, salary, skip });
    if (updates.error !== undefined) return setMsg({ text: updates.error, tone: "error" });
    setBusy(true);
    setMsg(null);
    if (updates.lanes.length) {
      const r = await api.saveLanes(updates.lanes);
      if (!r.ok) return (setBusy(false), setMsg({ text: r.error, tone: "error" }));
      setData((d) => (d ? { ...d, lanes: r.data } : d));
    }
    if (Object.keys(updates.preferences).length) {
      const p = await api.saveProfile({ preferences: updates.preferences });
      if (!p.ok) return (setBusy(false), setMsg({ text: p.error, tone: "error" }));
      setData((d) => (d ? { ...d, prefs: p.data.preferences } : d));
    }
    if (updates.skipCompanies) {
      const n = await api.saveNoriSettings({ skipCompanies: updates.skipCompanies });
      if (!n.ok) return (setBusy(false), setMsg({ text: n.error, tone: "error" }));
    }
    setBusy(false);
    setEdits({});
    setMsg({ text: "Saved. Nori looks again with these.", tone: "ok" });
    void noriReact({ event: "searching", say: "Looking again with these." });
    window.setTimeout(() => void noriReact({ event: "idle" }), 4000);
  }

  if (error && !data)
    return (
      <div className={`${CARD} items-start`}>
        <p className="font-semibold text-ink">Couldn&rsquo;t load your job search.</p>
        <p className={HINT}>{error}</p>
        <button type="button" className={LINEAR_OUTLINE} onClick={() => window.location.reload()}>Retry</button>
      </div>
    );
  if (!data) return <div aria-hidden="true" className="h-[520px] animate-pulse rounded-[10px] border border-line bg-surface" />;

  return (
    <>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[10px] border border-line bg-surface px-4 py-3 text-[13px] text-ink-2">
        Roles, the daily cap, the threshold score and the schedule are set by talking to Nori.
        <Link href="/nori" className="font-medium text-info no-underline hover:underline">
          Open Auto-Apply
        </Link>
      </p>

      <fieldset disabled={busy} className="contents">
      <section aria-labelledby="places-h" className={CARD}>
        <div>
          <h2 id="places-h" className={H2}>
            Places
          </h2>
          <p className={`${HINT} mt-1`}>Where you&rsquo;d work. Nori only matches jobs here{data.lanes.length > 1 ? ", for every role" : ""}.</p>
        </div>
        <ChipsInput id="search-places" label="Places" values={places} onChange={(v) => (setPlaces(v), edited("places"))} placeholder="Add a place and press Enter" />
        <div className="flex min-h-11 items-center justify-between gap-3">
          <span className="text-[0.9375rem] font-medium text-ink">
            Remote jobs count too
          </span>
          <Switch on={remote} onChange={(v) => (setRemote(v), edited("remote"))} label="Remote jobs count too" />
        </div>
      </section>

      <section aria-labelledby="salary-h" className={CARD}>
        <div>
          <h2 id="salary-h" className={H2}>
            Salary
          </h2>
          <p className={`${HINT} mt-1`}>The least you&rsquo;d take. Best Picks leaves out jobs that list less. Jobs without listed pay can still show.</p>
        </div>
        <div className="max-w-[320px]">
          <Field id="search-salary" label="Minimum a year (US dollars)" inputMode="numeric" placeholder="95,000" value={salary} onChange={(e) => (setSalary(e.target.value), edited("salary"))} />
        </div>
      </section>

      <section aria-labelledby="skip-h" className={CARD}>
        <div>
          <h2 id="skip-h" className={H2}>
            Companies to skip
          </h2>
          <p className={`${HINT} mt-1`}>Nori never matches or applies to these, wherever the jobs come from.</p>
        </div>
        <ChipsInput id="search-skip" label="Companies to skip" values={skip} onChange={(v) => (setSkip(v), edited("skip"))} placeholder="Add a company to skip" />
      </section>
      </fieldset>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void save()} disabled={busy || !dirty} className={LINEAR_BTN}>
          {busy ? "Saving…" : "Save"}
        </button>
        {dirty && !msg && <span className={HINT}>Unsaved changes</span>}
        {msg && <Status tone={msg.tone}>{msg.text}</Status>}
      </div>

      <AddCompany />
    </>
  );
}
