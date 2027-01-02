<script setup lang="ts">
import type { ScheduleConflict } from "~/utils/conflict-detector";
import type { DutyRef, DutyScope } from "~/utils/helper-assignment";
import type { Gameday, Location, Match, SeasonPlan, Slot } from "~/utils/plan-types";
import { toRaw } from "vue";
import { useInitialMatchScroll } from "~/composables/use-initial-match-scroll";
import { usePlanStore } from "~/stores/plan";
import { checkMemberConflict, getMatchConflicts } from "~/utils/conflict-detector";
import { proposeHelperTeamsForMatch } from "~/utils/helper-team-proposals";
import { isDutyOccupied } from "~/utils/plan-entities";
import { createPlanLink } from "~/utils/plan-links";
import { scheduleDateKey, selectCurrentMatchDate } from "~/utils/schedule-scroll";

const route = useRoute();
const planStore = usePlanStore();
const toast = useToast();
const { t } = useI18n();

function getSuggestedHelperTeams(match: Match): string[] {
  return proposeHelperTeamsForMatch(match, Object.values(planStore.matches)).slice(0, 2);
}

// Per-match conflict map: matchId -> { slotId -> ScheduleConflict }
const matchConflicts = computed(() => {
  if (!planStore.plan)
    return {} as Record<string, Record<string, ScheduleConflict>>;
  const result: Record<string, Record<string, ScheduleConflict>> = {};
  for (const match of Object.values(planStore.matches)) {
    const conflicts = getMatchConflicts(planStore.plan, match);
    if (Object.keys(conflicts).length > 0)
      result[match.id] = conflicts;
  }
  return result;
});

const searchQuery = ref("");
const selectedGamedayDate = ref<string>("");
const onlyUnassigned = ref(false);

// Modal state
const isAssignmentModalOpen = ref(false);
const activeDuty = ref<DutyRef | null>(null);
const activeSlot = ref<Slot | null>(null);
const selectedMemberId = ref<string | null>(null);
const customHelperInput = ref("");
const memberListTab = ref<"team" | "all">("team");

const creatingGameday = ref(false);
const newGamedayDate = ref("");
const gamedayLocationId = ref("");
const gamedayOpeningTime = ref("");
const gamedayClosingTime = ref("");
const gamedayNotes = ref("");
const gamedayError = ref("");
const creatingMatchFor = ref<string | null>(null);
const matchTime = ref("");
const matchHomeTeamId = ref("");
const matchAwayTeamName = ref("");
const matchHelperTeamId = ref("");
const matchRoleIds = ref<string[]>([]);
const matchError = ref("");

function selectMember(memberId: string) {
  selectedMemberId.value = memberId;
  customHelperInput.value = "";
}

usePlanInit();

const handledDeepLinkKey = ref<string | null>(null);
function openDutyFromQuery() {
  const dutyId = typeof route.query.duty === "string" ? route.query.duty : "";
  const matchId = typeof route.query.match === "string" ? route.query.match : "";
  const gamedayId = typeof route.query.gameday === "string" ? route.query.gameday : "";
  const deepLinkKey = dutyId && (matchId || gamedayId) ? `${matchId}|${gamedayId}|${dutyId}` : null;
  if (handledDeepLinkKey.value === deepLinkKey)
    return;
  handledDeepLinkKey.value = null;
  if (!planStore.plan || !deepLinkKey)
    return;
  if (matchId) {
    const match = planStore.matches[matchId];
    const slot = match?.slots.find(candidate => candidate.id === dutyId);
    if (match && slot) {
      openAssignmentModal("match", match.id, slot);
      handledDeepLinkKey.value = deepLinkKey;
    }
    return;
  }
  const gameday = planStore.gamedays[gamedayId];
  const slot = gameday?.slots.find(candidate => candidate.id === dutyId);
  if (gameday && slot) {
    openAssignmentModal("gameday", gameday.id, slot);
    handledDeepLinkKey.value = deepLinkKey;
  }
}
watch(
  [() => planStore.plan, () => route.query.match, () => route.query.gameday, () => route.query.duty],
  openDutyFromQuery,
  { immediate: true },
);

const planLink = computed(() => {
  const pathname = `/plans/${String(route.params.planId)}`;
  return planStore.key ? createPlanLink(String(route.params.planId), planStore.key, pathname) : `${pathname}${route.hash}`;
});

// Formatters
function formatDate(dateStr: string) {
  try {
    const d = new Date(`${dateStr}T00:00:00`);
    return d.toLocaleDateString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
    });
  }
  catch {
    return dateStr;
  }
}

function formatMatchTime(timeVal: Date | string) {
  try {
    const d = new Date(timeVal);
    if (isNaN(d.getTime()))
      return String(timeVal);
    return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  }
  catch {
    return String(timeVal);
  }
}

function getRole(roleId: string) {
  return planStore.roles.find(r => r.id === roleId);
}

function getRoleName(roleId: string) {
  return getRole(roleId)?.name || roleId;
}

function getMemberName(slot: Slot) {
  if (slot.assignedMemberId && planStore.members[slot.assignedMemberId]) {
    return planStore.members[slot.assignedMemberId]?.name || null;
  }
  return slot.customHelperName || null;
}

function kickoffDateKey(match: Match) {
  return scheduleDateKey(match.time);
}

function hasOpenSlot(slots: Slot[]) {
  return slots.some(slot => !isDutyOccupied(slot));
}

// Matches list with gameday information
const matchesWithGameday = computed(() => {
  const result: Array<{ match: Match; gamedayDate: string }> = [];

  for (const gameday of planStore.gamedaysList) {
    for (const matchId of gameday.matchIds) {
      const match = planStore.matches[matchId];
      if (match) {
        result.push({ match, gamedayDate: gameday.date });
      }
    }
  }

  // Fallback for any orphan matches not assigned to a gameday
  for (const match of Object.values(planStore.matches)) {
    if (!result.some(r => r.match.id === match.id)) {
      result.push({ match, gamedayDate: kickoffDateKey(match) });
    }
  }

  return result.sort((a, b) =>
    a.gamedayDate.localeCompare(b.gamedayDate)
    || new Date(a.match.time).getTime() - new Date(b.match.time).getTime(),
  );
});

// Filtered matches
const filteredMatches = computed(() => {
  const query = searchQuery.value.trim().toLowerCase();
  const dateFilter = selectedGamedayDate.value;
  const unassignedOnly = onlyUnassigned.value;

  return matchesWithGameday.value.filter(({ match, gamedayDate }) => {
    if (dateFilter && gamedayDate !== dateFilter)
      return false;

    if (unassignedOnly && !hasOpenSlot(match.slots))
      return false;

    if (!query)
      return true;

    const home = planStore.teams[match.homeTeamId]?.name?.toLowerCase() || "";
    const away = match.awayTeamName.toLowerCase();
    const helperTeam = planStore.teams[match.helperTeamId || ""]?.name?.toLowerCase() || "";
    const dateLabel = formatDate(gamedayDate).toLowerCase();

    return home.includes(query) || away.includes(query) || helperTeam.includes(query) || gamedayDate.includes(query) || dateLabel.includes(query);
  });
});

const filteredGamedays = computed(() => {
  const query = searchQuery.value.trim().toLowerCase();
  const dateFilter = selectedGamedayDate.value;
  const unassignedOnly = onlyUnassigned.value;

  return planStore.gamedaysList
    .filter(gameday => !dateFilter || gameday.date === dateFilter)
    .filter(gameday => !unassignedOnly || hasOpenSlot(gameday.slots))
    .map(gameday => ({
      gameday,
      location: planStore.locations.find(location => location.id === gameday.locationId),
    }))
    .filter(({ gameday, location }) => {
      if (!query)
        return true;
      const searchable = [
        gameday.date,
        formatDate(gameday.date),
        location?.name ?? "",
        ...gameday.slots.flatMap(slot => [getRoleName(slot.roleId), getMemberName(slot) ?? ""]),
      ];
      return searchable.some(value => value.toLowerCase().includes(query));
    });
});

type AssignmentListEntry
  = | { kind: "gameday"; date: string; gameday: Gameday; location?: Location }
    | { kind: "match"; date: string; match: Match };

const filteredEntries = computed<AssignmentListEntry[]>(() => {
  const entries: AssignmentListEntry[] = [
    ...filteredGamedays.value.map(({ gameday, location }) => ({ kind: "gameday" as const, date: gameday.date, gameday, location })),
    ...filteredMatches.value.map(({ match, gamedayDate }) => ({ kind: "match" as const, date: gamedayDate, match })),
  ];
  return entries.sort((a, b) => {
    const byDate = a.date.localeCompare(b.date);
    if (byDate !== 0)
      return byDate;
    if (a.kind !== b.kind)
      return a.kind === "gameday" ? -1 : 1;
    if (a.kind === "match" && b.kind === "match")
      return new Date(a.match.time).getTime() - new Date(b.match.time).getTime();
    return 0;
  });
});

const entriesList = ref<HTMLElement | null>(null);
const scrollTargetDate = computed(() =>
  selectCurrentMatchDate(matchesWithGameday.value.map(entry => entry.gamedayDate)),
);

function findScrollTargetElement(date: string) {
  const entry = filteredEntries.value.find(candidate => candidate.date === date);
  if (!entry || !entriesList.value)
    return null;
  if (entry.kind === "gameday") {
    return [...entriesList.value.querySelectorAll("[data-gameday-id]")]
      .find(element => element.getAttribute("data-gameday-id") === entry.gameday.id) ?? null;
  }
  return [...entriesList.value.querySelectorAll("[data-match-id]")]
    .find(element => element.getAttribute("data-match-id") === entry.match.id) ?? null;
}

useInitialMatchScroll({
  ready: () => planStore.plan?.id === String(route.params.planId) && !planStore.isLoading,
  targetDate: () => scrollTargetDate.value,
  findElement: findScrollTargetElement,
});

// Dev-only, read-only prototype of bulk target selection (any ?bulkTargetPrototype= value shows it).
const showBulkTargetPrototype = computed(() => import.meta.dev && route.query.bulkTargetPrototype !== undefined);
const allMatchList = computed(() => matchesWithGameday.value.map(entry => entry.match));
const filteredMatchList = computed(() => filteredMatches.value.map(entry => entry.match));

// Team Select Options for Helper Team
const teamOptions = computed(() => {
  return [
    { label: "— No Helper Team —", value: "" },
    ...planStore.teamsList.map(t => ({ label: t.name, value: t.id })),
  ];
});

// Dates for filter dropdown
const gamedayDateOptions = computed(() => {
  const dates = new Set(planStore.gamedaysList.map(gd => gd.date));
  for (const { gamedayDate } of matchesWithGameday.value) {
    if (gamedayDate)
      dates.add(gamedayDate);
  }
  return [
    { label: "All Gamedays", value: "" },
    ...[...dates].sort().map(date => ({
      label: `${formatDate(date)} (${date})`,
      value: date,
    })),
  ];
});

// Duty management: the role picker only offers duties for the parent's scope.
const dutySlots = useDutySlots();
const matchRoles = computed(() => planStore.roles.filter(role => role.scope === "match"));
const hasOccupiedDuties = computed(() => matchesWithGameday.value.some(({ match }) => match.slots.some(isDutyOccupied)));
const setupLink = computed(() => {
  const pathname = `/plans/${String(route.params.planId)}/setup`;
  return planStore.key ? createPlanLink(String(route.params.planId), planStore.key, pathname) : `${pathname}${route.hash}`;
});
const organizerLink = computed(() => {
  const pathname = `/plans/${String(route.params.planId)}/organizer`;
  return planStore.key ? createPlanLink(String(route.params.planId), planStore.key, pathname) : `${pathname}${route.hash}`;
});

async function saveDraft(mutate: (draft: SeasonPlan) => void, errorRef: { value: string }): Promise<boolean> {
  if (!planStore.plan)
    return false;
  const draft = structuredClone(toRaw(planStore.plan));
  errorRef.value = "";
  try {
    mutate(draft);
    if (await planStore.savePlan(draft))
      return true;
    errorRef.value = t(planStore.error?.startsWith("ui.") ? planStore.error : "ui.schedule.saveFailed");
  }
  catch (error) {
    errorRef.value = t(error instanceof Error && error.message.startsWith("ui.") ? error.message : "ui.schedule.saveFailed");
  }
  return false;
}

function openGamedayForm() {
  if (creatingGameday.value)
    return;
  creatingGameday.value = true;
  newGamedayDate.value = "";
  gamedayLocationId.value = planStore.locations[0]?.id ?? "";
  gamedayOpeningTime.value = "";
  gamedayClosingTime.value = "";
  gamedayNotes.value = "";
  gamedayError.value = "";
}

function cancelGamedayForm() {
  creatingGameday.value = false;
  newGamedayDate.value = "";
  gamedayLocationId.value = "";
  gamedayOpeningTime.value = "";
  gamedayClosingTime.value = "";
  gamedayNotes.value = "";
  gamedayError.value = "";
}

async function saveGameday() {
  const saved = await saveDraft(
    draft => planStore.createGameday({
      date: newGamedayDate.value,
      locationId: gamedayLocationId.value,
      openingTime: gamedayOpeningTime.value,
      closingTime: gamedayClosingTime.value,
      notes: gamedayNotes.value,
    }, draft),
    gamedayError,
  );
  if (saved)
    cancelGamedayForm();
}

function openMatchForm(gamedayId: string) {
  creatingMatchFor.value = gamedayId;
  matchTime.value = "";
  matchHomeTeamId.value = planStore.teamsList[0]?.id ?? "";
  matchAwayTeamName.value = "";
  matchHelperTeamId.value = "";
  matchRoleIds.value = matchRoles.value.map(role => role.id);
  matchError.value = "";
}

function cancelMatchForm() {
  creatingMatchFor.value = null;
  matchTime.value = "";
  matchHomeTeamId.value = "";
  matchAwayTeamName.value = "";
  matchHelperTeamId.value = "";
  matchRoleIds.value = [];
  matchError.value = "";
}

async function saveMatch() {
  const gameday = creatingMatchFor.value ? planStore.gamedays[creatingMatchFor.value] : undefined;
  if (!gameday)
    return;
  if (matchTime.value.slice(0, 10) !== gameday.date) {
    matchError.value = t("ui.schedule.kickoffOutsideGameday");
    return;
  }
  const saved = await saveDraft(
    draft => planStore.createMatch({
      gamedayId: gameday.id,
      time: matchTime.value,
      homeTeamId: matchHomeTeamId.value,
      awayTeamName: matchAwayTeamName.value,
      helperTeamId: matchHelperTeamId.value || undefined,
      roleIds: matchRoleIds.value,
    }, draft),
    matchError,
  );
  if (saved)
    cancelMatchForm();
}
function dutyStatusLabel(slot: Slot) {
  if (!isDutyOccupied(slot))
    return t("ui.open");
  if (slot.assignmentStatus === "CANCELLED")
    return t("ui.cancelled");
  if (slot.assignmentStatus === "COMPLETED")
    return t("ui.completed");
  return t("ui.common.assigned");
}

function matchContext(match: Match) {
  return `${planStore.teams[match.homeTeamId]?.name || match.homeTeamId} ${t("ui.common.versus")} ${match.awayTeamName}`;
}

function roleOccurrence(slots: Slot[], slot: Slot) {
  const sameRole = slots.filter(candidate => candidate.roleId === slot.roleId);
  return {
    index: sameRole.findIndex(candidate => candidate.id === slot.id) + 1,
    total: sameRole.length,
  };
}

// Bulk add: targets are the listed matches (search and filters above) and every home match of the chosen teams.
const bulkRoleIds = ref<string[]>([]);
const bulkTeamIds = ref<string[]>([]);
const bulkListed = ref(false);
const homeMatchCounts = computed(() => {
  const counts = new Map<string, number>();
  for (const match of Object.values(planStore.matches))
    counts.set(match.homeTeamId, (counts.get(match.homeTeamId) ?? 0) + 1);
  return counts;
});
const bulkTeams = computed(() => planStore.teamsList.filter(team => homeMatchCounts.value.has(team.id)));
const bulkMatches = computed(() => {
  const listed = new Set(filteredMatches.value.map(({ match }) => match.id));
  const teams = new Set(bulkTeamIds.value);
  return Object.values(planStore.matches).filter(match => teams.has(match.homeTeamId) || (bulkListed.value && listed.has(match.id)));
});
const bulkHint = computed(() => {
  if (!bulkRoleIds.value.length)
    return t("ui.duties.bulkPickRole");
  if (!bulkMatches.value.length)
    return t("ui.duties.bulkPickTarget");
  return t("ui.duties.bulkSkipHint");
});
function addDutiesInBulk() {
  if (bulkRoleIds.value.length && bulkMatches.value.length)
    return dutySlots.addToMany("match", bulkMatches.value.map(match => match.id), bulkRoleIds.value);
}

// Modal helpers
function openAssignmentModal(scope: DutyScope, parentId: string, slot: Slot) {
  activeDuty.value = { scope, parentId, dutyId: slot.id };
  activeSlot.value = slot;
  selectedMemberId.value = slot.assignedMemberId || null;
  customHelperInput.value = slot.customHelperName || "";
  const match = scope === "match" ? planStore.matches[parentId] : undefined;
  memberListTab.value = match?.helperTeamId ? "team" : "all";
  isAssignmentModalOpen.value = true;
}

const activeMatch = computed(() => {
  if (activeDuty.value?.scope !== "match")
    return null;
  return planStore.matches[activeDuty.value.parentId] || null;
});

const activeGameday = computed(() => {
  if (activeDuty.value?.scope !== "gameday")
    return null;
  return planStore.gamedays[activeDuty.value.parentId] || null;
});

const candidateMembers = computed(() => {
  const helperTeamId = activeMatch.value?.helperTeamId;
  let list = planStore.membersList;

  if (memberListTab.value === "team" && helperTeamId) {
    list = list.filter(m => m.teamIds.includes(helperTeamId));
  }

  const role = activeSlot.value ? getRole(activeSlot.value.roleId) : null;
  const reqSkill = role?.requiredSkillId;

  // Sort: qualified first, then by name
  return [...list].sort((a, b) => {
    if (!reqSkill)
      return a.name.localeCompare(b.name);
    const aHas = a.skillIds.includes(reqSkill) ? 1 : 0;
    const bHas = b.skillIds.includes(reqSkill) ? 1 : 0;
    if (aHas !== bHas)
      return bHas - aHas;
    return a.name.localeCompare(b.name);
  });
});

// Conflict check for a specific member in the active modal context
function getMemberModalConflict(memberId: string) {
  if (!planStore.plan || !activeMatch.value)
    return null;
  return checkMemberConflict(planStore.plan, memberId, activeMatch.value, activeSlot.value?.id);
}
/**
 * Save the plan to the server and show a toast.
 * Silently skips if no key is set (example/read-only mode).
 */
async function autoSave(
  title = t("ui.saved"),
  description = t("ui.changesSynced"),
  color: "success" | "info" | "neutral" | "error" = "success",
) {
  if (!planStore.key) {
    // No encryption key → read-only / example mode, just show local feedback
    toast.add({ title, description, color });
    return;
  }
  if (!await planStore.savePlan()) {
    toast.add({ title: t("ui.saveFailed"), description: planStore.error?.startsWith("ui.") ? t(planStore.error) : planStore.error ?? t("ui.couldNotSavePlan"), color: "error" });
  }
  else {
    toast.add({ title, description, color });
  }
}

async function handleHelperTeamChange(matchId: string, teamId: string) {
  planStore.assignHelperTeam(matchId, teamId);
  await autoSave(t("ui.dutyTeamUpdated"));
}

async function confirmAssignment() {
  if (!activeDuty.value || !activeSlot.value)
    return;

  try {
    planStore.assignDuty(
      activeDuty.value,
      selectedMemberId.value,
      customHelperInput.value.trim() || null,
    );
  }
  catch (error) {
    toast.add({ title: t("ui.saveFailed"), description: (error as Error).message, color: "error" });
    return;
  }

  isAssignmentModalOpen.value = false;
  await autoSave(t("ui.slotUpdated"), t("ui.helperAssignmentUpdated"));
}

async function handleClearActiveSlot() {
  if (!activeDuty.value || !activeSlot.value)
    return;
  try {
    planStore.unassignDuty(activeDuty.value);
  }
  catch (error) {
    toast.add({ title: t("ui.saveFailed"), description: (error as Error).message, color: "error" });
    return;
  }
  isAssignmentModalOpen.value = false;
  await autoSave(t("ui.slotCleared"));
}

async function handleAutoStaff(matchId: string) {
  planStore.autoAssignMatchSlots(matchId);
  await autoSave(t("ui.autoStaffComplete"), t("ui.unassignedSlotsFilled"), "info");
}

async function handleClearMatch(matchId: string) {
  planStore.clearMatchSlots(matchId);
  await autoSave(t("ui.slotsCleared"), t("ui.allSlotsReset"), "neutral");
}

async function handleSavePlan() {
  if (!await planStore.savePlan()) {
    toast.add({
      title: t("ui.saveFailed"),
      description: planStore.error?.startsWith("ui.") ? t(planStore.error) : planStore.error ?? t("ui.couldNotSavePlan"),
      color: "error",
    });
  }
  else {
    toast.add({
      title: t("ui.planSaved"),
      description: t("ui.assignmentsSynced"),
      color: "success",
    });
  }
}
</script>

<template>
  <UContainer v-if="planStore.isLoading && (!planStore.plan || planStore.plan.id !== String(route.params.planId))" class="py-16 text-center">
    {{ $t("ui.schedule.loadingPlan") }}
  </UContainer>
  <UContainer v-else class="py-8 md:py-12 max-w-5xl space-y-8 pb-32">
    <!-- Header -->
    <div class="flex flex-col md:flex-row md:items-center justify-between gap-6 pb-6 border-b border-neutral-200 dark:border-neutral-800">
      <div class="space-y-1">
        <h1 class="text-3xl font-extrabold text-on-surface tracking-tight">
          {{ $t("ui.assignments.dutyAssignments") }}
        </h1>
        <p class="text-sm text-on-surface-muted">
          {{ $t("ui.assignments.assignResponsibleHelperTeamsAndDistributeIndividualDutiesAcrossMatches") }}
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2 sm:gap-3">
        <UButton
          :to="organizerLink"
          icon="i-lucide-arrow-left"
          variant="ghost"
          class="rounded-full"
        >
          {{ $t("ui.organizer.backToOrganizer") }}
        </UButton>
        <UButton
          :to="planLink"
          icon="i-lucide-calendar-days"
          variant="ghost"
          class="rounded-full"
        >
          {{ $t("ui.assignments.viewSchedule") }}
        </UButton>
        <UButton
          icon="i-lucide-save"
          color="primary"
          class="rounded-full"
          :loading="planStore.isLoading"
          @click="handleSavePlan"
        >
          {{ $t("ui.assignments.savePlan") }}
        </UButton>
      </div>
    </div>

    <!-- Fixture Creation -->
    <section aria-labelledby="assignments-fixtures-heading" class="space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 id="assignments-fixtures-heading" class="text-lg font-bold">
          {{ $t("ui.organizer.fixtures") }}
        </h2>
        <UButton size="sm" icon="i-lucide-calendar-plus" variant="outline" class="rounded-full" @click="openGamedayForm">
          {{ $t("ui.schedule.createGameday") }}
        </UButton>
      </div>
      <form v-if="creatingGameday" class="space-y-4 rounded-xl border p-4" @submit.prevent="saveGameday">
        <h3 class="text-base font-bold">
          {{ $t("ui.schedule.createGameday") }}
        </h3>
        <div class="grid gap-3 sm:grid-cols-2">
          <label class="space-y-1 text-sm font-medium">
            <span>{{ $t("ui.schedule.date") }}</span>
            <UInput v-model="newGamedayDate" type="date" required />
          </label>
          <label class="space-y-1 text-sm font-medium">
            <span>{{ $t("ui.schedule.location") }}</span>
            <select v-model="gamedayLocationId" required class="w-full rounded-lg border bg-transparent p-2.5 text-sm">
              <option value="" disabled>{{ $t("ui.schedule.selectLocation") }}</option>
              <option v-for="location in planStore.locations" :key="location.id" :value="location.id">{{ location.name }}</option>
            </select>
          </label>
          <label class="space-y-1 text-sm font-medium">
            <span>{{ $t("ui.schedule.openingTime") }}</span>
            <UInput v-model="gamedayOpeningTime" type="time" />
          </label>
          <label class="space-y-1 text-sm font-medium">
            <span>{{ $t("ui.schedule.closingTime") }}</span>
            <UInput v-model="gamedayClosingTime" type="time" />
          </label>
        </div>
        <label class="block space-y-1 text-sm font-medium">
          <span>{{ $t("ui.schedule.notes") }}</span>
          <UTextarea v-model="gamedayNotes" class="w-full" />
        </label>
        <p v-if="!planStore.locations.length" class="text-sm text-on-surface-variant">
          {{ $t("ui.schedule.addLocationFirst") }}
          <NuxtLink :to="setupLink" class="underline">
            {{ $t("ui.planSetup.planSetup") }}
          </NuxtLink>
        </p>
        <p v-if="gamedayError" role="alert" class="text-sm text-error">
          {{ gamedayError }}
        </p>
        <div class="flex gap-2">
          <UButton type="submit" :loading="planStore.isLoading">
            {{ $t("ui.schedule.createGameday") }}
          </UButton>
          <UButton type="button" variant="outline" :disabled="planStore.isLoading" @click="cancelGamedayForm">
            {{ $t("ui.common.cancel") }}
          </UButton>
        </div>
      </form>
      <p v-if="!planStore.gamedaysList.length && !creatingGameday" class="text-sm text-on-surface-muted">
        {{ $t("ui.organizer.noGamedays") }}
      </p>
      <div v-for="gameday in planStore.gamedaysList" :key="gameday.id" class="space-y-2 rounded-xl border border-neutral-200 p-3 dark:border-neutral-800">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="text-sm font-semibold">
            {{ gameday.date }}
          </div>
          <UButton size="sm" variant="outline" icon="i-lucide-plus" @click="openMatchForm(gameday.id)">
            {{ $t("ui.schedule.createMatch") }}
          </UButton>
        </div>
        <form v-if="creatingMatchFor === gameday.id" class="space-y-4 rounded-xl border p-4" @submit.prevent="saveMatch">
          <h3 class="text-base font-bold">
            {{ $t("ui.schedule.createMatch") }}
          </h3>
          <div class="grid gap-3 sm:grid-cols-3">
            <label class="space-y-1 text-sm font-medium">
              <span>{{ $t("ui.schedule.kickoff") }}</span>
              <UInput
                v-model="matchTime"
                type="datetime-local"
                :min="`${gameday.date}T00:00`"
                :max="`${gameday.date}T23:59`"
                required
              />
            </label>
            <label class="space-y-1 text-sm font-medium">
              <span>{{ $t("ui.schedule.homeTeam") }}</span>
              <select v-model="matchHomeTeamId" required class="w-full rounded-lg border bg-transparent p-2.5 text-sm">
                <option value="" disabled>{{ $t("ui.schedule.selectHomeTeam") }}</option>
                <option v-for="team in planStore.teamsList" :key="team.id" :value="team.id">{{ team.name }}</option>
              </select>
            </label>
            <label class="space-y-1 text-sm font-medium">
              <span>{{ $t("ui.schedule.awayTeam") }}</span>
              <UInput v-model="matchAwayTeamName" required />
            </label>
            <label class="space-y-1 text-sm font-medium">
              <span>{{ $t("ui.schedule.helperTeam") }}</span>
              <select v-model="matchHelperTeamId" class="w-full rounded-lg border bg-transparent p-2.5 text-sm">
                <option value="">{{ $t("ui.schedule.noHelperTeam") }}</option>
                <option v-for="team in planStore.teamsList" :key="team.id" :value="team.id">{{ team.name }}</option>
              </select>
            </label>
          </div>
          <p v-if="!planStore.teamsList.length" class="text-sm text-on-surface-variant">
            {{ $t("ui.schedule.addTeamFirst") }}
            <NuxtLink :to="setupLink" class="underline">
              {{ $t("ui.planSetup.planSetup") }}
            </NuxtLink>
          </p>
          <fieldset class="space-y-2">
            <legend class="text-sm font-semibold">
              {{ $t("ui.schedule.defaultMatchDuties") }}
            </legend>
            <p v-if="!matchRoles.length" class="text-sm text-on-surface-variant">
              {{ $t("ui.schedule.noMatchDutyRoles") }}
            </p>
            <label v-for="role in matchRoles" :key="role.id" class="flex items-center gap-2 text-sm">
              <input v-model="matchRoleIds" type="checkbox" :value="role.id" class="accent-primary">
              <span>{{ role.name }}</span>
              <span v-if="role.requiredSkillId" class="text-xs text-on-surface-variant">
                {{ $t("ui.schedule.capabilityRequired", { capability: role.requiredSkillId }) }}
              </span>
            </label>
          </fieldset>
          <p v-if="matchError" role="alert" class="text-sm text-error">
            {{ matchError }}
          </p>
          <div class="flex gap-2">
            <UButton type="submit" :loading="planStore.isLoading">
              {{ $t("ui.schedule.createMatch") }}
            </UButton>
            <UButton type="button" variant="outline" :disabled="planStore.isLoading" @click="cancelMatchForm">
              {{ $t("ui.common.cancel") }}
            </UButton>
          </div>
        </form>
      </div>
    </section>

    <!-- Filters Bar -->
    <div class="p-4 rounded-2xl bg-surface-container-low border border-neutral-200 dark:border-neutral-800 space-y-4">
      <div class="grid grid-cols-1 sm:grid-cols-12 gap-4">
        <div class="sm:col-span-5">
          <UInput
            v-model="searchQuery"
            icon="i-lucide-search"
            :placeholder="$t('ui.searchTeamMatch')"
            size="md"
            class="w-full"
            clearable
          />
        </div>

        <div class="sm:col-span-4">
          <select
            v-model="selectedGamedayDate"
            :aria-label="$t('ui.assignments.filterByGameday')"
            class="w-full text-xs font-semibold rounded-lg bg-surface-container-lowest border border-neutral-300 dark:border-neutral-700 px-3 py-2 text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
          >
            <option v-for="opt in gamedayDateOptions" :key="opt.value" :value="opt.value">
              {{ opt.label }}
            </option>
          </select>
        </div>

        <div class="sm:col-span-3 flex items-center justify-between sm:justify-end gap-4">
          <div class="flex items-center gap-2">
            <USwitch
              id="filter-unassigned"
              v-model="onlyUnassigned"
            />
            <label for="filter-unassigned" class="text-xs font-medium cursor-pointer">{{ $t("ui.assignments.unassigned") }}</label>
          </div>

          <span class="text-xs text-on-surface-muted">
            {{ filteredMatches.length }} matches
          </span>
        </div>
      </div>
    </div>

    <BulkTargetPrototype
      v-if="showBulkTargetPrototype"
      :all-matches="allMatchList"
      :filtered-matches="filteredMatchList"
      :teams="planStore.teamsList"
      :roles="matchRoles"
      :search-query="searchQuery"
      :gameday-date="selectedGamedayDate"
      :only-unassigned="onlyUnassigned"
    />

    <p v-if="!matchRoles.length" class="text-sm text-on-surface-variant">
      {{ $t("ui.duties.noMatchRoles") }}
      <NuxtLink :to="setupLink" class="underline">
        {{ $t("ui.editPlan") }}
      </NuxtLink>
    </p>
    <p v-else-if="hasOccupiedDuties" class="text-xs text-on-surface-muted">
      {{ $t("ui.duties.occupied") }}
    </p>

    <!-- Bulk Duty Creation -->
    <details class="rounded-2xl border border-neutral-200 bg-surface-container-low p-4 dark:border-neutral-800">
      <summary class="cursor-pointer text-sm font-semibold">
        {{ $t("ui.duties.bulkTitle") }}
      </summary>
      <form class="mt-4 space-y-4" @submit.prevent="addDutiesInBulk">
        <fieldset class="space-y-2">
          <legend class="text-sm font-semibold">
            {{ $t("ui.duties.bulkDuties") }}
          </legend>
          <label v-for="role in matchRoles" :key="role.id" class="flex items-center gap-2 text-sm">
            <input v-model="bulkRoleIds" type="checkbox" :value="role.id" class="accent-primary">
            <span>{{ role.name }}</span>
          </label>
        </fieldset>
        <fieldset class="space-y-2">
          <legend class="text-sm font-semibold">
            {{ $t("ui.duties.bulkTargets") }}
          </legend>
          <label class="flex items-center gap-2 text-sm">
            <input v-model="bulkListed" type="checkbox" class="accent-primary">
            <span>{{ $t("ui.duties.bulkListed", { count: filteredMatches.length }) }}</span>
          </label>
          <label v-for="team in bulkTeams" :key="team.id" class="flex items-center gap-2 text-sm">
            <input v-model="bulkTeamIds" type="checkbox" :value="team.id" class="accent-primary">
            <span>{{ $t("ui.duties.bulkTeam", { team: team.name, count: homeMatchCounts.get(team.id) }) }}</span>
          </label>
        </fieldset>
        <p class="text-sm text-on-surface-variant">
          {{ bulkHint }}
        </p>
        <UButton type="submit" :disabled="!bulkRoleIds.length || !bulkMatches.length">
          {{ $t("ui.duties.addDuties") }}
        </UButton>
      </form>
    </details>

    <!-- Combined assignments list: day-level gameday duties precede that day's matches -->
    <div v-if="filteredEntries.length > 0" ref="entriesList" class="space-y-6">
      <template v-for="entry in filteredEntries" :key="entry.kind === 'gameday' ? `gameday-${entry.gameday.id}` : `match-${entry.match.id}`">
        <!-- Gameday Duties: assignment and clearing use the same dialog as match duties -->
        <div
          v-if="entry.kind === 'gameday'"
          :data-gameday-id="entry.gameday.id"
          class="bg-surface-container-low rounded-2xl border border-neutral-200 dark:border-neutral-800 p-5 space-y-4"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2 text-sm font-semibold text-on-surface">
              <UIcon name="i-lucide-calendar" class="w-4 h-4 text-primary" />
              <span>{{ formatDate(entry.gameday.date) }}</span>
              <span class="font-mono text-xs text-primary">{{ entry.gameday.date }}</span>
              <UBadge color="primary" variant="subtle" size="sm">
                {{ $t("ui.duties.gamedayDuties") }}
              </UBadge>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <span v-if="entry.location" class="text-xs text-on-surface-muted">{{ entry.location.name }}</span>
              <UButton
                size="md"
                variant="ghost"
                color="neutral"
                icon="i-lucide-plus"
                @click="dutySlots.openAdd('gameday', entry.gameday.id)"
              >
                {{ $t("ui.duties.addGamedayDuty") }}
              </UButton>
            </div>
          </div>
          <p v-if="!entry.gameday.slots.length" class="text-sm text-on-surface-variant">
            {{ $t("ui.duties.noGamedayDuties") }}
          </p>
          <ul v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <li
              v-for="slot in entry.gameday.slots"
              :key="slot.id"
              :data-slot-id="slot.id"
              class="rounded-md transition-colors"
              :class="isDutyOccupied(slot) ? '' : 'bg-amber-500/5'"
            >
              <div
                role="button"
                tabindex="0"
                aria-haspopup="dialog"
                class="p-3.5 flex flex-col justify-between gap-3 cursor-pointer transition-colors hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                @click="openAssignmentModal('gameday', entry.gameday.id, slot)"
                @keydown.enter.prevent="openAssignmentModal('gameday', entry.gameday.id, slot)"
                @keydown.space.prevent="openAssignmentModal('gameday', entry.gameday.id, slot)"
              >
                <div class="flex items-start justify-between gap-2">
                  <div class="space-y-0.5">
                    <span class="text-xs font-bold text-on-surface-muted uppercase tracking-wider block">
                      {{ getRoleName(slot.roleId) }}
                    </span>
                    <span
                      v-if="getRole(slot.roleId)?.requiredSkillId"
                      class="text-xs text-warning-text flex items-center gap-0.5 font-medium"
                    >
                      <UIcon name="i-lucide-award" class="w-3 h-3" />
                      {{ $t("ui.schedule.capabilityRequired", { capability: getRole(slot.roleId)?.requiredSkillId }) }}
                    </span>
                  </div>
                  <UIcon name="i-lucide-user-round-pen" class="w-3.5 h-3.5 text-on-surface-muted shrink-0" />
                </div>
                <div class="pt-1">
                  <div v-if="getMemberName(slot)" class="flex items-center gap-2">
                    <div class="w-6 h-6 rounded-full bg-primary/10 text-primary text-xs font-bold flex items-center justify-center shrink-0">
                      {{ getMemberName(slot)?.substring(0, 1) }}
                    </div>
                    <span class="text-sm font-semibold text-on-surface truncate">
                      {{ getMemberName(slot) }}
                    </span>
                  </div>
                  <div v-else-if="!isDutyOccupied(slot)" class="text-xs text-amber-700 dark:text-amber-400 font-medium flex items-center gap-1.5">
                    <UIcon name="i-lucide-user-plus" class="w-4 h-4" />
                    <span>{{ $t('ui.assignVolunteer') }}</span>
                  </div>
                  <p v-else class="text-xs text-on-surface-muted">
                    {{ dutyStatusLabel(slot) }}
                  </p>
                </div>
              </div>
              <div class="flex items-center justify-between gap-1 border-t border-neutral-200 px-1 py-1 dark:border-neutral-800">
                <UBadge size="md" :color="isDutyOccupied(slot) ? 'success' : 'warning'" variant="subtle">
                  {{ dutyStatusLabel(slot) }}
                </UBadge>
                <DutySlotActions
                  :duty="slot"
                  scope="gameday"
                  :parent-id="entry.gameday.id"
                  :role-name="getRoleName(slot.roleId)"
                  :context="$t('ui.duties.gamedayContext', { date: entry.gameday.date })"
                  :occurrence="roleOccurrence(entry.gameday.slots, slot)"
                  @edit="dutySlots.openEdit($event)"
                  @remove="dutySlots.remove($event)"
                />
              </div>
            </li>
          </ul>
        </div>

        <div
          v-else
          :data-match-id="entry.match.id"
          class="bg-surface-container-low rounded-2xl border border-neutral-200 dark:border-neutral-800 overflow-hidden p-5 space-y-5"
        >
          <!-- Match Header & Helper Team Selector -->
          <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-neutral-200 dark:border-neutral-800">
            <div class="space-y-1">
              <div class="flex items-center gap-2 text-xs font-semibold text-on-surface-muted">
                <span v-if="entry.date" class="flex items-center gap-1">
                  <UIcon name="i-lucide-calendar" class="w-3.5 h-3.5 text-primary" />
                  {{ formatDate(entry.date) }}
                </span>
                <span>•</span>
                <span class="font-mono text-primary">{{ formatMatchTime(entry.match.time) }}</span>
              </div>
              <div class="text-xl font-bold text-on-surface">
                <span>{{ planStore.teams[entry.match.homeTeamId]?.name || entry.match.homeTeamId }}</span>
                <span class="mx-2 text-on-surface-muted font-normal">{{ $t("ui.common.versus") }}</span>
                <span class="text-neutral-600 dark:text-neutral-300">{{ entry.match.awayTeamName }}</span>
              </div>
            </div>

            <!-- Helper Team Dropdown & Auto-Staff Action -->
            <div class="flex flex-col sm:items-end gap-2">
              <div class="flex flex-wrap items-center gap-3">
                <div class="flex items-center gap-2">
                  <span class="text-xs font-semibold text-on-surface-muted uppercase tracking-wider">{{ $t('ui.dutyTeam') }}</span>
                  <select
                    :value="entry.match.helperTeamId || ''"
                    :aria-label="$t('ui.dutyTeam')"
                    class="text-xs font-semibold rounded-lg bg-surface-container-lowest border border-neutral-300 dark:border-neutral-700 px-3 py-1.5 text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
                    @change="(e: any) => handleHelperTeamChange(entry.match.id, e.target.value)"
                  >
                    <option v-for="opt in teamOptions" :key="opt.value" :value="opt.value">
                      {{ opt.label }}
                    </option>
                  </select>
                </div>

                <div class="flex items-center gap-1.5">
                  <UButton
                    size="md"
                    variant="ghost"
                    color="neutral"
                    icon="i-lucide-plus"
                    @click="dutySlots.openAdd('match', entry.match.id)"
                  >
                    {{ $t("ui.duties.addDuty") }}
                  </UButton>
                  <UButton
                    size="md"
                    variant="soft"
                    color="secondary"
                    icon="i-lucide-wand-sparkles"
                    class="text-secondary-text!"
                    @click="handleAutoStaff(entry.match.id)"
                  >
                    {{ $t("ui.assignments.autoStaff") }}
                  </UButton>
                  <UButton
                    size="md"
                    variant="ghost"
                    color="neutral"
                    icon="i-lucide-rotate-ccw"
                    @click="handleClearMatch(entry.match.id)"
                  >
                    {{ $t("ui.assignments.reset") }}
                  </UButton>
                </div>
              </div>

              <!-- Smart Helper Team Suggestions (Based on Gameday Proximity) -->
              <div
                v-if="!entry.match.helperTeamId && getSuggestedHelperTeams(entry.match).length > 0"
                class="flex flex-wrap items-center gap-1.5"
              >
                <span class="text-xs text-secondary-text font-bold uppercase flex items-center gap-1">
                  <UIcon name="i-lucide-sparkles" class="w-3 h-3" />
                  Suggested:
                </span>
                <UButton
                  v-for="suggestedTeamId in getSuggestedHelperTeams(entry.match)"
                  :key="suggestedTeamId"
                  size="md"
                  variant="subtle"
                  color="secondary"
                  class="rounded-md text-xs py-0.5 px-2 text-secondary-text!"
                  @click="handleHelperTeamChange(entry.match.id, suggestedTeamId)"
                >
                  + {{ planStore.teams[suggestedTeamId]?.name || suggestedTeamId }}
                </UButton>
              </div>
            </div>
          </div>

          <!-- Duty Slots Grid: each tile opens the assignment dialog; its footer edits or removes the duty itself -->
          <p v-if="!entry.match.slots.length" class="text-sm text-on-surface-variant">
            {{ $t("ui.match.thisFixtureHasNoHelperDuties") }}
          </p>
          <ul v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <li
              v-for="slot in entry.match.slots"
              :key="slot.id"
              class="rounded-md transition-colors"
              :class="matchConflicts[entry.match.id]?.[slot.id] ? 'bg-error/5' : isDutyOccupied(slot) ? '' : 'bg-amber-500/5'"
            >
              <div
                role="button"
                tabindex="0"
                aria-haspopup="dialog"
                class="p-3.5 flex flex-col justify-between gap-3 cursor-pointer transition-colors hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                @click="openAssignmentModal('match', entry.match.id, slot)"
                @keydown.enter.prevent="openAssignmentModal('match', entry.match.id, slot)"
                @keydown.space.prevent="openAssignmentModal('match', entry.match.id, slot)"
              >
                <!-- Slot Role Header -->
                <div class="flex items-start justify-between gap-2">
                  <div class="space-y-0.5">
                    <span class="text-xs font-bold text-on-surface-muted uppercase tracking-wider block">
                      {{ getRoleName(slot.roleId) }}
                    </span>
                    <span
                      v-if="getRole(slot.roleId)?.requiredSkillId"
                      class="text-xs text-warning-text flex items-center gap-0.5 font-medium"
                    >
                      <UIcon name="i-lucide-award" class="w-3 h-3" />
                      {{ $t("ui.schedule.capabilityRequired", { capability: getRole(slot.roleId)?.requiredSkillId }) }}
                    </span>
                  </div>
                  <!-- Conflict icon or assignment icon -->
                  <UIcon
                    v-if="matchConflicts[entry.match.id]?.[slot.id]"
                    name="i-lucide-triangle-alert"
                    class="w-4 h-4 text-error-text shrink-0"
                  />
                  <UIcon
                    v-else
                    name="i-lucide-user-round-pen"
                    class="w-3.5 h-3.5 text-on-surface-muted shrink-0"
                  />
                </div>

                <!-- Slot Assigned Person -->
                <div class="pt-1">
                  <div v-if="getMemberName(slot)" class="flex flex-col gap-1">
                    <div class="flex items-center gap-2">
                      <div class="w-6 h-6 rounded-full bg-primary/10 text-primary text-xs font-bold flex items-center justify-center shrink-0">
                        {{ getMemberName(slot)?.substring(0, 1) }}
                      </div>
                      <span class="text-sm font-semibold text-on-surface truncate">
                        {{ getMemberName(slot) }}
                      </span>
                    </div>
                    <!-- Conflict warning message -->
                    <div
                      v-if="matchConflicts[entry.match.id]?.[slot.id]"
                      class="flex items-center gap-1 text-xs text-error-text font-semibold"
                    >
                      <UIcon name="i-lucide-triangle-alert" class="w-3 h-3 shrink-0" />
                      {{ matchConflicts[entry.match.id]?.[slot.id]?.message }}
                    </div>
                  </div>
                  <div v-else-if="!isDutyOccupied(slot)" class="text-xs text-amber-700 dark:text-amber-400 font-medium flex items-center gap-1.5">
                    <UIcon name="i-lucide-user-plus" class="w-4 h-4" />
                    <span>{{ $t('ui.assignVolunteer') }}</span>
                  </div>
                  <p v-else class="text-xs text-on-surface-muted">
                    {{ dutyStatusLabel(slot) }}
                  </p>
                </div>
              </div>
              <div class="flex items-center justify-between gap-1 border-t border-neutral-200 px-1 py-1 dark:border-neutral-800">
                <UBadge size="md" :color="isDutyOccupied(slot) ? 'success' : 'warning'" variant="subtle">
                  {{ dutyStatusLabel(slot) }}
                </UBadge>
                <DutySlotActions
                  :duty="slot"
                  scope="match"
                  :parent-id="entry.match.id"
                  :role-name="getRoleName(slot.roleId)"
                  :context="matchContext(entry.match)"
                  :occurrence="roleOccurrence(entry.match.slots, slot)"
                  @edit="dutySlots.openEdit($event)"
                  @remove="dutySlots.remove($event)"
                />
              </div>
            </li>
          </ul>
        </div>
      </template>
    </div>

    <!-- Empty State -->
    <div v-else class="text-center py-16 p-8 rounded-2xl border border-dashed border-neutral-300 dark:border-neutral-700">
      <UIcon name="i-lucide-search-x" class="w-12 h-12 mx-auto text-on-surface-muted mb-3" />
      <h2 class="text-lg font-bold text-on-surface">
        {{ $t("ui.assignments.noMatchesMatchTheFilters") }}
      </h2>
      <p class="text-sm text-on-surface-muted mt-1">
        {{ $t("ui.assignments.tryAdjustingYourSearchCriteriaOrToggleOffUnassignedFilters") }}
      </p>
      <UButton
        class="mt-4"
        variant="ghost"
        color="primary"
        @click="searchQuery = ''; selectedGamedayDate = ''; onlyUnassigned = false"
      >
        {{ $t("ui.common.clearFilters") }}
      </UButton>
    </div>

    <!-- Floating Bottom Save Bar -->
    <div class="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 bg-surface-container-high shadow-2xl border border-neutral-200 dark:border-neutral-700 rounded-full px-6 py-3 flex items-center gap-4 max-w-lg w-full">
      <div class="grow text-xs text-on-surface font-medium truncate">
        <span class="font-bold">{{ $t('ui.plan') }}</span> {{ planStore.plan?.club.name || 'Helper Plan' }}
      </div>
      <UButton
        size="sm"
        color="primary"
        icon="i-lucide-save"
        class="rounded-full shrink-0"
        :loading="planStore.isLoading"
        @click="handleSavePlan"
      >
        {{ $t("ui.common.saveChanges") }}
      </UButton>
    </div>

    <!-- Slot Assignment Modal -->
    <UModal v-model:open="isAssignmentModalOpen" :title="$t('ui.assignHelper')">
      <template #body>
        <div v-if="activeSlot && activeDuty" class="space-y-6">
          <!-- Role Details Header -->
          <div class="p-3.5 rounded-xl bg-surface-container border border-neutral-200 dark:border-neutral-800 space-y-1">
            <div class="text-xs font-semibold text-on-surface-muted uppercase tracking-wider">
              {{ $t("ui.assignments.selectedDuty") }}
            </div>
            <div class="text-base font-bold text-on-surface">
              {{ getRoleName(activeSlot.roleId) }}
            </div>
            <div v-if="activeGameday" class="text-xs text-on-surface-muted">
              {{ $t("ui.gamedayDuty", { date: activeGameday.date }) }}
            </div>
            <div v-if="getRole(activeSlot.roleId)?.requiredSkillId" class="text-xs text-warning-text flex items-center gap-1 font-medium">
              <UIcon name="i-lucide-award" class="w-4 h-4" />
              {{ $t("ui.duties.requiresLicense", { capability: getRole(activeSlot.roleId)?.requiredSkillId }) }}
            </div>
          </div>

          <!-- Tab Selection: Helper Team vs All Club Members (only when a helper team is responsible) -->
          <div v-if="activeMatch?.helperTeamId" class="flex rounded-lg bg-surface-container p-1 text-xs font-semibold">
            <button
              type="button"
              :aria-pressed="memberListTab === 'team'"
              class="flex-1 py-1.5 rounded-md transition-colors"
              :class="memberListTab === 'team' ? 'bg-surface text-primary shadow-xs' : 'text-on-surface-muted hover:text-on-surface'"
              @click="memberListTab = 'team'"
            >
              Assigned Team Roster ({{ planStore.teams[activeMatch.helperTeamId]?.name || 'No Team' }})
            </button>
            <button
              type="button"
              :aria-pressed="memberListTab === 'all'"
              class="flex-1 py-1.5 rounded-md transition-colors"
              :class="memberListTab === 'all' ? 'bg-surface text-primary shadow-xs' : 'text-on-surface-muted hover:text-on-surface'"
              @click="memberListTab = 'all'"
            >
              {{ $t("ui.assignments.allClubMembers") }}
            </button>
          </div>

          <!-- Members List Picker -->
          <div class="space-y-2">
            <p id="member-picker-label" class="block text-xs font-bold text-on-surface-muted uppercase tracking-wider">
              {{ $t('ui.selectMember') }}
            </p>
            <div role="group" aria-labelledby="member-picker-label" class="max-h-56 overflow-y-auto divide-y divide-neutral-100 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded-xl p-1">
              <div
                v-for="member in candidateMembers"
                :key="member.id"
                role="button"
                tabindex="0"
                :aria-pressed="selectedMemberId === member.id"
                class="p-2.5 rounded-lg flex items-center justify-between cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                :class="[
                  selectedMemberId === member.id
                    ? 'bg-primary/10 text-primary font-bold'
                    : 'hover:bg-neutral-100 dark:hover:bg-neutral-800/60',
                ]"
                @click="selectMember(member.id)"
                @keydown.enter.prevent="selectMember(member.id)"
                @keydown.space.prevent="selectMember(member.id)"
              >
                <div class="flex flex-col gap-0.5 min-w-0">
                  <div class="flex items-center gap-2">
                    <div class="w-6 h-6 rounded-full bg-neutral-200 dark:bg-neutral-700 text-xs flex items-center justify-center font-bold shrink-0">
                      {{ member.name.substring(0, 1) }}
                    </div>
                    <span class="text-sm truncate">{{ member.name }}</span>
                  </div>
                  <!-- Conflict warning in picker -->
                  <div
                    v-if="getMemberModalConflict(member.id)"
                    class="flex items-center gap-1 pl-8 text-xs text-error-text font-semibold"
                  >
                    <UIcon name="i-lucide-triangle-alert" class="w-3 h-3 shrink-0" />
                    {{ getMemberModalConflict(member.id)?.message }}
                  </div>
                </div>

                <!-- License Badges -->
                <div class="flex gap-1 shrink-0">
                  <UBadge
                    v-if="member.skillIds.includes('referee')"
                    size="md"
                    color="success"
                    variant="subtle"
                  >
                    {{ $t("ui.assignments.ref") }}
                  </UBadge>
                  <UBadge
                    v-if="member.skillIds.includes('esb')"
                    size="md"
                    color="info"
                    variant="subtle"
                  >
                    {{ $t("ui.assignments.esb") }}
                  </UBadge>
                </div>
              </div>

              <div v-if="candidateMembers.length === 0" class="p-4 text-center text-xs text-on-surface-muted">
                {{ $t("ui.assignments.noMembersFoundInThisRoster") }}
              </div>
            </div>
          </div>

          <!-- Custom Non-Member Helper Input -->
          <div class="space-y-2 pt-2 border-t border-neutral-200 dark:border-neutral-800">
            <UFormField :label="$t('ui.customGuest')" :description="$t('ui.customGuestHint')">
              <UInput
                v-model="customHelperInput"
                :placeholder="$t('ui.customGuestExample')"
                class="w-full"
                @input="selectedMemberId = null"
              />
            </UFormField>
          </div>
        </div>
      </template>

      <template #footer>
        <div class="flex items-center justify-between w-full">
          <UButton
            variant="ghost"
            color="error"
            size="sm"
            :disabled="!activeSlot?.assignedMemberId && !activeSlot?.customHelperName"
            @click="handleClearActiveSlot"
          >
            {{ $t("ui.match.clearSlot") }}
          </UButton>

          <div class="flex gap-2">
            <UButton
              variant="outline"
              color="neutral"
              size="sm"
              @click="isAssignmentModalOpen = false"
            >
              {{ $t("ui.common.cancel") }}
            </UButton>
            <UButton
              size="sm"
              color="primary"
              :disabled="!selectedMemberId && !customHelperInput.trim()"
              @click="confirmAssignment"
            >
              {{ $t("ui.match.confirmAssignment") }}
            </UButton>
          </div>
        </div>
      </template>
    </UModal>

    <DutyRoleModal
      :open="dutySlots.draft.value !== null"
      :title="dutySlots.title.value"
      :scope="dutySlots.draft.value?.scope ?? 'match'"
      :roles="dutySlots.draftRoles.value"
      :role-id="dutySlots.roleId.value"
      :error="dutySlots.error.value"
      @update:open="open => !open && dutySlots.close()"
      @update:role-id="dutySlots.roleId.value = $event"
      @submit="dutySlots.saveDraft"
    />
  </UContainer>
</template>
