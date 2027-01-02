import type { AutoAssignOptions, DutyRef, DutyScope } from "../utils/helper-assignment";
import type { PlanMergeConflict } from "../utils/plan-merge";
import type {
  Gameday,
  Location,
  Match,
  Member,
  NewPlanMetadata,
  Role,
  SeasonPlan,
  Slot,
  Team,
} from "../utils/plan-types";
import { useLocalStorage } from "@vueuse/core";
import { defineStore, skipHydrate } from "pinia";
import { computed, ref, toRaw } from "vue";
import examplePlan from "../../test/fixtures/plan-2025-2026.json";
import { useDecryption, useEncryption } from "../composables/use-crypto";
import { autoAssignMatchDuties, claimDuty, completeClosedAssignments, setDutyAssignment, unassignDuty as unassignDutyOperation } from "../utils/helper-assignment";
import {
  addDuties as addDutiesOperation,
  addDuty as addDutyOperation,
  addGameday as addGamedayOperation,
  addMatch as addMatchOperation,
  addMember as addMemberOperation,
  addTeam as addTeamOperation,
  deleteDuty as deleteDutyOperation,
  deleteMember as deleteMemberOperation,
  deleteTeam as deleteTeamOperation,
  PlanDomainError,
  replaceLocations,
  replaceRoles,
  setMatchHelperTeam,
  updateClub,
  updateDuty as updateDutyOperation,
  updateGameday as updateGamedayOperation,
  updateMember as updateMemberOperation,
  updatePlanSeason,
  updateTeam as updateTeamOperation,
} from "../utils/plan-entities";
import { mergePlans } from "../utils/plan-merge";
import { CURRENT_SCHEMA_VERSION, parseSeasonPlan } from "../utils/plan-types";

export const PLAN_RESUME_KEY = "gameday-plan-resume";
const MEMBER_KEY = "gameday-selected-member";
const _FRAGMENT_PREFIX = "key=";

/** Map HTTP-level save failures to translation keys so raw ofetch text never reaches the UI. */
function saveErrorKey(err: unknown): string {
  if (err instanceof Error && err.message.startsWith("ui."))
    return err.message;
  const failure = err as { statusCode?: number; status?: number; response?: { status?: number } } | null;
  const status = failure?.statusCode ?? failure?.status ?? failure?.response?.status;
  if (status === 409)
    return "ui.revisionConflict";
  return "ui.savePlanFailed";
}

/** Map domain-operation messages to the schedule form's translation keys. */
function scheduleError(err: unknown): Error {
  if (err instanceof PlanDomainError)
    return new Error(err.code === "NOT_FOUND" ? "ui.schedule.referenceInvalid" : "ui.schedule.invalidDetails");
  return err instanceof Error ? err : new Error(String(err));
}

/**
 * Map duty-operation failures to the duty editor's translation keys.
 * Scope is the only validation rule when creating or re-rolling a duty.
 */
function dutyError(err: unknown): Error {
  if (err instanceof PlanDomainError) {
    if (err.code === "VALIDATION")
      return new Error("ui.duties.scopeMismatch");
    if (err.code === "NOT_FOUND")
      return new Error("ui.duties.gone");
    if (err.code === "INVALID_STATE" || err.code === "REFERENCE_CONFLICT")
      return new Error("ui.duties.occupied");
  }
  return err instanceof Error ? err : new Error(String(err));
}

export const usePlanStore = defineStore("plan", () => {
  const plan = ref<SeasonPlan | null>(null);
  const baselinePlan = ref<SeasonPlan | null>(null);
  const storageRevision = ref(0);
  const key = ref<string | null>(null);
  const readOnly = ref(false);
  const isLoading = ref(false);
  const error = ref<string | null>(null);
  const deleteBlockers = ref<string | null>(null);
  const pendingUpdate = ref<SeasonPlan | null>(null);
  const pendingStorageRevision = ref<number | null>(null);
  const mergeConflicts = ref<PlanMergeConflict[]>([]);
  const conflictBasePlan = ref<SeasonPlan | null>(null);
  const savingPlanRevision = ref<number | null>(null);
  const eventSource = ref<EventSource | null>(null);
  let completionTimer: ReturnType<typeof setInterval> | undefined;
  let latestLoadRequest = 0;

  const resumeState = skipHydrate(useLocalStorage<{ id: string; key: string } | null>(PLAN_RESUME_KEY, null, {
    serializer: {
      read: (value) => {
        try {
          return JSON.parse(value) as { id: string; key: string };
        }
        catch {
          return null;
        }
      },
      write: value => JSON.stringify(value),
    },
  }));
  const selectedMembers = useLocalStorage<Record<string, string>>(MEMBER_KEY, {});
  const selectedMemberId = computed<string | null>({
    get: () => plan.value ? selectedMembers.value[plan.value.id] ?? null : null,
    set: (memberId) => {
      if (!plan.value)
        return;
      const next = { ...selectedMembers.value };
      if (memberId)
        next[plan.value.id] = memberId;
      else
        delete next[plan.value.id];
      selectedMembers.value = next;
    },
  });

  const { encryptData, generateKey } = useEncryption();
  const { decryptBlob } = useDecryption();
  // Sort object keys so content-equivalent rebuilds (for example roles from the setup form) are not dirty.
  function canonicalize(value: unknown): unknown {
    if (Array.isArray(value))
      return value.map(canonicalize);
    if (value && typeof value === "object" && !(value instanceof Date))
      return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalize((value as Record<string, unknown>)[key])]));
    return value;
  }
  // Generated timestamps alone are not unsaved user edits, so reverting a field restores clean state.
  const serializePlanContent = (value: SeasonPlan) => JSON.stringify(canonicalize(value), (key, property) => ["updatedAt", "lastUpdated"].includes(key) ? undefined : property);
  const sameContent = (a: unknown, b: unknown) => JSON.stringify(canonicalize(a)) === JSON.stringify(canonicalize(b));
  const isDirty = computed(() => !!plan.value && !!baselinePlan.value && serializePlanContent(plan.value) !== serializePlanContent(baselinePlan.value));

  // Computed Getters & Domain Views
  const isModifiable = computed(() => !readOnly.value && !!plan.value);
  const teams = computed(() => plan.value?.teams ?? {});
  const members = computed(() => plan.value?.members ?? {});
  const matches = computed(() => plan.value?.matches ?? {});
  const gamedays = computed(() => plan.value?.gamedays ?? {});
  const roles = computed(() => plan.value?.config?.roles ?? []);
  const locations = computed(() => plan.value?.config?.locations ?? []);
  const teamsList = computed(() => Object.values(teams.value));
  const membersList = computed(() => Object.values(members.value));
  const gamedaysList = computed(() =>
    Object.values(gamedays.value).sort((a, b) => a.date.localeCompare(b.date)),
  );

  /**
   * Load the example plan fixture into state
   */
  function loadExamplePlan(): SeasonPlan {
    const migrated = parseSeasonPlan(examplePlan);
    plan.value = migrated;
    baselinePlan.value = structuredClone(migrated);
    storageRevision.value = 0;
    clearPendingUpdate();
    return migrated;
  }

  async function loadPlan(id: string, decryptionKey: string) {
    const request = ++latestLoadRequest;
    isLoading.value = true;
    error.value = null;
    key.value = decryptionKey;
    if (plan.value?.id !== id) {
      plan.value = null;
      baselinePlan.value = null;
      storageRevision.value = 0;
      clearPendingUpdate();
    }

    try {
      const response = await $fetch<{ blob: string; revision?: number }>(`/api/${id}`);
      if (request !== latestLoadRequest)
        return;

      if (!response.blob) {
        throw new Error("No plan data found");
      }

      const decryptedData = await decryptBlob(response.blob, decryptionKey);
      if (request !== latestLoadRequest)
        return;
      const loadedPlan = parseSeasonPlan(JSON.parse(decryptedData));

      plan.value = loadedPlan;
      baselinePlan.value = structuredClone(loadedPlan);
      storageRevision.value = response.revision ?? 0;
      clearPendingUpdate();
      resumeState.value = { id, key: decryptionKey };
    }
    catch (err: unknown) {
      if (request !== latestLoadRequest)
        return;
      if (err instanceof Error)
        error.value = err.message || "ui.loadPlanFailed";
      console.error("Error loading plan:", err);
    }
    finally {
      if (request === latestLoadRequest)
        isLoading.value = false;
    }
  }

  /**
   * Subscribe to real-time updates for the current plan via SSE.
   */
  function watchPlan() {
    if (import.meta.server || typeof EventSource === "undefined" || !plan.value?.id || !key.value)
      return;

    if (eventSource.value) {
      eventSource.value.close();
    }

    const id = plan.value.id;
    const decryptionKey = key.value;

    eventSource.value = new EventSource(`/api/${id}`);
    completionTimer = setInterval(() => {
      // System-driven completion is not a user edit, so keep the saved baseline in step.
      if (plan.value)
        completeClosedAssignments(plan.value);
      if (baselinePlan.value)
        completeClosedAssignments(baselinePlan.value);
    }, 60_000);

    eventSource.value.onmessage = async (event) => {
      try {
        let update = { blob: event.data, revision: storageRevision.value };
        try {
          const parsed = JSON.parse(event.data) as { blob?: unknown; revision?: unknown };
          if (typeof parsed.blob === "string") {
            update = {
              blob: parsed.blob,
              revision: typeof parsed.revision === "number" ? parsed.revision : storageRevision.value,
            };
          }
        }
        catch {
          // Older servers streamed the encrypted blob without revision metadata.
        }

        const encryptedBlob = update.blob;
        if (!encryptedBlob)
          return;

        const decryptedData = await decryptBlob(encryptedBlob, decryptionKey);
        const updatedPlan = parseSeasonPlan(JSON.parse(decryptedData));

        if (savingPlanRevision.value !== null && updatedPlan.rev <= savingPlanRevision.value)
          return;
        if (!plan.value || updatedPlan.rev > Math.max(plan.value.rev, pendingUpdate.value?.rev ?? 0)) {
          console.warn("Real-time update received: Rev", updatedPlan.rev);
          completeClosedAssignments(updatedPlan);
          await applyRemotePlan(updatedPlan, update.revision);
        }
      }
      catch (err) {
        console.error("Failed to process real-time update:", err);
      }
    };

    eventSource.value.onerror = (err) => {
      console.error("SSE connection error:", err);
    };
  }

  function clearPendingUpdate() {
    pendingUpdate.value = null;
    pendingStorageRevision.value = null;
    mergeConflicts.value = [];
    conflictBasePlan.value = null;
  }

  /**
   * Merge a remote revision into local state. Returns false when unresolved conflicts remain.
   * While conflicts are pending, every later remote revision is merged against the original
   * base so the conflict list and the newest remote alternative are never dropped silently.
   */
  function mergeRemotePlan(remote: SeasonPlan, revision: number): boolean {
    const local = plan.value;
    const base = baselinePlan.value;
    if (!local || !base || (!isDirty.value && !mergeConflicts.value.length)) {
      plan.value = structuredClone(remote);
      baselinePlan.value = structuredClone(remote);
      storageRevision.value = Math.max(storageRevision.value, revision);
      clearPendingUpdate();
      return true;
    }

    const mergeBase = mergeConflicts.value.length ? conflictBasePlan.value ?? base : base;
    const result = mergePlans(toRaw(mergeBase), structuredClone(toRaw(local)), remote);
    plan.value = result.plan;
    baselinePlan.value = structuredClone(remote);
    storageRevision.value = Math.max(storageRevision.value, revision);
    if (result.conflicts.length) {
      mergeConflicts.value = result.conflicts;
      conflictBasePlan.value ??= structuredClone(toRaw(mergeBase));
      pendingUpdate.value = structuredClone(remote);
      pendingStorageRevision.value = storageRevision.value;
      return false;
    }
    clearPendingUpdate();
    return true;
  }

  async function applyRemotePlan(remote: SeasonPlan, revision: number): Promise<boolean> {
    if (!mergeRemotePlan(remote, revision))
      return false;
    if (isDirty.value)
      return savePlan();
    return true;
  }

  function reloadRemote() {
    if (!pendingUpdate.value)
      return;
    plan.value = structuredClone(toRaw(pendingUpdate.value));
    baselinePlan.value = structuredClone(toRaw(pendingUpdate.value));
    storageRevision.value = pendingStorageRevision.value ?? storageRevision.value;
    clearPendingUpdate();
    error.value = null;
  }

  function discardLocalEdits() {
    if (pendingUpdate.value) {
      reloadRemote();
      return;
    }
    if (!baselinePlan.value)
      return;
    plan.value = structuredClone(toRaw(baselinePlan.value));
    clearPendingUpdate();
    error.value = null;
  }

  async function retryLocal(): Promise<boolean> {
    if (!pendingUpdate.value)
      return false;
    const remote = pendingUpdate.value;
    const pendingRevision = pendingStorageRevision.value;
    const previous = {
      baseline: baselinePlan.value,
      conflicts: mergeConflicts.value,
      conflictBase: conflictBasePlan.value,
      remote,
      pendingRevision,
    };
    storageRevision.value = pendingRevision ?? storageRevision.value;
    baselinePlan.value = structuredClone(toRaw(remote));
    clearPendingUpdate();
    const saved = await savePlan();
    if (!saved && !pendingUpdate.value) {
      baselinePlan.value = previous.baseline;
      mergeConflicts.value = previous.conflicts;
      conflictBasePlan.value = previous.conflictBase;
      pendingUpdate.value = previous.remote;
      pendingStorageRevision.value = previous.pendingRevision;
    }
    return saved;
  }

  function stopWatching() {
    if (eventSource.value) {
      eventSource.value.close();
      eventSource.value = null;
    }
    if (completionTimer) {
      clearInterval(completionTimer);
      completionTimer = undefined;
    }
  }

  async function savePlan(draft?: SeasonPlan): Promise<boolean> {
    if (mergeConflicts.value.length) {
      error.value = "ui.savePlanConflict";
      return false;
    }
    if ((!plan.value && !draft) || !key.value) {
      error.value = "ui.missingPlanKey";
      return false;
    }

    isLoading.value = true;
    error.value = null;
    let draftApplied = false;
    const targetPlanId = (draft ?? plan.value)?.id;

    try {
      // One retry against the refreshed remote revision; a second CAS failure is surfaced.
      for (let attempt = 0; ; attempt++) {
        const livePlan = plan.value;
        const liveSnapshot = livePlan ? JSON.stringify(toRaw(livePlan)) : null;
        const planToSave = structuredClone(toRaw(draft ?? plan.value!));
        const expectedRevision = storageRevision.value;

        try {
          completeClosedAssignments(planToSave);
          planToSave.rev++;
          planToSave.lastUpdated = new Date();

          const serializedPlan = JSON.stringify(planToSave);
          const encryptedBlob = await encryptData(serializedPlan, key.value);

          savingPlanRevision.value = planToSave.rev;
          const response = await $fetch<{ revision?: number }>(`/api/${planToSave.id}`, {
            method: "POST",
            body: {
              blob: encryptedBlob,
              expectedRevision,
            },
          });

          storageRevision.value = Math.max(storageRevision.value, response.revision ?? expectedRevision + 1);
          baselinePlan.value = structuredClone(planToSave);
          if (plan.value === livePlan && JSON.stringify(toRaw(plan.value)) === liveSnapshot)
            plan.value = planToSave;
          if (plan.value === planToSave || !isDirty.value)
            clearPendingUpdate();
          resumeState.value = { id: planToSave.id, key: key.value };
          return true;
        }
        catch (err: unknown) {
          if (draft && !draftApplied && plan.value === livePlan) {
            plan.value = structuredClone(toRaw(draft));
            draftApplied = true;
          }
          const status = (err as { status?: number; statusCode?: number; data?: { statusCode?: number } } | null)?.statusCode
            ?? (err as { status?: number } | null)?.status
            ?? (err as { data?: { statusCode?: number } } | null)?.data?.statusCode;
          if (status !== 409 || attempt > 0)
            throw err;

          const response = await $fetch<{ blob: string; revision?: number }>(`/api/${planToSave.id}`);
          const latest = parseSeasonPlan(JSON.parse(await decryptBlob(response.blob, key.value)));
          completeClosedAssignments(latest);
          mergeRemotePlan(latest, response.revision ?? storageRevision.value);
          if (mergeConflicts.value.length) {
            error.value = "ui.savePlanConflict";
            return false;
          }
          // A supplied draft that was replaced by newer local state must not be reported
          // as saved, nor overwrite those newer edits on a blind retry.
          if (draft && !draftApplied) {
            error.value = "ui.savePlanConflict";
            return false;
          }
          if (!isDirty.value) {
            error.value = null;
            return true;
          }
        }
        finally {
          savingPlanRevision.value = null;
        }
      }
    }
    catch (err: unknown) {
      console.error("Error saving plan:", err);
      const errorKey = saveErrorKey(err);
      if (errorKey === "ui.revisionConflict") {
        // Adopt the server's latest revision so retrying does not repeat the stale save.
        if (targetPlanId)
          await loadPlan(targetPlanId, key.value);
      }
      error.value = errorKey;
      return false;
    }
    finally {
      isLoading.value = false;
    }
  }

  function createNewPlan(id: string, newKey: string, metadata?: NewPlanMetadata) {
    key.value = newKey;
    storageRevision.value = 0;
    pendingStorageRevision.value = null;
    const now = new Date();
    plan.value = {
      id,
      club: {
        id: "1",
        name: metadata?.clubName ?? "",
        contactEmail: "",
        homepage: "",
        lastUpdated: now,
      },
      lastUpdated: now,
      skills: {},
      schemaVersion: CURRENT_SCHEMA_VERSION,
      rev: 1,
      season: metadata?.season ?? `${new Date().getFullYear()}/${new Date().getFullYear() + 1}`,
      members: {},
      teams: {},
      matches: {},
      gamedays: {},
      config: {
        locations: [],
        roles: [
          {
            id: "timekeeper",
            name: "Timekeeper",
            requiredSkillId: "",
            scope: "gameday",
          },
          {
            id: "scorekeeper",
            name: "Scorekeeper",
            requiredSkillId: "",
            scope: "match",
          },
          {
            id: "floor_manager",
            name: "Floor Manager",
            requiredSkillId: "",
            scope: "match",
          },
          {
            id: "media_liaison",
            name: "Media Liaison",
            requiredSkillId: "",
            scope: "match",
          },
        ],
      },
    };
    baselinePlan.value = structuredClone(toRaw(plan.value));
    clearPendingUpdate();
  }

  function updatePlanSetup(fields: {
    clubName: string;
    season: string;
    contactEmail: string;
    homepage: string;
    roles: Role[];
    locations: Location[];
  }) {
    if (!plan.value)
      return;
    const now = new Date();
    // The form can be mid-edit, so only hand valid values to the domain operations.
    if (fields.clubName.trim()) {
      updateClub(plan.value, {
        name: fields.clubName,
        contactEmail: fields.contactEmail,
        homepage: fields.homepage,
      }, now);
    }
    if (fields.season.trim())
      updatePlanSeason(plan.value, fields.season, now);
    if (!sameContent(plan.value.config.roles, fields.roles))
      replaceRoles(plan.value, fields.roles, now);
    if (!sameContent(plan.value.config.locations, fields.locations))
      replaceLocations(plan.value, fields.locations, now);
  }

  function configureRoles(names: string[], scopes: Role["scope"][]) {
    if (!plan.value)
      return;
    plan.value.config.roles = names.map((name, index) => ({
      id: `role-${index + 1}`,
      name,
      requiredSkillId: "",
      scope: scopes[index] ?? "match",
    }));
    plan.value.lastUpdated = new Date();
  }

  async function finalizePlan(): Promise<boolean> {
    if (!plan.value)
      return false;

    if (!plan.value.id)
      plan.value.id = crypto.randomUUID();
    if (!key.value)
      key.value = await generateKey();
    return savePlan();
  }

  function createGameday(data: { date: string; locationId: string; openingTime?: string; closingTime?: string; notes?: string }, target = plan.value): Gameday {
    if (!target)
      throw new Error("ui.schedule.planUnavailable");
    if (data.openingTime && data.closingTime && data.closingTime <= data.openingTime)
      throw new Error("ui.schedule.closingTimeAfterOpening");
    try {
      return addGamedayOperation(target, data);
    }
    catch (err) {
      throw scheduleError(err);
    }
  }

  function createMatch(data: { gamedayId: string; time: string; homeTeamId: string; awayTeamName: string; helperTeamId?: string; roleIds?: string[] }, target = plan.value): Match {
    if (!target)
      throw new Error("ui.schedule.planUnavailable");
    const gameday = target.gamedays[data.gamedayId];
    if (!gameday)
      throw new Error("ui.schedule.gamedayRequired");
    let match: Match | undefined;
    try {
      match = addMatchOperation(target, { ...data, time: new Date(data.time) });
      for (const roleId of data.roleIds ?? [])
        addDutyOperation(target, "match", match.id, { roleId });
      updateGamedayOperation(target, gameday.id, { matchIds: [...gameday.matchIds, match.id] });
      return match;
    }
    catch (err) {
      // Keep a failed creation from leaving a half-built match in the caller's draft.
      if (match)
        delete target.matches[match.id];
      throw scheduleError(err);
    }
  }

  // --- Domain Methods: Teams ---

  function addTeam(name: string): Team | null {
    if (!plan.value)
      return null;
    return addTeamOperation(plan.value, { name }, new Date());
  }

  function updateTeam(teamId: string, name: string) {
    if (!plan.value || !plan.value.teams[teamId])
      return;
    updateTeamOperation(plan.value, teamId, { name }, new Date());
  }

  function deleteTeam(teamId: string): boolean {
    if (!plan.value)
      return false;
    try {
      deleteTeamOperation(plan.value, teamId, new Date());
      deleteBlockers.value = null;
      return true;
    }
    catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
      deleteBlockers.value = err instanceof PlanDomainError ? err.details ?? null : null;
      return false;
    }
  }

  // --- Domain Methods: Members ---

  function addMember(data: Partial<Omit<Member, "id" | "updatedAt">> & { name: string }): Member | null {
    if (!plan.value)
      return null;
    return addMemberOperation(plan.value, {
      name: data.name,
      teamIds: data.teamIds,
      skillIds: data.skillIds,
      isManual: data.isManual,
    }, new Date());
  }

  function updateMember(memberId: string, updates: Partial<Omit<Member, "id">>) {
    if (!plan.value || !plan.value.members[memberId])
      return;
    updateMemberOperation(plan.value, memberId, updates, new Date());
  }

  function deleteMember(memberId: string): boolean {
    if (!plan.value)
      return false;
    try {
      deleteMemberOperation(plan.value, memberId, new Date());
      deleteBlockers.value = null;
      return true;
    }
    catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
      deleteBlockers.value = err instanceof PlanDomainError ? err.details ?? null : null;
      return false;
    }
  }

  // --- Domain Methods: Duties (the same operations the CLI uses) ---

  function addDuty(ref: { scope: DutyScope; parentId: string }, roleId: string, target = plan.value): Slot {
    if (!target)
      throw new Error("ui.schedule.planUnavailable");
    try {
      return addDutyOperation(target, ref.scope, ref.parentId, { roleId }, new Date());
    }
    catch (err) {
      throw dutyError(err);
    }
  }

  function updateDuty(ref: DutyRef, roleId: string, target = plan.value): Slot {
    if (!target)
      throw new Error("ui.schedule.planUnavailable");
    try {
      return updateDutyOperation(target, ref.scope, ref.parentId, ref.dutyId, { roleId }, new Date());
    }
    catch (err) {
      throw dutyError(err);
    }
  }

  function deleteDuty(ref: DutyRef, target = plan.value): void {
    if (!target)
      throw new Error("ui.schedule.planUnavailable");
    try {
      deleteDutyOperation(target, ref.scope, ref.parentId, ref.dutyId, new Date());
    }
    catch (err) {
      throw dutyError(err);
    }
  }

  /** Add every role to every parent, skipping parents that already have the role. */
  function addDuties(scope: DutyScope, parentIds: string[], roleIds: string[], target = plan.value): Slot[] {
    if (!target)
      throw new Error("ui.schedule.planUnavailable");
    try {
      return addDutiesOperation(target, scope, parentIds, roleIds, new Date());
    }
    catch (err) {
      throw dutyError(err);
    }
  }

  // --- Domain Methods: Matches & Helpers ---

  function assignHelperTeam(matchId: string, teamId: string) {
    if (!plan.value || !plan.value.matches[matchId])
      return;

    setMatchHelperTeam(plan.value, matchId, teamId, new Date());
  }

  /** Assign, reassign, or clear any duty through the shared assignment rules (capability checked). */
  function assignDuty(ref: DutyRef, memberId: string | null, customHelperName?: string | null) {
    if (!plan.value)
      return;

    setDutyAssignment(plan.value, ref, { memberId, customHelperName }, new Date());
  }

  /** Return an assigned or completed duty to OPEN, clearing its assignee, guest name, and check-in. */
  function unassignDuty(ref: DutyRef) {
    if (!plan.value)
      return;

    unassignDutyOperation(plan.value, ref, new Date());
  }

  function assignMemberToSlot(
    matchId: string,
    slotId: string,
    memberId: string | null,
    customHelperName?: string | null,
  ) {
    if (!plan.value || !plan.value.matches[matchId])
      return;

    assignDuty({ scope: "match", parentId: matchId, dutyId: slotId }, memberId, customHelperName);
  }

  function claimSlot(matchId: string, slotId: string, memberId = selectedMemberId.value) {
    if (!plan.value)
      throw new Error("Plan is unavailable");
    const claimantId = memberId ?? "";
    claimDuty(plan.value, matchId, slotId, claimantId, new Date());
    selectedMemberId.value = claimantId;
  }

  function clearMatchSlots(matchId: string) {
    if (!plan.value || !plan.value.matches[matchId])
      return;

    const match = plan.value.matches[matchId];
    match.slots?.forEach((slot) => {
      slot.assignedMemberId = null;
      slot.customHelperName = null;
      slot.assignmentStatus = "OPEN";
      slot.checkedIn = false;
      slot.updatedAt = new Date();
    });
    const now = new Date();
    match.updatedAt = now;
    plan.value.lastUpdated = now;
  }

  function autoAssignMatchSlots(matchId: string, options?: AutoAssignOptions) {
    if (!plan.value || !plan.value.matches[matchId])
      return;

    return autoAssignMatchDuties(plan.value, matchId, options);
  }

  function toggleCheckIn(matchId: string, slotId: string, forceValue?: boolean) {
    if (!plan.value || !plan.value.matches[matchId])
      return;

    const match = plan.value.matches[matchId];
    const slot = match.slots?.find(s => s.id === slotId);
    if (!slot)
      return;

    slot.checkedIn = forceValue !== undefined ? forceValue : !slot.checkedIn;
    const now = new Date();
    slot.updatedAt = now;
    match.updatedAt = now;
    plan.value.lastUpdated = now;
  }

  /**
   * Extract key from URL fragment
   */
  function initFromUrl() {
    // Ensure this only runs in the browser
    if (!import.meta.client || !globalThis.location.hash)
      return;

    // Parse parameters from URL fragment (e.g., key=abc&plan=123)
    const hashParams = new URLSearchParams(globalThis.location.hash.substring(1));
    const keyFromUrl = hashParams.get("key");

    if (keyFromUrl) {
      key.value = keyFromUrl;
    }
  }

  return {
    plan,
    key,
    resumeState,
    selectedMemberId,
    isLoading,
    error,
    pendingUpdate,
    mergeConflicts,
    isDirty,
    isModifiable,
    teams,
    members,
    matches,
    gamedays,
    roles,
    locations,
    teamsList,
    membersList,
    gamedaysList,
    deleteBlockers,
    loadExamplePlan,
    loadPlan,
    watchPlan,
    stopWatching,
    reloadRemote,
    discardLocalEdits,
    retryLocal,
    savePlan,
    createNewPlan,
    createGameday,
    createMatch,
    updatePlanSetup,
    addTeam,
    updateTeam,
    deleteTeam,
    addMember,
    configureRoles,
    updateMember,
    deleteMember,
    assignHelperTeam,
    addDuty,
    updateDuty,
    deleteDuty,
    addDuties,
    assignDuty,
    unassignDuty,
    assignMemberToSlot,
    claimSlot,
    clearMatchSlots,
    autoAssignMatchSlots,
    toggleCheckIn,
    finalizePlan,
    initFromUrl,
  };
});
