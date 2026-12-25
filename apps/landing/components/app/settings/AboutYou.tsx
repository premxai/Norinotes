"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Field } from "@/components/auth/fields";
import { AttestationChoices, ChoiceGroup, Label, SelectField, attestationAnswers, attestationPatch } from "@/components/onboarding/controls";
import { api, type Profile } from "@/lib/api";
import { checkEmail } from "@/lib/auth-flow";
import { usePolling } from "@/lib/use-polling";
import { on } from "@/lib/words";
import { Fold, SaveRow, Waiting, useSave } from "./parts";

/* /settings/profile: what Nori puts on forms. Each group saves by itself. */

const clean = (v: string) => v.trim() || null;
const yesNo = (v: boolean | null | undefined) => (v === true ? "yes" : v === false ? "no" : null);
const bool = (v: string | null) => (v ? v === "yes" : null);
const YES_NO = [
  { value: "yes" as const, label: "Yes" },
  { value: "no" as const, label: "No" },
];

export function AboutYou() {
  const me = usePolling("me", api.me, 300_000);
  if (!me.data) return <Waiting what="what Nori knows about you" error={me.error} retry={me.refresh} />;
  const p = me.data.profile;
  const saved = me.refresh;
  return (
    <>
      <p className="text-md text-ink-2">
        Nori fills forms with these. Your answers to other questions are under{" "}
        <Link href="/resume?tab=answers" className="link">
          Resume, Saved answers
        </Link>
        .
      </p>
      <Contact p={p} saved={saved} />
      <Work p={p} saved={saved} />
      <Usual p={p} saved={saved} />
      <Agree p={p} saved={saved} />
    </>
  );
}

type Group = { p: Profile; saved: () => unknown };
const Two = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-1 gap-5 tablet:grid-cols-2">{children}</div>;

const CONTACT = ["fullName", "firstName", "lastName", "email", "phone", "country", "city", "state", "address", "zip", "linkedin", "website", "github"] as const;
type ContactKey = (typeof CONTACT)[number];

function Contact({ p, saved }: Group) {
  const [c, setC] = useState(() => Object.fromEntries(CONTACT.map((k) => [k, p[k] ?? ""])) as Record<ContactKey, string>);
  const [wrong, setWrong] = useState<Partial<Record<ContactKey, string | null>>>({});
  const s = useSave();
  const field = (k: ContactKey, label: ReactNode, extra: Partial<Parameters<typeof Field>[0]> = {}) => (
    <Field
      id={`you-${k}`}
      label={label}
      value={c[k]}
      error={wrong[k]}
      onChange={(e) => {
        setC({ ...c, [k]: e.target.value });
        setWrong({ ...wrong, [k]: null });
        s.clear();
      }}
      {...extra}
    />
  );
  return (
    <Fold title="How to reach you" summary={[p.fullName, p.phone].filter(Boolean).join(" · ")} open>
      <form
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          const bad = { fullName: c.fullName.trim() ? null : "Enter your full name", email: checkEmail(c.email) };
          setWrong(bad);
          if (bad.fullName || bad.email) return document.getElementById(bad.fullName ? "you-fullName" : "you-email")?.focus();
          // First and last name go along only when changed here: otherwise they follow the full name.
          const { firstName, lastName, ...rest } = c;
          const names = { ...(firstName.trim() !== (p.firstName ?? "") && { firstName }), ...(lastName.trim() !== (p.lastName ?? "") && { lastName }) };
          void s.save(
            () => api.saveProfile(Object.fromEntries(Object.entries({ ...rest, ...names }).map(([k, v]) => [k, clean(v)]))),
            (next) => {
              setC((x) => ({ ...x, firstName: next.firstName ?? "", lastName: next.lastName ?? "" }));
              return saved();
            },
          );
        }}
      >
        {field("fullName", "Full name", { autoComplete: "name" })}
        <Two>
          {field("firstName", "First name on forms", { autoComplete: "given-name" })}
          {field("lastName", "Last name on forms", { autoComplete: "family-name" })}
          {field("email", "Email for employers", { type: "email", autoComplete: "email" })}
          {field("phone", <Label optional>Phone</Label>, { type: "tel", autoComplete: "tel" })}
          {field("city", "City", { autoComplete: "address-level2" })}
          {field("state", "State", { autoComplete: "address-level1" })}
          {field("country", "Country", { autoComplete: "country-name" })}
          {field("zip", <Label optional>ZIP code</Label>, { autoComplete: "postal-code" })}
        </Two>
        {field("address", <Label optional>Street address</Label>, { autoComplete: "address-line1" })}
        <Two>
          {field("linkedin", <Label optional>LinkedIn</Label>, { type: "url" })}
          {field("website", <Label optional>Website</Label>, { type: "url" })}
          {field("github", <Label optional>GitHub</Label>, { type: "url" })}
        </Two>
        <SaveRow s={s} />
      </form>
    </Fold>
  );
}

function Work({ p, saved }: Group) {
  const auth = p.workAuth;
  const [w, setW] = useState({ allowed: yesNo(auth.authorizedUS), sponsor: yesNo(auth.needsSponsorship), status: auth.status ?? "", visa: auth.visaType ?? "", move: yesNo(p.willingToRelocate), office: yesNo(p.worksOnSite) });
  const s = useSave();
  const set = (patch: Partial<typeof w>) => {
    setW({ ...w, ...patch });
    s.clear();
  };
  const summary = [auth.authorizedUS === true ? "Can work in the US" : auth.authorizedUS === false ? "Cannot work in the US yet" : null, auth.needsSponsorship === true ? "needs a visa sponsor" : auth.needsSponsorship === false ? "no visa sponsor needed" : null].filter(Boolean).join(", ");
  return (
    <Fold title="Work permit" summary={summary || "Not answered yet"} open={auth.authorizedUS == null}>
      <form
        noValidate
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          void s.save(
            () =>
              api.saveProfile({
                workAuth: { authorizedUS: bool(w.allowed), needsSponsorship: bool(w.sponsor), status: w.status || null, visaType: w.status === "visa" ? clean(w.visa) : null },
                willingToRelocate: bool(w.move),
                worksOnSite: bool(w.office),
              }),
            saved,
          );
        }}
      >
        <ChoiceGroup legend="Are you allowed to work in the US?" name="you-allowed" options={YES_NO} value={w.allowed} onChange={(allowed) => set({ allowed })} />
        <ChoiceGroup legend="Will you need an employer to sponsor a visa, now or later?" name="you-sponsor" options={YES_NO} value={w.sponsor} onChange={(sponsor) => set({ sponsor })} />
        <Two>
          <SelectField
            id="you-status"
            label="Your status"
            value={w.status}
            onChange={(status) => set({ status })}
            placeholder="Choose one"
            options={[
              { value: "citizen", label: "US citizen" },
              { value: "permanent_resident", label: "Permanent resident" },
              { value: "visa", label: "On a visa" },
              { value: "other", label: "Something else" },
            ]}
          />
          {w.status === "visa" && <Field id="you-visa" label="Which visa" value={w.visa} placeholder="H-1B or F-1 OPT" onChange={(e) => set({ visa: e.target.value })} />}
        </Two>
        <ChoiceGroup legend={<Label optional>Would you move for a job?</Label>} name="you-move" options={YES_NO} value={w.move} onChange={(move) => set({ move })} />
        <div className="flex flex-col gap-2">
          <ChoiceGroup legend={<Label optional>Can you work in an office, up to five days a week?</Label>} name="you-office" options={YES_NO} value={w.office} onChange={(office) => set({ office })} />
          <p className="text-sm text-ink-2">Yes covers jobs in your city, and elsewhere if you would move. With No, Nori asks you for each job.</p>
        </div>
        <SaveRow s={s} />
      </form>
    </Fold>
  );
}

function Usual({ p, saved }: Group) {
  const [v, setV] = useState({
    years: String(p.yearsExperience ?? ""), heard: p.heardAbout ?? "",
    pay: p.salaryExpectation ? p.salaryExpectation.amount.toLocaleString("en-US") : "", period: String(p.salaryExpectation?.period ?? "year"),
    start: p.earliestStartDate ?? "", notice: p.noticePeriodWeeks != null ? String(p.noticePeriodWeeks) : "",
    clearance: p.securityClearance ?? "None", adult: yesNo(p.over18), all: yesNo(p.listsAllEmployers),
  });
  const s = useSave();
  const set = (patch: Partial<typeof v>) => {
    setV({ ...v, ...patch });
    s.clear();
  };
  const whole = (text: string, most: number) => (text.trim() && (!/^\d+$/.test(text.trim()) || Number(text) > most) ? `Enter a whole number from 0 to ${most}.` : null);
  const yearsWrong = whole(v.years, 60);
  const noticeWrong = whole(v.notice, 104);
  const pay = v.pay.trim().replace(/^\$\s+/, "$");
  const amount = Number(pay.replace(/[$,]/g, ""));
  const payWrong = pay && (!/^\$?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(pay) || !Number.isFinite(amount) || amount <= 0) ? "Enter an amount like 120,000 or 35.50." : null;
  const now = new Date();
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  const summary = [p.salaryExpectation ? `$${p.salaryExpectation.amount.toLocaleString("en-US")} a ${p.salaryExpectation.period ?? "year"}` : null, p.earliestStartDate ? `can start ${on(`${p.earliestStartDate}T12:00:00`)}` : null].filter(Boolean).join(", ");
  return (
    <Fold title="Pay, start date and more" summary={summary}>
      <form
        noValidate
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (yearsWrong || payWrong || noticeWrong) return document.getElementById(payWrong ? "you-pay" : yearsWrong ? "you-years" : "you-notice")?.focus();
          void s.save(
            () =>
              api.saveProfile({
                yearsExperience: v.years.trim() ? Number(v.years) : null,
                heardAbout: clean(v.heard),
                salaryExpectation: pay ? { amount, currency: p.salaryExpectation?.currency ?? "USD", period: v.period } : null,
                // An old date the person did not touch would be refused as one in the past.
                ...(v.start !== (p.earliestStartDate ?? "") ? { earliestStartDate: clean(v.start) } : {}),
                timezoneOffset: new Date().getTimezoneOffset(),
                noticePeriodWeeks: v.notice.trim() ? Number(v.notice) : null,
                securityClearance: v.clearance,
                over18: bool(v.adult),
                listsAllEmployers: bool(v.all),
              }),
            saved,
          );
        }}
      >
        <Two>
          <Field id="you-pay" label={<Label optional>Pay you ask for</Label>} inputMode="decimal" placeholder="120,000" value={v.pay} error={payWrong} onChange={(e) => set({ pay: e.target.value })} />
          <SelectField
            id="you-period"
            label="That is"
            value={v.period}
            onChange={(period) => set({ period })}
            options={[
              { value: "year", label: "A year" },
              { value: "month", label: "A month" },
              { value: "hour", label: "An hour" },
            ]}
          />
          <Field id="you-start" type="date" min={today} label={<Label optional>First day you can start</Label>} value={v.start} onChange={(e) => set({ start: e.target.value })} />
          <Field id="you-notice" label={<Label optional>Weeks of notice you must give</Label>} inputMode="numeric" value={v.notice} error={noticeWrong} onChange={(e) => set({ notice: e.target.value })} />
          <Field id="you-years" label={<Label optional>Years you have worked</Label>} inputMode="numeric" value={v.years} error={yearsWrong} onChange={(e) => set({ years: e.target.value })} />
          <Field id="you-heard" label={<Label optional>How you hear about jobs</Label>} placeholder="Job board" maxLength={200} value={v.heard} onChange={(e) => set({ heard: e.target.value })} />
          <SelectField id="you-clearance" label="Security clearance" value={v.clearance} onChange={(clearance) => set({ clearance })} options={["None", "Public trust", "Secret", "Top secret"].map((o) => ({ value: o, label: o }))} />
        </Two>
        <ChoiceGroup legend="Are you 18 or older?" name="you-adult" options={YES_NO} value={v.adult} onChange={(adult) => set({ adult })} />
        <div className="flex flex-col gap-2">
          <ChoiceGroup legend={<Label optional>Is every employer you have had on your Career Graph, short jobs too?</Label>} name="you-all" options={YES_NO} value={v.all} onChange={(all) => set({ all })} />
          <p className="text-sm text-ink-2">With Yes, Nori can say No for you when a form asks if you worked there before.</p>
        </div>
        <SaveRow s={s} />
      </form>
    </Fold>
  );
}

function Agree({ p, saved }: Group) {
  const [a, setA] = useState(() => attestationAnswers(p.attestations));
  const s = useSave();
  const answered = Object.values(a).filter(Boolean).length;
  return (
    <Fold title="What you agree to" summary={answered ? `${answered} of ${Object.keys(a).length} answered` : "Nori asks you each time"}>
      <form
        noValidate
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          void s.save(() => api.saveProfile({ attestations: attestationPatch(a) }), saved);
        }}
      >
        <p className="text-md text-ink-2">Forms ask you to agree to things like these. Nori ticks one only if you agreed to it here. Leave one empty and Nori asks you when it comes up.</p>
        <AttestationChoices
          name="you-agree"
          value={a}
          onChange={(k, x) => {
            setA({ ...a, [k]: x });
            s.clear();
          }}
        />
        <SaveRow s={s} />
      </form>
    </Fold>
  );
}
