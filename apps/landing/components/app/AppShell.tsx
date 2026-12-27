"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { inputRequest, isMoving } from "@/lib/app-state";
import { DeskContext, type Desk } from "@/lib/desk";
import { isDevPreview, setDevPreview } from "@/lib/dev-preview";
import { FROM_PEOPLE, isUnread, useMailRead } from "@/lib/mail-read";
import { toggleRail, useRailFolded } from "@/lib/rail";
import { isSending, lineOf } from "@/lib/sending";
import { stageNow } from "@/lib/stage";
import { setTheme, useTheme, type Theme } from "@/lib/theme";
import { useOutcomes } from "@/lib/use-outcomes";
import { usePolling } from "@/lib/use-polling";
import {
  BoardIcon, BriefcaseFilledIcon, BriefcaseIcon, FileTextIcon, HomeFilledIcon, HomeIcon, InboxFilledIcon, InboxIcon, MenuIcon, MonitorIcon, MoonIcon, NetworkFilledIcon, NetworkIcon, PanelLeftIcon, SettingsIcon, SlidersIcon, SunIcon,
} from "./Icons";
import { SendingDialogs } from "./send/Consent";
import { SignOutButton } from "./SignOutButton";
import { Menu, menuItem } from "./ui/Menu";
import { Loading, Skeleton, useOnline } from "./ui/States";
import { ToastProvider } from "./ui/Toast";

type Item = { href: string; label: string; Icon: typeof HomeIcon; On: typeof HomeIcon; under?: string[] };
const FilledBoard: typeof HomeIcon = (p) => <BoardIcon filled {...p} />;
const MAIN: Item[] = [
  { href: "/dashboard", label: "Dashboard", Icon: HomeIcon, On: HomeFilledIcon },
  { href: "/jobs", label: "Jobs", Icon: BriefcaseIcon, On: BriefcaseFilledIcon },
  { href: "/tracker", label: "Tracker", Icon: BoardIcon, On: FilledBoard, under: ["/applications"] },
  { href: "/inbox", label: "Inbox", Icon: InboxIcon, On: InboxFilledIcon },
];
const GRAPH: Item = { href: "/graph", label: "Career Graph", Icon: NetworkIcon, On: NetworkFilledIcon };
const RESUME: Item = { href: "/resume", label: "Resume", Icon: FileTextIcon, On: FileTextIcon };
const SETTINGS: Item = { href: "/settings", label: "Settings", Icon: SlidersIcon, On: SlidersIcon };
const isAt = (path: string, { href, under = [] }: Item) => [href, ...under].some((h) => path === h || path.startsWith(`${h}/`));

/** Pages that show applications; the others only need to know how many wait. */
const LISTS = ["/dashboard", "/jobs", "/tracker", "/applications", "/inbox"];

export function AppShell({ children, fonts }: { children: ReactNode; fonts: string }) {
  const path = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let live = true;
    void api.session().then(async (r) => {
      if (!live) return;
      if (!r.ok) {
        // Not reachable is not signed out: the pages open and say what is wrong.
        if (r.status === 401) router.replace(`/signin?next=${encodeURIComponent(location.pathname + location.search)}`);
        else setOpen(true);
        return;
      }
      const step = await api.onboardingStep();
      if (!live) return;
      if (step && step !== "done") router.replace("/onboarding");
      else setOpen(true);
    });
    return () => {
      live = false;
    };
  }, [router]);

  // The page (and the grass Nori stands on) appears only now, so Nori looks for its place again.
  useEffect(() => {
    if (open) dispatchEvent(new Event("norinote:seats"));
  }, [open]);

  const listing = LISTS.some((p) => path === p || path.startsWith(`${p}/`));
  const me = usePolling(open ? "me" : null, api.me, 300_000);
  const applications = usePolling(open && listing ? "applications" : null, api.applications, (rows) => (rows?.some((r) => isMoving(r.application)) ? 4000 : 30_000));
  const activity = usePolling(open && !listing ? "application-activity" : null, api.applicationActivity, (rows) => (rows?.some(isMoving) ? 4000 : 30_000));
  const sending = usePolling(open ? "sending" : null, api.sending, (s) => (isSending(s) ? 5000 : 30_000));
  const inbox = usePolling(open ? "inbox" : null, api.inbox, 60_000);
  const mail = Array.isArray(inbox.data) ? inbox.data : [];
  // New mail about an application may have changed what came of it.
  const stamps = new Map<string, string>();
  for (const m of mail) if (m.applicationId && (stamps.get(m.applicationId) ?? "") < m.receivedAt) stamps.set(m.applicationId, m.receivedAt);
  const outcomes = useOutcomes(applications.data, stamps);

  // One moved on, or the extension says so: the lists hear it at once.
  const moves = sending.data?.items.map((i) => `${i.applicationId}:${i.state}`).join() ?? "";
  const { refresh: again } = applications, { refresh: recount } = activity, { refresh: look } = sending;
  useEffect(() => {
    if (moves) void Promise.all([again(), recount()]);
  }, [moves, again, recount]);
  useEffect(() => {
    const news = () => void Promise.all([look(), again()]);
    document.addEventListener("nori-news", news);
    return () => document.removeEventListener("nori-news", news);
  }, [look, again]);

  const opened = useMailRead();
  const unreadMail = mail.filter((m) => FROM_PEOPLE.includes(m.kind) && isUnread(m, opened));
  const waiting = applications.data ? applications.data.filter((r) => stageNow(r.application, r.job, sending.data).needs).length : (activity.data ?? []).filter((a) => lineOf(sending.data, a.id)?.needs ?? (!lineOf(sending.data, a.id) && inputRequest(a))).length;
  const signedOut = [me, applications, activity, inbox].some((x) => x.status === 401);
  const unverified = !!me.data && !me.data.user.emailVerifiedAt;
  // On the first day the Dashboard's first step asks for it, so the line over the page does not ask again.
  const startsHere = path === "/dashboard" && !applications.data?.length;
  const name = me.data?.profile.fullName || me.data?.user.name || "";
  const email = me.data?.user.email ?? "";
  const badge = (href: string) => (href === "/tracker" ? { n: waiting, says: "waiting for you" } : href === "/inbox" ? { n: unreadMail.length, says: unreadMail.length === 1 ? "reply to read" : "replies to read" } : { n: 0, says: "" });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || el?.isContentEditable || (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) || document.querySelector("dialog[open]")) return;
      if (e.key === "[") toggleRail();
      const search = e.key === "/" ? document.querySelector<HTMLInputElement>("main input[type=search]") : null;
      if (search) {
        e.preventDefault();
        search.focus();
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  const desk: Desk = { me, applications, sending, outcomes: outcomes.map, outcomesLoaded: outcomes.loaded, inbox, unreadMail, unverified };
  return (
    <DeskContext.Provider value={desk}>
      <div className={`desk ${fonts} min-h-dvh`}>
        <ToastProvider>
          <Sidebar path={path} badge={badge} name={name} email={email} />
          <PhoneTop name={name} email={email} path={path} />
          <div className="flex min-h-[calc(100dvh-3.75rem)] flex-col pb-(--tabs) transition-[padding] duration-200 tablet:min-h-dvh tablet:pl-(--rail)">
            <Messages signedOut={signedOut} unverified={unverified && open && !startsHere} email={email} path={path} />
            {open ? children : <Opening />}
          </div>
          <PhoneTabs path={path} badge={badge} />
          <SendingDialogs />
        </ToastProvider>
      </div>
    </DeskContext.Provider>
  );
}

type Badge = (href: string) => { n: number; says: string };

const Mark = ({ size = 28 }: { size?: number }) => (
  // eslint-disable-next-line @next/next/no-img-element -- a small local picture, already sized
  <img src="/app/nori-idle.webp" alt="" width={size} height={size} style={{ height: size }} className="w-auto flex-none object-contain" />
);

function Sidebar({ path, badge, name, email }: { path: string; badge: Badge; name: string; email: string }) {
  const folded = useRailFolded();
  const item = (it: Item) => {
    const on = isAt(path, it);
    const { n, says } = badge(it.href);
    const Icon = on ? it.On : it.Icon;
    return (
      <li key={it.href}>
        <Link
          href={it.href}
          aria-current={on ? "page" : undefined}
          title={it.label}
          className={`relative flex h-11 items-center gap-3 rounded-input px-[13px] text-md no-underline transition-colors ${on ? "bg-surface font-semibold text-ink shadow-[0_0_0_1px_var(--color-line)]" : "text-ink-2 hover:bg-soft-2 hover:text-ink"}`}
        >
          <Icon size={20} className={on ? "text-grass" : ""} />
          {/* The words stay for screen readers while the sidebar is folded. */}
          <span className="sr-only rail-open:not-sr-only rail-open:min-w-0 rail-open:flex-1 rail-open:truncate">{it.label}</span>{" "}
          {n > 0 && <span className="absolute top-0.5 right-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1.5 text-xs font-semibold text-on-accent tabular-nums rail-open:static rail-open:bg-transparent rail-open:px-0 rail-open:text-sm rail-open:text-ink">{n > 99 ? "99+" : n}</span>}
          {n > 0 && <span className="sr-only"> {says}</span>}
        </Link>
      </li>
    );
  };
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-(--rail) flex-col overflow-visible bg-soft px-3.5 pt-5 pb-4 transition-[width] duration-200 tablet:flex">
      <div className="flex min-h-10 items-center justify-between gap-2 pb-5">
        <Link href="/dashboard" aria-label="Nori, dashboard" className="flex items-center gap-2.5 rounded-input px-2.5 text-ink no-underline">
          <Mark />
          <span className="hidden text-[1.25rem] font-semibold rail-open:block">Nori</span>
        </Link>
        <button type="button" onClick={toggleRail} aria-expanded={!folded} aria-controls="desk-nav" title="Fold the sidebar  [" aria-label="Fold the sidebar" className="hidden size-10 place-items-center rounded-input text-ink-2 hover:bg-soft-2 hover:text-ink rail-open:grid">
          <PanelLeftIcon size={20} />
        </button>
      </div>
      <nav id="desk-nav" aria-label="Pages" className="flex min-h-0 flex-1 flex-col overflow-y-auto [scrollbar-width:none]">
        <ul className="flex flex-col gap-1">{[...MAIN, GRAPH, RESUME].map(item)}</ul>
        <ul className="mt-auto flex flex-col gap-1 pt-4">
          <li className="hidden laptop:block rail-open:hidden">
            <button type="button" onClick={toggleRail} title="Open the sidebar  [" aria-label="Open the sidebar" className="grid h-11 w-full place-items-center rounded-input text-ink-2 hover:bg-soft-2 hover:text-ink">
              <PanelLeftIcon size={20} />
            </button>
          </li>
          {item(SETTINGS)}
        </ul>
      </nav>
      <div className="pt-1">
        <AccountMenu
          name={name}
          email={email}
          up
          className="flex h-12 w-full items-center gap-3 rounded-input px-1.5 text-left hover:bg-soft-2"
          button={
            <>
              <Initial name={name || email} />
              <span className="sr-only rail-open:not-sr-only rail-open:min-w-0 rail-open:flex-1 rail-open:truncate text-md font-semibold text-ink">{name || "Your account"}</span>
              {name && <span className="sr-only">, your account</span>}
            </>
          }
        />
      </div>
    </aside>
  );
}

const Initial = ({ name }: { name: string }) => (
  <span aria-hidden="true" className={`grid flex-none place-items-center rounded-full text-sm font-semibold size-9 bg-accent text-on-accent`}>
    {(name.trim().match(/[\p{L}\p{N}]/u)?.[0] ?? "N").toUpperCase()}
  </span>
);

function PhoneTop({ name, email, path }: { name: string; email: string; path: string }) {
  return (
    <header className="flex h-15 items-center justify-between px-(--gutter) tablet:hidden">
      <Link href="/dashboard" aria-label="Nori, dashboard" className="flex min-h-11 items-center gap-2.5 text-[1.25rem] font-semibold text-ink no-underline">
        <Mark />
        Nori
      </Link>
      <AccountMenu name={name} email={email} pages={[GRAPH, RESUME, SETTINGS]} path={path} align="right" className="flex h-11 items-center gap-2 rounded-full bg-soft-2 pr-1 pl-3.5 text-sm font-semibold text-ink" button={<><MenuIcon size={20} /><span>Menu<span className="sr-only"> and your account</span></span><Initial name={name || email} /></>} />
    </header>
  );
}

function PhoneTabs({ path, badge }: { path: string; badge: Badge }) {
  return (
    <nav aria-label="Pages" className="fixed inset-x-0 bottom-0 z-40 h-(--tabs) border-t border-line bg-bg pb-[env(safe-area-inset-bottom,0px)] tablet:hidden">
      <ul className="grid h-16 grid-cols-4">
        {MAIN.map((it) => {
          const on = isAt(path, it);
          const { n, says } = badge(it.href);
          const Icon = on ? it.On : it.Icon;
          return (
            <li key={it.href}>
              <Link href={it.href} aria-current={on ? "page" : undefined} className={`flex h-full flex-col items-center justify-center gap-1 text-xs no-underline focus-visible:-outline-offset-3 ${on ? "font-semibold text-ink" : "font-medium text-ink-2"}`}>
                <span className="relative">
                  <Icon size={22} className={on ? "text-grass" : ""} />
                  {n > 0 && <span aria-hidden="true" className="absolute -top-1.5 left-3.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-accent px-1 text-[0.6875rem] leading-none font-semibold text-on-accent tabular-nums">{n > 99 ? "99+" : n}</span>}
                </span>
                <span>
                  {it.label}
                  {n > 0 && <span className="sr-only">{` ${n} ${says}`}</span>}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

const THEMES: { id: Theme; label: string; Icon: typeof SunIcon }[] = [
  { id: "light", label: "Light", Icon: SunIcon },
  { id: "system", label: "System", Icon: MonitorIcon },
  { id: "dark", label: "Dark", Icon: MoonIcon },
];

function AccountMenu({ name, email, button, className, pages, path = "", align, up }: { name: string; email: string; button: ReactNode; className: string; pages?: Item[]; path?: string; align?: "right"; up?: boolean }) {
  const theme = useTheme();
  return (
    <Menu label={pages ? "Menu and your account" : name ? `${name}, your account` : "Your account"} named button={button} buttonClass={className} align={align} up={up} width="w-72">
      {(close) => (
        <>
          <div className="px-3 pt-2 pb-2.5">
            <p className="truncate text-sm font-semibold text-ink">{name || "Your account"}</p>
            {email && <p className="truncate text-sm text-ink-2">{email}</p>}
          </div>
          {(pages ?? [{ ...SETTINGS, label: "Account and settings", Icon: SettingsIcon }]).map(({ href, label, Icon }) => (
            <Link key={href} href={href} role="menuitem" aria-current={path.startsWith(href) ? "page" : undefined} onClick={close} className={menuItem}>
              <Icon size={20} className="text-ink-2" />
              {label}
            </Link>
          ))}
          <div role="group" aria-label="Theme" className="my-1.5 grid grid-cols-3 rounded-input bg-soft p-1">
            {THEMES.map(({ id, label, Icon }) => (
              <button key={id} type="button" role="menuitemradio" aria-checked={theme === id} onClick={() => setTheme(id)} className={`flex min-h-10 items-center justify-center gap-1.5 rounded-[10px] text-[0.875rem] font-medium ${theme === id ? "bg-surface text-ink shadow-[0_0_0_1px_var(--color-line)]" : "text-ink-2 hover:text-ink"}`}>
                <Icon size={16} />
                {label}
              </button>
            ))}
          </div>
          {isDevPreview() && (
            <button
              type="button"
              role="menuitem"
              className={menuItem}
              onClick={() => {
                setDevPreview(false);
                location.href = location.pathname;
              }}
            >
              Leave the sample data
            </button>
          )}
          <SignOutButton className={menuItem} role="menuitem" />
        </>
      )}
    </Menu>
  );
}

/** Lines over a page about the whole account: signed out, offline, or an email still to confirm. */
function Messages({ signedOut, unverified, email, path }: { signedOut: boolean; unverified: boolean; email: string; path: string }) {
  const online = useOnline();
  const [sent, setSent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const row = "mx-(--gutter) mt-4 flex flex-wrap items-center justify-between gap-x-5 gap-y-1 rounded-row bg-soft px-4 py-2.5 text-sm text-ink";
  if (signedOut)
    // A line, not a jump to the sign-in page: that would lose what was being typed.
    return (
      <div role="alert" className={row}>
        <p>
          <strong className="font-semibold">You have been signed out.</strong> Copy anything you have not saved, then sign in again.
        </p>
        <Link href={`/signin?next=${encodeURIComponent(path)}`} className="link min-h-6">
          Sign in
        </Link>
      </div>
    );
  if (!online)
    return (
      <p role="status" className={row}>
        <span>
          <strong className="font-semibold">You are offline.</strong> This is what Nori last knew. It updates when you are back.
        </span>
      </p>
    );
  if (!unverified) return null;
  return (
    <div role="status" className={row}>
      <p className="min-w-0 [overflow-wrap:anywhere]">
        <strong className="font-semibold">Confirm your email</strong> before you send your first application. The link went to {email}.
      </p>
      {sent ? (
        <span className="font-medium">{sent}</span>
      ) : (
        <button
          type="button"
          className="link"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const r = await api.resendVerification();
            setBusy(false);
            setSent(r.ok ? "Sent. Look in your email." : r.error);
          }}
        >
          {busy ? "Sending…" : "Send it again"}
        </button>
      )}
    </div>
  );
}

function Opening() {
  return (
    <main id="main" className="mx-auto flex w-full max-w-[calc(1536px+2*var(--gutter))] flex-col gap-(--gap) px-(--gutter) pt-4 tablet:pt-7">
      <Loading what="your dashboard" />
      <Skeleton className="h-10 w-64 tablet:h-12" />
      <Skeleton className="mt-4 h-64 w-full rounded-card" />
      <Skeleton className="h-64 w-full rounded-card" />
    </main>
  );
}
