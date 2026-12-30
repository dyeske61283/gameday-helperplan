import type { DutyRef, DutyScope } from "~/utils/helper-assignment";
import { usePlanStore } from "~/stores/plan";

type DutyDraft = { scope: DutyScope; parentId: string; dutyId: string | null };

/**
 * Create, re-role, remove, and bulk-add duties through the store's domain
 * operations (the same ones the CLI uses). Each change is saved on its own and
 * reported as a toast; without a plan key a change stays local.
 */
export function useDutySlots() {
  const planStore = usePlanStore();
  const toast = useToast();
  const { t } = useI18n();
  /** Duty being created (`dutyId` null) or re-rolled. */
  const draft = ref<DutyDraft | null>(null);
  const roleId = ref("");
  const error = ref("");
  /** The change already in the live plan while waiting for a successful save. */
  const applied = ref<{ dutyId: string; roleId: string } | null>(null);
  const draftRoles = computed(() => planStore.roles.filter(role => role.scope === draft.value?.scope));
  const title = computed(() => {
    if (draft.value?.dutyId)
      return t("ui.duties.editDuty");
    return t(draft.value?.scope === "gameday" ? "ui.duties.addGamedayDuty" : "ui.duties.addDuty");
  });

  function localized(key: string | null | undefined, fallback: string) {
    return t(key?.startsWith("ui.") ? key : fallback);
  }

  function saveFailure() {
    return localized(planStore.error, "ui.couldNotSavePlan");
  }

  /** Save the live plan and report a failed save. Returns true when nothing is left unsaved. */
  async function persist(): Promise<boolean> {
    if (planStore.key && !await planStore.savePlan()) {
      toast.add({ title: t("ui.saveFailed"), description: saveFailure(), color: "error" });
      return false;
    }
    return true;
  }

  function openAdd(scope: DutyScope, parentId: string) {
    draft.value = { scope, parentId, dutyId: null };
    roleId.value = "";
    error.value = "";
    applied.value = null;
  }

  function openEdit(duty: DutyRef) {
    const parent = duty.scope === "gameday" ? planStore.gamedays[duty.parentId] : planStore.matches[duty.parentId];
    draft.value = { ...duty };
    roleId.value = parent?.slots.find(slot => slot.id === duty.dutyId)?.roleId ?? "";
    error.value = "";
    applied.value = null;
  }

  function close() {
    draft.value = null;
    applied.value = null;
  }

  async function saveDraft() {
    const target = draft.value;
    if (!target)
      return;
    try {
      if (applied.value) {
        // Retry after a failed save: update the duty already in the live plan instead of adding a second one.
        if (applied.value.roleId !== roleId.value) {
          planStore.updateDuty({ scope: target.scope, parentId: target.parentId, dutyId: applied.value.dutyId }, roleId.value);
          applied.value = { ...applied.value, roleId: roleId.value };
        }
      }
      else if (target.dutyId) {
        planStore.updateDuty({ scope: target.scope, parentId: target.parentId, dutyId: target.dutyId }, roleId.value);
        applied.value = { dutyId: target.dutyId, roleId: roleId.value };
      }
      else {
        const slot = planStore.addDuty(target, roleId.value);
        applied.value = { dutyId: slot.id, roleId: roleId.value };
      }
    }
    catch (err) {
      // The plan is unchanged: keep the editor open and explain what was rejected.
      error.value = localized((err as Error).message, "ui.duties.changeFailed");
      return;
    }
    if (!await persist()) {
      error.value = saveFailure();
      return;
    }
    const wasEdit = !!target.dutyId;
    close();
    toast.add({ title: t(wasEdit ? "ui.duties.updated" : "ui.duties.added"), color: "success" });
  }

  async function remove(duty: DutyRef) {
    try {
      planStore.deleteDuty(duty);
    }
    catch (err) {
      toast.add({ title: t("ui.duties.changeFailed"), description: localized((err as Error).message, "ui.duties.changeFailed"), color: "error" });
      return;
    }
    if (await persist())
      toast.add({ title: t("ui.duties.deleted"), color: "success" });
  }

  /** Add every role to every parent, skipping duties that already exist. Returns the number created. */
  async function addToMany(scope: DutyScope, parentIds: string[], roleIds: string[]) {
    let added = 0;
    try {
      added = planStore.addDuties(scope, parentIds, roleIds).length;
    }
    catch (err) {
      toast.add({ title: t("ui.duties.changeFailed"), description: localized((err as Error).message, "ui.duties.changeFailed"), color: "error" });
      return 0;
    }
    // Saving pending changes also retries a save that failed after the duties were added.
    if ((added || planStore.isDirty) && !await persist())
      return 0;
    toast.add({ title: t(added ? "ui.duties.bulkAdded" : "ui.duties.bulkUnchanged", { count: added }), color: "success" });
    return added;
  }

  return { draft, roleId, error, draftRoles, title, openAdd, openEdit, close, saveDraft, remove, addToMany };
}
