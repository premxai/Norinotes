import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { resumeOriginals } from "@norinote/db";
import { HttpError, notFound } from "./http.js";
import type { Ctx } from "./types.js";

export type Original = { name: string; bytes: Uint8Array };
type Stored = Omit<typeof resumeOriginals.$inferSelect, "createdAt" | "version">;
const prefix = ({ userId, id }: Stored) => `resumes/${userId}/originals/${id}/`;
const binding = (row: Stored) => Buffer.from(JSON.stringify([prefix(row), row.filename, row.byteSize, row.sha256]));

function store(ctx: Ctx) {
  if (!ctx.files && ctx.config.production) throw new HttpError(503, "Resume storage is unavailable. Try again later or paste the text.");
  return ctx.files;
}

// Only the owner-scoped database row holds the random key. Cascading account deletion
// destroys it even if the object store is temporarily unavailable during cleanup.
export async function saveOriginal(ctx: Ctx, userId: string, { name, bytes }: Original): Promise<Stored> {
  const files = store(ctx);
  const safe = Array.from(name.replace(/[\p{C}\\/]/gu, "_")).slice(-200).join("");
  const filename = /\.(pdf|docx|txt|md|markdown|text)$/i.test(safe) ? safe : "resume.txt";
  const key = randomBytes(32);
  const row = {
    userId, id: randomUUID(), filename, byteSize: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"), fileKey: key.toString("base64"),
  };
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(binding(row));
  const body = Buffer.concat([iv, cipher.update(bytes), cipher.final(), cipher.getAuthTag()]);
  const object = prefix(row) + "original.enc";
  if (files) {
    await files.put(object, body, "application/octet-stream");
  } else {
    const file = path.join(ctx.config.artifactsDir, object);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, body, { mode: 0o600 });
  }
  return row;
}

export async function openOriginal(ctx: Ctx, row: Stored) {
  const files = store(ctx);
  const object = prefix(row) + "original.enc";
  const data = files ? await files.get(object) : await readFile(path.join(ctx.config.artifactsDir, object));
  if (!data) throw notFound();
  const cipher = createDecipheriv("aes-256-gcm", Buffer.from(row.fileKey, "base64"), data.subarray(0, 12), { authTagLength: 16 });
  cipher.setAAD(binding(row));
  cipher.setAuthTag(data.subarray(-16));
  return Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]);
}

export async function removeOriginal(ctx: Ctx, row: Stored) {
  const files = store(ctx);
  if (files) await files.deletePrefix(prefix(row));
  else await rm(path.join(ctx.config.artifactsDir, prefix(row)), { recursive: true, force: true });
}
