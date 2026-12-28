"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Field } from "@/components/auth/fields";
import { AttestationChoices, ChoiceGroup, Label, SelectField, attestationAnswers, attestationPatch } from "@/components/onboarding/controls";
import { api, type Attestation, type Profile } from "@/lib/api";
import { checkEmail } from "@/lib/auth-flow";
import { usePolling } from "@/lib/use-polling";
import { on } from "@/lib/words";
import { Card } from "../ui/Page";
import { useToast } from "../ui/Toast";
import { Change, Facts, FormPanel, SaveRow, Waiting, useSave } from "./parts";

/* /settings/profile: what Nori puts on forms. Read here, changed in a panel. */

const clean = (v: string) => v.trim() || null;
const yesNo = (v: boolean | null | undefined) => (v === true ? "yes" : v === false ? "no" : null);
const bool = (v: string | null) => (v ? v === "yes" : null);
const YES_NO = [
  { value: "yes" as const, label: "Yes" },
  { value: "no" as const, label: "No" },
];

const said = (v: boolean | null | undefined) => (v === true ? "Yes" : v === false ? "No" : null);
/** The same things `ATTESTATION_LABELS` says in full, short enough for a row. */
const AGREE: Record<Attestation, string> = {
  accuracy: "Saying it is all true",
  privacy: "Using your data",
  terms: "Their terms",
  contact: "Being contacted",
  retention: "Keeping your details",
  background_check: "A background check",
  ai_policy: "Their AI rules",
  recording: "Recorded interviews",
  demographic_data: "Keeping what you say about yourself",
  arbitration: "Arbitration, not court",
};
const PANELS = { contact: "How to reach you", work: "Work permit", pay: "Pay, start date and more", agree: "What you agree to" } as const;

export function AboutYou() {
  const me = usePolling("me", api.me, 300_000);
  const [open, setOpen] = useState<keyof typeof PANELS | null>(null);
  const say = useToast();
  if (!me.data) return <Waiting what="what Nori knows about you" error={me.error} retry={me.refresh} />;
  const p = me.data.profile;
  const saved = async () => {
    await me.refresh();
    setOpen(null);
    say("Saved.");
  };
  const pay = p.salaryExpectation;
  return (
    <>
      <Card title={PANELS.contact} id="contact" action={<Change of={PANELS.contact} onClick={() => setOpen("contact")} />}>
        <Facts facts={[["Name", p.fullName], ["Phone", p.phone], ["Email", p.email], ["Lives in", [p.city, p.state].filter(Boolean).join(", ")]]} />
      </Card>
      <Card title={PANELS.work} id="work" action={<Change of={PANELS.work} onClick={() => setOpen("work")} />}>
        <Facts facts={[["Can work in the US", said(p.workAuth.authorizedUS)], ["Needs a visa sponsor", said(p.workAuth.needsSponsorship)], ["Would move", said(p.willingToRelocate)], ["Can work in an office", said(p.worksOnSite)]]} />
      </Card>
      <Card title={PANELS.pay} id="pay" action={<Change of={PANELS.pay} onClick={() => setOpen("pay")} />}>
        <Facts
          facts={[
            ["Pay you ask for", pay && `$${pay.amount.toLocaleString("en-US")} a ${pay.period ?? "year"}`],
            ["Can start", p.earliestStartDate && on(`${p.earliestStartDate}T12:00:00`)],
            ["Years you have worked", p.yearsExperience],
            ["18 or older", said(p.over18)],
          ]}
        />
      </Card>
      <Card title={PANELS.agree} id="agree" action={<Change of={PANELS.agree} onClick={() => setOpen("agree")} />}>
        <p className="pb-1 text-sm text-ink-2">Forms ask you to agree to these. Nori ticks one only if you said yes here.</p>
        <Facts facts={(Object.keys(AGREE) as Attestation[]).map((k) => [AGREE[k], said(p.attestations?.[k]) ?? <span className="text-ink-2">Nori asks you</span>])} />
      </Card>
      <p className="text-sm text-ink-2">
        Your answers to other questions are in{" "}
        <Link href="/resume?tab=answers" className="link">
          Saved answers
        </Link>
        .
      </p>
      {open && (
        <FormPanel title={PANELS[open]} onClose={() => setOpen(null)}>
          {open === "contact" ? <Contact p={p} saved={saved} /> : open === "work" ? <Work p={p} saved={saved} /> : open === "pay" ? <Usual p={p} saved={saved} /> : <Agree p={p} saved={saved} />}
        </FormPanel>
      )}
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
            saved,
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
  return (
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
  return (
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
  );
}

function Agree({ p, saved }: Group) {
  const [a, setA] = useState(() => attestationAnswers(p.attestations));
  const s = useSave();
  return (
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
  );
}
