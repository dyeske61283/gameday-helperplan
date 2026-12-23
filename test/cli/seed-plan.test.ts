import type { AddressInfo } from "node:net";
import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import { webcrypto } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";
import process from "node:process";
import { afterEach, describe, expect, it } from "vitest";
import { decryptPlanBlob, encryptPlanBlob } from "../../app/utils/plan-crypto";

const root = resolve(import.meta.dirname, "../..");
const planId = "f530083d-8c74-4f10-931a-dd877ee7b52c";

type RunResult = { status: number | null; stdout: string; stderr: string };

async function runSeed(env: Record<string, string>, args: string[] = []): Promise<RunResult> {
  const child = spawn(process.execPath, ["scripts/seed-plan.mjs", ...args], {
    cwd: root,
    // eslint-disable-next-line node/no-process-env
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", chunk => stdout += String(chunk));
  child.stderr.on("data", chunk => stderr += String(chunk));
  const status = await new Promise<number | null>((resolveStatus, reject) => {
    child.on("error", reject);
    child.on("close", resolveStatus);
  });
  return { status, stdout, stderr };
}

type PlanServer = {
  origin: string;
  revision: () => number;
  blob: () => string;
  close: () => Promise<void>;
};

async function startPlanServer(): Promise<PlanServer> {
  let blob = "";
  let revision = 0;

  const server = createServer(async (request, response) => {
    if (request.method === "GET") {
      if (!blob) {
        response.statusCode = 404;
        response.end(JSON.stringify({ error: "Plan not found" }));
        return;
      }
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ blob, revision }));
      return;
    }
    if (request.method === "POST") {
      const chunks: Buffer[] = [];
      for await (const chunk of request)
        chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { blob: string; expectedRevision: number };
      if (body.expectedRevision !== revision) {
        response.statusCode = 409;
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ data: { expectedRevision: body.expectedRevision, currentRevision: revision } }));
        return;
      }
      blob = body.blob;
      revision++;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ blob, revision }));
    }
  });

  await new Promise<void>(resolveListen => server.listen(0, "127.0.0.1", resolveListen));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    revision: () => revision,
    blob: () => blob,
    close: () => new Promise<void>((resolveClose, reject) => server.close(error => error ? reject(error) : resolveClose())),
  };
}

const servers: PlanServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => server.close()));
});

/** Legacy zero-IV blob format (no prefix), as the seed script used to write. */
async function encryptLegacy(text: string, k: string): Promise<string> {
  const key = await webcrypto.subtle.importKey(
    "jwk",
    { k, alg: "A128GCM", ext: true, key_ops: ["encrypt", "decrypt"], kty: "oct" },
    { name: "AES-GCM", length: 128 },
    false,
    ["encrypt"],
  );
  const encrypted = await webcrypto.subtle.encrypt(
    { name: "AES-GCM", iv: new Uint8Array(12) },
    key,
    new TextEncoder().encode(text),
  );
  return Buffer.from(encrypted).toString("base64");
}

describe("seed-plan script", () => {
  it("preserves the key on re-seed and refuses missing or wrong keys", async () => {
    const server = await startPlanServer();
    servers.push(server);

    const first = await runSeed({ SEED_BASE_URL: server.origin });
    expect(first.status, first.stderr).toBe(0);
    expect(first.stdout).toContain(`SEED_PLAN_ID=${planId}`);
    const key = /#key=([\w-]+)/.exec(first.stdout)?.[1];
    expect(key).toBeTruthy();
    const firstBlob = server.blob();
    expect(firstBlob.startsWith("v1.")).toBe(true);
    expect(await decryptPlanBlob(firstBlob, key!)).toContain(planId);

    const missing = await runSeed({ SEED_BASE_URL: server.origin });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("SEED_PLAN_KEY");

    const wrong = await runSeed({ SEED_BASE_URL: server.origin, SEED_PLAN_KEY: "BAAAAAAAAAAAAAAAAAAAAA" });
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toContain("does not match");

    const reseed = await runSeed({ SEED_BASE_URL: server.origin, SEED_PLAN_KEY: key! });
    expect(reseed.status, reseed.stderr).toBe(0);
    expect(server.revision()).toBe(2);
    const reseedBlob = server.blob();
    expect(reseedBlob.startsWith("v1.")).toBe(true);
    expect(reseedBlob).not.toBe(firstBlob);
    expect(await decryptPlanBlob(reseedBlob, key!)).toContain(planId);
    expect(/SEED_PLAN_URL=(\S+)/.exec(reseed.stdout)?.[1]).toBe(`${server.origin}/plans/${planId}#key=${key}`);

    const reseedFlag = await runSeed({ SEED_BASE_URL: server.origin }, ["--key", key!]);
    expect(reseedFlag.status, reseedFlag.stderr).toBe(0);
    expect(server.revision()).toBe(3);
    expect(server.blob()).not.toBe(reseedBlob);
  });

  it("emits --json with planId, revision, and url", async () => {
    const server = await startPlanServer();
    servers.push(server);

    const seeded = await runSeed({ SEED_BASE_URL: server.origin }, ["--json"]);
    expect(seeded.status, seeded.stderr).toBe(0);
    const output = JSON.parse(seeded.stdout) as { planId: string; revision: number; url: string };
    expect(output).toMatchObject({ planId, revision: 1 });
    expect(output.url.startsWith(`${server.origin}/plans/${planId}#key=`)).toBe(true);
  });

  it("reseeds existing legacy and v1 blobs, rotating the IV each write", async () => {
    const server = await startPlanServer();
    servers.push(server);
    const key = "AAAAAAAAAAAAAAAAAAAAAA";
    const planText = JSON.stringify(JSON.parse(await readFile(resolve(root, "test/fixtures/plan-2025-2026.json"), "utf8")));

    async function seedBlob(blob: string) {
      const response = await fetch(`${server.origin}/api/${planId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ blob, expectedRevision: server.revision() }),
      });
      expect(response.ok).toBe(true);
    }

    await seedBlob(await encryptLegacy(planText, key));
    const fromLegacy = await runSeed({ SEED_BASE_URL: server.origin, SEED_PLAN_KEY: key });
    expect(fromLegacy.status, fromLegacy.stderr).toBe(0);
    const legacyBlob = server.blob();
    expect(legacyBlob.startsWith("v1.")).toBe(true);
    expect(await decryptPlanBlob(legacyBlob, key)).toBe(planText);

    await seedBlob(await encryptPlanBlob(planText, key));
    const fromV1 = await runSeed({ SEED_BASE_URL: server.origin, SEED_PLAN_KEY: key });
    expect(fromV1.status, fromV1.stderr).toBe(0);
    const v1Blob = server.blob();
    expect(v1Blob.startsWith("v1.")).toBe(true);
    expect(await decryptPlanBlob(v1Blob, key)).toBe(planText);
    expect(v1Blob).not.toBe(legacyBlob);
  });
});
