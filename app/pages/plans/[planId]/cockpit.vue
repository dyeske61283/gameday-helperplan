<script setup lang="ts">
import { downloadICS } from "~/composables/use-calendar-feed";
import { usePlanStore } from "~/stores/plan";
import { generateMemberICal } from "~/utils/ical-export";
import { createPlanLink } from "~/utils/plan-links";

const route = useRoute();
const router = useRouter();
const planStore = usePlanStore();
const { t } = useI18n();
const planError = computed(() => planStore.error?.startsWith("ui.") ? t(planStore.error) : planStore.error);
const calendarFeed = useCalendarFeed();
usePlanInit();

const viewedMemberId = computed(() => {
  const memberId = typeof route.query.member === "string" ? route.query.member : "";
  if (memberId && planStore.members[memberId])
    return memberId;
  return planStore.selectedMemberId;
});
const viewedMember = computed(() => viewedMemberId.value ? planStore.members[viewedMemberId.value] : undefined);
const selectedMember = computed(() => planStore.selectedMemberId ? planStore.members[planStore.selectedMemberId] : undefined);
const isViewingOther = computed(() => Boolean(viewedMemberId.value && viewedMemberId.value !== planStore.selectedMemberId));
const memberProfileSelection = computed({
  get: () => planStore.selectedMemberId ?? "",
  set: (memberId: string) => {
    planStore.selectedMemberId = memberId || null;
    if ("member" in route.query) {
      const query = { ...route.query };
      delete query.member;
      void router.replace({ path: route.path, query, hash: route.hash });
    }
  },
});
watch(viewedMemberId, () => calendarFeed.clear());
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
function downloadDuties() {
  if (!planStore.plan || !viewedMemberId.value)
    return;
  const member = planStore.members[viewedMemberId.value];
  downloadICS(generateMemberICal(planStore.plan, viewedMemberId.value, window.location.href), `duties-${member?.name.replace(/\s+/g, "-") || "member"}.ics`);
}
const duties = computed(() => {
  if (!viewedMemberId.value)
    return [];
  const matchDuties = Object.values(planStore.matches).flatMap(match => match.slots
    .filter(slot => slot.assignedMemberId === viewedMemberId.value)
    .map(slot => ({ match, slot, gameday: undefined })));
  const gamedayDuties = Object.values(planStore.gamedays).flatMap(gameday => gameday.slots
    .filter(slot => slot.assignedMemberId === viewedMemberId.value)
    .map(slot => ({ match: undefined, slot, gameday })));
  return [...matchDuties, ...gamedayDuties];
});
</script>

<template>
  <UContainer v-if="planStore.isLoading && (!planStore.plan || planStore.plan.id !== String(route.params.planId))" class="py-16 text-center">
    {{ $t("ui.schedule.loadingPlan") }}
  </UContainer>
  <UContainer v-else class="py-8 max-w-3xl space-y-6">
    <header>
      <h1 class="text-3xl font-bold">
        {{ viewedMember ? $t("ui.cockpit.personCockpit", { name: viewedMember.name }) : $t("ui.cockpit.myDuties") }}
      </h1>
      <p class="text-on-surface-variant">
        {{ $t("ui.cockpit.yourClaimedHelperDuties") }}
      </p>
      <p v-if="isViewingOther" class="mt-2 text-sm text-on-surface-muted">
        {{ $t("ui.cockpit.viewingOtherPerson", { name: viewedMember?.name ?? "" }) }}
        {{ $t("ui.cockpit.selectedPersonCue", { name: selectedMember?.name ?? $t("ui.switcher.noPersonSelected") }) }}
      </p>
    </header>
    <label class="block space-y-2">
      <span class="font-semibold">{{ $t("ui.memberProfile") }}</span>
      <select v-model="memberProfileSelection" class="w-full rounded-lg border p-2" :aria-label="$t('ui.memberProfile')">
        <option value="">
          {{ $t("ui.match.selectAMember") }}
        </option>
        <option v-for="member in planStore.membersList" :key="member.id" :value="member.id">
          {{ member.name }}
        </option>
      </select>
    </label>
    <section v-if="viewedMemberId && planStore.key" class="space-y-3">
      <div class="flex flex-wrap gap-2">
        <UButton icon="i-lucide-calendar-arrow-down" variant="outline" @click="downloadDuties">
          {{ $t("ui.calendarFeeds.downloadMyDuties") }}
        </UButton>
        <UButton icon="i-lucide-calendar-plus" variant="outline" @click="calendarFeed.create(String(route.params.planId), planStore.key, 'member-duties', viewedMemberId)">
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
    <div v-else-if="!viewedMemberId" class="rounded-xl border border-dashed p-8 text-center">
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
            :to="planLink(`/cockpit${viewedMemberId ? `?member=${encodeURIComponent(viewedMemberId)}` : ''}`)"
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
