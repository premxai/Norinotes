"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { api, type InboxKind, type InboxMessage } from "@/lib/api";
import { noriReact } from "@/lib/auth-flow";
import { useDesk } from "@/lib/desk";
import { FROM_PEOPLE, isUnread, markRead, useMailRead } from "@/lib/mail-read";
import { safeHref } from "@/lib/safe-url";
import { useScrollMemory } from "@/lib/scroll-memory";
import { usePolling } from "@/lib/use-polling";
import { clock, daysSince, day, moment } from "@/lib/words";
import { BookIcon, CheckIcon, ChevronRightIcon, FileTextIcon, SettingsIcon } from "../Icons";
import { CopyButton } from "../send/ChromeSend";
import { Chip, Mark, Search, Tabs, Tile } from "../ui/Bits";
import { Button, ButtonLink } from "../ui/Button";
import { Page } from "../ui/Page";
import { Empty, ErrorState, Loading, Skeleton } from "../ui/States";
import { MailSettings } from "./MailSettings";

/*
 * /inbox and /inbox/:id. The layout of both, so the list keeps its place while messages open: side by side from
 * 1024 px, one page each below that.
 */

const KIND: Partial<Record<InboxKind, { label: string; tone: "rose" | "plain" }>> = {
  interview: { label: "They want to meet you", tone: "rose" },
  offer: { label: "They made an offer", tone: "rose" },
  recruiter_reply: { label: "They wrote back", tone: "rose" },
  rejection: { label: "They said no", tone: "plain" },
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

/** The list and the open message side by side; from 1024 px each scrolls by itself. */
const SPLIT = "grid min-h-0 flex-1 grid-cols-1 gap-(--gap) laptop:grid-cols-[minmax(290px,10fr)_minmax(0,21fr)] laptop:grid-rows-[minmax(0,1fr)] max-laptop:auto-rows-min";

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
  const [text, setText] = useState("");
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
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (list ?? []).filter((m) => show.has(m) && words.every((w) => `${whoOf(m)} ${m.fromName ?? ""} ${m.fromAddress} ${m.subject} ${m.bodyText ?? ""}`.toLowerCase().includes(w)));
  return (
    <Page
      title="Inbox"
      onPhone={id ? "hidden" : undefined}
      fill
      actions={
        address.data && !off ? (
          <>
            {!!list?.length && <Search label="Search your mail" placeholder="Search your mail" maxLength={100} value={text} onChange={(e) => setText(e.target.value)} onClear={() => setText("")} className="min-w-0 flex-1 tablet:w-55 tablet:flex-none" />}
            <Button aria-haspopup="dialog" aria-label="Mail settings" onClick={() => setSetting(true)}>
              <SettingsIcon size={16} className="text-ink-2" />
              <span className="max-tablet:hidden">Mail settings</span>
            </Button>
          </>
        ) : undefined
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
          <div className={SPLIT}>
            <Loading what="your mail" />
            <div className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5">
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
            <Skeleton className="rounded-card max-laptop:hidden" />
          </div>
        )
      ) : !list.length && !id ? (
        <Empty nori="check-mail" title="No mail yet" action={<ButtonLink look="main" href="/jobs">See your Best Picks</ButtonLink>}>
          Nori puts this address on your applications. Codes and replies from employers come here.
        </Empty>
      ) : (
        <div className={SPLIT}>
          <div className={`flex min-h-0 min-w-0 flex-col gap-2 rounded-card border border-line bg-surface p-2 ${id ? "max-laptop:hidden" : ""}`}>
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
              <ul aria-label="Messages" className="flex min-h-0 flex-col gap-0.5 laptop:overflow-y-auto laptop:[scrollbar-width:thin]">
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
              <p className="px-5 py-10 text-center text-md text-ink-2">{words.length ? `Nothing for “${text.trim()}”.` : show.empty}</p>
            )}
          </div>
          <section aria-label={open ? `Message: ${open.subject || "no subject"}` : "Message"} className={`min-h-0 min-w-0 rounded-card border border-line bg-surface p-4 tablet:p-6 laptop:overflow-y-auto laptop:px-7 laptop:[scrollbar-width:thin] ${id ? "" : "max-laptop:hidden"}`}>
            {id && (
              <Link href={`/inbox${keep}`} className="-ml-1.5 mb-3 inline-flex min-h-11 items-center gap-1 rounded-input pr-2 text-sm font-medium text-ink-2 no-underline hover:text-ink laptop:hidden">
                <ChevronRightIcon size={18} className="rotate-180" />
                Inbox
              </Link>
            )}
            {open ? (
              <Message key={open.id} m={open} />
            ) : id && (single.status === 404 || single.status === 400) ? (
              <Empty nori="search" className="h-full border-0" title="This message is gone" action={<ButtonLink href="/inbox">Back to the inbox</ButtonLink>}>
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
              <Empty nori="read" title="Pick a message to read" className="h-full border-0" />
            )}
          </section>
        </div>
      )}
      {setting && address.data && <MailSettings initial={address.data.settings} address={at ?? null} domains={address.data.replyDomains} onClose={() => setSetting(false)} onSaved={() => void address.refresh()} />}
    </Page>
  );
}

function MailRow({ m, on, fresh, href }: { m: InboxMessage; on: boolean; fresh: boolean; href: string }) {
  return (
    <li>
      <Link href={href} prefetch={false} aria-current={on ? "true" : undefined} className={`flex items-center gap-3 rounded-[10px] px-3 py-2.5 no-underline focus-visible:-outline-offset-2 ${on ? "bg-chosen" : "hover:bg-soft"}`}>
        <Tile name={whoOf(m)} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-baseline justify-between gap-3">
            <span className={`min-w-0 truncate text-md text-ink ${fresh ? "font-semibold" : ""}`}>{whoOf(m)}</span>
            <span className="flex flex-none items-center gap-2.5 text-sm text-ink-2">
              <time dateTime={m.receivedAt}>{when(m.receivedAt)}</time>
              {/* The dot is for people, like the number in the menu; other new mail is only bold. */}
              {fresh && FROM_PEOPLE.includes(m.kind) && <span aria-hidden="true" className="size-2 rounded-full bg-rose" />}
              {fresh && <span className="sr-only">, new</span>}
            </span>
          </span>
          <span className="truncate text-sm text-ink-2">
            {m.spam && "Spam: "}
            {m.subject || "No subject"}
          </span>
        </span>
      </Link>
    </li>
  );
}

/** Web addresses in the text become links; nothing else in it is treated as more than words. */
function Body({ text }: { text: string }) {
  return (
    <div className="max-w-[68ch] text-md leading-[1.6] whitespace-pre-line text-ink [overflow-wrap:anywhere]">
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
  const kind = m.spam ? { label: "Spam", tone: "plain" as const } : KIND[m.kind];
  const person = FROM_PEOPLE.includes(m.kind) && !m.spam;
  return (
    <article aria-labelledby="message-title" className="flex flex-col gap-4.5">
      <header className="flex flex-wrap items-center gap-3 border-b border-line pb-4">
        <Tile name={whoOf(m)} />
        <div className="min-w-0 flex-1">
          <p className="text-md font-[550] text-ink [overflow-wrap:anywhere]">{whoOf(m)}</p>
          <p className="text-sm text-ink-2 [overflow-wrap:anywhere]">{[whoOf(m) === m.fromName ? null : m.fromName, whoOf(m) === m.fromAddress ? null : m.fromAddress, moment(m.receivedAt)].filter(Boolean).join(" · ")}</p>
        </div>
        {kind && <Chip tone={kind.tone}>{kind.label}</Chip>}
      </header>
      <h2 id="message-title" className="text-[1.25rem] leading-7 font-semibold text-ink [overflow-wrap:anywhere]">
        {m.subject || "No subject"}
      </h2>
      {m.spam && <p className="rounded-row bg-soft px-4 py-2.5 text-md text-ink">This looks like spam. Nori does not use codes or links from it.</p>}
      {m.forwardFailed && (
        <p role="status" className="rounded-row bg-soft px-4 py-2.5 text-md text-ink">
          Nori could not pass this on to your own email.
        </p>
      )}
      {m.code && !m.spam && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-row bg-soft px-4.5 py-4">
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
        <div className="flex flex-wrap items-center gap-2.5 border-t border-line pt-4.5">
          <ButtonLink external look="main" href={`mailto:${encodeURIComponent(m.fromAddress).replace("%40", "@")}?subject=${encodeURIComponent(/^re:/i.test(m.subject) ? m.subject : `Re: ${m.subject}`)}`}>
            Write back
          </ButtonLink>
          <CopyButton text={m.fromAddress} label="Copy their address" />
          <p className="text-sm text-ink-2">You write from your own email.</p>
        </div>
      )}
      {m.kind === "interview" && !m.spam && <StoriesRow />}
      {app && !m.spam && (
        <Beside mark={<FileTextIcon />} title="Your application" note={app.jobTitle} href={`/applications/${app.id}`} />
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

/** One more thing about the message, with a button that goes there. */
const Beside = ({ mark, title, note, href }: { mark: ReactNode; title: string; note: string; href: string }) => (
  <div className="flex items-center gap-3 rounded-row bg-soft px-3.5 py-3">
    <Mark>{mark}</Mark>
    <div className="min-w-0 flex-1">
      <p className="truncate text-md font-[550] text-ink">{title}</p>
      <p className="truncate text-sm text-ink-2">{note}</p>
    </div>
    <ButtonLink look="act" href={href} aria-label={`Open: ${title}`}>
      Open
    </ButtonLink>
  </div>
);

function StoriesRow() {
  const { data } = usePolling("outcome-stories", api.stories, 600_000);
  const n = data?.stories.length ?? 0;
  return n > 0 && <Beside mark={<BookIcon />} title={`${n === 1 ? "A story" : `${n} stories`} to tell them`} note="From your own work" href="/insights#stories" />;
}
