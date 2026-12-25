"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { API_URL, api } from "@/lib/api";
import { changedCount } from "@/lib/resume-changes";
import { useScrollMemory } from "@/lib/scroll-memory";
import { usePolling } from "@/lib/use-polling";
import { ago, count } from "@/lib/words";
import { ChevronRightIcon, DownloadIcon } from "../Icons";
import { Tabs, Tile } from "../ui/Bits";
import { ButtonLink } from "../ui/Button";
import { Page } from "../ui/Page";
import { Empty, ErrorState, Loading, Skeleton } from "../ui/States";
import { Answers } from "./Answers";
import { Editor } from "./Editor";
import { YourResume } from "./YourResume";

/* /resume: the resume Nori works from, the ones it made for jobs, the answers it remembers, and one to write here. */

const TABS = ["resume", "made", "answers", "write"] as const;
type Tab = (typeof TABS)[number];

export function ResumePage() {
  const params = useSearchParams();
  const tab = TABS.find((t) => t === params.get("tab")) ?? "resume";
  const me = usePolling("me", api.me, 300_000);
  const applications = usePolling("applications", api.applications, 60_000);
  const answers = usePolling("answers", api.answers, 60_000);
  const made = applications.data?.filter((r) => r.resume).sort((a, b) => (b.resume?.createdAt ?? "").localeCompare(a.resume?.createdAt ?? "")) ?? null;
  return (
    <Page title="Resume">
      <Tabs<Tab>
        label="Resume"
        tabs={[
          { id: "resume", label: "Your resume" },
          { id: "made", label: "Made for jobs", count: made?.length || null },
          { id: "answers", label: "Saved answers", count: answers.data?.length || null },
          { id: "write", label: "Write one here" },
        ]}
        current={tab}
        onChange={(t) => history.replaceState(null, "", t === "resume" ? "/resume" : `/resume?tab=${t}`)}
      />
      {tab === "resume" ? (
        <YourResume />
      ) : tab === "answers" ? (
        <Answers answers={answers} />
      ) : tab === "write" ? (
        me.data ? <Editor key={me.data.user.email} me={me.data} /> : me.error ? <ErrorState what="your resume" error={me.error} retry={me.refresh} /> : <Skeleton className="h-[60dvh] w-full rounded-card" />
      ) : (
        <Made list={made} error={applications.error} retry={applications.refresh} />
      )}
    </Page>
  );
}

function Made({ list, error, retry }: { list: { application: { id: string }; job: { title: string; companyName: string; companyLogoUrl?: string | null }; resume?: { id?: string; pages?: number | null; createdAt?: string | null; changes?: Parameters<typeof changedCount>[0] | null } | null }[] | null; error: string | null; retry: () => unknown }) {
  useScrollMemory(!!list);
  if (!list)
    return error ? (
      <ErrorState what="these resumes" error={error} retry={retry} />
    ) : (
      <div className="flex flex-col gap-3">
        <Loading what="the resumes" />
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-18 w-full rounded-row" />
        ))}
      </div>
    );
  if (!list.length)
    return (
      <Empty nori="read" title="None yet" action={<ButtonLink look="main" href="/jobs">See your Best Picks</ButtonLink>}>
        For each job you pick, Nori makes a copy of your resume that fits it. They are all kept here.
      </Empty>
    );
  return (
    <ul className="divide-y divide-line">
      {list.map(({ application, job, resume }) => (
        <li key={application.id} className="flex items-center gap-2 py-1.5">
          <Link href={`/applications/${application.id}#resume`} prefetch={false} className="flex min-h-16 min-w-0 flex-1 items-center gap-3.5 rounded-row px-2 py-2 text-ink no-underline hover:bg-soft">
            <Tile name={job.companyName} url={job.companyLogoUrl} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-md font-semibold">{job.title}</span>
              <span className="block truncate text-sm text-ink-2">
                {[job.companyName, ago(resume?.createdAt), changedCount(resume?.changes ?? []) || "all in your own words", resume?.pages ? count(resume.pages, "page") : null].filter(Boolean).join(" · ")}
              </span>
            </span>
            <ChevronRightIcon size={20} className="flex-none text-ink-2 max-tablet:hidden" />
          </Link>
          {resume?.id && (
            <a href={`${API_URL}/api/resumes/${encodeURIComponent(resume.id)}.pdf?download=1`} download aria-label={`Download the resume for ${job.title} at ${job.companyName}`} title="Download" className="grid size-11 flex-none place-items-center rounded-input text-ink-2 hover:bg-soft hover:text-ink">
              <DownloadIcon size={20} />
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}
