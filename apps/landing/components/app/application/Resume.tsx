"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useState } from "react";
import { API_URL, api, type ResumeContent, type ResumeView } from "@/lib/api";
import { sortChanges } from "@/lib/resume-changes";
import { count, listed } from "@/lib/words";
import { Tabs } from "../ui/Bits";
import { Button } from "../ui/Button";
import { Card } from "../ui/Page";
import { Note } from "../ui/States";

/** Asks for the resume (again) and looks for it until it is there. */
function MakeResume({ id, made, refresh, label, look }: { id: string; made?: string; refresh: () => Promise<unknown>; label: string; look?: "main" | "outline" }) {
  // The resume that was there when they asked; the new one has another id.
  const [asked, setAsked] = useState<{ before?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const waiting = asked !== null && asked.before === made;
  const look4 = useEffectEvent(refresh);
  useEffect(() => {
    if (!waiting) return;
    const every = setInterval(() => void look4(), 4000);
    const stop = setTimeout(() => {
      setAsked(null);
      setError("It is taking longer than usual. Look again in a few minutes.");
    }, 120_000);
    return () => {
      clearInterval(every);
      clearTimeout(stop);
    };
  }, [waiting]);
  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        look={look}
        busy={waiting}
        busyText="Making it…"
        onClick={async () => {
          setError(null);
          const r = await api.requestResume(id);
          if (r.ok) setAsked({ before: made });
          else setError(r.error);
        }}
      >
        {label}
      </Button>
      {waiting && <Note tone="plain">It shows up here when it is ready.</Note>}
      {error && <Note tone="error">{error}</Note>}
    </div>
  );
}

export function ResumeCard({ id, resume, canMake, working, sent, refresh }: { id: string; resume: ResumeView | null; /** Not while Nori is making one, and not after it was sent. */ canMake: boolean; working: boolean; sent: boolean; refresh: () => Promise<unknown> }) {
  const changes = sortChanges(resume?.changes ?? []);
  const [picked, setTab] = useState<"resume" | "changes" | null>(null);
  const tab = picked ?? (changes.reworded.length || !resume?.content ? "changes" : "resume");
  if (!resume)
    return (
      <Card title="Your resume for this job" id="resume">
        <div className="flex flex-col items-start gap-4">
          <p className="text-md text-ink-2">
            {working ? "Nori is making it now. It shows up here when it is ready." : sent ? "No resume was saved for this one." : "There is none yet. Nori can make one from your own words, for you to use on their site."}
          </p>
          {canMake && <MakeResume id={id} refresh={refresh} label="Make my resume" />}
        </div>
      </Card>
    );
  const pdf = resume.id ? `${API_URL}/api/resumes/${encodeURIComponent(resume.id)}.pdf` : null;
  const gaps = resume.gaps ?? [];
  return (
    <Card
      title={sent ? "The resume you sent" : "Your resume for this job"}
      id="resume"
      action={
        pdf && (
          <a href={`${pdf}?download=1`} download className="link text-sm">
            Download
          </a>
        )
      }
    >
      <Tabs
        label="Your resume"
        className="-mx-5 px-5 tablet:-mx-6 tablet:px-6"
        tabs={[
          { id: "resume", label: "Resume" },
          { id: "changes", label: "What changed", count: changes.reworded.length || null },
        ]}
        current={tab}
        onChange={setTab}
      />
      <div className="flex flex-col gap-5 pt-4">
        {tab === "resume" ? (
          <>
            {resume.content ? <Paper resume={resume.content} /> : <p className="text-md text-ink-2">Download it to read it.</p>}
            {pdf && (
              <a href={pdf} target="_blank" rel="noopener noreferrer" className="link self-start text-sm">
                Open the PDF
              </a>
            )}
          </>
        ) : (
          <Changes changes={changes} />
        )}
        {resume.aiUnavailable && <p className="rounded-row bg-soft px-4 py-3 text-sm text-ink-2">Nori could not reword it this time. These are your own words; it only picked the lines that fit this job.</p>}
        {gaps.length > 0 && (
          <div className="rounded-row bg-soft px-4 py-3 text-sm">
            <p className="font-semibold text-ink [overflow-wrap:anywhere]">They also ask for {gaps.length > 3 ? `${gaps.slice(0, 3).map((g) => g.requirement).join(", ")} and ${gaps.length - 3} more` : listed(gaps.map((g) => g.requirement))}</p>
            <p className="text-ink-2">
              Nori did not find {gaps.length === 1 ? "this" : "these"} on your resume, so it did not add {gaps.length === 1 ? "it" : "them"}. If you have {gaps.length === 1 ? "it" : "one"},{" "}
              <Link href="/graph" className="link">
                add it to your Career Graph
              </Link>
              .
            </p>
          </div>
        )}
        {canMake && <MakeResume id={id} made={resume.id} refresh={refresh} label="Make a new copy" />}
      </div>
    </Card>
  );
}

function Changes({ changes: { reworded, leftOff, thrownOut } }: { changes: ReturnType<typeof sortChanges> }) {
  return (
    <>
      {reworded.length ? (
        <ul className="-mt-4 divide-y divide-line">
          {reworded.map((c, i) => (
            <li key={i} className="py-4">
              <dl className="grid grid-cols-[3.75rem_minmax(0,1fr)] gap-x-1 gap-y-1 text-sm [overflow-wrap:anywhere]">
                <dt className="text-ink-2">Before</dt>
                <dd className="text-ink-2">{c.before || "Not there"}</dd>
                <dt className="font-semibold text-ink">Now</dt>
                <dd className="text-ink">{c.after}</dd>
                {c.reason && (
                  <>
                    <dt className="text-ink-2">Why</dt>
                    <dd className="text-ink-2">{c.reason}</dd>
                  </>
                )}
              </dl>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-md text-ink-2">Every line is in your own words. Nori only chose which ones to show, and in what order.</p>
      )}
      {leftOff.length > 0 && (
        <div className="text-sm">
          <h3 className="font-semibold text-ink">Left off to fit the page</h3>
          <ul className="mt-1 flex flex-col gap-1 text-ink-2">
            {leftOff.map((c, i) => (
              <li key={i} className="[overflow-wrap:anywhere]">
                {c.before}
              </li>
            ))}
          </ul>
        </div>
      )}
      {thrownOut > 0 && <p className="text-sm text-ink-2">Nori threw out {count(thrownOut, "line")} it had written, because your resume does not back {thrownOut === 1 ? "it" : "them"} up.</p>}
    </>
  );
}

const year = (d: string | null) => d?.match(/\d{4}/)?.[0] ?? null;
const span = (start: string | null, end: string | null) => (start || end ? `${year(start) ?? ""}${start ? " to " : ""}${end ? year(end) : "now"}` : null);

/** The resume as text, easy to read on any screen. The PDF has the real page. */
function Paper({ resume: r }: { resume: ResumeContent }) {
  const contact = Object.values(r.contact).filter((v): v is string => typeof v === "string" && !!v.trim());
  const heading = "border-b border-line pb-1 text-sm font-semibold text-ink";
  const line = (title: string, note: string | null) => (
    <p className="flex flex-wrap justify-between gap-x-4 text-sm">
      <span className="font-semibold text-ink [overflow-wrap:anywhere]">{title}</span>
      {note && <span className="text-ink-2 tabular-nums">{note}</span>}
    </p>
  );
  const bullets = (items: { id: string; text: string }[]) => (
    <ul className="mt-1 flex list-disc flex-col gap-1 pl-5 text-sm text-ink marker:text-ink-2">
      {items.map((b) => (
        <li key={b.id} className="[overflow-wrap:anywhere]">
          {b.text}
        </li>
      ))}
    </ul>
  );
  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="font-serif text-card text-ink">{r.name}</p>
        {contact.length > 0 && <p className="text-sm text-ink-2 [overflow-wrap:anywhere]">{contact.join(" · ")}</p>}
      </div>
      {r.summary && <p className="text-sm text-ink">{r.summary}</p>}
      {r.experience.length > 0 && (
        <section className="flex flex-col gap-3">
          <h3 className={heading}>Work</h3>
          {r.experience.map((x, i) => (
            <div key={i}>
              {line([x.title, x.company].filter(Boolean).join(", "), span(x.start, x.end))}
              {bullets(x.bullets)}
            </div>
          ))}
        </section>
      )}
      {r.projects.length > 0 && (
        <section className="flex flex-col gap-3">
          <h3 className={heading}>Projects</h3>
          {r.projects.map((x, i) => (
            <div key={i}>
              {line(x.name, null)}
              {bullets(x.bullets)}
            </div>
          ))}
        </section>
      )}
      {r.education.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className={heading}>School</h3>
          {r.education.map((x, i) => (
            <div key={i}>{line([[x.degree, x.field].filter(Boolean).join(" in "), x.school].filter(Boolean).join(", "), year(x.end))}</div>
          ))}
        </section>
      )}
      {r.skills.length > 0 && (
        <section className="flex flex-col gap-1.5">
          <h3 className={heading}>Skills</h3>
          {r.skills.map((g, i) => (
            <p key={i} className="text-sm text-ink [overflow-wrap:anywhere]">
              {g.group && <span className="font-semibold">{g.group}: </span>}
              {g.items.join(", ")}
            </p>
          ))}
        </section>
      )}
      {!!r.certifications?.length && (
        <section className="flex flex-col gap-1.5">
          <h3 className={heading}>Certificates</h3>
          <p className="text-sm text-ink">{r.certifications.join(", ")}</p>
        </section>
      )}
    </div>
  );
}
