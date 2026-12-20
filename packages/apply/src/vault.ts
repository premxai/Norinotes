import { createCipheriv, createDecipheriv, randomBytes, randomInt } from "node:crypto";
import { and, atsAccounts, eq, inboxAddresses, profiles, type Db } from "@norinote/db";

import type { AtsType } from "@norinote/shared";

export type TenantAccount = NonNullable<Awaited<ReturnType<ReturnType<typeof tenantAccount>>>>;
export type PortalAts = AtsType | "jazzhr" | "successfactors" | "dayforce";

type Envelope = Pick<typeof atsAccounts.$inferSelect, "passwordCiphertext" | "iv" | "authTag" | "keyVersion">;

function masterKey() {
  const encoded = process.env.VAULT_MASTER_KEY ?? "";
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32 || key.toString("base64") !== encoded) throw new Error("Invalid vault key");
  return key;
}

function seal(key: Buffer, data: Buffer, aad: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad));
  const body = Buffer.concat([cipher.update(data), cipher.final()]);
  return { iv, body, tag: cipher.getAuthTag() };
}

function open(key: Buffer, iv: Buffer, body: Buffer, tag: Buffer, aad: string) {
  const cipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(aad));
  cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(body), cipher.final()]);
}

/** v1 payload: wrapping nonce, tag, wrapped 32-byte data key, then the encrypted password. */
export function encryptSecret(secret: string, binding: string): Envelope {
  const key = randomBytes(32);
  const wrap = seal(masterKey(), key, binding);
  const data = seal(key, Buffer.from(secret), binding);
  return {
    passwordCiphertext: Buffer.concat([wrap.iv, wrap.tag, wrap.body, data.body]).toString("base64"),
    authTag: data.tag.toString("base64"), iv: data.iv.toString("base64"), keyVersion: 1,
  };
}

export function decryptSecret(row: Envelope, binding: string): string {
  if (row.keyVersion !== 1) throw new Error("Unsupported vault key version");
  const data = Buffer.from(row.passwordCiphertext, "base64");
  const key = open(masterKey(), data.subarray(0, 12), data.subarray(28, 60), data.subarray(12, 28), binding);
  return open(key, Buffer.from(row.iv, "base64"), data.subarray(60), Buffer.from(row.authTag, "base64"), binding).toString();
}

export function generatePortalPassword() {
  const sets = ["ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnpqrstuvwxyz", "23456789", "!@#$%*"];
  const pick = (s: string) => s[randomInt(s.length)]!;
  const chars = sets.map(pick);
  while (chars.length < 16) chars.push(pick(sets.join("")));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join("");
}

const binding = (userId: string, host: string, email: string) => JSON.stringify([userId, host, email]);

export async function getTenantAccount(db: Db, userId: string, host: string) {
  const [row] = await db.select().from(atsAccounts)
    .where(and(eq(atsAccounts.userId, userId), eq(atsAccounts.tenantHost, host)));
  return row;
}

export async function saveTenantAccount(db: Db, userId: string, tenantHost: string, email: string, password: string, atsType: PortalAts, companyName?: string) {
  const [saved] = await db.insert(atsAccounts).values({
    userId, tenantHost, email, companyName, atsType,
    ...encryptSecret(password, binding(userId, tenantHost, email)),
  }).onConflictDoNothing().returning({ id: atsAccounts.id });
  return saved?.id;
}

export async function markAccountVerified(db: Db, userId: string, id: string) {
  await db.update(atsAccounts).set({ status: "verified", lastUsedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(atsAccounts.userId, userId), eq(atsAccounts.id, id)));
}

export function tenantAccount(db: Db, userId: string, atsType: PortalAts, companyName?: string) {
  return async (host: string) => {
    const [profile] = await db.select({ preferences: profiles.preferences }).from(profiles).where(eq(profiles.userId, userId));
    const inbox = profile?.preferences.inbox as { useInboxEmail?: boolean } | undefined;
    if (profile?.preferences.allowAccountCreation !== true || inbox?.useInboxEmail === false) return null;
    const row = await getTenantAccount(db, userId, host);
    if (row && (row.atsType !== atsType || !["pending", "verified"].includes(row.status))) return null;
    const addresses = await db.select().from(inboxAddresses).where(eq(inboxAddresses.userId, userId));
    const email = addresses.find(({ address }) => /^[^@\s]+@in\.norinote\.xyz$/i.test(address) && (!row || address === row.email))?.address;
    if (!email) return null;
    const password = row ? decryptSecret(row, binding(userId, host, email)) : generatePortalPassword();
    let id = row?.id;
    const attestations = profile.preferences.attestations as Record<string, unknown> | undefined;
    return {
      email, password, create: !row,
      terms: attestations?.terms === true,
      privacy: attestations?.privacy === true,
      async reserve() {
        id ??= await saveTenantAccount(db, userId, host, email, password, atsType, companyName);
        return !!id;
      },
      async rejected() {
        if (row || !id) return;
        await db.delete(atsAccounts).where(and(eq(atsAccounts.userId, userId), eq(atsAccounts.id, id), eq(atsAccounts.status, "pending")));
      },
      async rotate(newPassword: string) {
        if (row?.status !== "verified") return false;
        const [updated] = await db.update(atsAccounts).set({
          ...encryptSecret(newPassword, binding(userId, host, email)), updatedAt: new Date(),
        }).where(and(eq(atsAccounts.id, row.id), eq(atsAccounts.userId, userId),
          eq(atsAccounts.status, "verified"), eq(atsAccounts.passwordCiphertext, row.passwordCiphertext)))
          .returning({ id: atsAccounts.id });
        return !!updated;
      },
      canReset: row?.status === "verified",
      async verified() {
        if (id) await markAccountVerified(db, userId, id);
      },
    };
  };
}
