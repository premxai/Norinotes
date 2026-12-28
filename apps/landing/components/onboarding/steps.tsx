"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type * as JobTitles from "../../../../packages/graph/src/ontology/job-titles";
import { suggestLocations } from "../../../../packages/shared/src/location";
import { ChevronDownIcon } from "@/components/app/Icons";
import { Switch } from "@/components/app/ui/Bits";
import { ButtonLink } from "@/components/app/ui/Button";
import { Field } from "@/components/auth/fields";
import { api, type Profile, type User } from "@/lib/api";
import { checkEmail } from "@/lib/auth-flow";
import { AFTER_STEPS, STORE } from "@/lib/extension";
import { DONE_PATH, STEPS, draftOf, loadOnboarding, progressIndex, saveStep, setDraft, setNodes, takeFocusNext, useOnboarding, useStepGuard } from "@/lib/onboarding";
import { count } from "@/lib/words";
import { ChipsInput, ChoiceGroup, Label, StepFooter, StepLoading, StepShell } from "./controls";

/* Steps 2 and 3, the last page and the /onboarding redirect. */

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
/** Saving a step: the busy state, the error box, then on to the next page. */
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
    if (!r.ok) return setFailure({ text: r.error });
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
  const field = (k: keyof Contact, label: string, extra: Partial<Parameters<typeof Field>[0]> = {}, optional = false) => (
    <Field
      id={`contact-${k}`}
      label={<Label optional={optional}>{label}</Label>}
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
    <StepShell index={1} title="How can employers reach you?" lead={CONTACT_LEAD} failure={failure} footer={<StepFooter back={STEPS[0].path} onContinue={next} busy={busy} />}>
      <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 tablet:grid-cols-2">
        <div className="tablet:col-span-2">{field("fullName", "Full name", { autoComplete: "name" })}</div>
        {field("email", "Email", { type: "email", autoComplete: "email", inputMode: "email" })}
        {field("phone", "Phone", { type: "tel", autoComplete: "tel" }, true)}
        {field("city", "City", { autoComplete: "address-level2" })}
        {field("state", "State", { autoComplete: "address-level1" })}
      </div>
      <More title="Country, links and pronouns">
        <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 tablet:grid-cols-2">
          {field("country", "Country", { autoComplete: "country-name" })}
          {field("linkedin", "LinkedIn", { type: "url", autoComplete: "url" })}
          {field("website", "Website or portfolio", { type: "url" })}
          {field("github", "GitHub", { type: "url" })}
          {field("pronouns", "Pronouns")}
        </div>
      </More>
    </StepShell>
  );
}

const CONTACT_LEAD = "From your resume. Check that it is right.";

/** What most people can leave as it is, folded away. */
const More = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <details className="group">
    <summary className="flex min-h-9 w-fit cursor-pointer items-center gap-1.5 text-md font-medium text-ink">
      {title} <span className="font-normal text-ink-2">(optional)</span>
      <ChevronDownIcon size={16} className="text-ink-2 transition-transform group-open:rotate-180" />
    </summary>
    <div className="flex flex-col gap-3.5 pt-2.5">{children}</div>
  </details>
);

export function ContactStep() {
  const s = useStepGuard(1);
  if (s.status !== "ready" || !s.profile)
    return (
      <StepShell index={1} title="How can employers reach you?" lead={CONTACT_LEAD}>
        <StepLoading />
      </StepShell>
    );
  return <ContactForm profile={s.profile} />;
}

type Seniority = NonNullable<Profile["seniority"]>;
const SENIORITY_OPTIONS: { value: Seniority; label: string }[] = [
  { value: "intern", label: "Intern" },
  { value: "entry", label: "Just starting" },
  { value: "mid", label: "Middle" },
  { value: "senior", label: "Senior" },
  { value: "staff", label: "Staff or principal" },
  { value: "manager", label: "Manager or above" },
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
      setError(`Remove “${invalid}” and choose a job title from the list`);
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
    <StepShell index={2} title="What are you looking for?" lead="You can change this any time." failure={failure} footer={
        <StepFooter
          back={STEPS[1].path}
          onContinue={finish}
          label={STORE ? "Continue" : "Finish"}
          busy={busy}
          extra={
            <button type="button" className="link min-h-9 text-md" onClick={() => void save("preferences", {}, AFTER_STEPS, true)}>
              Skip
            </button>
          }
        />
      }>
      <div className="flex flex-col gap-4">
        <ChipsInput
          id="prefs-titles"
          label="Roles"
          values={v.titles}
          onChange={(titles) => (update({ titles }), setError(null))}
          placeholder="Add a job title"
          suggest={catalog.suggestTitles}
          validate={(title) => catalog.isJobTitle(title) ? null : "Choose a job title from the list, like Software Engineer"}
          error={error}
          after={
            suggestions.length > 0 && (
              <p className="flex flex-wrap items-center gap-x-3 text-sm text-ink-2">
                From your resume:
                {suggestions.map((t) => (
                  <button key={t} type="button" onClick={() => (update({ titles: [...v.titles, t] }), setError(null))} className="link min-h-8 text-sm">
                    + {t}
                  </button>
                ))}
              </p>
            )
          }
        />
        <ChipsInput id="prefs-locations" label="Places" values={v.locations} onChange={(locations) => update({ locations })} suggest={suggestLocations} placeholder="Add a city or state" />
        <Switch on={v.remote !== "no"} onChange={(on) => update({ remote: on ? "ok" : "no" })} label="Remote jobs too" />
        {v.remote !== "no" && <Switch on={v.remote === "only"} onChange={(on) => update({ remote: on ? "only" : "ok" })} label="Only remote jobs" />}
        <Field id="prefs-min" label={<Label optional>The least pay you would take</Label>} inputMode="numeric" placeholder="90,000 dollars a year" value={v.salaryMin} onChange={(e) => update({ salaryMin: e.target.value })} />
      </div>
      <More title="Your level and companies to leave out">
        <ChoiceGroup
          legend="Your level"
          name="prefs-seniority"
          options={SENIORITY_OPTIONS}
          value={v.seniority}
          onChange={(level) => update({ seniority: v.seniority.includes(level) ? v.seniority.filter((x) => x !== level) : [...v.seniority, level] })}
        />
        <ChipsInput id="prefs-skip" label="Companies to leave out" values={v.skip} onChange={(skip) => update({ skip })} placeholder="Your current employer" />
      </More>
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
      <StepShell index={2} title="What are you looking for?" lead="You can change this any time.">
        {failed ? <p role="alert" className="text-md text-ink">Nori could not load the job titles. Load this page again.</p> : <StepLoading />}
      </StepShell>
    );
  return <PreferencesForm profile={s.profile} catalog={catalog} />;
}

// ---- Done -------------------------------------------------------------------------------------------------------------

const DONE_SEEN = "norinote-onboarding-done-seen";
const POLL_MS = 5000;
const POLL_FOR_MS = 60_000;

/** The end: Nori is already looking. What it finds, it says here for as long as they stay. */
export function DoneStep() {
  const s = useStepGuard(STEPS.length);
  const [user, setUser] = useState<User | null>(null);
  const [resent, setResent] = useState<string | null>(null);
  const [jobs, setJobs] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const ready = s.status === "ready" && s.progress === "done";
  useEffect(() => {
    if (!ready) return;
    if (takeFocusNext()) heading.current?.focus();
    try {
      sessionStorage.setItem(DONE_SEEN, "1");
    } catch {
      // Storage blocked: /onboarding shows this page again next time, which is harmless.
    }
    let live = true;
    void api.me().then((r) => live && r.ok && setUser(r.data.user));
    // The first jobs: every 5 s for up to a minute.
    const started = Date.now();
    const poll = async () => {
      const r = await api.jobs({ view: "best", limit: 100 });
      if (!live) return;
      const matches = r.ok ? r.data.filter((item) => item.match).length : 0;
      if (matches) return setJobs(matches);
      if (Date.now() - started < POLL_FOR_MS) timer = window.setTimeout(poll, POLL_MS);
    };
    let timer = window.setTimeout(poll, 0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [ready]);
  if (!ready)
    return (
      <div className="w-full max-w-[520px]">
        <StepLoading />
      </div>
    );
  const first = s.profile?.fullName?.trim().split(/\s+/)[0];
  return (
    <div className="flex w-full max-w-[440px] flex-col items-center text-center">
      {/* eslint-disable-next-line @next/next/no-img-element -- a small local picture, already sized */}
      <img src="/app/nori-celebrate.webp" alt="" width={120} height={120} className="h-30 w-auto" />
      <h1 ref={heading} tabIndex={-1} className="mt-4 text-[1.625rem] leading-8 font-semibold tracking-[-0.01em] text-ink outline-none">
        You are all set{first ? `, ${first}` : ""}
      </h1>
      <p aria-live="polite" className="mt-1.5 text-[0.9375rem] leading-5.5 text-ink-2">
        {jobs ? `Nori already found ${jobs === 100 ? "100 or more jobs" : count(jobs, "job")} for you.` : "Nori is finding your first jobs now."}
      </p>
      {user && !user.emailVerifiedAt && (
        <p className="mt-4 rounded-input bg-gold-tint px-4 py-3 text-md text-ink [overflow-wrap:anywhere]">
          Open the link Nori sent to {user.email}. Nori can send applications after that.{" "}
          <button
            type="button"
            className="link"
            onClick={async () => {
              const r = await api.resendVerification();
              setResent(r.ok ? "Sent" : r.error);
            }}
          >
            {resent ?? "Send it again"}
          </button>
        </p>
      )}
      <ButtonLink look="main" href="/dashboard" className="mt-5 px-5 laptop:min-h-11">
        See your dashboard
      </ButtonLink>
      {s.skipped.includes("preferences") && (
        <Link href={STEPS[2].path} className="link mt-4 text-md">
          Say what you are looking for
        </Link>
      )}
    </div>
  );
}

// ---- /onboarding ------------------------------------------------------------------------------------------------------

/** /onboarding: opens the step to resume at, the last page once, then the dashboard. */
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
  return (
    <div className="w-full max-w-[520px]">
      <StepLoading />
    </div>
  );
}
