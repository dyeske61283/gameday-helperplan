import { Buffer } from "node:buffer";
import { webcrypto } from "node:crypto";
import fs from "node:fs/promises";
import process from "node:process";
/* eslint-disable no-console, node/no-process-env */

const argv = process.argv.slice(2);
const json = argv.includes("--json");
const keyIndex = argv.indexOf("--key");
const key = (keyIndex >= 0 ? argv[keyIndex + 1] : undefined) ?? process.env.SEED_PLAN_KEY;
if (keyIndex >= 0 && argv[keyIndex + 1] === undefined && process.env.SEED_PLAN_KEY === undefined) {
  console.error("Usage: --key requires a value");
  process.exit(1);
}
const positionals = argv.filter((argument, index) =>
  argument !== "--json"
  && argument !== "--key"
  && !(keyIndex >= 0 && index === keyIndex + 1));

const baseUrl = process.env.SEED_BASE_URL || positionals[0];
const planPath = process.env.SEED_PLAN_PATH || positionals[1] || "test/fixtures/plan-2025-2026.json";

async function importKey(k) {
  return webcrypto.subtle.importKey(
    "jwk",
    { k, alg: "A128GCM", ext: true, key_ops: ["encrypt", "decrypt"], kty: "oct" },
    { name: "AES-GCM", length: 128 },
    false,
    ["encrypt", "decrypt"],
  );
}

const PREFIX = "v1.";

// Decrypts the versioned (v1.<iv><ciphertext>) format the app and CLI produce,
// plus the legacy zero-IV blob format from before key preservation.
async function decryptBlob(blob, k) {
  const key = await importKey(k);
  const versioned = blob.startsWith(PREFIX);
  const data = Buffer.from(versioned ? blob.slice(PREFIX.length) : blob, "base64");
  const iv = versioned ? data.subarray(0, 12) : new Uint8Array(12);
  const ciphertext = versioned ? data.subarray(12) : data;
  return webcrypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
}

async function main() {
  if (!baseUrl)
    throw new Error("Usage: SEED_BASE_URL=https://example.com pnpm seed:plan");

  const plan = JSON.parse(await fs.readFile(planPath, "utf8"));
  if (process.env.SEED_PLAN_ID)
    plan.id = process.env.SEED_PLAN_ID;

  const planUrl = `${baseUrl.replace(/\/$/, "")}/api/${plan.id}`;
  const currentResponse = await fetch(planUrl);
  if (!currentResponse.ok && currentResponse.status !== 404)
    throw new Error(`Could not read existing plan: ${currentResponse.status} ${await currentResponse.text()}`);
  const existing = currentResponse.ok ? await currentResponse.json() : null;
  const expectedRevision = existing?.revision ?? 0;

  // Caller-supplied key is preserved; a fresh plan still gets a generated key.
  let keyK;
  if (key) {
    if (existing?.blob) {
      try {
        await decryptBlob(existing.blob, key);
      }
      catch {
        throw new Error(`SEED_PLAN_KEY does not match the existing plan ${plan.id}; refusing to re-seed with a key that would break the shared link`);
      }
    }
    keyK = key;
  }
  else if (existing) {
    throw new Error(`Plan ${plan.id} already exists (revision ${expectedRevision}); set SEED_PLAN_KEY (or --key) to preserve the shared link, or seed a new plan id`);
  }
  else {
    const generated = await webcrypto.subtle.generateKey({ name: "AES-GCM", length: 128 }, true, ["encrypt", "decrypt"]);
    const jwk = await webcrypto.subtle.exportKey("jwk", generated);
    keyK = jwk.k;
  }

  const cryptoKey = await importKey(keyK);
  const payload = new TextEncoder().encode(JSON.stringify(plan));
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const encrypted = await webcrypto.subtle.encrypt({ name: "AES-GCM", iv }, cryptoKey, payload);
  const blob = `${PREFIX}${Buffer.concat([Buffer.from(iv), Buffer.from(encrypted)]).toString("base64")}`;

  const response = await fetch(planUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ blob, expectedRevision }),
  });
  if (!response.ok)
    throw new Error(`Seeding ${plan.id} failed: ${response.status} ${await response.text()}`);

  const revision = (await response.json()).revision ?? expectedRevision + 1;
  const link = `${baseUrl.replace(/\/$/, "")}/plans/${plan.id}#key=${keyK}`;

  if (json) {
    console.log(JSON.stringify({ planId: plan.id, revision, url: link }));
  }
  else {
    console.log(`SEED_PLAN_ID=${plan.id}`);
    console.log(`SEED_PLAN_URL=${link}`);
  }
}

main().catch((error) => {
  console.error(`seed-plan: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
