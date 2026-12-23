import type { SeasonPlan } from "../app/utils/plan-types.ts";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import process from "node:process";
import { decryptPlanBlob, encryptPlanBlob } from "../app/utils/plan-crypto.ts";
import { validatePlanReferences } from "../app/utils/plan-entities.ts";
import { parseSeasonPlan } from "../app/utils/plan-types.ts";
import { CliError } from "./errors.ts";

export type LocalPlanSource = {
  kind: "local";
  file: string;
};

export type RemotePlanSource = {
  kind: "remote";
  apiUrl: string;
  key: string;
  planId: string;
  revision: number;
};

export type PlanSource = LocalPlanSource | RemotePlanSource;

export type PlanDocument = {
  plan: SeasonPlan;
  source: PlanSource;
};

export function resolvePlanSource(file: string | undefined, remoteUrl: string | undefined): PlanSource {
  if (file && remoteUrl)
    throw new CliError("CONFLICTING_PLAN_SOURCE", "Use either --file or HELPERPLAN_URL, not both");
  if (file)
    return { kind: "local", file };
  if (!remoteUrl)
    throw new CliError("MISSING_PLAN_SOURCE", "Provide --file <path> or set HELPERPLAN_URL to a shared plan URL");
  return parseRemoteSource(remoteUrl);
}

function parseRemoteSource(value: string): RemotePlanSource {
  let url: URL;
  try {
    url = new URL(value);
  }
  catch {
    throw new CliError("INVALID_OPTION", "HELPERPLAN_URL must be an absolute shared plan URL");
  }

  const planId = /\/(?:plans|api)\/([^/]+)(?:\/|$)/.exec(url.pathname)?.[1];
  if (!planId)
    throw new CliError("INVALID_OPTION", "HELPERPLAN_URL must contain a /plans/<planId> or /api/<planId> path");

  const key = new URLSearchParams(url.hash.replace(/^#/, "")).get("key");
  if (!key)
    throw new CliError("INVALID_OPTION", "HELPERPLAN_URL must include the decryption key in the #key= fragment");

  return {
    kind: "remote",
    apiUrl: new URL(`/api/${planId}`, url.origin).toString(),
    key,
    planId,
    revision: 0,
  };
}

export async function loadPlanDocument(source: PlanSource): Promise<PlanDocument> {
  if (source.kind === "local") {
    let content: string;
    try {
      content = await readFile(source.file, "utf8");
    }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new CliError("NOT_FOUND", `Could not read plan file ${source.file}: ${message}`);
    }

    let input: unknown;
    try {
      input = JSON.parse(content);
    }
    catch {
      throw new CliError("MALFORMED_JSON", `Plan file is not valid JSON: ${source.file}`);
    }

    return { plan: parsePlan(input), source };
  }

  let response: Response;
  try {
    response = await globalThis.fetch(source.apiUrl, { headers: { accept: "application/json" } });
  }
  catch (error) {
    throw new CliError("REMOTE_ERROR", `Could not reach the remote plan server: ${error instanceof Error ? error.message : String(error)}`);
  }

  if (response.status === 404)
    throw new CliError("NOT_FOUND", "Remote plan not found");
  if (!response.ok)
    throw new CliError("REMOTE_ERROR", `Remote plan request failed with status ${response.status}`);

  const payload = await response.json().catch(() => null) as { blob?: unknown; revision?: unknown } | null;
  if (!payload || typeof payload.blob !== "string")
    throw new CliError("INVALID_PLAN", "Remote plan response did not include an encrypted blob");

  const decrypted = await decryptPlanBlob(payload.blob, source.key)
    .catch(() => {
      throw new CliError("INVALID_PLAN", "Could not decrypt the remote plan");
    });

  let input: unknown;
  try {
    input = JSON.parse(decrypted);
  }
  catch {
    throw new CliError("INVALID_PLAN", "Decrypted remote plan is not valid JSON");
  }

  return {
    plan: parsePlan(input),
    source: {
      ...source,
      revision: typeof payload.revision === "number" ? payload.revision : 0,
    },
  };
}

function parsePlan(input: unknown): SeasonPlan {
  try {
    return parseSeasonPlan(input);
  }
  catch (error) {
    throw new CliError("INVALID_PLAN", formatPlanError(error));
  }
}

function formatPlanError(error: unknown): string {
  if (error && typeof error === "object" && "issues" in error && Array.isArray(error.issues)) {
    const issues = error.issues as Array<{ path?: Array<string | number>; message?: unknown }>;
    return issues
      .map(issue => `${issue.path?.join(".") || "plan"}: ${String(issue.message ?? "invalid")}`)
      .join("; ");
  }
  return error instanceof Error ? error.message : String(error);
}

export async function savePlanDocument(document: PlanDocument, now: Date): Promise<void> {
  const next = document.plan;
  next.rev += 1;
  next.lastUpdated = now;

  const serialized = JSON.stringify(next);
  let validated: SeasonPlan;
  try {
    validated = parseSeasonPlan(JSON.parse(serialized));
  }
  catch (error) {
    throw new CliError("VALIDATION", formatPlanError(error));
  }

  if (document.source.kind === "local") {
    await writeAtomically(document.source.file, `${JSON.stringify(validated, null, 2)}\n`);
    return;
  }

  const blob = await encryptPlanBlob(JSON.stringify(validated), document.source.key);
  document.source.revision = await postRemotePlan(document.source.apiUrl, blob, document.source.revision);
}

/** POST an encrypted blob with the expected-revision CAS and return the new revision. */
async function postRemotePlan(apiUrl: string, blob: string, expectedRevision: number): Promise<number> {
  let response: Response;
  try {
    response = await globalThis.fetch(apiUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ blob, expectedRevision }),
    });
  }
  catch (error) {
    throw new CliError("REMOTE_ERROR", `Could not reach the remote plan server: ${error instanceof Error ? error.message : String(error)}`);
  }

  if (response.status === 409) {
    const payload = await response.json().catch(() => null) as { data?: { currentRevision?: unknown } } | null;
    const currentRevision = payload?.data?.currentRevision;
    const detail = typeof currentRevision === "number" ? ` (current revision ${currentRevision})` : "";
    throw new CliError("CONFLICT", `Remote plan changed since it was loaded${detail}; reload and retry`);
  }
  if (!response.ok)
    throw new CliError("REMOTE_ERROR", `Remote plan save failed with status ${response.status}`);

  const payload = await response.json().catch(() => null) as { revision?: unknown } | null;
  return typeof payload?.revision === "number" ? payload.revision : expectedRevision + 1;
}

export type PlanExportResult = {
  path: string;
  rev: number;
  schemaVersion: number;
};

/**
 * Write the loaded plan to a decrypted file. Export never writes to the plan
 * source and keeps `rev` and `lastUpdated` as loaded, so importing the file
 * again is a no-op. A legacy plan is migrated in the exported file only.
 */
export async function exportPlanDocument(plan: SeasonPlan, out: string): Promise<PlanExportResult> {
  const path = resolve(out);
  await writeAtomically(path, `${JSON.stringify(plan, null, 2)}\n`);
  return { path, rev: plan.rev, schemaVersion: plan.schemaVersion };
}

export type RemoteUpdateResult = {
  planId: string;
  revision: number;
  url: string;
};

/**
 * Push a local decrypted plan file to an existing remote shared plan, reusing
 * the URL's key so the original link keeps decrypting the new revision. Verifies
 * the key by decrypting the current remote blob before writing.
 */
export async function updateRemotePlan(remoteUrl: string, file: string): Promise<RemoteUpdateResult> {
  const source = parseRemoteSource(remoteUrl);

  let content: string;
  try {
    content = await readFile(file, "utf8");
  }
  catch (error) {
    throw new CliError("NOT_FOUND", `Could not read plan file ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }

  let input: unknown;
  try {
    input = JSON.parse(content);
  }
  catch {
    throw new CliError("MALFORMED_JSON", `Plan file is not valid JSON: ${file}`);
  }

  const plan = parsePlan(input);
  plan.id = source.planId;

  const issues = validatePlanReferences(plan);
  if (issues.length)
    throw new CliError("VALIDATION", `Plan is invalid: ${issues.join("; ")}`);

  let response: Response;
  try {
    response = await globalThis.fetch(source.apiUrl, { headers: { accept: "application/json" } });
  }
  catch (error) {
    throw new CliError("REMOTE_ERROR", `Could not reach the remote plan server: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (response.status === 404)
    throw new CliError("NOT_FOUND", "Remote plan not found; create it with seed:plan first");
  if (!response.ok)
    throw new CliError("REMOTE_ERROR", `Remote plan request failed with status ${response.status}`);

  const payload = await response.json().catch(() => null) as { blob?: unknown; revision?: unknown } | null;
  if (!payload || typeof payload.blob !== "string")
    throw new CliError("INVALID_PLAN", "Remote plan response did not include an encrypted blob");

  await decryptPlanBlob(payload.blob, source.key).catch(() => {
    throw new CliError("INVALID_PLAN", "The shared URL key does not decrypt the remote plan; wrong key");
  });

  const revision = typeof payload.revision === "number" ? payload.revision : 0;
  const blob = await encryptPlanBlob(JSON.stringify(plan), source.key);
  const nextRevision = await postRemotePlan(source.apiUrl, blob, revision);

  const origin = new URL(source.apiUrl).origin;
  return { planId: source.planId, revision: nextRevision, url: `${origin}/plans/${source.planId}#key=${source.key}` };
}

async function writeAtomically(file: string, content: string): Promise<void> {
  const temporary = join(dirname(file), `.${basename(file)}.${process.pid}.${Date.now()}.tmp`);
  try {
    await writeFile(temporary, content, "utf8");
    await rename(temporary, file);
  }
  catch (error) {
    await unlink(temporary).catch(() => {});
    throw new CliError("IO_ERROR", `Could not write plan file ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
