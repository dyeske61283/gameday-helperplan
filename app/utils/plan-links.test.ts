import { describe, expect, it } from "vitest";
import { createPlanLink, createShareLink } from "./plan-links";

describe("createPlanLink", () => {
  it("creates canonical and nested encrypted links", () => {
    expect(createPlanLink("plan-1", "abc_def")).toBe("/plans/plan-1#key=abc_def");
    expect(createPlanLink("plan-1", "abc_def", "/plans/plan-1/setup")).toBe("/plans/plan-1/setup#key=abc_def");
    expect(createPlanLink("plan-1", "abc_def", "/plans/plan-1/matches/match-1")).toBe("/plans/plan-1/matches/match-1#key=abc_def");
    expect(createPlanLink("plan-1", "abc_def", "/plans/plan-1/cockpit?member=member-1")).toBe("/plans/plan-1/cockpit?member=member-1#key=abc_def");
  });

  it("creates absolute share links without making navigation links external", () => {
    expect(createPlanLink("plan-1", "abc_def").startsWith("/")).toBe(true);
    expect(createShareLink("plan-1", "abc_def")).toBe("http://localhost/plans/plan-1#key=abc_def");
    expect(createShareLink("plan-1", "abc_def", "/plans/plan-1/setup")).toBe("http://localhost/plans/plan-1/setup#key=abc_def");
  });
});
