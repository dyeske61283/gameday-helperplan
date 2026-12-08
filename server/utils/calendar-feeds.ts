import type { SeasonPlan } from "../../app/utils/plan-types.ts";
import z from "zod";
import { decryptPlanBlob } from "../../app/utils/plan-crypto.ts";
import { parseSeasonPlan } from "../../app/utils/plan-types.ts";

const FeedTokenPayloadSchema = z.discriminatedUnion("scope", [
  z.strictObject({
    planId: z.uuid(),
    scope: z.literal("matches"),
    planKey: z.string().min(1).max(100),
    expiresAt: z.number().int().positive(),
  }),
  z.strictObject({
    planId: z.uuid(),
    scope: z.literal("member-duties"),
    memberId: z.string().min(1).max(200),
    planKey: z.string().min(1).max(100),
    expiresAt: z.number().int().positive(),
  }),
]);

export type FeedTokenPayload = z.infer<typeof FeedTokenPayloadSchema>;

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array {
  if (!/^[\w-]+$/.test(value) || value.length % 4 === 1)
    throw new Error("Invalid encoded value");
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(base64);
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

async function importTokenKey(secret: string): Promise<CryptoKey> {
  if (secret.length < 32)
    throw new Error("Calendar feed secret is not configured");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function sealFeedToken(input: unknown, secret: string): Promise<string> {
  const payload = FeedTokenPayloadSchema.parse(input);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await importTokenKey(secret);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(JSON.stringify(payload)),
  );
  const bytes = new Uint8Array(iv.length + ciphertext.byteLength);
  bytes.set(iv);
  bytes.set(new Uint8Array(ciphertext), iv.length);
  return toBase64Url(bytes);
}

export async function openFeedToken(token: string, secret: string, now = Date.now()): Promise<FeedTokenPayload | null> {
  try {
    if (token.length > 4096)
      return null;
    const bytes = fromBase64Url(token);
    if (bytes.length < 29)
      return null;
    const key = await importTokenKey(secret);
    const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, key, bytes.slice(12));
    const payload = FeedTokenPayloadSchema.parse(JSON.parse(new TextDecoder().decode(plaintext)));
    return payload.expiresAt <= now ? null : payload;
  }
  catch {
    return null;
  }
}

export async function decryptPlan(blob: string, planKey: string): Promise<SeasonPlan> {
  return parseSeasonPlan(JSON.parse(await decryptPlanBlob(blob, planKey)));
}

/** HTTPS is enforced outside development; feeds carry bearer tokens. */
export function isInsecureRequest(protocol: string, isDev: boolean): boolean {
  return !isDev && protocol !== "https";
}

/** Log a feed failure without tokens, keys, or plaintext. */
export function logFeedError(context: string, error: unknown): void {
  const details = error instanceof Error
    ? { name: error.name, message: error.message }
    : { name: "UnknownError" };
  console.error(context, details);
}
