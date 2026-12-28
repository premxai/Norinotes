"use client";

import { useRef, useState } from "react";
import { AddNori } from "@/components/AddNori";
import { api, type NoriSchedule, type NoriSettings, type Result } from "@/lib/api";
import { useDesk } from "@/lib/desk";
import { inChrome, STORE } from "@/lib/extension";
import { usePolling } from "@/lib/use-polling";
import { ago } from "@/lib/words";
import { AMOUNT_CHOICES, FIT_CHOICES, fitChoiceOf, minFitOf, type FitChoice } from "../../../../../packages/shared/src/nori-choices";
import { PauseIcon } from "../Icons";
import { usePlace } from "../send/ChromeSend";
import { Chip, Mark, Switch } from "../ui/Bits";
import { Button, buttonLook } from "../ui/Button";
import { Card } from "../ui/Page";
import { Skeleton } from "../ui/States";
import { useToast } from "../ui/Toast";
import { Row, RowField, RowSelect, Rows, Waiting } from "./parts";

/* /settings/nori: how much Nori does by itself. Every change here saves at once. */

const DAYS = [["mon", "Monday"], ["tue", "Tuesday"], ["wed", "Wednesday"], ["thu", "Thursday"], ["fri", "Friday"], ["sat", "Saturday"], ["sun", "Sunday"]] as const;
const zones = () => (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? ["UTC"];
export const zoneOptions = (now: string) => [...new Set([now, ...zones()])].map((z) => ({ value: z, label: z.replaceAll("_", " ") }));

/** Saves one change and says so; a refused one says why and the page goes back to what is saved. */
function useSaved(refresh: () => Promise<unknown>) {
  const say = useToast();
  return async function save(ask: Promise<Result<unknown>>) {
    const r = await ask;
    if (r.ok) say("Saved.");
    else say([r.error, r.detail].filter(Boolean).join(". ").replace("..", "."), { tone: "error" });
    await refresh();
    return r.ok;
  };
}

export function NoriControls() {
  const settings = usePolling("nori-settings", api.noriSettings, 300_000);
  const schedule = usePolling("nori-schedule", api.noriSchedule, 300_000);
  const refresh = () => Promise.all([settings.refresh(), schedule.refresh()]);
  const save = useSaved(refresh);
  if (!settings.data || !schedule.data) return <Waiting what="how Nori works" error={settings.error ?? schedule.error} retry={refresh} />;
  const s = settings.data.settings;
  return (
    <>
      {s.paused && (
        <div className="flex flex-wrap items-center gap-3 rounded-card border border-line bg-surface px-4 py-3">
          <Mark tone="gold"><PauseIcon size={16} /></Mark>
          <p className="min-w-0 flex-1 basis-52 text-md text-ink">
            <strong className="font-semibold">Nori is paused.</strong> It gets ready only what you ask for, and sends nothing.
          </p>
          <Button look="main" busyText="Turning on…" onClick={() => save(api.saveNoriSettings({ paused: false }))}>
            Turn Nori on
          </Button>
        </div>
      )}
      <InChrome />
      <Applying s={s} save={save} />
      <ByItself s={s} plan={schedule.data.schedule} save={save} />
    </>
  );
}

type Save = ReturnType<typeof useSaved>;

/** Whether the extension is there. Not shown before people can get it. */
function InChrome() {
  const { data, refresh } = useDesk().sending;
  const place = usePlace();
  if (!STORE || !data) return null;
  const is = inChrome(data);
  const here = place === "chrome";
  const text = {
    connected: "Nori fills in your forms while Chrome is open.",
    away: `Last connected: ${ago(data.lastSeenAt)}. ${here ? "If Nori is not in this Chrome, add it here." : "Open Nori in Chrome on your computer, and it connects again."}`,
    never: here ? "With its extension, Nori fills in your applications here and can send them." : "With its extension, Nori fills in your applications and can send them. Do this in Chrome on your computer.",
  }[is];
  return (
    <Card title="In your Chrome" id="chrome" action={<Chip tone={is === "connected" ? "green" : "plain"}>{is === "connected" ? "Connected" : "Not connected"}</Chip>}>
      <p role="status" className="text-sm text-ink-2">{text}</p>
      {here && is !== "connected" && (
        <div className="flex flex-wrap items-center gap-3 pt-3.5">
          <AddNori check={refresh} label="Open the Chrome Web Store" className={buttonLook(is === "never" ? "main" : "outline")} againClassName={buttonLook("outline")} />
        </div>
      )}
    </Card>
  );
}

const SITES: Record<string, string> = { greenhouse: "Greenhouse", lever: "Lever", ashby: "Ashby" };
const whole = (most: number) => (text: string) => (/^\d+$/.test(text.trim()) && Number(text) >= 1 && Number(text) <= most ? null : `Enter a number from 1 to ${most}.`);

/** May Nori press Submit? The same answer as on the first Apply (send/Consent.tsx). */
function Applying({ s, save }: { s: NoriSettings; save: Save }) {
  const { data, error, refresh } = useDesk().sending;
  const change = async (to: Parameters<typeof api.saveSending>[0]) => {
    await save(api.saveSending(to));
    await refresh();
  };
  return (
    <Card title="When you press Apply" id="applying">
      <Rows>
        {data ? (
          <div className="py-1.5">
            <Switch
              on={data.mode !== "off"}
              onChange={(on) => void change({ mode: on ? "on" : "off" })}
              label="Nori also presses Submit"
              hint={data.mode === "off" ? "Now you look at each form and press Submit yourself" : "On Greenhouse, Lever and Ashby. Turn this off to press it yourself, also for the ones in line now."}
            />
          </div>
        ) : error ? (
          <Row label="Nori could not load this" hint={error}>
            <Button onClick={refresh}>Try again</Button>
          </Row>
        ) : (
          <Skeleton className="my-3 h-8 w-full" />
        )}
        {data?.mode === "on" && (
          <Row label="Pause sending" hint="What is in line stays there until you start it again">
            <Button busyText="Pausing…" aria-label="Pause sending" onClick={() => change({ mode: "paused" })}>Pause</Button>
          </Row>
        )}
        {data?.mode === "paused" && (
          <Row label="Sending is paused" hint="What you apply to waits, and goes on when you start it again">
            <Button busyText="Starting…" onClick={() => change({ mode: "on" })}>Send again</Button>
          </Row>
        )}
        {data && data.mode !== "off" &&
          data.pausedSystems.map((p) => (
            <Row key={p.ats} label={`${SITES[p.ats] ?? p.ats} is paused`} hint="Its site took Nori for a program, so Nori stopped sending there">
              <Button busyText="Starting…" onClick={() => change({ resume: p.ats })}>Send there again</Button>
            </Row>
          ))}
        <RowField id="most" label="Most in one day" hint="Counts every application" inputMode="numeric" value={String(s.dailyLimit)} wrong={whole(100)} onSave={(v) => save(api.saveNoriSettings({ dailyLimit: Number(v) }))} />
        <RowField id="gap" label="Minutes between two" hint="So they do not all go at once" inputMode="numeric" value={String(s.spacingMinutes)} wrong={whole(60)} onSave={(v) => save(api.saveNoriSettings({ spacingMinutes: Number(v) }))} />
      </Rows>
    </Card>
  );
}

function ByItself({ s, plan, save }: { s: NoriSettings; plan: NoriSchedule; save: Save }) {
  const say = useToast();
  // What they just pressed, until it is saved: several days can be pressed quickly. Null: as saved.
  const [pressed, setPressed] = useState<typeof plan.days | null>(null);
  const last = useRef(0);
  const days = pressed ?? plan.days;
  const set = (patch: Parameters<typeof api.saveNoriSchedule>[0]) => save(api.saveNoriSchedule(patch));
  return (
    <Card title="Without you asking" id="by-itself">
      <Rows>
        <div className="py-1.5">
          <Switch on={plan.enabled} onChange={(enabled) => void set({ enabled, ...(enabled ? { days: plan.days, time: plan.time, timezone: plan.timezone } : {}) })} label="Get Best Picks ready" hint="You still say yes before anything is sent" />
        </div>
        {plan.enabled && (
          <>
            <Row label="Days" wide>
              <div role="group" aria-label="Days" className="flex flex-wrap gap-1.5">
                {DAYS.map(([id, name]) => {
                  const on = days.includes(id);
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={on}
                      aria-label={name}
                      title={name}
                      onClick={async () => {
                        const next = on ? days.filter((d) => d !== id) : [...days, id];
                        if (!next.length) return say("Keep at least one day.", { tone: "error" });
                        const mine = ++last.current;
                        setPressed(next);
                        await set({ days: next });
                        if (mine === last.current) setPressed(null);
                      }}
                      className={`grid size-10 place-items-center rounded-[10px] border text-sm text-ink laptop:size-8.5 ${on ? "border-accent bg-accent-tint font-semibold" : "border-edge bg-surface hover:bg-soft"}`}
                    >
                      {name[0]}
                    </button>
                  );
                })}
              </div>
            </Row>
            <RowField id="from" type="time" label="From" value={plan.time} wrong={(v) => (v ? null : "Choose a time.")} onSave={(time) => set({ time })} style={{ width: "9.5rem" }} />
            <RowSelect id="zone" label="Time zone" value={plan.timezone} options={zoneOptions(plan.timezone)} onChange={(timezone) => set({ timezone })} />
          </>
        )}
        <RowSelect id="fit" label="Which jobs" hint="Your Best Picks list stays the same" value={fitChoiceOf(s.minFit)} options={FIT_CHOICES} onChange={(x) => save(api.saveNoriSettings({ minFit: minFitOf(x as FitChoice) }))} />
        <RowSelect id="amount" label="How many" value={s.aggressiveness} options={AMOUNT_CHOICES} onChange={(x) => save(api.saveNoriSettings({ aggressiveness: x as NoriSettings["aggressiveness"] }))} />
        {!s.paused && (
          <Row label="Pause Nori" hint="It gets ready only what you ask for, and sends nothing">
            <Button busyText="Pausing…" onClick={() => save(api.saveNoriSettings({ paused: true }))}>
              Pause
            </Button>
          </Row>
        )}
      </Rows>
    </Card>
  );
}
