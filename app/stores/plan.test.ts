import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ref, toRaw } from "vue";
import legacyPlan from "../../test/fixtures/legacy-plan-v1.json";
import { CURRENT_SCHEMA_VERSION, NewPlanMetadataSchema } from "../utils/plan-types";
import { usePlanStore } from "./plan.ts";

const cryptoMocks = vi.hoisted(() => ({
  encryptData: vi.fn(async (data: string) => data),
  decryptBlob: vi.fn(async (blob: string) => blob),
  generateKey: vi.fn(),
}));

// Mock dependencies
vi.mock("../composables/use-crypto", () => ({
  useEncryption: () => ({
    encryptData: cryptoMocks.encryptData,
    generateKey: cryptoMocks.generateKey,
  }),
  useDecryption: () => ({
    decryptBlob: cryptoMocks.decryptBlob,
  }),
}));

vi.mock("@vueuse/core", () => ({
  useLocalStorage: (_: string, defaultValue: any) => ref(defaultValue),
}));

describe("usePlanStore", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.useFakeTimers({ now: new Date("2026-10-25T00:00:00.000Z") });
  });

  afterEach(() => vi.useRealTimers());

  it("validates the required new-plan metadata", () => {
    const invalidClub = NewPlanMetadataSchema.safeParse({ clubName: "", season: "2026/2027" });
    const invalidSeason = NewPlanMetadataSchema.safeParse({ clubName: "Club", season: "" });
    expect(invalidClub.success).toBe(false);
    expect(invalidClub.error?.issues[0]?.message).toBe("ui.clubNameRequired");
    expect(invalidSeason.success).toBe(false);
    expect(invalidSeason.error?.issues[0]?.message).toBe("ui.seasonRequired");
    expect(NewPlanMetadataSchema.parse({ clubName: " TSV Musterstadt ", season: " 2026/2027 " })).toEqual({
      clubName: "TSV Musterstadt",
      season: "2026/2027",
    });
  });

  it("reports a localized error key when saving without plan context", async () => {
    const store = usePlanStore();

    await expect(store.savePlan()).resolves.toBe(false);
    expect(store.error).toBe("ui.missingPlanKey");
  });

  it("returns false and preserves the draft when saving fails", async () => {
    vi.stubGlobal("$fetch", vi.fn().mockRejectedValue(new Error("storage unavailable")));
    const store = usePlanStore();
    store.createNewPlan("test-plan-id", "test-key", { clubName: "Club", season: "2026/2027" });
    const beforeRevision = store.plan!.rev;

    await expect(store.savePlan()).resolves.toBe(false);
    expect(store.error).toBe("ui.savePlanFailed");
    expect(store.plan!.club.name).toBe("Club");
    expect(store.plan!.rev).toBe(beforeRevision);
    vi.unstubAllGlobals();
  });

  it("reloads the stored revision after a conflict so retrying the save succeeds", async () => {
    const store = usePlanStore();
    store.createNewPlan("f530083d-8c74-4f10-931a-dd877ee7b52c", "test-key", { clubName: "Club", season: "2026/2027" });
    store.plan!.season = "2027/2028";
    const postedRevisions: number[] = [];
    let posts = 0;
    vi.stubGlobal("$fetch", vi.fn(async (_url: string, options?: { method?: string; body?: { expectedRevision: number } }) => {
      if (options?.method === "POST") {
        posts++;
        if (posts === 1)
          throw Object.assign(new Error("[POST] /api/test-plan-id: 409 Conflict"), { statusCode: 409 });
        postedRevisions.push(options.body!.expectedRevision);
        return { revision: 6 };
      }
      const remote = JSON.parse(JSON.stringify(store.plan));
      remote.club.name = "Remote";
      remote.season = "2026/2027";
      return { blob: JSON.stringify(remote), revision: 5 };
    }));

    await expect(store.savePlan()).resolves.toBe(true);
    expect(store.error).toBeNull();
    expect(postedRevisions).toEqual([5]);
    vi.unstubAllGlobals();
  });

  it("commits an isolated edit only after save succeeds and reloads it", async () => {
    let savedBlob = "";
    let savedRevision = 0;
    vi.stubGlobal("$fetch", vi.fn(async (_url: string, options?: { method?: string; body?: { blob: string; expectedRevision: number } }) => {
      if (options?.method === "POST") {
        savedBlob = options.body!.blob;
        savedRevision = options.body!.expectedRevision + 1;
        return { revision: savedRevision };
      }
      return { blob: savedBlob, revision: savedRevision };
    }));
    const store = usePlanStore();
    store.createNewPlan("f530083d-8c74-4f10-931a-dd877ee7b52c", "test-key", { clubName: "Original", season: "2026/2027" });
    const draft = structuredClone(toRaw(store.plan!));
    draft.club.name = "Edited";

    await expect(store.savePlan(draft)).resolves.toBe(true);
    expect(JSON.parse(savedBlob).rev).toBe(2);
    expect(store.plan).not.toBeNull();
    expect(store.plan!.club.name).toBe("Edited");
    expect(store.isDirty).toBe(false);
    await store.loadPlan("f530083d-8c74-4f10-931a-dd877ee7b52c", "test-key");

    expect(store.plan?.club.name).toBe("Edited");
    vi.unstubAllGlobals();
  });

  it("clears a previously loaded plan while loading a different plan id", async () => {
    const store = usePlanStore();
    store.createNewPlan("plan-a", "key-a", { clubName: "Alpha", season: "2026/2027" });
    let rejectFetch!: (err: Error) => void;
    vi.stubGlobal("$fetch", vi.fn(() => new Promise((_resolve, reject) => {
      rejectFetch = reject;
    })));

    const loading = store.loadPlan("plan-b", "key-b");
    expect(store.isLoading).toBe(true);
    expect(store.plan).toBeNull();
    rejectFetch(new Error("storage unavailable"));
    await loading;

    expect(store.plan).toBeNull();
    expect(store.isLoading).toBe(false);
    expect(store.error).toBe("storage unavailable");
    vi.unstubAllGlobals();
  });

  it("keeps the newest plan load when an earlier load resolves last", async () => {
    const store = usePlanStore();
    const planAId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const planBId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const makePlan = (id: string, clubName: string) => ({
      ...structuredClone(legacyPlan),
      id,
      club: { ...legacyPlan.club, name: clubName },
    });
    let resolveA!: (value: { blob: string; revision: number }) => void;
    let resolveB!: (value: { blob: string; revision: number }) => void;
    vi.stubGlobal("$fetch", vi.fn((url: string) => new Promise<{ blob: string; revision: number }>((resolve) => {
      if (url.endsWith(planAId))
        resolveA = resolve;
      else
        resolveB = resolve;
    })));

    const loadA = store.loadPlan(planAId, "key-a");
    const loadB = store.loadPlan(planBId, "key-b");
    expect(store.isLoading).toBe(true);
    resolveB({ blob: JSON.stringify(makePlan(planBId, "Beta Club")), revision: 2 });
    await loadB;
    expect(store.plan?.id).toBe(planBId);
    expect(store.key).toBe("key-b");
    expect(store.isLoading).toBe(false);

    resolveA({ blob: JSON.stringify(makePlan(planAId, "Alpha Club")), revision: 1 });
    await loadA;

    expect(store.plan?.id).toBe(planBId);
    expect(store.plan?.club.name).toBe("Beta Club");
    expect(store.key).toBe("key-b");
    expect(store.isLoading).toBe(false);
    expect(store.error).toBeNull();
    vi.unstubAllGlobals();
  });

  it("keeps the newer plan when an earlier load finishes decrypting last", async () => {
    const store = usePlanStore();
    const planAId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const planBId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const makePlan = (id: string, clubName: string) => ({
      ...structuredClone(legacyPlan),
      id,
      club: { ...legacyPlan.club, name: clubName },
    });
    let markADecryptStarted!: () => void;
    const aDecryptStarted = new Promise<void>((resolve) => {
      markADecryptStarted = resolve;
    });
    let releaseADecrypt!: () => void;
    const aDecryptGate = new Promise<void>((resolve) => {
      releaseADecrypt = resolve;
    });
    cryptoMocks.decryptBlob.mockImplementationOnce(async () => {
      markADecryptStarted();
      await aDecryptGate;
      return JSON.stringify(makePlan(planAId, "Alpha Club"));
    });
    vi.stubGlobal("$fetch", vi.fn(async (url: string) => url.endsWith(planAId)
      ? { blob: "encrypted-a", revision: 1 }
      : { blob: JSON.stringify(makePlan(planBId, "Beta Club")), revision: 2 }));

    const loadA = store.loadPlan(planAId, "key-a");
    await aDecryptStarted;
    const loadB = store.loadPlan(planBId, "key-b");
    await loadB;
    expect(store.plan?.id).toBe(planBId);
    expect(store.plan?.club.name).toBe("Beta Club");
    expect(store.key).toBe("key-b");
    expect(store.resumeState).toEqual({ id: planBId, key: "key-b" });
    expect(store.isLoading).toBe(false);
    expect(store.error).toBeNull();

    releaseADecrypt();
    await loadA;

    expect(store.plan?.id).toBe(planBId);
    expect(store.plan?.club.name).toBe("Beta Club");
    expect(store.key).toBe("key-b");
    expect(store.resumeState).toEqual({ id: planBId, key: "key-b" });
    expect(store.isLoading).toBe(false);
    expect(store.error).toBeNull();
    vi.unstubAllGlobals();
  });

  it("ignores a stale load failure after a newer plan loaded", async () => {
    const store = usePlanStore();
    const planAId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const planBId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    let rejectA!: (err: Error) => void;
    let resolveB!: (value: { blob: string; revision: number }) => void;
    vi.stubGlobal("$fetch", vi.fn((url: string) => new Promise<{ blob: string; revision: number }>((resolve, reject) => {
      if (url.endsWith(planAId))
        rejectA = reject;
      else
        resolveB = resolve;
    })));

    const loadA = store.loadPlan(planAId, "key-a");
    const loadB = store.loadPlan(planBId, "key-b");
    resolveB({
      blob: JSON.stringify({ ...structuredClone(legacyPlan), id: planBId, club: { ...legacyPlan.club, name: "Beta Club" } }),
      revision: 2,
    });
    await loadB;
    rejectA(new Error("stale failure"));
    await loadA;

    expect(store.plan?.id).toBe(planBId);
    expect(store.key).toBe("key-b");
    expect(store.error).toBeNull();
    expect(store.isLoading).toBe(false);
    vi.unstubAllGlobals();
  });

  it("marks local edits dirty and clears the state only after a successful save", async () => {
    vi.stubGlobal("$fetch", vi.fn().mockResolvedValue({ revision: 1 }));
    const store = usePlanStore();
    store.createNewPlan("test-plan-id", "test-key", { clubName: "Club", season: "2026/2027" });
    expect(store.isDirty).toBe(false);

    store.plan!.club.name = "Edited locally";
    expect(store.isDirty).toBe(true);
    await expect(store.savePlan()).resolves.toBe(true);
    expect(store.isDirty).toBe(false);
    vi.unstubAllGlobals();
  });

  it("routes setup fields through a store action and can discard back to the saved baseline", () => {
    const store = usePlanStore();
    store.createNewPlan("test-plan-id", "test-key", { clubName: "Club", season: "2026/2027" });
    store.plan!.skills.esb = { id: "esb", name: "Scorekeeper", updatedAt: new Date() };

    store.updatePlanSetup({
      clubName: "Edited Club",
      season: "2027/2028",
      contactEmail: "club@example.org",
      homepage: "https://example.org",
      roles: [{ id: "role-1", name: "Timekeeper", scope: "gameday", requiredSkillId: "esb" }],
      locations: [{ id: "location-1", name: "Main Hall" }],
    });

    expect(store.isDirty).toBe(true);
    expect(store.plan?.club.name).toBe("Edited Club");
    expect(store.plan?.config.roles[0]?.requiredSkillId).toBe("esb");
    store.discardLocalEdits();
    expect(store.plan?.club.name).toBe("Club");
    expect(store.isDirty).toBe(false);
  });

  it("does not mark content-identical setup updates dirty", () => {
    const store = usePlanStore();
    store.createNewPlan("test-plan-id", "test-key", { clubName: "Club", season: "2026/2027" });

    store.updatePlanSetup({
      clubName: "Club",
      season: "2026/2027",
      contactEmail: "",
      homepage: "",
      roles: store.roles.map(role => ({ requiredSkillId: role.requiredSkillId, scope: role.scope, name: role.name, id: role.id })),
      locations: [],
    });

    expect(store.isDirty).toBe(false);
  });

  it("clears dirty state when a store-owned field edit is reverted", async () => {
    vi.stubGlobal("$fetch", vi.fn().mockResolvedValue({ revision: 1 }));
    const store = usePlanStore();
    store.createNewPlan("test-plan-id", "test-key");
    const team = store.addTeam("Original")!;
    await store.savePlan();

    store.updateTeam(team.id, "Changed");
    expect(store.isDirty).toBe(true);
    store.updateTeam(team.id, "Original");

    expect(store.isDirty).toBe(false);
    vi.unstubAllGlobals();
  });

  it("keeps system-generated assignment completion out of the dirty state", async () => {
    vi.stubGlobal("EventSource", class {
      close() {}
    });
    vi.stubGlobal("$fetch", vi.fn().mockResolvedValue({ revision: 1 }));
    const store = usePlanStore();
    store.createNewPlan("test-plan-id", "test-key", { clubName: "Club", season: "2026/2027" });
    store.plan!.gamedays.g1 = {
      id: "g1",
      date: "2026-10-25",
      locationId: "",
      matchIds: [],
      slots: [{ id: "slot-1", roleId: "timekeeper", assignedMemberId: "member-1", assignmentStatus: "ASSIGNED", updatedAt: new Date(0) }],
      closingTime: "23:59",
      updatedAt: new Date(0),
    };
    await store.savePlan();
    store.watchPlan();
    expect(store.isDirty).toBe(false);

    vi.setSystemTime(new Date(2026, 9, 25, 23, 59, 30));
    vi.advanceTimersByTime(60_000);

    expect(store.plan?.gamedays.g1?.slots[0]?.assignmentStatus).toBe("COMPLETED");
    expect(store.isDirty).toBe(false);
    store.stopWatching();
    vi.unstubAllGlobals();
  });

  it("migrates and validates a legacy plan before publishing it from a shared-link load", async () => {
    vi.stubGlobal("$fetch", vi.fn().mockResolvedValue({ blob: JSON.stringify(legacyPlan), revision: 4 }));
    const store = usePlanStore();

    await store.loadPlan(legacyPlan.id, "test-key");

    expect(store.plan?.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(store.matches["match-1"]?.slots[0]?.assignmentStatus).toBe("OPEN");
    expect(store.gamedays["gameday-1"]?.slots[0]?.assignmentStatus).toBe("ASSIGNED");
    let expectedRevision: number | undefined;
    vi.stubGlobal("$fetch", vi.fn(async (_url: string, options?: { body?: { expectedRevision: number } }) => {
      expectedRevision = options?.body?.expectedRevision;
      return { revision: 5 };
    }));
    await store.savePlan();
    expect(expectedRevision).toBe(4);
    vi.unstubAllGlobals();
  });

  it("preserves isolated local edits when save fails", async () => {
    vi.stubGlobal("$fetch", vi.fn().mockRejectedValue(new Error("storage unavailable")));
    const store = usePlanStore();
    store.createNewPlan("test-plan-id", "test-key", { clubName: "Original", season: "2026/2027" });
    const draft = structuredClone(toRaw(store.plan!));
    draft.club.name = "Failed edit";

    await expect(store.savePlan(draft)).resolves.toBe(false);
    expect(store.plan?.club.name).toBe("Failed edit");
    expect(store.isDirty).toBe(true);
    vi.unstubAllGlobals();
  });

  it("finalizes a configured plan without changing its shared identity", async () => {
    vi.stubGlobal("$fetch", vi.fn().mockResolvedValue({}));
    const store = usePlanStore();
    store.createNewPlan("plan-id", "plan-key", { clubName: "Club", season: "2026/2027" });

    await expect(store.finalizePlan()).resolves.toBe(true);
    expect(store.plan?.id).toBe("plan-id");
    expect(store.key).toBe("plan-key");
    vi.unstubAllGlobals();
  });

  it("preserves same-field edits from SSE until the user keeps or reloads a version", async () => {
    let source: { onmessage?: (event: MessageEvent) => Promise<void>; close: () => void } | undefined;
    vi.stubGlobal("EventSource", class {
      constructor() {
        return source = { onmessage: undefined, close() {} };
      }
    });
    const store = usePlanStore();
    store.createNewPlan("f530083d-8c74-4f10-931a-dd877ee7b52c", "test-key", { clubName: "Original", season: "2026/2027" });
    store.plan!.club.name = "Local edit";
    store.watchPlan();

    const update = structuredClone(toRaw(store.plan!));
    update.rev = 2;
    update.club.name = "Remote edit";
    await source?.onmessage?.({ data: JSON.stringify({ blob: JSON.stringify(update), revision: 2 }) } as MessageEvent);

    expect(store.plan?.club.name).toBe("Local edit");
    expect(store.pendingUpdate?.club.name).toBe("Remote edit");
    expect(store.mergeConflicts).toContainEqual({ path: "club.name", base: "Original", local: "Local edit", remote: "Remote edit" });
    await expect(store.savePlan()).resolves.toBe(false);
    let expectedRevision: number | undefined;
    vi.stubGlobal("$fetch", vi.fn(async (_url: string, options?: { body?: { expectedRevision: number } }) => {
      expectedRevision = options?.body?.expectedRevision;
      return { revision: 3 };
    }));
    await store.retryLocal();
    expect(expectedRevision).toBe(2);
    vi.unstubAllGlobals();
  });

  it("reloads the pending remote version when the user discards local edits", async () => {
    let source: { onmessage?: (event: MessageEvent) => Promise<void>; close: () => void } | undefined;
    vi.stubGlobal("EventSource", class {
      constructor() {
        return source = { onmessage: undefined, close() {} };
      }
    });
    const store = usePlanStore();
    store.createNewPlan("f530083d-8c74-4f10-931a-dd877ee7b52c", "test-key", { clubName: "Original", season: "2026/2027" });
    store.plan!.club.name = "Local edit";
    store.watchPlan();
    const update = structuredClone(toRaw(store.plan!));
    update.rev = 2;
    update.club.name = "Remote edit";
    await source?.onmessage?.({ data: JSON.stringify({ blob: JSON.stringify(update), revision: 2 }) } as MessageEvent);

    store.reloadRemote();

    expect(store.plan?.club.name).toBe("Remote edit");
    expect(store.isDirty).toBe(false);
    expect(store.pendingUpdate).toBeNull();
    store.stopWatching();
    vi.unstubAllGlobals();
  });

  it("keeps local conflict values for the conflict list and retries them explicitly", async () => {
    let source: { onmessage?: (event: MessageEvent) => Promise<void>; close: () => void } | undefined;
    let expectedRevision: number | undefined;
    vi.stubGlobal("EventSource", class {
      constructor() {
        return source = { onmessage: undefined, close() {} };
      }
    });
    vi.stubGlobal("$fetch", vi.fn(async (_url: string, options?: { method?: string; body?: { expectedRevision: number } }) => {
      expectedRevision = options?.body?.expectedRevision;
      return { revision: 3 };
    }));
    const store = usePlanStore();
    store.createNewPlan("f530083d-8c74-4f10-931a-dd877ee7b52c", "test-key", { clubName: "Original", season: "2026/2027" });
    store.plan!.club.name = "Local name";
    store.plan!.season = "2027/2028";
    store.watchPlan();
    const remote = structuredClone(toRaw(store.plan!));
    remote.rev = 3;
    remote.club.name = "Remote name";
    remote.season = "2028/2029";
    await source?.onmessage?.({ data: JSON.stringify({ blob: JSON.stringify(remote), revision: 2 }) } as MessageEvent);

    expect(store.mergeConflicts).toHaveLength(2);
    await expect(store.retryLocal()).resolves.toBe(true);

    expect(store.plan?.club.name).toBe("Local name");
    expect(store.plan?.season).toBe("2027/2028");
    expect(expectedRevision).toBe(2);
    expect(store.isDirty).toBe(false);
    store.stopWatching();
    vi.unstubAllGlobals();
  });

  it("does not drop a pending conflict when a newer remote update arrives", async () => {
    let source: { onmessage?: (event: MessageEvent) => Promise<void>; close: () => void } | undefined;
    const posts: Array<{ blob: string }> = [];
    vi.stubGlobal("EventSource", class {
      constructor() {
        return source = { onmessage: undefined, close() {} };
      }
    });
    vi.stubGlobal("$fetch", vi.fn(async (_url: string, options?: { method?: string; body?: { blob: string } }) => {
      if (options?.method === "POST")
        posts.push(options.body!);
      return { revision: 3 };
    }));
    const store = usePlanStore();
    store.createNewPlan("f530083d-8c74-4f10-931a-dd877ee7b52c", "test-key", { clubName: "Original", season: "2026/2027" });
    store.plan!.club.name = "Local name";
    store.watchPlan();
    const first = structuredClone(toRaw(store.plan!));
    first.rev = 2;
    first.club.name = "Remote name";
    await source?.onmessage?.({ data: JSON.stringify({ blob: JSON.stringify(first), revision: 2 }) } as MessageEvent);
    expect(store.mergeConflicts.map(conflict => conflict.path)).toEqual(["club.name"]);

    const second = structuredClone(first);
    second.rev = 3;
    second.season = "2028/2029";
    await source?.onmessage?.({ data: JSON.stringify({ blob: JSON.stringify(second), revision: 3 }) } as MessageEvent);

    expect(posts).toEqual([]);
    expect(store.plan?.club.name).toBe("Local name");
    expect(store.plan?.season).toBe("2028/2029");
    expect(store.mergeConflicts.map(conflict => conflict.path)).toEqual(["club.name"]);
    expect(store.pendingUpdate?.club.name).toBe("Remote name");
    expect(store.pendingUpdate?.season).toBe("2028/2029");
    store.stopWatching();
    vi.unstubAllGlobals();
  });

  it("keeps remote alternatives available when retrying local changes fails", async () => {
    let source: { onmessage?: (event: MessageEvent) => Promise<void>; close: () => void } | undefined;
    vi.stubGlobal("EventSource", class {
      constructor() {
        return source = { onmessage: undefined, close() {} };
      }
    });
    vi.stubGlobal("$fetch", vi.fn().mockRejectedValue(new Error("offline")));
    const store = usePlanStore();
    store.createNewPlan("f530083d-8c74-4f10-931a-dd877ee7b52c", "test-key", { clubName: "Original", season: "2026/2027" });
    store.plan!.club.name = "Local name";
    store.watchPlan();
    const remote = structuredClone(toRaw(store.plan!));
    remote.rev = 2;
    remote.club.name = "Remote name";
    await source?.onmessage?.({ data: JSON.stringify({ blob: JSON.stringify(remote), revision: 2 }) } as MessageEvent);

    await expect(store.retryLocal()).resolves.toBe(false);

    expect(store.mergeConflicts.map(conflict => conflict.path)).toEqual(["club.name"]);
    expect(store.pendingUpdate?.club.name).toBe("Remote name");
    expect(store.plan?.club.name).toBe("Local name");
    expect(store.isDirty).toBe(true);
    store.stopWatching();
    vi.unstubAllGlobals();
  });

  it("preserves both entity versions for delete-versus-edit conflicts", async () => {
    let source: { onmessage?: (event: MessageEvent) => Promise<void>; close: () => void } | undefined;
    vi.stubGlobal("EventSource", class {
      constructor() {
        return source = { onmessage: undefined, close() {} };
      }
    });
    vi.stubGlobal("$fetch", vi.fn().mockResolvedValue({ revision: 3 }));
    const store = usePlanStore();
    store.createNewPlan("f530083d-8c74-4f10-931a-dd877ee7b52c", "test-key", { clubName: "Club", season: "2026/2027" });
    const team = store.addTeam("Original team")!;
    await store.savePlan();
    const remote = structuredClone(toRaw(store.plan!));
    remote.rev = 3;
    remote.teams[team.id]!.name = "Remote edit";
    store.deleteTeam(team.id);
    store.watchPlan();

    await source?.onmessage?.({ data: JSON.stringify({ blob: JSON.stringify(remote), revision: 2 }) } as MessageEvent);

    expect(store.mergeConflicts).toContainEqual({
      path: `teams.${team.id}`,
      base: expect.objectContaining({ name: "Original team" }),
      local: undefined,
      remote: expect.objectContaining({ name: "Remote edit" }),
    });
    expect(store.plan?.teams[team.id]).toBeUndefined();
    store.reloadRemote();
    expect(store.plan?.teams[team.id]?.name).toBe("Remote edit");
    expect(store.isDirty).toBe(false);
    store.stopWatching();
    vi.unstubAllGlobals();
  });

  it("merges independent SSE edits and saves the merged plan at the remote revision", async () => {
    let source: { onmessage?: (event: MessageEvent) => Promise<void>; close: () => void } | undefined;
    let expectedRevision: number | undefined;
    vi.stubGlobal("EventSource", class {
      constructor() {
        return source = { onmessage: undefined, close() {} };
      }
    });
    vi.stubGlobal("$fetch", vi.fn(async (_url: string, options?: { method?: string; body?: { expectedRevision: number } }) => {
      expectedRevision = options?.body?.expectedRevision;
      return { revision: 3 };
    }));
    const store = usePlanStore();
    store.createNewPlan("f530083d-8c74-4f10-931a-dd877ee7b52c", "test-key", { clubName: "Original", season: "2026/2027" });
    const beforeLocalEdit = structuredClone(toRaw(store.plan!));
    store.plan!.season = "2027/2028";
    store.watchPlan();
    const update = structuredClone(beforeLocalEdit);
    update.rev = 2;
    update.club.name = "Remote edit";

    await source?.onmessage?.({ data: JSON.stringify({ blob: JSON.stringify(update), revision: 2 }) } as MessageEvent);

    expect(store.plan?.club.name).toBe("Remote edit");
    expect(store.plan?.season).toBe("2027/2028");
    expect(store.mergeConflicts).toEqual([]);
    expect(expectedRevision).toBe(2);
    expect(store.isDirty).toBe(false);
    store.stopWatching();
    vi.unstubAllGlobals();
  });

  it("ignores the SSE echo of a save that is still in flight", async () => {
    const store = usePlanStore();
    store.createNewPlan("f530083d-8c74-4f10-931a-dd877ee7b52c", "test-key", { clubName: "Club", season: "2026/2027" });
    let source: { onmessage?: (event: MessageEvent) => Promise<void>; close: () => void } | undefined;
    const posts: number[] = [];
    vi.stubGlobal("EventSource", class {
      constructor() {
        return source = { onmessage: undefined, close() {} };
      }
    });
    vi.stubGlobal("$fetch", vi.fn(async (_url: string, options?: { method?: string; body?: { expectedRevision: number } }) => {
      if (options?.method === "POST") {
        posts.push(options.body!.expectedRevision);
        const saved = structuredClone(toRaw(store.plan!));
        saved.rev++;
        await source?.onmessage?.({ data: JSON.stringify({ blob: JSON.stringify(saved), revision: 1 }) } as MessageEvent);
      }
      return { revision: 1 };
    }));
    store.plan!.club.name = "Local edit";
    store.watchPlan();

    await expect(store.savePlan()).resolves.toBe(true);

    expect(posts).toEqual([0]);
    expect(store.isDirty).toBe(false);
    store.stopWatching();
    vi.unstubAllGlobals();
  });

  it("preserves local work after a CAS failure and retries against the refreshed revision", async () => {
    const store = usePlanStore();
    store.createNewPlan("f530083d-8c74-4f10-931a-dd877ee7b52c", "test-key", { clubName: "Original", season: "2026/2027" });
    store.plan!.club.name = "Local edit";
    const remote = structuredClone(toRaw(store.plan!));
    remote.rev = 2;
    remote.club.name = "Remote edit";
    const expectedRevisions: number[] = [];
    vi.stubGlobal("$fetch", vi.fn(async (_url: string, options?: { method?: string; body?: { blob: string; expectedRevision: number } }) => {
      if (options?.method === "POST") {
        expectedRevisions.push(options.body!.expectedRevision);
        if (expectedRevisions.length === 1)
          throw Object.assign(new Error("Stale revision"), { statusCode: 409 });
        return { revision: 3 };
      }
      return { blob: JSON.stringify(remote), revision: 2 };
    }));

    await expect(store.savePlan()).resolves.toBe(false);

    expect(store.plan?.club.name).toBe("Local edit");
    expect(store.isDirty).toBe(true);
    expect(store.mergeConflicts.map(conflict => conflict.path)).toEqual(["club.name"]);
    expect(store.error).toBe("ui.savePlanConflict");
    await expect(store.retryLocal()).resolves.toBe(true);
    expect(expectedRevisions).toEqual([0, 2]);
    expect(store.isDirty).toBe(false);
    vi.unstubAllGlobals();
  });

  it("does not report a draft save as successful when newer local state replaced it", async () => {
    const store = usePlanStore();
    store.createNewPlan("f530083d-8c74-4f10-931a-dd877ee7b52c", "test-key", { clubName: "Original", season: "2026/2027" });
    const remote = structuredClone(toRaw(store.plan!));
    remote.rev = 2;
    remote.club.name = "Remote name";
    const draft = structuredClone(toRaw(store.plan!));
    draft.club.name = "Draft name";
    vi.stubGlobal("$fetch", vi.fn(async (_url: string, options?: { method?: string }) => {
      if (options?.method === "POST") {
        // Simulate a remote update replacing local state while the draft save is in flight.
        store.plan = structuredClone(remote);
        throw Object.assign(new Error("Stale revision"), { statusCode: 409 });
      }
      return { blob: JSON.stringify(remote), revision: 2 };
    }));

    await expect(store.savePlan(draft)).resolves.toBe(false);

    expect(store.error).toBe("ui.savePlanConflict");
    expect(store.plan?.club.name).toBe("Remote name");
    expect(store.pendingUpdate).toBeNull();
    vi.unstubAllGlobals();
  });

  it("uses the same migration boundary for legacy SSE updates", async () => {
    let source: { onmessage?: (event: MessageEvent) => Promise<void>; close: () => void } | undefined;
    vi.stubGlobal("EventSource", class {
      constructor() {
        return source = { onmessage: undefined, close() {} };
      }
    });
    const store = usePlanStore();
    store.createNewPlan(legacyPlan.id, "test-key");
    store.watchPlan();
    const remotePlan = structuredClone(legacyPlan);
    remotePlan.rev = 2;

    await source?.onmessage?.({ data: JSON.stringify({ blob: JSON.stringify(remotePlan), revision: 3 }) } as MessageEvent);

    expect(store.plan?.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(store.matches["match-1"]?.slots.map(slot => slot.assignmentStatus)).toEqual(["OPEN", "ASSIGNED"]);
    let expectedRevision: number | undefined;
    vi.stubGlobal("$fetch", vi.fn(async (_url: string, options?: { body?: { expectedRevision: number } }) => {
      expectedRevision = options?.body?.expectedRevision;
      return { revision: 4 };
    }));
    await store.savePlan();
    expect(expectedRevision).toBe(3);
    store.stopWatching();
    vi.unstubAllGlobals();
  });

  it("keeps the default gameday role scope when configuring new-plan role names", () => {
    const store = usePlanStore();
    store.createNewPlan("plan-id", "plan-key");

    store.configureRoles(["Timekeeper", "Scorekeeper", "Floor Manager"], ["gameday", "match", "match"]);

    expect(store.roles.map(role => role.scope)).toEqual(["gameday", "match", "match"]);
  });

  it("creates a gameday after validating its location and times", () => {
    const store = usePlanStore();
    store.createNewPlan("plan-id", "plan-key");
    store.plan!.config.locations = [{ id: "hall", name: "Main hall" }];
    store.plan!.config.roles = [
      { id: "opening", name: "Opening", scope: "gameday", requiredSkillId: "keyholder" },
      { id: "scorekeeper", name: "Scorekeeper", scope: "match" },
    ];
    const draft = structuredClone(toRaw(store.plan!));

    expect(() => store.createGameday({ date: "2026-10-25", locationId: "missing" }, draft)).toThrow("referenceInvalid");
    expect(() => store.createGameday({ date: "2026-10-25", locationId: "hall", openingTime: "invalid" }, draft)).toThrow("invalidDetails");
    expect(() => store.createGameday({ date: "2026-10-25", locationId: "hall", openingTime: "18:00", closingTime: "12:00" }, draft)).toThrow("closingTimeAfterOpening");
    expect(draft.gamedays).toEqual({});
    const gameday = store.createGameday({ date: "2026-10-25", locationId: "hall", openingTime: "12:00", closingTime: "18:00", notes: "Bring the key" }, draft);

    expect(gameday).toMatchObject({ date: "2026-10-25", locationId: "hall", openingTime: "12:00:00", closingTime: "18:00:00", notes: "Bring the key", matchIds: [], slots: [] });
    expect(store.plan!.gamedays).toEqual({});
  });

  it("creates one match on a valid gameday with configured match duties", () => {
    const store = usePlanStore();
    store.createNewPlan("plan-id", "plan-key");
    store.plan!.config.locations = [{ id: "hall", name: "Main hall" }];
    store.plan!.config.roles = [
      { id: "opening", name: "Opening", scope: "gameday" },
      { id: "referee", name: "Referee", scope: "match", requiredSkillId: "license" },
    ];
    const team = store.addTeam("Home team")!;
    const helperTeam = store.addTeam("Helper team")!;
    const draft = structuredClone(toRaw(store.plan!));
    const gameday = store.createGameday({ date: "2026-10-25", locationId: "hall" }, draft);

    expect(() => store.createMatch({ gamedayId: "missing", time: "2026-10-25T13:00", homeTeamId: team.id, awayTeamName: "Away" }, draft)).toThrow("gamedayRequired");
    expect(draft.matches).toEqual({});
    expect(gameday.matchIds).toEqual([]);
    expect(() => store.createMatch({ gamedayId: gameday.id, time: "2026-10-25T13:00", homeTeamId: "missing", awayTeamName: "Away" }, draft)).toThrow("referenceInvalid");
    expect(() => store.createMatch({ gamedayId: gameday.id, time: "2026-10-25T13:00", homeTeamId: team.id, awayTeamName: "Away", helperTeamId: "missing" }, draft)).toThrow("referenceInvalid");
    expect(() => store.createMatch({ gamedayId: gameday.id, time: "2026-10-25T13:00", homeTeamId: team.id, awayTeamName: "Away", roleIds: ["missing"] }, draft)).toThrow("referenceInvalid");
    expect(draft.matches).toEqual({});
    expect(gameday.matchIds).toEqual([]);
    const match = store.createMatch({ gamedayId: gameday.id, time: "2026-10-25T13:00", homeTeamId: team.id, awayTeamName: "Away", helperTeamId: helperTeam.id, roleIds: ["referee"] }, draft);

    expect(match).toMatchObject({ homeTeamId: team.id, awayTeamName: "Away", helperTeamId: helperTeam.id });
    expect(match.slots).toHaveLength(1);
    expect(match.slots[0]).toMatchObject({ roleId: "referee", assignmentStatus: "OPEN", assignedMemberId: null });
    expect(gameday.matchIds).toEqual([match.id]);
    expect(store.plan!.matches).toEqual({});
  });

  describe("duty management", () => {
    function planWithDuties() {
      const store = usePlanStore();
      store.createNewPlan("f530083d-8c74-4f10-931a-dd877ee7b52c", "plan-key");
      store.plan!.config.roles = [
        { id: "timekeeper", name: "Timekeeper", scope: "match" },
        { id: "secretary", name: "Secretary", scope: "match" },
        { id: "hall", name: "Hall opening", scope: "gameday" },
      ];
      const match = (id: string, ...roleIds: string[]) => ({
        id,
        time: new Date("2026-10-25T17:00:00.000Z"),
        homeTeamId: "team-1",
        awayTeamName: "Visitors",
        updatedAt: new Date(0),
        slots: roleIds.map(roleId => ({ id: `${id}-${roleId}`, roleId, assignedMemberId: null, assignmentStatus: "OPEN" as const, updatedAt: new Date(0) })),
      });
      store.plan!.matches = { m1: match("m1"), m2: match("m2", "timekeeper"), m3: match("m3") };
      store.plan!.gamedays = { g1: { id: "g1", date: "2026-10-25", locationId: "location-1", matchIds: ["m1"], slots: [], updatedAt: new Date(0) } };
      return store;
    }

    it("adds, edits, and removes an open duty on a draft for matches and gamedays", () => {
      const store = planWithDuties();
      const draft = structuredClone(toRaw(store.plan!));

      const duty = store.addDuty({ scope: "match", parentId: "m1" }, "timekeeper", draft);
      expect(duty).toMatchObject({ roleId: "timekeeper", assignmentStatus: "OPEN", assignedMemberId: null });
      store.updateDuty({ scope: "match", parentId: "m1", dutyId: duty.id }, "secretary", draft);
      expect(draft.matches.m1!.slots.map(slot => slot.roleId)).toEqual(["secretary"]);
      store.deleteDuty({ scope: "match", parentId: "m1", dutyId: duty.id }, draft);
      expect(draft.matches.m1!.slots).toEqual([]);

      store.addDuty({ scope: "gameday", parentId: "g1" }, "hall", draft);
      expect(draft.gamedays.g1!.slots.map(slot => slot.roleId)).toEqual(["hall"]);
      expect(store.plan!.matches.m1!.slots).toEqual([]);
      expect(store.plan!.gamedays.g1!.slots).toEqual([]);
    });

    it("reports scope mismatches and occupied duties with localized keys and leaves the plan unchanged", () => {
      const store = planWithDuties();
      store.plan!.matches.m2!.slots[0]!.assignmentStatus = "ASSIGNED";
      store.plan!.matches.m2!.slots[0]!.assignedMemberId = "member-1";
      const before = JSON.stringify(store.plan);

      expect(() => store.addDuty({ scope: "match", parentId: "m1" }, "hall")).toThrow("ui.duties.scopeMismatch");
      expect(() => store.addDuty({ scope: "gameday", parentId: "g1" }, "timekeeper")).toThrow("ui.duties.scopeMismatch");
      expect(() => store.updateDuty({ scope: "match", parentId: "m1", dutyId: "missing" }, "timekeeper")).toThrow("ui.duties.gone");
      expect(() => store.addDuty({ scope: "match", parentId: "m1" }, "missing-role")).toThrow("ui.duties.gone");
      expect(() => store.addDuty({ scope: "match", parentId: "missing" }, "timekeeper")).toThrow("ui.duties.gone");
      expect(() => store.updateDuty({ scope: "match", parentId: "m2", dutyId: "m2-timekeeper" }, "secretary")).toThrow("ui.duties.occupied");
      expect(() => store.deleteDuty({ scope: "match", parentId: "m2", dutyId: "m2-timekeeper" })).toThrow("ui.duties.occupied");

      expect(JSON.stringify(store.plan)).toBe(before);
    });

    it("bulk-adds roles to the selected matches and skips duties that already exist", () => {
      const store = planWithDuties();

      expect(store.addDuties("match", ["m1", "m2", "m3"], ["timekeeper", "secretary"])).toHaveLength(5);
      for (const id of ["m1", "m2", "m3"])
        expect(store.plan!.matches[id]!.slots.map(slot => slot.roleId)).toEqual(["timekeeper", "secretary"]);
      expect(store.addDuties("match", ["m1", "m2", "m3"], ["timekeeper", "secretary"])).toHaveLength(0);
      expect(store.plan!.matches.m2!.slots).toHaveLength(2);

      const before = JSON.stringify(store.plan);
      expect(() => store.addDuties("match", ["m1", "m2"], ["timekeeper", "hall"])).toThrow("ui.duties.scopeMismatch");
      expect(JSON.stringify(store.plan)).toBe(before);
    });

    it("assigns, reassigns, and clears gameday duties with the shared rules", () => {
      const store = planWithDuties();
      store.plan!.skills.esb = { id: "esb", name: "ESB", updatedAt: new Date(0) };
      store.plan!.config.roles.push({ id: "hall_key", name: "Hall key", scope: "gameday", requiredSkillId: "esb" });
      const slot = store.addDuty({ scope: "gameday", parentId: "g1" }, "hall_key");
      const eligible = store.addMember({ name: "Eligible", skillIds: ["esb"] })!;
      const ineligible = store.addMember({ name: "Ineligible" })!;
      const other = store.addMember({ name: "Other", skillIds: ["esb"] })!;
      const duty = { scope: "gameday", parentId: "g1", dutyId: slot.id } as const;

      expect(() => store.assignDuty(duty, ineligible.id)).toThrow("required capability");
      expect(slot).toMatchObject({ assignmentStatus: "OPEN", assignedMemberId: null });

      store.assignDuty(duty, eligible.id);
      expect(slot).toMatchObject({ assignmentStatus: "ASSIGNED", assignedMemberId: eligible.id });
      expect(store.isDirty).toBe(true);

      store.assignDuty(duty, other.id);
      expect(slot).toMatchObject({ assignmentStatus: "ASSIGNED", assignedMemberId: other.id, customHelperName: null });

      store.assignDuty(duty, null, "Guest Helper");
      expect(slot).toMatchObject({ assignmentStatus: "ASSIGNED", assignedMemberId: null, customHelperName: "Guest Helper" });

      slot.assignmentStatus = "COMPLETED";
      store.assignDuty(duty, null, null);
      expect(slot).toMatchObject({ assignmentStatus: "OPEN", assignedMemberId: null, customHelperName: null });
    });

    it("clears a duty through unassign semantics, resetting check-in", () => {
      const store = planWithDuties();
      store.plan!.skills.esb = { id: "esb", name: "ESB", updatedAt: new Date(0) };
      store.plan!.config.roles.push({ id: "hall_key", name: "Hall key", scope: "gameday", requiredSkillId: "esb" });
      const slot = store.addDuty({ scope: "gameday", parentId: "g1" }, "hall_key");
      const member = store.addMember({ name: "Eligible", skillIds: ["esb"] })!;
      const duty = { scope: "gameday", parentId: "g1", dutyId: slot.id } as const;

      expect(() => store.unassignDuty(duty)).toThrow("not assigned");
      store.assignDuty(duty, member.id);
      store.plan!.gamedays.g1!.slots[0]!.checkedIn = true;
      store.unassignDuty(duty);

      expect(slot).toMatchObject({ assignmentStatus: "OPEN", assignedMemberId: null, customHelperName: null, checkedIn: false });
    });

    it("keeps bulk-added duties after the plan is saved and reloaded", async () => {
      let savedBlob = "";
      let savedRevision = 0;
      vi.stubGlobal("$fetch", vi.fn(async (_url: string, options?: { method?: string; body?: { blob: string; expectedRevision: number } }) => {
        if (options?.method === "POST") {
          savedBlob = options.body!.blob;
          savedRevision = options.body!.expectedRevision + 1;
          return { revision: savedRevision };
        }
        return { blob: savedBlob, revision: savedRevision };
      }));
      const store = planWithDuties();
      store.addDuties("match", ["m1", "m2", "m3"], ["timekeeper", "secretary"]);

      expect(await store.savePlan()).toBe(true);
      store.plan = null;
      await store.loadPlan("f530083d-8c74-4f10-931a-dd877ee7b52c", "plan-key");

      expect(store.plan).not.toBeNull();
      const reloaded = store.plan!;
      for (const id of ["m1", "m2", "m3"])
        expect(reloaded.matches[id]?.slots.map(slot => slot.roleId)).toEqual(["timekeeper", "secretary"]);
      expect(reloaded.matches.m3?.slots.every(slot => slot.assignmentStatus === "OPEN" && slot.assignedMemberId === null)).toBe(true);
      vi.unstubAllGlobals();
    });
  });

  describe("example plan loading", () => {
    it("should load the example plan into state", () => {
      const store = usePlanStore();
      expect(store.plan).toBeNull();

      const loaded = store.loadExamplePlan();
      expect(loaded).toBeDefined();
      expect(store.plan).not.toBeNull();
      expect(Object.keys(store.teams).length).toBeGreaterThan(0);
    });

    it("does not load example data when adding a team without a plan", () => {
      const store = usePlanStore();
      expect(store.plan).toBeNull();

      expect(store.addTeam("New Team")).toBeNull();
      expect(store.plan).toBeNull();
    });

    it("does not load example data when adding a member without a plan", () => {
      const store = usePlanStore();
      expect(store.plan).toBeNull();

      expect(store.addMember({ name: "New Member" })).toBeNull();
      expect(store.plan).toBeNull();
    });
  });

  describe("team management", () => {
    it("should add, update, and delete a team", () => {
      const store = usePlanStore();
      store.createNewPlan("test-plan", "test-key");

      const newTeam = store.addTeam("Men 1")!;
      expect(store.teams[newTeam.id]).toBeDefined();
      expect(store.teams[newTeam.id]?.name).toBe("Men 1");

      const member = store.addMember({ name: "John Doe", teamIds: [newTeam.id] })!;
      expect(store.members[member.id]?.teamIds).toContain(newTeam.id);

      store.updateTeam(newTeam.id, "Men Senior");
      expect(store.teams[newTeam.id]?.name).toBe("Men Senior");

      expect(store.deleteTeam(newTeam.id)).toBe(false);
      expect(store.teams[newTeam.id]).toBeDefined();
      expect(store.members[member.id]?.teamIds).toContain(newTeam.id);
      expect(store.deleteBlockers).toContain("member");

      store.deleteMember(member.id);
      expect(store.deleteTeam(newTeam.id)).toBe(true);
      expect(store.teams[newTeam.id]).toBeUndefined();
      expect(store.deleteBlockers).toBeNull();
    });
  });

  describe("member management", () => {
    it("should add, update, and delete a member", () => {
      const store = usePlanStore();
      store.createNewPlan("test-plan", "test-key");

      store.plan!.skills.referee = { id: "referee", name: "Referee", updatedAt: new Date() };
      store.plan!.skills.esb = { id: "esb", name: "Scorekeeper", updatedAt: new Date() };
      const member = store.addMember({ name: "Jane Doe", skillIds: ["referee"] })!;
      expect(store.members[member.id]).toBeDefined();
      expect(store.members[member.id]?.name).toBe("Jane Doe");

      store.updateMember(member.id, { name: "Jane Smith", skillIds: ["referee", "esb"] });
      expect(store.members[member.id]?.name).toBe("Jane Smith");
      expect(store.members[member.id]?.skillIds).toEqual(["referee", "esb"]);

      store.deleteMember(member.id);
      expect(store.members[member.id]).toBeUndefined();
    });
  });

  describe("assignHelperTeam", () => {
    it("should assign a helper team to a match", () => {
      const store = usePlanStore();
      store.createNewPlan("test-plan-id", "test-key");

      const team = store.addTeam("Helper Team")!;
      store.plan!.matches.m1 = {
        id: "m1",
        time: new Date(),
        homeTeamId: team.id,
        awayTeamName: "B",
        slots: [],
        updatedAt: new Date(0),
      };

      store.assignHelperTeam("m1", team.id);

      expect(store.plan?.matches.m1.helperTeamId).toBe(team.id);
      expect(store.plan?.matches.m1.updatedAt.getTime()).toBeGreaterThan(0);
    });
  });

  describe("assignMemberToSlot and toggleCheckIn", () => {
    it("should assign a member or custom name to a slot", () => {
      const store = usePlanStore();
      store.createNewPlan("test-plan-id", "test-key");

      store.plan!.matches.m1 = {
        id: "m1",
        time: new Date(),
        homeTeamId: "A",
        awayTeamName: "B",
        slots: [
          {
            id: "slot-1",
            roleId: "timekeeper",
            assignedMemberId: null,
            assignmentStatus: "OPEN",
            updatedAt: new Date(0),
          },
        ],
        updatedAt: new Date(0),
      };

      const member = store.addMember({ name: "Parent Volunteer" })!;
      store.assignMemberToSlot("m1", "slot-1", member.id, "Parent Volunteer");

      expect(store.plan?.matches.m1?.slots[0]?.assignedMemberId).toBe(member.id);
      expect(store.plan?.matches.m1?.slots[0]?.customHelperName).toBeNull();
    });

    it("should toggle check-in status on a slot", () => {
      const store = usePlanStore();
      store.createNewPlan("test-plan-id", "test-key");

      store.plan!.matches.m1 = {
        id: "m1",
        time: new Date(),
        homeTeamId: "A",
        awayTeamName: "B",
        slots: [
          {
            id: "slot-1",
            roleId: "timekeeper",
            assignedMemberId: "mem-1",
            assignmentStatus: "ASSIGNED",
            checkedIn: false,
            updatedAt: new Date(0),
          },
        ],
        updatedAt: new Date(0),
      };

      store.toggleCheckIn("m1", "slot-1");
      expect(store.plan?.matches.m1?.slots[0]?.checkedIn).toBe(true);

      store.toggleCheckIn("m1", "slot-1");
      expect(store.plan?.matches.m1?.slots[0]?.checkedIn).toBe(false);
    });

    it("should clear match slots", () => {
      const store = usePlanStore();
      store.createNewPlan("test-plan-id", "test-key");

      store.plan!.matches.m1 = {
        id: "m1",
        time: new Date(),
        homeTeamId: "A",
        awayTeamName: "B",
        slots: [
          {
            id: "slot-1",
            roleId: "timekeeper",
            assignedMemberId: "mem-1",
            assignmentStatus: "ASSIGNED",
            customHelperName: "Guest",
            checkedIn: true,
            updatedAt: new Date(0),
          },
        ],
        updatedAt: new Date(0),
      };

      store.clearMatchSlots("m1");
      expect(store.plan?.matches.m1?.slots[0]?.assignedMemberId).toBeNull();
      expect(store.plan?.matches.m1?.slots[0]?.customHelperName).toBeNull();
      expect(store.plan?.matches.m1?.slots[0]?.checkedIn).toBe(false);
    });

    it("should auto-assign unassigned match slots from store", () => {
      const store = usePlanStore();
      store.createNewPlan("test-plan-id", "test-key");

      store.plan!.teams["team-helper"] = {
        id: "team-helper",
        name: "Helper Team",
        isManual: true,
        updatedAt: new Date(),
      };
      store.addMember({ name: "Volunteer One", teamIds: ["team-helper"] });
      store.plan!.config.roles.push({
        id: "timekeeper",
        name: "Timekeeper",
        scope: "match",
      });

      store.plan!.matches.m1 = {
        id: "m1",
        time: new Date("2026-10-15T14:00:00.000Z"),
        homeTeamId: "team-other",
        awayTeamName: "Away Team",
        helperTeamId: "team-helper",
        slots: [
          {
            id: "slot-1",
            roleId: "timekeeper",
            assignedMemberId: null,
            assignmentStatus: "OPEN",
            updatedAt: new Date(0),
          },
        ],
        updatedAt: new Date(0),
      };

      store.autoAssignMatchSlots("m1");
      expect(store.plan?.matches.m1?.slots[0]?.assignedMemberId).toBeDefined();
      expect(store.plan?.matches.m1?.slots[0]?.assignedMemberId).not.toBeNull();
    });
  });

  describe("claimSlot", () => {
    it("keeps selected members scoped to their plan", () => {
      const store = usePlanStore();
      store.createNewPlan("plan-a", "key-a");
      store.selectedMemberId = "member-a";

      store.createNewPlan("plan-b", "key-b");
      expect(store.selectedMemberId).toBeNull();

      store.selectedMemberId = "member-b";
      store.createNewPlan("plan-a", "key-a");
      expect(store.selectedMemberId).toBe("member-a");
    });

    it("claims an open eligible slot without replacing an assignment", () => {
      const store = usePlanStore();
      store.createNewPlan("test-plan-id", "test-key");
      store.plan!.skills.referee = { id: "referee", name: "Referee", updatedAt: new Date() };
      const member = store.addMember({ name: "Capable Helper", skillIds: ["referee"] })!;
      store.plan!.config.roles.push({ id: "referee-duty", name: "Referee", scope: "match", requiredSkillId: "referee" });
      store.plan!.matches.m1 = {
        id: "m1",
        time: new Date(),
        homeTeamId: "A",
        awayTeamName: "B",
        slots: [{ id: "slot-1", roleId: "referee-duty", assignedMemberId: null, assignmentStatus: "OPEN", updatedAt: new Date(1) }],
        updatedAt: new Date(1),
      };

      store.selectedMemberId = member.id;
      store.claimSlot("m1", "slot-1", member.id);

      expect(store.plan!.matches.m1!.slots[0]!.assignedMemberId).toBe(member.id);
      expect(store.plan!.matches.m1!.slots[0]!.assignmentStatus).toBe("ASSIGNED");
      const otherMember = store.addMember({ name: "Other Helper" })!;
      expect(() => store.claimSlot("m1", "slot-1", otherMember.id)).toThrow("already been claimed");
    });

    it("rejects an ineligible member", () => {
      const store = usePlanStore();
      store.createNewPlan("test-plan-id", "test-key");
      const member = store.addMember({ name: "Unlicensed Helper" })!;
      store.plan!.config.roles.push({ id: "referee-duty", name: "Referee", scope: "match", requiredSkillId: "referee" });
      store.plan!.matches.m1 = {
        id: "m1",
        time: new Date(),
        homeTeamId: "A",
        awayTeamName: "B",
        slots: [{ id: "slot-1", roleId: "referee-duty", assignedMemberId: null, assignmentStatus: "OPEN", updatedAt: new Date(1) }],
        updatedAt: new Date(1),
      };
      store.selectedMemberId = member.id;

      expect(() => store.claimSlot("m1", "slot-1", member.id)).toThrow("required capability");
    });

    it("rejects unknown match and slot IDs", () => {
      const store = usePlanStore();
      store.createNewPlan("test-plan-id", "test-key");
      expect(() => store.claimSlot("missing-match", "missing-slot", "missing-member")).toThrow("not found");
    });

    it("keeps a claimed duty after save and reload", async () => {
      let savedBlob = "";
      let savedRevision = 0;
      vi.stubGlobal("$fetch", vi.fn(async (_url: string, options?: { method?: string; body?: { blob: string; expectedRevision: number } }) => {
        if (options?.method === "POST") {
          savedBlob = options.body!.blob;
          savedRevision = options.body!.expectedRevision + 1;
          return { revision: savedRevision };
        }
        return { blob: savedBlob, revision: savedRevision };
      }));

      const store = usePlanStore();
      store.createNewPlan("f530083d-8c74-4f10-931a-dd877ee7b52c", "test-key");
      store.plan!.skills.referee = { id: "referee", name: "Referee", updatedAt: new Date() };
      const member = store.addMember({ name: "Capable Helper", skillIds: ["referee"] })!;
      store.plan!.config.roles.push({ id: "referee-duty", name: "Referee", scope: "match", requiredSkillId: "referee" });
      store.plan!.matches.m1 = {
        id: "m1",
        time: new Date(),
        homeTeamId: "A",
        awayTeamName: "B",
        slots: [{ id: "slot-1", roleId: "referee-duty", assignedMemberId: null, assignmentStatus: "OPEN", updatedAt: new Date(1) }],
        updatedAt: new Date(1),
      };

      store.claimSlot("m1", "slot-1", member.id);
      await store.savePlan();
      store.plan = null;
      await store.loadPlan("f530083d-8c74-4f10-931a-dd877ee7b52c", "test-key");

      expect(store.plan).not.toBeNull();
      const loadedPlan = store.plan!;
      expect(loadedPlan.matches.m1?.slots[0]?.assignedMemberId).toBe(member.id);
      expect(loadedPlan.matches.m1?.slots[0]?.assignmentStatus).toBe("ASSIGNED");
      vi.unstubAllGlobals();
    });
  });

  it("does not overwrite a newer plan that arrives while save is in flight", async () => {
    let resolveSave: ((value: { revision: number }) => void) | undefined;
    vi.stubGlobal("$fetch", vi.fn((_url: string, options?: { method?: string }) => {
      if (options?.method === "POST")
        return new Promise<{ revision: number }>((resolve) => { resolveSave = resolve; });
      return Promise.resolve({});
    }));
    const store = usePlanStore();
    store.createNewPlan("plan-id", "test-key", { clubName: "Original", season: "2026/2027" });
    const draft = structuredClone(toRaw(store.plan!));
    draft.club.name = "Stale draft";

    const saving = store.savePlan(draft);
    await vi.waitFor(() => expect(resolveSave).toBeDefined());
    const newerPlan = structuredClone(toRaw(store.plan!));
    newerPlan.club.name = "Newer remote";
    newerPlan.rev = 5;
    store.plan = newerPlan;
    resolveSave!({ revision: 2 });

    await expect(saving).resolves.toBe(true);
    expect(store.plan!.club.name).toBe("Newer remote");
    vi.unstubAllGlobals();
  });
});
