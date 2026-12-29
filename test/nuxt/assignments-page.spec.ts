import { mountSuspended } from "@nuxt/test-utils/runtime";
import { DOMWrapper, flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AssignmentsPage from "../../app/pages/plans/[planId]/assignments.vue";
import { usePlanStore } from "../../app/stores/plan";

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
  ];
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

function button(scope: Wrapper, text: string) {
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

    await card.get("button[aria-label='Edit duty']").trigger("click");
    await flushPromises();
    const editDialog = openDialog("Edit duty");
    expect(editDialog.get("select").element).toHaveProperty("value", "timekeeper");
    expect(button(editDialog, "Save Changes").attributes("disabled")).toBeUndefined();
    await editDialog.get("select").setValue("secretary");
    await submit(editDialog);
    await flushPromises();
    expect(dutyRoleIds(store, "m1")).toEqual(["secretary"]);

    await card.get("button[aria-label='Remove duty']").trigger("click");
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
    expect(card.get("button[aria-label='Edit duty']").attributes("disabled")).toBeDefined();
    expect(card.get("button[aria-label='Remove duty']").attributes("disabled")).toBeDefined();
    expect(card.findAll("button[aria-label='Edit duty']:not([disabled])")).toHaveLength(1);
    expect(card.findAll("button[aria-label='Remove duty']:not([disabled])")).toHaveLength(1);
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
    expect(card.get("button[aria-label='Edit duty']").attributes("disabled")).toBeDefined();
    expect(card.get("button[aria-label='Remove duty']").attributes("disabled")).toBeDefined();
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
});
