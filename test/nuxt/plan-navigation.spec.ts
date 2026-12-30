import { mountSuspended } from "@nuxt/test-utils/runtime";
import { flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";
import DefaultLayout from "../../app/layouts/default.vue";
import AssignmentsPage from "../../app/pages/plans/[planId]/assignments.vue";
import CockpitPage from "../../app/pages/plans/[planId]/cockpit.vue";
import SchedulePage from "../../app/pages/plans/[planId]/index.vue";
import MatchPage from "../../app/pages/plans/[planId]/matches/[matchId].vue";
import OrganizerPage from "../../app/pages/plans/[planId]/organizer.vue";
import { usePlanStore } from "../../app/stores/plan";

function seedPlan(planId = "test-plan", key = "test-key") {
  const store = usePlanStore();
  store.createNewPlan(planId, key, { clubName: "Club", season: "2026/2027" });
  store.plan!.config.locations = [{ id: "hall", name: "Main hall" }];
  store.plan!.config.roles = [
    { id: "opening", name: "Hall opening", scope: "gameday" },
    { id: "timekeeper", name: "Timekeeper", scope: "match" },
  ];
  const home = store.addTeam("Home")!;
  const gameday = store.createGameday({ date: "2026-10-25", locationId: "hall" });
  const match = store.createMatch({
    gamedayId: gameday.id,
    time: "2026-10-25T13:00",
    homeTeamId: home.id,
    awayTeamName: "Visitors",
    roleIds: ["timekeeper"],
  });
  const anna = store.addMember({ name: "Anna Schmidt", teamIds: [], skillIds: [] })!;
  const ben = store.addMember({ name: "Ben Bauer", teamIds: [], skillIds: [] })!;
  vi.spyOn(store, "savePlan").mockResolvedValue(true);
  return { store, gameday, match, anna, ben };
}

function routerOf(wrapper: { vm: unknown }) {
  return (wrapper.vm as { $router: { currentRoute: { value: { fullPath: string; path: string; hash: string } } } }).$router;
}

describe("persistent plan navigation", () => {
  let pinia: ReturnType<typeof createPinia>;

  beforeEach(() => {
    window.localStorage.clear();
    pinia = createPinia();
    setActivePinia(pinia);
    useToast().clear();
  });

  it("exposes club fixtures, helper cockpit, and organizer panel in one persistent action with plan id and key", async () => {
    seedPlan("test-plan", "test-key");
    const page = await mountSuspended(DefaultLayout, {
      route: "/plans/test-plan",
      global: { plugins: [pinia] },
    });

    const nav = page.get("nav[aria-label='Plan navigation']");
    const links = nav.findAll("a");
    expect(links.map(link => link.text())).toEqual([
      "Club fixtures",
      "Helper cockpit",
      "Organizer control panel",
    ]);
    for (const link of links) {
      const href = link.attributes("href") ?? "";
      expect(href).toContain("/plans/test-plan");
      expect(href).toContain("#key=test-key");
    }
    expect(links.map(link => new URL(link.attributes("href")!).pathname)).toEqual([
      "/plans/test-plan",
      "/plans/test-plan/cockpit",
      "/plans/test-plan/organizer",
    ]);
    expect(links[0]!.attributes("aria-current")).toBe("page");
    page.unmount();

    const organizer = await mountSuspended(DefaultLayout, {
      route: "/plans/test-plan/organizer",
      global: { plugins: [pinia] },
    });
    const organizerLinks = organizer.get("nav[aria-label='Plan navigation']").findAll("a");
    expect(organizerLinks[2]!.attributes("aria-current")).toBe("page");
    const organizerHref = organizerLinks[2]!.attributes("href") ?? "";
    expect(organizerHref).toContain("/plans/test-plan/organizer");
    expect(organizerHref).toContain("#key=test-key");
    organizer.unmount();
  });

  it("persists the selected person per plan from the top-right switcher", async () => {
    const { store, anna } = seedPlan("plan-a", "key-a");
    const page = await mountSuspended(DefaultLayout, {
      route: "/plans/plan-a",
      global: { plugins: [pinia] },
    });

    const switcher = page.get("select[aria-label='Selected person']");
    await switcher.setValue(anna.id);
    await flushPromises();

    expect(store.selectedMemberId).toBe(anna.id);
    expect(JSON.parse(window.localStorage.getItem("gameday-selected-member") ?? "{}")).toMatchObject({
      "plan-a": anna.id,
    });

    store.createNewPlan("plan-b", "key-b", { clubName: "Other", season: "2026/2027" });
    expect(store.selectedMemberId).toBeNull();
    store.createNewPlan("plan-a", "key-a", { clubName: "Club", season: "2026/2027" });
    expect(store.selectedMemberId).toBe(anna.id);
    page.unmount();
  });

  it("searches fixtures and people and opens each destination while preserving plan and key", async () => {
    const store = usePlanStore();
    store.loadExamplePlan();
    store.key = "test-key";
    const planId = store.plan!.id;
    const match = store.matches["match-2025-09-21-maenner-i-0"]!;
    const member = store.membersList[0]!;
    const page = await mountSuspended(DefaultLayout, {
      route: `/plans/${planId}`,
      global: { plugins: [pinia] },
    });

    const search = page.get("input[aria-label='Search fixtures and people']");
    await search.setValue("Gast");
    await flushPromises();
    const fixtureResult = page.findAll("a").find(link => link.attributes("href")?.includes(`/matches/${match.id}`));
    expect(fixtureResult).toBeDefined();
    expect(fixtureResult!.attributes("href")).toContain(`/plans/${planId}/matches/`);
    expect(fixtureResult!.attributes("href")).toContain("#key=test-key");

    await search.setValue(member.name);
    await flushPromises();
    const peopleHeading = page.findAll("h2").find(element => element.text() === "People");
    expect(peopleHeading).toBeDefined();
    const personResult = page.findAll("a").find(link => link.text().includes(member.name) && link.attributes("href")?.includes("/cockpit"));
    expect(personResult).toBeDefined();
    expect(personResult!.attributes("href")).toContain("#key=test-key");
    await personResult!.trigger("click");
    await flushPromises();

    expect(store.selectedMemberId).toBe(member.id);
    await vi.waitFor(() => {
      expect(routerOf(page).currentRoute.value.path).toBe(`/plans/${planId}/cockpit`);
    });
    expect(routerOf(page).currentRoute.value.hash).toBe("#key=test-key");
    page.unmount();
  });

  it("renders language and theme controls in a secondary menu instead of primary header chrome", async () => {
    seedPlan();
    const page = await mountSuspended(DefaultLayout, {
      route: "/plans/test-plan",
      global: { plugins: [pinia] },
    });

    expect(page.get("button[aria-label='Preferences']").attributes("aria-label")).toBe("Preferences");
    expect(page.findAll("button[aria-label='Toggle color mode']")).toHaveLength(0);
    page.unmount();
  });

  it("keeps fixtures focused on fixture information and details links", async () => {
    const { match } = seedPlan();
    const page = await mountSuspended(SchedulePage, {
      route: "/plans/test-plan",
      global: { plugins: [pinia] },
    });

    expect(page.text()).toContain("Home");
    expect(page.text()).toContain("Visitors");
    expect(page.find(`a[href*='/matches/${match.id}']`).exists()).toBe(true);
    expect(page.findAll("button").some(button => button.text() === "Create gameday")).toBe(false);
    expect(page.findAll("button").some(button => button.text() === "Create match")).toBe(false);
    expect(page.findAll("a").some(link => link.text() === "Manage Duties")).toBe(false);
    expect(page.findAll("a").some(link => link.text() === "Teams & Roster")).toBe(false);
    expect(page.findAll("a").some(link => link.text() === "Edit Plan")).toBe(false);
  });

  it("keeps cockpit focused on personal duties and links assigned duties to cockpit and organizer assignment edit", async () => {
    const { store, match, anna } = seedPlan();
    const slot = match.slots[0]!;
    Object.assign(slot, { assignmentStatus: "ASSIGNED", assignedMemberId: anna.id });
    store.selectedMemberId = anna.id;

    const page = await mountSuspended(CockpitPage, {
      route: "/plans/test-plan/cockpit",
      global: { plugins: [pinia] },
    });

    expect(page.text()).toContain("Timekeeper");
    const links = page.findAll("a");
    const cockpitLink = links.find(link => link.text().includes("Helper cockpit"));
    expect(cockpitLink).toBeDefined();
    const organizerLink = links.find(link => link.text().includes("Organizer assignment"));
    expect(organizerLink).toBeDefined();
    expect(organizerLink!.attributes("href")).toContain("/plans/test-plan/assignments");
    expect(organizerLink!.attributes("href")).toContain(`match=${match.id}`);
    expect(organizerLink!.attributes("href")).toContain(`duty=${slot.id}`);
    expect(organizerLink!.attributes("href")).toContain("#key=test-key");
    expect(page.findAll("button").some(button => button.text() === "Save Plan")).toBe(false);
  });

  it("exposes both cockpit and organizer assignment locations on an assigned fixture duty", async () => {
    const { store, match, anna } = seedPlan();
    const slot = match.slots[0]!;
    Object.assign(slot, { assignmentStatus: "ASSIGNED", assignedMemberId: anna.id });
    store.selectedMemberId = anna.id;

    const page = await mountSuspended(MatchPage, {
      route: `/plans/test-plan/matches/${match.id}`,
      global: { plugins: [pinia] },
    });

    const links = page.findAll("a");
    const cockpitLink = links.find(link => link.text().includes("Helper cockpit"));
    expect(cockpitLink).toBeDefined();
    expect(cockpitLink!.attributes("href")).toContain("/plans/test-plan/cockpit");
    expect(cockpitLink!.attributes("href")).toContain(`member=${anna.id}`);
    expect(cockpitLink!.attributes("href")).toContain("#key=test-key");
    const organizerLink = links.find(link => link.text().includes("Organizer assignment"));
    expect(organizerLink).toBeDefined();
    expect(organizerLink!.attributes("href")).toContain("/plans/test-plan/assignments");
    expect(organizerLink!.attributes("href")).toContain(`match=${match.id}`);
    expect(organizerLink!.attributes("href")).toContain(`duty=${slot.id}`);
    expect(organizerLink!.attributes("href")).toContain("#key=test-key");
  });

  it("keeps organizer panel focused on organizer actions and links to existing organizer routes", async () => {
    seedPlan();
    const page = await mountSuspended(OrganizerPage, {
      route: "/plans/test-plan/organizer",
      global: { plugins: [pinia] },
    });

    expect(page.get("h1").text()).toBe("Organizer control panel");
    const links = page.findAll("a");
    for (const path of ["/plans/test-plan/assignments", "/plans/test-plan/teams", "/plans/test-plan/setup"]) {
      const link = links.find(candidate => candidate.attributes("href")?.includes(path));
      expect(link, path).toBeDefined();
      expect(link!.attributes("href")).toContain("#key=test-key");
    }
    expect(page.findAll("button").some(button => button.text() === "Create gameday")).toBe(true);
    expect(page.findAll("button").some(button => button.text() === "Claim")).toBe(false);
  });

  it("opens the organizer assignment editor from an assigned-duty deep link", async () => {
    const { match } = seedPlan();
    const slot = match.slots[0]!;
    const page = await mountSuspended(AssignmentsPage, {
      route: `/plans/test-plan/assignments?match=${match.id}&duty=${slot.id}`,
      global: { plugins: [pinia] },
    });
    await flushPromises();

    const dialog = [...document.querySelectorAll("[role='dialog']")].find(element => element.textContent?.includes("Assign Helper to Slot"));
    expect(dialog).toBeDefined();
    expect(dialog!.textContent).toContain("Timekeeper");
    page.unmount();
  });

  it("opens a second organizer assignment editor when the duty deep link changes without unmounting", async () => {
    const { store, match } = seedPlan();
    store.plan!.config.roles.push({ id: "secretary", name: "Secretary", scope: "match" });
    const first = match.slots[0]!;
    const second = store.addDuty({ scope: "match", parentId: match.id }, "secretary");
    const page = await mountSuspended(AssignmentsPage, {
      route: `/plans/test-plan/assignments?match=${match.id}&duty=${first.id}`,
      global: { plugins: [pinia] },
    });
    await flushPromises();
    const dialog = () => [...document.querySelectorAll("[role='dialog']")].find(element => element.textContent?.includes("Assign Helper to Slot"));
    expect(dialog()?.textContent).toContain("Timekeeper");
    await [...dialog()!.querySelectorAll("button")].find(button => button.textContent?.trim() === "Cancel")!.click();
    await flushPromises();
    expect(dialog()).toBeUndefined();

    const router = (page.vm as { $router: { push: (path: string) => Promise<void> } }).$router;
    await router.push(`/plans/test-plan/assignments?match=${match.id}&duty=${second.id}`);
    await flushPromises();
    expect(dialog()?.textContent).toContain("Secretary");

    await [...dialog()!.querySelectorAll("button")].find(button => button.textContent?.trim() === "Cancel")!.click();
    await flushPromises();
    await router.push("/plans/test-plan/assignments");
    await flushPromises();
    await router.push(`/plans/test-plan/assignments?match=${match.id}&duty=${first.id}`);
    await flushPromises();
    expect(dialog()?.textContent).toContain("Timekeeper");
    page.unmount();
  });
});
