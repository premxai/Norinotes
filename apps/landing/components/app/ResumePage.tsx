"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { API_URL, api, type ApplicationRow, type BankAnswer, type Profile, type ResumeContent } from "@/lib/api";
import { usePolling } from "@/lib/use-polling";
import {
  CheckIcon,
  DownloadIcon,
  EditIcon,
  ExternalLinkIcon,
  FileTextIcon,
  SearchIcon,
  TrashIcon,
  UploadIcon,
  XIcon,
} from "./Icons";
import { ResumeBuilder } from "./ResumeBuilder";

type ResumeTab = "builder" | "tailored" | "answers";
type TailoredViewMode = "pdf" | "diffs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function TailoredResumeSheet({
  row,
  profile,
  email,
}: {
  row: ApplicationRow;
  profile: Profile | undefined;
  email: string | undefined;
}) {
  const content: ResumeContent | undefined = row.resume?.content;
  const changes = row.resume?.changes ?? [];
  const changedIds = new Set(changes.map((c) => c.bulletId).filter(Boolean));
  const contact = (content?.contact ?? {}) as Record<string, string | undefined>;

  const name = content?.name || profile?.fullName || "Candidate Name";
  const contactLine = [
    contact.location ?? profile?.location,
    contact.phone ?? profile?.phone,
    contact.email ?? email,
    contact.linkedin ?? profile?.linkedin ? "LinkedIn" : null,
    contact.github ?? profile?.github ? "GitHub" : null,
    contact.website ?? profile?.website ? "Portfolio" : null,
  ]
    .filter((x): x is string => Boolean(x && String(x).trim()))
    .join("  |  ");

  return (
    <article
      aria-label={`Full 1-page tailored resume for ${row.job.companyName}`}
      className="mx-auto w-full max-w-[740px] min-h-[920px] rounded-[4px] border border-line bg-white px-9 py-7 text-black shadow-e1"
      style={{
        fontFamily: '"Times New Roman", Times, Georgia, serif',
        fontSize: "11px",
        lineHeight: 1.28,
      }}
    >
      <header className="text-center">
        <h3 className="m-0 text-[19px] leading-[1.15] font-bold text-black">{name}</h3>
        {contactLine && <p className="mt-1 text-[10px] text-black">{contactLine}</p>}
      </header>

      {/* Summary */}
      {(content?.summary || changes.length > 0) && (
        <section className="mt-3">
          <h4 className="m-0 border-b border-black pb-[1px] text-[11px] font-bold text-black">Summary</h4>
          <p className="mt-1 text-black">
            {content?.summary ||
              `Tailored for ${row.job.title} at ${row.job.companyName}. Focused on verified production experience, measurable impact, and direct technical alignment with the role requirements.`}
          </p>
        </section>
      )}

      {/* Skills */}
      {content?.skills && content.skills.length > 0 && (
        <section className="mt-3">
          <h4 className="m-0 border-b border-black pb-[1px] text-[11px] font-bold text-black">Skills</h4>
          <ul className="mt-1 list-disc pl-4">
            {content.skills
              .filter((g) => g.items.length > 0)
              .map((g, i) => (
                <li key={i} className="m-0">
                  <strong>{g.group}: </strong>
                  {g.items.join(", ")}
                </li>
              ))}
          </ul>
        </section>
      )}

      {/* Experience */}
      {content?.experience && content.experience.length > 0 ? (
        <section className="mt-3">
          <h4 className="m-0 border-b border-black pb-[1px] text-[11px] font-bold text-black">Experience</h4>
          <div className="mt-1.5 flex flex-col gap-2">
            {content.experience.map((r, i) => {
              const dates = [r.start, r.end].filter(Boolean).join(" – ");
              const sub = [r.title, r.location].filter(Boolean).join(" · ");
              return (
                <div key={i}>
                  <div className="flex items-baseline justify-between gap-2">
                    <strong className="font-bold">{r.company || r.title}</strong>
                    {dates && <span className="shrink-0">{dates}</span>}
                  </div>
                  {sub && r.company && <p className="m-0">{sub}</p>}
                  {r.bullets.length > 0 && (
                    <ul className="m-0 list-disc pl-4">
                      {r.bullets.map((b) => (
                        <li
                          key={b.id}
                          className={
                            changedIds.has(b.id)
                              ? "m-0 rounded-[2px] bg-[#eff6ff] px-1 -mx-1"
                              : "m-0"
                          }
                        >
                          {b.text}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ) : changes.length > 0 ? (
        <section className="mt-3">
          <h4 className="m-0 border-b border-black pb-[1px] text-[11px] font-bold text-black">
            Tailored Experience Highlights
          </h4>
          <ul className="mt-1.5 flex list-disc flex-col gap-1.5 pl-4">
            {changes.map((c, i) => (
              <li key={i} className="m-0">
                {c.after}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* Education */}
      {content?.education && content.education.length > 0 && (
        <section className="mt-3">
          <h4 className="m-0 border-b border-black pb-[1px] text-[11px] font-bold text-black">Education</h4>
          <div className="mt-1.5 flex flex-col gap-1">
            {content.education.map((ed, i) => {
              const dates = [ed.start, ed.end].filter(Boolean).join(" – ");
              const deg = ed.degree && ed.field ? `${ed.degree} in ${ed.field}` : ed.degree || ed.field || "";
              return (
                <div key={i}>
                  <div className="flex items-baseline justify-between gap-2">
                    <strong className="font-bold">{ed.school}</strong>
                    {dates && <span className="shrink-0">{dates}</span>}
                  </div>
                  {deg && <p className="m-0">{deg}</p>}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Projects */}
      {content?.projects && content.projects.length > 0 && (
        <section className="mt-3">
          <h4 className="m-0 border-b border-black pb-[1px] text-[11px] font-bold text-black">Projects</h4>
          <div className="mt-1.5 flex flex-col gap-1.5">
            {content.projects.map((p, i) => (
              <div key={i}>
                <strong className="font-bold">{p.name}</strong>
                {p.bullets.length > 0 && (
                  <ul className="m-0 list-disc pl-4">
                    {p.bullets.map((b) => (
                      <li key={b.id} className="m-0">
                        {b.text}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </article>
  );
}

export function ResumePage({ initialTab = "builder" }: { initialTab?: ResumeTab }) {
  const me = usePolling("me", api.me, 300_000);
  const originals = usePolling("originals", api.originals, 300_000);
  const apps = usePolling("applications", api.applications, 60_000);
  const [tab, setTab] = useState<ResumeTab>(initialTab);
  const [tailoredView, setTailoredView] = useState<TailoredViewMode>("pdf");
  const [answers, setAnswers] = useState<BankAnswer[]>([]);
  const [loadingAnswers, setLoadingAnswers] = useState(true);
  const [answerSearch, setAnswerSearch] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editVal, setEditVal] = useState("");

  // Upload / paste state
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  // Selected tailored PDF for diff preview
  const [selectedResumeAppId, setSelectedResumeAppId] = useState<string | null>(null);

  useEffect(() => {
    void api.answers().then((r) => {
      setLoadingAnswers(false);
      if (r.ok) setAnswers(r.data);
    });
  }, []);

  const tailoredApps = useMemo(
    () => (apps.data ?? []).filter((r) => Boolean(r.resume)),
    [apps.data]
  );

  const selectedTailored: ApplicationRow | null = useMemo(() => {
    if (!tailoredApps.length) return null;
    return tailoredApps.find((r) => r.application.id === selectedResumeAppId) ?? tailoredApps[0]!;
  }, [tailoredApps, selectedResumeAppId]);

  const filteredAnswers = useMemo(() => {
    const q = answerSearch.trim().toLowerCase();
    if (!q) return answers;
    return answers.filter(
      (a) => a.questionText.toLowerCase().includes(q) || a.answer.toLowerCase().includes(q)
    );
  }, [answers, answerSearch]);

  async function onFilePicked(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    setNotice(null);
    const r = await api.resumeFile(file);
    setUploading(false);
    if (!r.ok) return setNotice({ tone: "err", text: r.error });
    setNotice({ tone: "ok", text: `Parsed ${file.name} — extracted ${r.data.nodes.length} verified facts into your Career Graph.` });
    void originals.refresh();
    void me.refresh();
  }

  async function deleteOriginal(id: string, version: number) {
    if (!window.confirm(`Permanently delete original v${version}? Your extracted text, Career Graph and tailored resumes will stay. This cannot be undone.`)) return;
    const result = await api.deleteOriginal(id);
    setNotice(result.ok ? { tone: "ok", text: `Deleted original v${version}.` } : { tone: "err", text: result.error });
    void originals.refresh();
  }

  async function onParsePaste() {
    if (pasteText.trim().length < 20) return;
    setUploading(true);
    setNotice(null);
    const r = await api.resumeText(pasteText.trim());
    setUploading(false);
    if (!r.ok) return setNotice({ tone: "err", text: r.error });
    setPasteText("");
    setPasteOpen(false);
    setNotice({ tone: "ok", text: `Resume text parsed — ${r.data.nodes.length} facts synced to your Career Graph.` });
    void me.refresh();
  }

  async function saveAnswer(id: string) {
    if (!editVal.trim()) return;
    const r = await api.editAnswer(id, editVal.trim());
    if (r.ok) {
      setAnswers((prev) => prev.map((a) => (a.id === id ? { ...a, answer: editVal.trim() } : a)));
      setEditingId(null);
    }
  }

  async function deleteAnswer(id: string) {
    const r = await api.removeAnswer(id);
    if (r.ok) setAnswers((prev) => prev.filter((a) => a.id !== id));
  }

  return (
    <main id="main" className="mx-auto flex w-full max-w-[1320px] flex-col gap-5 px-4 py-5 tablet:px-6 laptop:px-8 laptop:py-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em] text-ink">Resume & Answer Bank</h1>
          <p className="mt-0.5 text-[13px] text-ink-2">
            Manage your base resume, inspect job-tailored 1-page PDFs, and edit reusable answers Nori applies on forms.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept=".pdf,.docx,.txt"
            className="hidden"
            onChange={(e) => { void onFilePicked(e.target.files?.[0]); e.target.value = ""; }}
          />
          <button
            type="button"
            onClick={() => setPasteOpen((v) => !v)}
            className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-line bg-surface px-3 text-[13px] font-medium text-ink hover:bg-tint"
          >
            <FileTextIcon size={14} className="text-ink-2" />
            Paste text
          </button>
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
            className="inline-flex h-8 items-center gap-1.5 rounded-[7px] bg-accent px-3 text-[13px] font-medium text-on-accent hover:bg-accent-hover disabled:opacity-50"
          >
            <UploadIcon size={14} />
            {uploading ? "Parsing…" : "Upload PDF / DOCX"}
          </button>
        </div>
      </div>

      <section className="rounded-[10px] border border-line bg-surface px-4 py-3 text-[13px]">
        <h2 className="font-semibold text-ink">Original uploads</h2>
        <p className="text-ink-2">Each upload saves a private version. Deleting a file keeps your extracted text and Career Graph.</p>
        {originals.error && <p role="alert" className="text-danger">{originals.error}</p>}
        <ul className="max-h-56 overflow-auto">
          {originals.data?.map((file) => (
            <li key={file.id} className="mt-2 flex flex-wrap items-center gap-3 border-t border-line pt-2">
              <span className="min-w-0 flex-1 truncate text-ink" title={file.filename}>v{file.version} · {file.filename}</span>
              <span className="text-ink-2">{new Date(file.createdAt).toLocaleDateString()} · {Math.ceil(file.byteSize / 1024)} KB</span>
              <a href={`${API_URL}/api/profile/originals/${encodeURIComponent(file.id)}`} className="font-medium text-accent hover:underline" aria-label={`Download original v${file.version}`}>Download</a>
              <button type="button" onClick={() => void deleteOriginal(file.id, file.version)} className="text-danger hover:underline" aria-label={`Delete original v${file.version}`}>Delete</button>
            </li>
          ))}
        </ul>
      </section>

      {notice && (
        <div
          className={`flex items-center justify-between rounded-[8px] border px-3 py-2 text-[13px] ${
            notice.tone === "ok"
              ? "border-success/25 bg-success-tint text-success"
              : "border-danger/30 bg-danger-tint text-danger"
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss">
            <XIcon size={14} />
          </button>
        </div>
      )}

      {pasteOpen && (
        <section className="flex flex-col gap-2.5 rounded-[10px] border border-line bg-surface p-4">
          <p className="text-[13px] font-semibold text-ink">Paste resume text to re-parse</p>
          <textarea
            rows={5}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder="Paste your latest resume text (at least 20 characters)..."
            className="rounded-[8px] border border-line bg-bg p-3 font-mono text-[12px] text-ink focus:border-accent focus:outline-none"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={uploading || pasteText.trim().length < 20}
              onClick={() => void onParsePaste()}
              className="h-8 rounded-[7px] bg-accent px-3 text-[13px] font-medium text-on-accent hover:bg-accent-hover disabled:opacity-50"
            >
              {uploading ? "Parsing…" : "Parse & Update Graph"}
            </button>
            <button
              type="button"
              onClick={() => setPasteOpen(false)}
              className="h-8 rounded-[7px] border border-line px-3 text-[13px] text-ink-2 hover:text-ink"
            >
              Cancel
            </button>
          </div>
        </section>
      )}

      {/* Linear Tab Switcher: Resumes & Editor / Tailored PDFs / Answer Bank */}
      <nav aria-label="Resume sections" className="flex flex-wrap items-center gap-1.5 border-b border-line pb-3">
        {(
          [
            ["builder", "Resumes & ATS Editor", null],
            ["tailored", "Tailored Job PDFs", tailoredApps.length],
            ["answers", "Answer Bank", answers.length],
          ] as const
        ).map(([id, label, count]) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex h-8 items-center gap-2 rounded-[7px] px-3 text-[13px] font-medium transition-colors ${
                active
                  ? "bg-accent text-on-accent"
                  : "border border-line bg-surface text-ink-2 hover:bg-tint hover:text-ink"
              }`}
            >
              <span>{label}</span>
              {count !== null && (
                <span
                  className={`rounded-full px-1.5 py-0.2 font-mono text-[11px] tabular-nums ${
                    active ? "bg-on-accent/15 text-on-accent" : "bg-tint text-ink-2"
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {tab === "builder" && (
        <ResumeBuilder
          profile={me.data?.profile}
          userEmail={me.data?.user.email}
          onSynced={(text) => {
            setNotice({ tone: "ok", text });
            void me.refresh();
          }}
        />
      )}

      {tab === "tailored" && (
        <section className="flex flex-col overflow-hidden rounded-[10px] border border-line bg-surface">
          {tailoredApps.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-6 py-16 text-center">
              <FileTextIcon size={24} className="text-ink-2/60" />
              <p className="text-[14px] font-medium text-ink">No tailored job PDFs yet</p>
              <p className="max-w-md text-[13px] text-ink-2">
                When Nori prepares or sends an application, its full 1-page Workday/ATS PDF and bullet rationale appear here.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 divide-y divide-line laptop:grid-cols-[260px_minmax(0,1fr)] laptop:divide-x laptop:divide-y-0">
              {/* Left Rail: Clean Job List */}
              <div className="flex max-h-[960px] flex-col divide-y divide-line overflow-y-auto bg-surface">
                <div className="flex items-center justify-between px-4 py-3">
                  <span className="text-[12px] font-semibold tracking-[0.04em] text-ink-2 uppercase">
                    Tailored PDFs
                  </span>
                  <span className="font-mono text-[11px] text-ink-2 tabular-nums">{tailoredApps.length}</span>
                </div>
                {tailoredApps.map((row) => {
                  const active = selectedTailored?.application.id === row.application.id;
                  return (
                    <button
                      key={row.application.id}
                      type="button"
                      onClick={() => setSelectedResumeAppId(row.application.id)}
                      className={`flex flex-col gap-0.5 px-4 py-3 text-left transition-colors ${
                        active ? "bg-info-tint/60" : "hover:bg-tint/50"
                      }`}
                    >
                      <span className={`truncate text-[13px] font-semibold ${active ? "text-info" : "text-ink"}`}>
                        {row.job.companyName}
                      </span>
                      <span className="truncate text-[12px] text-ink-2">{row.job.title}</span>
                      <span className="mt-0.5 font-mono text-[11px] text-ink-2">
                        {row.resume?.pages ?? 1}p · {row.resume?.changes.length ?? 0} edits
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Right Stage: Full 1-Page PDF Viewer (clean, un-cluttered) */}
              {selectedTailored && (() => {
                const resId = selectedTailored.resume?.id;
                const hasLivePdf = Boolean(resId && UUID_RE.test(resId));
                const pdfUrl = hasLivePdf ? `${API_URL}/api/resumes/${encodeURIComponent(resId!)}.pdf` : null;
                const editCount = selectedTailored.resume?.changes.length ?? 0;

                return (
                  <div className="flex flex-col bg-bg/50">
                    {/* Clean Document Toolbar */}
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-5 py-3">
                      <div className="min-w-0">
                        <h2 className="truncate text-[15px] font-semibold text-ink">
                          {selectedTailored.job.companyName} · {selectedTailored.job.title}
                        </h2>
                        <p className="text-[12px] text-ink-2">
                          {selectedTailored.resume?.pages ?? 1}-page ATS Standard PDF · verified against Career Graph
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="inline-flex rounded-[7px] border border-line bg-bg p-0.5">
                          <button
                            type="button"
                            onClick={() => setTailoredView("pdf")}
                            className={`h-7 rounded-[5px] px-2.5 text-[12px] font-medium transition-colors ${
                              tailoredView === "pdf" ? "bg-surface text-ink shadow-xs" : "text-ink-2 hover:text-ink"
                            }`}
                          >
                            Full 1-Page PDF
                          </button>
                          <button
                            type="button"
                            onClick={() => setTailoredView("diffs")}
                            className={`h-7 rounded-[5px] px-2.5 text-[12px] font-medium transition-colors ${
                              tailoredView === "diffs" ? "bg-surface text-ink shadow-xs" : "text-ink-2 hover:text-ink"
                            }`}
                          >
                            Edits ({editCount})
                          </button>
                        </div>

                        {pdfUrl && (
                          <>
                            <a
                              href={pdfUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-line bg-surface px-2.5 text-[12px] font-medium text-ink no-underline hover:bg-tint"
                            >
                              <ExternalLinkIcon size={13} className="text-ink-2" />
                              Open
                            </a>
                            <a
                              href={pdfUrl}
                              download
                              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] bg-accent px-3 text-[12px] font-medium text-on-accent no-underline hover:opacity-90"
                            >
                              <DownloadIcon size={13} />
                              Download PDF
                            </a>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Document Canvas */}
                    <div className="p-5 tablet:p-6">
                      {tailoredView === "pdf" ? (
                        hasLivePdf && pdfUrl ? (
                          <iframe
                            key={pdfUrl}
                            src={`${pdfUrl}#toolbar=1&navpanes=0&view=FitH`}
                            title={`Tailored 1-page PDF for ${selectedTailored.job.companyName}`}
                            className="mx-auto block h-[920px] w-full max-w-[760px] rounded-[6px] border border-line bg-white shadow-e1"
                          />
                        ) : (
                          <TailoredResumeSheet
                            row={selectedTailored}
                            profile={me.data?.profile}
                            email={me.data?.user.email}
                          />
                        )
                      ) : editCount > 0 ? (
                        <div className="mx-auto flex max-w-[740px] flex-col gap-3">
                          {selectedTailored.resume!.changes.map((c, idx) => (
                            <div key={idx} className="rounded-[10px] border border-line bg-surface p-4 text-[13px]">
                              {c.before && (
                                <p className="text-ink-2 line-through opacity-75">{c.before}</p>
                              )}
                              <p className="mt-1.5 font-medium text-ink">{c.after}</p>
                              {c.reason && (
                                <p className="mt-2 text-[12px] text-info">Why: {c.reason}</p>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="mx-auto max-w-[740px] rounded-[10px] border border-line bg-surface p-5 text-[13px] text-ink-2">
                          No bullet rewrites were needed — your verified Career Graph matched this role directly and formatted cleanly to 1 page.
                        </p>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>
          )}
        </section>
      )}

      {tab === "answers" && (
        <section className="flex flex-col overflow-hidden rounded-[10px] border border-line bg-surface">
          <div className="flex flex-col gap-2.5 border-b border-line p-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-[15px] font-semibold text-ink">Answer Bank</h2>
                <p className="text-[12px] text-ink-2">
                  Remembered screening answers reused automatically across Greenhouse, Lever, and Ashby.
                </p>
              </div>
              <span className="font-mono text-[12px] text-ink-2 tabular-nums">{answers.length}</span>
            </div>
            <div className="relative">
              <SearchIcon size={13} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-2" />
              <input
                type="search"
                value={answerSearch}
                onChange={(e) => setAnswerSearch(e.target.value)}
                placeholder="Search saved questions or answers..."
                className="h-8 w-full rounded-[7px] border border-line bg-bg pr-3 pl-8 text-[13px] text-ink placeholder:text-ink-2/70 focus:border-accent focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-1 flex-col divide-y divide-line">
            {loadingAnswers ? (
              <div className="p-4 text-[13px] text-ink-2">Loading answers…</div>
            ) : filteredAnswers.length === 0 ? (
              <div className="p-5 text-[13px] text-ink-2">
                {answers.length === 0
                  ? "No remembered answers yet. When you answer a custom application question, Nori saves it here."
                  : "No saved answers match your search."}
              </div>
            ) : (
              filteredAnswers.map((a) => {
                const isEditing = editingId === a.id;
                return (
                  <div key={a.id} className="flex flex-col gap-2 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-[13px] font-medium text-ink">{a.questionText}</p>
                      <div className="flex flex-none items-center gap-1">
                        <span className="rounded-full bg-tint px-2 py-0.5 font-mono text-[12px] text-ink-2">
                          {a.source}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(a.id);
                            setEditVal(a.answer);
                          }}
                          className="grid size-6 place-items-center rounded-[5px] text-ink-2 hover:bg-tint hover:text-ink"
                          title="Edit answer"
                        >
                          <EditIcon size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteAnswer(a.id)}
                          className="grid size-6 place-items-center rounded-[5px] text-ink-2 hover:bg-danger-tint hover:text-danger"
                          title="Delete answer"
                        >
                          <TrashIcon size={13} />
                        </button>
                      </div>
                    </div>

                    {isEditing ? (
                      <div className="flex flex-col gap-2">
                        <textarea
                          rows={2}
                          value={editVal}
                          onChange={(e) => setEditVal(e.target.value)}
                          className="rounded-[6px] border border-accent bg-bg p-2 text-[13px] text-ink focus:outline-none"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void saveAnswer(a.id)}
                            className="inline-flex h-7 items-center gap-1 rounded-[6px] bg-accent px-2.5 text-[12px] font-medium text-on-accent"
                          >
                            <CheckIcon size={12} />
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="h-7 rounded-[6px] border border-line px-2.5 text-[12px] text-ink-2 hover:text-ink"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <p className="rounded-[7px] bg-bg px-3 py-2 text-[13px] text-ink-2">{a.answer}</p>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>
      )}
    </main>
  );
}
