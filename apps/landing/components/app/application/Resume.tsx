"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useMemo, useState, type ReactNode } from "react";
import { API_URL, api, type ResumeContent, type ResumeView } from "@/lib/api";
import { sortChanges } from "@/lib/resume-changes";
import { count, listed } from "@/lib/words";
import { ChevronDownIcon, FileTextIcon } from "../Icons";
import { Button } from "../ui/Button";
import { Card } from "../ui/Page";
import { Note } from "../ui/States";
import { BeforeNowWhy, ResumePdf } from "./ResumePdf";
import { sharedWords } from "./resume-lines";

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

export function ResumeCard({ id, resume, canMake, working, sent, company, post, refresh }: { id: string; resume: ResumeView | null; company: string; /** The words of the job post. */ post: string; /** Not while Nori is making one, and not after it was sent. */ canMake: boolean; working: boolean; sent: boolean; refresh: () => Promise<unknown> }) {
  const skills = resume?.content?.skills;
  const words = useMemo(() => sharedWords((skills ?? []).flatMap((g) => g.items), post), [skills, post]);
  if (!resume)
    return (
      <Card title="Resume" id="resume">
        <div className="flex flex-col items-start gap-4">
          <p className="text-md text-ink-2">
            {working ? "Nori is making it now. It shows up here when it is ready." : sent ? "No resume was saved for this one." : "There is none yet. Nori can make one from your own words, for you to use on their site."}
          </p>
          {canMake && <MakeResume id={id} refresh={refresh} label="Make my resume" />}
        </div>
      </Card>
    );
  const pdf = resume.id ? `${API_URL}/api/resumes/${encodeURIComponent(resume.id)}.pdf` : null;
  const { reworded, leftOff, thrownOut } = sortChanges(resume.changes);
  const gaps = resume.gaps ?? [];
  const asText = resume.content ? <Paper resume={resume.content} /> : <p className="text-md text-ink-2">Download it to read it.</p>;
  return (
    <Card title="Resume" id="resume">
      <div className="flex flex-col gap-3">
        <p className="-mt-1.5 text-sm text-ink-2">{sent ? `The one ${company} received.` : words.length ? "Green words are also in their job post." : "Made from your own words for this job."}</p>
        {resume.id ? (
          <ResumePdf key={resume.id} id={resume.id} words={words}>
            {asText}
          </ResumePdf>
        ) : (
          asText
        )}
        {pdf && (
          <p className="flex items-center gap-2.5 text-md">
            <FileTextIcon size={16} className="flex-none text-ink-2" />
            <span className="min-w-0 flex-1 truncate font-[550] text-ink">{[resume.content?.name, "Resume.pdf"].filter(Boolean).join(" ")}</span>
            <a href={pdf} target="_blank" rel="noopener noreferrer" className="link text-sm">
              Open
            </a>
            <a href={`${pdf}?download=1`} download className="link text-sm">
              Download
            </a>
          </p>
        )}
        {resume.aiUnavailable && <p className="rounded-row bg-soft px-4 py-3 text-sm text-ink-2">Nori could not reword it this time. These are your own words; it only picked the lines that fit this job.</p>}
        <div className="flex flex-col divide-y divide-line border-t border-line empty:hidden">
          {reworded.length > 0 && (
            <Fold title={`${count(reworded.length, "line")} Nori reworded`}>
              <ul className="divide-y divide-line">
                {reworded.map((c, i) => (
                  <li key={i} className="py-4 first:pt-1">
                    <BeforeNowWhy change={c} />
                  </li>
                ))}
              </ul>
            </Fold>
          )}
          {leftOff.length > 0 && (
            <Fold title={`${count(leftOff.length, "line")} left off to fit the page`}>
              <ul className="flex flex-col gap-1.5 pb-4 text-sm text-ink-2">
                {leftOff.map((c, i) => (
                  <li key={i} className="[overflow-wrap:anywhere]">
                    {c.before}
                  </li>
                ))}
              </ul>
            </Fold>
          )}
          {gaps.length > 0 && (
            <Fold title={`${count(gaps.length, "thing")} they also ask for`}>
              <p className="pb-4 text-sm text-ink-2 [overflow-wrap:anywhere]">
                <span className="text-ink">{listed(gaps.map((g) => g.requirement))}.</span> Nori did not find {gaps.length === 1 ? "this" : "these"} on your resume, so it did not add {gaps.length === 1 ? "it" : "them"}. If you have {gaps.length === 1 ? "it" : "one"},{" "}
                <Link href="/graph" className="link">
                  add it to your Career Graph
                </Link>
                .
              </p>
            </Fold>
          )}
        </div>
        {thrownOut > 0 && <p className="text-sm text-ink-2">Nori threw out {count(thrownOut, "line")} it had written, because your resume does not back {thrownOut === 1 ? "it" : "them"} up.</p>}
        {canMake && <MakeResume id={id} made={resume.id} refresh={refresh} label="Make a new copy" />}
      </div>
    </Card>
  );
}

function Fold({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group">
      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-input text-sm font-medium text-ink">
        {title}
        <ChevronDownIcon size={18} className="flex-none text-ink-2 transition-transform group-open:rotate-180" />
      </summary>
      {children}
    </details>
  );
}

const year = (d: string | null) => d?.match(/\d{4}/)?.[0] ?? null;
const span = (start: string | null, end: string | null) => (start || end ? `${year(start) ?? ""}${start ? " to " : ""}${end ? year(end) : "now"}` : null);

/** The resume as text, for when its PDF does not load. */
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
        <p className="font-semibold text-card text-ink">{r.name}</p>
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
