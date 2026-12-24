import { asyncBufferFromUrl, parquetMetadataAsync, parquetReadObjects, type FileMetaData } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import { USER_AGENT } from "./http.js";

/*
 * Stapply's daily public file of job postings (https://www.stapply.ai/terms, CC0 1.0, read 2026-12-24: any use, also
 * commercial, no attribution asked except for two sources outside the US; reading parts of the files is expected use).
 * The files are Parquet, stored column by column, so a few columns are read with range requests and the file is never
 * downloaded or held in memory as a whole.
 */

const BASE = "https://storage.stapply.ai/jobs/v1/";
export const STAPPLY_MANIFEST_URL = `${BASE}manifest.json`;
const REQUEST_TIMEOUT_MS = 60_000;
const ATTEMPTS = 3;

/** The file is missing, late, changed under us or not what we know how to read. Nothing may be concluded from it. */
export class StapplyFileError extends Error {
  constructor(message: string) { super(message); this.name = "StapplyFileError"; }
}

export type StapplyOptions = {
  /** Replaces the global fetch (tests). */
  fetch?: typeof fetch;
  now?: Date;
  /** Stop after downloading this much. */
  maxBytes: number;
  /** Stop after this long. */
  maxMs: number;
  /** A file older than this is refused. */
  maxAgeMs?: number;
  signal?: AbortSignal;
};

export type RowGroup = { index: number; start: number; rows: number };
export type StapplyFile = {
  updatedAt: Date;
  rows: number;
  groups: RowGroup[];
  /** The one value a text column has in a whole group, by the file's own statistics; null when it varies. */
  constant(group: RowGroup, column: string): string | null;
  /** True when the file's statistics say no row of the group has this flag set. */
  neverTrue(group: RowGroup, column: string): boolean;
  read(group: RowGroup, columns: readonly string[]): Promise<Record<string, unknown>[]>;
  cost(): { bytes: number; requests: number; ms: number };
};

type ManifestEntry = { parquet?: unknown; parquet_size_bytes?: unknown; rows?: unknown };

/**
 * Open one of the files: "all", or a job system's own ("workday"). `columns` maps every column that will be read to its
 * expected type; a missing or different one refuses the file, so a changed format is never read as something it is not.
 */
export async function openStapplyFile(name: string, columns: Record<string, "text" | "flag">, opts: StapplyOptions): Promise<StapplyFile> {
  const doFetch = opts.fetch ?? fetch;
  const now = opts.now ?? new Date();
  const started = Date.now();
  let bytes = 0;
  let requests = 0;
  const headers = { "user-agent": USER_AGENT };

  async function get(url: string, extra: Record<string, string>, accept: (res: Response) => void, limit: number): Promise<ArrayBuffer> {
    for (let attempt = 1; ; attempt++) {
      if (opts.signal?.aborted) throw new StapplyFileError("stopped");
      if (Date.now() - started > opts.maxMs) throw new StapplyFileError(`took longer than ${Math.round(opts.maxMs / 60_000)} minutes`);
      if (bytes + limit > opts.maxBytes) throw new StapplyFileError(`would download more than ${Math.round(opts.maxBytes / 1e6)} MB`);
      requests++;
      try {
        const res = await doFetch(url, { headers: { ...headers, ...extra }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
        if (res.status === 429 || res.status >= 500) {
          await res.body?.cancel().catch(() => {});
          throw new Error(`HTTP ${res.status}`);
        }
        try { accept(res); } catch (err) { await res.body?.cancel().catch(() => {}); throw err; }
        const body = await res.arrayBuffer();
        bytes += body.byteLength;
        return body;
      } catch (err) {
        if (err instanceof StapplyFileError || attempt >= ATTEMPTS) throw err instanceof StapplyFileError ? err : new StapplyFileError(`could not read ${url}: ${err instanceof Error ? err.message : String(err)}`);
        await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      }
    }
  }

  const ok = (res: Response) => { if (res.status !== 200) throw new StapplyFileError(`HTTP ${res.status} for the manifest`); };
  let manifest: { updated_at?: unknown; all?: ManifestEntry; by_ats?: Record<string, ManifestEntry> };
  try { manifest = JSON.parse(new TextDecoder().decode(await get(STAPPLY_MANIFEST_URL, {}, ok, 5e6))); } catch (err) {
    throw err instanceof StapplyFileError ? err : new StapplyFileError("the manifest is not JSON");
  }
  const entry = name === "all" ? manifest.all : manifest.by_ats?.[name];
  const updatedAt = new Date(String(manifest.updated_at));
  const size = Number(entry?.parquet_size_bytes);
  const url = entry?.parquet;
  if (typeof url !== "string" || !url.startsWith(BASE) || !(size > 0) || !(Number(entry?.rows) > 0) || Number.isNaN(updatedAt.getTime())) {
    throw new StapplyFileError(`the manifest does not describe the ${name} file as expected`);
  }
  if (now.getTime() - updatedAt.getTime() > (opts.maxAgeMs ?? 3 * 24 * 3_600_000)) throw new StapplyFileError(`the file is from ${updatedAt.toISOString().slice(0, 10)}`);

  // Every part must come from the same version of the file, and be exactly the part asked for: a server that ignored
  // the range would send gigabytes.
  let etag: string | null = null;
  const buffer: Awaited<ReturnType<typeof asyncBufferFromUrl>> = {
    byteLength: size,
    slice: (from: number, to = size) => get(url, { range: `bytes=${from}-${to - 1}`, ...(etag ? { "if-match": etag } : {}) }, (res) => {
      if (res.status !== 206) throw new StapplyFileError(res.status === 412 ? "the file changed while it was read" : `HTTP ${res.status} for a part of the file`);
      if (res.headers.get("content-range") !== `bytes ${from}-${to - 1}/${size}`) throw new StapplyFileError("the file is not the size the manifest gives");
      const tag = res.headers.get("etag");
      if (etag && tag !== etag) throw new StapplyFileError("the file changed while it was read");
      etag ??= tag;
    }, to - from),
  };

  let metadata: FileMetaData;
  try { metadata = await parquetMetadataAsync(buffer); } catch (err) {
    throw err instanceof StapplyFileError ? err : new StapplyFileError(`not a readable Parquet file: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (Number(metadata.num_rows) !== Number(entry!.rows)) throw new StapplyFileError("the file does not have the number of rows the manifest gives");
  for (const [column, kind] of Object.entries(columns)) {
    const s = metadata.schema.find((e) => e.name === column);
    const fits = kind === "flag" ? s?.type === "BOOLEAN" : s?.type === "BYTE_ARRAY" && (s.logical_type?.type === "STRING" || s.converted_type === "UTF8");
    if (!fits) throw new StapplyFileError(`the file's format changed: column ${column} is ${s ? `${s.type}` : "missing"}`);
  }

  let start = 0;
  const groups = metadata.row_groups.map((g, index) => {
    const group = { index, start, rows: Number(g.num_rows) };
    start += group.rows;
    return group;
  });
  const stats = (group: RowGroup, column: string) => metadata.row_groups[group.index]?.columns.find((c) => c.meta_data?.path_in_schema[0] === column)?.meta_data?.statistics;

  return {
    updatedAt, rows: start, groups,
    constant(group, column) {
      const s = stats(group, column);
      return s && typeof s.min_value === "string" && s.min_value === s.max_value && s.is_min_value_exact !== false && s.is_max_value_exact !== false && Number(s.null_count ?? 1) === 0 ? s.min_value : null;
    },
    neverTrue: (group, column) => stats(group, column)?.max_value === false,
    async read(group, wanted) {
      for (const c of wanted) if (!(c in columns)) throw new Error(`column ${c} was not checked`);
      try {
        const rows = await parquetReadObjects({ file: buffer, metadata, compressors, columns: [...wanted], rowStart: group.start, rowEnd: group.start + group.rows });
        if (rows.length !== group.rows) throw new StapplyFileError("a part of the file has too few rows");
        return rows;
      } catch (err) {
        throw err instanceof StapplyFileError ? err : new StapplyFileError(`a part of the file could not be read: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    cost: () => ({ bytes, requests, ms: Date.now() - started }),
  };
}
