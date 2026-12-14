"use client";

import Link from "next/link";
import { useState } from "react";

type PocketMode = "hunt" | "feed" | "pet";

const WAVE_BARS = Array.from({ length: 120 }, (_, i) => {
  const h = Math.round(
    18 +
      42 * Math.abs(Math.sin(i * 0.27) * Math.cos(i * 0.09)) +
      24 * Math.abs(Math.sin(i * 0.61 + 1.3)),
  );
  const gap = (i * 17) % 5 === 0;
  return { i, h, gap };
});

function DataWave({ flip = false }: { flip?: boolean }) {
  return (
    <div aria-hidden="true" className="w-full overflow-hidden select-none">
      <svg
        viewBox="0 0 1200 88"
        preserveAspectRatio="none"
        className={`block h-[64px] w-full tablet:h-[84px] ${flip ? "scale-y-[-1]" : ""}`}
      >
        {WAVE_BARS.map(({ i, h, gap }) => {
          const x = i * 10 + 3;
          const y = 88 - h;
          return (
            <g key={i} fill="#181816">
              <rect x={x} y={y} width={2.2} height={gap ? Math.max(8, h * 0.45) : h} opacity={0.72} />
              {gap && <rect x={x} y={y + h * 0.58} width={2.2} height={Math.max(4, h * 0.34)} opacity={0.35} />}
              <rect x={x} y={Math.max(2, y - 7)} width={2.2} height={3} opacity={0.28} />
            </g>
          );
        })}
      </svg>
    </div>
  );
}

const DARK_STEPS = [
  {
    num: "01",
    title: "Pre-apply liveness check",
    desc: "Before spending a single token, Nori verifies the employer's ATS URL is still live and skips 404s, closed roles, and ghost reposts.",
    badge: "HTTP 200 · LIVE",
    url: "boards.greenhouse.io/stripe/jobs/6291840",
    lines: [
      { label: "Liveness probe", value: "Active · posted 14m ago", tone: "text-emerald-400" },
      { label: "Ghost shield", value: "0 reposts in 60d · clean", tone: "text-neutral-300" },
      { label: "Triage verdict", value: "APPLY · 92% match ($195k–$230k)", tone: "text-sky-400" },
    ],
  },
  {
    num: "02",
    title: "Fact-checked 1-page LaTeX ATS PDF",
    desc: "Nori reorders bullets from your Career Graph to match the posting's exact requirements—then runs a hard fact-check gate that blocks any unbacked number or claim.",
    badge: "FACT-CHECK PASSED",
    url: "nori://tailor/stripe-backend-engineer.pdf",
    lines: [
      { label: "Source check", value: "14/14 bullets verified against Career Graph", tone: "text-emerald-400" },
      { label: "Hallucinations", value: "0 unbacked metrics · 0 invented tools", tone: "text-emerald-400" },
      { label: "Output", value: "1-page Workday/ATS LaTeX PDF ready", tone: "text-neutral-200" },
    ],
  },
  {
    num: "03",
    title: "Direct submit & inbox tracking",
    desc: "Approving lets Nori fill the ATS form, upload your tailored PDF, and track recruiter replies, interviews, and 7d/14d follow-ups automatically.",
    badge: "SUBMITTED IN 18S",
    url: "nori://apply/confirmation-receipt",
    lines: [
      { label: "ATS form", value: "Greenhouse fields filled · PDF attached", tone: "text-emerald-400" },
      { label: "Confirmation", value: "Receipt email captured in Nori Inbox", tone: "text-sky-400" },
      { label: "Follow-up", value: "7-day check-in armed if silent", tone: "text-neutral-300" },
    ],
  },
] as const;

const FAQS = [
  {
    q: "01. Will Nori ever invent experience or fake numbers on my resume?",
    a: "Never. Every tailored resume passes a hard pre-PDF fact-check gate that verifies every metric, tool, title, and proper noun against your Career Graph. Any unbacked line is automatically reverted or dropped before the PDF is rendered.",
  },
  {
    q: "02. Which job boards and ATS platforms does Norinote pull from?",
    a: "Norinote connects directly to real employer boards—Greenhouse, Lever, Ashby, Workday, Rippling, SmartRecruiters, and more—polling fast-lane JSON boards every 10–15 minutes so you apply in the first-mover window.",
  },
  {
    q: "03. Can I review applications before Nori submits them?",
    a: "Yes. You control the autonomy dial: review and approve every tailored PDF and answer before submission, or let Nori auto-apply within your daily cap and pause anytime with one click.",
  },
  {
    q: "04. How does the Career Graph work?",
    a: "Upload your resume once and Nori extracts your roles, projects, skills, and verified metrics into an interactive Obsidian-style Career Graph. Every match score, tailored bullet, and STAR interview story traces back to those nodes.",
  },
  {
    q: "05. How does Norinote handle ghost jobs and dead postings?",
    a: "We track 60-day repost churn per company, auto-close queued applications when roles vanish from ATS boards, and run a live pre-tailor HTTP check so you never waste time on dead listings.",
  },
  {
    q: "06. Is Norinote free to start?",
    a: "Yes—you can sign up, build your Career Graph, browse live ATS matches with triage verdicts and salary benchmarks, and test Nori before upgrading.",
  },
];

export function LandingPage() {
  const [pocketMode, setPocketMode] = useState<PocketMode>("hunt");
  const [petCount, setPetCount] = useState(0);
  const [darkStep, setDarkStep] = useState(0);

  const triggerPocket = (mode: PocketMode) => {
    setPocketMode(mode);
    if (mode === "pet") setPetCount((n) => n + 1);
    const cue = mode === "hunt" ? "searching" : mode === "feed" ? "prepared" : "interview";
    const say =
      mode === "hunt"
        ? "Scanning Greenhouse & Ashby... found 3 strong matches!"
        : mode === "feed"
          ? "Career Graph verified. 0 unbacked numbers."
          : "Happy Nori! Ready to land your next interview.";
    window.dispatchEvent(new CustomEvent("norinote:pocket-action", { detail: { cue, say } }));
  };

  const activeDark = DARK_STEPS[darkStep]!;

  return (
    <div className="min-h-screen bg-[#F7F7F5] text-[#111110] selection:bg-[#111110] selection:text-white">
      {/* 1. FLOATING EDITORIAL NAV */}
      <header className="sticky top-0 z-40 border-b border-[#E6E5E0]/90 bg-[#F7F7F5]/88 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-[1160px] items-center justify-between px-5 tablet:px-8">
          <Link href="/" className="flex items-center gap-2.5 text-[14px] font-semibold tracking-[-0.02em] text-[#111110]">
            <span className="grid size-7 place-items-center rounded-[7px] bg-[#111110] font-mono text-[12px] font-bold !text-[#ffffff]">
              N
            </span>
            <span>Norinote</span>
          </Link>

          <nav aria-label="Primary" className="hidden items-center gap-7 text-[12px] font-medium tracking-[0.02em] text-[#555550] tablet:flex">
            <a href="#how-it-works" className="transition-colors hover:text-[#111110]">HOW IT WORKS</a>
            <a href="#capabilities" className="transition-colors hover:text-[#111110]">CAPABILITIES</a>
            <a href="#watch-nori" className="transition-colors hover:text-[#111110]">WATCH NORI</a>
            <a href="#faq" className="transition-colors hover:text-[#111110]">FAQ</a>
          </nav>

          <div className="flex items-center gap-2.5">
            <Link
              href="/signin"
              className="rounded-full px-3 py-1.5 text-[12px] font-medium text-[#555550] transition-colors hover:text-[#111110]"
            >
              Sign in
            </Link>
            <Link
              href="/signup"
              className="inline-flex items-center gap-1.5 rounded-full bg-[#111110] px-4 py-1.5 text-[12px] font-medium !text-[#ffffff] transition-transform hover:scale-[1.02] hover:bg-[#262624]"
            >
              Get Started <span aria-hidden="true">→</span>
            </Link>
          </div>
        </div>
      </header>

      <main id="main">
        {/* 2. HERO SECTION (Ref 1 Editorial Serif + Ref 2 Atmospheric App Frame + Interactive Pocket Tamagotchi HUD) */}
        <section className="relative overflow-hidden pt-12 pb-6 tablet:pt-16">
          <div className="mx-auto max-w-[1160px] px-5 tablet:px-8">
            {/* Micro Eyebrow Pill */}
            <div className="flex justify-center">
              <div className="inline-flex items-center gap-2 rounded-full border border-[#E2E1DC] bg-[#ffffff] px-3.5 py-1 text-[11px] font-medium text-[#555550] shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
                <span className="size-1.5 rounded-full bg-[#10b981]" />
                <span>Your pocket job agent</span>
                <span className="text-[#C4C3BC]">·</span>
                <span className="font-mono text-[#111110]">10-min ATS fast lane</span>
              </div>
            </div>

            {/* Editorial Serif Two-Tone Headline */}
            <h1 className="mx-auto mt-6 max-w-[780px] text-center font-[family-name:var(--font-geist-serif-triangle)] text-[42px] leading-[1.04] font-normal tracking-[-0.035em] text-[#111110] tablet:text-[64px]">
              Stop applying to jobs.
              <br />
              <span className="text-[#8A8A84]">Let Nori run your search.</span>
            </h1>

            <p className="mx-auto mt-5 max-w-[540px] text-center text-[15px] leading-[1.6] text-[#5E5E58] tablet:text-[16px]">
              Raise a tiny AI job agent once. Nori polls real company ATS boards every 10 minutes,
              tailors fact-checked 1-page resumes, and submits applications while you prep for interviews.
            </p>

            {/* Primary CTAs */}
            <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/signup"
                className="inline-flex h-10 items-center gap-2 rounded-full bg-[#111110] px-6 text-[13px] font-medium !text-[#ffffff] shadow-[0_6px_18px_rgba(17,17,16,0.16)] transition-all hover:-translate-y-0.5 hover:bg-[#242422]"
              >
                Start free with Nori <span aria-hidden="true">→</span>
              </Link>
              <a
                href="#watch-nori"
                className="inline-flex h-10 items-center gap-2 rounded-full border border-[#DCDAD3] bg-[#ffffff] px-5 text-[13px] font-medium text-[#111110] transition-colors hover:border-[#B8B6AE]"
              >
                Watch Nori work
              </a>
            </div>

            {/* Warm Dawn / Golden Amber Atmospheric Frame (Ref 1 + Ref 2 signature visual!) */}
            <div
              className="relative mt-10 overflow-hidden rounded-[20px] border border-[#E2DFD6] p-4 shadow-[0_24px_60px_-20px_rgba(28,22,12,0.18)] tablet:p-7"
              style={{
                background:
                  "radial-gradient(110% 85% at 15% 15%, #F6E6CE 0%, #D9A76A 38%, #8F5C2C 74%, #2B1C10 100%)",
              }}
            >
              <div className="grid grid-cols-1 gap-4 laptop:grid-cols-12">
                {/* LEFT: Floating Crisp SaaS Workspace Preview (7 cols) */}
                <div className="flex flex-col justify-between rounded-[14px] border border-[#ffffff]/80 bg-[#ffffff] p-4 shadow-[0_14px_34px_rgba(0,0,0,0.18)] tablet:p-5 laptop:col-span-7">
                  <div>
                    <div className="flex items-center justify-between border-b border-[#EFEFE9] pb-3">
                      <div className="flex items-center gap-2">
                        <span className="size-2 rounded-full bg-[#10b981]" />
                        <span className="font-mono text-[11px] font-medium uppercase tracking-[0.06em] text-[#5E5E58]">
                          {pocketMode === "hunt"
                            ? "Live ATS Fast-Lane · 3 Fresh Matches"
                            : pocketMode === "feed"
                              ? "Hard Fact-Check Gate · Resume Tailor"
                              : "Nori Companion · Pipeline Health"}
                        </span>
                      </div>
                      <span className="rounded-full bg-[#F4F4F0] px-2 py-0.5 font-mono text-[10px] text-[#555550]">
                        {pocketMode === "hunt" ? "Updated 2m ago" : pocketMode === "feed" ? "0 Hallucinations" : `Petted ${petCount}×`}
                      </span>
                    </div>

                    {pocketMode === "hunt" && (
                      <div className="mt-3.5 space-y-2.5">
                        {[
                          { co: "Stripe", role: "Senior Backend Engineer", ats: "Greenhouse · 14m ago", pay: "$195k–$230k", fit: "92%", verdict: "Apply", tone: "bg-[#ecfdf5] text-[#047857]" },
                          { co: "Linear", role: "Product Systems Engineer", ats: "Ashby · 38m ago", pay: "$185k–$215k", fit: "89%", verdict: "Apply", tone: "bg-[#ecfdf5] text-[#047857]" },
                          { co: "Figma", role: "Infrastructure Engineer", ats: "Lever · 2h ago", pay: "$180k–$220k", fit: "74%", verdict: "Stretch", tone: "bg-[#F4F4F0] text-[#555550]" },
                        ].map((j) => (
                          <div key={j.co} className="flex items-center justify-between gap-3 rounded-[10px] border border-[#ECECE6] bg-[#FAFAF8] px-3.5 py-2.5">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="text-[13px] font-semibold text-[#111110]">{j.co}</span>
                                <span className="truncate text-[13px] text-[#555550]">{j.role}</span>
                              </div>
                              <p className="mt-0.5 font-mono text-[11px] text-[#7A7A73]">
                                {j.ats} · {j.pay}
                              </p>
                            </div>
                            <div className="flex flex-none items-center gap-2">
                              <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${j.tone}`}>
                                {j.verdict}
                              </span>
                              <span className="font-mono text-[12px] font-semibold text-[#111110]">{j.fit}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {pocketMode === "feed" && (
                      <div className="mt-3.5 space-y-2.5">
                        <div className="rounded-[10px] border border-[#a7f3d0] bg-[#ecfdf5]/60 p-3">
                          <div className="flex items-center justify-between">
                            <span className="font-mono text-[10px] font-semibold uppercase text-[#047857]">✓ Verified against Career Graph</span>
                            <span className="font-mono text-[10px] text-[#047857]">100% source-backed</span>
                          </div>
                          <p className="mt-1.5 text-[12.5px] leading-[1.5] text-[#111110]">
                            “Migrated the ingest pipeline to PostgreSQL and TypeScript, cutting p99 latency by 40% across 2M daily requests.”
                          </p>
                        </div>
                        <div className="rounded-[10px] border border-[#ECECE6] bg-[#FAFAF8] p-3">
                          <div className="flex items-center justify-between">
                            <span className="font-mono text-[10px] font-semibold uppercase text-[#7A7A73]">✕ Blocked by Fact-Check Gate</span>
                            <span className="font-mono text-[10px] text-[#7A7A73]">Auto-reverted</span>
                          </div>
                          <p className="mt-1.5 text-[12px] text-[#8A8A84] line-through">
                            “Saved $5M annually using Snowflake clusters.” (Not in source resume)
                          </p>
                        </div>
                      </div>
                    )}

                    {pocketMode === "pet" && (
                      <div className="mt-3.5 grid grid-cols-3 gap-2.5">
                        {[
                          { label: "Nori Mood", value: "Thriving", sub: "Ready to hunt" },
                          { label: "Ghost Shield", value: "100%", sub: "0 dead roles" },
                          { label: "Reply Lift", value: "+18 pts", sub: "85%+ fit band" },
                        ].map((s) => (
                          <div key={s.label} className="rounded-[10px] border border-[#ECECE6] bg-[#FAFAF8] p-3">
                            <p className="text-[11px] text-[#7A7A73]">{s.label}</p>
                            <p className="mt-1 font-mono text-[17px] font-semibold text-[#111110]">{s.value}</p>
                            <p className="mt-0.5 text-[11px] text-[#5E5E58]">{s.sub}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-[#EFEFE9] pt-3 text-[11px] text-[#7A7A73]">
                    <span>Try clicking the Tamagotchi buttons on the right →</span>
                    <span className="font-mono text-[#111110]">Direct ATS · Zero aggregators</span>
                  </div>
                </div>

                {/* RIGHT: Interactive Pocket Tamagotchi HUD (5 cols) */}
                <div className="flex flex-col justify-between rounded-[16px] border border-white/70 bg-[#F4F2EC]/95 p-4 shadow-[0_14px_34px_rgba(0,0,0,0.2)] backdrop-blur-sm tablet:p-5 laptop:col-span-5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] font-semibold tracking-[0.12em] uppercase text-[#6B6960]">
                      NORI POCKET · MODEL 01
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-mono text-[10px] text-[#047857]">
                      <span className="size-1.5 rounded-full bg-[#10b981]" />
                      ONLINE
                    </span>
                  </div>

                  {/* Brushed LCD Screen where real @norinote/nori-pet sits! */}
                  <div
                    className="relative mt-3 flex h-[156px] flex-col items-center justify-end overflow-hidden rounded-[12px] border-2 border-[#D6D3C8] bg-[#E8ECE0] px-3 pb-3 shadow-[inset_0_2px_10px_rgba(0,0,0,0.08)]"
                    style={{
                      backgroundImage:
                        "radial-gradient(rgba(17,17,16,0.07) 1px, transparent 1px)",
                      backgroundSize: "10px 10px",
                    }}
                  >
                    <div className="absolute top-2.5 right-3 left-3 flex items-center justify-between font-mono text-[10px] text-[#4C5446]">
                      <span>
                        {pocketMode === "hunt" ? "MODE: HUNT" : pocketMode === "feed" ? "MODE: VERIFY" : "MODE: HAPPY"}
                      </span>
                      <span>ENERGY 100%</span>
                    </div>

                    {/* Real Nori sprite seat — NoriStage automatically hops Nori right into this LCD screen! */}
                    <div
                      data-nori-seat="hero"
                      className="relative z-10 flex h-[64px] w-[140px] translate-y-[28px] items-end justify-center"
                    />

                    <div className="h-[2px] w-full rounded-full bg-[#4C5446]/20" />
                  </div>

                  {/* 3 Tactile Tamagotchi Hardware Buttons */}
                  <div className="mt-3.5 grid grid-cols-3 gap-2">
                    {[
                      { id: "hunt" as const, label: "Hunt Jobs", key: "A" },
                      { id: "feed" as const, label: "Feed Resume", key: "B" },
                      { id: "pet" as const, label: "Pet Nori", key: "C" },
                    ].map((btn) => {
                      const active = pocketMode === btn.id;
                      return (
                        <button
                          key={btn.id}
                          type="button"
                          onClick={() => triggerPocket(btn.id)}
                          className={`flex flex-col items-center justify-center rounded-[10px] border px-2 py-2 text-center transition-all ${
                            active
                              ? "border-[#111110] bg-[#111110] !text-[#ffffff] shadow-sm"
                              : "border-[#D8D6CC] bg-[#ffffff] text-[#111110] hover:border-[#ABA99E]"
                          }`}
                        >
                          <span className={`font-mono text-[9px] ${active ? "!text-[#ffffff]/70" : "text-[#8A8A84]"}`}>
                            [{btn.key}]
                          </span>
                          <span className={`mt-0.5 text-[11px] font-medium ${active ? "!text-[#ffffff]" : "text-[#111110]"}`}>{btn.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Signature Generative Vertical-Bar Data Wave (Ref 1) */}
          <div className="mt-10">
            <DataWave />
          </div>
        </section>

        {/* 3. DIRECT ATS TRUST STRIP (Ref 1 monochrome hairline band) */}
        <section className="border-y border-[#E6E5E0] bg-[#FAFAF8] py-7">
          <div className="mx-auto max-w-[1160px] px-5 tablet:px-8">
            <p className="text-center font-mono text-[11px] tracking-[0.12em] uppercase text-[#7A7A73]">
              Directly connected to real employer ATS boards — zero repost aggregators
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-x-10 gap-y-3 text-[15px] font-semibold tracking-[-0.02em] text-[#8A8A84]">
              {["Greenhouse", "Lever", "Ashby", "Workday", "Rippling", "SmartRecruiters"].map((ats) => (
                <span key={ats} className="transition-colors hover:text-[#111110]">
                  {ats}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* 4. EDITORIAL MANIFESTO + 3 NUMBERED STEPS (Ref 2) */}
        <section id="how-it-works" className="py-20 tablet:py-24">
          <div className="mx-auto max-w-[1160px] px-5 tablet:px-8">
            <div className="flex items-start justify-between gap-6">
              <p className="max-w-[820px] text-[24px] leading-[1.35] font-medium tracking-[-0.025em] text-[#111110] tablet:text-[32px]">
                We believe job hunting shouldn&apos;t be a second full-time job,{" "}
                <span className="text-[#8A8A84]">
                  so we built a pocket agent you raise once—it maps your Career Graph, verifies every resume bullet,
                  and applies to fresh roles while you prepare for interviews.
                </span>
              </p>
              <div data-nori-seat="noboard" className="hidden h-20 w-24 flex-none laptop:block" />
            </div>

            <div className="mt-12 grid grid-cols-1 gap-4 tablet:grid-cols-3">
              {[
                {
                  num: "1",
                  title: "Feed your Career Graph",
                  body: "Drop in your resume once. Nori parses your roles, metrics, and projects into an Obsidian-style graph—your single source of truth.",
                },
                {
                  num: "2",
                  title: "Nori hunts & fact-checks",
                  body: "Every 10–15 minutes Nori scans real ATS boards, triages Apply / Stretch / Skip, and tailors a 1-page LaTeX PDF with zero fake claims.",
                },
                {
                  num: "3",
                  title: "Approve or auto-apply",
                  body: "Submit in one click or let Nori fill forms within your daily cap. Replies, interviews, and 7d/14d follow-ups sync straight to your tracker.",
                },
              ].map((step) => (
                <div
                  key={step.num}
                  className="rounded-[14px] border border-[#E6E5E0] bg-[#ffffff] p-6 transition-colors hover:border-[#C8C6BE]"
                >
                  <span className="grid size-7 place-items-center rounded-[7px] bg-[#111110] font-mono text-[12px] font-semibold !text-[#ffffff]">
                    {step.num}
                  </span>
                  <h2 className="mt-5 text-[16px] font-semibold tracking-[-0.015em] text-[#111110]">{step.title}</h2>
                  <p className="mt-2 text-[13.5px] leading-[1.6] text-[#5E5E58]">{step.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 5. BENTO CAPABILITIES GRID (Ref 1 dotted-grid cards + green dots) */}
        <section id="capabilities" className="border-t border-[#E6E5E0] py-20 tablet:py-24">
          <div className="mx-auto max-w-[1160px] px-5 tablet:px-8">
            <div className="flex flex-col items-center text-center">
              <span className="inline-flex items-center gap-2 rounded-full border border-[#E2E1DC] bg-[#ffffff] px-3 py-1 font-mono text-[11px] text-[#555550]">
                What Nori builds for you
              </span>
              <h2 className="mt-4 max-w-[640px] font-[family-name:var(--font-geist-serif-triangle)] text-[34px] leading-[1.08] font-normal tracking-[-0.03em] text-[#111110] tablet:text-[46px]">
                Give every repetitive part of job hunting a way to run itself.
              </h2>
              <div data-nori-seat="tailored" className="mt-2 h-16 w-24" />
            </div>

            <div className="mt-8 grid grid-cols-1 gap-4 tablet:grid-cols-2 laptop:grid-cols-3">
              {[
                {
                  eyebrow: "FAST LANE",
                  title: "10-minute ATS polling",
                  desc: "Lightweight JSON boards poll every 10–15 minutes with a 6-hour first-mover boost so you land at the top of the recruiter queue.",
                  preview: "Greenhouse · 10m  ·  Ashby · 15m  ·  Lever · 15m",
                },
                {
                  eyebrow: "FACT-CHECK GATE",
                  title: "Zero hallucinated bullets",
                  desc: "Every tailored PDF is verified against your Career Graph before rendering. Unbacked numbers, tools, or titles are auto-reverted.",
                  preview: "14/14 bullets verified · 0 invented metrics",
                },
                {
                  eyebrow: "INSTANT TRIAGE",
                  title: "Apply / Stretch / Skip",
                  desc: "Zero-LLM triage verdicts with 1-line reasons right on job cards, plus JD-wording vs. estimate provenance caps.",
                  preview: "APPLY · 91% fit · Posted today",
                },
                {
                  eyebrow: "CAREER GRAPH",
                  title: "Obsidian-style skill graph",
                  desc: "60fps force-directed graph of your roles, projects, and skills—powering both resume tailoring and STAR interview stories.",
                  preview: "Roles ↔ Projects ↔ Skills ↔ STAR Stories",
                },
                {
                  eyebrow: "SALARY DATA",
                  title: "p25 / Median / p90 benchmarks",
                  desc: "Live USD salary percentiles, sample size, and % disclosing right on your job feed, plus salary-gap analytics vs. your target.",
                  preview: "p25 $165k · Median $195k · p90 $235k",
                },
                {
                  eyebrow: "GHOST SHIELD",
                  title: "Dead-role & repost detector",
                  desc: "Flags 60-day repost churn, runs pre-apply liveness checks, and auto-closes queued applications when a posting disappears.",
                  preview: "3× reposted → Flagged · HTTP 404 → Skipped",
                },
              ].map((card) => (
                <article
                  key={card.title}
                  className="flex flex-col justify-between rounded-[14px] border border-[#E6E5E0] bg-[#ffffff] p-5 transition-all hover:border-[#C8C6BE]"
                >
                  <div
                    className="relative mb-5 flex h-[116px] flex-col justify-between rounded-[10px] border border-[#EFEFE9] bg-[#FAFAF8] p-3.5"
                    style={{
                      backgroundImage: "radial-gradient(#D8D7D0 1px, transparent 1px)",
                      backgroundSize: "14px 14px",
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[10px] font-semibold tracking-[0.08em] text-[#7A7A73]">
                        {card.eyebrow}
                      </span>
                      <span className="size-2 rounded-full bg-[#10b981]" />
                    </div>
                    <div className="rounded-[8px] border border-[#E6E5E0] bg-[#ffffff] px-3 py-2 font-mono text-[11px] text-[#111110] shadow-[0_2px_6px_rgba(0,0,0,0.03)]">
                      {card.preview}
                    </div>
                  </div>
                  <div>
                    <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-[#111110]">{card.title}</h3>
                    <p className="mt-1.5 text-[13px] leading-[1.55] text-[#5E5E58]">{card.desc}</p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* 6. HIGH-CONTRAST DARK BAND ("Watch Nori Apply Live", Ref 2) */}
        <section id="watch-nori" className="bg-[#111110] py-20 text-[#ffffff] tablet:py-24">
          <div className="mx-auto max-w-[1160px] px-5 tablet:px-8">
            <div className="flex flex-col items-center text-center">
              <span className="rounded-full border border-[#ffffff]/15 bg-[#ffffff]/5 px-3 py-1 font-mono text-[11px] tracking-[0.08em] uppercase text-[#d4d4ce]">
                Live execution engine
              </span>
              <h2 className="mt-4 font-[family-name:var(--font-geist-serif-triangle)] text-[34px] leading-[1.08] font-normal tracking-[-0.03em] text-[#ffffff] tablet:text-[48px]">
                Everything your job search needs,
                <br />
                <span className="text-[#8a8a84]">from fresh posting to interview.</span>
              </h2>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-6 laptop:grid-cols-12">
              {/* Interactive Step Selector */}
              <div className="flex flex-col justify-between gap-3 laptop:col-span-5">
                {DARK_STEPS.map((s, idx) => {
                  const active = idx === darkStep;
                  return (
                    <button
                      key={s.num}
                      type="button"
                      onClick={() => setDarkStep(idx)}
                      className={`rounded-[12px] border p-4 text-left transition-all ${
                        active
                          ? "border-[#ffffff]/25 bg-[#1f1f1c]"
                          : "border-[#2a2a26] bg-transparent hover:border-[#44443e]"
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <span className={`font-mono text-[11px] ${active ? "text-[#34d399]" : "text-[#787872]"}`}>
                          {s.num}
                        </span>
                        <span className="text-[14px] font-semibold text-[#ffffff]">{s.title}</span>
                      </div>
                      <p className="mt-1.5 text-[13px] leading-[1.55] text-[#a6a69e]">{s.desc}</p>
                    </button>
                  );
                })}
              </div>

              {/* Dark Browser Preview Window */}
              <div className="flex flex-col justify-between rounded-[14px] border border-[#2d2d29] bg-[#1A1A18] p-5 laptop:col-span-7">
                <div>
                  <div className="flex items-center justify-between border-b border-[#2d2d29] pb-3.5">
                    <div className="flex items-center gap-2">
                      <span className="size-2.5 rounded-full bg-[#3a3a35]" />
                      <span className="size-2.5 rounded-full bg-[#3a3a35]" />
                      <span className="size-2.5 rounded-full bg-[#3a3a35]" />
                      <span className="ml-2 rounded-[6px] bg-[#111110] px-2.5 py-1 font-mono text-[11px] text-[#a6a69e]">
                        {activeDark.url}
                      </span>
                    </div>
                    <span className="rounded-full bg-[#064e3b] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#34d399]">
                      {activeDark.badge}
                    </span>
                  </div>

                  <div className="mt-5 space-y-3">
                    {activeDark.lines.map((line) => (
                      <div key={line.label} className="flex items-center justify-between rounded-[10px] border border-[#2a2a26] bg-[#131311] px-4 py-3">
                        <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-[#8a8a84]">
                          {line.label}
                        </span>
                        <span className="font-mono text-[12px] font-medium text-[#e8e8e2]">
                          {line.value}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="mt-6 flex items-end justify-between border-t border-[#2d2d29] pt-4">
                  <div className="text-[12px] text-[#8a8a84]">
                    Nori runs in an isolated Playwright session—watch live or step in anytime.
                  </div>
                  <div data-nori-seat="replay" className="h-14 w-20 flex-none" />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 7. PROOF & GUARANTEES GRID (Ref 1 — 6 crisp metric cards) */}
        <section className="py-20 tablet:py-24">
          <div className="mx-auto max-w-[1160px] px-5 tablet:px-8">
            <div className="text-center">
              <p className="font-mono text-[11px] tracking-[0.12em] uppercase text-[#7A7A73]">
                Built for serious job searches
              </p>
              <h2 className="mt-3 font-[family-name:var(--font-geist-serif-triangle)] text-[32px] leading-[1.1] font-normal tracking-[-0.03em] text-[#111110] tablet:text-[42px]">
                Strict guardrails, real telemetry.
              </h2>
            </div>

            <div className="mt-10 grid grid-cols-1 gap-4 tablet:grid-cols-2 laptop:grid-cols-3">
              {[
                { metric: "0%", label: "Fabricated claims", desc: "Hard fact-check gate reverts any bullet with numbers or skills absent from your Career Graph." },
                { metric: "10 min", label: "Fast-lane ATS polling", desc: "Greenhouse, Ashby, and Lever boards refresh continuously for first-mover advantage." },
                { metric: "100%", label: "Source-labeled fit scores", desc: "Every requirement is tagged JD wording, structure, or estimate—estimates can never reach top band." },
                { metric: "p25–p90", label: "Live salary benchmarks", desc: "Market compensation percentiles and disclosure rates computed straight from active US postings." },
                { metric: "7d / 14d", label: "Follow-up cadence", desc: "Automatic silent-application reminders with editable check-in drafts and red-flag employer alerts." },
                { metric: "1-Click", label: "Full human control", desc: "Review every PDF before submit, pause your daily cap, or take over any live browser session." },
              ].map((g) => (
                <div key={g.label} className="flex flex-col justify-between rounded-[14px] border border-[#E6E5E0] bg-[#ffffff] p-6">
                  <div>
                    <h3 className="text-[14px] font-semibold text-[#111110]">{g.label}</h3>
                    <p className="mt-2 text-[13px] leading-[1.55] text-[#5E5E58]">{g.desc}</p>
                  </div>
                  <p className="mt-6 font-mono text-[26px] font-semibold tracking-[-0.03em] text-[#111110]">
                    {g.metric}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 8. CLEAN ACCORDION FAQ (Ref 1) */}
        <section id="faq" className="border-t border-[#E6E5E0] py-20 tablet:py-24">
          <div className="mx-auto max-w-[1160px] px-5 tablet:px-8">
            <div className="grid grid-cols-1 gap-10 laptop:grid-cols-12">
              <div className="laptop:col-span-4">
                <p className="font-mono text-[11px] tracking-[0.12em] uppercase text-[#7A7A73]">Before you start</p>
                <h2 className="mt-2 font-[family-name:var(--font-geist-serif-triangle)] text-[34px] leading-[1.08] font-normal tracking-[-0.03em] text-[#111110]">
                  FAQ&apos;s
                </h2>
                <p className="mt-3 text-[13.5px] leading-[1.6] text-[#5E5E58]">
                  Answers to the questions candidates ask most before handing their search to Nori.
                </p>
                <div data-nori-seat="faq" className="mt-6 h-16 w-24" />
              </div>

              <div className="divide-y divide-[#E6E5E0] border-y border-[#E6E5E0] laptop:col-span-8">
                {FAQS.map((item) => (
                  <details key={item.q} className="group py-4">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[14px] font-medium text-[#111110]">
                      <span>{item.q}</span>
                      <span className="font-mono text-[16px] text-[#7A7A73] transition-transform group-open:rotate-45">+</span>
                    </summary>
                    <p className="mt-3 pr-8 text-[13.5px] leading-[1.65] text-[#5E5E58]">{item.a}</p>
                  </details>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 9. WARM ATMOSPHERIC FINAL CTA CARD (Ref 1) */}
        <section className="pb-16">
          <div className="mx-auto max-w-[1160px] px-5 tablet:px-8">
            <div
              className="relative overflow-hidden rounded-[20px] border border-[#E2DFD6] p-6 tablet:p-10"
              style={{
                background:
                  "radial-gradient(100% 100% at 20% 20%, #F4DFBE 0%, #C88C4B 48%, #3A220E 100%)",
              }}
            >
              <div className="mx-auto max-w-[740px] rounded-[14px] bg-[#ffffff] px-6 py-10 text-center shadow-[0_18px_40px_rgba(0,0,0,0.18)] tablet:px-12">
                <p className="font-mono text-[11px] tracking-[0.1em] uppercase text-[#7A7A73]">
                  Your pocket job agent is ready
                </p>
                <h2 className="mt-3 font-[family-name:var(--font-geist-serif-triangle)] text-[32px] leading-[1.08] font-normal tracking-[-0.03em] text-[#111110] tablet:text-[42px]">
                  Ready to hand off your job search to Nori?
                </h2>
                <p className="mx-auto mt-3 max-w-[460px] text-[14px] leading-[1.6] text-[#5E5E58]">
                  Upload your resume, meet Nori, and see your first fact-checked ATS matches in under two minutes.
                </p>
                <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                  <Link
                    href="/signup"
                    className="inline-flex h-10 items-center gap-2 rounded-full bg-[#111110] px-6 text-[13px] font-medium !text-[#ffffff] transition-transform hover:scale-[1.02]"
                  >
                    Get Started Free <span aria-hidden="true">→</span>
                  </Link>
                  <Link
                    href="/signin"
                    className="inline-flex h-10 items-center rounded-full border border-[#DCDAD3] px-5 text-[13px] font-medium text-[#111110] hover:border-[#B8B6AE]"
                  >
                    Sign in
                  </Link>
                </div>
                <div data-nori-seat="final" className="mx-auto mt-3 h-12 w-20" />
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* FOOTER + OVERSIZED WATERMARK + BOOKEND DATA WAVE (Ref 1 + Ref 2) */}
      <footer className="border-t border-[#E6E5E0] bg-[#FAFAF8] pt-12">
        <div className="mx-auto max-w-[1160px] px-5 tablet:px-8">
          <div className="flex flex-col justify-between gap-8 tablet:flex-row">
            <div className="max-w-[300px]">
              <div className="flex items-center gap-2.5 text-[14px] font-semibold text-[#111110]">
                <span className="grid size-7 place-items-center rounded-[7px] bg-[#111110] font-mono text-[12px] font-bold !text-[#ffffff]">
                  N
                </span>
                <span>Norinote</span>
              </div>
              <p className="mt-3 text-[13px] leading-[1.6] text-[#5E5E58]">
                Direct ATS matching, fact-checked resume tailoring, and a tiny pocket agent that runs your job search.
              </p>
            </div>

            <div className="flex gap-14 text-[13px]">
              <div>
                <p className="font-mono text-[10px] font-semibold tracking-[0.1em] uppercase text-[#8A8A84]">Product</p>
                <ul className="mt-3 space-y-2 text-[#555550]">
                  <li><a href="#how-it-works" className="hover:text-[#111110]">How it works</a></li>
                  <li><a href="#capabilities" className="hover:text-[#111110]">Capabilities</a></li>
                  <li><a href="#watch-nori" className="hover:text-[#111110]">Watch Nori</a></li>
                  <li><Link href="/signup" className="hover:text-[#111110]">Get Started</Link></li>
                </ul>
              </div>
              <div>
                <p className="font-mono text-[10px] font-semibold tracking-[0.1em] uppercase text-[#8A8A84]">Legal</p>
                <ul className="mt-3 space-y-2 text-[#555550]">
                  <li><Link href="/privacy" className="hover:text-[#111110]">Privacy Policy</Link></li>
                  <li><Link href="/terms" className="hover:text-[#111110]">Terms of Service</Link></li>
                </ul>
              </div>
            </div>
          </div>

          {/* Oversized Watermark Wordmark (Ref 2) + Nori Napping Seat */}
          <div className="relative mt-10 flex flex-col items-center">
            <div data-nori-seat="footer" className="h-14 w-24" />
            <p
              aria-hidden="true"
              className="select-none text-center font-[family-name:var(--font-geist-serif-triangle)] text-[64px] leading-[0.88] tracking-[-0.04em] text-[#111110]/[0.07] tablet:text-[138px]"
            >
              NORINOTE
            </p>
          </div>
        </div>

        <div className="mt-4">
          <DataWave />
        </div>
      </footer>
    </div>
  );
}
