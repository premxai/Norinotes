"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, type ApplicationRow, type ShortlistEntry } from "@/lib/api";
import { inputRequest, isMoving } from "@/lib/app-state";
import { isDevPreview, setDevPreview } from "@/lib/dev-preview";
import { setTheme, useTheme } from "@/lib/theme";
import { usePolling } from "@/lib/use-polling";
import {
  BriefcaseIcon,
  ChartIcon,
  FileTextIcon,
  HomeIcon,
  InboxIcon,
  LayersIcon,
  MenuIcon,
  MonitorIcon,
  MoonIcon,
  NetworkIcon,
  PanelLeftIcon,
  SettingsIcon,
  SparklesIcon,
  SunIcon,
  XIcon,
} from "./Icons";
import { LivePanel } from "./LivePanel";

export type Panel = { kind: "job"; entry: ShortlistEntry } | { kind: "apps"; ids: string[]; index: number };
type PanelApi = {
  panel: Panel | null;
  open: (p: Panel) => void;
  close: () => void;
  openApplication: (id: string) => void;
  opener: React.RefObject<HTMLElement | null>;
  applications: ReturnType<typeof usePolling<ApplicationRow[]>>;
  unverified: boolean;
};

const PanelContext = createContext<PanelApi | null>(null);
export const usePanel = () => {
  const p = useContext(PanelContext);
  if (!p) throw new Error("usePanel outside AppShell");
  return p;
};

const RAIL_KEY = "norinote-rail";

type NavItem = {
  href: string;
  label: string;
  Icon: typeof HomeIcon;
};

const WORKSPACE_NAV: NavItem[] = [
  { href: "/overview", label: "Home", Icon: HomeIcon },
  { href: "/jobs", label: "Jobs", Icon: BriefcaseIcon },
  { href: "/nori", label: "Auto-Apply", Icon: SparklesIcon },
  { href: "/applications", label: "Applications", Icon: LayersIcon },
  { href: "/tracker", label: "Analytics", Icon: ChartIcon },
  { href: "/inbox", label: "Private Inbox", Icon: InboxIcon },
];

const IDENTITY_NAV: NavItem[] = [
  { href: "/graph", label: "Career Graph", Icon: NetworkIcon },
  { href: "/resume", label: "Resume & Answers", Icon: FileTextIcon },
  { href: "/settings", label: "Settings", Icon: SettingsIcon },
];

function ThemeToggle({ compact }: { compact: boolean }) {
  const theme = useTheme();
  const options = [
    { id: "light" as const, label: "Light", Icon: SunIcon },
    { id: "system" as const, label: "System", Icon: MonitorIcon },
    { id: "dark" as const, label: "Dark", Icon: MoonIcon },
  ];

  if (compact) {
    const next = theme === "light" ? "dark" : theme === "dark" ? "system" : "light";
    const Current = theme === "dark" ? MoonIcon : theme === "light" ? SunIcon : MonitorIcon;
    return (
      <button
        type="button"
        onClick={() => setTheme(next)}
        title={`Theme: ${theme} (click to switch)`}
        aria-label={`Theme: ${theme}`}
        className="mx-auto grid size-8 place-items-center rounded-[7px] text-ink-2 transition-colors hover:bg-tint hover:text-ink"
      >
        <Current size={15} />
      </button>
    );
  }

  return (
    <div
      role="group"
      aria-label="Theme"
      className="grid grid-cols-3 gap-0.5 rounded-[8px] border border-line bg-bg p-0.5"
    >
      {options.map(({ id, label, Icon }) => {
        const active = theme === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => setTheme(id)}
            aria-pressed={active}
            title={label}
            className={`flex h-7 items-center justify-center gap-1 rounded-[6px] text-[12px] font-medium transition-colors ${
              active ? "bg-surface text-ink shadow-[0_1px_2px_rgb(0_0_0/0.06)]" : "text-ink-2 hover:text-ink"
            }`}
          >
            <Icon size={13} />
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
}

function AccountCard({
  name,
  email,
  onSignOut,
  compact,
}: {
  name: string;
  email: string;
  onSignOut: () => void;
  compact: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    addEventListener("pointerdown", onDown);
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("pointerdown", onDown);
      removeEventListener("keydown", onKey);
    };
  }, [open]);

  const initial = (name.trim()[0] ?? email.trim()[0] ?? "N").toUpperCase();

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title={compact ? name || email || "Account" : undefined}
        className={`flex w-full items-center gap-2.5 rounded-[8px] px-2 py-1.5 text-left transition-colors hover:bg-tint ${
          compact ? "justify-center px-0" : ""
        }`}
      >
        <span className="grid size-7 flex-none place-items-center rounded-full bg-accent text-[12px] font-semibold text-on-accent">
          {initial}
        </span>
        {!compact && (
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium text-ink">{name || "Your account"}</span>
            {email && <span className="block truncate text-[12px] text-ink-2">{email}</span>}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute bottom-full left-0 z-[75] mb-2 w-56 rounded-[10px] border border-line bg-surface p-1.5 shadow-[0_8px_24px_rgb(0_0_0/0.14)]">
          <div className="px-2.5 py-2">
            <p className="truncate text-[13px] font-semibold text-ink">{name || "Your account"}</p>
            {email && <p className="truncate font-mono text-[12px] text-ink-2">{email}</p>}
          </div>
          <div className="my-1 border-t border-line" />
          <Link
            href="/settings"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-[13px] text-ink no-underline hover:bg-tint"
          >
            <SettingsIcon size={14} className="text-ink-2" />
            Account & settings
          </Link>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onSignOut();
            }}
            className="mt-0.5 flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[13px] text-danger hover:bg-danger-tint"
          >
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [gate, setGate] = useState<"checking" | "in">("checking");
  const [panel, setPanel] = useState<Panel | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [resent, setResent] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setPreviewMode(isDevPreview());
      try {
        if (localStorage.getItem(RAIL_KEY) === "icons") setCollapsed(true);
      } catch {
        // ignore
      }
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  // Keyboard shortcut "[" to collapse/expand sidebar (Linear convention)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "[" || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target as HTMLElement | null)?.isContentEditable) return;
      e.preventDefault();
      setCollapsed((prev) => {
        const next = !prev;
        try {
          localStorage.setItem(RAIL_KEY, next ? "icons" : "open");
        } catch {
          // ignore
        }
        return next;
      });
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  const [drawerPath, setDrawerPath] = useState(path);
  if (drawerPath !== path) {
    setDrawerPath(path);
    setMobileOpen(false);
  }

  useEffect(() => {
    if (gate === "in") dispatchEvent(new Event("norinote:seats"));
  }, [gate, collapsed]);

  const toggleCollapse = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem(RAIL_KEY, next ? "icons" : "open");
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    let live = true;
    void api.session().then(async (r) => {
      if (!live) return;
      if (!r.ok) {
        if (r.status === 401) router.replace(`/signin?next=${encodeURIComponent(path + location.search)}`);
        else setGate("in");
        return;
      }
      const step = await api.onboardingStep();
      if (!live) return;
      if (step && step !== "done") router.replace("/onboarding");
      else setGate("in");
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const me = usePolling(gate === "in" ? "me" : null, api.me, 300_000);
  const shortlist = usePolling(gate === "in" ? "shortlist-count" : null, api.shortlist, 30_000);
  const status = usePolling(gate === "in" ? "agent-status" : null, api.agentStatus, 30_000);
  const noriSettings = usePolling(gate === "in" ? "nori-settings-shell" : null, api.noriSettings, 60_000);
  const showList = path === "/overview" || path === "/jobs" || path.startsWith("/applications");
  const applications = usePolling(gate === "in" && showList ? "applications" : null, api.applications,
    (rows) => rows?.some((r) => isMoving(r.application)) ? 4000 : 30_000);
  const activity = usePolling(gate === "in" && !showList ? "application-activity" : null, api.applicationActivity,
    (rows) => rows?.some(isMoving) ? 4000 : 30_000);
  const inbox = usePolling(gate === "in" ? "inbox-shell" : null, api.inbox, 60_000);

  const name = me.data?.profile.fullName ?? me.data?.user.name ?? "";
  const email = me.data?.user.email ?? "";
  const unverified = !!me.data && !me.data.user.emailVerifiedAt;
  const matchCount = shortlist.data?.filter((e) => e.status === "new").length ?? null;
  const needsCount = (applications.data?.map((r) => r.application) ?? activity.data ?? []).filter(inputRequest).length;
  const replyCount =
    inbox.data?.filter((m) => m.kind === "interview" || m.kind === "recruiter_reply" || m.kind === "offer").length ?? 0;
  const usedToday = status.data?.usedToday ?? 0;
  const dailyCap = status.data?.dailyCap ?? 20;
  const paused = noriSettings.data?.settings.paused ?? false;

  async function signOut() {
    if (previewMode) {
      setDevPreview(false);
      router.push("/");
      return;
    }
    await api.logout();
    router.push("/");
  }

  const ctx: PanelApi = {
    panel,
    opener,
    applications,
    unverified,
    openApplication: (id) => {
      setPanel(null);
      if (showList) void applications.refresh();
      router.push(`/applications/${encodeURIComponent(id)}`);
    },
    open: (p) => {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setPanel(p);
    },
    close: () => {
      setPanel(null);
      opener.current?.focus();
    },
  };

  const intent = (href: string) => ({
    prefetch: false,
    onMouseEnter: () => router.prefetch(href),
    onFocus: () => router.prefetch(href),
  });

  const badgeFor = (href: string): { value: number; alert?: boolean } | null => {
    if (href === "/jobs" && matchCount !== null && matchCount > 0) return { value: matchCount };
    if (href === "/applications" && needsCount > 0) return { value: needsCount, alert: true };
    if (href === "/inbox" && replyCount > 0) return { value: replyCount };
    return null;
  };

  const renderNavSection = (title: string, items: NavItem[], isCompact: boolean) => (
    <div className="flex flex-col gap-0.5">
      {!isCompact ? (
        <p className="px-2.5 pt-2 pb-1 text-[12px] font-semibold tracking-[0.06em] text-ink-2/80 uppercase">
          {title}
        </p>
      ) : (
        <div className="mx-2 my-1.5 border-t border-line" />
      )}
      {items.map(({ href, label, Icon }) => {
        const active = path === href || path.startsWith(`${href}/`);
        const badge = badgeFor(href);
        const destination = badge?.alert ? "/applications?show=needs-you" : href;
        return (
          <Link
            key={href}
            href={destination}
            {...intent(destination)}
            aria-current={active ? "page" : undefined}
            aria-label={badge?.alert ? `${label}, ${badge.value} awaiting your input` : isCompact ? label : undefined}
            title={isCompact ? label : undefined}
            className={`group relative flex h-8 items-center gap-2.5 rounded-[7px] px-2.5 text-[13px] no-underline transition-colors ${
              isCompact ? "justify-center px-0" : ""
            } ${
              active
                ? "bg-tint font-medium text-ink"
                : "font-normal text-ink-2 hover:bg-tint/70 hover:text-ink"
            }`}
          >
            <Icon size={15} className={active ? "text-info" : "text-ink-2 group-hover:text-ink"} />
            {!isCompact && <span className="truncate">{label}</span>}
            {badge && (
              <span
                className={`font-mono text-[12px] tabular-nums ${
                  isCompact
                    ? badge.alert
                      ? "absolute -top-1 -right-1 min-w-4 rounded-full px-1 text-center text-[10px] leading-4"
                      : "absolute top-1 right-1 size-2 rounded-full p-0 text-[0px]"
                    : "ml-auto rounded-full px-1.5 py-0.5 leading-none"
                } ${
                  badge.alert
                    ? isCompact
                      ? "bg-needs text-white"
                      : "bg-peach-tint font-semibold text-needs"
                    : isCompact
                      ? "bg-accent"
                      : active
                        ? "bg-surface text-ink"
                        : "text-ink-2"
                }`}
              >
                {badge.value}
              </span>
            )}
          </Link>
        );
      })}
    </div>
  );

  const renderSidebarContent = (isCompact: boolean, isMobileDrawer = false) => (
    <div className="flex h-full flex-col gap-2">
      {/* Brand header + collapse button */}
      <div className={`flex h-11 items-center ${isCompact ? "justify-center" : "justify-between px-1.5"}`}>
        {!isCompact && (
          <Link href="/overview" className="flex items-center gap-2 no-underline" aria-label="Nori Home">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icon-32.png" alt="" width={22} height={22} className="size-[22px] rounded-[6px]" />
            <span className="text-[14px] font-semibold tracking-[-0.02em] text-ink">Nori</span>
            <span className="rounded-[4px] border border-line bg-surface px-1.5 py-0.5 font-mono text-[12px] font-medium text-ink-2">
              BETA
            </span>
          </Link>
        )}
        {isMobileDrawer ? (
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation"
            className="grid size-7 place-items-center rounded-[6px] text-ink-2 hover:bg-tint hover:text-ink"
          >
            <XIcon size={16} />
          </button>
        ) : (
          <button
            type="button"
            onClick={toggleCollapse}
            aria-pressed={collapsed}
            title={collapsed ? "Expand sidebar ([)" : "Collapse sidebar ([)"}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="grid size-7 flex-none place-items-center rounded-[6px] text-ink-2 transition-colors hover:bg-tint hover:text-ink"
          >
            <PanelLeftIcon size={15} />
          </button>
        )}
      </div>

      {/* Primary grouped navigation */}
      <div className="flex flex-1 flex-col gap-2 overflow-y-auto pr-0.5">
        {renderNavSection("Workspace", WORKSPACE_NAV, isCompact)}
        {renderNavSection("Identity", IDENTITY_NAV, isCompact)}
      </div>

      {/* Bottom Autopilot Status + Theme + Account */}
      <div className="mt-auto flex flex-col gap-2 border-t border-line pt-2.5">
        {/* Autopilot daily cap widget */}
        <Link
          href="/nori"
          title={`Autopilot ${paused ? "paused" : "live"} · ${usedToday}/${dailyCap} sent today`}
          className={`flex flex-col gap-1.5 rounded-[8px] border border-line bg-surface no-underline transition-colors hover:border-line-strong ${
            isCompact ? "items-center p-2" : "px-2.5 py-2"
          }`}
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="flex items-center gap-1.5">
              <span
                className={`size-2 rounded-full ${
                  paused ? "bg-warning" : "bg-info"
                }`}
              />
              {!isCompact && (
                <span className="text-[12px] font-medium text-ink">
                  {paused ? "Autopilot paused" : "Autopilot live"}
                </span>
              )}
            </span>
            {!isCompact && (
              <span className="font-mono text-[12px] text-ink-2 tabular-nums">
                {usedToday}/{dailyCap}
              </span>
            )}
          </div>
          {!isCompact && (
            <div className="h-1 w-full overflow-hidden rounded-full bg-tint">
              <div
                className="h-full rounded-full bg-info transition-all"
                style={{ width: `${Math.min(100, Math.round((usedToday / Math.max(1, dailyCap)) * 100))}%` }}
              />
            </div>
          )}
        </Link>

        <ThemeToggle compact={isCompact} />

        <AccountCard name={name} email={email} onSignOut={signOut} compact={isCompact} />

        {previewMode && !isCompact && (
          <div className="flex items-center justify-between rounded-[6px] bg-info-tint px-2 py-1 text-[12px] text-info">
            <span className="font-medium">Local preview</span>
            <button
              type="button"
              onClick={() => {
                setDevPreview(false);
                window.location.href = path;
              }}
              className="underline underline-offset-2"
            >
              Live API
            </button>
          </div>
        )}
      </div>
    </div>
  );

  const sidebarWidth = collapsed ? "60px" : "236px";
  const gridTemplate = panel ? `${sidebarWidth} minmax(0,1fr) 420px` : `${sidebarWidth} minmax(0,1fr)`;

  return (
    <PanelContext.Provider value={ctx}>
      <div
        data-rail={collapsed ? "icons" : "open"}
        className="app-theme min-h-svh w-full bg-bg text-ink"
      >
        <style>{`
          @media (min-width: 768px) {
            .norinote-shell-grid {
              display: grid;
              grid-template-columns: ${gridTemplate};
              transition: grid-template-columns 160ms cubic-bezier(0.2, 0.8, 0.2, 1);
            }
          }
        `}</style>
        <div className="norinote-shell-grid min-h-svh w-full">
          {/* Desktop / Tablet Collapsible Sidebar (NO top bar!) */}
          <aside
            aria-label="Workspace navigation"
            className="sticky top-0 z-[30] hidden h-svh border-r border-line bg-surface px-2.5 py-2.5 tablet:block"
          >
            {renderSidebarContent(collapsed)}
          </aside>

          {/* Mobile Compact Header + Slide-Over Collapsible Drawer */}
          <div className="sticky top-0 z-[30] flex h-12 items-center justify-between border-b border-line bg-surface px-3 tablet:hidden">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open navigation menu"
                className="grid size-8 place-items-center rounded-[7px] text-ink hover:bg-tint"
              >
                <MenuIcon size={18} />
              </button>
              <Link href="/overview" className="flex items-center gap-2 no-underline">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/icon-32.png" alt="" width={20} height={20} className="size-5 rounded-[5px]" />
                <span className="text-[14px] font-semibold tracking-[-0.02em] text-ink">Nori</span>
              </Link>
            </div>
            {needsCount > 0 && (
              <Link href="/applications?show=needs-you" className="ml-auto mr-2 rounded-full bg-peach-tint px-2 py-1 text-[12px] font-semibold text-needs no-underline">
                Applications · {needsCount}
              </Link>
            )}
            <Link
              href="/nori"
              className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 font-mono text-[12px] font-medium text-ink no-underline"
            >
              <span className={`size-1.5 rounded-full ${paused ? "bg-warning" : "bg-info"}`} />
              {usedToday}/{dailyCap}
            </Link>
          </div>

          {mobileOpen && (
            <div className="fixed inset-0 z-[70] flex tablet:hidden">
              <div
                className="fixed inset-0 bg-ink/30 backdrop-blur-[1px]"
                onClick={() => setMobileOpen(false)}
                aria-hidden="true"
              />
              <aside
                aria-label="Mobile navigation"
                className="relative z-[71] flex h-full w-[264px] max-w-[82vw] flex-col border-r border-line bg-surface px-3 py-3 shadow-e2"
              >
                {renderSidebarContent(false, true)}
              </aside>
            </div>
          )}

          {/* Main Workspace Area */}
          <div className="flex min-h-svh min-w-0 flex-col bg-bg">
            {unverified && gate === "in" && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-warning-tint px-4 py-2 text-[13px] text-ink tablet:px-6"
              >
                <span>
                  <strong className="font-semibold">Confirm your email</strong> so Nori can send applications. Link sent to{" "}
                  <span className="font-mono">{me.data?.user.email}</span>.
                </span>
                <button
                  type="button"
                  className="font-semibold text-ink underline underline-offset-2 hover:text-info"
                  onClick={async () => {
                    const r = await api.resendVerification();
                    setResent(r.ok ? "Sent. Check your inbox." : r.error);
                  }}
                >
                  {resent ?? "Resend email"}
                </button>
              </div>
            )}
            {gate === "in" ? (
              children
            ) : (
              <div className="flex flex-1 items-center justify-center p-8 text-[13px] text-ink-2">
                Opening workspace…
              </div>
            )}
          </div>

          {panel && <LivePanel />}
        </div>
      </div>
    </PanelContext.Provider>
  );
}
