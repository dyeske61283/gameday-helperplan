import { mountSuspended } from "@nuxt/test-utils/runtime";
import { flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AssignmentsPage from "../../app/pages/plans/[planId]/assignments.vue";
import SchedulePage from "../../app/pages/plans/[planId]/index.vue";
import { usePlanStore } from "../../app/stores/plan";
import { parseSeasonPlan } from "../../app/utils/plan-types";
import legacyPlan from "../../test/fixtures/legacy-plan-v1.json";

/** Two home matches on one gameday: one without helper team or duties, one with an open duty. */
function seedSchedule() {
  const store = usePlanStore();
  store.createNewPlan("test-plan", "AAAAAAAAAAAAAAAAAAAAAA", { clubName: "Club", season: "2026/2027" });
  store.plan!.config.locations = [{ id: "hall", name: "Main hall" }];
  store.plan!.config.roles = [
    { id: "opening", name: "Hall opening", scope: "gameday" },
    { id: "catering", name: "Catering", scope: "gameday" },
    { id: "timekeeper", name: "Timekeeper", scope: "match" },
  ];
  const team = store.addTeam("Home")!;
  const helperTeam = store.addTeam("Helpers")!;
  const gameday = store.createGameday({ date: "2026-10-25", locationId: "hall" });
  store.createMatch({ gamedayId: gameday.id, time: "2026-10-25T13:00", homeTeamId: team.id, awayTeamName: "Guests" });
  store.createMatch({ gamedayId: gameday.id, time: "2026-10-25T15:00", homeTeamId: team.id, awayTeamName: "Visitors", helperTeamId: helperTeam.id, roleIds: ["timekeeper"] });
  vi.spyOn(store, "savePlan").mockResolvedValue(true);
  return { store, gameday };
}

describe("schedule page", () => {
  let pinia: ReturnType<typeof createPinia>;

  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    useToast().clear();
  });

  it("names the helper team and flags matches without duties or with open duties", async () => {
    const { store, gameday } = seedSchedule();
    const page = await mountSuspended(SchedulePage, {
      route: "/plans/test-plan",
      global: { plugins: [pinia] },
    });

    expect(page.text()).toContain("This fixture has no helper duties.");
    expect(page.text()).toContain("No helper team");
    expect(page.text()).toContain("Helpers");
    expect(page.text()).toContain("Timekeeper");
    expect(page.text()).toContain("Needed");
    expect(store.gamedays[gameday.id]?.slots).toEqual([]);
  });

  it("shows a completed match duty as Completed on the gameday card", async () => {
    const { store } = seedSchedule();
    const match = Object.values(store.matches)[1]!;
    const member = store.addMember({ name: "Anna Schmidt", teamIds: [], skillIds: [] })!;
    Object.assign(match.slots[0]!, { assignmentStatus: "COMPLETED", assignedMemberId: member.id });
    const page = await mountSuspended(SchedulePage, {
      route: "/plans/test-plan",
      global: { plugins: [pinia] },
    });

    expect(page.text()).toContain("Anna Schmidt");
    expect(page.text()).toContain("Completed");
    expect(page.text()).not.toContain("Assigned");
  });

  it("shows a legacy club-wide helper team as no helper team", async () => {
    const store = usePlanStore();
    const raw = structuredClone(legacyPlan);
    raw.matches["match-1"].helperTeamId = "club-wide";
    store.plan = parseSeasonPlan(raw);
    const page = await mountSuspended(SchedulePage, {
      route: `/plans/${raw.id}`,
      global: { plugins: [pinia] },
    });

    expect(page.text()).toContain("No helper team");
    expect(page.text()).not.toContain("club-wide");
  });

  it("shows gameday duties read-only on the gameday card", async () => {
    const { store, gameday } = seedSchedule();
    store.addDuty({ scope: "gameday", parentId: gameday.id }, "opening");
    store.addDuty({ scope: "gameday", parentId: gameday.id }, "catering");
    const member = store.addMember({ name: "Anna Schmidt", teamIds: [], skillIds: [] })!;
    Object.assign(store.gamedays[gameday.id]!.slots[1]!, { assignmentStatus: "ASSIGNED", assignedMemberId: member.id });
    const page = await mountSuspended(SchedulePage, {
      route: "/plans/test-plan",
      global: { plugins: [pinia] },
    });

    expect(page.text()).toContain("Gameday duties");
    expect(page.text()).toContain("Hall opening");
    expect(page.text()).toContain("Catering");
    expect(page.text()).toContain("Anna Schmidt");
    expect(page.text()).toContain("Open");
    // Gameday duty management lives on the assignments page, not the schedule.
    expect(page.findAll("button").some(button => button.text() === "Add gameday duty")).toBe(false);
    expect(page.find("button[aria-label^='Edit ']").exists()).toBe(false);
    expect(page.find("button[aria-label^='Remove ']").exists()).toBe(false);
  });

  it("offers to create the first gameday from the assignments page", async () => {
    const store = usePlanStore();
    store.createNewPlan("test-plan", "AAAAAAAAAAAAAAAAAAAAAA", { clubName: "Club", season: "2026/2027" });
    store.plan!.config.locations = [{ id: "hall", name: "Main hall" }];
    const save = vi.spyOn(store, "savePlan").mockImplementation(async (draft) => {
      if (draft)
        store.plan = draft;
      return true;
    });
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    await page.findAll("button").find(button => button.text() === "Create gameday")!.trigger("click");
    await page.get("input[type='date']").setValue("2026-10-25");
    await page.findAll("form input[type='time']").at(0)!.setValue("12:00");
    await page.findAll("form input[type='time']").at(1)!.setValue("18:00");
    await page.get("textarea").setValue("Bring the key");
    const gamedayForm = () => page.findAll("form").find(form => form.text().includes("Opening time"))!;
    await gamedayForm().trigger("submit");
    await flushPromises();

    expect(Object.values(store.gamedays)).toHaveLength(1);
    expect(Object.values(store.gamedays)[0]).toMatchObject({ date: "2026-10-25", locationId: "hall", openingTime: "12:00:00", closingTime: "18:00:00", notes: "Bring the key", slots: [] });
    expect(page.text()).toContain("2026-10-25");
    expect(save).toHaveBeenCalledOnce();
  });

  it("does not render the season summary cards", async () => {
    seedSchedule();
    const page = await mountSuspended(SchedulePage, {
      route: "/plans/test-plan",
      global: { plugins: [pinia] },
    });

    expect(page.text()).not.toContain("Gamedays");
    expect(page.text()).not.toContain("Total Matches");
    expect(page.text()).not.toContain("Staffed Duty Slots");
  });

  it("makes match titles visibly clickable and calendar markers readable in dark mode", async () => {
    seedSchedule();
    const page = await mountSuspended(SchedulePage, {
      route: "/plans/test-plan",
      global: { plugins: [pinia] },
    });

    const matchLink = page.find("a[href*='/matches/']");
    expect(matchLink.classes()).toContain("underline");
    await page.findAll("button").find(button => button.text() === "Calendar")!.trigger("click");
    const marker = page.find("[id^='calendar-'] a");
    expect(marker.classes()).toContain("dark:text-neutral-950");
  });

  it("keeps the fixtures page informational about an empty schedule", async () => {
    const store = usePlanStore();
    store.createNewPlan("test-plan", "AAAAAAAAAAAAAAAAAAAAAA", { clubName: "Club", season: "2026/2027" });
    const page = await mountSuspended(SchedulePage, {
      route: "/plans/test-plan",
      global: { plugins: [pinia] },
    });

    expect(page.text()).toContain("No gamedays found");
    expect(page.findAll("button").some(button => button.text() === "Create gameday")).toBe(false);
  });

  it("leaves the plan unchanged when gameday creation is cancelled", async () => {
    const store = usePlanStore();
    store.createNewPlan("test-plan", "AAAAAAAAAAAAAAAAAAAAAA", { clubName: "Club", season: "2026/2027" });
    store.plan!.config.locations = [{ id: "hall", name: "Main hall" }];
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    const before = JSON.stringify(store.plan);

    await page.findAll("button").find(button => button.text() === "Create gameday")!.trigger("click");
    await page.get("input[type='date']").setValue("2026-10-25");
    const gamedayForm = () => page.findAll("form").find(form => form.text().includes("Opening time"))!;
    await gamedayForm().findAll("button").find(button => button.text() === "Cancel")!.trigger("click");

    expect(JSON.stringify(store.plan)).toBe(before);
    expect(page.find("input[type='date']").exists()).toBe(false);
  });

  it("keeps a failed match creation open for retry and saves one match with configured duties", async () => {
    const store = usePlanStore();
    store.createNewPlan("test-plan", "AAAAAAAAAAAAAAAAAAAAAA", { clubName: "Club", season: "2026/2027" });
    store.plan!.config.locations = [{ id: "hall", name: "Main hall" }];
    store.plan!.config.roles = [{ id: "referee", name: "Referee", scope: "match", requiredSkillId: "license" }];
    const homeTeam = store.addTeam("Home")!;
    const helperTeam = store.addTeam("Helpers")!;
    const gameday = store.createGameday({ date: "2026-10-25", locationId: "hall" });
    let failSave = true;
    vi.spyOn(store, "savePlan").mockImplementation(async (draft) => {
      if (failSave) {
        store.error = "ui.savePlanFailed";
        return false;
      }
      store.error = null;
      store.plan = draft!;
      return true;
    });
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    const before = JSON.stringify(store.plan);
    const matchForm = () => page.findAll("form").find(form => form.text().includes("Kickoff"))!;

    await page.findAll("button").find(button => button.text() === "Create match")!.trigger("click");
    await page.findAll("label").find(field => field.text().includes("Kickoff"))!.get("input").setValue("2026-10-25T13:00");
    await page.findAll("label").find(field => field.text().includes("Helper team"))!.get("select").setValue(helperTeam.id);
    await page.findAll("label").find(field => field.text().includes("Away team"))!.get("input").setValue("Away");
    expect(matchForm().text()).toContain("Default match duties");
    expect(matchForm().text()).toContain("Referee");
    await matchForm().trigger("submit");
    await flushPromises();

    expect(JSON.stringify(store.plan)).toBe(before);
    expect(matchForm().text()).toContain("Failed to save plan");
    expect(matchForm().get("input[type='datetime-local']").element).toHaveProperty("value", "2026-10-25T13:00");

    failSave = false;
    await matchForm().trigger("submit");
    await flushPromises();

    const match = Object.values(store.matches)[0];
    expect(Object.values(store.matches)).toHaveLength(1);
    expect(store.gamedays[gameday.id]?.matchIds).toEqual([match!.id]);
    expect(match?.homeTeamId).toBe(homeTeam.id);
    expect(match?.helperTeamId).toBe(helperTeam.id);
    expect(match?.slots).toHaveLength(1);
    expect(page.findAll("form").some(form => form.text().includes("Kickoff"))).toBe(false);
  });
});
