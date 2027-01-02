<script setup lang="ts">
import type { Match, Slot } from "~/utils/plan-types";
import { usePlanStore } from "~/stores/plan";
import { getMatchConflicts } from "~/utils/conflict-detector";
import { proposeHelperTeamsForMatch } from "~/utils/helper-team-proposals";
import { isDutyOccupied } from "~/utils/plan-entities";

const props = defineProps<{
  match: Match;
  date: string;
  dutySlots: ReturnType<typeof useDutySlots>;
}>();

const emit = defineEmits<{
  assign: [slot: Slot];
  helperTeamChange: [matchId: string, teamId: string];
  autoStaff: [matchId: string];
  clearMatch: [matchId: string];
}>();

const planStore = usePlanStore();
const { t } = useI18n();

const slotConflicts = computed(() => {
  if (!planStore.plan)
    return {};
  return getMatchConflicts(planStore.plan, props.match);
});

const teamOptions = computed(() => {
  return [
    { label: "— No Helper Team —", value: "" },
    ...planStore.teamsList.map(team => ({ label: team.name, value: team.id })),
  ];
});

function getSuggestedHelperTeams() {
  return proposeHelperTeamsForMatch(props.match, Object.values(planStore.matches)).slice(0, 2);
}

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
  return planStore.roles.find(role => role.id === roleId);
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

function handleTeamChange(event: Event) {
  const target = event.target as HTMLSelectElement;
  emit("helperTeamChange", props.match.id, target.value);
}
</script>

<template>
  <div
    :data-match-id="match.id"
    class="bg-surface-container-low rounded-2xl border border-neutral-200 dark:border-neutral-800 overflow-hidden p-5 space-y-5"
  >
    <!-- Match Header & Helper Team Selector -->
    <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-neutral-200 dark:border-neutral-800">
      <div class="space-y-1">
        <div class="flex items-center gap-2 text-xs font-semibold text-on-surface-muted">
          <span v-if="date" class="flex items-center gap-1">
            <UIcon name="i-lucide-calendar" class="w-3.5 h-3.5 text-primary" />
            {{ formatDate(date) }}
          </span>
          <span>•</span>
          <span class="font-mono text-primary">{{ formatMatchTime(match.time) }}</span>
        </div>
        <div class="text-xl font-bold text-on-surface">
          <span>{{ planStore.teams[match.homeTeamId]?.name || match.homeTeamId }}</span>
          <span class="mx-2 text-on-surface-muted font-normal">{{ $t("ui.common.versus") }}</span>
          <span class="text-neutral-600 dark:text-neutral-300">{{ match.awayTeamName }}</span>
        </div>
      </div>

      <!-- Helper Team Dropdown & Auto-Staff Action -->
      <div class="flex flex-col sm:items-end gap-2">
        <div class="flex flex-wrap items-center gap-3">
          <div class="flex items-center gap-2">
            <span class="text-xs font-semibold text-on-surface-muted uppercase tracking-wider">{{ $t('ui.dutyTeam') }}</span>
            <select
              :value="match.helperTeamId || ''"
              :aria-label="$t('ui.dutyTeam')"
              class="text-xs font-semibold rounded-lg bg-surface-container-lowest border border-neutral-300 dark:border-neutral-700 px-3 py-1.5 text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
              @change="handleTeamChange"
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
              @click="dutySlots.openAdd('match', match.id)"
            >
              {{ $t("ui.duties.addDuty") }}
            </UButton>
            <UButton
              size="md"
              variant="soft"
              color="secondary"
              icon="i-lucide-wand-sparkles"
              class="text-secondary-text!"
              @click="emit('autoStaff', match.id)"
            >
              {{ $t("ui.assignments.autoStaff") }}
            </UButton>
            <UButton
              size="md"
              variant="ghost"
              color="neutral"
              icon="i-lucide-rotate-ccw"
              @click="emit('clearMatch', match.id)"
            >
              {{ $t("ui.assignments.reset") }}
            </UButton>
          </div>
        </div>

        <!-- Smart Helper Team Suggestions (Based on Gameday Proximity) -->
        <div
          v-if="!match.helperTeamId && getSuggestedHelperTeams().length > 0"
          class="flex flex-wrap items-center gap-1.5"
        >
          <span class="text-xs text-secondary-text font-bold uppercase flex items-center gap-1">
            <UIcon name="i-lucide-sparkles" class="w-3 h-3" />
            Suggested:
          </span>
          <UButton
            v-for="suggestedTeamId in getSuggestedHelperTeams()"
            :key="suggestedTeamId"
            size="md"
            variant="subtle"
            color="secondary"
            class="rounded-md text-xs py-0.5 px-2 text-secondary-text!"
            @click="emit('helperTeamChange', match.id, suggestedTeamId)"
          >
            + {{ planStore.teams[suggestedTeamId]?.name || suggestedTeamId }}
          </UButton>
        </div>
      </div>
    </div>

    <!-- Duty Slots Grid: each tile opens the assignment dialog; its footer edits or removes the duty itself -->
    <p v-if="!match.slots.length" class="text-sm text-on-surface-variant">
      {{ $t("ui.match.thisFixtureHasNoHelperDuties") }}
    </p>
    <ul v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
      <li
        v-for="slot in match.slots"
        :key="slot.id"
        class="rounded-md transition-colors"
        :class="slotConflicts[slot.id] ? 'bg-error/5' : isDutyOccupied(slot) ? '' : 'bg-amber-500/5'"
      >
        <div
          role="button"
          tabindex="0"
          aria-haspopup="dialog"
          class="p-3.5 flex flex-col justify-between gap-3 cursor-pointer transition-colors hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          @click="emit('assign', slot)"
          @keydown.enter.prevent="emit('assign', slot)"
          @keydown.space.prevent="emit('assign', slot)"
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
              v-if="slotConflicts[slot.id]"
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
                v-if="slotConflicts[slot.id]"
                class="flex items-center gap-1 text-xs text-error-text font-semibold"
              >
                <UIcon name="i-lucide-triangle-alert" class="w-3 h-3 shrink-0" />
                {{ slotConflicts[slot.id]?.message }}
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
            :parent-id="match.id"
            :role-name="getRoleName(slot.roleId)"
            :context="matchContext(match)"
            :occurrence="roleOccurrence(match.slots, slot)"
            @edit="dutySlots.openEdit($event)"
            @remove="dutySlots.remove($event)"
          />
        </div>
      </li>
    </ul>
  </div>
</template>
