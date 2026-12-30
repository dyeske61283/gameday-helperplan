<script setup lang="ts">
import { createPlanLink } from "~/utils/plan-links";

const props = defineProps<{
  planId: string;
  planKey?: string | null;
}>();

const route = useRoute();
const { t } = useI18n();

function planLink(path = "") {
  const pathname = `/plans/${props.planId}${path}`;
  return props.planKey ? createPlanLink(props.planId, props.planKey, pathname) : `${pathname}${route.hash}`;
}

const destinations = computed(() => {
  const path = route.path;
  const fixturesPath = `/plans/${props.planId}`;
  return [
    {
      key: "fixtures",
      to: planLink(),
      label: t("ui.planNav.fixtures"),
      icon: "i-lucide-calendar-days",
      active: path === fixturesPath || path.startsWith(`${fixturesPath}/matches/`),
    },
    {
      key: "cockpit",
      to: planLink("/cockpit"),
      label: t("ui.planNav.cockpit"),
      icon: "i-lucide-clipboard-list",
      active: path === `${fixturesPath}/cockpit`,
    },
    {
      key: "organizer",
      to: planLink("/organizer"),
      label: t("ui.planNav.organizer"),
      icon: "i-lucide-sliders-horizontal",
      active: [`${fixturesPath}/organizer`, `${fixturesPath}/assignments`, `${fixturesPath}/teams`, `${fixturesPath}/setup`].includes(path),
    },
  ];
});
</script>

<template>
  <nav :aria-label="$t('ui.planNav.label')" class="flex min-w-0 flex-wrap items-center gap-1">
    <NuxtLink
      v-for="item in destinations"
      :key="item.key"
      :to="item.to"
      :aria-current="item.active ? 'page' : undefined"
      class="inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      :class="item.active ? 'bg-primary/10 font-semibold text-primary' : 'text-on-surface-muted hover:bg-neutral-100 hover:text-on-surface dark:hover:bg-neutral-800'"
    >
      <UIcon :name="item.icon" class="size-4 shrink-0" aria-hidden="true" />
      <span class="whitespace-nowrap">{{ item.label }}</span>
    </NuxtLink>
  </nav>
</template>
