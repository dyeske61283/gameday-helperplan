import { mountSuspended } from "@nuxt/test-utils/runtime";
import { flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toRaw } from "vue";
import AssignmentsPage from "../../app/pages/plans/[planId]/assignments.vue";
import SchedulePage from "../../app/pages/plans/[planId]/index.vue";
import { usePlanStore } from "../../app/stores/plan";

const TODAY = "2026-10-25";
const PAGES = [
  ["fixtures", SchedulePage, "/plans/test-plan"],
  ["assignments", AssignmentsPage, "/plans/test-plan/assignments"],
] as const;

function seedGamedays(dates: string[]) {
  const store = usePlanStore();
  store.createNewPlan("test-plan", "AAAAAAAAAAAAAAAAAAAAAA", { clubName: "Club", season: "2026/2027" });
  store.plan!.config.locations = [{ id: "hall", name: "Main hall" }];
  const team = store.addTeam("Home")!;
  const gamedays = dates.map((date) => {
    const gameday = store.createGameday({ date, locationId: "hall" });
    store.createMatch({ gamedayId: gameday.id, time: `${date}T12:00:00.000Z`, homeTeamId: team.id, awayTeamName: `Away ${date}` });
    return gameday;
  });
  vi.spyOn(store, "savePlan").mockResolvedValue(true);
  return { store, gamedays, team };
}

function captureScroll() {
  const calls: Array<{ element: Element; options: unknown }> = [];
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element, options?: boolean | ScrollIntoViewOptions) {
    calls.push({ element: this, options });
  });
  return calls;
}

function targetFor(page: "fixtures" | "assignments", gamedayId: string) {
  return page === "fixtures" ? `#gameday-${gamedayId}` : `[data-gameday-id='${gamedayId}']`;
}

describe("initial scroll to current or next match", () => {
  let pinia: ReturnType<typeof createPinia>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-25T12:00:00.000Z") });
    pinia = createPinia();
    setActivePinia(pinia);
    useToast().clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it.each(PAGES)("scrolls %s to today when past matches precede it", async (name, Page, route) => {
    const { gamedays } = seedGamedays(["2026-10-18", TODAY, "2026-11-01"]);
    const calls = captureScroll();
    const page = await mountSuspended(Page, { route, global: { plugins: [pinia] } });
    await flushPromises();

    const target = page.get(targetFor(name, gamedays[1]!.id)).element;
    expect(calls).toEqual([{ element: target, options: { behavior: "smooth", block: "start" } }]);
    page.unmount();
  });

  it.each(PAGES)("scrolls %s to the earliest future match date when there is none today", async (name, Page, route) => {
    const { gamedays } = seedGamedays(["2026-10-18", "2026-11-01", "2026-11-08"]);
    const calls = captureScroll();
    const page = await mountSuspended(Page, { route, global: { plugins: [pinia] } });
    await flushPromises();

    const target = page.get(targetFor(name, gamedays[1]!.id)).element;
    expect(calls).toEqual([{ element: target, options: { behavior: "smooth", block: "start" } }]);
    page.unmount();
  });

  it.each(PAGES)("does not scroll %s without past matches", async (_name, Page, route) => {
    seedGamedays([TODAY, "2026-11-01"]);
    const calls = captureScroll();
    const page = await mountSuspended(Page, { route, global: { plugins: [pinia] } });
    await flushPromises();

    expect(calls).toEqual([]);
    page.unmount();
  });

  it.each(PAGES)("does not scroll %s without current or upcoming matches", async (_name, Page, route) => {
    seedGamedays(["2026-10-11", "2026-10-18"]);
    const calls = captureScroll();
    const page = await mountSuspended(Page, { route, global: { plugins: [pinia] } });
    await flushPromises();

    expect(calls).toEqual([]);
    page.unmount();
  });

  it.each(PAGES)("does not scroll %s on browser back/forward entry", async (_name, Page, route) => {
    seedGamedays(["2026-10-18", TODAY]);
    vi.spyOn(performance, "getEntriesByType").mockReturnValue([{ type: "back_forward" }] as unknown as Array<PerformanceEntry>);
    const calls = captureScroll();
    const page = await mountSuspended(Page, { route, global: { plugins: [pinia] } });
    await flushPromises();

    expect(calls).toEqual([]);
    page.unmount();
  });

  it("consumes a back/forward marker when the initial page has no scroll target", async () => {
    vi.spyOn(performance, "getEntriesByType").mockReturnValue([{ type: "back_forward" }] as unknown as Array<PerformanceEntry>);
    seedGamedays([TODAY, "2026-11-01"]);
    const calls = captureScroll();
    const first = await mountSuspended(SchedulePage, {
      route: "/plans/test-plan",
      global: { plugins: [pinia] },
    });
    await flushPromises();
    expect(calls).toEqual([]);
    first.unmount();

    seedGamedays(["2026-10-18", TODAY]);
    const second = await mountSuspended(SchedulePage, {
      route: "/plans/test-plan",
      global: { plugins: [pinia] },
    });
    await flushPromises();
    expect(calls).toHaveLength(1);
    second.unmount();
  });

  it("treats a document back/forward load as history navigation only once", async () => {
    vi.spyOn(performance, "getEntriesByType").mockReturnValue([{ type: "back_forward" }] as unknown as Array<PerformanceEntry>);
    seedGamedays(["2026-10-18", TODAY]);
    const calls = captureScroll();
    const first = await mountSuspended(SchedulePage, {
      route: "/plans/test-plan",
      global: { plugins: [pinia] },
    });
    await flushPromises();
    expect(calls).toEqual([]);
    first.unmount();

    const second = await mountSuspended(SchedulePage, {
      route: "/plans/test-plan",
      global: { plugins: [pinia] },
    });
    await flushPromises();
    expect(calls).toHaveLength(1);
    second.unmount();
  });

  it("scrolls assignments to an orphan match by its kickoff date", async () => {
    const { store, team } = seedGamedays(["2026-10-18"]);
    store.plan!.matches.orphan = {
      id: "orphan",
      time: new Date("2026-11-01T12:00:00.000Z"),
      homeTeamId: team.id,
      awayTeamName: "Orphan Away",
      slots: [],
      updatedAt: new Date(0),
    };
    const calls = captureScroll();
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    await flushPromises();

    const target = page.get("[data-match-id='orphan']").element;
    expect(calls).toEqual([{ element: target, options: { behavior: "smooth", block: "start" } }]);
    page.unmount();
  });

  it.each(PAGES)("respects reduced motion on %s", async (name, Page, route) => {
    seedGamedays(["2026-10-18", TODAY]);
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: true })));
    const calls = captureScroll();
    await mountSuspended(Page, { route, global: { plugins: [pinia] } });
    await flushPromises();

    expect(calls).toHaveLength(1);
    expect(calls[0]!.options).toEqual({ behavior: "auto", block: "start" });
  });

  it.each(PAGES)("does not move keyboard focus on %s", async (name, Page, route) => {
    seedGamedays(["2026-10-18", TODAY]);
    const outside = document.createElement("button");
    outside.textContent = "Outside";
    document.body.append(outside);
    outside.focus();
    expect(document.activeElement).toBe(outside);
    const calls = captureScroll();
    await mountSuspended(Page, { route, global: { plugins: [pinia] } });
    await flushPromises();

    expect(calls).toHaveLength(1);
    expect(document.activeElement).toBe(outside);
  });

  it("does not scroll again after switching schedule views", async () => {
    seedGamedays(["2026-10-18", TODAY]);
    const calls = captureScroll();
    const page = await mountSuspended(SchedulePage, {
      route: "/plans/test-plan",
      global: { plugins: [pinia] },
    });
    await flushPromises();
    expect(calls).toHaveLength(1);

    await page.findAll("button").find(button => button.text() === "Calendar")!.trigger("click");
    await flushPromises();
    await page.findAll("button").find(button => button.text() === "Timeline")!.trigger("click");
    await flushPromises();

    expect(calls).toHaveLength(1);
    page.unmount();
  });

  it("does not scroll again after filtering assignments", async () => {
    seedGamedays(["2026-10-18", TODAY]);
    const calls = captureScroll();
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    await flushPromises();
    expect(calls).toHaveLength(1);

    await page.get("input[placeholder='Search team or match...']").setValue("Away");
    await flushPromises();

    expect(calls).toHaveLength(1);
    page.unmount();
  });

  it.each(PAGES)("skips auto-scroll on %s after manual scrolling while plan data loads", async (_name, Page, route) => {
    const { store } = seedGamedays(["2026-10-18", TODAY]);
    const loadedPlan = structuredClone(toRaw(store.plan!));
    store.plan = null;
    let resolveLoad!: () => void;
    vi.spyOn(store, "loadPlan").mockImplementation(() => new Promise<void>((resolve) => {
      resolveLoad = () => {
        store.plan = structuredClone(loadedPlan);
        resolve();
      };
    }));
    vi.spyOn(store, "watchPlan").mockImplementation(() => {});
    const calls = captureScroll();
    const page = await mountSuspended(Page, { route, global: { plugins: [pinia] } });
    await flushPromises();
    expect(page.text()).toContain("Loading plan...");

    window.dispatchEvent(new Event("wheel"));
    resolveLoad();
    await flushPromises();

    expect(calls).toEqual([]);
    page.unmount();
  });
});
