"use client";

import { useState } from "react";
import { TelegramPairing } from "@/components/TelegramPairing";
import { Field } from "@/components/auth/fields";
import { SelectField } from "@/components/onboarding/controls";
import { api, type TelegramEvents, type TelegramSettings, type TelegramState } from "@/lib/api";
import { usePolling } from "@/lib/use-polling";
import { count, day } from "@/lib/words";
import { MailSettings } from "../inbox/MailSettings";
import { CopyButton } from "../send/ChromeSend";
import { Switch } from "../ui/Bits";
import { Button, buttonLook } from "../ui/Button";
import { Confirm } from "../ui/Over";
import { Card } from "../ui/Page";
import { ErrorState, Loading, Skeleton } from "../ui/States";
import { useToast } from "../ui/Toast";
import { zoneOptions } from "./NoriControls";
import { Change, Facts, FormPanel, SaveRow, useSave } from "./parts";

/* /settings/connections: the mail address Nori gives the person, and Telegram. */

export function Connections() {
  return (
    <>
      <Mail />
      <Telegram />
    </>
  );
}

function Mail() {
  const inbox = usePolling("inbox-address", api.inboxAddress, 600_000);
  const [open, setOpen] = useState(false);
  const d = inbox.data;
  return (
    <Card title="Your Nori mail address" id="mail" action={d?.address && <Change of="your Nori mail" onClick={() => setOpen(true)} />}>
      {!d ? (
        inbox.error ? (
          <ErrorState what="your mail address" error={inbox.error} retry={inbox.refresh} />
        ) : (
          <>
            <Loading what="your mail address" />
            <Skeleton className="h-28 w-full" />
          </>
        )
      ) : !d.configured || !d.address ? (
        <p className="text-md text-ink-2">Nori mail is not switched on yet.</p>
      ) : (
        <>
          <p className="text-sm text-ink-2">Employers write to this address, so Nori finds their codes and replies. It never sees your own mail.</p>
          <div className="mt-3 mb-2 flex flex-wrap items-center gap-2.5">
            <span className="min-w-0 rounded-input bg-soft px-3 py-2 text-md font-[550] text-ink [overflow-wrap:anywhere]">{d.address}</span>
            <CopyButton text={d.address} label="Copy" />
          </div>
          <Facts facts={[["Used on applications", d.settings.useInboxEmail === false ? "No, your own is" : "Yes"], ["Replies also go to", d.settings.forwardEnabled && d.settings.forwardTo ? d.settings.forwardTo : "Nowhere else"]]} />
        </>
      )}
      {open && d && <MailSettings initial={d.settings} address={d.address} domains={d.replyDomains} onClose={() => setOpen(false)} onSaved={() => void inbox.refresh()} />}
    </Card>
  );
}

const EVENTS: [keyof TelegramEvents, string][] = [
  ["digest", "Your jobs, each morning"],
  ["strongFit", "A job that fits you very well"],
  ["questions", "Questions from Nori"],
  ["needsUser", "Something needs you"],
  ["submitted", "An application was sent"],
  ["inbox", "New mail from an employer"],
  ["summary", "What happened, each evening"],
];

/** "09:00" as "9:00 AM". */
const clock = (time: string) => new Date(`2000-01-01T${time}`).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

function Telegram() {
  const telegram = usePolling("telegram", api.telegram, 600_000);
  const say = useToast();
  const [open, setOpen] = useState(false);
  const d = telegram.data;
  return (
    <Card title="Telegram" id="telegram" action={d?.linked && <Change of="Telegram" onClick={() => setOpen(true)} />}>
      {!d ? (
        telegram.error ? (
          <ErrorState what="Telegram" error={telegram.error} retry={telegram.refresh} />
        ) : (
          <>
            <Loading what="Telegram" />
            <Skeleton className="h-28 w-full" />
          </>
        )
      ) : !d.configured ? (
        <p className="text-md text-ink-2">Telegram is not switched on yet.</p>
      ) : !d.linked ? (
        <div>
          <TelegramPairing
            botUsername={d.botUsername}
            buttonStyle={buttonLook("outline", "self-start")}
            onConnected={() => {
              void telegram.refresh();
              say("Telegram is connected.");
            }}
          />
        </div>
      ) : (
        <Facts
          facts={[
            ["Connected", d.linkedAt ? day(d.linkedAt) : "Yes"],
            ["Messages come from", d.botUsername && `@${d.botUsername}`],
            ["Morning message", d.settings.events.digest ? clock(d.settings.dailyTime) : "Off"],
            ["Quiet hours", d.settings.quietHours.enabled ? `${clock(d.settings.quietHours.start)} to ${clock(d.settings.quietHours.end)}` : "Off"],
          ]}
        />
      )}
      {open && d?.linked && (
        <FormPanel title="Telegram" onClose={() => setOpen(false)}>
          <Linked
            d={d}
            refresh={telegram.refresh}
            onSaved={() => {
              setOpen(false);
              say("Saved.");
            }}
          />
        </FormPanel>
      )}
    </Card>
  );
}

function Linked({ d, refresh, onSaved }: { d: TelegramState; refresh: () => Promise<unknown>; onSaved: () => void }) {
  const [v, setV] = useState<TelegramSettings>(d.settings);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const s = useSave();
  const say = useToast();
  const set = (patch: Partial<TelegramSettings>) => {
    setV({ ...v, ...patch });
    s.clear();
  };
  const quiet = (patch: Partial<TelegramSettings["quietHours"]>) => set({ quietHours: { ...v.quietHours, ...patch } });
  return (
    <form
      noValidate
      className="flex flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        if (!v.dailyTime || !v.summaryTime || (v.quietHours.enabled && !(v.quietHours.start && v.quietHours.end))) return s.fail("Fill in every time.");
        void s.save(
          () => api.saveTelegram(v),
          async () => {
            await refresh();
            onSaved();
          },
        );
      }}
    >
      <fieldset>
        <legend className="pb-1 text-md font-semibold text-ink">Messages you get</legend>
        <div className="divide-y divide-line">
          {EVENTS.map(([k, label]) => (
            <div key={k} className="py-1.5">
              <Switch on={v.events[k]} onChange={(x) => set({ events: { ...v.events, [k]: x } })} label={label} />
            </div>
          ))}
        </div>
      </fieldset>
      <div className="grid grid-cols-1 gap-5 tablet:grid-cols-2">
        <Field id="tg-morning" type="time" label="Morning message" value={v.dailyTime} onChange={(e) => set({ dailyTime: e.target.value })} />
        <SelectField id="tg-count" label="Jobs in it" value={String(v.count)} onChange={(n) => set({ count: Number(n) })} options={Array.from({ length: 10 }, (_, i) => ({ value: String(i + 1), label: count(i + 1, "job") }))} />
        <Field id="tg-evening" type="time" label="Evening message" value={v.summaryTime} onChange={(e) => set({ summaryTime: e.target.value })} />
        <SelectField id="tg-zone" label="Time zone" value={v.timezone} onChange={(timezone) => set({ timezone })} options={zoneOptions(v.timezone)} />
      </div>
      <div className="flex flex-col gap-4">
        <Switch on={v.quietHours.enabled} onChange={(enabled) => quiet({ enabled })} label="Quiet hours" hint="No messages in this time." />
        {v.quietHours.enabled && (
          <div className="grid grid-cols-2 gap-5">
            <Field id="tg-quiet-from" type="time" label="From" value={v.quietHours.start} onChange={(e) => quiet({ start: e.target.value })} />
            <Field id="tg-quiet-to" type="time" label="Until" value={v.quietHours.end} onChange={(e) => quiet({ end: e.target.value })} />
          </div>
        )}
      </div>
      <SaveRow s={s}>
        <Button
          look="plain"
          onClick={() => {
            setError(null);
            setLeaving(true);
          }}
        >
          Disconnect
        </Button>
      </SaveRow>
      {leaving && (
        <Confirm
          title="Disconnect Telegram?"
          yes="Disconnect"
          look="danger"
          busyText="Disconnecting…"
          error={error}
          onClose={() => setLeaving(false)}
          onYes={async () => {
            const r = await api.unlinkTelegram();
            if (!r.ok) return setError(r.error);
            setLeaving(false);
            await refresh();
            say("Telegram is disconnected.");
          }}
        >
          <p>Messages stop. To connect again you scan a new code.</p>
        </Confirm>
      )}
    </form>
  );
}
