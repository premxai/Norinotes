"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api, type InboxKind, type InboxMessage } from "@/lib/api";
import { noriReact } from "@/lib/auth-flow";
import { useDesk } from "@/lib/desk";
import { FROM_PEOPLE, isUnread, markRead, useMailRead } from "@/lib/mail-read";
import { safeHref } from "@/lib/safe-url";
import { useScrollMemory } from "@/lib/scroll-memory";
import { usePolling } from "@/lib/use-polling";
import { clock, daysSince, day, moment } from "@/lib/words";
import { CheckIcon, ChevronRightIcon, CopyIcon, FileTextIcon } from "../Icons";
import { CopyButton } from "../send/ChromeSend";
import { Chip, Tabs, Tile } from "../ui/Bits";
import { Button, ButtonLink, IconButton } from "../ui/Button";
import { Page } from "../ui/Page";
import { Empty, ErrorState, Loading, Skeleton } from "../ui/States";
import { useToast } from "../ui/Toast";
import { MailSettings } from "./MailSettings";

/*
 * /inbox and /inbox/:id. The layout of both, so the list keeps its place while messages open: side by side from
 * 1024 px, one page each below that.
 */

const KIND: Partial<Record<InboxKind, { label: string; tone: "rose" | "plain" }>> = {
  interview: { label: "Interview", tone: "rose" },
  offer: { label: "Offer", tone: "rose" },
  recruiter_reply: { label: "Reply", tone: "rose" },
  rejection: { label: "Not this time", tone: "plain" },
  verification_code: { label: "Code", tone: "plain" },
  confirmation: { label: "They got it", tone: "plain" },
};
const REPLIES: InboxKind[] = [...FROM_PEOPLE, "rejection"];
const SHOWS = [
  { id: "all", label: "All", has: () => true, empty: "" },
  { id: "replies", label: "Replies", has: (m: InboxMessage) => REPLIES.includes(m.kind) && !m.spam, empty: "No replies yet. When an employer writes back, it shows up here." },
  { id: "codes", label: "Codes", has: (m: InboxMessage) => m.kind === "verification_code" && !m.spam, empty: "No codes. Employers sometimes send one to check it is you." },
] as const;
const STEP = 40;

const when = (iso: string) => (daysSince(iso) <= 0 ? clock(iso) : daysSince(iso) === 1 ? "Yesterday" : day(iso));
const whoOf = (m: InboxMessage) => m.application?.companyName ?? m.fromName ?? m.fromAddress;

export function Inbox() {
  const { id = null } = useParams<{ id?: string }>();
  const params = useSearchParams();
  const show = SHOWS.find((s) => s.id === params.get("show")) ?? SHOWS[0];
  const keep = show.id === "all" ? "" : `?show=${show.id}`;
  const { inbox } = useDesk();
  const address = usePolling("inbox-address", api.inboxAddress, 600_000);
  const opened = useMailRead();
  const [most, setMost] = useState(STEP);
  const [setting, setSetting] = useState(false);
  const say = useToast();
  const list = inbox.data;
  const inList = list?.find((m) => m.id === id);
  // Older than the list goes back, opened from a link.
  const single = usePolling(id && list && !inList ? `message:${id}` : null, () => api.message(id ?? ""), 600_000);
  const open = inList ?? single.data;
  useScrollMemory(!!list && !id);

  const openId = open?.id;
  const hasCode = !!open?.code;
  useEffect(() => {
    if (!openId) return;
    markRead(openId);
    void noriReact({ event: hasCode ? "code" : "email-sent" });
  }, [openId, hasCode]);

  const at = address.data?.address;
  const off = address.data && !address.data.configured;
  const shown = (list ?? []).filter(show.has);
  return (
    <Page
      title="Inbox"
      onPhone={id ? "hidden" : undefined}
      actions={
        <>
          {at && !off && (
            <p className="flex min-w-0 flex-1 basis-40 items-center gap-1 text-sm text-ink-2">
              <span className="truncate">{at}</span>
              <IconButton
                label="Copy your Nori address"
                onClick={() =>
                  void navigator.clipboard
                    .writeText(at)
                    .then(() => say("Address copied."))
                    .catch(() => say("Your browser did not let Nori copy it.", { tone: "error" }))
                }
              >
                <CopyIcon size={18} />
              </IconButton>
            </p>
          )}
          {address.data && !off && <Button aria-label="Mail settings" onClick={() => setSetting(true)}>
            <span className="tablet:hidden">Settings</span>
            <span className="max-tablet:hidden">Mail settings</span>
          </Button>}
        </>
      }
    >
      {off ? (
        <Empty nori="comfort" title="Your Nori inbox is not on yet">
          For now, codes and replies go to your own email.
        </Empty>
      ) : !list ? (
        inbox.error ? (
          <ErrorState what="your mail" error={inbox.error} retry={inbox.refresh} />
        ) : (
          <div className="grid gap-(--gap) laptop:grid-cols-[380px_minmax(0,1fr)]">
            <Loading what="your mail" />
            <div className="flex flex-col gap-3 rounded-card border border-line p-5">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="flex gap-3 py-2">
                  <Skeleton className="size-10 flex-none" />
                  <div className="flex flex-1 flex-col gap-2">
                    <Skeleton className="h-4 w-1/2" />
                    <Skeleton className="h-4 w-4/5" />
                  </div>
                </div>
              ))}
            </div>
            <Skeleton className="h-96 rounded-card max-laptop:hidden" />
          </div>
        )
      ) : !list.length && !id ? (
        <Empty nori="check-mail" title="No mail yet" action={<ButtonLink look="main" href="/jobs">See your Best Picks</ButtonLink>}>
          Nori puts this address on your applications. Codes and replies from employers come here.
        </Empty>
      ) : (
        <div className="laptop:grid laptop:grid-cols-[minmax(300px,380px)_minmax(0,1fr)] laptop:items-start laptop:gap-(--gap)">
          <div className={`flex min-w-0 flex-col gap-3 ${id ? "max-laptop:hidden" : ""}`}>
            <Tabs
              label="Show"
              tabs={SHOWS.map((s) => ({ id: s.id, label: s.label, count: s.id === "all" ? null : list.filter(s.has).length || null }))}
              current={show.id}
              onChange={(s) => {
                setMost(STEP);
                history.replaceState(null, "", `${location.pathname}${s === "all" ? "" : `?show=${s}`}`);
              }}
            />
            {shown.length ? (
              <ul aria-label="Messages" className="flex flex-col gap-1 laptop:max-h-[calc(100dvh-12rem)] laptop:overflow-y-auto laptop:p-1 laptop:-m-1">
                {shown.slice(0, most).map((m) => (
                  <MailRow key={m.id} m={m} on={m.id === id} fresh={isUnread(m, opened)} href={`/inbox/${m.id}${keep}`} />
                ))}
                {shown.length > most && (
                  <li className="py-3 text-center">
                    <button type="button" className="link text-sm" onClick={() => setMost(most + STEP)}>
                      Show older ones
                    </button>
                  </li>
                )}
              </ul>
            ) : (
              <p className="rounded-card bg-soft px-5 py-8 text-center text-md text-ink-2">{show.empty}</p>
            )}
          </div>
          <section aria-label={open ? `Message: ${open.subject || "no subject"}` : "Message"} className={`min-w-0 laptop:max-h-[calc(100dvh-8.5rem)] laptop:overflow-y-auto laptop:rounded-card laptop:border laptop:border-line laptop:p-7 ${id ? "" : "max-laptop:hidden"}`}>
            {id && (
              <Link href={`/inbox${keep}`} className="-ml-1.5 mb-3 inline-flex min-h-11 items-center gap-1 rounded-input pr-2 text-sm font-medium text-ink-2 no-underline hover:text-ink laptop:hidden">
                <ChevronRightIcon size={18} className="rotate-180" />
                Inbox
              </Link>
            )}
            {open ? (
              <Message key={open.id} m={open} />
            ) : id && (single.status === 404 || single.status === 400) ? (
              <Empty nori="search" title="This message is gone" action={<ButtonLink href="/inbox">Back to the inbox</ButtonLink>}>
                Nori deletes mail after a while. You can change how long it keeps it in Mail settings.
              </Empty>
            ) : id && single.error ? (
              <ErrorState what="this message" error={single.error} retry={single.refresh} />
            ) : id ? (
              <div className="flex flex-col gap-4">
                <Loading what="the message" />
                <Skeleton className="h-8 w-2/3" />
                <Skeleton className="h-4 w-1/3" />
                <Skeleton className="h-48 w-full" />
              </div>
            ) : (
              <Empty nori="read" title="Pick a message to read" className="min-h-[50dvh] justify-center" />
            )}
          </section>
        </div>
      )}
      {setting && address.data && <MailSettings initial={address.data.settings} address={at ?? null} domains={address.data.replyDomains} onClose={() => setSetting(false)} onSaved={() => void address.refresh()} />}
    </Page>
  );
}

function MailRow({ m, on, fresh, href }: { m: InboxMessage; on: boolean; fresh: boolean; href: string }) {
  const kind = m.spam ? { label: "Spam", tone: "plain" as const } : KIND[m.kind];
  return (
    <li>
      <Link href={href} prefetch={false} aria-current={on ? "true" : undefined} className={`flex gap-3 rounded-row px-3 py-3 no-underline ${on ? "bg-soft ring-1 ring-line-strong" : "hover:bg-soft"}`}>
        <Tile name={whoOf(m)} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-baseline justify-between gap-3">
            <span className={`flex min-w-0 items-center gap-2 text-md text-ink ${fresh ? "font-semibold" : ""}`}>
              {/* The dot is for people, like the number in the menu; other new mail is only bold. */}
              {fresh && FROM_PEOPLE.includes(m.kind) && <span aria-hidden="true" className="size-2 flex-none rounded-full bg-grass" />}
              <span className="truncate">{whoOf(m)}</span>
              {fresh && <span className="sr-only">, new</span>}
            </span>
            <time dateTime={m.receivedAt} className="flex-none text-xs text-ink-2 tabular-nums">
              {when(m.receivedAt)}
            </time>
          </span>
          <span className={`truncate text-sm ${fresh ? "font-semibold text-ink" : "text-ink-2"}`}>{m.subject || "No subject"}</span>
          {kind && (
            <span className="mt-1.5 flex">
              <Chip tone={kind.tone}>{kind.label}</Chip>
            </span>
          )}
        </span>
      </Link>
    </li>
  );
}

/** Web addresses in the text become links; nothing else in it is treated as more than words. */
function Body({ text }: { text: string }) {
  return (
    <div className="max-w-[68ch] text-md leading-[1.65] whitespace-pre-line text-ink [overflow-wrap:anywhere]">
      {text.split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]])/g).map((part, i) =>
        i % 2 && safeHref(part) ? (
          <a key={i} href={safeHref(part)!} target="_blank" rel="noopener noreferrer nofollow" className="link font-normal">
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </div>
  );
}

function Message({ m }: { m: InboxMessage }) {
  const link = !m.spam && m.verificationLink ? safeHref(m.verificationLink) : null;
  const used = m.usedAt ? `Nori used it ${moment(m.usedAt).replace(/^[TY]/, (c) => c.toLowerCase())}` : null;
  const app = m.application;
  const person = FROM_PEOPLE.includes(m.kind) && !m.spam;
  return (
    <article aria-labelledby="message-title" className="flex flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h2 id="message-title" className="font-semibold text-panel text-ink [overflow-wrap:anywhere]">
          {m.subject || "No subject"}
        </h2>
        <p className="text-sm text-ink-2 [overflow-wrap:anywhere]">
          {m.fromName && <span className="font-semibold text-ink">{m.fromName} </span>}
          {m.fromAddress}
        </p>
        <p className="text-sm text-ink-2">{moment(m.receivedAt)}</p>
      </header>
      {m.spam && <p className="rounded-row bg-soft px-4 py-3 text-md text-ink">This looks like spam. Nori does not use codes or links from it.</p>}
      {m.forwardFailed && (
        <p role="status" className="rounded-row bg-soft px-4 py-3 text-md text-ink">
          Nori could not pass this on to your own email.
        </p>
      )}
      {m.code && !m.spam && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-card bg-soft p-5">
          <strong className="text-panel font-semibold tracking-[0.12em] text-ink tabular-nums select-all">{m.code}</strong>
          <CopyButton look={used ? "outline" : "main"} text={m.code} label="Copy the code" />
          {used && <Used>{used}</Used>}
        </div>
      )}
      {link && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <ButtonLink external look={used ? "outline" : "main"} href={link}>
            Confirm on their site
          </ButtonLink>
          {used && !m.code && <Used>{used}</Used>}
        </div>
      )}
      <Body text={m.bodyText || "This message has no text."} />
      {m.attachments.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold text-ink">Attached files</h3>
          <ul className="mt-1.5 flex flex-col gap-1.5">
            {m.attachments.map((f, i) => (
              <li key={i} className="flex items-center gap-2 text-sm text-ink">
                <FileTextIcon size={18} className="text-ink-2" />
                <span className="min-w-0 [overflow-wrap:anywhere]">{f.filename}</span>
                <span className="flex-none text-ink-2">{Math.max(1, Math.round(f.size / 1024))} KB</span>
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-sm text-ink-2">Nori keeps only the names of files. Ask them to send the file to your own email if you need it.</p>
        </div>
      )}
      {person && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <ButtonLink external look="main" href={`mailto:${encodeURIComponent(m.fromAddress).replace("%40", "@")}?subject=${encodeURIComponent(/^re:/i.test(m.subject) ? m.subject : `Re: ${m.subject}`)}`}>
            Reply from my email
          </ButtonLink>
          <CopyButton text={m.fromAddress} label="Copy their address" />
        </div>
      )}
      {app && !m.spam && (
        <Link href={`/applications/${app.id}`} className="flex min-h-16 items-center gap-3 rounded-row border border-line px-4 py-3 text-ink no-underline hover:border-line-strong">
          <Tile name={app.companyName} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-md font-semibold">{app.jobTitle}</span>
            <span className="block truncate text-sm text-ink-2">{app.companyName} · See your application</span>
          </span>
          <ChevronRightIcon size={20} className="text-ink-2" />
        </Link>
      )}
    </article>
  );
}

const Used = ({ children }: { children: string }) => (
  <p className="flex items-center gap-2 text-sm text-ink">
    <CheckIcon size={18} strokeWidth={2.2} className="text-grass" />
    {children}
  </p>
);
