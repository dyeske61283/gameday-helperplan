import type { SeasonPlan } from "./plan-types";
import { describe, expect, it } from "vitest";
import { assignDuty, autoAssignMatchDuties, completeClosedAssignments, getMemberDutyCounts, isMemberEligibleForSlot, unassignDuty } from "./helper-assignment";
import { CURRENT_SCHEMA_VERSION } from "./plan-types";

describe("assign helpers to slots with restrictions and reducing assignment count average", () => {
  const createTestPlan = (): SeasonPlan => ({
    id: "3fa85f64-5717-4562-b3fc-2c963f66afa6",
    schemaVersion: CURRENT_SCHEMA_VERSION,
    rev: 1,
    season: "2025/2026",
    club: { id: "c1", name: "TSV Muster", contactEmail: "", homepage: "", lastUpdated: new Date() },
    lastUpdated: new Date(),
    skills: {},
    config: {
      locations: [],
      roles: [
        { id: "referee", name: "Referee", requiredSkillId: "license_ref", scope: "match" },
        { id: "timekeeper", name: "Timekeeper", requiredSkillId: "license_tk", scope: "match" },
        { id: "kiosk", name: "Kiosk", scope: "match" },
      ],
    },
    teams: {
      team_home: { id: "team_home", name: "Männer 1", isManual: true, updatedAt: new Date() },
      team_helper: { id: "team_helper", name: "Damen 1", isManual: true, updatedAt: new Date() },
    },
    members: {
      m_alice: {
        id: "m_alice",
        name: "Alice (Helper Team, Ref & TK)",
        teamIds: ["team_helper"],
        skillIds: ["license_ref", "license_tk"],
        isManual: true,
        updatedAt: new Date(),
      },
      m_bob: {
        id: "m_bob",
        name: "Bob (Helper Team, TK)",
        teamIds: ["team_helper"],
        skillIds: ["license_tk"],
        isManual: true,
        updatedAt: new Date(),
      },
      m_charlie: {
        id: "m_charlie",
        name: "Charlie (Helper Team, No Skill)",
        teamIds: ["team_helper"],
        skillIds: [],
        isManual: true,
        updatedAt: new Date(),
      },
      m_diana: {
        id: "m_diana",
        name: "Diana (Home Team Player)",
        teamIds: ["team_home"],
        skillIds: ["license_ref", "license_tk"],
        isManual: true,
        updatedAt: new Date(),
      },
      m_eric: {
        id: "m_eric",
        name: "Eric (Club-Wide Ref)",
        teamIds: [],
        skillIds: ["license_ref"],
        isManual: true,
        updatedAt: new Date(),
      },
    },
    gamedays: {},
    matches: {
      m_target: {
        id: "m_target",
        time: new Date("2026-10-15T14:00:00.000Z"),
        homeTeamId: "team_home",
        awayTeamName: "Guest Team",
        helperTeamId: "team_helper",
        slots: [
          { id: "slot_ref", roleId: "referee", assignedMemberId: null, assignmentStatus: "OPEN", updatedAt: new Date() },
          { id: "slot_tk", roleId: "timekeeper", assignedMemberId: null, assignmentStatus: "OPEN", updatedAt: new Date() },
          { id: "slot_kiosk", roleId: "kiosk", assignedMemberId: null, assignmentStatus: "OPEN", updatedAt: new Date() },
        ],
        updatedAt: new Date(),
      },
    },
  });

  it("calculates member duty counts across season", () => {
    const plan = createTestPlan();
    plan.matches.m_target!.slots[0]!.assignedMemberId = "m_alice";
    plan.matches.m_target!.slots[1]!.assignedMemberId = "m_alice";

    const counts = getMemberDutyCounts(plan);
    expect(counts.get("m_alice")).toBe(2);
    expect(counts.get("m_bob")).toBe(0);
  });

  it("assigns qualified helper team members to matching slots", () => {
    const plan = createTestPlan();
    const result = autoAssignMatchDuties(plan, "m_target");

    expect(result.assignedCount).toBe(3);
    expect(result.unassignedSlotIds).toHaveLength(0);

    const refSlot = plan.matches.m_target!.slots.find(s => s.id === "slot_ref");
    const tkSlot = plan.matches.m_target!.slots.find(s => s.id === "slot_tk");
    const kioskSlot = plan.matches.m_target!.slots.find(s => s.id === "slot_kiosk");

    expect(refSlot?.assignedMemberId).toBe("m_alice"); // Only Alice in helper team has referee license
    expect(tkSlot?.assignedMemberId).toBe("m_bob"); // Bob has tk license
    expect(kioskSlot?.assignedMemberId).toBe("m_charlie"); // Charlie takes kiosk
  });

  it("does not assign playing members (schedule conflict exclusion)", () => {
    const plan = createTestPlan();
    // Diana belongs to team_home, which is playing in m_target at 14:00
    // Even though Diana has referee and tk license, she must NOT be assigned to m_target
    const _result = autoAssignMatchDuties(plan, "m_target");

    const assignedIds = plan.matches.m_target!.slots.map(s => s.assignedMemberId);
    expect(assignedIds).not.toContain("m_diana");
  });

  it("balances duty counts by prioritizing members with fewer duties", () => {
    const plan = createTestPlan();

    // Give Alice 3 existing duties in past matches
    plan.matches.m_past = {
      id: "m_past",
      time: new Date("2026-10-01T14:00:00.000Z"),
      homeTeamId: "team_other",
      awayTeamName: "Guest",
      slots: [
        { id: "p1", roleId: "kiosk", assignedMemberId: "m_alice", assignmentStatus: "ASSIGNED", updatedAt: new Date() },
        { id: "p2", roleId: "kiosk", assignedMemberId: "m_alice", assignmentStatus: "ASSIGNED", updatedAt: new Date() },
        { id: "p3", roleId: "kiosk", assignedMemberId: "m_alice", assignmentStatus: "ASSIGNED", updatedAt: new Date() },
      ],
      updatedAt: new Date(),
    };

    // Both Bob and Charlie could do kiosk, but Charlie has 0 duties and Alice has 3
    // For kiosk slot only:
    plan.matches.m_target!.slots = [
      { id: "k1", roleId: "kiosk", assignedMemberId: null, assignmentStatus: "OPEN", updatedAt: new Date() },
    ];

    autoAssignMatchDuties(plan, "m_target", { balanceDutyCounts: true });

    // Alice (3 duties) must not be chosen when Bob (0 duties) and Charlie (0 duties) are available
    expect(plan.matches.m_target!.slots[0]!.assignedMemberId).not.toBe("m_alice");
    expect(["m_bob", "m_charlie"]).toContain(plan.matches.m_target!.slots[0]!.assignedMemberId);
  });

  it("falls back to club-wide members when helper team lacks required license", () => {
    const plan = createTestPlan();
    // Remove Alice's referee license so no one in helper team has it
    plan.members.m_alice!.skillIds = ["license_tk"];

    // Eric is a club-wide member with referee license
    const _result = autoAssignMatchDuties(plan, "m_target");

    const refSlot = plan.matches.m_target!.slots.find(s => s.id === "slot_ref");
    expect(refSlot?.assignedMemberId).toBe("m_eric");
  });

  it("does not overwrite already assigned slots", () => {
    const plan = createTestPlan();
    plan.matches.m_target!.slots[0]!.assignedMemberId = "m_eric";

    const result = autoAssignMatchDuties(plan, "m_target");
    expect(plan.matches.m_target!.slots[0]!.assignedMemberId).toBe("m_eric");
    expect(result.assignedCount).toBe(2);
  });

  it("reports unassigned slots when no eligible candidates exist", () => {
    const plan = createTestPlan();
    // Empty all members
    plan.members = {};

    const result = autoAssignMatchDuties(plan, "m_target");
    expect(result.assignedCount).toBe(0);
    expect(result.unassignedSlotIds).toEqual(["slot_ref", "slot_tk", "slot_kiosk"]);
  });

  it("uses role skills as the shared capability rule", () => {
    const plan = createTestPlan();
    const slot = plan.matches.m_target!.slots[0]!;

    expect(isMemberEligibleForSlot(plan, slot, "m_alice")).toBe(true);
    expect(isMemberEligibleForSlot(plan, slot, "m_bob")).toBe(false);
  });

  it("assigns and unassigns match and gameday duties through the shared operation", () => {
    const plan = createTestPlan();
    const now = new Date("2026-10-25T12:00:00.000Z");
    plan.gamedays.g1 = {
      id: "g1",
      date: "2026-10-15",
      locationId: "hall",
      matchIds: ["m_target"],
      slots: [{ id: "gameday-slot", roleId: "referee", assignedMemberId: null, assignmentStatus: "OPEN", updatedAt: new Date(0) }],
      closingTime: "18:00:00",
      updatedAt: new Date(0),
    };

    assignDuty(plan, { scope: "match", parentId: "m_target", dutyId: "slot_ref" }, "m_alice", now);
    assignDuty(plan, { scope: "gameday", parentId: "g1", dutyId: "gameday-slot" }, "m_alice", now);
    expect(plan.matches.m_target!.slots[0]).toMatchObject({ assignedMemberId: "m_alice", assignmentStatus: "ASSIGNED", updatedAt: now });
    expect(plan.gamedays.g1!.slots[0]).toMatchObject({ assignedMemberId: "m_alice", assignmentStatus: "ASSIGNED", updatedAt: now });

    unassignDuty(plan, { scope: "match", parentId: "m_target", dutyId: "slot_ref" }, now);
    unassignDuty(plan, { scope: "gameday", parentId: "g1", dutyId: "gameday-slot" }, now);
    expect(plan.matches.m_target!.slots[0]).toMatchObject({ assignedMemberId: null, assignmentStatus: "OPEN" });
    expect(plan.gamedays.g1!.slots[0]).toMatchObject({ assignedMemberId: null, assignmentStatus: "OPEN" });
  });

  it("rejects assigning an occupied or ineligible duty and unassigning an open duty", () => {
    const plan = createTestPlan();
    const now = new Date("2026-10-25T12:00:00.000Z");
    const ref = { scope: "match" as const, parentId: "m_target", dutyId: "slot_ref" };

    expect(() => assignDuty(plan, ref, "m_alice", now)).not.toThrow();
    expect(() => assignDuty(plan, ref, "m_eric", now)).toThrow("already been claimed");
    expect(() => unassignDuty(plan, ref, now)).not.toThrow();
    expect(() => unassignDuty(plan, ref, now)).toThrow("not assigned");
    expect(() => assignDuty(plan, ref, "m_bob", now)).toThrow("required capability");
  });

  it("keeps automatic assignment match-scoped and deterministic", () => {
    const plan = createTestPlan();
    const now = new Date("2026-10-25T12:00:00.000Z");

    const result = autoAssignMatchDuties(plan, "m_target", { now });

    expect(result.assignedCount).toBe(3);
    expect(plan.matches.m_target!.slots.every(slot => slot.updatedAt === now)).toBe(true);
    expect(plan.matches.m_target!.updatedAt).toBe(now);
  });

  it("completes assigned duties after the gameday closes", () => {
    const plan = createTestPlan();
    const slot = plan.matches.m_target!.slots[0]!;
    slot.assignedMemberId = "m_alice";
    slot.assignmentStatus = "ASSIGNED";
    plan.gamedays.g1 = {
      id: "g1",
      date: "2026-10-15",
      locationId: "hall",
      matchIds: ["m_target"],
      slots: [],
      closingTime: "18:00:00",
      updatedAt: new Date(),
    };

    expect(completeClosedAssignments(plan, new Date("2026-10-15T17:59:00"))).toBe(0);
    expect(slot.assignmentStatus).toBe("ASSIGNED");
    expect(completeClosedAssignments(plan, new Date("2026-10-15T18:01:00"))).toBe(1);
    expect(slot.assignmentStatus).toBe("COMPLETED");

    unassignDuty(plan, { scope: "match", parentId: "m_target", dutyId: slot.id }, new Date("2026-10-16T12:00:00"));
    expect(slot.assignmentStatus).toBe("OPEN");
    expect(slot.assignedMemberId).toBeNull();
  });

  it("completes assignments at the gameday closing instant", () => {
    const plan = createTestPlan();
    const slot = plan.matches.m_target!.slots[0]!;
    slot.assignedMemberId = "m_alice";
    slot.assignmentStatus = "ASSIGNED";
    plan.gamedays.g1 = {
      id: "g1",
      date: "2026-10-15",
      locationId: "hall",
      matchIds: ["m_target"],
      slots: [],
      closingTime: "18:00:00",
      updatedAt: new Date(),
    };

    expect(completeClosedAssignments(plan, new Date("2026-10-15T18:00:00"))).toBe(1);
    expect(slot.assignmentStatus).toBe("COMPLETED");
  });

  it("ignores cancelled duties when counting member workload", () => {
    const plan = createTestPlan();
    plan.matches.m_target!.slots[0]!.assignedMemberId = "m_alice";
    plan.matches.m_target!.slots[0]!.assignmentStatus = "CANCELLED";
    plan.gamedays.g1 = {
      id: "g1",
      date: "2026-10-15",
      locationId: "hall",
      matchIds: [],
      slots: [{ id: "gd-cancelled", roleId: "kiosk", assignedMemberId: "m_bob", assignmentStatus: "CANCELLED", updatedAt: new Date() }],
      updatedAt: new Date(),
    };

    const counts = getMemberDutyCounts(plan);

    expect(counts.get("m_alice")).toBe(0);
    expect(counts.get("m_bob")).toBe(0);
  });

  it("clears the check-in flag when a duty is unassigned", () => {
    const plan = createTestPlan();
    const now = new Date("2026-10-25T12:00:00.000Z");
    const ref = { scope: "match" as const, parentId: "m_target", dutyId: "slot_ref" };
    assignDuty(plan, ref, "m_alice", now);
    const slot = plan.matches.m_target!.slots[0]!;
    slot.checkedIn = true;

    unassignDuty(plan, ref, now);

    expect(slot.checkedIn).toBe(false);
  });

  it("falls back to club-wide members for skill-free duties when the helper team is exhausted", () => {
    const plan = createTestPlan();
    // Leave only Alice and Bob in the helper team, then book both of them on this match.
    plan.members.m_charlie!.teamIds = [];
    plan.matches.m_target!.slots.unshift(
      { id: "taken-1", roleId: "kiosk", assignedMemberId: "m_alice", assignmentStatus: "ASSIGNED", updatedAt: new Date() },
      { id: "taken-2", roleId: "kiosk", assignedMemberId: "m_bob", assignmentStatus: "ASSIGNED", updatedAt: new Date() },
    );

    autoAssignMatchDuties(plan, "m_target");

    const kioskSlot = plan.matches.m_target!.slots.find(s => s.id === "slot_kiosk");
    expect(kioskSlot?.assignedMemberId).toBe("m_charlie");
  });
});
