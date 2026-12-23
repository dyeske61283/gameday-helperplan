import type { AddressInfo } from "node:net";
import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import { copyFile, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { afterEach, describe, expect, it } from "vitest";
import { decryptPlanBlob, encryptPlanBlob } from "../../app/utils/plan-crypto";

const root = resolve(import.meta.dirname, "../..");
const fixturePath = resolve(root, "test/fixtures/legacy-plan-v1.json");

type RunResult = { status: number | null; stdout: string; stderr: string };

async function run(args: string[], options: { env?: Record<string, string>; input?: string } = {}): Promise<RunResult> {
  const child = spawn(process.execPath, ["cli/helperplan.ts", ...args], {
    cwd: root,
    // eslint-disable-next-line node/no-process-env
    env: { ...process.env, HELPERPLAN_URL: "", ...options.env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", chunk => stdout += String(chunk));
  child.stderr.on("data", chunk => stderr += String(chunk));
  child.stdin.end(options.input ?? "");

  const status = await new Promise<number | null>((resolveStatus, reject) => {
    child.on("error", reject);
    child.on("close", resolveStatus);
  });
  return { status, stdout, stderr };
}

function parseJson<T>(value: string): T {
  return JSON.parse(value) as T;
}

async function withPlanFile(): Promise<{ directory: string; file: string }> {
  const directory = await mkdtemp(join(tmpdir(), "helperplan-cli-"));
  const file = join(directory, "plan.json");
  await copyFile(fixturePath, file);
  return { directory, file };
}

const tempDirectories: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirectories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

describe("helperplan CLI", () => {
  it("runs a multi-command local season simulation with deterministic time", async () => {
    const { directory, file } = await withPlanFile();
    tempDirectories.push(directory);
    const now = "2026-10-25T12:00:00.000Z";

    async function json(args: string[]) {
      const withNow = args.includes("--now") ? args : [...args, "--now", now];
      const result = await run([...withNow, "--file", file, "--json"]);
      expect(result.status, result.stderr).toBe(0);
      expect(result.stderr).toBe("");
      return parseJson<{ command: string; result: any }>(result.stdout);
    }

    const edited = await json(["plan", "edit", "--season", "2026/2027"]);
    expect(edited.result.rev).toBe(2);
    const skill = (await json(["skills", "add", "--name", "Referee license"])).result;
    const role = (await json(["config", "roles", "add", "--name", "Referee", "--scope", "match", "--required-skill", skill.id])).result;
    const team = (await json(["teams", "add", "--name", "Men 1"])).result;
    const helperTeam = (await json(["teams", "add", "--name", "Helper Team"])).result;
    const helper = (await json(["members", "add", "--name", "Alice", "--team-ids", helperTeam.id, "--skill-ids", skill.id])).result;
    const helper2 = (await json(["members", "add", "--name", "Bob", "--team-ids", helperTeam.id, "--skill-ids", skill.id])).result;
    const location = (await json(["config", "locations", "add", "--name", "Main Hall"])).result;
    const match = (await json(["matches", "add", "--time", "2026-11-01T18:00:00.000Z", "--home-team", team.id, "--away-team", "Visitors", "--helper-team", helperTeam.id])).result;
    const gameday = (await json(["gamedays", "add", "--date", "2026-11-01", "--location", location.id, "--closing-time", "18:00", "--match-ids", match.id])).result;
    const matchDuty = (await json(["matches", "duties", "add", match.id, "--role", role.id])).result;
    await json(["matches", "duties", "add", match.id, "--role", role.id]);
    const gamedayDuty = (await json(["gamedays", "duties", "add", gameday.id, "--role", "volunteer"])).result;

    expect(matchDuty.assignmentStatus).toBe("OPEN");
    expect(gamedayDuty.id).toMatch(/^duty-/);

    await json(["assign", "--match", match.id, "--duty", matchDuty.id, "--member", helper.id]);
    await json(["assign", "--gameday", gameday.id, "--duty", gamedayDuty.id, "--member", helper2.id]);
    const auto = (await json(["auto-assign", "match", match.id])).result;
    expect(auto.assignedCount).toBe(1);
    expect(auto.unassignedSlotIds).toEqual([]);

    const completed = (await json(["complete-assignments", "--now", "2026-11-02T12:00:00.000Z"])).result;
    expect(completed.completedCount).toBe(5);

    const duties = (await json(["matches", "duties", "list", match.id])).result;
    expect(duties.map((duty: { assignmentStatus: string }) => duty.assignmentStatus)).toEqual(["COMPLETED", "COMPLETED"]);
    const gamedayDuties = (await json(["gamedays", "duties", "list", gameday.id])).result;
    expect(gamedayDuties[0].assignmentStatus).toBe("COMPLETED");

    const reopened = (await json(["unassign", "--match", match.id, "--duty", matchDuty.id])).result;
    expect(reopened.assignmentStatus).toBe("OPEN");

    const shown = (await json(["plan", "show"])).result;
    expect(shown.season).toBe("2026/2027");
    expect(shown.rev).toBeGreaterThan(1);
    expect(await readdir(directory)).toEqual(["plan.json"]);
  });

  it("returns human output by default and structured errors with nonzero exits", async () => {
    const { directory, file } = await withPlanFile();
    tempDirectories.push(directory);

    const human = await run(["teams", "list", "--file", file]);
    expect(human.status).toBe(0);
    expect(human.stdout).toContain("team-1\tMigration Team");

    const missing = await run(["teams", "show", "missing", "--file", file]);
    expect(missing.status).toBe(1);
    expect(missing.stdout).toBe("");
    expect(missing.stderr).toContain("NOT_FOUND");

    const jsonMissing = await run(["teams", "show", "missing", "--file", file, "--json"]);
    expect(jsonMissing.status).toBe(1);
    expect(jsonMissing.stdout).toBe("");
    expect(parseJson<{ error: { code: string; message: string } }>(jsonMissing.stderr)).toEqual({
      error: { code: "NOT_FOUND", message: "Team not found: missing" },
    });

    const bothSources = await run(["teams", "list", "--file", file], { env: { HELPERPLAN_URL: "https://example.com/plans/id#key=secret" } });
    expect(bothSources.status).toBe(1);
    expect(bothSources.stderr).toContain("CONFLICTING_PLAN_SOURCE");
    expect(bothSources.stderr).not.toContain("secret");

    const badNow = await run(["teams", "list", "--file", file, "--now", "yesterday"]);
    expect(badNow.status).toBe(1);
    expect(badNow.stderr).toContain("INVALID_OPTION");

    const badDate = await run(["matches", "add", "--time", "2026-02-30T18:00:00.000Z", "--home-team", "team-1", "--away-team", "Guests", "--file", file, "--json"]);
    expect(badDate.status).toBe(1);
    expect(parseJson<{ error: { code: string; message: string } }>(badDate.stderr).error).toMatchObject({ code: "VALIDATION" });
    expect(parseJson<{ error: { message: string } }>(badDate.stderr).error.message).toContain("valid ISO date-time");

    const extra = await run(["teams", "show", "team-1", "junk", "--file", file, "--json"]);
    expect(extra.status).toBe(1);
    expect(parseJson<{ error: { code: string } }>(extra.stderr).error.code).toBe("USAGE");
  });

  it("requires --yes for non-interactive deletes and never persists rejected deletions", async () => {
    const { directory, file } = await withPlanFile();
    tempDirectories.push(directory);
    const added = await run(["teams", "add", "--name", "Temporary", "--file", file, "--json", "--now", "2026-10-25T12:00:00.000Z"]);
    const team = parseJson<{ result: { id: string } }>(added.stdout).result;
    const before = await readFile(file, "utf8");

    const rejected = await run(["teams", "delete", team.id, "--file", file], { input: "y\n" });
    expect(rejected.status).toBe(1);
    expect(rejected.stderr).toContain("CONFIRMATION_REQUIRED");
    expect(await readFile(file, "utf8")).toBe(before);

    const referenced = await run(["teams", "delete", "team-1", "--file", file, "--yes", "--json"]);
    expect(referenced.status).toBe(1);
    expect(parseJson<{ error: { code: string } }>(referenced.stderr).error.code).toBe("REFERENCE_CONFLICT");
    expect(await readFile(file, "utf8")).toBe(before);

    const deleted = await run(["teams", "delete", team.id, "--file", file, "--yes", "--json"]);
    expect(deleted.status).toBe(0);
    expect(parseJson<{ result: { id: string } }>(deleted.stdout).result.id).toBe(team.id);
    expect(await readFile(file, "utf8")).not.toContain(team.id);
  });

  it("unwinds completed duties and linked schedules without leaving a deletion dead end", async () => {
    const { directory, file } = await withPlanFile();
    tempDirectories.push(directory);

    async function json(args: string[]) {
      const result = await run([...args, "--file", file, "--json"]);
      expect(result.status, result.stderr).toBe(0);
      return parseJson<{ command: string; result: any }>(result.stdout).result;
    }

    const completed = await json(["complete-assignments", "--now", "2026-10-26T12:00:00.000Z"]);
    expect(completed.completedCount).toBe(2);
    await json(["unassign", "--match", "match-1", "--duty", "match-slot-assigned"]);
    await json(["unassign", "--gameday", "gameday-1", "--duty", "gameday-slot-1"]);

    const blocked = await run(["matches", "delete", "match-1", "--file", file, "--yes", "--json"]);
    expect(blocked.status).toBe(1);
    expect(parseJson<{ error: { message: string } }>(blocked.stderr).error.message).toContain("unlink the match from its gameday first");

    await json(["gamedays", "edit", "gameday-1", "--match-ids", ""]);
    await json(["matches", "delete", "match-1", "--yes"]);
    await json(["gamedays", "delete", "gameday-1", "--yes"]);
    await json(["members", "delete", "eligible", "--yes"]);
    await json(["teams", "delete", "team-1", "--yes"]);
    await json(["config", "roles", "delete", "timekeeper", "--yes"]);
    await json(["skills", "delete", "esb", "--yes"]);

    const validated = await json(["validate"]);
    expect(validated.valid).toBe(true);
  });

  it("validates legacy plans without writing and keeps invalid-plan errors one line", async () => {
    const { directory, file } = await withPlanFile();
    tempDirectories.push(directory);
    const before = await readFile(file, "utf8");

    const validated = await run(["validate", "--file", file, "--json"]);
    expect(validated.status, validated.stderr).toBe(0);
    expect(parseJson<{ result: { schemaVersion: number } }>(validated.stdout).result.schemaVersion).toBe(2);
    expect(await readFile(file, "utf8")).toBe(before);
    expect(JSON.parse(before).schemaVersion).toBe(1);

    const invalidFile = join(directory, "invalid.json");
    const invalidPlan = JSON.parse(before);
    invalidPlan.schemaVersion = 2;
    await writeFile(invalidFile, JSON.stringify(invalidPlan));
    const invalid = await run(["plan", "show", "--file", invalidFile, "--json"]);
    expect(invalid.status).toBe(1);
    const error = parseJson<{ error: { code: string; message: string } }>(invalid.stderr).error;
    expect(error.code).toBe("INVALID_PLAN");
    expect(error.message).not.toContain("\n");
  });

  it("loads and saves remote encrypted plans with expected-revision CAS and no retry", async () => {
    const plan = JSON.parse(await readFile(fixturePath, "utf8"));
    const key = "AAAAAAAAAAAAAAAAAAAAAA";
    let blob = await encryptPlanBlob(JSON.stringify(plan), key);
    let revision = 3;
    let forceConflict = false;
    let postCount = 0;

    const server = createServer(async (request, response) => {
      if (request.method === "GET") {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ blob, revision }));
        return;
      }
      if (request.method === "POST") {
        postCount++;
        const chunks: Buffer[] = [];
        for await (const chunk of request)
          chunks.push(Buffer.from(chunk));
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { blob: string; expectedRevision: number };
        if (forceConflict || body.expectedRevision !== revision) {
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
    const remoteUrl = `http://127.0.0.1:${port}/plans/${plan.id}#key=${key}`;

    try {
      const added = await run(["teams", "add", "--name", "Remote Team", "--json"], { env: { HELPERPLAN_URL: remoteUrl } });
      expect(added.status, added.stderr).toBe(0);
      expect(added.stdout).not.toContain(key);
      expect(added.stderr).not.toContain(key);
      expect(revision).toBe(4);

      const listed = await run(["teams", "list", "--json"], { env: { HELPERPLAN_URL: remoteUrl } });
      expect(parseJson<{ result: Array<{ name: string }> }>(listed.stdout).result.map(team => team.name)).toContain("Remote Team");

      forceConflict = true;
      const conflict = await run(["teams", "add", "--name", "Lost", "--json"], { env: { HELPERPLAN_URL: remoteUrl } });
      expect(conflict.status).toBe(1);
      expect(conflict.stdout).toBe("");
      expect(conflict.stderr).not.toContain(key);
      expect(parseJson<{ error: { code: string; message: string } }>(conflict.stderr).error.code).toBe("CONFLICT");
      expect(postCount).toBe(2);
    }
    finally {
      await new Promise<void>((resolveClose, reject) => server.close(error => error ? reject(error) : resolveClose()));
    }
  });

  it("updates a remote plan from a local file while preserving the shared key", async () => {
    const plan = JSON.parse(await readFile(fixturePath, "utf8"));
    const key = "AAAAAAAAAAAAAAAAAAAAAA";
    let blob = await encryptPlanBlob(JSON.stringify(plan), key);
    let revision = 3;

    const server = createServer(async (request, response) => {
      if (request.method === "GET") {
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
    const origin = `http://127.0.0.1:${port}`;
    const planId = plan.id;

    const { directory } = await withPlanFile();
    tempDirectories.push(directory);
    const localFile = join(directory, "plan.json");
    const edited = JSON.parse(await readFile(fixturePath, "utf8"));
    edited.id = "00000000-0000-4000-8000-000000000001";
    edited.season = "2027/2028";
    await writeFile(localFile, JSON.stringify(edited));

    try {
      const beforeBlob = blob;
      const updated = await run(["remote", "update", "--url", `${origin}/plans/${planId}#key=${key}`, "--file", localFile, "--json"]);
      expect(updated.status, updated.stderr).toBe(0);
      expect(updated.stderr).toBe("");
      expect(revision).toBe(4);
      expect(blob).not.toBe(beforeBlob);
      const updatedBlob = blob;

      const output = parseJson<{ command: string; result: { planId: string; revision: number; url: string } }>(updated.stdout);
      expect(output.result).toMatchObject({ planId, revision: 4 });
      expect(output.result.url).toBe(`${origin}/plans/${planId}#key=${key}`);

      const decrypted = JSON.parse(await decryptPlanBlob(blob, key)) as { id: string; season: string };
      expect(decrypted.id).toBe(planId);
      expect(decrypted.season).toBe("2027/2028");

      const wrongKey = await run(["remote", "update", "--url", `${origin}/plans/${planId}#key=BAAAAAAAAAAAAAAAAAAAAA`, "--file", localFile, "--json"]);
      expect(wrongKey.status).toBe(1);
      expect(wrongKey.stdout).toBe("");
      expect(wrongKey.stderr).not.toContain(key);
      expect(parseJson<{ error: { code: string } }>(wrongKey.stderr).error.code).toBe("INVALID_PLAN");
      expect(blob).toBe(updatedBlob);

      const missingKey = await run(["remote", "update", "--url", `${origin}/plans/${planId}`, "--file", localFile, "--json"]);
      expect(missingKey.status).toBe(1);
      expect(parseJson<{ error: { code: string } }>(missingKey.stderr).error.code).toBe("INVALID_OPTION");

      const brokenFile = join(directory, "broken.json");
      const brokenPlan = JSON.parse(await readFile(fixturePath, "utf8"));
      brokenPlan.members[Object.keys(brokenPlan.members)[0]].teamIds = ["missing-team-id"];
      await writeFile(brokenFile, JSON.stringify(brokenPlan));

      const broken = await run(["remote", "update", "--url", `${origin}/plans/${planId}#key=${key}`, "--file", brokenFile, "--json"]);
      expect(broken.status).toBe(1);
      expect(parseJson<{ error: { code: string } }>(broken.stderr).error.code).toBe("VALIDATION");
      expect(blob).toBe(updatedBlob);

      const fallback = await run(["remote", "update", "--file", localFile, "--json"], { env: { HELPERPLAN_URL: `${origin}/plans/${planId}#key=${key}` } });
      expect(fallback.status, fallback.stderr).toBe(0);
      expect(parseJson<{ result: { revision: number } }>(fallback.stdout).result.revision).toBe(5);
    }
    finally {
      await new Promise<void>((resolveClose, reject) => server.close(error => error ? reject(error) : resolveClose()));
    }
  });

  it("exports a remote plan and round-trips export → validate → remote update as a no-op", async () => {
    const plan = JSON.parse(await readFile(fixturePath, "utf8"));
    const key = "AAAAAAAAAAAAAAAAAAAAAA";
    let blob = await encryptPlanBlob(JSON.stringify(plan), key);
    let revision = 3;

    const server = createServer(async (request, response) => {
      response.setHeader("content-type", "application/json");
      if (request.method === "GET") {
        response.end(JSON.stringify({ blob, revision }));
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of request)
        chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { blob: string; expectedRevision: number };
      if (body.expectedRevision !== revision) {
        response.statusCode = 409;
        response.end(JSON.stringify({ data: { expectedRevision: body.expectedRevision, currentRevision: revision } }));
        return;
      }
      blob = body.blob;
      revision++;
      response.end(JSON.stringify({ blob, revision }));
    });

    await new Promise<void>(resolveListen => server.listen(0, "127.0.0.1", resolveListen));
    const { port } = server.address() as AddressInfo;
    const env = { HELPERPLAN_URL: `http://127.0.0.1:${port}/plans/${plan.id}#key=${key}` };
    const { directory } = await withPlanFile();
    tempDirectories.push(directory);
    const out = join(directory, "season.json");

    async function json(args: string[], runEnv: Record<string, string> = env) {
      const result = await run([...args, "--json"], { env: runEnv });
      expect(result.status, result.stderr).toBe(0);
      expect(result.stderr).toBe("");
      return parseJson<{ command: string; result: any }>(result.stdout);
    }

    try {
      // An edit made elsewhere (the UI) must be in the export, not a stale local copy.
      await json(["teams", "add", "--name", "Remote Team"]);
      const before = JSON.parse(await decryptPlanBlob(blob, key)) as { rev: number };

      const exported = await json(["plan", "export", "--out", out]);
      expect(exported).toEqual({ command: "plan export", result: { path: out, rev: before.rev, schemaVersion: 2 } });
      expect(revision).toBe(4);
      expect(await readdir(directory)).toEqual(["plan.json", "season.json"]);
      const file = JSON.parse(await readFile(out, "utf8"));
      expect(file.schemaVersion).toBe(2);
      expect(Object.values(file.teams).map((team: { name: string }) => team.name)).toContain("Remote Team");

      expect((await json(["validate", "--file", out], {})).result.valid).toBe(true);
      await json(["remote", "update", "--file", out]);
      expect(JSON.parse(await decryptPlanBlob(blob, key))).toEqual(before);

      const again = join(directory, "again.json");
      await json(["plan", "export", "--out", again]);
      expect(await readFile(again, "utf8")).toBe(await readFile(out, "utf8"));
    }
    finally {
      await new Promise<void>((resolveClose, reject) => server.close(error => error ? reject(error) : resolveClose()));
    }
  });

  it("requires --out for plan export", async () => {
    const { directory, file } = await withPlanFile();
    tempDirectories.push(directory);

    const missing = await run(["plan", "export", "--file", file, "--json"]);
    expect(missing.status).toBe(1);
    expect(missing.stdout).toBe("");
    expect(parseJson<{ error: { code: string } }>(missing.stderr).error.code).toBe("USAGE");
    expect(await readdir(directory)).toEqual(["plan.json"]);
  });
});
