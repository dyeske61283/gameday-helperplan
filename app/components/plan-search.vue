<script setup lang="ts">
import { createPlanLink } from "~/utils/plan-links";

const props = defineProps<{
  planId: string;
  planKey?: string | null;
}>();

const planStore = usePlanStore();
const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const query = ref("");

function planLink(path = "") {
  const pathname = `/plans/${props.planId}${path}`;
  return props.planKey ? createPlanLink(props.planId, props.planKey, pathname) : `${pathname}${route.hash}`;
}

function relativePlanLink(path = "") {
  const pathname = `/plans/${props.planId}${path}`;
  return props.planKey ? `${pathname}#key=${props.planKey}` : `${pathname}${route.hash}`;
}

const normalizedQuery = computed(() => query.value.trim().toLowerCase());

const fixtureResults = computed(() => {
  const search = normalizedQuery.value;
  if (!search)
    return [];
  return Object.values(planStore.matches)
    .map((match) => {
      const gameday = planStore.gamedaysList.find(candidate => candidate.matchIds.includes(match.id));
      const location = gameday ? planStore.locations.find(candidate => candidate.id === gameday.locationId) : undefined;
      const home = planStore.teams[match.homeTeamId]?.name ?? match.homeTeamId;
      const helper = match.helperTeamId ? planStore.teams[match.helperTeamId]?.name ?? match.helperTeamId : "";
      return {
        match,
        label: `${home} ${t("ui.common.versus")} ${match.awayTeamName}`,
        date: new Date(match.time).toLocaleString(),
        searchable: [home, match.awayTeamName, helper, gameday?.date, location?.name].filter(Boolean).join(" ").toLowerCase(),
      };
    })
    .filter(result => result.searchable.includes(search))
    .sort((a, b) => new Date(a.match.time).getTime() - new Date(b.match.time).getTime())
    .slice(0, 8);
});

const peopleResults = computed(() => {
  const search = normalizedQuery.value;
  if (!search)
    return [];
  return planStore.membersList
    .filter(member => member.name.toLowerCase().includes(search))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 8);
});

const hasResults = computed(() => fixtureResults.value.length > 0 || peopleResults.value.length > 0);

function viewPerson(memberId: string) {
  query.value = "";
  void router.push(relativePlanLink(`/cockpit?member=${encodeURIComponent(memberId)}`));
}

function selectFixture(matchId: string) {
  query.value = "";
  void router.push(relativePlanLink(`/matches/${matchId}`));
}

function openFirstResult() {
  if (fixtureResults.value[0]) {
    selectFixture(fixtureResults.value[0].match.id);
    return;
  }
  if (peopleResults.value[0])
    viewPerson(peopleResults.value[0].id);
}

watch(() => route.fullPath, () => {
  query.value = "";
});
</script>

<template>
  <form role="search" class="relative w-full" @submit.prevent="openFirstResult">
    <UInput
      v-model="query"
      type="search"
      icon="i-lucide-search"
      :placeholder="$t('ui.search.placeholder')"
      :aria-label="$t('ui.search.label')"
      class="w-full"
      @keydown.escape="query = ''"
    />
    <div
      v-if="normalizedQuery"
      class="absolute left-0 right-0 top-full z-50 mt-1 max-h-96 overflow-y-auto rounded-xl border border-neutral-200 bg-default p-2 shadow-lg dark:border-neutral-700"
    >
      <p v-if="!hasResults" role="status" class="p-2 text-sm text-on-surface-muted">
        {{ $t("ui.search.noResults") }}
      </p>
      <template v-else>
        <div v-if="fixtureResults.length" role="group" :aria-labelledby="`search-fixtures-${planId}`" class="space-y-1">
          <h2 :id="`search-fixtures-${planId}`" class="px-2 py-1 text-xs font-bold uppercase tracking-wider text-on-surface-muted">
            {{ $t("ui.search.fixtures") }}
          </h2>
          <NuxtLink
            v-for="result in fixtureResults"
            :key="result.match.id"
            :to="planLink(`/matches/${result.match.id}`)"
            class="flex items-center justify-between gap-3 rounded-lg px-2 py-2 text-sm hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary dark:hover:bg-neutral-800"
            @click.prevent="selectFixture(result.match.id)"
          >
            <span class="min-w-0 truncate font-medium">{{ result.label }}</span>
            <span class="shrink-0 text-xs text-on-surface-muted">{{ result.date }}</span>
          </NuxtLink>
        </div>
        <div v-if="peopleResults.length" role="group" :aria-labelledby="`search-people-${planId}`" class="mt-2 space-y-1">
          <h2 :id="`search-people-${planId}`" class="px-2 py-1 text-xs font-bold uppercase tracking-wider text-on-surface-muted">
            {{ $t("ui.search.people") }}
          </h2>
          <NuxtLink
            v-for="member in peopleResults"
            :key="member.id"
            :to="planLink(`/cockpit?member=${encodeURIComponent(member.id)}`)"
            class="flex items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary dark:hover:bg-neutral-800"
            @click.prevent="viewPerson(member.id)"
          >
            <UIcon name="i-lucide-user-round" class="size-4 shrink-0 text-primary" aria-hidden="true" />
            <span class="truncate">{{ member.name }}</span>
          </NuxtLink>
        </div>
      </template>
    </div>
  </form>
</template>
