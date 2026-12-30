<script setup lang="ts">
import { downloadICS } from "~/composables/use-calendar-feed";
import { usePlanStore } from "~/stores/plan";
import { buildCalendarLayout } from "~/utils/calendar-layout";
import { generateMatchICal } from "~/utils/ical-export";

const route = useRoute();
const planStore = usePlanStore();
const viewMode = ref<"timeline" | "calendar">("timeline");

usePlanInit();

const planId = computed(() => String(route.params.planId));
const calendarFeed = useCalendarFeed();

const calendarLayout = computed(() => buildCalendarLayout(planStore.gamedaysList));

function showTimeline(gamedayId?: string) {
  viewMode.value = "timeline";
  if (gamedayId)
    window.location.hash = `gameday-${gamedayId}`;
}

function handleExportICal() {
  if (!planStore.plan)
    return;
  downloadICS(generateMatchICal(planStore.plan), `matches-${planStore.plan.season.replace(/[^\w-]+/g, "-")}.ics`);
}

const totalMatchesCount = computed(() => Object.keys(planStore.matches).length);
const totalAssignedSlots = computed(() => {
  let count = 0;
  for (const match of Object.values(planStore.matches))
    count += match.slots.filter(slot => !!slot.assignedMemberId || !!slot.customHelperName).length;
  return count;
});
</script>

<template>
  <UContainer v-if="planStore.isLoading && (!planStore.plan || planStore.plan.id !== planId)" class="py-16 text-center">
    {{ $t("ui.schedule.loadingPlan") }}
  </UContainer>
  <UContainer v-else-if="planStore.error && !planStore.plan" class="space-y-4 py-16 text-center">
    <h1 class="text-2xl font-bold">
      {{ $t("ui.schedule.couldNotOpenThisPlan") }}
    </h1>
    <p class="text-error-text">
      {{ planStore.error }}
    </p>
    <UButton to="/">
      {{ $t("ui.schedule.returnStart") }}
    </UButton>
  </UContainer>
  <UContainer v-else-if="!planStore.plan" class="space-y-4 py-16 text-center">
    <h1 class="text-2xl font-bold">
      {{ $t("ui.schedule.thisPlanIsUnavailable") }}
    </h1>
    <p class="text-sm text-on-surface-muted">
      {{ $t("ui.schedule.openAValidSharedPlanLinkToContinue") }}
    </p>
    <UButton to="/">
      {{ $t("ui.schedule.returnStart") }}
    </UButton>
  </UContainer>
  <UContainer v-else class="max-w-5xl space-y-8 py-8 md:py-12">
    <div class="flex flex-col justify-between gap-6 border-b border-neutral-200 pb-6 dark:border-neutral-800 md:flex-row md:items-center">
      <div class="space-y-1">
        <div class="flex items-center gap-3">
          <h1 class="text-3xl font-extrabold tracking-tight text-on-surface">
            {{ planStore.plan.club.name }}
          </h1>
          <UBadge variant="subtle" color="primary" class="font-mono font-bold">
            {{ planStore.plan.season }}
          </UBadge>
        </div>
        <p class="text-sm text-on-surface-muted">
          {{ $t("ui.schedule.seasonFixturesHelperSchedulesAndRealTimeDutyTracking") }}
        </p>
      </div>

      <div class="flex flex-wrap gap-3">
        <UButton icon="i-lucide-calendar-arrow-down" variant="outline" class="rounded-full" @click="handleExportICal">
          {{ $t("ui.calendarFeeds.downloadMatches") }}
        </UButton>
        <UButton
          v-if="planStore.key"
          icon="i-lucide-calendar-plus"
          variant="outline"
          class="rounded-full"
          @click="calendarFeed.create(planId, planStore.key, 'matches')"
        >
          {{ $t("ui.calendarFeeds.createSubscription") }}
        </UButton>
      </div>
      <CalendarFeedResult :feed-url="calendarFeed.feedUrl.value" :failed="calendarFeed.failed.value" class="mt-4" />
    </div>

    <div v-if="planStore.gamedaysList.length || totalMatchesCount" class="grid grid-cols-2 gap-4 sm:grid-cols-3">
      <div class="rounded-xl border border-neutral-200 bg-surface-container-low p-4 dark:border-neutral-800">
        <div class="text-xs font-semibold uppercase tracking-wider text-on-surface-muted">
          {{ $t("ui.schedule.gamedays") }}
        </div>
        <div class="mt-1 text-2xl font-black text-on-surface">
          {{ planStore.gamedaysList.length }}
        </div>
      </div>

      <div class="rounded-xl border border-neutral-200 bg-surface-container-low p-4 dark:border-neutral-800">
        <div class="text-xs font-semibold uppercase tracking-wider text-on-surface-muted">
          {{ $t("ui.schedule.totalMatches") }}
        </div>
        <div class="mt-1 text-2xl font-black text-on-surface">
          {{ totalMatchesCount }}
        </div>
      </div>

      <div class="col-span-2 rounded-xl border border-neutral-200 bg-surface-container-low p-4 dark:border-neutral-800 sm:col-span-1">
        <div class="text-xs font-semibold uppercase tracking-wider text-on-surface-muted">
          {{ $t("ui.schedule.staffedDutySlots") }}
        </div>
        <div class="mt-1 text-2xl font-black text-primary">
          {{ totalAssignedSlots }}
        </div>
      </div>
    </div>

    <div v-if="planStore.gamedaysList.length" class="flex justify-end">
      <div class="inline-flex rounded-xl border border-neutral-200 p-1 dark:border-neutral-800" role="group" :aria-label="$t('ui.scheduleView')">
        <UButton :variant="viewMode === 'timeline' ? 'soft' : 'ghost'" icon="i-lucide-list" size="sm" @click="viewMode = 'timeline'">
          {{ $t("ui.schedule.timeline") }}
        </UButton>
        <UButton :variant="viewMode === 'calendar' ? 'soft' : 'ghost'" icon="i-lucide-calendar-days" size="sm" @click="viewMode = 'calendar'">
          {{ $t("ui.schedule.calendar") }}
        </UButton>
      </div>
    </div>

    <div v-if="viewMode === 'timeline' && planStore.gamedaysList.length > 0" class="space-y-6">
      <div v-for="gameday in planStore.gamedaysList" :key="gameday.id" class="space-y-3">
        <GamedayCard
          :id="`gameday-${gameday.id}`"
          tabindex="-1"
          :gameday="gameday"
          :location="planStore.locations.find(location => location.id === gameday.locationId)"
          :matches="planStore.matches"
          :roles="planStore.roles"
          :teams="planStore.teams"
          :members="planStore.members"
          :plan-id="planId"
          :plan-key="planStore.key"
        />
      </div>
    </div>

    <div v-else-if="viewMode === 'calendar' && (calendarLayout.months.length || calendarLayout.invalid.length)" class="space-y-6">
      <section v-for="month in calendarLayout.months" :key="month.key" class="space-y-3">
        <h2 class="text-xl font-bold capitalize">
          {{ month.label }}
        </h2>
        <div class="grid grid-cols-7 gap-1 text-center text-xs text-on-surface-muted sm:gap-2">
          <span v-for="day in ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']" :key="day" class="py-1 font-semibold">
            {{ day }}
          </span>
          <span v-for="emptyDay in month.leadingEmptyDays" :key="`empty-${emptyDay}`" aria-hidden="true" />
          <div v-for="day in month.days" :id="`calendar-${day.date}`" :key="day.date" class="min-h-24 rounded-xl border border-primary/40 bg-primary/5 p-2 text-left text-on-surface hover:border-primary hover:bg-primary/10 sm:min-h-28">
            <span class="font-bold">{{ day.dayNumber }}</span>
            <span v-for="gameday in day.gamedays" :key="gameday.id" class="mt-2 block truncate rounded-md bg-primary px-2 py-1 text-xs text-white">
              <a :href="`#gameday-${gameday.id}`" class="block focus:outline-2 focus:outline-offset-2 focus:outline-primary" @click.prevent="showTimeline(gameday.id)">
                {{ gameday.matchIds.length }}
              </a>
            </span>
          </div>
        </div>
      </section>
      <div v-if="calendarLayout.invalid.length" class="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">
        <p>{{ calendarLayout.invalid.length }} gameday{{ calendarLayout.invalid.length === 1 ? '' : 's' }} have an invalid date and cannot be placed on the calendar.</p>
        <UButton class="mt-3" size="sm" variant="outline" color="warning" @click="showTimeline()">
          {{ $t("ui.schedule.showTimeline") }}
        </UButton>
      </div>
    </div>

    <div v-else class="rounded-2xl border border-dashed border-neutral-300 p-8 py-16 text-center dark:border-neutral-700">
      <UIcon name="i-lucide-search-x" class="mx-auto mb-3 h-12 w-12 text-on-surface-muted" />
      <h3 class="text-lg font-bold text-on-surface">
        {{ $t("ui.schedule.noGamedaysFound") }}
      </h3>
      <p class="mx-auto mt-1 max-w-sm text-sm text-on-surface-muted">
        {{ $t("ui.schedule.emptySchedule") }}
      </p>
    </div>
  </UContainer>
</template>
