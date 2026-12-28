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
import { Chip, Switch } from "../ui/Bits";
import { Button, ButtonLink, buttonLook } from "../ui/Button";
import { Confirm } from "../ui/Over";
import { Card } from "../ui/Page";
import { ErrorState, Loading, Skeleton } from "../ui/States";
import { useToast } from "../ui/Toast";
import { zoneOptions } from "./NoriControls";
import { SaveRow, useSave } from "./parts";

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
    <Card title="Your Nori mail address" id="mail">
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
          <p className="text-md text-ink-2">Employers write to this address, so Nori finds the codes they send and their replies. It never sees your own mail.</p>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-row bg-soft py-2 pr-2 pl-4">
            <span className="text-md font-semibold text-ink [overflow-wrap:anywhere]">{d.address}</span>
            <CopyButton text={d.address} label="Copy" />
          </div>
          <dl className="divide-y divide-line pt-2 text-md">
            <Line label="Used on applications" value={d.settings.useInboxEmail === false ? "No, your own email is" : "Yes"} />
            <Line label="Replies also go to" value={d.settings.forwardEnabled && d.settings.forwardTo ? d.settings.forwardTo : "Nowhere else"} />
          </dl>
          <div className="flex flex-wrap gap-3 pt-3">
            <Button onClick={() => setOpen(true)}>Change this</Button>
            <ButtonLink look="plain" href="/inbox">
              Open your Inbox
            </ButtonLink>
          </div>
        </>
      )}
      {open && d && <MailSettings initial={d.settings} address={d.address} domains={d.replyDomains} onClose={() => setOpen(false)} onSaved={() => void inbox.refresh()} />}
    </Card>
  );
}

const Line = ({ label, value }: { label: string; value: string }) => (
  <div className="flex flex-wrap justify-between gap-x-6 py-3">
    <dt className="text-ink-2">{label}</dt>
    <dd className="text-ink [overflow-wrap:anywhere]">{value}</dd>
  </div>
);

const EVENTS: [keyof TelegramEvents, string][] = [
  ["digest", "Your jobs, each morning"],
  ["strongFit", "A job that fits you very well"],
  ["questions", "Questions from Nori"],
  ["needsUser", "Something needs you"],
  ["submitted", "An application was sent"],
  ["inbox", "New mail from an employer"],
  ["summary", "What happened, each evening"],
];

function Telegram() {
  const telegram = usePolling("telegram", api.telegram, 600_000);
  const say = useToast();
  const d = telegram.data;
  return (
    <Card title="Telegram" id="telegram" action={d?.linked ? <Chip tone="green">Connected{d.linkedAt ? ` ${day(d.linkedAt)}` : ""}</Chip> : undefined}>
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
        <div className="flex flex-col gap-4">
          <TelegramPairing
            botUsername={d.botUsername}
            buttonStyle={buttonLook("main", "self-start")}
            onConnected={() => {
              void telegram.refresh();
              say("Telegram is connected.");
            }}
          />
        </div>
      ) : (
        <Linked key={d.linkedAt} d={d} refresh={telegram.refresh} />
      )}
    </Card>
  );
}

function Linked({ d, refresh }: { d: TelegramState; refresh: () => Promise<unknown> }) {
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
        void s.save(() => api.saveTelegram(v), refresh);
      }}
    >
      {d.botUsername && <p className="text-md text-ink-2">Messages come from @{d.botUsername}.</p>}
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
