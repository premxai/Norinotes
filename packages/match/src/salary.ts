/**
 * Salary benchmarks on jobs: p25 / median / p90, sample size, and % disclosing.
 */

import { annualizePay, type PayLike } from "@norinote/shared";

// Lives in @norinote/shared, so the collector (ingest) can use it too.
export { annualizePay };
export type { PayLike };

export type SalaryBenchmark = {
  currency: "USD";
  totalJobs: number;
  sampleSize: number;
  disclosingPct: number;
  p25: number | null;
  median: number | null;
  p75: number | null;
  p90: number | null;
};

function percentile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  if (sorted.length === 1) return sorted[0]!;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const weight = idx - lo;
  return Math.round(sorted[lo]! * (1 - weight) + sorted[hi]! * weight);
}

/**
 * Summarizes disclosed salary ranges across a set of jobs into p25, median, p75, p90,
 * sample size, and % disclosing.
 */
export function summarizeSalaryBenchmarks(pays: readonly (PayLike | null | undefined)[]): SalaryBenchmark {
  const totalJobs = pays.length;
  const midpoints: number[] = [];
  for (const p of pays) {
    const ann = annualizePay(p);
    if (ann) midpoints.push(ann.midpoint);
  }
  midpoints.sort((a, b) => a - b);
  const sampleSize = midpoints.length;
  const disclosingPct = totalJobs > 0 ? Math.round((sampleSize / totalJobs) * 100) : 0;

  return {
    currency: "USD",
    totalJobs,
    sampleSize,
    disclosingPct,
    p25: percentile(midpoints, 0.25),
    median: percentile(midpoints, 0.5),
    p75: percentile(midpoints, 0.75),
    p90: percentile(midpoints, 0.9),
  };
}
