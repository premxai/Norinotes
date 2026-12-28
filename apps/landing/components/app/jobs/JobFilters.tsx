"use client";

import { useEffect, useState } from "react";
import { ChipsInput, ChoiceGroup } from "@/components/onboarding/controls";
import { api, type SearchPreferences } from "@/lib/api";
import type { JobsView } from "@/lib/jobs-url";
import { XIcon } from "../Icons";
import { Button } from "../ui/Button";
import { SidePanel } from "../ui/Over";

const AGES = [{ value: "0", label: "Any day" }, { value: "24", label: "Last 24 hours" }, { value: "72", label: "Last 3 days" }, { value: "168", label: "Last 7 days" }];
const MODES = [{ value: "all", label: "Anywhere" }, { value: "remote", label: "Remote" }, { value: "onsite", label: "In person or hybrid" }] as const;
const SORTS = [{ value: "fit", label: "Best fit first" }, { value: "newest", label: "Newest first" }] as const;

export type Filters = Pick<JobsView, "roles" | "places" | "mode" | "age" | "sort">;
export const NO_FILTERS: Filters = { roles: null, places: null, mode: "all", age: 0, sort: "fit" };
/** How many of them were changed from what the tab opens on. */
export const filterCount = (v: Filters) => [v.roles !== null, v.places !== null, v.mode !== "all", v.age !== 0, v.sort !== "fit"].filter(Boolean).length;

/** The filters, set together and used when they press Show jobs. */
export function JobFilters({ view, prefs, onUse, onClose }: { view: JobsView; prefs: SearchPreferences; onUse: (f: Filters) => void; onClose: () => void }) {
  const all = view.tab === "all";
  const [f, setF] = useState<Filters>({ roles: view.roles, places: view.places, mode: view.mode, age: view.age, sort: view.sort });
  const [common, setCommon] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void api.jobLocations().then((r) => {
      if (live && r.ok) setCommon(r.data.locations.map((l) => l.name));
    });
    return () => {
      live = false;
    };
  }, []);
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  const own = { roles: all ? prefs.roles : [], places: all ? prefs.places : [] };
  // Set back to what it opened on, it is no filter at all.
  const setList = (key: "roles" | "places", next: string[]) => setF({ ...f, [key]: same(next, own[key]) ? null : next });
  const suggest = (text: string) => (text.trim() ? ["Remote", ...common].filter((p) => p.toLowerCase().includes(text.trim().toLowerCase())).slice(0, 6) : []);
  return (
    <SidePanel
      label="Filters"
      onClose={onClose}
      bar={<h2 className="font-semibold text-card text-ink">Filters</h2>}
      foot={
        <div className="flex gap-3">
          <Button look="main" onClick={() => onUse(f)} className="flex-1">
            Show jobs
          </Button>
          <Button onClick={() => onUse(NO_FILTERS)} disabled={filterCount(f) === 0 && filterCount(view) === 0}>
            Clear all
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-7">
        {all && <ChipsInput id="filter-roles" label="Roles" values={f.roles ?? own.roles} onChange={(v) => setList("roles", v)} placeholder={(f.roles ?? own.roles).length ? "Add another role" : "Any role"} />}
        <ChipsInput id="filter-places" label="Places" values={f.places ?? own.places} onChange={(v) => setList("places", v)} placeholder={(f.places ?? own.places).length ? "Add another place" : "Anywhere in the US"} suggest={suggest} />
        <ChoiceGroup legend="Where you work" name="filter-mode" options={[...MODES]} value={f.mode} onChange={(mode) => setF({ ...f, mode })} />
        {view.tab !== "saved" && <ChoiceGroup legend="Posted" name="filter-age" options={view.tab === "picks" ? AGES.slice(0, 3) : AGES} value={String(f.age)} onChange={(v) => setF({ ...f, age: Number(v) as Filters["age"] })} />}
        {view.tab !== "saved" && <ChoiceGroup legend="Order" name="filter-sort" options={[...SORTS]} value={f.sort} onChange={(sort) => setF({ ...f, sort })} />}
      </div>
    </SidePanel>
  );
}

/** What the list is narrowed to, each with a cross, so it is never a mystery why a job is missing. */
export function FilterChips({ view, prefs, onChange }: { view: JobsView; prefs: SearchPreferences; onChange: (f: Partial<Filters>) => void }) {
  const all = view.tab === "all";
  const roles = view.roles ?? (all ? prefs.roles : []);
  const places = view.places ?? (all ? prefs.places : []);
  const chips = [
    ...(all ? roles.map((r) => ({ key: `r${r}`, label: r, off: { roles: roles.filter((x) => x !== r) } })) : []),
    ...places.map((p) => ({ key: `p${p}`, label: p, off: { places: places.length === 1 && !all ? null : places.filter((x) => x !== p) } })),
    ...(view.mode !== "all" ? [{ key: "mode", label: MODES.find((m) => m.value === view.mode)!.label, off: { mode: "all" as const } }] : []),
    ...(view.age && view.tab !== "saved" ? [{ key: "age", label: AGES.find((a) => a.value === String(view.age))!.label, off: { age: 0 as const } }] : []),
    ...(view.sort !== "fit" && view.tab === "picks" ? [{ key: "sort", label: "Newest first", off: { sort: "fit" as const } }] : []),
  ];
  if (!chips.length) return null;
  return (
    <ul aria-label="Filters in use" className="flex flex-wrap gap-1.5">
      {chips.map((c) => (
        <li key={c.key} className="flex h-6.5 max-w-full items-center rounded-[8px] bg-accent-tint pl-2.5 text-sm font-[550] text-accent">
          <span className="truncate">{c.label}</span>
          <button type="button" aria-label={`Remove ${c.label}`} onClick={() => onChange(c.off)} className="relative grid h-6.5 w-6.5 flex-none place-items-center rounded-[8px] after:absolute after:-inset-y-2 after:-inset-x-1 hover:bg-chosen">
            <XIcon size={12} strokeWidth={2.2} />
          </button>
        </li>
      ))}
    </ul>
  );
}
