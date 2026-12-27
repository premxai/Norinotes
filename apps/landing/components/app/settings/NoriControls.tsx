"use client";

import { useState } from "react";
import { Field } from "@/components/auth/fields";
import { ChoiceGroup, SelectField } from "@/components/onboarding/controls";
import { api, type NoriSchedule, type NoriSettings } from "@/lib/api";
import { useDesk } from "@/lib/desk";
import { inChrome, STORE } from "@/lib/extension";
import { usePolling } from "@/lib/use-polling";
import { ago } from "@/lib/words";
import { AMOUNT_CHOICES, FIT_CHOICES, fitChoiceOf, minFitOf, type FitChoice } from "../../../../../packages/shared/src/nori-choices";
import { AddNori } from "@/components/AddNori";
import { ReadyProgress, useRunningBatch } from "../jobs/GetReady";
import { NoriChat } from "../nori/NoriChat";
import { usePlace } from "../send/ChromeSend";
import { Switch } from "../ui/Bits";
import { Button, ButtonLink, buttonLook } from "../ui/Button";
import { Card } from "../ui/Page";
import { useToast } from "../ui/Toast";
import { SaveRow, Waiting, useSave } from "./parts";

/* /settings/nori: how much Nori does by itself. It gets applications ready, and sends the ones they press Apply or Send on once they said it may. */

const DAYS = [["mon", "Mon"], ["tue", "Tue"], ["wed", "Wed"], ["thu", "Thu"], ["fri", "Fri"], ["sat", "Sat"], ["sun", "Sun"]] as const;
const zones = () => (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? ["UTC"];
export const zoneOptions = (now: string) => [...new Set([now, ...zones()])].map((z) => ({ value: z, label: z.replaceAll("_", " ") }));

export function NoriControls() {
  const settings = usePolling("nori-settings", api.noriSettings, 300_000);
  const schedule = usePolling("nori-schedule", api.noriSchedule, 300_000);
  const [chatting, setChatting] = useState(false);
  const [version, setVersion] = useState(0);
  const say = useToast();
  const all = [settings, schedule];
  const refresh = () => Promise.all(all.map((x) => x.refresh()));
  if (!settings.data || !schedule.data) return <Waiting what="how Nori works" error={settings.error ?? schedule.error} retry={refresh} />;
  const s = settings.data.settings;
  return (
    <>
      <Card title={s.paused ? "Nori is paused" : "Nori is on"} id="nori-on">
        <p className="text-md text-ink-2">{s.paused ? "It only gets ready what you ask for, and sends nothing." : "It looks for jobs that fit you and gets applications ready. You look at those before they are sent."}</p>
        <div className="flex flex-wrap items-center gap-3 pt-5">
          <Button
            busyText={s.paused ? "Turning on…" : "Pausing…"}
            onClick={async () => {
              const r = await api.saveNoriSettings({ paused: !s.paused });
              if (!r.ok) return say(r.error, { tone: "error" });
              await refresh();
            }}
          >
            {s.paused ? "Turn Nori on" : "Pause Nori"}
          </Button>
          <Button look="plain" onClick={() => setChatting(true)}>
            Ask Nori to change something
          </Button>
        </div>
      </Card>
      <InChrome />
      <Sending />
      <Ready />
      <When key={`when-${version}`} plan={schedule.data.schedule} saved={schedule.refresh} />
      <Much key={`much-${version}`} s={s} saved={refresh} />
      {chatting && <NoriChat onClose={() => setChatting(false)} onChanged={() => void refresh().then(() => setVersion((n) => n + 1))} />}
    </>
  );
}

/** Whether the extension is there. Not shown before people can get it. */
function InChrome() {
  const { data, refresh } = useDesk().sending;
  const place = usePlace();
  if (!STORE || !data) return null;
  const is = inChrome(data);
  const here = place === "chrome";
  const { title, text } = {
    connected: { title: "Nori is in your Chrome", text: "It is connected. It fills in your applications while Nori is open there." },
    away: { title: "Nori is not connected to Chrome", text: `Last connected: ${ago(data.lastSeenAt)}. ${here ? "If Nori is not in this Chrome, add it here." : "Open Nori in Chrome on your computer, and it connects again."}` },
    never: { title: "Add Nori to Chrome", text: here ? "With its extension, Nori fills in your applications here and can send them." : "With its extension, Nori fills in your applications and can send them. Do this in Chrome on your computer." },
  }[is];
  return (
    <Card title={title} id="chrome">
      <p role="status" className="text-md text-ink-2">{text}</p>
      {here && is !== "connected" && (
        <div className="flex flex-wrap items-center gap-3 pt-5">
          <AddNori check={refresh} label="Open the Chrome Web Store" className={buttonLook(is === "never" ? "main" : "outline")} againClassName={buttonLook("outline")} />
        </div>
      )}
    </Card>
  );
}

const SITES: Record<string, string> = { greenhouse: "Greenhouse", lever: "Lever", ashby: "Ashby" };
const SENDS = {
  on: { title: "Nori sends for you", text: "Press Apply once. Nori makes the resume, fills in the form in your Chrome and presses Submit. It asks you when something is missing." },
  paused: { title: "Sending is paused", text: "Nothing goes out. What you apply to waits, and goes on when you turn this back on." },
  off: { title: "You press Submit yourself", text: "Nori fills in each form in your Chrome, and you press Submit. Turn this on, and one press on Apply is enough." },
} as const;

/** May Nori press Submit? The same answer as on the first Apply (send/Consent.tsx). */
function Sending() {
  const { sending } = useDesk();
  const say = useToast();
  const { data, error, refresh } = sending;
  if (!data) return error ? <Waiting what="how Nori sends" error={error} retry={refresh} /> : null;
  const save = async (change: Parameters<typeof api.saveSending>[0]) => {
    const r = await api.saveSending(change);
    if (!r.ok) say([r.error, r.detail].filter(Boolean).join(". ").replace("..", "."), { tone: "error" });
    await refresh();
  };
  const { title, text } = SENDS[data.mode];
  return (
    <Card title={title} id="sending">
      <p className="text-md text-ink-2">{text} It works on Greenhouse, Lever and Ashby.</p>
      {data.mode !== "off" &&
        data.pausedSystems.map((p) => (
          <div key={p.ats} className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-row bg-soft px-4 py-3">
            <p className="min-w-0 flex-1 basis-60 text-sm text-ink">
              <strong className="font-semibold">{SITES[p.ats] ?? p.ats} is paused.</strong> Its site took Nori for a program, so Nori stopped sending there.
            </p>
            <Button busyText="Turning on…" onClick={() => save({ resume: p.ats })}>
              Send there again
            </Button>
          </div>
        ))}
      <div className="flex flex-wrap items-center gap-3 pt-5">
        {data.mode === "on" ? (
          <Button busyText="Pausing…" onClick={() => save({ mode: "paused" })}>
            Pause sending
          </Button>
        ) : (
          <Button look={data.mode === "off" ? "outline" : "main"} busyText="Turning on…" onClick={() => save({ mode: "on" })}>
            {data.mode === "off" ? "Let Nori send for me" : "Send again"}
          </Button>
        )}
        {data.mode !== "off" && (
          <Button look="plain" busyText="Turning off…" onClick={() => save({ mode: "off" })}>
            I press Submit myself
          </Button>
        )}
      </div>
    </Card>
  );
}

/** Starting several at once is on Jobs, beside the jobs it is about; here is how far Nori is. */
function Ready() {
  const { running, refresh } = useRunningBatch();
  return (
    <Card title={running ? "Nori is getting several ready" : "Get several ready now"} id="ready">
      {running ? (
        <ReadyProgress batch={running} refresh={refresh} />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
          <p className="min-w-0 flex-1 basis-64 text-md text-ink-2">Over your Best Picks, press “Get several ready” and choose how many.</p>
          <ButtonLink href="/jobs">See your Best Picks</ButtonLink>
        </div>
      )}
    </Card>
  );
}

function When({ plan, saved }: { plan: NoriSchedule; saved: () => unknown }) {
  const [v, setV] = useState({ enabled: plan.enabled, days: plan.days, time: plan.time, timezone: plan.timezone });
  const s = useSave();
  const set = (patch: Partial<typeof v>) => {
    setV({ ...v, ...patch });
    s.clear();
  };
  return (
    <Card title="When Nori works" id="when">
      <form
        noValidate
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (v.enabled && !v.days.length) return s.fail("Choose at least one day.");
          if (v.enabled && !v.time) return s.fail("Choose a time.");
          void s.save(() => api.saveNoriSchedule(v.enabled ? v : { enabled: false }), saved);
        }}
      >
        <Switch on={v.enabled} onChange={(enabled) => set({ enabled })} label="Get new jobs ready by itself" hint="On the days and from the time you choose. You find them on your Tracker." />
        {v.enabled && (
          <>
            <fieldset>
              <legend className="pb-2 text-md font-semibold text-ink">Days</legend>
              <div className="flex flex-wrap gap-2">
                {DAYS.map(([id, label]) => {
                  const on = v.days.includes(id);
                  return (
                    <button key={id} type="button" aria-pressed={on} onClick={() => set({ days: on ? v.days.filter((d) => d !== id) : [...v.days, id] })} className={`min-h-11 min-w-14 rounded-full border px-4 text-sm ${on ? "border-ink bg-accent font-semibold text-on-accent" : "border-line-strong text-ink hover:bg-soft"}`}>
                      {label}
                    </button>
                  );
                })}
              </div>
            </fieldset>
            <div className="grid grid-cols-1 gap-5 tablet:grid-cols-2">
              <Field id="when-time" type="time" label="From" value={v.time} onChange={(e) => set({ time: e.target.value })} />
              <SelectField id="when-zone" label="Time zone" value={v.timezone} onChange={(timezone) => set({ timezone })} options={zoneOptions(v.timezone)} />
            </div>
          </>
        )}
        <SaveRow s={s} />
      </form>
    </Card>
  );
}

function Much({ s: now, saved }: { s: NoriSettings; saved: () => unknown }) {
  const [limit, setLimit] = useState(String(now.dailyLimit));
  const [picky, setPicky] = useState(now.aggressiveness);
  // Null until they choose: a number saved before stays as it is.
  const [fit, setFit] = useState<FitChoice | null>(null);
  const [gap, setGap] = useState(String(now.spacingMinutes));
  const s = useSave();
  const whole = (text: string, most: number) => (/^\d+$/.test(text.trim()) && Number(text) >= 1 && Number(text) <= most ? null : `Enter a whole number from 1 to ${most}.`);
  const limitWrong = whole(limit, 100);
  const gapWrong = whole(gap, 60);
  const number = "max-w-40";
  return (
    <Card title="How much it does" id="much">
      <form
        noValidate
        className="flex flex-col gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (limitWrong || gapWrong) return document.getElementById(limitWrong ? "much-limit" : "much-gap")?.focus();
          void s.save(() => api.saveNoriSettings({ dailyLimit: Number(limit), aggressiveness: picky, spacingMinutes: Number(gap), ...(fit ? { minFit: minFitOf(fit) } : {}) }), saved);
        }}
      >
        <div>
          <ChoiceGroup
            legend="Which jobs it may pick by itself"
            name="much-fit"
            options={FIT_CHOICES}
            value={fit ?? fitChoiceOf(now.minFit)}
            onChange={(x) => {
              setFit(x);
              s.clear();
            }}
          />
          <p className="pt-2 text-sm text-ink-2">Best Picks stays the same. You can press Apply on any job.</p>
        </div>
        <ChoiceGroup
          legend="How many it gets ready by itself"
          name="much-picky"
          options={AMOUNT_CHOICES}
          value={picky}
          onChange={(x) => {
            setPicky(x);
            s.clear();
          }}
        />
        <div className="grid grid-cols-1 gap-5 tablet:grid-cols-2">
          <Field
            id="much-limit"
            label="Most in one day"
            hint="1 to 100. Counts the ones you ask for too."
            inputMode="numeric"
            className={number}
            value={limit}
            error={limitWrong}
            onChange={(e) => {
              setLimit(e.target.value);
              s.clear();
            }}
          />
          <Field
            id="much-gap"
            label="Minutes between two"
            hint="1 to 60"
            inputMode="numeric"
            className={number}
            value={gap}
            error={gapWrong}
            onChange={(e) => {
              setGap(e.target.value);
              s.clear();
            }}
          />
        </div>
        <SaveRow s={s} />
      </form>
    </Card>
  );
}
