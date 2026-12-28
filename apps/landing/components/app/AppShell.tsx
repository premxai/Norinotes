"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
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
  BarsIcon, BookmarkIcon, ColumnsIcon, FileTextIcon, FileUserIcon, HomeIcon, MailIcon, MenuIcon, MonitorIcon, MoonIcon, PanelLeftIcon, SearchIcon, SettingsIcon, SparkleIcon, SunIcon, WaypointsIcon, XIcon,
} from "./Icons";
import { SendingDialogs } from "./send/Consent";
import { SignOutButton } from "./SignOutButton";
import { Menu, menuItem } from "./ui/Menu";
import { Loading, Skeleton, useOnline } from "./ui/States";
import { ToastProvider } from "./ui/Toast";

type Item = { href: string; label: string; Icon: typeof HomeIcon; /** Shorter, under the phone's bottom tabs. */ short?: string };
const OVERVIEW: Item = { href: "/dashboard", label: "Overview", Icon: HomeIcon };
const PICKS: Item = { href: "/jobs", label: "Best Picks", short: "Picks", Icon: SparkleIcon };
const APPLICATIONS: Item = { href: "/applications", label: "Applications", Icon: FileTextIcon };
const TRACKER: Item = { href: "/tracker", label: "Tracker", Icon: ColumnsIcon };
const INBOX: Item = { href: "/inbox", label: "Inbox", Icon: MailIcon };
const SETTINGS: Item = { href: "/settings", label: "Settings", Icon: SettingsIcon };
const TALK = "/talk";
const GROUPS: { title: string | null; items: Item[] }[] = [
  { title: null, items: [OVERVIEW] },
  { title: "Find jobs", items: [PICKS, { href: "/jobs?tab=all", label: "All Jobs", Icon: SearchIcon }, { href: "/jobs?tab=saved", label: "Saved", Icon: BookmarkIcon }] },
  { title: "Apply", items: [APPLICATIONS, TRACKER, INBOX, { href: "/insights", label: "Insights", Icon: BarsIcon }] },
  { title: "About you", items: [{ href: "/graph", label: "Career Graph", Icon: WaypointsIcon }, { href: "/resume", label: "Resume", Icon: FileUserIcon }] },
];
const TABS = [OVERVIEW, PICKS, APPLICATIONS, TRACKER, INBOX];
/** Whether the page at `path` is this one. The three job lists share an address and differ in `tab`. */
const isAt = (path: string, tab: string, { href }: Item) => {
  const [page, query] = href.split("?tab=");
  if (page === "/jobs") return path === page && (query ?? "picks") === (tab === "all" || tab === "saved" ? tab : "picks");
  return path === page || path.startsWith(`${page}/`);
};

/** Pages that show applications; the others only need to know how many wait. */
const LISTS = ["/dashboard", "/jobs", "/tracker", "/applications", "/inbox", "/insights", "/resume"];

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
  const badge = (href: string) => (href === "/applications" ? { n: waiting, says: "waiting for you" } : href === "/inbox" ? { n: unreadMail.length, says: unreadMail.length === 1 ? "reply to read" : "replies to read" } : { n: 0, says: "" });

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
          <Suspense>
            <Nav path={path} badge={badge} name={name} email={email} />
          </Suspense>
          <div className="flex min-h-[calc(100dvh-3.5rem)] flex-col pb-(--tabs) transition-[padding] duration-200 tablet:min-h-dvh tablet:pl-(--rail)">
            <Messages signedOut={signedOut} unverified={unverified && open && !startsHere} email={email} path={path} />
            {open ? children : <Opening />}
          </div>
          <SendingDialogs />
        </ToastProvider>
      </div>
    </DeskContext.Provider>
  );
}

type Badge = (href: string) => { n: number; says: string };

const Face = ({ size = 24 }: { size?: number }) => (
  // eslint-disable-next-line @next/next/no-img-element -- a small local picture, already sized
  <img src="/app/nori-idle.webp" alt="" width={size} height={size} style={{ height: size }} className="w-auto flex-none object-contain" />
);
const Count = ({ n, gold = false, className = "" }: { n: number; gold?: boolean; className?: string }) => (
  <span aria-hidden="true" className={`grid h-4.5 min-w-4.5 place-items-center rounded-full px-1 text-[0.6875rem] leading-none font-semibold tabular-nums ${gold ? "bg-gold-tint text-gold" : "bg-badge text-on-badge"} ${className}`}>{n > 99 ? "99+" : n}</span>
);

type NavProps = { path: string; badge: Badge; name: string; email: string };

function Nav(props: NavProps) {
  const tab = useSearchParams().get("tab") ?? "";
  return (
    <>
      <Sidebar {...props} tab={tab} />
      <PhoneTop {...props} tab={tab} />
      <PhoneTabs path={props.path} tab={tab} badge={props.badge} />
    </>
  );
}

/** Every page, in groups, then Nori, Settings and the account. `big` is the phone's menu, where fingers press. */
function Pages({ path, tab, badge, name, email, big = false }: NavProps & { tab: string; big?: boolean }) {
  // On phones and in the open sidebar the words show; in the folded one they stay for screen readers.
  const words = big ? "min-w-0 flex-1 truncate" : "sr-only rail-open:not-sr-only rail-open:min-w-0 rail-open:flex-1 rail-open:truncate";
  const row = big ? "h-11 text-[1rem]" : "h-10 rail-open:h-7.5 max-laptop:justify-center";
  const item = (it: Item) => {
    const on = isAt(path, tab, it);
    const { n, says } = badge(it.href);
    return (
      <li key={it.href}>
        <Link href={it.href} aria-current={on ? "page" : undefined} title={big ? undefined : it.label} className={`relative flex items-center gap-[11px] rounded-[9px] px-2 text-md text-ink no-underline transition-colors ${row} ${on ? "bg-chosen font-semibold" : "hover:bg-soft-2"}`}>
          <it.Icon size={big ? 18 : 16} className={on ? "text-accent" : "text-ink-2"} />
          <span className={words}>{it.label}</span>
          {n > 0 && <Count n={n} gold={it.href === "/applications"} className={big ? "" : "absolute top-0.5 right-0.5 rail-open:static"} />}
          {n > 0 && <span className="sr-only"> {`${n} ${says}`}</span>}
        </Link>
      </li>
    );
  };
  const talking = path === TALK;
  return (
    <>
      <nav aria-label="Pages" className="flex min-h-0 flex-1 flex-col overflow-y-auto [scrollbar-width:none]">
        {GROUPS.map((g) => (
          <div key={g.title ?? "top"}>
            {g.title && <p className={`px-2 pt-3.5 pb-1 text-xs font-medium text-ink-2 ${big ? "text-sm" : "hidden rail-open:block"}`}>{g.title}</p>}
            <ul className={`flex flex-col ${big || !g.title ? "" : "max-laptop:mt-2"}`}>{g.items.map(item)}</ul>
          </div>
        ))}
        <ul className="mt-auto flex flex-col pt-4">
          <li className="mb-2">
            <Link href={TALK} aria-current={talking ? "page" : undefined} title={big ? undefined : "Talk to Nori"} className={`flex items-center gap-[11px] rounded-[9px] bg-chosen px-2 font-semibold text-ink no-underline transition-shadow hover:shadow-[inset_0_0_0_1.5px_var(--color-leaf)] ${talking ? "shadow-[inset_0_0_0_1.5px_var(--color-leaf)]" : ""} ${big ? "h-15 text-[1rem]" : "h-13 text-md"}`}>
              <Face size={34} />
              <span className={words}>Talk to Nori</span>
            </Link>
          </li>
          {item(SETTINGS)}
        </ul>
      </nav>
      <AccountMenu
        name={name}
        email={email}
        up
        className={`flex w-full items-center gap-[11px] rounded-[9px] px-2 text-left text-md text-ink hover:bg-soft-2 ${row}`}
        button={
          <>
            <Initial name={name || email} />
            <span className={words}>{name || "Your account"}</span>
            {name && <span className="sr-only">, your account</span>}
          </>
        }
      />
    </>
  );
}

function Sidebar(props: NavProps & { tab: string }) {
  const folded = useRailFolded();
  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-(--rail) flex-col overflow-visible border-r border-line px-4 pt-6 pb-4 transition-[width] duration-200 tablet:flex">
      <div className="flex min-h-7 items-center justify-between pb-4 max-laptop:justify-center">
        <Link href="/dashboard" aria-label="Nori, overview" className="flex items-center gap-2.5 rounded-input px-2 text-[1rem] font-semibold text-ink no-underline max-laptop:px-0">
          <Face />
          <span className="hidden rail-open:block">Nori</span>
        </Link>
        <button type="button" onClick={toggleRail} aria-expanded={!folded} title="Fold the sidebar  [" aria-label="Fold the sidebar" className="hidden size-8 place-items-center rounded-input text-ink-2 hover:bg-soft-2 hover:text-ink rail-open:grid">
          <PanelLeftIcon size={16} />
        </button>
      </div>
      <button type="button" onClick={toggleRail} title="Open the sidebar  [" aria-label="Open the sidebar" className="mb-2 hidden h-9 w-full place-items-center rounded-input text-ink-2 hover:bg-soft-2 hover:text-ink laptop:grid rail-open:hidden">
        <PanelLeftIcon size={16} />
      </button>
      <Pages {...props} />
    </aside>
  );
}

const Initial = ({ name }: { name: string }) => (
  <span aria-hidden="true" className="-mx-0.5 grid size-5 flex-none place-items-center rounded-full bg-ink text-[0.6875rem] font-medium text-bg">
    {(name.trim().match(/[\p{L}\p{N}]/u)?.[0] ?? "N").toUpperCase()}
  </span>
);

/** The phone's top bar. Its menu holds every page; it closes when a page is chosen. */
function PhoneTop(props: NavProps & { tab: string }) {
  const [open, setOpen] = useState(false);
  const here = `${props.path}?${props.tab}`;
  const [at, setAt] = useState(here);
  if (at !== here) {
    setAt(here);
    setOpen(false);
  }
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-1 border-b border-line bg-bg px-2 text-[1rem] font-semibold text-ink tablet:hidden">
      <button type="button" aria-haspopup="dialog" aria-label="Menu" onClick={() => setOpen(true)} className="grid size-11 place-items-center rounded-input">
        <MenuIcon size={20} />
      </button>
      Nori
      <Link href={TALK} aria-label="Talk to Nori" className="ml-auto grid size-11 place-items-center rounded-input">
        <Face size={30} />
      </Link>
      {open && <PhoneMenu {...props} onClose={() => setOpen(false)} />}
    </header>
  );
}

function PhoneMenu({ onClose, ...props }: NavProps & { tab: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={ref} aria-label="Menu" onCancel={onClose} className="over full font-normal">
      {/* A press on the page they are already on leaves the address as it is, so it closes here too. */}
      <div className="flex h-full flex-col px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]" onClick={(e) => (e.target as HTMLElement).closest("a") && onClose()}>
        <div className="flex items-center gap-2.5 pb-2 pl-2 text-[1rem] font-semibold text-ink">
          <Face />
          Nori
          <button type="button" aria-label="Close the menu" onClick={onClose} className="ml-auto grid size-11 place-items-center rounded-input text-ink-2">
            <XIcon size={20} />
          </button>
        </div>
        <Pages {...props} big />
      </div>
    </dialog>
  );
}

function PhoneTabs({ path, tab, badge }: { path: string; tab: string; badge: Badge }) {
  return (
    <nav aria-label="Main pages" className="fixed inset-x-0 bottom-0 z-40 h-(--tabs) border-t border-line bg-surface pb-[env(safe-area-inset-bottom,0px)] tablet:hidden">
      <ul className="grid h-17 grid-cols-5 px-1">
        {TABS.map((it) => {
          const on = isAt(path, tab, it);
          const { n, says } = badge(it.href);
          return (
            <li key={it.href}>
              <Link href={it.href} aria-current={on ? "page" : undefined} className={`flex h-full flex-col items-center justify-center gap-1 text-[0.6875rem] leading-3.5 no-underline focus-visible:-outline-offset-3 ${on ? "font-semibold text-accent" : "font-medium text-ink-2"}`}>
                <span className="relative">
                  <it.Icon size={20} />
                  {n > 0 && <Count n={n} gold={it.href === "/applications"} className="absolute -top-1.5 left-3" />}
                </span>
                <span>
                  {it.short ?? it.label}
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

function AccountMenu({ name, email, button, className, up }: { name: string; email: string; button: ReactNode; className: string; up?: boolean }) {
  const theme = useTheme();
  return (
    <Menu label={name ? `${name}, your account` : "Your account"} named button={button} buttonClass={className} up={up} width="w-72">
      {(close) => (
        <>
          <div className="px-3 pt-2 pb-2.5">
            <p className="truncate text-sm font-semibold text-ink">{name || "Your account"}</p>
            {email && <p className="truncate text-sm text-ink-2">{email}</p>}
          </div>
          <div role="group" aria-label="Theme" className="my-1.5 grid grid-cols-3 rounded-input bg-soft p-1">
            {THEMES.map(({ id, label, Icon }) => (
              <button key={id} type="button" role="menuitemradio" aria-checked={theme === id} onClick={() => setTheme(id)} className={`flex min-h-10 items-center justify-center gap-1.5 rounded-[10px] text-sm font-medium ${theme === id ? "bg-surface text-ink shadow-[0_0_0_1px_var(--color-line)]" : "text-ink-2 hover:text-ink"}`}>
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
  const row = "mx-(--gutter) mt-4 flex flex-wrap items-center justify-between gap-x-5 gap-y-1 rounded-row border border-line bg-gold-tint px-4 py-2.5 text-sm text-ink";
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
    <main id="main" className="mx-auto flex w-full max-w-[calc(1440px+2*var(--gutter))] flex-col gap-(--gap) px-(--gutter) pt-4 tablet:pt-5.5">
      <Loading what="your dashboard" />
      <Skeleton className="h-9 w-64" />
      <Skeleton className="h-64 w-full rounded-card" />
      <Skeleton className="h-64 w-full rounded-card" />
    </main>
  );
}
