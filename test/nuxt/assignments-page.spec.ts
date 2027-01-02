import { mountSuspended } from "@nuxt/test-utils/runtime";
import { DOMWrapper, flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AssignmentsPage from "../../app/pages/plans/[planId]/assignments.vue";
import SchedulePage from "../../app/pages/plans/[planId]/index.vue";
import { usePlanStore } from "../../app/stores/plan";
import { parseSeasonPlan } from "../../app/utils/plan-types";
import legacyPlan from "../../test/fixtures/legacy-plan-v1.json";

/** What `wrapper.get()` returns; the lookup helpers below work on it. */
type Wrapper = Omit<DOMWrapper<Element>, "exists">;

const matchRoles = [
  { id: "timekeeper", name: "Zeitnehmer", scope: "match" },
  { id: "secretary", name: "Sekretär", scope: "match" },
  { id: "steward", name: "Ordner", scope: "match" },
  { id: "wiper", name: "Wischer", scope: "match" },
] as const;

/** A club with 5 Männer, 6 Männer II and 1 Frauen home matches, none of which has duties yet. */
function seedPlan() {
  const store = usePlanStore();
  store.createNewPlan("test-plan", "AAAAAAAAAAAAAAAAAAAAAA", { clubName: "Club", season: "2026/2027" });
  store.plan!.config.roles = [
    ...matchRoles,
    { id: "hall", name: "Hall opening", scope: "gameday" },
    { id: "catering", name: "Catering", scope: "gameday" },
  ];
  store.plan!.config.locations = [{ id: "hall", name: "Main hall" }];
  const maenner = store.addTeam("Männer")!;
  const maenner2 = store.addTeam("Männer II")!;
  const frauen = store.addTeam("Frauen")!;
  const fixtures = [
    ...Array.from({ length: 5 }, (_, index) => [maenner.id, `Männer home ${index + 1}`] as const),
    ...Array.from({ length: 6 }, (_, index) => [maenner2.id, `Männer II home ${index + 1}`] as const),
    [frauen.id, "Frauen home"] as const,
  ];
  store.plan!.matches = Object.fromEntries(fixtures.map(([homeTeamId, awayTeamName], index) => [
    `m${index + 1}`,
    { id: `m${index + 1}`, time: new Date("2026-10-25T17:00:00.000Z"), homeTeamId, awayTeamName, slots: [], updatedAt: new Date(0) },
  ]));
  const save = vi.spyOn(store, "savePlan").mockResolvedValue(true);
  return { store, save };
}

function button(scope: { findAll: (selector: string) => DOMWrapper<Element>[] }, text: string) {
  const match = scope.findAll("button").find(candidate => candidate.text() === text);
  expect(match, `button "${text}"`).toBeDefined();
  return match!;
}

function checkbox(scope: Wrapper, label: string) {
  const match = scope.findAll("label").find(candidate => candidate.text() === label);
  expect(match, `checkbox "${label}"`).toBeDefined();
  return match!.get("input[type='checkbox']");
}

/** happy-dom does not submit a form when its submit button is clicked. */
function submit(formOwner: Wrapper) {
  return formOwner.get("form").trigger("submit");
}

function openDialog(title: string): Wrapper {
  const dialog = [...document.querySelectorAll("[role='dialog']")].find(element => element.textContent?.includes(title));
  expect(dialog, `dialog "${title}"`).toBeDefined();
  return new DOMWrapper(dialog!);
}

function dutyRoleIds(store: ReturnType<typeof usePlanStore>, matchId: string) {
  return store.plan!.matches[matchId]!.slots.map(slot => slot.roleId);
}

describe("assignments page duty management", () => {
  let pinia: ReturnType<typeof createPinia>;

  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    useToast().clear();
  });

  afterEach(async () => {
    await (useNuxtApp().$i18n as unknown as { setLocale: (locale: string) => Promise<void> }).setLocale("en");
  });

  it("adds a duty to a match without duties, changes its role, and removes it", async () => {
    const { store, save } = seedPlan();
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    const card = page.get("[data-match-id='m1']");
    expect(card.text()).toContain("This fixture has no helper duties.");

    await button(card, "Add duty").trigger("click");
    await flushPromises();
    const addDialog = openDialog("Add duty");
    expect(addDialog.get("select").findAll("option").map(option => option.text())).toEqual([
      "Choose a duty",
      "Zeitnehmer",
      "Sekretär",
      "Ordner",
      "Wischer",
    ]);
    await addDialog.get("select").setValue("timekeeper");
    await submit(addDialog);
    await flushPromises();

    expect(dutyRoleIds(store, "m1")).toEqual(["timekeeper"]);
    expect(card.text()).toContain("Zeitnehmer");
    expect(card.text()).toContain("Open");
    expect(card.text()).toContain("Assign volunteer");

    await card.get("button[aria-label^='Edit ']").trigger("click");
    await flushPromises();
    const editDialog = openDialog("Edit duty");
    expect(editDialog.get("select").element).toHaveProperty("value", "timekeeper");
    expect(button(editDialog, "Save Changes").attributes("disabled")).toBeUndefined();
    await editDialog.get("select").setValue("secretary");
    await submit(editDialog);
    await flushPromises();
    expect(dutyRoleIds(store, "m1")).toEqual(["secretary"]);

    await card.get("button[aria-label^='Remove ']").trigger("click");
    await flushPromises();
    expect(dutyRoleIds(store, "m1")).toEqual([]);
    expect(card.text()).toContain("This fixture has no helper duties.");
    expect(save).toHaveBeenCalledTimes(3);
  });

  it("keeps an assigned duty locked until it is unassigned", async () => {
    const { store, save } = seedPlan();
    const member = store.addMember({ name: "Anna Schmidt", teamIds: [], skillIds: [] })!;
    store.addDuty({ scope: "match", parentId: "m1" }, "timekeeper");
    store.addDuty({ scope: "match", parentId: "m1" }, "wiper");
    Object.assign(store.plan!.matches.m1!.slots[0]!, { assignmentStatus: "ASSIGNED", assignedMemberId: member.id });
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    const card = page.get("[data-match-id='m1']");

    expect(page.text()).toContain("Only open duties can be changed or removed. Unassign an assigned duty first.");
    expect(card.text()).toContain("Anna Schmidt");
    expect(card.text()).toContain("Assigned");
    expect(card.get("button[aria-label^='Edit ']").attributes("disabled")).toBeDefined();
    expect(card.get("button[aria-label^='Remove ']").attributes("disabled")).toBeDefined();
    expect(card.findAll("button[aria-label^='Edit ']:not([disabled])")).toHaveLength(1);
    expect(card.findAll("button[aria-label^='Remove ']:not([disabled])")).toHaveLength(1);
    expect(save).not.toHaveBeenCalled();
  });

  it("keeps every duty tile opening the assignment dialog by keyboard and by click", async () => {
    const store = usePlanStore();
    store.loadExamplePlan();
    const page = await mountSuspended(AssignmentsPage, {
      route: `/plans/${store.plan!.id}/assignments`,
      global: { plugins: [pinia] },
    });
    const assignmentDialog = () => [...document.querySelectorAll("[role='dialog']")].find(element => element.textContent?.includes("Assign Helper to Slot"));

    // The first "Wischer 1" button must be the duty tile itself, not its edit or remove controls.
    const tiles = page.findAll("[role='button']").filter(element => element.text().includes("Wischer 1"));
    expect(tiles[0]!.attributes("aria-haspopup")).toBe("dialog");
    expect(tiles[0]!.text()).not.toContain("Edit duty");

    await tiles[0]!.trigger("keydown.enter");
    await flushPromises();
    expect(assignmentDialog()).toBeDefined();
    new DOMWrapper(assignmentDialog()!).findAll("button").find(button => button.text() === "Cancel")!.trigger("click");
    await flushPromises();
    expect(assignmentDialog()).toBeUndefined();

    await tiles[0]!.get("span").trigger("click");
    await flushPromises();
    expect(assignmentDialog()).toBeDefined();
    new DOMWrapper(assignmentDialog()!).findAll("button").find(button => button.text() === "Cancel")!.trigger("click");
    await flushPromises();
    expect(assignmentDialog()).toBeUndefined();
  });

  it("bulk-adds four duties to every match of the selected teams and repeats without duplicating", async () => {
    const { store, save } = seedPlan();
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    await page.get("details summary").trigger("click");
    const bulk = page.get("details");

    for (const name of ["Zeitnehmer", "Sekretär", "Ordner", "Wischer"])
      await checkbox(bulk, name).setValue(true);
    // Teams select their home fixtures; helper-team assignments do not change which matches a team owns.
    await checkbox(bulk, "Männer — 5 home matches").setValue(true);
    await checkbox(bulk, "Männer II — 6 home matches").setValue(true);
    expect(bulk.text()).toContain("Duties a match already has are skipped.");
    await submit(bulk);
    await flushPromises();

    const expected = ["timekeeper", "secretary", "steward", "wiper"];
    for (let index = 1; index <= 11; index++)
      expect(dutyRoleIds(store, `m${index}`)).toEqual(expected);
    expect(dutyRoleIds(store, "m12")).toEqual([]);
    expect(page.get("[data-match-id='m11']").text()).toContain("Zeitnehmer");
    expect(save).toHaveBeenCalledOnce();

    await submit(bulk);
    await flushPromises();
    for (let index = 1; index <= 11; index++)
      expect(dutyRoleIds(store, `m${index}`)).toEqual(expected);
    expect(useToast().toasts.value.map(toast => toast.title)).toEqual([
      "Added 44 duties.",
      "No new duties were added. The selected matches already have these duties.",
    ]);
  });

  it("retries saving a new duty without duplicating it when the first save fails", async () => {
    const { store, save } = seedPlan();
    save.mockImplementationOnce(async () => {
      store.error = "ui.savePlanFailed";
      return false;
    });
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    const card = page.get("[data-match-id='m1']");
    await button(card, "Add duty").trigger("click");
    await flushPromises();
    const addDialog = openDialog("Add duty");
    await addDialog.get("select").setValue("timekeeper");
    await submit(addDialog);
    await flushPromises();

    expect(addDialog.text()).toContain("Failed to save plan");
    await submit(addDialog);
    await flushPromises();

    expect(dutyRoleIds(store, "m1")).toEqual(["timekeeper"]);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("retries saving bulk-added duties when the first save fails", async () => {
    const { store, save } = seedPlan();
    save.mockImplementationOnce(async () => {
      store.error = "ui.savePlanFailed";
      return false;
    });
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    await page.get("details summary").trigger("click");
    const bulk = page.get("details");
    await checkbox(bulk, "Zeitnehmer").setValue(true);
    await checkbox(bulk, "Männer — 5 home matches").setValue(true);
    await submit(bulk);
    await flushPromises();
    expect(useToast().toasts.value.map(toast => toast.title)).toEqual(["Save failed"]);

    await submit(bulk);
    await flushPromises();

    for (let index = 1; index <= 5; index++)
      expect(dutyRoleIds(store, `m${index}`)).toEqual(["timekeeper"]);
    expect(save).toHaveBeenCalledTimes(2);
    expect(useToast().toasts.value.at(-1)?.title).toBe("No new duties were added. The selected matches already have these duties.");
  });

  it("presents a cancelled duty as cancelled instead of open", async () => {
    const { store } = seedPlan();
    store.addDuty({ scope: "match", parentId: "m1" }, "timekeeper");
    store.plan!.matches.m1!.slots[0]!.assignmentStatus = "CANCELLED";
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    const card = page.get("[data-match-id='m1']");

    expect(card.text()).toContain("Cancelled");
    expect(card.text()).not.toContain("Assign volunteer");
    expect(card.get("button[aria-label^='Edit ']").attributes("disabled")).toBeDefined();
    expect(card.get("button[aria-label^='Remove ']").attributes("disabled")).toBeDefined();
  });

  it("selects No Helper Team for a legacy club-wide helper team", async () => {
    const store = usePlanStore();
    const raw = structuredClone(legacyPlan);
    raw.matches["match-1"].helperTeamId = "club-wide";
    store.plan = parseSeasonPlan(raw);
    const page = await mountSuspended(AssignmentsPage, {
      route: `/plans/${raw.id}/assignments`,
      global: { plugins: [pinia] },
    });
    const card = page.get("[data-match-id='match-1']");
    const selector = card.get("select");

    expect(selector.element.selectedIndex).toBe(0);
    expect(selector.element.selectedOptions[0]?.textContent).toContain("No Helper Team");
    expect(card.text()).not.toContain("club-wide");

    await selector.setValue("team-1");
    expect(store.plan!.matches["match-1"]?.helperTeamId).toBe("team-1");
    await selector.setValue("");
    expect(store.plan!.matches["match-1"]?.helperTeamId).toBeUndefined();
  });

  it("adds, re-roles, and removes a gameday duty from the assignments page", async () => {
    const { store, save } = seedPlan();
    const gameday = store.createGameday({ date: "2026-10-25", locationId: "hall" });
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    const section = page.get(`[data-gameday-id='${gameday.id}']`);
    expect(section.text()).toContain("No gameday duties yet.");

    await button(section, "Add gameday duty").trigger("click");
    await flushPromises();
    const addDialog = openDialog("Add gameday duty");
    // Only gameday roles are offered here; match roles stay on matches.
    expect(addDialog.get("select").findAll("option").map(option => option.text())).toEqual([
      "Choose a duty",
      "Hall opening",
      "Catering",
    ]);
    await addDialog.get("select").setValue("hall");
    await submit(addDialog);
    await flushPromises();

    expect(store.gamedays[gameday.id]?.slots.map(slot => slot.roleId)).toEqual(["hall"]);
    expect(section.text()).toContain("Hall opening");
    expect(section.text()).toContain("Open");

    await section.get("button[aria-label^='Edit ']").trigger("click");
    await flushPromises();
    const editDialog = openDialog("Edit duty");
    expect(editDialog.get("select").element).toHaveProperty("value", "hall");
    await editDialog.get("select").setValue("catering");
    await submit(editDialog);
    await flushPromises();
    expect(store.gamedays[gameday.id]?.slots.map(slot => slot.roleId)).toEqual(["catering"]);

    await section.get("button[aria-label^='Remove ']").trigger("click");
    await flushPromises();
    expect(store.gamedays[gameday.id]?.slots).toEqual([]);
    expect(section.text()).toContain("No gameday duties yet.");
    expect(save).toHaveBeenCalledTimes(3);
  });

  it("assigns, reassigns, and clears a gameday duty and unlocks its management controls", async () => {
    const { store, save } = seedPlan();
    store.plan!.skills.esb = { id: "esb", name: "ESB", updatedAt: new Date(0) };
    store.plan!.config.roles.push({ id: "hall_key", name: "Hall key", scope: "gameday", requiredSkillId: "esb" });
    const gameday = store.createGameday({ date: "2026-10-25", locationId: "hall" });
    store.addDuty({ scope: "gameday", parentId: gameday.id }, "hall_key");
    store.addMember({ name: "Anna Schmidt", skillIds: ["esb"] });
    store.addMember({ name: "Bernd Ohne", skillIds: [] });
    store.addMember({ name: "Clara Lizenz", skillIds: ["esb"] });
    const slot = () => store.gamedays[gameday.id]!.slots[0]!;

    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    const section = page.get(`[data-gameday-id='${gameday.id}']`);
    expect(section.text()).toContain("Hall key");
    expect(section.text()).toContain("Open");
    expect(section.text()).toContain("Assign volunteer");
    expect(section.get("button[aria-label^='Edit ']").attributes("disabled")).toBeUndefined();
    expect(section.get("button[aria-label^='Remove ']").attributes("disabled")).toBeUndefined();

    await section.get("[role='button']").trigger("click");
    await flushPromises();
    let dialog = openDialog("Assign Helper to Slot");
    expect(dialog.text()).toContain("Gameday duty");

    // Required capabilities still reject an ineligible member before anything is saved.
    await dialog.findAll("[role='button']").find(row => row.text().includes("Bernd Ohne"))!.trigger("click");
    await button(dialog, "Confirm Assignment").trigger("click");
    await flushPromises();
    expect(useToast().toasts.value.at(-1)?.title).toBe("Save failed");
    expect(slot()).toMatchObject({ assignmentStatus: "OPEN", assignedMemberId: null });
    expect(save).not.toHaveBeenCalled();

    await dialog.findAll("[role='button']").find(row => row.text().includes("Anna Schmidt"))!.trigger("click");
    await button(dialog, "Confirm Assignment").trigger("click");
    await flushPromises();
    expect(slot()).toMatchObject({ assignmentStatus: "ASSIGNED", assignedMemberId: expect.any(String) });
    const anna = slot().assignedMemberId!;
    expect(store.members[anna]?.name).toBe("Anna Schmidt");
    expect(section.text()).toContain("Anna Schmidt");
    expect(save).toHaveBeenCalledTimes(1);

    // While assigned, the duty's edit and remove controls stay locked.
    expect(section.get("button[aria-label^='Edit ']").attributes("disabled")).toBeDefined();
    expect(section.get("button[aria-label^='Remove ']").attributes("disabled")).toBeDefined();

    await section.get("[role='button']").trigger("click");
    await flushPromises();
    dialog = openDialog("Assign Helper to Slot");
    expect(dialog.text()).toContain("Anna Schmidt");
    await dialog.findAll("[role='button']").find(row => row.text().includes("Clara Lizenz"))!.trigger("click");
    await button(dialog, "Confirm Assignment").trigger("click");
    await flushPromises();
    expect(slot()).toMatchObject({ assignmentStatus: "ASSIGNED", assignedMemberId: expect.any(String) });
    expect(store.members[slot().assignedMemberId!]?.name).toBe("Clara Lizenz");
    expect(save).toHaveBeenCalledTimes(2);

    await section.get("[role='button']").trigger("click");
    await flushPromises();
    dialog = openDialog("Assign Helper to Slot");
    slot().checkedIn = true;
    await button(dialog, "Clear Slot").trigger("click");
    await flushPromises();
    expect(slot()).toMatchObject({ assignmentStatus: "OPEN", assignedMemberId: null, customHelperName: null, checkedIn: false });
    expect(section.text()).toContain("Open");
    expect(save).toHaveBeenCalledTimes(3);

    // Clearing restores OPEN, so management controls are usable again.
    expect(section.get("button[aria-label^='Edit ']").attributes("disabled")).toBeUndefined();
    expect(section.get("button[aria-label^='Remove ']").attributes("disabled")).toBeUndefined();

    // The schedule only displays gameday duties and reflects the cleared state.
    const schedule = await mountSuspended(SchedulePage, { route: "/plans/test-plan", global: { plugins: [pinia] } });
    expect(schedule.text()).toContain("Hall key");
    expect(schedule.text()).toContain("Open");
    expect(schedule.text()).not.toContain("Clara Lizenz");
    schedule.unmount();
  });

  it("applies a changed role when retrying a failed save without duplicating the duty", async () => {
    const { store, save } = seedPlan();
    save.mockImplementationOnce(async () => {
      store.error = "ui.savePlanFailed";
      return false;
    });
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    const card = page.get("[data-match-id='m1']");
    await button(card, "Add duty").trigger("click");
    await flushPromises();
    const addDialog = openDialog("Add duty");
    await addDialog.get("select").setValue("timekeeper");
    await submit(addDialog);
    await flushPromises();
    expect(addDialog.text()).toContain("Failed to save plan");
    expect(dutyRoleIds(store, "m1")).toEqual(["timekeeper"]);

    await addDialog.get("select").setValue("secretary");
    await submit(addDialog);
    await flushPromises();

    expect(dutyRoleIds(store, "m1")).toEqual(["secretary"]);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("labels a completed gameday duty as completed", async () => {
    const { store } = seedPlan();
    const gameday = store.createGameday({ date: "2026-10-25", locationId: "hall" });
    store.addDuty({ scope: "gameday", parentId: gameday.id }, "hall");
    const member = store.addMember({ name: "Anna Schmidt", skillIds: [] })!;
    Object.assign(store.gamedays[gameday.id]!.slots[0]!, { assignmentStatus: "COMPLETED", assignedMemberId: member.id });
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    const section = page.get(`[data-gameday-id='${gameday.id}']`);

    expect(section.text()).toContain("Anna Schmidt");
    expect(section.text()).toContain("Completed");
    expect(section.text()).not.toContain("Assigned");
  });

  it("localizes the required-skill hint in German", async () => {
    const { store } = seedPlan();
    store.plan!.skills.esb = { id: "esb", name: "ESB", updatedAt: new Date(0) };
    store.plan!.config.roles.push({ id: "hall_key", name: "Hall key", scope: "gameday", requiredSkillId: "esb" });
    const gameday = store.createGameday({ date: "2026-10-25", locationId: "hall" });
    store.addDuty({ scope: "gameday", parentId: gameday.id }, "hall_key");
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    const i18n = useNuxtApp().$i18n as unknown as { setLocale: (locale: string) => Promise<void> };
    await i18n.setLocale("de");
    await flushPromises();

    const section = page.get(`[data-gameday-id='${gameday.id}']`);
    expect(section.text()).toContain("Erfordert esb");
    expect(section.text()).not.toContain("Requires esb");
    await section.get("[role='button']").trigger("click");
    await flushPromises();
    const dialog = openDialog("Helfer für Aufgabe zuweisen");
    expect(dialog.text()).toContain("Erfordert esb-Lizenz");
    expect(dialog.text()).not.toContain("Requires");
    await button(dialog, "Abbrechen").trigger("click");
    await flushPromises();
    await i18n.setLocale("en");
    await flushPromises();
  });

  it("names the role and context in each duty's edit and remove controls", async () => {
    const { store } = seedPlan();
    store.addDuty({ scope: "match", parentId: "m1" }, "timekeeper");
    store.addDuty({ scope: "match", parentId: "m1" }, "secretary");
    const gameday = store.createGameday({ date: "2026-10-25", locationId: "hall" });
    store.addDuty({ scope: "gameday", parentId: gameday.id }, "hall");
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });

    const cardLabels = page.get("[data-match-id='m1']").findAll("button[aria-label]").map(button => button.attributes("aria-label"));
    expect(cardLabels).toContain("Edit Zeitnehmer duty for Männer vs Männer home 1");
    expect(cardLabels).toContain("Remove Sekretär duty for Männer vs Männer home 1");

    const gamedayLabels = page.get(`[data-gameday-id='${gameday.id}']`).findAll("button[aria-label]").map(button => button.attributes("aria-label"));
    expect(gamedayLabels).toContain("Edit Hall opening duty for gameday 2026-10-25");
    expect(gamedayLabels).toContain("Remove Hall opening duty for gameday 2026-10-25");
  });

  it("makes duplicate same-role duty controls uniquely distinguishable", async () => {
    const { store } = seedPlan();
    store.addDuty({ scope: "match", parentId: "m1" }, "timekeeper");
    store.addDuty({ scope: "match", parentId: "m1" }, "timekeeper");
    const gameday = store.createGameday({ date: "2026-10-25", locationId: "hall" });
    store.addDuty({ scope: "gameday", parentId: gameday.id }, "hall");
    store.addDuty({ scope: "gameday", parentId: gameday.id }, "hall");
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });

    const cardLabels = page.get("[data-match-id='m1']").findAll("button[aria-label]").map(button => button.attributes("aria-label"));
    expect(cardLabels).toContain("Edit Zeitnehmer duty 1 of 2 for Männer vs Männer home 1");
    expect(cardLabels).toContain("Edit Zeitnehmer duty 2 of 2 for Männer vs Männer home 1");
    expect(cardLabels).toContain("Remove Zeitnehmer duty 1 of 2 for Männer vs Männer home 1");
    expect(cardLabels).toContain("Remove Zeitnehmer duty 2 of 2 for Männer vs Männer home 1");

    const gamedayLabels = page.get(`[data-gameday-id='${gameday.id}']`).findAll("button[aria-label]").map(button => button.attributes("aria-label"));
    expect(gamedayLabels).toContain("Edit Hall opening duty 1 of 2 for gameday 2026-10-25");
    expect(gamedayLabels).toContain("Edit Hall opening duty 2 of 2 for gameday 2026-10-25");
    expect(new Set([...cardLabels, ...gamedayLabels]).size).toBe(cardLabels.length + gamedayLabels.length);
  });

  it("bulk-adds duties only to the matches listed by the current filters", async () => {
    const { store } = seedPlan();
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    await page.get("input[placeholder='Search team or match...']").setValue("Männer II");
    await page.get("details summary").trigger("click");
    const bulk = page.get("details");

    expect(bulk.text()).toContain("Listed matches (6)");
    await checkbox(bulk, "Zeitnehmer").setValue(true);
    await checkbox(bulk, "Listed matches (6)").setValue(true);
    await submit(bulk);
    await flushPromises();

    for (let index = 1; index <= 12; index++)
      expect(dutyRoleIds(store, `m${index}`)).toEqual(index >= 6 && index <= 11 ? ["timekeeper"] : []);
  });

  /** A gameday with open and assigned duties, two matches, a duty-only gameday, and two orphan matches. */
  function seedTimeline() {
    const store = usePlanStore();
    store.createNewPlan("test-plan", "AAAAAAAAAAAAAAAAAAAAAA", { clubName: "Club", season: "2026/2027" });
    store.plan!.config.roles = [
      { id: "timekeeper", name: "Zeitnehmer", scope: "match" },
      { id: "hall", name: "Hall opening", scope: "gameday" },
      { id: "catering", name: "Catering", scope: "gameday" },
    ];
    store.plan!.config.locations = [{ id: "hall", name: "Main hall" }];
    const team = store.addTeam("Männer")!;
    const member = store.addMember({ name: "Anna Schmidt", teamIds: [], skillIds: [] })!;
    const gameday = store.createGameday({ date: "2026-10-25", locationId: "hall" });
    const hallDuty = store.addDuty({ scope: "gameday", parentId: gameday.id }, "hall");
    const lateMatch = store.createMatch({ gamedayId: gameday.id, time: "2026-10-25T15:00", homeTeamId: team.id, awayTeamName: "Late Guests" });
    const earlyMatch = store.createMatch({ gamedayId: gameday.id, time: "2026-10-25T13:00", homeTeamId: team.id, awayTeamName: "Early Guests" });
    const earlyDuty = store.addDuty({ scope: "match", parentId: earlyMatch.id }, "timekeeper");
    const lateDuty = store.addDuty({ scope: "match", parentId: lateMatch.id }, "timekeeper");
    Object.assign(lateDuty, { assignedMemberId: member.id, assignmentStatus: "ASSIGNED" });
    const dutyOnlyGameday = store.createGameday({ date: "2026-11-01", locationId: "hall" });
    const cateringDuty = store.addDuty({ scope: "gameday", parentId: dutyOnlyGameday.id }, "catering");
    Object.assign(cateringDuty, { assignedMemberId: member.id, assignmentStatus: "ASSIGNED" });
    const orphanEarly = {
      id: "orphan-early",
      time: new Date("2026-10-20T17:00:00.000Z"),
      homeTeamId: team.id,
      awayTeamName: "Orphan Early",
      slots: [],
      updatedAt: new Date(0),
    };
    const orphanLate = {
      id: "orphan-late",
      time: new Date("2026-10-25T18:00:00.000Z"),
      homeTeamId: team.id,
      awayTeamName: "Orphan Late",
      slots: [],
      updatedAt: new Date(0),
    };
    store.plan!.matches[orphanEarly.id] = orphanEarly;
    store.plan!.matches[orphanLate.id] = orphanLate;
    vi.spyOn(store, "savePlan").mockImplementation(async (draft) => {
      if (draft)
        store.plan = draft;
      return true;
    });
    return { store, gameday, dutyOnlyGameday, earlyMatch, lateMatch, orphanEarly, orphanLate, hallDuty, earlyDuty, lateDuty, cateringDuty };
  }

  function entryIds(page: { findAll: (selector: string) => Array<{ attributes: (name: string) => string | undefined }> }) {
    return page.findAll("[data-gameday-id], [data-match-id]").map((element) => {
      const gamedayId = element.attributes("data-gameday-id");
      return gamedayId ? `gameday:${gamedayId}` : `match:${element.attributes("data-match-id")}`;
    });
  }

  it("groups gameday duties with linked matches and keeps orphan matches standalone in chronological order", async () => {
    const { gameday, dutyOnlyGameday, earlyMatch, lateMatch, orphanEarly, orphanLate } = seedTimeline();
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });

    expect(entryIds(page)).toEqual([
      `match:${orphanEarly.id}`,
      `gameday:${gameday.id}`,
      `match:${earlyMatch.id}`,
      `match:${lateMatch.id}`,
      `match:${orphanLate.id}`,
      `gameday:${dutyOnlyGameday.id}`,
    ]);
    const group = page.get(`[data-gameday-id='${gameday.id}']`);
    expect(group.findAll("[data-match-id]").map(match => match.attributes("data-match-id"))).toEqual([
      earlyMatch.id,
      lateMatch.id,
    ]);
    expect(group.text()).toContain("Hall opening");
    expect(group.text()).toContain("Main hall");
    expect(page.find("#gameday-duties-heading").exists()).toBe(false);
    expect(page.get(`[data-gameday-id='${dutyOnlyGameday.id}']`).text()).toContain("Catering");
    expect(page.find(`[data-gameday-id='${gameday.id}'] [data-match-id='${orphanEarly.id}']`).exists()).toBe(false);
    expect(page.get(`[data-match-id='${orphanEarly.id}']`).element.closest("[data-gameday-id]")).toBeNull();
    expect(page.get(`[data-match-id='${orphanLate.id}']`).element.closest("[data-gameday-id]")).toBeNull();

    const orphanDate = new Date("2026-10-20T00:00:00").toLocaleDateString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
    expect(page.get(`[data-match-id='${orphanEarly.id}']`).text()).toContain(orphanDate);
  });

  it("applies search and gameday-date filters to gameday duties and matches", async () => {
    const { gameday, dutyOnlyGameday, earlyMatch, lateMatch, orphanEarly, orphanLate } = seedTimeline();
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    const search = page.get("input[placeholder='Search team or match...']");

    await search.setValue("Hall opening");
    expect(entryIds(page)).toEqual([`gameday:${gameday.id}`]);
    expect(page.get(`[data-gameday-id='${gameday.id}']`).findAll("[data-match-id]")).toHaveLength(0);

    await search.setValue("Early Guests");
    expect(entryIds(page)).toEqual([`gameday:${gameday.id}`, `match:${earlyMatch.id}`]);
    expect(page.get(`[data-gameday-id='${gameday.id}']`).text()).not.toContain("Hall opening");
    expect(page.find(`[data-match-id='${lateMatch.id}']`).exists()).toBe(false);

    await search.setValue("Catering");
    expect(entryIds(page)).toEqual([`gameday:${dutyOnlyGameday.id}`]);

    await search.setValue("");
    const dateFilter = page.get("select[aria-label='Filter by gameday']");
    await dateFilter.setValue("2026-10-25");
    expect(entryIds(page)).toEqual([
      `gameday:${gameday.id}`,
      `match:${earlyMatch.id}`,
      `match:${lateMatch.id}`,
      `match:${orphanLate.id}`,
    ]);

    await dateFilter.setValue("2026-10-20");
    expect(entryIds(page)).toEqual([`match:${orphanEarly.id}`]);

    await dateFilter.setValue("2026-11-01");
    expect(entryIds(page)).toEqual([`gameday:${dutyOnlyGameday.id}`]);
  });

  it("applies the unassigned filter to open gameday duties and open match slots", async () => {
    const { gameday, dutyOnlyGameday, earlyMatch, lateMatch, orphanEarly, orphanLate } = seedTimeline();
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });

    await page.get("#filter-unassigned").trigger("click");
    await flushPromises();
    expect(entryIds(page)).toEqual([
      `gameday:${gameday.id}`,
      `match:${earlyMatch.id}`,
    ]);
    expect(page.find(`[data-gameday-id='${dutyOnlyGameday.id}']`).exists()).toBe(false);
    expect(page.find(`[data-match-id='${lateMatch.id}']`).exists()).toBe(false);
    expect(page.find(`[data-match-id='${orphanEarly.id}']`).exists()).toBe(false);
    expect(page.find(`[data-match-id='${orphanLate.id}']`).exists()).toBe(false);
  });

  it("keeps same-date gamedays separate with their locations and shows empty gamedays while unfiltered", async () => {
    const { store, gameday } = seedTimeline();
    store.plan!.config.locations.push({ id: "gym", name: "Gym" });
    const sameDateGameday = store.createGameday({ date: "2026-10-25", locationId: "gym" });
    const emptyGameday = store.createGameday({ date: "2026-11-05", locationId: "hall" });
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });

    const hallGroup = page.get(`[data-gameday-id='${gameday.id}']`);
    const gymGroup = page.get(`[data-gameday-id='${sameDateGameday.id}']`);
    expect(hallGroup.text()).toContain("Main hall");
    expect(gymGroup.text()).toContain("Gym");
    expect(gymGroup.findAll("[data-match-id]")).toHaveLength(0);

    const emptyGroup = page.get(`[data-gameday-id='${emptyGameday.id}']`);
    expect(emptyGroup.text()).toContain("No gameday duties yet.");
    expect(button(emptyGroup, "Create match")).toBeDefined();
  });

  it("offers Add Gameday on a truly empty timeline and Clear filters on a filtered no-results state", async () => {
    const store = usePlanStore();
    store.createNewPlan("test-plan", "AAAAAAAAAAAAAAAAAAAAAA", { clubName: "Club", season: "2026/2027" });
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    expect(page.get("[data-gameday-create]").text()).toContain("Create gameday");
    expect(page.text()).toContain("There are no gamedays yet.");
    expect(page.findAll("button").some(button => button.text() === "Clear filters")).toBe(false);
    page.unmount();

    seedTimeline();
    const filteredPage = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    await filteredPage.get("input[placeholder='Search team or match...']").setValue("nothing-matches");
    await flushPromises();
    expect(filteredPage.text()).toContain("No matches match the filters");
    expect(filteredPage.text()).not.toContain("There are no gamedays yet.");
    await button(filteredPage, "Clear filters").trigger("click");
    await flushPromises();
    expect(filteredPage.findAll("[data-gameday-id]").length).toBeGreaterThan(0);
  });

  it("creates a gameday from the inline card at the start of the timeline in date order, expanded", async () => {
    const { store, gameday, dutyOnlyGameday, orphanLate } = seedTimeline();
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    const createCard = page.get("[data-gameday-create]");
    const firstEntry = page.find("[data-gameday-id], [data-match-id]");
    expect(createCard.element.compareDocumentPosition(firstEntry.element) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    await button(createCard, "Create gameday").trigger("click");
    await flushPromises();
    const form = createCard.get("form");
    await form.get("input[type='date']").setValue("2026-10-28");
    await form.get("select").setValue("hall");
    await form.trigger("submit");
    await flushPromises();

    const created = store.gamedaysList.find(candidate => candidate.date === "2026-10-28");
    expect(created, "created gameday").toBeDefined();
    expect(entryIds(page)).toEqual([
      "match:orphan-early",
      `gameday:${gameday.id}`,
      `match:${gameday.matchIds[1]}`,
      `match:${gameday.matchIds[0]}`,
      `match:${orphanLate.id}`,
      `gameday:${created!.id}`,
      `gameday:${dutyOnlyGameday.id}`,
    ]);
    const group = page.get(`[data-gameday-id='${created!.id}']`);
    expect(group.get("button[aria-expanded]").attributes("aria-expanded")).toBe("true");
    expect(group.text()).toContain("No gameday duties yet.");
  });

  it("shows a newly saved gameday under active date and unassigned filters", async () => {
    const { store, gameday } = seedTimeline();
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    const dateFilter = page.get("select[aria-label='Filter by gameday']");
    await dateFilter.setValue(gameday.date);
    await flushPromises();

    const createCard = page.get("[data-gameday-create]");
    await button(createCard, "Create gameday").trigger("click");
    await flushPromises();
    await createCard.get("form").get("input[type='date']").setValue("2026-10-28");
    await createCard.get("form").get("select").setValue("hall");
    await createCard.get("form").trigger("submit");
    await flushPromises();
    const dateCreated = store.gamedaysList.find(candidate => candidate.date === "2026-10-28");
    expect(dateCreated, "date-filtered created gameday").toBeDefined();
    expect((dateFilter.element as HTMLSelectElement).value).toBe("");
    expect(page.get(`[data-gameday-id='${dateCreated!.id}']`).get("button[aria-expanded]").attributes("aria-expanded")).toBe("true");

    await page.get("#filter-unassigned").trigger("click");
    await flushPromises();
    expect(page.find(`[data-gameday-id='${dateCreated!.id}']`).exists()).toBe(false);
    await button(createCard, "Create gameday").trigger("click");
    await flushPromises();
    await createCard.get("form").get("input[type='date']").setValue("2026-11-05");
    await createCard.get("form").get("select").setValue("hall");
    await createCard.get("form").trigger("submit");
    await flushPromises();
    const unassignedCreated = store.gamedaysList.find(candidate => candidate.date === "2026-11-05");
    expect(unassignedCreated, "unassigned-filtered created gameday").toBeDefined();
    expect(page.get(`[data-gameday-id='${unassignedCreated!.id}']`).get("button[aria-expanded]").attributes("aria-expanded")).toBe("true");
    expect(page.find(`[data-gameday-id='${dateCreated!.id}']`).exists()).toBe(true);
  });

  it("hides nonmatching duties while keeping groups matched by location or date visible", async () => {
    const { gameday, dutyOnlyGameday, earlyMatch } = seedTimeline();
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    const search = page.get("input[placeholder='Search team or match...']");

    await search.setValue("Main hall");
    await flushPromises();
    const locationGroup = page.get(`[data-gameday-id='${gameday.id}']`);
    expect(locationGroup.text()).toContain("Main hall");
    expect(locationGroup.text()).not.toContain("Hall opening");
    expect(locationGroup.findAll("[data-match-id]")).toHaveLength(0);
    expect(page.get(`[data-gameday-id='${dutyOnlyGameday.id}']`).text()).not.toContain("Catering");

    await search.setValue("2026-10-25");
    await flushPromises();
    const dateGroup = page.get(`[data-gameday-id='${gameday.id}']`);
    expect(dateGroup.text()).not.toContain("Hall opening");
    expect(dateGroup.findAll("[data-match-id]").map(match => match.attributes("data-match-id"))).toContain(earlyMatch.id);
  });

  it("creates a match inside its gameday group and inserts it in kickoff order", async () => {
    const { store, gameday, earlyMatch, lateMatch } = seedTimeline();
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    const group = page.get(`[data-gameday-id='${gameday.id}']`);
    await button(group, "Create match").trigger("click");
    await flushPromises();
    const form = group.get("form");
    await form.get("input[type='datetime-local']").setValue("2026-10-25T14:00");
    await form.findAll("select")[0]!.setValue(Object.values(store.teams)[0]!.id);
    await form.get("input:not([type='datetime-local']):not([type='checkbox'])").setValue("Mid Guests");
    await form.trigger("submit");
    await flushPromises();

    const created = Object.values(store.matches).find(match => match.awayTeamName === "Mid Guests");
    expect(created, "created match").toBeDefined();
    expect(store.gamedays[gameday.id]?.matchIds).toContain(created!.id);
    expect(group.findAll("[data-match-id]").map(match => match.attributes("data-match-id"))).toEqual([
      earlyMatch.id,
      created!.id,
      lateMatch.id,
    ]);
    expect(group.find("form").exists()).toBe(false);
  });

  it("collapses and expands individual groups while keeping headers and creation actions, leaving orphan matches untouched", async () => {
    const { gameday, dutyOnlyGameday, earlyMatch, orphanLate } = seedTimeline();
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    const group = page.get(`[data-gameday-id='${gameday.id}']`);
    const toggle = group.get("button[aria-expanded]");
    const controlsId = toggle.attributes("aria-controls")!;
    expect(toggle.attributes("aria-expanded")).toBe("true");
    expect(toggle.attributes("aria-label")).toBe(`Collapse gameday ${gameday.date} at Main hall`);
    expect(group.find(`#${controlsId}`).exists()).toBe(true);
    expect(group.text()).toContain("Hall opening");
    expect(group.text()).toContain("Early Guests");

    await toggle.trigger("click");
    await flushPromises();
    expect(group.get("button[aria-expanded]").attributes("aria-expanded")).toBe("false");
    expect(group.get("button[aria-expanded]").attributes("aria-label")).toBe(`Expand gameday ${gameday.date} at Main hall`);
    expect(group.find(`#${controlsId}`).exists()).toBe(true);
    expect(group.find(`#${controlsId}`).text()).not.toContain("Hall opening");
    expect(group.text()).not.toContain("Hall opening");
    expect(group.text()).not.toContain("Early Guests");
    expect(group.text()).toContain(gameday.date);
    expect(group.text()).toContain("Main hall");
    expect(button(group, "Create match")).toBeDefined();
    expect(button(group, "Add gameday duty")).toBeDefined();
    expect(page.find(`[data-match-id='${earlyMatch.id}']`).exists()).toBe(false);
    expect(page.find(`[data-match-id='${orphanLate.id}']`).exists()).toBe(true);
    expect(page.get(`[data-gameday-id='${dutyOnlyGameday.id}']`).get("button[aria-expanded]").attributes("aria-expanded")).toBe("true");

    await group.get("button[aria-expanded]").trigger("click");
    await flushPromises();
    expect(group.get("button[aria-expanded]").attributes("aria-expanded")).toBe("true");
    expect(group.text()).toContain("Hall opening");
    expect(group.text()).toContain("Early Guests");
  });

  it("expands and collapses all groups in the filtered list without disabling controls or affecting orphan matches", async () => {
    const { gameday, dutyOnlyGameday, orphanLate } = seedTimeline();
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    const collapseAll = button(page, "Collapse all");
    const expandAll = button(page, "Expand all");
    expect(collapseAll.attributes("disabled")).toBeUndefined();
    expect(expandAll.attributes("disabled")).toBeUndefined();

    await collapseAll.trigger("click");
    await flushPromises();
    expect(page.get(`[data-gameday-id='${gameday.id}']`).get("button[aria-expanded]").attributes("aria-expanded")).toBe("false");
    expect(page.get(`[data-gameday-id='${dutyOnlyGameday.id}']`).get("button[aria-expanded]").attributes("aria-expanded")).toBe("false");
    expect(page.find(`[data-match-id='${orphanLate.id}']`).exists()).toBe(true);
    expect(button(page.get(`[data-gameday-id='${gameday.id}']`), "Create match")).toBeDefined();

    // Repeating an already-satisfied bulk action is a no-op and keeps controls enabled.
    await collapseAll.trigger("click");
    await flushPromises();
    expect(collapseAll.attributes("disabled")).toBeUndefined();

    await expandAll.trigger("click");
    await flushPromises();
    expect(page.get(`[data-gameday-id='${gameday.id}']`).get("button[aria-expanded]").attributes("aria-expanded")).toBe("true");
    expect(page.get(`[data-gameday-id='${dutyOnlyGameday.id}']`).get("button[aria-expanded]").attributes("aria-expanded")).toBe("true");
    await expandAll.trigger("click");
    await flushPromises();
    expect(expandAll.attributes("disabled")).toBeUndefined();

    const dateFilter = page.get("select[aria-label='Filter by gameday']");
    await dateFilter.setValue("2026-10-25");
    await flushPromises();
    expect(page.get(`[data-gameday-id='${gameday.id}']`).get("button[aria-expanded]").attributes("aria-expanded")).toBe("true");
    await button(page, "Collapse all").trigger("click");
    await flushPromises();
    expect(page.get(`[data-gameday-id='${gameday.id}']`).get("button[aria-expanded]").attributes("aria-expanded")).toBe("false");
    expect(page.find(`[data-match-id='${orphanLate.id}']`).exists()).toBe(true);

    // Clearing restores prior states except groups changed by the filtered bulk action.
    await dateFilter.setValue("");
    await flushPromises();
    expect(page.get(`[data-gameday-id='${gameday.id}']`).get("button[aria-expanded]").attributes("aria-expanded")).toBe("false");
    expect(page.get(`[data-gameday-id='${dutyOnlyGameday.id}']`).get("button[aria-expanded]").attributes("aria-expanded")).toBe("true");
  });

  it("auto-expands matching groups on filter changes, holds explicit collapses until the next filter change, and restores prior state when filters clear", async () => {
    const { gameday } = seedTimeline();
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    const group = page.get(`[data-gameday-id='${gameday.id}']`);
    const toggle = () => group.get("button[aria-expanded]");
    const search = page.get("input[placeholder='Search team or match...']");

    await toggle().trigger("click");
    await flushPromises();
    expect(toggle().attributes("aria-expanded")).toBe("false");

    await search.setValue("Early Guests");
    await flushPromises();
    expect(toggle().attributes("aria-expanded")).toBe("true");
    expect(group.findAll("[data-match-id]")).toHaveLength(1);

    await toggle().trigger("click");
    await flushPromises();
    expect(toggle().attributes("aria-expanded")).toBe("false");
    expect(group.text()).not.toContain("Early Guests");

    await search.setValue("Late Guests");
    await flushPromises();
    expect(toggle().attributes("aria-expanded")).toBe("true");
    expect(group.text()).toContain("Late Guests");

    await toggle().trigger("click");
    await flushPromises();
    expect(toggle().attributes("aria-expanded")).toBe("false");
    await search.setValue("");
    await flushPromises();
    expect(toggle().attributes("aria-expanded")).toBe("false");

    // Prior expanded state is restored after an explicit collapse while filtered.
    await toggle().trigger("click");
    await flushPromises();
    expect(toggle().attributes("aria-expanded")).toBe("true");
    await search.setValue("Early Guests");
    await flushPromises();
    expect(toggle().attributes("aria-expanded")).toBe("true");
    await toggle().trigger("click");
    await flushPromises();
    expect(toggle().attributes("aria-expanded")).toBe("false");
    await search.setValue("");
    await flushPromises();
    expect(toggle().attributes("aria-expanded")).toBe("true");
  });

  it("persists filtered bulk targets for groups already in that visible state", async () => {
    const { gameday } = seedTimeline();
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    const group = page.get(`[data-gameday-id='${gameday.id}']`);
    const toggle = () => group.get("button[aria-expanded]");
    const search = page.get("input[placeholder='Search team or match...']");

    await search.setValue("Early Guests");
    await flushPromises();
    expect(toggle().attributes("aria-expanded")).toBe("true");
    await toggle().trigger("click");
    await flushPromises();
    expect(toggle().attributes("aria-expanded")).toBe("false");

    await button(page, "Collapse all").trigger("click");
    await flushPromises();
    expect(toggle().attributes("aria-expanded")).toBe("false");
    await search.setValue("");
    await flushPromises();
    expect(toggle().attributes("aria-expanded")).toBe("false");

    await search.setValue("Early Guests");
    await flushPromises();
    expect(toggle().attributes("aria-expanded")).toBe("true");
    await button(page, "Expand all").trigger("click");
    await flushPromises();
    await search.setValue("");
    await flushPromises();
    expect(toggle().attributes("aria-expanded")).toBe("true");
  });

  it("inserts a new gameday without moving focus and suppresses motion when reduced motion is preferred", async () => {
    const { store } = seedTimeline();
    const matchMedia = vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
      matches: query.includes("prefers-reduced-motion"),
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }) as unknown as MediaQueryList);
    try {
      const page = await mountSuspended(AssignmentsPage, {
        route: "/plans/test-plan/assignments",
        global: { plugins: [pinia] },
      });
      document.body.appendChild(page.element);
      try {
        expect(page.get("[data-timeline]").attributes("data-motion")).toBe("reduced");
        const search = page.get("input[placeholder='Search team or match...']");
        (search.element as HTMLInputElement).focus();
        expect(document.activeElement).toBe(search.element);

        const createCard = page.get("[data-gameday-create]");
        await button(createCard, "Create gameday").trigger("click");
        await flushPromises();
        await createCard.get("form").get("input[type='date']").setValue("2026-10-28");
        await createCard.get("form").get("select").setValue("hall");
        (search.element as HTMLInputElement).focus();
        await createCard.get("form").trigger("submit");
        await flushPromises();

        const created = store.gamedaysList.find(candidate => candidate.date === "2026-10-28");
        expect(created, "created gameday").toBeDefined();
        expect(page.get(`[data-gameday-id='${created!.id}']`).get("button[aria-expanded]").attributes("aria-expanded")).toBe("true");
        expect(document.activeElement).toBe(search.element);
        expect(page.findAll(".timeline-enter-active, .timeline-move, .timeline-leave-active")).toHaveLength(0);
      }
      finally {
        page.element.remove();
      }
    }
    finally {
      matchMedia.mockRestore();
    }
  });

  it("localizes group toggles and bulk expand/collapse controls in German", async () => {
    const { gameday } = seedTimeline();
    const page = await mountSuspended(AssignmentsPage, {
      route: "/plans/test-plan/assignments",
      global: { plugins: [pinia] },
    });
    const i18n = useNuxtApp().$i18n as unknown as { setLocale: (locale: string) => Promise<void> };
    await i18n.setLocale("de");
    await flushPromises();

    expect(button(page, "Alle ausklappen")).toBeDefined();
    expect(button(page, "Alle einklappen")).toBeDefined();
    const toggle = page.get(`[data-gameday-id='${gameday.id}']`).get("button[aria-expanded]");
    expect(toggle.attributes("aria-label")).toBe(`Spieltag ${gameday.date} in Main hall einklappen`);
    await toggle.trigger("click");
    await flushPromises();
    expect(toggle.attributes("aria-label")).toBe(`Spieltag ${gameday.date} in Main hall ausklappen`);
  });
});
