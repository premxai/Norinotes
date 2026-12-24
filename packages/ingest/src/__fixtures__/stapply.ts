import { parquetWriteBuffer } from "hyparquet-writer";

type Entry = Record<string, unknown>;
export type StapplyManifest = { updated_at?: unknown; all?: Entry; by_ats: Record<string, Entry> };
export type StapplyRow = Record<string, string | boolean | null>;
type Changes = {
  /** Changes the manifest before it is served. */
  manifest?: (m: StapplyManifest) => void;
  /** Looks at every request for the data file; a returned response replaces the real one. */
  onPart?: (range: string, count: number, headers: Record<string, string>) => Response | undefined;
};

/** A stand-in for Stapply's public files: `name` ("all" or a system) holding `rows`, served with range requests. */
export function stapplyServer(name: string, rows: StapplyRow[], updatedAt: Date, opts: Changes & { rowGroupSize?: number; flags?: string[] } = {}) {
  const flags = opts.flags ?? ["is_stale"];
  const file = new Uint8Array(parquetWriteBuffer({
    columnData: Object.keys(rows[0]!).map((c) => ({ name: c, data: rows.map((r) => r[c] ?? null), type: flags.includes(c) ? "BOOLEAN" as const : "STRING" as const })),
    rowGroupSize: opts.rowGroupSize ?? 10,
  }));
  const url = `https://storage.stapply.ai/jobs/v1/${name === "all" ? "all" : `${name}/jobs`}.parquet`;
  const entry = { parquet: url, parquet_size_bytes: file.byteLength, rows: rows.length };
  const manifest: StapplyManifest = { updated_at: updatedAt.toISOString(), all: entry, by_ats: { [name]: entry } };
  opts.manifest?.(manifest);
  const parts: string[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string>;
    if (String(input).endsWith("manifest.json")) return new Response(JSON.stringify(manifest));
    if (String(input) !== url) return new Response("", { status: 404 });
    const range = headers.range ?? "";
    parts.push(range);
    const changed = opts.onPart?.(range, parts.length, headers);
    if (changed) return changed;
    const [, from, to] = /^bytes=(\d+)-(\d+)$/.exec(range)!.map(Number) as [number, number, number];
    return new Response(file.slice(from, to + 1), { status: 206, headers: { "content-range": `bytes ${from}-${to}/${file.byteLength}`, etag: '"v1"' } });
  }) as typeof globalThis.fetch;
  return { fetch, parts, size: file.byteLength };
}
