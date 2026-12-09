"use client";

import { useMemo, useState } from "react";
import type { OpsOverview } from "@/lib/api";
import { fmtExact, fmtNum, fmtShortDate, fmtUsd, modelTone, shortModelLabel, type Palette } from "./ops-theme";

/** Crisp 1.5px hairline sparkline (zero neon glow). */
export function HairlineSpark({ values, color }: { values: number[]; color: string }) {
  const W = 82;
  const H = 24;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = Math.max(max - min, 1);
  const pts = values.map((v, i) => ({
    x: values.length === 1 ? W : (i / (values.length - 1)) * W,
    y: H - 3 - ((v - min) / span) * (H - 6),
  }));
  const d = pts.map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-[24px] w-[82px] shrink-0 overflow-visible" aria-hidden="true">
      <path d={d} fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      {last && <circle cx={last.x} cy={last.y} r="2" fill={color} />}
    </svg>
  );
}

/** Interactive Stacked Daily Spend & Token Usage Studio with click-to-drilldown panel. */
export function AiSpendStudio({ ai, p }: { ai: OpsOverview["ai"]; p: Palette }) {
  const [metric, setMetric] = useState<"usd" | "tokens" | "tokenType">("usd");
  const [isolatedModel, setIsolatedModel] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [hoverDate, setHoverDate] = useState<string | null>(null);

  const days = ai.dailyBreakdown;
  const orderedModels = useMemo(() => {
    const totals = new Map<string, number>();
    for (const d of days) {
      for (const m of d.models) {
        totals.set(m.model, (totals.get(m.model) ?? 0) + m.usd);
      }
    }
    return [...totals.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([model]) => model);
  }, [days]);

  const modelColorMap = useMemo(() => {
    const map = new Map<string, string>();
    orderedModels.forEach((m, idx) => map.set(m, modelTone(idx, p)));
    return map;
  }, [orderedModels, p]);

  const activeDate = selectedDate ?? hoverDate;
  const selectedDayObj = useMemo(
    () => (selectedDate ? days.find((d) => d.date === selectedDate) ?? null : null),
    [days, selectedDate]
  );
  const previewDayObj = useMemo(
    () => (activeDate ? days.find((d) => d.date === activeDate) ?? null : days[days.length - 1] ?? null),
    [days, activeDate]
  );

  const windowTotals = useMemo(() => {
    let usd = 0;
    let tokens = 0;
    let prompt = 0;
    let completion = 0;
    let cached = 0;
    let calls = 0;
    for (const d of days) {
      for (const m of d.models) {
        if (isolatedModel && m.model !== isolatedModel) continue;
        usd += m.usd;
        tokens += m.tokens;
        prompt += m.promptTokens;
        completion += m.completionTokens;
        cached += m.cachedTokens;
        calls += m.calls;
      }
    }
    const cacheRate = prompt > 0 ? (cached / prompt) * 100 : 0;
    const avgPerDay = days.length > 0 ? usd / days.length : 0;
    return { usd, tokens, prompt, completion, cached, calls, cacheRate, projected30d: avgPerDay * 30 };
  }, [days, isolatedModel]);

  const windowByModel = useMemo(() => {
    const map = new Map<
      string,
      { model: string; calls: number; promptTokens: number; completionTokens: number; cachedTokens: number; tokens: number; usd: number }
    >();
    const sourceDays = selectedDayObj ? [selectedDayObj] : days;
    for (const d of sourceDays) {
      for (const m of d.models) {
        const cur = map.get(m.model) ?? {
          model: m.model,
          calls: 0,
          promptTokens: 0,
          completionTokens: 0,
          cachedTokens: 0,
          tokens: 0,
          usd: 0,
        };
        cur.calls += m.calls;
        cur.promptTokens += m.promptTokens;
        cur.completionTokens += m.completionTokens;
        cur.cachedTokens += m.cachedTokens;
        cur.tokens += m.tokens;
        cur.usd += m.usd;
        map.set(m.model, cur);
      }
    }
    return [...map.values()].sort((a, b) => b.usd - a.usd || b.tokens - a.tokens);
  }, [days, selectedDayObj]);

  const W = 820;
  const H = 224;
  const padL = 50;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const stepX = plotW / Math.max(days.length, 1);
  const barW = Math.max(8, Math.min(34, stepX * 0.64));

  const barStacks = useMemo(() => {
    return days.map((d) => {
      if (metric === "tokenType") {
        const filtered = isolatedModel ? d.models.filter((m) => m.model === isolatedModel) : d.models;
        const prompt = filtered.reduce((s, m) => s + m.promptTokens, 0);
        const cached = filtered.reduce((s, m) => s + m.cachedTokens, 0);
        const completion = filtered.reduce((s, m) => s + m.completionTokens, 0);
        const uncachedPrompt = Math.max(0, prompt - cached);
        const segments = [
          { key: "uncached", label: "Uncached Prompt", val: uncachedPrompt, color: p.blue },
          { key: "cached", label: "Cached Prompt", val: cached, color: p.stone },
          { key: "completion", label: "Completion Output", val: completion, color: p.ochre },
        ];
        return { date: d.date, total: uncachedPrompt + cached + completion, segments };
      }

      const byName = new Map(d.models.map((m) => [m.model, m]));
      const segments = orderedModels
        .filter((m) => !isolatedModel || m === isolatedModel)
        .map((model) => {
          const item = byName.get(model);
          const val = item ? (metric === "usd" ? item.usd : item.tokens) : 0;
          return { key: model, label: shortModelLabel(model), val, color: modelColorMap.get(model) ?? p.blue };
        })
        .filter((s) => s.val > 0);
      const total = segments.reduce((s, seg) => s + seg.val, 0);
      return { date: d.date, total, segments };
    });
  }, [days, metric, isolatedModel, orderedModels, modelColorMap, p]);

  const maxVal = Math.max(...barStacks.map((b) => b.total), metric === "usd" ? 0.5 : 1000);
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => maxVal * t);
  const labelStride = Math.max(1, Math.ceil(days.length / 7));

  const drillTarget = useMemo(() => {
    if (selectedDayObj) {
      const models = isolatedModel ? selectedDayObj.models.filter((m) => m.model === isolatedModel) : selectedDayObj.models;
      return {
        scopeLabel: `${fmtShortDate(selectedDayObj.date)} (${selectedDayObj.date})${isolatedModel ? ` · ${shortModelLabel(isolatedModel)}` : ""}`,
        usd: models.reduce((s, m) => s + m.usd, 0),
        tokens: models.reduce((s, m) => s + m.tokens, 0),
        prompt: models.reduce((s, m) => s + m.promptTokens, 0),
        completion: models.reduce((s, m) => s + m.completionTokens, 0),
        cached: models.reduce((s, m) => s + m.cachedTokens, 0),
        calls: models.reduce((s, m) => s + m.calls, 0),
      };
    }
    return {
      scopeLabel: `${days.length}-Day Window${isolatedModel ? ` · ${shortModelLabel(isolatedModel)}` : " · All Models"}`,
      usd: windowTotals.usd,
      tokens: windowTotals.tokens,
      prompt: windowTotals.prompt,
      completion: windowTotals.completion,
      cached: windowTotals.cached,
      calls: windowTotals.calls,
    };
  }, [selectedDayObj, isolatedModel, days.length, windowTotals]);

  const uncachedDrill = Math.max(0, drillTarget.prompt - drillTarget.cached);
  const totalCompTok = Math.max(1, uncachedDrill + drillTarget.cached + drillTarget.completion);
  const uncachedPct = (uncachedDrill / totalCompTok) * 100;
  const cachedPct = (drillTarget.cached / totalCompTok) * 100;
  const completionPct = (drillTarget.completion / totalCompTok) * 100;
  const cacheHitRate = drillTarget.prompt > 0 ? (drillTarget.cached / drillTarget.prompt) * 100 : 0;
  const avgCostPer1kCalls = drillTarget.calls > 0 ? (drillTarget.usd / drillTarget.calls) * 1000 : 0;
  const avgTokPerCall = drillTarget.calls > 0 ? Math.round(drillTarget.tokens / drillTarget.calls) : 0;
  const selectedDayIdx = selectedDate ? days.findIndex((d) => d.date === selectedDate) : -1;

  return (
    <section className="rounded-[8px] border p-5" style={{ backgroundColor: p.card, borderColor: p.border }}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[14px] font-semibold tracking-[-0.01em]" style={{ color: p.ink }}>
              AI Spend &amp; Token Usage
            </h2>
            <span
              className="rounded px-1.5 py-0.5 font-mono text-[11px]"
              style={{ backgroundColor: p.raised, color: p.secondary, border: `1px solid ${p.border}` }}
            >
              Click any bar or model to inspect
            </span>
          </div>
          <p className="mt-0.5 text-[12px]" style={{ color: p.muted }}>
            Daily cost and token consumption attributed across system pipelines &amp; user sessions
          </p>
        </div>

        <div className="inline-flex rounded-[6px] border p-0.5 text-[12px]" style={{ backgroundColor: p.raised, borderColor: p.border }}>
          {(
            [
              ["usd", "Spend ($)"],
              ["tokens", "Tokens"],
              ["tokenType", "Token Type"],
            ] as const
          ).map(([id, label]) => {
            const active = metric === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setMetric(id)}
                className="cursor-pointer rounded-[4px] px-2.5 py-1 font-medium transition-colors"
                style={{
                  backgroundColor: active ? p.card : "transparent",
                  color: active ? p.ink : p.muted,
                  boxShadow: active ? `0 0 0 1px ${p.border}` : "none",
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 5-cell spend telemetry bar */}
      <div
        className="mt-4 grid grid-cols-2 divide-y rounded-[6px] border tablet:grid-cols-5 tablet:divide-x tablet:divide-y-0"
        style={{ borderColor: p.border, backgroundColor: p.bg }}
      >
        {[
          { label: `${days.length}D Spend`, value: fmtUsd(windowTotals.usd), sub: `${fmtUsd(ai.usd24h)} today` },
          { label: "30D Run-Rate", value: fmtUsd(windowTotals.projected30d), sub: "linear projection" },
          { label: `${days.length}D Tokens`, value: fmtNum(windowTotals.tokens), sub: `${fmtNum(windowTotals.calls)} API calls` },
          { label: "Prompt Cache Hit", value: `${windowTotals.cacheRate.toFixed(1)}%`, sub: `${fmtNum(windowTotals.cached)} cached` },
          { label: "Cost / Submitted App", value: ai.costPerSubmittedApp !== null ? `$${ai.costPerSubmittedApp.toFixed(4)}` : "—", sub: "7d blended unit cost" },
        ].map((cell) => (
          <div key={cell.label} className="px-3.5 py-2.5" style={{ borderColor: p.border }}>
            <div className="text-[11px] font-medium" style={{ color: p.muted }}>
              {cell.label}
            </div>
            <div className="mt-0.5 font-mono text-[16px] font-semibold tabular-nums" style={{ color: p.ink }}>
              {cell.value}
            </div>
            <div className="mt-0.5 text-[11px] tabular-nums" style={{ color: p.muted }}>
              {cell.sub}
            </div>
          </div>
        ))}
      </div>

      {/* Interactive Legend + Readout */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-[12px]">
        <div className="flex flex-wrap items-center gap-1.5">
          {metric === "tokenType"
            ? [
                { label: "Uncached Prompt", color: p.blue },
                { label: "Cached Prompt", color: p.stone },
                { label: "Completion Output", color: p.ochre },
              ].map((item) => (
                <span
                  key={item.label}
                  className="inline-flex items-center gap-1.5 rounded-[5px] border px-2 py-0.5 text-[11px]"
                  style={{ borderColor: p.border, backgroundColor: p.raised, color: p.secondary }}
                >
                  <span className="h-2 w-2 rounded-[2px]" style={{ backgroundColor: item.color }} />
                  {item.label}
                </span>
              ))
            : orderedModels.map((model) => {
                const active = isolatedModel === model;
                const dimmed = isolatedModel !== null && !active;
                return (
                  <button
                    key={model}
                    type="button"
                    onClick={() => setIsolatedModel((cur) => (cur === model ? null : model))}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-[5px] border px-2 py-0.5 font-mono text-[11px] transition-opacity"
                    style={{
                      borderColor: active ? p.borderStrong : p.border,
                      backgroundColor: active ? p.hover : p.raised,
                      color: active ? p.ink : p.secondary,
                      opacity: dimmed ? 0.45 : 1,
                    }}
                  >
                    <span className="h-2 w-2 rounded-[2px]" style={{ backgroundColor: modelColorMap.get(model) }} />
                    {shortModelLabel(model)}
                  </button>
                );
              })}
          {(isolatedModel || selectedDate) && (
            <button
              type="button"
              onClick={() => {
                setIsolatedModel(null);
                setSelectedDate(null);
              }}
              className="cursor-pointer rounded-[5px] px-2 py-0.5 text-[11px] underline underline-offset-2"
              style={{ color: p.muted }}
            >
              Reset filter
            </button>
          )}
        </div>

        {previewDayObj && (
          <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums" style={{ color: p.secondary }}>
            <span className="font-semibold" style={{ color: p.ink }}>
              {fmtShortDate(previewDayObj.date)}
            </span>
            <span>{fmtUsd(previewDayObj.usd)}</span>
            <span>{fmtNum(previewDayObj.tokens)} tok</span>
            <span style={{ color: p.muted }}>{fmtExact(previewDayObj.calls)} calls</span>
          </div>
        )}
      </div>

      {/* Stacked Daily Bar Chart */}
      <div className="mt-2.5 w-full overflow-x-auto">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-[224px] w-full min-w-[540px]" role="img" aria-label="Daily AI spend and token usage stacked bar chart">
          {yTicks.map((val, i) => {
            const y = padT + plotH - (val / maxVal) * plotH;
            return (
              <g key={i}>
                <line x1={padL} y1={y} x2={W - padR} y2={y} stroke={p.grid} strokeDasharray={i === 0 ? undefined : "3 3"} />
                <text x={padL - 8} y={y + 3.5} textAnchor="end" fill={p.muted} fontSize="10" className="font-mono">
                  {metric === "usd" ? `$${val.toFixed(val < 2 ? 2 : 1)}` : fmtNum(Math.round(val))}
                </text>
              </g>
            );
          })}

          {barStacks.map((bar, idx) => {
            const cx = padL + idx * stepX + stepX / 2;
            const x = cx - barW / 2;
            const isSelected = selectedDate === bar.date;
            const isHovered = hoverDate === bar.date;
            const dimOthers = selectedDate !== null && !isSelected;

            let yCursor = padT + plotH;
            return (
              <g
                key={bar.date}
                className="cursor-pointer"
                onClick={() => setSelectedDate((cur) => (cur === bar.date ? null : bar.date))}
                onMouseEnter={() => setHoverDate(bar.date)}
                onMouseLeave={() => setHoverDate(null)}
              >
                {(isSelected || isHovered) && (
                  <rect
                    x={padL + idx * stepX + 1}
                    y={padT}
                    width={Math.max(stepX - 2, 4)}
                    height={plotH}
                    rx="3"
                    fill={p.dark ? "rgba(255,255,255,0.045)" : "rgba(24,24,27,0.045)"}
                    stroke={isSelected ? p.borderStrong : "none"}
                    strokeWidth={isSelected ? 1 : 0}
                  />
                )}
                <rect x={padL + idx * stepX} y={padT} width={stepX} height={plotH + padB} fill="transparent" />
                {bar.segments.map((seg, sIdx) => {
                  const h = Math.max(1.5, (seg.val / maxVal) * plotH);
                  yCursor -= h;
                  const isTop = sIdx === bar.segments.length - 1;
                  return (
                    <rect
                      key={seg.key}
                      x={x}
                      y={yCursor}
                      width={barW}
                      height={Math.max(1, h - 0.8)}
                      rx={isTop ? 2 : 0}
                      fill={seg.color}
                      opacity={dimOthers ? 0.32 : isHovered || isSelected ? 1 : 0.88}
                    />
                  );
                })}
                {(idx % labelStride === 0 || idx === days.length - 1 || isSelected) && (
                  <text
                    x={cx}
                    y={H - 8}
                    textAnchor="middle"
                    fill={isSelected ? p.ink : p.muted}
                    fontWeight={isSelected ? 600 : 400}
                    fontSize="10"
                    className="font-mono"
                  >
                    {fmtShortDate(bar.date)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Click-to-Drilldown Inspector Panel */}
      <div className="mt-4 rounded-[6px] border p-4" style={{ backgroundColor: p.bg, borderColor: selectedDate || isolatedModel ? p.borderStrong : p.border }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[12px] font-semibold" style={{ color: p.ink }}>
              Token &amp; Spend Breakdown · {drillTarget.scopeLabel}
            </span>
            {selectedDate && (
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  disabled={selectedDayIdx <= 0}
                  onClick={() => {
                    const prev = selectedDayIdx > 0 ? days[selectedDayIdx - 1] : undefined;
                    if (prev) setSelectedDate(prev.date);
                  }}
                  className="cursor-pointer rounded border px-1.5 py-0.5 font-mono text-[11px] disabled:opacity-35"
                  style={{ borderColor: p.border, color: p.secondary, backgroundColor: p.card }}
                  aria-label="Previous day"
                >
                  ←
                </button>
                <button
                  type="button"
                  disabled={selectedDayIdx < 0 || selectedDayIdx >= days.length - 1}
                  onClick={() => {
                    const next = selectedDayIdx >= 0 && selectedDayIdx < days.length - 1 ? days[selectedDayIdx + 1] : undefined;
                    if (next) setSelectedDate(next.date);
                  }}
                  className="cursor-pointer rounded border px-1.5 py-0.5 font-mono text-[11px] disabled:opacity-35"
                  style={{ borderColor: p.border, color: p.secondary, backgroundColor: p.card }}
                  aria-label="Next day"
                >
                  →
                </button>
              </div>
            )}
          </div>
          {selectedDate ? (
            <button
              type="button"
              onClick={() => setSelectedDate(null)}
              className="cursor-pointer rounded-[5px] border px-2 py-0.5 text-[11px] font-medium"
              style={{ borderColor: p.border, backgroundColor: p.card, color: p.secondary }}
            >
              Show full {days.length}d window
            </button>
          ) : (
            <span className="text-[11px]" style={{ color: p.muted }}>
              Click any bar above to drill into a single day
            </span>
          )}
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2.5 tablet:grid-cols-4">
          {[
            { label: "Total Spend", value: fmtUsd(drillTarget.usd, 4), sub: `${fmtUsd(avgCostPer1kCalls, 3)} / 1k calls` },
            { label: "Prompt Tokens", value: fmtExact(drillTarget.prompt), sub: `${fmtExact(uncachedDrill)} billable · ${cacheHitRate.toFixed(1)}% cached` },
            { label: "Completion Tokens", value: fmtExact(drillTarget.completion), sub: `${completionPct.toFixed(1)}% output share` },
            { label: "API Calls", value: fmtExact(drillTarget.calls), sub: `${fmtExact(avgTokPerCall)} avg tok / call` },
          ].map((tile) => (
            <div key={tile.label} className="rounded-[6px] border px-3 py-2" style={{ backgroundColor: p.card, borderColor: p.border }}>
              <div className="text-[11px]" style={{ color: p.muted }}>
                {tile.label}
              </div>
              <div className="mt-0.5 font-mono text-[14px] font-semibold tabular-nums" style={{ color: p.ink }}>
                {tile.value}
              </div>
              <div className="mt-0.5 text-[11px] tabular-nums" style={{ color: p.muted }}>
                {tile.sub}
              </div>
            </div>
          ))}
        </div>

        <div className="mt-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-medium" style={{ color: p.secondary }}>
              Token Composition ({fmtExact(drillTarget.tokens)} total)
            </span>
            <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums" style={{ color: p.muted }}>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-[2px]" style={{ backgroundColor: p.blue }} />
                Uncached {uncachedPct.toFixed(1)}% ({fmtNum(uncachedDrill)})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-[2px]" style={{ backgroundColor: p.stone }} />
                Cached {cachedPct.toFixed(1)}% ({fmtNum(drillTarget.cached)})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-[2px]" style={{ backgroundColor: p.ochre }} />
                Completion {completionPct.toFixed(1)}% ({fmtNum(drillTarget.completion)})
              </span>
            </div>
          </div>
          <div className="mt-1.5 flex h-2 w-full overflow-hidden rounded-[3px]" style={{ backgroundColor: p.raised }}>
            <div style={{ width: `${uncachedPct}%`, backgroundColor: p.blue }} />
            <div style={{ width: `${cachedPct}%`, backgroundColor: p.stone }} />
            <div style={{ width: `${completionPct}%`, backgroundColor: p.ochre }} />
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[600px] border-collapse text-left text-[12px]">
            <thead>
              <tr className="border-b text-[11px] font-medium" style={{ borderColor: p.border, color: p.muted }}>
                <th className="py-1.5 pr-3">Model / Bucket</th>
                <th className="px-2 py-1.5 text-right">Calls</th>
                <th className="px-2 py-1.5 text-right">Prompt Tok</th>
                <th className="px-2 py-1.5 text-right">Completion Tok</th>
                <th className="px-2 py-1.5 text-right">Cached</th>
                <th className="px-2 py-1.5 text-right">$/1k Calls</th>
                <th className="py-1.5 pl-2 text-right">Spend</th>
              </tr>
            </thead>
            <tbody>
              {windowByModel.map((m) => {
                const isIso = isolatedModel === m.model;
                const totalUsdForShare = windowByModel.reduce((s, r) => s + r.usd, 0) || 1;
                const share = (m.usd / totalUsdForShare) * 100;
                const per1k = m.calls > 0 ? (m.usd / m.calls) * 1000 : 0;
                const color = modelColorMap.get(m.model) ?? p.blue;
                return (
                  <tr
                    key={m.model}
                    onClick={() => setIsolatedModel((cur) => (cur === m.model ? null : m.model))}
                    className="cursor-pointer border-b transition-colors last:border-b-0"
                    style={{ borderColor: p.grid, backgroundColor: isIso ? p.hover : "transparent" }}
                  >
                    <td className="py-2 pr-3">
                      <div className="flex items-center gap-2">
                        <span className="h-2 w-2 shrink-0 rounded-[2px]" style={{ backgroundColor: color }} />
                        <span className="font-mono text-[12px] font-medium" style={{ color: p.ink }}>
                          {m.model}
                        </span>
                        <span className="font-mono text-[10px]" style={{ color: p.muted }}>
                          {share.toFixed(0)}%
                        </span>
                      </div>
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums" style={{ color: p.secondary }}>
                      {fmtExact(m.calls)}
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums" style={{ color: p.secondary }}>
                      {fmtNum(m.promptTokens)}
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums" style={{ color: p.secondary }}>
                      {fmtNum(m.completionTokens)}
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums" style={{ color: p.muted }}>
                      {m.cachedTokens > 0 ? fmtNum(m.cachedTokens) : "—"}
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums" style={{ color: p.muted }}>
                      ${per1k.toFixed(3)}
                    </td>
                    <td className="py-2 pl-2 text-right font-mono font-semibold tabular-nums" style={{ color: p.ink }}>
                      {fmtUsd(m.usd, 4)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

/** PlanetScale / Vercel-style multi-series line chart + 100% Outcome Ratio stacked view. */
export function TelemetryPanel({ series, p }: { series: OpsOverview["dailySeries"]; p: Palette }) {
  const [mode, setMode] = useState<"lines" | "ratio">("lines");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [visible, setVisible] = useState({ submitted: true, needsUser: true, failed: true, signups: true });

  const W = 720;
  const H = 220;
  const padL = 40;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxVal = useMemo(() => {
    let m = 10;
    for (const d of series) {
      if (visible.submitted) m = Math.max(m, d.submitted);
      if (visible.needsUser) m = Math.max(m, d.needsUser);
      if (visible.failed) m = Math.max(m, d.failed);
      if (visible.signups) m = Math.max(m, d.signups);
    }
    return Math.ceil(m * 1.12);
  }, [series, visible]);

  const xOf = (i: number) => padL + (series.length <= 1 ? plotW / 2 : (i / (series.length - 1)) * plotW);
  const yOf = (v: number) => padT + plotH - (v / maxVal) * plotH;
  const linePath = (vals: number[]) => vals.map((v, i) => `${i === 0 ? "M" : "L"}${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(" ");

  const submittedLine = linePath(series.map((d) => d.submitted));
  const submittedArea =
    series.length > 0
      ? `${submittedLine} L${xOf(series.length - 1).toFixed(1)},${(padT + plotH).toFixed(1)} L${xOf(0).toFixed(1)},${(padT + plotH).toFixed(1)} Z`
      : "";

  const activeIdx = hoverIdx ?? series.length - 1;
  const active = series[activeIdx];
  const labelStride = Math.max(1, Math.ceil(series.length / 6));
  const stepX = plotW / Math.max(series.length, 1);
  const ratioBarW = Math.max(8, Math.min(28, stepX * 0.64));

  return (
    <section className="rounded-[8px] border p-5" style={{ backgroundColor: p.card, borderColor: p.border }}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[14px] font-semibold tracking-[-0.01em]" style={{ color: p.ink }}>
            Application &amp; Growth Telemetry
          </h2>
          <p className="mt-0.5 text-[12px]" style={{ color: p.muted }}>
            Daily submissions, user handoffs, failures &amp; new signups
          </p>
        </div>
        <div className="inline-flex rounded-[6px] border p-0.5 text-[11px]" style={{ backgroundColor: p.raised, borderColor: p.border }}>
          {(
            [
              ["lines", "Trend Lines"],
              ["ratio", "100% Outcome Ratio"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setMode(id)}
              className="cursor-pointer rounded-[4px] px-2.5 py-1 font-medium"
              style={{
                backgroundColor: mode === id ? p.card : "transparent",
                color: mode === id ? p.ink : p.muted,
                boxShadow: mode === id ? `0 0 0 1px ${p.border}` : "none",
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ["submitted", "Submitted", p.sage],
              ["needsUser", "Needs User", p.ochre],
              ["failed", "Failed", p.terracotta],
              ...(mode === "lines" ? ([["signups", "Signups (dashed)", p.blue]] as const) : []),
            ] as const
          ).map(([key, label, color]) => {
            const on = visible[key as keyof typeof visible];
            return (
              <button
                key={key}
                type="button"
                onClick={() => mode === "lines" && setVisible((v) => ({ ...v, [key]: !v[key as keyof typeof visible] }))}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-[5px] border px-2 py-0.5 font-medium transition-opacity"
                style={{ borderColor: p.border, backgroundColor: p.raised, color: p.secondary, opacity: mode === "ratio" || on ? 1 : 0.4 }}
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
                {label}
              </button>
            );
          })}
        </div>

        {active && (
          <div className="flex flex-wrap items-center gap-2.5 font-mono tabular-nums" style={{ color: p.secondary }}>
            <span className="font-semibold" style={{ color: p.ink }}>
              {fmtShortDate(active.date)}
            </span>
            <span style={{ color: p.sage }}>{active.submitted} sub</span>
            <span style={{ color: p.ochre }}>{active.needsUser} user</span>
            <span style={{ color: p.terracotta }}>{active.failed} fail</span>
            {mode === "lines" && <span style={{ color: p.blue }}>{active.signups} signups</span>}
          </div>
        )}
      </div>

      <div className="mt-2.5 w-full overflow-x-auto">
        {mode === "lines" ? (
          <svg viewBox={`0 0 ${W} ${H}`} className="h-[220px] w-full min-w-[440px]" onMouseLeave={() => setHoverIdx(null)} role="img" aria-label="Daily application and signup trends">
            {[0, 0.25, 0.5, 0.75, 1].map((t, i) => {
              const val = Math.round(maxVal * t);
              const y = padT + plotH - t * plotH;
              return (
                <g key={i}>
                  <line x1={padL} y1={y} x2={W - padR} y2={y} stroke={p.grid} strokeDasharray={i === 0 ? undefined : "3 3"} />
                  <text x={padL - 8} y={y + 3.5} textAnchor="end" fill={p.muted} fontSize="10" className="font-mono">
                    {val}
                  </text>
                </g>
              );
            })}

            {visible.submitted && (
              <>
                <path d={submittedArea} fill={p.sage} opacity={p.dark ? 0.08 : 0.07} />
                <path d={submittedLine} fill="none" stroke={p.sage} strokeWidth="1.75" strokeLinejoin="round" />
              </>
            )}
            {visible.signups && <path d={linePath(series.map((d) => d.signups))} fill="none" stroke={p.blue} strokeWidth="1.5" strokeDasharray="4 3" />}
            {visible.needsUser && <path d={linePath(series.map((d) => d.needsUser))} fill="none" stroke={p.ochre} strokeWidth="1.5" />}
            {visible.failed && <path d={linePath(series.map((d) => d.failed))} fill="none" stroke={p.terracotta} strokeWidth="1.5" />}

            {hoverIdx !== null && series[hoverIdx] && (
              <g>
                <line x1={xOf(hoverIdx)} y1={padT} x2={xOf(hoverIdx)} y2={padT + plotH} stroke={p.borderStrong} strokeWidth="1" strokeDasharray="2 2" />
                {visible.submitted && <circle cx={xOf(hoverIdx)} cy={yOf(series[hoverIdx].submitted)} r="3.5" fill={p.sage} stroke={p.card} strokeWidth="1.5" />}
                {visible.signups && <circle cx={xOf(hoverIdx)} cy={yOf(series[hoverIdx].signups)} r="3" fill={p.blue} stroke={p.card} strokeWidth="1.5" />}
                {visible.needsUser && <circle cx={xOf(hoverIdx)} cy={yOf(series[hoverIdx].needsUser)} r="3" fill={p.ochre} stroke={p.card} strokeWidth="1.5" />}
                {visible.failed && <circle cx={xOf(hoverIdx)} cy={yOf(series[hoverIdx].failed)} r="3" fill={p.terracotta} stroke={p.card} strokeWidth="1.5" />}
              </g>
            )}

            {series.map((d, i) => {
              const cx = xOf(i);
              const bw = plotW / Math.max(series.length, 1);
              return (
                <g key={d.date}>
                  {(i % labelStride === 0 || i === series.length - 1) && (
                    <text x={cx} y={H - 6} textAnchor="middle" fill={p.muted} fontSize="10" className="font-mono">
                      {fmtShortDate(d.date)}
                    </text>
                  )}
                  <rect x={cx - bw / 2} y={padT} width={bw} height={plotH} fill="transparent" className="cursor-crosshair" onMouseEnter={() => setHoverIdx(i)} />
                </g>
              );
            })}
          </svg>
        ) : (
          <svg viewBox={`0 0 ${W} ${H}`} className="h-[220px] w-full min-w-[440px]" onMouseLeave={() => setHoverIdx(null)} role="img" aria-label="Daily application outcome percentage ratio">
            {[0, 25, 50, 75, 100].map((pct, i) => {
              const y = padT + plotH - (pct / 100) * plotH;
              return (
                <g key={pct}>
                  <line x1={padL} y1={y} x2={W - padR} y2={y} stroke={p.grid} strokeDasharray={i === 0 ? undefined : "3 3"} />
                  <text x={padL - 8} y={y + 3.5} textAnchor="end" fill={p.muted} fontSize="10" className="font-mono">
                    {pct}%
                  </text>
                </g>
              );
            })}

            {series.map((d, i) => {
              const tot = Math.max(1, d.submitted + d.needsUser + d.failed);
              const hSub = (d.submitted / tot) * plotH;
              const hUsr = (d.needsUser / tot) * plotH;
              const hFail = (d.failed / tot) * plotH;
              const cx = padL + i * stepX + stepX / 2;
              const x = cx - ratioBarW / 2;
              const isHov = hoverIdx === i;
              return (
                <g key={d.date} onMouseEnter={() => setHoverIdx(i)} className="cursor-pointer">
                  <rect x={x} y={padT + plotH - hSub} width={ratioBarW} height={Math.max(0, hSub - 0.8)} fill={p.sage} opacity={isHov ? 1 : 0.88} />
                  <rect x={x} y={padT + plotH - hSub - hUsr} width={ratioBarW} height={Math.max(0, hUsr - 0.8)} fill={p.ochre} opacity={isHov ? 1 : 0.88} />
                  <rect x={x} y={padT + plotH - hSub - hUsr - hFail} width={ratioBarW} height={Math.max(0, hFail - 0.8)} rx="2" fill={p.terracotta} opacity={isHov ? 1 : 0.88} />
                  {(i % labelStride === 0 || i === series.length - 1) && (
                    <text x={cx} y={H - 6} textAnchor="middle" fill={p.muted} fontSize="10" className="font-mono">
                      {fmtShortDate(d.date)}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        )}
      </div>
    </section>
  );
}

/** Horizontal stacked outcome bars with 85% SLO target marker for ATS systems. */
export function AtsReliabilityPanel({ byAts, p }: { byAts: OpsOverview["applications"]["byAts"]; p: Palette }) {
  const maxTotal = Math.max(...byAts.map((r) => r.total), 1);
  return (
    <section className="rounded-[8px] border p-5" style={{ backgroundColor: p.card, borderColor: p.border }}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-[14px] font-semibold tracking-[-0.01em]" style={{ color: p.ink }}>
            ATS Fill Reliability (7D)
          </h2>
          <p className="mt-0.5 text-[12px]" style={{ color: p.muted }}>
            Outcome distribution vs 85% SLO marker
          </p>
        </div>
        <span className="font-mono text-[11px]" style={{ color: p.muted }}>
          SLO 85%
        </span>
      </div>

      <div className="mt-4 space-y-4">
        {byAts.map((row) => {
          const rate = row.successRate ?? 0;
          const tot = Math.max(1, row.submitted + row.needsUser + row.failed);
          const subPct = (row.submitted / tot) * 100;
          const usrPct = (row.needsUser / tot) * 100;
          const failPct = (row.failed / tot) * 100;
          const rateTone = rate >= 85 ? p.sage : rate >= 70 ? p.ochre : p.terracotta;
          const volShare = Math.round((row.total / maxTotal) * 100);

          return (
            <div key={row.ats}>
              <div className="flex items-baseline justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-medium capitalize" style={{ color: p.ink }}>
                    {row.ats}
                  </span>
                  <span className="font-mono text-[11px] tabular-nums" style={{ color: p.muted }}>
                    {fmtExact(row.total)} runs
                  </span>
                </div>
                <span className="font-mono text-[13px] font-semibold tabular-nums" style={{ color: rateTone }}>
                  {row.successRate !== null ? `${row.successRate}%` : "—"}
                </span>
              </div>
              <div className="relative mt-1.5 h-2.5 w-full overflow-hidden rounded-[3px]" style={{ backgroundColor: p.raised }}>
                <div className="flex h-full w-full">
                  <div style={{ width: `${subPct}%`, backgroundColor: p.sage }} />
                  <div style={{ width: `${usrPct}%`, backgroundColor: p.ochre }} />
                  <div style={{ width: `${failPct}%`, backgroundColor: p.terracotta }} />
                </div>
                <div className="pointer-events-none absolute top-0 bottom-0 w-[1.5px]" style={{ left: "85%", backgroundColor: p.ink, opacity: 0.55 }} title="85% SLO target" />
              </div>
              <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] tabular-nums" style={{ color: p.muted }}>
                <div className="flex items-center gap-2.5">
                  <span style={{ color: p.sage }}>{row.submitted} ok</span>
                  <span style={{ color: p.ochre }}>{row.needsUser} user</span>
                  <span style={{ color: p.terracotta }}>{row.failed} fail</span>
                </div>
                <span>vol {volShare}%</span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3 border-t pt-3 text-[11px]" style={{ borderColor: p.border, color: p.muted }}>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-[2px]" style={{ backgroundColor: p.sage }} />
          Submitted
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-[2px]" style={{ backgroundColor: p.ochre }} />
          Needs User
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-[2px]" style={{ backgroundColor: p.terracotta }} />
          Failed
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-[1.5px]" style={{ backgroundColor: p.ink, opacity: 0.6 }} />
          85% SLO
        </span>
      </div>
    </section>
  );
}
