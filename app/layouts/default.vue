<script setup lang="ts">
import type { UnsavedPlanChoice } from "../utils/unsaved-plan";
import { resolveUnsavedPlanChoice } from "../utils/unsaved-plan";

const planStore = usePlanStore();
const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const planId = computed(() => typeof route.params.planId === "string" ? route.params.planId : "");
const showPlanChrome = computed(() => Boolean(planId.value && planStore.plan?.id === planId.value));
const isNavigationPromptOpen = ref(false);
let pendingDecision: { promise: Promise<UnsavedPlanChoice>; resolve: (choice: UnsavedPlanChoice) => void } | undefined;
let removeNavigationGuard: (() => void) | undefined;

function preventDirtyUnload(event: BeforeUnloadEvent) {
  if (!planStore.isDirty)
    return;
  event.preventDefault();
  event.returnValue = "";
}

function requestNavigationChoice(): Promise<UnsavedPlanChoice> {
  if (!pendingDecision) {
    isNavigationPromptOpen.value = true;
    let resolve!: (choice: UnsavedPlanChoice) => void;
    const promise = new Promise<UnsavedPlanChoice>((resolver) => {
      resolve = resolver;
    });
    pendingDecision = { promise, resolve };
  }
  return pendingDecision.promise;
}

function chooseNavigation(choice: UnsavedPlanChoice) {
  isNavigationPromptOpen.value = false;
  pendingDecision?.resolve(choice);
  pendingDecision = undefined;
}

function formatConflictValue(value: unknown) {
  if (value === undefined)
    return t("ui.deletedValue");
  if (value instanceof Date)
    return value.toLocaleString();
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

onMounted(() => {
  window.addEventListener("beforeunload", preventDirtyUnload);
  removeNavigationGuard = router.beforeEach(async (to, from) => {
    if (!planStore.isDirty || to.fullPath === from.fullPath)
      return true;
    const choice = await requestNavigationChoice();
    return resolveUnsavedPlanChoice(choice, () => planStore.savePlan(), () => planStore.discardLocalEdits());
  });
});

onBeforeUnmount(() => {
  window.removeEventListener("beforeunload", preventDirtyUnload);
  removeNavigationGuard?.();
});
</script>

<template>
  <div class="min-h-screen overflow-x-hidden flex flex-col">
    <header class="sticky top-0 z-30 border-b border-neutral-200 bg-default/95 backdrop-blur dark:border-neutral-800">
      <UContainer class="flex flex-col gap-2 py-2">
        <div class="flex items-center justify-between gap-3">
          <NuxtLink to="/" class="rounded-md text-base font-bold text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            {{ $t("ui.brand") }}
          </NuxtLink>
          <div class="flex min-w-0 items-center justify-end gap-2">
            <PersonSwitcher v-if="showPlanChrome" />
            <AppPreferencesMenu />
          </div>
        </div>
        <div v-if="showPlanChrome" class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <PlanNav :plan-id="planId" :plan-key="planStore.key" />
          <PlanSearch :plan-id="planId" :plan-key="planStore.key" class="sm:max-w-xs" />
        </div>
      </UContainer>
    </header>
    <section v-if="planStore.pendingUpdate" aria-labelledby="plan-conflict-title" class="mx-auto mt-4 flex w-full max-w-5xl flex-col gap-3 rounded-lg border border-warning/40 bg-warning/10 p-4 sm:flex-row sm:items-center sm:justify-between">
      <p id="plan-conflict-title" role="alert" aria-live="assertive">
        {{ $t("ui.concurrentPlanChanges", { count: planStore.mergeConflicts.length }) }}
      </p>
      <div v-if="planStore.mergeConflicts.length" class="max-h-72 space-y-3 overflow-y-auto rounded-md border border-warning/30 p-3">
        <div v-for="conflict in planStore.mergeConflicts" :key="conflict.path" class="space-y-2 border-b border-warning/20 pb-3 last:border-0 last:pb-0">
          <p class="font-semibold">
            {{ $t("ui.conflictField", { path: conflict.path }) }}
          </p>
          <dl class="grid gap-x-3 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt class="font-medium">
              {{ $t("ui.baseValue") }}
            </dt><dd class="break-words">
              {{ formatConflictValue(conflict.base) }}
            </dd>
            <dt class="font-medium">
              {{ $t("ui.localValue") }}
            </dt><dd class="break-words">
              {{ formatConflictValue(conflict.local) }}
            </dd>
            <dt class="font-medium">
              {{ $t("ui.remoteValue") }}
            </dt><dd class="break-words">
              {{ formatConflictValue(conflict.remote) }}
            </dd>
          </dl>
        </div>
      </div>
      <div role="group" :aria-label="$t('ui.conflictActions')" class="flex flex-wrap gap-2">
        <UButton variant="outline" :disabled="planStore.isLoading" @click="planStore.reloadRemote">
          {{ $t("ui.reloadRemote") }}
        </UButton>
        <UButton :loading="planStore.isLoading" @click="planStore.retryLocal">
          {{ $t("ui.keepLocalAndRetry") }}
        </UButton>
      </div>
    </section>
    <div v-else-if="planStore.isDirty" role="status" aria-live="polite" class="mx-auto mt-3 flex w-full max-w-5xl items-center justify-between gap-3 px-4 text-sm text-warning">
      <span>{{ $t("ui.unsavedPlanEdits") }}</span>
      <UButton v-if="planStore.error" size="sm" variant="outline" :loading="planStore.isLoading" @click="() => planStore.savePlan()">
        {{ $t("ui.retrySave") }}
      </UButton>
    </div>
    <UModal v-model:open="isNavigationPromptOpen" :title="$t('ui.unsavedPlanTitle')" :close="false" @update:open="open => !open && chooseNavigation('stay')">
      <template #body>
        <p>{{ $t("ui.unsavedNavigationMessage") }}</p>
      </template>
      <template #footer>
        <div role="group" :aria-label="$t('ui.unsavedPlanActions')" class="flex flex-wrap justify-end gap-2">
          <UButton variant="outline" @click="chooseNavigation('stay')">
            {{ $t("ui.stayOnPage") }}
          </UButton>
          <UButton color="error" variant="outline" @click="chooseNavigation('discard')">
            {{ $t("ui.discardAndLeave") }}
          </UButton>
          <UButton @click="chooseNavigation('save')">
            {{ $t("ui.saveAndLeave") }}
          </UButton>
        </div>
      </template>
    </UModal>
    <UMain class="flex-1 min-h-0">
      <slot />
    </UMain>
    <AppFooter />
  </div>
</template>
