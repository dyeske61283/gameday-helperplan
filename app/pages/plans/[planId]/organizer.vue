<script setup lang="ts">
import { usePlanStore } from "~/stores/plan";
import { copyToClipboard } from "~/utils/clipboard";
import { isDutyOccupied } from "~/utils/plan-entities";
import { createPlanLink, createShareLink } from "~/utils/plan-links";

const route = useRoute();
const planStore = usePlanStore();

usePlanInit();

const planId = computed(() => String(route.params.planId));
const shareUrl = computed(() => planStore.key ? createShareLink(planId.value, planStore.key) : "");
const shareState = ref<"idle" | "copied" | "failed">("idle");

function planLink(path = "") {
  const pathname = `/plans/${planId.value}${path}`;
  return planStore.key ? createPlanLink(planId.value, planStore.key, pathname) : `${pathname}${route.hash}`;
}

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
</script>

<template>
  <UContainer class="max-w-5xl space-y-5 py-4 md:space-y-7 md:py-10">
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
      <header class="flex flex-col gap-3 border-b border-neutral-200 pb-4 dark:border-neutral-800 md:flex-row md:items-start md:justify-between">
        <div class="space-y-1">
          <h1 class="text-2xl font-extrabold tracking-tight text-on-surface md:text-3xl">
            {{ $t("ui.organizer.title") }}
          </h1>
          <p class="text-xs text-on-surface-muted sm:text-sm">
            {{ $t("ui.organizer.description") }}
          </p>
        </div>
        <div class="flex flex-wrap gap-2">
          <UButton :to="planLink('/assignments')" icon="i-lucide-id-card-lanyard" size="sm" color="primary" class="rounded-full">
            {{ $t("ui.organizer.manageAssignments") }}
          </UButton>
          <UButton :to="planLink('/teams')" icon="i-lucide-users" size="sm" variant="outline" class="rounded-full">
            {{ $t("ui.schedule.teamsRoster") }}
          </UButton>
          <UButton :to="planLink('/setup')" icon="i-lucide-settings" size="sm" variant="outline" class="rounded-full">
            {{ $t("ui.planSetup.planSetup") }}
          </UButton>
        </div>
      </header>

      <section aria-labelledby="organizer-readiness-heading">
        <div class="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-neutral-200 bg-surface-container-low px-4 py-3 dark:border-neutral-800">
          <h2 id="organizer-readiness-heading" class="text-sm font-bold">
            {{ $t("ui.organizer.readiness") }}
          </h2>
          <dl class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <div class="flex items-baseline gap-1.5">
              <dt class="text-xs font-semibold uppercase tracking-wider text-on-surface-muted">
                {{ $t("ui.organizer.openDuties") }}
              </dt>
              <dd class="text-lg font-black text-on-surface">
                {{ dutyCounts.open }}
              </dd>
            </div>
            <div class="flex items-baseline gap-1.5">
              <dt class="text-xs font-semibold uppercase tracking-wider text-on-surface-muted">
                {{ $t("ui.organizer.assignedDuties") }}
              </dt>
              <dd class="text-lg font-black text-primary">
                {{ dutyCounts.assigned }}
              </dd>
            </div>
            <div class="flex items-baseline gap-1.5">
              <dt class="text-xs font-semibold uppercase tracking-wider text-on-surface-muted">
                {{ $t("ui.schedule.totalMatches") }}
              </dt>
              <dd class="text-lg font-black text-on-surface">
                {{ Object.keys(planStore.matches).length }}
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <section v-if="shareUrl" aria-labelledby="share-heading" class="space-y-2 rounded-xl border border-primary/30 p-4">
        <h2 id="share-heading" class="text-base font-bold">
          {{ $t("ui.planSetup.shareThisPlan") }}
        </h2>
        <div class="flex flex-col gap-2 sm:flex-row">
          <UInput :model-value="shareUrl" readonly :aria-label="$t('ui.shareLink')" class="grow" /><UButton size="sm" @click="copyShareUrl">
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
    </template>
  </UContainer>
</template>
