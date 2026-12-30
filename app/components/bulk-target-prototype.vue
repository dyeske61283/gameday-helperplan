<script setup lang="ts">
import type { Match, Role, Team } from "~/utils/plan-types";

// Throwaway dev-only prototype of the negotiated bulk target UX: a team
// multi-select with an "only home matches" toggle, narrowed by the shared
// search/gameday/unassigned filters. Read-only: it only reads props and keeps
// its own in-memory preview state — no store mutations, no saves.
const props = defineProps<{
  allMatches: Match[];
  filteredMatches: Match[];
  teams: Team[];
  roles: Role[];
  searchQuery: string;
  gamedayDate: string;
  onlyUnassigned: boolean;
}>();

const PREVIEW_LIMIT = 12;

const { t } = useI18n();

// In-memory demo selections only.
const selectedTeamIds = ref<string[]>([]);
const onlyHomeMatches = ref(false);
const selectedRoleIds = ref<string[]>([]);

function teamName(teamId: string) {
  return props.teams.find(team => team.id === teamId)?.name || teamId;
}

function formatTime(time: Date | string) {
  const date = new Date(time);
  return Number.isNaN(date.getTime())
    ? String(time)
    : date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

function matchLabel(match: Match) {
  return `${formatTime(match.time)} · ${teamName(match.homeTeamId)} ${t("ui.common.versus")} ${match.awayTeamName}`;
}

const homeMatchCounts = computed(() => {
  const counts = new Map<string, number>();
  for (const match of props.allMatches)
    counts.set(match.homeTeamId, (counts.get(match.homeTeamId) ?? 0) + 1);
  return counts;
});

const selectableTeams = computed(() => props.teams.filter(team => (homeMatchCounts.value.get(team.id) ?? 0) > 0));
const teamSelectSize = computed(() => Math.max(2, Math.min(selectableTeams.value.length, 6)));

const targetMatches = computed(() => {
  if (!selectedTeamIds.value.length)
    return [];
  const selected = new Set(selectedTeamIds.value);
  return props.filteredMatches.filter(match =>
    selected.has(match.homeTeamId)
    || (!onlyHomeMatches.value && !!match.helperTeamId && selected.has(match.helperTeamId)));
});

const previewTargets = computed(() => targetMatches.value.slice(0, PREVIEW_LIMIT));
const newDutyCount = computed(() => selectedRoleIds.value
  .reduce((total, roleId) => total + targetMatches.value.filter(match => !match.slots.some(slot => slot.roleId === roleId)).length, 0));

const filterSummary = computed(() => {
  const parts: string[] = [];
  if (props.searchQuery.trim())
    parts.push(t("ui.prototype.searchFilter", { query: props.searchQuery.trim() }));
  if (props.gamedayDate)
    parts.push(t("ui.prototype.gamedayFilter", { date: props.gamedayDate }));
  if (props.onlyUnassigned)
    parts.push(t("ui.prototype.unassignedFilter"));
  return parts.length ? parts.join(" · ") : t("ui.prototype.noFilters");
});

const explanation = computed(() => {
  if (!selectedTeamIds.value.length)
    return t("ui.prototype.noTeamsSelected");
  return t(onlyHomeMatches.value ? "ui.prototype.explainHome" : "ui.prototype.explainHomeAndHelper", { count: targetMatches.value.length });
});
</script>

<template>
  <section :aria-label="$t('ui.prototype.heading')" data-prototype="bulk-target" class="space-y-4 rounded-2xl border-2 border-dashed border-amber-500 bg-surface-container-low p-4">
    <header class="flex flex-wrap items-center gap-2">
      <span class="rounded-full bg-amber-500 px-2 py-0.5 text-xs font-bold text-amber-950">{{ $t("ui.prototype.badge") }}</span>
      <h2 class="text-lg font-bold text-on-surface">
        {{ $t("ui.prototype.heading") }}
      </h2>
    </header>
    <p class="text-xs text-on-surface-muted">
      {{ $t("ui.prototype.readOnlyNotice") }}
    </p>
    <div class="space-y-1 text-xs text-on-surface-variant">
      <p class="font-medium">
        <span class="font-semibold">{{ $t("ui.prototype.sharedFilters") }}:</span> {{ filterSummary }}
      </p>
      <p>{{ $t("ui.prototype.listedCount", { listed: props.filteredMatches.length, total: props.allMatches.length }) }}</p>
      <p>{{ $t("ui.prototype.filtersNote") }}</p>
    </div>

    <div class="grid gap-4 sm:grid-cols-2">
      <div class="space-y-1">
        <label class="block space-y-1 text-sm font-medium">
          <span>{{ $t("ui.prototype.teamsLabel") }}</span>
          <select
            v-model="selectedTeamIds"
            multiple
            :size="teamSelectSize"
            class="w-full rounded-lg border border-neutral-300 bg-surface-container-lowest p-2 text-sm text-on-surface dark:border-neutral-700"
          >
            <option v-for="team in selectableTeams" :key="team.id" :value="team.id">
              {{ $t("ui.prototype.teamOption", { team: team.name, count: homeMatchCounts.get(team.id) }) }}
            </option>
          </select>
        </label>
        <p class="text-xs text-on-surface-muted">
          {{ $t("ui.prototype.teamsHint") }}
        </p>
        <p v-if="!selectableTeams.length" class="text-sm text-on-surface-variant">
          {{ $t("ui.prototype.noTeams") }}
        </p>
      </div>

      <div class="space-y-3">
        <label class="flex items-start gap-2 text-sm font-medium">
          <input v-model="onlyHomeMatches" type="checkbox" class="mt-0.5 accent-primary">
          <span>{{ $t("ui.prototype.onlyHomeMatches") }}</span>
        </label>
        <fieldset class="space-y-2">
          <legend class="text-sm font-semibold">
            {{ $t("ui.prototype.dutiesToPreview") }}
          </legend>
          <div class="flex flex-wrap gap-4">
            <label v-for="role in props.roles" :key="role.id" class="flex items-center gap-2 text-sm">
              <input v-model="selectedRoleIds" type="checkbox" :value="role.id" class="accent-primary">
              <span>{{ role.name }}</span>
            </label>
          </div>
          <p v-if="!props.roles.length" class="text-sm text-on-surface-variant">
            {{ $t("ui.prototype.noMatchRoles") }}
          </p>
        </fieldset>
      </div>
    </div>

    <div role="status" class="space-y-2 rounded-xl bg-surface-container p-3">
      <p class="text-sm font-medium">
        {{ explanation }}
      </p>
      <p class="text-sm font-bold">
        {{ $t("ui.prototype.previewSummary", { matches: targetMatches.length, duties: selectedRoleIds.length, added: newDutyCount }) }}
      </p>
      <p v-if="targetMatches.length && !selectedRoleIds.length" class="text-xs text-on-surface-muted">
        {{ $t("ui.prototype.noDutiesSelected") }}
      </p>
      <ul v-if="targetMatches.length" class="space-y-0.5 text-xs text-on-surface-variant">
        <li v-for="match in previewTargets" :key="match.id">
          {{ matchLabel(match) }}
        </li>
        <li v-if="targetMatches.length > previewTargets.length">
          {{ $t("ui.prototype.moreTargets", { count: targetMatches.length - previewTargets.length }) }}
        </li>
      </ul>
    </div>
  </section>
</template>
