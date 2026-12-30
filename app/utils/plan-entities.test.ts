import type { SeasonPlan } from "./plan-types";
import { describe, expect, it } from "vitest";
import legacyPlan from "../../test/fixtures/legacy-plan-v1.json";
import {
  addDuties,
  addDuty,
  addGameday,
  addLocation,
  addMatch,
  addMember,
  addRole,
  addSkill,
  addTeam,
  deleteDuty,
  deleteGameday,
  deleteLocation,
  deleteMatch,
  deleteMember,
  deleteRole,
  deleteSkill,
  deleteTeam,
  PlanDomainError,
  replaceLocations,
  replaceRoles,
  setMatchHelperTeam,
  updateClub,
  updateDuty,
  updateGameday,
  updateLocation,
  updateMatch,
  updateMember,
  updatePlanSeason,
  updateRole,
  updateSkill,
  updateTeam,
  validatePlanReferences,
} from "./plan-entities";
import { parseSeasonPlan } from "./plan-types";

const now = new Date("2026-10-25T12:00:00.000Z");

function fixture(): SeasonPlan {
  return parseSeasonPlan(structuredClone(legacyPlan));
}

function expectDomainError(run: () => void, code: PlanDomainError["code"], message: string) {
  try {
    run();
    throw new Error("Expected the operation to fail");
  }
  catch (error) {
    expect(error).toBeInstanceOf(PlanDomainError);
    expect((error as PlanDomainError).code).toBe(code);
    expect((error as PlanDomainError).message).toContain(message);
  }
}

function captureDomainError(run: () => void): PlanDomainError {
  try {
    run();
    throw new Error("Expected the operation to fail");
  }
  catch (error) {
    expect(error).toBeInstanceOf(PlanDomainError);
    return error as PlanDomainError;
  }
}

describe("plan entity operations", () => {
  it("adds and partially edits entities with generated IDs and supplied timestamps", () => {
    const plan = fixture();

    const team = addTeam(plan, { name: "  New Team  ", league: "League" }, now);
    expect(team.id).toMatch(/^team-/);
    expect(team.name).toBe("New Team");
    expect(team.updatedAt).toBe(now);
    expect(addTeam(plan, { name: "Injected" }, now, prefix => `${prefix}-fixed`).id).toBe("team-fixed");
    updateTeam(plan, team.id, { league: "" }, now);
    expect(team.league).toBeUndefined();

    const skill = addSkill(plan, { name: "License" }, now);
    const member = addMember(plan, { name: " Helper ", teamIds: [team.id], skillIds: [skill.id] }, now);
    expect(member.id).toMatch(/^member-/);
    expect(member.teamIds).toEqual([team.id]);
    expect(member.skillIds).toEqual([skill.id]);
    updateMember(plan, member.id, { name: "Renamed" }, now);
    expect(member.name).toBe("Renamed");

    const location = addLocation(plan, { name: "Hall", note: "Side entrance" }, now);
    const role = addRole(plan, { name: "Door", scope: "gameday", requiredSkillId: skill.id }, now);
    const gameday = addGameday(plan, {
      date: "2026-11-01",
      locationId: location.id,
      openingTime: "16:00",
      closingTime: "21:00",
    }, now);
    expect(gameday.openingTime).toBe("16:00:00");
    updateGameday(plan, gameday.id, { notes: "Changed" }, now);
    expect(gameday.notes).toBe("Changed");

    const match = addMatch(plan, {
      time: "2026-11-01T18:00:00.000Z",
      homeTeamId: team.id,
      awayTeamName: "Visitors",
      helperTeamId: team.id,
    }, now);
    expect(match.id).toMatch(/^match-/);
    setMatchHelperTeam(plan, match.id, null, now);
    expect(match.helperTeamId).toBeUndefined();

    const duty = addDuty(plan, "gameday", gameday.id, { roleId: role.id }, now);
    expect(duty).toMatchObject({ roleId: role.id, assignmentStatus: "OPEN", assignedMemberId: null });
    updateDuty(plan, "gameday", gameday.id, duty.id, { roleId: role.id }, now);
    expect(plan.lastUpdated).toBe(now);

    updateClub(plan, { name: "Club", contactEmail: "a@b.c", homepage: "" }, now);
    expect(plan.club.name).toBe("Club");
    expect(plan.club.homepage).toBe("");
    updatePlanSeason(plan, "2026/2027", now);
    expect(plan.season).toBe("2026/2027");
    updateSkill(plan, skill.id, { name: "License 2" }, now);
    updateRole(plan, role.id, { name: "Door 2" }, now);
    updateLocation(plan, location.id, { link: "https://example.com" }, now);
    updateMatch(plan, match.id, { awayTeamName: "Guests" }, now);
  });

  it("replaces configured roles and locations through shared operations", () => {
    const plan = fixture();

    replaceRoles(plan, [
      { id: "door", name: "Door", scope: "gameday" },
      { id: "ref", name: "Referee", scope: "match", requiredSkillId: "esb" },
    ], now);
    replaceLocations(plan, [{ id: "hall", name: "Hall", note: "Side entrance" }], now);

    expect(plan.config.roles).toEqual([
      { id: "door", name: "Door", scope: "gameday" },
      { id: "ref", name: "Referee", scope: "match", requiredSkillId: "esb" },
    ]);
    expect(plan.config.locations).toEqual([{ id: "hall", name: "Hall", note: "Side entrance" }]);
    expect(() => replaceRoles(plan, [{ id: "bad", name: "Bad", scope: "match", requiredSkillId: "missing" }], now)).toThrow("Skill not found");
  });

  it("rejects invalid references before mutating", () => {
    const plan = fixture();
    const before = JSON.stringify(plan);

    expectDomainError(() => addMember(plan, { name: "Missing", teamIds: ["missing"] }, now), "VALIDATION", "Team not found");
    expectDomainError(() => addMatch(plan, { time: "2026-11-01T18:00:00.000Z", homeTeamId: "missing", awayTeamName: "Guests" }, now), "NOT_FOUND", "Team not found");
    expectDomainError(() => addGameday(plan, { date: "2026-11-01", locationId: "missing" }, now), "NOT_FOUND", "Location not found");
    expectDomainError(() => addRole(plan, { name: "Door", scope: "gameday", requiredSkillId: "missing" }, now), "NOT_FOUND", "Skill not found");
    expectDomainError(() => addDuty(plan, "match", "match-1", { roleId: "volunteer" }, now), "VALIDATION", "role \"volunteer\" has scope gameday and cannot be attached to match \"match-1\"");
    expectDomainError(() => addMatch(plan, { time: "2026-02-30T18:00:00.000Z", homeTeamId: "team-1", awayTeamName: "Guests" }, now), "VALIDATION", "expected a Z-suffixed UTC string like 2026-09-26T17:00:00.000Z");
    expectDomainError(() => addGameday(plan, { date: "2026-02-30", locationId: "location-1" }, now), "VALIDATION", "ISO date");
    expectDomainError(() => addGameday(plan, { date: "2026-11-01", locationId: "location-1", openingTime: "18:00", closingTime: "12:00" }, now), "VALIDATION", "closing time");

    expect(JSON.stringify(plan)).toBe(before);
  });

  it("refuses to delete referenced or occupied entities", () => {
    const plan = fixture();

    expectDomainError(() => deleteTeam(plan, "team-1"), "REFERENCE_CONFLICT", "member eligible");
    expectDomainError(() => deleteSkill(plan, "esb"), "REFERENCE_CONFLICT", "member eligible");
    expectDomainError(() => deleteMember(plan, "eligible"), "REFERENCE_CONFLICT", "assigned to");
    expectDomainError(() => deleteLocation(plan, "location-1"), "REFERENCE_CONFLICT", "gameday gameday-1");
    expectDomainError(() => deleteRole(plan, "timekeeper"), "REFERENCE_CONFLICT", "used by");
    expectDomainError(() => deleteMatch(plan, "match-1"), "REFERENCE_CONFLICT", "unlink the match from its gameday first");
    expectDomainError(() => deleteGameday(plan, "gameday-1"), "REFERENCE_CONFLICT", "gamedays edit gameday-1 --match-ids \"\"");
    expectDomainError(() => deleteDuty(plan, "match", "match-1", "match-slot-assigned"), "REFERENCE_CONFLICT", "assigned; unassign it first");
  });

  it("carries blocking reference details for the UI on deletion conflicts", () => {
    const plan = fixture();

    expect(captureDomainError(() => deleteTeam(plan, "team-1")).details).toContain("member eligible (teamIds)");
    expect(captureDomainError(() => deleteMember(plan, "eligible")).details).toContain("duty gameday-1/gameday-slot-1");
  });

  it("allows deletion after references and occupancy are resolved", () => {
    const plan = fixture();
    const team = addTeam(plan, { name: "Empty" }, now);
    const member = addMember(plan, { name: "Free" }, now);
    const skill = addSkill(plan, { name: "Unused" }, now);
    const location = addLocation(plan, { name: "Unused hall" }, now);
    const role = addRole(plan, { name: "Unused role", scope: "match" }, now);

    deleteTeam(plan, team.id);
    deleteMember(plan, member.id);
    deleteSkill(plan, skill.id);
    deleteLocation(plan, location.id);
    deleteRole(plan, role.id);

    const match = addMatch(plan, { time: "2026-11-01T18:00:00.000Z", homeTeamId: "team-1", awayTeamName: "Guests" }, now);
    deleteMatch(plan, match.id);

    const gameday = addGameday(plan, { date: "2026-11-02", locationId: "location-1" }, now);
    const duty = addDuty(plan, "gameday", gameday.id, { roleId: "volunteer" }, now);
    deleteDuty(plan, "gameday", gameday.id, duty.id);
    deleteGameday(plan, gameday.id);

    expect(plan.teams[team.id]).toBeUndefined();
    expect(plan.members[member.id]).toBeUndefined();
    expect(plan.skills[skill.id]).toBeUndefined();
    expect(plan.config.locations.some(entry => entry.id === location.id)).toBe(false);
    expect(plan.config.roles.some(entry => entry.id === role.id)).toBe(false);
    expect(plan.matches[match.id]).toBeUndefined();
    expect(plan.gamedays[gameday.id]).toBeUndefined();
  });

  it("reports referential integrity problems without mutating", () => {
    const plan = fixture();
    plan.members.eligible!.teamIds.push("missing-team");
    plan.gamedays["gameday-1"]!.matchIds.push("missing-match");

    expect(validatePlanReferences(plan)).toEqual([
      "Member eligible references missing team missing-team",
      "Gameday gameday-1 references missing match missing-match",
    ]);
  });

  it("reports a match pointing at a missing helper team", () => {
    const plan = fixture();
    plan.matches["match-1"]!.helperTeamId = "deleted-team";

    expect(validatePlanReferences(plan)).toContain("Match match-1 references missing helper team deleted-team");
  });

  it("refuses to delete a member who still holds a gameday duty", () => {
    const plan = fixture();
    plan.matches["match-1"]!.slots[1]!.assignedMemberId = null;
    plan.matches["match-1"]!.slots[1]!.assignmentStatus = "OPEN";

    expectDomainError(() => deleteMember(plan, "eligible"), "REFERENCE_CONFLICT", "gameday-1/gameday-slot-1");
  });

  it("refuses to delete a team used only as a match helper team", () => {
    const plan = fixture();
    const helperTeam = addTeam(plan, { name: "Helper only" }, now);
    plan.matches["match-1"]!.helperTeamId = helperTeam.id;

    expectDomainError(() => deleteTeam(plan, helperTeam.id), "REFERENCE_CONFLICT", "helperTeamId");
  });

  it("adds roles to several parents in one step and skips duties that already exist", () => {
    const plan = fixture();
    const match2 = addMatch(plan, { time: "2026-11-01T18:00:00.000Z", homeTeamId: "team-1", awayTeamName: "Guests" }, now);
    const match3 = addMatch(plan, { time: "2026-11-02T18:00:00.000Z", homeTeamId: "team-1", awayTeamName: "Guests" }, now);
    let sequence = 0;

    const added = addDuties(plan, "match", ["match-1", match2.id, match3.id, match2.id], ["timekeeper", "timekeeper"], now, prefix => `${prefix}-${++sequence}`);

    expect(added.map(slot => slot.id)).toEqual(["duty-1", "duty-2"]);
    expect(added.every(slot => slot.assignmentStatus === "OPEN" && slot.assignedMemberId === null)).toBe(true);
    expect(plan.matches["match-1"]!.slots).toHaveLength(2);
    expect(plan.matches[match2.id]!.slots.map(slot => slot.roleId)).toEqual(["timekeeper"]);
    expect(plan.matches[match3.id]!.slots.map(slot => slot.roleId)).toEqual(["timekeeper"]);

    expect(addDuties(plan, "match", ["match-1", match2.id, match3.id], ["timekeeper"], now)).toEqual([]);
    expect(plan.matches[match2.id]!.slots).toHaveLength(1);
  });

  it("validates every parent and role before adding any bulk duty", () => {
    const plan = fixture();
    const before = JSON.stringify(plan);

    expectDomainError(() => addDuties(plan, "match", ["match-1", "missing"], ["timekeeper"], now), "NOT_FOUND", "Match not found: \"missing\"");
    expectDomainError(() => addDuties(plan, "match", ["match-1"], ["timekeeper", "volunteer"], now), "VALIDATION", "role \"volunteer\" has scope gameday and cannot be attached to match \"match-1\"");
    expectDomainError(() => addDuties(plan, "gameday", ["gameday-1"], ["timekeeper"], now), "VALIDATION", "role \"timekeeper\" has scope match and cannot be attached to gameday \"gameday-1\"");
    expectDomainError(() => addDuties(plan, "match", ["match-1"], ["missing-role"], now), "NOT_FOUND", "Role not found: \"missing-role\"");

    expect(JSON.stringify(plan)).toBe(before);
  });

  it("refuses to edit an occupied duty", () => {
    const plan = fixture();

    expectDomainError(
      () => updateDuty(plan, "match", "match-1", "match-slot-assigned", { roleId: "timekeeper" }, now),
      "INVALID_STATE",
      "unassign it first",
    );
  });

  it("rejects out-of-range gameday times", () => {
    const plan = fixture();

    expectDomainError(() => addGameday(plan, { date: "2026-11-01", locationId: "location-1", openingTime: "24:00" }, now), "VALIDATION", "HH:MM");
    expectDomainError(() => updateGameday(plan, "gameday-1", { closingTime: "12:60" }, now), "VALIDATION", "HH:MM");
  });
});
