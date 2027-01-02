import { mountSuspended } from "@nuxt/test-utils/runtime";
import { DOMWrapper, flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toRaw } from "vue";
import DefaultLayout from "../../app/layouts/default.vue";
import AssignmentsPage from "../../app/pages/plans/[planId]/assignments.vue";
import CockpitPage from "../../app/pages/plans/[planId]/cockpit.vue";
import SchedulePage from "../../app/pages/plans/[planId]/index.vue";
import MatchPage from "../../app/pages/plans/[planId]/matches/[matchId].vue";
import OrganizerPage from "../../app/pages/plans/[planId]/organizer.vue";
import SetupPage from "../../app/pages/plans/[planId]/setup.vue";
import TeamsPage from "../../app/pages/plans/[planId]/teams.vue";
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
  const reserve = store.addTeam("Reserve")!;
  const gameday = store.createGameday({ date: "2026-10-25", locationId: "hall" });
  const match = store.createMatch({
    gamedayId: gameday.id,
    time: "2026-10-25T13:00",
    homeTeamId: home.id,
    awayTeamName: "Visitors",
    roleIds: ["timekeeper"],
  });
  const anna = store.addMember({ name: "Anna Schmidt", teamIds: [home.id], skillIds: [] })!;
  const ben = store.addMember({ name: "Ben Bauer", teamIds: [reserve.id], skillIds: [] })!;
  vi.spyOn(store, "savePlan").mockResolvedValue(true);
  return { store, gameday, match, anna, ben, home, reserve };
}

function routerOf(wrapper: { vm: unknown }) {
  return (wrapper.vm as { $router: { currentRoute: { value: { fullPath: string; path: string; hash: string; query: Record<string, string | string[]> } } } }).$router;
}

async function openAvatarMenu(page: { get: (selector: string) => { trigger: (event: string) => Promise<void> } }) {
  await page.get("button[aria-label*='Preferences']").trigger("click");
  await flushPromises();
}

function menuItem(label: string) {
  return [...document.querySelectorAll("[role='menuitem']")].find(element => element.textContent?.includes(label)) as HTMLElement | undefined;
}

function dialogElement(title: string) {
  return [...document.querySelectorAll("[role='dialog']")].find(element => element.textContent?.includes(title));
}

describe("persistent plan navigation", () => {
  let pinia: ReturnType<typeof createPinia>;

  beforeEach(() => {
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
    expect(links.map(link => new URL(link.attributes("href")!, "http://localhost").pathname)).toEqual([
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

  it("changes the selected person per plan from the avatar menu with search and team filters", async () => {
    const { store, anna, home } = seedPlan("plan-a", "key-a");
    const page = await mountSuspended(DefaultLayout, {
      route: "/plans/plan-a",
      global: { plugins: [pinia] },
    });

    const avatar = page.get("button[aria-label*='Preferences']");
    expect(avatar.text()).toBe("?");
    await openAvatarMenu(page);
    const changeItem = menuItem("Change selected person");
    expect(changeItem).toBeDefined();
    changeItem!.click();
    await flushPromises();

    const dialog = new DOMWrapper(dialogElement("Change selected person")!);
    await dialog.get("select[aria-label='Filter by team']").setValue(home.id);
    expect(dialog.text()).toContain("Anna Schmidt");
    expect(dialog.text()).not.toContain("Ben Bauer");
    await dialog.get("input[aria-label='Search people']").setValue("Anna");
    await dialog.findAll("button").find(button => button.text().includes("Anna Schmidt"))!.trigger("click");
    await dialog.findAll("button").find(button => button.text() === "Confirm selection")!.trigger("click");
    await flushPromises();

    expect(store.selectedMemberId).toBe(anna.id);
    expect(avatar.text()).toBe("AS");
    expect(avatar.attributes("aria-label")).toContain("AS");

    const planA = store.plan!;
    store.createNewPlan("plan-b", "key-b", { clubName: "Other", season: "2026/2027" });
    await flushPromises();
    expect(store.selectedMemberId).toBeNull();
    expect(avatar.text()).toBe("?");
    store.plan = planA;
    await flushPromises();
    expect(store.selectedMemberId).toBe(anna.id);
    expect(avatar.text()).toBe("AS");
    page.unmount();
  });

  it("searches fixtures and people and opens each destination while preserving plan and key", async () => {
    const store = usePlanStore();
    store.loadExamplePlan();
    store.key = "test-key";
    store.selectedMemberId = null;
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
    expect(personResult!.attributes("href")).toContain(`member=${member.id}`);
    expect(personResult!.attributes("href")).toContain("#key=test-key");
    await personResult!.trigger("click");
    await flushPromises();

    expect(store.selectedMemberId).toBeNull();
    await vi.waitFor(() => {
      expect(routerOf(page).currentRoute.value.path).toBe(`/plans/${planId}/cockpit`);
    });
    expect(routerOf(page).currentRoute.value.query.member).toBe(member.id);
    expect(routerOf(page).currentRoute.value.hash).toBe("#key=test-key");
    page.unmount();
  });

  it("puts language, theme, and share actions in the avatar menu area instead of primary chrome", async () => {
    seedPlan();
    const page = await mountSuspended(DefaultLayout, {
      route: "/plans/test-plan",
      global: { plugins: [pinia] },
    });

    const avatar = page.get("button[aria-label*='Preferences']");
    expect(avatar.attributes("aria-label")).toBe("? – Preferences");
    expect(avatar.text()).toBe("?");
    expect(page.findAll("button[aria-label='Toggle color mode']")).toHaveLength(0);
    expect(page.findAll("button[aria-label='Share plan link']")).toHaveLength(1);
    await openAvatarMenu(page);
    expect(document.body.textContent).toContain("Language");
    expect(document.body.textContent).toContain("Theme");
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

    expect(page.get("h1").text()).toBe("Anna Schmidt's cockpit");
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

  it("shows another person’s cockpit without changing the globally selected person", async () => {
    const { store, match, anna, ben } = seedPlan();
    const slot = match.slots[0]!;
    Object.assign(slot, { assignmentStatus: "ASSIGNED", assignedMemberId: ben.id });
    store.selectedMemberId = anna.id;

    const page = await mountSuspended(CockpitPage, {
      route: `/plans/test-plan/cockpit?member=${ben.id}`,
      global: { plugins: [pinia] },
    });

    expect(page.get("h1").text()).toBe("Ben Bauer's cockpit");
    expect(page.text()).toContain("Timekeeper");
    expect(page.text()).toContain("Claimed helper duties.");
    expect(page.text()).not.toContain("Your claimed helper duties.");
    expect(page.text()).not.toContain("Viewing Ben Bauer");
    expect(page.text()).toContain("Selected person: Anna Schmidt");
    expect(page.text().split("Selected person: Anna Schmidt")).toHaveLength(2);
    expect(store.selectedMemberId).toBe(anna.id);
  });

  it("shows the searched person’s cockpit even when nobody is globally selected", async () => {
    const { store, match, ben } = seedPlan();
    const slot = match.slots[0]!;
    Object.assign(slot, { assignmentStatus: "ASSIGNED", assignedMemberId: ben.id });
    store.selectedMemberId = null;

    const page = await mountSuspended(CockpitPage, {
      route: `/plans/test-plan/cockpit?member=${ben.id}`,
      global: { plugins: [pinia] },
    });

    expect(page.get("h1").text()).toBe("Ben Bauer's cockpit");
    expect(page.text()).toContain("Timekeeper");
    expect(store.selectedMemberId).toBeNull();
  });

  it("selects the active person in the cockpit with search, team filters, and confirmation", async () => {
    const { store, anna, home } = seedPlan();
    store.selectedMemberId = null;
    const page = await mountSuspended(CockpitPage, {
      route: "/plans/test-plan/cockpit",
      global: { plugins: [pinia] },
    });

    expect(page.find("select[aria-label='Member profile']").exists()).toBe(false);
    await page.findAll("button").find(button => button.text() === "Change selected person")!.trigger("click");
    await flushPromises();
    const dialog = new DOMWrapper(dialogElement("Change selected person")!);
    await dialog.get("select[aria-label='Filter by team']").setValue(home.id);
    expect(dialog.text()).toContain("Anna Schmidt");
    expect(dialog.text()).not.toContain("Ben Bauer");
    await dialog.get("input[aria-label='Search people']").setValue("Anna");
    await dialog.findAll("button").find(button => button.text().includes("Anna Schmidt"))!.trigger("click");
    expect(store.selectedMemberId).toBeNull();
    await dialog.findAll("button").find(button => button.text() === "Confirm selection")!.trigger("click");
    await flushPromises();

    expect(store.selectedMemberId).toBe(anna.id);
    expect(page.get("h1").text()).toBe("Anna Schmidt's cockpit");
  });

  it("keeps ?member= view-only when the cockpit confirms another active person", async () => {
    const { store, match, anna, ben } = seedPlan();
    const slot = match.slots[0]!;
    Object.assign(slot, { assignmentStatus: "ASSIGNED", assignedMemberId: ben.id });
    store.selectedMemberId = null;
    const page = await mountSuspended(CockpitPage, {
      route: `/plans/test-plan/cockpit?member=${ben.id}`,
      global: { plugins: [pinia] },
    });

    await page.findAll("button").find(button => button.text() === "Change selected person")!.trigger("click");
    await flushPromises();
    const dialog = new DOMWrapper(dialogElement("Change selected person")!);
    await dialog.findAll("button").find(button => button.text().includes("Anna Schmidt"))!.trigger("click");
    await dialog.findAll("button").find(button => button.text() === "Confirm selection")!.trigger("click");
    await flushPromises();

    expect(store.selectedMemberId).toBe(anna.id);
    expect(routerOf(page).currentRoute.value.query.member).toBe(ben.id);
    expect(page.get("h1").text()).toBe("Ben Bauer's cockpit");
    expect(page.text()).toContain("Selected person: Anna Schmidt");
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

  it("keeps organizer panel focused on readiness and organizer routes", async () => {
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
    expect(page.findAll("button").some(button => button.text() === "Create gameday")).toBe(false);
    expect(page.findAll("button").some(button => button.text() === "Claim")).toBe(false);
  });

  it("provides return paths to the organizer from assignments, setup, and teams", async () => {
    seedPlan();
    const pages = [
      [AssignmentsPage, "/plans/test-plan/assignments"],
      [SetupPage, "/plans/test-plan/setup"],
      [TeamsPage, "/plans/test-plan/teams"],
    ] as const;
    for (const [component, route] of pages) {
      const page = await mountSuspended(component, {
        route,
        global: { plugins: [pinia] },
      });
      const organizerLink = page.findAll("a").find(link => link.attributes("href")?.includes("/plans/test-plan/organizer"));
      expect(organizerLink, route).toBeDefined();
      expect(organizerLink!.attributes("href")).toContain("#key=test-key");
      page.unmount();
    }
  });

  it("shows loading instead of unavailable while a shared plan initializes", async () => {
    const store = usePlanStore();
    let resolveLoad!: () => void;
    vi.spyOn(store, "loadPlan").mockReturnValue(new Promise<void>((resolve) => {
      resolveLoad = resolve;
    }));
    const page = await mountSuspended(SchedulePage, {
      route: "/plans/test-plan#key=test-key",
      global: { plugins: [pinia] },
    });

    expect(page.text()).toContain("Loading plan...");
    expect(page.text()).not.toContain("This plan is unavailable.");
    resolveLoad();
    await flushPromises();
    page.unmount();
  });

  it("shows loading instead of the previous plan when switching plan IDs", async () => {
    const { store } = seedPlan("plan-a", "key-a");
    let resolveLoad!: () => void;
    vi.spyOn(store, "loadPlan").mockReturnValue(new Promise<void>((resolve) => {
      resolveLoad = resolve;
    }));
    const page = await mountSuspended(SchedulePage, {
      route: "/plans/plan-a",
      global: { plugins: [pinia] },
    });
    expect(page.text()).toContain("Club");

    const router = (page.vm as { $router: { push: (path: string) => Promise<void> } }).$router;
    await router.push("/plans/plan-b#key=key-b");
    await flushPromises();

    expect(page.text()).toContain("Loading plan...");
    expect(page.text()).not.toContain("Club");
    resolveLoad();
    await flushPromises();
    page.unmount();
  });

  it("does not clear a newer plan when an earlier route load finishes last", async () => {
    const { store } = seedPlan("plan-b", "key-b");
    const planB = structuredClone(toRaw(store.plan!));
    store.$patch({ plan: null, key: null });
    const pending = new Map<string, () => void>();
    vi.spyOn(store, "loadPlan").mockImplementation((id, key) => new Promise<void>((resolve) => {
      pending.set(id, () => {
        if (id === "plan-b")
          store.$patch({ plan: structuredClone(planB), key });
        store.isLoading = false;
        resolve();
      });
    }));
    const page = await mountSuspended(SchedulePage, {
      route: "/plans/plan-a#key=key-a",
      global: { plugins: [pinia] },
    });
    await flushPromises();
    expect(pending.has("plan-a")).toBe(true);

    const router = (page.vm as { $router: { push: (path: string) => Promise<void> } }).$router;
    await router.push("/plans/plan-b#key=key-b");
    await flushPromises();
    pending.get("plan-b")!();
    await flushPromises();
    expect(store.plan?.id).toBe("plan-b");
    expect(store.key).toBe("key-b");

    pending.get("plan-a")!();
    await flushPromises();

    expect(store.plan?.id).toBe("plan-b");
    expect(store.key).toBe("key-b");
    expect(store.isLoading).toBe(false);
    expect(page.text()).toContain("Club");
    page.unmount();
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
