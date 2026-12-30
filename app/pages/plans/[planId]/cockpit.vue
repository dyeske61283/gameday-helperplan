<script setup lang="ts">
import { downloadICS } from "~/composables/use-calendar-feed";
import { usePlanStore } from "~/stores/plan";
import { generateMemberICal } from "~/utils/ical-export";
import { createPlanLink } from "~/utils/plan-links";

const route = useRoute();
const planStore = usePlanStore();
const { t } = useI18n();
const planError = computed(() => planStore.error?.startsWith("ui.") ? t(planStore.error) : planStore.error);
const calendarFeed = useCalendarFeed();
watch(() => planStore.selectedMemberId, () => calendarFeed.clear());
usePlanInit();
function planLink(path = "") {
  const planId = String(route.params.planId);
  const pathname = `/plans/${planId}${path}`;
  return planStore.key ? createPlanLink(planId, planStore.key, pathname) : `${pathname}${route.hash}`;
}
function assignmentLink(scope: "match" | "gameday", parentId: string, dutyId: string) {
  const planId = String(route.params.planId);
  const params = new URLSearchParams({ [scope]: parentId, duty: dutyId });
  const pathname = `/plans/${planId}/assignments?${params.toString()}`;
  return planStore.key ? createPlanLink(planId, planStore.key, pathname) : `${pathname}${route.hash}`;
}
watch([() => route.query.member, () => planStore.plan], () => {
  const memberId = typeof route.query.member === "string" ? route.query.member : "";
  if (memberId && planStore.members[memberId])
    planStore.selectedMemberId = memberId;
}, { immediate: true });
function downloadDuties() {
  if (!planStore.plan || !planStore.selectedMemberId)
    return;
  const member = planStore.members[planStore.selectedMemberId];
  downloadICS(generateMemberICal(planStore.plan, planStore.selectedMemberId, window.location.href), `duties-${member?.name.replace(/\s+/g, "-") || "member"}.ics`);
}
const duties = computed(() => {
  if (!planStore.selectedMemberId)
    return [];
  const matchDuties = Object.values(planStore.matches).flatMap(match => match.slots
    .filter(slot => slot.assignedMemberId === planStore.selectedMemberId)
    .map(slot => ({ match, slot, gameday: undefined })));
  const gamedayDuties = Object.values(planStore.gamedays).flatMap(gameday => gameday.slots
    .filter(slot => slot.assignedMemberId === planStore.selectedMemberId)
    .map(slot => ({ match: undefined, slot, gameday })));
  return [...matchDuties, ...gamedayDuties];
});
</script>

<template>
  <UContainer class="py-8 max-w-3xl space-y-6">
    <header>
      <h1 class="text-3xl font-bold">
        {{ $t("ui.cockpit.myDuties") }}
      </h1><p class="text-on-surface-variant">
        {{ $t("ui.cockpit.yourClaimedHelperDuties") }}
      </p>
    </header>
    <label class="block space-y-2">
      <span class="font-semibold">{{ $t("ui.memberProfile") }}</span>
      <select v-model="planStore.selectedMemberId" class="w-full rounded-lg border p-2" :aria-label="$t('ui.memberProfile')">
        <option :value="null">
          {{ $t("ui.match.selectAMember") }}
        </option>
        <option v-for="member in planStore.membersList" :key="member.id" :value="member.id">
          {{ member.name }}
        </option>
      </select>
    </label>
    <section v-if="planStore.selectedMemberId && planStore.key" class="space-y-3">
      <div class="flex flex-wrap gap-2">
        <UButton icon="i-lucide-calendar-arrow-down" variant="outline" @click="downloadDuties">
          {{ $t("ui.calendarFeeds.downloadMyDuties") }}
        </UButton>
        <UButton icon="i-lucide-calendar-plus" variant="outline" @click="calendarFeed.create(String(route.params.planId), planStore.key, 'member-duties', planStore.selectedMemberId)">
          {{ $t("ui.calendarFeeds.createSubscription") }}
        </UButton>
      </div>
      <CalendarFeedResult :feed-url="calendarFeed.feedUrl.value" :failed="calendarFeed.failed.value" />
    </section>
    <div v-if="planStore.error" class="rounded-xl border border-dashed p-8 text-center space-y-3">
      <p>{{ $t('ui.loadPlanFailed') }}</p>
      <p class="text-sm text-on-surface-muted">
        {{ planError }}
      </p>
      <UButton to="/">
        {{ $t("ui.schedule.returnStart") }}
      </UButton>
    </div>
    <div v-else-if="!planStore.selectedMemberId" class="rounded-xl border border-dashed p-8 text-center">
      {{ $t("ui.cockpit.selectAMemberFromAMatchToSeePersonalDuties") }}
    </div>
    <div v-else-if="!duties.length" class="rounded-xl border border-dashed p-8 text-center">
      {{ $t("ui.cockpit.youHaveNoPersonalDuties") }}
    </div>
    <div v-else class="space-y-3">
      <article v-for="{ match, slot, gameday } in duties" :key="slot.id" class="space-y-3 rounded-xl border p-4">
        <div>
          <p class="font-semibold">
            {{ planStore.roles.find(role => role.id === slot.roleId)?.name || slot.roleId }}
          </p>
          <p class="text-sm text-on-surface-muted">
            {{ match ? $t("ui.matchVersus", { home: planStore.teams[match.homeTeamId]?.name || match.homeTeamId, away: match.awayTeamName }) : $t("ui.gamedayDuty", { date: gameday?.date }) }}
          </p>
        </div>
        <div class="flex flex-wrap gap-2 text-sm">
          <NuxtLink
            v-if="match"
            :to="planLink(`/matches/${match.id}`)"
            class="font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            {{ $t("ui.dutyLinks.fixtureDetails") }}
          </NuxtLink>
          <NuxtLink
            :to="planLink(`/cockpit${planStore.selectedMemberId ? `?member=${planStore.selectedMemberId}` : ''}`)"
            class="font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            {{ $t("ui.dutyLinks.helperCockpit") }}
          </NuxtLink>
          <NuxtLink
            :to="assignmentLink(match ? 'match' : 'gameday', match ? match.id : gameday!.id, slot.id)"
            class="font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            {{ $t("ui.dutyLinks.editAssignment") }}
          </NuxtLink>
        </div>
      </article>
    </div>
  </UContainer>
</template>
