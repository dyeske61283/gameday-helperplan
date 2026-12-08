import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toRaw } from "vue";
import legacyPlan from "../../test/fixtures/legacy-plan-v1.json";
import { CURRENT_SCHEMA_VERSION, NewPlanMetadataSchema } from "../utils/plan-types";
import { usePlanStore } from "./plan.ts";

// Mock dependencies
vi.mock("../composables/use-crypto", () => ({
  useEncryption: () => ({
    encryptData: vi.fn(async (data: string) => data),
    generateKey: vi.fn(),
  }),
  useDecryption: () => ({
    decryptBlob: vi.fn(async (blob: string) => blob),
  }),
}));

vi.mock("@vueuse/core", () => ({
  useLocalStorage: (_: string, defaultValue: any) => ({
    value: defaultValue,
  }),
}));

describe("usePlanStore", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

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
    expect(store.error).toBe("storage unavailable");
    expect(store.plan!.club.name).toBe("Club");
    expect(store.plan!.rev).toBe(beforeRevision);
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
    await store.loadPlan("f530083d-8c74-4f10-931a-dd877ee7b52c", "test-key");

    expect(store.plan?.club.name).toBe("Edited");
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

  it("does not publish an isolated edit when save fails", async () => {
    vi.stubGlobal("$fetch", vi.fn().mockRejectedValue(new Error("storage unavailable")));
    const store = usePlanStore();
    store.createNewPlan("test-plan-id", "test-key", { clubName: "Original", season: "2026/2027" });
    const draft = structuredClone(toRaw(store.plan!));
    draft.club.name = "Failed edit";

    await expect(store.savePlan(draft)).resolves.toBe(false);
    expect(store.plan?.club.name).toBe("Original");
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

  it("defers newer SSE plans while an editor is dirty", async () => {
    let source: { onmessage?: (event: MessageEvent) => Promise<void>; close: () => void } | undefined;
    vi.stubGlobal("EventSource", class {
      constructor() {
        return source = { onmessage: undefined, close() {} };
      }
    });
    const store = usePlanStore();
    store.createNewPlan("f530083d-8c74-4f10-931a-dd877ee7b52c", "test-key", { clubName: "Original", season: "2026/2027" });
    store.setEditing(true);
    store.watchPlan();

    const update = structuredClone(toRaw(store.plan!));
    update.rev = 2;
    update.club.name = "Remote edit";
    await source?.onmessage?.({ data: JSON.stringify({ blob: JSON.stringify(update), revision: 2 }) } as MessageEvent);

    expect(store.plan?.club.name).toBe("Original");
    expect(store.pendingUpdate?.club.name).toBe("Remote edit");
    store.applyPendingUpdate();
    expect(store.plan?.club.name).toBe("Remote edit");
    let expectedRevision: number | undefined;
    vi.stubGlobal("$fetch", vi.fn(async (_url: string, options?: { body?: { expectedRevision: number } }) => {
      expectedRevision = options?.body?.expectedRevision;
      return { revision: 3 };
    }));
    await store.savePlan();
    expect(expectedRevision).toBe(2);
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

      store.deleteMember(member.id);
      expect(store.deleteTeam(newTeam.id)).toBe(true);
      expect(store.teams[newTeam.id]).toBeUndefined();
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

  it("drops a deferred SSE update once a save succeeds", async () => {
    let source: { onmessage?: (event: MessageEvent) => Promise<void>; close: () => void } | undefined;
    vi.stubGlobal("EventSource", class {
      constructor() {
        return source = { onmessage: undefined, close() {} };
      }
    });
    vi.stubGlobal("$fetch", vi.fn(async () => ({ revision: 2 })));
    const store = usePlanStore();
    store.createNewPlan("f530083d-8c74-4f10-931a-dd877ee7b52c", "test-key", { clubName: "Original", season: "2026/2027" });
    store.setEditing(true);
    store.watchPlan();
    const update = structuredClone(toRaw(store.plan!));
    update.rev = 2;
    update.club.name = "Remote edit";
    await source?.onmessage?.({ data: JSON.stringify({ blob: JSON.stringify(update), revision: 2 }) } as MessageEvent);
    expect(store.pendingUpdate?.club.name).toBe("Remote edit");

    await expect(store.savePlan()).resolves.toBe(true);

    expect(store.pendingUpdate).toBeNull();
    expect(store.plan?.club.name).toBe("Original");
    store.stopWatching();
    vi.unstubAllGlobals();
  });
});
