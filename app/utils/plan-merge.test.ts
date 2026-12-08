import { describe, expect, it } from "vitest";
import legacyPlan from "../../test/fixtures/legacy-plan-v1.json";
import { mergePlans } from "./plan-merge";
import { parseSeasonPlan } from "./plan-types";

describe("mergePlans", () => {
  it("automatically combines independent edits", () => {
    const base = parseSeasonPlan(legacyPlan);
    const local = structuredClone(base);
    const remote = structuredClone(base);
    local.season = "2027/2028";
    remote.club.name = "Remote Club Name";

    const result = mergePlans(base, local, remote);

    expect(result.conflicts).toEqual([]);
    expect(result.plan.season).toBe("2027/2028");
    expect(result.plan.club.name).toBe("Remote Club Name");
  });

  it("retains both sides of same-field conflicts until a side is chosen", () => {
    const base = parseSeasonPlan(legacyPlan);
    const local = structuredClone(base);
    const remote = structuredClone(base);
    local.club.name = "Local name";
    remote.club.name = "Remote name";

    const result = mergePlans(base, local, remote);

    expect(result.plan.club.name).toBe("Local name");
    expect(result.conflicts).toContainEqual({ path: "club.name", base: base.club.name, local: "Local name", remote: "Remote name" });
  });

  it("reports every conflicting field independently", () => {
    const base = parseSeasonPlan(legacyPlan);
    const local = structuredClone(base);
    const remote = structuredClone(base);
    local.club.name = "Local name";
    remote.club.name = "Remote name";
    local.season = "2027/2028";
    remote.season = "2028/2029";

    const result = mergePlans(base, local, remote);

    expect(result.plan.club.name).toBe("Local name");
    expect(result.plan.season).toBe("2027/2028");
    expect(result.conflicts.map(conflict => conflict.path)).toEqual(["club.name", "season"]);
  });

  it("merges relationship membership by ID without using array position", () => {
    const base = parseSeasonPlan(legacyPlan);
    const local = structuredClone(base);
    const remote = structuredClone(base);
    const memberId = Object.keys(base.members)[0]!;
    const before = base.members[memberId]!.teamIds;
    local.members[memberId]!.teamIds = [...before, "team-local"];
    remote.members[memberId]!.teamIds = [...before, "team-remote"];

    const result = mergePlans(base, local, remote);

    expect(result.conflicts).toEqual([]);
    expect(result.plan.members[memberId]!.teamIds).toEqual([...before, "team-local", "team-remote"]);
  });

  it("merges ordered entities by stable ID rather than array position", () => {
    const base = parseSeasonPlan(legacyPlan);
    const local = structuredClone(base);
    const remote = structuredClone(base);
    local.config.roles.find(role => role.id === "volunteer")!.name = "Local role name";
    remote.config.roles.find(role => role.id === "timekeeper")!.name = "Remote role name";

    const result = mergePlans(base, local, remote);

    expect(result.conflicts).toEqual([]);
    expect(result.plan.config.roles.map(role => role.name)).toEqual(["Local role name", "Remote role name"]);
  });

  it("merges generated update timestamps while combining edits to one entity", () => {
    const base = parseSeasonPlan(legacyPlan);
    const local = structuredClone(base);
    const remote = structuredClone(base);
    const memberId = Object.keys(base.members)[0]!;
    local.members[memberId]!.name = "Local name";
    local.members[memberId]!.updatedAt = new Date("2026-01-01T00:00:00Z");
    remote.members[memberId]!.isManual = !base.members[memberId]!.isManual;
    remote.members[memberId]!.updatedAt = new Date("2026-02-01T00:00:00Z");

    const result = mergePlans(base, local, remote);

    expect(result.conflicts).toEqual([]);
    expect(result.plan.members[memberId]!.name).toBe("Local name");
    expect(result.plan.members[memberId]!.isManual).toBe(!base.members[memberId]!.isManual);
    expect(result.plan.members[memberId]!.updatedAt).toEqual(new Date("2026-02-01T00:00:00Z"));
  });

  it("adopts a one-sided reorder from the remote side", () => {
    const base = parseSeasonPlan(legacyPlan);
    const remote = structuredClone(base);
    remote.config.roles = [remote.config.roles[1]!, remote.config.roles[0]!, ...remote.config.roles.slice(2)];

    const result = mergePlans(base, structuredClone(base), remote);

    expect(result.conflicts).toEqual([]);
    expect(result.plan.config.roles.map(role => role.id)).toEqual(remote.config.roles.map(role => role.id));
  });

  it("reports delete-versus-edit on stable entity IDs", () => {
    const base = parseSeasonPlan(legacyPlan);
    const local = structuredClone(base);
    const remote = structuredClone(base);
    const memberId = Object.keys(base.members)[0]!;
    delete local.members[memberId];
    remote.members[memberId]!.name = "Remote edit";

    const result = mergePlans(base, local, remote);

    expect(result.conflicts[0]?.path).toBe(`members.${memberId}`);
    expect(result.conflicts[0]?.local).toBeUndefined();
    expect(result.conflicts[0]?.remote).toMatchObject({ name: "Remote edit" });
    expect(result.plan.members[memberId]).toBeUndefined();
  });
});
