"use client";

import Link from "next/link";
import type * as JobTitles from "../../../../packages/graph/src/ontology/job-titles";
import { suggestLocations } from "../../../../packages/shared/src/location";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { buttonClass } from "@/components/Button";
import { TelegramPairing } from "@/components/TelegramPairing";
import { Field } from "@/components/auth/fields";
import { api, type Lane, type Profile, type TelegramState, type User } from "@/lib/api";
import { AFTER_STEPS, STORE } from "@/lib/extension";
import { checkEmail, noriReact } from "@/lib/auth-flow";
import { DONE_PATH, STEPS, draftOf, loadOnboarding, progressIndex, saveStep, setDraft, setNodes, useOnboarding, useStepGuard } from "@/lib/onboarding";
import { ChipsInput, ChoiceGroup, Label, StepFooter, StepLoading, StepShell } from "./controls";

/* Steps 2 and 3, the done page and the /onboarding redirect (onboarding spec sections 8, 9 and 11). */

/** A step's values, kept as a draft for the visit so Back and forward again never lose them. */
function useDraft<T extends object>(key: string, init: () => T) {
  const [value, setValue] = useState<T>(() => draftOf<T>(key) ?? init());
  const update = (patch: Partial<T>) =>
    setValue((prev) => {
      const next = { ...prev, ...patch };
      setDraft(key, next);
      return next;
    });
  return [value, update] as const;
}

const clean = (v: string) => (v.trim() ? v.trim() : null);
/** Saving a step: the busy state, the error box, Nori's gentle no, then on to the next page. */
function useSave() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ text: string } | null>(null);
  async function save(step: (typeof STEPS)[number]["api"], data: Record<string, unknown>, next: string, skip = false) {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    const r = await saveStep(step, data, skip);
    setBusy(false);
    if (!r.ok) {
      setFailure({ text: r.error });
      void noriReact({ event: "auth-failed", say: r.status === 0 ? "I can't connect right now." : "That didn't save." });
      return;
    }
    router.push(next);
  }
  return { busy, failure, save };
}

/** Focuses the first field with an error after a failed check. */
const focusFirst = (ids: (string | false)[]) => {
  const id = ids.find(Boolean);
  if (id) document.getElementById(id)?.focus();
};

// ---- 2 · Contact ------------------------------------------------------------------------------------------------------

const CONTACT_KEYS = ["fullName", "email", "phone", "city", "state", "country", "linkedin", "github", "website", "pronouns"] as const;
type Contact = Record<(typeof CONTACT_KEYS)[number], string>;
let saidFilled = false;

function ContactForm({ profile }: { profile: Profile }) {
  const s = useOnboarding();
  const patch = s.ingest?.profilePatch ?? {};
  const [cityFromResume, stateFromResume] = (patch.location ?? "").split(",").map((x) => x.trim());
  const resume: Partial<Contact> = {
    fullName: patch.fullName ?? undefined, email: patch.email ?? undefined, phone: patch.phone ?? undefined, linkedin: patch.linkedin ?? undefined,
    github: patch.github ?? undefined, website: patch.website ?? undefined, city: cityFromResume, state: stateFromResume,
  };
  const [v, update] = useDraft<Contact>("contact", () => {
    const out = {} as Contact;
    for (const k of CONTACT_KEYS) out[k] = (profile[k] as string | null) ?? resume[k] ?? "";
    return out;
  });
  const [errors, setErrors] = useState<Partial<Record<keyof Contact, string | null>>>({});
  const { busy, failure, save } = useSave();
  const fromResume = (k: keyof Contact) => !!resume[k] && v[k] === resume[k];

  useEffect(() => {
    if (!saidFilled && CONTACT_KEYS.some((k) => !!resume[k] && v[k] === resume[k])) {
      saidFilled = true;
      void noriReact({ say: "Filled these from your resume." });
    }
    // Once, when the step opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const field = (k: keyof Contact, label: string, extra: Partial<Parameters<typeof Field>[0]> = {}, optional = false) => (
    <Field
      id={`contact-${k}`}
      label={<Label optional={optional} fromResume={fromResume(k)}>{label}</Label>}
      value={v[k]}
      onChange={(e) => {
        update({ [k]: e.target.value } as Partial<Contact>);
        if (errors[k]) setErrors((x) => ({ ...x, [k]: null }));
      }}
      error={errors[k]}
      {...extra}
    />
  );

  function next() {
    const e = { fullName: v.fullName.trim() ? null : "Enter your full name", email: checkEmail(v.email) };
    setErrors(e);
    if (e.fullName || e.email) return focusFirst([!!e.fullName && "contact-fullName", !!e.email && "contact-email"]);
    void save("contact", Object.fromEntries(CONTACT_KEYS.map((k) => [k, clean(v[k])])), STEPS[2].path);
  }

  return (
    <StepShell index={1} title="How can employers reach you?" lead="Filled from your resume where we could. Check it's right." failure={failure} footer={<StepFooter back={STEPS[0].path} onContinue={next} busy={busy} />}>
      <div className="grid grid-cols-2 gap-x-3 gap-y-[18px] tablet:gap-x-4">
        <div className="col-span-2">{field("fullName", "Full name", { autoComplete: "name" })}</div>
        <div className="col-span-2 tablet:col-span-1">{field("email", "Email", { type: "email", autoComplete: "email", inputMode: "email" })}</div>
        <div className="col-span-2 tablet:col-span-1">{field("phone", "Phone", { type: "tel", autoComplete: "tel" }, true)}</div>
        <details className="col-span-2">
          <summary className="cursor-pointer py-1 font-medium">Location, links and pronouns (optional)</summary>
          <div className="mt-4 grid grid-cols-2 gap-4">
            <div>{field("city", "City", { autoComplete: "address-level2" })}</div>
            <div>{field("state", "State", { autoComplete: "address-level1" })}</div>
            <div className="col-span-2">{field("country", "Country", { autoComplete: "country-name" })}</div>
            <div className="col-span-2 tablet:col-span-1">{field("linkedin", "LinkedIn", { type: "url", autoComplete: "url" }, true)}</div>
            <div className="col-span-2 tablet:col-span-1">{field("website", "Website or portfolio", { type: "url" }, true)}</div>
            <div className="col-span-2 tablet:col-span-1">{field("github", "GitHub", { type: "url" }, true)}</div>
            <div className="col-span-2 tablet:col-span-1">{field("pronouns", "Pronouns", {}, true)}</div>
          </div>
        </details>
      </div>
    </StepShell>
  );
}

export function ContactStep() {
  const s = useStepGuard(1);
  if (s.status !== "ready" || !s.profile)
    return (
      <StepShell index={1} title="How can employers reach you?" lead="Filled from your resume where we could. Check it's right.">
        <StepLoading />
      </StepShell>
    );
  return <ContactForm profile={s.profile} />;
}

type Seniority = NonNullable<Profile["seniority"]>;
const SENIORITY_OPTIONS: { value: Seniority; label: string }[] = [
  { value: "intern", label: "Intern" },
  { value: "entry", label: "Entry / New grad" },
  { value: "mid", label: "Mid-level" },
  { value: "senior", label: "Senior" },
  { value: "staff", label: "Staff / Principal" },
  { value: "manager", label: "Manager+" },
];

type Prefs = { titles: string[]; seniority: Seniority[]; locations: string[]; remote: "only" | "ok" | "no"; salaryMin: string; skip: string[] };

type Catalog = typeof JobTitles;

function PreferencesForm({ profile, catalog }: { profile: Profile; catalog: Catalog }) {
  const s = useOnboarding();
  const p = profile.preferences;
  const [v, update] = useDraft<Prefs>("preferences", () => ({
    titles: p.titles ?? [],
    seniority: profile.targetSeniorities ?? (profile.seniority ? [profile.seniority] : []),
    locations: p.locations ?? (profile.city ? [[profile.city, profile.state].filter(Boolean).join(", ")] : []),
    remote: p.remote ?? "ok",
    salaryMin: p.salaryMin ? String(p.salaryMin) : "",
    skip: p.excludeCompanies ?? [],
  }));
  const [error, setError] = useState<string | null>(null);
  const { busy, failure, save } = useSave();
  // Up to 3 role titles from the resume that aren't picked yet.
  const suggestions = [...new Set((s.nodes ?? []).filter((n) => n.type === "role").map((n) => n.props.title ?? "").filter(Boolean))]
    .filter((t) => catalog.isJobTitle(t) && !v.titles.some((x) => x.toLowerCase() === t.toLowerCase()))
    .slice(0, 3);

  function finish() {
    const invalid = v.titles.find((title) => !catalog.isJobTitle(title));
    if (invalid) {
      setError(`Remove “${invalid}” and choose a recognized job title`);
      return focusFirst(["prefs-titles"]);
    }
    if (!v.titles.length) {
      setError("Add at least one job title");
      return focusFirst(["prefs-titles"]);
    }
    const min = Number(v.salaryMin.replace(/[^\d.]/g, ""));
    void save(
      "preferences",
      {
        targetSeniorities: v.seniority,
        preferences: { titles: v.titles, locations: v.locations, remote: v.remote, ...(min > 0 || p.salaryMin ? { salaryMin: min || 0 } : {}), excludeCompanies: v.skip },
      },
      AFTER_STEPS,
    );
  }

  return (
    <StepShell index={2} title="What are you looking for?" lead="Nori builds your first search from this. You can change it any time." failure={failure} footer={<StepFooter back={STEPS[1].path} onContinue={finish} label={STORE ? "Continue" : "Finish"} busy={busy} onSkip={() => void save("preferences", {}, AFTER_STEPS, true)} />}>
      <div className="flex flex-col gap-[18px]">
        <ChipsInput
          id="prefs-titles"
          label="Job titles"
          values={v.titles}
          onChange={(titles) => (update({ titles }), setError(null))}
          placeholder="Search for a job title"
          suggest={catalog.suggestTitles}
          validate={(title) => catalog.isJobTitle(title) ? null : "Choose a recognized job title, like Software Engineer"}
          error={error}
          onFocus={() => void noriReact({ row: "search" })}
          onBlur={() => void noriReact({ event: "idle" })}
          after={
            suggestions.length > 0 && (
              <p className="flex flex-wrap items-center gap-x-3 text-small text-ink-2">
                Suggested from your resume:
                {suggestions.map((t) => (
                  <button key={t} type="button" onClick={() => (update({ titles: [...v.titles, t] }), setError(null))} className="min-h-6 py-1 font-medium text-ink underline underline-offset-[3px]">
                    + {t}
                  </button>
                ))}
              </p>
            )
          }
        />
        <ChipsInput id="prefs-locations" label="Locations" values={v.locations} onChange={(locations) => update({ locations })} suggest={suggestLocations} placeholder="Add a city or region" />
        <ChoiceGroup
          legend="Remote jobs"
          name="prefs-remote"
          options={[
            { value: "only", label: "Only remote" },
            { value: "ok", label: "Remote is fine" },
            { value: "no", label: "No remote" },
          ]}
          value={v.remote}
          onChange={(remote) => update({ remote })}
        />
        <details>
          <summary className="cursor-pointer py-1 font-medium">Seniority, salary and exclusions (optional)</summary>
          <div className="mt-4 flex flex-col gap-4">
            <ChoiceGroup
              legend={<Label optional>Target seniority</Label>}
              name="prefs-seniority"
              options={SENIORITY_OPTIONS}
              value={v.seniority}
              onChange={(level) => update({ seniority: v.seniority.includes(level) ? v.seniority.filter((x) => x !== level) : [...v.seniority, level] })}
            />
            <div className="grid grid-cols-1 gap-[18px] tablet:grid-cols-2 tablet:gap-4">
              <Field id="prefs-min" label={<Label optional>Minimum salary (USD/year)</Label>} inputMode="numeric" placeholder="100,000" value={v.salaryMin} onChange={(e) => update({ salaryMin: e.target.value })} />
              <ChipsInput id="prefs-skip" label={<Label optional>Companies to skip</Label>} values={v.skip} onChange={(skip) => update({ skip })} placeholder="Your current employer" />
            </div>
          </div>
        </details>
      </div>
    </StepShell>
  );
}

export function PreferencesStep() {
  const s = useStepGuard(2);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void import("../../../../packages/graph/src/ontology/job-titles").then(setCatalog, () => setFailed(true));
  }, []);
  // The role titles for suggestions come from the graph; read it if this visit hasn't.
  const needsGraph = s.status === "ready" && !s.nodes;
  useEffect(() => {
    if (needsGraph) void api.graph().then((r) => r.ok && setNodes(r.data.nodes));
  }, [needsGraph]);
  if (s.status !== "ready" || !s.profile || !catalog)
    return (
      <StepShell index={2} title="What are you looking for?" lead="Nori builds your first search from this. You can change it any time.">
        {failed ? <p role="alert">Could not load job titles. Refresh to try again.</p> : <StepLoading />}
      </StepShell>
    );
  return <PreferencesForm profile={s.profile} catalog={catalog} />;
}

// ---- Done -------------------------------------------------------------------------------------------------------------

const DONE_SEEN = "norinote-onboarding-done-seen";
const POLL_MS = 5000;
const POLL_FOR_MS = 60_000;

function Row({ done, title, children, live = false }: { done: boolean; title: string; children: React.ReactNode; live?: boolean }) {
  return (
    <li className="flex items-start gap-3 rounded-row border-[1.5px] border-line bg-surface px-3.5 py-3">
      {done ? (
        <svg width="22" height="22" viewBox="0 0 16 16" aria-hidden="true" className="flex-none text-accent">
          <path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : (
        <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true" className="flex-none text-line-strong">
          <circle cx="11" cy="11" r="8" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="4 4" />
        </svg>
      )}
      <div className="min-w-0">
        <p aria-live={live ? "polite" : undefined} className="font-semibold text-ink">
          {title}
        </p>
        <div className="text-small text-ink-2">{children}</div>
      </div>
    </li>
  );
}

export function DoneStep() {
  const s = useStepGuard(STEPS.length);
  const [lane, setLane] = useState<Lane | null>(null);
  const [lanesLoaded, setLanesLoaded] = useState(false);
  const [inbox, setInbox] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [resent, setResent] = useState<string | null>(null);
  const [telegram, setTelegram] = useState<TelegramState | null>(null);
  const [jobs, setJobs] = useState<number | "waiting" | "later">("waiting");
  const ready = s.status === "ready" && s.progress === "done";
  useEffect(() => {
    if (!ready) return;
    try {
      sessionStorage.setItem(DONE_SEEN, "1");
    } catch {
      // Storage blocked: /onboarding shows this page again next time, which is harmless.
    }
    let live = true;
    void noriReact({ row: "celebrate" }).then(() => {
      if (live) void noriReact({ event: "searching" });
    });
    void api.lanes().then((r) => { if (!live) return; setLanesLoaded(true); if (r.ok) setLane(r.data[0] ?? null); });
    void api.inboxAddress().then((r) => live && r.ok && r.data.configured && setInbox(r.data.address));
    void api.me().then((r) => live && r.ok && setUser(r.data.user));
    void api.telegram().then((r) => live && r.ok && setTelegram(r.data));
    if (!s.nodes) void api.graph().then((r) => live && r.ok && setNodes(r.data.nodes));
    // The first shortlist: every 5 s for up to a minute.
    const started = Date.now();
    const poll = async () => {
      const r = await api.jobs({ view: "best", limit: 100 });
      if (!live) return;
      const matches = r.ok ? r.data.filter((item) => item.match).length : 0;
      if (matches) {
        setJobs(matches);
        void noriReact({ row: "celebrate" });
        return;
      }
      if (Date.now() - started >= POLL_FOR_MS) return setJobs("later");
      timer = window.setTimeout(poll, POLL_MS);
    };
    let timer = window.setTimeout(poll, 0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // Once, when onboarding is done.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const graph = s.nodes ? s.nodes : null;
  const roles = graph?.filter((n) => n.type === "role").length ?? 0;
  const skills = graph?.filter((n) => n.type === "skill").length ?? 0;
  const emailVerified = Boolean(user?.emailVerifiedAt);

  return (
    <StepShell title="You're all set" lead="Nori is finding your first jobs now. They'll be on your dashboard as soon as they're in.">
      {!ready ? (
        <StepLoading />
      ) : (
        <>
          <ul className="flex flex-col gap-3">
            <Row done={!!lane} title="Your first lane">
              {lane ? `${lane.titles.join(", ")}${lane.locations.length ? ` · ${lane.locations.join(", ")}` : ""}${lane.remote ? " or remote" : ""}` : lanesLoaded ? "Not set. Nori starts from the roles in your resume." : "Setting it up…"}
            </Row>
            <Row done={!!graph} title="Your career graph">
              {graph ? `${roles} ${roles === 1 ? "role" : "roles"}, ${skills} ${skills === 1 ? "skill" : "skills"}` : "…"}
            </Row>
            {user && (
              <Row done={emailVerified} title={emailVerified ? "Email verified" : "Verify your email"}>
                {emailVerified ? (
                  "Confirmed. You can send your first application."
                ) : (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span>Confirm {user.email} before you send your first application.</span>
                    <button
                      type="button"
                      onClick={async () => {
                        const r = await api.resendVerification();
                        setResent(r.ok ? "Verification link sent." : r.error);
                      }}
                      className="font-semibold text-ink underline decoration-1 underline-offset-[3px]"
                    >
                      {resent ?? "Resend link"}
                    </button>
                  </div>
                )}
              </Row>
            )}
            {inbox && (
              <Row done title="Your Nori inbox">
                {inbox}: employers&rsquo; codes and replies land here, so Nori can finish applications for you.
              </Row>
            )}
            <Row done={typeof jobs === "number"} live title={typeof jobs === "number" ? `${jobs} ${jobs === 1 ? "job fits" : "jobs fit"} you already` : "Finding your first jobs…"}>
              <Link href="/jobs" className="font-semibold underline">Explore jobs</Link>{" "}
              {jobs === "later" ? "Nori is still looking. They'll be on your dashboard." : "They'll be on your dashboard as soon as they're in."}
            </Row>
            {telegram?.configured && (
              <Row done={telegram.linked} live title={telegram.linked ? "Telegram connected" : "Connect Telegram (optional)"}>
                {telegram.linked ? (
                  "Daily shortlists, custom employer questions, and reply alerts go straight to your Telegram."
                ) : (
                  <TelegramPairing
                    botUsername={telegram.botUsername}
                    buttonStyle={buttonClass("outline", "min-h-9 px-3 text-small")}
                    onConnected={setTelegram}
                  />
                )}
              </Row>
            )}
          </ul>
          <p className="text-small text-ink-2">
            Nori asks for application details when needed. You can also add work authorization and screening answers in{" "}
            <Link href="/settings/profile" className="font-medium text-ink underline">Profile settings</Link>.
          </p>
          {s.skipped.includes("preferences") && <Link href={STEPS[2].path} className="underline">Set search preferences</Link>}
          <Link href="/dashboard" className={buttonClass("primary", "min-h-12 self-start max-tablet:w-full")}>
            Open my dashboard
          </Link>
        </>
      )}
    </StepShell>
  );
}

// ---- /onboarding ------------------------------------------------------------------------------------------------------

/** /onboarding: opens the step to resume at, the done page once, then the dashboard (spec section 9). */
export function OnboardingRedirect() {
  const s = useOnboarding();
  const router = useRouter();
  useEffect(() => {
    void loadOnboarding();
  }, []);
  useEffect(() => {
    if (s.status === "signed-out") return router.replace("/signin?next=/onboarding");
    if (s.status !== "ready") return;
    const at = progressIndex(s.progress);
    if (at < STEPS.length) return router.replace(STEPS[at]?.path ?? STEPS[0].path);
    let seen = false;
    try {
      seen = sessionStorage.getItem(DONE_SEEN) === "1";
    } catch {
      // Storage blocked: show the done page.
    }
    router.replace(seen ? "/dashboard" : DONE_PATH);
  }, [s.status, s.progress, router]);
  if (s.status === "failed") return <StepLoading />;
  return (
    <p aria-live="polite" className="text-body text-ink-2">
      Opening your onboarding…
    </p>
  );
}
