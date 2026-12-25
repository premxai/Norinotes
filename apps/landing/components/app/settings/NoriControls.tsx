"use client";

import Link from "next/link";
import { useState } from "react";
import { Field } from "@/components/auth/fields";
import { ChoiceGroup, SelectField } from "@/components/onboarding/controls";
import { api, type Aggressiveness, type Batch, type NoriSchedule, type NoriSettings } from "@/lib/api";
import { FIT_CHOICES, fitChoiceOf, minFitOf, type FitChoice } from "@/lib/fit-choice";
import { usePolling } from "@/lib/use-polling";
import { count } from "@/lib/words";
import { NoriChat } from "../nori/NoriChat";
import { Switch } from "../ui/Bits";
import { Button } from "../ui/Button";
import { Card } from "../ui/Page";
import { Note } from "../ui/States";
import { useToast } from "../ui/Toast";
import { SaveRow, Waiting, useSave } from "./parts";

/* /settings/nori: how much Nori does by itself. It gets applications ready; the person sends every one. */

const DAYS = [["mon", "Mon"], ["tue", "Tue"], ["wed", "Wed"], ["thu", "Thu"], ["fri", "Fri"], ["sat", "Sat"], ["sun", "Sun"]] as const;
const PICKY: { value: Aggressiveness; label: string }[] = [
  { value: "cautious", label: "Up to 10 a week, the very best" },
  { value: "balanced", label: "Up to 20 a week, good ones too" },
  { value: "wide", label: "Up to 30 a week, some long shots too" },
];
const zones = () => (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? ["UTC"];
export const zoneOptions = (now: string) => [...new Set([now, ...zones()])].map((z) => ({ value: z, label: z.replaceAll("_", " ") }));

export function NoriControls() {
  const settings = usePolling("nori-settings", api.noriSettings, 300_000);
  const schedule = usePolling("nori-schedule", api.noriSchedule, 300_000);
  const status = usePolling("agent-status", api.agentStatus, 60_000);
  const [chatting, setChatting] = useState(false);
  const [version, setVersion] = useState(0);
  const say = useToast();
  const all = [settings, schedule, status];
  const refresh = () => Promise.all(all.map((x) => x.refresh()));
  if (!settings.data || !schedule.data) return <Waiting what="how Nori works" error={settings.error ?? schedule.error} retry={refresh} />;
  const s = settings.data.settings;
  return (
    <>
      <Card title={s.paused ? "Nori is paused" : "Nori is on"} id="nori-on">
        <p className="text-md text-ink-2">{s.paused ? "It only gets ready what you ask for." : "It looks for jobs that fit you and gets applications ready. You look at each one and send it yourself."}</p>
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
      <Ready left={status.data ? Math.max(0, status.data.dailyCap - status.data.usedToday) : null} onStarted={refresh} />
      <When key={`when-${version}`} plan={schedule.data.schedule} saved={schedule.refresh} />
      <Much key={`much-${version}`} s={s} saved={refresh} />
      {chatting && <NoriChat onClose={() => setChatting(false)} onChanged={() => void refresh().then(() => setVersion((n) => n + 1))} />}
    </>
  );
}

const WAITING: Record<NonNullable<Batch["waitingFor"]>, string> = {
  spacing: "Nori takes a short break between two.",
  daily_limit: "That is all for today. It goes on tomorrow.",
  preparing: "Nori is writing.",
  you: "Some need you.",
  paused: "Nori is paused.",
};

/** The Best Picks, now, without waiting for the next planned time. */
function Ready({ left, onStarted }: { left: number | null; onStarted: () => unknown }) {
  const batches = usePolling("nori-batches", api.batches, (d) => (d?.batches.some((b) => b.status === "running") ? 5000 : 120_000));
  const running = batches.data?.batches.find((b) => b.status === "running");
  const [many, setMany] = useState("5");
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const say = useToast();
  const most = Math.min(50, left ?? 5);
  const options = [1, 3, 5, 10, 20, 50].filter((n) => n < most).concat(most > 0 ? [most] : []);
  const chosen = options.includes(Number(many)) ? Number(many) : (options.at(-1) ?? 0);
  if (running) {
    const c = running.counts;
    const done = c.total - c.preparing - c.working;
    return (
      <Card title="Getting your Best Picks ready" id="ready">
        <p role="status" className="text-md text-ink tabular-nums">
          {done} of {c.total} done.{running.waitingFor && <span className="text-ink-2"> {WAITING[running.waitingFor]}</span>}
        </p>
        <div aria-hidden="true" className="mt-3 h-2 overflow-hidden rounded-full bg-soft-2">
          <div className="h-full rounded-full bg-grass" style={{ width: `${c.total ? (done / c.total) * 100 : 0}%` }} />
        </div>
        <div className="flex flex-wrap items-center gap-5 pt-5">
          <Button
            busyText="Stopping…"
            onClick={async () => {
              const r = await api.stopBatch(running.id);
              if (!r.ok) return say(r.error, { tone: "error" });
              await batches.refresh();
              say("Stopped. What is ready stays on your Tracker.");
            }}
          >
            Stop
          </Button>
          <Link href="/tracker" className="link text-sm">
            See them on your Tracker
          </Link>
        </div>
      </Card>
    );
  }
  return (
    <Card title="Get your Best Picks ready now" id="ready">
      {left === 0 ? (
        <p className="text-md text-ink-2">Nori has got ready all it can today. You can raise the daily limit below.</p>
      ) : (
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-32">
            <SelectField id="ready-many" label="How many" value={String(chosen)} onChange={setMany} options={options.map((n) => ({ value: String(n), label: count(n, "job") }))} />
          </div>
          <Button
            look="main"
            busyText="Starting…"
            className="min-h-12"
            disabled={left === null}
            onClick={async () => {
              setNote(null);
              const r = await api.applyRecommended(chosen);
              if (!r.ok) return setNote({ tone: "error", text: r.error });
              if (!r.data.added && !r.data.reused) setNote({ tone: "ok", text: "You already have every Best Pick on your Tracker." });
              await Promise.all([batches.refresh(), onStarted()]);
            }}
          >
            Get them ready
          </Button>
        </div>
      )}
      {note && (
        <div className="pt-3">
          <Note tone={note.tone}>{note.text}</Note>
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
        <Switch on={v.enabled} onChange={(enabled) => set({ enabled })} label="Get new Best Picks ready by itself" hint="On the days and from the time you choose. You find them on your Tracker." />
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
          options={PICKY}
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
