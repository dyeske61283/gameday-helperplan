import { useRoute } from "vue-router";
import { PLAN_RESUME_KEY, usePlanStore } from "../stores/plan";

/**
 * Composable to consistently initialize the plan on every sub-page
 * (dashboard, assignments, team-list).
 *
 * Load priority:
 *   1. If planId + key come from the URL path/hash → load from server.
 *   2. Else if the store already has a plan in memory → keep it (navigation within session).
 *   3. Else if a resume state is known → reload from server.
 *   4. No plan → leave the UI in its empty state.
 *
 * Also starts the SSE watcher and calls initFromUrl() so the encryption
 * key is extracted from the URL hash before the plan loads.
 */
export function usePlanInit() {
  const planStore = usePlanStore();
  const route = useRoute();
  const routePlanId = () => (route.params.planId as string | undefined) || (route.query.planId as string | undefined);
  const initialQueryId = routePlanId();
  const needsInitialLoading = Boolean(initialQueryId && (!planStore.plan || planStore.plan.id !== initialQueryId));
  if (needsInitialLoading)
    planStore.isLoading = true;
  let isMounted = false;
  let latestInitialization = 0;

  function isCurrentRun(run: number, queryId: string | undefined) {
    return run === latestInitialization && routePlanId() === queryId;
  }

  async function initializePlan(run: number) {
    // 1. Extract key from URL hash (the fragment stays in the browser URL)
    planStore.initFromUrl();

    const queryId = routePlanId();
    const keyFromStore = planStore.key;
    let storedResume = planStore.resumeState;
    if ((!storedResume?.key || (queryId && storedResume.id !== queryId)) && typeof window !== "undefined" && typeof window.localStorage?.getItem === "function") {
      try {
        const serialized = window.localStorage.getItem(PLAN_RESUME_KEY);
        const localResume = serialized ? JSON.parse(serialized) as { id: string; key: string } : null;
        if (localResume?.id && localResume.key && (!queryId || localResume.id === queryId))
          storedResume = localResume;
      }
      catch {
        if (!storedResume?.key)
          storedResume = null;
      }
    }
    if (queryId && keyFromStore) {
      // Coming from a fresh shared link – load from server
      if (!planStore.plan || planStore.plan.id !== queryId) {
        await planStore.loadPlan(queryId, keyFromStore);
        if (!isCurrentRun(run, queryId))
          return;
        if (planStore.plan?.id !== queryId)
          planStore.plan = null;
      }
    }
    else if (planStore.plan && (!queryId || planStore.plan.id === queryId)) {
      // Already loaded during this session (e.g. navigated from setup) – keep it
    }
    else if (queryId) {
      if (storedResume?.id === queryId && storedResume.key) {
        await planStore.loadPlan(queryId, storedResume.key);
        if (!isCurrentRun(run, queryId))
          return;
        if (planStore.plan?.id !== queryId)
          planStore.plan = null;
      }
      else {
        if (!isCurrentRun(run, queryId))
          return;
        planStore.plan = null;
      }
    }
    else if (storedResume?.id && storedResume.key) {
      // Session resumed from localStorage (e.g. browser refresh on /dashboard)
      await planStore.loadPlan(storedResume.id, storedResume.key);
      if (!isCurrentRun(run, queryId))
        return;
    }
    else {
      // No shared or resumed plan: link-first pages render their empty state.
    }

    if (!isCurrentRun(run, queryId))
      return;
    // Start real-time SSE watcher whenever we have a real plan + key
    planStore.watchPlan();
  }

  async function runInitialization(needsLoading: boolean) {
    const run = ++latestInitialization;
    if (needsLoading)
      planStore.isLoading = true;
    try {
      await initializePlan(run);
    }
    finally {
      if (needsLoading && run === latestInitialization)
        planStore.isLoading = false;
    }
  }

  onMounted(async () => {
    isMounted = true;
    await runInitialization(needsInitialLoading);
  });

  watch(routePlanId, (queryId, previousId) => {
    if (!isMounted || !queryId || queryId === previousId)
      return;
    const needsLoading = !planStore.plan || planStore.plan.id !== queryId;
    void runInitialization(needsLoading);
  }, { flush: "sync" });

  onUnmounted(() => {
    // Stop SSE when navigating away; the next page's onMounted restarts it if needed
    planStore.stopWatching();
  });
}
