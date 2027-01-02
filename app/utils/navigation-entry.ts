import type { Router } from "vue-router";

type HistoryNavigationState = {
  lastNavigationType: "pop" | "push" | null;
};

const states = new WeakMap<Router, HistoryNavigationState>();

function detectHistoryLoad() {
  if (typeof performance === "undefined")
    return false;
  const entries = typeof performance.getEntriesByType === "function"
    ? performance.getEntriesByType("navigation") as Array<{ type?: string }>
    : [];
  if (entries[0]?.type === "back_forward")
    return true;
  const legacy = performance as Performance & { navigation?: { type?: number } };
  return legacy.navigation?.type === 2;
}

export function trackRouterHistory(router: Router) {
  if (states.has(router))
    return;
  const state: HistoryNavigationState = { lastNavigationType: null };
  states.set(router, state);
  router.options.history.listen((_to, _from, info) => {
    state.lastNavigationType = info.type === "pop" ? "pop" : "push";
  });
}

export function consumeHistoryNavigation(router: Router) {
  trackRouterHistory(router);
  const state = states.get(router)!;
  if (state.lastNavigationType !== null) {
    const type = state.lastNavigationType;
    state.lastNavigationType = null;
    return type === "pop";
  }
  return detectHistoryLoad();
}
