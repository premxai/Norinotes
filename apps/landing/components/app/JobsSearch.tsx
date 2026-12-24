"use client";

import Link from "next/link";
import { useState } from "react";
import type { JobPick, PicksStatus, SearchPreferences } from "@/lib/api";
import { PlusIcon, SparklesIcon, XIcon } from "./Icons";

const CHIP = "inline-flex h-7 max-w-full items-center gap-1 rounded-full border border-line bg-bg pr-1 pl-2.5 text-[12px] font-medium text-ink";
const LINK = "h-7 rounded-[7px] px-1.5 text-[12px] font-medium text-info hover:underline";
const BUTTON = "h-8 rounded-[7px] border border-line bg-bg px-3 text-[13px] font-medium text-ink hover:bg-tint";
/** Below this a short list says that it is short on purpose. */
const FEW = 10;

const listed = (names: string[]) => (names.length < 3 ? names.join(" or ") : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`);
const jobs = (n: number) => `${n.toLocaleString()} ${n === 1 ? "job" : "jobs"}`;

/** What All Jobs is narrowed to: the person's own roles and places until they change them here. */
export type SearchScope = {
  prefs: SearchPreferences;
  /** `null`: their own. */
  roles: string[] | null;
  places: string[] | null;
  setRoles: (roles: string[] | null) => void;
  setPlaces: (places: string[] | null) => void;
};

function Chips({ label, own, chosen, set, any, add }: { label: string; own: string[]; chosen: string[] | null; set: (next: string[] | null) => void; any: string; add: string }) {
  const [text, setText] = useState("");
  const shown = chosen ?? own;
  return (
    <div role="group" aria-label={label} className="flex min-w-0 flex-wrap items-center gap-1.5">
      <span className="text-[12px] font-medium text-ink-2">{label}</span>
      {shown.length === 0 && <span className="text-[12px] text-ink">{any}</span>}
      {shown.map((name) => (
        <span key={name} className={CHIP}>
          <span className="truncate">{name}</span>
          <button type="button" aria-label={`Remove ${name}`} onClick={() => set(shown.filter((x) => x !== name))} className="grid size-5 flex-none place-items-center rounded-full text-ink-2 hover:bg-tint hover:text-ink">
            <XIcon size={11} />
          </button>
        </span>
      ))}
      <form
        className="inline-flex items-center"
        onSubmit={(e) => {
          e.preventDefault();
          const name = text.replaceAll("|", " ").trim();
          if (name && !shown.some((x) => x.toLowerCase() === name.toLowerCase())) set([...shown, name]);
          setText("");
        }}
      >
        <input
          value={text}
          maxLength={100}
          onChange={(e) => setText(e.target.value)}
          aria-label={add}
          placeholder={add}
          className="h-7 w-[116px] rounded-full border border-dashed border-line bg-transparent px-2.5 text-[12px] text-ink placeholder:text-ink-2/70 focus:border-accent focus:outline-none"
        />
        {text.trim() && (
          <button type="submit" aria-label={`${add}: ${text.trim()}`} className="ml-1 grid size-6 place-items-center rounded-full bg-tint text-ink">
            <PlusIcon size={12} />
          </button>
        )}
      </form>
    </div>
  );
}

/** All Jobs' own filters: the roles and places it opened on, each removable, and one way back to them. */
export function SearchFilters({ scope, searching, within, setWithin, placeTyped }: { scope: SearchScope; searching: boolean; within: boolean; setWithin: (on: boolean) => void; placeTyped: boolean }) {
  const { prefs, roles, places, setRoles, setPlaces } = scope;
  const changed = roles !== null || places !== null;
  const narrowed = (roles ?? prefs.roles).length > 0 || (places ?? prefs.places).length > 0;
  if (searching && !within) {
    return (
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-[13px] text-ink-2">
        <span>Searching every open job, not only your roles and places.</span>
        {narrowed && <button type="button" className={LINK} onClick={() => setWithin(true)}>Only my roles and places</button>}
      </div>
    );
  }
  return (
    <section aria-label="Your search" className="flex flex-col gap-2 rounded-[10px] border border-line bg-surface px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Chips label="Roles" own={prefs.roles} chosen={roles} set={setRoles} any="Any role" add="Add a role" />
        {placeTyped
          ? <span className="text-[12px] text-ink-2">Places: only the one you typed</span>
          : <Chips label="Places" own={prefs.places} chosen={places} set={setPlaces} any="Anywhere in the US" add="Add a place" />}
        <span className="flex flex-wrap items-center gap-1">
          {narrowed && <button type="button" className={LINK} onClick={() => { setRoles([]); setPlaces([]); }}>Show every job</button>}
          {changed && prefs.from !== "none" && <button type="button" className={LINK} onClick={() => { setRoles(null); setPlaces(null); }}>Back to my preferences</button>}
          {searching && <button type="button" className={LINK} onClick={() => setWithin(false)}>Search every job</button>}
        </span>
      </div>
      {!changed && prefs.from === "none" && (
        <p className="text-[12px] text-ink-2">You haven&rsquo;t chosen a role yet, so this is every open job. <Link href="/settings/search" className="text-info">Choose your roles</Link></p>
      )}
      {!changed && prefs.from === "resume" && (
        <p className="text-[12px] text-ink-2">Based on the latest role on your résumé. <Link href="/settings/search" className="text-info">Choose your roles</Link></p>
      )}
    </section>
  );
}

/** Nothing found in All Jobs: says what it looked for and offers a wider search, one step at a time. */
export function WiderSearch({ scope }: { scope: SearchScope }) {
  const roles = scope.roles ?? scope.prefs.roles;
  const places = scope.places ?? scope.prefs.places;
  return (
    <>
      <p className="text-[15px] font-semibold text-ink">No open jobs{roles.length ? ` for ${listed(roles)}` : ""}{places.length ? ` in ${listed(places)}` : ""}</p>
      <p className="mt-1 text-[13px] text-ink-2">Look wider, or check back soon: new jobs are added through the day.</p>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
        {roles.length > 0 && places.length > 0 && <button type="button" className={BUTTON} onClick={() => scope.setPlaces([])}>These roles, anywhere</button>}
        {roles.length > 0 && places.length > 0 && <button type="button" className={BUTTON} onClick={() => scope.setRoles([])}>Any role, these places</button>}
        <button type="button" className={BUTTON} onClick={() => { scope.setRoles([]); scope.setPlaces([]); }}>Show every job</button>
      </div>
    </>
  );
}

function since(iso: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60_000));
  return minutes < 1 ? "just now" : minutes < 60 ? `${minutes} min ago` : `${Math.floor(minutes / 60)}h ago`;
}

/** One honest line over Best Picks: how many, out of how many, and when Nori looked. */
export function PicksNote({ status }: { status: PicksStatus }) {
  if (!status.lookedAt) return null;
  const own = status.total - status.related;
  return (
    <p className="px-1 text-[13px] text-ink-2">
      <strong className="font-semibold text-ink">{status.total === 1 ? "1 pick" : `${status.total} picks`}</strong> from {jobs(status.checked)} in your field, posted in the last 7 days. Nori last looked {since(status.lookedAt)}.
      {status.related > 0 && ` ${own} in your roles, ${status.related} in closely related ones.`}
      {status.total > 0 && status.total < FEW && " The list is short because Nori only shows jobs that fit. All Jobs has the rest."}
      {status.rolesFrom === "resume" && <> Based on the latest role on your résumé. <Link href="/settings/search" className="text-info">Choose your roles</Link></>}
    </p>
  );
}

/** Why a pick is on the list, in words. */
export function PickReasons({ pick }: { pick: JobPick }) {
  const strong = pick.label === "strong";
  return (
    <div className="mt-2.5 rounded-[6px] bg-bg px-2.5 py-2 text-[12px]">
      <p className="flex flex-wrap items-center gap-1.5">
        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${strong ? "bg-info-tint text-info" : "bg-tint text-ink-2"}`}>
          {strong && <SparklesIcon size={11} />}
          {strong ? "Strong match" : "Good match"}
        </span>
        {pick.kind === "related" && <span className="rounded-full border border-line px-2 py-0.5 font-medium text-ink-2">Related role</span>}
      </p>
      <ul className="mt-1.5 flex flex-col gap-0.5 text-ink-2">
        {pick.reasons.map((reason) => <li key={reason}>{reason}</li>)}
      </ul>
    </div>
  );
}
