import type { Router } from "vue-router";

type DocumentNavigationEntry = PerformanceEntry & { type?: string };

type HistoryNavigationState = {
  lastNavigationType: "pop" | "push" | null;
  documentNavigationEntry: DocumentNavigationEntry | null | undefined;
  documentHistoryLoadChecked: boolean;
};

const states = new WeakMap<Router, HistoryNavigationState>();

function documentNavigationEntry(): DocumentNavigationEntry | null {
  if (typeof performance === "undefined" || typeof performance.getEntriesByType !== "function")
    return null;
  const entry = performance.getEntriesByType("navigation")[0] as DocumentNavigationEntry | undefined;
  return entry ?? null;
}

function isBackForwardLoad(entry: DocumentNavigationEntry | null) {
  if (entry?.type === "back_forward")
    return true;
  if (typeof performance === "undefined")
    return false;
  const legacy = performance as Performance & { navigation?: { type?: number } };
  return legacy.navigation?.type === 2;
}

export function trackRouterHistory(router: Router) {
  if (states.has(router))
    return;
  const state: HistoryNavigationState = {
    lastNavigationType: null,
    documentNavigationEntry: undefined,
    documentHistoryLoadChecked: false,
  };
  states.set(router, state);
  router.options.history.listen((_to, _from, info) => {
    state.lastNavigationType = info.type === "pop" ? "pop" : "push";
  });
}

export function consumeHistoryNavigation(router: Router) {
  trackRouterHistory(router);
  const state = states.get(router)!;
  const entry = documentNavigationEntry();
  if (state.documentNavigationEntry !== entry) {
    state.documentNavigationEntry = entry;
    state.documentHistoryLoadChecked = false;
  }
  if (state.lastNavigationType !== null) {
    const type = state.lastNavigationType;
    state.lastNavigationType = null;
    state.documentHistoryLoadChecked = true;
    return type === "pop";
  }
  if (state.documentHistoryLoadChecked)
    return false;
  state.documentHistoryLoadChecked = true;
  return isBackForwardLoad(entry);
}
