"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { API_URL, api, type ApplicationRow, type BankAnswer } from "@/lib/api";
import { usePolling } from "@/lib/use-polling";
import {
  CheckIcon,
  DownloadIcon,
  EditIcon,
  FileTextIcon,
  SearchIcon,
  TrashIcon,
  UploadIcon,
  XIcon,
} from "./Icons";

export function ResumePage() {
  const me = usePolling("me", api.me, 300_000);
  const apps = usePolling("applications", api.applications, 60_000);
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

  const loadAnswers = useCallback(async () => {
    setLoadingAnswers(true);
    const r = await api.answers();
    setLoadingAnswers(false);
    if (r.ok) setAnswers(r.data);
  }, []);

  useEffect(() => {
    void loadAnswers();
  }, [loadAnswers]);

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
    void me.refresh();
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
            onChange={(e) => void onFilePicked(e.target.files?.[0])}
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

      {/* Main Two-Column Grid: Tailored Resumes (left) + Answer Bank (right) */}
      <div className="grid grid-cols-1 gap-5 desktop:grid-cols-[1.15fr_1fr]">
        {/* Left Column: Base Resume Summary + Tailored PDF Gallery & Diff Inspector */}
        <div className="flex flex-col gap-4">
          <section className="rounded-[10px] border border-line bg-surface p-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-semibold text-ink">Base resume source</h2>
                <p className="mt-0.5 text-[12px] text-ink-2">
                  Used as the verified baseline for your Career Graph and tailored 1-page PDFs.
                </p>
              </div>
              <span className="rounded-full bg-success-tint px-2.5 py-0.5 font-mono text-[12px] font-medium text-success">
                Verified 1-page PDF
              </span>
            </div>
            {me.data?.profile.rawResumeText ? (
              <pre className="mt-3 max-h-40 overflow-y-auto rounded-[8px] border border-line bg-bg p-3 font-mono text-[12px] leading-relaxed whitespace-pre-wrap text-ink-2">
                {me.data.profile.rawResumeText}
              </pre>
            ) : (
              <p className="mt-3 rounded-[8px] border border-dashed border-line bg-bg p-4 text-[13px] text-ink-2">
                No base resume text uploaded yet. Upload a PDF/DOCX above to populate your Career Graph.
              </p>
            )}
          </section>

          <section className="flex flex-col overflow-hidden rounded-[10px] border border-line bg-surface">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <div>
                <h2 className="text-[15px] font-semibold text-ink">Job-tailored 1-page PDFs</h2>
                <p className="text-[12px] text-ink-2">
                  Every application gets its own tailored PDF carrying your Private Nori Inbox address.
                </p>
              </div>
              <span className="font-mono text-[12px] text-ink-2 tabular-nums">{tailoredApps.length} generated</span>
            </div>

            {tailoredApps.length === 0 ? (
              <p className="p-5 text-[13px] text-ink-2">Once you apply to a role, its tailored 1-page PDF and bullet diffs appear here.</p>
            ) : (
              <div className="grid grid-cols-1 divide-y divide-line tablet:grid-cols-[240px_minmax(0,1fr)] tablet:divide-x tablet:divide-y-0">
                <div className="flex flex-col divide-y divide-line">
                  {tailoredApps.map((row) => {
                    const active = selectedTailored?.application.id === row.application.id;
                    return (
                      <button
                        key={row.application.id}
                        type="button"
                        onClick={() => setSelectedResumeAppId(row.application.id)}
                        className={`flex flex-col gap-0.5 px-3.5 py-2.5 text-left transition-colors ${
                          active ? "bg-tint" : "hover:bg-tint/50"
                        }`}
                      >
                        <span className="truncate text-[13px] font-semibold text-ink">{row.job.companyName}</span>
                        <span className="truncate text-[12px] text-ink-2">{row.job.title}</span>
                        <span className="mt-0.5 font-mono text-[12px] text-ink-2">
                          {row.resume?.pages ?? 1}p · {row.resume?.changes.length ?? 0} tailored edits
                        </span>
                      </button>
                    );
                  })}
                </div>

                {selectedTailored && (
                  <div className="flex flex-col gap-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-[15px] font-semibold text-ink">
                          {selectedTailored.job.companyName} · {selectedTailored.job.title}
                        </p>
                        <p className="text-[12px] text-ink-2">
                          {selectedTailored.resume?.pages ?? 1} page · verified against Career Graph
                        </p>
                      </div>
                      {selectedTailored.resume?.id && (
                        <a
                          href={`${API_URL}/api/resumes/${encodeURIComponent(selectedTailored.resume.id)}.pdf`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-line bg-bg px-2.5 text-[12px] font-medium text-ink no-underline hover:bg-tint"
                        >
                          <DownloadIcon size={12} />
                          PDF
                        </a>
                      )}
                    </div>

                    {selectedTailored.resume?.changes && selectedTailored.resume.changes.length > 0 ? (
                      <div className="flex flex-col gap-2.5">
                        {selectedTailored.resume.changes.map((c, idx) => (
                          <div key={idx} className="rounded-[8px] border border-line bg-bg p-3 text-[12px]">
                            <p className="text-ink-2 line-through opacity-75">{c.before}</p>
                            <p className="mt-1 font-medium text-ink">{c.after}</p>
                            <p className="mt-1.5 text-[12px] text-info">Why: {c.reason}</p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="rounded-[8px] border border-line bg-bg p-3 text-[12px] text-ink-2">
                        Tailored with your Career Graph highlights and formatted cleanly to 1 page.
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>

        {/* Right Column: Searchable Reusable Answer Bank */}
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
      </div>
    </main>
  );
}
