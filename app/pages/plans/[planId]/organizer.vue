<script setup lang="ts">
import type { SeasonPlan } from "~/utils/plan-types";
import { toRaw } from "vue";
import { usePlanStore } from "~/stores/plan";
import { copyToClipboard } from "~/utils/clipboard";
import { isDutyOccupied } from "~/utils/plan-entities";
import { createPlanLink } from "~/utils/plan-links";

const route = useRoute();
const planStore = usePlanStore();
const { t } = useI18n();

usePlanInit();

const planId = computed(() => String(route.params.planId));
const shareUrl = computed(() => planStore.key ? createPlanLink(planId.value, planStore.key, `/plans/${planId.value}/organizer`) : "");
const shareState = ref<"idle" | "copied" | "failed">("idle");
const creatingGameday = ref(false);
const gamedayDate = ref("");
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

function planLink(path = "") {
  const pathname = `/plans/${planId.value}${path}`;
  return planStore.key ? createPlanLink(planId.value, planStore.key, pathname) : `${pathname}${route.hash}`;
}

const matchRoles = computed(() => planStore.roles.filter(role => role.scope === "match"));

const dutyCounts = computed(() => {
  const allSlots = [
    ...Object.values(planStore.matches).flatMap(match => match.slots),
    ...Object.values(planStore.gamedays).flatMap(gameday => gameday.slots),
  ];
  const assigned = allSlots.filter(slot => isDutyOccupied(slot)).length;
  const open = allSlots.filter(slot => !isDutyOccupied(slot) && slot.assignmentStatus === "OPEN").length;
  return { open, assigned };
});

async function copyShareUrl() {
  if (!shareUrl.value)
    return;
  try {
    shareState.value = await copyToClipboard(shareUrl.value) ? "copied" : "failed";
  }
  catch {
    shareState.value = "failed";
  }
}

function openGamedayForm() {
  if (creatingGameday.value)
    return;
  creatingGameday.value = true;
  gamedayDate.value = "";
  gamedayLocationId.value = planStore.locations[0]?.id ?? "";
  gamedayOpeningTime.value = "";
  gamedayClosingTime.value = "";
  gamedayNotes.value = "";
  gamedayError.value = "";
}

function cancelGamedayForm() {
  creatingGameday.value = false;
  gamedayDate.value = "";
  gamedayLocationId.value = "";
  gamedayOpeningTime.value = "";
  gamedayClosingTime.value = "";
  gamedayNotes.value = "";
  gamedayError.value = "";
}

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

async function saveGameday() {
  const saved = await saveDraft(
    draft => planStore.createGameday({
      date: gamedayDate.value,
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
</script>

<template>
  <UContainer class="max-w-5xl space-y-8 py-8 md:py-12">
    <div v-if="planStore.isLoading && (!planStore.plan || planStore.plan.id !== planId)" class="py-16 text-center">
      {{ $t("ui.schedule.loadingPlan") }}
    </div>
    <div v-else-if="planStore.error && !planStore.plan" class="space-y-4 py-16 text-center">
      <h1 class="text-2xl font-bold">
        {{ $t("ui.schedule.couldNotOpenThisPlan") }}
      </h1>
      <p class="text-error-text">
        {{ planStore.error }}
      </p>
      <UButton to="/">
        {{ $t("ui.schedule.returnStart") }}
      </UButton>
    </div>
    <div v-else-if="!planStore.plan" class="space-y-4 py-16 text-center">
      <h1 class="text-2xl font-bold">
        {{ $t("ui.schedule.thisPlanIsUnavailable") }}
      </h1>
      <p class="text-sm text-on-surface-muted">
        {{ $t("ui.schedule.openAValidSharedPlanLinkToContinue") }}
      </p>
      <UButton to="/">
        {{ $t("ui.schedule.returnStart") }}
      </UButton>
    </div>
    <template v-else>
      <header class="flex flex-col gap-4 border-b border-neutral-200 pb-6 dark:border-neutral-800 md:flex-row md:items-start md:justify-between">
        <div class="space-y-1">
          <h1 class="text-3xl font-extrabold tracking-tight text-on-surface">
            {{ $t("ui.organizer.title") }}
          </h1>
          <p class="text-sm text-on-surface-muted">
            {{ $t("ui.organizer.description") }}
          </p>
        </div>
        <div class="flex flex-wrap gap-2">
          <UButton :to="planLink('/assignments')" icon="i-lucide-id-card-lanyard" color="primary" class="rounded-full">
            {{ $t("ui.organizer.manageAssignments") }}
          </UButton>
          <UButton :to="planLink('/teams')" icon="i-lucide-users" variant="outline" class="rounded-full">
            {{ $t("ui.schedule.teamsRoster") }}
          </UButton>
          <UButton :to="planLink('/setup')" icon="i-lucide-settings" variant="outline" class="rounded-full">
            {{ $t("ui.planSetup.planSetup") }}
          </UButton>
        </div>
      </header>

      <section aria-labelledby="organizer-readiness-heading" class="space-y-4">
        <h2 id="organizer-readiness-heading" class="text-xl font-bold">
          {{ $t("ui.organizer.readiness") }}
        </h2>
        <dl class="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <div class="rounded-xl border border-neutral-200 bg-surface-container-low p-4 dark:border-neutral-800">
            <dt class="text-xs font-semibold uppercase tracking-wider text-on-surface-muted">
              {{ $t("ui.organizer.openDuties") }}
            </dt>
            <dd class="mt-1 text-2xl font-black text-on-surface">
              {{ dutyCounts.open }}
            </dd>
          </div>
          <div class="rounded-xl border border-neutral-200 bg-surface-container-low p-4 dark:border-neutral-800">
            <dt class="text-xs font-semibold uppercase tracking-wider text-on-surface-muted">
              {{ $t("ui.organizer.assignedDuties") }}
            </dt>
            <dd class="mt-1 text-2xl font-black text-primary">
              {{ dutyCounts.assigned }}
            </dd>
          </div>
          <div class="col-span-2 rounded-xl border border-neutral-200 bg-surface-container-low p-4 dark:border-neutral-800 sm:col-span-1">
            <dt class="text-xs font-semibold uppercase tracking-wider text-on-surface-muted">
              {{ $t("ui.schedule.totalMatches") }}
            </dt>
            <dd class="mt-1 text-2xl font-black text-on-surface">
              {{ Object.keys(planStore.matches).length }}
            </dd>
          </div>
        </dl>
      </section>

      <section v-if="shareUrl" aria-labelledby="share-heading" class="space-y-3 rounded-xl border border-primary/30 p-5">
        <h2 id="share-heading" class="text-xl font-bold">
          {{ $t("ui.planSetup.shareThisPlan") }}
        </h2>
        <div class="flex flex-col gap-2 sm:flex-row">
          <UInput :model-value="shareUrl" readonly :aria-label="$t('ui.shareLink')" class="grow" /><UButton @click="copyShareUrl">
            {{ $t("ui.common.copyShareLink") }}
          </UButton>
        </div>
        <p v-if="shareState === 'copied'" role="status" class="text-sm text-success">
          {{ $t("ui.common.shareCopied") }}
        </p>
        <p v-else-if="shareState === 'failed'" role="alert" class="text-sm text-error-text">
          {{ $t("ui.common.shareCopyFailed") }}
        </p>
      </section>

      <section aria-labelledby="organizer-fixtures-heading" class="space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <h2 id="organizer-fixtures-heading" class="text-xl font-bold">
            {{ $t("ui.organizer.fixtures") }}
          </h2>
          <UButton icon="i-lucide-calendar-plus" variant="outline" class="rounded-full" @click="openGamedayForm">
            {{ $t("ui.schedule.createGameday") }}
          </UButton>
        </div>

        <form v-if="creatingGameday" class="space-y-4 rounded-xl border p-5" @submit.prevent="saveGameday">
          <h3 class="text-lg font-bold">
            {{ $t("ui.schedule.createGameday") }}
          </h3>
          <div class="grid gap-4 sm:grid-cols-2">
            <label class="space-y-1 text-sm font-medium">
              <span>{{ $t("ui.schedule.date") }}</span>
              <UInput v-model="gamedayDate" type="date" required />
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
            <NuxtLink :to="planLink('/setup')" class="underline">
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

        <div v-for="gameday in planStore.gamedaysList" :key="gameday.id" class="space-y-3 rounded-xl border border-neutral-200 p-4 dark:border-neutral-800">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="text-sm font-semibold">
              {{ gameday.date }}
            </div>
            <UButton size="sm" variant="outline" icon="i-lucide-plus" @click="openMatchForm(gameday.id)">
              {{ $t("ui.schedule.createMatch") }}
            </UButton>
          </div>
          <form v-if="creatingMatchFor === gameday.id" class="space-y-4 rounded-xl border p-4" @submit.prevent="saveMatch">
            <h3 class="text-lg font-bold">
              {{ $t("ui.schedule.createMatch") }}
            </h3>
            <div class="grid gap-4 sm:grid-cols-3">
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
              <NuxtLink :to="planLink('/setup')" class="underline">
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
    </template>
  </UContainer>
</template>
